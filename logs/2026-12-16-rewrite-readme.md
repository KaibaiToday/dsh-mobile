---
task: rewrite-readme-with-requested-section-order
date: 2026-12-16
status: done
scope: docs
---

# 按要求重写 README

## 目标

把 README 从历史进度快照改成面向新读者的项目入口，并严格按“项目简介 → 快速开始 → 项目目标 → 项目架构 → 已实现内容 → 其他文档链接”的顺序组织。

## 做了什么

- 重写 `README.md` 的六个一级章节，去掉原先穿插在前面的“先读什么”“一句话结论”“三道铁律”“当前进度”独立段落，改为在对应章节中自然融入。
- 项目简介说明 DSH 与 QuickJS/txiki.js 的关系、Android 当前可运行范围以及 iOS/真实 ARM64 设备等未完成边界。
- 快速开始给出从干净环境出发的 `npm ci`、拉取只读上游、`npm run check`、`npm run test:engine`，并明确提示 `npm run test:contract` 目前不会报告通过。
- 项目目标归纳为零 patch、运行真实 DSH、用 bridge/provider 替换平台能力、用分层证据复核结论。
- 项目架构保留单向五层依赖图与目录职责表，并补充 `manifest.json` 唯一映射、顶层约束以及 `.tmp/` / `logs/runtime/` 收纳规则。
- 已实现内容按兼容层、运行时、Web profile、WebView/文件、provider/插件、原生桥和构建验证整理；同时集中列出仍在开放的范围，避免把部分验收写成全面完成。
- 其他文档链接改为可用的文档索引、可行性报告、工作量评估、移动适配、原生桥、调试与模拟器指南、仓库规则和工作日志索引；没有恢复指向已忽略 `ISSUES/` 的链接。对早期文档中的旧进度数字加了“以当前 README/日志/门禁为准”的提示。

## 验证

实际命令与关键输出：

```text
$ # 忽略 fenced code block 后列出 README 标题
# dsh-mobile
## 项目简介
## 快速开始
## 项目目标
## 项目架构
## 已实现内容
## 其他文档链接

$ node scripts/check-links.mjs
checked 272 links
links OK
```

收尾运行完整 `npm run check` 和 `node scripts/check-worklog.mjs --strict`，均通过；索引更新为 85 篇。

## 遗留

- 本次仅改写项目入口文档，没有修改早期架构/可行性文档中的历史进度表格；README 已明确这些是早期快照。
