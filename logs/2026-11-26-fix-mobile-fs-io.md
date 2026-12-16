---
task: fix-mobile-fs-io
date: 2026-11-26
status: done
scope: host/provider/plugin/profile/test
---

## 目标

修复 ISSUES/202611242142.txt 中 grep 等文件操作不可用，并核查移动宿主的读写链路。保持 upstream/dsh 只读。

## 做了什么

- 搜索根因是 npm 搜索工具依赖 ripgrep/subprocess，而 mobile child_process 明确 ENOTSUP；新增自有 mobile-fs-search 插件，按原 tool-fs-search 行 id 替换，接入实际 APK/web/headless/probe 启动和设备 staging，保持参数及结构化输出字段。没有启用尚为 skeleton 的整套 providers patch。
- fs/promises 原来没有 open 导出，上游 fs-local 原子写入直接依赖它。提取共同 FileHandle 适配器；显式绑定原型 chmod，避免 QuickJS 原生对象展开遗漏方法导致 write/edit 全部失败。
- writeFile/readFile 循环完成 partial I/O；补充编码、取消与排他创建 flags。read stream 改为按 start/end 分块读取，直接委托 async generator 以保持背压及提前 break 的 finally 关闭。write stream 原 final 回调未被 host Writable 调用，改为 end 前落盘，失败发 error，成功才 finish。
- provider 异步 append 改原生 a 打开，避免读旧内容再整文件重写的竞态和错误吞掉；同步追加保留原字节，只忽略 ENOENT。递归 rm 支持普通文件，force 不再吞 EACCES 等真实错误。
- 新增读写回归、真实 npm fsio 原子写入/覆盖/中文文件/窗口读取集成验证和移动搜索测试。更新 manifest、ISSUES，记录准确的待设备验收状态。
- 工作区没有 Git 元数据，无法输出 git diff；通过读取所有改动源码、独立审查和行为验证核对。上游完整性门禁验证了 20410 文件。

## 验证

以下 node 使用会话运行时绝对路径 C:/Users/user/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe，未修改 PATH。

- node --test --test-isolation=none tests/regression/*.test.mjs → tests 24 / pass 24 / fail 0。常规 --test 在当前 Windows sandbox 触发子进程管道 spawn EPERM，进程内模式通过。
- 使用 node_modules/@esbuild/win32-x64/esbuild.exe CLI 重新 bundle core-fs（host-buffer/stream/events alias，shared-capabilities external）后 node tests/host/fs.spec.mjs → checks: 17, failures: 0 / RESULT PASS。
- 使用相同 esbuild CLI 将 tests/host/fs.spec.mjs 及 shared-capabilities 打为 dist-android/fs.mjs 后 upstream/experiments/engines/bin/qjs-windows-x86_64.exe dist-android/fs.mjs → checks: 17, failures: 0 / RESULT PASS。裸 qjs 原 spec 因无法解析包名失败，独立 bundle 验证通过。
- node scripts/check-layering.mjs → scanned 72 files / layering OK。
- node scripts/verify-upstream-pristine.mjs → upstream files: 20410 / upstream pristine OK。
- node build/alias-map.mjs → 23 modules / 0 unmapped / 23 done。
- node scripts/check-profile-rows.mjs → upstream rows: 203, our rows: 199 / all profile rows still exist upstream。
- node scripts/check-profile-composition.mjs → patches: 6, rows touched: 42 / composition OK。
- node scripts/check-links.mjs → checked 160 links / links OK。
- 子代理执行 node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --module nodenext --target es2022 --allowImportingTsExtensions packages/plugins/mobile-fs-search/src/index.ts → exit 0。
- 子代理执行 node scripts/stage-device-layout.mjs → exit 0 / import map entries: 8992；实际新插件 ESM 与 import-map 映射已生成。旧 CJS 打包循环仍有 spawn EPERM skipped，不能据此声明整体设备布局可启动。
- node tests/smoke/run.mjs → no bundle yet - run node build/bundle.mjs first（跳过，没有端到端验证）。
- node scripts/check-worklog.mjs --write → wrote logs/INDEX.md (67 entries) / work logs OK；node scripts/check-worklog.mjs --strict → work logs: 67 / work logs OK。
- .toolchain/android-sdk/platform-tools/adb.exe devices → List of devices attached，列表为空；本轮未构建/安装 APK，未做设备验收。

## 遗留

- 侧栏 workspaceFiles 文件搜索是独立 RPC，仍调用 npm ripgrep 链路，本轮模型 grep/glob 替换不会恢复该入口。
- 移动 grep 使用 JS Unicode 正则，非 ripgrep 全语法；glob 为明确子集。隐藏/ignored 包含，VCS/内部链接跳过，显式 SharedStorage 链接根可用。非 UTF8/NUL 二进制跳过。单文件 4 MiB、总读取 20 MiB、50000 entries/matches，超限拒绝；无 spill 文件。个别同步正则不能强制取消。
- 同步 provider 追加仍需读合并重写，原生同步 API 无 append；多写者原子追加请用异步接口。
- read stream 的 for-await 路径已修背压，通用 host-stream 的 data/pipe 路径不在本次全面重构范围；write stream 仍收集完整内容并同步落盘。
- 待连接 Android 设备，重新构建有效布局/APK后验收读取、write/edit、中文及外部 SharedStorage、grep/glob 命中/零命中/取消。不要用 staging exit 0 或旧 smoke 占位入口代替设备端证明。
