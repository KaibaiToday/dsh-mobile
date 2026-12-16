---
task: WP-03 文件日志恢复语义核实与硬化（task-2）
date: 2026-12-12
status: done
---

## 目标

在现有 truncate 和 JSONL 恢复实现上寻找真实消费者仍可触发的缺陷。只修改 task-2 指定的文件系统范围；不修改上游、npm、manifest、公共构建、运行时和日志索引。遵照主代理协调，不重建共享 dist-host。

## 做了什么

先读 AGENTS，get task-2 revision 1 后 claim 为 revision 2。阅读 core-fs FileHandle、fs-mobile provider、现有三组回归，以及安装的 npm JSONL 消费者 appendLines / rollbackAppend / repair / lease。修改前 18 项回归通过，说明保留前缀、零扩展、半行修复及写入/fsync失败回滚已有实现，无需再做一份。

Node v24.18.1 实测揭示剩余边界：已关闭句柄 writeFile('') 应拒绝 EBADF，fd 应变 -1，重复 close 应成功；close 应等待整段 writeFile；带自定义取消原因的 writeFile 应抛 AbortError / ABORT_ERR 并保存 cause。现有适配器空写入可绕过 native 检查、readFile 忽略 signal，close 每次都进 native，可能让旧句柄再次关闭或注销已复用 fd 的新所有权。

在 core-fs FileHandle 集中保护整段异步操作，close 拒绝新 I/O、等待已启动操作完成后只进入一次 native close，完成或失败后重复 close 成功。fd 在关闭时变 -1；读写取消采用 Node 错误形状，分段读取之间检查取消并验证 native 返回计数，避免负数/非整数/超长计数被静默接受。保留已有短写循环及 native receiver 绑定。

增加确定性短写与 close 竞争、失败 close 后再次关闭、关闭后空 I/O、取消、无效读取计数及 fd 复用所有权回归。真实 npm JSONL 新增“部分写入 EIO + 回滚 truncate EACCES”故障注入：AggregateError 按顺序保存两个错误，完整前缀未变、残留半行仍可取证，关闭无泄漏，再次打开后修复并连续写入 seq 0/1/2。没有修改消费者以迁就适配层。

在 fs.spec 中补四项可运行于 Node / QuickJS 的生命周期检查。fs-mobile 原实现经核实无需修改。

## 验证

实际执行：

```text
node --test tests/regression/jsonl-truncate.test.mjs tests/regression/fs-io.test.mjs tests/regression/file-handle-lock.test.mjs
修改前：tests 18, pass 18, fail 0
最终：tests 25, pass 25, fail 0, cancelled 0, skipped 0

node tests/smoke/run.mjs
tests 27, pass 27, fail 0, cancelled 0, skipped 0
```

通过 Node 原生 fs/promises 小探针核实：

```text
close 后 fd: -1
重复 close: ok
close 后 writeFile('') / readFile / sync / truncate: EBADF Error
pre-abort 自定义原因: ABORT_ERR AbortError custom
4 MiB writeFile 并立即 close: completion-order write,close; closed-fd -1
先用原生 closeSync 关闭底层 fd，再 FileHandle.close:
close 0 EBADF -1
close 1 ok -1
```

使用独立临时入口将 fs.spec 的 core-fs 导入指向源码，不改共享 dist-host；用本地 esbuild 可执行文件打包，host-buffer/stream/events 指向源码，运行相同产物：

```text
node_modules/@esbuild/win32-x64/esbuild.exe .probe-tmp/fs-recovery-entry.mjs --bundle --format=esm --platform=neutral --target=es2022 --outfile=.probe-tmp/fs-recovery-spec.mjs --alias:@dshm/host-buffer=./packages/host/core-buffer/src/index.ts --alias:@dshm/host-stream=./packages/host/core-stream/src/index.ts --alias:@dshm/host-events=./packages/host/core-events/src/index.ts
node .probe-tmp/fs-recovery-spec.mjs
checks: 21, failures: 0; RESULT PASS
upstream/experiments/engines/bin/qjs-windows-x86_64.exe .probe-tmp/fs-recovery-spec.mjs
checks: 21, failures: 0; RESULT PASS
```

最终六门禁：

```text
node scripts/check-layering.mjs
scanned 100 files; layering OK
node scripts/verify-upstream-pristine.mjs
upstream files: 20410; upstream pristine OK
node build/alias-map.mjs
23 modules used by the mobile closure, 0 unmapped; 23/23 implemented
node scripts/check-profile-rows.mjs
upstream rows: 203, our rows: 199; all profile rows still exist upstream
node scripts/check-profile-composition.mjs
actual npm release: 5 overlays, 206 root declarations, 42 builtin mappings
composition OK (APK overlays and both Agent presets)
node scripts/check-links.mjs
checked 258 links; links OK
```

首次 check-links 曾扫描主代理新建的 .stage 快照而报副本相对链接失效；主代理已将快照移出仓库，最终检查通过。未为绕过检查修改门禁。

显式 files=[core-fs/src/file-handle.ts] 的临时配置运行 `node node_modules/typescript/bin/tsc -p .probe-tmp/fs-recovery-tsconfig.json`，exit 1：现有 core-buffer 静态 Buffer.from 继承 TS2417、shared-capabilities 无声明 TS7016、locks.ts handles 可能 undefined TS18048 阻断。未出现 file-handle.ts 诊断；不将此描述为类型检查通过。初次 CLI 相对 alias 打包参数被 esbuild 拒绝，后用临时入口正确打包；一次 PowerShell 内联 Node 探针引号被剥离，改为 here-string stdin 后实际取得以上 Node 行为。相关失败均已查明，没有改 PATH 或依赖。

