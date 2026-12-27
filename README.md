# Print Bench

One app for a Snapmaker U1 and every Bambu Lab printer (A1 mini, A1, A2L, P1P, P1S, P2S, P3C, X1, X1C, X1E, X2D, H2S, H2D, H2D Pro, H2C and H3C), in your browser and on your phone. It runs on a home server with Docker or on a Windows PC, talks to the printers over your home network, and has no Print Bench account or monthly fee.

![The Printers page: four printers side by side, each with its live camera, progress, temperatures and controls](docs/pictures/printers.webp)

*Every picture here is the real app with pretend printers: the camera views are drawn and the numbers are made up. `npm run demo` starts a similar demo on your own computer.*

The setup it is made for: **the server** runs Print Bench day and night and looks after the printers, **your desktop** does the slicing, and **your phone** shows the cameras and tells you when something happens.

**Only partly tested on real printers.** Status, filament, hotends, cameras and saving a small test file were checked on a real H2C or H3C, and a phone alert was sent through a real push service. Starting prints, controls, drying and firmware updates have only been tested against simulated printers, and so has everything on the other models. The numbers those use come from Bambu Studio's own files and Bambu's firmware pages. Follow "First print" below and stay next to the printer.

## See it work

### Slice a model with the settings it was made with

Open a 3MF, and its layer height, walls, infill, supports and brim come along. Slice it, then look at the result, all in the browser.

![Opening a planter, seeing the settings that came with it, slicing it and getting the result in 3D](docs/pictures/slice.gif)

### Look through every layer

Drag through the finished print in 3D, in the colors it will have, before you spend filament on it.

![Dragging through the layers of a sliced planter in 3D](docs/pictures/layers.gif)

### Print from your phone

<table>
<tr>
<td width="300"><img src="docs/pictures/phone.gif" width="280" alt="On a phone: tap Print, choose the printer, check the filament and the bed on camera, and start"></td>
<td>

Tap **Print**, pick the printer, and check the filament for each slot. The live camera shows the bed before you start.

- **Matches filament by itself:** the best slot for each color is already chosen.
- **Tells you what it knows:** how often prints like this come out well, and what is due for maintenance.
- **Follows along:** after starting, you land on the printer with its camera.

</td>
</tr>
</table>

![Five phone screens: all printers, one printer, starting a print, filament in the AMS, and the queue](docs/pictures/phone.webp)

### All cameras on one page

![Live camera views of several printers at once](docs/pictures/cams.gif)

### And the rest of the workshop

| | |
|---|---|
| **Files**, sorted in folders, one tap from printing<br>![Files with pictures and Print buttons](docs/pictures/files.webp) | **Arrange** the plate yourself<br>![Plate editor with a planter and its saucer](docs/pictures/arrange.webp) |
| **Queue**, with requests from friends and family<br>![Queue with requests to approve](docs/pictures/queue.webp) | **My day** plans prints around when you are home<br>![A day plan for five printers](docs/pictures/day.webp) |
| **Filament:** what is left, what it cost, how long it lasts<br>![Filament shelf with spools and amounts](docs/pictures/filament.webp) | **Shop:** one list, sorted by store<br>![Shopping list for Polymaker, Bambu Lab and Amazon](docs/pictures/shop.webp) |
| **Statistics:** time, success, filament and cost<br>![Statistics with a chart by day](docs/pictures/stats.webp) | **Overview:** what needs you now<br>![Overview with to-do list and printers](docs/pictures/home.webp) |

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

## Smart plugs, metrics and other helpers

- **Smart plugs:** on a printer's page, Maintenance, **Smart plug**. Tasmota and Shelly plugs on your home network (no cloud). The Power panel turns the printer on or off and shows what it draws. It can turn the printer off a set time after a print, only once the nozzle and bed are below 45 °C, and never while it prints. An offline printer with a plug gets a power button on its card.
- **Maintenance** can be due after a number of prints or kilograms of filament, as well as print hours and days.
- **Browser tab:** shows the progress and time left of what is printing.
- **Queue:** **Copy** in a queued print's Edit window adds the same print again.
- **Camera light:** Settings, *Turn the chamber light on while a camera is open*.
- **Home Assistant:** Settings, Home Assistant, Connect. Give the MQTT broker (such as the Mosquitto add-on). Each printer shows up by itself with its state, progress, time left, temperatures and power, plus a switch for the chamber light and the smart plug.
- **WLED status light:** on a printer's page, Maintenance, **Status light**. Blue fills up with the progress while it prints, yellow when paused, green when done, red when it needs you.
- **Energy:** with a smart plug, each print's electricity is measured and used for its cost, and Statistics shows the kWh.
- **Alerts** about a print say who sent it; queue cards show the filament types.
- **Order on Amazon in one step:** on a spool's menu (Filament) or next to a filament that is running low (Shop, Worth ordering), **Order on Amazon** puts the Amazon product you saved for it straight into your Amazon cart, or searches Amazon for that brand, material and color when none is saved yet.
- **Ordering:** Shop, Order everything. Polymaker, MarsWork and Snapmaker items each go into a filled cart on their own site, Amazon items into one Amazon cart (sign in to Amazon in that browser first), and Bambu Lab items go into your own Bambu cart with a bookmark button you set up once (see *Order everything* below). A pasted Amazon share link (amzn.to, a.co) or a Polymaker page with a colour chosen joins the right cart by itself. Nothing is bought until you check out on the shop's site.
- **More alerts:** Pushover (with a sound) and Gotify, next to texts, Discord, Slack and ntfy.
- **Statistics:** success by material and by the time of day a print started.
- **Prometheus:** `/metrics` gives temperatures, progress, plug power and print totals. Signed-in browsers can open it; for a scraper, put `PRINT_BENCH_METRICS_TOKEN=<a long random word>` in `.env` next to `compose.yaml` and have it send `Authorization: Bearer <that word>`.

## Filament, nozzles, power and quotes

- **Scan a closed box:** Filament, **Scan**. In the Android app, and in a browser with an https address, the camera opens and takes the barcode by itself: just point it at the box. Elsewhere, photograph it. You can also type the number or use a USB scanner. About 2,200 codes from Bambu Lab, Polymaker and MarsWork are known, also Polymaker's article numbers such as PA02054. A Polymaker box that is newer than the list is looked up in their shop. So the name, color, weight and temperatures are filled in. MarsWork publishes no barcodes, and some others are missing too: with an Anthropic API key, **Photograph the label** lets Claude read it (about a cent), and without one you pick it from the brand list once. After that the same barcode is known on every phone. **Still sealed** keeps a spool from counting as damp until a printer has it or you choose **I opened it**. **Add and scan the next** is for a whole delivery.
- **NFC stickers** (NTAG213 or similar) on spools and printer slots: tap the spool, then the slot, and Print Bench knows what is loaded. This works in the Android app, and in Chrome on Android over https. iPhones don't let a page read stickers. Put the first one on from a spool's menu, or tap a new sticker and say what it is on. The app only reads stickers while it is open, and tap to pay doesn't work during that time.
- **Nozzle wear:** Maintenance shows the kilograms and hours of every nozzle. Filament with carbon or glass fiber, glow or sparkle counts many times over, most of all on brass. Say what each nozzle is made of (Bambu printers often report it), and press **Replaced** for a new one. Before such a filament goes through a nozzle that isn't hardened, or that Print Bench knows nothing about, it asks first. The lifetimes are rough starting points and can be changed for each nozzle. The hotends in the rack of an H2C or H3C are counted together.
- **Cheap power:** Settings, **Cheap power**. Set the hours, and *When power is cheap* appears when you start a print or the next prints. The usual rules for planned prints apply: you confirm the bed is empty, and nothing starts if the printer was used or its filament changed in the meantime. With a price for those hours, the cost of a print counts it.
- **Clean up files:** Files, **Clean up** lists exact copies, probable older versions, and what was neither added nor printed in half a year. Only exact copies are ticked beforehand. Nothing is deleted until you press Delete.
- **Runs out soon:** the Filament page says how many days each filament lasts, from the last 30 days and the queue, with buttons to watch for a deal or buy it again. There is one alert when about 10 days are left.
- **Failure patterns:** Statistics names the printer, filament, profile or model that fails clearly more often than the rest, and what to try. It stays silent when the difference could be chance. Profiles are only known for prints that ended after this version was installed.
- **Quotes:** on a project's page, **Make a quote**. It starts with the project's price shared over its parts. Print it (or save it as a PDF from the print window), save it as a file, or copy it as text.

