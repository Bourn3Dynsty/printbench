package app.printbench;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URI;
import java.util.TreeSet;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Says so when your server goes quiet during a print, because a server that is down can't send an alert about itself.
 * Each sign of life sets an alarm for a few minutes later. When one goes off, the server is asked once more before
 * anything is shown, and nothing is shown when it is the phone that went somewhere else.
 */
public class Silence extends BroadcastReceiver {
  private static final int NOTE = 3;
  private static final long LATE = 4 * 60000;
  /** When the server last said something, by the clock on the wall. Only good while the app runs. */
  static volatile long last;

  private static PendingIntent alarm(Context c) { return PendingIntent.getBroadcast(c, NOTE, new Intent(c, Silence.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT); }

  /** The server said something. now: what its printers do, or null when that is the same as before. */
  static void heard(Context c, JSONArray now) {
    SharedPreferences m = Server.memory(c); last = System.currentTimeMillis();
    if (now != null) {
      StringBuilder names = new StringBuilder();
      for (int i = 0; i < now.length(); i++) { JSONObject p = now.optJSONObject(i); if (p != null && p.optString("state").matches("printing|preparing|paused")) names.append(names.length() > 0 ? ", " : "").append(p.optString("name")); }
      SharedPreferences.Editor e = m.edit().putString("now", now.toString()).putLong("nowAt", last).putString("printing", names.toString());
      if (m.getBoolean("silent", false)) {
        e.remove("silent");
        show(c, "Print Bench answers again", names.length() > 0 ? "Still printing: " + names + "." : "Nothing is printing now.");
      }
      e.apply();
    }
    if (m.getString("printing", "").isEmpty()) { stop(c); return; }
    String here = place(c); if (!here.equals(m.getString("place", null))) m.edit().putString("place", here).apply();
    c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + LATE, alarm(c));
  }
  static void stop(Context c) { c.getSystemService(AlarmManager.class).cancel(alarm(c)); }
  /** Another server was chosen, so nothing known about the old one counts. */
  static void forget(Context c) { stop(c); last = 0; Server.memory(c).edit().remove("now").remove("nowAt").remove("printing").remove("place").remove("silent").apply(); c.getSystemService(NotificationManager.class).cancel(NOTE); }

  private static boolean wanted(Context c) {
    try { JSONArray kinds = new JSONObject(String.valueOf(Server.alerts(c))).optJSONArray("kinds"); for (int i = 0; kinds != null && i < kinds.length(); i++) if ("problem".equals(kinds.optString(i))) return true; } catch (JSONException e) { /* off */ }
    return false;
  }

  @Override public void onReceive(Context context, Intent i) {
    Context c = context.getApplicationContext(); PendingResult hold = goAsync();
    new Thread(() -> { try { check(c); } finally { hold.finish(); } }, "silence").start();
  }
  private static void check(Context c) {
    SharedPreferences m = Server.memory(c); String server = Server.address(c), names = m.getString("printing", "");
    if (server == null || names.isEmpty() || !wanted(c) || m.getBoolean("silent", false)) return;
    long before = last;
    if (Server.isPrintBench(server, 4000) || Server.isPrintBench(server, 4000)) { AlertService.nudge(c); heard(c, null); return; } // it is only the phone that was asleep
    if (last != before || !online(c) || !place(c).equals(m.getString("place", ""))) return;
    m.edit().putBoolean("silent", true).apply();
    show(c, "Print Bench doesn't answer", names + (names.contains(", ") ? " were" : " was") + " printing when it was last heard, a few minutes ago. Prints go on by themselves, but nobody is watching them. Check that the server is on.");
  }
  private static void show(Context c, String title, String text) {
    AlertService.channels(c);
    c.getSystemService(NotificationManager.class).notify(NOTE, AlertService.note(c, "problem", title, text).setCategory(Notification.CATEGORY_ERROR).setAutoCancel(true).setContentIntent(AlertService.look(c, "printers", NOTE)).build());
  }

  // ---- is the phone still where it heard the server?
  private static boolean online(Context c) { return c.getSystemService(ConnectivityManager.class).getActiveNetwork() != null; }
  /** Names the place the phone is in without asking for its location: the home network, or whether a VPN is on. */
  private static String place(Context c) {
    ConnectivityManager m = c.getSystemService(ConnectivityManager.class); TreeSet<String> all = new TreeSet<>(); boolean home = atHome(Server.address(c)), vpn = false;
    for (Network n : m.getAllNetworks()) {
      NetworkCapabilities can = m.getNetworkCapabilities(n); LinkProperties link = m.getLinkProperties(n); if (can == null || link == null) continue;
      if (can.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) { vpn = true; continue; }
      if (!home || !can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) continue;
      for (RouteInfo r : link.getRoutes()) if (r.isDefaultRoute() && r.getGateway() instanceof Inet4Address) all.add("via " + r.getGateway().getHostAddress());
      for (LinkAddress a : link.getLinkAddresses()) if (a.getAddress() instanceof Inet4Address) all.add("in " + a.getAddress().getHostAddress().replaceFirst("\\d+$", ""));
    }
    return (vpn ? "vpn " : "") + all;
  }
  /** True for an address that only works inside one network, such as 192.168.1.20. */
  private static boolean atHome(String server) {
    try {
      String host = new URI(server).getHost();
      if (!host.matches("[0-9.]+")) return !host.contains(".") || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".home");
      InetAddress a = InetAddress.getByName(host); return a.isSiteLocalAddress();
    } catch (Exception e) { return false; }
  }
}
