# DeepSeek Harness 移动端迁移可行性研究（QuickJS / Hermes）

> 研究时间：2026-11-19　研究对象：`deepseek-ai/deepseek-harness` master（2026-11-18 提交）
> 本地副本：`dsh-mobile/dsh/`　证据与脚本：`dsh-mobile/analysis/`、`dsh-mobile/experiments/`

---

## 0. 结论速览

1. **代码已经克隆到本地**：GitHub 官方仓库 `deepseek-ai/deepseek-harness`（"Everything is a Plugin"），
   解压后 **7170 个 .ts/.tsx 文件、409 个 workspace 包、约 45 MB 源码包**。本机 git/curl 因 schannel 证书问题
   无法直连，改用 Node 的 fetch 走 OpenSSL 通道下载 codeload tar.gz 才成功（见 §1）。

2. **真正的问题不是"引擎"，而是"平台层"**。DSH 是一个 Node.js 应用：
   3,362 个源文件里有 **929 处 `node:*` 内建模块导入**，分布在 **149 个包**中；另有 **12 个包**直接依赖
   原生 N-API 模块（koffi / node-pty / sharp / libreoffice-kit / node-addon-require-builtin）。
   QuickJS 和 Hermes 只替换**语言运行时**，一点都不替换这些 API。把它们补齐才是迁移的主体工作量。

3. **QuickJS 是明显更合适的宿主引擎**。实测 quickjs-ng 0.18.0：async 生成器、`for await...of`、私有字段、
   静态块、Proxy、WeakRef、BigInt、Atomics、`import.meta`、动态 `import()`、顶层 await、RegExp lookbehind
   **全部可用**；缺的只是 `Intl`、定时器、`TextEncoder/URL/AbortController/fetch`、`structuredClone`
   这些**平台/宿主**能力——而它们本来就应该由原生层提供。

4. **Hermes 目前是"能跑但跑不动 DSH"**。官方最后一个预编译 Windows CLI 是 **v0.12.0**（v0.13.0 的 release
   资产实际仍是 0.12.0 的 DEBUG 构建）。它**不支持 async 生成器、`for await...of`、私有类字段、静态块、
   `Symbol.asyncIterator`、WeakRef/FinalizationRegistry、`import.meta`、动态 `import()`、内置 Intl**。
   其中 `Symbol.asyncIterator` 缺失是致命的：DSH 的 LLM 流式输出、工具执行、会话投影全部建立在
   AsyncIterable 上。要用 Hermes，必须先把整棵依赖树 Babel 降级到 ES2017（regenerator）+ 异步迭代器 polyfill。

5. **性能不是障碍，但也别指望便宜**。相对 Node 24（V8 JIT），实测 QuickJS 慢 **1.3–8.2 倍**，
   Hermes 0.12（DEBUG 构建，偏悲观）慢 **2.3–10.5 倍**。Agent 循环是 I/O 密集（等模型流），
   这个量级完全可以接受；但正则密集的文本处理（工具输出裁剪、diff、检索）会明显变慢。

6. **架构上是"可移植的"**。Cordis 的 capability seam 把每一个宿主能力做成了"服务定义 / 提供者 / 消费者"三角，
   换宿主 = 换 provider 而不是改消费者。把 `dsh-base` + `dsh-web-app` 的 **203 个配置行**逐行判定后：
   **174 行原样保留、23 行在移动端不挂载、只有 6 行必须换成移动 provider**（§6）。

7. **推荐路线：先用"保留 Node"的方式验证产品形态，再决定是否投入 QuickJS 原生宿主。**
   Android 侧 nodejs-mobile 可以把工作量压到"周"级；iOS 因为禁止 fork/exec + 禁止 JIT，最终必须走
   QuickJS 嵌入 + 原生 provider 这条路（§5、§8）。

---

## 1. 交付物与复现方式

