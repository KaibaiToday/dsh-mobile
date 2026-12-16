// scripts/build-apk.mjs - package the harness as an installable APK.
//
//   node scripts/build-apk.mjs [--abi arm64-v8a]
//
// The APK is assembled with the Android SDK tools directly instead of Gradle: there is no
// Gradle in this toolchain and the project has no Android plugin dependencies, so aapt2 (link),
// javac/d8 (the shell activity), zipalign and apksigner are the whole pipeline.
//
// Layout inside the APK:
//   lib/<abi>/libtjs.so   the engine executable under a library name; Android 10+ only allows
//                         executing binaries from the app's extracted native library directory
//   classes.dex           the shell activity
//   assets/layout.zip     the entire staged JS tree (including dot-files) in one archive,
//                         stored uncompressed in the APK (compressed once inside layout.zip)
//   assets/build-id.txt   build hash + file count + total bytes for upgrade detection & progress
import { existsSync, mkdirSync, cpSync, readdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'
import { mobileReleaseComposition } from '../packages/profile-mobile/release-composition.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const toolchain = loadToolchain(process.argv.slice(2))
const args = process.argv.slice(2)
const abi = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'arm64-v8a'

// Both come from the pinned toolchain config so no lookup touches PATH.
const SDK = join(toolchain.root, 'android-sdk')
const JDK_ROOT = join(toolchain.root, 'jdk')
const BUILD_TOOLS = readdirSync(join(SDK, 'build-tools')).sort().pop()
const AAPT2 = join(SDK, 'build-tools', BUILD_TOOLS, 'aapt2.exe')
const ZIPALIGN = join(SDK, 'build-tools', BUILD_TOOLS, 'zipalign.exe')

const ANDROID_JAR = join(SDK, 'platforms', 'android-30', 'android.jar')
const JDK = join(toolchain.root, 'jdk')
const JAVA = join(JDK, 'bin', 'java.exe')
const JAVAC = join(JDK, 'bin', 'javac.exe')
const KEYTOOL = join(JDK, 'bin', 'keytool.exe')
const D8_JAR = join(SDK, 'build-tools', BUILD_TOOLS, 'lib', 'd8.jar')
const APKSIGNER_JAR = join(SDK, 'build-tools', BUILD_TOOLS, 'lib', 'apksigner.jar')

const APP = join(ROOT, 'apps', 'android', 'app', 'src', 'main')
const diagnostic = args.includes('--welcome-diagnostic')
const webDebug = args.includes('--web-debug')
const fixture = args.includes('--fixture')
if ([diagnostic, webDebug, fixture].filter(Boolean).length > 1) throw new Error('choose only one APK debug variant')
const variant = diagnostic ? '-welcome-diagnostic' : webDebug ? '-web-debug' : fixture ? '-fixture' : ''
const WORK = join(ROOT, 'apps', 'android', 'build' + variant)
const OUT = join(ROOT, 'apps', 'android', 'out')
const ENGINE = join(toolchain.root, 'build', 'txiki-android-' + abi, 'tjs')
const IMAGE_HELPER = join(toolchain.out, 'android-' + abi, 'libdshm_image.so')

const fail = (message) => { console.error('apk: ' + message); process.exit(1) }
const run = (exe, argv) => {
  const result = spawnSync(exe, argv, { stdio: 'inherit' })
  if (result.status !== 0) {
    if (result.error) console.error(result.error.message)
    fail(exe.split(/[\\/]/).pop() + ' ' + argv.slice(0, 3).join(' ') + ' failed')
  }
}

for (const [label, path] of [['aapt2', AAPT2], ['zipalign', ZIPALIGN], ['android.jar', ANDROID_JAR], ['javac', JAVAC], ['keytool', KEYTOOL], ['d8.jar', D8_JAR], ['apksigner.jar', APKSIGNER_JAR], ['engine', ENGINE]]) {
  if (!existsSync(path)) fail(label + ' missing: ' + path)
}
if (!existsSync(join(ROOT, '.stage', 'import-map.json'))) fail('.stage missing; run node scripts/stage-device-layout.mjs first')

rmSync(WORK, { recursive: true, force: true })
mkdirSync(WORK, { recursive: true })
mkdirSync(OUT, { recursive: true })

// 1. Stage the JS tree outside assets/ first; Python packs it into a single assets/layout.zip
// so unpacking is one sequential zip stream instead of thousands of AssetManager.list() JNI calls
// and dot-files (.manifest.json etc.) travel naturally without needing a separate hidden.zip.
console.log('apk: staging layout')
const layout = join(WORK, 'layout')
mkdirSync(layout, { recursive: true })
const stage = join(ROOT, '.stage')
for (const entry of ['node_modules', 'host', 'cjs']) {
  cpSync(join(stage, entry), join(layout, entry), { recursive: true })
}
for (const file of ['import-map.json', 'package.json', 'shared-capabilities.mjs']) {
  const from = join(stage, file)
  if (existsSync(from)) cpSync(from, join(layout, file))
}
cpSync(join(ROOT, 'packages', 'profile-mobile', 'patches'), join(layout, 'patches'), { recursive: true })
const release = mobileReleaseComposition({ webAppDir: join(stage, 'node_modules', '@deepseek-ai', 'dsh-web-app'), features: process.env.DSHM_FEATURES ?? '' })
for (const [name, text] of Object.entries(release.generatedPatches)) writeFileSync(join(layout, 'patches', name), text)
writeFileSync(join(layout, 'release-capabilities.json'), JSON.stringify(release, null, 2) + '\n')
cpSync(join(ROOT, 'packages/profile-mobile/release-layout.mjs'), join(layout, 'release-layout.mjs'))
for (const file of ['dsh-app.mjs', 'tjs-fs.mjs']) {
  cpSync(join(ROOT, 'dist-dsh', file), join(layout, file))
}
cpSync(join(ROOT, 'apps', 'android', 'launcher', 'boot-app.mjs'), join(layout, 'boot-app.mjs'))
cpSync(join(ROOT, 'apps/android/image/codec.mjs'), join(layout, 'image-codec.mjs'))

if (diagnostic) {
  const frontend = join(layout, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist')
  const index = join(frontend, 'index.html')
  const html = readFileSync(index, 'utf8')
  const moduleTag = '<script type="module"'
  if (!html.includes(moduleTag)) fail('diagnostic probe requires the frontend module entry')
  cpSync(join(ROOT, 'apps', 'android', 'launcher', 'welcome-diagnostic.js'), join(frontend, 'welcome-diagnostic.js'))
  writeFileSync(index, html.replace(moduleTag, '<script src="./welcome-diagnostic.js"></script>\n    ' + moduleTag))
}

// Hash every path and its content, so same-size changes to plugins/patches invalidate
// an existing layout too. File count and bytes are separate unpack metadata.
let layoutFiles = 0
let layoutBytes = 0
const digest = createHash('sha256')
const hashLayout = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    const info = statSync(full)
    if (info.isDirectory()) {
      hashLayout(full)
    } else {
      layoutFiles++
      layoutBytes += info.size
      digest.update(relative(layout, full).replaceAll('\\', '/') + '\0' + info.size + '\0')
      digest.update(readFileSync(full))
    }
  }
}
hashLayout(layout)
const buildId = digest.digest('hex').slice(0, 16)
const assetsDir = join(WORK, 'assets')
mkdirSync(assetsDir, { recursive: true })
if (diagnostic) writeFileSync(join(assetsDir, 'welcome-diagnostic.txt'), 'welcome-ack\n')
writeFileSync(join(assetsDir, 'build-id.txt'), buildId + '\n')
writeFileSync(join(assetsDir, 'layout-meta.txt'), layoutFiles + '\n' + layoutBytes + '\n')
console.log('apk: build id ' + buildId + ' (' + layoutFiles + ' files, ' + (layoutBytes / 1024 / 1024).toFixed(1) + ' MB)')

