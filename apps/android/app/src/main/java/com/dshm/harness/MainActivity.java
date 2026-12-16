package com.dshm.harness;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.view.Gravity;
import android.widget.FrameLayout;
import org.json.JSONTokener;
import java.net.URI;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * A minimal harness shell.
 *
 * The app ships the engine as {@code lib/<abi>/libtjs.so} - a native executable with a
 * library name, which is the only way an app-private directory may hold something it can
 * execute on Android 10+. Everything the engine needs (the bundled DSH app, the module tree,
 * the import map, dot-files) is packed into a single {@code assets/layout.zip} and streamed
 * into the app's files directory on first start or after an upgrade.
 *
 * Boot logs are mirrored to both an on-screen scrollable console (with a Copy button) and
 * {@code <externalFilesDir>/dsh-boot.log} so non-rooted physical devices can diagnose startup
 * failures without logcat access.
 */
public class MainActivity extends Activity {
    private static final String TAG = "DSH";
    private static final int MAX_LOG_CHARS = 32 * 1024;

    private WebView webView;
    private OfficialBrowserLogin browserLogin;
    private SharedStorageAccess sharedStorage;
    private LinearLayout bootPanel;
    private TextView statusView;
    private TextView logView;
    private ScrollView logScroll;
    private Button diagnosticBtn;
    private String harnessOrigin;
    private Process engine;
    private volatile boolean urlLoaded = false;
    /** False when the System WebView is too old to parse the bundled UI. */
    private boolean webViewUsable = true;
    private String webViewVersion = "?";

    private final StringBuilder bootLog = new StringBuilder();
    private final Object logLock = new Object();
    private File bootLogFile;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        final FrameLayout root = new FrameLayout(this);

        bootPanel = new LinearLayout(this);
        bootPanel.setOrientation(LinearLayout.VERTICAL);
        final int pad = dp(12);
        bootPanel.setPadding(pad, pad, pad, pad);

