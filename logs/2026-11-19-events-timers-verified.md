---
task: 用差分测试收口 events / timers（tier 0 完成）
date: 2026-11-19
status: done
scope: host, tests
---

## 目标

`core-events` 和 `core-timers` 的代码是前几轮写的，但从来没有被验证过。而 `AbortSignal`/`AbortController`
建立在 `EventTarget` 之上，取消逻辑又建立在这两者之上——地基没验过，上面全是猜。

## 做了什么

- `core-timers` 增加 `setTimerSource()`：与 runtime globals 同样的注入模式，裸 QuickJS 也能测。
  没有注入时回落到引擎自带定时器（txiki/Node），缺失时抛明确错误。
- `tests/host/events.spec.mjs`（10 项）：once 的单值/多值/错误拒绝/监听器清理、addAbortListener 的
  触发/Dispose/已中止信号的异步语义、Emitter 的 on/once/emit 返回值。
- `tests/host/timers.spec.mjs`（9 项）：确定性定时器队列，显式触发，不依赖真实时间；
  覆盖 resolve 值、AbortSignal 拒绝、预中止、abort 清理队列、scheduler.wait/yield、引擎回落。
- 两个 spec 顶部都先 `installEngineGlobals()`——和手机上的启动顺序一致，裸 QuickJS 才有 AbortController。

## 验证

```
### globals  node 12/12   quickjs 12/12
### path     node 503/503 quickjs 503/503
### os       node 19/19   quickjs 19/19
### util     node 16/16   quickjs 16/16
### events   node 10/10   quickjs 10/10
### timers   node 9/9     quickjs 9/9
RESULT PASS (node + quickjs)
```

coverage: 6/23 modules implemented (6 done, 0 wip, 17 todo)

踩到的坑：

1. spec 里 `check()` 只定义了 `fail()`，QuickJS 直接报 `check is not defined`，Node 因为顶层 await 的
   执行顺序把错误延后到了奇怪的位置——**两个引擎对同一份错误代码的报错位置不同**，这本身是个提醒。
2. `abort-clears-the-timer` 制造了未处理的 Promise 拒绝，Node 直接以未捕获异常终止进程。
   测试里凡是不 await 的 Promise 都必须挂 `.catch()`。
3. `delete globalThis.setTimeout` 在 Node 上不生效，"缺少定时器源"这条路径在 Node 上无法触发；
   改成断言"无注入时回落到引擎定时器"，这才是真实语义。

## 遗留

- `Emitter` 不是完整的 Node `EventEmitter`（无 `prependListener`、`setMaxListeners`、`rawListeners`）。
  闭包只用到 `once`/`addAbortListener`，够用；如果将来有代码 `extends EventEmitter`，要补。
- tier 0 只剩 `node:buffer`（约 1400 行，编解码全集），下一个大活。
- 数字澄清：本轮开始时 manifest 里 events/timers 记的是 `wip`，收口后 6 个模块全为 `done`，
  23 个模块里还剩 17 个 `todo`。
- 交叉编译仍未开始。