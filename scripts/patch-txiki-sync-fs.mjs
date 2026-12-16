// scripts/patch-txiki-sync-fs.mjs - re-apply the synchronous fs additions to txiki.js.
//
// txiki.js ships an async-only file API, but DSH's startup path calls mkdirSync before
// anything awaits. The synchronous face is therefore added to src/mod_fs.c - a local
// patch, not an upstream change, living entirely inside .toolchain/.
//
// fetch-txiki-deps.mjs re-extracts deps/ but not src/, so this stays applied; if the
// source tree is ever re-downloaded, run this script again. It is idempotent.
//
//   node scripts/patch-txiki-sync-fs.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const tools = loadToolchain(process.argv.slice(2))
const target = join(tools.txiki, 'src/mod_fs.c')
if (!existsSync(target)) { console.log('missing ' + target); process.exit(1) }

let source = readFileSync(target, 'utf8')
if (source.includes('tjs_fs_readfile_sync')) { console.log('already patched'); process.exit(0) }

const BLOCK = "\n/* ------------------------------------------------------------------ sync face\n * Node's fs has a synchronous face and the harness uses it during startup\n * (initProfile calls mkdirSync). libuv exposes every operation in a synchronous\n * form when the callback is NULL, so these are thin and share the same errno\n * mapping as the async versions.\n */\n\nstatic JSValue tjs_fs_readfile_sync(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {\n    const char *path = JS_ToCString(ctx, argv[0]);\n    if (!path) {\n        return JS_EXCEPTION;\n    }\n\n    uv_loop_t *loop = tjs_get_loop(ctx);\n    uv_fs_t req;\n    int fd = uv_fs_open(loop, &req, path, O_RDONLY, 0, NULL);\n    uv_fs_req_cleanup(&req);\n    if (fd < 0) {\n        JS_FreeCString(ctx, path);\n        return tjs_throw_errno(ctx, fd);\n    }\n\n    uv_fs_fstat(loop, &req, fd, NULL);\n    size_t size = (size_t) req.statbuf.st_size;\n    uv_fs_req_cleanup(&req);\n\n    uint8_t *buf = js_malloc(ctx, size ? size : 1);\n    if (!buf) {\n        uv_fs_close(loop, &req, fd, NULL);\n        uv_fs_req_cleanup(&req);\n        JS_FreeCString(ctx, path);\n        return JS_EXCEPTION;\n    }\n\n    size_t total = 0;\n    while (total < size) {\n        uv_buf_t b = uv_buf_init((char *) buf + total, (unsigned) (size - total));\n        int r = uv_fs_read(loop, &req, fd, &b, 1, (int64_t) total, NULL);\n        uv_fs_req_cleanup(&req);\n        if (r < 0) {\n            js_free(ctx, buf);\n            uv_fs_close(loop, &req, fd, NULL);\n            uv_fs_req_cleanup(&req);\n            JS_FreeCString(ctx, path);\n            return tjs_throw_errno(ctx, r);\n        }\n        if (r == 0) {\n            break;\n        }\n        total += (size_t) r;\n    }\n\n    uv_fs_close(loop, &req, fd, NULL);\n    uv_fs_req_cleanup(&req);\n    JS_FreeCString(ctx, path);\n    JSValue result = TJS_NewUint8Array(ctx, buf, total);\n    js_free(ctx, buf);\n    return result;\n}\n\nstatic JSValue tjs_fs_writefile_sync(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {\n    const char *path = JS_ToCString(ctx, argv[0]);\n    if (!path) {\n        return JS_EXCEPTION;\n    }\n\n    size_t size = 0;\n    uint8_t *data = NULL;\n    JSValue ab = JS_GetTypedArrayBuffer(ctx, argv[1], NULL, NULL, NULL);\n    if (JS_IsException(ab)) {\n        JS_FreeCString(ctx, path);\n        return JS_EXCEPTION;\n    }\n    data = JS_GetArrayBuffer(ctx, &size, ab);\n\n    uv_loop_t *loop = tjs_get_loop(ctx);\n    uv_fs_t req;\n    int fd = uv_fs_open(loop, &req, path, O_WRONLY | O_CREAT | O_TRUNC, 0666, NULL);\n    uv_fs_req_cleanup(&req);\n    if (fd < 0) {\n        JS_FreeValue(ctx, ab);\n        JS_FreeCString(ctx, path);\n        return tjs_throw_errno(ctx, fd);\n    }\n\n    size_t written = 0;\n    while (written < size) {\n        uv_buf_t b = uv_buf_init((char *) data + written, (unsigned) (size - written));\n        int r = uv_fs_write(loop, &req, fd, &b, 1, (int64_t) written, NULL);\n        uv_fs_req_cleanup(&req);\n        if (r < 0) {\n            uv_fs_close(loop, &req, fd, NULL);\n            uv_fs_req_cleanup(&req);\n            JS_FreeValue(ctx, ab);\n            JS_FreeCString(ctx, path);\n            return tjs_throw_errno(ctx, r);\n        }\n        written += (size_t) r;\n    }\n\n    uv_fs_close(loop, &req, fd, NULL);\n    uv_fs_req_cleanup(&req);\n    JS_FreeValue(ctx, ab);\n    JS_FreeCString(ctx, path);\n    return JS_UNDEFINED;\n}\n\nstatic JSValue tjs_fs_readdir_sync(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {\n    const char *path = JS_ToCString(ctx, argv[0]);\n    if (!path) {\n        return JS_EXCEPTION;\n    }\n\n    uv_loop_t *loop = tjs_get_loop(ctx);\n    uv_fs_t req;\n    int r = uv_fs_scandir(loop, &req, path, 0, NULL);\n    JS_FreeCString(ctx, path);\n    if (r < 0) {\n        uv_fs_req_cleanup(&req);\n        return tjs_throw_errno(ctx, r);\n    }\n\n    JSValue list = JS_NewArray(ctx);\n    uv_dirent_t ent;\n    uint32_t index = 0;\n    while (uv_fs_scandir_next(&req, &ent) != UV_EOF) {\n        JS_SetPropertyUint32(ctx, list, index++, JS_NewString(ctx, ent.name));\n    }\n    uv_fs_req_cleanup(&req);\n    return list;\n}\n\nstatic JSValue tjs_fs_simple_sync(JSContext *ctx, JSValue this_val, int argc, JSValue *argv, int magic) {\n    const char *path = JS_ToCString(ctx, argv[0]);\n    if (!path) {\n        return JS_EXCEPTION;\n    }\n\n    uv_loop_t *loop = tjs_get_loop(ctx);\n    uv_fs_t req;\n    int r = 0;\n    switch (magic) {\n        case 0: r = uv_fs_unlink(loop, &req, path, NULL); break;\n        case 1: r = uv_fs_rmdir(loop, &req, path, NULL); break;\n        case 2: r = uv_fs_access(loop, &req, path, F_OK, NULL); break;\n        default: r = UV_EINVAL; break;\n    }\n    uv_fs_req_cleanup(&req);\n    JS_FreeCString(ctx, path);\n    if (r != 0) {\n        return tjs_throw_errno(ctx, r);\n    }\n    return JS_UNDEFINED;\n}\n\nstatic JSValue tjs_fs_two_path_sync(JSContext *ctx, JSValue this_val, int argc, JSValue *argv, int magic) {\n    const char *from = JS_ToCString(ctx, argv[0]);\n    if (!from) {\n        return JS_EXCEPTION;\n    }\n    const char *to = JS_ToCString(ctx, argv[1]);\n    if (!to) {\n        JS_FreeCString(ctx, from);\n        return JS_EXCEPTION;\n    }\n\n    uv_loop_t *loop = tjs_get_loop(ctx);\n    uv_fs_t req;\n    int r = 0;\n    if (magic == 0) {\n        r = uv_fs_rename(loop, &req, from, to, NULL);\n    } else {\n        r = uv_fs_copyfile(loop, &req, from, to, 0, NULL);\n    }\n    uv_fs_req_cleanup(&req);\n    JS_FreeCString(ctx, from);\n    JS_FreeCString(ctx, to);\n    if (r != 0) {\n        return tjs_throw_errno(ctx, r);\n    }\n    return JS_UNDEFINED;\n}\n\nstatic JSValue tjs_fs_realpath_sync(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {\n    const char *path = JS_ToCString(ctx, argv[0]);\n    if (!path) {\n        return JS_EXCEPTION;\n    }\n    uv_loop_t *loop = tjs_get_loop(ctx);\n    uv_fs_t req;\n    int r = uv_fs_realpath(loop, &req, path, NULL);\n    JS_FreeCString(ctx, path);\n    if (r != 0) {\n        uv_fs_req_cleanup(&req);\n        return tjs_throw_errno(ctx, r);\n    }\n    JSValue result = JS_NewString(ctx, (const char *) req.ptr);\n    uv_fs_req_cleanup(&req);\n    return result;\n}\n\nstatic JSValue tjs_fs_chmod_sync(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {\n    const char *path = JS_ToCString(ctx, argv[0]);\n    if (!path) {\n        return JS_EXCEPTION;\n    }\n    int32_t mode = 0;\n    if (JS_ToInt32(ctx, &mode, argv[1])) {\n        JS_FreeCString(ctx, path);\n        return JS_EXCEPTION;\n    }\n    uv_loop_t *loop = tjs_get_loop(ctx);\n    uv_fs_t req;\n    int r = uv_fs_chmod(loop, &req, path, mode, NULL);\n    uv_fs_req_cleanup(&req);\n    JS_FreeCString(ctx, path);\n    if (r != 0) {\n        return tjs_throw_errno(ctx, r);\n    }\n    return JS_UNDEFINED;\n}\n\n"

