---
task: 排查「预览版说明」无法保存确认状态并出待排查报告
date: 2026-11-24
status: partial
scope: test, docs
---

## 目标
- 只读定位「暂时无法保存确认状态，请重试。」的成因层，并把未闭环部分写成可交接的待排查报告。

## 做了什么
- 从文案反查到 `ui-settings-models/locales.ts` 的 `welcomeError`，读出它只在 `state.error !== null` 时渲染；
  再读 `welcome-store.ts` 确认 `error` 只有两条来路（scope `unavailable`，或 `set()` 返回 false 后值未变）。
  因此**传输失败被排除**：reject 会让 `acknowledge()` 在 `finally` 后抛出，`derive()` 不执行、按钮停在 saving 且没有红字。
- 顺链路读完 `config-form.ts` → `api/settings-controller` `write()`（一切 provider 抛错变成 `settings/rejected` → `ok:false`）
  → `settings/settings` `write()` → `boot/config-editor` `edit()`（锁 → reconcile → 改 YAML → isDeepStrictEqual 校验 → writeFileAtomic → reconcile 重启，失败回滚）。
- 用 staged 产物在 Node 里跑 `composeEntries` 与 config-editor 第 4 步校验，排除"行缺失/行被 overlay 覆盖/组合不一致"。
- 用同源引擎探针排除语言特性缺口；对照 Node 检查我们自己的 `isDeepStrictEqual`；阅读 `core-fs` 的 `writeFile` 发现 `flag` 被丢弃。
- 原报告在同目录：[初步排查报告](2026-11-24-welcome-ack-save-failed.md)（含假设表 H1–H5、现场取证命令、缺陷 D1–D3）。**下文是首次排查记录；传输分支和 H1 优先级以[后续复核](2026-11-24-welcome-ack-diagnosis-narrowed.md)为准。**

## 验证
- `node --input-type=module -e "…composeEntries…"`（cwd=apps/android/build/layout）：
  `total rows 204 flattened 204` / `duplicate ids: none` / `ui-settings-general => {"id":"ui-settings-general",…}` / `disabled count 40`。
- 同目录模拟第 4 步校验：`row: {…"config":{"welcomeNoticeVersion":"2026-09-28.1"}}` / `deep equal? true`。
- `qjs-windows-x86_64.exe -e`：`findLastIndex = function`、`Object.hasOwn = function`、`structuredClone = undefined`（runtime-txiki 有 polyfill）。
- `isDeepStrictEqual` 对照：plain nested / missing key / number-vs-string / array 一致；`null proto` 分歧（ours=true, node=false）。
- `adb devices -l`：**无设备**（`adb.exe: no devices/emulators found`），因此未取得 logcat / dsh-boot.log。
- 未跑六项门禁：本轮未改任何源码与 upstream，且 `git status` 在沙箱内 EPERM，无法记录基线。

## 遗留
- **未闭环**：缺一次现场取证才能把 H1–H5 收敛成唯一根因（需插手机跑 `adb logcat -d -s DSH:I` 并检查 `files/home/profiles/web/`）。
- H1（Loader 重新发布/重启被改行失败）为当前最高嫌疑：它是这条链路上唯一没被 `describe()` 提前验证过的步骤。
- 已记录三个待修缺陷：D1 `core-fs` `writeFile` 丢弃 `flag:'wx'`（锁与原子写语义降级）、
  D2 `isDeepStrictEqual` 与 Node 的 null 原型分歧、D3 客户端丢弃 `response.error.message` 导致该故障零可诊断性。
- 未写的日志索引更新：`node scripts/check-worklog.mjs --write`。
