# On your phone

[Print Bench](../README.md) · [Install and update](install.md) · [Your printers](printers.md) · **On your phone** · [Models, files and slicing](slicing.md) · [Queue, planning and people](queue.md) · [Filament and shopping](filament.md) · [Connections and settings](connections.md)

Reach it from anywhere, get alerts, and print the way Bambu Handy does.

![Five phone screens: all printers, one printer, starting a print, filament in the AMS, and the queue](pictures/phone.webp)

- [Your phone, with a server](#your-phone-with-a-server)
- [Use it from your phone, anywhere (Windows PC)](#use-it-from-your-phone-anywhere-windows-pc)
- [Print from your phone, like Bambu Handy](#print-from-your-phone-like-bambu-handy)
- [Text messages, and Discord, Slack, ntfy or another program](#text-messages-and-discord-slack-ntfy-or-another-program)

## Your phone, with a server

Print Bench installs on your phone like an app: cameras, controls, queue, filament and alerts, without Bambu Handy. Phones only allow that on an encrypted address, which [Tailscale](https://tailscale.com) gives you. It makes a private link between your own devices, so this also works away from home, and nothing is open to the internet.

On the server, in the Print Bench folder:

```
docker compose --profile phone up -d
docker compose logs phone
```

1. Open the sign-in link from the log and sign in to Tailscale, or make an account.
2. On the Tailscale website, under **DNS**, turn on **MagicDNS** and **HTTPS Certificates**. Then run `docker compose restart phone`.
3. Install Tailscale on your computer and your phone with the same account.
4. On your computer, open the https address of the machine named **print-bench** and sign in to Print Bench. **Settings** now shows a code to scan.
5. Scan it with your phone, sign in, and add it to your home screen. On an iPhone use Safari, **Share**, **Add to Home Screen**, and open it from there.
6. On the phone, open **Settings** and choose **Turn on alerts**.

This uses the network the same way as `network_mode: host`, so it needs a Linux server. If Tailscale is already on your server, you can run `tailscale serve --bg 8484` there instead. Leave Tailscale Funnel off, because that would make Print Bench public.

### With a UniFi VPN

If your UniFi gateway already has a VPN server, or you use Teleport, you don't need Tailscale to reach Print Bench. Turn the VPN on on your phone and open `http://<your server's address>:8484`, the same address as at home. Cameras, controls, queue, files and slicing all work. If the page doesn't open, check in UniFi that the VPN's network may reach the one the server is on.

Two things don't work over plain http in a phone's browser: installing the page as an app, and its own alerts. You have these choices:

- **Android:** use the Android app from your server (see [The apps for Windows and Android](install.md#the-apps-for-windows-and-android)). It needs no encrypted address.
- **Keep it simple:** put the page on your home screen as a bookmark, and get alerts through the ntfy app (see below).
- **Your own domain:** if you have a reverse proxy with a certificate, such as Caddy, Traefik or Nginx Proxy Manager, point a name at port 8484 and have it send `X-Forwarded-Proto`. Keep it reachable from home and the VPN only. The app and alerts then work over the UniFi VPN.
- **Tailscale** next to it, as above.

If the printers are on a separate network, such as one for smart home devices, the server has to be allowed to reach them, and printers are not found by themselves there: add them by address. Bambu printers use TCP ports 8883, 990, 322 and the ports the printer picks for file transfers. The U1 uses TCP port 7125.

### Alerts

For each device you choose what it tells you, from which printers:

- a print failed, paused, lost contact or has a problem
- a print finished, or drying is done
- the first layer is done
- progress at 25, 50 and 75%, without a sound
- a print started, maintenance is due, or someone asks for a print

Alerts about a problem, the first layer and a finished print bring a camera picture on Android and on computers. iPhones show the text only. Tap one to open that printer. While a print runs, Android and computers also show **Pause the print** on the alert. With **Quiet hours** on, only problems make a sound at night.

The picture is fetched from your server through an address nobody can guess, which stops working after a day.

**Without Tailscale**, use the ntfy app: under **Settings**, **Discord, Slack, ntfy and other programs**, choose **Add** and pick **ntfy**. Subscribe to the address it makes in the ntfy app on your phone. Printer and print names then go through the ntfy service, and anyone who knows the address can read them.

## Use it from your phone, anywhere (Windows PC)

With Docker, see [Your phone, with a server](#your-phone-with-a-server) instead.

Open **Settings** in Print Bench on your PC and follow the four steps:

1. Set a password.
2. Install [Tailscale](https://tailscale.com/download) on the PC and the phone, and sign in to both with the same account. It makes a private, encrypted link between your own devices.
3. Choose **Turn on**. If Windows refuses, the app shows a command to run as administrator.
4. Scan the code with your phone, sign in, and add the page to your home screen. On iPhone, open it from the home screen before turning on alerts.

The PC has to be on and awake. Set sleep to Never in Windows, and tick **Start Print Bench when I sign in to Windows**.

**How it is protected:** nothing is opened to the public internet or to your home network. Every phone needs the password, wrong guesses are locked out, and you can sign a lost phone out from Settings. Printer addresses and access codes can only be changed on the PC. Don't turn on Tailscale Funnel for it, because that would make it public.

With a Bambu printer, Print Bench downloads Bambu's public list of alert texts about once a week, so it can say what an alert code means. It asks for the whole list and sends nothing about your printers.

Alerts travel through Apple, Google, Mozilla or Microsoft's notification service, like every other app's. They are encrypted for your device.

**Mobile data:** watching one camera on a card uses roughly 2 MB a minute, and an enlarged one around 16 MB. Both are estimates from simulated video. Everything else uses about 1 MB an hour, and the app disconnects after half a minute in the background. Alerts still arrive.

## Print from your phone, like Bambu Handy

- **One tap:** every sliced file has a **Print** button. It picks the printer the file was sliced for (or asks, if you have several), then opens the print sheet: filament for each AMS slot, **bed leveling**, **timelapse** and **flow dynamics calibration** switches, and the live camera to check the bed.
- **Models:** slicing a model has *Print when it is sliced* switched on, so the print sheet opens as soon as the slicer is done.
- **The model brings its own settings:** a 3MF from MakerWorld, or a project saved in Bambu Studio or OrcaSlicer, is sliced the way its maker set it up: layer height, walls, infill, supports (also painted ones), brim, seam and everything else they changed. It is chosen at the top of **Quality** as *As it was made*, and the window lists what comes along. Change anything, or pick another quality to go back to your own. Temperatures come from your filament, the build plate is the one you choose, and on another kind of printer the speeds stay that printer's. *Slice for every printer* uses it too, and so does a recipe saved with it. STL files carry no settings.
- **Claude fixes models that won't slice:** when the slicer refuses a model, Claude reads why, changes settings (supports, walls, line widths, prime tower and the like) and slices it again, at most three times. You see what was wrong and what it changed before you print. It never shrinks a model or leaves out copies by itself: when only that helps, you get a button for it. Needs an Anthropic API key, costs a few cents each time, and can be turned off under Shop, Deals.
- **Step-by-step guides for errors:** press **How to fix it** beside a failed slice or a printer error. You get a detailed guide: what you need, small steps to tick off, how to tell each one worked and what to do if it didn't. For a model that is too big it works out the largest size that fits, and whether it fits on another side. The built-in guides work without AI. With an Anthropic API key, Claude can write one for that exact model or error.
- **Dismiss printer errors:** press **Dismiss** on an error or alert and it is gone from the app, the widget and the status lights. A print error is cleared on the printer too. If the printer raises it again later, you see it again, and dismissed alerts stay one tap away on the printer's page.
- **Find models like on MakerWorld:** under Files → Find models, categories (seasonal ones too) run along the top, above a wall of pictures that keeps going as you scroll. A model opens on a page of its own, with its pictures, description, and print profiles with rating, time, colors and which of your printers they fit. Choose a profile, then print it, queue it or save it. Printables and other sites are one tap away, and a link pasted into the search box opens too.
- **Comments, ratings and photos:** a model's page shows what people who printed it say, with their stars, photos, the print profile they used and the answers. *Only ratings* leaves the questions out.
- **Makers and collections:** tap the maker on a model's page to see their collections and everything they made, newest first. **Follow** them, and *Following* under Find models brings the newest models of all your makers together. This is kept in Print Bench, per person: it doesn't follow them on your MakerWorld account, and makers you follow there are not brought over.
- **Skip an object by tapping it:** while something prints, *Skip objects* shows the plate from above. Tap what went wrong, or tick it in the list. Works for files from Bambu Studio and OrcaSlicer that were started from Print Bench, and on the U1 for every file sliced with *Exclude objects* on.
- **Models picked for you:** Files → Find models starts with MakerWorld models that fit what you searched for, opened, saved and printed, and each one says why it is there. Add what you want to print in your own words, take out what doesn't interest you, and keep models under **Saved**. This is free and needs no AI: only the search words go to MakerWorld.
- **What should I print?** Under Files → Find models, Claude suggests ideas from the filament colors you have (switch colors off to leave them out), what you searched for and opened on MakerWorld and Printables, and what you printed, plus anything you type ("a gift", "for the garden"). Each idea comes with real models found on MakerWorld. Your search history stays in Print Bench, per person, and only goes to Anthropic when you press the button; *Forget my searches* clears it.
- **MakerWorld links people text you:** long-press the link in Messages, Share, Print Bench. The model opens with the profile from the link at the top. **Queue** adds it to the queue and **Print** prints it now; either one slices it on the way when the profile needs that (with a slicer on the server or a connected PC).
- **Email alerts:** Settings, alerts, *Email me*. Sent from your own mail account: for Gmail, Outlook, iCloud and Yahoo make an app password and use that. Choose finished prints, problems, maintenance, the evening summary and the rest. A test email goes out when you add it. The connection to the mail server is always encrypted.
- **On a phone, Start print shows the printer** with its camera, as Bambu Handy does.
- **Print from a link:** paste (or share from your phone) a link to a model or a file. MakerWorld and Printables models open in Print Bench. A direct file link (a .3mf, .stl, .step, .obj or G-code on GitHub, Dropbox, Google Drive or any site) is downloaded and goes straight to the print sheet, or the slicer for a model. Printables, Thingiverse, Thangs, Cults3D and MyMiniFactory make a person press their download button (bot checks), so for those Print Bench opens the page and you share or drop the file in afterwards. Files are only fetched from the internet, never from addresses on your own network, and at most 300 MB.
- **Printables search** next to MakerWorld under Find models.
- **Build plates from other makers (BIQU Cool Plate and others):** on the printer page, Maintenance → *Build plate* → *Other plates*. Print Bench switches the printer's plate-marker check off before each print it starts, and if the printer still stops for "marker not detected" or "plate is not the same as the G-code", it clears that and carries on (noted in the activity). "Build plate not placed properly" comes from the bed sensors and is never skipped.
- **Rename a printer:** the pencil next to its name on its page. The new name is used everywhere, in alerts and in Home Assistant.
- **Evening summary:** at 9 pm, what printed today, what failed and why, hours, filament and cost, what is next in the queue and what maintenance is due. Choose *Evening summary of the day* for the alerts you want.
- **Damp AMS warning:** when an AMS stays damp for half an hour with filament that takes up water in it (PETG, nylon, TPU, PC, PVA), you get one alert a day naming the slots and how long to dry each.
- **AI help with printer errors:** beside each printer alert (for example *AMS B slot 4 feed resistance is too high*), press *Ask the AI what to do*. Claude gets what Print Bench knows around it: the slot and the spool in it (brand, how full, tagged or a refill, when it was dried), the AMS humidity, the other slots, the maintenance you logged, how often this error came before and what was printing. It reads Bambu's wiki and forum for what fixed it for others. You get what the printer really measured, what to do right now and whether the print can be resumed, the likely causes for your printer, steps in order with how to tell each worked, how to keep it away, and the pages it read. Answers are kept for a month per error and printer model, so opening one again costs nothing; add what you tried and press *Ask again* for a fresh look. With *AI tips* on, a new error is looked at by itself and the first steps come as an alert (at most 10 a day). Needs the Anthropic API key under Shop → Deals; each answer costs a few cents.
- **Polymaker (or Bambu Lab) filament on Amazon:** open the product under Shop → Filament. Under *On Amazon*, press *Find it on Amazon*, copy the product's link (Share → Copy link works in the Amazon app too, a.co links included) and press *Paste its Amazon link*. It is saved with the right maker, color and size and goes on the list from Amazon. From then on that product shows *Add from Amazon*, *Buy again* on a spool of it goes to Amazon, and *Order everything* puts it in your Amazon cart with the rest.
- **Share to Print Bench (Android):** add Print Bench to the home screen, then use the phone's Share button on a 3MF, G-code or STL file (Files app, Downloads, a chat) or on a MakerWorld model (MakerWorld app or browser) and choose Print Bench. A sliced file opens the print sheet, a model opens the slicer with *Print when it is sliced* on, and a MakerWorld link opens its print profiles. iPhones don't let web apps receive shares yet: use Add files there.
- **Import on a phone** goes on to the print sheet (or the slicer for a model) by itself.
- **Print again** in History opens the print sheet for the same plate; **Queue again** puts it in the queue. Prints started from the slicer or the printer are matched to a file of the same name.
- **MakerWorld print profiles:** in Files, Find models, open a model and press **Print** next to a print profile made for your printer. Print Bench fetches it with your Bambu Lab sign-in (Settings, Bambu Lab account), the way Bambu Handy does, saves it under Files in the folder MakerWorld, and opens the print sheet. A profile that is not sliced yet goes through the slicer first. **Save** only puts it in Files (choose another folder above the list), **Save all** fetches every profile one after the other, and a profile already in Files shows *In Files* and is never fetched twice; a model then has **Open in slicer**. **Recent from MakerWorld** at the top of Find models lists the last ten, with links to Files, your slicer and the model's page. A link with `#profileId-…` puts that profile at the top. Print Bench first asks for the file the way Bambu Handy does, and falls back to the older download address. If Bambu Lab asks to check that you are not a robot, which only a browser can answer, download the file on MakerWorld meanwhile; it usually clears within a few hours. The sign-in lasts about 90 days; when it runs out, the model's page says so and offers to sign in again. Your password goes to Bambu Lab once and is never kept; only the sign-in Bambu Lab returns is kept, in the data folder.

## Text messages, and Discord, Slack, ntfy or another program

**Texts:** under **Settings**, choose **Text my phone**. Texts go through Twilio, from a number you rent there (about a dollar a month, plus about a cent a text in the US; US numbers need Twilio's texting registration first). Copy the Account SID and Auth Token from the Twilio console, give your Twilio number and your mobile with the country code, and pick what to be told: a print finished or failed, a printer reported an error, a print started, layer and progress points, maintenance, requests, AI advice after a failed print, and the daily filament prices. It works for every printer, Bambu Lab and Snapmaker alike. The token stays on the server. Use **Test** to send one text.

**Telegram:** make a bot with @BotFather, press Start in it, and paste its token under **Settings**. Print Bench finds your chat by itself.

**When and for which printers:** **Change** next to a service picks its kinds of message, its printers, and quiet hours in which only problems are sent.

**Other programs:** under **Settings**, add a webhook address to get a message when a print finishes, something goes wrong or maintenance is due. Printer and print names are sent to that service. This has only been tested against a stand-in, so use **Test** after adding one.

---

← [Your printers](printers.md) · [Back to the front page](../README.md) · [Models, files and slicing](slicing.md) →
