package com.dshm.harness;

import java.net.URI;
import java.util.LinkedHashSet;

/** Pure validation shared by picker and download paths so trust boundaries can be tested on JVM. */
final class TransferPolicy {
    static boolean sameOrigin(String launch, String target) {
        try {
            URI a = new URI(launch), b = new URI(target);
            return "http".equals(a.getScheme()) && "127.0.0.1".equals(a.getHost()) && a.getPort() > 0
                    && a.getRawUserInfo() == null && b.getRawUserInfo() == null
                    && a.getScheme().equals(b.getScheme()) && a.getHost().equals(b.getHost()) && a.getPort() == b.getPort();
        } catch (Exception ignored) { return false; }
    }

    static boolean externalHttps(String url) {
        try {
            URI uri = new URI(url);
            return "https".equals(uri.getScheme()) && uri.getHost() != null && uri.getRawUserInfo() == null;
        } catch (Exception ignored) { return false; }
    }

    static String[] mimeTypes(String[] accepted) {
        LinkedHashSet<String> types = new LinkedHashSet<>();
        if (accepted != null) for (String value : accepted) {
            if (value == null) continue;
            for (String part : value.split(",")) {
                String mime = part.trim().toLowerCase(java.util.Locale.ROOT);
                if (mime.matches("[a-z0-9!#$&^_.+-]+/(?:[a-z0-9!#$&^_.+-]+|\\*)") || "*/*".equals(mime)) types.add(mime);
            }
        }
        if (types.isEmpty()) types.add("*/*");
        return types.toArray(new String[0]);
    }

    static String[] pickerMimeTypes(String[] accepted, java.util.function.Function<String, String> extensionType) {
        LinkedHashSet<String> mapped = new LinkedHashSet<>();
        if (accepted != null) for (String value : accepted) {
            if (value == null) continue;
            for (String part : value.split(",")) {
                String type = part.trim().toLowerCase(java.util.Locale.ROOT);
                if (type.startsWith(".")) {
                    type = extensionType.apply(type.substring(1));
                    // An unknown extension cannot be represented as an Android MIME filter.
                    // Broaden the picker so a valid requested file remains selectable.
                    if (type == null) type = "*/*";
                }
                mapped.add(type);
            }
        }
        String[] types = mimeTypes(mapped.toArray(new String[0]));
        for (String type : types) if ("*/*".equals(type)) return new String[] {"*/*"};
        return types;
    }

    static String filename(String name) {
        if (name == null) return "download";
        String clean = name.replaceAll("[\\/\\\\\\x00-\\x1f\\x7f]", "_").trim();
        if (clean.isEmpty() || ".".equals(clean) || "..".equals(clean)) return "download";
        return clean.length() > 180 ? clean.substring(0, 180) : clean;
    }
}
