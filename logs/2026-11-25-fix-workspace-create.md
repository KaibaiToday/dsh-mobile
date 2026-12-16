---
task: 修复首次默认初始化阻塞工作区创建并验证会话目录访问
date: 2026-11-25
status: done
scope: host, profile, test, docs
---

## 目标

修复本地问题记录 `ISSUES/202611242142.txt`（不入库）中添加工作区不返回的问题，沿用[根因调查](2026-11-25-bug1-default-workspace-deadlock.md)的证据：默认初始化在 registry 队列内等待空 execFile 回调，导致后续 create 永久排队。不得修改上游。

## 做了什么

- [子进程兼容层](../packages/host/core-child-process/src/index.ts)保留立即返回句柄，下一微任务异步报告 ENOTSUP 并 close；execFile/exec 有回调时正确回调一次，支持空字符串/Buffer 输出；结算前取消报告 AbortError/ABORT_ERR，结算后不重复通知。无 error listener 保持 Node 的未处理错误语义，sync 入口仍直接 ENOTSUP。此变更不增加命令执行能力。
- [移动工作区配置](../packages/profile-mobile/patches/20-workspace.patch.yml)从注入的 homedir 派生 Documents，避免 Linux xdg-user-dir。该配置同时接入 profile、APK launcher 和 Android Web smoke；没有仅修未被 APK 使用的 composition。
- 增加子进程 8 项测试，以及真实 npm WorkspaceRegistry/commands/domain/json backend 的集成回归，覆盖默认初始化、手动注册、幂等、失败后队列恢复、会话 header cwd 关联及文件读写。
- Android 实测发现创建和 session/create 已通过，但 workspaceFiles/list 失败 `cannot convert BigInt to number`。上游 fs-local 的 stat({bigint:true}) 随后执行 mode & 511n；host 原先忽略 options，返回 number。于 host fs 的 stat/lstat、sync stat/lstat 加 bigint 数值投影，保留类型方法；Ns 若 provider 未提供则由毫秒推算，不冒充原生纳秒精度。同步 manifest notes，新增 bigint 回归。
- 扩展 Android 协议 fixture，实际调用 initializeDefault → 手动 create → session/create(workspaceId) → workspaceFiles/list('.') → workspaceFiles/read('workspace.json')，确认相对路径按真实会话 cwd 解析。
- 修正文档中 Android process 能力状态。重建并签名正式 ARM64 APK；未安装到用户应用，Android 测试在随机 shell 临时目录运行 APK 引擎与布局，无账号数据。
- 当前目录无 Git 元数据；对原有修改文件保存基线副本，使用 git diff --no-index 及逐文件阅读审查改动。上游 pristine 检查通过。

## 验证

实际命令与关键输出：

```text
node --test --test-isolation=none packages/host/core-child-process/test/unsupported.test.mjs tests/regression/workspace-create.test.mjs tests/smoke/mobile-presets.test.mjs tests/smoke/managed-websocket.test.mjs tests/smoke/http-websocket-upgrade.test.mjs tests/smoke/mobile-app-boot-identity.spec.mjs
pass 17 / fail 0（BigInt 增补后针对相关测试集 pass 16 / fail 0；不含 identity）
node tests/host/fs.spec.mjs
checks: 17, failures: 0 / RESULT PASS
node scripts/android-arm64.mjs release
built 34 host package(s)
node modules real graph: implemented 27 / missing 0
import map entries: 8986
build id 79e83ae889a9dac2
11191 files / 112.9 MB layout
APK 41.9 MB / Verified local-distribution APK
.toolchain/tools/python/python.exe .probe-tmp/verify-bug1-apk.py
APK policy/launcher/child-process: verified
APK sha256: 8ee9baf2e50bfdba17bd8872ad88c288a3388caeefed335e339e469ed7c93b37
.toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py --serial emulator-5570
browser authentication: 303 + cookie
welcome acknowledgement: mutate accepted; describe reads back version
modelCatalog: 200 + validated result (0 groups, 0 provider failures)
workspace: default initialized + manual create + session bound + directory listing + relative file read
unauthenticated mux: rejected (EOF)
initial connection: 101 + events ready + session/control baseline (1 sessions) + bidirectional heartbeat
fresh connection: 101 + events ready + session/control baseline (1 sessions) + bidirectional heartbeat
welcome acknowledgement: persisted to profile YAML
fixture exit code: 0
```

门禁：`node scripts/check-layering.mjs` → `scanned 68 files / layering OK`；`node scripts/verify-upstream-pristine.mjs` → `upstream files: 20410 / upstream pristine OK`；`node build/alias-map.mjs` → `23 modules / 0 unmapped / 23 done`；`node scripts/check-profile-rows.mjs` → `all profile rows still exist upstream`；`node scripts/check-profile-composition.mjs` → `patches: 5 / rows touched: 40 / composition OK`；`node scripts/check-links.mjs` → `checked 135 links / links OK`。

验证边界与踩坑：

- Node 默认测试隔离和 esbuild JS API 的捕获管道在 confined Windows 下报 EPERM，测试使用 test-isolation=none；测试打包助手直接运行 esbuild CLI 并在工作区临时目录构建。正式构建经授权不受限重试成功，后续用户把会话切到 full access，模拟器正常启动。
- strict tsc 尝试未通过，错误来自既有 core-buffer 的 Uint8Array 静态签名、core-events 的 EventEmitter 重复声明及可选方法收窄；修改的 child_process 无新增诊断。没有宣称全仓类型检查通过。
- 原 tests/smoke/run.mjs 是未完成占位，输出 no bundle yet，不计为功能通过；真实验收以 APK fixture 和新增回归为准。
- Android 第一次 fixture 请求空 path 被 gateway 拒绝，改为 '.'；第二次暴露 BigInt stat 问题，修复重建后通过。这些失败均保留在会话，不用已通过的创建结果掩盖目录浏览失败。

收尾验证：`node scripts/check-worklog.mjs --write` → `62 entries / work logs OK`；`node scripts/check-worklog.mjs --strict` → `work logs: 62 / work logs OK`；`node scripts/check-links.mjs` → `checked 140 links / links OK`；最终 staged app-boot identity 测试 → `pass 1 / fail 0`。隔离模拟器 `emulator-5570 emu kill` 返回 OK，managed emulator job 最终退出码 0。

## 遗留

- 没有真实模型对话调用文件 write 工具的现场验收；宿主读写集成已验证、Android 真实会话的目录列举和相对读已验证。未增加 Bash/Git/外部存储能力。
- bigint Ns 精度受 provider 毫秒精度限制；缺失的 dev/ino 等字段默认 0，后续可扩展 provider 元数据，不影响本次 mode bigint 运算修复。
- FileHandle 短写假成功是调查发现的另一项问题，本轮没有扩展修复。
- 测试模拟器使用 read-only/no-snapshot，测试结束停止，不覆盖用户已安装应用。
