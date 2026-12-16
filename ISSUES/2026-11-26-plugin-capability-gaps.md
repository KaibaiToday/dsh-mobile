# 移动端插件功能缺口调研（2026-11-26）

状态：**2026-11-26 原始审计证据；部分描述已被后续实现取代。2026-12-12 的验证进度见下表，原始条目保留用于复核原因，不作为当前实现清单。Office 支持继续暂缓。**

## 2026-12-12 验证进度

以下只记录实际取得的证据，不将单元测试等同于发布验收。主集成证据见[运行时集成日志](../logs/2026-12-12-unattended-runtime-integration.md)。

| GAP | 当前实现与证据 | 仍需验收 |
| --- | --- | --- |
| 01 | 两移动预设真实 registry 挂载自有搜索；命中、空结果、取消与超限回归通过 | 设备上完整预设会话搜索 |
| 02 | 原生 async-context 45 项 Android 检查；真实 npm 并发 AgentLoop 经 create/get/update_goal，28 项 Node/Android 检查通过 | 账户网页身份归属、持久化后自动续轮 |
| 03 | HTTP null signal 导致首个 GET 500 已修复；真实 npm 上传流回归通过；原生请求断连 5 个 Android socket 场景通过 | WebView 选取至真实附件服务的完整上传 |
| 04 | 文件选择器后台验证、一次结算、MIME、取消隔离已实现；71项JVM断言；WebView159真实系统picker取消、两PDF字节SHA与上传receipt闭环通过 | 真机/OEM/云provider、Activity重建完整场景 |
| 07 | 自有 mobile-web-fetch 已装配；11 项 provider 测试通过；原生缺乏接收/解压预算已用 2 项真实 JS 接缝测试复现 | HTTPS/代理与 native provider 设备闭环；原生内存预算未实现，不关闭 |
| 08 | path/handle truncate、torn tail、partial write、sync/rollback失败回归通过；FileHandle close/取消/同步重入硬化；Node/QuickJS/Android fs 规格通过 | 设备真实 JSONL 故障注入及重启恢复 |
| 09 | Worker 不支持时明确 ENOTSUP；npm迁移验证有限时间失败，保留原日志 | 真实 Worker 迁移能力恢复 |
| 06、10、11、12 | Office、后台调度、包安装、MCP stdio 受控；HTTP MCP初始化/工具枚举回归通过 | Office按决定暂缓，其余能力恢复各自验收 |
| 13、14 | 自有 workspaceFiles 子类保留真实 RPC/Typert 描述，名称搜索和可取消轮询回归通过 | UI RPC 与设备文件树变化 |
| 16 | WebView159实际 Usage/充值/Contact/官方授权 handoff 至 Chrome，拒绝scheme/fragment/无手势，共8项通过 | 真实账户登录往返及其它设备浏览器 |
| 17、18 | 实际APK统一5层overlay、212根声明、42builtin映射；门禁改用真实Cordis patch函数，disable+insert修复name断言误用；设备live确认owned服务激活 | 其它provider/原生能力逐项验收 |
| 19 | HTTPS映射和PEM传递回归已补齐 | 真实TLS握手/无效证书/明文拒绝 |
| 20 | Node回归、真实npm消费者、双引擎与Android规格、应用UID协议均有证据；runner不再吞退出错误；contract明确未执行返回非零 | 完整双引擎上游Vitest adapter、arm64真机候选版验收 |

原始审计内容从下一节开始；其中“尚未实现”等措辞描述的是2026-11-26基线。

## 范围与判定方法

