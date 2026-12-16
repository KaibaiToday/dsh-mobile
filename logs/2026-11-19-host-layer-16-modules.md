---
task: 补齐 host 兼容层到 16 个模块，并在 Android 上全量验证
date: 2026-11-19
status: partial
scope: host, tests, build
---

## 目标

把兼容层做到"足够跑起 DSH"的量级：先按依赖顺序补模块（buffer → stream → fs → crypto →
url / zlib / module / async_hooks / perf），再验证它们不只在桌面上对，在 Android 上也对。

## 做了什么

新增 10 个 host 模块（累计 16 个）：

| 模块 | 要点 |
| --- | --- |
| `node:buffer` | Buffer 是 Uint8Array 子类；8 种编码；全部数值读写与 swap |
| `node:stream` | Readable（含 `Readable.from` async iterable）、Writable、Duplex、Transform、PassThrough、pipeline、finished，真实背压 |
| `node:fs` + `fs/promises` | 可注入 provider（异步必需、同步可选）；Node 错误码、递归 mkdir/rm |
| `node:crypto` | 纯 JS SHA-256/HMAC（内容寻址必须真），随机数走注入熵源 |
| `node:url` | `fileURLToPath` / `pathToFileURL` |
| `node:zlib` | 适配器（gzip/zstd 交给平台），sync 面显式拒绝 |
| `node:module` | `isBuiltin` / `createRequire`（带错误码） |
| `node:async_hooks` | AsyncLocalStorage（能力边界见下） |
| `node:perf_hooks` | performance、mark/measure、可注入单调时钟 |

- `build/build-packages.mjs` 增加 host 包之间的别名解析（`@dshm/host-*` → 源码）。
- Android 端：`build/bundle-spec.mjs` + `scripts/run-android-specs.mjs` 覆盖到 15 个 spec。

## 验证

```
$ node scripts/run-engine-tests.mjs
RESULT PASS (node + quickjs)          # 16 个套件，两个引擎逐条一致

coverage: 16/23 modules implemented (16 done, 0 wip, 7 todo)

$ node scripts/run-android-specs.mjs
spec              checks  fail  verdict
async-hooks.mjs        8     0  PASS      module.mjs      6     0  PASS
buffer.mjs            22     0  PASS      os.mjs         19     0  PASS
crypto.mjs            10     0  PASS      path.mjs      503     0  PASS
events.mjs            10     0  PASS      perf.mjs        5     0  PASS
fs.mjs                17     0  PASS      stream.mjs     13     0  PASS
globals.mjs           12     0  PASS      timers.mjs      9     0  PASS
url.mjs                9     0  PASS      util.mjs       16     0  PASS
zlib.mjs               7     0  PASS
RESULT PASS (android x86_64)          # 666 checks, 0 failures
```

差分测试抓到的真实语义差异（都是"看起来对、实际不对"的那类）：

1. **`Buffer` 的 ascii 编码不掩码、解码才掩码**。Node 里 `from('héllo','ascii')` 得到 `68e9…`，
   而我按"7 位掩码"实现成了 `68e9` → `6869`。解码方向确实要 `& 0x7f`，两个方向不对称。
2. **`Buffer.concat` 的 totalLength 会截断**，我的夹具一开始漏了这个字段，测试等于没测。
3. **`Readable.from` 默认 `objectMode: true`**，否则字符串会被编码成字节，`for await` 拿到的就不是字符串。
4. **`on('data')` 要隐式 resume**，且 **Transform 写完要关闭可读端**，否则 PassThrough 永远不触发 `end`。
5. **`push()` 到 highWaterMark 时返回 false**（我第一版断言写反了，测试比实现更容易错）。
6. **缺少 provider 的错误不能被归一化**：`fileSystem()` 抛的错没有 `code`，被 `normalizeError` 改写成 EINVAL，
   调用方就看不到"你忘了装 provider"。给它一个 `ERR_FS_NO_PROVIDER` 才透传。

## 遗留

**离"真正跑起 DSH"还差两件事**，一件是代码，一件是接线：

1. **7 个模块未实现**：`worker_threads`（app-boot 用到）、`vm`（PTC 工具用）、
   `child_process`/`net`/`http`/`https`（移动端由 bridge 或远端执行世界替代）、`repl`（可丢）。
2. **没有真正的启动链路**：provider（fs-mobile 等）仍是骨架，profile 还没在设备上拉起过，
   `dist-android` 目前只跑单测，不是跑 agent loop。

另外两个已知能力缺口，**已写进代码注释和测试**，不是隐藏问题：

- `AsyncLocalStorage` 只在同步作用域内可见；`await` 之后取不到 store（QuickJS 没有 async context 钩子）。
  有一项测试专门断言这个限制，防止它变成"有时能用"。
- `node:zlib` 的 sync 面不可用（bridge 是异步的），调用会抛 `ERR_ZLIB_NO_SYNC`。