const anchor = 'static const JSCFunctionListEntry tjs_fs_funcs[] = {'
if (!source.includes(anchor)) { console.log('anchor not found; txiki.js changed shape'); process.exit(1) }
source = source.replace(anchor, BLOCK + anchor)

const entryAnchor = [
  '    /* Internal */',
  '    TJS_CFUNC_DEF("mkdirSync", 2, tjs_fs_mkdir_sync),',
  '    TJS_CFUNC_DEF("statSync", 1, tjs_fs_stat_sync),',
].join('\n')
const entryNew = entryAnchor + [
  '',
  '    /* Sync face: Node startup calls these before anything awaits. */',
  '    TJS_CFUNC_DEF("readFileSync", 1, tjs_fs_readfile_sync),',
  '    TJS_CFUNC_DEF("writeFileSync", 2, tjs_fs_writefile_sync),',
  '    TJS_CFUNC_DEF("readDirSync", 1, tjs_fs_readdir_sync),',
  '    TJS_CFUNC_MAGIC_DEF("unlinkSync", 1, tjs_fs_simple_sync, 0),',
  '    TJS_CFUNC_MAGIC_DEF("rmdirSync", 1, tjs_fs_simple_sync, 1),',
  '    TJS_CFUNC_MAGIC_DEF("accessSync", 1, tjs_fs_simple_sync, 2),',
  '    TJS_CFUNC_MAGIC_DEF("renameSync", 2, tjs_fs_two_path_sync, 0),',
  '    TJS_CFUNC_MAGIC_DEF("copyFileSync", 2, tjs_fs_two_path_sync, 1),',
  '    TJS_CFUNC_DEF("realPathSync", 1, tjs_fs_realpath_sync),',
  '    TJS_CFUNC_DEF("chmodSync", 2, tjs_fs_chmod_sync),',
].join('\n')
if (!source.includes(entryAnchor)) { console.log('registration anchor not found'); process.exit(1) }
source = source.replace(entryAnchor, entryNew)

writeFileSync(target, source)
console.log('patched ' + target)
console.log('next: node scripts/build-txiki-android.mjs --abi x86_64 --api 28')
