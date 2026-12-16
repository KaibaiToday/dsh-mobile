# upstream — 只读参照

这里放的是**上游 DeepSeek Harness 的克隆与分析证据**。规则只有一条：**不在这里改任何东西**。

| 路径 | 内容 | 是否进版本库 |
| --- | --- | --- |
| `dsh/` | `deepseek-ai/deepseek-harness` 的克隆（master，2026-11-18） | 否（`scripts/fetch-upstream.mjs` 拉取） |
| `archive/` | 下载的原始 tar.gz | 否 |
| `analysis/` | Node 依赖面量化脚本与报告、API 清单、上游基线 | 是 |
| `analysis/generated/` | 由脚本生成的中间产物（闭包、profile 行、效力行） | 是 |
| `experiments/` | QuickJS / Hermes 实测：二进制缓存（否）、结果与基准（是） | 混合 |

## 拉取 / 刷新

```bash
node scripts/fetch-upstream.mjs            # 下载并展开到 upstream/dsh
node scripts/verify-upstream-pristine.mjs --record   # 记录新的基线
```

## 为什么不允许改

移动端的所有差异都放在 `packages/` 里，通过 profile patch 和 provider 接入。
一旦有人在 `upstream/dsh` 里改一行，上游同步就从"改版本号"退化成"每次都 rebase"——
这正是 nodejs-mobile 方案被否掉的原因。`scripts/verify-upstream-pristine.mjs` 会在 CI 里拦住它。

## 分析脚本

| 脚本 | 产出 |
| --- | --- |
| `analysis/node-surface.cjs` | `analysis/node-surface.md`：929 处 builtin 导入、149 个包、12 个原生包、284 处平台分支 |
| `analysis/derive-mobile-profile.cjs` | `docs/feasibility/mobile-profile-decisions.md` + `analysis/generated/mobile-profile.cordis.patch.yml` |