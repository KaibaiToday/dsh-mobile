---
task: client-artifact-review
date: 2026-11-27
status: done
---

## 目标

审查主集成构建边界，避免宿主替换让原客户端模块身份消失；随后按主代理明确授权修复 owned client 构建。

## 做了什么

确认单独打包的 fs 与 fs/promises 原先各有锁表；已报告主代理，由其修复。确认 owned workspace host 替换缺少原客户端 metadata；通过真实 Loader 验证原包行等待专用 inject 时仍会被 ClientModuleRegistry 扫描，主代理负责发布 composition 接线。没有修改 npm 或 upstream。

修改 stage-mobile-packages 的 client 专属分支：输出经典脚本注册的延迟 CJS factory，保留外部依赖的 require 身份；普通 ESM 脚本无法进入现有浏览器模块注册表。增加执行回归检验脚本加载时无副作用、materialize 后才执行、共享 token 不被复制。

## 验证

实际执行：`& 'C:/Program Files/nodejs/node.exe' --test tests/regression/client-artifact-staging.test.mjs`

关键输出：`tests 2; pass 2; fail 0`。第二项使用真实 Cordis Loader 与 ClientModuleRegistry，证明原包行保留 browser graph id 且未创建 workspaceFiles 服务。首轮测试使用错误生命周期 API，已修为公开 fiber.await/dispose 并重跑。

## 遗留

发布 composition 的原行等待与 owned provider insert 由主代理集成；Android 实际组合与设备验收仍待主代理执行，本文不将尚未验收记作失败。工作日志索引统一由主代理在并行任务整合后生成。
