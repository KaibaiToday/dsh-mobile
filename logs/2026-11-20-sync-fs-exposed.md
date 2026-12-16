---
task: 方案 B——把同步文件 API 暴露给用户代码，并在设备上验证
date: 2026-11-20
status: partial
scope: runtime, providers, smoke
---

## 目标

上一轮查明：同步函数编进了内部命名空间，但公开 `tjs` 是 JS 白名单，取不到。用户选方案 B（改 vm.c 暴露）。

## 做了什么

1. `vm.c` 新增 `tjs__expose_sync_fs()`，在 `tjs__core` bundle 执行后调用。
2. 第一版直接往公开 `tjs` 上加属性 → **`TypeError: object is not extensible`**（对象被冻结）。
3. 第二版改为复制一份再替换全局 → **`TypeError: 'tjs' is read-only`**（全局绑定只读）。
4. 第三版改为暴露到独立全局 **`globalThis.tjsSync`** —— 绕过冻结，语义也更明确。
5. `mod_fs.c` 修了两处真实 bug：
   - `readDirSync` 的 `uv_fs_scandir_next` 循环只判 EOF、没判负错误码 → **段错误**；
   - `mkdirSync` 把 `{recursive:true}` 对象用 `JS_ToInt32` 转成 0 → 目录被创建成 **`d---------`（mode 000）**，
     后续写入全部 EACCES。改为只接受数字 mode，并支持 options 对象的 `mode`/`recursive`。
6. `tjs-fs.ts` 按**实测 API 名**重写（`makeDir`/`remove`/`readDir`/`realPath`），同步面走 `tjsSync`。

## 验证

```
$ ./tjs run probe.mjs
tjsSync: object
keys: accessSync,chmodSync,copyFileSync,makeDirSync,mkdirSync,readDirSync,readFileSync,
      realPathSync,renameSync,rmdirSync,statSync,unlinkSync,writeFileSync
mkdirSync ok / writeFileSync ok / readFileSync: "sync works"
{"entries":["a.txt"],"isDir":true}      # readDirSync 已不崩
```

设备端启动链路推进过程（每一步都是真实进展）：

```
1. tjs.mkdir is not a function        → API 名是 makeDir
2. node:fs has no provider            → provider 未接线
3. ENOENT: mkdirSync 父目录不存在      → 预建 profiles/
4. EACCES: d--------- (mode 000)      → mkdirSync 的 mode 转换 bug
5. JSON parse at position 10          → 当前阻塞点
```

调用栈现在到了：`runProfile → composeProfile → prepareProfile → loadProfile →
readProfileManifest`，profile 目录与 `package.json` 都已正确写入（设备上 `od -c` 确认内容是合法 JSON）。

## 遗留

1. **JSON 解析仍失败**：文件内容正确，说明读取端返回的不是文本。怀疑 `readProfileManifest`
   走的是异步 `readFile` 而非 sync 路径，而 provider 的异步 `readFile` 没有处理 encoding 参数。
   下一步：给异步 `readFile` 也加 encoding 支持，并确认 DSH 用的是哪条路径。
2. **退出时段错误**：`tjsSync` 对象的构造/释放可能有引用计数问题（`JS_DupValue` 后的所有权）。
   不致命（进程已跑完），但要修，否则长跑会累积。
3. zstd / sqlite provider 仍未接。