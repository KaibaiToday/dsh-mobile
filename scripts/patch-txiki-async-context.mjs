// Replays engine-owned async context; never alters upstream/dsh or Promise.prototype.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'

/** Add context capture at engine job/reaction registration and native timer creation. */
export function patchTxikiAsyncContext(root) {
  const pending = []
  function patch(relative, transforms) {
    const path = join(root, relative)
    let source = readFileSync(path, 'utf8')
    if (source.includes('DSHM_ASYNC_CONTEXT_V1')) {
      // Reverse in dependency order: later replacements can contain earlier anchors.
      for (const [before, after] of [...transforms].reverse()) {
        if (source.split(after).length !== 2) throw new Error('async context applied drift: ' + relative + ': ' + after.slice(0, 75))
        source = source.replace(after, before)
      }
      return
    }
    for (const [before, after] of transforms) {
      if (source.split(before).length !== 2) throw new Error('async context anchor drift: ' + relative + ': ' + before.slice(0, 75))
      source = source.replace(before, after)
    }
    pending.push([path, "/* DSHM_ASYNC_CONTEXT_V1 */\n" + source])
  }
  patch('deps/quickjs/quickjs.h', [[
    'JS_EXTERN bool JS_IsJobPending(JSRuntime *rt);',
    "JS_EXTERN JSValue JS_GetAsyncContext(JSContext *ctx);\nJS_EXTERN void JS_SetAsyncContext(JSContext *ctx, JSValueConst value);\nJS_EXTERN bool JS_IsJobPending(JSRuntime *rt);"
  ]])
  patch('deps/quickjs/quickjs.c', [
    ['    JSValue current_exception;', "    JSValue current_exception;\n    JSValue async_context; /* owned external GC root, like job argv */"],
    ["    JSJobFunc *job_func;\n    int argc;", "    JSJobFunc *job_func;\n    JSValue async_context;\n    int argc;"],
    ["    init_list_head(&rt->job_list);\n\n    if (JS_InitAtoms(rt))", "    rt->async_context = JS_UNDEFINED;\n    init_list_head(&rt->job_list);\n\n    if (JS_InitAtoms(rt))"],
    ["int JS_EnqueueJob(JSContext *ctx, JSJobFunc *job_func,\n                  int argc, JSValueConst *argv)",
     "static int js_enqueue_job_context(JSContext *ctx, JSJobFunc *job_func,\n                  int argc, JSValueConst *argv, JSValueConst async_context)"],
    ['    e->job_func = job_func;', "    e->job_func = job_func;\n    e->async_context = js_dup(async_context);"],
    ['bool JS_IsJobPending(JSRuntime *rt)', "JSValue JS_GetAsyncContext(JSContext *ctx) {\n    return js_dup(ctx->rt->async_context);\n}\n\nvoid JS_SetAsyncContext(JSContext *ctx, JSValueConst value) {\n    JSValue previous = ctx->rt->async_context;\n    ctx->rt->async_context = js_dup(value);\n    JS_FreeValue(ctx, previous);\n}\n\nint JS_EnqueueJob(JSContext *ctx, JSJobFunc *job_func, int argc, JSValueConst *argv) {\n    return js_enqueue_job_context(ctx, job_func, argc, argv, ctx->rt->async_context);\n}\n\nbool JS_IsJobPending(JSRuntime *rt)"],
    ['    res = e->job_func(e->ctx, e->argc, vc(e->argv));', "    JSValue previous_context = rt->async_context;\n    rt->async_context = e->async_context; /* transfer job ownership for callback duration */\n    res = e->job_func(e->ctx, e->argc, vc(e->argv));\n    JS_FreeValue(ctx, rt->async_context);\n    rt->async_context = previous_context;"],
    ['    JS_FreeValueRT(rt, rt->current_exception);', "    JS_FreeValueRT(rt, rt->current_exception);\n    JS_FreeValueRT(rt, rt->async_context);\n    rt->async_context = JS_UNDEFINED;"],
    ['            JS_FreeValueRT(rt, e->argv[i]);', "            JS_FreeValueRT(rt, e->argv[i]);\n        JS_FreeValueRT(rt, e->async_context);"],
    ["    JSValue handler;\n} JSPromiseReactionData;", "    JSValue handler;\n    JSValue async_context;\n} JSPromiseReactionData;"],
    ['    JS_FreeValueRT(rt, rd->handler);', "    JS_FreeValueRT(rt, rd->handler);\n    JS_FreeValueRT(rt, rd->async_context);"],
    ['            JS_MarkValue(rt, rd->handler, mark_func);', "            JS_MarkValue(rt, rd->handler, mark_func);\n            JS_MarkValue(rt, rd->async_context, mark_func);"],
    ['        rd->handler = js_dup(handler);', "        rd->handler = js_dup(handler);\n        rd->async_context = js_dup(ctx->rt->async_context);"],
    ["        args[4] = value;\n        JS_EnqueueJob(ctx, promise_reaction_job, 5, args);", "        args[4] = value;\n        js_enqueue_job_context(ctx, promise_reaction_job, 5, args, rd->async_context);"],
    ["        args[4] = s->promise_result;\n        JS_EnqueueJob(ctx, promise_reaction_job, 5, args);", "        args[4] = s->promise_result;\n        js_enqueue_job_context(ctx, promise_reaction_job, 5, args, rd->async_context);"]
  ])
  patch('src/timers.c', [
    ["    JSValue func;\n    int argc;", "    JSValue func;\n    JSValue async_context;\n    int argc;"],
    ['    th->func = JS_UNDEFINED;', "    th->func = JS_UNDEFINED;\n    JS_FreeValue(ctx, th->async_context);\n    th->async_context = JS_UNDEFINED;"],
    ['    th->func = JS_DupValue(ctx, func);', "    th->func = JS_DupValue(ctx, func);\n    th->async_context = JS_GetAsyncContext(ctx);"],
    ['    tjs_call_handler(th->ctx, th->func, th->argc, th->argv);', "    JSValue previous_context = JS_GetAsyncContext(th->ctx);\n    JS_SetAsyncContext(th->ctx, th->async_context);\n    tjs_call_handler(th->ctx, th->func, th->argc, th->argv);\n    JS_SetAsyncContext(th->ctx, previous_context);\n    JS_FreeValue(th->ctx, previous_context);"]
  ])
  patch('src/vm.c', [
    ['TJSRuntime *TJS_NewRuntime(void) {', "static JSValue dshm_context_get(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {\n    return JS_GetAsyncContext(ctx);\n}\n\nstatic JSValue dshm_context_set(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {\n    JS_SetAsyncContext(ctx, argc ? argv[0] : JS_UNDEFINED);\n    return JS_UNDEFINED;\n}\n\nTJSRuntime *TJS_NewRuntime(void) {"],
    ["    JSValue global_obj = JS_GetGlobalObject(ctx);\n    JSValue core =", "    JSValue global_obj = JS_GetGlobalObject(ctx);\n    JSValue async_context = JS_NewObjectProto(ctx, JS_NULL);\n    JS_SetPropertyStr(ctx, async_context, \"get\", JS_NewCFunction(ctx, dshm_context_get, \"get\", 0));\n    JS_SetPropertyStr(ctx, async_context, \"set\", JS_NewCFunction(ctx, dshm_context_set, \"set\", 1));\n    JS_SetPropertyStr(ctx, async_context, \"version\", JS_NewInt32(ctx, 1));\n    JS_DefinePropertyValueStr(ctx, global_obj, \"__dshmAsyncContext\", async_context, 0);\n    JSValue core ="]
  ])
  for (const [path, source] of pending) writeFileSync(path, source)
  return pending.map(([path]) => path)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('async context patched: ' + patchTxikiAsyncContext(loadToolchain().txiki).length + ' files')
}