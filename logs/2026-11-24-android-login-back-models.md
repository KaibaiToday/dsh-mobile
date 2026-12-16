---
task: 调研 Android 官方登录并修复系统返回与模型目录计时器
date: 2026-11-24
status: done
scope: build
---

## 目标
- 查明 Android 官方登录无法打开的可能阶段，接入系统返回，并针对真机模型加载 `not a function` 寻找可离线复现的原因。

## 做了什么
- 登录只读调研：Web 登录在点击时打开 `about:blank`，再异步跳转授权地址；单 WebView 壳没有接管该弹窗。未改 OAuth 或原生浏览器处理。复制链接是 Host 已生成授权地址时的临时方案。
- Android `onBackPressed` 优先走可见 WebView 的历史，无历史时调用系统默认返回。
- 模型目录缓存对全局 setTimeout 返回值调用 unref，txiki 原返整数。仅在 txiki 的 Node 兼容初始化中包装数字句柄，保留调度与取消，提供可链式调用的 ref/unref；不改变 libuv 循环存活语义。

## 验证
- `node build/build-packages.mjs`：`built 34 host package(s)`；`node tests/engine/timer-handles.spec.mjs`：`timer handles, cancellation, callback arguments and idempotence OK`。用 esbuild 打包相同测试后，`adb -s emulator-5554 shell /data/local/tmp/dshm/tjs-arm64 run ...` 输出相同。
- 在与 APK 内 `libtjs.so` SHA256 一致的 ARM64 引擎中，离线执行 npm ModelListingCache 原始实现和模拟目录数据。修复前 `maxAgeMs=60000` 得到 `TypeError not a function`；仅加载实际 `installNodeGlobals` 后，同一路径输出 `result 60000 1 true true dummy`；不触发联网或真实凭据。
- `node build/bundle-dsh.mjs`：`implemented : 30`、`missing : 0`；`node scripts/build-apk.mjs --abi arm64-v8a`：`build id 084dbb4913f557f7`，APK 42.0 MiB。
- `adb -s emulator-5554 install -r --abi arm64-v8a ...`：`Success`，`am start -W`：`Status: ok`，`input keyevent KEYCODE_BACK` 后前台切换到 `NexusLauncherActivity`，确认无历史返回分支。
- `node --test tests/smoke/mobile-presets.test.mjs`：`pass 1`；`node scripts/check-layering.mjs`、`node scripts/verify-upstream-pristine.mjs`、`node build/alias-map.mjs`、`node scripts/check-profile-rows.mjs`、`node scripts/check-profile-composition.mjs`、`node scripts/check-links.mjs` 均通过（`layering OK`、`upstream pristine OK`、`0 unmapped`、`composition OK`、`links OK`）。

## 遗留
- 未改官方登录，需要用有/无“复制链接”区分 Host 尚未发出链接与 WebView 没有打开链接。后续可将已校验的官方授权 URL 交系统浏览器，保留本机 OAuth 回调。
- API 30 模拟器 WebView 83 不能作为当前前端的页面历史或真机手势验收；模型目录修复需真机确认，设置里“发现模型”是另一条路径。