        final LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);

        statusView = new TextView(this);
        statusView.setText("preparing...");
        statusView.setTextSize(15);
        header.addView(statusView, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        final Button copyBtn = new Button(this);
        copyBtn.setText("Copy Log");
        copyBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                copyLogToClipboard();
            }
        });
        header.addView(copyBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        bootPanel.addView(header, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        logScroll = new ScrollView(this);
        logView = new TextView(this);
        logView.setTypeface(Typeface.MONOSPACE);
        logView.setTextSize(11);
        logView.setTextIsSelectable(true);
        logView.setPadding(0, dp(8), 0, 0);
        logScroll.addView(logView, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        bootPanel.addView(logScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        root.addView(bootPanel, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webView = new WebView(this);
        webView.setVisibility(View.GONE);
        final WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        browserLogin = new OfficialBrowserLogin(this, webView);
        final FrameLayout.LayoutParams webPosition = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        webPosition.topMargin = dp(44);
        root.addView(webView, webPosition);
        final Button sharedFiles = new Button(this);
        sharedFiles.setAllCaps(false);
        sharedFiles.setContentDescription("共享存储访问与授权");
        sharedStorage = new SharedStorageAccess(this, sharedFiles);
        root.addView(sharedFiles, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(44), Gravity.TOP));

        if ("welcome-ack\n".equals(readAssetText("welcome-diagnostic.txt"))) {
            diagnosticBtn = new Button(this);
            diagnosticBtn.setText("复制诊断");
            diagnosticBtn.setVisibility(View.GONE);
            diagnosticBtn.setOnClickListener(v -> copyWelcomeDiagnostic());
            final FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                    Gravity.TOP | Gravity.RIGHT);
            root.addView(diagnosticBtn, position);
        }

        setContentView(root);

        initBootLogFile();

        final String detected = detectWebViewVersion();
        webViewVersion = detected == null ? "?" : detected;
        webViewUsable = detected == null || Integer.parseInt(detected) >= 85;
        appendLog("device=" + Build.MANUFACTURER + " " + Build.MODEL
                + " sdk=" + Build.VERSION.SDK_INT
                + " abi=" + (Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "?")
                + " webview=" + webViewVersion);
        if (bootLogFile != null) {
            appendLog("log file: " + bootLogFile.getAbsolutePath());
        }

        new Thread(new Runnable() {
            @Override
            public void run() {
                startEngine();
            }
        }, "dsh-engine").start();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (sharedStorage != null) sharedStorage.refresh();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == SharedStorageAccess.REQUEST_STORAGE && sharedStorage != null) sharedStorage.refresh();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, android.content.Intent data) {
        if (browserLogin != null && browserLogin.onActivityResult(requestCode, resultCode, data)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    /** Initialize a non-root-accessible log file under external files dir (best-effort). */
    private void initBootLogFile() {
        try {
            final File extDir = getExternalFilesDir(null);
            final File dir = extDir != null ? extDir : getFilesDir();
            if (dir != null && (dir.exists() || dir.mkdirs())) {
                bootLogFile = new File(dir, "dsh-boot.log");
                writeText(bootLogFile, "");
            }
        } catch (Throwable ignored) {
            bootLogFile = null;
        }
    }

    private void copyWelcomeDiagnostic() {
        final String url = webView.getUrl();
        if (harnessOrigin == null || url == null || !url.startsWith(harnessOrigin + "/")) {
            Toast.makeText(this, "请返回应用页面后再复制诊断", Toast.LENGTH_SHORT).show();
            return;
        }
        webView.evaluateJavascript("window.__dshWelcomeSummary ? window.__dshWelcomeSummary() : null", value -> {
            if (!url.equals(webView.getUrl())) return;
            String text = "DSH welcome diagnostic: hook unavailable";
            try {
                final Object decoded = new JSONTokener(value == null ? "null" : value).nextValue();
                if (decoded instanceof String && ((String) decoded).length() <= 4096) text = (String) decoded;
            } catch (org.json.JSONException ignored) { /* No diagnostic string to copy. */ }
            final ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("DSH welcome diagnostic", text));
                Toast.makeText(this, "诊断已复制，请粘贴回传", Toast.LENGTH_LONG).show();
            }
        });
    }
    private void copyLogToClipboard() {
        final String text;
        synchronized (logLock) {
            text = bootLog.toString();
        }
        try {
            final ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("DSH Boot Log", text));
                Toast.makeText(this, "Log copied (" + text.length() + " chars)", Toast.LENGTH_SHORT).show();
            }
        } catch (Throwable error) {
            Toast.makeText(this, "Copy failed: " + error.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private void appendLog(final String line) {
        Log.i(TAG, line);
        final String stamp = new SimpleDateFormat("HH:mm:ss.SSS", Locale.US).format(new Date());
        final String formatted = stamp + " " + line + "\n";
        final String snapshot;
        synchronized (logLock) {
            bootLog.append(formatted);
            if (bootLog.length() > MAX_LOG_CHARS) {
                bootLog.delete(0, bootLog.length() - MAX_LOG_CHARS);
            }
            snapshot = bootLog.toString();
            if (bootLogFile != null) {
                try {
                    final FileOutputStream out = new FileOutputStream(bootLogFile, true);
                    try {
                        out.write(formatted.getBytes("UTF-8"));
                    } finally {
                        out.close();
                    }
                } catch (Throwable ignored) {
                    // Best-effort diagnostics; never fail boot over log I/O.
                }
            }
        }
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (!urlLoaded) {
                    logView.setText(snapshot);
                    logScroll.post(new Runnable() {
                        @Override
                        public void run() {
                            logScroll.fullScroll(View.FOCUS_DOWN);
                        }
                    });
                }
            }
        });
    }

    private void setStatus(final String text) {
        appendLog(text);
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (!urlLoaded) statusView.setText(text);
            }
        });
    }

    /** Update the status banner without spamming the log file (used for unpack progress). */
    private void setStatusOnly(final String text) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (!urlLoaded) statusView.setText(text);
            }
        });
    }

    /** Unpack the bundled layout, then start the engine and follow its output. */
    private void startEngine() {
        try {
            final File base = getFilesDir();
            ensureLayout(base);

            final File engineBinary = new File(getApplicationInfo().nativeLibraryDir, "libtjs.so");
            if (!engineBinary.exists()) {
                throw new IOException("engine binary missing: " + engineBinary.getAbsolutePath());
            }
            if (!engineBinary.canExecute()) engineBinary.setExecutable(true);
            final File launcher = new File(base, "boot-app.mjs");

            setStatus("starting engine...");
            final ProcessBuilder builder = new ProcessBuilder(
                    engineBinary.getAbsolutePath(), "run", launcher.getAbsolutePath());
            builder.directory(base);
            builder.redirectErrorStream(true);
            builder.environment().put("DSHM_BASE", base.getAbsolutePath());
            builder.environment().put("DSHM_IMAGE_HELPER", new File(getApplicationInfo().nativeLibraryDir, "libdshm_image.so").getAbsolutePath());
            builder.environment().put("HOME", new File(base, "home").getAbsolutePath());
            builder.environment().put("TMPDIR", getCacheDir().getAbsolutePath());
            // The engine has no arch/zone query of its own: the shell is the only place that
            // knows both, so it injects them rather than letting the launcher guess.
            builder.environment().put("DSHM_ARCH", Build.SUPPORTED_ABIS[0]);
            builder.environment().put("TZ", java.util.TimeZone.getDefault().getID());

            engine = builder.start();
            final BufferedReader reader = new BufferedReader(new InputStreamReader(engine.getInputStream(), "UTF-8"));
            String line;
            while ((line = reader.readLine()) != null) {
                // The loopback URL contains a launch token; never put it in exported logs.
                final int at = line.indexOf("http://127.0.0.1:");
                final String diagnostic = at < 0 ? line : line.substring(0, at) + "[local URL redacted]";
                appendLog(diagnostic);
                if (at >= 0 && !urlLoaded) {
                    final String url = line.substring(at).trim();
                    if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
                            && line.startsWith("dsh web: ")) {
                        // adb run-as reads this private handoff; never add it to logcat or exported logs.
                        try {
                            writeText(new File(getNoBackupFilesDir(), "dsh-web-launch-url"), url + "\n");
                        } catch (IOException ignored) {
                            appendLog("WARN: private Web UI debug handoff unavailable");
                        }
                    }
                    urlLoaded = true;
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (webViewUsable) {
                                bootPanel.setVisibility(View.GONE);
                                webView.setVisibility(View.VISIBLE);
                                browserLogin.setLaunchUrl(url);
                                final URI launch = URI.create(url);
                                if (diagnosticBtn != null && "http".equals(launch.getScheme())
                                        && "127.0.0.1".equals(launch.getHost()) && launch.getPort() > 0) {
                                    harnessOrigin = "http://127.0.0.1:" + launch.getPort();
                                    diagnosticBtn.setVisibility(View.VISIBLE);
                                }
                                webView.loadUrl(url);
                            } else {
                                // The engine is up; only the surface cannot render.
                                statusView.setText("Engine ready, but Android System WebView (Chrome "
                                        + webViewVersion + ") is too old for this UI.\n\n"
                                        + "Update \"Android System WebView\" in the Play Store, then reopen.");
                            }
                        }
                    });
                } else if (!urlLoaded) {
                    setStatusOnly(line);
                }
            }
            final int code = engine.waitFor();
            appendLog("engine exited with " + code);
            if (!urlLoaded) setStatusOnly("engine exited (" + code + "); tap Copy Log for details");
        } catch (Throwable error) {
            Log.e(TAG, "engine failed to start", error);
            final StringWriter sw = new StringWriter();
            error.printStackTrace(new PrintWriter(sw));
            appendLog("FAILED: " + error.getClass().getName() + ": " + error.getMessage());
            appendLog(sw.toString());
            setStatusOnly("failed: " + error.getClass().getSimpleName() + ": " + error.getMessage());
        }
    }

    /**
     * The System WebView's Chrome major version, or null when it does not report one.
     *
     * The bundled frontend uses logical assignment operators ({@code ??=}, Chrome 85+). An
     * older WebView throws "Uncaught SyntaxError: Unexpected token '='" and leaves a blank
     * surface, which reads as a broken app; the caller names the real cause instead.
     */
    private String detectWebViewVersion() {
        final java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("Chrome/(\\d+)")
                .matcher(WebSettings.getDefaultUserAgent(this));
        return m.find() ? m.group(1) : null;
    }

    /**
     * Unpack the bundled layout.zip, replacing it when the APK carries a different build.
     *
     * {@code build-id.txt} is written to {@code base} only after every zip entry has been
     * extracted cleanly, so an interrupted unpack always retries on the next launch.
     * Only the layout subtrees are replaced - {@code home/} holds the user's workspaces and
     * must survive an upgrade.
     */
    private void ensureLayout(File base) throws IOException {
        if (!base.exists() && !base.mkdirs()) {
            throw new IOException("cannot create filesDir: " + base.getAbsolutePath());
        }
        final String wanted = readAssetText("build-id.txt");
        if (wanted == null || !wanted.trim().matches("[a-f0-9]{16}")) {
            throw new IOException("missing or invalid layout build-id.txt");
        }
        final File stamp = new File(base, "build-id.txt");
        final String current = stamp.isFile() ? readFileText(stamp) : null;
        final boolean upToDate = wanted != null && current != null && wanted.trim().equals(current.trim());
        if (!upToDate) {
            final long[] meta = readLayoutMeta();
            final long expectedFiles = meta[0];
            final long expectedBytes = meta[1];
            final long freeBytes = base.getUsableSpace();
            appendLog("unpack needed: wanted=" + (wanted == null ? "null" : wanted.trim())
                    + " current=" + (current == null ? "null" : current.trim())
                    + " files=" + expectedFiles
                    + " needMB=" + (expectedBytes / (1024 * 1024))
                    + " freeMB=" + (freeBytes / (1024 * 1024)));
            // Require expected size + 32 MB headroom so partial writes do not fill /data.
            if (expectedBytes > 0 && freeBytes > 0 && freeBytes < expectedBytes + 32L * 1024 * 1024) {
                throw new IOException("insufficient storage: need "
                        + ((expectedBytes + 32L * 1024 * 1024) / (1024 * 1024))
                        + " MB free, only " + (freeBytes / (1024 * 1024)) + " MB available");
            }

            setStatus("cleaning previous layout...");
            for (String name : new String[] { "node_modules", "host", "cjs", "patches" }) {
                deleteTree(new File(base, name));
            }
            for (String name : new String[] { "import-map.json", "package.json", "shared-capabilities.mjs",
                    "dsh-app.mjs", "tjs-fs.mjs", "boot-app.mjs", "build-id.txt", ".unpacked-v1" }) {
                new File(base, name).delete();
            }

            final long t0 = System.currentTimeMillis();
            setStatus("unpacking layout.zip...");
            final int extracted = extractLayoutZip(base, expectedFiles, expectedBytes);
            final File pending = new File(base, "build-id.tmp");
            writeText(pending, wanted);
            if (!pending.renameTo(stamp)) throw new IOException("cannot commit layout marker: " + stamp);
            final long elapsed = System.currentTimeMillis() - t0;
            appendLog("unpacked " + extracted + " files in " + elapsed + " ms");
        } else {
            appendLog("layout up to date (" + current.trim() + ")");
        }

        // DSH resolves its own manifest as <dir of dsh-app.mjs>/../package.json; the adb layout
        // mirrors that by pushing it beside the app directory (/data/local/tmp/package.json).
        // Isolate this write so a device ROM that restricts dataDir root does not abort startup
        // without a clear diagnostic.
        final String manifest = readFileText(new File(base, "package.json"));
        if (manifest != null) {
            final File dataDirManifest = new File(getApplicationInfo().dataDir, "package.json");
            try {
                writeText(dataDirManifest, manifest);
            } catch (IOException error) {
                appendLog("WARN: could not write " + dataDirManifest.getAbsolutePath()
                        + ": " + error.getMessage());
            }
        }
    }

    /** Read the required file count and total uncompressed bytes. */
    private long[] readLayoutMeta() throws IOException {
        final String raw = readAssetText("layout-meta.txt");
        if (raw == null) throw new IOException("missing layout-meta.txt");
        final String[] lines = raw.trim().split("\\r?\\n");
        try {
            if (lines.length != 2) throw new NumberFormatException();
            final long files = Long.parseLong(lines[0].trim());
            final long bytes = Long.parseLong(lines[1].trim());
            if (files <= 0 || files > Integer.MAX_VALUE || bytes <= 0 || bytes > Long.MAX_VALUE - 32L * 1024 * 1024) {
                throw new NumberFormatException();
            }
            return new long[] { files, bytes };
        } catch (NumberFormatException error) {
            throw new IOException("invalid layout-meta.txt", error);
        }
    }

    /** Stream-extract assets/layout.zip sequentially into base, reporting progress. */
    private int extractLayoutZip(File base, long expectedFiles, long expectedBytes) throws IOException {
        final String baseCanonical = base.getCanonicalPath() + File.separator;
        int count = 0;
        long bytes = 0L;
        long lastUiUpdate = 0L;
        String currentEntry = "<open>";
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(getAssets().open("layout.zip"), 64 * 1024))) {
            final byte[] buffer = new byte[64 * 1024];
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                currentEntry = entry.getName();
                if (entry.isDirectory()) {
                    zip.closeEntry();
                    continue;
                }
                final File target = new File(base, currentEntry);
                final String targetCanonical = target.getCanonicalPath();
                if (!targetCanonical.startsWith(baseCanonical)) {
                    throw new IOException("blocked zip path traversal: " + currentEntry);
                }
                final File parent = target.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new IOException("cannot create dir: " + parent.getAbsolutePath());
                }
                final OutputStream out = new BufferedOutputStream(new FileOutputStream(target), 64 * 1024);
                try {
                    int read;
                    while ((read = zip.read(buffer)) > 0) {
                        out.write(buffer, 0, read);
                        bytes += read;
                        if (bytes > expectedBytes) throw new IOException("layout exceeds declared size");
                    }
                } finally {
                    out.close();
                }
                zip.closeEntry();
                count++;
                final long now = System.currentTimeMillis();
                if (count % 200 == 0 || now - lastUiUpdate >= 250L) {
                    lastUiUpdate = now;
                    if (expectedFiles > 0) {
                        final int pct = (int) Math.min(100L, (count * 100L) / expectedFiles);
                        setStatusOnly("unpacking " + count + "/" + expectedFiles + " (" + pct + "%)...");
                    } else {
                        setStatusOnly("unpacking " + count + " files...");
                    }
                }
            }
            if (count != expectedFiles || bytes != expectedBytes) {
                throw new IOException("incomplete layout: expected " + expectedFiles + " files / "
                        + expectedBytes + " bytes, got " + count + " / " + bytes);
            }
            return count;
        } catch (IOException error) {
            throw new IOException("unpack failed at [" + currentEntry + "] (after " + count + " files): "
                    + error.getMessage(), error);
        }
    }

    private void writeText(File file, String text) throws IOException {
        final OutputStream out = new FileOutputStream(file);
        try {
            out.write(text.getBytes("UTF-8"));
        } finally {
            out.close();
        }
    }

    /** Read a text asset; null when it is absent. */
    private String readAssetText(String assetPath) {
        try {
            final InputStream in = getAssets().open(assetPath);
            try {
                final ByteArrayOutputStream out = new ByteArrayOutputStream();
                final byte[] buffer = new byte[4096];
                int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
                return out.toString("UTF-8");
            } finally {
                in.close();
            }
        } catch (IOException missing) {
            return null;
        }
    }

    private String readFileText(File file) {
        try {
            final FileInputStream in = new FileInputStream(file);
            try {
                final ByteArrayOutputStream out = new ByteArrayOutputStream();
                final byte[] buffer = new byte[4096];
                int read;
                while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
                return out.toString("UTF-8");
            } finally {
                in.close();
            }
        } catch (IOException missing) {
            return null;
        }
    }

    private void deleteTree(File target) {
        if (!target.exists()) return;
        final File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        if (!target.delete()) Log.w(TAG, "cannot delete " + target);
    }

    /** Route the Android system Back gesture/button through the app's web history first. */
    @Override
    public void onBackPressed() {
        if (webView != null && webView.isShown() && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (browserLogin != null) browserLogin.destroy();
        if (engine != null) engine.destroy();
        super.onDestroy();
    }
}
