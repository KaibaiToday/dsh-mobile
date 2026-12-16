---
task: S2 实施——用 vendored 算法构造 Node loader 等价物，DSH 首次启动成功
date: 2026-11-20
status: partial
scope: runtime, providers, smoke
---

## 目标

用户选 S2 并要求"优先找现成方案"。上一轮已选定 `bare-module-resolve`（纯 JS，Node 解析算法）。
本轮把它包装成 DSH 期望的 Node 内部 loader 形状，让 `runProfile` 真正跑完。

## 做了什么

### 1. 写出适配层

`packages/host/core-module/src/node-loader.ts`：把 vendored 算法包装成 `internalModules()` 期望的
`{ esm, esmDefaultResolve, esmConditions, cjs, cjsConditions, modern }`，并实现 `_nodeModulePaths`、
`defaultResolve`、`requireBuiltin(id)` 的内部模块表。

`createRequire` 里原本对 `node-addon-require-builtin` 返回空实现，现在返回真实表。

### 2. vendor 接入构建

`build/build-packages.mjs` 新增 `vendoredAliases()`（之前只有 `bundle-dsh.mjs` 有），
让 host 包编译时也能解析 `bare-module-resolve` / `bare-semver`。

### 3. 一路排掉四个 bug

| bug | 现象 | 根因 |
| --- | --- | --- |
| 构建失败 | Could not resolve "bare-module-resolve" | `build-packages.mjs` 缺 vendored 别名 |
| `VENDORED_MODULES is not defined` | 启动即错 | 我的 replace 未命中，只改了一半 |
| `createInternalModuleTable is not defined` | 启动即错 | **`export { X } from './y'` 只是再导出，不引入局部绑定**，需单独 import |
| `resolve.paths` 返回相对路径 | bundle 解析失败、layers 为空 | `.paths` 被当成接收 specifier 的函数；且未从 `dirname(anchor)` 起算 |

第 3 条是语言细节：再导出与局部导入是两件事。
第 4 条更隐蔽：Node 的 `resolve.paths(request)` 忽略 request，只报告**绑定模块**会搜索的目录，
所以它必须闭包住 `base`，而不是接收参数。

## 验证

```
$ ./tjs run boot-android.mjs
# booting from /data/local/tmp/dshm/home
ctx present: true
registry size: 4
profileContext.name: headless
profileContext.dir: /data/local/tmp/dshm/home/profiles/headless
startedBundles: ["@deepseek-ai/dsh-base","@deepseek-ai/dsh-headless"]
service loader    present
service tools     -
service agentLoop -
RESULT PASS
```

**这是本项目第一次让 `runProfile` 跑完并返回真实根上下文。** 之前所有尝试都停在启动半路。

解析层单独验证：

```
@deepseek-ai/dsh-base -> /data/local/tmp/node_modules/@deepseek-ai/dsh-base
  dsh.bundle: {"patch":"./cordis.patch.yml"}
@deepseek-ai/dsh-headless -> /data/local/tmp/node_modules/@deepseek-ai/dsh-headless
  dsh.bundle: {"patch":"./cordis.patch.yml"}
```

## 遗留（下一步先看这里）

1. **插件树看起来是空的**。`startedBundles` 有两个 bundle，但 `registry size` 只有 4，
   且 `ctx.get('tools')` / `agentLoop` / `session` 都取不到。
   两个可能：(a) patch 行真的没应用；(b) 插件挂在 loader 的子 fiber 上，根 ctx 取不到服务。
   需要验证的是**总 fiber 数**，而不是根 registry 大小——这一点我还没查到。
2. profile 的 `cordis.yml` 与 `cordis.patch.yml` 都是空数组（设计如此，树来自 bundle 的 patch），
   所以空的原因不在用户层。
3. `tjsSync` 退出时段错误未修；zstd / sqlite provider 未接。
4. 设备端布局依赖真实目录结构（`/data/local/tmp/package.json` + `node_modules/`），
   目前是手工 push 的，需要固化成 `scripts/stage-device-layout.mjs`。