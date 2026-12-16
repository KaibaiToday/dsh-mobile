---
task: unattended-runtime-integration
date: 2026-12-12
status: partial
scope: host/build/test
---

## 目标

在用户授权的北京时间 01:14～07:14 无人值守窗口中，基于实际源码而非过期进度表推进移动端整改，最多调用两个子代理。本文为主代理集成日志，后续同窗口继续补证据。

## 做了什么

工具审批故障在用户调整策略后恢复。读完仓库规则、最近整改计划与缺口报告，发现计划首轮多项已经有实现；基线六门禁及 96 项回归通过。工作区没有 Git 元数据，修改前将 owned 源码归档至仓库外的 C:/Users/user/Desktop/dsh-mobile-snapshots/unattended-20261212-0125；避免 .stage 重建损失或文档链接门禁扫描副本。没有初始化 Git、修改 PATH、全局安装或修改 upstream/dsh。

两个子代理分别处理 Android 浏览器交互与 fs 数据恢复；任务采用独立范围和共享任务板。文件句柄关闭/取消修复、Android 策略/后台选择器修复以及 native request abort patch 见同日独立日志。主代理复核后追加同步重入 close 回归和共享锁类型收窄，由原 fs 子代理完成。

主代理把 async-context 规格加入 Android bundle，并新增真实 npm AgentRegistry / Session / Projection / Goal / Tools 消费者规格。用公开 custom driver boundary 验证 create/get/update 与跨 await/timer 并发身份及越权拒绝；这不是完整 fake model loop，不能以此声称模型轮次端到端已验收。打包仅内联 npm attribution 的版本元数据，不修改安装包；按 release 初始化 engine globals 与 host entropy。

完整 APK 首个认证 GET 实测返回 500。通过隔离 fixture 专用异常诊断定位：txiki Request.signal 默认 null，IncomingMessage 在 try 外直接订阅；修正 HTTP 接缝允许缺省 peer signal，仍保留自有 Node-facing signal，并补真实形状回归。由 fs 子代理调查并补齐 native HTTP 的按 requestId 取消传播，再接入构建重放管线、重编 x86_64 引擎，并以真实 TCP 测试验证。

Android runner 现在固定 emulator serial、检查 adb/脚本退出状态及检查数，不再吞错误或因出现 RESULT PASS 就忽略进程退出失败；只关闭自己启动的模拟器。修复规格自身污染：globals 强制安装后恢复原生 Event 全局，timers 显式推进注入队列，fs 在不可替换 tjs 的 Android 使用真实临时文件验证生命周期。双引擎 runner 将同一产物 bundle 后分别执行，解决 bare QuickJS 无 npm resolver；因此发现并补齐 fallback URL.pathname setter 与 URL.canParse，覆盖 npm resolver 的实际用法。

APK 协议 fixture 支持显式 ABI、正确的 native image helper 与应用 UID，保留隔离目录及随机端口。构建独立 com.dshm.harness.fixture APK，安装至本地测试模拟器，不替换已有产品包。系统 WebView 83 低于当前应用最低要求，WebView UI 尚未加载；保留最低版本检查，正在配置合适 provider 后继续设备验收。

契约 runner 原先路径计算错误，且使用 node --test 执行 Vitest 套件、无参数还返回成功。当前明确探测真实 upstream 包与 spec，未实现双引擎 Vitest adapter 时返回非零并标 NOT EXECUTED，不再给出虚假绿色；这仅控制门禁误成功，尚未完成完整契约执行器。

## 验证

本日志中的 node 均为 C:/Program Files/nodejs/node.exe（v24.18.1），编译器/SDK 使用 .toolchain/toolchain.json 解析。

```text
node scripts/check-layering.mjs -> scanned 100 files; layering OK
node scripts/verify-upstream-pristine.mjs -> upstream files 20410; upstream pristine OK
node build/alias-map.mjs -> 23 modules / 0 unmapped / 23 done
node scripts/check-profile-rows.mjs -> all profile rows still exist upstream
node scripts/check-profile-composition.mjs -> 5 overlays / 206 root declarations / 42 builtin mappings; composition OK
node scripts/check-links.mjs -> checked 258 links; links OK (初始基线)
node --test --test-isolation=none tests/regression/*.test.mjs -> 初始96/96
node tests/engine/async-context.spec.mjs -> checks45 failures0 RESULT PASS
node tests/engine/goal-authority.spec.mjs -> checks21 failures0 RESULT PASS
node build/bundle-engine-consumers.mjs
node scripts/run-android-specs.mjs --filter goal-authority --keep -> 21/0 PASS Android x86_64
node scripts/build-txiki-android.mjs --abi x86_64 --ws-bootstrap-device emulator-5554 -> exit0
node tests/smoke/native-request-abort.mjs -> 5 real Android socket/lifecycle scenarios PASS
node scripts/run-android-specs.mjs --keep -> 17 specs / 762 checks / 0 failures PASS (URL新增2项前)
node scripts/run-engine-tests.mjs -> Node+QuickJS 15 suites全部PASS (URL新增2项后)
node node_modules/typescript/bin/tsc --noEmit -p packages/runtime-txiki/tsconfig.json --lib ES2022,DOM,DOM.Iterable -> exit0；随后将实际Web平台lib写入runtime叶配置
node scripts/build-apk.mjs --abi x86_64 --fixture -> signed APK42.3MB, layout11226files/113.3MB
.toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py --abi x86_64 --apk apps/android/out/dshm-harness-x86_64-fixture.apk --node C:/Program Files/nodejs/node.exe --root-fixture -> exit0
同命令 --app-fixture -> ordinary app UID / SELinux runas_app; exit0
协议实际覆盖303+cookie、欢迎确认落YAML、modelCatalog、工作区与session首次持久化、未授权WS拒绝、两次101连接+events/session/control+双向心跳。
```

已调查的失败：直接对 tsconfig.base.json 跑 tsc 会扫描巨大目录并 OOM，后改显式叶配置，不以此声称全仓类型通过。runtime叶配置缺Web平台声明的三个诊断已用实际DOM lib核实。bare QuickJS resolver 两次失败分别定位 pathname setter 和 URL.canParse；最终双引擎绿。Android初轮 globals退出错误/fs不可配置/timer队列未触发均已修正规格并复测。

## 遗留

持续工作窗口尚未结束。需要完成 WebView 更新与系统picker/外链设备回归、最新源码重新打包/最终APK哈希、统一问题状态与文档。完整 fake-model Agent loop、双引擎 upstream Vitest 契约与 arm64 真机尚无验收，不宣称完成；旧Office支持继续按既定决定暂缓。最终日志需在所有构建产物及源修改后更新并生成索引、执行严格门禁。
