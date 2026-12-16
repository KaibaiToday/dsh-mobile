---
task: 修复 Android 欢迎确认的 app-boot 重复实例
date: 2026-11-24
status: done
scope: build, test
---

## 目标
- 修复真机诊断命中的 `missing-root-include`，交付同签名 ARM64 修复包。

## 做了什么
- 将 `@deepseek-ai/dsh-app-boot` 从启动 bundle 外置：CLI 与动态加载的 ConfigEditor 通过同一 staged import map 使用同一个模块和根 Include 注册表。未改上游、未绕过设置写入。
- 增加产物级模块身份检查；扩展隔离 Android fixture，用真实 settings RPC 保存欢迎版本、读回并检查 profile YAML。

## 验证
- `node build/bundle-dsh.mjs --verbose`：1.3 MB；27 个触达模块、0 缺失；受限模式下 esbuild `spawn EPERM`，原命令经授权宽权限重跑成功。
- `node --test --test-isolation=none tests/smoke/mobile-app-boot-identity.spec.mjs tests/engine/welcome-diagnostic.spec.mjs`：4 pass。前后六项门禁通过：分层、上游完整、23/23 映射、profile 行、组合、链接。
- `node scripts/build-apk.mjs --abi arm64-v8a`：build id `9cccabe5c249743f`，41.9 MB；`apksigner verify --print-certs` 与旧诊断 APK 同签名；`aapt2 dump badging`：`com.dshm.harness` / ARM64；`zipalign -c -p 4` 通过。包内已外置 app-boot、未带临时探针。SHA-256 `b6bef49b9d579fd7a311b3908daa741569ca4c760158b672a2fa30c06ba7ef26`。
- `adb -s emulator-5562 install -r --abi arm64-v8a …`：`Success`；启动 `root context: true`、`entries=207 imported=166 disabled=41`。
- `.toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py --serial emulator-5562 --node <配置的 Node>`：退出 0，`mutate accepted; describe reads back version` 和 `persisted to profile YAML`；同轮模型目录与两次 WebSocket 连接的烟测通过。隔离模拟器验证后关闭。

## 遗留
- 模拟器 WebView 83 未走 UI；实体验收是在原真机覆盖安装后点「继续」并退出重开确认不再弹。通用 `tests/smoke/run.mjs` 因缺旧版 bundle 跳过，其 `build/bundle.mjs` 前置构建找不到 `@dshm/*`；与实际 APK 构建链分离，本轮未改。
