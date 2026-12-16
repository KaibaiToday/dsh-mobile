---
task: 定位 Android WebUI 长期重连与模型等待
date: 2026-11-24
status: done
scope: test
---

## 目标
- 区分 APK 本机 WebSocket 握手失败和模型目录 RPC 的独立故障。

## 做了什么
- 对照 Web UI readiness、Gateway mux、Android HTTP 兼容层和模型目录源码。HTTP shim 未调用 txiki upgrade，向 Node upgrade 回调传入 undefined socket，并有 501 fallback；Gateway 则要求有效 Duplex。
- 在当前测试模拟器通过临时 ADB 端口转发探测，仅走本机、不带凭据；转发已移除。未修改正式代码。

## 验证
- `adb -s emulator-5554 shell pidof com.dshm.harness` 返回 `6286`。
- `adb -s emulator-5554 forward tcp:0 tcp:3080` 后，以工具链 Python socket 发 `GET /` 和 `GET /api/remote.mux` WebSocket 握手。前者 `HTTP/1.1 401 Unauthorized`（未带认证，符合预期），后者 `EOF before HTTP status`，没有返回 101 或正常 HTTP 拒绝响应。

## 遗留
- 需要实现移动端 WebSocket carrier，并用已授权的本地测试复验握手、首个 ready 帧和断线恢复。模型目录是普通 HTTP RPC；未单独验证具有授权的模型请求，不能断言两个症状只有一个根因。
