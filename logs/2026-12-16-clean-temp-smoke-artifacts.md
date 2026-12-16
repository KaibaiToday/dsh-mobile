---
task: clean-unused-temporary-probe-and-smoke-artifacts
date: 2026-12-16
status: done
scope: chore
---

# 清理未跟踪的临时探测与冒烟产物

## 目标

清掉仓库根目录遗留的一次性 probe 文件、探测目录和 Python 字节码缓存，同时保留 `tests/smoke/` 下的正式测试、构建脚本以及仍需使用的构建工具链与依赖。

## 做了什么

- 先枚举根目录的 `.probe-tmp*`、`probe-*.mjs`，并递归检查受版本控制的源码目录，额外找到 `tests/smoke/__pycache__/android-web-fixture.cpython-312.pyc`。
- 确认这批路径都被 `.gitignore` 覆盖：`git check-ignore -q` 对每个目标均返回 0，删除范围未触碰 Git 跟踪文件。
- 检查跟踪文件引用：正式测试会按需重新创建 `.probe-tmp`；根目录 `probe-*.mjs` 没有任何跟踪源码或脚本引用，均为早期的一次性环境/API 探测。
- 删除 61 个顶层目标、共 777 个文件（8,234,863 字节）：根目录全部 `.probe-tmp*`（含 Android 浏览器编译/探测、picker XML/截图、临时 provider 脚本和回归测试产生的临时目录）、六个根目录 `probe-*.mjs`，以及 `tests/smoke/__pycache__`。
- 没有删除正式的 `tests/smoke/` 用例，也没有删除 `.stage/`、`dist-*`、APK 构建目录、`.toolchain/`、`node_modules/` 或旧构建日志。

## 验证

清理前：

```text
$ git status --short --branch
## main...origin/main

$ # 根目录 probe 目标汇总（同名脚本与目录一并计入）
targets=61
```

清理时按目标校验路径位于工作区内且被 Git 忽略，再执行删除；关键输出：

```text
targets=61
files_to_remove=777 bytes_to_remove=8234863
remaining_root_probe=0
smoke_pycache_exists=False
remaining_project_probe_matches=0
```

清理后：

```text
$ git status --short --branch
## main...origin/main

$ git ls-files tests/smoke | Measure-Object
tracked_smoke_files=18
```

清理动作没有改动任何受版本控制文件；正式冒烟测试仍保留 18 个跟踪文件。

## 遗留

- 被删的一次性临时探测产物不在版本控制中，也无法从 Git 恢复；已提交的正式测试和文档不受影响。
- 该轮清理后测试仍会创建 `.probe-tmp*`；随后已在[目录规范任务](2026-12-16-standardize-log-and-temp-dirs.md)中统一迁移到 `.tmp/`。
- 该轮只处理清理；本日志及日志索引随后与目录规范改动一起提交。