## Plan the day, ask, and check before you print

- **My day:** Queue, **My day**. Say when you are home and when you sleep, for today or for every working day (**All your hours**). It lays out what to take off and start on every printer, at moments when someone is there: short prints while you are home, long ones for the night. It counts what is loaded, cheap power and deadlines, and names what would be late or can't be planned. It is a plan: nothing starts from it until you press **Start** or **Set it** and confirm the bed. With the reminder on, you get one alert half an hour before you leave or go to sleep, if there is something to start.
- **Ask your workshop:** on the overview, or from the search (Ctrl+K). "Can I finish 12 brackets in black PETG by Friday?", "How much PETG do I have?", "When is everything done?", "What should I start next?", "What do 8 brackets cost?". The answers come from your files, queue, spools and hours. A question it can't read goes to Claude if you set a key for that; the sums are still done by Print Bench.
- **Check this first:** the window that starts a print shows how often prints like it come out well on that printer, and warns about what went wrong before, a worn nozzle, damp filament or maintenance that is due, with what to do about it. Little history counts for little.
- **Best printer for this:** in a file's menu. Time, cost, chance and waiting time side by side. A sliced file only runs on the model it was sliced for. To compare different models, slice the same thing for each and keep the name the same (`Bracket.gcode.3mf`, `Bracket v2.gcode.3mf` or `Bracket H2C.gcode.3mf`).
- **Use up leftovers:** the Filament page matches spools with 250 g or less to files that fit, and finds the mix that uses the most of the spool. Only prints with one filament are counted.
- **Part passport:** in History, open a print and choose **Label for the part**. The printed code opens the part's page: photo, printer, filament, settings and **Print again**. It keeps working after the file or the spool is deleted. Make labels at the address your phone uses, because the code contains that address. Opening one asks for the usual sign-in.

## Design, tune, rescue and sell

- **Slice for every printer:** the printer button on a model's card slices it once for each kind of printer you have, with the filament that is loaded there. Switch it on for every new model under Settings, **Slice for every printer**. Best printer and the day plan can then use all of them.
- **Make a part:** under Files, Models. Start from a hook, an open box, a spacer, a bracket, a cable clip or a bit holder, or describe what you need ("A wall hook for a 32 mm pipe with two screw holes"). Change the sizes with the sliders, save it as a model and slice it. **Change sizes** on its card opens it again. Describing needs an Anthropic API key and costs a few cents. The holes are cut by the slicer, so use Snapmaker Orca, Bambu Studio or OrcaSlicer. Don't use these parts where someone could get hurt if they break.
- **Filament that tunes itself:** on the Filament page, **Test a filament** slices a small temperature, flow, pressure advance (U1 only) or size test. Say which step came out best, or let Claude look at a photo. Slices for that filament on that printer use the result from then on. The size test needs calipers: it corrects shrinking, walls and holes. When your desktop does the slicing, Print Bench Desktop has to be 0.47.0 or newer.
- **First-layer check:** under Settings, **Camera checks**, mark the corners of each bed on its camera picture (not on an A1, A1 mini or A2L, whose bed moves while it prints). After the first layer, Print Bench compares the picture with the file and tells you, pauses, or leaves out the object that is missing. It can't judge filament in the color of the plate; then it says so, or asks Claude if you allow that.
- **Prints that rescue themselves:** with failure detection on, only the object that failed is left out. The rest finishes, and the missing piece goes back into the queue by itself. The printer has to support leaving out objects, and the file needs them labeled by the slicer.
- **Shop orders:** under Projects, **Shop orders**. Connect a Shopify shop with an access token that can only read orders, or bring in the "Order Items" list that Etsy lets you download. Link each product to a file once. Orders then fill the queue with their due dates, show when they are ready to pack, print labels, and show what is left after fees, shipping, filament and power. Names and addresses are not kept.
- **Clearing the bed by itself:** for printers with a plate changer or an ejector, under Settings. You paste the command that comes with the device. After a print that finished well, Print Bench waits for the bed to cool, clears it, compares the camera picture with your picture of the empty bed, and only then starts the next print. Any doubt stops it. **Never switch this on without such a device**: the nozzle would hit the finished print.

## Know what works, update, waste less, learn

