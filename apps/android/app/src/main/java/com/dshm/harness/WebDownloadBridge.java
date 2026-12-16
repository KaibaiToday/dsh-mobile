package com.dshm.harness;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.HandlerThread;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.OutputStream;

/** Origin-scoped, acknowledged stream to a user-selected document; never exposes arbitrary paths. */
final class WebDownloadBridge {
    private final Activity activity;
    private final WebView web;
    private final Handler main = new Handler(android.os.Looper.getMainLooper());
    private final HandlerThread thread = new HandlerThread("dsh-document-save");
    private final Handler io;
    private String launch;
    private volatile int generation;
    private WebMessagePort port;
    private String id;
    private Uri document;
    private OutputStream output;
    private long bytes;
    private int sequence = 4100;
    private int request;
    private final Runnable timeout = () -> fail("保存超时，请重试");
    private static final long MAX_BYTES = 1024L * 1024 * 1024;

    WebDownloadBridge(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        thread.start();
        io = new Handler(thread.getLooper());
    }

    void setLaunchUrl(String url) { launch = url; }

    // Called only by the main WebView client, never by an untrusted popup.
    void navigationStarted() {
        generation++;
        io.post(() -> { reset(true); closePort(); });
    }

    void pageFinished(String url) {
        if (!TransferPolicy.sameOrigin(launch, url) || !TransferPolicy.sameOrigin(launch, web.getUrl())) return;
        final int page = generation;
        final WebMessagePort[] channel = web.createWebMessageChannel();
        final String origin = "http://127.0.0.1:" + Uri.parse(launch).getPort();
        io.post(() -> {
            if (page != generation) { channel[0].close(); channel[1].close(); return; }
            reset(true);
            closePort();
            port = channel[0];
            channel[0].setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override public void onMessage(WebMessagePort source, WebMessage message) {
                    if (source != port || page != generation) return;
                    receive(message.getData());
                }
            }, io);
            main.post(() -> {
                if (page == generation && TransferPolicy.sameOrigin(launch, web.getUrl())) {
                    web.postWebMessage(new WebMessage("dshm-download-port", new WebMessagePort[] {channel[1]}), Uri.parse(origin));
                } else navigationStarted();
            });
        });
    }

    private void receive(String text) {
        try {
            if (text == null || text.length() > 90_000) throw new IllegalArgumentException("消息过大");
            JSONObject value = new JSONObject(text);
            String type = value.getString("type");
            String incoming = value.getString("id");
            if (incoming.length() == 0 || incoming.length() > 128) throw new IllegalArgumentException("无效请求");
            if ("begin".equals(type)) {
                if (id != null) { send("error", incoming, "已有保存任务，请稍后重试"); return; }
                id = incoming;
                bytes = 0;
                request = ++sequence;
                if (sequence >= 4999) sequence = 4100;
                final int code = request;
                final int page = generation;
                final String name = TransferPolicy.filename(value.optString("name", "download"));
                final String mime = TransferPolicy.mimeTypes(new String[] {value.optString("mime", "application/octet-stream")})[0];
                main.post(() -> {
                    if (page != generation || !TransferPolicy.sameOrigin(launch, web.getUrl())) return;
                    try {
                        activity.startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                .addCategory(Intent.CATEGORY_OPENABLE).setType(mime)
                                .putExtra(Intent.EXTRA_TITLE, name), code);
                    } catch (android.content.ActivityNotFoundException | SecurityException unavailable) {
                        io.post(() -> { if (request == code) fail("无法打开系统保存选择器"); });
                    }
                });
            } else {
                if (!incoming.equals(id)) { send("error", incoming, "保存请求已结束"); return; }
                if ("cancel".equals(type)) { send("cancelled", id, null); reset(true); return; }
                if (output == null) throw new IllegalStateException("请先选择保存目标");
                if ("chunk".equals(type)) {
                    String encoded = value.getString("data");
                    if (encoded.length() > 87384) throw new IllegalArgumentException("数据块过大");
                    byte[] data = android.util.Base64.decode(encoded, android.util.Base64.NO_WRAP);
                    if (data.length > 65536 || bytes + data.length > MAX_BYTES) throw new IllegalArgumentException("超过保存限额（1 GiB）");
                    output.write(data);
                    bytes += data.length;
                    send("ack", id, null);
                } else if ("finish".equals(type)) {
                    output.flush();
                    output.close();
                    output = null;
                    sendSaved(id, document);
                    reset(false);
                    main.post(() -> Toast.makeText(activity, "文件已保存", Toast.LENGTH_LONG).show());
                    return;
                } else throw new IllegalArgumentException("未知保存操作");
            }
            io.removeCallbacks(timeout);
            io.postDelayed(timeout, 300_000);
        } catch (Exception error) { fail("保存失败：" + error.getClass().getSimpleName()); }
    }

    boolean result(int code, int status, Intent data) {
        if (code < 4101 || code > 4999) return false;
        final Uri uri = data == null ? null : data.getData();
        io.post(() -> {
            if (code != request || id == null) return;
            if (status != Activity.RESULT_OK || uri == null) {
                send("cancelled", id, null); reset(true); return;
            }
            try {
                if (!"content".equals(uri.getScheme())) throw new SecurityException("content URI required");
                document = uri;
                output = activity.getContentResolver().openOutputStream(uri, "w");
                if (output == null) throw new java.io.IOException("document unavailable");
                send("ready", id, null);
                io.removeCallbacks(timeout);
                io.postDelayed(timeout, 300_000);
            } catch (Exception error) { fail("无法写入保存目标"); }
        });
        return true;
    }

    private void send(String type, String target, String message) {
        if (port == null) return;
        try {
            JSONObject value = new JSONObject().put("type", type).put("id", target);
            if (message != null) value.put("message", message);
            port.postMessage(new WebMessage(value.toString()));
        } catch (Exception ignored) { /* Navigation may already have closed the peer. */ }
    }

    private void sendSaved(String target, Uri uri) {
        if (port == null) return;
        try {
            port.postMessage(new WebMessage(new JSONObject().put("type", "saved").put("id", target)
                    .put("path", uri.toString()).toString()));
        } catch (Exception ignored) { /* Navigation may already have closed the peer. */ }
    }

    private void fail(String message) {
        if (id == null) return;
        send("error", id, message);
        reset(true);
        main.post(() -> Toast.makeText(activity, message, Toast.LENGTH_LONG).show());
    }

    private void reset(boolean removePartial) {
        io.removeCallbacks(timeout);
        if (output != null) try { output.close(); } catch (Exception ignored) { }
        output = null;
        if (removePartial && document != null) {
            try { android.provider.DocumentsContract.deleteDocument(activity.getContentResolver(), document); }
            catch (Exception ignored) { /* A provider may retain a partial document; never report it saved. */ }
        }
        document = null;
        id = null;
    }

    private void closePort() { if (port != null) port.close(); port = null; }

    void dispose() { generation++; io.post(() -> { reset(true); closePort(); thread.quitSafely(); }); }
}
