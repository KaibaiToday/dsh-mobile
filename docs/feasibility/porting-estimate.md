# 补齐 Node API 的工作量估算（面向 QuickJS 宿主）

> 前提：你已经否掉了 nodejs-mobile（为追新 JS 特性要大量 patch，且与上游同步冲突）。
> 本文只回答一个问题：**如果宿主换成 QuickJS，把 DSH 需要的 Node API 补齐要多少人月**。
> 所有数字都从代码实测出发，不是拍脑袋。

---

## 1. 先划清范围：只有 134 个 API 需要实现

全仓库 929 处 `node:` 导入看起来很吓人，但**移动端 profile 的依赖闭包**要小得多。

用 `analysis/derive-mobile-profile.cjs` 得到的 174 个 KEEP + 6 个 SWAP 行作为根，沿 workspace 依赖做传递闭包：

| 指标 | 全仓库 | **移动端闭包** | 占比 |
| --- | ---: | ---: | ---: |
| workspace 包 | 397 | **249** | 63% |
| 源文件 | 3,362 | **1,961** | 58% |
| 用到的 `node:` 模块 | 31 | **23** | 74% |
| 运行期 API 名（去重） | — | **134** | — |

也就是说：**要写的不是"一个 Node"，而是 134 个函数/类，分布在 23 个模块里。**
（脚本：`analysis/_api-surface.json`，逐模块 API 清单在 §4。）

---

## 2. 关键决策：不要从裸 QuickJS 起手

裸 QuickJS 什么都不给：没有事件循环、没有定时器、没有文件系统、没有 socket。
从零补这些等于重写一个 Node，估算会膨胀到 **20k 行 JS + 每平台 4k 行原生**。

**建议直接站在 txiki.js 上**（QuickJS-ng + libuv，官方 README 已确认提供）：

- `fetch` / `WebSocket` / `setTimeout` / `Crypto` / Web Workers / Console
- TCP、UDP、Unix socket，**HTTP server（含 WebSocket）**
- 文件 I/O、子进程、信号
- `tjs:sqlite`、`tjs:ffi`、`tjs:path`、`tjs:hashing`

这意味着下面这些**直接归零**：

| 原本要自己写 | 裸 QuickJS | txiki.js 基座 |
| --- | ---: | ---: |
| 事件循环 / 定时器 | 1,500 | 0 |
| Web 平台全局（fetch/URL/Abort/TextEncoder/Blob/streams） | 2,200 | 0（少量适配） |
| net / TLS / HTTP server | 2,000 | 0（适配 Node 形状约 300） |
| sqlite | 300 | 0 |
| 子进程（Android） | 400 | 0（适配约 200） |

代价：txiki.js 目前官方支持 Linux/macOS/Windows，**Android/iOS 需要自己交叉编译**（约 1–2 周，
libuv + QuickJS 都是可移植的，但 iOS 要处理无 fork、无 JIT 的构建选项）。

---

## 3. 逐模块估算（txiki.js 基座之上）

