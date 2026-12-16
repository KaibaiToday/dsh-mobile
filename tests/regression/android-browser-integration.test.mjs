import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTempDir } from '../../scripts/workspace-paths.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const source = path.join(root, 'apps/android/app/src/main/java/com/dshm/harness');
const config = JSON.parse(await readFile(path.join(root, '.toolchain/toolchain.json'), 'utf8'));
const jdk = path.resolve(config.root, config.jdk);

function run(executable, args) {
  const result = spawnSync(path.join(jdk, 'bin', executable + (process.platform === 'win32' ? '.exe' : '')), args,
    { encoding: 'utf8', timeout: 60000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
}

const stubs = {
  'android/app/Activity.java': `package android.app;
public class Activity {
 public static final int RESULT_OK=-1; public int code; public android.content.Intent intent; public int browserStarts; public boolean denyBrowser;
 public void startActivity(android.content.Intent i){if(denyBrowser)throw new SecurityException();browserStarts++;intent=i;}
 public final android.content.ContentResolver resolver=new android.content.ContentResolver();
 public void startActivityForResult(android.content.Intent i,int c){intent=i;code=c;}
 public android.content.ContentResolver getContentResolver(){return resolver;}
}`,
  'android/content/Intent.java': `package android.content;
public class Intent {
 public static final String ACTION_OPEN_DOCUMENT="open",CATEGORY_OPENABLE="openable",EXTRA_MIME_TYPES="types",EXTRA_ALLOW_MULTIPLE="multiple",ACTION_VIEW="view",CATEGORY_BROWSABLE="browsable",ACTION_MAIN="main",CATEGORY_APP_BROWSER="browser";
 public static final int FLAG_GRANT_READ_URI_PERMISSION=1;
 public String type; public int flags; public android.net.Uri data; public ClipData clips;
 public final java.util.Map<String,Object> extras=new java.util.HashMap<>();
 public Intent(String action){} public Intent(String action,android.net.Uri u){data=u;} public void setSelector(Intent i){} public Intent addCategory(String c){return this;}
 public Intent setType(String t){type=t;return this;} public Intent putExtra(String k,Object v){extras.put(k,v);return this;}
 public Intent addFlags(int f){flags|=f;return this;} public ClipData getClipData(){return clips;} public android.net.Uri getData(){return data;}
}`,
  'android/content/ClipData.java': `package android.content;
public class ClipData {
 private final android.net.Uri[] uris; public ClipData(android.net.Uri... u){uris=u;}
 public int getItemCount(){return uris.length;} public Item getItemAt(int i){return new Item(uris[i]);}
 public static class Item {private final android.net.Uri uri; Item(android.net.Uri u){uri=u;} public android.net.Uri getUri(){return uri;}}
}`,
  'android/content/ActivityNotFoundException.java': 'package android.content; public class ActivityNotFoundException extends RuntimeException {}',
  'android/content/ContentResolver.java': `package android.content;
public class ContentResolver {
 public static volatile boolean block, entered; public static volatile int closed, opened; public static volatile Thread reader;
 public android.content.res.AssetFileDescriptor openAssetFileDescriptor(android.net.Uri u,String m,android.os.CancellationSignal s) throws java.io.IOException {
  reader=Thread.currentThread(); opened++; entered=true;
  // Deliberately emulate a provider which ignores both CancellationSignal and interrupts.
  while(block){try{Thread.sleep(2);}catch(InterruptedException ignored){}}
  if(u.toString().contains("unreadable"))throw new java.io.IOException();
  return new android.content.res.AssetFileDescriptor();
 }
}`,
  'android/content/res/AssetFileDescriptor.java': `package android.content.res;
public class AssetFileDescriptor implements java.io.Closeable {public void close(){android.content.ContentResolver.closed++;}}`,
  'android/net/Uri.java': `package android.net;
public class Uri {
 private final String value; private Uri(String v){value=v;} public static Uri parse(String v){return new Uri(v);}
 public String getScheme(){return java.net.URI.create(value).getScheme();} public String toString(){return value;}
 public int hashCode(){return value.hashCode();} public boolean equals(Object o){return o instanceof Uri && value.equals(((Uri)o).value);}
}`,
  'android/os/CancellationSignal.java': `package android.os;
public class CancellationSignal {private volatile boolean cancelled; public void cancel(){cancelled=true;} public void throwIfCanceled(){if(cancelled)throw new RuntimeException("cancelled");}}`,
  'android/os/Looper.java': 'package android.os; public class Looper {public static Looper getMainLooper(){return new Looper();}}',
  'android/os/Handler.java': `package android.os;
public class Handler {
 private static final java.util.Queue<Runnable> ready=new java.util.concurrent.ConcurrentLinkedQueue<>();
 private static final java.util.List<Runnable> delayed=new java.util.ArrayList<>();
 public Handler(Looper l){} public boolean post(Runnable r){ready.add(r);return true;}
 public boolean postDelayed(Runnable r,long ms){delayed.add(r);return true;} public void removeCallbacks(Runnable r){delayed.remove(r);}
 public static void drain(){Runnable r;while((r=ready.poll())!=null)r.run();}
 public static void expire(){for(Runnable r:new java.util.ArrayList<>(delayed))r.run();}
}`,
  'android/webkit/ValueCallback.java': 'package android.webkit; public interface ValueCallback<T> {void onReceiveValue(T value);}',
  'android/webkit/WebChromeClient.java': `package android.webkit;
public class WebChromeClient {
 public boolean onCreateWindow(WebView v,boolean d,boolean g,android.os.Message m){return false;}
 public void onCloseWindow(WebView v){}
 public boolean onShowFileChooser(WebView v,ValueCallback<android.net.Uri[]> c,FileChooserParams p){return false;}
 public abstract static class FileChooserParams {
 public static final int MODE_OPEN=0,MODE_OPEN_MULTIPLE=1; public abstract int getMode(); public abstract String[] getAcceptTypes();
}}`,
  'android/webkit/MimeTypeMap.java': `package android.webkit;
public class MimeTypeMap {public static MimeTypeMap getSingleton(){return new MimeTypeMap();}
 public String getMimeTypeFromExtension(String x){return "jpg".equals(x)?"image/jpeg":"pdf".equals(x)?"application/pdf":null;}}`,
  'android/graphics/Bitmap.java': 'package android.graphics; public class Bitmap {}',
  'android/os/Message.java': 'package android.os; public class Message {public Object obj;public void sendToTarget(){}}',
  'android/webkit/WebResourceRequest.java': 'package android.webkit; public interface WebResourceRequest {boolean isForMainFrame();boolean hasGesture();android.net.Uri getUrl();}',
  'android/webkit/WebViewClient.java': `package android.webkit; public class WebViewClient {
 public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return false;}
 public void onPageStarted(WebView v,String u,android.graphics.Bitmap b){} public void onPageFinished(WebView v,String u){}
}`,
  'android/webkit/WebView.java': `package android.webkit; public class WebView {
 public WebViewClient client;public WebChromeClient chrome;public String url;public boolean destroyed;
 public WebView(android.app.Activity a){} public String getUrl(){return url;}
 public Settings getSettings(){return new Settings();} public void setWebViewClient(WebViewClient c){client=c;}
 public void setWebChromeClient(WebChromeClient c){chrome=c;} public void destroy(){destroyed=true;}
 public static class Settings {public void setSupportMultipleWindows(boolean b){}public void setBlockNetworkLoads(boolean b){}public void setAllowFileAccess(boolean b){}public void setAllowContentAccess(boolean b){}}
 public static class WebViewTransport {public WebView child;public void setWebView(WebView v){child=v;}}
}`,
  'com/dshm/harness/WebDownloadBridge.java': `package com.dshm.harness;class WebDownloadBridge {
 WebDownloadBridge(android.app.Activity a,android.webkit.WebView w){}void setLaunchUrl(String u){}void navigationStarted(){}void pageFinished(String u){}boolean result(int r,int s,android.content.Intent i){return false;}void dispose(){}
}`,
  'android/widget/Toast.java': `package android.widget;
public class Toast {public static final int LENGTH_LONG=1;public static Toast makeText(android.app.Activity a,String m,int d){return new Toast();}public void show(){}}`,
};

const harness = `package com.dshm.harness;
import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Handler;
import android.webkit.*;
import java.util.*;
public class BrowserChecks {
 static int checks;
 static void check(boolean ok,String name){checks++;if(!ok)throw new AssertionError(name);}
 static class Callback implements ValueCallback<Uri[]> {int calls;Uri[] value;public void onReceiveValue(Uri[] v){calls++;value=v;}}
 static WebChromeClient.FileChooserParams params(int mode,String... accept){return new WebChromeClient.FileChooserParams(){public int getMode(){return mode;}public String[] getAcceptTypes(){return accept;}};}
 static Intent data(String... paths){Intent i=new Intent("result");Uri[] values=Arrays.stream(paths).map(Uri::parse).toArray(Uri[]::new);if(values.length==1)i.data=values[0];else i.clips=new ClipData(values);return i;}
 static void settle(Callback c) throws Exception {long end=System.currentTimeMillis()+3000;while(c.calls==0&&System.currentTimeMillis()<end){Thread.sleep(2);Handler.drain();}check(c.calls==1,"callback settles once");}
 static void idle() throws Exception {Thread.sleep(30);Handler.drain();}
 public static void main(String[] args) throws Exception {
  int p=BrowserNavigationPolicy.launchPort("http://127.0.0.1:3456/?token=secret");check(p==3456,"launch");
  String app="http://127.0.0.1:3456/workspace",external="https://platform.deepseek.com/usage";
  check(BrowserNavigationPolicy.mainExternal(p,app,external,true,true),"usage gesture");
  check(BrowserNavigationPolicy.allowedExternal("https://platform.deepseek.com/top_up"),"recharge");
  check(BrowserNavigationPolicy.allowedExternal("https://www.deepseek.com/contact"),"contact");
  check(!BrowserNavigationPolicy.mainExternal(p,app,external,false,true),"no gesture");
  check(!BrowserNavigationPolicy.mainExternal(p,app,external,true,false),"subframe");
  check(!BrowserNavigationPolicy.mainExternal(p,"http://127.0.0.1:3457/",external,true,true),"wrong port");
  check(!BrowserNavigationPolicy.mainExternal(p,"https://evil.example/",external,true,true),"wrong origin");
  check(!BrowserNavigationPolicy.appPage(p,"http://user@127.0.0.1:3456/"),"userinfo source");
  for(String u:new String[]{"http://example.com/","intent://example.com/","javascript:alert(1)","file:///tmp/a","content://a/b","https://user@example.com/","https://example.com:0/","https://example.com:65536/"})check(!BrowserNavigationPolicy.allowedExternal(u),"reject "+u);
  String auth="https://platform.deepseek.com/dsh/authorize?state=x";
  check(BrowserNavigationPolicy.allowedExternal(auth),"login allowed");
  check(BrowserNavigationPolicy.officialAuthorization(auth),"official login");
  check(BrowserNavigationPolicy.officialAuthorization("https://platform.deepseek.com:443/dsh/authorize"),"443 login");
  for(String u:new String[]{auth+"#fragment","https://platform.deepseek.com:444/dsh/authorize","https://platform.deepseek.com/dsh/authorize/","https://platform.deepseek.com/dsh/%61uthorize","https://platform.deepseek.com/x/../dsh/authorize#x","https://platform.deepseek.com/x/%2e%2e/dsh/authorize#x"})check(!BrowserNavigationPolicy.allowedExternal(u),"strict auth "+u);
  check(Arrays.equals(TransferPolicy.pickerMimeTypes(new String[]{" .JPG,application/pdf",null,".pdf"},x->x.equals("jpg")?"image/jpeg":"application/pdf"),new String[]{"image/jpeg","application/pdf"}),"mixed accept/extensions/dedupe");
  check(Arrays.equals(TransferPolicy.pickerMimeTypes(new String[]{".unknown,image/png"},x->null),new String[]{"*/*"}),"unknown extension fallback");
  Activity a=new Activity();WebFileChooser files=new WebFileChooser(a);
  Callback first=new Callback();files.show(first,params(1,".JPG,application/pdf"));int old=a.code;
  check("*/*".equals(a.intent.type),"mixed MIME intent");check(a.intent.flags==1,"read grant only");check(Boolean.TRUE.equals(a.intent.extras.get(Intent.EXTRA_ALLOW_MULTIPLE)),"multiple flag");
  Callback next=new Callback();files.show(next,params(1,"image/*"));int current=a.code;
  check(first.calls==1&&first.value==null,"superseded cancelled");check(current!=old,"request not reused");
  files.result(old,-1,data("content://old"));check(next.calls==0,"late result ignored");
  files.result(current,-1,data("content://one","content://one","content://two"));settle(next);
  check(next.value.length==2,"multiple deduplicated");check(ContentResolver.reader!=Thread.currentThread(),"provider off UI thread");check(ContentResolver.closed==2,"descriptors closed");
  files.result(current,-1,data("content://again"));check(next.calls==1,"duplicate result ignored");
  Callback cancel=new Callback();files.show(cancel,params(0));files.result(a.code,0,null);check(cancel.calls==1&&cancel.value==null,"system cancel");
  Callback invalid=new Callback();files.show(invalid,params(0));files.result(a.code,-1,data("file:///secret"));check(invalid.calls==1&&invalid.value==null,"reject file URI");
  Callback unreadable=new Callback();files.show(unreadable,params(0));files.result(a.code,-1,data("content://unreadable"));settle(unreadable);check(unreadable.value==null,"unreadable cancelled");idle();
  idle();Callback single=new Callback();files.show(single,params(0));files.result(a.code,-1,data("content://first","content://second"));settle(single);check(single.value.length==1&&single.value[0].toString().equals("content://first"),"single selection respects mode");idle();
  Callback empty=new Callback();files.show(empty,params(0));files.result(a.code,-1,new Intent("empty"));check(empty.calls==1&&empty.value==null,"empty result cancels");
  Callback tooMany=new Callback();files.show(tooMany,params(1));String[] many=new String[129];for(int i=0;i<many.length;i++)many[i]="content://file/"+i;files.result(a.code,-1,data(many));check(tooMany.calls==1&&tooMany.value==null,"reject excess without truncating");
  Callback unsupported=new Callback();files.show(unsupported,params(2));check(unsupported.calls==1&&unsupported.value==null,"unsupported save mode cancels");
  Callback noParams=new Callback();files.show(noParams,null);check(noParams.calls==1&&noParams.value==null,"missing params cancels");
  Callback noReturn=new Callback();files.show(noReturn,params(0));Handler.expire();check(noReturn.calls==1&&noReturn.value==null,"picker never returns timeout");
  ContentResolver.block=true;ContentResolver.entered=false;
  Callback slow=new Callback();files.show(slow,params(0));files.result(a.code,-1,data("content://slow"));
  long end=System.currentTimeMillis()+3000;while(!ContentResolver.entered&&System.currentTimeMillis()<end)Thread.sleep(2);
  check(ContentResolver.entered,"blocking provider started");Handler.expire();check(slow.calls==1&&slow.value==null,"timeout cancels");
  Callback busy=new Callback();files.show(busy,params(0));files.result(a.code,-1,data("content://busy"));check(busy.calls==1&&busy.value==null,"bounded provider worker rejects overlap");
  ContentResolver.block=false;idle();check(slow.calls==1&&busy.calls==1,"late provider cannot settle new request");
  Callback navigation=new Callback();files.show(navigation,params(0));files.dispose();check(navigation.calls==1&&navigation.value==null,"navigation cancels");
  Callback recreation=new Callback();files.show(recreation,params(0));int previous=a.code;files.destroy();
  check(recreation.calls==1&&recreation.value==null,"destroy settles");WebFileChooser recreated=new WebFileChooser(a);Callback fresh=new Callback();recreated.show(fresh,params(0));check(a.code!=previous,"recreation has fresh ID");recreated.result(previous,-1,data("content://stale"));check(fresh.calls==0,"recreation stale ignored");recreated.dispose();
  Callback destroyed=new Callback();files.show(destroyed,params(0));check(destroyed.calls==1&&destroyed.value==null,"destroyed chooser refuses request");
  Activity shell=new Activity();WebView web=new WebView(shell);web.url=app;OfficialBrowserLogin browser=new OfficialBrowserLogin(shell,web);browser.setLaunchUrl(app);
  WebResourceRequest tapped=new WebResourceRequest(){public boolean isForMainFrame(){return true;}public boolean hasGesture(){return true;}public Uri getUrl(){return Uri.parse(external);}};
  check(web.client.shouldOverrideUrlLoading(web,tapped)&&shell.browserStarts==1,"main gesture handoff");
  shell.denyBrowser=true;check(web.client.shouldOverrideUrlLoading(web,tapped),"browser security rejection handled");shell.denyBrowser=false;
  android.os.Message popupMessage=new android.os.Message();WebView.WebViewTransport transport=new WebView.WebViewTransport();popupMessage.obj=transport;
  check(!browser.onCreateWindow(web,false,false,popupMessage),"popup requires gesture");
  check(browser.onCreateWindow(web,false,true,popupMessage),"gesture popup created");WebView child=transport.child;
  check(!browser.onCreateWindow(child,false,true,popupMessage),"nested popup refused");
  child.client.onPageStarted(child,external,null);check(shell.browserStarts==2,"popup handed off once");child.client.onPageStarted(child,external,null);check(shell.browserStarts==2,"duplicate popup callback ignored");Handler.drain();check(child.destroyed,"routed popup destroyed");
  check(browser.onCreateWindow(web,false,true,popupMessage),"second popup created");WebView stale=transport.child;
  web.client.onPageStarted(web,app,null);stale.client.onPageStarted(stale,external,null);check(shell.browserStarts==2,"navigation invalidates pending popup");Handler.drain();check(stale.destroyed,"stale popup released");
  Callback untrusted=new Callback();check(browser.onShowFileChooser(child,untrusted,params(0))&&untrusted.calls==1&&untrusted.value==null,"popup upload refused");
  browser.destroy();
  System.out.println("browser/picker assertions: "+checks);
 }
}
`;

test('Android browser policies and actual picker lifecycle run on isolated JVM with provider stubs', async (t) => {
  const scratch = createTempDir('android-browser-');
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const files = [];
  for (const [name, text] of Object.entries({ ...stubs, 'com/dshm/harness/BrowserChecks.java': harness })) {
    const file = path.join(scratch, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
    files.push(file);
  }
  run('javac', ['-encoding', 'UTF-8', '-d', scratch, ...files, ...['TransferPolicy', 'BrowserNavigationPolicy', 'WebFileChooser', 'OfficialBrowserLogin'].map(name => path.join(source, name + '.java'))]);
  const output = run('java', ['-cp', scratch, 'com.dshm.harness.BrowserChecks']);
  assert.match(output, /browser\/picker assertions: \d+/);
  console.log(output.trim());
});

test('all production Android Java sources compile against configured Android SDK', async (t) => {
  const sdk = path.resolve(config.root, config['android-sdk']);
  const platforms = await readdir(path.join(sdk, 'platforms'));
  const platform = platforms.filter(x => /^android-\d+$/.test(x)).sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
  assert.ok(platform, 'configured SDK needs an installed platform');
  const scratch = createTempDir('android-browser-compile-');
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const files = (await readdir(source)).filter(x => x.endsWith('.java')).map(x => path.join(source, x));
  run('javac', ['-encoding', 'UTF-8', '-source', '8', '-target', '8', '-classpath', path.join(sdk, 'platforms', platform, 'android.jar'), '-d', scratch, ...files]);
  console.log('production Java compilation: ' + files.length + ' sources / ' + platform);
});
