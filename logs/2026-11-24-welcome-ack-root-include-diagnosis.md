---
task: 根据真机诊断定位欢迎确认失败的模块实例分裂
date: 2026-11-24
status: done
scope: build, test
---

## 目标
- 消化真机回传的脱敏摘要，定位失败边界并确认可修的打包差异。

## 做了什么
- 真机 `settings/mutate` HTTP 200、RPC `settings/rejected`、reason `missing-root-include`；`settings/describe` HTTP 200、目标 namespace 存在、revision=0、版本缺失。排除本次传输失败、namespace 缺失及以 `settings/conflict` 返回的修订冲突。
- staged `dsh-app-boot/lib/index.js:4572–4573` 从模块私有 `bootstrapIncludes` 查 root，查不到时报出命中探针的错误。`dsh-config-editor/lib/index.js:69–83` 先拿锁，再读 patch 和预重合成，之后才调用变更函数，落盘在 122 行。
- `dist-dsh/dsh-app.mjs:13528–13540` 已创建 root Include，并登记在打包进启动 bundle 的一份 `bootstrapIncludes`（第 14793 行初始化）。staged ConfigEditor 第 7 行裸导入 `@deepseek-ai/dsh-app-boot`，staged import map 第 600 行指向另一份独立 npm 模块，后者第 4532 行另初始化一个 WeakMap。两份状态不共享，解释了为什么读得到设置，写时却找不到启动登记。

## 验证
- 真机回传关键输出：`mutate: rpc-error / 200 / settings/rejected / missing-root-include`；`describe: namespace-present / 200 / revision 0 / version missing`。
- 通过 `grep bootstrapIncludes` 和定点读取启动产物、编辑器与 staged import map，对证两条不同模块加载路径。本轮未改源码、未验证修复。

## 遗留
- 优先让启动和动态插件解析到同一个 `dsh-app-boot` 模块实例（评估将其列为 external，并验证 staged 传递依赖）。重建后做实际配置保存和进程重启验证，不用清现场数据，不改上游。
