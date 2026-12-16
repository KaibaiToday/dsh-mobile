# 上游同步：零 patch 是怎么保证的

## 问题

nodejs-mobile 方案被否掉的原因是：为了追新的 JS 特性要改 Node/V8，而上游一升级就要重新 rebase。
结论是**不能有任何"我们改过的上游文件"**。

## 三个隔离层

| 层 | 我们的东西 | 与上游的关系 |
| --- | --- | --- |
| 依赖 | `@deepseek-ai/dsh*`（npm，版本锁定） | 升级 = 改版本号 |
| 配置 | `packages/profile-mobile/cordis.patch.yml` | 按行 id 覆盖，冲突可枚举 |
| 代码 | `packages/host/*`、`packages/providers/*` | 实现上游已定义的接口 |

## 三道检查

| 检查 | 拦什么 |
| --- | --- |
| `verify-upstream-pristine.mjs` | 有人改了 `upstream/dsh/` 的任何一个字节（20,410 个文件哈希） |
| `check-profile-rows.mjs` | 上游重命名/删除了我们 patch 里的行 id（会静默少挂能力） |
| `alias-map.mjs` | 上游新增了 `node:*` 模块而 manifest 没登记（运行时才炸） |

## canary

`.github/workflows/canary.yml` 每天 03:00：拉 `@next` → 三道检查 → 打包 → 契约测试 → 冒烟。
上游 breaking change 会在 24 小时内变成一条红色通知，而不是发版前的惊喜。

## 升级动作

三步，见 [../guides/upgrade-upstream.md](../guides/upgrade-upstream.md)。
