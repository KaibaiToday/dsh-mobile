---
task: 在 PC 模拟器复验 Android 返回和登录弹窗
date: 2026-11-24
status: done
scope: test
---

## 目标
- 使用 PC 已连接的 Android 模拟器验证实际 APK，区分可离线验证的行为与真机账号流程。

## 做了什么
- 覆盖安装 ARM64 APK 并启动；独立仪器 APK 用两个离线页面测试生产 MainActivity 的 WebView 历史，再用真实点击触发 `window.open('about:blank', '_blank')`。
- 未修改正式 APK、源码或真实账户；卸载测试 APK并清除工作区临时产物。

## 验证
- `adb -s emulator-5554 shell dumpsys webviewupdate`：`com.google.android.webview 83.0.4103.106`。
- `adb ... install -r --abi arm64-v8a ...` 成功；启动 `logcat` 读到 `layout up to date (084dbb4913f557f7)`、`root context: true`、`entries=207 imported=166 disabled=41`。
- `adb ... shell am instrument -w -e noWindowAnimation true com.dshm.pccheck/.Smoke`：`history-back="one"`；点击后 `popup-result` 的 `url` 为 `about:blank`，即原 WebView 被导航而未留下可用的独立窗口。首轮只用 pushState 的测试页未能建立 Android 可回退历史，最终改为两次真实加载确认。
- `node tests/engine/timer-handles.spec.mjs`：`timer handles, cancellation, callback arguments and idempotence OK`。

## 遗留
- WebView 83 不满足正式界面要求。未用真实凭据，不声称通过完整 OAuth 或在线模型端到端测试；未验证正式 SPA 内每个路由的返回体验。
