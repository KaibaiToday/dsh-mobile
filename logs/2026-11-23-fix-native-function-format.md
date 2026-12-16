---
task: fix-native-function-format-and-verify-headless-tools
date: 2026-11-23
status: done
---

# 修掉纯对象判定根因，headless 的工具面从 10 个恢复到 27 个

## 目标

上一轮留下「`shell`/`subprocess` provider 缺失，`tool-bash` 无法激活」这条线。继续往下查，
弄清设备上的 agent 到底能用哪些工具、缺的到底是 provider 还是别的东西。

## 做了什么

### 1. 真正的根因：`Function.prototype.toString` 归一化没有生效

一开始以为是 provider 缺失，逐层排查后发现两件事：

- **web profile 里 `tool-fs`/`tool-todo`/`tool-web` 是上游 `dsh-web-app` 主动禁用的**
  （浏览器面把文件访问放到另一条路径），不是我们的 bug；
- headless profile 里这些行是启用的，但工具注册不上。

顺着 `tool-fs` 的注册失败往下挖，拿到真实报错：

```text
unsupported JSON schema: parameters must be an object of value schemas
```

这是 `dsh-tools` 编译工具参数 schema 时的校验。它用 `isIntrinsicObjectPrototype` 判断
「这是一个普通的对象字面量」，而那个判断的核心是：

```js
Function.prototype.toString.call(constructor) === 'function Object() { [native code] }'
```

QuickJS-ng 的原生函数格式是**三行**（`{\n    [native code]\n}`），所以这个相等判断永远为
false —— **每个普通对象都被当成异类（exotic）**，于是所有工具定义都被拒绝。

我们其实早就有 `installNativeFunctionFormat()` 做归一化，但**它只挂在
`installNodeGlobals()` 上**，而启动器用的是 `installEngineGlobals()`。等于这段修复从未生效。

修法：在 `installEngineGlobals()` 里也调用它（幂等，靠 `__dshmNodeFormat` 标记防重复包装）。

验证（两个 realm 都测）：

```text
expected: "function Object() { [native code] }"
actual:   "function Object() { [native code] }"
match: true
inner realm match: true
```

这一条同时解释了之前反复出现的 `TypeError: not a function` —— 那些大多是被同一个判定拖下水的。

### 2. headless 需要一个 task 参数

修完上面的问题后 headless 的工具仍是 10 个。继续查依赖链：

`fs` ← `fs-sandbox` ← `sandboxPolicy` ← `headlessStartup`

headless bundle 把 `sandbox-policy` 行改成 `inject: [headlessStartup]`，而 `headlessStartup`
由 `dsh --profile headless "<task>"` 的位置参数产生。我们的冒烟脚本没传 task，整条链断掉，
于是 `fs`/`workingDirectory` 服务缺失，`tool-fs` 一直等依赖。

补上 task 后：

```text
修复前：tools (10): create_goal,exit_plan_mode,get_goal,job_kill,job_list,job_output,todo_write,update_goal,web_fetch,web_search
修复后：tools (27): …,edit,glob,grep,read,read_image,write,working_directory,…
```

并把这条写进 `tests/smoke/boot-android-headless.mjs`（原来根本没有 headless 冒烟）。

### 3. `createRequire` 的绝对路径解析错误

```js
const target = normalize(join(dirname(parent), specifier))   // 对 '/abs/x' 也走这条
```

`join` 会把绝对路径拼到父目录后面（`join('/a/lib', '/abs/x') === '/a/lib/abs/x'`），所以
绝对路径永远解析不到。改成：绝对 specifier 就是目标，只有 `./`/`../` 才相对父文件。

### 4. 测试基建：host spec 在 Node 下跑不起来

`fs.spec` 与 `module.spec` 一直 exit=1 且无输出。原因是 `dist-host` 的产物把
`@dshm/shared-capabilities` 留着 external（它是跨 realm 注册表，不该内联），而 Node 无法
解析这个裸名。

修法：`build-packages.mjs` 额外产出 `dist-host/shared-capabilities.js`，并在
`node_modules/@dshm/shared-capabilities` 写一个最小包声明。现在 17 个 host spec 全部可跑。

顺手纠正 `module.spec` 一个过时的期望：`require('some-package')` 对**不存在的包**应报
`MODULE_NOT_FOUND`（Node 的实际行为），`ERR_REQUIRE_UNAVAILABLE` 是「能解析但本引擎没有
CommonJS loader」时才用的。

## 验证

```text
$ node build/build-packages.mjs            → built 34 host package(s), exit 0
$ node build/alias-map.mjs                 → 23 modules, 0 unmapped; coverage 23/23
$ node scripts/check-layering.mjs          → layering OK
$ node scripts/verify-upstream-pristine.mjs → upstream pristine OK
$ node scripts/check-profile-rows.mjs      → all profile rows still exist upstream
$ node scripts/check-profile-composition.mjs → composition OK
$ node scripts/check-links.mjs             → links OK

$ 17 个 host spec 全部 RESULT PASS（含新增 readline/process/repl）

$ ./tjs run boot-android-headless.mjs   (Android x86_64)
  root context: true
  entries=102 imported=86 disabled=16
  tools (27): …,edit,glob,grep,read,read_image,write,working_directory,…
  tool problems: none
  RESULT PASS

$ ./tjs run boot-android-web.mjs
  root context: true
  entries=205 imported=164 disabled=41
  index: status=200 bytes=39127 html=true
  bundle: assets/index-Ciz7DZxv.js -> 200 bytes=1093870
  RESULT PASS
```

## 遗留

1. **工具没有真正执行过一次完整调用**。`tools.get(name).execute(args, exec)` 需要执行器
   构造的 `exec` 上下文（cwd、signal、sandbox 策略），我没有伪造它。已验证到「27 个定义
   全部编译成 JSON Schema 且都有可执行 handler」，再往下一步需要真实 agent 轮次（要 LLM 凭据）。
2. `shell` 服务仍缺失 → `tool-bash` 无法激活。这是原生 `spawn` 能力：bridge IDL 只有
   `process.spawn(argv, opts) → pid`，**没有 stdio 管道**，而 `subprocess` 契约要求
   `stdout`/`stderr` 流与 `collected` 读取器。原生壳尚未开始，无法验证，所以没有实现一个
   「看起来能用」的 provider。
3. `working-directory` 在 web profile 下仍等服务（web 面由客户端负责路径）。
4. 仍未在 arm64 真机验证。
