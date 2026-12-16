---
task: task-3 贯通 txiki 原生请求断连取消
date: 2026-12-12
status: done
---

## 目标

在主代理已修复 HTTP 接缝 null signal 后，补足真实 txiki 服务入站 Request 的取消来源。保持 C ABI 和 npm 不变，提供可重放补丁及真实 txiki Request/Response 接缝回归；不重编引擎、不接线公共构建，由主代理统一执行设备验收。

## 做了什么

get task-3 revision 1，claim 为 revision 2。沿已读的 C CLOSED_HTTP → onRequestClose 链确认差异：原生 JS Server 只取消已有响应 reader；等待中的 GET、POST EOF 后业务等待，都没有响应 reader 可取消。Request 默认 signal=null，而 server requestInit 没有注入 signal。

新增独立 scripts/patch-txiki-request-abort.mjs，导出 patchTxikiRequestAbort(txiki)，CLI 从既有 toolchain 配置解析路径。补丁只改工具链 src/js/core/httpserver.js：

- 按 requestId 保存 AbortController，并将其 signal 注入真实 Request。
- native onRequestClose 同步删除登记，下一事件循环再 abort 并取消响应 reader，避免 abort listener 重入 lws close callback。
- 在原生断连已发生、延后 abort 尚未执行的窗口，通过登记身份判断拒绝迟到响应与错误发送。
- handler 迟返回时取消它的 Response.body；保持正常 handler 错误产生原来的 500，断连不伪造成功响应。
- server.close 主动取消所有等待中的请求；正常处理 finally 释放登记，正常 EOF 不误触发 abort。
- 流式 request body 被消费者 cancel 后删除 native controller 登记，避免随后 native chunk 向已取消流 enqueue 抛异常。

精确锚点一次性变换，全部校验后才写文件；已应用 marker 也会逐项反向校验，不能掩盖部分修改或漂移。支持 LF/CRLF；在临时副本上验证首轮应用、重复应用、未应用漂移及已应用损坏均不产生意外写入。

tests/regression/request-abort-patch.test.mjs 直接加载工具链原始 txiki Request/Response/Headers，执行打补丁后的原始 Server JS，仅 mock 原生 HttpServer 与延后调度。这样覆盖的是实际 native callback 接缝，不再依赖 Node 自带 Request 默认 signal 或 fake request 的额外字段。

JS 冻结后已通知主代理接入构建；未修改 fs.spec（主代理独立处理 Android 不可配置 tjs 的 mock 问题），也未触碰其 HTTP/stream/build 范围。

## 验证

```text
node --test tests/regression/request-abort-patch.test.mjs
tests 9, pass 9, fail 0, cancelled 0, skipped 0
```

九项实际覆盖：补丁 LF/CRLF/漂移/幂等；pending GET 延后且仅一次 abort；POST EOF 不取消但随后断连取消；原生 body 错误及 timer 前断连窗口；body.cancel 后后续 chunk 安全丢弃；响应流断连取消一次；迟到响应 body 释放；server.close 取消 GET/POST/响应流；正常完成释放状态及普通异常仍返回 500。

```text
node scripts/patch-txiki-request-abort.mjs
request abort patched: 1 files
node scripts/patch-txiki-request-abort.mjs
request abort patched: 0 files

node --test tests/regression/*.test.mjs
tests 115, pass 115, fail 0, cancelled 0, skipped 0
```

最终六门禁：

```text
node scripts/check-layering.mjs
scanned 100 files; layering OK
node scripts/verify-upstream-pristine.mjs
upstream files: 20410; upstream pristine OK
node build/alias-map.mjs
23 modules used by the mobile closure, 0 unmapped; 23/23 implemented
node scripts/check-profile-rows.mjs
upstream rows: 203, our rows: 199; all profile rows still exist upstream
node scripts/check-profile-composition.mjs
actual npm release: 5 overlays, 206 root declarations, 42 builtin mappings
composition OK (APK overlays and both Agent presets)
node scripts/check-links.mjs
checked 258 links; links OK
```

Node v24 导入工具链原始 .js 模块产生 MODULE_TYPELESS_PACKAGE_JSON 警告（已有 txiki package.json 未指定 type），不影响执行，也没有为了消除警告改 manifest。裸 QuickJS 缺少 txiki 的原生 Fetch/Streams，不能将桌面引擎测试冒充 native 验证；本切片的原生编译与设备运行由主代理负责。

## 遗留

主代理负责将 patchTxikiRequestAbort 接入公共重放管线、重编 JS bundle 和引擎，并在设备上验证真实 socket 断开。Node mock 接缝测试不能证明 libwebsockets/Android 的实际调度；现有 C 代码已经提供 onRequestClose，无需新增 C ABI。没有更新日志索引，遵照共享任务范围。
