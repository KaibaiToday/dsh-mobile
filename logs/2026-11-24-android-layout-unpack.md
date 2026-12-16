---
task: 瘦身 ARM64 APK 并加固首次启动解包
date: 2026-11-24
status: done
scope: build
---

## 目标
- 缩小 APK 与首次落盘量，在不改上游的前提下使解包可诊断、可重试。

## 做了什么
- 裁剪 FormatJS locale 数据和 LibreOffice 平台 payload，保留时区入口，按实际 staging 树生成通配导入映射。
- 将布局和点文件放进单个 ZIP，外层 APK 不重复压缩；完整布局内容哈希用来判定是否需要更新。
- Java 壳流式解压，核对文件数和字节数后通过临时标记重命名提交；保留 home，独立报告 dataDir manifest 写入错误。
- 启动面板报告进度和异常，支持复制日志并尽力落盘；不记录带启动令牌的本机 URL。

## 验证
- `node scripts/stage-device-layout.mjs`：`import map entries: 8986`。
- `node scripts/build-apk.mjs --abi arm64-v8a`：`8b430d7228713138 (11188 files, 113.1 MB)`，`layout.zip` 31.5 MiB，签名 APK 42.0 MiB。
- `adb -s emulator-5554 install -r --abi arm64-v8a ...`：`Success`，`dumpsys package` 显示 `primaryCpuAbi=arm64-v8a`。覆盖安装后 `unpacked 11188 files in 4447 ms`，同版本重新启动 `layout up to date (8b430d7228713138)`，引擎读取 8986 条映射，随后输出 `dsh web: [local URL redacted]`、`root context: true`；UI 层级能看到 `Copy Log` 按钮和启动日志。
- `node scripts/check-layering.mjs`：`layering OK`；`node scripts/verify-upstream-pristine.mjs`：`upstream pristine OK`；`node build/alias-map.mjs`：23 模块、0 未映射；`node scripts/check-profile-rows.mjs`：所有行仍存在；`node scripts/check-profile-composition.mjs`：`composition OK`；`node scripts/check-links.mjs`：`links OK`。

## 遗留
- 尚未在报错真机上复测。测试模拟器是 API 30 x86_64 加 ARM64 转译，WebView 83 低于当前前端要求；应用专用外部目录实测不能由 ADB shell 直接读取，因此首选屏幕上的 Copy Log。
- 未验证 Office 预览或任意 locale 的功能性；裁剪以移动端启动路径为目标。
