package com.dshm.harness;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;


/** Transfers a Web login popup to Android without loading the official site in the app. */
final class OfficialBrowserLogin extends WebChromeClient {
    private final Activity activity;
    private final WebView main;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::dispose;
    private int appPort = -1;
    private WebView popup;
    private final WebFileChooser files;
    private final WebDownloadBridge downloads;

    OfficialBrowserLogin(Activity activity, WebView main) {
        this.activity = activity;
        this.main = main;
        files = new WebFileChooser(activity);
        downloads = new WebDownloadBridge(activity, main);
        main.getSettings().setSupportMultipleWindows(true);
        main.setWebChromeClient(this);
        main.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                String url = request.getUrl().toString();
                if (isAppPage(url)) return false;
                if (view == main && BrowserNavigationPolicy.mainExternal(appPort, view.getUrl(), url,
                        request.hasGesture(), request.isForMainFrame())) openInBrowser(url);
                return true;
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                dispose();
                files.dispose();
                downloads.navigationStarted();
            }

            @Override public void onPageFinished(WebView view, String url) {
                downloads.pageFinished(url);
            }
        });
    }

    /** Trust only the loopback origin of this launch, not other local apps or ports. */
    void setLaunchUrl(String url) {
        downloads.setLaunchUrl(url);
        appPort = BrowserNavigationPolicy.launchPort(url);
    }

    @Override
    public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, Message result) {
        if (view != main || !gesture || !isAppPage(view.getUrl()) || result == null
                || !(result.obj instanceof WebView.WebViewTransport)) return false;
        dispose();
        final WebView child = new WebView(activity);
        popup = child;
        child.getSettings().setBlockNetworkLoads(true);
        child.getSettings().setAllowFileAccess(false);
        child.getSettings().setAllowContentAccess(false);
        child.setWebChromeClient(this);
        child.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView source, WebResourceRequest request) {
                if (!request.isForMainFrame()) return true;
                return route(source, request.getUrl().toString());
            }

            @Override
            public void onPageStarted(WebView source, String url, android.graphics.Bitmap icon) {
                // Also covers native WebView variants which omit the override callback.
                route(source, url);
            }
        });
        ((WebView.WebViewTransport) result.obj).setWebView(child);
        result.sendToTarget();
        ui.postDelayed(expire, 120_000);
        return true;
    }

    @Override
    public void onCloseWindow(WebView view) {
        if (view == popup) dispose();
    }

    private boolean route(WebView source, String url) {
        if (source != popup) return true;
        if ("about:blank".equals(url)) return false;
        dispose();
        if (isAppPage(main.getUrl()) && isAllowedExternal(url)) openInBrowser(url);
        return true;
    }

    private void openInBrowser(String url) {
        // Resolve a browser, not an app-link handler; the original Intent still carries the URL.
        final Intent browser = new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE);
        browser.setSelector(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER));
        try {
            activity.startActivity(browser);
            if (isOfficialAuthorization(url))
                Toast.makeText(activity, "完成授权后请返回 DSH Mobile", Toast.LENGTH_LONG).show();
        } catch (ActivityNotFoundException | SecurityException ignored) {
            Toast.makeText(activity, "无法打开系统浏览器，请复制链接后手动打开", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (view != main || !isAppPage(view.getUrl())) { callback.onReceiveValue(null); return true; }
        return files.show(callback, params);
    }

    boolean onActivityResult(int request, int result, Intent data) {
        return files.result(request, result, data) || downloads.result(request, result, data);
    }

    void destroy() {
        dispose();
        files.destroy();
        downloads.dispose();
    }

    void dispose() {
        ui.removeCallbacks(expire);
        final WebView child = popup;
        popup = null;
        // Destroy after the current WebView callback returns, including when a popup closes itself.
        if (child != null) ui.post(child::destroy);
    }

    private boolean isAppPage(String url) {
        return BrowserNavigationPolicy.appPage(appPort, url);
    }

    static boolean isAllowedExternal(String url) {
        return BrowserNavigationPolicy.allowedExternal(url);
    }

    static boolean isOfficialAuthorization(String url) {
        return BrowserNavigationPolicy.officialAuthorization(url);
    }
}
