---
task: 整理 ARM64 APK 调试与发布命令
date: 2026-11-24
status: done
scope: build, docs
---

## 目标
- 用三个 npm 命令区分有窗口调试、无窗口调试与 ARM64 本地发布，清掉被替代的启动别名。

## 做了什么
- `dev:arm64` 与 `dev:arm64:headless` 共享 APK 构建，分别使用 `emulator-5562` 和 `emulator-5564`，只覆盖安装指定模拟器，不清数据。`--no-build` 可复用 APK。保留底层脚本及引擎测试入口。
- `build:arm64:release` 重建 Host、应用、FS provider 与设备布局，再打包并验签；沿用仓库调试签名以便本地覆盖安装，不启动模拟器或上传。SDK 工具不再重写 PATH。
- 首次完整构建的压缩器报告 0 条，而签名仍成功；增加 ZIP 条数与解压字节数校验，布局树缺失或打包不全即中止。Windows `adb emu avd name` 返回 CRCRLF，按空白切分后保留目标 AVD 校验。

## 验证
- `node scripts/android-arm64.mjs release` 重跑：build id `f87968179d6b74ab`，归档 `11190 files`，APK `41.9 MB`，验签通过。Python 独立核验 APK 内 `11190 files / 118300304 bytes`、ARM64 引擎、共享 app-boot，且无诊断探针。
- `node scripts/android-arm64.mjs window --no-build` 与 `node scripts/android-arm64.mjs headless --no-build`：两个模式分别启动专用端口，复测安装均 `Success`、Activity 均 `Status: ok`，两个实例均 `root context: true`、`entries=207 imported=166 disabled=41`；有窗口 QEMU 的窗口句柄非零，无窗口进程句柄为零。
- 针对 `package.json` 映射执行三个 `--help`；`release --no-build` 正确拒绝。两个构建脚本 `node --check` 通过；`node --test tests/smoke/mobile-app-boot-identity.spec.mjs` 1 pass。前后六项门禁通过，含 `upstream pristine OK`、`composition OK`、`links OK`。

## 遗留
- 本机 AVD 的 WebView 83 低于应用壳要求的 85，已验安装和引擎启动，未验完整 Web UI。保留 `emulator-5562` 有窗口实例；已向 `emulator-5564` 发正常关闭指令。
