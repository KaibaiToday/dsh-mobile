---
task: 移动端适配的落点：屏蔽 / 替换 / 新增
date: 2026-11-19
status: done
scope: profile, plugins, client
---

## 目标

后续要做 UI 与功能适配（构建时屏蔽插件、加定制插件），需要确认现有目录结构够不够用，
并把"适配代码写在哪"变成有门禁的约定。

## 做了什么

- 结论：顶层结构不用改，但补了三个落点。
- 单文件 patch 拆成四层：`00-providers`（替换）/ `10-disable`（恒久屏蔽）/
  `20-adapt`（flag 门控）/ `30-extend`（新增），`package.json` 用数组形式声明顺序。
- 引入构建期 flag：`features.yml` 登记表 + `entry.ts` 注入 `__features`，
  patch 里用上游原生支持的 `!!js` 表达式门控；默认全关，分档靠叠加。
- 新增 `packages/plugins/`（Host 侧插件）与 `packages/client/`（浏览器侧插件），各带一个示例。
- 新增门禁 `check-profile-composition.mjs`：组合四层 patch 后校验行 id、包声明、flag 登记与死 flag。
- 更新 `check-layering.mjs`：加入 plugins / client 两层，并把"自身层"判定从路径改成读 package.json 的 name。

## 验证

- `check-profile-composition.mjs` → `patches: 4, rows touched: 40, disabled rows: 31` /
  `feature flags: 5 declared, 5 used` / `composition OK`。
- 六道门禁全部通过（layering / alias / pristine / profile-rows / composition / links）。
- 修了 composition 脚本的一个真 bug：首次出现某行时没合并 `disabled` 字段，导致统计出 0 个禁用行。

## 遗留

- `ui-mobile-shell` 的槽位注册载荷是从上游 `ui-goal` 的调用点推断的，未逐字核对
  `@deepseek-ai/dsh-client-ui-slots` 的类型定义，文件里标了 `TODO(slot-props)`。
- 六个 provider 里只有 `fs-mobile` 有骨架。