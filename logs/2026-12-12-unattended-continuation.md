---
task: unattended-continuation
date: 2026-12-12
status: partial
scope: android/test/docs
---

## 目标

用户在北京时间12:26要求“再工作6小时”，恢复原持续目标并将截止更新为18:26。仍只复用android/fs两个子代理，上游只读、环境留在.toolchain，不修改PATH或全局安装。

## 做了什么

恢复时原goal disarmed、无后台job；没有将03:14～12:26的中断描述成持续开发。重新核实文件、原日志与子代理遗留。修正mobile-web-fetch的内存上限说明：maxResponseBytes仅限制provider保留字节，native fetch在headers交付前可预缓冲，HTTP解压函数也不接受预算。新增离线真实txiki JS接缝证据（由原fs子代理实现），未制造只在分配后检查的“硬上限补丁”。完整native预算需要wrapper/native HTTP/bounded inflater联合变更，保持后续任务开放。

android子代理完成官方LineageOS WebView159预编译下载，固定commit/LFS sha256验证并用aapt/apksigner核验。主代理安装到本地userdebug测试模拟器，选用com.android.webview；没有降低生产WebView最低版本检查。MainActivity实际日志webview=159，页面加载成功。外链8项真实CDP手势/浏览器handoff通过。系统picker cancel通过，多选脚本对DocumentsUI卡片/标题长按无selection，已将唯一UI控制权交android子代理继续定位；主代理不并行操作UI。

原fs子代理新增本地HTTP provider consumer：Node oracle及Android原生fetch各23项，明确txiki只支持UTF8、windows-1252拒绝而Node可解码。新增真实core-https listener harness，复用txiki测试CA/证书/key，不关闭产品校验；主代理实跑信任CA/不信任CA/错误SAN/明文/关闭生命周期。

主代理扩展Android规格runner的--abi，先校验设备abilist；重建arm64引擎与图像helper，18套规格在x86模拟器ARM64转译上全通过，不称为ARM真机。AgentLoop规格按review修复overlap等待取消/创建超时/idle listener清理，新增tool/result成功与精确工具序列断言，Node/Android各32项通过。更新原始issues顶部的当前证据表，保留2026-11-26审计原文及未验收项。

## 验证

实际命令均使用 C:/Program Files/nodejs/node.exe 或.toolchain配置工具，不修改PATH。

```text
node --test --test-isolation=none tests/regression/*.test.mjs packages/providers/mobile-web-fetch/test/provider.test.mjs
129 tests / 129 pass / 0 fail / 0 skipped
node --test tests/regression/fetch-limit-patch.test.mjs
2 pass：cap=5仍可在headers交付前queue6553600bytes；wrapper未透传budget
node --check tests/smoke/android-browser-fixture.mjs
node tests/smoke/android-browser-fixture.mjs --self-test
8 offline checks pass
adb install -r -d .toolchain/downloads/lineageos-webview-159.0.8154.80-x86_64-196df026.apk
Success
adb shell cmd webviewupdate set-webview-implementation com.android.webview
Current WebView package: com.android.webview 159.0.8154.80
node tests/smoke/android-browser-fixture.mjs --serial emulator-5554 --cdp-port 39221 --mode links
Usage/recharge/Contact/official authorization handoff com.android.chrome；http/intent/authorize fragment/no-gesture拒绝；8 passed
node scripts/build-txiki-android.mjs --abi arm64-v8a --ws-bootstrap-device emulator-5554
node scripts/build-android-image.mjs --abi arm64-v8a
exit0
node scripts/run-android-specs.mjs --abi arm64-v8a --keep
18 specs all PASS（当时AgentLoop28项，总792 checks）；ARM64转译非真机
node build/bundle-engine-consumers.mjs
node scripts/run-android-specs.mjs --abi x86_64 --filter mobile-web-fetch --keep
23 checks / 0 failures PASS
node tests/engine/agent-goal-loop.spec.mjs
node scripts/run-android-specs.mjs --filter agent-goal-loop --keep
32 checks / 0 failures，各PASS
node tests/smoke/native-https.mjs emulator-5554
trusted test CA握手及UTF8响应；untrusted拒绝；wrong-host SAN拒绝；plaintext无应用成功；close；RESULT PASS
node scripts/build-apk.mjs --abi arm64-v8a
48d2d75128d5c9f9 / 11226 files / 113.3MB layout / signed APK42.1MB
```

调查过的失败：官方AOSP源连接超时，可信LineageOS下载改用固定官方LFS对象；不可安装partial。一次PowerShell误用只读PID变量，已改appPid；另force-stop fixture时DocumentsUI仍前台导致am start复用失效，force-stop测试DocumentsUI后可恢复。两轮picker失败保留系统UI dump/截图供定位，不算通过。实际WebView更新只对测试模拟器生效，不给用户真机安装系统provider。

### 14:00～15:00 追加证据与修复

ARM64候选APK完整隔离协议已通过，包括欢迎确认落YAML与两次WebSocket心跳。随后扩展真实raw upload验证时，零字节请求返回400空体。隔离fixture诊断npm webserver catch后定位Emitter私有brand：IncomingMessage来自core-http bundle，npm Readable.toWeb来自独立core-stream bundle；旧实现用本bundle Emitter.prototype.on.call(stream)访问另一份类的private listeners。Node原有上传回归只有单一bundle，未覆盖此条件。

