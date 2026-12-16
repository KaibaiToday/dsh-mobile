---
task: 调查 ISSUES bug1 的工作区创建无返回值
date: 2026-11-25
status: done
scope: docs
---

## 目标

> 后续进展：已在[默认初始化阻塞调查](2026-11-25-bug1-default-workspace-deadlock.md)复现 initializeDefault → 空 execFile → registry 队列永久等待。这篇保留为首轮 Cookie/静态调查记录，不代表最终根因仅为 Cookie。

阅读本地问题记录 `ISSUES/202611242142.txt` 第 1–10 行（该文件不纳入版本控制），调查 Android WebUI 添加工作区拿不到返回值的成因；不修改业务代码或上游，不把静态猜测当成设备复现。

## 做了什么

### 已验证的请求问题：omit 禁止 Cookie，RPC 在业务入口前被拒绝

调查对象是本仓库 npm 的 `@deepseek-ai/dsh-client-connection@0.2.2-rc.5`，不是当前桌面 DSH GUI，也不是只读上游克隆。

问题记录中请求显式携带 `credentials: "omit"`，没有其他授权字段。浏览器因此不发送认证 Cookie。实际认证实现先读取 Host 绑定的签名 Cookie，无 Cookie 不认证；共享 `/api` 路由鉴权失败直接返回 HTTP 401、纯文本 `unauthorized`，不会进入 `workspace/create`，也没有正常 `server-response` JSON。

证据：

