---
task: 在现有 Android 模拟器部署欢迎确认修复包
date: 2026-11-24
status: done
scope: test
---

## 目标
- 在模拟器安装并启动 ARM64 修复包，保留已有应用数据。

## 做了什么
- 复用已启动的 `dshm-test`（`emulator-5554`），没有停机或清理应用数据。当前 APK 哈希与之前的交付记录不同，检查了包内模块与工作区构建一致、未带诊断探针。

## 验证
- `adb -s emulator-5554 shell getprop sys.boot_completed` → `1`；`getprop ro.product.cpu.abilist` 包含 `arm64-v8a`。APK build id `9cccabe5c249743f`，`apksigner verify --print-certs` 通过。
- `adb -s emulator-5554 install -r --abi arm64-v8a apps/android/out/dshm-harness-arm64-v8a.apk` → `Success`；`adb -s emulator-5554 shell am start -W -n com.dshm.harness/.MainActivity` → `Status: ok`；`dumpsys activity activities` 确认 MainActivity 在前台。
- `adb -s emulator-5554 logcat -d -s DSH:I` → `root context: true`、`entries=207 imported=166 disabled=41`。

## 遗留
- 模拟器保持运行；现有实例为无窗口模式，系统 WebView 83 也低于应用界面最低要求 85。本轮未在模拟器上验证欢迎弹窗交互。
