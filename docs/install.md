# Install and update

[Print Bench](../README.md) · **Install and update** · [Your printers](printers.md) · [On your phone](phone.md) · [Models, files and slicing](slicing.md) · [Queue, planning and people](queue.md) · [Filament and shopping](filament.md) · [Connections and settings](connections.md)

Put Print Bench on a home server or a Windows PC, keep it up to date, and get the apps.

- [Run it on a home server with Docker](#run-it-on-a-home-server-with-docker)
- [Run it on a Windows PC](#run-it-on-a-windows-pc)
- [The apps for Windows and Android](#the-apps-for-windows-and-android)

## Run it on a home server with Docker

You need Docker with the Compose plugin and git on a machine on the same network as the printers. Get the code onto it with git (or copy this folder, leaving out `node_modules` and `data`):

```
git clone https://github.com/Bourn3Dynsty/printbench.git print-bench
cd print-bench
```

Then run these in the folder:

```
docker compose up -d --build
docker compose logs
```

The log shows a **setup code**. Open `http://<your server's address>:8484`, enter the code and choose a password. From then on every device signs in with that password.

If the build or start fails, or a camera doesn't show, `docker compose logs` shows why.

- **Finding printers:** `compose.yaml` shares the server's network with the container, so printers are found by themselves. That works on a Linux server. With Docker Desktop, or if you don't want that, switch to the `ports` and `PRINT_BENCH_NETWORK` lines in `compose.yaml`. A Snapmaker is still found that way, but type Bambu printers in by hand.
- **Firewall:** if the page doesn't open from another device, allow TCP port 8484. For finding Bambu printers, allow UDP 1990 and 2021.
- **Your home network only:** the address is plain http, so the password isn't encrypted on its way to the server. Never forward the port through your router.
- **Away from home:** a VPN into your home network, such as the one in a UniFi gateway, is enough. Installing the phone app and its own alerts also need an encrypted address. See [Your phone](phone.md#your-phone-with-a-server).
- **Your data** is in the Docker volume named `data`. `docker compose down` keeps it, `docker compose down -v` deletes it. To copy it out: `docker compose cp print-bench:/data ./print-bench-data`.
- **Forgotten password:** run `docker compose exec print-bench node server.js --reset-password`, then read the new setup code in the log.
- **The inbox on a network share:** sliced files saved in the inbox folder are added by themselves. It is `inbox` next to `compose.yaml` unless you choose another folder, for example one inside a share your PC can already open: make the folder, then put `PRINT_BENCH_INBOX_DIR=/data/print-bench-inbox` in a file named `.env` next to `compose.yaml` and run `docker compose up -d`. The app runs as user 1000 inside the container, so that user needs to be able to write to the folder. From a PC, Print Bench Desktop's own folder does the same without any share.
- **Updating by hand:** run `git pull`, then `docker compose up -d --build` again. Your data stays in its volume.
- **Updating from the app:** run `sh tools/updater.sh install` once in this folder, as the user who runs `git pull` here. **Settings** then shows what is new, with an **Update now** button. The app itself gets no rights over the server or Docker: it only leaves a note, and the script, which your crontab runs every minute, does the rest. It builds the new version while the old one runs, keeps a copy of the database, and swaps. If the new version doesn't answer within about two minutes, the old version and its data come back. It follows the branch that is checked out, needs `git pull` to work without a password, and stops without changing anything if files here were changed by hand. `sh tools/updater.sh remove` takes it away again.
- **Bringing your data from the Windows PC:** stop the app on the PC and copy its `data` folder to the server as `print-bench-data` next to this folder. Before the first `docker compose up`, run `docker compose run --rm --no-deps -v ../print-bench-data:/from:ro print-bench sh -c "cp -r /from/. /data/"`. The data folder holds your printers' access codes, so copy it yourself (USB stick, scp) and never put it in git.

### Bring everything over from the Windows PC

1. On the PC, open **Settings**, **Move to a server** and choose **Download everything**. The file holds your printers with their access codes, so treat it like a password.
2. Close Print Bench on the PC, and turn off **Start Print Bench when I sign in to Windows** if it was on. Two copies would both control the printers.
3. On the server's page, open **Settings** and bring that file over. Print Bench restarts with your printers, files, spools and history. The server keeps its own password.

What the server had before is set aside in its data, not deleted.

## Run it on a Windows PC

Double-click `Start Print Bench.cmd`, then open http://localhost:8484. The first start takes a minute while it downloads what it needs, including the FFmpeg video tool (about 80 MB). Keep the window open. Prints carry on if you close it.

To look around without real printers, run `npm run demo` and open http://localhost:8485.

## The apps for Windows and Android

Your server hands out two apps that connect to it. Open **Settings**, **Apps for Windows and Android** and download the one you need. They show the same pages as the browser, so there is nothing new to learn, and sign in the same way.

### Windows

Open `Print-Bench.exe` and choose **Install**. It installs for you only, without an administrator, and can be removed in Windows' own list of apps. Windows may say it doesn't know the app, because it isn't signed with a paid certificate: choose **More info**, then **Run anyway**. Type your server's address or choose **Find it on my network**.

- Closing the window keeps it next to the clock, where it shows alerts as Windows notifications. Click one to open that printer. Right-click the icon to go to a page, send files, or quit.
- The taskbar button shows how far the print is.
- Right-click a model or sliced file in Explorer and choose **Send to**, **Print Bench**.
- **Settings**, **Your desktop**, **Connect this PC** runs the desktop helper inside the app (see [Your desktop](slicing.md#your-desktop-slice-there-print-from-the-server)), so no second window has to stay open. It still needs Node.js 22.13 or newer. If you use the separate helper already, close it first.

### Android

Open the same settings page on the phone, download the app, and allow your browser to install it when Android asks. It needs Android 10 or newer.

- **Alerts work over plain http too**, so at home, or over a VPN such as UniFi, you need no encrypted address for them. Turn them on under **Settings**, **Alerts on this device**. The app keeps its own connection to your server, without Google's servers in between, which is why Android shows a small "Listening for alerts" notice. You can turn off that notice in Android's settings.
- Allow it to **run in the background** when Settings offers it, or Android may hold alerts back while the phone sleeps.
- While a print runs, a problem alert has a **Pause the print** button.
- **A bar that follows each print:** with alerts on, every running print has a notification with its progress, the time left, when it is done and a pause button. It goes away when the print is over, or when the phone has lost the server for a few minutes. Swipe it away to hide it for that print, or turn off *Running prints* in Android's settings. It takes the place of the alerts at 25, 50 and 75%.
- Share a model, a sliced file or a MakerWorld link to Print Bench from any app.

Away from home the phone still has to reach your server, through Tailscale or your VPN.

**Updates:** when the server has a newer app than you, **Settings**, **This app** says so. Open the download to install it over the old one.

**Building them yourself:** `npm run apps`. What it needs is written at the top of `tools/apps.js`. The Android app is signed with a key that is not in this repository. Phones only accept an update signed with the same key, so keep a copy of it somewhere safe.

- **When the server goes down:** if it stops answering for about four minutes while something was printing, the app says so, and again when it is back. The phone only does this while it is still on the network where it last heard the server, so leaving home raises no alarm. It can't tell you about a power cut that also takes out your Wi-Fi, and Android may delay the check by several minutes while the phone sleeps. On Windows the app has to be running, next to the clock is enough.
- **Home screen widget (Android):** hold an empty spot on the home screen, choose Widgets, then Print Bench. It shows progress, time left and who needs you. With alerts on it follows along at once, otherwise it looks every half hour and when you tap its top line.

---

[Back to the front page](../README.md) · [Your printers](printers.md) →