// 2. The engine, named as a library so PackageManager extracts and permits execution.
console.log('apk: staging native engine (' + abi + ')')
const libDir = join(WORK, 'lib', abi)
mkdirSync(libDir, { recursive: true })
cpSync(ENGINE, join(libDir, 'libtjs.so'))
if (!existsSync(IMAGE_HELPER)) fail('image helper missing; run node scripts/build-android-image.mjs --abi ' + abi)
cpSync(IMAGE_HELPER, join(libDir, 'libdshm_image.so'))

// 3. Compile resources and the manifest.
console.log('apk: compiling resources')
const compiled = join(WORK, 'compiled')
mkdirSync(compiled, { recursive: true })
run(AAPT2, ['compile', '--dir', join(APP, 'res'), '-o', compiled])

// 4. Compile the shell activity to dex.
console.log('apk: compiling shell activity')
const classesDir = join(WORK, 'classes')
mkdirSync(classesDir, { recursive: true })
const javaSources = []
const collectJava = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectJava(full)
    else if (entry.name.endsWith('.java')) javaSources.push(full)
  }
}
collectJava(join(APP, 'java'))
// Android's android.jar is a classpath, not a JDK profile, so name it explicitly. Encoding is
// pinned because the JDK defaults to the platform charset (GBK here), not UTF-8.
run(JAVAC, ['--release', '8', '-encoding', 'UTF-8', '-classpath', ANDROID_JAR, '-d', classesDir, ...javaSources])
const dexDir = join(WORK, 'dex')
mkdirSync(dexDir, { recursive: true })
// d8 takes class FILES, not directories: walk the output tree.
const classFiles = []
const collectClasses = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectClasses(full)
    else if (entry.name.endsWith('.class')) classFiles.push(full)
  }
}
collectClasses(classesDir)
run(JAVA, ['-cp', D8_JAR, 'com.android.tools.r8.D8', '--lib', ANDROID_JAR, '--output', dexDir, ...classFiles])

