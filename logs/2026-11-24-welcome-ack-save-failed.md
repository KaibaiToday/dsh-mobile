---
task: Android 预览版确认保存失败的初步排查报告
date: 2026-11-24
status: partial
scope: test, docs
---

# 待排查报告：预览版说明「暂时无法保存确认状态，请重试。」

## 目标
- 记录首次排查的现象、静态证据与待验证假设。

## 做了什么
- 下文保留原排查记录。**后续复核已修正「排除传输失败」及「目标行重启是最高嫌疑」**；请以[诊断收敛记录](2026-11-24-welcome-ack-diagnosis-narrowed.md)为准。

## 验证
- 原轮实际命令与关键输出见下文第 3 节。

## 遗留
- 真机未复现；当前取证优先级见上述收敛记录。

- 日期：2026-11-24
- 状态：**未闭环**（已定位到失败所在层，缺一次带设备日志的现场取证）
- 现网现象：真机安装 arm64 APK，首启弹出「预览版说明」，点「继续」后红字 **暂时无法保存确认状态，请重试。**，弹窗不消失
- 本轮限制：`adb devices` 为空（设备未接入），无 logcat / dsh-boot.log；`git status` 因沙箱 EPERM 不可用；结论基于源码 + staged 产物 + 同源引擎探针

---

## 1. 结论摘要

这句话不是"网络失败"，而是 **Host 明确拒绝了这次写入**，拒绝原因被客户端丢弃，所以界面只能显示一句通用文案。

链路（逐层确认过，非推测）：

```
WelcomeNotice 点「继续」
  → WelcomeNoticeStore.acknowledge()
  → ConfigForm.set('welcomeNoticeVersion', '2026-09-28.1')
  → RPC settings.mutate(ns='ui-settings-general', ops, revision)
  → SettingsController.write() → SettingsForms.mutate()
  → ConfigEditor.edit(entry, change)          ← 失败点在这一层
  → 抛错 → RemoteError('settings/rejected', message) → ok:false
  → ConfigFormController.mutate() 返回 false（message 被丢弃）
  → derive() 发现值未变 → state.error 非空 → 渲染 welcomeError 红字
```

**为什么能排除"传输失败"**：若 `scope.set()` reject（HTTP/WS 断开、超时），`acknowledge()` 会在 `finally` 之后抛异常，`derive()` 不会执行，`state.error` 保持 `null`，按钮停在 `saving`（禁用态）、**红字不出现**。截图里红字已出现且按钮可用 ⇒ 必须走的是"RPC 有应答但被拒"或"该 namespace 根本没进 describe"这条分支。

---

## 2. 代码定位

| 环节 | 文件 |
| --- | --- |
| 文案 | `upstream/dsh/packages/client/ui-settings-models/src/client/locales.ts` → `welcomeError` |
| 渲染条件 | `.../WelcomeNotice.tsx`：`state.error === null ? null : <p role="alert">{t('welcomeError')}</p>` |
| 错误来源 | `.../welcome-store.ts`：`derive()` 的 `unavailable` 分支；`acknowledge()` 里 `acknowledged === false` 分支 |
| namespace / 字段 / 版本 | `.../onboarding-copy.ts`：`ui-settings-general` / `welcomeNoticeVersion` / `2026-09-28.1` |
| 客户端写入 | `upstream/.../client/ui-settings/src/client/config-form.ts` → `mutate()` / `derive()` |
| Host RPC | `upstream/.../api/settings-controller/src/index.ts` → `write()`：一切 provider 抛错都变成 `RemoteError('settings/rejected', messageOf(error))` |
| Host 服务 | `upstream/.../settings/settings/src/index.ts` → `write()` → `configEditor.edit()` |
| 失败层 | `upstream/.../boot/config-editor/src/index.ts` → `edit()` |
| 落盘 | `upstream/.../util/atomic-write/src/index.ts` → `withFileLock` / `writeFileAtomic` |

### `ConfigEditor.edit()` 的六个可失败点

1. `withFileLock(<profile.dir>/package.json)` —— 建 `package.json.lock`
2. `reconcileProfilePatches(root, beforePatches)` —— 把整份 patch 列表重新发布进 root Include，按需重启行
3. 读 `<profile.dir>/cordis.patch.yml`（设备上为 `<filesDir>/home/profiles/web/cordis.patch.yml`）→ `yaml.parseDocument` → 写入/覆盖该行 config
4. `isDeepStrictEqual(effective?.config ?? {}, next)` 校验，不等即抛
   `Configuration for "ui-settings-general" is overridden by a home patch or command-line overlay`
