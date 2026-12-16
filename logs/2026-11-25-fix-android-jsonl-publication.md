---
task: 修复 Android 私有目录会话硬链接发布权限失败
date: 2026-11-25
status: done
scope: runtime, profile, build, test, docs
---

## 目标

按用户确认执行方案，修复应用私有 sessions 目录 `link ... EACCES`；保留原子、不覆盖、文件锁和目录同步。不做外部存储功能，不改 upstream/dsh。

## 做了什么

- [引擎补丁](../scripts/patch-txiki-publish.mjs)添加 `tjs.publishNewFile`，通过 syscall renameat2 + RENAME_NOREPLACE 在一个系统调用中移动文件。目标已存在不覆盖，错误原样传播；无 syscall 支持明确失败，不退回普通 rename、先检查后覆盖或复制发布。通过现有 bootstrap 管线重新生成并编译引擎。
- [JSONL 专用适配](../packages/profile-mobile/jsonl-publication.mjs)只修改 staged npm 包的首次创建与迁移发布点，两者调用同一 native 发布函数；全局 fs.link 保持真实硬链接。临时路径成功后被消耗，backend 仍执行目录 fsync，并容忍已消失临时路径的清理。适配检查当前 npm 发布契约，结构漂移则构建失败；npm 原件与上游克隆均不改。
- [staging](../scripts/stage-device-layout.mjs)接入适配，[构建脚本](../scripts/build-txiki-android.mjs)自动应用原生补丁。
- 增加 [适配回归](../tests/regression/jsonl-publication.test.mjs)和[原生发布测试](../tests/engine/publish-new-file.spec.mjs)：验证首次发布、目标碰撞 EEXIST、目标内容不变、落败源保留及成功源消失。
- 增加独立 fixture APK 变体，package=com.dshm.harness.fixture，有独立 UID/数据，不覆盖用户应用；[协议 fixture](../tests/smoke/android-web-fixture.py)增加 app-fixture 模式，在该应用私有目录运行 APK 引擎，以 run-as app UID 而非 root 验证。
- 进一步从真正 Activity 启动独立包，确认 engine 处于 untrusted_app 域，并完成首次 prompt、持久化、workspace 访问和 WS 重连。run-as 域为 runas_app，不能冒充 Activity 域；两种验证分别记录。

## 验证

实际命令与关键输出：

```text
node scripts/build-txiki-android.mjs --abi arm64-v8a --ws-bootstrap-device emulator-5570
patched atomic no-replace publication
mod_fs.c compiled / libtjs_core.a and tjs linked
adb -s emulator-5570 shell '/data/local/tmp/dshm-publish-tjs run /data/local/tmp/dshm-publish-test.mjs'
RESULT PASS: non-root atomic publication, EEXIST preservation, consumed temporary
node scripts/android-arm64.mjs release
34 host packages / 27 implemented, 0 missing / 8986 import map entries
build id 46e706f45357bbb6 / 11191 files / APK 41.9 MB / signature verified
node scripts/build-apk.mjs --abi arm64-v8a --fixture
fixture APK build id 46e706f45357bbb6
adb install -r --abi arm64-v8a apps/android/out/dshm-harness-arm64-v8a-fixture.apk
Success
.toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py --serial emulator-5570 --app-fixture --apk apps/android/out/dshm-harness-arm64-v8a-fixture.apk
runtime identity: application UID via run-as, SELinux runas_app (not root)
workspace: default initialized + manual create + session bound + directory listing + relative file read
session prompt: accepted after first durable write
fresh connection: 101 + events ready + session/control baseline (1 sessions) + bidirectional heartbeat
exit 0
```

同一 app-fixture 加 `--deepseek-key-stdin`，凭据临时注入不写日志/源码，实际结果：`deepseek-official/deepseek-flash`，`DeepSeek assistant reply: DSH_ANDROID_DEEPSEEK_OK`，整套 exit 0。临时目录按已验证绝对路径清理，凭据不写 APK。

真正 Activity 的测试：启动独立 fixture MainActivity，从私有 handoff 读取 token（不输出），端口转发后调用协议；`ps -AZ` 确认 app UID 的 engine 为 `u:r:untrusted_app:s0:...`（ARM64 翻译进程名 ndk_translation_program_runner_binfmt_misc_arm64），`Activity engine identity: untrusted_app (not root, not runas_app)`；workspace 创建/读取、首次消息持久化及初次/重新 WS 心跳均通过，退出 0。该 Activity 测试未配置真实模型，真实模型回复来自同应用 UID 的 runas_app 隔离测试。

只读 ZIP 比较 release 和 fixture 的 native engine、JSONL 代码 SHA256 完全一致，二者只在 manifest/debug 测试壳区分。release APK SHA256：`879f2f18c0f6e69bb00fe8ef1fd0715be7753684ab7c06eb5008e2ee1c56d4fe`。

`node --test --test-isolation=none tests/regression/jsonl-publication.test.mjs tests/regression/file-handle-lock.test.mjs tests/regression/workspace-create.test.mjs` → `pass 6 / fail 0`。分层 `69 files / layering OK`；上游 `20410 files / upstream pristine OK`；别名 `23 modules / 0 unmapped`；profile 行全有效；composition `5 patches / 41 rows / OK`。

踩坑：应用安装路径含 '='，env 会把可执行路径误判为变量赋值，fixture 改通过 /system/bin/sh exec；ARM64 运行在 x86 模拟器翻译层时进程名不是 libtjs.so，Activity 安全域检查据实际进程修正。两者均为测试夹具问题。起初目录父级不存在，改为仅在独占 fixture root 创建父级，未放宽其他目录权限。

收尾：`node scripts/check-worklog.mjs --write` → `65 entries / work logs OK`；strict worklog → `work logs OK`；链接 `155 links / links OK`。独立测试包卸载 Success，模拟器正常停止 exit 0，原用户应用未覆盖。

## 遗留

- 未在用户自己的真机安装；请覆盖安装正式 ARM64 APK 后重试原错误。已有 sessions 不清空，不自动迁移编码。
- 原生碰撞测试是顺序目标存在测试，未做跨进程竞争压力；并发不覆盖依赖内核 RENAME_NOREPLACE 的单系统调用保证。
- 迁移发布点已纳入构建期契约检查，未运行全套历史格式迁移设备测试。
- 当前发布 syscall 同步执行，文件移动本身不复制数据；未做存储故障/断电注入。
