---
task: 修复 Android WebUI WebSocket 重连与模型状态加载
date: 2026-11-24
status: done
scope: host
---

## 目标
- 使用 txiki 的原生连接承载 WebUI Gateway WebSocket，保留既有鉴权，并单独验证模型目录 RPC。

## 做了什么
- core-http 把同步升级决策交给 txiki；升级请求继续通过现有 Gateway 鉴权，拒绝或无路由不调用 native upgrade。
- staging 的 ws 服务端包装器对上述连接转发原生文本、关闭和心跳，不改上游 DSH。txiki 构建接入服务端控制帧补丁和 bootstrap 重新生成，重复定时器兼容句柄提供 unref 形状。
- 新增隔离 emulator fixture，通过 APK 内引擎与布局启动 loopback 测试实例，不读取真实账号；检查普通模型目录 RPC、远程事件就绪、会话控制基线及重新建立连接。

## 验证
- `node --test tests/smoke/http-websocket-upgrade.test.mjs tests/smoke/managed-websocket.test.mjs tests/smoke/mobile-presets.test.mjs`：`pass 5`；`node tests/engine/timer-handles.spec.mjs`：句柄、取消和幂等通过。
- `node build/build-packages.mjs`：`built 34 host package(s)`；`node build/bundle-dsh.mjs`：`implemented : 30`；`node scripts/stage-device-layout.mjs`：`import map entries: 8986`。
- `node scripts/build-txiki-android.mjs --abi arm64-v8a --ws-bootstrap-device emulator-5554`：原生 C 和新 bootstrap 编译成功；`node scripts/build-apk.mjs --abi arm64-v8a`：候选包 `38e63619a13ae9ba`，42.0 MiB。
- Python zipfile 检查：候选 APK 的 ARM64 引擎与工具链产物哈希一致，包含新的 WS 包装器与 HTTP 适配；`apksigner verify --verbose ...` 显示 `Verifies`、`v3: true`。`adb -s emulator-5554 install -r --abi arm64-v8a ...` 成功，解包 `11190 files in 4237 ms`，随后读取 8986 条 import map。
- 六项仓库门禁通过：`layering OK`、`upstream pristine OK`、`0 unmapped`、所有 profile 行仍存在、`composition OK`、`links OK`。
- `.toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py` 对最终签名包 `c09cd26c9bb72a67` 退出码 0：`modelCatalog: 200 + validated result (0 groups, 0 provider failures)`；无 cookie 升级以 EOF 拒绝；初次及重新连接均通过 `101 + events ready + session/control baseline`、双向心跳（连续四次服务端 Ping）且获得不同 client ID。原生 `ws-server-ping.spec.mjs` 也验证了 Ping 帧及非空 Pong 回调；固定版 libwebsockets 不上报空 Pong，因此生产心跳载荷使用一个字节。

## 遗留
- 未在真机 WebView 使用真实模型供应商验证下拉交互；隔离测试目录无凭据，仅验证协议。
