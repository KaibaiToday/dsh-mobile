# 项目结构（移动端移植）

> 本文回答：按上一轮的计划，代码应该怎么组织。骨架已经建好并跑通了三个门禁命令。

## 1. 三条总原则

| 原则 | 落地方式 | 门禁命令 |
| --- | --- | --- |
| **上游零 patch** | `dsh/` 是只读参照；我们的代码全在独立包里；`node:*` 由构建期别名重定向 | `node scripts/verify-upstream-pristine.mjs` |
| **接缝优先** | provider 只实现 DSH 已定义的服务接口，不 import 上游内部实现 | `node scripts/check-layering.mjs` |
| **可裁剪** | 每个 `node:` 模块一个 host 包，未使用的打包时自然消失 | `node build/alias-map.mjs` |

这三条不是口号：三条命令都在 CI 里，违反就红。

## 2. 目录结构

```
dsh-mobile/
├── upstream/                   # 上游克隆（只读）+ 分析证据 + 引擎实测
├── AGENTS.md                   # 仓库规则（先读）
├── docs/
│   ├── architecture/           # 本文所在的架构文档
│   ├── feasibility/            # 可行性、工作量、引擎实测
│   └── guides/                 # 三个操作指南
│
├── packages/
│   ├── host/                   # ① Node 兼容层：每个 node: 模块一个包
│   │   ├── manifest.json       #    ★ 唯一映射表（node:path -> @dshm/host-path）
│   │   ├── core-events/        #    已实现（once / addAbortListener / Emitter）
│   │   ├── core-timers/        #    已实现（setTimeout 句柄 + timers/promises）
│   │   └── core-*/             #    其余 21 个待实现，manifest 里标 todo
│   ├── bridge/                 # ② 原生桥：IDL 是唯一契约，代码生成出 TS/Kotlin/Swift
│   ├── providers/              # ③ 六个移动 provider（实现 DSH 的服务定义）
│   │   └── fs-mobile/          #    SAF / document-scoped storage
│   ├── profile-mobile/         # ④ 唯一知道上游插件名的包：bundle + cordis.patch.yml
│   └── runtime-txiki/          # ⑤ QuickJS+libuv 运行时的固定版本与交叉编译产物
├── apps/
│   ├── android/                # Kotlin 壳 + JNI 入口（链接 libtjs.a）
│   └── ios/                    # Swift 壳（无 JIT / 无 fork 构建选项）
├── build/
│   ├── alias-map.mjs           #    ★ 别名表生成 + 覆盖率检查
│   ├── bundle.mjs              #    esbuild 打包（读别名表）
│   └── bytecode.mjs            #    qjsc 预编译成字节码（待建）
├── scripts/                    # 门禁：layering / upstream-pristine / profile-rows
└── tests/
    ├── contract/               # 拿上游自己的测试套件跑我们的宿主
    └── smoke/                  # 假模型跑通一个完整 turn
```

## 3. 依赖方向（单向，不可逆）

```
runtime-txiki  →  host-*  →  bridge  →  providers-*  →  profile-mobile
   (层 0)         (层 1)     (层 2)      (层 3)           (层 4)
```

- **反向 import 一律失败**。`scripts/check-layering.mjs` 会拒绝 `host-*` 引用 `bridge`、
  `bridge` 引用 `providers`，以及任何包 import `@deepseek-ai/dsh-*` 的内部实现。
  当前输出：`scanned 8 files / layering OK`。
- 为什么这么严：`host-*` 是纯 JS、可在桌面 Node 上单测；`bridge` 是接口；`providers` 才碰平台。
  层次一乱，契约测试就没法定位问题是在兼容层还是在原生实现。

## 4. 每个包做什么、不做什么

| 包 | 做 | 不做 |
| --- | --- | --- |
| `host-*` | 实现 Node 语义（返回值、错误码、事件顺序） | 不知道 DSH 的存在，不 import 上游 |
| `bridge` | 声明原生能力 IDL + 注入点 | 不含平台代码，不含业务逻辑 |
| `providers/*` | 实现 `ctx.fs` / `ctx.subprocess` / … 的服务定义 | 不改消费者，不碰 `host-*` 内部 |
| `profile-mobile` | profile 组合 + 启动入口 | 唯一允许写 `@deepseek-ai/dsh-*` 插件名的地方 |
| `runtime-txiki` | 固定 SHA、产出静态库 | 不含 JS |

## 5. `node:*` 映射：只有一张表

`packages/host/manifest.json` 是全部映射的唯一来源，由实测数据生成：

```json
{ "node:path": { "package": "@dshm/host-path", "tier": 0, "status": "todo", "apis": ["join", "resolve", ...] } }
```

- `build/alias-map.mjs` 读它生成 esbuild 别名表，**同时**扫描上游闭包，报出
  "上游用了哪些模块 / 我们实现了多少"。当前基线：

```
23 modules used by the mobile closure, 0 unmapped
coverage: 0/23 modules implemented
```

- 上游新增一个 `node:` 模块而 manifest 没有条目 → 命令以非 0 退出，CI 红。
  这就是"同步上游"的报警器：它不阻止变化，但让变化当天可见。
