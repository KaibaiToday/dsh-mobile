---
task: debugging-guide
date: 2026-11-22
status: done
---

# 新增调试指南

## 目标

把这两天实际踩出来的调试方法固化成文档。仓库里已有"怎么做功能"的指南
（实现 host 模块、加 provider、升级上游），但缺"出问题了从哪查"。

## 做了什么

新增 [docs/guides/debugging.md](../docs/guides/debugging.md)，从 docs/README.md 链接。

内容按"从便宜到昂贵"组织，核心是四条经验：

1. **先分层定位**（engine / runtime / host / bridge-provider / staging / profile），
   再选最小的验证手段，不要一上来跑整个 DSH。
2. **探针优先**：出问题的往往是一个具体能力，写 20 行独立脚本只测它
   （`tjs.serve` 要求显式 listenIp 就是这么发现的）。
3. **差分测试**：把 host 实现和 Node 原生并排跑，逐用例比输出。
   `path.resolve` 保留尾斜杠的 bug 靠这个定位。
4. **QuickJS 的 `error.message` 经常是空的**——这是本项目最大的调试陷阱，
   文档给了三级对策（打 name+message → 打 stack → 用静态审计脚本绕开运行时）。

另外收录了两张实用表：

- **症状 → 去哪看**：12 条真实症状（`fiber state 4` 是级联不是根因、
  `ENOTSUP` 是我们自己的边界不是 bug 等）。
- **两个环境级陷阱**：测的是旧产物（build→stage→push 少一步）、残留进程占端口。

以及一个完整调试循环的示例（web UI 404 → 尾斜杠 → 差分确认 → 401 其实是正常第一跳）。

## 验证

```text
$ node scripts/check-links.mjs               → checked 64 links / links OK
$ node scripts/check-layering.mjs            → layering OK
$ node scripts/verify-upstream-pristine.mjs  → upstream pristine OK
$ node scripts/check-worklog.mjs             → work logs OK
```

文档里的命令都对照过实际脚本：

- `npm run check` / `test:engine` / `test:contract` / `alias:check` 来自 package.json
- `node scripts/audit-runtime-imports.mjs`、`diagnose-cjs-bundling.mjs` 是本轮新增的诊断脚本
- `node scripts/run-android-vm.mjs --abi x86_64 --keep` 的参数取自脚本头部注释
- `node --test <包目录>` 会失败、必须给测试文件路径——这条也写进了文档（实际踩过）

## 遗留

- 文档里的"症状 → 位置"表还会继续长：真机 arm64 验证、`shell`/`subprocess` provider
  落地之后会遇到新的症状类别。
- 还没有远程调试（CDP / gdb）的说明：目前没有 JS 调试器接入引擎，
  排障靠探针 + 日志。若将来接入 QuickJS 调试协议，这一节要补。
