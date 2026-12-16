---
task: 真实 DSH 在 QuickJS 下完成打包并成功加载
date: 2026-11-19
status: partial
scope: host, build, integration
---

## 目标

不再靠猜"还缺什么模块"，而是直接拿真实依赖图去问 esbuild。这一步的产出是一个客观的工作队列。

## 做了什么

- 从 npm 安装 `@deepseek-ai/dsh@0.2.2-rc.5`（582 个包，317 个 `@deepseek-ai/*`），与克隆版本一致。
- `build/bundle-dsh.mjs`：以 `@deepseek-ai/dsh/profile-boot` 为入口，用 manifest 生成**绝对路径**别名
  （包名别名不可行——`@dshm/*` 并没装进 node_modules），并记录每个 `node:` 导入及其导入方。
- 按上述清单补齐 14 个模块：`assert`（33 个导入方，最大缺口）、`console`、`querystring`、
  `timers`、`stream/web`、`worker_threads`、`diagnostics_channel`、`sqlite`，
  以及 `net`/`http`/`https`/`http2`/`tls`/`dns`/`child_process` 的**显式 ENOTSUP 桩**。
- `packages/runtime-txiki/src/process.ts`：`process` 全局垫片（env/argv/cwd/platform/hrtime/nextTick）。
- `build/make-launcher.mjs`：生成"先装全局、再 import 打包产物"的启动器——顺序不能反，
  因为 bundle 在模块求值时就会捕获 `process`。

## 验证

```
$ node build/bundle-dsh.mjs
bundled: dist-dsh/dsh.mjs  1.6 MB
node: modules the real graph reaches: 30
  implemented : 30
  missing     : 0

$ cd dist-dsh && qjs launch.mjs
EXIT=0        # 裸 QuickJS 下加载并运行，无报错
```

这是本项目第一个"真实 DSH 代码在 QuickJS 上跑起来"的证据：整个依赖图、30 个 node 模块全部由我们
的实现替换后，模块求值阶段没有任何异常。

工作队列（由真实依赖图给出，不是猜的）：

| 模块 | 导入方 | 处理 |
| --- | --- | --- |
| `assert` | 33 | 完整实现（strict 面为默认） |
| `net` / `http` / `https` / `http2` / `tls` / `dns` / `child_process` | 13 | 显式 ENOTSUP，写明替代路径 |
| `worker_threads` | 2 | 进程内回退（保留消息语义，放弃隔离） |
| `diagnostics_channel` | 2 | 真实实现（成本低，让可观测性代码路径正常） |
| `sqlite` | 2 | provider 化（平台有 SQLite，缺的是桥绑定） |
| `console` / `querystring` / `timers` / `stream/web` | 4 | 完整实现 |

踩到的坑：

1. **包名别名不可行**。`alias: { 'node:fs': '@dshm/host-fs' }` 会报 "couldn't be resolved"，
   因为 `@dshm/*` 不在 node_modules 里；必须映射到源文件绝对路径。
2. **`node:stream/web` 这类子路径**会被当成 `path + '/web'` 去读目录，需要单独的别名条目。
3. **单引号字符串被英文撇号截断**（`platform's job`），导致 esbuild 报 `Expected ")"`。
   这类错误信息完全指不到真正原因，只能看行号。
4. **`node:fs` 同时导出示同步与异步 API**，我只导了同步，bundle 报 21 个 "No matching export"。
5. **qjs 按 cwd 解析相对导入**，所以启动器必须在 `dist-dsh/` 目录下执行。

## 遗留

**能加载 ≠ 能启动**。现在还跑不出一个会话，缺口很明确：

1. `profile-boot` 只是导出函数，没有真正的调用方——需要写引导代码去调 `runProfile`
   并传入 profile 名与 patch。
2. **所有 provider 仍为空**：`setFileSystemProvider` / `setEntropySource` / `setZlibProvider` /
   `setSqliteProvider` 一个都没接，真跑起来会立刻抛 `ERR_FS_NO_PROVIDER`。
3. `worker_threads` 是进程内回退，`async_hooks` 只覆盖同步作用域——两者都会影响 agent-loop 的
   并发与追踪语义，需要在使用它们的模块上验证。
4. 尚未在 Android 上跑这个 1.6 MB 产物（桌面 QuickJS 先通过，符合"先桌面后设备"的顺序）。