# 构建流水线：从 npm 包到 APK

```
1 resolve   ─  锁定 @deepseek-ai/dsh@<version>（不是 upstream/dsh 那份克隆）
2 alias     ─  由 packages/host/manifest.json 生成 node:* 别名表
3 bundle    ─  esbuild 打成单个 ESM：dist/dsh-mobile.js
4 bytecode  ─  qjsc 预编译成字节码（设备上不跑编译器）
5 embed     ─  字节码 + 资源打进 APK / IPA
6 native    ─  链接 libtjs.a，注入 __dshmNative
```

## 为什么第 1 步用 npm 而不是克隆

`upstream/dsh/` 只用于分析和契约测试。产物必须来自发布版，否则"我们测的"和"用户跑的"不是同一份代码。

## 别名表是唯一的改写点

上游源码里的 `import { readFile } from 'node:fs/promises'` **一个字都不改**：

```js
// build/bundle.mjs
alias: aliasTable(manifest)   // 'node:fs/promises' -> '@dshm/host-fs'
```

`build/bundle.mjs` 在打包前会检查 manifest：只要还有 `status !== 'done'` 的模块就拒绝出包，
所以不会出现"打出来的包缺一个模块，到运行时才炸"。

## 字节码

qjsc 预编译有两个好处：启动更快；设备上不需要源码解析（也就没有 `eval` 相关的策略风险）。
代价是构建期多一步，且调试符号要单独发布。

## 产物

| 产物 | 大小目标 |
| --- | --- |
| `dist/dsh-mobile.js` | < 8 MB（未压缩，含 249 个闭包包） |
| `dist/dsh-mobile.hbc` | < 6 MB |
| APK（arm64） | < 40 MB |
