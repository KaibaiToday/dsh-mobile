---
task: 逐层调查 DSH 启动失败点（先查清事实再修）
date: 2026-11-20
status: partial
scope: runtime, providers, smoke
---

## 目标

用户要求"仔细测试和调查清楚后再修复"。本轮不做猜测性修复，把每个失败点读到源码级证据。

## 做了什么

### 先纠正我自己的一个错误结论

上一轮怀疑 `readFileSync` 返回垃圾字节（55 字节 vs 我算的 39）。
**实测内容是 55 字节，我算错了。** `readFileSync` 从头到尾都正确：`len 55`、以 `{` 开头、`JSON.parse: OK`。

教训：**先验证自己的假设，再怀疑代码**。这个误判让我多花两轮去"修"没坏的东西。
（期间顺带修掉的 C 真 bug 仍然有效：fstat 未检查、buffer 所有权、mkdirSync 的 mode 转换。）

### 逐层定位（每层都有源码证据）

| # | 失败点 | 证据 | 处理 |
| --- | --- | --- | --- |
| 1 | `tjs.mkdir` 不存在 | 设备探测 API 面 | 真名是 `makeDir` |
| 2 | `node:fs` 无 provider | — | 同图打包，已修 |
| 3 | `ENOENT` 父目录 | — | 预建 `profiles/` |
| 4 | `EACCES` `d---------` | `JS_ToInt32` 转对象得 0 | 修 mkdirSync 的 mode |
| 5 | `JSON parse pos 10` | **误判** | 实际已通过 |
| 6 | `realpathSync.native` 缺失 | `dsh-app.mjs:12066` | 补 `.native` 别名 |
| 7 | `readPackageManifest` ENOENT | `createRequire().resolve.paths` 是桩 | 实现真实解析 + 落地 node_modules 布局 |
| 8 | `process.cwd()` 不是函数 | `dsh-app.mjs:43784` | 改为函数 |
| 9 | `includes` of undefined | `process.platform` 为 `android`（不在 Node 名单） | 映射为 `linux` |
| 10 | 同一处 `includes` | **`process.execArgv` 缺失**（`dsh-app.mjs:8146`） | 补 `execArgv`/`versions`/`title` |
| 11 | `node-addon-require-builtin` | `dsh-app.mjs:12669` `installRuntimeInterception` | **当前阻塞点** |

### 三个关键架构发现

1. **`INSTALL_ANCHOR = fileURLToPath(new URL("../package.json", import.meta.url))`**
   DSH 用它自己模块的 URL 定位安装根。所以 `node_modules` 布局必须落在这条路径上：
   `dsh-app.mjs` 在 `/data/local/tmp/dshm/` → 锚点是 `/data/local/tmp/package.json`。
   不改任何代码，把目录放对即可（已验证生效）。
2. **ESM import 会被提升**。启动器若用静态 import，DSH 模块体会在任何 shim 之前求值。
   必须用**动态 import**。
3. **`process.platform` 必须报 `linux`**。DSH 用 `NODE_PLATFORMS` 校验，`android` 不在其中；
   Android 在系统调用层就是 Linux，这个映射是正确的而不是权宜。

## 验证

```
# 设备端同步 fs（13 个函数，含 tjsSync 扩展面）
tjsSync keys: accessSync,chmodSync,copyFileSync,makeDirSync,mkdirSync,readDirSync,
              readFileSync,realPathSync,renameSync,rmdirSync,statSync,unlinkSync,writeFileSync
readFileSync: 55 bytes, JSON.parse OK

# 启动链路（每步都是真实推进）
runProfile → composeProfile → createRuntimeResolution → collectInstallationScopePackages
  → loadProfileDirectory → PluginPackages → installRuntimeInterception  ← 当前
```

## 当前阻塞点

```js
// dsh-app.mjs:12669
function internalModules() { return require('node-addon-require-builtin') }
// dsh-app.mjs:12723
installRuntimeInterception(...)   // 让 Cordis 能热替换插件模块
```

这是 DSH 的**插件热加载**机制：通过 Node 内部 ESM loader 拿到模块表，以便运行期替换插件。
QuickJS 既没有 Node 的内部模块系统，也没有这个 native addon。

## 三条路线（需要决策）

| 路线 | 做法 | 代价 |
| --- | --- | --- |
| **R1 空实现** | 让 `require('node-addon-require-builtin')` 返回 `{ requireBuiltin: () => undefined }`，使拦截逻辑走"拿不到内部 loader"的降级分支（第 8160 行本来就有 `if (!raw) return`） | 最小改动；热加载失效，一次性启动不受影响 |
| R2 屏蔽热加载 | profile patch 里关掉相关行 | 需确认能否跳过 |
| R3 改 DSH | — | 违反零 patch |

我倾向 **R1**：源码在拿不到内部 loader 时本就 `return`，说明"没有该能力"是被支持的路径；
我们要做的只是让 `require` 不抛异常。

## 遗留

1. R1 尚未实施（本轮按用户要求只做调查）。
2. `tjsSync` 退出时段错误（引用计数）未修。
3. zstd / sqlite provider 未接。