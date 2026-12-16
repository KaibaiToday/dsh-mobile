---
task: 引擎适配第一步：QuickJS 全局补齐 + 双引擎验证
date: 2026-11-19
status: partial
scope: runtime, tests, build
---

## 目标

开始引擎适配。本机没有 C/C++ 工具链，也没有 Android SDK/JDK，**交叉编译做不了**，
所以先做不依赖编译的那一层：把 QuickJS 缺的 Web/引擎全局用纯 JS 补齐，并在真实 QuickJS 上验证。

## 做了什么

- `packages/runtime-txiki/src/globals.ts`：实现 Event/EventTarget、AbortController/AbortSignal
  （含 `timeout`/`any`/`throwIfAborted`）、TextEncoder/TextDecoder（UTF-8）、URL/URLSearchParams（子集）、
  `structuredClone`、`crypto.getRandomValues`/`randomUUID`。原则是**只补缺的**，不覆盖 txiki 已有能力。
- 熵源与定时器改为**显式注入**（`InstallOptions.entropy` / `.timers`）：没有熵源就抛错，
  不退回 `Math.random`；裸 QuickJS 没有定时器，`AbortSignal.timeout` 会抛带成因的错误。
- `build/transpile-runtime.mjs`：tsc 产出 `dist-runtime/` 纯 ESM（引擎能直接加载）。
  tsconfig 打开 `allowImportingTsExtensions` + `rewriteRelativeImportExtensions`，保持仓库的 `.ts` 导入约定。
- `tests/engine/globals.spec.mjs`：12 项断言，**同一份文件**在 Node 与 QuickJS 上跑。
- `scripts/run-engine-tests.mjs`：并排跑两个引擎并对比结果。

## 验证

```
$ node build/transpile-runtime.mjs && node scripts/run-engine-tests.mjs
== node ==     checks: 12, failures: 0, pass: true
== quickjs ==  checks: 12, failures: 0, pass: true
RESULT PASS (node + quickjs)
```

踩到的三个坑（都已修，并写进注释）：

1. `qjs` 解析相对 import 用的是**进程 cwd**，不是模块所在目录——所以 runner 必须 `cwd` 到 spec 目录，
   且参数只能写 `globals.spec.mjs`，不能写相对路径。
2. 本机沙箱禁止管道 stdio（spawn 捕获输出会 EPERM），runner 改成把输出重定向到文件再读回。
3. Node 的 `crypto` 是**只读 getter**，`globalThis.crypto = x` 会抛错；改用 `defineProperty`，
   并对不可配置的宿主优雅放弃（保留宿主实现）。

## 遗留

- **交叉编译未做**：需要 NDK / Xcode，本机不具备。`runtime-txiki/VERSION` 还是 TODO。
- URL 是子集：不做 IDNA、不做百分号编码规范化；`URLSearchParams` 的 `+` 处理只覆盖常见路径。
  上游若依赖完整 WHATWG 语义，需要换实现（或接平台 URL）。
- 只补了 10 个全局；`fetch`/`WebSocket`/`ReadableStream` 依赖 txiki.js，裸 QuickJS 上没有。
- 下一步应当实现 `node:path`（tier 0 里唯一纯函数模块），用同样的双引擎 spec 模式。