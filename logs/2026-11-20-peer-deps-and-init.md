---
task: 补齐 peer 依赖与 import map；条目建好但 init() 从未被调用
date: 2026-11-20
status: partial
scope: build, runtime, smoke
---

## 目标

上一轮更正了"树是空的"这个错误结论：实际有 102 个条目，但只有 1 个 import 了模块。
本轮查清模块为何没被 import。

## 做了什么

### 1. 找到并修掉一个真实的部署缺陷：peerDependencies

`@deepseek-ai/cordis` **根本不在设备上**——它是 cordis 插件的 **peerDependency**，
而我的闭包只跟了 `dependencies` + `optionalDependencies`。

```
修正前: packages copied 312, cordis staged: False
修正后: packages copied 336, cordis staged: True
```

### 2. import map（引擎级裸包名解析）

txiki 的 `tjs.setImportMap` 正是为这个场景设计的。stage 时生成 `import-map.json`：
每个包一条入口映射 + 一条尾斜杠映射（让包内子路径也能解析）。

```
import map entries: 554      # 277 个包 × 2
# import map: 554 entries    # 设备上生效
```

### 3. 补上 shim 缺的 `import()` 方法

读了 `EntryTree.import`（`dsh-app.mjs:9593`）：

```js
if (this.ctx.loader.internal) return await this.ctx.loader.internal.import(name, this.ctx.baseUrl, {})
```

我们提供的 `internal` 对象只有 `resolveSync` / `getOrCreateModuleJob`，**没有 `import`**。
加了 `import()`：先按 vendored 算法解析，再用 `new Function('u','return import(u)')`
动态加载（后者是为了逃过 esbuild 的静态分析，否则它会把每个插件都打进 bundle）。

## 验证

```
$ ./tjs run boot-android.mjs
# import map: 554 entries
ctx present: true
loader.entries -> object size=0
  ids (102): include, tool-plugin-manager, plugin-manager, timer, hmr, llm, ...
entries: 102 | with module namespace: 1
activation failures: 0
```

三处修复都生效了，但结果没变：**仍然只有 1 个模块被 import**。

## 新的判断：`init()` 从未被调用

```js
async await() {
  while (true) {
    const tasks = this.getTasks()          // entry._initTask || entry.fiber?.inertia
    if (!tasks.length) return              // ← 如果 init 没启动，这里立刻返回
    await Promise.allSettled(tasks)
  }
}
```

`_initTask` 只在 `init()` 里被赋值。既然 102 个条目几乎都没有 `moduleNamespace`，
而 `activation failures: 0`，最自洽的解释是：**`init()` 根本没被调用**，
所以 `getTasks()` 返回空，`await()` 立刻返回，`boot()` 以为一切就绪。

这也解释了为何加 `import` 方法没有任何效果——它压根没被执行到。

## 遗留（下一步）

1. **找谁负责调用 `entry.init()`**，以及为什么在那个环节停住。
   可能是 Cordis 的加载调度器依赖特定的事件循环语义（`setImmediate` 宏任务 / `process.nextTick`），
   而我们的 `setImmediate` 是用 `queueMicrotask` 模拟的——**微任务与宏任务的顺序差异可能正是原因**。
2. 若确认是定时器语义问题，应改为基于引擎真实定时器（`setTimeout(fn, 0)`）实现 `setImmediate`。
3. `loader.entries()` 返回结构 `size` 为 0 但 forEach 有 102 项——这个不一致仍未解释。
4. `tjsSync` 退出时段错误、zstd/sqlite provider 仍待办。