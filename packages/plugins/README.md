# packages/plugins — 移动端功能定制插件

这里放**Host 侧**的定制插件：新的工具、prompt 段、命令、事件监听。它们和上游插件同构，
通过 profile 的普通行挂载（不是 `dsh.client` 行）。

## 最小形态（照抄上游最小插件）

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'

export const name = 'my-plugin'      // Loader 身份
export const inject = ['systemPrompt'] // 依赖的服务，解析完才 apply
export function apply(ctx: Context): void { /* 注册效果 */ }
```

## 三条规则

1. **加能力用新增，改行为用配置**。想改模型看到的东西，优先在 `20-adapt.patch.yml` 里 disabled 掉上游那一行，
   再用自己的插件补上；而不是 fork 上游插件。
2. **效果必须可逆**。Cordis 卸载插件时会回滚注册，所以别在 `apply` 里写全局状态。
3. **依赖只到服务定义，不到实现**。`peerDependencies` 里写 `@deepseek-ai/dsh-system-prompt`（接口包），
   不写 `@deepseek-ai/dsh-session`（实现包）。

## 现有

| 包 | 作用 | 状态 |
| --- | --- | --- |
| `mobile-prompt` | 手机形态的 system prompt 段（短回复、URI 原样使用、可中断） | 已实现 |