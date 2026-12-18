package app.printbench;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Listens for alerts again after the phone restarts or the app is updated. */
public class StartReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) {
    if (Intent.ACTION_BOOT_COMPLETED.equals(i.getAction()) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction())) AlertService.update(c);
  }
}
