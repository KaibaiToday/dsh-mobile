---
task: 追查同步 API 为何没出现在公开 tjs 上
date: 2026-11-20
status: blocked
scope: runtime
---

## 目标

上一轮把 7 个同步文件函数编进了 tjs，但设备上 `tjs.readFileSync` 仍是 undefined。查清原因。

## 做了什么

逐条查证，每步都留了输出。

### 查证过程

1. 设备上探测公开 API 面：
   ```
   tjs.makeDir: function        tjs.mkdir -> undefined
   internal import failed: module 'tjs:internal/core' is not exposed to user code
   ```
2. 设备二进制与本地构建**一致**（32584392 字节，时间戳吻合），排除推送失败。
3. `.toolchain/txiki.js/src` 里确实有我加的代码（`mkdirSync` 出现 3 次）。
4. **`makeDir` 在整个源码树里 0 次命中**（只在 libuv/sqlite 的 deps 里）。
5. `vm.c:583-585`：
   ```c
   qrt->builtins.internal_core = core;
   tjs__bootstrap_core(ctx, core);   // 所有 mod_*_init 都作用于这个 core
   ```
   `tjs__bootstrap_core` 建的是**内部**命名空间。

## 验证

见下文的实测输出（API 面探测、二进制一致性、源码检索、`vm.c` 阅读）。

## 结论

**公开的 `tjs` 对象不是 C 直接建的，而是 JS 层（`src/bundles/c/core/core.c` 里的预编字节码）
对 `tjs:internal/core` 做的一次白名单重导出**——所以名字才会是 `makeDir`/`remove`/`readDir`
而不是源码里的 `mkdir`/`unlink`/`readDir`。

推论：

- 我加的同步函数**在内部命名空间里是存在的**（字符串在二进制中可见），
  但不在那份 JS 白名单里，所以用户代码取不到；
- `tjs:internal/core` 对用户代码不开放（已被证实）；
- 那份 JS 白名单的**源码不在这棵树里**（`core.c` 是字节码，`makeDir` 全树 0 命中）。

另外两条路也已排除：

- QuickJS 的 `std` / `os` 模块**没有编进 tjs**（`could not load 'std'`）。

## 遗留：三条可行路线（需要决策）

| 路线 | 做法 | 代价 |
| --- | --- | --- |
| A | 找到 `core.c` 字节码的 JS 源（在别的仓库/分支），在那份白名单里补同步函数 | 最干净，但要先把生成链找出来 |
| B | 改 `vm.c`：在 JS 层建完对象后，把 `internal_core` 上的 `*Sync` 复制到 `globalThis.tjs` | 完全可控，但要在 native 里 hack 全局对象 |
| C | 放弃同步 fs，回到"让 DSH 接受异步初始化" | 违反零 patch，已否决 |

我倾向 **B**：改动小、语义明确、不依赖树外源码。具体点是在 `tjs__bootstrap_core` 之后、
`globalThis.tjs` 赋值之后各插一段，把 `*Sync` 系列挂上去。

## 另一件必须记的事

**`types/*.d.ts` 与实际运行时不一致**（类型写 `mkdir`，实际是 `makeDir`）。
`packages/providers/fs-mobile/src/tjs-fs.ts` 按类型定义写，名字全错，需要按实测改名。
教训要写进 AGENTS.md：集成第三方运行时时，以**实测 API 面**为准。