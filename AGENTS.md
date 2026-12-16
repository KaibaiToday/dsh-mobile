# AGENTS.md

给在本仓库工作的自动化代理（以及人类）的规则。**先读完这一页再动手。**

## 这个仓库是什么

把 DeepSeek Harness（一个 Node.js/TypeScript 的 agent harness）移植到移动端的工程。
宿主引擎是 QuickJS（经由 txiki.js：QuickJS-ng + libuv），不是 Node。

- 上游代码在 `upstream/dsh/`，**只读**，只用于分析、契约测试和对照。
- 我们自己的代码在 `packages/`、`build/`、`scripts/`、`tests/`。
- 发布产物的依赖来自 **npm 上的 `@deepseek-ai/dsh`**，不是 `upstream/dsh/` 那份克隆。

## 四条铁律

### 1. 不许改上游

`upstream/dsh/` 下任何一个字节都不能变。需要改行为时：

- 加一个 Cordis 插件（`packages/providers/*`），或
- 在 `packages/profile-mobile/patches/*.patch.yml` 里按行 id 覆盖配置，或
- 在 `packages/host/*` 里实现 Node 语义。

```bash
node scripts/verify-upstream-pristine.mjs    # upstream pristine OK
```

违反这条，上游同步就从"改版本号"退化为"每次 rebase"——这正是 nodejs-mobile 方案被否掉的原因。

### 2. 依赖只能单向

```
runtime-txiki (0) → host-* (1) → bridge (2) → providers-* (3) → profile-mobile (4)
```

- `host-*` 不知道 DSH 的存在，**不许** import `@deepseek-ai/dsh-*`。
- `bridge` 只有接口和注入点，没有平台代码、没有业务逻辑。
- 只有 `profile-mobile` 允许出现上游插件名。
- 反向 import 一律失败。

```bash
node scripts/check-layering.mjs             # layering OK
```

### 3. 每个 `node:` 模块都要在映射表里登记

`packages/host/manifest.json` 是唯一的 `node:*` → 实现映射。新增/修改导入面时同步它，否则门禁会红。

```bash
node build/alias-map.mjs                    # 23 modules / 0 unmapped
```

### 4. 构建工具只从配置来，不碰 PATH

编译依赖全部装在 `.toolchain/` 内，路径由 `.toolchain/toolchain.json` 描述。脚本**不读也不写 PATH**，
不做任何全局安装——这样卸载就是删一个目录，也不会打乱机器原有环境。

```bash
node scripts/toolchain.mjs                  # 当前解析出的工具路径与版本
```

## 目录地图

| 路径 | 放什么 | 不许放什么 |
| --- | --- | --- |
| `upstream/dsh/` | 上游克隆（gitignored，脚本拉取） | 任何修改 |
| `.toolchain/` | cmake/ninja/python、NDK、Android SDK、txiki.js 源码与构建树（gitignored） | 任何进版本库的东西 |
| `upstream/analysis/` | 依赖面分析脚本与报告、上游基线 | 业务代码 |
| `upstream/experiments/` | 引擎二进制缓存与实测结果 | 生产代码 |
| `packages/host/core-*/` | 一个 `node:` 模块的实现 | 平台相关代码 |
| `packages/bridge/` | 原生能力 IDL + 注入 | 业务逻辑 |
| `packages/providers/*/` | 实现 DSH 服务定义的 provider | 改消费者、import host 内部 |
| `packages/plugins/*/` | Host 侧定制插件：工具、prompt 段、命令 | 原生桥、改上游插件源码 |
| `packages/client/*/` | 浏览器侧定制插件：占槽位、布局、主题 | 原生桥、`@dshm/host-*` |
| `packages/profile-mobile/patches/` | 分层 patch：00 替换 / 10 屏蔽 / 20 适配 / 30 新增 | 具体实现 |
| `packages/profile-mobile/features.yml` | 构建期 flag 登记表 | 未登记的 flag |
| `packages/runtime-txiki/` | 运行时的固定 SHA 与构建说明 | JS 代码 |
| `apps/android`, `apps/ios` | 原生壳、JNI/Swift 桥实现 | 业务 JS |
| `build/` | 别名表、打包、字节码 | 手写业务代码 |
| `scripts/` | 门禁与工具脚本 | 运行时依赖 |
| `tests/contract`, `tests/smoke` | 借用上游测试、冒烟 | 新的期望值 |
| `docs/` | 结论、架构、指南 | 会过期的截图 |
| `ISSUES/` | 本地问题记录与原始报告（gitignored，不发布） | 依赖它的仓库内链接、发布文档 |
| `.tmp/` | 临时探针、测试 scratch、一次性编译输出（gitignored） | 可提交产物、长期日志、秘密 |
| `logs/` | 每个任务一篇日志 + 自动索引；本机原始日志只在 `logs/runtime/YYYY-MM/`（gitignored） | 手改 `INDEX.md`；在 `logs/` 根或仓库根写 `*.log`/`*.out` |

