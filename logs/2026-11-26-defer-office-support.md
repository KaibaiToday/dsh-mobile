---
task: defer-office-support
date: 2026-11-26
status: done
scope: docs/issues
---

## 目标

落实用户决定：Office支持暂时放弃，从当前修复计划中移出。

## 做了什么

- 更新[修复计划](../docs/guides/2026-11-26-plugin-remediation-plan.md)：删除Office原生/WASM/远程backend预研与恢复交付，WP-15仅保留provider和移动UI。
- 更新本地问题清单 `ISSUES/2026-11-26-plugin-capability-gaps.md`（不入库）的GAP-06：Office支持暂缓，仅保留服务/工具/技能/UI误公开的禁用与准确提示待办。保留普通文件上传、存储、下载与不依赖引擎的预览。
- 区分“支持需求暂缓”与“已实现”，原审计证据保留。本轮未实施能力禁用或修改任何运行时代码/配置。

## 验证

- 定向读取并搜索修复计划与问题清单中Office、WP-15、GAP-06，确认当前范围不再包含Office引擎恢复。
- node scripts/check-links.mjs → checked250 links / links OK。
- node scripts/check-worklog.mjs --write → wrote logs/INDEX.md (70 entries)；node scripts/check-worklog.mjs --strict → work logs70 / work logs OK。

## 遗留

Office相关入口目前仍待后续实施禁用与提示；不得把本次文档调整当作运行时已禁用。其他修复范围不变。