| 路径 | 内容 |
| --- | --- |
| `upstream/dsh/` | DeepSeek Harness 源码克隆（`deepseek-ai/deepseek-harness` master，2026-11-18） |
| `dsh-src.tar.gz` | 下载的原始 tar.gz（45,244,378 字节） |
| `../../upstream/analysis/node-surface.md` | Node API 依赖面量化（脚本 `node-surface.cjs` 生成，勿手改） |
| `analysis/derive-mobile-profile.cjs` | 从 base/web-app 两个 patch 推导移动端行级决策 |
| `design/mobile-profile.cordis.patch.yml` | 移动端 bundle 的 patch 草案（6 处 swap + 23 处 disable） |
| `mobile-profile-decisions.md` | 203 行的逐行判定表 |
| `../../upstream/experiments/engines/` | QuickJS-ng 0.18.0 / Hermes 0.12.0 二进制、一致性测试、基准、原始输出 |
| `../../upstream/experiments/engines/bench.js` | 三引擎同源基准脚本 |
| `../../upstream/experiments/engines/feat2/` | 逐特性最小用例（每特性一文件，避免 eval 干扰） |

复现要点（本机踩过的坑）：

```powershell
# 1) git / curl 走 schannel 失败（SEC_E_NO_CREDENTIALS），用 Node fetch 下载
node fetch-src.cjs                      # -> dsh-src.tar.gz，再 tar -xzf
# 2) npm 默认 cache 在 workspace 外会被沙箱拒绝
npm --cache .npm-cache i yaml
# 3) 引擎二进制只能从 GitHub release 资产下载（api.github.com 可达，github.com 直连超时）
#    quickjs-ng/quickjs -> qjs-windows-x86_64.exe (0.18.0)
#    facebook/hermes    -> hermes-cli-windows.tar.gz (实际 0.12.0 DEBUG)
```

---

## 2. 代码库概览

### 2.1 规模

| 指标 | 数值 |
| --- | --- |
| .ts / .tsx 文件 | 7,170 |
| workspace 包（有 package.json） | 409 |
| 有 `src/` 的包 | 397 |
| 被分析的运行期源文件 | 3,362 |
| 根 `package.json` 版本 | 0.2.2-rc.5，pnpm@11.28.5 |

### 2.2 架构（决定移植难度的地方）

DSH 的一切都是 Cordis 插件：模型适配器、工具注册表、会话日志、Agent 循环本身。启动时按 **profile → bundle →
cordis.patch.yml → --patch 覆盖**的顺序把插件树组合出来。已经存在 `web` / `headless` / `sdk` /
`sdk-minimal` / `acp` 五个 profile。

关键概念是 **capability seam**（`docs/capability-seams.md`）：一个能力由"服务定义 / 服务提供者 / 消费者"
三方组成，消费者只认接口。文档原话：

> Filesystem and subprocess providers share one execution world, so pointing them at a remote sandbox moves
> Bash, PTY, and LSP with them, with no provider forks.

这带来三个对移植极其有利的事实：

1. **不需要改消费者**。`tool-fs`、`tool-bash`、`agent-loop` 都通过 `ctx.fs` / `ctx.subprocess` 取能力，
   换 provider 即可换执行世界。
2. **"移动端"可以只是一个新 profile**。不需要 fork 一份代码树，只需要一个新的 bundle + 若干 provider 包。
3. **逃生通道现成**。iOS 上没有 fork/exec 时，可以把 `ctx.subprocess` 指向**远端执行世界**（文档明确支持），
   而不是硬造一个本地 shell。

### 2.3 与移动端相关的四个"壳"

| 层 | 包 | 移动端对应物 |
| --- | --- | --- |
| 桌面壳（Electron） | `apps/desktop`（11,725 行 TS） | Capacitor / React Native / 原生 Activity |
| 桌面 host | `apps/desktop-host` | 直接在本进程启动 CLI profile |
| Web 服务 | `packages/host/webserver`（node:http/https，873 行） | 进程内 bridge（WebView ↔ harness） |
| 浏览器客户端 | `packages/client/*`（~60 个 UI 插件，React + CSS Modules） | 复用：WebView 加载同一套 dist |

---

## 3. 量化：Node 依赖面