| # | 模块 | 需要的 API 数 | 估算 LOC | 难度 | 说明 |
| --- | --- | ---: | ---: | --- | --- |
| 1 | `stream` | 5 | 1,800 | 高 | Readable/Writable/Duplex/PassThrough/pipeline/promises。DSH 的模型流、进程输出、文件读取全靠它，语义必须准（背压、`highWaterMark`、`destroy` 传播） |
| 2 | `buffer` | 2 | 1,400 | 高 | `Buffer` 基于 Uint8Array 的全套编解码 + `constants`；DSH 大量按字节切分模型输出 |
| 3 | `fs` + `fs/promises` | 48 | 1,700 | 中高 | 49 个函数，但都是"薄封装 + Node 错误码（`ENOENT`/`EACCES`）对齐"。真正难的是 `watchFile`/`unwatchFile`/`globSync`/`opendir`/`FileHandle` |
| 4 | `module` | 5 | 900 | 高 | `createRequire`、`registerHooks`、`syncBuiltinESMExports`、`isBuiltin`、**`stripTypeScriptTypes`**（后者需要内置 TS 剥离器，可用 swc/amaro 的 WASM，或限制"插件必须预编译"） |
| 5 | `util` | 7 | 700 | 中 | `inspect`（格式化输出，工具结果展示依赖它）、`promisify`、`isDeepStrictEqual`、`parseEnv`、`getSystemErrorName` |
| 6 | `async_hooks` | 1 | 700 | **高** | `AsyncLocalStorage`。QuickJS 没有 async context 原语，要么在 Promise 钩子上做手动传播，要么接受语义降级（丢失跨 await 的 trace 上下文） |
| 7 | `worker_threads` | 5 | 700 | 中高 | `Worker` + `workerData`/`parentPort`/`getEnvironmentData`。QuickJS 多 Runtime 天然支持，但要接 libuv 线程池与消息通道 |
| 8 | `crypto` | 5 | 500 | 中 | `createHash`/`createHmac`/`randomBytes`/`randomUUID`/`timingSafeEqual`，底层用 `tjs:hashing` 或平台 API |
| 9 | `vm` | 5 | 500 | 中 | `Script`/`createContext`/`runInContext`/`compileFunction`。**QuickJS 的多 Context 正好对应**，比 V8 更自然；PTC（`run_code` 工具）靠它 |
| 10 | `zlib` | 7 | 400 | 中 | `gzipSync` + **zstd** 全套（会话日志压缩用 zstd）。平台无 zstd 时需内置 C 库 |
| 11 | `path` | 14 | 400 | 低 | posix + win32 双实现；移动端只走 posix 分支，但 `win32` 属性必须存在（有代码引用） |
| 12 | `os` | 12 | 200 | 低 | 全部映射到平台 API；`devNull`、`availableParallelism` 注意语义 |
| 13 | `events` | 2 | 250 | 低 | `once`、`addAbortListener` |
| 14 | `child_process` | 4 | 400 | 中 | Android：`spawn`/`execFile` 走 `Runtime.exec`；**iOS：直接抛 `ENOTSUP`**（此时 subprocess provider 应指向远端执行世界） |
| 15 | `url` | 2 | 300 | 低 | `fileURLToPath`/`pathToFileURL`（其余 URL 由 txiki 的 Web API 提供） |
| 16 | `timers/promises` | 2 | 80 | 低 | `setTimeout`、`scheduler` |
| 17 | `net` | 2 | 200 | 低 | `isIP` + `Socket` 适配 txiki socket |
| 18 | `http`/`https` | 3 | 400 | 低 | 移动端 webserver 换成进程内 bridge 后，这里只剩 `validateHeaderValue` 与形状适配 |
| 19 | `perf_hooks` | 1 | 60 | 低 | `performance` |
| 20 | `util/types` | 1 | 40 | 低 | `isPromise` |
| 21 | `repl` | 1 | 0 | — | 移动端不需要，构建期剔除 |
| — | process / console / AbortController / TextEncoder / Blob / Web Streams | — | 700 | 中 | 全局对象垫片 |
| — | Intl（中文日期/数字） | — | 300 | 中 | 或接平台 ICU；不接则退化为 ISO 字符串 |
| — | ESM 加载器 + 别名 + 打包胶水 | — | 1,200 | 中 | 见 §5 |
| | **合计** | **134** | **≈ 13,800** | | |

> 说明：LOC 是"能跑 + 有错误码语义 + 有单测"的规模，不是最小可行。
> 砍掉 `async_hooks` 精确语义、`worker_threads`（改同进程）、`repl`、`http server`，
> 可降到 **≈ 10,500 行**。

---

## 4. 模块 API 清单（实测，可直接当验收清单）

