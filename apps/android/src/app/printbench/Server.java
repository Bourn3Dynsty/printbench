package app.printbench;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;

import org.json.JSONException;
import org.json.JSONObject;

/** What the app remembers, and its own requests to your server. It uses the sign-in of the page. */
final class Server {
  private Server() {}

  static SharedPreferences memory(Context c) { return c.getSharedPreferences("print-bench", Context.MODE_PRIVATE); }
  static String address(Context c) { return memory(c).getString("server", null); }
  /** Which alerts were chosen, as the page wrote it, or null when they are off. */
  static String alerts(Context c) { return memory(c).getString("alerts", null); }

  /** Both http://192.168.1.20:8484 and a bare 192.168.1.20 work. Null when it is not an address. */
  static String tidy(String typed) {
    String t = typed == null ? "" : typed.trim();
    if (t.isEmpty()) return null;
    boolean bare = !Pattern.compile("^https?://", Pattern.CASE_INSENSITIVE).matcher(t).find();
    if (bare) t = (Pattern.compile("\\.ts\\.net(/|$|:)", Pattern.CASE_INSENSITIVE).matcher(t).find() ? "https://" : "http://") + t;
    try {
      URI u = new URI(t);
      if (u.getHost() == null || u.getHost().isEmpty() || u.getUserInfo() != null) return null;
      String scheme = u.getScheme().toLowerCase(), host = u.getHost().toLowerCase();
      int port = u.getPort();
      if (port < 0 && bare && scheme.equals("http")) port = 8484;
      if (port == (scheme.equals("http") ? 80 : 443)) port = -1;
      return scheme + "://" + host + (port < 0 ? "" : ":" + port);
    } catch (Exception e) { return null; }
  }

  /** The scheme, host and port of an address, written the way tidy() does, to compare with the server's. */
  static String origin(String address) {
    try {
      URI u = new URI(address.replaceFirst("[?#].*$", ""));
      return u.getHost() == null || u.getScheme() == null ? null : tidy(u.getScheme() + "://" + u.getRawAuthority());
    } catch (Exception e) { return null; }
  }

  static HttpURLConnection open(String server, String path, int readMs) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(server + path).openConnection();
    c.setConnectTimeout(10000); c.setReadTimeout(readMs); c.setInstanceFollowRedirects(false); c.setUseCaches(false);
    c.setRequestProperty("X-Print-Bench", "1");
    String cookie = CookieManager.getInstance().getCookie(server);
    if (cookie != null) c.setRequestProperty("Cookie", cookie);
    return c;
  }

  static boolean isPrintBench(String server, int ms) {
    HttpURLConnection c = null;
    try {
      c = (HttpURLConnection) new URL(server + "/manifest.webmanifest").openConnection();
      c.setConnectTimeout(ms); c.setReadTimeout(ms); c.setInstanceFollowRedirects(false);
      byte[] b = new byte[400]; int n = 0;
      try (InputStream in = c.getInputStream()) { for (int r; n < b.length && (r = in.read(b, n, b.length - n)) > 0; ) n += r; }
      return new String(b, 0, n, StandardCharsets.UTF_8).contains("\"Print Bench\"");
    } catch (Exception e) { return false; } finally { if (c != null) c.disconnect(); }
  }

  /** Sends something and gives back the answer. What went wrong is in the words of the server when it said so. */
  static JSONObject send(String server, String path, InputStream from, long length) throws IOException {
    HttpURLConnection c = open(server, path, 120000);
    try {
      c.setRequestMethod("POST"); c.setDoOutput(true);
      if (length >= 0) c.setFixedLengthStreamingMode(length); else c.setChunkedStreamingMode(65536);
      try (OutputStream out = c.getOutputStream()) { byte[] b = new byte[65536]; for (int n; (n = from.read(b)) > 0; ) out.write(b, 0, n); }
      int code = c.getResponseCode();
      JSONObject said;
      try { said = new JSONObject(read(code < 400 ? c.getInputStream() : c.getErrorStream())); } catch (JSONException e) { said = new JSONObject(); }
      if (code >= 400) throw new IOException(said.optString("error", "Print Bench refused it."));
      return said;
    } finally { c.disconnect(); }
  }
  private static String read(InputStream in) throws IOException {
    if (in == null) return "";
    ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] b = new byte[8192];
    try (InputStream i = in) { for (int n; (n = i.read(b)) > 0; ) out.write(b, 0, n); }
    return out.toString("UTF-8");
  }
  /** The sign-in of this phone has ended. */
  static final class SignedOut extends IOException { SignedOut() { super("Sign in again."); } }
  static JSONObject get(String server, String path, int ms) throws IOException, JSONException {
    HttpURLConnection c = open(server, path, ms); c.setConnectTimeout(ms);
    try {
      int code = c.getResponseCode(); if (code == 401) throw new SignedOut();
      if (code != 200) throw new IOException("Print Bench answered " + code + ".");
      return new JSONObject(read(c.getInputStream()));
    } finally { c.disconnect(); }
  }
  static String encode(String t) { try { return URLEncoder.encode(t, "UTF-8"); } catch (IOException e) { throw new IllegalStateException(e); } }
}
