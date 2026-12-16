---
task: 工具链搬入项目内，并在 Android 模拟器上完成首次运行验证
date: 2026-11-19
status: done
scope: toolchain, runtime, docs
---

## 目标

两件事：把此前通过 winget 全局安装的编译依赖收进项目目录、用配置文件管理路径且不动 PATH；
然后在 Android 虚拟机上真正跑一次运行时——这是整套方案缺的最后一块地基。

## 做了什么

- 把 cmake / ninja / python 复制到 `.toolchain/tools/`，后来整个工具链从 `%LOCALAPPDATA%` **移入仓库内** `.toolchain/`（同卷重命名，瞬间完成）。
- 新增 `scripts/toolchain.mjs`（唯一解析器）与 `.toolchain/toolchain.json`（唯一配置）：
  查找顺序为 `--toolchain` → `$DSHM_TOOLCHAIN_CONFIG` → `.toolchain/toolchain.json` → 旧位置；
  所有四个构建脚本改为读配置，**不再硬编码路径、不读 PATH**。
- 从 `HKCU\Environment` 的 PATH 中只移除自己新增的两条（CMake、Ninja），保留原有的 GitHub.cli 与 uv；
  并用 `winget uninstall` 卸掉 Kitware.CMake / Ninja-build.Ninja / Python.Python.3.12。
- 新增 `scripts/setup-toolchain.mjs`、`scripts/install-android-sdk.mjs`、`scripts/run-android-vm.mjs`。
- 构建 x86_64 变体（模拟器用）与 arm64-v8a（真机用）。

## 验证

```
$ node scripts/toolchain.mjs
  config  <.toolchain>\toolchain.json
  cmake   ...tools\cmake\bin\cmake.exe  cmake version 4.4.4
  ninja   ...tools\ninja\ninja.exe  1.13.2
  python  ...tools\python\python.exe  Python 3.12.10

$ node scripts/build-txiki-android.mjs --clean --api 28   # arm64
[333/333] Linking CXX executable tjs        EXIT=0
$ node scripts/build-txiki-android.mjs --abi x86_64 --api 28
[333/333] Linking CXX executable tjs        EXIT=0

$ node scripts/run-android-vm.mjs
booted: android 11 (x86_64) in 33 s
# tjs 26.11.0
ok engine-version-reachable / engine-versions-object / console / text-encoder-roundtrip
ok structured-clone / crypto-random-uuid / json-large / libuv-timer-await / fs-roundtrip
checks: 9, failures: 0
RESULT PASS
```

三个耗时最久的坑（都不是业务代码问题）：

1. **下载被限速到不可用**。`dl.google.com` 直连超时，Adoptium JDK 只有 83 KB/s。
   实测腾讯镜像 `mirrors.cloud.tencent.com/AndroidSDK/` 有 **10.55 MB/s**（88 倍），改镜像优先后 2 GB 几分钟下完。
2. **sdkmanager 需要 JDK**。干脆绕开：解析 Google 的 `repository2-3.xml` / `sys-img2-3.xml` 拿到直链，
   自己按 SDK 目录布局解压；AVD 也只是两个 ini 文件，手工写。整条 SDK 安装链路**零 Java 依赖**。
3. **解压层级与 SDK 期望不符**。`platform-30_r03.zip` 里是 `android-11/`、系统镜像是裸文件而非 `x86_64/`，
   导致 `android.jar` / `system.img` 不在正确位置；已按 `strip` 规则修正并记录。

另外脚本层面两个小错：`tjs` 需要 `run` 子命令（`tjs run smoke.js`）；`print()` 不是 tjs 的全局函数。

## 遗留

- 模拟器验证用的是 x86_64 构建；**arm64 真机尚未验证**（没有设备）。
- `tjsc` 仍是被编成 Android 二进制的，宿主侧字节码预编译依旧未解决。
- SDK 组件版本是写死在脚本里的（emulator 16916650、sysimg x86_64-30_r16），上游轮换时要手动更新。
- `.toolchain` 现在约 5 GB（含 NDK 2.2 GB、系统镜像 1.4 GB），已加入 .gitignore。