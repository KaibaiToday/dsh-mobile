# Android 壳（未开始）

计划结构：

```
app/src/main/
├── kotlin/.../MainActivity.kt      承载 WebView，加载 harness 客户端
├── kotlin/.../TjsRuntime.kt        JNI：加载 libtjs.a，注入 __dshmNative
├── kotlin/.../Bridge.kt            packages/bridge IDL 的 Kotlin 实现（生成骨架 + 手写实现）
├── cpp/CMakeLists.txt              链接 runtime-txiki 的 arm64/x86_64 静态库
└── assets/dsh-mobile.hbc           构建产物（不进版本库）
```

第一个里程碑：`TjsRuntime` 能执行一段脚本并 `fetch` 一次（验证 libuv 在 NDK 下可用）。