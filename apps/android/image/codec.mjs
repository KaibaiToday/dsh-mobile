// Platform adapter installed by the Android launcher through the public image bridge.
const MAX_INPUT = 50 * 1024 * 1024, MAX_OUTPUT = 64 * 1024 * 1024
const error = (code, message = 'Android image operation failed.') => Object.assign(new Error(message), { code })
const integer = value => Number.isSafeInteger(value) && value > 0

/** Isolate Android platform codecs in a bounded native child without requiring a JVM or FFI. */
export function createAndroidImageCodec({ tjs, executable, tempDir, revision = 'android-platform' }) {
  if (typeof executable !== 'string' || !executable.startsWith('/') || typeof tempDir !== 'string' || !tempDir.startsWith('/')) throw error('EINVAL')
  let tail = Promise.resolve()
  async function operate(bytes, budget, options) {
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw error('INVALID_IMAGE')
    if (bytes.length > MAX_INPUT) throw error('IMAGE_TOO_LARGE')
    if (!integer(budget.maxPixels) || !integer(budget.maxDimension)) throw error('EINVAL')
    if (options && (!integer(options.width) || !integer(options.height) || !integer(options.quality) || options.quality > 100
      || options.autoOrient !== true || options.stripMetadata !== true || options.colorSpace !== 'srgb' || options.depth !== 'uchar' || options.animation !== 'reject'
      || !['image/png', 'image/jpeg'].includes(options.mediaType))) throw error('EINVAL')
    const dir = await tjs.makeTempDir(tempDir + '/dshm-image-XXXXXX')
    const input = dir + '/input', output = dir + '/output'
    let child, timer, timedOut = false, settled = false
    try {
      const file = await tjs.open(input, 'wx', 0o600)
      try {
        await file.chmod(0o600)
        let offset = 0
        while (offset < bytes.length) {
          const written = await file.write(bytes.subarray(offset, offset + 65536), offset)
          if (!integer(written) || written > Math.min(65536, bytes.length - offset)) throw error('EIO')
          offset += written
        }
      } finally { await file.close() }
      const args = [executable, options ? 'transform' : 'inspect', input, String(budget.maxPixels), String(budget.maxDimension)]
      if (options) args.push(output, String(options.width), String(options.height), options.mediaType, String(options.quality))
      child = tjs.spawn(args, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' })
      timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL') } catch {} }, 30000)
      const reader = child.stdout.getReader()
      let text = '', count = 0
      try {
        const decoder = new TextDecoder()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          count += value.length
          if (count > 2048) { child.kill('SIGKILL'); throw error('EIO', 'Image helper response exceeded protocol limit.') }
          text += decoder.decode(value, { stream: true })
        }
        text += decoder.decode()
      } finally { reader.releaseLock() }
      const status = await child.wait()
      settled = true
      if (timedOut) throw error('ETIMEDOUT')
      let response
      try { response = JSON.parse(text) } catch { throw error('EIO', 'Image helper returned an invalid response.') }
      if (!response || typeof response !== 'object') throw error('EIO')
      if (typeof response.error === 'string' && /^[A-Z_]+$/.test(response.error)) throw error(response.error)
      if (status.exit_status !== 0 || status.term_signal) throw error('EIO')
      if (options) {
        const stat = await tjs.stat(output)
        if (!integer(response.bytes) || response.bytes !== Number(stat.size) || response.bytes > MAX_OUTPUT) throw error('EIO')
        return new Uint8Array(await tjs.readFile(output))
      }
      if (!['image/png', 'image/jpeg'].includes(response.mediaType) || !integer(response.width) || !integer(response.height) || response.frames !== 1
        || typeof response.hasAlpha !== 'boolean' || typeof response.hasMetadata !== 'boolean' || !['uchar', 'other'].includes(response.depth) || !['srgb', 'other'].includes(response.space)) throw error('EIO')
      return response
    } finally {
      clearTimeout(timer)
      if (child && !settled) { try { child.kill('SIGKILL') } catch {} await child.wait() }
      for (const path of [input, output]) { try { await tjs.remove(path) } catch (cause) { if (cause?.code !== 'ENOENT') throw cause } }
      await tjs.remove(dir)
    }
  }
  function serial(work) { const result = tail.then(work); tail = result.then(() => {}, () => {}); return result }
  return Object.freeze({
    version: 'android-ndk-png-jpeg-v1:' + revision,
    inspect(bytes, budget) { return serial(() => operate(bytes, budget)) },
    transform(bytes, options) { return serial(() => operate(bytes, options, options)) },
  })
}
