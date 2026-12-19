package app.printbench;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The printers on the home screen: progress, time left and who needs you. With alerts on it follows along at once. With
 * them off it looks by itself every half hour, when you leave the app, and when you tap its top line.
 */
public class PrinterWidget extends AppWidgetProvider {
  private static final String LOOK = "app.printbench.LOOK";
  private static final int INK = 0xffeef2f6, DIM = 0xffa0abb7, WARN = 0xffffc46b;

  @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) { draw(c, ""); look(c); }
  @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) { draw(c, ""); }
  @Override public void onReceive(Context c, Intent i) { if (LOOK.equals(i.getAction())) { draw(c, "Looking…"); look(c); } else super.onReceive(c, i); }
  private void look(Context context) {
    Context c = context.getApplicationContext(); PendingResult hold = goAsync();
    new Thread(() -> { try { fetch(c); } finally { if (hold != null) hold.finish(); } }, "widget").start();
  }

  private static int[] ids(Context c) { return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, PrinterWidget.class)); }
  /** Asks the server itself. Not on the main thread. */
  static void fetch(Context c) {
    String server = Server.address(c); if (server == null || ids(c).length == 0) return;
    try {
      JSONObject a = Server.get(server, "/api/brief", 6000);
      Server.memory(c).edit().putString("now", a.getJSONArray("now").toString()).putLong("nowAt", System.currentTimeMillis()).apply(); draw(c, "");
    } catch (Server.SignedOut e) { draw(c, "Sign in again in the app"); } catch (Exception e) { draw(c, "No answer"); }
  }

  /** said: shown in place of the time, when something is the matter. */
  static void draw(Context c, String said) {
    AppWidgetManager m = AppWidgetManager.getInstance(c);
    for (int id : ids(c)) m.updateAppWidget(id, view(c, said, m.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)));
  }
  private static RemoteViews view(Context c, String said, int high) {
    RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget); SharedPreferences m = Server.memory(c);
    long at = Math.max(m.getLong("nowAt", 0), Silence.last); boolean old = System.currentTimeMillis() - at > 15 * 60000;
    String time = at == 0 ? "" : (old ? "Last heard " : "") + DateFormat.getTimeFormat(c).format(new Date(at));
    v.setTextViewText(R.id.when, said.isEmpty() ? time : at > 0 && !said.endsWith("…") ? said + ", " + DateFormat.getTimeFormat(c).format(new Date(at)) : said);
    v.setOnClickPendingIntent(R.id.top, PendingIntent.getBroadcast(c, 0, new Intent(c, PrinterWidget.class).setAction(LOOK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    v.setOnClickPendingIntent(R.id.card, AlertService.look(c, "printers", 900000));
    v.removeAllViews(R.id.rows);
    List<JSONObject> all = new ArrayList<>();
    try { JSONArray now = new JSONArray(m.getString("now", "[]")); for (int i = 0; i < now.length(); i++) all.add(now.getJSONObject(i)); } catch (JSONException e) { /* shown as empty */ }
    v.setViewVisibility(R.id.empty, all.isEmpty() ? View.VISIBLE : View.GONE);
    v.setTextViewText(R.id.empty, Server.address(c) == null ? "Open Print Bench and connect it to your server." : "No printers yet.");
    all.sort((a, b) -> rank(a) - rank(b));
    int room = high > 0 ? Math.max(1, (high - 46) / 40) : 3;
    for (int i = 0; i < Math.min(all.size(), room); i++) v.addView(R.id.rows, row(c, all.get(i), m.getLong("nowAt", 0), old));
    return v;
  }
  private static int rank(JSONObject p) { return p.optBoolean("needs") ? 0 : p.has("percent") ? 1 : p.optString("state").equals("out") ? 3 : 2; }
  private static RemoteViews row(Context c, JSONObject p, long at, boolean old) {
    RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.widget_row); boolean on = p.has("percent"), needs = p.optBoolean("needs"); int left = p.optInt("left"), id = p.optInt("id");
    String state = p.optString("state"), word;
    if (needs) word = state.equals("paused") ? "Paused, needs you" : "Needs you";
    else if (on) word = p.optInt("percent") + "%" + (left <= 0 ? "" : old ? ", done about " + DateFormat.getTimeFormat(c).format(new Date(at + left * 60000L)) : ", " + length(left) + " left");
    else word = state.equals("offline") ? "Not connected" : state.equals("out") ? "Out of service" : state.equals("finished") || state.equals("done") ? "Done" : state.equals("idle") ? "Free" : state.isEmpty() ? "" : Character.toUpperCase(state.charAt(0)) + state.substring(1);
    r.setTextViewText(R.id.name, p.optString("name")); r.setTextViewText(R.id.state, word); r.setTextColor(R.id.state, needs ? WARN : on ? INK : DIM);
    r.setViewVisibility(R.id.bar, on ? View.VISIBLE : View.GONE); r.setProgressBar(R.id.bar, 100, Math.max(0, Math.min(100, p.optInt("percent"))), false);
    r.setOnClickPendingIntent(R.id.row, AlertService.look(c, "printer/" + id, 900000 + id));
    return r;
  }
  private static String length(int min) { return min < 60 ? min + " min" : min / 60 + " h" + (min % 60 > 0 && min < 600 ? " " + min % 60 + " min" : ""); }
}
