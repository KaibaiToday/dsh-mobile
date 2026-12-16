/** Host implementation of node:os.
 *
 * Every value comes from an injected provider, never from a bridge import: the
 * layering rule keeps host-* ignorant of the native bridge, so the boot code does
 * `setSystemInfoProvider(() => bridge().system.info())` once.
 *
 * Falling back to `process.*` when no provider is installed keeps the module
 * usable on desktop Node, which is what the differential tests rely on.
 */

/** What the platform reports about the device; the bridge fills this in. */
export interface SystemInfo {
  /** 'android' | 'ios' | 'linux' | 'darwin' | 'win32' */
  readonly platform: string
  /** Node-style arch: 'arm64' | 'x64' | 'arm' ... */
  readonly arch: string
  readonly release: string
  readonly hostname: string
  readonly homedir: string
  readonly tmpdir: string
  readonly totalmem: number
  /** Logical CPU count; cpus() expands it into Node's CpuInfo shape. */
  readonly cpus: number
  readonly availableParallelism?: number
  readonly devNull?: string
  readonly eol?: string
  /** Platform ABI tables; the bridge supplies the real ones on device. */
  readonly constants?: unknown
  readonly userInfo?: {
    readonly username: string
    readonly uid: number
    readonly gid: number
    readonly shell: string | null
    readonly homedir: string
  }
}

/** Node's CpuInfo; only the shape is contractual, the numbers are inert on a phone. */
export interface CpuInfo {
  readonly model: string
  readonly speed: number
  readonly times: { readonly user: number; readonly nice: number; readonly sys: number; readonly idle: number; readonly irq: number }
}

/** Node's UserInfo. */
export interface UserInfo {
  readonly username: string
  readonly uid: number
  readonly gid: number
  readonly shell: string | null
  readonly homedir: string
}

let provider: (() => SystemInfo) | undefined

/**
 * Point node:os at the device description.
 * @param next - returns the current SystemInfo; called on every access.
 */
export function setSystemInfoProvider(next: () => SystemInfo): void { provider = next }

function fromProcess(): SystemInfo {
  const proc = (globalThis as unknown as {
    process?: {
      platform?: string
      arch?: string
      cwd?: () => string
      env?: Record<string, string | undefined>
    }
  }).process
  const env = proc?.env ?? {}
  return {
    platform: proc?.platform ?? 'linux',
    arch: proc?.arch ?? 'arm64',
    release: '0.0.0',
    hostname: 'localhost',
    homedir: env.HOME ?? env.USERPROFILE ?? '/',
    tmpdir: env.TMPDIR ?? env.TEMP ?? '/tmp',
    totalmem: 0,
    cpus: 1,
  }
}

function info(): SystemInfo { return (provider ?? fromProcess)() }

/** Node's os.EOL is the platform line ending, not a constant. */
export const EOL = '\n'

export function arch(): string { return info().arch }
export function platform(): string { return info().platform }
export function release(): string { return info().release }
export function hostname(): string { return info().hostname }
export function homedir(): string { return info().homedir }
export function tmpdir(): string { return info().tmpdir }
export function totalmem(): number { return info().totalmem }
export function devNull(): string { const i = info(); return i.devNull ?? (i.platform === 'win32' ? '\\\\.\\nul' : '/dev/null') }

export function availableParallelism(): number {
  const i = info()
  return i.availableParallelism ?? i.cpus
}

/** Expand the CPU count into Node's array shape; phones report model/speed as unknown. */
export function cpus(): CpuInfo[] {
  const count = Math.max(1, info().cpus)
  const out: CpuInfo[] = []
  for (let i = 0; i < count; i++) {
    out.push({ model: 'unknown', speed: 0, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } })
  }
  return out
}

export function userInfo(): UserInfo {
  const i = info()
  return i.userInfo ?? { username: 'mobile', uid: 0, gid: 0, shell: null, homedir: i.homedir }
}

import { constants as builtinConstants } from './constants.ts'

export { builtinConstants as constants }

/** ABI tables for this device: the bridge's when it has them, ours otherwise. */
export function deviceConstants(): unknown {
  const provided = info().constants
  return provided ?? builtinConstants
}
export const version = () => info().release
export const machine = () => info().arch
export const endianness = () => 'LE'
export const loadavg = (): number[] => [0, 0, 0]
export const freemem = (): number => 0
export const uptime = (): number => 0
export const networkInterfaces = (): Record<string, unknown[]> => ({})
export const type = () => info().platform
export const networkInterfacesPlaceholder = undefined

/** node:os' default export carries the same members as its named exports. */
export default { setSystemInfoProvider, EOL, arch, platform, release, hostname, homedir, tmpdir, totalmem, devNull, availableParallelism, cpus, userInfo, deviceConstants, version, machine, endianness, loadavg, freemem, uptime, networkInterfaces, type, networkInterfacesPlaceholder }