```
fs (25)          accessSync chmodSync closeSync constants createReadStream existsSync globSync
                 lstatSync mkdirSync mkdtempSync openSync readFileSync readSync readdirSync
                 readlinkSync realpathSync renameSync rmSync rmdirSync statSync unlinkSync
                 unwatchFile watchFile writeFileSync writeSync
fs/promises(23)  access chmod copyFile cp link lstat mkdir mkdtemp open opendir readFile
                 readdir readlink realpath rename rm rmdir stat symlink truncate unlink utimes writeFile
path (14)        basename delimiter dirname extname isAbsolute join normalize parse posix
                 relative resolve sep toNamespacedPath win32
os (12)          arch availableParallelism constants cpus devNull homedir hostname platform
                 release tmpdir totalmem userInfo
util (7)         getSystemErrorMessage getSystemErrorName inspect isDeepStrictEqual parseEnv
                 promisify types
zlib (7)         constants createZstdCompress createZstdDecompress gzipSync zstdCompress
                 zstdDecompress zstdDecompressSync
worker_threads(5) Worker getEnvironmentData parentPort setEnvironmentData workerData
crypto (5)       createHash createHmac randomBytes randomUUID timingSafeEqual
stream (5)       PassThrough Readable Writable pipeline promises
vm (5)           Script compileFunction constants createContext runInContext
module (5)       createRequire isBuiltin registerHooks stripTypeScriptTypes syncBuiltinESMExports
child_process(4) execFile execFileSync spawn spawnSync
url (2)          fileURLToPath pathToFileURL
timers/promises(2) scheduler setTimeout
events (2)       addAbortListener once
buffer (2)       Buffer constants
net (2)          Socket isIP
http (2)         createServer validateHeaderValue
https (1)        createServer
perf_hooks (1)   performance
async_hooks (1)  AsyncLocalStorage
util/types (1)   isPromise
repl (1)         start          <- 建议剔除
```

---

## 5. 上游同步：靠"零源码 patch"而不是"少 patch"

你的顾虑是对的：**只要改 DSH 源码，同步上游就是持续成本**。所以架构上必须做到
"DSH 源码一行不改"，把差异全部放在**它本来就允许扩展的地方**。

### 5.1 三层隔离

| 层 | 内容 | 与上游的关系 |
| --- | --- | --- |
| 依赖层 | `@deepseek-ai/dsh` 及其 `dsh-*` 包，**按 npm 版本锁定**，不 vendor、不 fork | `npm install` 即可升级 |
| 配置层 | 一个新的 `mobile` profile + bundle 的 `cordis.patch.yml`（纯 YAML） | 上游新增/改名插件时，patch 里按 id 覆盖，冲突可枚举 |
| 代码层 | 独立包：`@you/dsh-mobile-host`（Node 兼容层）、`@you/dsh-{fs,subprocess,sandbox,sqlite,bridge,attachment}-mobile`（6 个 provider） | 实现 DSH 已定义的接口，不 import 上游内部实现 |

### 5.2 构建期别名，而不是源码改写

```js
// build/bundle.mjs —— 唯一的"胶水"，不进 DSH 源码
await esbuild.build({
  entryPoints: ['virtual:dsh-mobile-entry'],
  bundle: true,
  format: 'esm',
  alias: {
    'node:fs': '@you/dsh-mobile-host/fs',
    'node:fs/promises': '@you/dsh-mobile-host/fs-promises',
    'node:stream': '@you/dsh-mobile-host/stream',
    // ... 23 个模块全部映射
  },
  external: ['*.node'],       // 原生 addon 直接失败，暴露而不是静默
  outfile: 'dist/dsh-mobile.js',
})
```

DSH 的 `import { readFile } from 'node:fs/promises'` 原样保留，由 bundler 改指向。
**升级上游 = 换版本号 + 重跑打包 + 跑契约测试。**

### 5.3 用 DSH 自己的插件机制做"补丁"