数据来自 `../../upstream/analysis/node-surface.md`（排除了 `import type` 与注释）。

### 3.1 总览

| 指标 | 数值 |
| --- | --- |
| 运行期 `node:` 导入语句 | **929** |
| 至少导入一个内建模块的包 | **149** |
| 完全不碰 `node:` 的纯 JS 包 | **248 / 397（62%）** |
| 依赖原生 / N-API 模块的包 | **12** |
| 触及 `process.env` 的包 | 45 |
| 触及 `process.platform` 的包 | 41 |
| `process.platform`/`win32`/`darwin`/`linux` 分支点 | **284 处 / 51 个包** |

### 3.2 内建模块热度（Top）

| 模块 | 导入数 | 移动端含义 |
| --- | --- | --- |
| `path` | 227 | 纯 JS 可实现（注意 POSIX vs Windows 分隔符） |
| `crypto` | 137 | 需原生：AES-GCM、SHA-256、HKDF、randomUUID |
| `fs` / `fs/promises` | 218 | **最大工作量**：Android SAF / iOS 文件协调 |
| `os` | 46 | hostname/cpus/homedir 需平台映射 |
| `url` | 43 | 可用 WHATWG URL polyfill |
| `child_process` | 28 | **iOS 无法实现**，Android 需 JNI |
| `buffer` | 25 | 需实现（DSH 大量按字节切分） |
| `module` | 25 | `createRequire`、`builtinModules`、解析器钩子 |
| `worker_threads` | 21 | 需映射到平台线程 + 独立 JS 运行时 |
| `vm` | 14 | **PTC（run_code 工具）核心**，QuickJS 原生支持多 context |
| `timers/promises` | 13 | host 提供 |
| `http` / `https` / `net` / `tls` | 18 | 需原生 socket 或 JS 实现（TLS 走平台） |
| `sqlite` | 6 | node:sqlite 不存在 → 平台 SQLite |
| `async_hooks` | 8 | QuickJS/Hermes 都无 → 需改写为显式上下文传递 |
| `perf_hooks` | 5 | host 提供 |

### 3.3 原生模块：12 个包，但"能编译"的不多

| 包 | 原生模块 | 移动端判定 |
| --- | --- | --- |
| `dsh-fs-local` | koffi（Win32 FFI） | Windows-only 分支，移动端直接不用 |
| `dsh-sandbox-windows-acl` | koffi | 同上，丢弃 |
| `dsh-subprocess-local` | koffi + **node-pty** | Android 可用 JNI 替代；**iOS 无解** |
| `dsh-win32-process` | koffi | 丢弃 |
| `dsh-session-persistence-jsonl` | koffi（仅 `win32.ts`） | 丢弃该文件即可 |
| `dsh-session-persistence-sqlite` | koffi（仅 `win32.ts`） | 同上 |
| `dsh-host-directory-picker-native` | koffi | 换成平台 picker |
| `dsh-office-kit` | libreoffice-kit | 移动端放弃（可转远端） |
| `dsh-attachment-local` | **sharp** | 换平台图像编解码 |
| `dsh-app-boot` / `dsh-hmr` | node-addon-require-builtin | 用于绕过 ESM 限制，移动端可去掉 |

结论：**12 个里 9 个是 Windows 专属分支，天然不进入移动端构建**；真正需要新写原生代码的只有
图像编解码、SQLite、PTY（Android）三处。

### 3.4 平台分支

284 处 `process.platform` 分支里，绝大多数在 `apps/desktop`（Electron 壳）和 Windows 专属实现里。
移动端要么新增 `android`/`ios` 分支，要么在构建期把 `process.platform` 固定成 `'linux'`/`'darwin'`
并让相关 provider 走"不支持"路径。

---

## 4. 引擎实测

### 4.1 环境与方法

- 本机**没有任何 C/C++ 编译器**（cl/gcc/clang/cmake/ninja 全部缺失），也没有 Android SDK/JDK，
  因此只能使用**预编译二进制**，无法自行编译 QuickJS / Hermes，也无法上真机。
