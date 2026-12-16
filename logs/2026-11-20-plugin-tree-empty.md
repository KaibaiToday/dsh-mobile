---
task: 查清插件树为何是空的——根因是插件代码根本没上设备
date: 2026-11-20
status: partial
scope: smoke, build
---

## 目标

上一轮 `runProfile` 跑通但 `registry size` 只有 4。查清插件树到底挂没挂、为什么不挂。

## 做了什么

按"先查事实再改"逐层排除：

1. **`registry size 4` 正好等于 setup 回调提供的 4 个服务**（profileContext、launch environment、
   cmdlineArgs、appReady）——说明插件树真的一个都没挂。
2. `grep 'disabling profile plugin'` 命中 **0**：preflight 没有禁用任何行。
3. `loader.entries` 是**函数**不是 Map，所以不能靠它计数（我先后两次误判过这里）。
4. `parsePatchList` 解析失败会 **throw**；而 `startedBundles` 有两个 bundle，
   说明 patch 解析**成功**了（YAML 能过 `!!js` 自定义 schema）。
5. 用默认 schema 的 js-yaml 解析同一文件会报 `unknown tag !<tag:yaml.org,2002:js>`——
   这是我做探针时的坑，不是产品的问题。
6. **关键**：`mountRootInclude` 在 `bareModuleBaseUrl === undefined` 时用普通 `Include`，
   它对每一行执行真正的 `import()`。而设备上……

## 验证

```
$ node -e "...统计 dsh-base patch 引用的包..."
packages referenced by dsh-base patch: 98
with lib/index.js present: 97 | missing: 1
sum of lib/index.js sizes: 2920 KB (before dependencies)

$ adb shell ls /data/local/tmp/node_modules/@deepseek-ai/dsh-base/
cordis.patch.yml
package.json

$ adb shell ls /data/local/tmp/node_modules/@deepseek-ai/dsh-plugin-manager
ls: ... No such file or directory
```

## 结论

**设备上只有 2 个 bundle 包的 manifest，98 个插件包的代码一个都没有。**

所以每个插件的 `import()` 都因文件不存在而失败。而 `boot()` 把 warn/error 收集进
`startupLogs`，**只在失败时**通过 `cause.startup` 抛出来——启动"成功"时这些诊断被完全隐藏。
这就是为什么表现为"安静地挂了一个空树"。

顺带记录一个调试教训：我曾试图用 `setConsoleSink` 捕获这些警告，结果 0 条输出——
Cordis 的 logger 不走我们的 console sink，这条路不通。

## 遗留（下一步很明确）

1. **把插件依赖闭包完整推到设备**。用 `dsh-base` / `dsh-headless` 的 `dependencies`
   做传递闭包，保留真实目录结构（`package.json` + `lib/` + 其它被引用的文件）。
   粗略体积：仅 `lib/index.js` 合计 2.9 MB，全量目录估计 20–60 MB，可接受。
2. 固化成 `scripts/stage-device-layout.mjs`，替代现在手工 push 的流程。
3. 之后重跑，若插件能 import，树应能挂上；再按 `startupLogs` 的提示逐个补能力。
4. `tjsSync` 退出时段错误、zstd/sqlite provider 仍待办。