### 后续审查发现的同步重入窗口及修复

主代理要求复核时，用 source bundle 确定复现：native.write 同步调用 handle.close 后返回尚未放行的 Promise，旧 operate 在调用 operation 后才 pending.add，close 因而拍到空集合。在 gate 未完成时已经输出 `["write-enter","native-close"]`。这不是同步 throw 漏记（adapter 方法均 async），而是同步重入的所有权登记太晚。

按追加授权改为先创建 deferred task 并登记 pending，再同步调用 operation 并将结果/异常接入 deferred，保留 native 启动同步时序；新增回归在两个 microtask 后仍只见 write-enter，放行后才 native-close。locks.ts 将 module 级可变 let 改为 existing + 非空 const handles，复用原 shared Map 身份；跨 fs/promises bundle 锁所有权回归仍通过。

```text
node --test tests/regression/fs-io.test.mjs tests/regression/file-handle-lock.test.mjs tests/regression/jsonl-truncate.test.mjs tests/regression/attachment-host-write.test.mjs
tests 28, pass 28, fail 0, cancelled 0, skipped 0
node node_modules/typescript/bin/tsc -p .probe-tmp/fs-recovery-tsconfig.json
exit 1：既有 Buffer TS2417、shared-capabilities 声明 TS7016；原 locks.ts 三处 TS18048 已消失。
```

未重建共享 dist；主代理负责刷新产物和设备回归。

### 主代理追加的只读 HTTP 诊断（02:14 起）

按主代理请求仅只读检查 HTTP / stream / npm browser-auth，不修改其源码或控制设备。定位初次 launch-token GET 的 500：txiki 原始 Request 构造器默认 `signal = options.signal || this.signal || null`，原生 serve 的 requestInit 未传 signal；host IncomingMessage 原先在 try 外直接 addEventListener。主代理确认入站 signal 为 null 并自行修复。独立 Node 直接 import 原始 txiki Request 的输出为 `{hasSignal:true,signalNull:true,bodyNull:true,signalListener:'undefined'}`，直接订阅抛 `TypeError: Cannot read properties of null (reading 'addEventListener')`。npm webserver 常规异步 handler 错误返回 400 空体，native serve 外层 catch 才回 500 / Internal Server Error，这条差异帮助缩小定位。

继续只读核实断连传播：C 的 CLOSED_HTTP 对 active request 调用 onRequestClose；现有 JS 回调只取消已存在的 responseReader。fetch handler 尚未返回时没有 reader，GET 或已消费完 POST body 都不会感知 peer close。通过独立 Node mock 原生 HttpServer（只替换 core/httpserver.js 的 import 接缝，在内存 data URL 执行现有原文）实跑 pending GET：

```text
before-close {signalNull:true,handlerFinished:false}
after-native-close {signalNull:true,handlerFinished:false}
handler-released true
```

已建议主代理在其现有 txiki patch 管线增加按 requestId 管理的 AbortController：构造 Request 时传 signal，native onRequestClose 删除登记并延后下一事件循环 abort，避免 lws close 回调中用户代码重入；正常处理 finally 释放登记、server.close abort/clear 全部请求。保留既有响应 reader cancel；正常 request body EOF 不能当作 abort。建议覆盖 pending GET、POST EOF 后 pending handler、流式响应断开、正常 keepalive 不误 abort、server.close pending GET。设备真实 socket 行为仍由主代理验证；Node mock 仅证明接缝行为。

### fs-mobile recursive mkdir 安全回退

基于 txiki core/fs.js 递归实现的具体离线证据，增加 fs-mobile provider 的 target-first async mkdir：先以 `recursive:false` 尝试叶目录；只有 ENOENT 才递归父目录并重试叶目录；EEXIST 只 stat 目标确认已存在目录，已存在文件仍保留 EEXIST；EACCES/ENOTDIR 和其他错误原样传播。不会扫描或 stat 可访问根之外的祖先，也不修改已存在目录 mode。

新增 fs-io 回归覆盖：私有 home 已存在但 `/data`、`/data/user`、`/data/user/0` 模拟不可读时仍可创建 attachments 深层；已有目录、已有文件、EACCES、ENOTDIR 对照 Node；普通缺失父目录递归创建。

```text
node --test tests/regression/fs-io.test.mjs
tests 18, pass 18, fail 0, cancelled 0, skipped 0
node --test tests/regression/fs-io.test.mjs tests/regression/jsonl-truncate.test.mjs tests/regression/file-handle-lock.test.mjs tests/regression/attachment-host-write.test.mjs
tests 31, pass 31, fail 0, cancelled 0, skipped 0
```

该修复针对已证实的 txiki 递归算法风险，但 Android Activity app domain 的实际 EACCES root cause 仍由主代理收集 stack/cause；不能据此宣称已解决当前应用故障。

## 遗留

Android / iOS 的新句柄边界尚未由本子代理验收；已请求主代理统一刷新 dist-host 并验证设备，不能以桌面 QuickJS 结果替代。JSONL 故障注入使用真实 npm 消费者和 Node 文件作为 txiki native 接缝，故障位置可控，但不是断电测试。整仓库既有 TypeScript 声明问题留给相应范围任务，不越界修改。未更新 logs/INDEX.md，遵照直接任务要求。当前无 git 元数据，主代理已保存修改前快照供最终比较。
