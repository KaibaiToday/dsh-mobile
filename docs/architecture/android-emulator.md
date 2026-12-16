# 在 Android 模拟器上验证运行时

目标不是"跑一个 demo"，而是拿到**真实目标系统上的第一条运行证据**：QuickJS 解释器、libuv 事件循环、
文件 I/O、加密随机数在 Android 上都工作。桌面的单元测试证明不了这一点。

## 一条命令

```bash
node scripts/install-android-sdk.mjs      # SDK + AVD（无 Java）
node scripts/build-txiki-android.mjs --abi x86_64 --api 28
node scripts/run-android-vm.mjs           # 启动、推送、运行、报告
```

## 结果

```
booted: android 11 (x86_64) in 33 s
# tjs 26.11.0
ok   engine-version-reachable
ok   engine-versions-object
ok   console
ok   text-encoder-roundtrip
ok   structured-clone
ok   crypto-random-uuid
ok   json-large
ok   libuv-timer-await          <- libuv 在 Android 上工作
ok   fs-roundtrip              <- 真实文件 I/O
checks: 9, failures: 0
RESULT PASS
```

## 更关键的一步：host 层 spec 也在 Android 上通过

烟测只证明 tjs 能用；真正要证明的是**我们写的兼容层在目标系统上行为正确**。
做法是把每个 spec 用 esbuild 打成自包含单文件，推到设备上跑，verdict 必须与桌面上完全一致：

```bash
node build/bundle-spec.mjs --all        # dist-android/*.mjs
node scripts/run-android-specs.mjs      # 推送 + 运行 + 汇总
```

```
spec              checks  fail  verdict
----------------------------------------------
events.mjs            10     0  PASS
globals.mjs           12     0  PASS
os.mjs                19     0  PASS
path.mjs             503     0  PASS
timers.mjs             9     0  PASS
util.mjs              16     0  PASS

RESULT PASS (android x86_64)      # 569 checks, 0 failures
```

`path.mjs` 的 503 项是拿真实 Node 冻出来的期望值——也就是说，**Android 上的 `node:path` 语义与 Node 逐条一致**。

## 为什么必须用 x86_64 构建

模拟器是 x86_64 虚拟机，`arm64-v8a` 的二进制在这里跑不了。所以验证明智地分两条：

| ABI | 用途 | 产物 |
| --- | --- | --- |
| `x86_64` | 模拟器验证 | `.toolchain/build/txiki-android-x86_64/tjs`（31.1 MB） |
| `arm64-v8a` | 真机 | `.toolchain/out/android-arm64-v8a/lib/*.a`（64.1 MB） |

两个 ABI 都由同一个脚本产出，只是 `--abi` 不同。

## 三个环境障碍（都不是代码问题）

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `sdkmanager` 要 JDK，而 Adoptium 下载只有 83 KB/s | 该源在本网络被限速 | 放弃 sdkmanager，改为解析 Google 的 `repository2-3.xml` 直接下载并按 SDK 目录布局解压——**完全不需要 Java** |
| `dl.google.com` 直连超时（0.12 MB/s 甚至 0） | 网络到 Google CDN 被限速 | 改用腾讯镜像 `mirrors.cloud.tencent.com/AndroidSDK/`，实测 **10.55 MB/s**（88 倍） |
| 解压后 `system.img` / `android.jar` 不在 Android 期望的位置 | zip 内层级与 SDK 布局不同（`x86_64/`、`android-11/`） | 安装器按 `strip` 规则重排；已修正并在文档记录 |

## AVD 手工创建

`avdmanager` 同样是 Java 程序，但 AVD 本质只是两个 ini 加一个数据目录，所以安装器直接写：

- `<sdk>/avd/dshm-test.ini`（指向 `avd/dshm-test.avd`，`target=android-30`）
- `<sdk>/avd/dshm-test.avd/config.ini`（`hw.cpu.arch=x86_64`、`image.sysdir.1=system-images/android-30/google_apis/x86_64/`）

## 硬件加速

```
emulator -accel-check
WHPX(10.0.26200) is installed and usable.
```

AMD Ryzen 5 5600X + 已启用的 Windows Hypervisor Platform，冷启动 33 秒。

## 注意事项

- 模拟器与 AVD 都在 `.toolchain/`（gitignored），不污染系统。
- `tjs` 的 CLI 需要子命令：`tjs run <file>`，不是 `tjs <file>`。
- `print()` 不是 tjs 的全局函数，脚本里用 `console.log`。
- 引擎版本走 `tjs.version` / `tjs.engine.versions`，没有裸 `version()`。
