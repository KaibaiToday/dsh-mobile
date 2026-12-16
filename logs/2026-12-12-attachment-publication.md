---
task: 附件原子发布可选 native bridge 接缝
date: 2026-12-12
status: done
---

## 目标

主代理已在真实 Activity app domain 确认 hard link 返回 EACCES。保留全局 node:fs link 语义，仅为移动附件发布接入可选 native no-replace 能力；不能用普通 rename 或失败后 fallback 掩盖原子性/权限错误。

## 做了什么

BridgeIdl 增加 optional filePublication.publishNewFile(source,target)，契约明确同文件系统原子不覆盖发布：成功可消费 source，EEXIST 保留两条路径。主代理负责 launcher 在同一次 installBridge 中同时注入 image 与 filePublication（installBridge 目前整体替换登记，不应分两次覆盖）。

attachment-mobile storage 增加局部 helper，通过 bridge() 读取能力；无 bridge 或能力缺失才使用既有 Node link。能力存在时保留 receiver 调用；形状无效明确 ENOTSUP；native EACCES/EXDEV/ENOTSUP 等失败不 fallback。原 EEXIST 已有内容 hash/size 校验、chmod、目录 fsync 和 finally staging unlink 保持；native move 消耗 staging 后的 ENOENT 继续容忍。没有修改 fs.link 或直接访问 native global。

新增三项 source-bundle 回归：能力消费 staging 与重复上传不覆盖；EACCES 失败保留 cause、无 link fallback、staging 清理；EEXIST 时已有损坏目标拒绝且不替换。成功能力的测试使用 Node link+unlink 仅模拟 no-replace 与 consume 契约，不宣称模拟 renameat2 的完整原子 move 或 Android SELinux。

保留原 Node fallback 回归并统计 provider.link 调用；零字节 capability 发布也有检查。新增 @dshm/bridge import 需要同步 attachment leaf tsconfig paths 和 crypto-stream / attachment-host-write fixture aliases，已获主代理明确授权并补齐。

## 验证

```text
node --test tests/regression/attachment-host-write.test.mjs
tests 5, pass 5, fail 0, cancelled 0, skipped 0
node node_modules/typescript/bin/tsc -p packages/providers/attachment-mobile/tsconfig.json
exit 0
```

首次 attachment fixture 打包发现缺 @dshm/bridge alias，已定位并修复；另静态搜索发现 crypto-stream fixture 同样导入 storage，已补同一 alias。源码已冻结并通知主代理，主代理接线、全回归与设备验收；本子代理未操作设备或重建共享产物。

## 遗留

真实 app domain 的 native renameat2(RENAME_NOREPLACE) 路径及上传闭环仍由主代理构建后验收；本日志 done 指此授权接缝实现与最小测试完成，不代表设备结果。跨文件系统 EXDEV 不应自动降级 copy/rename。安装 bridge 的测试需避免共享 registry 污染；本次回归仅临时设置现有 global fallback 并在 t.after 恢复。未更新日志索引。
