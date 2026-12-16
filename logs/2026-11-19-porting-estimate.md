---
task: 量化补齐 Node API 的工作量与上游同步方案
date: 2026-11-19
status: done
scope: analysis, docs
---

## 目标

nodejs-mobile 方案被否掉（追新 JS 特性要大量 patch，且与上游同步冲突），
所以必须回答两个问题：换引擎后要写多少代码？怎么保证以后能一直跟上游走？

## 做了什么

- 用 `derive-mobile-profile.cjs` 从 base + web-app 两个 bundle patch 推出移动端的行级决策（203 行）。
- 以 KEEP+SWAP 行为根做 workspace 依赖闭包，再剔除被 provider 替换掉的包：249 → 241 个包、1,961 个文件。
- 写脚本统计闭包内的运行期 API 面：**23 个 node 模块 / 134 个 API**（含每个模块的具体函数名清单）。
- 按"在 txiki.js 之上"而非"裸 QuickJS"建模，估算 LOC 与人月。

## 验证

- `node build/alias-map.mjs` → `23 modules used by the mobile closure, 0 unmapped`，
  与 API 面统计的模块数一致（这条路验证了两套独立统计的交叉一致性）。
- 估算：兼容层 ≈ 13,800 行；含原生桥与流水线共 5–6 人月（Android+iOS），仅 Android 裁剪版 ≈ 3 人月。

## 遗留

- `AsyncLocalStorage` 在 QuickJS 上没有等价原语，只能手动传播或语义降级——这是唯一可能要动上游的地方。
- txiki.js 无官方移动端支持，交叉编译是最不确定的一步（已列为第 1–3 天要验证的事）。
- 早期我说过"Android MVP 3–4 人月"，那是按保留 Node 估的；换引擎后已修订为 5–6 人月。