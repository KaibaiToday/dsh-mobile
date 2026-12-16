# 分层：为什么是这五层

```
runtime-txiki (0) → host-* (1) → bridge (2) → providers-* (3) → profile-mobile (4)
```

## 每层的一个判据

| 层 | 判据：能不能在桌面 Node 上跑测试？ | 判据：知不知道 DSH 存在？ |
| --- | --- | --- |
| 0 runtime | 否（要设备/模拟器） | 否 |
| 1 host-* | **能**（纯 JS，除了桥调用） | **否** |
| 2 bridge | 能（接口 + 桩） | 否 |
| 3 providers | 能（用桩桥） | **是**（实现 DSH 的服务定义） |
| 4 profile | 能（配置校验） | **是** |

"能不能在桌面跑测试"是分层的真正理由：兼容层 90% 的 bug 是语义不一致（错误码、事件顺序、
返回值形状），这些在桌面上用 Node 的同一套输入做对照就能抓到，不需要设备。

## 边界怎么判

三个典型问题：

**Q：`fs` 需要平台路径规则，放哪？**
`host-fs` 只做 Node 语义（错误码、`Dirent` 形状、`stats`），真正的字节读写走 `bridge.fs`。
路径规则用 `host-path`，因为它是纯函数。

**Q：`node:vm` 要建 QuickJS Context，算平台相关吗？**
算，但接口是纯的：`host-vm` 暴露 `Script`/`createContext`，内部调用运行时提供的
`globalThis.__dshmRuntime.newContext()`。运行时对象由 `runtime-txiki` 注入，
`host-vm` 不链接任何原生库。

**Q：provider 能不能直接用 `host-fs`？**
不能。provider 只依赖 `bridge`。否则 provider 会绑定我们的实现，
换宿主（比如将来换回 Node）时无法复用。

## 门禁如何判断

`scripts/check-layering.mjs` 按包名前缀判层，发现 `层号更大 → 更小` 的 import 就失败；
另外禁止任何包 import `@deepseek-ai/dsh-*`（`profile-mobile` 除外，它是层 4）。

```bash
node scripts/check-layering.mjs   # scanned N files / layering OK
```
