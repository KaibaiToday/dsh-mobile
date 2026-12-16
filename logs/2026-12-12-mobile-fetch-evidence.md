---
task: WP-11 移动 native fetch 本地 HTTP consumer 证据
date: 2026-12-12
status: done
---

## 目标

让 MobileWebFetchProvider 在真实 Android txiki native fetch 下对本机 HTTP 服务执行消费测试，同时提供 Node oracle。仅新增独立 engine spec 与初始化 wrapper，不改 provider/build、不控制模拟器、不访问外网或付费服务。

## 做了什么

新增 tests/engine/mobile-web-fetch.spec.mjs：Android 用 tjs.serve，Node 用 node:http 承载同一个 Fetch handler。只监听 127.0.0.1 动态端口；跨源测试仅将 hostname 换为 localhost，并断言目标未被接触。全部测试都调用真实 provider，未注入 fake transport。

覆盖 manual 302 可见且不自动访问目标、provider 逐跳同源跟随、跨源拒绝、Set-Cookie 不回送和无 Authorization、UTF8 完整文本、未知字符集拒绝、Content-Length 超限拒绝、未知长度流截断、精确容量 EOF、pre-abort 不产生请求、live abort 与超时错误分类，以及服务端 stalled response body 被 cancel、请求 signal 收到 abort。

平台差异显式保留：Node windows-1252 应解码为 é；txiki 当前 UTF8-only，必须明确拒绝 windows-1252。容量测试只证明 provider 保留字节数，不宣称 native 分配硬上限。

新增 mobile-web-fetch-android.mjs 按 goal-authority wrapper 安装 release globals 与 entropy，再动态导入 spec。主代理负责在现有 consumer 构建 names 中加入 mobile-web-fetch，并运行设备。

## 验证

```text
node tests/engine/mobile-web-fetch.spec.mjs
mobile fetch charset policy: Node oracle supports windows-1252; Android expectation differs explicitly
mobile web fetch checks: 23, failures: 0; runtime: node-oracle
RESULT PASS
```

独立打包使用 build/host-map.mjs 的 hostSourceAliases 和现有 consumer 构建相同的 bare-module-resolve / bare-semver vendor aliases，调用本地 esbuild 可执行文件，未重建共享产物：

```text
entry: tests/engine/mobile-web-fetch-android.mjs
--bundle --platform=neutral --format=esm --target=es2022
outfile: .probe-tmp/mobile-web-fetch-android.mjs
366.8kb; Done in 41ms; exit 0
```

首次只传 hostSourceAliases 时 bare-module-resolve 未解析，已查明 consumer 构建还提供两个 vendor aliases，补齐后成功。没有安装依赖或修改 PATH。

主代理随后完成真实 Android 构建与运行，并于 2026-12-12 13:34 回传：

```text
node scripts/run-android-specs.mjs --abi x86_64 --filter mobile-web-fetch --keep
mobile-web-fetch: checks 23, failures 0; RESULT PASS
```

该设备执行由主代理完成，本子代理未控制模拟器。此次结果闭环本地 HTTP native fetch consumer，含 txiki UTF8-only 明确拒绝与真实取消传播。

## 遗留

本测试只使用本地 HTTP，HTTPS trust / hostname / 无效证书拒绝仍未由此验收。native transport 的硬接收/解压预算仍是已确认独立能力缺口，provider 保留字节上限与 native 分配硬上限是不同证据，本测试不掩盖该限制。日志索引未更新。
