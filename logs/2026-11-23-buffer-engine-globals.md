---
task: buffer engine globals
date: 2026-11-23
status: done
scope: runtime
---

## 目标

修掉 [runtime-error-triage.md](../docs/architecture/runtime-error-triage.md) 第 4 条（最高优先级）：
`globalThis.Buffer` 在设备上从未安装，staging 出来的插件包里有上百个文件在模块级
引用裸 `Buffer`，bundle 一 eval 就 `Buffer is not defined`。

## 做了什么

先核验现状，发现 triage 之后情况已有分化：

- `entry.ts` 的 `boot()`（web / APK 路径）其实已在 `installNodeGlobals({ buffer })`
  里装了 Buffer（11-20 引入），但 `installEngineGlobals()` 本身不装，
  `boot-dsh.ts` 的裸 bundle 路径则完全不装——triage 实测炸的就是后者。
- 按 triage 的建议把 Buffer 安装**下沉到引擎全局安装阶段**：
  `packages/runtime-txiki/src/globals.ts` 的 `InstallOptions` 新增 `buffer?: unknown`，
  `installEngineGlobals()` 按与 REGISTRY 相同的语义安装（已存在且非 force 记 kept，
  否则 defineGlobal 并记 installed；不传该选项则完全不碰 Buffer，重装不会清掉它）。
- 为什么用选项传入而不是 runtime 自己实现：实现住在 `@dshm/host-buffer`（layer 1），
  runtime-txiki 是 layer 0，反向 import 违反分层铁律，所以由调用方把实现递进来。
- `entry.ts`：Buffer 改在 `installEngineGlobals({ entropy, buffer })` 一处安装，
  `installNodeGlobals()` 回归只装 setImmediate / queueMicrotask / global。
- `boot-dsh.ts`：补 `import { Buffer } from '@dshm/host-buffer'` 并传入——这条路径
  此前连 `installNodeGlobals` 都不调。
- `tests/engine/globals.spec.mjs`：既有红线 `provided-list-is-complete` 期望 10 但
  PROVIDED_GLOBALS 早已是 14 项（基线即红），改为 14；新增
  `buffer-installed-from-option` / `buffer-kept-when-present` 两条断言，双引擎可跑。
- 重建产物：`build/build-packages.mjs`（dist-runtime + 34 个 dist-host 包）、
  `build/bundle-dsh.mjs`（dsh-app.mjs，1.7 MB，node: 模块 30/30 覆盖）。
- 顺手修两处既有门禁红：triage 文档实际放在 `logs/runtime-error-triage.md`，但
  11-23 工作日志的链接指向 `docs/architecture/`，且 logs/ 下非日期命名文件会让
  `check-worklog --strict` 失败。把文档**移到它原本就该在的**
  `docs/architecture/runtime-error-triage.md`，check-links 与 strict 同时转绿。

## 验证

```text
$ node tests/engine/globals.spec.mjs
ok   buffer-installed-from-option
ok   buffer-kept-when-present
ok   provided-list-is-complete
checks: 14, failures: 0
RESULT PASS

$ npm run test:engine
### globals
  node     checks: 14, failures: 0, pass: true
  quickjs  checks: 14, failures: 0, pass: true
（path/os/util/events/timers/buffer/stream/crypto/url/zlib/async-hooks/perf 双引擎全绿；
  fs / module 在 quickjs 下失败，属既有问题，见遗留 1）
```

端到端探针（桌面 Node，删除全局 Buffer 后走真实 `boot()`）：

```text
Buffer before boot: undefined
boot stopped (expected pre-existing undici issue): Class extends value #<Object> is not a constructor or null
Buffer after boot: function
Buffer.alloc works: true
BUFFER FIX VERIFIED
```

即 Buffer 在 DSH 依赖图求值之前就已装好，后续崩溃是另一处既有问题（遗留 2）。

门禁（全部单独跑、看真实 exit code）：

```text
layering OK / upstream pristine OK / 23 modules 0 unmapped /
all profile rows still exist upstream / composition OK / links OK（修复断链后）
```

`npx tsc --noEmit --strict` 对 globals.ts 通过。

## 遗留

1. **fs / module 两个 spec 在本机 QuickJS 下失败（既有）**：dist-host 把
   `@dshm/shared-capabilities` 标为 external，本机 qjs 不解析 node_modules 裸导入
   （已用最小探针验证 exports-only 与 main+exports 均 `could not load module`）。
   与本次改动无关；Android 端 spec 走 `bundle-spec.mjs` 内联，不受影响。
   修法：本机 qjs 跑 spec 前先 bundle，或给 qjs 补裸导入解析。
2. **桌面 `tests/smoke/boot-dsh.mjs` 在 undici 处失败（既有）**：
   `class Dispatcher extends EventEmitter` 拿到的是 `__toCommonJS` 的 exports 对象
   而非类本体（node:events 的 CJS default-export interop）。已比对 11-22 的旧 APK
   bundle，生成模式完全相同，确认非本次回归。需要单独处理 events 的 CJS 互操作。
3. **设备产物未重新部署**：`.stage/` 与 APK assets 里的 dsh-app.mjs 还是旧包，
   下次 `stage-device-layout --push` / `build:apk` 时生效。设备上应复跑
   `dsh-host-directory-picker-native` 的 import 探针确认 `Buffer is not defined` 消失。
