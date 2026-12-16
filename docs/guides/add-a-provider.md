# 指南：新增一个移动 provider

以 `session-query-mobile` 为例（替换 `node:sqlite` 支撑的会话全文检索）。

## 1. 读服务定义（只读上游）

```bash
# 服务定义在接口包里，实现在 provider 包里
ls upstream/dsh/packages/session/session-query/src
ls upstream/dsh/packages/session/session-query-sqlite/src
```

看 `session-query/src/index.ts` 里的 `Service` 声明——那是你要实现的接口。
**只看接口，不要抄实现**：SQLite 的 schema 是你的，不是它的。

## 2. 建包

```
packages/providers/session-query-mobile/
├── package.json   deps: { "@dshm/bridge": "workspace:*" }   peer: { "@deepseek-ai/dsh-session-query": "*" }
└── src/index.ts
```

```ts
import { bridge } from '@dshm/bridge'

export const name = 'session-query-mobile'

export function createSessionQuery(config: { databasePath: string }) {
  const db = bridge().sqlite.open(config.databasePath)   // 平台 SQLite
  return {
    async search(query: string, limit: number) { /* ... */ },
    async stat(sessionId: string) { /* ... */ },
  }
}
```

## 3. 接到 profile

`packages/profile-mobile/cordis.patch.yml` 里对应那一行：

```yaml
- insert:
    - id: session-query-sqlite
      name: '@dshm/provider-session-query-mobile'
```

注意 **id 不变**，只换实现包——这样上游的其它行按 id 找到的还是同一个位置。

## 4. 验证

```bash
node scripts/check-layering.mjs        # provider 只能依赖 bridge
node scripts/check-profile-rows.mjs    # 行 id 仍存在于上游
node tests/smoke/run.mjs               # 冒烟里加一条检索断言
```

## 判据：这个能力该不该做成 provider

| 是 | 否 |
| --- | --- |
| 上游把它定义成 Service（`ctx.xxx`） | 上游只是在函数里直接 `import 'node:fs'` |
| 换平台要换实现（SAF vs POSIX） | 纯计算 |
| 需要在移动端禁用（iOS 无 PTY） | 所有平台行为一致 |
