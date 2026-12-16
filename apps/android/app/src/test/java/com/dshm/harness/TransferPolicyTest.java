package com.dshm.harness;

import java.util.Arrays;

/** Executable JVM regression checks for untrusted URLs, picker filters and output names. */
public final class TransferPolicyTest {
    private static int checks;
    private static void check(boolean result, String label) {
        checks++;
        if (!result) throw new AssertionError(label);
    }
    public static void main(String[] args) {
        String app = "http://127.0.0.1:3210/?token=private";
        check(TransferPolicy.sameOrigin(app, "http://127.0.0.1:3210/files/a"), "same launch origin");
        for (String url : new String[] {"http://127.0.0.1:3211/", "http://localhost:3210/", "https://127.0.0.1:3210/", "http://user@127.0.0.1:3210/", "http://127.0.0.1.evil:3210/", "file:///a", "not a url"})
            check(!TransferPolicy.sameOrigin(app, url), "reject foreign origin: " + url);
        check(!TransferPolicy.sameOrigin(null, app), "missing launch");
        check(OfficialBrowserLogin.isAllowedExternal("https://platform.deepseek.com/usage"), "usage route");
        check(OfficialBrowserLogin.isAllowedExternal("https://platform.deepseek.com/dsh/authorize?nonce=a"), "login route");
        check(!OfficialBrowserLogin.isAllowedExternal("https://platform.deepseek.com/dsh/authorize#evil"), "login fragment rejected");
        check(!OfficialBrowserLogin.isAllowedExternal("https://platform.deepseek.com:444/dsh/authorize"), "login alternate port rejected");
        check(!OfficialBrowserLogin.isAllowedExternal("https://platform.deepseek.com/dsh/authorize/evil"), "login path rejected");
        check(TransferPolicy.externalHttps("https://platform.deepseek.com/usage"), "usage");
        check(TransferPolicy.externalHttps("https://www.deepseek.com/contact"), "contact");
        for (String url : new String[] {"javascript:alert(1)", "intent://foo", "http://example.com/", "https://user@example.com/", "https:///missing"})
            check(!TransferPolicy.externalHttps(url), "reject unsafe external: " + url);
        check(Arrays.equals(TransferPolicy.mimeTypes(new String[] {" IMAGE/PNG, image/jpeg ", "image/*", "image/png", ".txt", "text/html;evil"}), new String[] {"image/png", "image/jpeg", "image/*"}), "MIME normalization and deduplication");
        check(Arrays.equals(TransferPolicy.mimeTypes(new String[] {".pdf"}), new String[] {"*/*"}), "unsupported extension fallback");
        check(Arrays.equals(TransferPolicy.mimeTypes(null), new String[] {"*/*"}), "empty accept fallback");
        check("中文文件.zip".equals(TransferPolicy.filename("中文文件.zip")), "unicode filename");
        check(".._evil_name_.zip".equals(TransferPolicy.filename("../evil\\name\n.zip")), "filename strips paths and controls");
        check("download".equals(TransferPolicy.filename("..")), "dot filename");
        check(TransferPolicy.filename(new String(new char[500]).replace('\0', 'a')).length() == 180, "filename limit");
        System.out.println("TransferPolicyTest: " + checks + " checks passed");
    }
}
