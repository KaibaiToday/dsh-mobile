---
task: fix-triage-runtime-errors
date: 2026-11-23
status: done
scope: host, runtime, providers, build
---

# 修掉 runtime-error-triage 的四条遗留（Buffer 之后的三条 + 一条连锁）

## 目标

[runtime-error-triage.md](../docs/architecture/runtime-error-triage.md) 里除 #4 Buffer
（[上一轮](2026-11-23-buffer-engine-globals.md)已修）之外的四条：workspace 写盘、Intl
locale 数据、`PACKAGE_PATH_NOT_EXPORTED` 错误分类、skill-filesystem/hmr 屏蔽确认。
要求全部修到设备实测通过。

## 做了什么

### 1. workspace 写盘：根因不是 fs 缺口，是 open() 把目录 chmod 成 0666

triage 时以为要修的是"fs provider 的写盘链路"，逐段复现后发现链路（`open(tmp,'wx')`
→ FileHandle → rename → fsync 目录）其实早就在。真凶是 `core-fs` 的 `open()` 适配层：
签名 `mode = 0o666` 默认值 + 无条件 `chmodSync(target, mode)`。而 `writeAtomic` 的收尾
`fsyncDirectory()` 会 `open(dir, 'r')`——**用默认 0o666 打开目录，然后把这个目录 chmod
成 0666**。目录失去执行位后里面所有路径 EACCES：第一次 workspace 写盘成功、目录被砖、
之后永远失败。这也解释了为什么 11-21 就有 FileHandle 适配、11-23 探测时
`workspaceRegistry` 仍缺失——**每次 boot 都把自己的 storages 目录砖一遍**。

修法：`open()` 的 `mode` 改为可选；只有调用方**显式传了 mode 且 flags 含创建语义**
（`/[wa]/`）才补 chmod。读-only 的 open 永远不 chmod。

设备实测（probe-atomic，逐操作打印目录 mode）：`open(dir,'r')` 那步从 0666 变 0777 保持。

### 2. Intl：装 locale data 之后又暴露两层缺口（NumberFormat、PluralRules）

triage 只发现了"没装 `locale-data/en.js`、没默认时区"。装上后设备实测**仍然**
`TypeError: not a function`——用逐模块 probe 排出：polyfill 装配本身全成功
（DateTimeFormat/__setDefaultTimeZone 都在），是**构造函数内部**炸。

polyfill 的依赖链是隐式的：`DateTimeFormat` 构造时 `new Intl.NumberFormat`（模块级
memoize），`NumberFormat` 又要 `Intl.PluralRules`。QuickJS 没有 ICU，这些都不存在，
而 @formatjs 的每个 polyfill 包**只补自己那一个 formatter**，假定其余是原生的。

修法：`installIntl()` 装完整闭包并固定顺序（pluralrules → listformat → numberformat →
datetimeformat，各带 `locale-data/en.js`），最后 `__setDefaultTimeZone(tz)`。
tz 由调用方传（entry.ts 用 `options.env.TZ`，缺省 UTC）——设备真实时区以后由原生壳
通过 env 提供，这是当前唯一的注入点。

node_modules 里本来就没有这三个包；第一次 `npm install --no-save` 把之前 extraneous
装的 @formatjs 全套剪掉了（11-21 踩过的坑重现）。改成在根 package.json **声明依赖**
后一次装齐，并把三个新包加进 staging roots（`stage-device-layout.mjs` 的 roots 注释
本就写明这些是"runtime infrastructure, not profile dependencies"）。

在桌面 Node 上用 `g.Intl = {}` 模拟无 ICU 环境先行验证装配序，再上设备。

### 3. 错误分类：vendored 算法的 code 没有 Node 的 ERR_ 前缀

triage 的结论方向对（上游 `missingResource()` 按 `error.code` 认"资源缺失"），但归因
点不对：不是 `ModuleLoader.fromInternal()` 返回 undefined（我们的
`createInternalModuleTable` 早就喂了假 loader），而是 vendored `bare-module-resolve`
抛的是 WHATWG 风格 code——**`PACKAGE_PATH_NOT_EXPORTED`，没有 `ERR_` 前缀**——
上游认的是 `ERR_PACKAGE_PATH_NOT_EXPORTED`，于是"包不导出 ./icon"这种合法情况
不被当可选资源，一路冒成启动报错。

修法：`node-loader.ts` 的 `resolveSpecifier` 把 generator 抛出的 ModuleResolveError
原地改名为 Node 拼写（`'ERR_' + code`，五个已知 code 的白名单）。`error.name` 仍是
`ModuleResolveError`，其余调用方（`throwWithImporter` 也按 ERR_ 拼写匹配）一并受益。

### 4. skill-filesystem / hmr：确认屏蔽在位，无需新改动

