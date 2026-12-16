// Apply the Android server WebSocket control-frame additions to the pinned txiki source.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function patchTxikiWsPing(txiki) {
  const replacements = [
    ['    bool is_text;\n} TJSWsServerPendingWrite;', '    enum lws_write_protocol protocol;\n} TJSWsServerPendingWrite;'],
    ['WS_EVENT_CLOSE, WS_EVENT_ERROR, WS_EVENT_MAX', 'WS_EVENT_CLOSE, WS_EVENT_ERROR, WS_EVENT_PONG, WS_EVENT_MAX'],
    ['/* server-level: open, message, close, error */', '/* server-level: open, message, close, error, pong */'],
    ['        case LWS_CALLBACK_SERVER_WRITEABLE: {', `        case LWS_CALLBACK_RECEIVE_PONG: {
            TJSWsConnection *ws = (TJSWsConnection *) lws_wsi_user(wsi);
            if (ws && JS_IsFunction(ws->ctx, s->ws_callbacks[WS_EVENT_PONG])) {
                JSValue payload = JS_NewArrayBufferCopy(ws->ctx, len ? in : (const uint8_t *) "", len);
                if (JS_IsException(payload)) {
                    return -1;
                }
                JSValue args[] = { ws->this_val, payload };
                tjs_call_handler(ws->ctx, s->ws_callbacks[WS_EVENT_PONG], 2, args);
                JS_FreeValue(ws->ctx, payload);
            }
            return 0;
        }

        case LWS_CALLBACK_SERVER_WRITEABLE: {`],
    ['            memcpy(buf + LWS_PRE, pw->data, pw->len);\n\n            enum lws_write_protocol wp = pw->is_text ? LWS_WRITE_TEXT : LWS_WRITE_BINARY;\n            int n = lws_write(wsi, buf + LWS_PRE, pw->len, wp);', '            if (pw->len) {\n                memcpy(buf + LWS_PRE, pw->data, pw->len);\n            }\n            int n = lws_write(wsi, buf + LWS_PRE, pw->len, pw->protocol);'],
    [' *   wsError: function | null', ' *   wsError: function | null\n *   wsPong: function | null'],
    ['"wsOpen", "wsMessage", "wsClose", "wsError"', '"wsOpen", "wsMessage", "wsClose", "wsError", "wsPong"'],
    ['static void wsconn_queue_write(TJSWsConnection *ws, const uint8_t *data, size_t len, bool is_text) {', 'static bool wsconn_queue_write(TJSWsConnection *ws, const uint8_t *data, size_t len,\n                               enum lws_write_protocol protocol) {'],
    [`    if (!pw) {
        return;
    }
    pw->data = js_malloc(ws->ctx, len);
    if (!pw->data) {
        js_free(ws->ctx, pw);
        return;
    }
    memcpy(pw->data, data, len);
    pw->len = len;
    pw->is_text = is_text;`, `    if (!pw) {
        return false;
    }
    pw->data = NULL;
    if (len) {
        pw->data = js_malloc(ws->ctx, len);
        if (!pw->data) {
            js_free(ws->ctx, pw);
            return false;
        }
        memcpy(pw->data, data, len);
    }
    pw->len = len;
    pw->protocol = protocol;`],
    ['        lws_callback_on_writable(ws->wsi);\n    }\n}\n\nstatic JSValue tjs_wsconn_send_text', '        lws_callback_on_writable(ws->wsi);\n    }\n    return true;\n}\n\nstatic JSValue tjs_wsconn_send_text'],
    ['    wsconn_queue_write(ws, (const uint8_t *) text, len, true);\n\n    JS_FreeCString(ctx, text);\n    return JS_UNDEFINED;', '    bool queued = wsconn_queue_write(ws, (const uint8_t *) text, len, LWS_WRITE_TEXT);\n\n    JS_FreeCString(ctx, text);\n    return queued ? JS_UNDEFINED : JS_EXCEPTION;'],
    ['    wsconn_queue_write(ws, buf + off, size, false);\n    return JS_UNDEFINED;', '    return wsconn_queue_write(ws, buf + off, size, LWS_WRITE_BINARY) ? JS_UNDEFINED : JS_EXCEPTION;'],
    ['static JSValue tjs_wsconn_close(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {', `static JSValue tjs_wsconn_ping(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {
    TJSWsConnection *ws = tjs_wsconn_get(ctx, this_val);
    if (!ws) {
        return JS_EXCEPTION;
    }
    if (!ws->wsi) {
        return JS_ThrowTypeError(ctx, "WebSocket is closed");
    }
    if (argc == 0 || JS_IsUndefined(argv[0])) {
        return wsconn_queue_write(ws, NULL, 0, LWS_WRITE_PING) ? JS_UNDEFINED : JS_EXCEPTION;
    }

    size_t len, off = 0;
    const uint8_t *data;
    const char *text = NULL;
    JSValue backing = JS_UNDEFINED;
    if (JS_IsString(argv[0])) {
        text = JS_ToCStringLen(ctx, &len, argv[0]);
        if (!text) {
            return JS_EXCEPTION;
        }
        data = (const uint8_t *) text;
    } else {
        data = JS_GetArrayBuffer(ctx, &len, argv[0]);
        if (!data) {
            JS_FreeValue(ctx, JS_GetException(ctx));
            size_t backing_len, bpe;
            backing = JS_GetTypedArrayBuffer(ctx, argv[0], &off, &len, &bpe);
            if (JS_IsException(backing)) {
                return JS_EXCEPTION;
            }
            data = JS_GetArrayBuffer(ctx, &backing_len, backing);
            if (!data) {
                JS_FreeValue(ctx, backing);
                return JS_EXCEPTION;
            }
            data += off;
        }
    }

    JSValue result = len > 125 ? JS_ThrowRangeError(ctx, "WebSocket ping payload exceeds 125 bytes")
                              : (wsconn_queue_write(ws, data, len, LWS_WRITE_PING) ? JS_UNDEFINED : JS_EXCEPTION);
    if (text) {
        JS_FreeCString(ctx, text);
    }
    JS_FreeValue(ctx, backing);
    return result;
}

static JSValue tjs_wsconn_close(JSContext *ctx, JSValue this_val, int argc, JSValue *argv) {`],
    ['    TJS_CFUNC_DEF("sendBinary", 1, tjs_wsconn_send_binary),', '    TJS_CFUNC_DEF("sendBinary", 1, tjs_wsconn_send_binary),\n    TJS_CFUNC_DEF("ping", 1, tjs_wsconn_ping),'],
  ]
  const targets = [
    ['src/httpserver.c', 'TJS_CFUNC_DEF("ping", 1, tjs_wsconn_ping)', replacements],
    ['src/js/core/httpserver.js', 'wsPong: websocket?.pong', [
      ['            wsError: websocket?.error ?? null,', '            wsError: websocket?.error ?? null,\n            wsPong: websocket?.pong ?? null,'],
    ]],
  ]
  const updates = []
  for (const [file, marker, edits] of targets) {
    const path = join(txiki, file)
    let text = readFileSync(path, 'utf8')
    if (text.includes(marker)) continue
    const crlf = text.includes('\r\n')
    text = text.replaceAll('\r\n', '\n')
    for (const [old, next] of edits) {
      if (text.split(old).length !== 2) throw new Error(`txiki WebSocket patch: expected one anchor in ${file}: ${old}`)
      text = text.replace(old, next)
    }
    updates.push([path, crlf ? text.replaceAll('\n', '\r\n') : text])
  }
  for (const [path, text] of updates) writeFileSync(path, text)
}
