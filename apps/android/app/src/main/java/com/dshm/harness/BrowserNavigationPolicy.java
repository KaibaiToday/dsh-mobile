package com.dshm.harness;

import java.net.URI;
import java.net.URISyntaxException;

/** Keeps browser handoffs separate from WebView navigation and the stricter login endpoint. */
final class BrowserNavigationPolicy {
    static int launchPort(String url) {
        URI page = parse(url);
        return page != null && "http".equals(page.getScheme())
                && "127.0.0.1".equals(page.getHost()) && page.getRawUserInfo() == null
                && page.getPort() > 0 && page.getPort() <= 65535 ? page.getPort() : -1;
    }

    static boolean appPage(int port, String url) {
        return port > 0 && port == launchPort(url);
    }

    static boolean mainExternal(int port, String source, String target, boolean gesture, boolean mainFrame) {
        return mainFrame && gesture && appPage(port, source) && allowedExternal(target);
    }

    static boolean allowedExternal(String url) {
        if (!TransferPolicy.externalHttps(url)) return false;
        URI uri = parse(url);
        if (uri.getPort() == 0 || uri.getPort() > 65535) return false;
        // Decoding and normalizing here prevents an encoded or dot-segment spelling of the
        // authorization endpoint from bypassing its exact authority/path/fragment contract.
        String path;
        try { path = new URI(null, null, uri.getPath(), null).normalize().getPath(); }
        catch (URISyntaxException invalid) { return false; }
        if ("platform.deepseek.com".equalsIgnoreCase(uri.getHost())
                && path != null && path.startsWith("/dsh/authorize")) return officialAuthorization(url);
        return true;
    }

    static boolean officialAuthorization(String url) {
        URI uri = parse(url);
        return uri != null && "https".equals(uri.getScheme())
                && ("platform.deepseek.com".equalsIgnoreCase(uri.getRawAuthority())
                    || "platform.deepseek.com:443".equalsIgnoreCase(uri.getRawAuthority()))
                && "/dsh/authorize".equals(uri.getRawPath()) && uri.getRawFragment() == null;
    }

    private static URI parse(String url) {
        if (url == null) return null;
        try { return new URI(url); }
        catch (URISyntaxException ignored) { return null; }
    }
}
