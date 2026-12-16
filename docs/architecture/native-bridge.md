# 原生桥：一份 IDL，三端生成

`packages/bridge/src/idl.ts` 是 JS 与 Kotlin/Swift 之间**唯一**的契约。

```
idl.ts ──codegen──> src/generated.ts     （host 包调用）
                 ├─> apps/android/.../Bridge.kt   （实现）
                 └─> apps/ios/.../Bridge.swift   （实现）
```

## 能力与平台

| IDL 分组 | Android | iOS | 替代的 Node 能力 |
| --- | --- | --- | --- |
| `fs` | SAF + 应用沙盒 | 文档选择器 + security-scoped bookmark | `node:fs` |
| `crypto` | JCA / Conscrypt | CommonCrypto | `node:crypto` |
| `zlib` | `Deflater` / libzstd | `Compression` / libzstd | `node:zlib` |
| `image` | 当前API30原生PNG/JPEG helper；其它格式显式不支持 | 未实现，缺失时报 `ENOTSUP` | `sharp`（原 N-API 模块） |
| `filePublication`（可选） | `publishNewFile` / `renameat2(RENAME_NOREPLACE)`，附件使用 | 未实现；不得假装不覆盖发布成功 | 附件局部原子发布，保持全局 `fs.link` 语义 |
| `process` | 规划：`Runtime.exec`；当前 host 尚未接桥，返回 **`ENOTSUP`** | **`ENOTSUP`** | `node:child_process` |
| `system` | `Build` / `StatFs` | `utsname` / `NSFileManager` | `node:os` |
| `webview` | `WebView.evaluateJavascript` | `WKScriptMessageHandler` | `node:http` 服务器 |

## 当前子进程兼容行为

在进程 provider 接入之前，`spawn`、`execFile`、`exec` 立即返回句柄，并在下一个微任务报告 `ENOTSUP`，然后发出 `close`；不会假装已启动进程。`execFile` / `exec` 提供回调时由回调接收错误，未提供回调时调用方必须监听 `error`。结算前已经取消的信号报告 `AbortError` / `ABORT_ERR`；结算后的取消不重复通知。同步入口仍直接抛出 `ENOTSUP`。

移动端通过[工作区配置](../../packages/profile-mobile/patches/20-workspace.patch.yml)把默认 Documents 指向注入的应用 home 下的目录，不执行桌面目录查询命令。这使工作区目录准备与文件访问不依赖子进程，但不会增加 bash、Git 或外部存储权限。

## Android 本机共享存储

应用顶部“共享文件”入口由[原生授权组件](../../apps/android/app/src/main/java/com/dshm/harness/SharedStorageAccess.java)控制。Android 11+ 跳转本应用的所有文件访问设置；Android 10 请求读写运行时权限并使用 legacy external storage。默认不授权，系统授权状态在 onResume 重新读取，不用本地布尔值冒充授权。

授权后在应用 home 创建 `SharedStorage` 符号链接，指向系统报告的共享存储根路径（通常 `/storage/emulated/0`）；已有同名项不覆盖。用户在添加工作区的目录浏览器中进入此入口，再选 Documents/Download 下的具体目录。会话日志仍在应用私有 home/sessions，工作区 cwd 可指向共享目录。撤销权限后文件操作按系统返回 EACCES/EPERM，快捷方式本身不赋予权限。

本功能不包含 SAF/云盘，不承诺 Android/data、Android/obb 等系统保护目录可访问，也不增加命令执行能力。广泛文件访问授权会使现有会话和文件工具具备相应 OS 访问能力，应由用户主动开启；发布应用商店前需单独评估特殊权限政策。

## 会话日志锁与编码

Android JSONL 会话写入使用 txiki File 的 `tryLockExclusive()`，执行非阻塞内核 `flock`；锁随描述符关闭或进程退出释放。staging 把 Node addon 的 flock 入口映射到同一 host-fs 模块，避免在 QuickJS 加载 N-API 或探测 `process.report`。缺少新引擎能力时明确 ENOTSUP，不伪造锁成功。

首次创建和迁移日志的发布使用 txiki `publishNewFile()` → Linux `renameat2(RENAME_NOREPLACE)`；staging 只适配 JSONL backend 的两个发布点，不改变全局 `fs.link`。目标存在返回 EEXIST，原内容和落败的临时文件均保留；成功移动消耗临时路径，随后仍由 backend 同步父目录。接口缺失或内核不支持时明确失败，不退回覆盖式 rename。适配有契约检查，上游发布点变化会阻止 staging，要求重新审查。

移动配置暂选上游支持的 `compression: none`，因为当前没有 Zstandard provider。已有 Zstandard 日志不自动迁移；更改已有存储编码前应先备份并验证兼容性。

## 三条规则

1. **host 包不许调用 IDL 之外的任何原生符号**。于是"iOS 上什么不能用"是一份可 grep 的清单。
2. iOS 缺失的能力**显式**抛 `ENOTSUP`，不静默降级——让 profile 层去决定禁用哪个工具。
3. 桥只传 JSON 值与字节缓冲，不传回调以外的对象；所有回调都是单向、可注销的。

## 为什么用 IDL 而不是手写两遍

手写三端最容易出的错是签名漂移（Kotlin 用 `Long`、Swift 用 `Int64`、JS 用 `number`）。
IDL 生成让漂移变成编译错误，而不是一次线上 `NaN`。
