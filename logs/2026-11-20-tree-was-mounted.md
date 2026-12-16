---
task: 更正——插件树一直是挂上的，之前的"空树"结论是测量错误
date: 2026-11-20
status: partial
scope: smoke
---

## 目标

上一轮结论是"插件树为空"。本轮要把 `patches` 是否为空这个最后的变量观测出来。
结果发现结论本身就错了。

## 做了什么

### 1. 决定性实验：直接写根配置

把插件直接写进 `cordis.yml`（绕开 patch 管线）：

```yaml
- id: probe-timer
  name: '@deepseek-ai/cordis-plugin-timer'
```

结果仍然"什么都没挂"——按我当时的测量方式。

### 2. 发现测量方式一直是错的

`loader.entries` 是**方法**不是属性。之前我写过 `loaderSvc.entries` 得到 `undefined`，
还在工作日志里记成"entries 是函数，没法计数"，然后继续用 `registry.size` 判断——
而 `registry.size` 数的是**根 ctx 提供的服务数**，跟插件树毫无关系。

正确的调用：

```js
loaderSvc.entries()   // -> Map，103 个条目
```

## 验证

```
$ ./tjs run boot-android.mjs
loader.entries -> object size=0        # Map.size 为 0？不，forEach 遍历出 103 项
  ids (103): include, tool-plugin-manager, plugin-manager, timer, hmr, llm,
             deepseek-llm-api-extensions, session, session-log-deepseek,
             typert, typert-loader, typert-gateway, ...

entries: 103 | with module namespace: 1
activation failures: 0
```

**103 个条目是真实存在的**，包含 `timer`、`llm`、`session` 等 dsh-base patch 里的行。
说明：bundle patch 解析、`applyPatches`、`preflight`、include 插件建条目——**整条链路都是通的**。

## 结论更正

前两轮我写的"插件树为空"是错的，根因不是缺插件代码、不是 patch 被过滤、不是部署不完整。
**是我一直在用错误的字段做判断。** 这个错误连带让我两轮的工作方向都偏了。

真实的剩余问题是：**103 个条目里只有 1 个真的 import 了模块**（`with module namespace: 1`），
且 0 个激活失败。也就是说条目建好了，但加载/激活没有发生。

## 遗留（下一步）

1. 查清 loader 何时真正 import 条目模块。`boot()` 里有 `await ctx.get("loader")?.await()`，
   看起来应该等全部激活完成；但 `moduleNamespace` 只有 1 个，说明 await 提前返回了。
   下一步读 Cordis `Loader.await` 与 `EntryTree` 的初始化逻辑。
2. 顺带要确认 `entries()` 返回的 Map 其 `size` 为何是 0 而 forEach 能遍历出 103 项——
   这个不一致本身可能就是线索（可能返回的是自定义迭代对象而非原生 Map）。
3. `tjsSync` 退出时段错误、zstd/sqlite provider 仍待办。

## 教训

连续两轮用同一个错误字段（`registry.size`）下结论，还在日志里把它写成了事实。
**应当先验证测量方式本身，再信任测量结果**——和之前 readFileSync 那次误判是同一类错误。