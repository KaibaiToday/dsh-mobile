# apps — 原生壳

两个壳共用同一份 JS 产物（`dist/dsh-mobile.hbc`）和同一份原生桥契约（`packages/bridge/src/idl.ts`）。

| 目录 | 内容 |
| --- | --- |
| `android/` | Gradle 工程：Activity/Service、JNI 入口 `tjs_run`、`Bridge.kt` 实现 |
| `ios/` | Xcode 工程：Swift 壳、`Bridge.swift` 实现、无 JIT/无 fork 的构建选项 |

## 共同约定

- 壳只做三件事：初始化运行时、注入 `__dshmNative`、承载 WebView。
- 业务逻辑一行都不写在壳里（见 [../AGENTS.md](../AGENTS.md) 的分层规则）。
- `apps/android/build/` 与 `apps/ios/build/` 不进版本库。

## 还没开始

两个壳目前只有本文件。开工前必须先完成 `packages/runtime-txiki` 的交叉编译（最高风险项）。