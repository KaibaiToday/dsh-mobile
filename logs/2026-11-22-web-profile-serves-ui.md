---
task: web-profile-boots-on-android
date: 2026-11-22
status: done
---

# Web profile 在 Android/txiki 上跑通

## 目标

让 `dsh --profile web` 在 Android 上的 txiki.js 里完成 `boot()`，并把浏览器 UI 真正服务出来。

## 做了什么

接续上一轮（容器层已跑通、静态资源 404）。这一轮把最后一段打通。

### 1. 静态资源 404 的真正原因：我们的 `path.resolve` 保留了尾斜杠

静态服务器的路由判定是：

```js
const target = resolve(normalize(join(distRoot, new URL(request.url).pathname)))
if (target === distRoot || target === distIndex) { ...渲染 index... }
```

请求 `/` 时 `join(distRoot, '/')` 得到 `dist/`，Node 的 `resolve` 会把尾斜杠**去掉**从而等于
`distRoot`；我们的实现保留了它，于是 `target` 变成 `dist/`，两个相等判断都失败，落到
`readFile(目录)` 分支，被归类为 miss → 404。

修法是让 `posixResolve` 与 `win32Resolve` 都遵守 Node 的契约：**resolve 不返回尾分隔符**
（normalize 保留，resolve 去掉——这个差别不是格式问题，而是调用方做相等比较的依据）。

对照 Node 的差分验证：

```text
OK "/"          node="/a/b"           host="/a/b"
OK "/./"        node="/a/b"           host="/a/b"
OK "/x/"        node="/a/b/x"         host="/a/b/x"
OK "/index.html" node="/a/b/index.html" host="/a/b/index.html"
OK ""           node="/a/b"           host="/a/b"
OK "../c"       node="/a/c"           host="/a/c"
failures: 0
```

### 2. 401 不是故障，而是浏览器的两段式鉴权

修好 404 后立刻变成 **401**，一度以为是鉴权坏了。读 `connection.authorizeIndex` 才明白
这是设计：

1. 带 `?token=…` 的 `GET /` → **303 `location: ./` + `set-cookie`**（换发会话 cookie）
2. 带 cookie 的 `GET /` → 200 + index.html

冒烟脚本原先只做第一跳就看状态码，所以永远拿不到页面。改成完整两跳后：

```text
token request: status=303 location=./ cookie=true
index: status=200 bytes=39127 html=true
bundle: assets/index-Ciz7DZxv.js -> 200 bytes=1093870
```

顺手确认了二进制资源也正确（PNG 19258 字节、SVG、webmanifest 全部 200）。

### 3. 把临时探针收敛成一个可复用的冒烟脚本

`tests/smoke/boot-android-web.mjs`：启动 web profile，然后按浏览器的方式走完
「launch token → 会话 cookie → index → 应用 bundle」，任一环节失败即可从输出定位。

## 验证

```text
$ ./tjs run boot-android-web.mjs           (Android x86_64 模拟器)
  dsh web: http://127.0.0.1:3080/?token=REDACTED
  root context: true
  entries=205 imported=158 disabled=47
  webServer port: 3080
  advertised url: http://127.0.0.1:3080
  token request: status=303 location=./ cookie=true
  index: status=200 bytes=39127 html=true
  bundle: assets/index-Ciz7DZxv.js -> 200 bytes=1093870
  RESULT PASS

$ node scripts/check-layering.mjs            → layering OK
$ node scripts/verify-upstream-pristine.mjs  → upstream pristine OK
$ node scripts/check-profile-rows.mjs        → all profile rows still exist upstream
$ node scripts/check-profile-composition.mjs → composition OK
$ node scripts/check-links.mjs               → links OK
$ node build/alias-map.mjs                   → 23 modules, 0 unmapped; coverage 22/23
$ node scripts/check-worklog.mjs             → work logs OK
```

## 遗留

1. **还没在真机跑过**，只有 x86_64 模拟器。arm64 二进制已交叉编译但未验证。
2. 47 个 disabled 里有一部分是"还没有 provider"而非"平台不支持"：`shell`、`subprocess`、
   `configEditor` 仍缺实现，`00-providers.patch.yml` 指向的 `*-mobile` 包还是骨架。
   把它接起来之后 `tool-bash`、`tool-fs`、`permission` 等才会激活。
3. `node:repl` 是 manifest 里唯一剩下的 `todo`（覆盖率 22/23）。
4. 凭据存储：owner-only 校验靠 provider 写入后 chmod 0600 满足，已验证生效；但真机上应改为
   依赖应用 UID 沙箱，而不是落在全局可写的 `/data/local/tmp`。
5. 浏览器端只验证到"资源可取"，没有真实浏览器渲染/交互验证（模拟器内无 GUI 浏览器）。
