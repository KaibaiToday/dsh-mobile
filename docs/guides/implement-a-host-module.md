# 指南：实现一个 `node:*` 模块

以 `node:path` 为例（tier 0，约 400 行）。

## 0. 先看要做什么

```bash
node -e "const m=require('./packages/host/manifest.json');console.log(m.modules['node:path'])"
```

输出给出这个模块必须覆盖的 API 清单——**这就是验收标准**，不要凭记忆加或减。

## 1. 登记

把 manifest 里 `node:path.status` 从 `todo` 改成 `wip`，否则 `build/bundle.mjs` 会拒绝出包（这是故意的）。

## 2. 建包

```
packages/host/core-path/
├── package.json      { "name": "@dshm/host-path", "exports": { ".": "./src/index.ts" } }
└── src/
    ├── index.ts      posix 实现（移动端只用这个）
    └── win32.ts      仅当 upstream 代码读 path.win32 时需要
```

## 3. 用 Node 做对照

兼容层的验收不是"我觉得对"，而是"和 Node 一样"：

```ts
// packages/host/core-path/test/against-node.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as host from '../src/index.ts'
import * as node from 'node:path'

const cases = [['/a/b/../c', ...], /* ... */]
for (const [input] of cases) {
  test(input, () => assert.equal(host.normalize(input), node.normalize(input)))
}
```

这套模式对 `fs` 错误码、`stream` 背压、`crypto` 输出同样适用。

## 4. 收尾

```bash
node --test packages/host/core-path
node build/alias-map.mjs        # 覆盖计数上升
# manifest 里改回 done
node build/bundle.mjs           # 现在才会出包
```

## 常见坑

| 坑 | 后果 |
| --- | --- |
| 只实现 named export，忘了 default | 上游 `import fs from 'node:fs'` 拿到 undefined |
| 抛 `new Error('ENOENT')` 而不是带 `code` 的属性 | 上游按 `err.code` 分支的逻辑全走错 |
| 异步函数同步抛错 | `await` 的调用栈形状和 Node 不一致，测试偶发失败 |
| `Buffer` 返回 `Uint8Array` | `instanceof Buffer` 判断失败 |
