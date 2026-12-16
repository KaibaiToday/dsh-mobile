# dsh-mobile

## 项目简介

[dsh-mobile](https://github.com/KaibaiToday/dsh-mobile) 是把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH，一个 Node.js/TypeScript 的 agent harness）移植到移动端的工程。宿主不再运行 Node：语言引擎换成经由 txiki.js 提供的 **QuickJS**，Node 内置模块由自有的 host 兼容层补齐，设备能力通过原生桥和 provider 注入。

当前工程已经能在 Android x86_64 模拟器上启动 **npm 发布版** DSH 的 web profile，并在真实 WebView、应用 UID 和原生桥路径上验证认证、工作区与会话持久化、文件选择/上传、WebSocket 连接和会话流程。Android 壳可运行；iOS 壳尚未开始。真实 ARM64 手机、完整上游双引擎契约执行器以及部分网络/后台能力仍在验收。

> 核心判断：引擎不是最大瓶颈，平台层才是。DSH 的 service/provider 接缝让“替换宿主”可行，但必须逐项实现并验证 Node 语义。

## 快速开始

环境要求：Node.js ≥ 22、npm。构建工具链与 Android SDK 留在仓库内的 `.toolchain/`（gitignored），不依赖全局安装，也不修改 `PATH`。

```bash
# 安装发布版依赖
npm ci

# 拉取只读上游参照（用于分析、基线校验；不参与产物打包）
node scripts/fetch-upstream.mjs
node scripts/verify-upstream-pristine.mjs

# 常用门禁与双引擎规格
npm run check
npm run test:engine
```

- `npm run check` 运行分层、上游基线、`node:*` 映射与 profile 组合、文档链接、日志/工作区布局、工作日志等仓库门禁。
- `npm run alias:check` 对应 `node build/alias-map.mjs`，用于查看 `node:*` 兼容层覆盖情况。
- Android 工具链准备、模拟器启动、APK 构建与设备冒烟见[模拟器测试指南](docs/guides/testing-on-emulator.md)及[文档索引](docs/README.md)。
- **尚未完成**：`npm run test:contract` 会按设计以非零状态退出；上游完整双引擎 Vitest 适配器尚未实现，不能把未执行的契约算作通过。

## 项目目标

1. **上游零 patch**：`upstream/dsh/` 只读，仅用于分析和对照；实际产物依赖来自 npm 的 `@deepseek-ai/dsh`，不修改或复制上游源码来适配移动端。
2. **在移动端运行真实 DSH**：以 QuickJS + txiki.js 替代 Node，补齐移动闭包所需的 `node:*` 语义，并让 DSH 的 web profile / agent runtime 在 Android 上启动。
3. **用接缝替换平台能力**：通过 `bridge` IDL 与 DSH provider 替换文件、附件、网络、图片等能力；不支持的能力明确返回 `ENOTSUP`，不伪造成功。
4. **让结论可复核**：每项能力分别记录 Node、QuickJS、Android 模拟器/转译与真机证据；区分“已实现”“已验收”和“仍待验证”。

## 项目架构

依赖只能单向流动：

```text
runtime-txiki (0) → host-* (1) → bridge (2) → providers-* (3) → profile-mobile (4)
```

| 路径 | 职责 |
| --- | --- |
| `packages/runtime-txiki/` | QuickJS/txiki.js 的固定版本与交叉编译；不含业务 JS |
| `packages/host/` | Node 兼容层：一个 `node:*` 模块一个包；`manifest.json` 是唯一映射表 |
| `packages/bridge/` | 原生能力 IDL 与注入点，只有接口，没有平台实现或业务逻辑 |
| `packages/providers/` | 实现 DSH 服务定义的移动 provider |
| `packages/plugins/` | Host 侧插件：搜索、prompt、能力策略等移动适配 |
| `packages/client/` | 浏览器侧插件：移动布局、文件操作入口等 |
| `packages/profile-mobile/` | 移动 profile 的唯一装配处；按上游行 id 应用替换/屏蔽/适配/新增 patch |
| `apps/android/` | Android 壳：Activity、WebView、原生桥与 WebView 登录/文件选择集成 |
| `apps/ios/` | iOS 壳（尚未开始） |
| `build/`、`scripts/`、`tests/` | 打包、门禁、契约 fixture、引擎/回归/设备冒烟 |
| `upstream/` | 只读上游克隆（gitignored）、依赖面分析、基线及引擎实测数据 |

关键约束：

- `host-*` 不 import `@deepseek-ai/dsh-*`；只有 `profile-mobile` 允许出现上游插件名。
- `packages/host/manifest.json` 同时驱动打包别名、覆盖率和分层检查。
- 上游源码中的 `node:*` import 不改写；构建期通过别名重定向到自有实现。
- 临时文件和测试 scratch 统一放 `.tmp/`，原始运行日志统一放 `logs/runtime/YYYY-MM/`；两者均不提交，详见 [AGENTS.md](AGENTS.md)。

## 已实现内容

| 领域 | 当前状态 |
| --- | --- |
| 可行性与引擎选择 | 已完成 QuickJS/Hermes/Node 的比较与实测，形成可复核的可行性和工作量评估 |
| 移动闭包 `node:*` 兼容层 | `manifest.json` 中 23/23 模块已实现（23 done）；Node/QuickJS 15 组规格通过 |
| Android 运行时 | txiki.js 完成 arm64-v8a / x86_64 交叉编译；x86_64 模拟器实测通过，ARM64 转译路径有通过记录，真实 ARM64 设备仍待验证 |
| Android Web profile | 在应用 UID 隔离 fixture 中跑通认证、工作区、会话持久化、双 WebSocket、控制 RPC 等协议 |
| WebView 与文件流程 | 原生登录/外链交接、系统 picker 取消与多选、文件 SHA-256 校验、真实 File 上传与 receipt 闭环已实测 |
| 移动 provider 与插件 | `fs-mobile`、`attachment-mobile`、`mobile-web-fetch`、`workspace-files-mobile`；搜索、prompt、能力策略及浏览器侧文件操作插件已接入实际组合 |
| 原生桥与运行时能力 | fs、crypto、zlib、图片、进程、系统和 WebView 等通过 IDL/桥接入；不支持能力显式返回 `ENOTSUP` |
| 构建与验证 | 可构建、签名 arm64/x86_64 APK；仓库门禁、Node/QuickJS 双引擎规格、JVM/Java 回归及设备冒烟均有记录 |

**仍未完成或仍有限制**：iOS 壳未开始；Office 支持按决定暂缓；真实 ARM64 手机与 OEM/云 provider、部分后台与 Worker 迁移、native fetch 的硬预算/真实出站 HTTPS/代理仍需专项验收。`test:contract` 尚未形成完整双引擎执行证据，因此不会报告为通过。当前证据与未完成项以[工作日志索引](logs/INDEX.md)和[无人值守集成日志](logs/2026-12-12-unattended-continuation.md)为准。

## 其他文档链接

| 文档 | 内容 |
| --- | --- |
| [文档索引](docs/README.md) | 全部可行性、架构、指南与日志入口 |
| [可行性报告](docs/feasibility/report.md) | QuickJS/Hermes 选择、技术路线与风险 |
| [移植工作量评估](docs/feasibility/porting-estimate.md) | 兼容层 API 范围、人月估算与上游同步策略 |
| [移动端适配](docs/architecture/mobile-adaptation.md) | 屏蔽、替换、新增三类适配动作分别落在哪里 |
| [原生桥](docs/architecture/native-bridge.md) | 证书、IDL、注入点与平台能力边界 |
| [调试指南](docs/guides/debugging.md) | 分层定位、探针方法、症状对照与日志规范 |
| [模拟器测试指南](docs/guides/testing-on-emulator.md) | 工具链、模拟器、引擎冒烟和 WebView 实测流程 |
| [仓库规则](AGENTS.md) | 上游只读、依赖方向、日志与临时文件规范 |
| [工作日志索引](logs/INDEX.md) | 每个任务的决策、实际验证输出与遗留 |

> 部分早期架构与可行性文档写于项目初期，其中的进度数字和“待建”表格是当时快照；当前实现状态以本 README、最近工作日志和可重跑的门禁结果为准。
