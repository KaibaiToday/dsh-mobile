---
task: 构建不依赖 debugger 的 Android 欢迎确认诊断 APK
date: 2026-11-24
status: done
scope: build, test
---

## 目标
- 交付可盖装在本仓库普通 ARM64 APK 上的临时诊断包；用户在真机复现后可直接复制本次确认请求的摘要，不清理现场数据。

## 做了什么
- 新增 `--welcome-diagnostic` 构建开关，使用独立工作目录和输出文件、复用原包签名。只在诊断布局复制探针，并在前端模块入口之前加载；没有改 `.stage` 或上游源码。
- 探针旁路观察同源 `settings/describe` 和只针对 `ui-settings-general.welcomeNoticeVersion` 的 `settings/mutate`，返回原始 fetch Promise、不重发请求。只保留 HTTP 状态、RPC 错误码和固定分类、修订号和版本匹配状态。不保留原始异常、响应正文、完整配置、URL 或令牌。原生右上「复制诊断」按钮仅在诊断包中启用，不开放 JavaScript 到原生的调用接口。

## 验证
- 变更前后运行 `node scripts/check-layering.mjs`、`node scripts/verify-upstream-pristine.mjs`、`node build/alias-map.mjs`、`node scripts/check-profile-rows.mjs`、`node scripts/check-profile-composition.mjs`、`node scripts/check-links.mjs`：`layering OK`、`upstream pristine OK`、`23 modules … 0 unmapped`、`all profile rows still exist upstream`、`composition OK`、`links OK`。
- `node --test --test-isolation=none tests/engine/welcome-diagnostic.spec.mjs`：3 pass；默认独立子进程模式在 Windows 沙箱 `spawn EPERM`。
- `node scripts/build-apk.mjs --abi arm64-v8a --welcome-diagnostic`：build id `3c443182ec2fb0ee`，11191 文件，签名 APK 42.0 MB。改用继承 stdio 后通过 SDK 工具调用；Java 文件按无 BOM UTF-8 保存后通过 javac。
- `apksigner verify --print-certs`：普通 ARM64 包和诊断包证书 SHA-256 相同；`aapt2 dump badging`：`com.dshm.harness` / `versionCode=1` / `arm64-v8a`；`zipalign -c -p 4` 返回 0。逐文件比较布局 archive：仅前端 `index.html` 和新增探针两个条目不同，native 引擎字节相同。
- 诊断 APK SHA-256：`4eeee51303ab3628550fdc618fbea6c0d4586625153ce9e21629169cabc59b9f`。

## 遗留
- `adb devices -l` 未列出设备；没有真机盖装、WebView 或原故障实测。安装时若系统拒绝覆盖，不卸载；先确认已装 APK 的来源及签名。成功打开后点一次「继续」，待出现结果再点右上「复制诊断」，粘贴回传。未分类消息不会原样输出，必要时后续再补窄化的分类规则。