5. `writeFileAtomic(path, …, { mode: 0o600 })` —— 随机后缀 temp（`flag:'wx'`）+ rename
6. `reconcileProfilePatches(root, patches, 'dsh', [id])` 重启被改的行；**失败则把文件回滚成 before 再重抛**

第 2～6 步任一抛错 → `settings/rejected` → `ok:false` → 红字。与现象完全一致。

---

## 3. 已排除的（附实测）

### 3.1 组合与行位置没问题
用 staged 产物（`apps/android/build/layout/node_modules`）在 Node 里跑 `composeEntries`：

```
$ node --input-type=module -e "…composeEntries([dsh-base, dsh-web-app×5, 10-disable, 40-mobile-presets])…"
total rows 204 flattened 204
duplicate ids: none
ui-settings-general => {"id":"ui-settings-general","name":"@deepseek-ai/dsh-client-ui-settings-general"}
ui-settings-models => {"id":"ui-settings-models","name":"@deepseek-ai/dsh-client-ui-settings-models"}
settings => {"id":"settings"…,"disabled":{"__jsExpr":"!ctx.get('profileContext')"}}
config-editor => {"id":"config-editor"…,"disabled":{"__jsExpr":"!ctx.get('profileContext')"}}
disabled count 40
```

同一套组合下模拟 config-editor 第 4 步校验（临时 profile + 一行 config）：

```
row: {"id":"ui-settings-general",…,"config":{"welcomeNoticeVersion":"2026-09-28.1"}}
deep equal? true
```

⇒ 行存在、层级是 root include 直属、overlay（10-disable / 40-mobile-presets）没有覆盖该行、`next` 与组合结果一致。**"overridden by a home patch"与"行缺失"在纯组合层面不成立**。

### 3.2 服务与 profileContext 是活的
`settings` / `config-editor` 两行都带 `disabled: !!js "!ctx.get('profileContext')"`。弹窗能渲染 ⇒ `settings.describe()` 至少成功过一次 ⇒ `profileContext` + `configEditor` + `entries()` + `loadProfileDirectory` + `composeEntries` 这条读路径全部可用。

### 3.3 引擎语言特性没问题
同源 QuickJS 引擎实测（`upstream/experiments/engines/bin/qjs-windows-x86_64.exe`）：

```
findLastIndex = function      findLast = function        Object.hasOwn = function
at = function                 queueMicrotask = function   groupBy = function
toSorted = function           withResolvers = function    structuredClone = undefined
findLastIndex call = 1
```

`structuredClone` 为 undefined，但 `packages/runtime-txiki/src/globals.ts` 有 polyfill（文件内出现 `structuredClone` 安装代码），与 `edit()` 里的 `items.findLastIndex(...)` 无关。

### 3.4 没有东西会写 home patch
全仓 `packages/ build/ scripts/ apps/ package.json` 里没有写 `home/cordis.patch.yml` 的代码（只有 build 期 `check-profile-composition.mjs` 读它）。

---

## 4. 待排查假设（按可能性排序）

| # | 机制 | Host 侧会出现的字样 | 判定方法 |
| --- | --- | --- | --- |
| **H1** | 第 2/6 步 **Loader 重新发布 / 重启被改行失败**（`describe()` 不经过这条路，所以"能读能显、一写就炸"） | 该行 `import` / `apply` 的原始异常（如 `Configuration entry changed during reload`、插件自身错误） | logcat 里点按钮瞬间的新行 |
| **H2** | 第 4 步校验不等（运行时 schema 判定该字段非 volatile、或设备上 home/overlay 层不同） | `Configuration for "ui-settings-general" is overridden by a home patch or command-line overlay` / `Config field "welcomeNoticeVersion" is not volatile` | 同上；静态侧已排除「组合不一致」 |
| **H3** | 第 5 步落盘失败（txiki 的 rename/chmod 或权限） | `ENOTSUP` / `EACCES` / `open(...): …` | 同时看目录里有无 `*.tmp` 残留 |
| **H4** | 客户端 revision 过期（`SETTINGS_CONFLICT`） | `settings namespace "ui-settings-general" changed since it was read (expected N, now M)` | 该场景下重试应成功；用户反馈重试无效 ⇒ 可降权 |
| **H5** | namespace 压根没进 `describe`（客户端 `unavailable`） | 不需要写就有红字 | 看点之前红字是否已存在；Settings 里有没有 General 页 |

> H1 是我认为最可能的一条：它是这条链路上**唯一没有被 `describe()` 提前验证过**的步骤，且完全符合"服务在、能读、能渲染，只有提交写会失败"的观测。

