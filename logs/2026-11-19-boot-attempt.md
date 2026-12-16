---
task: 第一次真正调用 runProfile（引导链路打穿到 DSH 内部）
date: 2026-11-19
status: partial
scope: smoke, providers
---

## 目标

上一轮的结论是"能加载 ≠ 能启动"。这一轮把 provider 接上，真的调用 `runProfile`，
让失败点从"我们的代码"推进到"DSH 自己的启动逻辑"。

## 做了什么

- `tests/smoke/fs-provider-node.mjs`：把 Node 真实 fs 包成 provider 契约（异步 + 同步两面）。
  这就是手机端 `fs-mobile` 要实现的同一个接口，桌面只是换后端。
- `tests/smoke/boot-dsh.mjs`：装 provider → import 打包产物 → 调 `runProfile`。
- 读了官方类型拿到真实契约（`RunProfileOptions`），而不是继续猜：
  `{ environment, profile, patchFiles, args }`。顺带发现快照要用
  `createLaunchEnvironmentSnapshot([{ source: 'process', values }])`，它没被 profile-boot 再导出。

## 验证

```
$ node tests/smoke/boot-dsh.mjs
snapshot created; DSH_HOME=C:\...\dshm-boot-F5WKGx
FAILED at runProfile: node:fs has no provider: call setFileSystemProvider() during boot
  at mkdirSync (dsh.mjs:1255)
  at initProfile (dsh.mjs:41297)
  at loadProfile (dsh.mjs:41656)
  at prepareProfile (dsh.mjs:43600)
```

**这次失败信息量最大**：DSH 已经在真正启动——`composeProfile → prepareProfile →
loadProfile → initProfile → mkdirSync`——并且 `mkdirSync` 走到了**我们的** `node:fs` 实现，
由它正确报出"没有 provider"。也就是说：

- 30 个 node 模块在启动路径上（到这一步为止）是可用的；
- 我们的错误语义起作用了（该响的时候响了）；
- **卡点是模块实例问题**：boot 脚本从 `dist-host/core-fs.js` 调 `setFileSystemProvider`，
  而 bundle 内部有它自己的一份 `core-fs`，两者不是同一个模块实例，设置没生效。

## 遗留（下一步很明确）

**把 provider 接线做进 bundle 里，而不是从外部设。** 具体做法：让 `packages/profile-mobile/src/entry.ts`
成为打包入口，它 import 我们的 host 模块（拿 setter）和 DSH（拿 runProfile），esbuild 把两者打进同一个
模块图，实例自然唯一。这也正是最初设计的架构——只是先前的 bundle 入口选了 DSH 的 profile-boot。

其余待办：zstd 仍是 ENOTSUP 桩、sqlite provider 未接、profile 目录尚未用
`initializeProfileFromDefault` 初始化。