---
task: S2 调研 + 验证——用现成算法替代重写 Node loader
date: 2026-11-20
status: done
scope: research, runtime
---

## 目标

用户选 S2（在 QuickJS 里实现 Node loader 等价物），并要求"先找可行开源方案，再自己做"。

## 做了什么

### 1. 先读清需求，再去找方案

从 `dsh-app.mjs:12731` 的消费者反推出真实需求（不是猜的）：

```js
const { esm, esmDefaultResolve, esmConditions, cjs, cjsConditions, modern } = internalModules()
const router = new ResolutionRouter(resolution, (directory) => cjs._nodeModulePaths(directory))
```

DSH 要的**不是整个 Node**，而是：可按 `(specifier, parentURL)` 解析的同步解析器 +
`_nodeModulePaths` 候选链 + 条件表 + 可替换的 `resolveSync` 钩子。

### 2. 排除的方案

| 方案 | 为什么不行 |
| --- | --- |
| `bare-node-runtime` | 只补全局与内建模块，不含加载器 |
| `bare-module`（整包） | 依赖树含 5 个原生 addon（`bare-path`/`bare-url`/`bare-module-lexer`/`bare-type-stripper`/`binding.c`） |
| quickjs-ng / txiki 模块系统 | 只有 ESM，无 CJS、无 `package.json` 条件解析 |

### 3. 选定方案：`bare-module-resolve`

纯 JS，唯一依赖 `bare-semver`（也纯 JS、无依赖）。README 原文：

> the resolution algorithm, which has been adapted from the Node.js resolution
> algorithms for CommonJS and ES modules.

它的设计恰好匹配我们的处境：把"读 package.json"和"探测文件存在"交给调用方，
文件系统由我们的 provider 提供。

### 4. 自己做：vendored + 打通

```
vendor/bare-module-resolve/   index.js (900 行) + lib/errors.js   → 22.8 KB
vendor/bare-semver/            index.js + lib/{constants,errors,version,range,comparator}.js
```

全部通过 web_fetch 取回，无 npm 依赖；esbuild 用 alias 接入构建。

## 验证

```
$ node probe-resolve.bundle.cjs        # 打包后运行，纯 JS 解析
@deepseek-ai/dsh-base              .\node_modules\@deepseek-ai\dsh-base\lib\index.js
@deepseek-ai/cordis-plugin-timer   .\node_modules\@deepseek-ai\cordis-plugin-timer\lib\index.js
./package.json                     .\node_modules\@deepseek-ai\dsh-headless\package.json
```

**正确解析了裸包名（含 `exports` 字段）、相对路径，且未使用任何 Node 内部 API。**

### 踩到的坑：生成器协议

这个包不是普通迭代器。`resolve.module()` 的每次 yield 都期待一个回答：
- `{ package: URL }` → 消费者给回**解析后的 manifest** 或 `null`；
- `{ resolution: URL }` → 消费者自己判断存在性，存在就直接返回该 URL。

我前两次都按错的方式驱动（一次把 `url` 当字段名、一次试图 `yield` 回生成器），
产出 `undefined` 或状态码。第三次读源码才对。

## 结论

S2 的工作量从"重写 Node loader"降级为"接进一个现成算法"：

| 子任务 | 原估 | 现估 |
| --- | --- | --- |
| 解析算法 | 数千行 | **0**（vendored 22.8 KB） |
| 转 ESM / 打包 | — | 已解决（esbuild 处理 CJS + alias） |
| 构造 `internalModules()` 形状 | 未知 | **下一步** |

## 遗留

1. 还没构造 `{ esm, esmDefaultResolve, esmConditions, cjs, cjsConditions, modern }`。
   需要再读 `ResolutionRouter` 的用法，确认这些成员各自的调用契约。
2. `cjs._nodeModulePaths` 需自己实现（纯路径运算，简单）。
3. `tjsSync` 退出时段错误、zstd/sqlite provider 仍待办。