如果某处确实需要改行为（例如工具集裁剪、prompt 调整），用 Cordis 插件在外部挂载：

```yaml
# 你的 profile patch，而不是 fork 的源码
- id: tool-bash
  disabled: true
- insert:
    - id: my-tool-set
      name: '@you/dsh-tool-mobile'
```

事件（`tools/pre-execute`、`agent/pre-step`）与 waterfall 也是公开扩展点，
比改源码稳定得多。

### 5.4 契约测试 + canary

- **契约测试**：把移动端闭包里的 249 个包，用 DSH 自带的 vitest 套件在 **Node** 和 **QuickJS 宿主**
  上各跑一遍，diff 行为。这是"兼容层是否真的兼容"的唯一可信指标。
- **canary**：每天拉 `@deepseek-ai/dsh@next`，跑契约测试 + 冒烟（起 session、跑一次模型调用、
  写一次会话日志）。上游 breaking change 会在 24 小时内暴露，而不是在发版前。

---

## 6. 总工作量

| 工作包 | LOC | 人月（含测试） |
| --- | ---: | ---: |
| A. txiki.js 交叉编译到 Android/iOS（含 iOS 无 JIT/无 fork 选项） | — | 0.5–1.0 |
| B. Node 兼容层（23 模块 / 134 API） | ≈ 13,800 | 2.5–3.0 |
| C. 6 个移动 provider 插件包 | ≈ 3,000 | 0.8 |
| D. 原生桥（Kotlin + Swift：SAF、图像、subprocess、WebView 通道） | 1.5–2k × 2 | 1.2 |
| E. 构建/打包/契约测试/canary 流水线 | ≈ 1,500 | 1.0 |
| **合计** | **≈ 18k** | **5–6 人月**（Android+iOS） |

裁剪版（只 Android、砍 async_hooks 精确语义/worker_threads/repl/http server）：
**≈ 3 人月**。

对照一下你已否掉的 nodejs-mobile 路线：它的成本不在"写代码"，而在**每次上游升级都要重新 rebase 一堆
V8/JS 新特性 patch**，且无法预测。上面这套的成本是**一次性 + 可预测的维护**（换版本号 + canary），
这才是它能替代前者的原因。

---

## 7. 风险（按严重度）

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| `AsyncLocalStorage` 语义无法完全等价 | 工具调用追踪/遥测上下文丢失 | 限制在 trace 场景；或改显式传参（需上游支持，届时用插件拦截） |
| `stream` 背压语义细节 | 大文件/大模型输出时内存暴涨或卡死 | 用 Node 的 stream 测试套件做契约测试 |
| `stripTypeScriptTypes` | 动态加载用户插件需要 TS 剥离 | 移动端禁止运行时加载 TS 插件；插件预编译 |
| iOS 无 JIT | 正则/循环慢 8–10 倍 | 热点下推原生；减小工作集 |
| txiki.js 无移动端官方支持 | 交叉编译可能踩坑 | 先做 Android PoC 验证 libuv + QuickJS 在 NDK 下的构建 |
| 上游新增 `node:` 模块 | 兼容层出现新缺口 | canary 契约测试会在 24h 内报出来 |

---

## 8. 建议的下一步（2 周可验证）

1. **第 1–3 天**：把 txiki.js 交叉编译到 Android（NDK），跑通 `fetch` + `fs` + `sqlite`。
   这一步失败则整个方案作废，必须最先做。
2. **第 4–7 天**：写 `buffer` + `stream` + `path` + `os` + `events` 五个模块，跑 DSH 的
   `dsh-util-*` / `dsh-session-format` 单测。
3. **第 8–14 天**：`fs`/`fs/promises` + `crypto` + `module`，尝试在 QuickJS 上启动
   `agent-loop`（不接模型，用假 adapter），跑通"读文件 → 生成事件 → 写会话日志"。
   **这条链路通了，剩下就是体力活。**
