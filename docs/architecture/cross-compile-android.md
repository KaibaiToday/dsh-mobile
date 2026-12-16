# 交叉编译：把 txiki.js 编到 Android

目标产物：**`libtjs_core.a`** 及它依赖的静态库，供 `apps/android` 链接。

工具链整体放在仓库内的 **`.toolchain/`**（gitignored）：CMake、Ninja、Python、NDK、txiki.js 源码、
构建树和产物都在里面，删除即清理干净。路径由 `.toolchain/toolchain.json` 描述，
**脚本从不读写 PATH**，也不做任何全局安装。

## 一条命令

```bash
node scripts/toolchain.mjs               # 查看解析出的路径（先跑这个）
node scripts/setup-toolchain.mjs         # cmake / ninja / python / NDK（缺失才下载）
node scripts/fetch-txiki-deps.mjs        # txiki.js 源码 + 补齐 submodule
node scripts/build-txiki-android.mjs --abi arm64-v8a --api 28
node scripts/stage-txiki-android.mjs     # 归拢产物 + 生成 LINK.txt
node scripts/run-android-vm.mjs          # 模拟器上验证（见 android-emulator.md）
```

## 四个踩过的坑（每个都曾经让构建停住）

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| mbedtls 报 `framework/... not found` | codeload 的源码 tarball **不含** `framework` 子模块 | 改用 GitHub **release 归档** `mbedtls-3.6.7.tar.bz2`，它自带 framework |
| lws 补丁 `neither applies nor is already applied` | 补丁只对 txiki 记录的那个 commit 成立，4.3.10 标签是另一棵树 | 用 GitHub API 读子模块 SHA，按 SHA 取 codeload tarball（得到 5.1.0） |
| `Could NOT find Python3` | winget 装的 Python 没进当前进程 PATH；WindowsApps 里的 `python.exe` 是别名存根 | 装 Python 3.12 并 `-DPython3_EXECUTABLE=` 显式指定 |
| libuv `posix_spawnattr_destroy` 未声明 | `posix_spawn*` 在 Android 上自 **API 28** 才有 | `-DANDROID_PLATFORM=android-28`（Android 9+，覆盖所有在用设备） |

## 关闭的选项（以及为什么）

| 选项 | 值 | 原因 |
| --- | --- | --- |
| `BUILD_WITH_WASM` | OFF | 需要 wamr 子模块，手机端用不到 |
| `BUILD_WITH_FFI` | OFF | 需要交叉编译的 libffi |
| `BUILD_WITH_MIMALLOC` | OFF | Android 上不需要替代分配器 |
| `BUILD_WITH_GC_SECTIONS` | ON | 减小体积 |

## 链接顺序（不要自己排）

txiki 没有 install 规则，链接顺序取自它链接 `tjs` 时的 `LINK_LIBRARIES`：

```
libtjs_core.a  libqjs.a  -pthread  libuv.a  libsqlite3.a  libada.a  libminiz.a
libwebsockets.a  libmbedtls.a  libmbedx509.a  libmbedcrypto.a
libeverest.a  libp256m.a  -lm  -ldl  -latomic
```

完整清单由 `stage-txiki-android.mjs` 写到 `out/android-<abi>/LINK.txt`。

## 已验证

| 项 | 结果 |
| --- | --- |
| `libtjs_core.a` | ELF64 **AArch64**（`llvm-readelf -h` 抽查成员对象） |
| 归档总量 | 64.1 MB（12 个 .a，含 sqlite 15 MB、quickjs 11.8 MB、lws 18.7 MB） |
| `tjs` 可执行文件 | 32.9 MB，同一 ABI |
| 构建步数 | 333/333 成功 |

## 未完成

- **`tjsc` 被编成了 Android 二进制**，无法在 Windows 上运行；而预编译字节码需要**宿主**版 tjsc。
  两条出路：用 MSVC/clang 做一次宿主构建，或用 quickjs-ng 官方 `qjsc`（须与 pin 的 quickjs commit 版本一致，
  否则字节码版本不匹配）。在解决之前，运行时只用源码（`tjs_eval_module`）而不走字节码。
- x86_64 ABI 未构建（模拟器用）；同一脚本加 `--abi x86_64` 即可，尚未验证。
- iOS 需要 Xcode，本机没有。