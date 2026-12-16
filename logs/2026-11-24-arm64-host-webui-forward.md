---
task: 为 ARM64 调试命令添加宿主浏览器 Web UI 转发
date: 2026-11-24
status: done
scope: build, test, docs
---

## 目标
- 窗口与无窗口调试都可以按需将工作端口映射到宿主机，用现代浏览器访问，不影响正式 APK。

## 做了什么
- 两个调试入口接受 `--webui`，同端口转发 `127.0.0.1:3080`；显式检查本地 ADB 及回环监听，不覆盖其他实例占有的映射。发布入口拒绝此选项。
- 仅独立 `*-web-debug.apk` 标记为 debuggable。Shell 把当前进程启动 URL 写入应用私有的 `no_backup`；指定模拟器上的 `adb run-as` 读取后删掉文件。正式包不写凭据，logcat 和导出启动日志依旧脱敏。宿主终端把认证 URL 交给用户，浏览器依旧由原 DSH 认证，不绕过 token 与 cookie。

## 验证
- `node scripts/build-apk.mjs --abi arm64-v8a --web-debug`：11190 文件，41.9 MB，独立输出；`aapt2 dump badging` 仅调试包含 `application-debuggable`，两包都是 ARM64。`node --check` 两脚本通过；`node scripts/android-arm64.mjs release --webui` 明确拒绝。
- 变更前后六项门禁通过：`layering OK`、`upstream pristine OK`、`23 modules … 0 unmapped`、profile 行通过、`composition OK`、`links OK`。
- 对 `window --webui --no-build` 和 `headless --webui --no-build` 分别做宿主端协议探针：无认证请求 `401`，启动 URL `303 + cookie`，认证页面 `200`，WebSocket 握手成功，私有交接文件已删除。两轮都未输出真实令牌。首次在同一 HTTP 客户端进程里切换映射后遇到 `ECONNABORTED`，无窗口模式用独立进程与新连接复测通过。

## 遗留
- 验证了实际 HTTP 和 WebSocket 链路，未人工点击宿主浏览器界面；测试端口转发已撤销。