// 5. Link the APK, then add classes.dex and the native library (aapt2 does not take those).
console.log('apk: linking')
const unaligned = join(WORK, 'unaligned.apk')
let manifest = join(APP, 'AndroidManifest.xml')
if (fixture) {
  // Separate package/data/UID: installing the acceptance fixture cannot replace user data.
  manifest = join(WORK, 'AndroidManifest.xml')
  writeFileSync(manifest, readFileSync(join(APP, 'AndroidManifest.xml'), 'utf8')
    .replace('package="com.dshm.harness"', 'package="com.dshm.harness.fixture"')
    .replace('android:name=".MainActivity"', 'android:name="com.dshm.harness.MainActivity"'))
}
run(AAPT2, [
  'link', '-o', unaligned,
  '-I', ANDROID_JAR,
  '--manifest', manifest,
  ...(webDebug || fixture ? ['--debug-mode'] : []),
  '-A', join(WORK, 'assets'),
  '--java', join(WORK, 'gen'),
  join(compiled, 'values_strings.arsc.flat'),
])
cpSync(join(dexDir, 'classes.dex'), join(WORK, 'classes.dex'))

// Add the members aapt2 does not handle, plus assets/layout.zip (stored uncompressed at the
// APK level because layout.zip itself is already DEFLATE-compressed, avoiding double-compression
// overhead on device). Newer build-tools no longer ship zip.exe, so toolchain Python appends them.
const PYTHON = join(toolchain.root, 'tools', 'python', 'python.exe')
if (!existsSync(PYTHON)) fail('toolchain python missing: ' + PYTHON)
const addMembers = join(WORK, 'add_members.py')
writeFileSync(addMembers, [
  'import sys, zipfile, shutil, os',
  'source, work, abi, expected_count, expected_bytes = sys.argv[1:]',
  'staged = work + "/staged.apk"',
  'shutil.copyfile(source, staged)',
  'layout = work + "/layout"',
  'layout_zip = work + "/layout.zip"',
  'count = 0',
  'with zipfile.ZipFile(layout_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as inner:',
  '    for root, dirs, files in os.walk(layout):',
  '        dirs.sort()',
  '        files.sort()',
  '        for name in files:',
  '            full = os.path.join(root, name)',
  '            rel = os.path.relpath(full, layout).replace(os.sep, "/")',
  '            inner.write(full, rel)',
  '            count += 1',
  '    entries = inner.infolist()',
  '    if len(entries) != int(expected_count) or sum(item.file_size for item in entries) != int(expected_bytes):',
  '        raise RuntimeError(f"layout changed while packing: expected {expected_count} files / {expected_bytes} bytes; found {len(entries)} files")',
  'with zipfile.ZipFile(staged, "a", zipfile.ZIP_DEFLATED) as archive:',
  '    archive.write(work + "/classes.dex", "classes.dex")',
  '    archive.write(work + "/lib/" + abi + "/libtjs.so", "lib/" + abi + "/libtjs.so")',
  '    archive.write(work + "/lib/" + abi + "/libdshm_image.so", "lib/" + abi + "/libdshm_image.so")',
  '    archive.write(layout_zip, "assets/layout.zip", compress_type=zipfile.ZIP_STORED)',
  'zip_mb = os.path.getsize(layout_zip) / (1024 * 1024)',
  'print(f"added dex, native library and assets/layout.zip ({count} files, {zip_mb:.1f} MB)")',
].join('\n'), 'utf8')
run(PYTHON, [addMembers, unaligned, WORK, abi, String(layoutFiles), String(layoutBytes)])
const packaged = join(WORK, 'staged.apk')
if (!existsSync(packaged)) fail('staged apk missing after adding members')

console.log('apk: aligning and signing')
const aligned = join(WORK, 'aligned.apk')
run(ZIPALIGN, ['-f', '-p', '4', packaged, aligned])
// The keystore must outlive the build directory: WORK is wiped on every run, and a keystore
// that changes per build makes every APK a different signer, so adb install -r (and any user
// upgrade) is rejected with INSTALL_FAILED_UPDATE_INCOMPATIBLE.
const keystore = join(ROOT, 'apps', 'android', '.debug.keystore')
if (!existsSync(keystore)) {
  // A throwaway debug key is generated once inside the build directory; nothing global is touched.
  run(KEYTOOL, [
    '-genkeypair', '-keystore', keystore, '-storepass', 'android', '-keypass', 'android',
    '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-dname', 'CN=Android Debug,O=Android,C=US',
  ])
}
const signed = join(OUT, 'dshm-harness-' + abi + variant + '.apk')
rmSync(signed, { force: true })
run(JAVA, ['-jar', APKSIGNER_JAR, 'sign', '--ks', keystore, '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', signed, aligned])

const size = statSync(signed).size
console.log('apk: ' + signed.slice(ROOT.length + 1) + '  ' + (size / 1024 / 1024).toFixed(1) + ' MB')
console.log('apk: install with  adb install -r "' + signed + '"')
