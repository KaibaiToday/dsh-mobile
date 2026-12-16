# 在本机用模拟器测试 ARM64 APK

在仓库根目录运行：

| 用途 | 命令 | 结果 |
| --- | --- | --- |
| 有窗口调试 | `npm run dev:arm64` | 构建、启动带窗口的 `dshm-test`，安装 ARM64 APK 并打开应用（`emulator-5562`）。 |
| 无窗口调试 | `npm run dev:arm64:headless` | 构建、启动无窗口的 `dshm-test`，安装并打开同一 APK（`emulator-5564`）；可通过 ADB 查看日志。 |
| 构建发布 | `npm run build:arm64:release` | 构建并验签 `apps/android/out/dshm-harness-arm64-v8a.apk`，不启动模拟器、不安装或上传。 |

两个调试命令都可以加 `-- --no-build` 复用已有 APK。它们只操作自己的模拟器端口，不触碰真机或其他模拟器；`install -r` 保留运行中实例的应用数据。新实例以只读方式打开原 AVD，退出后不保存本次会话改动。命令结束后会保留模拟器运行并打印日志命令。两条调试命令和发布命令共用构建目录，不要并行构建。

发布命令沿用仓库里的调试签名，供本地分发/真机覆盖安装，并非应用商店签名。如果目标设备上的包签名不同，Android 会拒绝覆盖；不要为了测试而卸载清数据。

## 从宿主机浏览器访问 Web UI

```bash
npm run dev:arm64 -- --webui
npm run dev:arm64:headless -- --webui
# 复用之前生成的 *-web-debug.apk：
npm run dev:arm64:headless -- --webui --no-build
```

任选一种。命令安装独立的可调试 APK，等待引擎启动，将模拟器的 `3080` 转发到宿主机 `127.0.0.1:3080`。请在宿主机浏览器打开终端打印的**完整启动链接**，首次访问会建立会话并跳转到不带令牌的地址。不要分享启动链接；只在可信本机和测试模拟器上使用调试包。即使模拟器的系统 WebView 过旧，也可以用宿主机的现代浏览器。

同一时间只转发一个实例。切换前执行终端打印的 `adb -s <模拟器序列号> forward --remove tcp:3080`（ADB 路径以终端输出为准），或退出原模拟器。关闭终端不会撤销转发。发布命令不接受 `--webui`，不会生成可调试包或启用转发。

## 前提

- 已按仓库工具链配置安装 SDK、JDK 和 `dshm-test`。该 AVD 的系统是 x86_64，带 ARM64 转译；真机则可直接跑 ARM64。
- 已编译 ARM64 的 txiki 引擎。缺失或改动了引擎源码时先运行 `npm run build:android -- --abi arm64-v8a`；三条 APK 命令重建的是 Host/JS、设备布局和 APK，不重编引擎。
- 应用界面需要 Android System WebView 85 或更高。如果当前镜像是 WebView 83，窗口里只能看到启动面板；引擎仍可启动，不能据此验收界面。

## 隔离设备验收

使用独立 `com.dshm.harness.fixture` 包，不覆盖用户应用数据：

```powershell
node scripts/build-apk.mjs --abi x86_64 --fixture
# 由测试操作者安装并启动独立fixture后，为其PID建立CDP转发。
node tests/smoke/android-browser-fixture.mjs --serial emulator-5554 --cdp-port 39221 --mode links
node tests/smoke/android-browser-fixture.mjs --serial emulator-5554 --cdp-port 39221 --mode picker
```

脚本会校验前台包、PID和DevTools转发身份；picker必须真实经过系统选择器，不能使用CDP直接设文件。DocumentsUI布局不匹配会明确失败。WebView最低版本检查不能为测试而降低；本地userdebug镜像可安装经过官方仓库固定commit、LFS哈希与APK验签核实的AOSP provider，再用 `cmd webviewupdate set-webview-implementation com.android.webview` 选择。该方式只用于测试模拟器，不承诺适用于release真机；固定来源与实际版本见[Android交互日志](../../logs/2026-12-12-android-browser-integration.md)。

不需要界面的协议/原生测试使用隔离随机目录与端口：

```powershell
node scripts/run-android-specs.mjs --abi x86_64 --keep
node scripts/run-android-specs.mjs --abi arm64-v8a --keep
node tests/smoke/native-request-abort.mjs emulator-5554
node tests/smoke/native-https.mjs emulator-5554
```

`--abi arm64-v8a` 在支持ARM转译的x86 AVD上通过不等于ARM真机通过。TLS测试仅使用仓库测试CA验证listener，不改变产品信任设置。

## 调试和检查

`am start` 成功表示 Android Activity 已打开，不代表引擎已就绪。等日志出现 `root context: true` 和 `entries=…` 再判断启动完成。看到 `BOOT FAILED` 时先看它之前的首条具体报错。

只测引擎时仍可直接使用 `npm run test:android -- --abi arm64-v8a --keep`；它不构建或安装 APK。底层脚本与排错路径见 [调试指南](debugging.md)。
