# logs/runtime — 本机原始日志

这里放本机的**原始命令输出**，例如构建、模拟器、npm、冒烟、设备调试。目录按本地月份分桶：

```text
logs/runtime/YYYY-MM/<name>.log
```

除本 README 外均被 `.gitignore` 忽略，不要提交；正式任务记录仍写在本目录外的 `logs/YYYY-MM-DD-<slug>.md`。不要把 `*.log` / `*.out` 放在仓库根目录或 `logs/` 根目录，也不要把 `.tmp/` 的内容移到这里提交。

## 写入方式

PowerShell：

```powershell
$month = Get-Date -Format 'yyyy-MM'
$dir = "logs/runtime/$month"
New-Item -ItemType Directory -Force $dir | Out-Null
node scripts/build-apk.mjs --abi arm64-v8a *> "$dir/apk-build.log"
```

bash：

```bash
mkdir -p "logs/runtime/$(date +%Y-%m)"
node scripts/build-apk.mjs --abi arm64-v8a > "logs/runtime/$(date +%Y-%m)/apk-build.log" 2>&1
```

脚本需要直接拿日志路径时，使用 `scripts/workspace-paths.mjs` 的 `runtimeLogPath(name)`；临时文件使用同一模块的 `createTempDir(prefix)`，它只会在仓库根目录的 `.tmp/` 下创建 scratch。

## 归档规则

- 文件名要能看出输出来源；同日多份时加序号或日期，例如 `emulator-headless-20261216.log`。
- 不再需要的日志直接删除，不要靠 ignore 让根目录变干净。
- 日志可能含本机绝对路径、token、cookie 或用户数据。保留前先脱敏（用 `REDACTED` 替换），并且不要因为目录已忽略就把真实凭据留在共享机器上。
- `2026-11/` 是历史根目录日志的归档：只移动位置，不改写内容（`dev-web` 的旧 launch token 已在归档时脱敏为 `REDACTED`）。
