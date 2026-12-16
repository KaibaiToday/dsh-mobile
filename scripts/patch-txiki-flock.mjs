import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadToolchain } from './toolchain.mjs'

/** Add real nonblocking descriptor locks so session persistence never relies on a Node addon. */
export function patchTxikiFlock(txiki) {
  const file = join(txiki, 'src/mod_fs.c')
  let source = readFileSync(file, 'utf8')
  if (source.includes('static JSValue tjs_file_try_lock_exclusive')) return
  source = source.replace('#include <uv.h>', '#include <uv.h>\n#ifndef _WIN32\n#include <sys/file.h>\n#include <errno.h>\n#endif')
  const anchor = 'static const JSCFunctionListEntry tjs_file_proto_funcs[] = {'
  if (!source.includes(anchor)) throw new Error('txiki file method registration changed')
  const block = `static JSValue tjs_file_try_lock_exclusive(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {
    TJSFile *f = tjs_file_get(ctx, this_val);
    if (!f) return JS_EXCEPTION;
#ifndef _WIN32
    /* LOCK_NB never waits; the descriptor owns the lock until close/process death. */
    if (flock(f->fd, LOCK_EX | LOCK_NB) != 0) return tjs_throw_errno(ctx, -errno);
    return JS_UNDEFINED;
#else
    return tjs_throw_errno(ctx, UV_ENOTSUP);
#endif
}

`
  source = source.replace(anchor, block + anchor)
  source = source.replace('    TJS_CFUNC_DEF("fileno", 0, tjs_file_fileno),', '    TJS_CFUNC_DEF("fileno", 0, tjs_file_fileno),\n    TJS_CFUNC_DEF("tryLockExclusive", 0, tjs_file_try_lock_exclusive),')
  writeFileSync(file, source)
  console.log('patched descriptor flock: ' + file)
}

if (process.argv[1]?.endsWith('patch-txiki-flock.mjs')) patchTxikiFlock(loadToolchain(process.argv.slice(2)).txiki)
