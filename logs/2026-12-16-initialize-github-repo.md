---
task: initialize-git-repository-and-sanitize-before-upload
date: 2026-12-16
status: done
scope: chore
---

# 初始化 Git 仓库、脱敏并准备首次上传

## 目标

工作区此前没有 `.git`。把真正属于源码、文档和调研证据的内容纳入一个本地初始提交，排除本机临时产物与敏感信息，再推送到 GitHub；不创建历史中已有密钥的提交，也不为收尾再叠加第二个提交。

## 做了什么

- 扩展 `.gitignore`：排除 probe、staging、`dist-*`、Android 构建/收集目录、引擎缓存与生成的 win32 boot bundle、Python 字节码、本机日志/截图、编辑器与个人工作笔记；并登记 `.env*`（保留示例）、`.npmrc`、`.netrc`、私钥/证书容器和 Android 签名材料的兜底规则。
- 把两篇早期实测日志中真实出现过的本地 `dsh web` launch token 替换为 `REDACTED`。作为测试占位符出现的 `?token=never-log`、`?token=secret` 等未改写。
- 把本机用户名对应的绝对路径改为通用 `user` 占位，或改为脚本相对路径；涉及历史日志、Android image README 和契约 fixture。`node-surface.cjs` 的 JSON 报告只记录仓库 basename，`derive-mobile-profile.cjs` 和 `boot-deep.mjs` 改用仓库相对路径。
- 修复两个 fixture 生成器，避免再次 `npm run gen:fixtures` 时把本机路径带回：`path-fixtures.mjs` 在写出前把真实 cwd 及父目录映射到固定的 `C:\Users\user\Desktop\dsh-mobile`，`util-fixtures.mjs` 只保留 `Error: boom` 首行，丢弃随机器变化的 stack frame。重新生成并验证 `tests/host/path.spec.mjs` 与 `tests/host/util.spec.mjs`。
- 把指向未入库 `.probe-tmp/`、Android build 布局和未配置 `.toolchain/` 的 Markdown 链接改成行内代码，避免公开仓库出现失效链接或给出不存在证据的可点击入口。
- 把 `upstream/experiments/engines/results/*.txt` 三份 UTF-16 引擎输出按其编码解码为 UTF-8，避免 Git 把证据当二进制；转换前单独复扫用户名与凭据模式，无命中，文本内容保持不变。
- 本地仓库使用 `main`、`core.autocrlf=false` 和 GitHub noreply 作者邮箱，不改全局 Git 身份，不把个人邮箱写进提交元数据；GitHub 登录使用已有的 `gh` keyring 凭据。

## 验证

实际命令与关键输出：

```text
$ npm run gen:fixtures
wrote 250 cases to tests/contract/fixtures/path.cases.mjs
wrote os.cases.mjs
wrote util.cases.mjs

$ node tests/host/path.spec.mjs
cases: 250, checks: 503, failures: 0
RESULT PASS

$ node tests/host/util.spec.mjs
checks: 16, failures: 0
RESULT PASS

$ node --test --test-isolation=none tests/regression/*.test.mjs
tests 130
pass 130
fail 0

$ node scripts/check-layering.mjs
scanned 100 files
layering OK

$ node scripts/verify-upstream-pristine.mjs
upstream files: 20410
upstream pristine OK

$ node build/alias-map.mjs
23 modules used by the mobile closure, 0 unmapped
coverage: 23/23 modules implemented (23 done, 0 wip, 0 todo)

$ node scripts/check-profile-rows.mjs
upstream rows: 203, our rows: 199
all profile rows still exist upstream

$ node scripts/check-profile-composition.mjs
actual npm release: 5 overlays, 212 root declarations, 42 builtin mappings
composition OK (APK overlays and both Agent presets)

$ node scripts/check-links.mjs
checked 264 links
links OK
```

提交范围检查：`git ls-files --others --exclude-standard` 从忽略规则调整前的 1841 个文件 / 约 549 MB 缩小到 498 个文件；加入本日志并转换证据编码后最终为 499 个文件、约 4.7 MB。候选集中没有超过 5 MB 的文件，也没有 `.apk/.dll/.exe/.class/.dex/.pyc/keystore` 等二进制产物。

临时脚本逐文件扫描全部候选文本（UTF-16 证据另行解码）：未命中私钥、GitHub token、AWS/Google/Slack token、JWT、Bearer 值、个人邮箱和本机用户名/用户目录。仅有的泛化误报已人工复核：upstream 哈希基线里的 `sk-` 子串，以及 `https://u:p@example.test/` 测试 URL。修复后再次扫描 `?token=`：仅剩两处 `REDACTED` 与测试占位符 `never-log`。最后统一为 UTF-8，`git diff --cached --numstat` 不再报告二进制文件。

## 遗留

- 两条历史日志中的本地 launch token 已不再写入提交；无法仅凭日志确认对应临时进程或凭据当前是否已失效。如仍认为其可能有效，应按已暴露凭据轮换。
- 被忽略的 probe、构建目录、APK、引擎缓存和 `.workbuddy` 仍保留在本地磁盘供继续开发，但不会进入提交；未执行删除。
- 现有 `.github/workflows/canary.yml` 会调用按设计非零退出的 `tests/contract/run.mjs`（上游双引擎 Vitest adapter 尚未实现），本次未修改该 CI 语义。
