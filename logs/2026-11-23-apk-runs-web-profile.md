---
task: apk-runs-web-profile
date: 2026-11-23
status: done
scope: android, build
---

# 让 APK 真正跑起来（默认 web profile）

## 目标

回答并解决"现在能不能打包到 arm 真机上运行、默认起 web profile"。之前 `apps/android/out/`
里那个 arm64 APK 是 11-22 的构建，既不含 11-23 的四条修复，也从未在设备上装过——
仓库里所有验证都是在 `/data/local/tmp` 下用 adb 直接跑 `tjs`，**App 路径一次都没走通过**。

## 做了什么

结论先说：**能打包，且现在能在 Android 上完整启动 web profile**。但过程中发现 APK
路径上有五个独立缺陷，其中前两个是"必挂"级别，全部是 adb 布局里被掩盖的。

### 1. 壳层拿不到环境变量（必挂）

`boot-app.mjs` 用 `globalThis.process?.env?.DSHM_BASE` 定位解包目录。实测引擎里
**没有全局 `process`**（`typeof process === "undefined"`），环境变量暴露在 `tjs.env`。
于是 BASE 永远回落到 `/data/local/tmp/dshm`，在 App 沙箱里读不到 → 启动即失败。
改为 `globalThis.process?.env ?? tjs.env`（Node 宿主下仍可用 process）。

### 2. DSH 自述清单的锚点缺失（必挂）

`dsh-app.mjs` 里 `getDshRuntimeVersion()` 读 `new URL("../package.json", import.meta.url)`，
即 **bundle 所在目录的上一级**。adb 布局恰好把 `.stage/package.json` 推到
`/data/local/tmp/package.json`（`deploy-device.mjs` 的 `DEVICE`），所以一直"能用"——
那是个 11-19 遗留的文件，不是设计。APK 里没有这一层。
修法：`MainActivity` 每次启动把 `files/package.json` 复制到 `dataDir/package.json`
（App 私有、可写），与 adb 布局同一约定；该文件在布局树之外，所以不受 build id 管，
每次启动都写。

### 3. aapt2 / AssetManager 吞掉以 `.` 开头的资产

`@earendil-works/pi-ai` 用 `dist/providers/data/.manifest.json` 做 provider 注册表。
aapt2 打包时直接丢弃，`AssetManager.list()` 也不返回这类条目，所以 `copyAssetDir` 永远
看不到它们 → `dsh-llm-pi-ai` 导入失败（`imported` 少 1）。改名会破坏按名查找的包，
改为：打包时把 26 个点文件塞进一个嵌套 `assets/hidden.zip`，运行时用 `ZipInputStream`
解到原路径。验证：`imported` 163 → 164，`[import fail]` 消失。

### 4. 每次构建的签名都不同（无法升级）

`debug.keystore` 原先生成在 `apps/android/build/`，而该目录每次构建都被 `rmSync` 清空，
于是每个 APK 都是新签名：`adb install -r` 报 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`，
用户也无法覆盖升级。移到 `apps/android/.debug.keystore`，跨构建稳定。

### 5. `install -r` 会继续跑旧 JS

原先只有 `.unpacked-v1` 一次性标记，重装后 files 目录保留、标记还在，新 assets 从不生效。
改为 build id：构建时把 `dsh-app.mjs / tjs-fs.mjs / import-map.json / boot-app.mjs` 与
全部点文件一起哈希，写 `assets/layout/build-id.txt`；启动时比对，不一致才重新解包。
重新解包只清布局子树（`node_modules / host / cjs / patches` + 根文件），
**不动 `home/`**（用户 workspace 在里面）。

> 踩坑：第一版 build id 把几个哈希拼起来再 `slice(0,16)`，实际只保留了第一个文件的
> 前缀，改了其他文件 id 不变，于是"修了但没生效"——必须整体再哈希一次。

### 6. 壳层补两个只有它能提供的信息

- `DSHM_ARCH`：`Build.SUPPORTED_ABIS[0]`（如 `arm64-v8a`），`boot-app` 映射成 Node 的
  `arch` 拼法；此前硬编码 `arm64`，在 x86_64 上跑会失真。
- `TZ`：`TimeZone.getDefault().getID()`。装的是 `installIntl({ timeZone: env.TZ })`，
  之前设备永远是 UTC（triage 遗留的"等原生壳注入"那条，至此关闭）。

### 7. 旧 WebView 白屏 -> 给出可读原因

前端产物用了 `??=` / `&&=` / `||=`（Chrome 85+）。模拟器里的 System WebView 是
Chrome 83，控制台报 `Uncaught SyntaxError: Unexpected token '='`，页面纯白。
壳层现在解析 UA 里的 `Chrome/(\d+)`，< 85 时不再加载，而是显示
"Engine ready, but Android System WebView (Chrome 83) is too old for this UI"。

## 验证

在 x86_64 模拟器（API 30）上装 **真实 APK**（不是 adb 直跑），完整链路：

```
unpacking... -> starting engine...
import-map entries: 11281 base=/data/user/0/com.dshm.harness/files
dsh web: http://127.0.0.1:3080/?token=...
ready
root context: true
entries=205 imported=164 disabled=41
```

无 `[import fail]`、无 ENOENT。截图确认 UI 区域与预期一致（本机 WebView 过旧 → 显示
版本提示而非白屏）。

arm64 交付包 `apps/android/out/dshm-harness-arm64-v8a.apk`（114.5 MB）核对：
- `assets/layout/dsh-app.mjs` 与 `dist-dsh/dsh-app.mjs` 同哈希（含 11-23 全部修复）
- `lib/arm64-v8a/libtjs.so` 是 AArch64 ELF（`e_machine = 0xb7`）
- `assets/hidden.zip` 含 26 个点文件
- `boot-app.mjs` 默认 `--profile web --port 3080`，壳从输出抓 `http://127.0.0.1:` 交给 WebView

门禁与单测：alias-map 23/23、layering / upstream / profile-rows / composition / links 全 OK、
module.spec 8/8、fs.spec 17/17。

## 遗留

- **没在 arm64 真机上跑过**（本机只有 x86_64 模拟器）。ABI 是唯一未覆盖的变量：
  引擎二进制同为 txiki 源码交叉编译产物，JS 侧与 ABI 无关。
- 旧 WebView 白屏只能靠版本门槛提示缓解；要真正支持 Chrome < 85 得把前端编译目标降到 ES2020。
- APK 里带 `@deepseek-ai/libreoffice-kit-win32-x64`（14 MB，Windows 二进制），对 Android
  无用；需要按平台裁剪 optional 依赖。
- 包体 114.5 MB，未做 assets 压缩/按需下发。