## 临时文件与日志：根目录不是草稿纸

仓库根目录只保留源码入口、配置、说明和明确的项目目录。**除根目录已有的受版本控制文件外，不得在根目录新建或遗留临时文件、临时目录、日志、截图、抓包或备份。**

- **临时文件统一进 `.tmp/`**：一次性的探针脚本、patch 实验、抓包/截图、测试 scratch、临时编译输出与备份放到 `.tmp/<task-slug>/`，它整体 gitignored。脚本和测试用 `scripts/workspace-paths.mjs` 的 `createTempDir()` / `TMP_ROOT`，不要恢复到 `.probe-tmp*` 或 cwd 相对路径。任务结束删掉不再需要的临时内容。
- **原始日志统一进 `logs/runtime/YYYY-MM/`**：build、emulator、npm、smoke、dev-web、测试运行等原始输出，写到 `logs/runtime/YYYY-MM/<name>.log`；可用 `scripts/workspace-paths.mjs` 的 `runtimeLogPath()`，或先 `mkdir -p` 再重定向。此目录除 `README.md` 外 gitignored，**不要提交**。根目录和 `logs/` 根目录不得新增 `*.log` / `*.out`。
- **工作日志仍在 `logs/`**：只有 `logs/YYYY-MM-DD-<slug>.md` 和 `logs/INDEX.md` 是受版本控制的正式记录；不要把它们移进 `logs/runtime/`。
- **不要隐藏垃圾**：不要新增 ignore 规则让根目录临时文件“消失”，也不要把一次性探针直接当正式测试提交。要保留的结论写进 tracked tests、docs 或工作日志。
- **收尾自查**：运行 `node scripts/check-workspace-layout.mjs` 应为 `workspace layout OK`；`git status --short` 不应出现意外的根目录条目。

## 动手前后的固定动作

**每个任务结束时必须写一篇日志**（见下面"任务收尾"），这是本仓库唯一不可跳过的收尾动作。

```bash
# 改之前：确认基线是绿的
node scripts/check-layering.mjs
node scripts/verify-upstream-pristine.mjs
node build/alias-map.mjs
node scripts/check-profile-rows.mjs
node scripts/check-profile-composition.mjs
node scripts/check-links.mjs
node scripts/check-workspace-layout.mjs

# 改之后：同样门禁 + 相关测试
node --test packages/host/<pkg>            # 单包单测
node tests/contract/run.mjs <upstream pkg> # 契约测试
node tests/smoke/run.mjs                   # 冒烟
```

## 写代码的约定

- TypeScript strict，ESM，`type: module`，导入带扩展名（`./x.ts`）。
- 每个 host 包只暴露 `exports` 里声明的入口，内部文件不跨包引用。
- 不用 `any`；不确定的类型用 `unknown` 再收窄。
- 公开导出必须有 JSDoc 一行说明**为什么**存在，而不是重复函数名。
- 错误：对外保持 Node 的 `code` 语义（`ENOENT`/`EACCES`/`ENOTSUP`），不要抛原生异常字符串。
- 原生桥调用只能走 `bridge()`，不许直接摸 `globalThis.__dshmNative`。
- iOS 上不存在的能力（`process.spawn` 等）**显式**抛 `ENOTSUP`，并在 `native-bridge.md` 的能力表里标注。

## 提交信息

```
<scope>: <祈使句，英文，小写开头>

scope ∈ host | bridge | provider | profile | build | docs | test | chore
```

例：`host: implement node:path posix+win32`、`provider: add SAF-backed fs provider`。

## 常见任务

### 实现一个 `node:` 模块

1. `packages/host/manifest.json` 里把状态从 `todo` 改成 `wip`。
2. 建 `packages/host/core-<name>/src/index.ts`，按 manifest 里列的 API 逐个实现。
3. 写 `packages/host/core-<name>/test/*.test.ts`，用 Node 的同名行为做对照。
4. 跑 `node build/alias-map.mjs` 确认被计入，`node --test` 通过后改 `done`。

### 新增一个 provider

1. 先读 `upstream/dsh/packages/<group>/<pkg>/src/index.ts` 里的 Service Definition（只读）。
2. 建 `packages/providers/<name>/src/index.ts`，实现该接口，依赖只允许 `@dshm/bridge`。
3. 在 `packages/profile-mobile/patches/00-providers.patch.yml` 里把对应行换成你的包名。
4. 跑 `node scripts/check-profile-rows.mjs` 确认行 id 仍有效。

### 升级上游

见 [docs/guides/upgrade-upstream.md](docs/guides/upgrade-upstream.md)。三步：改版本号、跑别名覆盖率、跑契约测试。

## 任务收尾：写工作日志

每个任务结束前，在 `logs/` 下写一篇 `YYYY-MM-DD-<slug>.md`。没有日志的任务视为没做完。

