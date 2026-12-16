# 指南：升级上游

## 三步

```bash
# 1. 改版本（package.json 里 @deepseek-ai/dsh* 的版本约束）
# 2. 看新增了什么 node: 用法
node build/alias-map.mjs
#    -> 若出现 'X unmapped'，说明上游新增了模块，去 manifest 登记

# 3. 跑契约测试
node tests/contract/run.mjs packages/core/agent-loop packages/core/session
node tests/smoke/run.mjs
```

## 当前契约入口限制

`tests/contract/run.mjs` 能定位真实上游包和 Vitest spec，但完整 Node/QuickJS Vitest adapter 尚未实现，因此会输出 `NOT EXECUTED` 并以非零退出。这是明确的升级验收缺口，不能当作兼容通过；也不能用 `node --test` 对 Vitest 文件的零发现替代。当前可分别运行 `node scripts/run-engine-tests.mjs`、`node tests/smoke/run.mjs` 和 Android 设备规格取得有限范围证据，升级前仍需补足目标上游契约。

## 如果 profile 行 id 变了

```bash
node scripts/check-profile-rows.mjs
# rows that no longer exist upstream (rename or removal):
#   tool-web (…)
```

这不是错误，是上游重组了插件。在 `packages/profile-mobile/cordis.patch.yml` 里改 id，
并更新 `docs/feasibility/mobile-profile-decisions.md` 的对应行。

## 如果是 breaking change

先跑 canary 的那套（`.github/workflows/canary.yml` 里的顺序）定位是哪一层破了：

| 现象 | 大概位置 |
| --- | --- |
| 别名覆盖率掉 | `packages/host/manifest.json` |
| profile 行校验红 | `packages/profile-mobile/cordis.patch.yml` |
| 契约测试红但前两项绿 | `packages/host/core-*` 的语义 |
| 冒烟红但契约绿 | provider 或 boot 顺序 |

## 不要做的事

- 不要为了过测试去改 `upstream/dsh/`（`verify-upstream-pristine` 会拦）。
- 不要放宽契约测试的断言——契约的定义是"与上游一致"。
- 不要在版本跨越多个 minor 时一次升完；一次一个 minor，出问题好定位。
