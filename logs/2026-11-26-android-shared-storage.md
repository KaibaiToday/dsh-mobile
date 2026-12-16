---
task: 接入用户授权的 Android 本机共享存储
date: 2026-11-26
status: done
scope: android, provider, test, docs
---

## 目标

用户明确选择“本机共享存储直接访问”，而不是 SAF。让用户主动在系统授权后使用 Documents/Download 等目录作为会话工作区；不做云盘和 Android/data 绕过，上游只读。

## 做了什么

- [原生授权组件](../apps/android/app/src/main/java/com/dshm/harness/SharedStorageAccess.java)提供可见的“共享文件”入口、访问范围说明、授权设置跳转和复制路径。Android 11+ 以 Environment.isExternalStorageManager 查询真实状态，Android 10 使用运行时读写权限；onResume 重新查询，不自动发起授权、不用本地标记假装授权。
- Manifest 登记 MANAGE_EXTERNAL_STORAGE 和 maxSdk29 读写权限，Android 10 使用 legacy external storage。用户撤销由系统直接限制文件 I/O。
- 授权后在应用 home 创建 SharedStorage 符号链接指向系统共享根，已有用户条目不覆盖。目录浏览仍使用现有上游 browse；provider 原先把 symlink dirent 当普通文件，现保留 isSymbolicLink 并用 native lstat，支持 browse 跟随快捷方式。
- 应用顶部增加固定 44dp 的原生授权栏，WebView 留出空间；日志和配置继续位于应用私有目录。
- 增加 [symlink 回归](../tests/regression/shared-storage-dirent.test.mjs)、[设备读写测试](../tests/engine/shared-storage.spec.mjs)，协议测试可通过独占测试目录验证外部工作区绑定和相对读。

## 验证

实际命令与关键结果：

```text
node scripts/android-arm64.mjs release
34 host packages / 27 implemented, 0 missing / 8986 import entries
build id 85d6a9257aac67cb / 11191 layout files / signed APK 42.0 MB
node scripts/build-apk.mjs --abi arm64-v8a --fixture
independent fixture APK built
node --test --test-isolation=none tests/regression/shared-storage-dirent.test.mjs tests/regression/jsonl-publication.test.mjs tests/regression/file-handle-lock.test.mjs tests/regression/workspace-create.test.mjs tests/smoke/mobile-app-boot-identity.spec.mjs
pass 8 / fail 0
```

Activity 设备测试使用独立 com.dshm.harness.fixture，未覆盖用户应用。通过 appops 对独立包模拟授权状态切换，真实 Activity 引擎执行而不是 root：

```text
Activity denied: PASS
Activity allowed: PASS
Activity denied: PASS
PASS Activity: denied / read-update-create-rename-list-delete / revoked
Activity engine identity: untrusted_app (not root, not runas_app)
shared storage: workspace registered + session bound + relative file read
session prompt: accepted after first durable write
initial/fresh connection: 101 + events ready + session/control baseline (2 sessions) + bidirectional heartbeat
SharedStorage shortcut: verified
exit 0
```

授权在新启动的 Activity 进程中仍生效，撤销后读返回拒绝。UIAutomator 检查原生共享文件按钮及说明对话框，点击前往授权后 dumpsys 显示 `com.android.settings/.Settings$AppManageExternalStorageActivity`。自动化未替用户点击真实应用授权，测试仅独立包。

门禁实际输出：layering OK (69 files)、upstream pristine OK (20410 files)、23 modules/0 unmapped、profile rows 全有效、composition OK。使用原有签名重建正式 APK。

踩坑：run-as 即使 appops allow 仍处于不同共享存储挂载视图，不能当作应用授权失败；改为 Activity 实际进程后通过。测试最初等待废弃 .unpacked-v1 标记，后改 build-id.txt；注入探针位于 launcher 的 const tjs 之前导致 TDZ，改用 globalThis.tjs。以上均是测试夹具问题，不改变生产权限策略。

正式 APK SHA256：`038a28dbd8c6852aa412860fe8568d13496292155cc2f6e08b1f0aedac4a8b5e`。收尾 worklog index 66 entries / strict work logs OK；links 160 / links OK；独立 fixture 卸载 Success，模拟器正常退出 exit 0。

## 遗留

- Android 11/API30 模拟器实测通过；Android 10 的运行时权限分支编译通过，尚无 API29 设备验收。
- 没有 SAF/云盘、外部命令、跨应用私有目录访问；Android/data/obb 等仍受系统限制。
- 当前是全共享存储特殊授权，范围大于单个工作区；界面已明确告知，授权需用户主动完成，撤销在系统设置操作。
- 未验证真实模型在外部目录执行文件工具写操作；原生读写矩阵及会话相对读取均实测通过。
- 发布应用商店前需另行评估所有文件访问政策，本次交付为本地安装包。
