---
task: dsh-runs-on-android
date: 2026-11-20
status: done
---

# DSH 在 Android/txiki 上真正启动

## 目标

让 DeepSeek Harness 的 headless profile 在 Android 上的 txiki.js（QuickJS-ng）里完成
`boot()`：profile 组成、插件导入、服务注入都跑通，而不是停在"模块找不到"或"插件未激活"。

## 做了什么

一路从"102 个条目里 101 个被预检禁用"推进到启动成功，期间修掉的都是**真实语义缺口**，
没有放宽任何上游校验：

1. **跨图能力共享**。app bundle 与 runtime import 的 Node 垫片是两套 module record，
   `globalThis` 又各自独立，于是 `setFileSystemProvider()` 装不进插件看到的那份。
   最终把能力存到引擎自己的 `tjsSync` 对象（`@dshm/shared-capabilities`，两侧都 external），
   这是两个 realm 都能观察到的那一个对象。
2. **`Function.prototype.toString` 原生函数格式**。QuickJS 输出多行
   `"function Object() {\n    [native code]\n}"`，而 DSH 的 plain-object 判定要求 Node 单行格式，
   导致**所有** `defineTool` 的 `parameters` 被判非法、工具注册失败、required 插件不激活。
   在 `runtime-txiki` 里归一化（幂等，重复安装会嵌套导致栈溢出）。
3. **`Intl.Segmenter`**。QuickJS 不带 ICU，上游在模块顶层就 new 了一个；
   提供 grapheme 粒度的最小实现，格式化 API 仍然缺席（需要真实 locale 数据的调用应显式失败）。
4. **`node:process` 映射与 `process.stdin.isTTY`**。Commander 依据它决定"缺任务是否算错误"。
5. **host API 补口**：`util.stripVTControlCharacters`、`util.TextDecoder/TextEncoder`、
   `util.isPromise`、`events.EventEmitter`、`fs.open/closeSync/writeSync/readSync/createReadStream`、
   `fs.Stats`、新增 `node:string_decoder`（真实现，不是 stub）。
6. **staging 的模块解析**：
   - 按 `exports` 生成精确子路径键（txiki 的 import map 不做前缀替换）；
   - 展开 `./providers/*` 这类通配导出；
   - 统一 ESM 优先（`jsbi`、`@opentelemetry/api-logs`），CJS-only 包用 esbuild 预打包 +
     具名导出生成（`semver`）；
   - 对"已复制但没映射"的包做兜底映射。
7. **`createRequire` 支持相对 JSON**，并把 `require.resolve`/`paths` 做到 Node 语义。

## 验证

```text
$ node scripts/check-layering.mjs            → layering OK
$ node scripts/verify-upstream-pristine.mjs  → upstream pristine OK
$ node build/alias-map.mjs                   → 23 modules used, 0 unmapped
$ node build/build-packages.mjs              → built 28 host package(s), exit 0
$ node build/bundle-dsh.mjs                  → implemented 30 / missing 0, exit 0
$ ./tjs run boot-android.mjs                 (Android x86_64 模拟器)
  import-map entries: 4172
  root context: true
  profile: headless bundles=["@deepseek-ai/dsh-base","@deepseek-ai/dsh-headless"]
  entries=102 imported=78 disabled=9
  RESULT PASS
```

`imported=78 / 102` 中剩余的失败集中在尚未适配的可选能力（`ws` 与 `rrule` 等 CJS 包的
default 互操作、`node:vm`、`node:tty`、OTel 的 `.d.ts` 同名子路径），不影响 headless 启动。

## 遗留

- `node:vm`（`workflow-ptc`）、`node:tty`（`plugin-manager`）仍是 manifest 里的 todo。
- CJS-only 包的 default 互操作：`ws/lib/stream.js`、`rrule`、`turndown`、`jsbi` 之外还有几处，
  需要通用方案而不是逐个手写 wrapper。
- `@opentelemetry/api-logs/build/esm/types/LogRecord` 这类**无扩展名**子路径解析需要额外规则。
- `dsh-subprocess-local` 在 `output.js` 有 `not a function`，需要真机能力表里补 subprocess 语义。
- 真机 arm64 未验证；本轮只在 x86_64 模拟器上跑通。
