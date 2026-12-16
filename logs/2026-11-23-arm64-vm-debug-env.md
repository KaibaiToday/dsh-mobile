---
task: arm64-vm-debug-env
date: 2026-11-23
status: done
scope: android, toolchain, build
---

# 布置 arm64 Android 调试环境

## 目标

在 x86_64 Windows 主机上搭建能跑 arm64-v8a 产物的 Android 调试环境，用于验证此前
"已构建但未在 arm 上验证" 的 arm64 `tjs` / APK。

## 做了什么

### 1. 装了 arm64 系统镜像和 AVD（但本机用不了）

`install-android-sdk.mjs` 增加 `--abi arm64-v8a` / `--avd`，从腾讯云镜像下载 API 30
google_apis arm64-v8a 镜像（1.2 GB zip / 3.1 GB system.img）并创建 `dshm-test-arm64` AVD。
顺手修了 extractor：Git Bash 的 GNU tar 读不了 zip，改用 `unzip`；系统镜像必须保留
顶层 `<abi>/` 目录（`strip: null`），否则 marker 路径对不上。

**结论：这条路在本机被模拟器硬限制堵死。** 直接启动报：

```
FATAL | Avd's CPU Architecture 'arm64' is not supported by the QEMU2 emulator
       on x86_64 host. System image must match the host architecture.
```

查证：QEMU2 对 API >= 28 的 guest/host 架构不匹配直接 APANIC，只有 API <= 27 才允许
arm64 guest；而我们的 `tjs` 因 libuv 的 `posix_spawn` 依赖，最低 API 28。二者无交集，
且官方仓库已不再提供放宽该检查的旧版 emulator。镜像/AVD 保留，供将来换 arm64 主机使用。

### 2. 改用 x86_64 镜像内置的 ARM64 二进制转译（可用方案）

`adb devices -l` 显示 `device:generic_x86_64_arm64`，`ro.product.cpu.abilist` 含
`arm64-v8a` —— google_apis x86_64 镜像带 `libndk_translation`。实测把 arm64 `tjs`
推进 `/data/local/tmp/dshm/tjs-arm64` 后可直接执行：

```
$ adb shell /data/local/tmp/dshm/tjs-arm64 --version
v26.11.0
$ adb shell "cd /data/local/tmp/dshm && ./tjs-arm64 run smoke.js"
checks: 9, failures: 0
RESULT PASS
```

**语义要说清：guest 内核是 x86_64，被测试的可执行文件确实是 arm64-v8a，只是由转译层执行。**
要测未转译的 arm64 仍需真机。

### 3. 脚本与构建修正

- `run-android-vm.mjs --abi arm64-v8a` 现在专指"x86_64 guest + 执行 arm64 二进制"：
  推 `tjs-arm64`、校验 `abilist` 含 `arm64-v8a`、输出明确标注 via ARM64 translation；
  `--abi x86_64` 原行为不变。
- `package.json` 加 `npm run dev:arm64`。
- **重建了 arm64 `tjs`**：旧二进制是 11-19 构建的，早于 11-20 的 `tjsSync` 同步 fs 补丁。
  增量重建后实测 `typeof tjsSync === 'object'`、`tjsSync.readFileSync` 可用，smoke 全过。
  这是 arm64 APK 启动报 `ReferenceError: tjsSync is not defined` 的根因。

## 验证

```
$ npm run dev:arm64
starting emulator dshm-test (x86_64, running arm64-v8a via ARM64 translation)
booted: android 11 (x86_64) in 29 s
ARM64 translation available (x86_64,x86,arm64-v8a,armeabi-v7a,armeabi)
--- running arm64-v8a binary on device ---
checks: 9, failures: 0
RESULT PASS
RESULT PASS (arm64-v8a via ARM64 translation)

$ node scripts/run-android-vm.mjs          # x86_64 回归
RESULT PASS (x86_64)
```

APK 侧：旧 arm64 APK 能 `adb install -r` 成功并能启动 MainActivity，但因内嵌旧 `tjs`
而报 `tjsSync is not defined`；同一模拟器上 x86_64 APK 完整启动（web 服务 3080、
`entries=205 imported=164 disabled=41`），说明环境本身没问题。

## 遗留

- arm64 APK 尚未用重建后的 `tjs` 重新打包：`build-apk.mjs` 开头对 `apps/android/build`
  做递归删除，被环境的安全门禁拦下（`SAFE_DELETE_BULK_CONFIRM_REQUIRED`，9999 个文件）。
  需要用户确认后再执行 `node scripts/build-apk.mjs --abi arm64-v8a`。
- arm64 系统镜像（3.1 GB）与 zip（1.2 GB）占用约 4.4 GB，仅 arm64 主机可用。
- Git Bash 里 `adb shell chmod 755 /data/...` 会被 MSYS 路径转换破坏，需
  `export MSYS_NO_PATHCONV=1`（脚本内用 execFileSync 直接起 adb，不受影响）。
