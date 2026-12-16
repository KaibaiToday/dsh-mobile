---
task: WP-09 Android image codec real-device entry review
date: 2026-12-12
status: partial
---

## 目标

核查 apps/android/image README 所称的真实 native image 测试入口是否存在，避免重复新增 smoke harness；只读审查 PNG/JPEG/透明/损坏/限额/adapter 路径，不修改 codec 生产实现，不控制设备。

## 做了什么

实际读取并确认现有入口已经存在：

- `apps/android/image/test-device.mjs` 从 toolchain Python 运行 `fixtures.py`，生成 PNG/JPEG/alpha/APNG/EXIF/WebP/GIF 及截断、trailing、CRC 损坏样本；使用 adb 推送 `.toolchain/out/android-<abi>/libdshm_image.so` 和 fixture 到 `/data/local/tmp/dshm-image-test`；调用 helper inspect/transform，断言源尺寸 40x24、alpha、损坏输入 `INVALID_IMAGE`、不支持格式 `ENOTSUP`、dimension/pixel 限额、20x12 PNG/JPEG 输出、metadata 去除和 alpha 保留。
- `apps/android/image/test-txiki.mjs` 使用真实 txiki `tjs`、`createAndroidImageCodec` 和 `/data/local/tmp/dshm-image-test/helper`，读取 `opaque.jpg`/`alpha.png`，执行 inspect、transform、再次 inspect，并检查 `dshm-image-*` 临时目录泄漏；另验证 `bad-crc.png` 拒绝。
- `apps/android/image/fixtures.py`、`codec.mjs`、`image.c` 和 README 的预算/错误契约已对照。未发现足以支持修改生产 codec 的具体 bug，因此没有新增 `tests/smoke/native-image.mjs` 重复现有入口。

## 验证

本子代理没有操作设备。只读确认的可运行命令来自 README：

```text
node apps/android/image/test-device.mjs emulator-5554 x86_64 <python.exe>
# 生成 fixtures、adb push helper/fixtures、执行 native inspect/transform
# 输出 README 记录：Android native real image checks passed: PNG/JPEG/alpha/scale/corruption/budgets/unsupported inputs

# 另行将 codec.mjs/test-txiki.mjs/helper 推到同一目录后运行 txiki
# 输出 test-txiki.mjs：txiki native image adapter real PNG/JPEG transform/inspect/cleanup passed
```

这些命令未在本代理回合执行，因为任务明确要求不控制设备；主代理负责真实运行和记录设备结果。

### 追加授权：统一现有测试入口

主代理随后授权仅修改现有 test-device.mjs、test-txiki.mjs、README。已将统一入口改为显式 emulator serial / ABI 白名单 / Pillow Python 绝对路径，随机 remote UUID 和 host mkdtemp，默认 finally 清理、remote rm 前 realpath 校验，--keep 保留取证。入口自动 bundle public bridge 测试、推送匹配 ABI 的 tjs/helper，再执行 native 与 adapter 测试；test-txiki 经 installBridge 后使用 bridge().image，不改 codec/image.c。

```text
node --check apps/android/image/test-device.mjs
node --check apps/android/image/test-txiki.mjs
均 exit 0
node apps/android/image/test-device.mjs emulator-5554 x86_64 C:/Users/user/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe --prepare-only
real fixtures: 13
esbuild: Failed to write .../.toolchain/build/android-image-fixtures/evidence-P9X4q8/test-txiki.mjs: Access is denied.
exit 1
```

失败后默认 finally 清理成功。已加载 diagnose-windows-sandbox-acl 技能并将具体拒绝报告主代理；子代理不能扩大权限且会话不允许审批，因此未进行权限修复、未换路径绕过，未重复该失败写入。测试/README 实现已完成语法核实。主代理随后使用相同命令复现相同 esbuild 写入 Access denied，确认审批不可用，明确要求本切片停止设备验证并冻结测试/README；未修权限、未换路径或写法绕过，后续未再重试。status 保持 partial。

## 遗留

旧入口的固定目录与统一调用缺口已在本次测试改造中处理，不再描述为当前实现。当前阻塞是esbuild对指定工具链临时输出目录的Access denied；权限原因未诊断，设备native+public bridge整合路径尚未重新执行，因此保持partial。生产codec的格式支持、峰值内存、provider上传及重启历史验收仍独立开放。HTTPS/外部网络不属于本任务，日志索引由主代理统一生成。
