---
task: 在 Android web profile 验证真实 DeepSeek 会话回复
date: 2026-11-25
status: done
scope: test
---

## 目标

使用用户提供的临时 API key，在 web profile 成功启动会话并取得真实 DeepSeek 回复。凭据不写入源码、工作日志或 APK。

## 做了什么

- 扩展 [Android fixture](../tests/smoke/android-web-fixture.py)：可从 stdin 读取临时 key，写入独占临时目录并注入 launcher env；engine tail 对 key 脱敏；测试后销毁 host/device 临时目录。
- 扩展 [协议验收](../tests/smoke/android-web-protocol.mjs)：从 session/modelCatalog 获取实际 provider/model ID，selectModel → prompt → wait 检查 assistant 输出。当前服务端返回 deepseek-official 下 deepseek-flash、deepseek-v4-pro，不能硬编码旧 deepseek-chat。
- 正常 shell fixture 的首次日志 materialization 被 SELinux 拒绝 hard link。logcat 明确 scontext=u:r:shell:s0、tcontext=shell_data_file、denied { link }。已有应用非 debuggable，run-as 不可用。为验证模型网络与会话链，增加显式 root-fixture 模式，仅支持 emulator serial，在 su 域运行独占临时实例，未改变 SELinux 策略，也未安装/改动原应用。
- 修复 root fixture 收尾读取和清理需要同身份的问题。真实回复第一次已成功，但收尾 cat 权限导致退出 1；修正后整套退出 0。

## 验证

实际执行（key 从 stdin 传入，命令说明不包含其值）：

```text
.toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py --serial emulator-5570 --deepseek-key-stdin --root-fixture
browser authentication: 303 + cookie
welcome acknowledgement: mutate accepted; describe reads back version
modelCatalog: 200 + validated result (1 groups, 0 provider failures)
workspace: default initialized + manual create + session bound + directory listing + relative file read
discovered models: [{"id":"deepseek-official","models":["deepseek-flash","deepseek-v4-pro"]}]
selected model: {"provider":"deepseek-official","model":"deepseek-flash"}
session prompt: accepted after first durable write
DeepSeek assistant reply: DSH_ANDROID_DEEPSEEK_OK
initial connection: 101 + events ready + session/control baseline (1 sessions) + bidirectional heartbeat
fresh connection: 101 + events ready + session/control baseline (1 sessions) + bidirectional heartbeat
welcome acknowledgement: persisted to profile YAML
exit code 0
```

使用现有签名 APK build d0b99eaa89463a80，未把 key 打包。工作区/锁/identity 回归 pass 6 fail 0；JS syntax/Python compile 通过；layering OK、upstream pristine OK、composition OK。另独立检查六个本轮 live fixture 的绝对路径及清理结果：`live fixture directories and temporary credentials: removed`。

## 遗留

- 真实回复验证使用 Android emulator 的 su 域，未验证普通应用 UID 的 SELinux hard-link 权限；不能把本结果说成真机 APK UI 完整验收。
- 该测试实际调用默认 DeepSeek API-key 路由，产生少量计费请求；未将测试 key 持久保存到用户应用配置。
- 正常 shell fixture 在某些 Android SELinux 策略下会拒绝 hard link；root-fixture 是显式测试选项，生产代码没有绕过锁或降级发布协议。
