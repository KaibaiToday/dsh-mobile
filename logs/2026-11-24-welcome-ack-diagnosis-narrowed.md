---
task: 收窄 Android 预览版确认保存失败的诊断范围
date: 2026-11-24
status: partial
scope: test, docs
---

## 目标
- 复核原报告 H1–H5，只保留有代码依据的分支，并确定下一次复现优先取哪条证据。

## 做了什么
- 修正「红字排除传输失败」：staged `dsh-api-gateway` 的 `invoke()` 会捕获 `connection.rpc.call` 的异常，按情况返回 `ok:false` 的 `gateway/internal` 或 `gateway/cancelled`。`ConfigForm` 恢复读取后丢弃错误；欢迎 store 只看最终确认值，不看 `set()` 的布尔返回值。因此红字既可能来自 Host 拒绝，也可能来自传输/解码失败，甚至来自成功响应后状态未反映；不能从 UI 直接锁定 ConfigEditor。
- H1 缩成 **Loader/Include 重合成或激活检查**：staged `reconcileProfilePatches` 传 `withResolution=false`，不重发布包解析表；`[id]` 是 `requiredIds`，不是强制重启列表；staged Loader 对活跃、上下文不变的纯 volatile 更新走原地提交。没有证据给「目标插件重新 import/apply 失败」最高优先级。
- H2 拆分：staged `welcomeNoticeVersion` 确实是 volatile，且原报告已验证 staged 组合能通过深比较；设备实际 profile/home/启动 overlay 尚未实测。H3 去掉 chmod（`atomic-write` 不直接调 chmod；移动 provider 的 write/rename 吞掉 chmod 异常），但保留建锁、mkdir、临时文件写入和 rename。原子写失败会尝试清理临时文件，且 Loader 重合成失败可回滚；没有残留不能断言没尝试写。
- H4 对应独立 `settings/conflict`。H5 用同一轮 `settings/describe` 成功结果中是否有 `ui-settings-general` 判断，不能从弹窗能显示或 General 页面是否可见倒推；该行在 staged 中配置了 `auto:false`。

## 验证
- `.toolchain/android-sdk/platform-tools/adb.exe devices -l`：仅 `List of devices attached`，无设备。
- 在 `apps/android/build/layout`，向配置好的 Node 执行 `node --input-type=module -`：导入 staged `client.node.js` 的 `carrierFailure` 与 staged `ui-settings-general` 的 `Config`；`carrierFailure('settings/mutate', new Error('probe: offline'))` 输出 `{"ok":false,"code":"gateway/internal","message":"client api: settings/mutate failed: probe: offline"}`；`Config.dict.welcomeNoticeVersion.meta.volatile` 输出 `true`。这是 staged helper 探针，不是真机复现。
- 只读核对 staged `dsh-app-boot`、`cordis-plugin-loader`、`dsh-atomic-write` 与移动 FS provider；未改应用源码、上游或设备配置。
- `node scripts/check-worklog.mjs --write` 输出 `wrote logs/INDEX.md (53 entries)`；`node scripts/check-worklog.mjs --strict` 输出 `work logs: 53` / `work logs OK`。

## 遗留
- 真机接入后，只点一次「继续」。优先保留客户端**丢弃前**的 RPC `ok/error.code/error.message` 和同一操作的 `settings/describe` 是否包含目标 namespace（只记录该 namespace 的 revision 和欢迎版本；不导出完整设置或 HAR）。若可通过 DevTools 查看一元请求，先看 `POST /api/settings/mutate` 的 HTTP 状态和响应；没有 HTTP 响应或响应无法解析时，还需要客户端错误。不能仅等 logcat：`settings-controller` 会把错误包装进响应，但不在该 catch 中打印。
- `settings/rejected` → 按原始 message 定位到行/schema、YAML/overlay、FS 或重合成；`settings/conflict` → 比预期/实际 revision；无请求则查客户端可用性与调用准备，HTTP/解码失败则查传输，成功则核对响应中的欢迎版本与客户端状态。`gateway/internal` 可来自多层，必须结合 message 和是否实际收到 Host 响应。
- 原记录中的 `report/…` 链接无效，已改为同目录链接，并给旧报告补了索引所需元数据及最新结论入口。
