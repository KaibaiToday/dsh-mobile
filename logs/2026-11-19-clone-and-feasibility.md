---
task: 克隆上游并验证 QuickJS / Hermes 可行性
date: 2026-11-19
status: done
scope: feasibility, engines
---

## 目标

回答"能不能把 DSH 跑到手机上"。这个问题的诱惑是直接讨论引擎，但真正的成本在 Node 平台层，
所以先要拿到代码、量出依赖面，再用实测代替猜测。

## 做了什么

- 克隆：`git` / `curl` 在本机因 schannel 证书问题全部失败（`SEC_E_NO_CREDENTIALS`），
  改用 Node 的 fetch 走 OpenSSL 通道拉 codeload tar.gz，解压到仓库根（后迁至 `upstream/dsh/`）。
- 量化依赖面：写 `upstream/analysis/node-surface.cjs`，统计出 929 处 `node:` 导入、149 个包、
  248 个纯 JS 包、12 个原生 N-API 包、284 处平台分支。
- 取引擎：quickjs-ng 0.18.0 的 Windows 二进制；Hermes 官方 release 的 `hermes-cli-windows`。
  发现 v0.13.0 的 release 资产解压后仍是 0.12.0 DEBUG 构建（已记录）。
- 测试：一致性用例 + 同源基准，逐特性写成单文件（避免 `eval` 与解析器限制互相污染）。

## 验证

- QuickJS：async 生成器、`for await`、私有字段、静态块、`import.meta`、动态 import、TLA 全通过；
  缺 `Intl`、定时器、`TextEncoder/URL/AbortController/fetch`、`structuredClone`。
- Hermes 0.12：async 生成器、`for await...of`、`Symbol.asyncIterator`、私有字段、import.meta 全部不支持。
- 基准（5MB JSON 解析）：Node 25.4ms / QuickJS 98.3ms / Hermes 80.0ms；正则替换 8–10 倍差距。
- 结论：QuickJS 是合适的宿主，Hermes 的 `Symbol.asyncIterator` 缺失是架构级阻塞。

## 遗留

- 没有 C/C++ 工具链、没有 Android SDK，只有预编译二进制与桌面基准，**没有真机数据**。
- React Native 内置的新版 Hermes 未验证（比 0.12 新，私有字段可能已支持），上真机时要先测这一项。
- Hermes 数字来自 DEBUG 构建，偏悲观 2–4 倍。