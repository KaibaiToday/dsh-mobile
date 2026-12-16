---
task: 建立工作日志约定并接入门禁
date: 2026-11-19
status: done
scope: process, scripts, docs
---

## 目标

要求"每次任务结束都写工作日志并持久化"。日志如果只靠自觉，两周后就会断；
所以要做成有格式、有索引、有门禁的东西，而不是随手记的笔记。

## 做了什么

- 建 `logs/`：`README.md`（约定）+ 每任务一篇 `YYYY-MM-DD-<slug>.md` + `INDEX.md`（自动生成）。
- front-matter 三字段：`task` / `date` / `status`（`done|partial|blocked`）；
  正文四小节：目标 / 做了什么 / 验证 / 遗留。
- `scripts/new-worklog.mjs`：生成带当天日期的骨架，slug 冲突自动加 `-2`。
- `scripts/check-worklog.mjs`：校验文件名、front-matter、状态枚举、四小节、`INDEX.md` 是否过期；
  `--write` 重写索引；`--strict` 额外检查"源码比最新日志新"——这就是"任务没写日志"的机器判据。
- 回填本会话之前四个任务的日志（克隆与可行性、工作量估算、目录与文档、移动端适配）。

## 验证

```
$ node scripts/check-worklog.mjs --write
wrote logs/INDEX.md (5 entries)
$ node scripts/check-worklog.mjs
work logs: 5
work logs OK
```

- `--strict` 的判据：遍历 `packages/ docs/ build/ scripts/ tests/ apps/ upstream/analysis`，
  任何文件的 mtime 晚于最新日志即失败，并列出前 10 个文件。

## 遗留

- `--strict` 用 mtime，`git checkout` 会把 mtime 全部刷新，在干净 clone 上会误报。
  因此 CI 跑默认模式（格式 + 索引），`--strict` 留给本地收尾。
- 没有做"日志归档"（按月分目录）。一年后如果超过 ~200 篇再考虑。