---
task: 给 txiki.js 补同步文件 API（用户决策：tjs 补 sync 而非改上游）
date: 2026-11-20
status: done
scope: runtime, providers
---

## 目标

上一轮暴露的取舍：DSH 的 `initProfile` 用 `mkdirSync`，而 tjs 的文件 I/O 全是异步的。
两条路——给 tjs 补同步面，或让上游接受异步初始化（违反零 patch）。用户决定：**补 tjs**。

## 做了什么

`src/mod_fs.c` 新增 7 个 C 函数、10 条注册（复用 libuv 的同步形态，callback 传 NULL）：

| 函数 | uv 调用 |
| --- | --- |
| `readFileSync` | `uv_fs_open/fstat/read/close` |
| `writeFileSync` | `uv_fs_open/write/close` |
| `readDirSync` | `uv_fs_scandir` + `scandir_next` |
| `unlinkSync` / `rmdirSync` / `accessSync` | `uv_fs_unlink/rmdir/access`（magic 分发） |
| `renameSync` / `copyFileSync` | `uv_fs_rename/copyfile`（magic 分发） |
| `realPathSync` / `chmodSync` | `uv_fs_realpath/chmod` |

顺带发现：tjs **原本就有** `mkdirSync` / `statSync`（标为 Internal），所以真正缺的是其余 10 个。

`packages/providers/fs-mobile/src/tjs-fs.ts` 的同步面从"全部抛 ENOTSUP"改为接上这些函数。

## 验证

```
$ node scripts/build-txiki-android.mjs --abi x86_64 --api 28
EXIT=0        # 333/333，tjs 31.1 MB

$ llvm-nm tjs | grep tjs_fs_.*_sync
t tjs_fs_chmod_sync    t tjs_fs_readdir_sync   t tjs_fs_readfile_sync
t tjs_fs_realpath_sync t tjs_fs_simple_sync    t tjs_fs_two_path_sync
t tjs_fs_writefile_sync

$ llvm-strings tjs | grep -E 'Sync$'
accessSync chmodSync copyFileSync mkdirSync readDirSync readFileSync
realPathSync renameSync rmdirSync statSync unlinkSync writeFileSync
```

符号与注册名都在二进制里——这次是**编进去了**，不是"应该能编过"。

## 遗留

1. **设备端启动冒烟仍未跑通**：模拟器这几次起不来（`adb devices` 为空，240s 内 `sys.boot_completed` 不为 1）。
   早前一次 33 秒启动成功过，所以是 AVD 锁/环境抖动，不是代码问题。需要在环境干净时重跑
   `node build/bundle-android-boot.mjs` + 推三件套执行。
2. `truncateSync` 与 `readLinkSync` 未加进 C（启动路径用不到），provider 里显式 ENOTSUP。
3. 补的同步 API **只有 tjs 有**，桌面 qjs 没有——所以桌面启动冒烟仍会卡在 posix/Windows 路径上，
   这条验证只能在设备/模拟器上做。
4. 新增的 C 代码在 `patches/` 之外直接改了 `deps` 相邻的 `src/`——**需要在 `packages/runtime-txiki`
   里记为本地补丁并纳入 VERSION 说明**，否则下次 `fetch-txiki-deps` 会覆盖掉。这是当前最急的收尾项。