- `tier` 字段表示实现优先级：tier 0（path/os/util/events/buffer/timers/perf）→ 先做；
  tier 3（repl 等）→ 直接剔除。

## 6. 原生桥：IDL 一份，三端生成

`packages/bridge/src/idl.ts` 声明了全部原生能力（fs/crypto/zlib/image/process/system/webview）。
代码生成产出：

| 产物 | 给谁 |
| --- | --- |
| `src/generated.ts` | host 包调用 |
| `apps/android/.../Bridge.kt` | Kotlin 实现 |
| `apps/ios/.../Bridge.swift` | Swift 实现（`process.spawn` 直接 `ENOTSUP`）|

规则：**host 包不允许调用 IDL 之外的任何原生符号**。这样"iOS 上什么不能用"是一份可 grep 的清单，
而不是散落在代码里的 `if (platform === 'ios')`。

## 7. profile：唯一允许提上游名字的地方

`packages/profile-mobile/cordis.patch.yml` 控制挂载哪些插件。它按**上游的行 id** 覆盖，
`scripts/check-profile-rows.mjs` 校验每个 id 在上游仍然存在：

```
upstream rows: 203, our rows: 199
all profile rows still exist upstream
```

上游哪天重命名了一个插件行，这条命令会直接报出"行不存在"，而不是让移动端静默少挂一个能力。

## 8. 构建流水线

```
1. resolve    拉取并锁定 @deepseek-ai/dsh@<version>（不用 dsh/ 那份克隆打包）
2. alias      由 manifest 生成 node:* 别名表
3. bundle     esbuild 打成单个 ESM（dsh-mobile.js）
4. bytecode   qjsc 预编译成字节码（省启动时间，也避免设备上跑编译器）
5. embed      字节码 + 资源打进 APK/IPA
6. native     链接 libtjs.a，注入 __dshmNative
```

注意第 1 步：**产物用的是 npm 上的 dsh，不是仓库里的 `dsh/` 克隆**。
克隆只用于分析、契约测试和对照，保证"我们跑的就是发布版"。

## 9. 测试金字塔

| 层 | 内容 | 命令 |
| --- | --- | --- |
| 单元 | 每个 host 包自己的测试（纯 JS，桌面 Node 上跑） | `node --test packages/host/*` |
| **契约** | 拿上游 249 个闭包包自带的测试，在 Node 与 QuickJS 宿主各跑一遍，diff 行为 | `node tests/contract/run.mjs <pkg>` |
| 冒烟 | 假模型走完一个 turn：用户消息 → 流式回复 → 文件工具 → 写会话日志 | `node tests/smoke/run.mjs` |
| 引擎 | QuickJS/Hermes 特性与性能回归 | `experiments/engines/bench.js` |

契约测试是这套方案可信度的核心：**我们不写新期望，只借上游的期望**。

## 10. 版本矩阵与同步节奏

```
host 版本  ↔  dsh 版本        策略
0.1.x        0.2.2-rc.5      锁定，canary 每天拉 @next 跑契约测试
0.2.x        0.3.x           上游 minor 升级：重跑 alias 覆盖率 + 契约测试后放开
```

- 升级动作只有三步：改版本号 → `node build/alias-map.mjs` 看新增模块 → 重跑契约测试。
- canary（`.github/workflows/canary.yml`，每天 03:00）：拉 `@next`、校验上游未改动、
  校验分层、校验别名覆盖、打包、跑契约测试与冒烟。

## 11. 现在就能跑的三个门禁

```bash
node scripts/check-layering.mjs          # scanned 8 files / layering OK
node scripts/verify-upstream-pristine.mjs --record   # 记录一次基线（20410 个文件）
node scripts/verify-upstream-pristine.mjs            # upstream pristine OK
node build/alias-map.mjs                 # 23 modules / 0 unmapped / coverage 0/23
node scripts/check-profile-rows.mjs      # all profile rows still exist upstream
```

## 12. 已建成 vs 待建

| 状态 | 内容 |
| --- | --- |
| ✅ 骨架 | workspace、分层规则、上游只读校验、别名表与覆盖率、profile 行校验、CI |
| ✅ 示例实现 | `host-events`（once/addAbortListener/Emitter）、`host-timers`（setTimeout 句柄 + promises） |
| ✅ 契约 | `bridge/idl.ts`（全部原生能力声明）、`provider-fs-mobile` 骨架 |
| ⏳ 待建 | 其余 21 个 host 包、5 个 provider、`runtime-txiki` 的交叉编译、Android/iOS 壳、字节码步骤 |

## 13. 头两周的落地顺序（对应 porting-estimate §8）

| 天 | 做什么 | 用哪个门禁验证 |
| --- | --- | --- |
| 1–3 | `runtime-txiki` 交叉编译到 Android（NDK），跑通 fetch/fs/sqlite | 手动冒烟；失败则止损 |
| 4–7 | 实现 tier 0 五个包：path / os / util / buffer / events | `node build/alias-map.mjs` 覆盖率上升 |
| 8–10 | fs + crypto + module + stream 最小可用 | 契约测试：`dsh-util-*`、`dsh-session-format` |
| 11–14 | 接上 agent-loop，假 adapter 跑一个完整 turn | `node tests/smoke/run.mjs` |

这条链路通了，剩下 21 个模块就是体力活。
