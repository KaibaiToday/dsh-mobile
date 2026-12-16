# dsh-mobile

把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（Node.js/TypeScript 的 agent harness）
移植到移动端：宿主引擎换成 **QuickJS**（经 txiki.js = QuickJS-ng + libuv），平台能力用原生桥补齐。

本仓库包含可行性研究与可运行的 Android 移植工程。当前 npm web profile 已能启动、服务 Web UI 并持久化会话；各能力的发布验收仍按真实 Node、QuickJS 和设备证据分别记录。

## 先读什么

| 你的问题 | 文档 |
| --- | --- |
| 这事到底能不能成？QuickJS 还是 Hermes？ | [docs/feasibility/report.md](docs/feasibility/report.md) |
| 补齐 Node API 要多少人月？上游怎么同步？ | [docs/feasibility/porting-estimate.md](docs/feasibility/porting-estimate.md) |
| 代码怎么组织？包怎么分？ | [docs/architecture/overview.md](docs/architecture/overview.md) |
| 移动端 UI/功能怎么适配？ | [docs/architecture/mobile-adaptation.md](docs/architecture/mobile-adaptation.md) |
| 我要改代码，规则是什么？ | [AGENTS.md](AGENTS.md) |
| 全部文档 | [docs/README.md](docs/README.md) |

## 一句话结论

> 引擎不是瓶颈，平台层才是。QuickJS 语言层够用（Hermes 缺 async 迭代器），
> 真正的工作量是把 **23 个 node 模块 / 134 个 API** 在移动端重新实现一遍（≈13.8k 行，5–6 人月）。
> 架构上可行，因为 DSH 的 capability seam 让"换宿主 = 换 provider"。

## 三道铁律（CI 强制）

```bash
node scripts/verify-upstream-pristine.mjs   # 上游 20,410 个文件一个字节都没改
node scripts/check-layering.mjs             # 依赖单向：runtime → host → bridge → providers → profile
node build/alias-map.mjs                    # 23 modules / 0 unmapped
node scripts/check-profile-rows.mjs         # profile 的 199 个行 id 仍存在于上游
node scripts/check-profile-composition.mjs  # 分层 patch 组合：行 id / 包声明 / flag 登记
node scripts/check-links.mjs                # 文档链接全部可达
node scripts/check-workspace-layout.mjs     # 根目录无临时文件，原始日志只在 logs/runtime/
node scripts/check-worklog.mjs              # 日志格式与索引一致
```

## 目录

```
AGENTS.md              仓库规则（先读）
docs/                  可行性 / 架构 / 指南
logs/                  每个任务一篇工作日志 + 索引
packages/host/         Node 兼容层，一模块一包；manifest.json 是唯一映射表
packages/bridge/       原生桥 IDL（TS/Kotlin/Swift 同源）
packages/providers/    6 个移动 provider（替换实现）
packages/plugins/      Host 侧定制插件（新增能力）
packages/client/       浏览器侧定制插件（UI 适配）
packages/profile-mobile/  唯一允许出现上游插件名的地方
packages/runtime-txiki/   QuickJS+libuv 的固定版本与交叉编译
apps/                  Android / iOS 壳
build/ scripts/ tests/ 打包、门禁、契约与冒烟
upstream/              上游克隆（只读） + 分析证据 + 引擎实测
```

## 快速开始

```bash
node scripts/fetch-upstream.mjs       # 拉上游克隆（45 MB）
node scripts/verify-upstream-pristine.mjs --record
node build/alias-map.mjs              # 看当前实现进度
```

## 当前进度

| 项 | 状态 |
| --- | --- |
| 可行性 + 引擎实测 | ✅ 完成 |
| 仓库骨架 + 5 道门禁 | ✅ 完成 |
| 23 个移动闭包 `node:*` 模块 | ✅ manifest 23/23 映射；平台限制与语义按分层测试核实 |
| 双引擎 host 层 | ✅ Node / QuickJS 15 规格通过；Android 另含原生异步上下文与真实 npm AgentLoop 测试 |
| Android Web profile | ✅ 独立 fixture 应用 UID 启动，认证、工作区、会话首次写入、双 WebSocket 协议通过 |
| 移动插件与 provider | ✅ 自有搜索、文件树、附件、网页抓取、能力策略按实际 npm 组合装配；未验收能力仍保持开放 |
| Android 浏览器交互 | ✅ Java策略71项断言；WebView159外链8项；真实系统picker取消/两文件SHA校验/上传receipt闭环通过 |
| txiki / APK arm64 构建 | ✅ 已完成；x86 AVD的ARM64转译规格通过，真实ARM64设备仍待验证 |
| iOS 壳 | ⏳ 未开始，未宣称支持 |

当前证据与未完成项见[缺口验证进度](ISSUES/2026-11-26-plugin-capability-gaps.md)及[无人值守集成日志](logs/2026-12-12-unattended-continuation.md)。上游完整双引擎 Vitest 契约执行器仍未实现，`test:contract` 会明确失败，不以未执行算通过。
