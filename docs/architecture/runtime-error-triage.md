# 四类运行期报错的根因调研

本文回答的是"这几条报错是什么、和适配工作什么关系、要修到什么程度"。
所有结论都有设备上的实测输出支撑；**推断与实测分开标注**。

> **状态更新（2026-11-23 晚）**：下表所列四条已全部修复并在设备上实测收口，
> 见 [工作日志](../../logs/2026-11-23-fix-triage-runtime-errors.md)。
> 其中 #1 的真实根因比本文结论更深一层：不是 fs 能力缺口，而是
> `core-fs` 的 `open()` 用默认 mode 对**目录**补了 chmod，把目录权限改成了
> 0666（无执行位），第一次写盘后目录即不可遍历。#2a 也修到了第三层：
> 除 locale 数据与默认时区外，polyfill 闭包还缺 NumberFormat / PluralRules /
> ListFormat。
>
> **再订正（2026-11-23 深夜）**：#2b 原结论（"设备无可用 watcher"）是错的，
> `skill-filesystem` 的失败与 watcher 无关，是 `process.getBuiltinModule` 缺失
> 导致预设的 `!!js` 配置表达式抛 `TypeError: not a function`。已修，见下文 2b 节
> 与 [工作日志](../../logs/2026-11-23-process-getbuiltinmodule.md)。修复后
> `skill-filesystem` 进入 standard/ptc/cordis 三套预设的激活组合。

调研对象（均来自 Android x86_64 模拟器上的 web / headless profile 实跑）：

1. `directoryPicker/list: active Service "directoryPickerController" is unavailable`
2. `time-context: failed to resolve the system time zone` / `skill-filesystem: not a function`
3. `Plugin metadata for @deepseek-ai/dsh-persona: ModuleResolveError: PACKAGE_PATH_NOT_EXPORTED`
4. （调研中发现的、优先级最高的一条）`globalThis.Buffer` 从未安装

---

## 0. 先说结论

| # | 症状 | 根因所在层 | 阻塞类型 | 可纯 JS 修复 |
| --- | --- | --- | --- | --- |
| 4 | `Buffer is not defined` | runtime（全局安装） | 回归，辐射 125 个文件 | 是 |
| 3 | `PACKAGE_PATH_NOT_EXPORTED` 未被容错 | host（`node:module` 语义） | 跨引擎语义缺口 | 是 |
| 2a | `Intl` 缺 locale 数据 | runtime（polyfill 装配） | 配置缺失 | 是 |
| 2b | `skill-filesystem: not a function` | runtime（缺 `process.getBuiltinModule`） | 预设 `!!js` 配置表达式求值失败 | 是 |
| 1 | `directoryPickerController` 不可用 | 上游链路（`workspaceRegistry` 缺失） | 连锁下游 | 是（先修写盘） |

**修复顺序建议**：4 → 1 的上游（写盘）→ 2a → 3；2b 按"设备无消费者"屏蔽。

---

## 1. `directoryPickerController` 不可用：不是缺 provider，是上游服务缺失

### 实测

在 web profile 上做的服务探测（端口 3099，避开上一轮的占用）：

```text
root context: true
svc directoryPicker:      present
svc skills:               present
svc webServer:            present
svc connection:           present
svc workspaceRegistry:    MISSING      ← 关键
svc shell:                MISSING
svc subprocess:           present
entry directory-picker:   disabled=false imported=true
entry workspace-controller: disabled=false imported=true
```

而三个相关包单独 import 都是成功的（`dsh-host-directory-picker-browse`、
`dsh-client-ui-directory-picker-browse/native` 全部 OK）。

### 结论

`directoryPicker` **服务本身是存在的**，报错里的 `directoryPickerController` 是
`dsh-api-workspace-controller` 插件导出的 controller，它注入 `workspaceRegistry`。
本次探测中 `workspaceRegistry` 缺失，所以 controller 没激活，Typert gateway 就报
"active Service … is unavailable"。

链条：

```text
dsh-workspace ──写盘失败──▶ workspaceRegistry 缺失
                                   │
                                   ▼
                        workspace-controller 不激活
                                   │
                                   ▼
                  gateway: directoryPickerController unavailable
```

写盘失败的证据在更早的 boot 日志里出现过：`dsh-workspace … at writeAtomic
(dsh-storage-json/lib/index.js)`。

### 需要修到什么程度

先让 `workspace` 的 `writeAtomic` 在设备上成功（它走 `open(tmp,'wx',0o600)` →
`writeFile`/`sync`/`close` → `rename` → `fsyncDirectory`）。这条通了，
`workspaceRegistry`、`session-controller`、`workspace-filesystem` 一类会一起恢复。

---

## 2a. `time-context`：`Intl` polyfill 缺 locale 数据

### 实测

```text
typeof Intl: function
plain formatter ok, resolved tz=undefined        ← 默认时区解析不出来
format: ...
longOffset FAILED: Missing locale data for
  at invariant (@formatjs/intl-datetimeformat/polyfill-force.js:101)
  at InitializeDateTimeFormat (…:2240)
```

