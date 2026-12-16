---
task: WP-11 真实 Android core-https listener 验收
date: 2026-12-12
status: done
---

## 目标

验证 release 的 node:https 映射确实交由 core-https → core-http → txiki native TLS listener 处理，而不是明文或 mock。宿主 Node 保持证书验证开启，验证测试 CA 信任、错误信任/主机名拒绝和关闭生命周期。仅验 listener，不将此视为 outbound fetch TLS 验收。

## 做了什么

新增 tests/smoke/native-https-server.mjs 和 native-https.mjs。服务入口 import node:https，由 harness 使用现有 hostSourceAliases 打包，传入 Uint8Array 格式 PEM，返回 UTF8 固定文本。脚本推送独立临时目录的现有 x86_64 tjs 与 bundle，使用 adb forward 连接；没有重编产品引擎或改公共 build/providers。

复用 .toolchain/txiki.js/tests/fixtures/ca.pem、server-cert.pem、server-key.pem，全部只读。这是 txiki 自带的测试 CA/服务证书/私钥，不是产品或用户凭据。Node crypto.X509Certificate 实际核对：issuer 为 txiki.js Test CA、私钥匹配、CA 签名可验证、SAN 为 IP 127.0.0.1；服务证书 2026-03-10 至 2036-03-07 有效。无需 keytool、PKCS12 解码或手写 ASN.1。

宿主 https.request 显式传测试 CA 验证成功，默认信任库拒绝未受信 CA，指定 wrong-host.invalid 时 SAN 校验拒绝。明文 http.request 不能取得成功应用响应，ETIMEDOUT 不算验收通过。脚本通过 /quit 关闭服务并等待关闭标记，随后只清理已校验路径的独立临时目录。

主代理实跑后反馈 fixture 已退出而 /proc/PID/cmdline 不存在会有清理噪音；已在本 harness 和获授权的 native-request-abort.mjs 清理中先检查 `[ -r /proc/PID/cmdline ]`，再核对 cmdline 是否精确匹配本 fixture 路径后发 TERM。不扩大清理范围。

## 验证

本子代理只运行准备和语法验证，未控制模拟器：

```text
node --check tests/smoke/native-https.mjs
exit 0
node --check tests/smoke/native-request-abort.mjs
exit 0
node tests/smoke/native-https.mjs --prepare-only
.probe-tmp/native-https-*/server.mjs 50.3kb; Done in 10ms
TLS fixture: CA verified, key matches, SAN 127.0.0.1, valid through Mar 7 22:08:56 2036 GMT
RESULT PASS (prepare only; no Android TLS acceptance claimed)
```

主代理于 2026-12-12 13:59 回传实际设备执行全通过。其运行入口与 harness 输出为：

```text
node tests/smoke/native-https.mjs emulator-5554
trusted test CA: TLS handshake and UTF8 HTTP response verified
untrusted certificate: rejected by Node TLS verification
wrong hostname: rejected by certificate SAN verification
plaintext request: no successful TLS application response
RESULT PASS (real Android core-https listener; trust, SAN, plaintext rejection and close)
```

该设备执行归属主代理；本日志依据其回传记录，不将准备模式结果替代设备结果。产品 TLS 验证未被禁用，没有 rejectUnauthorized:false 或 allowInsecure。

## 遗留

只验 core-https 入站 listener；不证明移动 outbound fetch 对真实 HTTPS 的 CA trust、hostname 或无效证书行为，也不证明 native transport 的硬接收/解压预算。清理的 /proc 存在检查本次完成语法验证，未由本子代理再次操作设备。未更新日志索引。
