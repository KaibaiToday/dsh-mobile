---
task: process-getbuiltinmodule
date: 2026-11-23
status: done
scope: runtime, host, profile, docs
---

# `skill-filesystem …: not a function`：缺的是 `process.getBuiltinModule`

## 目标

用户报 `skill-filesystem (@deepseek-ai/dsh-skill-filesystem): not a function` 未解决。
上一轮把它记成"设备无可用 watcher，按无消费者屏蔽"，本轮要求查清并真正修掉。

## 报错的位置与触发条件

这行字符串来自 `dsh-agent-preset-registry` 的 `diagnostic()`，格式
`` `${entry.options.id} (${entry.options.name}): ${detail}` ``。它报的是**预设里的行**，
不是 host 树的 `skill-filesystem` 行（后者在 web profile 里本来就被
`dsh-web-app/cordis.patch.yml` 关掉，预设自带本地 skill 发现）。

所以 boot 日志里看不到它：预设的 `plugins` 列表只在**挂载预设时**才展开。
`ctx.agentPresets.list()` 会挂载并审计，这就是前端"预设加载失败"的数据源。实测：

```text
preset standard: BROKEN
  skill-filesystem (@deepseek-ai/dsh-skill-filesystem): not a function
preset cordis: BROKEN
  skill-filesystem (@deepseek-ai/dsh-skill-filesystem): not a function
preset minimal: usable
```

## 根因

`presets/standard.patch.yml:44`（`ptc`/`cordis` 同款）把 `customSkillDirs` 写成：

```yaml
- !!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(
      process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')
```

`cordis-plugin-loader` 的求值器是 `new Function('ctx','expr','with (ctx) { return eval(expr) }')`，
`process` 落到全局 shim；而 shim 只有 Node 20 的成员，没有 Node 22.3 才有的
`getBuiltinModule`。实测：

```text
typeof process.getBuiltinModule: undefined
evaluation FAILED: TypeError: not a function
```

QuickJS 的 TypeError 不带被调用者名字（V8 会写 `process.getBuiltinModule is not a function`），
所以报错只剩 `not a function`，看不出缺的是谁 —— 上一轮因此误判到 watcher 上。

## 做了什么

1. `packages/runtime-txiki/src/process.ts`
   - 新增 `registerBuiltinModule(specifier, namespace)` / `hasBuiltinModule()`，一张以
     去掉 `node:` 前缀的 id 为键的注册表（Node 两种拼写等价）。
   - `ProcessShim` 增加 `getBuiltinModule()`，查表；未注册时抛
     `ERR_UNKNOWN_BUILTIN_MODULE`（Node 的 code 与 "No such built-in module: x" 措辞），
     而不是返回 `undefined`。
2. `packages/host/core-process/src/index.ts`：specifier 面补一个转发，`import process from 'node:process'`
   的消费者也能用。
3. `packages/profile-mobile/src/builtin-modules.ts`（新）：`installBuiltinModules()` 按设备
   import map 的 `node:` 清单逐个 `import()`，成功即注册。specifier 用**变量**传入，
   避免打包器内联 —— 这样拿到的是 `host/*.js` 的实例，与 staged 插件 import 到的是同一个。
   单条失败只跳过（`skipped`），不让启动依赖包树形状。
4. 挂载点：`entry.ts` 的 `boot()` 在 `installProcess` 之后、`runProfile` 之前；`boot-dsh.ts` 同样处理。
5. `tests/engine/globals.spec.mjs`：加 2 条（注册表可读、未注册抛 Node 的 code），
   Node 与 QuickJS 双引擎各 16 checks 全过。

## 验证（Android x86_64 模拟器，重新 staging + 部署 + 装 APK）

```text
installBuiltinModules: registered=42 skipped=[]
getBuiltinModule(node:path): function
preset standard: 不再含 skill-filesystem 行
composition standard(24): … @deepseek-ai/dsh-skill-filesystem, @deepseek-ai/dsh-tool-skill …
composition ptc(23):      … @deepseek-ai/dsh-skill-filesystem …
composition cordis(24):   … @deepseek-ai/dsh-skill-filesystem …
```

即 `skill-filesystem` 已真正进入三套预设的激活组合（不是"不再报错"而已），
`chokidar` 正常，watcher 不需要屏蔽 —— 上一轮的屏蔽结论作废。

App 路径同样复验：`dshm-harness-x86_64.apk` 重装后 `ready` /
`entries=205 imported=164 disabled=41`，启动耗时未变（42 个预载模块都在 import map 里，
读盘成本可忽略）。

门禁：alias-map / layering / upstream-pristine / profile-rows / profile-composition /
links 全绿；`test:engine` 里 fs、module 的 quickjs 失败是既有问题
（`@dshm/shared-capabilities` 裸导入），与本次无关。

## 遗留

同一症状面、另一个根因，本轮未做：修完这条后三套预设仍报 BROKEN，但等待的是**主机服务**。

```text
tool-bash → waiting for shell          workflow-ptc → waiting for ptcRuntime
tool-workflow → waiting for workflowEngine    tool-cordis → waiting for cordisInspect
```

这些 provider 正是 `10-disable.patch.yml` 在主机平面关掉的，但预设 `plugins` 里的同名行
还在，于是永远 pending；`diagnostic()` 把 pending 一并算 broken，前端显示"加载失败"
并拒绝切换（`switchRefused` / `standardUnavailable`）。要让 App 真正可选标准模式，
需要在预设层禁用这些行（config 覆盖），或恢复对应服务（设备上不可行）。
已写入 triage 文档 2b 节末尾，留作下一项。