### 结论

两个独立缺口：

1. **没有 locale 数据**。`installIntl()` 只引了 4 个 `polyfill-force` + `add-all-tz`，
   **没有引 `locale-data`**。`@formatjs/intl-datetimeformat/locale-data/en.js` 就在包里，
   只是没加载。
2. **没有默认时区**。`resolvedOptions().timeZone` 是 `undefined`，因为引擎没有 ICU，
   polyfill 不知道该猜哪个时区。

`dsh-time-context` 的 `createTimestampFormatter()` 恰好是**不带 locale** 构造
`new Intl.DateTimeFormat("en-US", …)`… 注意它其实传了 `"en-US"`，但报错是
`Missing locale data for `（locale 为空）—— 说明 polyfill 在解析 `"en-US"` 时先查
默认 locale 表，而表是空的。

调用形态（来自 `dsh-time-context/lib/index.js`）：

```js
new Intl.DateTimeFormat("en-US", {
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
  hourCycle: "h23", timeZoneName: "longOffset",
})
```

### 需要修到什么程度

加载 `locale-data/en.js`（或所需 locale），并给 `__setDefaultTimeZone` 传入设备时区。
两者都是纯 JS，可在模拟器上验证。

---

## 2b. `skill-filesystem: not a function`：`process.getBuiltinModule` 缺失

> **2026-11-23 晚订正**：本节原结论（"watcher 在设备上不可用"）是错的。真正的根因是
> `process` 缺 `getBuiltinModule`，watcher 与这条报错无关。以下为订正后的实测链。

### 报错从哪里来

`skill-filesystem (@deepseek-ai/dsh-skill-filesystem): not a function` 这一行由
`dsh-agent-preset-registry` 的 `diagnostic()` 产出（格式：
`` `${id} (${name}): ${detail}` ``）。它列出的是**预设里激活失败的行**，不是 host 树的
`skill-filesystem` 行 —— 后者在 web profile 里本来就被 `disabled: true`（预设自带本地发现）。

实测（web profile，调用 `ctx.agentPresets.list()`）：

```text
preset standard: BROKEN
  skill-filesystem (@deepseek-ai/dsh-skill-filesystem): not a function
preset cordis: BROKEN
  skill-filesystem (@deepseek-ai/dsh-skill-filesystem): not a function
preset minimal: usable
```

### 根因

预设把 `customSkillDirs` 算成一个 `!!js` 表达式
（`@deepseek-ai/dsh-web-app/presets/standard.patch.yml:44`）：

```yaml
customSkillDirs:
  - !!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(
        process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')
```

`cordis-plugin-loader` 的求值器是 `new Function('ctx','expr','with (ctx) { return eval(expr) }')`，
所以 `process` 取的是全局 shim。而 `packages/runtime-txiki/src/process.ts` 从未提供
`getBuiltinModule`（Node 22.3+ 才有）：

```text
typeof process.getBuiltinModule: undefined
evaluation FAILED: TypeError: not a function
```

QuickJS 的 TypeError 不带被调用者名字（V8 会说 `process.getBuiltinModule is not a function`），
所以只剩 `not a function`，掩盖了缺的是哪个成员。

这也解释了为什么 boot 日志里看不到它：host 树的 `skill-filesystem` 行是 disabled，
预设里的行只在**挂载预设时**才展开，`list()`/开会话时才触发。

### 修法

Node 的这个 API 是同步的，本引擎的模块加载是异步的，因此只能"先装后答"：

- `runtime-txiki`：加 `registerBuiltinModule(specifier, namespace)` 注册表，
  `process.getBuiltinModule(id)` 从表里查，未注册时抛
  `ERR_UNKNOWN_BUILTIN_MODULE`（Node 的 code 与措辞）；
  `node:process` 的 specifier 面同步补一个同名转发。
- `profile-mobile/src/builtin-modules.ts`：boot 时按设备 import map 的 `node:` 清单
  逐个 `import()`（变量 specifier，故意不让打包器内联，保证与 staged 插件拿到同一实例），
  成功即注册。实测 **42/42 注册，0 skip**。
- 挂载点：`entry.ts` 的 `boot()` 在 `installProcess` 之后、`runProfile` 之前。

### 修后实测

```text
getBuiltinModule(node:path): function
preset standard: BROKEN → 不再有 skill-filesystem 行
composition standard(24): [… , @deepseek-ai/dsh-skill-filesystem, @deepseek-ai/dsh-tool-skill, …]
composition ptc(23):      [… , @deepseek-ai/dsh-skill-filesystem, …]
composition cordis(24):   [… , @deepseek-ai/dsh-skill-filesystem, …]
```

`skill-filesystem` 已实际进入三套预设的激活组合（不再只是"没报错"），
`chokidar` 也照常工作 —— 设备上并不需要屏蔽 watcher。

### 剩下的问题（同一处症状面，另一个根因）

修完这条后，三套预设仍报 BROKEN，但等待的是**主机服务**而不是本地模块：

