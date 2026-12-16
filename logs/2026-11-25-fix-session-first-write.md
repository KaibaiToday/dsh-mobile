---
task: 修复首次发送消息触发 Node addon getReport 错误
date: 2026-11-25
status: done
scope: host, runtime, profile, build, test
---

## 目标

修复用户报告的发送内容启动会话时报 `cannot read property 'getReport' of undefined`，验收必须达到首次消息实际持久化，而不止空会话创建。上游保持只读。

## 做了什么

- 根因位于 npm node-addon-system/flock 的 lazy loadBinding：首次 JSONL session write lease 请求内核 flock，依赖 process.report.getReport 判定 glibc/musl 并加载 N-API；QuickJS 两项均不具备。没有补假 process.report。
- 新增 [可重放引擎补丁](../scripts/patch-txiki-flock.mjs)，为 txiki File 增加非阻塞 LOCK_EX|LOCK_NB，错误走 errno，描述符 close/进程退出释放；构建脚本自动应用。实际改动限定 .toolchain txiki，不改 upstream/dsh。
- [host 锁适配](../packages/host/core-fs/src/locks.ts)将打开描述符关联 native handle，关闭后注销。staging 将 addon flock specifier 指向与 node:fs 相同模块 URL，保留同一 descriptor registry，避开 libc/N-API 检测；无能力明确 ENOTSUP。
- FileHandle 显式提供 fd（原生 fileno）、stat(bigint) 与 Node read(buffer,offset,length,position) 返回值。provider 保留 dev/ino 用于 lease 的锁文件 inode 校验；真实 hard link 接入 native tjs.link，保留 JSONL link+unlink no-clobber 发布契约。
- 首次实测进一步暴露 JSONL 默认 Zstandard 但移动端无 zlib provider，切换为上游明确支持的 compression:none；配置保留应用 home/sessions root。没有伪造压缩结果。
- 扩展 [Android 协议测试](../tests/smoke/android-web-protocol.mjs)为真实 session/prompt，并保留 bounded engine tail 供失败定位。首次消息接受后才宣告通过。

## 验证

实际命令和关键输出：

```text
node scripts/build-txiki-android.mjs --abi arm64-v8a --ws-bootstrap-device emulator-5570
mod_fs.c compiled / libtjs_core.a linked / tjs linked
node scripts/android-arm64.mjs release
34 host packages / 27 implemented, 0 missing / 8986 import-map entries
build id d0b99eaa89463a80 / 11191 layout files / APK 41.9 MB / signature verified
adb -s emulator-5570 shell '/data/local/tmp/dshm-lock-test-tjs run /data/local/tmp/dshm-lock-test.mjs'
RESULT PASS: exclusive lock contention and release on descriptor close
.toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py --serial emulator-5570
workspace: default initialized + manual create + session bound + directory listing + relative file read
session prompt: accepted after first durable write (no real model configured)
initial connection: 101 + events ready + session/control baseline (1 sessions) + bidirectional heartbeat
fresh connection: 101 + events ready + session/control baseline (1 sessions) + bidirectional heartbeat
welcome acknowledgement: persisted to profile YAML
exit code 0
node --test --test-isolation=none tests/regression/file-handle-lock.test.mjs tests/regression/workspace-create.test.mjs packages/host/core-child-process/test/unsupported.test.mjs tests/smoke/mobile-presets.test.mjs tests/smoke/mobile-app-boot-identity.spec.mjs
pass 15 / fail 0
node tests/host/fs.spec.mjs
checks: 17, failures: 0 / RESULT PASS
```

APK SHA256：`3297b003487d06754951c8374f2b2f686694ed9aad65a7629b83a903fc11981f`。

核对源码改动后运行分层及上游完整性检查：`scanned 69 files / layering OK`、`upstream files: 20410 / upstream pristine OK`。测试在随机独占 fixture 目录运行 APK 内 ARM64 引擎与 JS layout，没有安装用户应用、没有使用真实凭据或调用真实模型。

踩坑：首次引擎构建要求重新生成 WS bootstrap，补传 matching emulator 后成功；第一次 APK fixture 首次写入因为缺少 zstd provider 退出，bounded tail 确认真实原因后才切 none，后续端到端通过。没有将 socket hang up 当网络问题掩盖。

最终门禁：别名覆盖 `23 modules / 0 unmapped`；profile rows 全有效；composition `5 patches / 41 rows / composition OK`；日志索引 `63 entries`；strict worklog `work logs OK`；链接 `checked 144 links / links OK`。隔离模拟器经 emu kill 正常退出，managed job exit 0。

## 遗留

- 已通过首次 prompt admission 和持久化，无真实供应商配置，未验证模型联网回复。
- 已有 Zstandard 编码的 sessions root 不自动迁移；当前出错版本通常在压缩前尚未成功发布日志。已有历史数据需先备份，不应无条件清空目录。
- 内核锁单独验证了描述符竞争和关闭释放；当前 fixture 不模拟应用崩溃，但 kernel flock 生命周期由 OS 管理，不使用可过期的 JS 锁。
- FileHandle 短写循环等更完整 Node 语义仍可后续完善，本轮未扩大到通用重写。
