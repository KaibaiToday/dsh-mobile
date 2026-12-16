---
task: 确认插件解析是硬依赖，而非可降级能力
date: 2026-11-20
status: blocked
scope: runtime, smoke
---

## 目标

上一轮把 `node-addon-require-builtin` 定为当前阻塞点，猜它有降级路径（`if (!raw) return`）。
本轮实施 R1（返回空实现）并验证这个猜测是否成立。

## 做了什么

1. 加 `build/stubs/node-addon-require-builtin.mjs`，`requireBuiltin()` 返回 undefined。
   **失败**：调用走的是 CJS `require()`，esbuild 的 alias 不作用于它。
2. 改在 `createRequire` 里处理（这是我们自己的模块，也是分层的正确位置）：
   对已知缺失的 native addon 返回其文档形状而不是抛错。**这一步成功了**——错误前进了两层。
3. 于是到达 `internalModules()`（`dsh-app.mjs:12676`）。

## 验证

```
# 第 2 步之后的新错误
cannot read property 'getOrInitializeCascadedLoader' of undefined
  at internalModules (dsh-app.mjs:12683)
  at installRuntimeInterception (dsh-app.mjs:12731)
  at PluginPackages (dsh-app.mjs:14486)
```

## 结论：这是硬依赖，我上一轮的猜测是错的

```js
function internalModules() {
  const addon = createRequire(import.meta.url)('node-addon-require-builtin')
  const esmModule = addon.requireBuiltin('internal/modules/esm/loader')
  const esm = esmModule.getOrInitializeCascadedLoader()      // 无判空
  // ... 随后逐项校验 Node 内部 API 形状，任何一项不满足就：
  throw new Error('profile resolution: unsupported Node module loader')
}
```

**没有降级分支**。之前看到的 `if (!raw) return` 在另一处（`fromInternal`，Cordis 自己的 loader 探测），
与这里不是同一条路径——我把两处代码混为一谈了。

`internalModules()` 的作用是让 DSH 能在**运行期解析并替换插件模块**：它拿 Node 的
ESM/CJS 内部 loader、`Module._resolveFilename`、conditions 表，用于 profile 的插件解析。
这是 DSH 插件体系的核心机制，不是可选优化。

## 三条真实路线

| 路线 | 做法 | 代价 | 可行性 |
| --- | --- | --- | --- |
| **S1 用 Node 跑** | 回到 `nodejs-mobile` / Node SEA 承载宿主层 | 放弃 QuickJS 路线；但用户已否决 nodejs-mobile（追新特性要 patch） | 与既定方向冲突 |
| **S2 实现等价物** | 在 QuickJS 里提供一个满足该形状的"模块解析器"：`getOrInitializeCascadedLoader()`、`resolveSync`、`Module._resolveFilename`、conditions | 大工程（等于重写 Node loader 的可观测面），且 DSH 会用它真的去 import 模块 | 技术上可能，成本高 |
| **S3 避开该路径** | 找一个不经过 `PluginPackages` 的启动入口（例如 sdk-minimal profile，或直接 `ctx.plugin()` 手工挂载） | 需要确认 DSH 是否有这样的入口 | 最值得先查 |

## S3 已查证：不可行

`dsh-sdk-minimal` 的 patch 开头写得很清楚：

> Unlike the ordinary SDK profile, this bundle does not layer over dsh-base:
> this insert is the complete Cordis tree.

它确实是一棵独立树，但 `package.json` 里列了 **35 个 `@deepseek-ai/*` 依赖**，
而 `profileDependencyNames()` 仍要遍历这些依赖、逐个 `readPackageManifest`。
也就是说：它绕开了 `dsh-base` 的分层，**没有绕开插件解析**，同样会走到 `internalModules()`。

## 下一步

S3 的可行性取决于：是否存在一个入口，让 DSH 在不做"profile 插件解析"的情况下挂载插件树。
`dsh-sdk-minimal` 的定义是"一个 bundle 拥有完整显式 SDK 树，不套 dsh-base"——这暗示它可能绕过
常规 profile 解析。要读它的 `package.json` 与 patch 确认。

如果 S3 不成立，就必须在 S1（换回 Node 承载）与 S2（实现 loader 等价物）之间做选择。
这个取舍超出技术细节：它决定这个项目还是不是"QuickJS 移植"。

## 遗留

- `createRequire` 对缺失 native addon 返回空实现这一改动**保留**：它让错误信息更准确（前进两层），
  且语义正确（该 addon 确实不存在）。
- `tjsSync` 退出时段错误未修；zstd / sqlite provider 未接。