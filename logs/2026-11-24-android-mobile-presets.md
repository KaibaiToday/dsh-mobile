---
task: 为 Android 增加 Standard Mobile 和 Cordis Mobile 预设
date: 2026-11-24
status: done
scope: profile
---

## 目标
- 不修改上游，提供两套独立移动预设，避免新会话挂载不受支持的宿主依赖。

## 做了什么
- APK 构建时从当前 staging 的 npm Web 预设生成 Android 专用覆盖层。Android 启动器加载此层；原 ID 不变，新 ID 为 standard-mobile 与 cordis-mobile，默认值为 standard-mobile。
- 两套均禁用 Bash、PowerShell 和 PTC workflow；Cordis Mobile 另禁用需要 cordisInspect 的 tool-cordis。递归处理组内插件并保留其他配置和 !!js 表达式。
- YAML AST 必须替换带 !!js 标签的 disabled 节点而非原地改值，否则布尔值仍会携带旧标签；增加深比较回归测试。

## 验证
- `node --test tests/smoke/mobile-presets.test.mjs`：`pass 1`，覆盖两个 ID、默认值、禁用项以及保留下来的配置。
- `node scripts/build-apk.mjs --abi arm64-v8a`：`build id 0a40f903631d9ec5 (11189 files, 113.1 MB)`，签名 APK 42.0 MiB。
- `adb -s emulator-5554 install -r --abi arm64-v8a ...`：`Success`；`adb ... logcat -d --pid=4611 -s DSH:I AndroidRuntime:E` 显示 `unpacked 11189 files in 4115 ms`，随后读取 8986 条 import map，后端就绪 `root context: true`，`entries=207 imported=166 disabled=41`。
- `node scripts/check-layering.mjs`、`node scripts/verify-upstream-pristine.mjs`、`node build/alias-map.mjs`、`node scripts/check-profile-rows.mjs`、`node scripts/check-profile-composition.mjs`、`node scripts/check-links.mjs`：通过，`upstream pristine OK`、`0 unmapped`、`composition OK`、`links OK`。

## 遗留
- 新建会话需在真机验证；模拟器 WebView 83 不满足前端要求。旧用户已手工选择的默认值不会被强制迁移。
