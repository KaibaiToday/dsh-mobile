---
task: 把 txiki.js 交叉编译到 Android（arm64-v8a）
date: 2026-11-19
status: done
scope: runtime, build, docs
---

## 目标

这是整套方案里风险最高的一步：如果 txiki.js 编不到手机上，后面所有 host 兼容层都是空谈。
此前一直以"本机没有 C/C++ 工具链"为由搁置，本轮把工具链装起来兑现它。

## 做了什么

- `scripts/download-toolchain.mjs`：NDK r27c（782 MB）+ txiki.js 源码，装到 `%LOCALAPPDATA%\dshm-toolchain`（不进仓库）。
- `scripts/fetch-txiki-deps.mjs`：补齐 6 个空 submodule（codeload tarball 不带子模块）。
- `scripts/build-txiki-android.mjs`：CMake + Ninja + NDK toolchain 交叉编译。
- `scripts/stage-txiki-android.mjs`：归拢 12 个静态库到 `out/android-arm64-v8a/lib`，并生成 `LINK.txt`。
- `packages/runtime-txiki/VERSION`：钉住 txiki commit 与全部子模块 SHA。
- `docs/architecture/cross-compile-android.md`：四个坑的处理与链接顺序。

## 验证

```
[333/333] Linking CXX executable tjs
artifacts:
  libtjs_core.a          4785 KB
  deps/quickjs/libqjs.a  11768 KB
  deps/libuv/libuv.a      2127 KB
  deps/libwebsockets/... 18668 KB
  deps/sqlite3/...       14995 KB
  ...
llvm-readelf -h <member.o>:  Class: ELF64   Machine: AArch64
staged: 64.1 MB in out/android-arm64-v8a
```

四个阻塞点（都已解决，全部记进文档）：

1. **mbedtls 的 `framework/` 子模块缺失**。codeload 源码 tarball 不带它，mbedtls 直接 FATAL。
   改用 GitHub **release 归档** `.tar.bz2`——只有它自带 framework。
2. **libwebsockets 补丁打不上**。txiki 在 `patches/` 里带了 8 个 lws 补丁，只对它所记录的那个 commit 成立；
   我先用 4.3.10 标签，补丁上下文对不上直接失败。改成从 GitHub API 读子模块 SHA、按 SHA 取 tarball（实际是 5.1.0）。
3. **找不到 Python3**。winget 装的 Python 没进当前进程 PATH，而 `WindowsApps\python.exe` 是别名存根（`--version` 无输出）。
   装 Python 3.12.10 并用 `-DPython3_EXECUTABLE=` 显式传入。
4. **libuv 的 `posix_spawn*` 未声明**。这组 API 在 Android 上自 **API 28** 才有，原先定的 24 编不过。
   提到 android-28（Android 9+，覆盖所有在用设备）。

## 遗留

- **`tjsc` 被编成了 Android 二进制**，Windows 上跑不了；而预编译字节码需要宿主版 tjsc。
  暂时先不用字节码，运行时直接加载源码（`tjs_eval_module`）。这是下一步要解决的。
- x86_64 ABI 未构建（模拟器用）。
- iOS 需要 Xcode，本机不具备。
- 构建产物在仓库外，CI 需要同样的四个脚本才能复现——还没接进 workflow。