package com.dshm.harness;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.system.Os;
import android.widget.Button;
import android.widget.Toast;
import java.io.File;

/** User-initiated shared storage access; all file I/O remains subject to Android permissions. */
final class SharedStorageAccess {
    static final int REQUEST_STORAGE = 2401;
    private final Activity activity;
    private final Button button;

    SharedStorageAccess(Activity activity, Button button) {
        this.activity = activity;
        this.button = button;
        button.setOnClickListener(view -> show());
        refresh();
    }

    boolean granted() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return activity.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
                && activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    void refresh() {
        final boolean allowed = granted();
        button.setText(allowed ? "共享文件 ✓" : "共享文件");
        if (allowed) {
            try {
                final File home = new File(activity.getFilesDir(), "home");
                if (!home.isDirectory() && !home.mkdirs()) throw new java.io.IOException("home unavailable");
                final File shortcut = new File(home, "SharedStorage");
                // Never overwrite an existing directory or a user-created entry.
                if (!shortcut.exists()) {
                    try { Os.lstat(shortcut.getAbsolutePath()); }
                    catch (android.system.ErrnoException missing) {
                        if (missing.errno != android.system.OsConstants.ENOENT) throw missing;
                        Os.symlink(Environment.getExternalStorageDirectory().getAbsolutePath(), shortcut.getAbsolutePath());
                    }
                }
            } catch (Exception error) {
                android.util.Log.w("DSH", "shared storage shortcut unavailable: " + error.getClass().getSimpleName());
            }
        }
    }

    private void show() {
        final boolean allowed = granted();
        final String path = Environment.getExternalStorageDirectory().getAbsolutePath();
        new AlertDialog.Builder(activity)
                .setTitle("共享存储访问")
                .setMessage((allowed ? "已授权。" : "尚未授权。")
                        + "授权后，DSH 会话和文件工具可读写本机共享存储，包括 Documents、Download 等目录。请只把需要处理的目录添加为工作区。\n\n"
                        + "在添加工作区的目录浏览器中，打开主目录下的 SharedStorage，或输入路径：\n" + path
                        + "\n\n不包含云盘；Android/data、Android/obb 等受保护目录仍可能无法访问。授权可以随时在系统设置中撤销。")
                .setPositiveButton(allowed ? "管理授权" : "前往授权", (dialog, which) -> request())
                .setNeutralButton("复制路径", (dialog, which) -> {
                    ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
                    if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("共享存储路径", path));
                    Toast.makeText(activity, "路径已复制", Toast.LENGTH_SHORT).show();
                })
                .setNegativeButton("取消", null).show();
    }

    private void request() {
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (android.content.ActivityNotFoundException unavailable) {
                try { activity.startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)); }
                catch (android.content.ActivityNotFoundException missing) {
                    Toast.makeText(activity, "此设备未提供所有文件访问设置", Toast.LENGTH_LONG).show();
                }
            }
        } else {
            activity.requestPermissions(new String[] { Manifest.permission.READ_EXTERNAL_STORAGE,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE }, REQUEST_STORAGE);
        }
    }
}
