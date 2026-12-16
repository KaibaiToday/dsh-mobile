---
task: 打通 provider 接线，启动推进到 profile 初始化
date: 2026-11-19
status: partial
scope: profile-mobile, build, smoke
---

## 目标

上一轮诊断出"provider 的 setter 和 DSH 用的不是同一个模块实例"。这轮把入口改造做完并验证。

## 做了什么

- `packages/profile-mobile/src/entry.ts` 重写为**打包入口**：按序装 globals → process →
  全部 provider（fs / crypto / zlib / sqlite / os / perf / console）→ 再 `import` DSH。
  它与 DSH 打进同一个模块图，所以 setter 配置的就是 DSH 导入的那一份。
- `build/bundle-dsh.mjs` 增加应用入口模式（默认），`--probe` 保留用于只看依赖图。
  产物：`dist-dsh/dsh-app.mjs`（1.69 MB，应用）与 `dist-dsh/dsh.mjs`（1.65 MB，探测）。
- `tests/smoke/boot-dsh.mjs` 改为调 `app.boot({...})`，传入 Node fs 适配器。
- `packages/providers/fs-mobile/src/tjs-fs.ts`：**tjs 后端的 fs provider**（真实移动端实现）。
- `tests/smoke/boot-android.mjs` + `dist-dsh/{tjs-fs,boot-android}.mjs`：设备端启动入口。

## 验证

```
$ node build/bundle-dsh.mjs
bundled: dist-dsh/dsh-app.mjs  1.6 MB
node: modules the real graph reaches: 30   implemented: 30   missing: 0

$ node tests/smoke/boot-dsh.mjs
app bundle exports: boot
FAILED at boot: ENOENT ... mkdir 'C:\Users\user\Desktop\dsh-mobile\C:\Users\user\.dsh\profiles\headless'
  at mkdirSync (fs-provider-node.mjs:70)
  at mkdirSync (dsh-app.mjs:1255)
  at initProfile (dsh-app.mjs:12088)
  at loadProfile → prepareProfile → composeProfile → runProfile
```

**接线成功了**：调用栈显示 `runProfile → composeProfile → prepareProfile → loadProfile →
initProfile → mkdirSync → 我们的 host-fs → Node 真实 fs`。整条链路是通的。

## 新的阻塞点：posix 语义 vs Windows 桌面

失败原因不是代码错，而是**测错了地方**：`host-path` 按设计是 posix（Android/iOS 都是），
Windows 的 `C:\...` 在 posix 语义下不是绝对路径，被 `join(cwd, ...)` 拼到了 cwd 后面。

所以正确做法不是给 host-path 加 Windows 分支（那会让移动端背上无关复杂度），
而是**把启动冒烟挪到 Android**。已写好 `boot-android.mjs` + tjs fs provider 并推到设备，
但模拟器这次没能启动（240s 内 `sys.boot_completed` 一直不为 1；此前一次是 33s 启动成功的）。
属于环境抖动/AVD 锁问题，不是代码问题——需要重跑一次确认。

## 遗留

1. **重跑 Android 启动冒烟**（`node build/bundle-android-boot.mjs` 后推三件套执行）。
2. zstd：桌面用 CompressionStream 只做了 gzip；Android 需接 libzstd（bridge 已声明 `zlib.zstd`）。
3. sqlite provider 未接。
4. `DSH_HOME` 覆盖未生效到最后使用点（快照里设了 temp home，DSH 仍解析到 `C:\Users\user\.dsh`），
   设备版需一并确认。
5. `tjs-fs` 的同步面全部抛 ENOTSUP——如果上游某处在启动路径上用了 `*Sync`，会立刻暴露。