- QuickJS：`quickjs-ng/quickjs` v0.18.0 的 `qjs-windows-x86_64.exe`（原生，非 WASM）。
- Hermes：`facebook/hermes` release `hermes-cli-windows.tar.gz`，**实际版本 0.12.0，DEBUG 构建**。
  （v0.13.0 的 release 资产解压后仍是 0.12.0。）
- 方法：**每个特性一个最小 .js 文件**，避免 `eval` 与解析器限制互相污染；同一份脚本跑三引擎。

### 4.2 语言层兼容矩阵

| 特性 | Node 24 (V8) | QuickJS-ng 0.18 | Hermes 0.12 |
| --- | --- | --- | --- |
| class 声明 / 表达式 | ✅ | ✅ | ❌ `invalid statement encountered` |
| 私有字段 `#x` | ✅ | ✅ | ❌ `private properties are not supported` |
| 静态块 `static {}` | ✅ | ✅ | ❌ |
| async 函数声明 | ✅ | ✅ | ✅ |
| async 箭头函数 | ✅ | ✅ | ❌ |
| **async 生成器** | ✅ | ✅ | ❌ |
| **`for await...of`** | ✅ | ✅ | ❌ |
| **`Symbol.asyncIterator`** | ✅ | ✅ | ❌ `undefined` |
| 生成器 + `yield*` | ✅ | ✅ | ✅ |
| Proxy / Reflect | ✅ | ✅ | ✅ |
| WeakRef / FinalizationRegistry | ✅ | ✅ | ❌ |
| BigInt / Atomics | ✅ | ✅ | BigInt ✅ / Atomics ❌ |
| 顶层 await | ✅ | ✅ | ❌ |
| 动态 `import()` | ✅ | ✅（需 loader） | ❌ |
| `import.meta` | ✅ | ✅ | ❌ |
| RegExp lookbehind / \p{...} | ✅ | ✅ | ✅ |
| `structuredClone` | ✅ | ❌ | ❌ |
| `Array.prototype.toSorted/with` | ✅ | ❌ | ❌ |
| `Intl`（中文日期/数字） | ✅ | ❌ | ❌（`-Xintl` 亦无效） |
| 定时器 / AbortController / fetch | ✅ | ❌ | 部分（setTimeout ✅，queueMicrotask ❌） |

> 注：上表 Hermes 列的 `class` 失败仅见于该 CLI 构建；React Native 内置的 Hermes 由 RN 仓库自行编译，
> 版本比 0.12 新，部分特性（私有字段等）可能已支持，**必须上真机验证**。但 async 生成器 / `for await`
> 在 Hermes 上游长期缺失，这是可以确认的架构级差距。

### 4.3 平台层缺口（两个引擎都缺）

`TextEncoder/TextDecoder`（Hermes 有部分）、`URL/URLSearchParams`、`AbortController/AbortSignal.timeout`、
`EventTarget`、`crypto.getRandomValues/randomUUID/subtle`、`fetch`、`Blob/ReadableStream`、
`setTimeout/setInterval`（QuickJS CLI 无）、`structuredClone`、`Intl`、`process.*`、`Buffer`、`require`。

这些**全部是宿主必须提供的**，也正好对应 §3 的内建模块清单——换句话说，引擎选择不改变这份清单，
只改变"谁来提供"。

### 4.4 性能（同源基准，单位 ms，越小越好）

| 工作负载 | Node 24 | QuickJS 0.18 | Hermes 0.12 (DEBUG) | QJS/Node | Hermes/Node |
| --- | ---: | ---: | ---: | ---: | ---: |
| JSON.stringify 1 MB | 3.4 | 14.2 | 9.0 | 4.2× | 2.6× |
| JSON.parse 1 MB | 6.6 | 19.2 | 15.0 | 2.9× | 2.3× |
| JSON.stringify 5 MB | 16.1 | 67.7 | 44.0 | 4.2× | 2.7× |
| JSON.parse 5 MB | 25.4 | 98.3 | 80.0 | 3.9× | 3.1× |
| 字符串拼接 1 MB | 1.6 | 2.1 | 5.0 | 1.3× | 3.1× |
| 正则替换 50×200 KB | 75.7 | 617 | 798 | **8.2×** | **10.5×** |
| 纯计算循环 1e6 | 1.7 | 13.6 | 15.0 | **8.0×** | 8.8× |
| 对象分配 1e5 | 12.7 | 37.7 | 51.0 | 3.0× | 4.0× |
| Map 写入 1e5 | 11.3 | 29.8 | 50.0 | 2.6× | 4.4× |
| 字符串排序 1e5 | 25.0 | 33.8 | 200 | 1.4× | 8.0× |

