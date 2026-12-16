---
task: 补齐设备布局与缺失全局；插件树仍为空，继续定位
date: 2026-11-20
status: partial
scope: build, runtime, smoke
---

## 目标

上一轮查明设备上只有 2 个 bundle 的 manifest，98 个插件包代码缺失。本轮补齐部署，
并继续追查插件树为空的原因。

## 做了什么

### 1. 固化设备布局脚本

`scripts/stage-device-layout.mjs`：从 `dsh-base`/`dsh-headless` 的依赖做**传递闭包**，
按运行时实际需要过滤（丢掉 `.map`/`.ts`/`.pdb`/`.dll`/`.exe`/`.node`/`src`/`test`），
产出 `.stage/`，`--push` 直接推设备。

```
packages copied : 312
layout size     : 54.2 MB   (磁盘实测 54.3 MB)
unresolved      : 61   # 全是 @img/sharp-* 平台专用可选包，用不上
```

推设备实测：**7917 个文件 / 56.8 MB / 63 秒**。

### 2. 修掉两个真 bug

**`process.stderr` 是丢弃一切的空实现。**

```ts
stderr: { write: () => true, isTTY: false }   // 之前
```

而 DSH 的 `preflight` 正是通过 `process.stderr.write` 报告"正在禁用某个插件"及原因。
所以**最关键的诊断信息被我们自己吞掉了**。现在改为转发到 `setProcessOutputSink`。

**`setImmediate` 和全局 `Buffer` 都不存在。**

```
structuredClone   function
setImmediate      undefined     ← Cordis 用它延后工作
Buffer            undefined     ← Node 代码常直接引用全局
```

`observeLoaderRejectionCheckpoint` 里有 `await new Promise((r) => setImmediate(r))`——
缺了它，这个 Promise 永远不 settle。新增 `installNodeGlobals()` 补齐两者。

### 3. 一个无效的隔离实验（记录以免重复）

想在用户层 patch 插一个 timer 插件，看 patch 应用是否正常。结果文件被 PowerShell 的
`printf` 转义写坏了，报 `must be a top-level YAML array`。
但这个错误本身有价值：**patch 解析错误会明确抛出，不会被吞**——说明 bundle 层 patch 是解析成功的。

## 验证

```
# 补齐所有上述修复后
$ ./tjs run boot-android.mjs
ctx present: true
services provided: 4
bundles: ["@deepseek-ai/dsh-base","@deepseek-ai/dsh-headless"]
loader.store: object size=undefined
  service tools     -
  service agentLoop -
  service session   -
  service timer     -
RESULT PASS
```

树仍然是空的。且 stderr 修复后**依然没有任何禁用消息**——说明那些行根本没被处理到，
而不是被禁用。

## 遗留（下一步的具体动作）

1. **确认 `prepareProfilePatches` 收到的 `patches` 是否为空**。这是唯一还没观测到的关键变量。
   做法：从 entry 里导出它（或临时加一行 `process.stderr.write` 打印数组长度）后重跑。
   三种可能：(a) `layer.patches` 为空；(b) `applyPatches` 返回空；(c) `preflight` 过滤光。
2. `loader.store` 是普通对象、没有 `size`，也没有 `forEach`，需要读 Cordis 的 EntryTree 结构
   才能正确枚举条目——我先后用了四种方式都没数准。
3. `tjsSync` 退出时段错误、zstd/sqlite provider 仍待办。