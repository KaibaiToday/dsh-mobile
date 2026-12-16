---
task: 把 host 兼容层的全部 spec 跑在 Android 上
date: 2026-11-19
status: done
scope: runtime, tests, docs
---

## 目标

模拟器烟测只说明 tjs 这个运行时能用，并没有说明**我们自己写的兼容层**在 Android 上正确。
两者差距很大：前者是别人的代码，后者才是这个项目真正交付的东西。所以下一步必须把 host 层 spec 搬上设备。

## 做了什么

- `build/bundle-spec.mjs`：用 esbuild 把每个 spec 连同它 import 的 `dist-runtime` / `dist-host` / 夹具打成一个自包含文件，
  产物在 `dist-android/`。设备上没有 node_modules，也不做模块解析，所以"一个文件一次 push"是最小路径。
- `scripts/run-android-specs.mjs`：启动/复用模拟器 → 推送 tjs 与全部 bundle → 逐个 `tjs run` → 汇总 verdict。
- 产出证据文件 `.toolchain/evidence/android-host-specs.txt`。

## 验证

```
spec              checks  fail  verdict
----------------------------------------------
events.mjs            10     0  PASS
globals.mjs           12     0  PASS
os.mjs                19     0  PASS
path.mjs             503     0  PASS
timers.mjs             9     0  PASS
util.mjs              16     0  PASS

RESULT PASS (android x86_64)      # 569 checks, 0 failures
```

三点值得记：

1. **bundle 必须是 `.mjs`**。没有 package.json 时 `.js` 会被 Node 当 CommonJS，而 spec 用了顶层 await，
   结果不是报错而是**静默无输出**——最难排查的一种失败。
2. 打完包先在临时目录脱离仓库跑一遍（`$env:TEMP\selfcontained-test`），确认真的自包含，再推到设备；
   这样能区分"打包错了"和"设备上跑错了"。
3. `path.mjs` 那 503 项期望值是从真实 Node 冻出来的，所以这条通过的含义很明确：
   **Android 上的 `node:path` 与 Node 逐条一致**，不是"看起来能跑"。

## 遗留

- 这 6 个 spec 覆盖 6/23 个模块；剩下的 17 个（buffer/stream/fs/crypto/...）还没有实现，自然也没有 spec。
- Android 上跑的是 x86_64 构建；arm64 真机仍未验证。
- `tjsc` 宿主侧字节码预编译依旧阻塞（Android 二进制无法在 Windows 上运行）。
- 还没在 Android 上跑真正的 DSH 启动流程（agent-loop + 会话日志），那需要先完成更多 host 模块。