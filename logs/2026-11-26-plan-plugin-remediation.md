---
task: plan-plugin-remediation
date: 2026-11-26
status: done
scope: docs
---

## 目标

根据20项插件缺口调研编写可执行修复计划，当前只写计划，不开始修复。

## 做了什么

- 新增 [移动端插件修复计划](../docs/guides/2026-11-26-plugin-remediation-plan.md)，16个工作包覆盖GAP-01～20；给出阶段依赖、交付物、验收、回退和并行协作边界。
- 第一轮聚焦真实发布组合、最低门禁、日志恢复、搜索preset接线、异步身份预研和能力误公开控制，避免先做大型provider重构阻塞核心修复。
- 区分影响受控、实现完成、设备验收三类状态；禁用Office/后台/包管理等能力不能关闭原功能恢复项。
- 异步上下文、真实Worker、后台执行、包管理、Office先技术验证，不给未经依据的固定工期，也不以删除授权/校验或伪造成功代替实现。
- 本轮未修改实现、配置、依赖、测试或旧issues，不部署APK。旧架构文档关于features已接线的文字与审计不符，计划要求未来验证实际装配，未在本轮顺手修改。

## 验证

node使用会话运行时绝对路径C:/Users/user/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe；不修改PATH。

- node scripts/check-layering.mjs → scanned72 / layering OK。
- node scripts/verify-upstream-pristine.mjs → upstream files20410 / upstream pristine OK。
- node build/alias-map.mjs → 23modules / 0unmapped / 23done。
- node scripts/check-profile-rows.mjs → all profile rows still exist upstream。
- node scripts/check-profile-composition.mjs → patches6 / rows42 / composition OK。
- node scripts/check-links.mjs → checked245 links / links OK（写计划前基线）。
- 最终node scripts/check-links.mjs → checked247 links / links OK；node scripts/check-worklog.mjs --write → wrote logs/INDEX.md (69 entries)；--strict → work logs69 / work logs OK。
- 内存文档结构校验 → GAP coverage=20 unique=20；work packages=16 unique=16。
- 计划内测试命令为未来实施要求，本轮没有执行功能修复或将计划验收视为功能通过。

## 遗留

所有20项缺口保持待处理。需按首轮范围开始实施，异步上下文等高不确定任务以技术验证结果决定后续方案；真实APK/arm64设备证据在实施阶段补齐。