- 基线是 npm `dsh` / `dsh-base` / `dsh-web-app` **0.2.2-rc.5**，核对实际消费者、host/provider 实现、Android launcher、预设和 staging；上游克隆仅只读对照。
- 实际 APK 启动使用 web profile，只选 00-fs-search、10-disable、20-workspace、生成的40-mobile-presets 四层，见[启动器](../apps/android/launcher/boot-app.mjs#L45)。复制到 APK 的 patch 不等于已应用，见[打包脚本](../scripts/build-apk.mjs#L86)。
- root 插件树与 Agent preset 的子树分别装配；必须检查默认 standard-mobile 和 cordis-mobile 的 config.plugins，不能只看根级行 id。
- P1：常用能力公开但必经实现缺失、数据恢复缺口，建议优先处理；P2：条件功能、平台集成或规划完整性。未发现足以证明默认启动全盘失败的 P0。
- “代码确定”表示消费者与缺失实现的调用链已核实；不是设备实测结论。当前无 Android 设备端到端验收。本轮只读内存探针不接外部网络、不安装依赖。

## 问题索引

| ID | 优先级 | 功能/插件 | 生效范围 | 结论 |
| --- | --- | --- | --- | --- |
| GAP-01 | P1 | grep/glob / tool-fs-search | 两个移动预设 | 根级替换未进入预设，仍加载桌面搜索 |
| GAP-02 | P1 | goal / tool-goal、网页账户鉴权 | 活跃 Agent 异步执行 | AsyncLocalStorage 跨 await 丢失 |
| GAP-03 | P1 | Web 文件上传 / file-upload、connection | HTTP streaming route | Readable.toWeb 等请求流接口缺失 |
| GAP-04 | P1 | Android 文件选择 / ui-conversation | APK 内 WebView | onShowFileChooser 未接入 |
| GAP-05 | P1 | 图片附件 / attachment-local | 图片解码/规范化 | Sharp CJS/原生依赖不可加载 |
| GAP-06 | P1（禁用收尾） | Office / office-kit、tool-office、skill-office | Standard Mobile | 用户决定暂不支持；仍需关闭误公开的工具/技能入口 |
| GAP-07 | P1 | 网页抓取 / web-fetch-http | 本地 HTTP fetch provider | undici 依赖不适用于当前宿主 |
| GAP-08 | P1 | 会话日志恢复 / session-persistence-jsonl | 崩溃尾/写入失败 | path/handle truncate 均未完成 |
| GAP-09 | P2 | 旧会话迁移 / session-persistence-jsonl | 历史格式写打开 | Worker 不执行任务，验证无法自然完成 |
| GAP-10 | P1 | 定时任务 / schedule、ui-schedule | APK Activity 结束后 | 无后台调度，重开才可能补交 |
| GAP-11 | P2 | 插件安装更新 / plugin-manager | 包管理操作 | pnpm/execa 依赖不可用进程能力 |
| GAP-12 | P2 | MCP stdio / mcp-manager、mcp-client | 配置 stdio 时 | 接受配置但无法启动进程 |
| GAP-13 | P2 | 侧栏文件搜索 / workspace-files | UI 搜索 RPC | 独立 ripgrep 链路未适配 |
| GAP-14 | P2 | 侧栏实时刷新 / workspace-files | 目录监听 | fs.watch 不支持，缺少变化订阅 |
| GAP-15 | P2 | 下载导出 / ui-file-actions、session-log-download | APK 内 WebView | 缺少原生保存接线与真实落盘反馈 |
| GAP-16 | P2 | 账户外链 / ui-settings-account | Usage/充值/Contact | 登录专用弹窗路由吞掉普通外链 |
| GAP-17 | P2 | feature flags / mobile-shell | 实际 APK 与规划 profile | 默认开关脱节，移动插件仍占位 |
| GAP-18 | P2 | 原生 provider/bridge profile | 规划 mobile composition | 包名、实现、服务契约未闭环 |
| GAP-19 | P2 | HTTPS listener / webserver | 用户配置 TLS 时 | node:https 指向 HTTP 实现，丢弃证书配置 |
| GAP-20 | P1 | 插件能力验收与构建门禁 | 开发/发布流程 | 绿色门禁无法证明实际插件闭环 |

## GAP-01：移动搜索没有覆盖实际 Agent 预设

**状态：代码确定，内存探针已验证生成结果；设备调用未测。**

[00-fs-search](../packages/profile-mobile/patches/00-fs-search.patch.yml#L2)只替换根级 tool-fs-search；web 根级该行原本禁用，见[npm web 配置](../node_modules/@deepseek-ai/dsh-web-app/cordis.patch.yml#L539)。实际[standard 预设](../node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml#L32)和[cordis 预设](../node_modules/@deepseek-ai/dsh-web-app/presets/cordis.patch.yml#L35)另有同名子行。[移动预设生成器](../packages/profile-mobile/mobile-presets.mjs#L9)只禁 bash/pwsh/workflow，以及 Cordis 的 tool-cordis，没有替换搜索包。[预设挂载](../node_modules/@deepseek-ai/dsh-agent-preset-registry/src/mount.ts#L204)创建独立 PresetTree 并装载 config.plugins，不按根级行重写包名。

只读调用 mobilePresetsPatch 后，两项均输出 name=@deepseek-ai/dsh-tool-fs-search。该包[执行搜索](../node_modules/@deepseek-ai/dsh-tool-fs-search/src/search-core.ts#L211)调用 spawnRipgrep，最终撞到[child_process ENOTSUP](../packages/host/core-child-process/src/index.ts#L33)。可能首先报 rg 包/二进制不存在，不能据静态代码断言设备上第一个错误。

**影响：**上一轮纯移动搜索函数和接线字符串测试通过，不能证明默认会话使用了新实现；原问题尚不能关闭。**验收：**创建两个移动预设的真实 Agent，检查 live inventory 和可见工具来源，再执行 glob、grep 命中/零命中/中文路径/取消；根级行替换断言不够。

## GAP-02：异步上下文丢失使目标工具授权失败，并影响账户网页路由

**状态：基础差异已只读复现，插件影响为高置信调用链。**

[host AsyncLocalStorage.run](../packages/host/core-async-hooks/src/index.ts#L34)在异步 callback 返回 Promise 时立即恢复 store。探针结果 host after await=undefined，原生 Node after await=agent-a；[现有测试](../tests/host/async-hooks.spec.mjs#L53)甚至将“丢失”作为通过条件。

[Agent driver](../node_modules/@deepseek-ai/dsh-agent-loop/src/agent.ts#L256)只在入口 withInitiator，之后经过多次 await，工具到[执行点](../node_modules/@deepseek-ai/dsh-agent-loop/src/agent.ts#L596)才运行。[goal 授权](../node_modules/@deepseek-ai/dsh-tool-goal/src/authority.ts#L47)要求 currentInitiator()===agent，否则 GOAL_TOOL_DRIVER_REQUIRED；get/create/update 都受影响。网页服务也用[initiator 识别账户路由](../node_modules/@deepseek-ai/dsh-web-search-deepseek/src/index.ts#L116)及[选择凭证/原始问题](../node_modules/@deepseek-ai/dsh-web-deepseek-api/src/index.ts#L173)，可能出现 ready 判断可用、执行时账户身份丢失；不能等同于所有模型请求都失败。

**验收：**真实模型轮次 get/create/update_goal；并发两个 Agent 的上下文不串号；await、timer 后可读同一 initiator；账户路线网页工具和原始问题归属一致；不要仅将全局 store 延长到 Promise 结束。

## GAP-03：文件上传 HTTP 入口缺少流适配

**状态：缺失接口已探针确认，活跃调用链确定。**

[file-upload 注册](../node_modules/@deepseek-ai/dsh-client-file-upload/src/index.ts#L79)要求 requestBody=streaming；[connection](../node_modules/@deepseek-ai/dsh-client-connection/lib/index.js#L81)直接调用 Readable.toWeb(req)，而[host Readable](../packages/host/core-stream/src/index.ts#L34)没有该静态方法。只读探针返回 undefined。[IncomingMessage](../packages/host/core-http/src/index.ts#L45)也没有 destroy/readableEnded，connection 的未消费 body 和 413 分支还依赖它们。

**影响：**即使绕过 APK 文件选择器，从外部浏览器发起普通文件上传也会遇到服务端阻断。**验收：**真实 POST streaming 小文件/大文件、413、取消、半途断连、无重复消费/资源泄漏；单测不能只验证 WebSocket 或 buffered JSON RPC。

## GAP-04：Android 上传控件缺少原生文件选择回调

**状态：原生接线缺失确定，点击表现待设备复现。**

[输入框](../node_modules/@deepseek-ai/dsh-client-ui-conversation/src/client/skeleton/InputBar.tsx#L520)使用 HTML file input；APK 由[OfficialBrowserLogin](../apps/android/app/src/main/java/com/dshm/harness/OfficialBrowserLogin.java#L28)安装 WebChromeClient，但类只处理弹窗登录，无 onShowFileChooser；Android 源码搜索也未发现该回调。

**影响：**APK 中选文件/图片入口无法依靠桌面浏览器的默认行为；与 GAP-03 是两个独立断点。**验收：**系统选择器、多选、取消、重复同文件、URI 临时权限和发送闭环；不要以 SharedStorage 的全文件权限入口代替上传选择器。

## GAP-05：图片附件仍依赖 Sharp 原生模块

**状态：高置信静态。**

base 的 attachment-local 仍启用，APK 未加载 provider 替换。[detectImage](../node_modules/@deepseek-ai/dsh-attachment-local/src/image.ts#L116)必经[requireSharp](../node_modules/@deepseek-ai/dsh-attachment-local/src/sharp.ts#L7)，lazy require 落到[host createRequire](../packages/host/core-module/src/index.ts#L98)，只支持 JSON/预置模块，不能执行 Sharp CJS/N-API。bridge 的[image.normalize](../packages/bridge/src/idl.ts#L37)仅有契约，未替换该消费者。当前桌面 probe 因 host 模块的依赖解析前置路径未完成而首先返回 MODULE_NOT_FOUND，不能把它写成设备上已经观察到 ERR_REQUIRE_UNAVAILABLE。

**验收：**有效 PNG/JPEG/WebP/GIF、EXIF方向、透明度、大图规范化、无效图片及历史重载。修好上传接口后仍须单独覆盖图片入库和渲染链。

## GAP-06：Office 支持暂缓，保留能力禁用与提示收尾

**状态：2026-11-26 用户决定暂时放弃 Office 支持。原代码/打包矛盾作为审计证据保留；当前不安排原生、WASM或远程引擎适配，禁用与提示尚待实施。**

[npm web](../node_modules/@deepseek-ai/dsh-web-app/cordis.patch.yml#L291)启用 office-kit、skill-office，Standard Mobile 继承 tool-office；10-disable 实际没有 Office 禁用项，不能按注释认定已屏蔽。[staging](../scripts/stage-device-layout.mjs#L41)却排除所有 @deepseek-ai/libreoffice-kit-*；[引擎解析](../node_modules/@deepseek-ai/libreoffice-kit/lib/index.js#L1636)要求 native 或 wasm engine 包。Python 环境退化为 user，APK 又没有对应脚本执行器；宿主 Worker 也未真正执行模块。

**当前验收：**根级与两个移动预设中关闭依赖Office引擎的服务、工具、技能及UI入口，旧会话或直接调用准确提示暂不支持；保留普通Office文件上传、存储、下载和不依赖引擎的预览。“误公开能力”收尾验收后可关闭该子项；Office支持需求标记暂缓，不得标记已实现。

## GAP-07：本地网页抓取还走 Node undici 网络栈

**状态：高置信静态，未对设备发出网络请求。**

[web-fetch-http](../node_modules/@deepseek-ai/dsh-web-fetch-http/src/provider.ts#L112)动态 import undici 并调用其 fetch，不直接使用 txiki 的平台 fetch。[CJS 转换名单](../scripts/stage-device-layout.mjs#L422)未包含 undici，布局映射保留原始 CJS 入口；即便转换，其[net](../packages/host/core-net/src/index.ts#L17)与[tls](../packages/host/core-tls/src/index.ts#L8)底层客户端均 ENOTSUP。

**影响：**选中本地匿名 HTTP provider 的 web_fetch 失败；使用另一已配置 API provider 的请求不能据此判定失败；DeepSeek 聊天本身已有平台 fetch 路线，不应泛化“联网完全不可用”。**验收：**实际 provider 身份下的 HTTPS/重定向/超时/大小限制/编码，并检查代理策略。

## GAP-08：JSONL 崩溃尾恢复及失败回滚缺少 truncate

**状态：高置信静态，尚未故障注入。**

[持久化配置](../packages/profile-mobile/patches/20-workspace.patch.yml#L10)设 compression:none，仍使用以下恢复逻辑。[append 前](../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/storage.ts#L318)会修复 torn tail；[repair](../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/index.ts#L1454)调用 fs.promises.truncate，但[tjs provider](../packages/providers/fs-mobile/src/tjs-fs.ts#L187)显式不支持。另[rollbackAppend](../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/index.ts#L1443)调用 handle.truncate，而[FileHandle](../packages/host/core-fs/src/file-handle.ts#L6)没有该方法。

**影响：**正常完整日志可用，但断电/强杀半行或 partial-write/fsync 故障后可能无法继续可靠写入，回滚还会叠加 TypeError。**验收：**故障注入尾部半行、写中断、fsync失败，保留完整前缀，重试事件序号连续且无重复，日志不被误删。

## GAP-09：旧格式会话迁移等待一个不执行任务的 Worker

**状态：高置信条件缺陷，非普通新会话故障。**

[JSONL 迁移装配](../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/index.ts#L703)使用 verifyCurrentGenerationInWorker；[verifier](../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/migration-verifier.ts#L139)创建 Worker，等待 message 后自然 exit 才 resolve。[host Worker](../packages/host/core-worker/src/index.ts#L28)忽略 filename/options，不加载代码、不发消息，也不会自然退出；parentPort 固定 null。仅 terminate 发 exit 并非执行成功。

**影响：**当前配置同编码的未压缩历史格式，在 write-open 发布迁移时可能一直等待，直到取消；新日志/当前格式不触发，只读打开也不等同于迁移发布。旧 zstd 在当前 none 配置下先被编码检查拒绝，不应描述为“读旧 zstd 导致 Worker 挂起”。compression:none 不会取消未压缩历史格式的迁移验证需求。**验收：**准备真实旧版本 JSONL，分别只读打开和 write-open 迁移，验证有限时间完成、校验失败拒绝、取消清理，不能只测新日志。

## GAP-10：定时任务可配置，但无 Activity 之外的执行能力

**状态：生命周期缺口确定，具体锁屏/Home表现待设备。**

[schedule 开关](../packages/profile-mobile/features.yml#L16)声明默认 false/依赖通知，但 APK 不加载该适配层。实际 web 的 schedule/ui-schedule 与预设 tool-schedule 仍在。[调度器](../node_modules/@deepseek-ai/dsh-schedule/src/runtime.ts#L213)只靠进程 setTimeout；[Activity onDestroy](../apps/android/app/src/main/java/com/dshm/harness/MainActivity.java#L619)销毁引擎，[manifest](../apps/android/app/src/main/AndroidManifest.xml#L25)无后台 service/receiver。

**影响：**Activity 结束后无法到点执行；不等于按 Home 必定立即终止，也不等于持久化任务丢失，启动会扫描补逾期。**验收：**运行时、锁屏、Back结束、系统回收、重启的明确定义；恢复只补最近一次、去重；或者明确标示仅应用运行期间执行。

## GAP-11：插件包安装、查询更新、升级卸载仍需 pnpm 子进程

**状态：高置信静态，用户执行包管理时触发。**

plugin-manager 服务与 UI 仍启用；[operations](../node_modules/@deepseek-ai/dsh-plugin-manager/src/operations.ts#L386)通过 execa 启动 pnpm，最终走 node:child_process.spawn，不受单纯替换 ctx.subprocess 解决。Android 无该进程 provider；host 返回 ENOTSUP。

**影响：**包管理相关操作不能闭环；不代表读取内置插件清单、编辑配置、启停已安装插件全部不可用。**验收：**查询版本/安装/更新/卸载/取消/回滚，或限制不支持的操作并保留可用配置能力；不能引导用户在手机全局安装 pnpm 作为当前实现的假定。

## GAP-12：MCP stdio 配置未按宿主能力拒绝

**状态：高置信条件缺陷，默认无服务器配置不触发。**

[MCP manager schema](../node_modules/@deepseek-ai/dsh-mcp-manager/src/index.ts#L87)接受 stdio；[transport](../node_modules/@deepseek-ai/dsh-mcp-client/src/transport.ts#L31)创建 SDK StdioClientTransport，依赖 spawn，宿主 ENOTSUP。streamable-http 使用 URL/fetch，属于不同能力，不能一起报告为不可用。

**验收：**stdio明确能力提示或真实provider；HTTP MCP initialize/list/call/reconnect保留独立测试，不能为了修stdio禁掉所有MCP。

## GAP-13：侧栏文件搜索 RPC 仍依赖 ripgrep

**状态：高置信静态，与 GAP-01 独立。**

[workspace search](../node_modules/@deepseek-ai/dsh-api-workspace-files/src/search.ts#L77)直接 spawnRipgrep；[前端](../node_modules/@deepseek-ai/dsh-client-ui-sidebar-files/src/client/search-workspace.ts#L65)调用 remote.workspaceFiles.search，不使用模型工具。依赖缺失二进制及不可用 subprocess；失败封装为 workspace-file/search-failed。手动列目录走另一条可用链路。

**验收：**UI输入名称/路径、隐藏/排除规则、数量限制、取消、空结果；不能以模型 grep/glob 成功替代该 RPC 验证。

## GAP-14：文件树无可靠实时变化监听

**状态：高置信静态。**

[change feed](../node_modules/@deepseek-ai/dsh-api-workspace-files/src/changes.ts#L79)依赖 ctx.fs.watch；实际 fs-sandbox 继承[LocalFileSystem.watch](../node_modules/@deepseek-ai/dsh-fs-local/src/index.ts#L75)经 chokidar 调用 fs.watch，host[watch](../packages/host/core-fs/src/index.ts#L320)显式 ENOTSUP。前端[follow](../node_modules/@deepseek-ai/dsh-client-ui-sidebar-files/src/client/directory-node.ts#L118)忽略 watch-unsupported，只兜底首次 refresh。

**影响：**首次文件树可显示，后续创建/删除/rename不自动刷新；不能报“目录无法读取”。**验收：**工具写入及外部存储改动后自动更新、取消监听、后台恢复重订阅；若降级轮询需明确频率和耗电。

## GAP-15：WebView 下载导出缺少原生保存闭环

**状态：接线缺失确定，具体表现待真机；不写成所有下载已实测失败。**

[文件操作](../node_modules/@deepseek-ai/dsh-client-ui-file-actions/src/client/files.ts#L52)fallback生成 Blob URL并点击 anchor.download，只返回 requested；session-log-export也使用浏览器下载。[原生 WebView](../apps/android/app/src/main/java/com/dshm/harness/MainActivity.java#L128)无 setDownloadListener/DownloadManager/保存桥，源码搜索无相应实现。

**验收：**HTTP附件与Blob、Session ZIP导出、带认证下载、中文文件名、系统选择保存位置、取消/失败反馈；需确认真实落盘后才能报告保存成功。单独 Save As 限 Desktop 是上游行为，不列为本项目意外回归。

## GAP-16：登录专用弹窗路由误吞账户普通外链

**状态：高置信静态。**

[WebChromeClient](../apps/android/app/src/main/java/com/dshm/harness/OfficialBrowserLogin.java#L52)接管有手势 popup并阻止网络；[route](../apps/android/app/src/main/java/com/dshm/harness/OfficialBrowserLogin.java#L85)先 dispose，仅[authorize路径](../apps/android/app/src/main/java/com/dshm/harness/OfficialBrowserLogin.java#L120)打开系统浏览器，其余也返回已处理。[账户Usage](../node_modules/@deepseek-ai/dsh-client-ui-settings-account/src/client/AccountSection.tsx#L133)、充值等使用 _blank，[Contact](../node_modules/@deepseek-ai/dsh-client-ui-settings-account/src/client/index.ts#L195)使用 window.open。

**验收：**登录授权保持有效，Usage/充值/Contact普通外链正确打开且不会误触发授权流程，未知外链有一致策略。不是“官方浏览器登录完全未实现”。

## GAP-17：移动 feature flags 与实际发布组合脱节，shell仍为空占位

**状态：实际配置确定；shell为规划缺口。**

[features](../packages/profile-mobile/features.yml#L3)宣称 DSHM_FEATURES 默认关闭多个功能，但 APK跳过[20-adapt](../packages/profile-mobile/patches/20-adapt.patch.yml#L13)。该层声称 entry 注入 __features，实际[entry](../packages/profile-mobile/src/entry.ts#L135)只转发 patchFiles，未找到 __features 初始化。因此 document-preview、trajectory、agent-team 等沿用 npm web配置，而非宣称的默认false。

[30-extend](../packages/profile-mobile/patches/30-extend.patch.yml#L6)未被APK选择，[mobile-shell](../packages/client/ui-mobile-shell/src/client/index.ts#L21)即使挂载也仅 render:null，slot payload仍TODO。不能据此声称上游页面完全无窄屏适配，上游已有drawer等响应布局。

**验收：**实构建开/关flags后检查live inventory/工具/UI，不仅解析YAML；shell真正进入client roster且有可观察行为；默认persona/提示来自实际Agent预设。

## GAP-18：规划中的六 provider/原生 bridge 不是可直接启用的完整方案

**状态：规划装配缺口，不是当前APK默认启动错误。**

[00-providers](../packages/profile-mobile/patches/00-providers.patch.yml#L6)写 @deepseek-ai/dsh-*-mobile；profile却声明[@dshm/provider-*](../packages/profile-mobile/package.json#L22)，实际只找到fs-mobile包，其[入口](../packages/providers/fs-mobile/src/index.ts#L18)仅返回native方法代理，无Cordis FileSystem服务注册和resolve/readText/writeText等完整契约。APK实际用createTjsFsProvider，不能简单加载此层替代已运行路线。

[bridge](../packages/bridge/src/index.ts#L8)需要注入对象，[IDL](../packages/bridge/src/idl.ts#L10)尚不含picker/open/reveal/clipboard/notification等原生能力。iOS壳仍是规划，现有Android共享存储是all-files权限+路径链接，不代表SAF云盘/iOS bookmarks已完成。目录选择已有browse回退，原生open两行明确禁用，不列为活跃bug。

**验收：**包可解析、服务契约一致、注入/错误码/权限生命周期、SAF URI及取消；Android和iOS分别验收，不能用声明存在代替实现。

## GAP-19：可选 HTTPS listener 的别名接到普通 HTTP

**状态：高置信条件缺陷；默认loopback HTTP不受影响。**

[manifest](../packages/host/manifest.json#L551)将 node:https 指向 @dshm/host-http；[HTTP createServer](../packages/host/core-http/src/index.ts#L305)忽略 options证书。虽然[core-https](../packages/host/core-https/src/index.ts#L12)有setTls适配，当前映射不走它。[webserver](../node_modules/@deepseek-ai/dsh-host-webserver/src/index.ts#L568)配置tls后读取cert/key调用createSecureServer，同时广告https协议。

**验收：**tls配置时实际握手为HTTPS且证书匹配、纯HTTP不被当TLS接受；未支持时必须明确拒绝，不能静默降为HTTP。还需核对core-https支持Buffer PEM等Node参数范围。

## GAP-20：现有门禁/冒烟无法证明插件能力，缺少真实组合验收

**状态：确定的验证覆盖缺口，为前述问题的共同漏检原因。**

- [alias-map](../build/alias-map.mjs#L64)查上游克隆的node模块映射，仅未登记模块失败，status:done不验证API实现、方法/子入口和运行语义；child_process/Worker ENOTSUP或占位也能报23/23。
- [composition门禁](../scripts/check-profile-composition.mjs#L25)读取规划profile和上游row集合，不组合实际APK四层/生成预设；包依赖检查只针对@dshm前缀的insert，未验证规划@deepseek-ai/dsh-*-mobile包存在。也不检查features表达式运行。
- [staging](../scripts/stage-device-layout.mjs#L495)对CJS构建失败仅打印skipped继续；上轮实际spawn EPERM仍exit0，可能生成不可运行布局。不要把“有import-map”当目标模块可执行。
- [搜索回归](../tests/regression/mobile-fs-search.test.mjs#L128)验证patch字符串及launcher包含文件名，未证明真实Agent preset工具来源；[mobile-presets测试](../tests/smoke/mobile-presets.test.mjs#L12)反而固定“只改身份/禁用项”，漏掉替换需求。
- 旧smoke/run仅检查不存在的dist bundle即exit0；contract runner尚未实现完整QuickJS契约流程。单包规格通过不代表完整插件功能。

**验收：**以实际npm和APK组合生成可执行inventory，构建缺失必须失败或列必需豁免；逐功能真实请求测试，覆盖preset mount、上传、目标授权、日志故障恢复、历史迁移、网页抓取；区分宿主Node替身、QuickJS和真机证据。

## 已明确屏蔽 / 不应误报的项目

| 能力 | 当前判断 | 后续范围 |
| --- | --- | --- |
| bash / pwsh / terminal / workflow PTC / Cordis host执行 | 10-disable与mobile预设已明确禁用；无provider为既定边界 | 若要启用另立实现任务，不能直接打开配置 |
| native open-in-app、HMR、遥测、上游内置skills | 已有明确禁用 | 不按活跃功能故障计数 |
| SQLite会话全文索引 | web配置openAt:never，未装provider不是默认启动bug | 启用first-search/eager前需SQLite/FTS provider及实际node:sqlite接线 |
| zstd会话压缩 | 当前明确compression:none；无compression provider | 导入旧zstd或启压缩另验收，不能判普通新日志全部坏 |
| 官方账户浏览器登录 | 已有专用实现 | GAP-16仅指普通外链；密钥保存不能沿用10-disable旧注释判坏 |
| credentials-local | 实际启用，0600/chmod链已有实现 | 需设备持续验证，但本轮没有独立已证实的凭证保存新缺陷 |
| jobs / subagent spawn/fork | 当前in-process实现，未发现新的确定阻断 | 并发/取消/后台生命周期仍需场景验收；不因child_process占位就判全部不可用 |
| present / deliverables | 本身主要校验文件和发布引用，未发现独立确定新故障 | 原生保存见GAP-15，Office生成见GAP-06 |

## 本轮验证记录与处理顺序建议

只读核查了npm版本、移动预设生成结果、host/Node ALS差异、Readable.toWeb缺失；四个独立调研分支核对工具、服务、UI/桥、网络/构建，并交叉审查关键证据。六项基线门禁均为0：layering OK / upstream pristine OK(20410 files) / 23 modules 0 unmapped / rows valid / composition OK(6 patches,42 rows) / links OK。这些是仓库一致性检查，不是上述功能成功证明。

建议顺序：先GAP-01/02/08（实际工具选择、授权、数据恢复），并行GAP-03/04/05（上传链三层），再GAP-07（网页抓取）；GAP-06按用户决定只做禁用与准确提示，不安排引擎恢复，随后GAP-09/10（升级与生命周期）；GAP-20同步补验收机制；P2按产品需要排期。所有条目保持未修复，本轮不更改旧issues状态或实现代码。