- **Guided check for each printer:** on a printer's page choose **Guided check**, or **Check what works** under Settings. It tries the connection, the filament slots, the light and the camera, then sends, starts, pauses, resumes and stops a small test print, and leaves out one of its two objects. It believes the printer, not the command. What doesn't work is hidden or worked around on that printer until a new check says otherwise: a printer that won't start from here only gets its files sent, and a failed object pauses the print if leaving it out doesn't work. After a firmware update it asks you to check again.
- **Update from the app:** see [Updating](#run-it-on-a-home-server-with-docker) below.
- **Less color waste:** **Best printer for this** shows for a print with several colors how much filament each printer would throw away while rinsing its nozzle. The order of the colors comes from the sliced file, so it is close, but the slicer decides in the end which color goes to which nozzle, and the tower is not counted. On the Queue page, **Group by color** puts prints that share a spool next to each other when that saves changes. Prints with a date stay first.
- **Dry filament before it's needed:** on the Filament page. Print Bench adds up how long each spool has been in the air, counts the humidity of its AMS, and counts a place called "Dry box" or "Sealed bag" as dry. Before a print with a start time, or one in the day plan, it tells you what to dry and from when. With an AMS 2 Pro, an AMS HT or the one in the H3C it can also start by itself, only if you switch that on, only while the printer is free, and only at a temperature that everything loaded there stands.
- **Learn from failures:** on the Statistics page. When the same model fails twice in a row, or a filament keeps failing on a printer, it suggests one change: a brim, supports, a warmer bed, a slower first layer and so on, by the reason you gave. **Slice and queue** prints it again with only that changed. If it comes out well the change is used from then on for that model or filament on that printer, and it is dropped if it fails again. A single good print is a good sign, not proof.

## Run it on a home server with Docker

You need Docker with the Compose plugin and git on a machine on the same network as the printers. Get the code onto it with git (or copy this folder, leaving out `node_modules` and `data`):

```
git clone <your repository address> print-bench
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
- **Away from home:** a VPN into your home network, such as the one in a UniFi gateway, is enough. Installing the phone app and its own alerts also need an encrypted address. See "Your phone" below.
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

## The apps for Windows and Android

Your server hands out two apps that connect to it. Open **Settings**, **Apps for Windows and Android** and download the one you need. They show the same pages as the browser, so there is nothing new to learn, and sign in the same way.

### Windows

Open `Print-Bench.exe` and choose **Install**. It installs for you only, without an administrator, and can be removed in Windows' own list of apps. Windows may say it doesn't know the app, because it isn't signed with a paid certificate: choose **More info**, then **Run anyway**. Type your server's address or choose **Find it on my network**.

- Closing the window keeps it next to the clock, where it shows alerts as Windows notifications. Click one to open that printer. Right-click the icon to go to a page, send files, or quit.
- The taskbar button shows how far the print is.
- Right-click a model or sliced file in Explorer and choose **Send to**, **Print Bench**.
- **Settings**, **Your desktop**, **Connect this PC** runs the desktop helper inside the app (see "Your desktop" below), so no second window has to stay open. It still needs Node.js 22.13 or newer. If you use the separate helper already, close it first.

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

## Your desktop: slice there, print from the server

On your desktop, open the server's page, then **Settings**, **Your desktop**, **Connect a desktop**. You get a zip file. Unzip it somewhere it can stay and double-click `Print Bench Desktop.cmd`. It needs [Node.js](https://nodejs.org) 22.13 or newer on that PC. Leave the window open, or turn on starting with Windows from the same card.

While it runs:

- **Open in slicer** on the server's page opens the model in the Bambu Studio, OrcaSlicer, Snapmaker Orca, PrusaSlicer or Cura on your desktop.
- **Alerts on your PC:** a Windows notification (or macOS, or Linux with notify-send) when a print finishes or fails, a print looks like it failed, or a request or maintenance needs you. Turn it off under **Settings**, **Your desktop**, **Show alerts on this PC**.
- **A copy of the data on your PC:** every few hours it fetches the server's newest daily backup into the `Backups` folder inside its folder (the last 14 are kept), so a dead server disk doesn't take your printers, history and spools with it. It holds your printers' access codes, so keep that folder private. To use one: stop Print Bench on the server, copy the file over `printbench.db` in its data (with Docker: `docker compose cp printbench-2026-12-16.db print-bench:/data/printbench.db`), and start it again.
- Anything you save or export into the **Print Bench** folder in your user folder is sent to the server. This is the easy way for **Bambu Studio**: use its export of the sliced plate file and save it there. A file that was sent moves to `Sent` inside that folder.
- With **Add models from my Desktop by itself** on, models and sliced files you put on your Windows Desktop, or in a folder on it, are added by themselves. **Watch another folder** opens a window on that PC to choose more folders, up to 10. Only new and re-saved files come in unless you choose **Also add what is there already**. A file you save again is added as a new entry, and your originals are never moved or changed.
- With **Add my downloads by itself** on, models you download from MakerWorld, Printables and other sites appear under **Files**.

OrcaSlicer, PrusaSlicer and Cura can also send straight to the server. See "Send prints from your slicer".

It also does the slicing when you press **Slice** on a model in Print Bench, as long as that PC is on. See "Slice from the app".

The desktop calls the server, so nothing has to be opened in its firewall. The zip holds a key that can only do the things above. Remove a desktop under **Settings** and its key stops working. If the server is off, files wait and are sent later.

This was tested with the server and the desktop program as two separate programs on one Windows PC, with a stand-in for the slicer.

## Slice from the app

For small things you don't want to walk to your PC for. Under **Files**, **Models**, press **Slice**, pick the printer, the quality, the spool, supports, infill, copies and size, and print the result. It works from the phone too.

The slicing is done by Bambu Studio for the Bambu printers and Snapmaker Orca for the U1, without opening their windows and with the settings they come with. They can run in three places:

- **On your main PC**, through Print Bench Desktop. Nothing to set up, but that PC has to be on. If you connected it before, download the helper again from **Settings**, **Your desktop**.
- **On the server**, so your PC can stay off:
  ```
  docker compose --profile slicer up -d --build
  ```
  Use that same command to update from then on. Slicing runs on the processor, so a graphics card in the server doesn't speed it up. Without a slicer on the server or a connected PC, sliced files (like a Benchy from MakerWorld) still print, but models (STL, OBJ, a 3MF without G-code) can't be sliced.
  This downloads both slicers from their makers the first time (about 330 MB) and checks that they are the expected files. It needs an Intel or AMD server with a few GB of memory to spare. **This container has not been tried:** there was no Docker where it was written.
- **On the PC that runs Print Bench**, if you don't use a server.

STL, OBJ and 3MF models work. A 3MF keeps its parts and painted colors, and you pick a spool for each color. Its own print settings are replaced, and scripts or G-code in it are left out. STEP files, your own slicer profiles and anything that needs a closer look still go through the slicer on your PC.

Slicing was tried with both real slicers for all four printers, with single models and with real multi-color 3MF files. **No print made this way has been printed yet.** Look at the layers and stay for the first one.

### Your own profiles and recipes

**Profiles:** under **Settings**, **Slicer profiles and recipes**, bring in the quality and filament profiles you made in Bambu Studio or Orca (a `.json`, `.orca_filament`, `.bbscfg`, `.bbsflmt` or `.zip` export). They are then offered in the slicing window under **Yours**, for printers they suit. Only settings come in: G-code lines, programs and addresses inside a profile are dropped. When the desktop does the slicing, update its Print Bench program first.

**Recipes:** choose everything in the slicing window once and press **Save as recipe**. From then on one press on a model slices it that way and puts it in that printer's queue, in the shared queue, or only in Files.

**Projects with several plates:** the slicing window shows every plate with its picture, name and number of parts. Tap one, or several, or **All or one**. Each plate is sliced by itself into a file with the plate's number in its name, and **Add all to the queue** queues them together. Only the chosen plate is handed to the slicer, so the other plates and the size of the bed they were made for don't matter. What you switched off in the slicer stays out. Tried with both real slicers on projects of 11, 13 and 16 plates.

Large models work too: a painted bust can be hundreds of megabytes once unpacked. Up to 4 million triangles can be shown and arranged; larger ones can still be sliced.

### See the model in 3D

The slicing window shows the model on the plate of the printer you picked, in the colors of the spools you picked, and follows the size and the number of copies. It says how large the model is, and when it is larger than the plate or the copies don't all fit. The slicer decides where each copy ends up. Drag to turn it, scroll or pinch to zoom, right-drag to move it.

Under **Files**, **Models**, press a model's picture to see it large, try the colors you have loaded on it, and go on to **Arrange** or **Slice**. Models without a picture, such as STL files, get one drawn the first time someone who may add models opens the page. STEP files can't be shown.

A 3MF shows its painted colors. A triangle painted in several colors gets the one that covers most of it, so fine painting looks a little coarser here than in the slicer. The slicer itself gets the file as it is.

### Arrange the plate yourself

Under **Files**, **Models**, press **Arrange** on an STL, OBJ or 3MF model. It opens the build plate of one of your printers in 3D, at the size that printer's slicer settings give.

- **Move** a part by dragging it. Drag the plate to look around. With a mouse, right-drag to pan and scroll to zoom. On a phone or tablet, pinch to zoom. **Top** and **3D** switch the view.
- **Tap a part** to choose it. Then you can type where it goes, turn it (by any angle, or ±15° and ±90°), **Put a face down** (then tap the face that should lie on the plate), size it, and add or remove copies of it. **Arrange** lays every part out in rows in the middle of the plate. With a keyboard, the arrow keys move the chosen part (Shift for 10 mm), R turns it and Delete removes it.
- A part that sticks out over the edge or is too tall turns red, and so do parts that may touch. The bar at the bottom says which. You can't slice until every part is on the plate.
- **Slice** slices exactly that layout: the slicer neither moves nor turns anything. A 3MF keeps its painted colors and the filament each part was given, copies included. Only the plate you are looking at is sliced. Your layout is remembered for each model, on that device.

Slicing a layout on your desktop needs the newest Print Bench Desktop there (**Settings**, **Your desktop** says when there is one). An older one slices but lays the parts out itself. This was tried with the real Bambu Studio and Snapmaker Orca on a Windows PC: every part ended up exactly where it was put, including copies and turned parts.

## Your phone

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

- **Android:** use the Android app from your server (see "The apps for Windows and Android"). It needs no encrypted address.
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

## Run it on a Windows PC

Double-click `Start Print Bench.cmd`, then open http://localhost:8484. The first start takes a minute while it downloads what it needs, including the FFmpeg video tool (about 80 MB). Keep the window open. Prints carry on if you close it.

To look around without real printers, run `npm run demo` and open http://localhost:8485.

## Set up the printers

**Bambu Lab, every model**

1. On the printer's screen, open the network settings and turn on **LAN Only** mode, then **Developer Mode**. This disconnects the printer from Bambu's cloud, so Bambu Handy stops working for it. You can turn it back off later.
2. Turn on LAN live view for the camera, if the printer has that setting.
3. Put in a memory card (A1, P1 and X1 series, A2L) or USB stick (P2S, P3C, X2D and H series). Files are stored there.
4. Choose **Add printer** in Print Bench. It looks for printers on your network and fills in the address and serial number.
5. Pick the model if it asks (the exact name matters: an A1 and an A1 mini are not the same), and enter the access code from the printer's screen.

**Snapmaker U1:** choose **Add printer**, then **Add** next to it.

If Windows asks about the network, allow Node.js on private networks. If a printer isn't found, choose **Enter it myself** and type in what its screen shows.

After you add a printer, Print Bench checks the address, sign-in, model, control, storage and camera, and says what to fix. To run it again, choose **Check** next to the printer under **Settings**. If something looks wrong, **Save a report of what this printer says** in that window saves what the printer sent, without serial numbers, addresses or file names. It never starts a print. On a Bambu printer it saves a tiny test file and removes it again.

Give each printer a fixed address in your router (often called a DHCP reservation), or it may change after a restart. If it does change, **Add printer** finds it again and offers **Use new address**.

## Use it from your phone, anywhere (Windows PC)

With Docker, see "Your phone" above instead.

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

## See and control every printer

**Printers** shows all of them as cards or as a list. The boxes at the top count them, and a click shows only those: idle and ready, ongoing, needs you, or offline. The first box is the next print to finish.

The menu on the left shrinks to pictures with the button next to the search box, or the **[** key. The moon at the top right switches between light and dark. Each device remembers its own choice.

- Each printer shows its state, since when, and what it is doing right now, such as "Leveling the bed", "Changing filament" or "Paused: Filament ran out". These come from the printer's own codes. A code the app doesn't know is left out, so you may sometimes see only the general state.
- **Busy** also means loading filament, calibrating or updating. The app won't start, home or heat a printer while it reports that.
- In the list, tick printers to pause, resume, stop, heat, home, or change the speed or lights on just those. **All printers** does the same for all of them.
- Homing a group asks you to tick each printer whose bed is empty. Nothing is ticked for you.
- Speed is Quiet, Normal or Fast, which each printer gets as its own nearest setting.
- **Tags** sort printers by room, nozzle or anything else. Set them on a printer's page under **Maintenance**, then filter the **Printers** page by tag.
- The quick buttons for heating up (PLA, PETG and so on) are yours to change under **Settings**, **Heat presets**.

### One printer

Click a name, or the sliders button on its card, to open that printer's page. From there you can:

- watch the camera, and pause, resume or stop a print or skip an object
- set nozzle, bed, fans, light and speed, or preheat for PLA, PETG or ABS
- home it, move the head and bed, pick a head (U1), and push out or pull back filament
- load and unload filament, and tell the printer what is in each slot
- dry filament in an AMS that can heat, and stop it again
- change the printer's own settings, such as failed print detection, first layer check and filament backup. Only the ones your printer reports are shown.
- calibrate it (A1, A1 mini, P1 and X1 series) and clear an error
- see its door, Wi-Fi, firmware, the last hour of temperatures, and an activity log of its state changes

The row at the top jumps to another printer. Panels can be folded away, and each device remembers that.

Moving, loading and calibrating only work while nothing is printing. Drying only offers temperatures that every filament loaded there can take, and says why when the AMS can't dry right now. Pull the filament ends out of the inlets first. **Drying has not been tried on a real printer yet**, so check the printer's screen the first time. Homing and calibrating ask you to confirm that the bed is empty. Look at the camera first: the app can't see what is on the bed.

## Send prints from your slicer

Under **Settings**, choose **Add a slicer**. You get an address and a key to paste into the slicer, with steps for each one. The key is shown once. Slicer keys can send files and nothing else.

| Slicer | How |
| --- | --- |
| OrcaSlicer | Host type Octo/Klipper. For Bambu printers, also turn on "Use 3rd-party print host" and "Use 3MF instead of G-code". |
| PrusaSlicer, SuperSlicer | Host type OctoPrint. Turn off "Binary G-code". |
| Cura | With the "OctoPrint Connection" add-on |
| Bambu Studio | It can't send to other programs. With a connected desktop, export the sliced file into its **Print Bench** folder. Otherwise use the watched folder, or drop it on **Files**. |
| Anything else | OctoPrint or Moonraker sending if it has it, otherwise the watched folder |

**Print** in the slicer means "add to the queue" here. It never starts a printer. You choose per key whether prints join the queue for any printer or the queue of one printer.

**The file still has to be sliced for your printer.** Bambu printers need `.gcode.3mf` and the U1 needs `.gcode`. Print Bench refuses files that name another printer, and asks when a file doesn't say.

**Not yet tried with the real slicers.** The connection was written from the source code of OrcaSlicer, PrusaSlicer and the Cura add-on, and tested with imitated uploads.

### Bring files in from your computer

- **Drop** files, whole folders or ZIP files on any page, or press **Import** under **Files** (or the U key) to choose them. You can also copy files in File Explorer and press Ctrl+V on a page, or paste a link.
- A list in the corner shows how far each file is, while you go on working. One file that fails doesn't stop the others, and **Try again** sends it once more.
- A dropped folder or ZIP file becomes a folder in Print Bench, unless you are in a folder or type one. Models and sliced files in it come in, everything else is left out. A ZIP can hold up to 300 of them.
- A file you already have is not added twice. Each file can be up to 2 GB.
- One file dropped on a printer's card goes on to printing there.
- To have new models arrive by themselves, connect your PC under **Settings**, **Your desktop**: it can watch your Downloads, your Windows desktop or any folder.

### The watched folder

Sliced files and models saved there are moved to **Files**. A folder inside it becomes a folder in the app. Settings shows where it is. With Docker, it is the `inbox` folder next to `compose.yaml`. Share that folder on your network to save into it from your PC. If Settings says the folder can't be used, run `sudo chown 1000 inbox` on the server.

### Models

**Files**, **Find models** shows MakerWorld inside the app: search, look at the pictures and print profiles, then open the model there to download it, because MakerWorld only gives files to people who are signed in. This uses the same pages your browser does, not an official connection, so it can stop working when MakerWorld changes. **Other sites** searches Snapmaker Space, Printables, Thangs and Thingiverse in your browser. With **Add my downloads by itself** on, models you download on the PC that runs Print Bench are copied in on their own, also out of zip files. Turn on **Move them out of Downloads** and each file, once added, moves to `Print Bench\From Downloads` in your user folder, so Downloads stays tidy (nothing is deleted). Files from before you turned it on are left out until you press **Also add the models already in Downloads**. With Docker, this works for the downloads of a connected desktop (Print Bench Desktop; download it again from Settings to get moving).

Add `.stl`, `.3mf`, `.step` or `.obj` files under **Files**, **Models**. On the Windows PC that runs Print Bench, or with a connected desktop, **Open in slicer** starts Bambu Studio, OrcaSlicer, Snapmaker Orca, PrusaSlicer or Cura with a copy of the model, whichever are installed. It remembers your choice, and the arrow next to it picks another. Without either, it hands the model to OrcaSlicer, Cura or (3MF only) Bambu Studio there, through a link that works for ten minutes.

### Dashboards

**Add a dashboard** makes a key that can only read. Send it as the `X-Api-Key` header to `/api/status` to get each printer's state, progress, time left and temperatures as JSON, for example for Home Assistant.

## People

Under **Settings**, **People**, give others their own name and password. Someone who may **use the printers** can do everything except change Settings. Someone who may **add files and ask for prints** can't control or start anything. Someone who may **only look** can't change anything. The owner signs in with the name left empty. History shows who started a print, and Statistics adds it up by person.

**Two-step sign-in:** under **Settings**, the owner and each person can have sign-in also ask for six numbers from an authenticator app. You get 8 backup codes, each good for one sign-in. Lost the phone and the codes? Resetting the password on the server turns it off too.

**Requests:** when someone asks for a print, it shows up at the top of **Queue** and on the **Overview**. Approve it and it joins the queue, or decline it with a reason they can read. You can also get an alert or a Discord or Slack message for each request. If you turned alerts on before this version, tick **Someone asks for a print** under **Settings**. Files sent with a slicer's key go straight to your queue without approval, so only give keys to people you trust with that.

## Friends

Friends can ask for prints without an account. Under **Settings**, **Friends**, choose **Add a friend**: Print Bench makes a private link (with a QR code) for them. It is shown once; if it gets lost, **New link** makes another and the old one stops working.

With their link a friend can:
- choose from your **print menu**: put a file on it under **Files**, **More**, **Put on the friends' print menu**,
- or send a link to a model on MakerWorld, Printables, Thangs or anywhere else, or just describe what they need,
- say how many, a color, a date they need it by and a note,
- follow each print: waiting for your answer, in the queue (and how many are ahead), printing with how far along it is, and done, with the picture Print Bench took at the end,
- take back a request you haven't answered.

Their requests show up under **Queue**, **Requests**, marked *Friend*, and as an alert or text. Approve a menu request and it joins the queue; for a link, slice it, add the file, then choose **Choose the file**. Nothing reaches a printer without you. A friend can have at most 10 unanswered requests; **Pause** stops new ones. The Friends card shows how much each friend has had printed and what it cost.

Friends need to reach your Print Bench address: on your Wi-Fi, through your VPN, or with Tailscale. Make the link from that address (not `localhost`), so it points somewhere they can open. A friend's page shows only their own prints and the menu, and a wrong link is slowed down after a few tries.

## Queue

Add a file to one printer's queue, or choose **Any printer that fits**. The shared queue suggests the best printer: one that is ready, can run the file and has the right material loaded. You can reorder it, set copies and add a note. A copy you give to a printer can go back with **Let any printer take it**.

Prints can have a deadline, and **Sort by deadline** puts the most urgent first. **Timeline** shows when each print could run on which printer and marks the ones that would be late. It assumes someone starts each print within 10 minutes of the one before, so treat it as a guide.

If your printers have tags, a print can be kept for the printers with one of them.

### Start next prints

**Queue**, **Start next prints** gives every free printer the next print that suits it: its own queue first, then the first print in the shared queue that fits it (the right printer and nozzle, its tag, and filament of the right material loaded, picked by nearest color). It shows each printer's camera with what it would print and which filament it would use. Tick the printers whose bed you can see is empty, and they start. A printer that is busy, offline, reserved or has nothing that suits it is listed with the reason.

On a printer's card, after a print, **Bed is clear, start next** does the same for that one printer. Nothing starts without someone ticking that its bed is empty.

### Staggered starts

Heating a bed takes the most power, and four printers heating at once can trip a breaker. Under **Settings**, **Staggered starts**, turn on **Start printers one after another** and choose the time between starts (3 minutes suits most). Every start then waits until the printer started before it has had that long to heat: **Start next prints**, planned starts, and prints you start by hand one after another. The print shows how long it still waits.

### One file on several printers

With two or more printers of the same model, open the **...** menu on a file and choose **Print on several printers**. It shows each camera and the filament it would use. Tick the printers whose bed is empty, and each prints one copy. A printer that isn't ready or doesn't have the right material is left out, and the page says why.

### Start at a set time

When you start a print, you can choose **At a set time**, up to two days ahead. You confirm the bed and filament then. When the time comes, Print Bench starts it only if:

- it is running, and no more than 10 minutes late
- nothing was printed on that printer, and no filament changed, since you confirmed

Otherwise the print stays in the queue with the reason, and you get an alert. The heaters switch on with nobody there, so only use this where you would also leave a print running alone.

### Reserve a printer

On a printer's page, **Maintenance**, **Reserve** keeps it for one person for an hour up to three days, with a note. Its card shows who it is kept for, the queue suggests other printers first, and anyone else is asked before starting a print on it. It ends by itself, or with **End reservation**.

## Overview and wall screen

**Overview** lists what would keep your printers busy: prints that can start, filament to load so that waiting prints can run, projects with missing prints, late prints, low spools and maintenance. **Open the wall screen** shows every printer in large type, for a tablet or TV in the workshop.

Press **Ctrl+K** or **/** to search printers, files, spools, projects and past prints.

## Projects

A project is a set of files and how many good prints you need of each, with a deadline and a customer if you like. **Queue the missing** puts what is still needed in the shared queue. A failed print counts as missing again. The project page adds up what it costs and suggests a price.

## Look inside a file

Press a file's picture, or its layers button, to see the print in 3D, made of the lines the printer will draw. Drag the slider or press play to build it up layer by layer. **Layer** shows one layer at a time from above. Both are colored by filament or by line type. In a very large print the 3D view leaves out the inside of the layers below the one you are on, and may join layers, so it still turns smoothly; **Layer** always shows everything. While a print from Print Bench is running, the same button on its printer follows along. Large files take a moment the first time.

## Timelapses

Print Bench takes a picture from the camera every 30 seconds or more while printing, and makes a short video when the print ends. Find it under **History**, where you can play, save or delete it. The last 100 are kept, in `data/films`. You can turn this off under **Settings**. It needs the printer's camera to work in Print Bench.

**The printer's own timelapses:** on a Bambu printer's page, **Status**, **Timelapses on the printer** lists the ones it made and saves them to your device. Only those on its memory card or USB stick can be fetched, so set the printer to save them there, on its own screen.

## Shop: parts and filament

**Shop** keeps you supplied from the shops you use: Polymaker, MarsWork, Bambu Lab and Amazon for filament, and Bambu Lab and Snapmaker for parts.

- **Worth ordering** lists spare parts that reached their lowest number, filaments that are nearly gone (200 g by default, all spools of one color together) and materials the queue needs more of than you have.
- **Filament** is the full line of Polymaker (with Panchroma and Fiberon) and of Bambu Lab, with every color, size, refill and price. Search it by words such as *matte black*, or filter by shop, material and what is in stock. Print Bench reads the shops through the day and keeps the list in its own database, so searching is instant. Price changes are kept too. Tick **Tell me when it gets cheaper** for an alert (it comes with the maintenance alerts).
- **Amazon** doesn't let other programs read its products. Search there with the button, copy the product's link and choose **Save a product from Amazon**. You type the price. After that it is in your list like the others, ready to buy again.
- **Deals on what you want** compares the same filament at Bambu Lab, Polymaker, MarsWork and Amazon by what a kilogram costs. It lists what you **look out for** (type something like *PLA Matte Charcoal Black*, with the most you'd pay per kilogram if you like), what is on your shopping list, prices you follow and spools running low. Each one shows its cheapest offer with labels such as *20% off*, *Lowest in 90 days* and *Under your price*, the other shops below it, and **Add** to put it on the list. Under it, **On sale now** shows the biggest discounts in the materials you print with. You get an alert once when something you look out for reaches your price, and again only if it gets cheaper still.
- **Your brands side by side** shows the lowest price per kilogram for each type of filament from each brand you follow (Bambu Lab, Polymaker and MarsWork to start), at whichever store has it. Types are exact: TPU is split into 75A, 85A, 90A, 95A, 95A HF and TPU for AMS, and carbon fiber nylon into PA6-CF, PA12-CF, PA612-CF, PAHT-CF and PPA-CF.
- **Best deals, ranked** puts every offer in order by how far it is under what that type usually costs (the middle price of all offers for it), so a good price on PA6-CF isn't buried under cheap PLA. Switch to *Cheapest per kg*, pick a brand, show only packs and bundles, or count bulk discounts. Shipping and tax are not counted.
- **Where prices come from.** Read for free: Polymaker, MarsWork and five US resellers (Ultimate 3D Printing Store, Fabreeko, Shop3D Universe, 3D Printing USA and Tiny Machines 3D) every hour, and Bambu Lab every 6 hours. The resellers are read when your region is the US. An offer whose weight isn't clear is left out, and a price nobody has seen for three days is dropped.
- **Coupons, bulk prices and bundles** shows deals for a whole shop: MarsWork's bulk steps, and the codes and sales the AI finds in the makers' own shops. Codes the AI finds are not tried out, so check them in the cart.
- **Alerts.** A *Daily filament prices* alert goes out when a type of filament from your brands drops at least 8% and one dollar under its best price of the last two weeks, and when there is a new coupon.
- **AI for the stores without a price list** (optional). With an Anthropic API key, Claude searches Amazon's listings, price trackers that follow Amazon (FilamentHound and SpoolHound), Micro Center, MatterHackers, Walmart, Best Buy, Newegg and Target. Amazon lets no AI open its product pages, so there it uses what the search shows. One look is five short passes: what you want, everyday filament, TPU, engineering filament and coupons. Set it up with **Set up AI** (or put `ANTHROPIC_API_KEY` in the Docker environment); the key stays on the server and is never shown again. It looks once a day, or every 12, 6 or 3 hours, and **Look now** starts one at once. One look costs roughly 50 US cents to 2 dollars on your Anthropic account; the page shows what each look cost. It stops by itself at a monthly limit you set (20 dollars to start). Prices found this way are marked *AI*, so check them before you buy.
- **Well-rated filament first.** The AI asks for listings with 4.3 stars or more from at least 100 ratings. What it sees rated under 4 stars, or with fewer than 20 ratings, is not kept. When it can't see a rating, only brands you follow are kept. Prices far too low to be true are left out. Change the brands under **AI settings**.
- **Shopping list** groups everything by shop. For Polymaker, **Open cart** opens the shop with the right colors and numbers already in the cart. For Bambu Lab, **Send to the Bambu Lab cart** does the same with a bookmark button. For Amazon, each thing has a link to its own page, and *Order everything* fills its cart. You check out there. Print Bench never sees your card, address or account.
- **I ordered this** moves things to **On its way**, where you can keep the tracking link. Press **It's here** when they come: spools join your filament list with their brand, color and price, and parts are added to your spare parts.
- **Parts** has the common wear parts for each of your Bambu printers, and a search in Snapmaker's shop for the U1.

A due maintenance task has a **Parts** link when there are parts that go with it. Every spool can be bought again from its menu: if the list has that exact brand, line and color, its price and link come along.

**Printer cards.** Each card shows the printer's picture and name, chips for connection, alerts, queue and maintenance, then sections: Status (the print's picture, name, a progress bar and time left, the next print, and a tile per nozzle, bed and chamber), Controls (light, camera, heat, home, speed, pause, stop), Power (the smart plug) and Filament with a tile per slot: its color and number, the material, a bar of how much is left, and an outline on the one feeding now. Slots are grouped by AMS, the tool heads and the outside spool. Print, to pick a file for it, sits along the bottom.

**Spools as a table.** On the Filament page, the third view button lists every spool as a row: number, color, material, name, brand, where it is, and a bar of what is left. Files show as tiles with the picture on top.

**What is loaded.** Print Bench reads every slot of every printer and AMS: material, color, brand, and for Bambu Lab spools with their tag how much is left. Your spool list follows it:
- A **Bambu Lab spool with its tag** is known by that tag. Move it to another slot or printer and its record goes with it.
- **Other spools** are matched by material and color. Load one, and a spool from the shelf that fits is put in that slot (the same name first, then one already opened). Take one out, and it goes back on the shelf.
- Only a change the printer reports moves a spool, so one you put somewhere yourself stays there. A short flicker is not a change: a slot has to read the same for 15 seconds.
- **Follows what is loaded**, on the Filament page, lists what was moved lately, with **Not right?** to put it somewhere else, and a switch to turn it off.
- Loaded filament with no spool to match shows under **Loaded but not tracked**.

**Spool weight.** Give each spool its full weight and what is left when you add it, or put it on a scale: with the empty spool's weight, Print Bench works out the rest. Later, **Weigh it** on a spool's menu does the same in one step (the empty spool's weight is kept), even while the spool is printing. Then it keeps count by itself:
- **Prints started from Print Bench** take the file's weight per color off the spool in each slot.
- **Prints started elsewhere** (from your slicer, the printer's screen or the phone app) on the U1: the U1 says what the file weighs, and Print Bench watches which head is printing, so each head's spool loses its own share.
- **Bambu Lab spools with their tag** in an AMS: between prints, when the AMS says less is left than Print Bench thinks, the AMS is believed. That covers prints on the Bambu printers that were started elsewhere, which don't tell their weight. Other spools there are only counted for prints started from Print Bench, so weigh them now and then.
- While a print runs, spool cards and the printer's filament list show the weight going down.

**Filament costs.** A spool you add from a Bambu Lab or Polymaker name (also with **Track all**) takes the shop's price when you leave the price empty and it is in your currency. Each print then records what its filament cost from the spools it used, or from the price per kilogram in Settings. The Filament page shows what the last 30 days cost and the price per kilogram of each filament.

Good to know: Print Bench can't see whether you really ordered, so you tell it. When a shop doesn't answer, the old list stays and the page says so. Product pictures are loaded from the shops' picture services. Polymaker shows US prices everywhere; Bambu Lab follows the region you choose. Some color dots are a best guess from the color's name, so go by the picture. The shops can change or limit this at any time.

**At a glance:** the top of the Shop shows what is on the list, what is on its way, and what you ordered this month and this year (filament and parts apart). When the queue needs more of a filament than you have, *Add best price* puts the cheapest kilogram in stock at your shops on the list.

**Order everything:** the Shopping list's *Order everything* button sends the whole list out in one go: Polymaker and Snapmaker items go straight into that shop's own cart, Amazon items into your Amazon cart (Amazon asks you to confirm), and Bambu Lab items into your Bambu Lab cart. Their cart only takes things from their own pages, so the first time you drag a *Fill Bambu cart* button to your bookmarks bar, in the browser where you are signed in to their store. After that, *Send to the Bambu Lab cart* opens their cart page and one press on the bookmark adds the whole list, then says what went in and what is sold out. It uses the store page's own add to cart, never sees your sign-in and never checks out. *One page at a time instead* is still there.

**In Firefox there is an add-on for it:** then one press on *Send to the Bambu Lab cart* does everything. Open *Send to the Bambu Lab cart* in Firefox on a computer and it shows the steps. Firefox only keeps add-ons that Mozilla has signed, which is free: download the file from Print Bench, upload it at [addons.mozilla.org](https://addons.mozilla.org/developers/addon/submit/upload-unlisted) for distribution on your own, and install the signed file with *Install Add-on From File* in about:addons. To try it first without signing, use *Load Temporary Add-on* in about:debugging, This Firefox; it is gone when Firefox closes. The add-on only runs on Bambu Lab's store, asks the first time a list comes from a Print Bench it doesn't know, never reads your sign-in and never checks out. Its source is in `apps/firefox`, and `npm run apps -- firefox` packs it. You check out and pay on each shop's site; nothing is bought in Print Bench. *I ordered all of it* then moves everything to On its way.

**Nylon and carbon fiber:** grades are kept apart. *PA6-CF*, *PA12-CF*, *PA612-CF*, *PAHT-CF*, *PPA-CF* and *PA6-GF* each find only that grade (Bambu Lab's and Polymaker's Fiberon line alike), while *carbon fiber nylon* finds every nylon with carbon fiber and plain *nylon* the unfilled ones. Amazon names like "Nylon 12 Carbon Fiber" or "CF-PA12" are read the same way.

**Every morning** (from 9 o'clock, server time) Print Bench reads the Bambu Lab, Polymaker and MarsWork shops again, has the AI look for prices when that is on, and sends one **Daily filament prices** alert with the best price for each filament you want and what got cheaper. Turn it on for your phone, texts or other services under **Settings**.

## Files on the printer

**Files on the printer**, on a printer's page, lists what is on a Bambu printer's USB stick or memory card, or in the U1's own storage. **Print** copies the file to Print Bench first and then opens the usual start screen, so its filaments and nozzles get the same checks as any other print. You can also delete files there.

## Snapmaker U1: fine tuning and tools

The U1 runs Klipper, so its page has a few things the Bambu printers don't offer:

- **Nozzle height** in steps of 0.01 and 0.05 mm, and **Flow**, also while it prints. The height can't go more than 1 mm from where the printer found the bed, and the printer forgets it when it restarts.
- **Bed map** shows how even the bed was when it was last measured.
- **Macros** and **Console** (owner only) run what is on the printer or a line you type. Only with nothing printing and the bed empty, and heat switches off by itself afterwards.
- **System** shows the software version, how warm its computer is and the space left.
- **Emergency stop** cuts all heat and motors at once. The printer software has to be restarted afterwards.

All of this was tested against a simulated U1 only.

## Firmware

On a Bambu printer's page, **Status**, **Firmware** shows the installed version, the newest one and Bambu's release notes. Two ways to update:

- **Update now** appears when the printer itself offers one. It only works with nothing printing, and the printer restarts.
- **Update with a file** puts a file you downloaded from Bambu on its memory card or USB stick. You then start the update on its screen.

Never switch a printer off during an update. Neither way has been tried on a real printer from here.

## Your own commands

The owner can save G-code under **Your own commands** on a printer's page, for example to park the head. It becomes a button on every printer of that model. Each press asks you to confirm that the bed is empty, and it only works with nothing printing. The G-code is sent exactly as written, and a wrong line can damage the printer.

## Maintenance

Give each printer tasks that come due after a number of print hours, days, or whichever comes first. **Common tasks** are rough starting points, so check your printer's own guide. Print hours only count prints this app saw. You can take a printer out of service, which blocks starting prints on it from here.

**Spare parts** counts your nozzles, belts, filters and the like, with a place, a shop link and the number at which to order more. You get one maintenance alert when a part reaches that number. When you mark a task as done, you can say which part you used, and it is taken off the count.

## Text messages, and Discord, Slack, ntfy or another program

**Texts:** under **Settings**, choose **Text my phone**. Texts go through Twilio, from a number you rent there (about a dollar a month, plus about a cent a text in the US; US numbers need Twilio's texting registration first). Copy the Account SID and Auth Token from the Twilio console, give your Twilio number and your mobile with the country code, and pick what to be told: a print finished or failed, a printer reported an error, a print started, layer and progress points, maintenance, requests, AI advice after a failed print, and the daily filament prices. It works for every printer, Bambu Lab and Snapmaker alike. The token stays on the server. Use **Test** to send one text.

**Telegram:** make a bot with @BotFather, press Start in it, and paste its token under **Settings**. Print Bench finds your chat by itself.

**When and for which printers:** **Change** next to a service picks its kinds of message, its printers, and quiet hours in which only problems are sent.

**Other programs:** under **Settings**, add a webhook address to get a message when a print finishes, something goes wrong or maintenance is due. Printer and print names are sent to that service. This has only been tested against a stand-in, so use **Test** after adding one.

## Statistics

**Statistics** shows prints, success rate, print time and filament over 30 days, 90 days, 12 months or all time, by printer and by material. You can download everything as a CSV file. Under **Settings**, fill in what filament, electricity and wear cost to see what prints cost. A spool can have its own price. Each print keeps the cost it had when it ended. Older prints use today's prices.

**Day by day** is a calendar of the last year: the darker the square, the more was printed. **Records** has the longest print, the busiest day and the most prints in a row without a failure, and **Success by length of print** shows whether long prints fail more.

Open a print under **History** to correct its result or say why it failed. Statistics adds the reasons up.

**Real print times:** each printer learns, from its last 20 finished prints, how long prints really take there against what the slicer said (heating, leveling, filament changes and its own speed). The queue, its timeline and the start window use that, and **Statistics**, **By printer** shows it as **Real time vs slicer** (for example +12%). It needs 3 finished prints of files in **Files**.

**Compare prints:** under **History**, tick 2 to 5 prints and press **Compare** to see them side by side: result, printer, who started it, how long it took, filament, cost, energy, printer errors, and the slicer settings of each file (layer height, temperatures, plate, walls, infill, speeds, supports and more). Rows that differ are highlighted, and **Only what differs** hides the rest. Useful to see what changed between the print that worked and the one that didn't.

**Filament trends** show, for each material, how much went into prints and whether that is going up or down compared with the time before, how many of those prints finished, how much went into prints that failed or were cancelled, what it cost, and how many days what you have on hand lasts at the pace of the last 30 days.

**AI advice:** with the Anthropic API key from the Shop page, open a print under **History** and press **Ask the AI why it failed** (or how to improve a print that finished), with an optional question. Claude gets the printer, the result and where it stopped, what the printer reported, the filament and spool (and when it was dried), the key slicer settings of the file, how this printer did lately and the last camera picture, and answers with likely causes, steps to try and slicer settings to change. With **After a failed print, ask the AI** on (in the AI settings), this happens by itself and the advice is sent as an alert or text, at most 10 times a day. One answer costs roughly 2 to 8 US cents. Check the advice against what you see; it can be wrong.

It counts prints Print Bench saw end. Prints started from a slicer count too, but their filament use is often unknown, and the page says how many of those there are. A stopped print counts for the share it finished, so the weight is an estimate.

## Track your filament

### Shelves, boxes and lists

**Shelves, boxes and the whole list** on the Filament page shows what is kept where, and renames a place for all its spools. The list can be downloaded as CSV, and a CSV from a spreadsheet or another filament program can be brought in: the usual column names are understood. If one row is wrong, that batch of up to 200 is not added and you are told which row it is.

### Spoolman

If you run [Spoolman](https://github.com/Donkie/Spoolman), choose **Connect Spoolman** at the top of **Filament**, type its address (for example `http://192.168.1.50:7912`; a key only if a proxy in front of it asks for one), press **Test connection** and save. Print Bench's own spool list carries on beside it.

- **Bambu Lab spools** are found in Spoolman by the tag the AMS reads (kept in a Spoolman field called *tag*, which Print Bench adds the first time). A new one is added by itself, as a Bambu Lab filament of that material and color, unless you turn **Add new Bambu Lab spools by itself** off; then it is listed under *Left out* with **Add to Spoolman**.
- **Other spools** have no tag, so put the Spoolman spool in the slot yourself with **Assign**.
- **Sync** runs every minute and when a print ends (or only when you press **Sync**). It sets each spool's location to `Printer - AMS A Slot 1`, and its weight from the AMS's percentage unless you turn on **Keep Spoolman's weights**. A weight within the printer's 1% step is left alone. A slot that empties lets its spool go, except while printing.
- **When a print ends**, what each filament used, from the sliced file, is taken off the spool in its slot. A failed or stopped print counts the share it got through, unless you turn that off. This covers prints started from Print Bench, where it knows which slot fed which filament. Spoolman has to be running then: if it can't be reached, that print's use is not sent later, and the Spoolman panel says which spools to correct.
- **Open in Spoolman** opens a spool's own page there.

Tested against a stand-in for Spoolman's API, not a real Spoolman.

Under **Filament**, choose **Add spool**, then pick the brand, material and color. The list has about 6,600 filaments from 87 brands, including Bambu Lab, Snapmaker, Polymaker, eSun, Sunlu, Prusament and Overture. It fills in the name, color, weight and suggested temperatures. If yours isn't there, choose **It's not listed** and type it in.

The **Filament** page shows what you have on hand, what was used in the last 30 days, what it is worth and what is running low. Below that are your brands, your materials and then one card per color, with how long it lasts at the rate you print. Switch to **Every spool** to see each one with where it is. **Track all** adds everything your printers say is loaded in one go.

- **Loaded but not tracked** shows what your printers say is in them. **Track it** fills in as much as the printer knows.
- To find out what is left on a used spool, weigh it and enter the number. The empty spool's weight is filled in when the list has it.
- **Shelf or box** says where a spool is when no printer has it, and **Dried today** notes the date it was dried. Search finds spools by shelf and note too.
- **Labels** makes a code for each spool. Scanning it opens that spool. Make them at the address your phone uses, or the codes won't open there.
- Temperatures are the list's suggestions and are only shown for reference. Your slicer's settings decide how a print runs.

The list comes from [SpoolmanDB](https://github.com/Donkie/SpoolmanDB), which volunteers maintain, so check anything that looks off against the label. It is stored with the app and works offline. To get newer entries, run `npm run filaments` and restart Print Bench.

## First print

1. Check that the temperatures and filament shown match the printer, and that the camera shows the right one.
2. Start a short single-color print from your slicer, then try Pause, Resume and Stop in Print Bench.
3. Export a small sliced file, add it under Files, queue it and start it. Watch the first layer.

**Which slot feeds which filament:** when you start a print, each filament of the file shows its color and name ("PLA 1 Orange, 13 g"), with the printer's slots as color tiles under it: the slot number on its color (A1 for an AMS, 1 to 4 for the U1's heads), the material and color in words, and what is left if the spool is short. Print Bench picks the closest match and marks it **Best match**; tap another tile to change it. Tiles of another material are faded, and if the slot you pick is a different color from the file, it says so.

## What each printer can do

|  | U1 | P1P, P1S, X1, X1C, X1E | A1 mini, A1, A2L | P2S, H2S | X2D, H2D, H2D Pro, H2C | P3C, H3C |
| --- | --- | --- | --- | --- | --- | --- |
| Live camera | Yes | Yes | Yes | Yes | Yes | Yes |
| Status, alerts, pause, resume, stop | Yes | Yes | Yes | Yes | Yes | Yes |
| What it is doing right now, in detail | Yes | Yes | Yes | Yes | Yes | Yes |
| Nozzle and bed heat, light, speed | Yes | Yes | Yes | Yes | Yes | Yes |
| Fans | Yes | Yes | Yes | Yes | Yes | Yes |
| Move the head and bed | Yes | Yes | Yes | Yes | Yes | Yes |
| Load and unload filament | Yes | Yes, with an AMS | Yes, with an AMS | Yes, with an AMS | On the printer's screen | On the printer's screen |
| Say what is in a slot | Yes | Yes | Yes | Yes | Yes | Yes |
| The printer's own settings | The ones it reports | The ones it reports | The ones it reports | The ones it reports | The ones it reports | The ones it reports |
| Dry filament in the AMS | No | AMS 2 Pro and AMS HT, if the printer allows it | AMS 2 Pro and AMS HT, if the printer allows it | AMS 2 Pro and AMS HT, if the printer allows it | AMS 2 Pro and AMS HT, if the printer allows it | H3C: the two slots that can dry |
| Calibrate | On the printer's screen | Yes | Yes, but not the A2L | On the printer's screen | On the printer's screen | On the printer's screen |
| Skip a failed object | Yes | Prints from Print Bench | Prints from Print Bench | Prints from Print Bench | Prints from Print Bench | Prints from Print Bench |
| Queue and send files | Yes | Yes | Yes | Yes | Yes | Yes |
| Start a print remotely | Yes | With a memory card in it | With a memory card in it | With a USB stick in it | With a USB stick in it | With a USB stick in it |
| Fetch the printer's own timelapses | No | From its memory card | From its memory card | From its USB stick | From its USB stick | From its USB stick |
| Print files already on it | Yes | With a memory card in it | With a memory card in it | With a USB stick in it | With a USB stick in it | With a USB stick in it |
| First-layer check with the camera | Yes | Yes | No, the bed moves | Yes | Yes | Yes |
| Slice small models from the app | Yes | Yes | Yes | Yes | Yes | Yes |
| Fine height, flow, bed map, macros, console | Yes | No | No | No | No | No |
| Firmware updates | On the printer's screen | Yes | Yes | Yes | Yes | Yes |

A Bambu printer needs its memory card or USB stick in it to be started from here, because that is where the file goes. A file only starts on a model it was sliced for; the X1, X1C, X1E, P1P and P1S take each other's files, and so do the H2D and H2D Pro. On a printer with several nozzles, Print Bench checks them and refuses if they don't match the file. An H2C is also asked which hotend from its rack it will use. If it isn't sure, it only sends the file and tells you to start it on the printer's screen. Turn on LAN mode with Developer Mode on the printer, or it refuses commands.

Slicing for a model needs a Bambu Studio that knows it, so update that first if a new printer is missing from the list.

**What Bambu Handy has that this doesn't:** your MakerWorld account (likes, points, collections), and setting up a new printer.

**What SimplyPrint has that this doesn't:** starting one print after another by itself, its own AI failure detection (the Bambu printers' own detection can be switched on from here, where the printer reports it), limits per person, access to only some printers, fields you make up yourself, a floor plan, NFC tags, and support for many more printer brands.