解读：

- **会话日志读写**（5 MB JSON ≈ 68–98 ms）完全可以接受，尤其在移动设备上本来就伴随 I/O 等待。
- **正则/循环**慢 8–10 倍，而 DSH 在工具结果裁剪（`thresholdChars: 8192`）、diff、ripgrep 结果处理上
  大量使用正则。移动端应把这类工作下推给原生（如用平台的 `NSRegularExpression` / Java `Pattern`），
  或降低单次处理量。
- Hermes 数字来自 DEBUG 构建，Release 构建通常快 2–4 倍；上表只用来判断"数量级"。

### 4.5 引擎结论

**QuickJS 更适合做宿主**：语言特性齐全（DSH 大量使用 async 迭代器、私有字段、TLA、`vm` 多上下文），
体积小（~2 MB 二进制），C API 简单，天然支持多 Runtime/Context（正好对应 PTC 的 `node:vm` 需求）。
代价是要自己补平台层。

**Hermes 的优势是 React Native 生态**：如果移动端 UI 走 RN，Hermes 是默认引擎，与 JSI 绑定成熟；
但必须先把 DSH 及其依赖树 **Babel 降级**（async 生成器 → regenerator，`for await` → 状态机，
私有字段 → WeakMap），并注入 `Symbol.asyncIterator` polyfill。这会破坏源码可读性，也让上游同步变难。

---

## 5. 三条迁移路线

| | A. 保留 Node 运行时 | B. 换引擎 + 原生宿主层 | C. 瘦客户端 |
| --- | --- | --- | --- |
| 做法 | nodejs-mobile / Termux / Node SEA 跑现有 CLI | QuickJS 嵌入 App，自写 Node 兼容层 + 原生 provider | harness 留在服务器/桌面，手机只做 WebView 客户端 |
| 代码改动 | 极小（换 fs 路径、去掉 koffi/win32、换 sqlite） | 大（兼容层 8–15k 行 + 原生 provider） | 几乎为零 |
| Android | ✅ 成熟（nodejs-mobile 支持 Node 18/20） | ✅ | ✅ |
| iOS | ⚠️ 需静态链接 Node、无 fork/exec、JIT 受限；上架有 2.5.2 风险 | ✅ 唯一可行 | ✅ |
| 启动/内存 | Node 进程 ~40 MB 常驻 | QuickJS ~10–15 MB | 最低 |
| 工作量 | 2–4 周（Android MVP） | 3–6 人月（Android），再 +2–3 人月（iOS） | 1–2 周 |
| 主要风险 | iOS 审核、Node 版本漂移 | 平台层覆盖度、无 JIT 性能 | 不是"本地运行" |

**推荐：先 A 后 B 的混合路线。**

- **阶段 1（验证）**：用 nodejs-mobile 在 Android 上把 `dsh --profile web` 跑起来，WebView 加载同一套
  客户端 dist。这一步能在一到两周内回答"产品形态是否成立"，也能量出真实设备上的性能/内存/耗电。
- **阶段 2（收敛）**：把 6 个 provider（subprocess / sandbox / fs / sqlite / webserver / attachment）
  抽象成移动实现，同时用这份 provider 接口反向验证 Node 版行为一致。
- **阶段 3（iOS / 原生）**：把 Node 换成 QuickJS 宿主，复用阶段 2 的 provider（它们本来就只在原生侧）。
  iOS 上 shell/terminal/office/CUA 全部禁用，需要执行能力时走"远端执行世界"。

