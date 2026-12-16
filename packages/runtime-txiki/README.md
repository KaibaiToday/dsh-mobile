# @dshm/runtime-txiki — 宿主运行时

这一层负责两件事：**把 QuickJS 变成能跑 DSH 的引擎**，以及**固定运行时的版本**。

## 现状

| 项 | 状态 |
| --- | --- |
| 引擎全局补齐（`src/globals.ts`） | ✅ 已实现，Node + QuickJS 双引擎 12/12 通过 |
| 转译流水线（`build/transpile-runtime.mjs`） | ✅ 产出 `dist-runtime/` 纯 ESM |
| 双引擎测试（`scripts/run-engine-tests.mjs`） | ✅ 同一份 spec 跑两个引擎并对比 |
| txiki.js 交叉编译（Android/iOS） | ❌ 未开始（缺 NDK，见下） |
| 字节码（qjsc） | ❌ 未开始 |

## 引擎必须补的全局

`installEngineGlobals()` 只装**缺的**，不覆盖引擎已有的（txiki.js 自带 fetch/timers/Crypto/Streams，
覆盖它们会让两个宿主行为分叉）。

| 全局 | QuickJS 裸跑 | 谁提供 | 备注 |
| --- | --- | --- | --- |
| `Event` / `EventTarget` | ❌ | 本包 | AbortSignal 依赖它 |
| `AbortController` / `AbortSignal`（含 `timeout`/`any`/`throwIfAborted`） | ❌ | 本包 | `timeout` 需要定时器注入 |
| `TextEncoder` / `TextDecoder` | ❌ | 本包 | 只做 UTF-8；其它 label 报 `RangeError` |
| `URL` / `URLSearchParams` | ❌ | 本包 | 子集：绝对/相对解析、常用属性；**不做** IDNA 与百分号编码规范化 |
| `structuredClone` | ❌ | 本包 | 支持 Map/Set/Date/RegExp/TypedArray/ArrayBuffer |
| `crypto.getRandomValues` / `randomUUID` | ❌ | 本包 + 宿主熵源 | **没有熵源就抛错**，不退回 `Math.random` |
| `setTimeout` / `clearTimeout` | ❌ | txiki.js / 宿主注入 | 裸 QuickJS 没有，`AbortSignal.timeout` 会抛明确错误 |
| `fetch` / `WebSocket` / `TextEncoder`(txiki) | ❌ | txiki.js | 本包不提供 |

## 两条硬性约定

1. **不静默降级**。缺熵源、缺定时器都抛带成因的错误，而不是给一个"看起来能跑"的实现。
   安全相关的降级（随机数）尤其不能悄悄发生。
2. **幂等安装**。`installEngineGlobals()` 可以在测试里 `force: true` 覆盖，生产路径永远只补缺。

## 交叉编译（未开始）

本机没有 C/C++ 工具链（`cl`/`clang`/`gcc`/`cmake`/`ninja` 全缺），也没有 Android SDK/JDK，
所以 `libtjs.a` 的构建**不是在开发机上做的**，需要在 CI 或装了 NDK 的机器上跑。

计划（详见 [docs/architecture/build-pipeline.md](../../docs/architecture/build-pipeline.md)）：

| 产物 | 目标 | 怎么来 |
| --- | --- | --- |
| `libtjs.a` | `android-arm64`、`android-x86_64` | NDK toolchain + txiki.js `make` |
| `libtjs.a` | `ios-arm64`、`ios-sim` | Xcode + 关闭 JIT 的 qjs 构建选项 |
| `qjsc` | 宿主工具（x64） | 同一次构建的 host 变体，用于预编译字节码 |

`VERSION` 记录 pin 的 commit；CI 必须从这个 SHA 构建，不接受手工产物。

## 怎么验证

```bash
node build/transpile-runtime.mjs      # TS -> dist-runtime/
node scripts/run-engine-tests.mjs     # node + quickjs 并排跑同一份 spec
```

输出：

```
== node ==
  checks: 12, failures: 0, pass: true
== quickjs ==
  checks: 12, failures: 0, pass: true
RESULT PASS (node + quickjs)
```