## AI assistants (MCP)

Claude and other AI assistants that speak MCP (the Model Context Protocol) can read and, if you allow it, control Print Bench. Ask "what is printing and when is it done?", "how much black PLA is left?", "why did my last prints fail?" or "pause the X1".

1. **Settings**, **Slicers and other programs**, **Add an AI assistant**. Give it a name, and turn on **May control printers** only if it should pause, resume and stop prints, switch lights and queue files.
2. Copy the key. The window shows the address (`http://<server>:8484/mcp`) and what to paste:
   - **Claude Code:** `claude mcp add --transport http print-bench http://<server>:8484/mcp --header "Authorization: Bearer <key>"`
   - **Claude Desktop** and others: the settings block shown, which uses `mcp-remote` to add the key.

It can list printers (state, progress, time left, temperatures, filament in each slot), one printer in detail with its errors and queue, the queue, history, files and spools. An assistant can never start a print, because someone has to check the bed; stopping needs it to say the person asked. What it does is in the activity log. A key that only reads is refused anything else. Remove the key to cut it off.

## Failure detection

With your own **Obico** server (self-hosted; Print Bench uses its `ml_api` container, usually on port 3333), Print Bench sends each printing printer's camera picture to it every 20 seconds. Obico marks spaghetti and other failures; when several looks in a row are bad, you get an alert (phone, email, Discord and the rest), the printer's card says so, and if you choose, the print is paused.

