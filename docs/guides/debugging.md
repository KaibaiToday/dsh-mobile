# 调试这个项目

这个仓库同时有三个"执行环境"（Node、QuickJS、Android 设备），以及一条
构建 → 布局 → 推送的产物链。**绝大部分调试时间浪费在"测错了东西"上**——测的是旧产物、
测的是错误的环境、或者被吞掉的错误信息误导。这份文档按"从便宜到昂贵"排，先看下面这条。

## 心法：先定位在哪一层

| 层 | 代码 | 出问题的典型症状 |
| --- | --- | --- |
| engine | `.toolchain/txiki.js/`（C） | 引擎能力缺失：某 API 不存在、崩溃、fd 泄漏 |
| runtime | `packages/runtime-txiki/` | 全局对象形状不对（process/Buffer/Intl/timers） |
| host | `packages/host/core-*/` | `Could not find export 'X'`、Node 语义不符 |
| bridge / provider | `packages/bridge`、`packages/providers` | `ERR_FS_NO_PROVIDER`、能力 `ENOTSUP` |
| staging | `scripts/stage-device-layout.mjs` | `could not load 'pkg'`、路径解析不到 |
| profile | `packages/profile-mobile/` | 插件不激活、patch 行失效 |

先问"哪一层"，再选下面最小的验证手段——不要一上来就跑整个 DSH。

## 1. 桌面上就能跑的快反馈（秒级，先跑这个）

```bash
npm run check                # 6 道门禁：分层/上游/别名/profile行/组合/链接/worklog
npm run test:engine          # 同一套 host 测试在 Node 与 QuickJS 上各跑一遍
npm run test:contract path   # 与上游行为逐条对照（期望值来自上游，不是"我觉得"）
```

单包测试：

```bash
node --test packages/host/core-path/test/*.test.ts
```

> 注意 `node --test packages/host/core-path` 会报 MODULE_NOT_FOUND——它要的是测试文件路径，
> 不是包目录。

## 2. 构建期诊断

```bash
node build/bundle-dsh.mjs --verbose
#   → node: modules the real graph reaches / implemented / missing
#   → 未实现模块的 importer 列表（这就是真正的工作队列）

npm run alias:check
#   → N modules used, 0 unmapped；manifest 漏登记会在这里红

node scripts/audit-runtime-imports.mjs .stage
#   → 静态扫描 staged 包里的 bare import，报出 import map 里缺哪些 specifier
#     （QuickJS 的链接错误不给 message，这个脚本就是替代品）

node scripts/diagnose-cjs-bundling.mjs
#   → 哪些 CJS 包打不动、卡在哪个 require（逐个报原因）
```

## 3. 设备上调试（真正的战场）

```bash
node scripts/run-android-vm.mjs --abi x86_64 --keep   # 起模拟器并跑冒烟；--keep 保留不关

# 手动跑：一定是 build → stage → push 这个顺序
npm run build:packages
node build/bundle-dsh.mjs
node scripts/stage-device-layout.mjs

adb push .stage/import-map.json /data/local/tmp/dshm/import-map.json
adb shell "mkdir -p /data/local/tmp/dshm/host"
Get-ChildItem .stage/host -File | ForEach-Object { adb push $_.FullName "/data/local/tmp/dshm/host/$($_.Name)" }

adb shell "cd /data/local/tmp/dshm && ./tjs run boot-android-web.mjs > run.log 2>&1"
adb shell "grep -E 'BOOT FAILED|import fail|root context|entries=' /data/local/tmp/dshm/run.log"
```

三个必须记住的细节：

- **`tjs` 需要子命令**：`tjs run <file>`，不是 `tjs <file>`。
- **重定向到文件再 grep**：直接看 stdout 会被截断，长错误全丢。
- **`adb push` 目录会嵌套**（`host/host/...`）。host wrapper 要**逐文件**推。

## 4. 三个救命技巧

### a) 写探针，不要启动整个 DSH

出问题的往往是一个具体能力。写 20 行独立脚本只测它：

```js
// .tmp/probes/probe-serve.mjs
const tjs = globalThis.tjs
for (const [label, options] of [
  ['port only', { port: 8137, fetch: () => new Response('ok') }],
  ['port+ip',   { port: 8138, listenIp: '0.0.0.0', fetch: () => new Response('ok') }],
]) {
  try { const s = tjs.serve(options); console.log(label + ': OK'); await s.close() }
  catch (e) { console.log(label + ': FAIL ' + e.message) }
}
```

`adb push` 上去 `./tjs run` 它。这一招把"web profile 起不来"变成"tjs.serve 要求显式 listenIp"。

### b) 差分测试：把我们的实现和 Node 并排跑

比读规范快得多。`path.resolve` 的尾斜杠 bug 就是这么抓到的：

