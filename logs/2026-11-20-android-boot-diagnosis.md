---
task: 修好模拟器并首次在 Android 上尝试启动 DSH
date: 2026-11-20
status: partial
scope: runtime, providers, smoke
---

## 目标

上几轮模拟器起不来。这轮定位并解决，然后把真实启动打上去。

## 做了什么

- **根因是陈旧锁**：`.toolchain/android-sdk/avd/dshm-test.avd/multiinstance.lock` 残留，
  而进程表里没有 emulator。删掉后 **27.6 秒启动成功**（此前几次 240s 都超时）。
  教训：AVD 启动失败先看 `multiinstance.lock`，别看 `adb devices`。
- 把 `tjs` + `dsh-app.mjs` + `tjs-fs.mjs` + `boot-android.mjs` 推到设备并执行。

## 验证

```
$ adb shell 'cd /data/local/tmp/dshm && ./tjs run boot-android.mjs'
TypeError: not a function
  at boot-android.mjs:11     # await tjs.mkdir(...)

$ ./tjs run probe.mjs        # 探测真实 API 面
typeof globalThis.tjs: object
keys: Error,addSignalListener,args,chdir,chmod,chown,connect,copyFile,createConsole,
      cwd,engine,env,exePath,exec,exit,homeDir,hostName,kill,lchown,link,listen,
      lookup,lstat,lutime,makeDir,makeTempDir,makeTempFile,open,pid,ppid,readDir,
      readFile,readLink,realPath,remove,removeSignalListener,rename,serve,
      setImportMap,spawn,stat,statFs,stderr,stdin,stdout,symlink,system,tmpDir,
      utime,version,watch,writeFile
mkdir -> undefined      makeDir 才是真名
mkdirSync -> undefined  readFileSync -> undefined
```

**两个发现，都很重要：**

1. **`types/*.d.ts` 与实际运行时不一致**。类型里写 `mkdir`/`unlink`，实际公开 API 是
   `makeDir`/`remove`/`readDir`。我的 provider 按类型定义写的，全是错名字。
   教训：涉及第三方运行时时，**以实测 API 面为准，不以 .d.ts 为准**。
2. **我加的同步函数落在内部命名空间，没有出现在公开 `tjs` 上**。
   证据：`llvm-strings tjs | grep -E 'Sync$'` 能看到 `mkdirSync`/`readFileSync` 等字符串，
   但运行时取不到；而 `vm.c:249` 调 `tjs__mod_fs_init(ctx, ns)` 传的 `ns` 不是公开对象——
   公开的 `tjs` 由 JS 层（`src/bundles/c/core/polyfills.c`）构建，名称是那层的别名。

## 遗留（下一步很明确）

1. **把同步面暴露到公开 `tjs`**：两条路——(a) 在 JS 层补包装（`makeDirSync` 等），
   或 (b) 让 provider 通过 `import('tjs:internal/core')` 拿内部命名空间（需确认可达）。
   (a) 更干净，但要在生成的 bundle 里加；需要先看 polyfills 是怎么生成的。
2. **provider 的 API 名要按实测改名**：`mkdir→makeDir`、`unlink/rmdir→remove`、
   `readdir→readDir`。这一条是纯粹的常量替换，但要等同步面解决一起改。
3. `boot-android.mjs` 里 `tjs.mkdir` 直接改成 `tjs.makeDir` 即可先跑通异步路径。
4. zstd / sqlite provider 仍未接。