**Settings**, **Failure detection**, **Set up**: the Obico ML server's address, **Test**, Print Bench's address as Obico reaches it (Obico fetches each picture from there with a link that works once, for one minute), how sensitive, whether to pause, and which printers. Start with alerts only: a false alarm with pausing on stops a good print.

## Your own menu, photos and the activity log

- **Settings**, **Look**, **Change the menu** picks the order of the pages, hides the ones you don't use and sets the page the app opens with. Under **Your own links** you can add up to 8 links (Spoolman, Home Assistant, a NAS…) to the end of the menu; they open in a new tab. It is kept per device.
- **Keyboard shortcuts** (press **?** to see them): **Ctrl K** or **/** searches, **1** to **9** open the pages in menu order, **,** opens Settings, **u** adds files, **[** makes the menu wide or narrow, and **←** **→** go to the previous or next printer on a printer's page.
- **Settings**, **System** (owner only) shows the version, how long it has been running, memory, and how much room the database, files, timelapses and backups take and how much is free, with a warning under 2 GB. **Copy for a bug report** copies it without names, addresses or keys.
- **The same file twice:** a file you add that is the same as one already in **Files** (even under another name) is pointed out when you add it, and its card is marked **Copy**, so you can delete it.
- **Photo** on a printer's page puts your own picture in place of the drawing.
- **Settings**, **Activity log** (owner only) shows who did what: prints, controls, files, people and settings. It keeps the last 5,000 entries and can be saved as a spreadsheet file. It never holds codes or passwords.

## Good to know

- The queue never starts the next print by itself. You confirm that the bed is empty each time. The one exception is a print you set to start at a certain time, after confirming the bed.
- A camera picture that stops updating is dimmed and marked "Not live".
- Heat turned on from here with nothing printing switches off after 30 minutes (you can change this under Settings), as long as Print Bench is running.
- Files sliced for a different printer model are refused. So is starting a print when the printer says it is a different model from the one you chose.
- If a tracked spool has too little left for a print, you are warned before it starts. This doesn't cover prints you start on the printer's own screen.
- Filament weights only go down for prints started through Print Bench, for spools assigned to a slot.
- Right-click a printer, file or spool for a menu of what its buttons do (Shift and right-click gives the browser's own). Drop a file on a printer's card to print it there.
- Under **Settings**, **Look**, each device can have its own accent color, and black instead of dark gray.
- On Windows, your printers, files and history are in the `data` folder. It includes the printers' access codes, so don't share it.
- A copy of that data is made every day and kept for a week in `data/backups`. Under **Settings**, **Daily copies**, you can go back to one of those days; passwords, signed-in devices and files stay as they are. If the data is ever damaged, Print Bench goes back to the newest good copy and tells you. The copies don't include your sliced files, models, timelapses or printer photos, and they are on the same disk, so copy the `data` folder elsewhere if you want protection from a failed drive.

## Tests

`npm test` runs the app against simulated printers, including an encrypted video stream. `npm run bench` measures data use, processor use and download size.
