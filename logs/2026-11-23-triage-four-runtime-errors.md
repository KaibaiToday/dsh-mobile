---
task: triage-four-runtime-errors
date: 2026-11-23
status: done
---

# 四类运行期报错的根因调研（只读）

## 目标

用户报了四类运行期错误，要求判断它们与当前适配工作的关系、以及"要修到什么程度"。
约束：调研期间对项目保持只读，不改任何代码。

## 做了什么

逐个把报错追到源码与运行时证据，结论写在
[docs/architecture/runtime-error-triage.md](../docs/architecture/runtime-error-triage.md)。
要点：

1. **`directoryPickerController` 不可用**：不是缺 provider。实测 `directoryPicker`
   服务 present，`directory-picker`/`workspace-controller` 两个 entry 都已导入且未禁用；
   真正缺的是它依赖的 `workspaceRegistry`（MISSING），上游是 `dsh-workspace` 写盘失败。
2. **`time-context` 时区**：`Intl` polyfill 只装了 `polyfill-force` + `add-all-tz`，
   **没装 `locale-data`**，且默认时区为空。实测 `new Intl.DateTimeFormat('en-US', …)`
   抛 `Missing locale data for`。
3. **`skill-filesystem: not a function`**：`chokidar` 导出形状正常
   （`default.watch` 是函数），阻塞在文件监听本身 —— 与 `hmr` 打开后启动挂死同源。
4. **`persona/icon` PACKAGE_PATH_NOT_EXPORTED**：`dsh-persona` 本就不导出 `./icon`，
   合法。问题在 `dsh-app-boot` 的容错判据依赖 Node 内部 loader 的 `error.code`，
   而引擎里 `ModuleLoader.fromInternal()` 返回 `undefined`，抛出的错误没有 `code`，
   于是不被认作"资源缺失"。
5. **额外发现（优先级最高）**：`globalThis.Buffer` 从未安装。实测
   `dsh-host-directory-picker-native` 直接 `Buffer is not defined`；staged 插件里
   **125 个文件在模块级使用 `Buffer`**。`bundle-dsh.mjs` 现在已无 `banner`，
   `installEngineGlobals` 也不装 Buffer —— 属回归。

## 验证

只读探测，探针文件放在仓库外（`%TEMP%\dshm-probe\`），推到设备执行。

```text
# 服务探测（web profile，端口 3099）
root context: true
svc directoryPicker:   present
svc workspaceRegistry: MISSING
svc shell:             MISSING
svc subprocess:        present
entry directory-picker:     disabled=false imported=true
entry workspace-controller: disabled=false imported=true
entry skill-filesystem:     disabled=true  imported=false

# Buffer 全局
Buffer before bundle: undefined
Buffer after bundle+install: undefined
Buffer after installProcess: undefined
native import FAIL @deepseek-ai/dsh-host-directory-picker-native :: Buffer is not defined

# Intl
longOffset FAILED: Missing locale data for
  at @formatjs/intl-datetimeformat/polyfill-force.js:101

# chokidar 形状（正常）
keys: FSWatcher,WatchHelper,default,watch
default.watch: function
```

## 遗留

修复顺序建议：`Buffer` → `workspace` 写盘 → locale 数据 → 元信息错误分类；
`skill-filesystem`/`hmr` 按"设备无消费者"屏蔽。

本轮按要求**未改动任何代码**，上述修复均未实施。
