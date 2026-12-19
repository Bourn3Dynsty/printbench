package app.printbench;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.IBinder;
import android.util.Log;

import org.json.JSONObject;

/**
 * Keeps one quiet connection to your server and shows its alerts, also when the app is closed. Nothing goes through
 * Google or any other company, which is why Android wants the small "Listening" notification while this runs.
 */
public class AlertService extends Service {
  private static final int SELF = 1, SIGN_IN = 2, FIRST = 100;
  private static final String PAUSE = "app.printbench.PAUSE";
  private final Object wake = new Object();
  /** The server did not accept the sign-in. It is tried again when the app was used, as someone may have signed in there. */
  static volatile boolean signedOut;
  private volatile Thread worker;
  private volatile HttpURLConnection line;
  private volatile boolean hurry;
  private Network network;
  private ConnectivityManager.NetworkCallback watch;

  /** Starts, refreshes or stops it, after what is chosen in the app. */
  static void update(Context c) {
    Intent i = new Intent(c, AlertService.class);
    if (Server.address(c) == null || Server.alerts(c) == null) { c.stopService(i); return; }
    try { c.startForegroundService(i); } catch (RuntimeException e) { Log.w("PrintBench", "Android did not let the alerts start", e); }
  }

  static void channels(Context c) {
    NotificationManager m = c.getSystemService(NotificationManager.class);
    String[][] all = {{"problem", "Problems", "A print fails, pauses or needs you"}, {"done", "Finished prints", "A print or drying is done"}, {"other", "Other alerts", "First layer, maintenance, questions, deals and more"}, {"quiet", "Progress, without a sound", "25, 50 and 75%, and what comes in your quiet hours"}, {"listening", "Listening for alerts", "Shown by Android while the app stays connected. You can turn this one off."}};
    int[] weight = {NotificationManager.IMPORTANCE_HIGH, NotificationManager.IMPORTANCE_DEFAULT, NotificationManager.IMPORTANCE_DEFAULT, NotificationManager.IMPORTANCE_LOW, NotificationManager.IMPORTANCE_MIN};
    for (int i = 0; i < all.length; i++) { NotificationChannel n = new NotificationChannel(all[i][0], all[i][1], weight[i]); n.setDescription(all[i][2]); if (i == 4) n.setShowBadge(false); m.createNotificationChannel(n); }
  }
  static Notification.Builder note(Context c, String channel, String title, String text) {
    return new Notification.Builder(c, channel).setSmallIcon(R.drawable.small).setColor(0xff2f7df6).setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text));
  }
  static PendingIntent look(Context c, String where, int code) {
    return PendingIntent.getActivity(c, code, new Intent(c, MainActivity.class).setAction("look").putExtra("go", where).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }
  private static volatile AlertService up;
  /** The phone was asleep and the server is there after all: connect again now. */
  static void nudge(Context c) { AlertService s = up; if (s != null) s.hurry(false); else update(c); }
  private NotificationManager notes() { return getSystemService(NotificationManager.class); }

  @Override public void onCreate() {
    super.onCreate(); channels(this); up = this;
    watch = new ConnectivityManager.NetworkCallback() {
      @Override public void onAvailable(Network n) { boolean other = network != null && !n.equals(network); network = n; hurry(other); }
      @Override public void onLost(Network n) { if (n.equals(network)) { network = null; hurry(true); } }
    };
    getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(watch);
  }
  /** Tries again now. With drop, the open connection is closed first, as it belongs to a network that is gone. */
  private void hurry(boolean drop) {
    if (drop) { HttpURLConnection c = line; if (c != null) new Thread(c::disconnect).start(); }
    synchronized (wake) { hurry = true; wake.notifyAll(); }
  }
  @Override public int onStartCommand(Intent i, int flags, int id) {
    startForeground(SELF, note(this, "listening", "Listening for alerts", "Connected to your Print Bench").setOngoing(true).setContentIntent(look(this, "printers", SELF)).build());
    if (i != null && PAUSE.equals(i.getAction())) { pause(i.getIntExtra("printer", 0), i.getIntExtra("note", 0)); if (worker != null) return START_STICKY; }
    if (Server.address(this) == null || Server.alerts(this) == null) { stopSelf(); return START_NOT_STICKY; }
    Thread old = worker, t = new Thread(this::listen, "alerts"); worker = t;
    if (old != null) hurry(true);
    t.start(); return START_STICKY;
  }
  @Override public void onDestroy() {
    up = null; worker = null; hurry(true); Silence.stop(this);
    getSystemService(ConnectivityManager.class).unregisterNetworkCallback(watch); super.onDestroy();
  }
  @Override public IBinder onBind(Intent i) { return null; }

  private boolean mine() { return worker == Thread.currentThread(); }
  private void listen() {
    int wait = 5;
    while (mine()) {
      String server = Server.address(this), want = Server.alerts(this);
      if (server == null || want == null) return;
      HttpURLConnection c = null;
      synchronized (wake) { hurry = false; }
      try {
        c = Server.open(server, "/api/alerts/live?since=" + Server.memory(this).getLong("since", 0) + "&want=" + Server.encode(want), 70000); // the server says something every 25 seconds
        line = c;
        int code = c.getResponseCode();
        if (code == 401) { signedOut = true; signIn(); wait = 900; } else if (code == 200) {
          signedOut = false; notes().cancel(SIGN_IN); wait = 5;
          try (BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            for (String l; mine() && (l = in.readLine()) != null; ) { if (l.isEmpty()) Silence.heard(this, null); else heard(new JSONObject(l)); }
          }
        }
      } catch (Exception e) { Log.i("PrintBench", "Alerts: " + e); } finally { if (c != null) c.disconnect(); }
      if (!mine()) return;
      synchronized (wake) { if (!hurry) try { wake.wait(wait * 1000L); } catch (InterruptedException e) { return; } if (hurry) wait = 5; }
      wait = Math.min(Math.max(wait, 5) * 2, 900) ;
      if (wait > 300 && wait < 900) wait = 300; // away from home: every five minutes, or as soon as the network changes
    }
  }
  private void heard(JSONObject a) {
    Server.memory(this).edit().putLong("since", a.optLong("id")).apply();
    Silence.heard(this, a.optJSONArray("now")); if (a.has("now")) PrinterWidget.draw(this, "");
    String title = a.optString("title"); if (title.isEmpty()) return;
    String kind = a.optString("kind"), body = a.optString("body");
    int printer = a.optInt("printerId"), at = FIRST + (printer > 0 ? printer * 2 + (kind.equals("progress") ? 1 : 0) : 1000000 + kind.hashCode() % 1000);
    String channel = a.optBoolean("silent") || kind.equals("progress") ? "quiet" : kind.equals("problem") || kind.equals("done") ? kind : "other";
    Notification.Builder n = note(this, channel, title, body).setAutoCancel(true).setWhen(a.optLong("id")).setShowWhen(true).setContentIntent(look(this, printer > 0 ? "printer/" + printer : kind.equals("ask") ? "queue" : "home", at));
    if (a.optBoolean("pause") && printer > 0 && !kind.equals("progress")) {
      Intent p = new Intent(this, AlertService.class).setAction(PAUSE).putExtra("printer", printer).putExtra("note", at);
      n.addAction(new Notification.Action.Builder(null, "Pause the print", PendingIntent.getForegroundService(this, at, p, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
    }
    notes().notify(at, n.build());
  }
  private void signIn() {
    notes().notify(SIGN_IN, note(this, "problem", "Sign in to Print Bench again", "Your sign-in on this phone has ended, so alerts can't reach you.").setAutoCancel(true).setOnlyAlertOnce(true).setContentIntent(look(this, "home", SIGN_IN)).build());
  }
  private void pause(int printer, int at) {
    String server = Server.address(this); if (server == null || printer <= 0) return;
    new Thread(() -> {
      String said = "The print is paused.";
      byte[] b = "{\"action\":\"pause\"}".getBytes(StandardCharsets.UTF_8);
      try { Server.send(server, "/api/printers/" + printer + "/control", new ByteArrayInputStream(b), b.length); } catch (Exception e) { said = e.getMessage() == null || e instanceof java.net.SocketException || e instanceof java.net.SocketTimeoutException || e instanceof java.net.UnknownHostException ? "Print Bench can't be reached, so nothing was paused." : e.getMessage(); }
      notes().notify(at, note(this, "problem", said.equals("The print is paused.") ? "Paused" : "Not paused", said).setAutoCancel(true).setContentIntent(look(this, "printer/" + printer, at)).build());
    }).start();
  }
}
