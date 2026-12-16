# 移动端适配：屏蔽 / 替换 / 新增

移植之后真正的工作是"让它像个手机应用"。所有适配只有三个动作，每个动作有固定的落点。

| 动作 | 落点 | 判据 |
| --- | --- | --- |
| **屏蔽**（不发这个能力） | `packages/profile-mobile/patches/10-disable.patch.yml`（恒定）<br>`20-adapt.patch.yml`（按 feature flag） | 能力在手机上无意义或不可实现 |
| **替换**（换实现） | `packages/providers/*` + `00-providers.patch.yml` | 接口一样、实现要换平台 |
| **新增**（加东西） | `packages/plugins/*`（Host 侧）<br>`packages/client/*`（浏览器侧）+ `30-extend.patch.yml` | 上游没有，或上游的不合适 |

**没有第四种动作**。特别是没有"改上游插件源码"——那是被 `verify-upstream-pristine` 拦住的路。

## 屏蔽：两种强度

```yaml
# 10-disable.patch.yml —— 恒久关闭（平台根本做不到）
- id: tool-bash
  disabled: true

# 20-adapt.patch.yml —— 按构建期 flag 关闭（产品分档）
- id: ui-trajectory
  disabled: !!js "!__features.has('trajectory')"
```

为什么保留行而不是删掉：上游一旦重排插件，缺失的行会静默地按默认值回来。
留着 `disabled: true` 才能保证"我们决定关掉的东西一直关着"。

## flag 从哪来

`packages/profile-mobile/features.yml` 是 flag 登记表；`__features` 由启动入口注入：

```
DSHM_FEATURES=web-search,schedule npm run bundle
```

未列出的 flag 默认 **off**，所以默认构建是最小可用产品，分档靠叠加。

## 新增：Host 侧 vs 浏览器侧

| | Host 侧（`packages/plugins`） | 浏览器侧（`packages/client`） |
| --- | --- | --- |
| 能做什么 | 加工具、加 prompt 段、加命令、听事件 | 占槽位、换渲染、改布局、改主题 token |
| 入口 | 普通 Cordis 行 | `dsh.client` 行 + `exports['./client']` |
| 拿得到 | `ctx.tools`、`ctx.systemPrompt`、`ctx.llm`… | `ctx.slots`、`ctx.remote`、`ctx.locale`… |
| 拿不到 | 原生桥 | 原生桥、Node 能力 |
| 依赖 | 上游**接口包**（`@deepseek-ai/dsh-system-prompt`） | 上游**客户端包**（`@deepseek-ai/dsh-client-ui-slots`） |

UI 适配的正确姿势是**占槽位**而不是改组件：上游 `ui-goal` 就是这么做的——

```ts
export const inject = ['slots', 'sessions', 'remote', 'locale', 'uiConversation']
export function apply(ctx) {
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ /* ... */ }))
}
```

所以要调整输入区、消息节点、侧栏，找对应的槽位名，注册自己的占用者即可。

## 一个具体例子：隐藏桌面式文件预览

1. `10-disable.patch.yml` 不动（它是平台级）。
2. `20-adapt.patch.yml` 里给 `ui-sidebar-documentpreview` 加 flag 门控。
3. 想要替代体验，在 `packages/client/` 新增一个插件占 `conversation.chat.node` 槽位，
   渲染手机友好的全屏预览。
4. `node scripts/check-profile-composition.mjs` 验证：行 id 存在、包已声明、flag 已登记。

## 门禁

```bash
node scripts/check-profile-composition.mjs
# patches: 4, rows touched: 40, disabled rows: 31
# feature flags: 5 declared, 5 used
# composition OK
```

它检查四件事：行 id 在上游存在（或由我们自己插入）、插入的行包名已在 profile 里声明、
patch 引用的 flag 已登记、登记的 flag 都有用到（防止死 flag）。