```text
preset standard: tool-bash → waiting for shell
                 workflow-ptc → waiting for ptcRuntime
                 tool-workflow → waiting for workflowEngine
preset cordis:   + tool-cordis → waiting for cordisInspect
```

这些 provider 正是 `10-disable.patch.yml` 在主机平面关掉的（`ptc-runtime`、`workflow-ptc`、
`tool-workflow`、`cordis-host-runner` 等），但**预设 `plugins` 里的同名行还在**，于是永远
pending；`diagnostic()` 会把 pending 与 failed 一起算作 broken，前端因此显示
"加载失败"并拒绝切换。修法要么把预设里这些行一并禁用（需要在预设层做 config 覆盖），
要么让主机继续提供这些服务（设备上不可行）。已另开事项，不在本条范围内。

---

## 3. `persona/icon`：错误分类依赖 Node 内部 loader

### 实测

`dsh-persona` 的 `exports` 确实没有 `./icon`：

```json
{ ".": {…}, "./src/*": "./src/*", "./package.json": "./package.json", "./locale/*.json": "./locale/*.json" }
```

读包元信息的代码（`dsh-app-boot`）：

```js
const exported = optionalResourcePath(`${specifier}/icon`, parentURL);
```

`optionalResourcePath` 的容错判据：

```js
function missingResource(error) {
  const code = error?.code;
  return code === "ERR_PACKAGE_PATH_NOT_EXPORTED" || code === "ERR_MODULE_NOT_FOUND"
      || code === "MODULE_NOT_FOUND" || code === "ENOENT" || code === "ENOTDIR";
}
function resolvePluginResource(specifier, parentURL) {
  const loader = ModuleLoader.fromInternal();
  if (loader === void 0) throw new Error("Plugin metadata requires the Node module resolver");
  …
}
```

而 `ModuleLoader.fromInternal()`（`@deepseek-ai/cordis-plugin-loader`）的实现是：

```js
requireInternal("internal/modules/esm/loader")?.getOrInitializeCascadedLoader()
```

### 结论

引擎里没有 Node 的 `internal/modules/esm/loader`，`fromInternal()` 返回 `undefined`，
于是抛出的错误**没有 `code` 字段**，不被 `missingResource` 认作"资源缺失"，
一路冒到界面上变成 `ModuleResolveError: PACKAGE_PATH_NOT_EXPORTED`。

这是**跨引擎语义缺口**：这套错误分类完全建立在 Node 的内部 loader 与 `code` 约定上。

### 需要修到什么程度

让 `resolvePluginResource` 在"这个包没有导出该子路径"时抛出**带
`ERR_PACKAGE_PATH_NOT_EXPORTED` code 的错误**。判据不需要 Node loader：
包清单里的 `exports` 就足以判定。纯 JS 可修。

顺带一提：这**不是** `dsh-persona` 的 bug —— 一个包不导出 `./icon` 是完全合法的，
没有图标就是没有图标。

---

## 4. 最高优先级：`globalThis.Buffer` 从未安装

### 实测

```text
Buffer before bundle: undefined
Buffer after bundle+install: undefined
Buffer after installProcess: undefined
```

直接后果（实测）：

```text
native import FAIL @deepseek-ai/dsh-host-directory-picker-native :: Buffer is not defined
```

影响面：staging 出来的插件包里，**125 个文件在模块级使用 `Buffer`**。

### 结论

`installEngineGlobals()` 里没有任何对 `globalThis.Buffer` 的赋值；
`build/bundle-dsh.mjs` 当前也**没有 `banner` 配置**了（曾经用
`globalThis.Buffer ??= __dshmBuffer` 的 banner 补过这件事）。

这是一个**回归**：某些插件一直没跑起来，可能只是因为它 eval 时就碰到了 `Buffer`。

### 需要修到什么程度

一处补齐即可（在引擎全局安装阶段 `globalThis.Buffer ??= …`），收益覆盖整片插件。
按分层规则应落在 `packages/runtime-txiki/`（runtime 层），而不是 host 或 staging。

---

## 附：调研方法与可复现性

所有探测都遵守"不改项目代码"的约束，探针文件写在仓库之外的临时目录，再推到设备
`/data/local/tmp/` 执行。关键手法：

| 手法 | 用途 |
| --- | --- |
| 单独 import 每个嫌疑包 | 区分"模块形状问题"与"运行时语义问题" |
| 读 `ctx.get('<service>')` | 判断是"服务没 provider"还是"provider 没激活" |
| 读 `loader.entries()` 的 `disabled` / `moduleNamespace` | 区分"被屏蔽"与"导入失败" |
| 直接构造 `Intl.DateTimeFormat` | 把"缺 locale"与"缺时区"拆成两个可独立验证的事实 |
| 换端口重跑 | 排除上一轮进程占用 3080 造成的假失败 |

**一个反复出现的陷阱**：`tjs.serve` 在端口已被占用时抛的是
`failed to create HTTP server vhost`，看起来像参数错误。排查时必须先
`pkill -f tjs` 并换端口，否则会把"端口冲突"误诊为"代码缺陷"。