---

## 6. 移动端 profile 设计（可执行草案）

### 6.1 行级判定

`dsh-base`（101 行）+ `dsh-web-app`（126 行）去重后 **203 行**：

| 判定 | 行数 | 含义 |
| --- | ---: | --- |
| KEEP | **174** | 原样挂载（含全部客户端 UI 插件、agent 循环、会话、模型、工具注册表） |
| SWAP | **6** | 必须换成移动 provider |
| DROP | **23** | 移动端不挂载 |

完整表格见 `mobile-profile-decisions.md`，patch 草案见 `design/mobile-profile.cordis.patch.yml`。

### 6.2 必须新写的 6 个 provider

| 原行 id | 原 provider | 移动 provider | 移动实现 | 工作量 |
| --- | --- | --- | --- | --- |
| `fs-sandbox` | `dsh-fs-sandbox` | `dsh-fs-mobile` | Android SAF / iOS DocumentPicker + 应用沙盒目录；路径→URI 映射 | L |
| `subprocess` | `dsh-subprocess-local` | `dsh-subprocess-mobile` | Android：`Runtime.exec`/`libsu`；iOS：仅"不支持"或转发远端 | L |
| `sandbox` | `dsh-sandbox-local` | `dsh-sandbox-mobile` | 无 OS 沙箱原语 → 以"应用沙盒 + SAF 根"作为边界，策略层降级为声明式 | M |
| `session-query-sqlite` | `dsh-session-query-sqlite` | `dsh-session-query-mobile` | 平台 SQLite（Android `SQLiteDatabase` / iOS `sqlite3`），保持同步语义 | M |
| `webserver` | `dsh-host-webserver` | `dsh-host-mobilebridge` | 进程内消息通道，复用同一套 route/upgrade 契约 | M |
| `attachment-local` | `dsh-attachment-local` | `dsh-attachment-mobile` | 平台图像编解码替代 sharp | S–M |

（`directory-picker-auto` 也要换，但它属于 host 层，已在 DROP 里按平台 picker 处理。）

### 6.3 Node 兼容层清单（QuickJS 宿主需要）

| 层 | 需要实现 | 难度 | 备注 |
| --- | --- | --- | --- |
| 模块系统 | ESM 加载、`package.json` exports 解析、`require` 互操作、`import.meta.url` | H | 现有工具可借用（esbuild 预打包成单文件可绕过大部分） |
| 事件循环 | Promise 微任务 + timers + I/O 完成回调 | H | QuickJS 不自带；需 libuv 或自建（参考 txiki.js） |
| `fs`/`path`/`os` | 同步 + 异步 API、`Dirent`、watch | H | 与 §6.2 的 fs provider 合并实现 |
| `stream`/`buffer` | Readable/Writable/Transform、`Buffer` | H | DSH 大量按字节流处理模型输出 |
| `crypto` | SHA/AES/HKDF/randomUUID | M | 平台 API 直通 |
| `net`/`http(s)` | TCP socket、TLS、HTTP/1.1 | H | 或改为原生 HTTP 客户端 + 回调桥 |
| `worker_threads` | 线程 + 独立 Context | M | QuickJS 多 Runtime 天然支持 |
| `vm` | `Script`/`compileFunction`/context | S | QuickJS 原生能力，PTC 可直接改用 |
| `async_hooks` | AsyncLocalStorage | H | 无对应原语，需改写或退化 |
| `sqlite` | 同步 API | S | 平台 SQLite |
| `Intl` | 中文日期/数字格式 | M | 接平台 ICU，或引入 small-icu 数据 |

估算：兼容层 **8–15k 行**，原生 provider **每平台 4–8k 行**。

---

## 7. 关键阻塞与取舍

1. **iOS 没有 fork/exec**。`tool-bash`、`tool-pwsh`、`terminal_*`、Office 转换、CUA 全部失效。
   这不是"移植难度"问题，而是平台事实。可选：本地实现受限的原生工具集，或把 `ctx.subprocess`/
   `ctx.fs` 指向远端执行世界（DSH 架构原生支持）。
