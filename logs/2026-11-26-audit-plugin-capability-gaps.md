---
task: audit-plugin-capability-gaps
date: 2026-11-26
status: done
scope: docs/issues
---

## 目标

遵照用户要求，仔细调研其他插件功能实现缺口，写入新的 issues，先不修复。

## 做了什么

- 新增本地插件功能缺口清单 `ISSUES/2026-11-26-plugin-capability-gaps.md`（不入库），记录20项未处理问题（10项P1、10项P2），每项给出实际挂载范围、触发条件、消费者到host/provider的证据链、置信度和验收建议。
- 核查npm实际发布基线0.2.2-rc.5，按Android web+四层patch和生成的两个移动Agent预设判断功能，避免把规划profile、源码TODO、已禁用插件当成实际活跃故障。
- 四路只读调研覆盖工具/Office/附件/扩展、持久化/goal/侧栏、UI/原生桥、网络/Worker/TLS/门禁；主代理复核关键源码及调用顺序，合并重复根因。
- 更正上一轮搜索验收范围：根级tool-fs-search替换没有进入预设config.plugins，标准与Cordis移动预设仍加载桌面包。只读生成预设实际确认两项包名，列为GAP-01；本轮按用户要求不修复，也不改旧issues。
- 区分确定的接口缺失和待设备验证的表现，特别是下载、文件选择、Activity后台调度；没有声称任务永久丢失、所有网络或subagent均不可用。
- 本轮只新增issues/工作日志及生成日志索引，不修改实现、配置、依赖、测试或上游，不构建/部署APK。

## 验证

以下node使用会话运行时绝对路径 C:/Users/user/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe，未修改PATH。

- npm manifests只读：dsh/dsh-base/dsh-web-app均0.2.2-rc.5。
- 内存probe调用mobilePresetsPatch并解析：standard-mobile和cordis-mobile的tool-fs-search均为@deepseek-ai/dsh-tool-fs-search。
- 内存probe对比同一await用例：host AsyncLocalStorage after await=undefined；原生Node=agent-a。
- 内存probe：host Readable.toWeb=undefined。Sharp require probe首先报MODULE_NOT_FOUND，未将其伪装为真机CJS报错；最终问题以代码调用链为依据。
- 子代理只读探针确认IncomingMessage缺destroy/readableEnded、Worker不产message/自然exit、HTTP createServer丢TLS配置；均非Android端到端证明。
- node scripts/check-layering.mjs → scanned72 / layering OK。
- node scripts/verify-upstream-pristine.mjs → upstream files20410 / upstream pristine OK。
- node build/alias-map.mjs → 23modules / 0unmapped / 23done。
- node scripts/check-profile-rows.mjs → all profile rows still exist upstream。
- node scripts/check-profile-composition.mjs → patches6 / rows42 / composition OK。
- node scripts/check-links.mjs → checked244 links / links OK（含新增清单引用）。
- node scripts/check-worklog.mjs --write → wrote logs/INDEX.md (68 entries) / work logs OK；node scripts/check-worklog.mjs --strict → work logs68 / work logs OK。
- 不为本轮文档新增行为测试，未执行任何修复。

## 遗留

20项均待处理。优先处理真实Agent搜索接线、跨await授权和日志恢复，上传链必须分别验文件选择、HTTP streaming、图片处理；下载/后台/历史迁移需设备或故障注入验收。绿色静态门禁不等于这些能力已成功。报告链接到安装的npm源，版本升级/重新安装后行号需复核。
