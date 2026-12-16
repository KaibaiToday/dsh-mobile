import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Add Linux's atomic no-replace move without weakening publication on unsupported kernels. */
export function patchTxikiPublish(txiki) {
  const file = join(txiki, 'src/mod_fs.c')
  let source = readFileSync(file, 'utf8')
  if (source.includes('static JSValue tjs_fs_publish_new')) return
  const anchor = 'static const JSCFunctionListEntry tjs_fs_funcs[] = {'
  if (!source.includes(anchor)) throw new Error('txiki fs registration changed')
  source = source.replace('#include <uv.h>', '#include <uv.h>\n#ifdef __linux__\n#include <sys/syscall.h>\n#include <unistd.h>\n#include <fcntl.h>\n#include <errno.h>\n#endif')
  const block = `static JSValue tjs_fs_publish_new(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {
    const char *source = JS_ToCString(ctx, argv[0]);
    if (!source) return JS_EXCEPTION;
    const char *target = JS_ToCString(ctx, argv[1]);
    if (!target) { JS_FreeCString(ctx, source); return JS_EXCEPTION; }
    int error = UV_ENOTSUP;
#if defined(__linux__) && defined(SYS_renameat2)
    /* RENAME_NOREPLACE=1: one syscall, no overwrite and no check-then-move race. */
    int result = syscall(SYS_renameat2, AT_FDCWD, source, AT_FDCWD, target, 1U);
    error = result == 0 ? 0 : -errno;
#endif
    JS_FreeCString(ctx, source);
    JS_FreeCString(ctx, target);
    if (error) return tjs_throw_errno(ctx, error);
    return JS_UNDEFINED;
}

`
  source = source.replace(anchor, block + anchor + '\n    TJS_CFUNC_DEF("publishNewFile", 2, tjs_fs_publish_new),')
  writeFileSync(file, source)
  const jsFile = join(txiki, 'src/js/core/index.js')
  const js = readFileSync(jsFile, 'utf8')
  if (!js.includes("'publishNewFile'")) {
    if (!js.includes("    'rename',")) throw new Error('txiki public fs exports changed')
    writeFileSync(jsFile, js.replace("    'rename',", "    'rename',\n    'publishNewFile',"))
  }
  console.log('patched atomic no-replace publication')
}
