package com.dshm.harness;

import android.app.Activity;
import android.content.Intent;
import android.content.ClipData;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import java.util.LinkedHashSet;
import java.util.concurrent.FutureTask;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** Keeps WebView upload grants scoped to the system picker and settles each callback once. */
final class WebFileChooser {
    // Process-wide, non-reusing IDs also reject results delivered after Activity recreation.
    private static final AtomicInteger NEXT_REQUEST = new AtomicInteger(5000);
    // A broken cloud provider must never block the UI or cause unbounded workers/queued opens.
    private static final ThreadPoolExecutor READS = new ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS,
            new SynchronousQueue<>(), task -> {
                Thread thread = new Thread(task, "dsh-upload-check");
                thread.setDaemon(true);
                return thread;
            });
    private final Activity activity;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private ValueCallback<Uri[]> pending;
    private int request;
    private boolean multiple;
    private boolean validating;
    private boolean destroyed;
    private CancellationSignal cancellation;
    private FutureTask<Void> read;
    private final Runnable timeout = () -> complete(null);

    WebFileChooser(Activity activity) { this.activity = activity; }

    boolean show(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        complete(null);
        pending = callback;
        request = NEXT_REQUEST.getAndIncrement();
        if (destroyed || request > 65534 || params == null) { complete(null); return true; }
        multiple = params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        if (params.getMode() != WebChromeClient.FileChooserParams.MODE_OPEN && !multiple) {
            complete(null);
            return true;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        String[] types = TransferPolicy.pickerMimeTypes(params.getAcceptTypes(), extension ->
                android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension));
        intent.setType(types.length == 1 ? types[0] : "*/*");
        if (types.length > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, types);
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        // Do not request persistable or write grants: WebView only needs transient read access.
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            activity.startActivityForResult(intent, request);
            ui.postDelayed(timeout, 300_000);
        } catch (android.content.ActivityNotFoundException | SecurityException unavailable) {
            complete(null);
            notice("无法打开系统文件选择器");
        }
        return true;
    }

    boolean result(int code, int result, Intent data) {
        if (code < 5000 || code > 65534) return false;
        if (code != request || pending == null || validating) return true;
        if (result != Activity.RESULT_OK || data == null) { complete(null); return true; }
        LinkedHashSet<Uri> selected = new LinkedHashSet<>();
        ClipData clips = data.getClipData();
        if (clips != null) for (int i = 0; i < clips.getItemCount(); i++) {
            selected.add(clips.getItemAt(i).getUri());
            if (selected.size() > 128) { complete(null); notice("一次最多选择128个文件"); return true; }
            if (!multiple) break;
        }
        if (selected.isEmpty() && data.getData() != null) selected.add(data.getData());
        if (selected.isEmpty()) { complete(null); return true; }
        for (Uri uri : selected) {
            if (uri == null || !"content".equals(uri.getScheme())) {
                complete(null); notice("无法读取所选文件，请重新选择"); return true;
            }
        }
        validating = true;
        final Uri[] values = selected.toArray(new Uri[0]);
        final CancellationSignal signal = new CancellationSignal();
        cancellation = signal;
        final int current = request;
        read = new FutureTask<>(() -> {
            boolean readable = true;
            try {
                for (Uri uri : values) {
                    signal.throwIfCanceled();
                    try (android.content.res.AssetFileDescriptor file = activity.getContentResolver()
                            .openAssetFileDescriptor(uri, "r", signal)) {
                        if (file == null) throw new java.io.IOException("unreadable URI");
                    }
                }
            } catch (java.io.IOException | RuntimeException error) {
                readable = false;
            }
            final boolean success = readable;
            ui.post(() -> {
                // A superseding chooser/navigation/timeout must never receive this late result.
                if (pending == null || request != current || cancellation != signal) return;
                complete(success ? values : null);
                if (!success) notice("无法读取所选文件，请重新选择");
            });
            return null;
        });
        try { READS.execute(read); }
        catch (java.util.concurrent.RejectedExecutionException busy) {
            complete(null);
            notice("文件服务忙，请稍后重试");
        }
        return true;
    }

    void dispose() { complete(null); }

    void destroy() { destroyed = true; complete(null); }

    private void notice(String message) {
        if (!destroyed) android.widget.Toast.makeText(activity, message, android.widget.Toast.LENGTH_LONG).show();
    }

    private void complete(Uri[] value) {
        ui.removeCallbacks(timeout);
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        validating = false;
        CancellationSignal signal = cancellation;
        cancellation = null;
        if (signal != null) signal.cancel();
        FutureTask<Void> task = read;
        read = null;
        if (task != null) task.cancel(true);
        if (callback != null) callback.onReceiveValue(value);
    }
}