`hmr`/`client-hmr` 在 `10-disable.patch.yml`（11-21 加入）；`skill-filesystem`
不由我们 patch，是 DSH 加载器自己按服务依赖判定 disabled。设备实测确认三个 entry
全部 `disabled=true imported=false`。

### 5. 顺手修的两个工程 bug（不修会继续坑下一个人）

- **`deploy-device.mjs` 的 `pushTree` 嵌套**：`adb push dir 已存在目录` 会推成
  `dshm/host/host/...`，旧文件留在 import map 路径上——这正是"改了代码设备却跑旧行为"
  的原因（本轮 core-fs 的新 open 推了两次都被嵌套掉）。改成 remove-then-push。
- **`stage-device-layout.mjs` 的伪 `--push`**：flag 被解析但从未使用，头注释却写着
  "push to the device"。删掉 flag，未知参数显式报错并指向 `deploy-device.mjs`。

另外在 [runtime-error-triage.md](../docs/architecture/runtime-error-triage.md) 头部加了
状态注记：四条已修复、其中 #1/#2a 的真实根因比该文原结论更深一层（open 的目录 chmod、
polyfill 的隐式 formatter 依赖闭包），并把读者指回本日志。

## 验证

门禁（改后全部重跑，真实 exit code）：

```text
$ node build/alias-map.mjs                 → 23 modules, 0 unmapped; coverage 23/23
$ node scripts/check-layering.mjs          → layering OK
$ node scripts/verify-upstream-pristine.mjs → upstream pristine OK
$ node scripts/check-profile-rows.mjs      → all profile rows still exist upstream
$ node scripts/check-profile-composition.mjs → composition OK
$ node scripts/check-links.mjs              → links OK

$ node tests/host/module.spec.mjs   → checks: 8, failures: 0（新增 2 条 resolution 用例）
$ node tests/host/fs.spec.mjs       → checks: 17, failures: 0
$ node tests/engine/globals.spec.mjs → checks: 14, failures: 0
  （npm run test:engine 中 fs/module 在本机 QuickJS 失败为 11-23 已记录的既有问题：
   dist-host external 的 @dshm/shared-capabilities 裸导入，与本轮无关）
```

设备（x86_64 模拟器，全新 staging + deploy-device，干净 home）：

```text
$ ./tjs run probe-atomic.mjs
step write+sync+close: OK
step rename: OK
step fsync directory: OK          ← 目录 mode 保持 0777（修复前此步后变 0666）

$ ./tjs run probe-boot-verify.mjs（boot web profile 后逐项断言）
ok   root-context
ok   workspaceRegistry-present
ok   intl-en-us-longOffset :: 11/23/2026, 09:51:41 GMT+00:00
ok   intl-default-timezone :: resolvedOptions().timeZone=UTC
ok   unexported-subpath-code :: code=ERR_PACKAGE_PATH_NOT_EXPORTED name=ModuleResolveError
ok   storages-dir-mode :: mode=0777
ok   storages-dir-writable
RESULT PASS

$ ./tjs run probe-closeout.mjs
ok   svc-directoryPicker / svc-workspaceRegistry
ok   ctx.directoryPickerController :: active
ok   controller-list-call :: {"path":"/data/local/tmp/dshm/home",...}   ← 真实调用成功
（triage #1 的最终症状"directoryPickerController unavailable"消失）

$ ./tjs run probe-entries2.mjs
skill-filesystem: disabled=true imported=false
hmr:            disabled=true imported=false
client-hmr:     disabled=true imported=false
workspace-controller / directory-picker: imported=true
RESULT PASS

$ ./tjs run boot-android-web.mjs      → RESULT PASS（index 200，bundle 200）
  grep MODULE_NOT_FOUND|ModuleResolveError|PACKAGE_PATH|not a function|Buffer is not defined → 0
$ ./tjs run boot-android-headless.mjs → RESULT PASS（tools 27, tool problems: none）
```

## 遗留

1. **设备时区仍是 UTC**：`boot()` 只从 `options.env.TZ` 取，冒烟 launcher 没传。
   正确的设备时区要等原生壳（APK/iOS）启动时注入 env；现在只是"不再 undefined"。
2. **arm64 真机未验证**（同上一轮）。x86_64 模拟器全绿。
3. `installIntl` 只装了 en 的 locale data。上游按用户语言会请求其他 locale——
   到时候按需把 `locale-data/<lang>.js` 加进装配（staging 已按 exports 枚举 import map，
   设备侧无需改动）。
4. triage #2b 选择了"屏蔽"而非实现 watcher；将来若设备上需要文件监听（如插件热装），
   要重新评估 `mod_fswatch`。
5. 契约测试（`tests/contract/run.mjs`）本轮没跑（改动不涉及已覆盖的 16 个模块的
   契约面；node-loader/fs 的行为由 spec 与设备 probe 覆盖）。
