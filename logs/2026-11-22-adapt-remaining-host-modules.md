---
task: adapt-remaining-host-modules
date: 2026-11-22
status: done
---

# 补齐剩余 host 模块，并回收一批本可启用的插件

## 目标

把 `packages/host/manifest.json` 里剩下的 `todo` 全部实现，并重新评估此前被我屏蔽、
但其实只是缺依赖（而非缺平台能力）的插件。

## 做了什么

### 1. 三个 host 模块：`node:process` / `node:readline` / `node:repl`

覆盖率从 22/23 到 **23/23，0 todo**。

**`node:process`** —— 之前 staging 会生成一个临时 wrapper（`core-process.mjs`）来凑需求，
这违反了"每个 `node:` 模块都要在 manifest 登记"的规则。现在是真正的 host 包：

- 导出的是**运行时装的那个 process 全局**的视图，不是副本。因此成员必须用 getter/Proxy，
  模块级快照会冻结"安装前"的值（运行时在插件模块求值前才装全局）。
- `env` 用 Proxy 双向接通：读取看到全局的值，写入落到全局。
- 显式提供了 `prependListener`/`removeAllListeners`/`listeners`/`listenerCount`——
  `subprocess-local` 的 teardown 依赖 `prependListener` 先于其它监听器执行。

**`node:readline`** —— 唯一真实用法是 `createInterface({input}).asyncIterator`
（SSE 读取与 CLI 输出）。实现要点：

- 跨 chunk 的行拼接、`\r\n` 归一、输入结束时吐出未终止的末行；
- **两条通道都要支持**：异步迭代和 `'line'` 事件。踩到的坑：读取只在迭代路径启动，
  纯事件订阅者会永远等下去。修法是"第一次有人订阅 `line` 时启动读取"，
  这样迭代路径（先 `on('line')` 再 await）和事件路径都成立。
- `'close'` 必须能被**后订阅者**观察到（读取可能已经结束）；`on`/`once` 在已关闭时重放。
- 终端的 prompt/redraw/history 没有消费者，不假装有 TTY。

**`node:repl`** —— REPL 需要控制终端，手机应用没有。模块存在的意义是让 import 能解析，
所有入口显式抛 `ENOTSUP` 并说明原因，而不是返回一个不可能工作的会话。

### 2. 回收本可启用的插件

之前 `10-disable.patch.yml` 里有一批是"当时起不来就先关了"，而不是"平台没有这个能力"。
逐个验证后启用 5 个：

- `config-editor`、`plugin-manager`、`tool-plugin-manager`、`plugin-inventory`
  —— 它们只需要 `profileContext`，与平台无关；
- `office-kit`、`skill-office`、`workspace-dependencies` —— 只是体积考虑，非能力限制。

效果：`imported 158 → 164`，`disabled 47 → 41`，且
`settings` / `pluginInventory` / `shellEnv` / `configEditor` 四个服务由 MISSING 变为 present。

### 3. 撤回一个错误决定：`hmr`

`hmr` + `client-hmr` 一起启用后，启动**完全无输出并挂死**（日志 0 字节）。
根因是文件监听在设备上没有消费者却占住启动流程。已重新屏蔽，并在 patch 里写清原因，
不再当作"顺手打开"。

### 4. 修掉 staging 的一个隐性 bug

`stage-device-layout.mjs` 生成 host wrapper 时不清理目标目录，上一轮布局残留的
`core-process.mjs` 会**遮蔽**新一轮的 `core-process.js`。现在 staging 先
`rmSync` 再重建，避免"改了代码但跑的是旧文件"这类假象。

### 5. 测试按仓库惯例补齐

仓库的约定是 `tests/host/*.spec.mjs`（Node 与 QuickJS 双引擎可跑、期望值内联），
不是 `node --test`。新增三个 spec：

| spec | 检查项 | Node | 设备引擎 |
| --- | --- | --- | --- |
| `readline.spec.mjs` | 7 | 通过 | 通过 |
| `process.spec.mjs` | 7 | 通过 | 通过 |
| `repl.spec.mjs` | 2 | 通过 | 通过 |

设备上跑 spec 需要一个 runner 先装 import map 与运行时全局：`dist-dsh/run-host-spec.mjs`，
spec 路径经 `DSHM_SPEC` 传入（引擎不向入口脚本暴露位置参数——`tjs.args` 拿到的是文件内容，
这是一个容易误用的点）。

## 验证

```text
$ node build/alias-map.mjs
  23 modules used by the mobile closure, 0 unmapped
  coverage: 23/23 modules implemented (23 done, 0 wip, 0 todo)

$ node tests/host/readline.spec.mjs   → readline: 7 checks, 0 failure(s)
$ node tests/host/process.spec.mjs    → process: 7 checks, 0 failure(s)
$ node tests/host/repl.spec.mjs       → repl: 2 checks, 0 failure(s)

$ ./tjs run run-host-spec.mjs   (Android x86_64，装好 import map 与运行时全局)
  readline: 7 checks, 0 failure(s)
  process: 7 checks, 0 failure(s)
  repl: 2 checks, 0 failure(s)

$ node scripts/check-layering.mjs            → layering OK
$ node scripts/verify-upstream-pristine.mjs  → upstream pristine OK
$ node scripts/check-profile-rows.mjs        → all profile rows still exist upstream
$ node scripts/check-profile-composition.mjs → composition OK
$ node scripts/check-links.mjs               → links OK

$ ./tjs run boot-android-web.mjs   (web profile 回归)
  root context: true
  entries=205 imported=164 disabled=41
  token request: status=303 location=./ cookie=true
  index: status=200 bytes=39127 html=true
  bundle: assets/index-Ciz7DZxv.js -> 200 bytes=1093870
  RESULT PASS
```

## 遗留

1. `hmr`/`client-hmr` 仍是屏蔽状态。若将来要做设备热重载，需要先给 watcher 一个
   "空闲时不占事件循环"的实现，而不是直接打开。
2. 剩余 41 个 disabled 里，`tool-bash`/`bash-sandbox`/`shell-env` 之外的工具面
   仍缺 provider：`shell` 与 `subprocess` 服务没有实现，所以 `tool-bash` 无法激活；
   `00-providers.patch.yml` 指向的 `*-mobile` 包还是骨架。这是下一步的主要工作。
3. `node:worker_threads` 有实现但引擎无线程，行为是"主线程执行 + 显式说明"，尚无真实
   调用方验证。
4. 仍未在 arm64 真机验证。
