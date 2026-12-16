# 文档索引

## 可行性（结论与证据）

| 文档 | 回答什么问题 |
| --- | --- |
| [feasibility/report.md](feasibility/report.md) | 能不能把 DSH 迁到手机？QuickJS 还是 Hermes？三条路线怎么选？ |
| [feasibility/porting-estimate.md](feasibility/porting-estimate.md) | 补齐 Node API 要多少人月？哪些能砍？上游怎么同步？ |
| [feasibility/mobile-profile-decisions.md](feasibility/mobile-profile-decisions.md) | 203 个配置行逐个怎么处理（174 保留 / 6 换 / 23 弃） |
| [feasibility/engine-conformance.md](feasibility/engine-conformance.md) | 两个引擎的特性矩阵与原始证据 |
| [feasibility/engine-benchmark.md](feasibility/engine-benchmark.md) | 三引擎同源基准数据 |

## 架构（怎么组织）

| 文档 | 回答什么问题 |
| --- | --- |
| [architecture/overview.md](architecture/overview.md) | 目录结构、五层依赖、包职责、门禁 |
| [architecture/layering.md](architecture/layering.md) | 为什么是这五层，边界怎么判 |
| [architecture/build-pipeline.md](architecture/build-pipeline.md) | 从 npm 包到 APK 的六步 |
| [architecture/native-bridge.md](architecture/native-bridge.md) | 原生桥 IDL 与三端代码生成 |
| [architecture/upstream-sync.md](architecture/upstream-sync.md) | 零 patch 的上游同步与 canary |
| [architecture/mobile-adaptation.md](architecture/mobile-adaptation.md) | **移动端 UI/功能适配：屏蔽 / 替换 / 新增 三个动作各放哪** |

## 指南（怎么做）

| 文档 | 场景 |
| --- | --- |
| [guides/implement-a-host-module.md](guides/implement-a-host-module.md) | 实现一个 `node:*` 模块 |
| [guides/add-a-provider.md](guides/add-a-provider.md) | 新增一个移动 provider |
| [guides/upgrade-upstream.md](guides/upgrade-upstream.md) | 升级上游版本 |
| [guides/debugging.md](guides/debugging.md) | **出问题时从哪查起：分层定位、探针、症状对照表** |
| [guides/testing-on-emulator.md](guides/testing-on-emulator.md) | **在本机用模拟器测：引擎冒烟 + 浏览器里真实打开 Web UI** |

## 其他

- [../AGENTS.md](../AGENTS.md) — 给自动化代理的仓库规则
- [../logs/INDEX.md](../logs/INDEX.md) — 工作日志索引（每任务一篇，含验证输出与遗留）
- [../upstream/README.md](../upstream/README.md) — 上游克隆与分析证据