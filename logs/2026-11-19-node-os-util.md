---
task: 实现 node:os 与 node:util（tier 0 收尾）
date: 2026-11-19
status: done
scope: host, tests
---

## 目标

把 tier 0 剩下的两个模块做完。os 是第一个需要"宿主注入"的模块（设备信息只能来自桥），
util 则是纯函数但带 Node 的格式化细节，两者正好覆盖两种难点。

## 做了什么

- `packages/host/core-os/`：12 个 API，全部来自注入的 `SystemInfo` provider；没有安装 provider 时
  回落到 `process.*`，保证桌面可测。`cpus()` 按计数展开成 Node 的 CpuInfo 形状。
- `os.constants` **没有**照搬桌面 Node 的表：errno 是平台 ABI（Windows 的 EADDRINUSE 是 100，
  Linux/Android 是 98），复制桌面值等于把错数据固化进 ABI。改为内置 POSIX signals/priority，
  并允许桥用 `SystemInfo.constants` 整体覆盖。
- `packages/host/core-util/`：promisify（含 `Symbol.for('nodejs.util.promisify.custom')`）、callbackify、
  isDeepStrictEqual、parseEnv、inspect、getSystemErrorName/Message/Map、types。
- 夹具：`os.cases.mjs`（形状 + POSIX 常量）、`util.cases.mjs`（inspect 期望串、parseEnv 结果、深比较对）。

## 验证

```
### globals  node 12/12   quickjs 12/12
### path     node 503/503 quickjs 503/503
### os       node 19/19   quickjs 19/19
### util     node 16/16   quickjs 16/16
RESULT PASS (node + quickjs)
```

coverage: 6/23 modules implemented (4 done, 2 wip, 17 todo)

踩到的坑：

1. **os.constants 差点固化错数据**。生成器在 Windows 上跑，errno 表全是 Windows 值。
   我先扫了闭包里所有 `os.constants` 的用法——**零命中**，才敢把它降级为"POSIX 部分表 + 桥可覆盖"。
   如果没有这次扫描，我会把一张错的 ABI 表当成功劳写进代码。
2. `export { types } from './types.ts'` 导出的是模块，不是 Node 的 `util.types` 对象；改成显式聚合对象。
3. esbuild 的 TS 解析器不认 `satisfies`（4.9 语法），构建直接失败——换掉写法。
4. `inspect(Error)` 用 `stack.split('\n')[0]` 在 V8 上对，在 QuickJS 上拿到的是栈帧首行。
   改成用 `name + ': ' + message` 拼，两个引擎一致。这是"差分测试才抓得到"的典型 bug。
5. 0 与 -0 无法通过 JSON 进夹具（JSON 把 -0 变成 0），改成在 spec 里直接断言。

## 遗留

- `inspect` 只覆盖夹具里的 20 个用例：深度、数组、对象、Map/Set、Date/RegExp/Error、循环。
  没有覆盖：颜色、`showHidden`、getter、类实例名、`compact` 换行策略。上游若依赖格式化细节，会露出来。
- `os.constants.errno` 是**部分表**（35 项）。闭包不用它，但如果将来要 `getSystemErrorName` 处理
  ECONNREFUSED 之类，得补或走桥。
- 交叉编译仍未开始（本机无 NDK/Xcode）。
- 下一步：tier 0 只剩 buffer（重活），或先做 events/timers 的差分测试把它们从 wip 收成 done。