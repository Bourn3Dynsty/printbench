package app.printbench;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Inet4Address;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** The page of your Print Bench server in an app of its own, and the screen to choose the server. See public/native.js. */
public class MainActivity extends Activity {
  private static final int DARK = 0xff15191d, PANEL = 0xff22282e, INK = 0xffeef2f6, DIM = 0xffa0abb7, BLUE = 0xff2f7df6, BAD = 0xffff8f97;
  private static final int PICK = 1, NOTIFY = 2, BATTERY = 3, SHOOT = 4, SCAN = 5, MAY_SHOOT = 6;
  private static final String SCANNER = "https://appassets.androidplatform.net/"; // Google keeps this name free for pages inside an app
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final List<String[]> waiting = new ArrayList<>(); // events for the page, kept until it says hello
  private FrameLayout root; private WebView web, scanner; private String scanFor; private View connect, lost, full; private WebChromeClient.CustomViewCallback fullDone;
  private EditText address; private TextView said, why; private LinearLayout found; private Button go, find, cancel;
  private ValueCallback<Uri[]> picking; private String server, goTo, wanted, version = ""; private boolean pageUp, inFront, broken, tags; private Uri shot;

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    try { version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (PackageManager.NameNotFoundException e) { /* it is this app */ }
    AlertService.channels(this); server = Server.address(this);
    root = new FrameLayout(this); root.setBackgroundColor(DARK); setContentView(root);
    if (Build.VERSION.SDK_INT >= 30) { // the page stays clear of the status bar, the camera hole and the keyboard
      getWindow().setDecorFitsSystemWindows(false);
      root.setOnApplyWindowInsetsListener((v, w) -> { Insets i = full != null ? Insets.NONE : w.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime()); v.setPadding(i.left, i.top, i.right, i.bottom); return WindowInsets.CONSUMED; });
    }
    web = page(); connect = connectView(); lost = lostView();
    for (View v : new View[] {web, connect, lost}) root.addView(v, new FrameLayout.LayoutParams(-1, -1));
    only(web); if (saved == null) take(getIntent());
    if (server == null) choose(); else open();
    AlertService.update(this);
  }
  private void only(View v) { for (View x : new View[] {web, connect, lost}) x.setVisibility(x == v ? View.VISIBLE : View.GONE); }
  private int dp(float n) { return Math.round(n * getResources().getDisplayMetrics().density); }
  private void toast(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }

  // ---- the page
  private WebView page() {
    WebView w = new WebView(this); w.setBackgroundColor(DARK);
    WebSettings s = w.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false); s.setAllowFileAccess(false); s.setGeolocationEnabled(false);
    s.setUserAgentString(s.getUserAgentString() + " PrintBenchApp/" + version);
    CookieManager.getInstance().setAcceptCookie(true);
    w.addJavascriptInterface(new Bridge(), "PrintBenchApp");
    w.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return elsewhere(r.getUrl().toString()); }
      @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap i) { pageUp = false; broken = false; if (!url.equals("about:blank") && !isServer(url)) { v.stopLoading(); v.loadUrl("about:blank"); } }
      @Override public void onPageFinished(WebView v, String url) { if (!broken && connect.getVisibility() != View.VISIBLE) only(web); }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (!r.isForMainFrame()) return; broken = true; pageUp = false; unreachable(); }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    });
    w.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
        if (picking != null) picking.onReceiveValue(null);
        picking = done; boolean pictures = p.getAcceptTypes().length > 0; for (String t : p.getAcceptTypes()) pictures &= t.startsWith("image/");
        if (pictures && p.isCaptureEnabled() && shoot()) return true;
        Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(pictures ? "image/*" : "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
        try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException e) { picking = null; return false; }
        return true;
      }
      @Override public void onShowCustomView(View v, CustomViewCallback done) { if (full != null) { done.onCustomViewHidden(); return; } full = v; fullDone = done; v.setBackgroundColor(Color.BLACK); root.addView(v, new FrameLayout.LayoutParams(-1, -1)); bars(false); }
      @Override public void onHideCustomView() { if (full == null) return; root.removeView(full); full = null; fullDone = null; bars(true); }
    });
    w.setDownloadListener((url, agent, disposition, type, length) -> download(url, disposition, type));
    return w;
  }
  /** Opens the camera for one photo, such as of a barcode. Needs no permission, as the camera app takes it. */
  private boolean shoot() {
    // An app that may ask for the camera has to ask before another app takes a photo for it, too.
    if (!mayFilm()) { requestPermissions(new String[] {Manifest.permission.CAMERA}, MAY_SHOOT); return true; }
    return shootNow();
  }
  private boolean shootNow() {
    try {
      dropShot(); ContentValues v = new ContentValues(); v.put(MediaStore.Images.Media.DISPLAY_NAME, "print-bench-scan.jpg"); v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
      shot = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v); if (shot == null) return false;
      Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, shot).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION); i.setClipData(ClipData.newRawUri("", shot));
      startActivityForResult(i, SHOOT); return true;
    } catch (RuntimeException e) { dropShot(); return false; } // no camera: choose a picture instead
  }
  /** The photo is only for reading the code, so it does not stay in the gallery. */
  private void dropShot() { Uri u = shot; shot = null; if (u != null) try { getContentResolver().delete(u, null, null); } catch (RuntimeException e) { /* already gone */ } }

  // ---- the live scanner: a page that comes with the app, so it may use the camera whatever address your server has
  private boolean mayFilm() { return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED; }
  private void scan(String what) { scanFor = what; if (mayFilm()) openScanner(); else requestPermissions(new String[] {Manifest.permission.CAMERA}, SCAN); }
  private void scanned(String json) { closeScanner(); event("scanned", json); }
  private void openScanner() {
    if (scanner != null || scanFor == null || isDestroyed()) return;
    WebView w = scanner = new WebView(this); w.setBackgroundColor(Color.BLACK);
    WebSettings s = w.getSettings(); s.setJavaScriptEnabled(true); s.setMediaPlaybackRequiresUserGesture(false); s.setAllowFileAccess(false); s.setAllowContentAccess(false);
    w.addJavascriptInterface(new ScanBridge(), "Scanner");
    w.setWebViewClient(new WebViewClient() {
      /** Only the files packed into the app are served, and nothing comes from the network. */
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        String url = r.getUrl().toString().replaceFirst("[?#].*$", ""), name = url.startsWith(SCANNER) ? url.substring(SCANNER.length()) : "";
        if (name.matches("[a-z]+\\.(html|js)")) try { return new WebResourceResponse(name.endsWith("js") ? "text/javascript" : "text/html", "utf-8", getAssets().open(name)); } catch (IOException e) { /* below */ }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not here", null, new java.io.ByteArrayInputStream(new byte[0]));
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { scanned("{\"error\":\"The scanner stopped. Take a photo instead.\"}"); return true; }
    });
    w.setWebChromeClient(new WebChromeClient() {
      @Override public void onPermissionRequest(PermissionRequest r) {
        boolean ours = SCANNER.equals(r.getOrigin().toString().replaceFirst("/*$", "/")), film = java.util.Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
        if (ours && film && mayFilm()) r.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else r.deny();
      }
      @Override public android.graphics.Bitmap getDefaultVideoPoster() { return android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888); } // no play button before the picture comes
    });
    root.addView(w, new FrameLayout.LayoutParams(-1, -1)); w.requestFocus(); w.loadUrl(SCANNER + "scan.html#" + Uri.encode(scanFor));
  }
  private void closeScanner() { WebView w = scanner; scanner = null; scanFor = null; if (w == null) return; root.removeView(w); w.destroy(); web.requestFocus(); }
  private final class ScanBridge {
    @JavascriptInterface public void post(String json) {
      ui.post(() -> { if (scanner == null) return; try { scanned(new JSONObject(json).toString()); } catch (JSONException e) { scanned("{\"closed\":true}"); } });
    }
  }

  // ---- NFC stickers. Only while the page asks for it, because paying with the phone does not work meanwhile.
  private NfcAdapter nfc() { NfcAdapter n = NfcAdapter.getDefaultAdapter(this); return n != null && n.isEnabled() ? n : null; }
  private void readTags() {
    NfcAdapter n = nfc(); if (n == null || !inFront) return;
    try {
      if (!tags) { n.disableReaderMode(this); return; }
      n.enableReaderMode(this, t -> {
        StringBuilder id = new StringBuilder(); for (byte b : t.getId()) id.append(String.format("%02X", b));
        ui.post(() -> { if (!isDestroyed() && pageUp) try { event("tag", new JSONObject().put("id", id.toString())); } catch (JSONException e) { throw new IllegalStateException(e); } });
      }, NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B | NfcAdapter.FLAG_READER_NFC_F | NfcAdapter.FLAG_READER_NFC_V | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK, null);
    } catch (RuntimeException e) { android.util.Log.w("PrintBench", "NFC", e); }
  }
  private void bars(boolean on) {
    if (Build.VERSION.SDK_INT >= 30) { if (on) getWindow().getInsetsController().show(WindowInsets.Type.systemBars()); else getWindow().getInsetsController().hide(WindowInsets.Type.systemBars()); }
    root.requestApplyInsets();
  }
  private boolean isServer(String url) { return server != null && server.equals(Server.origin(url)); }
  /** Only your own server is shown in here. Other web addresses open in the browser. */
  private boolean elsewhere(String url) {
    if (isServer(url) && !url.endsWith("/app/android")) return false;
    if (url.startsWith("http://") || url.startsWith("https://")) outside(url); // also a new version of this app, which the browser may install
    return true;
  }
  private void outside(String url) { try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException e) { toast("There is no browser to open this with."); } }
  private void download(String url, String disposition, String type) {
    if (!isServer(url)) { elsewhere(url); return; }
    if (url.endsWith("/app/android")) { outside(url); return; }
    String name = URLUtil.guessFileName(url, disposition, type);
    DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url)).setTitle(name).setMimeType(type).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
    String cookie = CookieManager.getInstance().getCookie(server); if (cookie != null) r.addRequestHeader("Cookie", cookie);
    try { getSystemService(DownloadManager.class).enqueue(r); toast("Saving " + name + " in Downloads"); } catch (RuntimeException e) { toast("That could not be saved: " + e.getMessage()); }
  }
  private void open() { if (server == null) return; if (connect.getVisibility() == View.VISIBLE) only(web); web.loadUrl(server + "/" + (goTo == null ? "" : "#" + goTo)); goTo = null; }
  private final Runnable again = () -> { if (inFront && lost.getVisibility() == View.VISIBLE) open(); };
  private void unreachable() {
    if (connect.getVisibility() == View.VISIBLE) return;
    why.setText(server + " does not answer. Check that the server is on and, away from home, that Tailscale is connected. This tries again by itself."); only(lost);
    ui.removeCallbacks(again); ui.postDelayed(again, 5000);
  }
  @Override protected void onResume() { super.onResume(); inFront = true; web.onResume(); readTags(); if (lost.getVisibility() == View.VISIBLE) open(); if (pageUp) state(null); }
  @Override protected void onPause() { inFront = false; if (scanner != null) scanned("{\"closed\":true}"); CookieManager.getInstance().flush(); if (AlertService.signedOut) AlertService.update(this); android.content.Context c = getApplicationContext(); new Thread(() -> PrinterWidget.fetch(c)).start(); super.onPause(); }
  @Override protected void onStop() { web.onPause(); super.onStop(); }
  @Override protected void onDestroy() { ui.removeCallbacksAndMessages(null); dropShot(); closeScanner(); root.removeAllViews(); web.destroy(); super.onDestroy(); }
  @Override public void onBackPressed() {
    if (scanner != null) { scanned("{\"closed\":true}"); return; }
    if (full != null) { fullDone.onCustomViewHidden(); return; }
    if (connect.getVisibility() == View.VISIBLE && cancel.getVisibility() == View.VISIBLE) { only(web); return; }
    if (web.getVisibility() == View.VISIBLE && web.canGoBack()) web.goBack(); else moveTaskToBack(true);
  }

  // ---- talking with the page
  private final class Bridge {
    @JavascriptInterface public void post(String json) { ui.post(() -> { if (isServer(web.getUrl())) heard(json); }); }
  }
  private void event(String name, Object detail) {
    if (!pageUp) { waiting.add(new String[] {name, String.valueOf(detail)}); return; }
    web.evaluateJavascript("dispatchEvent(new CustomEvent('native-" + name + "', { detail: " + detail + " }))", null);
  }
  private boolean unlimited() { return getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName()); }
  private void state(String error) {
    try {
      String alerts = Server.alerts(this);
      event("state", new JSONObject().put("version", version).put("server", server).put("pc", Build.MODEL).put("battery", unlimited()).put("nfc", nfc() != null).put("scan", getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)).put("alerts", alerts == null ? JSONObject.NULL : new JSONObject(alerts)).putOpt("error", error));
    } catch (JSONException e) { throw new IllegalStateException(e); }
  }
  private void heard(String json) {
    try {
      JSONObject m = new JSONObject(json);
      switch (m.optString("do")) {
        case "hello": pageUp = true; state(null); List<String[]> all = new ArrayList<>(waiting); waiting.clear(); for (String[] e : all) event(e[0], e[1]); break;
        case "alerts": {
          JSONObject set = m.optJSONObject("set");
          if (set == null) { Server.memory(this).edit().remove("alerts").apply(); AlertService.update(this); state(null); break; }
          wanted = set.toString();
          if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTIFY); else alertsOn();
          break;
        }
        case "battery": startActivityForResult(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())), BATTERY); break;
        case "nfc": { boolean on = m.optBoolean("on"); if (on != tags) { tags = on; readTags(); } break; }
        case "scan": scan(new JSONObject().put("label", m.optBoolean("label")).putOpt("also", m.optJSONArray("also")).toString()); break;
        case "server": choose(); break;
        case "save": save(m.getString("name"), m.optString("type"), m.getString("data")); break;
        case "progress": break; // Android has no place for it
      }
    } catch (JSONException | ActivityNotFoundException e) { state("That did not work here: " + e.getMessage()); }
  }
  private void alertsOn() {
    if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) { state("Notifications are turned off for Print Bench. Allow them in Android's settings, under Apps."); return; }
    android.content.SharedPreferences.Editor e = Server.memory(this).edit().putString("alerts", wanted); if (Server.alerts(this) == null) e.remove("since"); e.apply();
    AlertService.update(this); state(null);
  }
  @Override public void onRequestPermissionsResult(int code, String[] what, int[] got) {
    if (code == NOTIFY && wanted != null) alertsOn();
    if (code == SCAN && scanFor != null) { if (mayFilm()) openScanner(); else scanned("{\"error\":\"Print Bench may not use the camera. Allow it in Android's settings under Apps, Print Bench, Permissions. Or type the number.\"}"); }
    if (code == MAY_SHOOT && picking != null && !(mayFilm() && shootNow())) try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), PICK); } catch (ActivityNotFoundException e) { picking.onReceiveValue(null); picking = null; }
  }
  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code == BATTERY) { state(null); return; }
    if (code == SHOOT) {
      boolean got = result == RESULT_OK && shot != null;
      if (picking != null) { picking.onReceiveValue(got ? new Uri[] {shot} : null); picking = null; }
      if (got) ui.postDelayed(this::dropShot, 120000); else dropShot(); // the page reads it meanwhile
      return;
    }
    if (code != PICK || picking == null) return;
    List<Uri> all = new ArrayList<>();
    if (result == RESULT_OK && data != null) { ClipData c = data.getClipData(); if (c != null) for (int i = 0; i < c.getItemCount(); i++) all.add(c.getItemAt(i).getUri()); else if (data.getData() != null) all.add(data.getData()); }
    picking.onReceiveValue(all.isEmpty() ? null : all.toArray(new Uri[0])); picking = null;
  }
  private void save(String name, String type, String data) {
    new Thread(() -> {
      String done;
      try {
        ContentValues v = new ContentValues(); v.put(MediaStore.Downloads.DISPLAY_NAME, name); if (!type.isEmpty()) v.put(MediaStore.Downloads.MIME_TYPE, type.replaceFirst(";.*$", ""));
        Uri to = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (to == null) throw new IOException("no place to save it");
        try (OutputStream out = getContentResolver().openOutputStream(to)) { out.write(Base64.decode(data, Base64.DEFAULT)); }
        done = name + " is in Downloads";
      } catch (IOException | RuntimeException e) { done = name + " could not be saved: " + e.getMessage(); }
      String t = done; ui.post(() -> { if (!isDestroyed()) toast(t); });
    }).start();
  }

  // ---- what other apps share, and taps on an alert
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); take(i); }
  private void take(Intent i) {
    if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
    String where = i.getStringExtra("go");
    if (where != null && where.matches("[a-z]+(/[0-9]+)?")) { if (pageUp) { only(web); event("go", JSONObject.quote(where)); } else { goTo = where; if (lost != null && lost.getVisibility() == View.VISIBLE) open(); } return; }
    List<Uri> files = new ArrayList<>();
    if (Intent.ACTION_SEND.equals(i.getAction())) {
      Uri f = i.getParcelableExtra(Intent.EXTRA_STREAM); if (f != null) files.add(f);
      else if (i.getStringExtra(Intent.EXTRA_TEXT) != null) try { event("share", new JSONObject().put("text", i.getStringExtra(Intent.EXTRA_TEXT)).putOpt("title", i.getStringExtra(Intent.EXTRA_SUBJECT))); } catch (JSONException e) { throw new IllegalStateException(e); }
    } else if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) { List<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM); if (l != null) files.addAll(l); }
    files.removeIf(f -> !"content".equals(f.getScheme())); // never a file of this app itself
    if (!files.isEmpty()) upload(files);
  }
  private void upload(List<Uri> files) {
    if (server == null) { toast("Connect to your Print Bench first, then share it again."); return; }
    toast(files.size() == 1 ? "Sending it to Print Bench…" : "Sending " + files.size() + " files to Print Bench…"); String to = server;
    new Thread(() -> {
      for (Uri f : files) {
        String name = "file"; long size = -1; JSONObject got = new JSONObject();
        try {
          try (Cursor c = getContentResolver().query(f, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) { if (c != null && c.moveToFirst()) { if (!c.isNull(0)) name = c.getString(0); if (!c.isNull(1)) size = c.getLong(1); } }
          if (!name.toLowerCase().matches(".*\\.(3mf|gcode|stl|step|stp|obj|zip)")) got.put("error", name + " is not a sliced file or a model.");
          else try (InputStream in = getContentResolver().openInputStream(f)) { got.put("added", Server.send(to, "/api/files?name=" + Server.encode(name), in, size > 0 ? size : -1)).put("alone", files.size() == 1); }
        } catch (IOException | JSONException | RuntimeException e) { try { got.put("error", name + ": " + (e.getMessage() == null ? "it could not be sent." : e.getMessage())); } catch (JSONException x) { throw new IllegalStateException(x); } }
        ui.post(() -> { if (!isDestroyed()) event("share", got); });
      }
    }).start();
  }

  // ---- choosing the server
  private TextView text(String t, int size, int color, boolean bold) { TextView v = new TextView(this); v.setText(t); v.setTextSize(size); v.setTextColor(color); if (bold) v.setTypeface(Typeface.DEFAULT_BOLD); v.setPadding(0, 0, 0, dp(14)); return v; }
  private GradientDrawable box(int color, int line) { GradientDrawable d = new GradientDrawable(); d.setColor(color); d.setCornerRadius(dp(10)); if (line != 0) d.setStroke(dp(1), line); return d; }
  private Button button(String t, boolean main, Runnable does) {
    Button b = new Button(this); b.setText(t); b.setAllCaps(false); b.setTextSize(16); b.setTextColor(main ? Color.WHITE : INK); b.setBackground(box(main ? BLUE : PANEL, main ? 0 : 0xff46505b)); b.setStateListAnimator(null); b.setOnClickListener(v -> does.run());
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, dp(50)); p.bottomMargin = dp(10); b.setLayoutParams(p); return b;
  }
  private View screen(View... all) {
    LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); l.setPadding(dp(24), dp(24), dp(24), dp(24)); for (View v : all) l.addView(v);
    FrameLayout f = new FrameLayout(this); f.addView(l, new FrameLayout.LayoutParams(Math.min(dp(460), getResources().getDisplayMetrics().widthPixels), -2, Gravity.CENTER));
    ScrollView s = new ScrollView(this); s.setFillViewport(true); s.setBackgroundColor(DARK); s.addView(f, new ViewGroup.LayoutParams(-1, -1)); return s;
  }
  private View lostView() {
    why = text("", 16, DIM, false);
    return screen(text("Can't reach Print Bench", 24, INK, true), why, button("Try again", true, this::open), button("Connect to another server", false, this::choose));
  }
  private View connectView() {
    ImageView logo = new ImageView(this); logo.setImageResource(R.mipmap.logo); LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(dp(64), dp(64)); p.bottomMargin = dp(16); logo.setLayoutParams(p);
    address = new EditText(this); address.setTextColor(INK); address.setHintTextColor(0xff7d8894); address.setHint("192.168.1.20"); address.setTextSize(18); address.setSingleLine(true); address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI); address.setImeOptions(EditorInfo.IME_ACTION_GO); address.setBackground(box(PANEL, 0xff46505b)); address.setPadding(dp(14), dp(12), dp(14), dp(12)); address.setContentDescription("Address of your server");
    LinearLayout.LayoutParams a = new LinearLayout.LayoutParams(-1, -2); a.bottomMargin = dp(12); address.setLayoutParams(a); address.setOnEditorActionListener((v, id, e) -> { attempt(address.getText().toString()); return true; });
    go = button("Connect", true, () -> attempt(address.getText().toString())); find = button("Find it on my network", false, this::search); cancel = button("Cancel", false, () -> only(web));
    said = text("", 15, DIM, false); said.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE); found = new LinearLayout(this); found.setOrientation(LinearLayout.VERTICAL);
    return screen(logo, text("Connect to your Print Bench", 24, INK, true), text("Type the address you use in the browser, such as 192.168.1.20 or https://print-bench.your-tailnet.ts.net. With the Tailscale address it also works away from home.", 15, DIM, false), address, go, find, cancel, said, found);
  }
  private void choose() { address.setText(server == null ? "" : server); cancel.setVisibility(server != null && pageUp ? View.VISIBLE : View.GONE); say("", false); found.removeAllViews(); only(connect); }
  private void say(String t, boolean bad) { said.setText(t); said.setTextColor(bad ? BAD : DIM); }
  private void busy(boolean on) { for (Button b : new Button[] {go, find}) { b.setEnabled(!on); b.setAlpha(on ? 0.5f : 1); } }
  private void attempt(String typed) {
    String url = Server.tidy(typed); if (url == null) { say("That is not an address. It looks like 192.168.1.20 or https://name.ts.net.", true); return; }
    busy(true); say("Looking for Print Bench at " + url + "…", false);
    new Thread(() -> { boolean yes = Server.isPrintBench(url, 8000); ui.post(() -> { if (isDestroyed()) return; busy(false); if (yes) connected(url); else say("Print Bench did not answer at " + url + ". Check the address, that the server is running, and that this phone is on the same Wi-Fi or on Tailscale.", true); }); }).start();
  }
  private void connected(String url) {
    if (!url.equals(server)) { Server.memory(this).edit().putString("server", url).remove("alerts").remove("since").apply(); Silence.forget(this); server = url; pageUp = false; web.clearHistory(); AlertService.update(this); }
    open();
  }
  private void search() {
    busy(true); found.removeAllViews(); say("Looking on your Wi-Fi…", false);
    new Thread(() -> {
      Set<String> hosts = new LinkedHashSet<>(); List<String> urls = Collections.synchronizedList(new ArrayList<>());
      try {
        for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) if (n.isUp() && !n.isLoopback()) for (InetAddress a : Collections.list(n.getInetAddresses()))
          if (a instanceof Inet4Address && a.isSiteLocalAddress()) { String start = a.getHostAddress().replaceFirst("\\d+$", ""); for (int i = 1; i < 255; i++) hosts.add(start + i); }
      } catch (IOException e) { /* said below */ }
      ExecutorService many = Executors.newFixedThreadPool(64);
      for (String h : hosts) many.execute(() -> {
        try (Socket s = new Socket()) { s.connect(new InetSocketAddress(h, 8484), 1200); } catch (IOException e) { return; }
        String url = "http://" + h + ":8484"; if (Server.isPrintBench(url, 4000)) urls.add(url);
      });
      many.shutdown(); try { many.awaitTermination(30, TimeUnit.SECONDS); } catch (InterruptedException e) { return; }
      ui.post(() -> {
        if (isDestroyed()) return; busy(false);
        say(urls.isEmpty() ? "Nothing found. Connect this phone to your Wi-Fi, or type the address." : urls.size() == 1 ? "Found it:" : "Found these:", false);
        for (String u : new ArrayList<>(urls)) found.addView(button(u.replace("http://", ""), false, () -> attempt(u)));
      });
    }).start();
  }
}
