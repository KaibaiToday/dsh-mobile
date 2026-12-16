# packages/client — 移动端 UI 定制插件

这里放**浏览器侧**的定制插件。它们和上游的 `@deepseek-ai/dsh-client-ui-*` 同构，
通过 profile 的 `dsh.client` 行进入 `window.__DSH_BOOT__`，在槽位里注册自己的渲染。

## 一个 client 插件的两半

| 半边 | 入口 | 作用 |
| --- | --- | --- |
| Host 半 | `exports['.']` | 向 Host 注册路由/注入/设置（可以什么都不做） |
| Browser 半 | `exports['./client']` | `export const inject` + `export function apply(ctx)` |

```json
"dsh": { "client": { "platform": "web", "immediately": true, "inject": ["@deepseek-ai/dsh-client-ui-slots"] } }
```

```ts
export const inject = ['slots']
export function apply(ctx) {
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ /* ... */ }))
}
```

## 三条规则

1. **只占槽位，不改上游组件**。要改行为就换掉那个槽位的占用者，而不是编辑 `ui-chat`。
2. **不 import `@dshm/host-*` 或 `@dshm/bridge`**。浏览器侧拿不到原生桥，拿得到的是 Host 的 Remote。
3. **样式走 token**。上游主题插件暴露 `--dsw-*` 变量；移动端适配靠覆盖这些变量，不靠 `!important` 打补丁。

## 现有

| 包 | 作用 | 状态 |
| --- | --- | --- |
| `ui-mobile-shell` | 移动布局：紧凑视口下的 dock 席位 | 骨架（槽位 payload 待对照 `ui-slots` 确认） |