---

## 5. 现场取证步骤（设备接上后 30 秒）

```bash
# 1) 点「继续」的同时抓 Host 日志（APK 日志会镜像到 externalFilesDir/dsh-boot.log）
adb logcat -c
adb logcat -d -s DSH:I | tail -60

# 2) 看写入是否落盘、有无锁/临时文件残留
adb shell ls -l /data/data/com.dshm.harness/files/home/profiles/web/
adb shell cat  /data/data/com.dshm.harness/files/home/profiles/web/cordis.patch.yml

# 3) 区分 H5：Settings 里是否存在 General 页（或直接问该 namespace 的 describe 结果）
```

判读：
- 出现 `overridden by a home patch…` / `not volatile` ⇒ **H2**
- 出现 `ENOTSUP` / `EACCES` / `.lock` 超时 ⇒ **H3 / 锁**
- 出现 `changed since it was read` ⇒ **H4**
- 什么都没有、但 `cordis.patch.yml` 里没有该行 ⇒ **H1 或 H5**，此时先给客户端加一行 `console.error(response.error.message)` 复现（见 D3）

---

## 6. 顺带确认的缺陷（不是本次主因，但都在同一条链路上）

### D1 `node:fs` 的 `writeFile` 丢弃 `flag`，锁与原子写语义被静默降级
`packages/host/core-fs/src/promises.ts`：

```ts
const append = !!(options && typeof options === 'object' && (options as { flag?: string }).flag === 'a')
…
await provider().writeFile(target, toBytes(data), { append, mode })
```

只识别 `'a'`，`'wx'` 被当成普通覆盖写。后果：
- `writeFileAtomic` 的"独占创建 temp"保证失效；
- `withFileLock` 的互斥锁失效（已有 `<file>.lock` 时不会 `EEXIST`，而是把它截断，多写者会同时"拿到锁"）。
- 期望：`wx`/`wx+`/`ax` 等按 Node 语义映射到 `O_CREAT|O_EXCL`，既有文件上必须 `EEXIST`。

### D2 `isDeepStrictEqual` 与 Node 有分歧
`packages/host/core-util/src/deep-equal.ts`，实测对比：

```
ok    plain nested       ours=true  node=true
ok    missing key        ours=false node=false
DIFF  null proto         ours=true  node=false
ok    number vs string   ours=false node=false
```

而 config-editor 第 4 步校验正依赖它。当前不触发本次故障（写入对象是普通对象），但属于"与 Node 行为不一致"的隐患。

### D3 客户端把 Host 的拒绝原因丢掉了
`upstream/.../client/ui-settings/src/client/config-form.ts`：

```ts
if (!response.ok) { await this.recover(generation); return false }
```

`response.error.message`（`settings/rejected` 携带的真实原因）完全没有出口，UI 只有一句通用文案。**这是本次"只能推理、不能直读原因"的根本原因**，建议：
- 至少 `console.error`/`console.warn` 打印 `response.error`；
- 更好：把 `unavailable` / `rejected` 的原因带到欢迎弹窗（或 Settings 页）里。
（按仓库铁律，这属于"新增"或"适配"，须走 `packages/client/*` + `30-extend.patch.yml` 槽位，不许改上游。）

---

## 7. 建议的处理顺序

1. **取证**（第 5 节）——没有这一步，后面都是猜。
2. 按结论修：H1 → 看被重启行的 import/apply；H2 → 查运行时 volatile 判定；H3 → 补 provider 的 rename/chmod 语义。
3. 补 D3（可诊断性），否则下次同类问题还是只能推理。
4. 补 D1（`flag` 语义）——它会让"多写者同时改配置"变成偶发数据损坏，属于迟早要炸的隐患。
5. 回归：`node --test tests/host/*` + `node tests/smoke/run.mjs` + 六项门禁；真机复验「点继续 → 关闭弹窗 → 杀掉重开不再弹」。

---

## 8. 附：本轮用到的探针

- `composeEntries` 组合探针（staged `@deepseek-ai/dsh-app-boot` + `js-yaml` + `entryListSchema`），Node 运行、只读；
- config-editor 第 4 步校验复现（`os.tmpdir()` 下建临时 profile，不碰仓库与设备）；
- 引擎特性探针（`qjs-windows-x86_64.exe -e`）；
- `isDeepStrictEqual` 对照 Node `node:util`；
- 全程未修改任何源码、未改动 upstream。

> 说明：`git status/log` 在本轮沙箱内 EPERM，无法记录基线 commit；`adb devices` 为空，无法取设备日志。