```bash
node scripts/new-worklog.mjs my-task-slug   # 生成骨架（自动带当天日期）
# 填：目标 / 做了什么 / 验证 / 遗留
node scripts/log:index                      # 重写 logs/INDEX.md
node scripts/check:worklog:strict           # 源码比日志新就失败
```

| 要求 | 说明 |
| --- | --- |
| 文件名 | `YYYY-MM-DD-<slug>.md`，slug 小写字母/数字/连字符 |
| front-matter | `task` / `date` / `status`（`done` \| `partial` \| `blocked`） |
| 正文四小节 | `## 目标` / `## 做了什么` / `## 验证` / `## 遗留` |
| 验证一节 | 贴**实际命令与关键输出**，不要写"测试通过" |
| 遗留一节 | 没做完的、有风险的、下次先看的；没有就写"无" |
| 工作区收纳 | 临时文件只在 `.tmp/`；原始日志只在 `logs/runtime/YYYY-MM/`；根目录无新增临时文件 |

写"为什么"和"踩了什么坑"，不写"完成了 XX 功能"——后者看 git diff 就知道。

## 适配只有三个动作

| 动作 | 落在哪 | 举例 |
| --- | --- | --- |
| 屏蔽 | `patches/10-disable.patch.yml`（恒久）/ `patches/20-adapt.patch.yml`（flag 门控） | 手机不要 terminal、不要 Office |
| 替换 | `packages/providers/*` + `patches/00-providers.patch.yml` | fs、subprocess、sqlite、webserver |
| 新增 | `packages/plugins/*`（Host 侧）/ `packages/client/*`（浏览器侧）+ `patches/30-extend.patch.yml` | 手机 prompt、移动布局 |

细节见 [docs/architecture/mobile-adaptation.md](docs/architecture/mobile-adaptation.md)。
UI 适配一律**占槽位**（`ctx.slots.register`），不改上游组件。

```bash
node scripts/check-profile-composition.mjs   # 行 id / 包声明 / flag 登记
```

## 硬禁忌

| 禁止 | 为什么 |
| --- | --- |
| 改 `upstream/dsh/` | 破坏零 patch 契约 |
| 在 `host-*` 里 import `@deepseek-ai/dsh-*` | 破坏分层，兼容层不再可单测 |
| 新增 `node:*` 用法却不更新 manifest | 门禁失明，运行时才炸 |
| 提交二进制（`.exe`/`.dll`/`.a`/`.tar.gz`） | 仓库膨胀；用 `scripts/fetch-upstream.mjs` 与 CI 构建 |
| 在 `tests/contract` 里写新期望 | 契约的定义是"与上游行为一致"，不是"我觉得应该这样" |
| 用 `if (platform === 'ios')` 散落判断 | 平台差异只能出现在 bridge/provider 层 |
| 复制上游插件源码改一版 | 上游一升级就分叉；用屏蔽+新增插件替代 |
| 在 patch 里用未登记的 feature flag | `check-profile-composition` 会红，且默认构建会静默少能力 |
| 修改机器 PATH 或做全局安装 | 工具链必须留在 `.toolchain/`，路径走配置文件；见铁律 4 |
| 任务结束不写日志 | 下次接手的人（或 agent）不知道你为什么这么改、验证过什么、留了什么坑 |
| 在仓库根目录新建或遗留临时文件/脚本/日志/截图 | 根目录只保留源码入口与明确目录；临时文件放 `.tmp/<task-slug>/`，原始日志放 `logs/runtime/YYYY-MM/` |
| 在仓库根或 `logs/` 根写 `*.log`/`*.out` | 原始日志只允许落在 `logs/runtime/YYYY-MM/`，且不提交；正式记录只有 `logs/*.md` |
| 把 `.tmp/`、`logs/runtime/` 的内容或一次性探针提交 | 这些是本机临时物；结论写进 tracked tests、docs 或工作日志 |

## 当前状态

| 项 | 状态 |
| --- | --- |
| 可行性与工作量 | 已完成（[docs/feasibility/](docs/feasibility/)） |
| 仓库骨架与门禁 | 已完成（含工作日志门禁） |
| 23 个闭包 host 映射 | manifest 23/23；不是全量Node API支持，Worker/subprocess等明确ENOTSUP |
| host验证 | Node+QuickJS 15规格通过；Android另验async-context、真实npm AgentLoop goal与mobile fetch消费者 |
| provider | fs-mobile运行路线、mobile-web-fetch、attachment-mobile、workspace-files-mobile已接入；完整能力逐项验收 |
| 自定义插件 | `plugin-mobile-prompt`（可用）、`client-ui-mobile-shell`（骨架） |
| `runtime-txiki` 交叉编译 | 已完成（arm64-v8a + x86_64，NDK r27c） |
| Android 模拟器验证 | 应用UID真实协议、原生TLS/断连、WebView外链已取得证据；文件picker取消/多选/上传receipt闭环通过，真机/OEM等边界见同日日志 |
| Android / iOS 壳 | Android壳可运行；iOS未开始 |
