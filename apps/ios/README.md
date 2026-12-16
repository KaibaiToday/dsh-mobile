# iOS 壳（未开始）

计划结构：

```
App/
├── App.swift                       WKWebView + 生命周期
├── TjsRuntime.swift                链接 libtjs.a，注入 __dshmNative
├── Bridge.swift                    packages/bridge IDL 的 Swift 实现
└── Resources/dsh-mobile.hbc        构建产物（不进版本库）
```

## iOS 特有的两个硬约束

1. **没有 fork/exec**：`bridge.process.spawn` 一律抛 `ENOTSUP`。需要执行能力时，
   profile 把 `ctx.subprocess` 指向远端执行世界。
2. **没有 JIT**：QuickJS 本来就是解释器，这一点反而一致；但正则/循环类热点要下推原生。

第一个里程碑：`TjsRuntime` 能跑通一个 host 模块的单测（验证无 JIT 下的构建与嵌入）。