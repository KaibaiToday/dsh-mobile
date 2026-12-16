---
task: 定位 bug1 默认工作区初始化占满注册表队列
date: 2026-11-25
status: done
scope: docs
---

## 目标

继续 [上一轮调查](2026-11-25-bug1-workspace-create-investigation.md)，找到能够解释 `workspace/create` 永久 pending 的具体触发链，而不止于无 Cookie 的 401。仅调查和隔离复现，不修改业务代码或只读上游。

## 做了什么

### 根因：默认初始化在注册表队列内等待一个永不回调的 execFile

已使用真实 npm workspace、controller commands、storage-domain、JSON backend 与当前 host-fs/child-process 实现，在隔离目录复现该链。复现不依赖真实账号，不运行外部命令。

1. **前端自动触发，不需要用户先点创建默认工作区。** [navigation.ts:431–457](../node_modules/@deepseek-ai/dsh-client-ui-workspace/src/client/navigation.ts#L431-L457)等待 Workspace 与 Session 两份 baseline ready；[465–499](../node_modules/@deepseek-ai/dsh-client-ui-workspace/src/client/navigation.ts#L465-L499)在没有有效选择、工作区和会话均为空时调用 initializeDefaultWorkspace → workspaces.initializeDefault。
2. **默认目录查询占着 registry 的串行写队列。** [WorkspaceRegistry.initializeDefault:274–290](../node_modules/@deepseek-ai/dsh-workspace/src/index.ts#L274-L290)在 enqueueOperation 的 operation 内 await resolveDirectory，而不是在队列外查询。
3. **Android 以 Linux 身份运行。** [launcher:43–53](../apps/android/launcher/boot-app.mjs#L43-L53)安装 platform=linux。没有 documentsDirectory override 时，[default-directory.ts:45–64](../node_modules/@deepseek-ai/dsh-api-workspace-controller/src/default-directory.ts#L45-L64)执行 xdg-user-dir DOCUMENTS。
4. **命令执行 Promise 只由 execFile callback 结算。** [runner.ts:25–44](../node_modules/@deepseek-ai/dsh-native-command/src/runner.ts#L25-L44)创建 Promise，把 signal 交给 execFile；它自己没有 abort listener。
5. **host execFile 不执行回调，也不处理 signal。** [core-child-process:13–38](../packages/host/core-child-process/src/index.ts#L13-L38)的 execFile 只是返回 new ChildProcess；不抛错、不调用 callback、不发 error/close。因此注释承诺的 ENOTSUP 实际没有报告。
6. **默认 10 秒 deadline 无法救场。** [controller:103–110](../node_modules/@deepseek-ai/dsh-api-workspace-controller/src/index.ts#L103-L110)只是构造 AbortSignal.timeout 并和 caller signal 合并，依赖 execFile 响应；空实现忽略信号，所以 signal aborted 后 Promise 仍 pending。
7. **用户手动 create 被同一队列堵住。** [registry.create:254–259](../node_modules/@deepseek-ai/dsh-workspace/src/index.ts#L254-L259)先完成 realpath/stat，再 enqueueOperation；队尾依赖未完成的默认初始化，因此永远不能执行创建写盘。控制器也等待 registry 返回，HTTP 适配器等不到 res.end，表现为拿不到返回值。此时通常尚未进入手动 create 的 JSON/fsync 链。

这解释了“目录浏览可以使用，但选择目录后的添加工作区一直等待”：浏览目录不必取得 registry 写队列，而登记工作区必须排队。

### 三组对照复现

默认初始化探针（`bug1-default-init-runner.mjs`，未纳入仓库）使用真实默认目录函数、真实 host execFile 占位和真实 registry 队列；平台通过该函数提供的 internals 注入为 linux，截止信号缩短为 50ms，等待 160ms 观测。原版控制器默认 10 秒只改变等待时间，不改变信号被忽略的结果。

| 目录查询行为 | 默认初始化 | 随后手动 create |
| --- | --- | --- |
| Linux 自动查询，当前空 execFile | deadline 已 aborted，仍 pending | pending |
| 显式 documentsDirectory，跳过 native command | resolve | resolve |
| 模拟命令明确 reject ENOTSUP | reject ENOTSUP | resolve |

注意第三组在函数现有的 runner 注入点模拟能力失败，没有修改生产 execFile。明确 reject 能释放队列；真正的问题不是“命令不能运行”，而是“不能运行却永不报告完成或失败”。

另用持久化集成探针（`bug1-chain-runner.mjs`，未纳入仓库）单独跑正常 create → 幂等复用 → 缺失路径 → 注入一次 native write EIO → 再次创建 → 关闭并重载，均按预期结算，最终读回两个工作区。这将正常 JSON 持久化与上述更早的排队阻塞区分开。该探针的底层 syscalls 使用 Windows Node fs，不能当作 Android native fsync 实测。

### 核对当前 APK，而非仅看源码

只读 ZIP 分析当前正式 ARM64 APK，独立复核者确认：

- import map 将 node:child_process 映射到 host/core-child-process.js，包内 execFile 仍是空实现；与 staged 文件 `apps/android/build/layout/host/core-child-process.js:67–69` 一致。
- 前端 bundle 包含 watchNavigation 与空 Workspace/Session 自动 initializeDefault 分支。
- 全部 303 个 YAML 中没有 documentsDirectory 或 documentsLookupTimeoutMs 配置。Web composition 的 `apps/android/build/layout/node_modules/@deepseek-ai/dsh-web-app/cordis.patch.yml` 第 157–159 行没有目录 override，第 393–394 行仍挂载 ui-workspace。
- 三份本地 ARM64 APK 的 host/core-fs.js 哈希前 20 位均为 e1e9bc757f0d9a968f52，与 dist-host/staged 相同，已包含只对显式创建 mode 补 chmod 的修复。不能归因于打包漏掉旧 chmod 修复。

**触发边界：**前后端均要求首次空数据等条件；已有工作区、已有会话、已有 defaultWorkspaceId、显式 documentsDirectory、或没有先发起初始化时未必触发。设备用户持久化 patch 与实际安装包仍未知，不能声称已复现用户原始设备现场，但当前出厂配置和隔离实验已经证实这条具体缺陷。

### 修复建议（本轮未实施）

1. 移动 composition 为 workspace-controller 提供应用可访问的 documentsDirectory，绕开不存在的桌面 Documents 查询。路径应由移动配置/宿主注入，不改上游或硬编码到通用 host 模块。
2. 修复 host child_process 的能力失败契约：未实现的 execFile 必须异步回调 ENOTSUP，并合理处理错误事件/取消，不能返回永不通知的对象。需要单测回调与 AbortSignal，不应只是加一个吞 pending 的 Promise.race。
3. 对照测试需要覆盖“首次自动 initializeDefault 后再手动 create”，不能只直接调用 create 或只检查模型目录 RPC。
4. 上轮 Cookie 结论仍成立但属于另一条路径：credentials=omit 会被立即 401，不是本次复现的队列挂起。不要把二者合并成一个原因。

### 其他发现与排除

原生 open/write/fsync/close 的正常成功和普通失败分支均走统一 TJS_SettlePromise，未找到漏结算证据。额外发现 FileHandle.writeFile 只写一次且忽略返回字节数，短写可假成功；这是另一项可靠性缺陷，不是此次 pending 根因，本轮不扩展修复。

## 验证

实际命令与关键输出：

```text
node_modules/@esbuild/win32-x64/esbuild.exe .probe-tmp/bug1-chain-entry.mjs --bundle --platform=node --format=esm --alias:node:fs/promises=./packages/host/core-fs/src/index.ts --alias:node:child_process=./packages/host/core-child-process/src/index.ts --alias:@dshm/host-buffer=./packages/host/core-buffer/src/index.ts --alias:@dshm/host-events=./packages/host/core-events/src/index.ts --alias:@dshm/host-stream=./packages/host/core-stream/src/index.ts --outfile=.probe-tmp/bug1-chain-bundle.mjs
962.5kb / Done in 49ms

node .probe-tmp/bug1-default-init-runner.mjs
linux lookup without override: {"aborted":true,"initialization":"pending","subsequentCreate":"pending","workspaceCount":0}
explicit documentsDirectory: {"initialization":"resolved","subsequentCreate":"resolved","workspaceCount":2}
explicit ENOTSUP: {"initialization":"rejected:ENOTSUP","subsequentCreate":"resolved","workspaceCount":1}
PASS reproduced: ignored execFile callback + ignored abort permanently occupies registry queue; explicit directory or settled failure avoids it

node .probe-tmp/bug1-chain-runner.mjs
reject native.write 712 EIO
resolve native.close
resolve provider.unlink
reject commands.create workspace/invalid-path
（下一次创建及重载结算）
PASS first + idempotent + missing + injected EIO + queue recovery + reload: 2 durable workspaces
```

环境限制：只读模拟器尝试在端口 5570 启动，反复报创建 emu-last-feature-flags.protobuf.lock 被 Windows 拒绝，已通过 managed job kill 停止，未安装 APK或操作真实应用数据。按权限诊断技能运行授权的单次非沙箱诊断；目标锁文件不存在，输出 NOT_THIS_CLASS / FIXED=0 / GRANTED=0 / REFUSED=1 / rollback=not-needed / nextAction=stop，没有修改任何权限，无恢复命令。权限诊断 JSONL `acl-report-501d7a185b6446bd86e5f022a6213620.jsonl` 未纳入仓库。没有再次修权限或变相重试模拟器。继续 Android 实测需用户临时切到完全权限；也可把此会话及报告作为反馈，以便覆盖模拟器锁文件创建场景。

收尾实际命令：`node scripts/check-worklog.mjs --write` → `wrote logs/INDEX.md (61 entries)`；`node scripts/check-worklog.mjs --strict` → `work logs: 61 / work logs OK`；`node scripts/check-layering.mjs` → `scanned 68 files / layering OK`；`node scripts/verify-upstream-pristine.mjs` → `upstream files: 20410 / upstream pristine OK`；`node build/alias-map.mjs` → `23 modules / 0 unmapped / 23 done`；`node scripts/check-profile-rows.mjs` → `all profile rows still exist upstream`；`node scripts/check-profile-composition.mjs` → `composition OK`；`node scripts/check-links.mjs` → `checked 134 links / links OK`。

## 遗留

- 本轮完成根因调查和可重复隔离验证，没有修业务代码、child_process 实现或 profile 配置。
- 尚无 Android 原始浏览器网络现场：应确认先前 workspace/initializeDefault 是否 pending，以及用户 Cookie 请求是否正常。
- 模拟器权限限制阻止了 Android 现场对照；不是 bug1 本身的证据。临时探针及隔离存储保留在调查目录，正式测试与 APK 未改动。
