---
task: 修复 ARM64 APK 的 CJS 包装器路径
date: 2026-11-24
status: done
scope: build
---

## 目标
- 修复 OnePlus PJD110 / API 35 首启完成解包后无法加载 semver、ws、yaml 等运行时模块的问题。

## 做了什么
- 真机在 1051 ms 解包完 11188 个文件；报错发生在插件导入阶段。APK 启动器重定位了 import map，但生成的 CJS 包装器内部仍直接导入 ADB 专用路径。
- 让生成的 CJS 包装器通过相对路径导入和重导出同目录的 bundle；ADB 布局与 APK 布局都保持两个文件同目录，不修改上游。

## 验证
- `node scripts/stage-device-layout.mjs`：`import map entries: 8986`。
- `node scripts/build-apk.mjs --abi arm64-v8a`：`build id 39eda8fe3df602c8 (11188 files, 113.1 MB)`，最终包 42.0 MiB。
- 使用工具链 Python `zipfile` 检查签名 APK 内的 `assets/layout.zip`：`portable wrapper links verified: 41`，包含真机报错涉及的 6 个包装器。
- `adb -s emulator-5554 install -r --abi arm64-v8a ...`：`Success`；启动日志：`unpacked 11188 files in 4372 ms`，`root context: true`，`entries=205 imported=164 disabled=41`；未出现旧 CJS 路径错误。
- `node scripts/check-layering.mjs`、`node scripts/verify-upstream-pristine.mjs`、`node build/alias-map.mjs`、`node scripts/check-profile-rows.mjs`、`node scripts/check-profile-composition.mjs`、`node scripts/check-links.mjs` 通过：`layering OK`、`upstream pristine OK`、`0 unmapped`、`all profile rows still exist upstream`、`composition OK`、`links OK`。
- `adb -s emulator-5554 shell ls -ld /data/local/tmp/dshm/cjs ...`：确认旧测试目录和可读的 `semver-bundle.mjs`、`ws-bundle.mjs`、`yaml-bundle.mjs` 仍在，时间为 11-23；APK 覆盖安装不会清理 ADB 目录。未清理模拟器数据或重跑旧包对照。

## 遗留
- 修复包待在原 API 35 真机复测。API 30 模拟器有旧版 WebView，无法替代真机完整界面验证。
