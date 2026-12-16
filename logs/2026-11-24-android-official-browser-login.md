---
task: Android 官方账号授权交给系统浏览器
date: 2026-11-24
status: done
scope: build
---

## 目标
- 避免在 App 的单 WebView 中运行官方授权和公告页面，保留用户确认、PKCE 及本机回调机制。

## 做了什么
- `OfficialBrowserLogin` 为同一启动 loopback 来源、由用户手势发起的登录窗口提供临时子 WebView；拦截之后的异步导航，不允许子 WebView 联网。
- 仅将精确匹配官方 HTTPS origin 与 `/dsh/authorize` 路径的链接交给系统浏览器，查询串原样传递且不记录。没有改变上游、公告确认、凭据或回调路径。

## 验证
- `node scripts/build-apk.mjs --abi arm64-v8a`：构建并签名成功，42.0 MiB。JS 布局 ID 仍为 `c09cd26c9bb72a67`，此次变化在 Java 壳。`apksigner verify --verbose ...` 显示 `Verifies` / v3 true；APK SHA-256 `56450dd9988fe916e64d8845c932feed9d690ee9594bfa902d92cb095e871940`。
- `adb -s emulator-5554 install -r --abi arm64-v8a ...`：`Success`。`adb ... shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.APP_BROWSER`：在测试模拟器解析为 Chrome。
- 六项仓库门禁通过：`layering OK`、`upstream pristine OK`、`0 unmapped`、`composition OK`、`links OK`。`node --test tests/smoke/http-websocket-upgrade.test.mjs tests/smoke/managed-websocket.test.mjs tests/smoke/mobile-presets.test.mjs`：`pass 5`。
- 临时仪器测试在安装的 APK 真 WebView 上执行真实点击、打开空白窗口，再异步 `location.replace`。捕获恰好一个匹配官方 URL 的浏览器 Intent（未实际访问官网）；错误域名、路径和 loopback 来源均未触发 Intent。

## 遗留
- 真机上的官网公告确认、账号登录及 OAuth 回调未使用真实账号验证。