```js
import { posix } from 'node:path'
import * as host from '../../dist-host/core-path.js'
for (const [spec, base] of [['/', '/a/b'], ['/./', '/a/b'], ['/x/', '/a/b']]) {
  const expected = posix.resolve(posix.normalize(posix.join(base, spec)))
  const actual = host.resolve(host.normalize(host.join(base, spec)))
  console.log((expected === actual ? 'OK   ' : 'FAIL ') + spec + ' node=' + expected + ' host=' + actual)
}
```

### c) QuickJS 的 `error.message` 经常是空的

这是本项目最大的调试陷阱。链接/导入失败的 `error` 可能既没有 message 也没有 stack。
三种对策，按成本排：

1. 在 catch 里打 `e.name + ': ' + e.message`（有时 name 有、message 空）；
2. 打 `String(e.stack).split('\n').slice(0,8)`——通常能拿到文件:行号；
3. 用 `scripts/audit-runtime-imports.mjs` 做**静态**推断，绕开运行时错误信息。

## 5. 症状 → 去哪看

| 症状 | 真正原因 | 去哪改 |
| --- | --- | --- |
| `Could not find export 'X' in module '<host>'` | host 模块缺这个具名导出 | `packages/host/core-*/` |
| `Could not find export 'default' in module '<CJS包>'` | CJS 默认导出互操作 | staging 的 CJS interop 列表 |
| `could not load 'pkg'`（裸名） | import map 没这条 | `stage-device-layout.mjs` 的闭包/映射 |
| `could not load '/data/...'`（设备路径） | 文件没推上去，或被 staging 过滤 | 查 `keep()`/`SKIP_DIRS`，或补 push |
| `failed to import:` 后面空白 | 错误被吞 | 打 stack，见上面 4c |
| `fiber state 4` | **级联**，不是根因 | 找报告里**第一个**有真实错误的条目 |
| `not a function` / `cannot read property 'prototype' of undefined` | CJS `require()` 返回的形状不对（常见：`require('events')` 要返回类本身） | CJS interop |
| `ERR_FS_NO_PROVIDER` | provider 还没装，或在装之前调了 fs | 启动器顺序；provider 单例是跨 realm 的 |
| `ENOTSUP` | **我们自己显式抛的边界**，不是 bug | 说明该能力未实现，看 manifest |
| `failed to create HTTP server vhost` | 端口被占 / 传了字符串端口 / 缺 listenIp | `core-http` 的 listen；清理残留进程 |
| `startup failed: N required plugins` | 有 required 行没激活 | 看 `Failed plugins` 列表，逐个查 |

## 6. 两个环境级陷阱（最浪费时间）

**陷阱一：测的是旧产物。** 改了 `packages/host/core-*/` 之后必须
`build:packages → bundle-dsh → stage-device-layout → push`，少一步就在测旧代码。
判断方法：

```bash
Select-String -Path dist-host/core-http.js -Pattern '你加的标记'   # 产物里有吗
adb shell "grep -c '你加的标记' /data/local/tmp/dshm/host/core-http.js"  # 设备上有吗
```

这两行能省掉大量"为什么我的修改没生效"。

**陷阱二：残留进程占端口。** 后台跑过的 boot 还占着 3080，下一次就报 vhost 失败：

```bash
adb shell "pkill -9 -f tjs; sleep 2"
```

同理，`/data/local/tmp/dshm/home` 里的陈旧文件会让"首次运行"的检查失败
（例如凭据文件的 owner-only 校验），冷启动前先 `rm -rf`。

## 7. 一个完整的调试循环

以"web UI 返回 404"为例，看这套方法怎么用：

```text
1. 门禁/单测全绿        → 不是 host 逻辑回归
2. 设备上跑冒烟         → root context: true，fallback: object → 插件都起来了
3. 探针只测 path        → resolve('/a/b' + '/') 保留了尾斜杠，Node 会去掉 ← 根因
4. 差分测试确认          → 6 个用例与 Node 0 差异
5. 改 host/core-path    → build → stage → push → 重跑
6. 404 变 401           → 修的对了，401 是浏览器两段式鉴权的正常第一跳
7. 冒烟补第二跳         → 200 + 39KB HTML
```

## 8. 日志

每个任务结束在 `logs/` 写一篇（见 [AGENTS.md](../../AGENTS.md)）。调试时**先翻 `logs/`**——
很多坑已经有人踩过并写下了原因，比重新推理快得多：

```bash
npm run log:new my-task-slug    # 生成骨架
npm run log:index               # 重建索引
npm run check:worklog           # 源码比日志新就失败
```

原始命令输出不要留在仓库根目录：写到 `logs/runtime/YYYY-MM/<name>.log`（gitignored；目录说明见 [logs/runtime/README.md](../../logs/runtime/README.md)）。一次性的探针脚本、截取文件和测试 scratch 统一放 `.tmp/<task-slug>/`，也不要提交。收尾运行 `node scripts/check-workspace-layout.mjs` 确认根目录没有泄漏。
