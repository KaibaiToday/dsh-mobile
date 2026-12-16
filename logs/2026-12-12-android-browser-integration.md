---
task: Android WP08 文件选择与 WP10 普通外链边界
date: 2026-12-12
status: partial
scope: android
---

## 目标

在既有 Android WebChromeClient 内补齐 WP08 文件选择及 WP10 普通外链切片，保留官方登录、可信 loopback 来源与 Activity 生命周期。任务 task-1 经 get 后以 revision 1 claim，主代理认可方案后实施。修改仅限 Java、独立回归及本日志；不修改原生 C、构建、Profile、上游、npm、PATH 或日志索引。

## 做了什么

原实现已有 ACTION_OPEN_DOCUMENT、临时 read grant、取消/超时和 HTTPS 浏览器 handoff，问题集中在边界，而非缺少入口：云文档的 openAssetFileDescriptor 原先在 UI 回调内执行；重复 Activity 实例会从同一请求码重启；accept 为“.jpg,application/pdf”时扩展名不会映射；超过128项会无声截断。

选择器现由进程共享的单个后台 worker 检查可读性，零队列。CancellationSignal 与 FutureTask 用于取消；提供方即使忽略取消也最多占用一个 worker，新检查明确失败而不创建更多线程。请求码在进程内不重用；回传同时检查 request 与 CancellationSignal 身份，使导航、替换、超时和销毁之后的晚结果不能重新结算。所有实际获得的 AssetFileDescriptor 都以 try-with-resources 关闭。Content URI 临时 read 权限仍交由 Android Activity 生命周期管理，不取得 persistable/write 权限，不调用可能撤销其他上传访问的全局 revokeUriPermission。超出128个文件会整体拒绝并提示；不再返回截断后的选择。未知扩展名无法表达成 MIME，保守退回 */*，已知扩展名与逗号 MIME 混合先拆分、映射、去重。

BrowserNavigationPolicy 分离出可 JVM 执行的来源和 URL 策略。普通外链要求主 WebView、主框架、手势、当前 launch 的精确 http://127.0.0.1:port 来源、无 userinfo 的 HTTPS 目标；其它 scheme 拒绝。弹窗仍要求来自主 WebView 的手势，并阻止 popup 网络/文件/content 加载。主页开始导航会销毁待处理 popup，阻止旧页弹窗在 reload 后继续 handoff。官方 /dsh/authorize 地址继续要求精确原始路径、官方 authority（省略端口或443）、无 fragment；解码后的点路径也参与识别，避免编码点路径被当成普通外链。浏览器 SecurityException 与找不到浏览器均显示失败提示而不崩溃。

测试使用临时目录的 Android API stub 执行真实 WebFileChooser、OfficialBrowserLogin 与策略类；另用配置 JDK 和 Android SDK 编译所有生产 Java。不运行共享 APK 构建，避免覆盖主代理产物。首次测试暴露 javac 默认 GBK 编码及把 Android stub jar 当 bootclasspath 时缺 LambdaMetafactory；测试脚本现明确 UTF-8、Java8 source/target，Android jar 走 classpath。此处只声称 Java 编译与 stub 行为测试，不将其等同于设备验收。

主代理在初次 task-1 完成后另行授权新增独立 `tests/smoke/android-browser-fixture.mjs` 设备验收脚本（02:23后续委托），并要求本代理不操作模拟器。脚本显式校验 fixture 前台包、CDP forward 对应 fixture PID、可信 loopback 来源（按主代理确认，隔离APK也固定3080，因此允许页面3080；显式CDP转发口仍不能是3080）；使用配置 adb 的绝对路径。系统选择器取消/再选后以 UIAutomator 长按、多选、确认，由真实 input.files 读取两个PDF并校验 MIME/大小/SHA256。外链验证主框架/弹窗HTTPS、实际CATEGORY_APP_BROWSER包、拒绝scheme/官方fragment及无手势导航。它不安装、启动或停止 app；系统界面不匹配明确失败，保留UUID临时文件及UI XML以供审计。新增范围由主代理单独授权，不扩大原有生产源码改动。脚本尚未在设备运行。

## 验证

设备脚本离线检查实际执行（没有 adb/CDP 访问）：

```text
node --check tests/smoke/android-browser-fixture.mjs
# exit 0，无语法错误输出
node tests/smoke/android-browser-fixture.mjs --self-test
offline browser fixture checks: 8 passed; no adb/CDP access
node tests/smoke/android-browser-fixture.mjs --help
Usage: node tests/smoke/android-browser-fixture.mjs --serial emulator-5554 --cdp-port PORT [--mode all|picker|links]
```

Java 独立回归实际执行：

```text
node --test tests/regression/android-browser-integration.test.mjs
browser/picker assertions: 71
✔ Android browser policies and actual picker lifecycle run on isolated JVM with provider stubs
production Java compilation: 7 sources / android-30
✔ all production Android Java sources compile against configured Android SDK
ℹ tests 2
ℹ pass 2
ℹ fail 0
```

覆盖真实类的主框架手势/来源、Usage/充值/Contact、官方授权精确地址/fragment/端口/编码点路径、不支持 scheme、MIME扩展名混合、多选去重、单选、空返回、超128项、取消、重复选择、晚结果、Activity重建、destroy、未返回超时、不可读 URI、拒绝file URI、忽略取消的 provider、资源关闭、单worker忙时拒绝、popup导航失效及浏览器 SecurityException。

后置仓库检查实际输出：

```text
node scripts/check-layering.mjs
scanned 100 files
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
actual npm release: 5 overlays, 206 root declarations, 42 builtin mappings
composition OK (APK overlays and both Agent presets)
node scripts/check-links.mjs
checked 258 links
links OK
```

主代理已报告修改前96项回归通过，源码快照为 `.stage/unattended-20261212-0125`；本代理首次自行运行架构门禁发生在 Java 修改之后，因此不声称独立执行了修改前基线。仓库没有 git 元数据，不声称获得 git diff。

设备前置环境后续调查：主代理发现 API30 x86 镜像实际为 WebView83，生产最低85检查拒载，所以 CDP target 为空。按委托仅搜索/下载候选包，未操作设备。官方文档确认 Android10+ Chrome 不可作为 WebView provider；Google APIs userdebug 可使用 AOSP com.android.webview。缓存中没有新版WebView APK。官方固定提交 dd028d2e39a1815712ffd229b6b9a543b5c40395 的搜索索引给出 x86_64 WebView128.0.6613.88/minSdk26/target35 元数据，但本机官方GCS地址HEAD返回403，android.googlesource.com文件请求超时。

随后按主代理明确上限并行三路径下载（Invoke-WebRequest -TimeoutSec 60，目的地仅.toolchain/downloads）：

```text
https://android.git.googlesource.com/platform/external/chromium-webview/+archive/dd028d2e39a1815712ffd229b6b9a543b5c40395/prebuilt/x86_64.tar.gz
official alternate archive: 无法连接到远程服务器
https://android.git.googlesource.com/platform/external/chromium-webview/+/dd028d2e39a1815712ffd229b6b9a543b5c40395/prebuilt/x86_64/webview.apk?format=TEXT
official alternate blob: 无法连接到远程服务器
https://git.replicant.us/mirrors/AOSP/platform_external_chromium-webview/plain/prebuilt/x86_64/webview.apk?id=dd028d2e39a1815712ffd229b6b9a543b5c40395
same commit mirror: 操作超时。
glob .toolchain/downloads/webview128-dd028d2-*
No files found
```

Replicant请求超过工具初始等待转为后台 job pwsh-056994ee574b4462，随后已结束并收集。没有成功APK，不能提供真实文件hash/验签或声称验证其metadata；达三路径上限后停止网络尝试。此环境限制不通过降低生产WebView检查来绕过。

主代理追加授权改用 LineageOS 官方仓库独立版本，未把它标成上述 AOSP 同commit。读取了官方仓库 README/Android.mk、LFS配置与签名提交：

- 仓库：https://github.com/LineageOS/android_external_chromium-webview_prebuilt_x86_64
- 固定commit：https://github.com/LineageOS/android_external_chromium-webview_prebuilt_x86_64/commit/196df0260cd2d7ecdd94926c010202dc6162d391 ，GitHub API返回 commit verification verified=true，提交信息为更新159.0.8154.80。
- 固定LFS指针：https://raw.githubusercontent.com/LineageOS/android_external_chromium-webview_prebuilt_x86_64/196df0260cd2d7ecdd94926c010202dc6162d391/webview.apk ，大小362746269，oid sha256:c66024c85de04313e96a9d79dda3f07b2f5251dc6329fcc0949369d5f1c80c85。
- 仓库.lfsconfig指向review.lineageos.org官方LFS。该端点batch为固定对象返回Cloudflare R2 /lineageos-gerrit-lfs/<oid>的HTTPS委托URL，下载程序仅接受该路径及固定host，不打印签名query。

初次下载在会话中断时留下50397013字节，aapt实际报Invalid file，无安装。12:32恢复后先核查该文件和无后台job，再使用Python urllib Range请求断点续传，服务器返回206及正确Content-Range；后台job pwsh-9603423010094426 已结束并收集，exit0。最终文件为 `.toolchain/downloads/lineageos-webview-159.0.8154.80-x86_64-196df026.apk`，未经重签名或修改。实际输出：

```text
Verified bytes 362746269 sha256 c66024c85de04313e96a9d79dda3f07b2f5251dc6329fcc0949369d5f1c80c85
.toolchain/android-sdk/build-tools/34.0.0/aapt.exe dump badging <固定APK>
package: name='com.android.webview' versionCode='815408007' versionName='159.0.8154.80'
sdkVersion:'29'
targetSdkVersion:'37'
native-code: 'x86_64'
alt-native-code: 'x86'
.toolchain/jdk/bin/java.exe -jar .toolchain/android-sdk/build-tools/34.0.0/lib/apksigner.jar verify --print-certs <固定APK>
# exit 0
Signer #1 certificate SHA-256 digest: 32a2fc74d731105859e5a85df16d95f102d85b22099b8064c5d8915c61dad1e0
```

包名/ABI/minSdk声明满足API30 x86_64；高targetSdk是provider有效性的必要条件之一，不代表已实测provider加载。签名完整性通过并且文件与官方LFS指针一致，不将Unknown证书DN解释为Google release签名；userdebug候选provider安装/选择是否可用交由主代理设备验收。本代理仍未操作设备。

14:30后补设备结果：主代理安装并选择上述WebView159后，授权本代理唯一控制 emulator-5554 排查picker。检查dumpsys power/window/input：Awake/ON、keyguard=false、display0正确、dispatch enabled且未冻结、DocumentsUI前台，fixture进程仍活；截图确认正常Downloads界面。工具栏及Select all触摸正常，但该API30 DocumentsUI的RecyclerView文件卡片点击/长按不生效；这不是已证明的生产Java问题。未改生产Java。主代理另行报告links模式8项设备检查通过。

最终独立脚本改用真实系统可访问性路径：物理存储根（sdk_gphone_x86_64）→Download→本轮UUID唯一目录，强制List view，用DPAD_DOWN定位与ENTER进入目录，More options→Select all→SELECT。不再依赖无效文件卡片触摸；确认前核对系统selected文件名精确集合。Download虚拟provider对子目录显示No items，所以绕到同一系统picker内的物理存储provider，不绕过选择器。两份PDF经adb push后对各自URI发送媒体扫描广播。失败搜索方案曾把旧文件送回WebView，文件名/hash断言正确失败，未误报成功；改成唯一目录后通过。实际执行：

```text
node tests/smoke/android-browser-fixture.mjs --serial emulator-5554 --cdp-port 39221 --mode picker
picker cancel: returned to fixture with empty input
picker reopen + two-file selection: names, sizes and SHA-256 match host; transient content grants usable
device browser fixture checks: 2 passed
```

成功本轮目录为 `/sdcard/Download/dshm-browser-157f5dfa-b694-46d1-945a-96cf43673e76/`，两PDF分别18520/18555字节；实际WebView SHA256分别为 `60ec430acc3924ccb78b401e36b4bdf6d3477de529a34a1effc79567aa61477e` 与 `a3dec55a5b8892d46549f944d96c28b3bdfd2cec26dbd06dfa49d79b548c2748`，均与host生成字节匹配，MIME均application/pdf。没有使用CDP setFileInputFiles、伪造Intent结果或清除产品数据。排查仅force-stop系统DocumentsUI并恢复隔离fixture，未重启模拟器或操作用户产品包。两个超时导航job pwsh-840c3d6819464646（完成exit1）、pwsh-2fc766d2f8a74bd8（显式取消）均收集，成功脚本同步结束。

最终离线复验：`node --check tests/smoke/android-browser-fixture.mjs` exit0；`--self-test` 输出8 passed；`node --test tests/regression/android-browser-integration.test.mjs` 输出71 assertions、7 production Java sources/android-30、2 tests/2 pass/0 fail。任务日志仍保留partial：这轮已证明系统picker→WebView字节读取，不宣称WP07服务端上传业务、真机/OEM云provider和Activity重建实际端到端全部完成。

主代理追加要求完整零付费上传闭环后，仅在browser-fixture补了RPC与上传断言：先读取npm实际FileUploads/protocol与既有真实协议测试，WebView内workspace/initializeDefault、session/create，再将input.files的原始File作为fetch body POST uploadFileBinary，credentials same-origin。检查两个distinct/nonempty receiptId及file.name/bytes/attachmentId=sha256:hostSHA。第一次设备执行再次通过picker及两文件哈希，但上传HTTP400空body，无content-type。独立核实两个JSON RPC都是HTTP200/result.ok=true；File/Blob/Uint8Array三种二进制body均HTTP400；CDP ExtraInfo只记录安全字段：Content-Length18520、正确loopback Origin、Cookie存在、octet-stream、keep-alive，无Transfer-Encoding或Expect，未记录cookie/token值。没有假定为picker故障，也未修改生产Java。

主代理随后报告其raw upload同样失败，定位兼容层core-stream跨bundle Emitter私有brand问题，并由主代理修复/构建；本代理停止重复诊断，保留真实File等新APK验证。故此时还没有完整上传service成功证据，不把两文件WebView哈希通过当作WP07上传通过。测试脚本另外将取消扩展为最多6次BACK以兼容上次子目录状态，UUID目录名前加000使其始终靠前，避免累积审计目录影响可见性。

新fixture build46c0b2c6205949d7 install-r保留数据后重新验证：系统picker取消/再选/两文件hash仍通过；上传前进到HTTP200结构化JSON失败 `{ok:false,error:{code:'gateway/internal',message:'failed to store file upload: Error: EACCES: permission denied'}}`。workspace/session RPC仍200 ok=true。只读run-as确认fixture UID10167、files/home与profiles/sessions/storages均自有权限，DSH_HOME=BASE+'/home'，home/attachments未创建；主代理确认其root协议使用随机私有临时目录，不共享app HOME。没有chmod或清数据。

经主代理明确授权，仅fixture app-private provider index.js备份后添加publish入口/root/mkdir exception诊断，重启fixture以tiny3bytes复现。同样EACCES但没有publish入口日志，提示错误尚未到该入口或模块加载路径不符，不能据此断言目录权限根因。随后立即从私有备份恢复并重启；sha256sum确认文件与备份均为 `02c9ecb98b9bab34b5a16d5ddcc4cf2fa8046caf273775bbc93ba59ca7547c74`。诊断未记录cookie/token或内容。已向主代理报告并请求直接在必经file-upload save catch中临时记录stack，等待授权；目前上传完整闭环仍未通过。

15:55实际Activity诊断最终定位：必经file-upload catch报告native Error EACCES，但stack空、syscall/path undefined；同catch在真实Activity域直接stat全部祖先/native mkdir direct+recursive均成功，import node:fs/promises mkdir(正确附件root)也成功。关键 `ctx.attachments.constructor.name` 输出 **LocalAttachmentStore**，不是MobileAttachmentStore；root和DSH_HOME/HOME均为fixture files/home。移动provider save入口/publish instrumentation完全未进入。主代理据此定位真正composition问题：非insert patch的truthy name是已有插件名assert，不是rename，静态Map门禁曾误报替换成功；由主代理修复桌面row disabled+独立owned row insert，非本代理改产品。

诊断收尾已恢复私有两个模块，删除其backup与app内mkdir probe，并重启fixture。恢复hash：provider `02c9ecb98b9bab34b5a16d5ddcc4cf2fa8046caf273775bbc93ba59ca7547c74`，file-upload `b17e3621ce127ceb4f68919acdeeac64c54cf64c5d42429be8a7a65b5d20bbfe`。只读确认35 patch确有name mobile，而持久home/profiles/web/cordis.patch.yml无attachment覆盖。暂停设备改动，等待composition修复新APK再严格重验上传。

composition修复build352993bfcdc5a97e install-r保留数据后boot正常：root context:true，entries215/imported160/disabled54。严格picker取消与两PDFhash再次过，但上传HTTP200结果为session/attachment-invalid / Unable to publish attachment。经授权临时fixture私有launcher及移动provider诊断，取得真正live inventory（不打印config）：ctx.attachments class **MobileAttachmentStore**；include:attachment-local桌面row disabled=true，include:mobile-attachments @dshm/provider-attachment-mobile disabled=false/default.name MobileAttachmentStore；MobileWorkspaceFiles、MobilePluginManager、MobileMcpServerManager、UnsupportedMobileOffice自有row均活跃。不是静态patch推断。

17:02单次tiny固定字节复现取得具体syscall：

```text
WP08_MOBILE_PUBLISH_FAIL hardlink Error EACCES link /data/user/0/com.dshm.harness.fixture/files/home/attachments/v1/.pending-<uuid>
```

stage已越过open/write/file-sync/close/target-mkdir/chmod，失败明确是hardlink/link，native error.stack为空/cause undefined；不把EACCES当可忽略，也不假定能换普通覆盖rename。主代理负责改用已存在的native publishNewFile原子无覆盖发布能力，此处不越界改provider/native。

私有launcher/provider已恢复、sha256与backup逐一相等后删除backup并重启。launcher hash `c92238d4f652020e3c9b923211a39957ef499e702269a71c2cc73569c85f4c61`，provider hash `02c9ecb98b9bab34b5a16d5ddcc4cf2fa8046caf273775bbc93ba59ca7547c74`。恢复后17:04启动健康root context:true entries215/imported160/disabled54，PID21174，CDP39221已转发新PID。无repo产品文件变动，等待主代理发布修复后再复验真实File→service完整闭环。

最终atomic publication fixture build **07b72dfd4d5b5717** 已install-r保留数据，正式artifact启动root context:true entries215/imported160/disabled54，PID21571/CDP39221。未带任何私有诊断patch。第一次严格设备执行已通过；18:21收到主代理最终复核委托，再次读取app-private files/build-id.txt确认同build后重跑，实际完整输出：

```text
adb -s emulator-5554 shell run-as com.dshm.harness.fixture cat files/build-id.txt
07b72dfd4d5b5717
node tests/smoke/android-browser-fixture.mjs --serial emulator-5554 --cdp-port 39221 --mode picker
picker cancel: returned to fixture with empty input
picker reopen + two-file selection: names, sizes and SHA-256 match host; transient content grants usable
selected File upload: default workspace + test Session + two staged receipts with exact names, byte counts and SHA-256 attachment IDs; no model call
audit fixtures retained in /sdcard/Download/000-dshm-browser-1c93102c-a6f6-4798-aa33-a46a78bcf609/: 000-dshm-browser-1c93102c-a6f6-4798-aa33-a46a78bcf609-{1,2}.pdf
device browser fixture checks: 3 passed
```

因此真实系统picker→WebView File读取→同源认证fetch(body:原始File)→Session-owned上传service两staged receipts闭环已取得严格成功证据。file.name/bytes/attachmentId=sha256:hostSHA、两个distinct非空receiptId均由脚本断言，未放宽检查、未调用模型/使用用户凭据。此前HTTP/组合/硬链接失败分别定位并由主代理修复后，以正式artifact通过；本代理未改生产provider/native/Profile。

## 遗留

状态 partial 表示剩余完整业务/真机验收尚未完成，不表示 JVM 或已列设备测试失败。主代理集成APK并授权本代理独占设备UI后，取消/再选/两PDF哈希已实测；外链8项由主代理实测。最终正式artifact已验证WP07上传service回执与相同内容；仍需验证SharedStorage授权与上传独立、Activity重建及真机/OEM/云provider行为，也未访问真实登录账户。本代理未并行运行完整APK构建。

极端情况下提供方永远不响应取消，进程内会保留一个后台 worker及其尚未返回的调用，后续上传检查将提示文件服务忙；Android Java API不能强制杀死提供方调用。进程内安全不重用请求码共有60535个，耗尽后拒绝新选择器直到进程重启；这是防止旧 Activity 结果串入的保守取舍。

按直接任务指令未更新 INDEX；最终日志索引与 strict 全仓库检查由主代理统一执行，避免与其他正在写代码的任务竞争。
