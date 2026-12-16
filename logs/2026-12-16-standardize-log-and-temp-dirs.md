---
task: standardize-workspace-log-and-temporary-directories
date: 2026-12-16
status: done
scope: chores, docs, test
---

# 规范原始日志与临时文件目录

## 目标

根目录此前散落着 16 个构建、模拟器、npm 和测试重定向日志；测试还会在根目录创建 `.probe-tmp*`。把“可以丢的临时物”和“需要追溯的日志”分开，并把目录规则写进代理约束，避免下次又把根目录当草稿纸。

## 做了什么

- 新增 `scripts/workspace-paths.mjs`，集中定义仓库根、`TMP_ROOT`（`.tmp/`）、`RUNTIME_LOG_ROOT`（`logs/runtime/`），以及只允许落在这些目录内的 `createTempDir()`、`runtimeLogMonth()` 和 `runtimeLogPath()`。
- 新增 `scripts/check-workspace-layout.mjs` 门禁：检查仓库根和 `logs/` 根是否有 `*.log`、`*.out`、`.probe-tmp*`、`probe-*.mjs`、`.engine-test-*`、`*.tmp`/`*.bak` 等临时物（放行 `.tmp/` 这个标准临时目录本身）；接入 `package.json` 的 `check:layout` / `check`、CI canary 和 README 门禁列表。
- 调整忽略边界：新增 `.tmp/` 与 `logs/runtime/*`（仅 `logs/runtime/README.md` 例外）；移除旧的 `.probe-tmp*`、`.engine-test-*.log`、`probe-*.mjs` 根目录豁免，避免用 ignore 隐藏错误位置。（仍保留全局 `*.log`/`*.out` 忽略作为敏感日志误提交的兜底，但门禁禁止把新日志放在根目录。）
- 归档当前日志：16 个根目录日志移动到 `logs/runtime/2026-11/`；`dev-web.out` 改名为 `dev-web.log`，其中旧 launch token 已替换为 `REDACTED`。归档日志保持 gitignored，不进入提交。
- 所有测试 scratch 从根目录 `.probe-tmp*`/`.probe-tmp/` 改为 helper 的 `.tmp/<prefix>-*`：覆盖 `tests/helpers/bundle-fixture.mjs`、Android 浏览器集成/编译、附件、fs-local、JSONL、移动搜索、preset mount 和 native HTTPS smoke。Android 浏览器两项测试补上 `t.after` 清理，避免像之前一样每跑一次留下临时目录。
- `scripts/run-engine-tests.mjs` 的临时捕获日志从根目录 `.engine-test-*.log` 改为 `.tmp/engine-specs-*/<label>.log`，随临时目录整体清理；`scripts/android-arm64.mjs` 的模拟器日志改用 `runtimeLogPath('emulator-<mode>.log')`。
- 更新 `AGENTS.md`：目录地图加入 `.tmp/`，新增“临时文件与日志：根目录不是草稿纸”一节；把规则加入固定门禁、任务收尾表与硬禁忌。同步更新 `logs/README.md`、`logs/runtime/README.md`、`docs/guides/debugging.md` 和 README；调试指南里的探针示例移到 `.tmp/probes/`。
- 新增 `tests/regression/workspace-layout.test.mjs`，覆盖 helper 的路径位置、月份分桶和门禁自身。

## 验证

实际命令与关键输出：

```text
$ node scripts/check-layering.mjs
scanned 100 files
layering OK

$ node scripts/verify-upstream-pristine.mjs
upstream files: 20410
upstream pristine OK

$ node build/alias-map.mjs
23 modules used by the mobile closure, 0 unmapped
coverage: 23/23 modules implemented (23 done, 0 wip, 0 todo)

$ node scripts/check-profile-rows.mjs
upstream rows: 203, our rows: 199
all profile rows still exist upstream

$ node scripts/check-profile-composition.mjs
actual npm release: 5 overlays, 212 root declarations, 42 builtin mappings
composition OK (APK overlays and both Agent presets)

$ node scripts/check-links.mjs
checked 270 links
links OK

$ node scripts/check-workspace-layout.mjs
workspace layout OK
root_logs_remaining=0 archive_files=16

$ node --test --test-isolation=none tests/regression/*.test.mjs
tests 132
pass 132
fail 0

$ npm run test:engine
RESULT PASS (node + quickjs)

$ node tests/smoke/native-https.mjs --prepare-only
TLS fixture: CA verified, key matches, SAN 127.0.0.1, valid through Mar  7 22:08:56 2036 GMT
RESULT PASS (prepare only; no Android TLS acceptance claimed)

$ node scripts/android-arm64.mjs --help
Usage: node scripts/android-arm64.mjs <window|headless|release> [--toolchain FILE] [--no-build] [--webui] (last two: debug only)
```

测试前 `.tmp/` 曾由回归套件创建多次临时目录；完成后检查 `.tmp/` 为空，根目录 `*.log`/`*.out`/`.probe-tmp*`/`probe-*.mjs` 为 0。`git check-ignore -v logs/runtime/2026-11/dev-web.log` 命中 `logs/runtime/*`，而 `logs/runtime/README.md` 命中 `!` 例外规则，保持可提交。

## 遗留

- `logs/runtime/2026-11/` 的 16 个归档文件仍是本机诊断资料，含旧本地路径与构建细节；已忽略且不应分享/提交，其中 `dev-web.log` 的历史 token 已脱敏。
- 旧历史工作日志里记录了过去的 `.probe-tmp` 命令行，这些是当时的证据文字，不再执行；规则只约束当前脚本与新任务。
- 本轮改动连同前一清理任务的日志改动作一组 `chore` 提交，不改变既有提交历史。
