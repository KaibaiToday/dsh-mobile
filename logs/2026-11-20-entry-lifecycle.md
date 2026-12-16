---
task: 追踪 timer 被禁用的生命周期；确认 Cordis init 与插件导入可工作
date: 2026-11-20
status: partial
scope: runtime, smoke
---

## 目标

上一轮根据 disabled 字段推测是插件初始禁用。本轮进一步验证禁用来源和 loader 路径，避免再把猜测当结论。

## 做了什么

1. 修复 txiki fs provider 的 stat 字段映射（实测 `atim/mtim/ctim/birthtim`，而非 `atime/mtime/...`）。
   这是基于设备上原始 stat keys 的事实修正；但本轮确认部署时漏推过 provider，旧二进制结果不作为新验证。
2. 给 `node-loader` 加了临时 `traceSpecifier()`，追踪 `bare-module-resolve` 每次读取的 manifest 与 candidate。
   得到 provider 部署更新后候选文件可见：`lib/index.js => true`。
3. 验证 import map 中 direct import `@deepseek-ai/cordis` 与 `@deepseek-ai/cordis-plugin-timer` 成功。
4. 在设备上调用实际 `timerEntry.parent.tree.import()`：
   ```
   probe direct tree.import: OK keys=TimerService,default
   ```
5. 在设备上手动调用一次 `timerEntry.init()`（仅诊断）：
   ```
   probe timer init: module=true fiber=true service=object
   ```
   说明 Cordis Entry.init 能导入并注册 timer 服务。
6. 验证 timer 的父 entry（include）未禁用：`parentDisabled=false`；timer 自身在 boot 返回时是 `disabled=true`。
7. 读 Cordis 源码确认 `disabled=true` 唯一写入点是 loader 的 fiber-unload handler（`entry.options.disabled = true`），
   但还未捕捉到触发这次写回的 fiber/原因。

## 验证

```
# 实际设备上的 direct import 与显式 init
direct import @deepseek-ai/cordis: OK
direct import @deepseek-ai/cordis-plugin-timer: OK
probe direct tree.import: OK keys=TimerService,default
probe timer init: module=true fiber=true service=object

# boot 完成后的只读快照（未在 report 中 await Fiber）
timer: parentDisabled=false; own disabled=true; initTask=false; module=false; fiber=false
```

## 纠正之前的假设

- 之前认为 `setImmediate` 缺失导致 `init()` 根本没被调用：**没有证据**，而且现在显式调用 init 成功；
  该推断不再成立为结论。
- 之前认为 externalize Cordis 可解决 Context 身份分裂：app bundle 本身不导出 Context，
  `app.__cordisContext === diskCordis.Context` 是无效比较，不能证明身份不同。
  esbuild 产物中剩下的 `import ... from '@deepseek-ai/cordis'` 说明它确实 external 了，
  但模块身份仍需对实际 DSH Context 的构造器作有效比较。
- `timer.disabled=true` 与源 patch 无关（timer 源行没有 disabled）；更可能是 unload handler 的写回，
  但仍需从生命周期事件验证，不能直接断言 unload 原因。

## 遗留（下一步）

1. 追踪每个 timer Entry 在 `runProfile` 期间的 `init()`、`_init()`、`moduleNamespace`、fiber 创建与 dispose 顺序。
   最窄方式：给临时诊断包一个日志插件，监听 `loader/entry-init`、`loader/partial-dispose`、`internal/plugin`，
   或临时 instrumentation loader 事件，并记录事件参数（只诊断，不改 DSH 逻辑）。
2. 捕捉 unload handler 写 `disabled=true` 时的 fiber 对象身份、runtime.callback 和 dispose reason。
3. 移除临时 probe API（`traceSpecifier`）和冗长 smoke 探针前，先完成上述诊断；之后再整理为最小测试。
4. zstd/sqlite provider 与 tjsSync 退出段错误仍未处理。