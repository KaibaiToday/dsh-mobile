---
task: 重整目录、写项目文档与 AGENTS.md
date: 2026-11-19
status: done
scope: repo, docs, gates
---

## 目标

把散在根目录的分析产物和工程代码分开，并把"零 patch 上游"这类口头约定变成 CI 能拦的规则。

## 做了什么

- 目录重整：`dsh/` → `upstream/dsh/`；`analysis/`、`experiments/` → `upstream/` 下；
  文档按 `docs/{feasibility,architecture,guides}` 分类；新增 `logs/`（本任务之后追加）。
- 写 `AGENTS.md`：三条铁律（不改上游 / 单向依赖 / 映射表登记）、目录地图、动手前后动作、硬禁忌。
- 新增门禁：`check-layering`、`verify-upstream-pristine`、`check-profile-rows`、`check-links`。
- 修 `.gitignore`：上游克隆与引擎二进制不进版本库，但**保留实测结果**。
- 新增 `scripts/fetch-upstream.mjs`，替代原来的一次性下载脚本。

## 验证

- `node scripts/verify-upstream-pristine.mjs --record` → 20,410 个文件基线；随后校验通过。
- `node scripts/check-layering.mjs` → `scanned 8 files / layering OK`。
- `node scripts/check-links.mjs` → 25 条链接全部可达（目录重整最容易留死链，所以做了这道门禁）。
- 修订了 `host-events`/`host-timers` 的状态：从 `todo` 改成 `wip`——代码在但单测没写，不能算 done。

## 遗留

- `apps/android`、`apps/ios` 只有 README 与计划结构，没建空的 Gradle/Xcode 工程
  （要先定下 txiki 交叉编译产物的形态，否则建出来就要改）。
- 建骨架时误留了一个空的 `packages/host/core-path/`，已删除。