- [Cookie 验证](../node_modules/@deepseek-ai/dsh-client-connection/lib/index.js#L559-L568)。
- [admit 鉴权入口](../node_modules/@deepseek-ai/dsh-client-connection/lib/index.js#L742-L749)。
- [共享 API 路由在业务调用前拒绝](../node_modules/@deepseek-ai/dsh-client-connection/src/index.ts#L146-L158)。
- [原版浏览器 RPC](../node_modules/@deepseek-ai/dsh-client-connection/src/client/rpc.ts#L49-L64)没有设置 omit，浏览器默认是 same-origin；非 2xx 会抛 transport failure，而非返回业务结果。

隔离探针使用实际 npm BrowserAuth、HostConnectionService 拦截器、实际 HTTP bridge，以及由当前 host-http 源码打包的适配实现；只模拟 `tjs.serve`，不监听真实端口。用临时内存密钥签发 Cookie，以相同请求体对比无 Cookie / 有效 Cookie。端点处理器仅返回 reached 标记，不实际创建工作区。实测无 Cookie 得 401 且处理器调用 0 次；带有效 Cookie 得 200 与匹配 rpcId 的 server-response。

**结论边界：**这能解释“记录中的请求为何拿不到正常业务返回值”，但不能证明原始 WebUI 点击的失败就是 Cookie 丢失。记录缺请求 URL、响应状态/正文、Timing、Console。omit 也可能是在导出/手工重放时引入。若原始 Network 是一直 pending，本项不足以解释，因为无 Cookie 的隔离实验会立即 401，并不挂起。

### 业务与持久化链：未证实有永久 pending

- [WorkspaceCommands.create](../node_modules/@deepseek-ai/dsh-api-workspace-controller/src/commands.ts#L45-L63)先 resolveByPath，已有则返回 created=false，否则 registry.create，成功返回工作区投影。普通失败包装为 workspace/invalid-path。
- 请求的 args.request.path 与当前契约相符。create 只登记已有目录，不负责 mkdir；路径在 app 私有目录内，不是问题 2 的外部存储授权需求。
- [新建持久化](../node_modules/@deepseek-ai/dsh-workspace/src/index.ts#L551-L583)依次等待 pending marker、record put、final registry state。若设备路由选择 JSON backend，[原子写入](../node_modules/@deepseek-ai/dsh-storage-json/src/atomic.ts#L24-L55)等待 open(tmp,'wx',0600)、writeFile、sync、close、rename、目录 open/sync/close。
- [控制器串行队列](../node_modules/@deepseek-ai/dsh-api-workspace-controller/src/commands.ts#L235-L238)在 reject 后会恢复，不是一次报错就永久堵塞。真正未结算 Promise 会使本请求及其后继排队，没有内建超时；但本次未找到已证实的未结算点。
- [host HTTP dispatch](../packages/host/core-http/src/index.ts#L265-L282)等待 res.done，因此业务若不结算，浏览器也不会收到响应。这是 pending 的传播机制，不是已证实的触发根因。普通 JSON 响应在隔离实验能完整返回。
- [历史 0666 目录权限事故](2026-11-23-fix-triage-runtime-errors.md#L19-L32)已记录为修复，不能直接认定本次复发。旧 APK 或历史目录损坏需设备证据；也不能仅因另一个 promises 源文件缺少 open 就推断实际打包导出缺失。

### 下一步最短定位方法

1. 从原始失败点击取得 `/api/workspace/create` 的 URL、Status、Response、Timing 与 Console，区分 401、403、200+业务错误、永久 pending。
2. 若 401：检查原始 fetch 是否真设置 omit、Cookie 是否存在且绑定当前 authority；保留正常鉴权，通过带 token 的启动入口建立会话，同源请求用默认/same-origin，不绕过服务端鉴权。跨源不能仅靠 include 解决，仍受 Host/Origin 信任检查。
3. 若 200+workspace/invalid-path：按 error.message 检查路径存在性/目录权限/存储写盘错误。
4. 若一直 pending 且设备确认有有效 Cookie：在入队前/开始执行、resolveByPath、realpath/stat、三次域写入、原子写入各 await 前后记录 enter/resolve/reject，定位首个没有退出的步骤；同时检查真实 backend、设备 APK 版本及 storages mode。不要先改上游或盲加 Promise.race 超时（可能后台继续提交并引发重复写入）。

## 验证

实际运行：

```text
node --version
v24.18.1

.toolchain/android-sdk/platform-tools/adb.exe devices -l
List of devices attached
（无设备，因此没有 Android 原始 UI 现场复现）

node scripts/check-layering.mjs
scanned 68 files
layering OK
node scripts/verify-upstream-pristine.mjs
upstream files: 20410
upstream pristine OK
node build/alias-map.mjs
23 modules used by the mobile closure, 0 unmapped
coverage: 23/23 modules implemented (23 done, 0 wip, 0 todo)
node scripts/check-profile-rows.mjs
upstream rows: 203, our rows: 199
all profile rows still exist upstream
node scripts/check-profile-composition.mjs
patches: 4, rows touched: 39, disabled rows: 30
feature flags: 5 declared, 5 used
composition OK
node scripts/check-links.mjs
checked 104 links
links OK

node_modules/@esbuild/win32-x64/esbuild.exe node_modules/@deepseek-ai/dsh-client-connection/src/browser-auth.ts --bundle --platform=node --format=esm --outfile=.probe-tmp/bug1-browser-auth.mjs
Done
node_modules/@esbuild/win32-x64/esbuild.exe packages/host/core-http/src/index.ts --bundle --platform=node --format=esm --alias:@dshm/host-events=./packages/host/core-events/src/index.ts --alias:@dshm/host-buffer=./packages/host/core-buffer/src/index.ts --outfile=.probe-tmp/bug1-http.mjs
Done
node_modules/@esbuild/win32-x64/esbuild.exe node_modules/@deepseek-ai/dsh-client-connection/src/http-bridge.ts --bundle --platform=node --format=esm --outfile=.probe-tmp/bug1-http-bridge.mjs
Done
node .probe-tmp/bug1-cookie-admission.mjs
launch: 303 cookie issued=true
no-cookie: 401 unauthorized handlerCalls=0
with-cookie: 200 {"type":"server-response","rpcId":"bug1-investigation","result":{"ok":true,"value":{"reached":true}}} handlerCalls=1
```

调查工具踩坑：当前目录没有 Git 元数据，`git status --short` 返回 `fatal: not a git repository`，无法提供 git diff。Node 的 esbuild JS API 捕获子进程管道在沙箱下报 spawn EPERM，未变相重试捕获，而改为直接执行本地 esbuild 二进制（继承输出）。通用 RPC register 不接受保留 /api 通道，探针修正为 registerInterceptor + createSharedFetchHandler；Node 不允许剥离 node_modules 中的 TS，故同样用直接 esbuild 将 http-bridge 编译到隔离目录。以上失败均为调查探针设置问题，不是 Android bug1 的证据。

调查收尾运行 `node scripts/check-worklog.mjs --write` → `wrote logs/INDEX.md (60 entries)`、`work logs OK`；`node scripts/check-worklog.mjs --strict` → `work logs: 60 / work logs OK`；`node scripts/check-links.mjs` → `checked 116 links / links OK`；`node scripts/verify-upstream-pristine.mjs` → `upstream files: 20410 / upstream pristine OK`。

## 遗留

- 尚不能宣称原始 Android WebUI bug1 已完全定位或修复；缺原始响应信息与在线设备。
- 无业务源码、上游、APK 或账号数据变更。保留隔离目录中的探针及三份构建产物，便于复核；工作日志索引按脚本生成。
