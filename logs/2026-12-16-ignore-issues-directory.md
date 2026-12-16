---
task: ignore-local-issues-directory
date: 2026-12-16
status: done
scope: docs, chore
---

# 将本地 ISSUES 目录移出版本控制

## 目标

`ISSUES/` 是本地问题记录和原始报告，不应继续随仓库发布或出现在 GitHub 文件树中。目标是将整目录加入 `.gitignore`，同时保留本机文件，不破坏仓库文档的可点击链接。

## 做了什么

- 在 `.gitignore` 的 workspace state 段加入 `ISSUES/`，并更新 `AGENTS.md` 目录地图，明确 `ISSUES/` 为 gitignored 的本地问题记录，不能作为已提交文档的链接目标。
- 执行 `git rm -r --cached ISSUES`，只从索引移除 `ISSUES/2026-11-26-plugin-capability-gaps.md` 和 `ISSUES/202611242142.txt`；两份本地文件仍保留在磁盘上，后续修改不会出现在 `git status`。
- 为避免 clone 后 Markdown 链接指向不存在的文件，把 README、修复计划、四篇历史工作日志中对 `ISSUES/` 的 Markdown 链接改成行内代码，并注明“本地/不纳入版本控制”。历史日志只改链接形态，不改变调查结论。
- 去掉修复计划状态行原有的行尾双空格，改为空行分段，使 `git diff --cached --check` 通过。
- 未重写已有提交历史。被忽略前两个 ISSUES 文件仍存在于既有提交中；本改动只保证后续 `main` 不再跟踪该目录。

## 验证

实际命令与关键输出：

```text
$ git rm -r --cached ISSUES
rm 'ISSUES/2026-11-26-plugin-capability-gaps.md'
rm 'ISSUES/202611242142.txt'

$ git check-ignore -v ISSUES/2026-11-26-plugin-capability-gaps.md ISSUES/202611242142.txt
.gitignore:4:ISSUES/	ISSUES/2026-11-26-plugin-capability-gaps.md
.gitignore:4:ISSUES/	ISSUES/202611242142.txt

$ git ls-files ISSUES
# 无输出

$ Get-ChildItem -Force ISSUES
# 两个文件仍在本地，大小分别为 29446、1053 字节
```

链接调整后的门禁输出：

```text
$ npm run check
checked 264 links
links OK
workspace layout OK
work logs: 84
work logs OK

$ node scripts/check-worklog.mjs --strict
work logs: 84
work logs OK

$ git grep -n -E '\]\([^)]*ISSUES' -- ':!logs/2026-12-16-ignore-issues-directory.md'
# 无输出；退出码 1
```

## 遗留

- 旧提交历史中仍包含 `ISSUES/` 文件；如需彻底从 GitHub 历史清除，需要单独做历史重写并 force-push，本轮未执行。
- 本地 `ISSUES/` 仍可用于个人跟踪，但它不随 clone 分发，也不应在提交文档中作为链接引用。
