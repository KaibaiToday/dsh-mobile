---
task: web-profile-boots-on-android
date: 2026-11-21
status: partial
---

# Web profile 在 Android/txiki 上启动

## 目标

让 `dsh --profile web` 在 Android 上的 txiki.js 里完成 `boot()`，并把浏览器 UI 服务出来。

## 做了什么

从"web profile 完全无法启动"推进到"容器层全部跑通、HTTP 服务在 3080 上正常监听、
前端 fallback 已注册"，最后卡在静态资源返回 404。

### 1. 补上整条 web 依赖闭包

web profile 是 `[dsh-base, dsh-web-app]`，后者是 ~150 个包的浏览器面。做法：

- 把 staging 的闭包根扩到 `dsh-web-app`；
- **peer 依赖也要纳入**：插件只声明它需要的服务，不声明它 import 的包，因此对已见集合做
  不动点扫描直到不再增长（这一条让缺失包从 20 个降到 0）；
- 把整套运行时依赖写进 `package.json` 后一次性安装。逐个 `npm install --no-save` 会被
  反复剪枝，装一个剪掉另一个——这是本轮最耗时的坑；
- 服务定义包（`dsh-scope`/`dsh-fs`/`dsh-error`…）的正确版本在 `next` tag
  （`0.2.2-rc.5`），而 `latest` 指向旧的 `0.0.1-rc.x`。

### 2. 让 CommonJS 依赖在这个引擎里可用

上游有一批 CJS 依赖（`ws`、`rrule`、`yaml`、`compression`、`cross-spawn`、`execa`…）。
引擎没有 CJS loader，所以在 staging 时用 esbuild 预打包成 ESM：

- 核心模块**内联 host 实现**而不是标 external：标 external 会在产物里留下 `__require()` 调用，
  运行时就炸；
- `require('events')` 必须返回**类本身**（CJS 包会 `class X extends require('events')`），
  所以为它单独准备一个 CJS 形状的实现；
- 具名导出必须静态生成（ESM 导出表在链接期固定），从真实包读导出名再写进 wrapper；
- 已经含 `export default` 的产物不能再包一层。

### 3. 引擎能力缺口（运行时补齐）

- `Intl` 完全缺失 → 接入 formatjs 纯 JS polyfill（含全时区数据），否则
  `@js-temporal/polyfill` 在模块求值时就抛 `Intl is not defined`；
- `import.meta.resolve` 不存在 → staging 时按字面量解析成设备 URL 内联；
- `process` 补齐 `prependListener`/`removeAllListeners`/`listeners`/`listenerCount`；
- `node:vm`、`node:v8`、`node:tty` 三个新 host 模块；
- `util` 补 `stripVTControlCharacters`/`TextDecoder`/`aborted`；`events` 补 `on`/
  `errorMonitor`/默认导出；`dns` 补常量与 `promises`；`tls` 补 `checkServerIdentity`；
- `fs` 补 `globSync`/`createWriteStream`/`readSync`，并把 `open()` 包装成 Node 的 FileHandle
  （`writeFile`/`sync`/`close`）——`writeAtomic` 依赖这个形状；
- `crypto` 加真正的 SHA-1（扩展注册表用它算元数据哈希）。

### 4. `node:http` 真正实现（这是 web profile 的地基）

改成基于 `tjs.serve` 的实际实现：

- `IncomingMessage` 从 Fetch Request 反推，`ServerResponse` 收集写入；
- **`#dispatch` 必须 `await res.done` 再返回 Response**：引擎拿走 Fetch Response 后自己流式
  发送，而 webserver 是逐块 `res.write()` 的；不等完成就交出去，每个资源都是空响应；
- `listen()` 的端口要转成数字，且必须显式传 `listenIp`。

### 5. staging 的三处结构性修复

- 深路径自动映射（`pkg/build/src/x` 这类无扩展名 import）；
- 目录型 specifier（`http2-wrapper/source`）解析到 `index.js`；
- 对发布包里"打包器风格"的无扩展名相对 import 补扩展名（761 个文件）。

### 6. 屏蔽（按平台事实，不绕过校验）

在 `10-disable.patch.yml` 增加：`otel`/`session-telemetry-otel`（OTLP 需要出站 HTTP）、
`ptc-runtime`/`workflow-ptc`/`tool-workflow`/`cordis-host-runner`（PTC 要 spawn 独立进程）、
`client-hmr`（设备上没有编辑循环）。**并修了一个长期存在的接线错误**：启动器此前根本
没把 `patchFiles` 传给 `boot()`，整个移动端 patch 层一直是空转。

## 验证

```text
$ node scripts/check-profile-rows.mjs     → all profile rows still exist upstream
$ node build/build-packages.mjs           → built 31 host package(s), exit 0
$ node build/bundle-dsh.mjs               → implemented 30 / missing 0, exit 0
$ node scripts/stage-device-layout.mjs    → import map entries: 9637
$ ./tjs run boot-android-web.mjs          (Android x86_64 模拟器)
  dsh web: http://127.0.0.1:3080/?token=REDACTED
  root context: true
  entries=205 imported=158 disabled=47
  webServer port: 3080
  fallback: object
  advertised url: http://127.0.0.1:3080
  UI fetch: status=404 bytes=0 html=false
```

即：**0 个 required 插件失败**、HTTP 服务在 3080 监听、前端 fallback 已注册、
带 token 的浏览器 URL 已打印。`/data/local/tmp/node_modules/@deepseek-ai/dsh-web-frontend/dist/index.html`
在设备上可读（1009 字节）。

## 遗留

1. **静态资源 404**（最后 1 公里）。fallback 已注册、dist 可读，但 `serveStatic` 的
   `target` 判定落进了 `STATIC_MISS_CODES` 分支。下一步应打印 `distRoot`/`distIndex`/`target`
   三者对比，怀疑 `resolveDistIndex()` 的路径与设备真实布局有细微差异。
2. `credentials` 的 owner-only 校验：provider 的 0600 已实测生效（`after rename: 600`），
   但冷启动时仍报错；怀疑检查发生在文件被 `writeAtomic` 之外的路径创建之后。
3. 其余 47 个 disabled / 若干 pending：`shell`、`subprocess`、`configEditor` 等服务还没有
   provider，`00-providers.patch.yml` 指向的 mobile 包仍是骨架。
4. 真机 arm64 未验证；本轮仍是 x86_64 模拟器。