2. **iOS 无 JIT**。JavaScriptCore 在 App 内只能解释执行，叠加无 JIT 的 QuickJS，正则/循环类工作
   比桌面慢一个数量级。必须靠"下推原生 + 减小工作集"来补偿。
3. **沙箱语义无法等价**。桌面用 seatbelt / Windows ACL / bwrap；移动端只有"应用沙盒"这一层。
   `sandbox-policy` 的 `workspace-write / danger-full-access` 三档在移动端应重新定义为
   "可访问的 SAF 根集合"。
4. **12 个原生模块**中 9 个是 Windows 专属（koffi），天然不进移动构建；剩下 sharp / node-pty /
   libreoffice 需要替代或放弃。
5. **没有 Intl**（QuickJS）。会话标题、时间线、统计卡片都用本地化格式，需要接平台 ICU 或自带数据。
6. **插件市场不可用**。`plugin-manager` 用 pnpm 安装插件，移动端没有包管理器；
   移动端应改为"内置 bundle + 签名插件包"。
7. **包体积**。本机 app.asar 里的 `@deepseek-ai/*` 运行期依赖约 200 MB（含未压缩的第三方）。
   移动端必须做 tree-shaking / 按 profile 裁剪，目标 < 40 MB。

---

## 8. 分阶段实施建议

| 阶段 | 目标 | 关键交付 | 预估 |
| --- | --- | --- | --- |
| 0. 可行性验证 | Android 上跑通 web profile | nodejs-mobile 宿主 + WebView 客户端 + 裁剪后的 bundle | 2 周 |
| 1. provider 抽象 | 6 个 provider 的接口与 Node 实现对齐 | 移动 provider 骨架 + 契约测试 | 3 周 |
| 2. Android 原生实现 | SAF/fs、subprocess、sqlite、bridge、图像 | 可用的 Android MVP（无 shell/office） | 6–8 周 |
| 3. QuickJS 宿主替换 | Node 兼容层 + 事件循环 + 模块加载 | 单进程嵌入版，内存 < 50 MB | 8–12 周 |
| 4. iOS | QuickJS + 原生 provider + 远端执行 | TestFlight 版 | 8–12 周 |

总计：Android 原生 MVP 约 **3–4 人月**；iOS 再加 **2–3 人月**；若只做"保留 Node"的 Android 验证版，
**2–4 周**即可。

> **2026-11-19 修订**：nodejs-mobile 方案经实测确认不可行（为追新 JS 特性需大量 patch，且与上游同步冲突），
> 因此下限从"保留 Node"改为"换引擎 + 兼容层"。按移动端闭包实测（**249 个包 / 1,961 个文件 /
> 23 个 node 模块 / 134 个运行期 API**），补齐 Node API 的完整估算为
> **≈ 13,800 行 JS，5–6 人月（Android+iOS）**；裁剪版（仅 Android）≈ 3 人月。
> 详细逐模块估算、API 验收清单、以及"DSH 源码零 patch + 构建期别名 + canary 契约测试"的上游同步方案，
> 见 [porting-estimate.md](porting-estimate.md)。

---

## 9. 证据索引

- `../../upstream/analysis/node-surface.md` — 929 处 builtin 导入、149 个包、248 个纯 JS 包、12 个原生包、284 处平台分支
- `../../upstream/experiments/engines/results/*.txt` — 三引擎一致性原始输出
- `../../upstream/experiments/engines/feat2/*.out` — 逐特性最小用例结果（本报告 §4.2 的数据源）
- `../../upstream/experiments/engines/b-*.txt` — 三引擎基准原始输出（§4.4）
- `../../upstream/experiments/engines/v-*.txt`、`h2.txt` — 引擎版本与编译选项
- `../../upstream/dsh/docs/architecture.md`、`dsh/docs/capability-seams.md` — 架构与 seam 定义
- `dsh/packages/bundle/base/cordis.patch.yml`、`.../web-app/cordis.patch.yml` — 203 行的来源