改为实例自己的attachWebDataListener及webSourceCleanup，保留按pull授予读取和取消等待；新增两个独立bundle的字节读取/取消回归。19项上传流回归通过。重建x86 fixture APK build46c0b2c6205949d7；实际完整协议raw upload的0字节和196613字节多块文件均取得receipt并核对SHA256、中文名和bytes，正在结束WebSocket复验。WebView完整File上传由android子代理使用同APK复验，不将上一轮picker成功等同上传成功。

图片统一测试入口已改用随机host/remote目录、realpath检查后finally清理并自动public bridge调用，但esbuild写入指定.toolchain临时目录报Access denied。按Windows权限诊断技能复现一次后，本会话审批不可用，未修权限/未改路径绕过，设备图片验收保持partial。已修attachment policy runner遗漏@dshm/bridge alias，17项synthetic codec策略测试通过，不能替代真实图像解码。

```text
node packages/providers/attachment-mobile/tests/run.mjs -> 17/17 pass
node node_modules/typescript/bin/tsc --noEmit -p packages/providers/attachment-mobile/tsconfig.json -> exit0
mobile-web-fetch显式strict tsc -> exit0
node scripts/run-engine-tests.mjs -> Node+QuickJS全15规格PASS
node tests/smoke/run.mjs -> 28/28 pass
node --test tests/regression/verification-gates.test.mjs -> 4/4 pass（未执行contract/缺spec必须非零）
node --test tests/regression/http-upload-stream.test.mjs -> 19/19 pass（含独立bundle）
```

### 16:00～17:40 实际装配与发布路径

实际Activity诊断证明EACCES起初来自LocalAttachmentStore，非预期MobileAttachmentStore。核对Cordis真实applyEntryPatches后确认：非insert patch的name只assert，不能rename。已把release实现替换统一改为禁用桌面row、独立insert owned row；门禁改用真实Cordis函数，加入真实Loader选择回归，不再自造Map模拟。实际声明212，设备live inventory已确认MobileAttachmentStore/MobileWorkspaceFiles/MobilePluginManager/MobileMcpServerManager/UnsupportedMobileOffice激活，旧attachment-local禁用。

真实移动附件存储仍在app域失败，逐阶段定位为hardlink EACCES；root成功不能代表应用域。没有改权限或忽略错误，改为可选bridge.filePublication，由launcher同次installBridge注入tjs.publishNewFile→renameat2(RENAME_NOREPLACE)，provider局部使用，Node仍硬链接；不改全局fs.link。等待新APK设备复验。所有app-private诊断模块与launcher已恢复并核对备份哈希，原文件无残留插桩。

新组合fixture build352993bfcdc5a97e的root完整协议上传、认证、持久化和双WebSocket通过；全回归+provider 138/138通过。后续atomic-publication新增测试另记，最终设备结论仍待。

### 最终收尾（18:26窗口结束）

最终build `07b72dfd4d5b5717`：18:17后android子代理再次读取设备build-id并严格重跑picker，3项通过：取消、系统两文件选取后名称/MIME/大小/SHA256、原始File上传取得两个不同receipt且服务端文件name/bytes/attachmentId精确匹配。没有CDP直接设置文件，没有付费模型调用，没有私有诊断patch残留。应用UID独立协议fixture也全部通过，包含0字节及196613字节多块上传、欢迎确认落YAML、工作区/会话首次持久化、未授权WS拒绝和两次双向心跳。

最终实际验证：全回归与web provider `141 tests / 141 pass / 0 fail / 0 skipped`；attachment synthetic codec策略 `17/17`；attachment叶strict tsc exit0。六仓库门禁通过：layering100files、upstream20410files pristine、23modules/0unmapped、profile rows有效、真实Cordis composition212root/42builtin、links270。Node/QuickJS15规格通过，Android x86_64最新19规格均通过；ARM64转译18规格通过，不冒称真机。

最终APK SHA256：

```text
apps/android/out/dshm-harness-x86_64-fixture.apk
9164bc3ef659bf5c0e51b1fc06752e3dff5f9c0e75d04dfd73b498935b3b9b42
apps/android/out/dshm-harness-arm64-v8a.apk
671cff51cf56cd83771bdc9dfd064952d58a1a8ac65b1b63b0495e134bd0794a
```

状态partial表示本工程仍有明确未完成能力，而非已列验证失败；授权时间窗口内选择的开发切片已集成、验证并记录。收尾生成索引、strict日志检查并关闭本次启动的测试模拟器，不继续扩大开发范围。

## 遗留

完整upstream双引擎Vitest adapter仍未实现（contract入口明确非零），native fetch接收/解压硬预算、outbound真实HTTPS/代理、ARM真机、iOS、旧日志真实Worker迁移及后台任务保持开放。图片统一设备测试被Windows工具链临时输出目录写入拒绝阻塞，权限诊断审批不可用，未改权限或绕过路径，详见native-image日志。Office支持按既定决定暂缓。SharedStorage独立授权、Activity重建、云provider/OEM与真实账户往返仍需专项验收。
