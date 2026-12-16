# logs — 工作日志与原始日志

每个任务结束时写一篇，落在 `logs/YYYY-MM-DD-<slug>.md`。这是**唯一**要求：没有日志的任务等于没做完。

## 目录约定

| 路径 | 内容 | 是否提交 |
| --- | --- | --- |
| `logs/YYYY-MM-DD-<slug>.md` | 任务工作日志 | 提交 |
| `logs/INDEX.md` | 工作日志自动索引，由脚本重写 | 提交 |
| `logs/runtime/YYYY-MM/*.log` | build、emulator、npm、smoke、dev-web 等本机原始输出 | 不提交（除 [README](runtime/README.md) 外 gitignored） |

原始日志不能写到仓库根目录，也不能写到 `logs/` 根目录；临时探针和测试 scratch 统一放 `.tmp/`。详见 [AGENTS.md](../AGENTS.md) 的“临时文件与日志”一节。

## 为什么放在仓库里

日志要能跟着代码一起被 review 和追溯：谁在什么时候改了什么、为什么、验证过什么、留了什么坑。
写在仓库外的记忆里，换个人（或换一个 agent）就丢了。

## 格式

```markdown
---
task: 一句话任务标题
date: 2026-11-19
status: done        # done | partial | blocked
scope: profile, docs
---

## 目标
这次要解决什么（一两句，写"为什么"而不是复述任务）

## 做了什么
- 具体动作，带文件路径

## 验证
- 跑了什么命令，输出是什么（贴关键行）

## 遗留
- 没做完的、有风险的、下次要先看的
```

## 规则

| 规则 | 由谁保证 |
| --- | --- |
| 文件名是 `日期-slug.md` | `check-worklog` 校验 |
| front-matter 有 `task`/`date`/`status` | `check-worklog` 校验 |
| `status` 只能是 `done`/`partial`/`blocked` | 同上 |
| 四个小节齐全 | 同上 |
| `INDEX.md` 与目录一致 | 同上（`--write` 自动重写） |
| 改了代码就得有当天的日志 | `--strict`：源码比最新日志新就失败 |

## 新建

```bash
node scripts/new-worklog.mjs my-task-slug   # 生成骨架
node scripts/check-worklog.mjs --write      # 重写 INDEX
```
