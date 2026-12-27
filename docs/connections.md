# Connections and settings

[Print Bench](../README.md) · [Install and update](install.md) · [Your printers](printers.md) · [On your phone](phone.md) · [Models, files and slicing](slicing.md) · [Queue, planning and people](queue.md) · [Filament and shopping](filament.md) · **Connections and settings**

Smart plugs, Home Assistant, AI assistants, failure detection, and making it yours.

- [Smart plugs, metrics and other helpers](#smart-plugs-metrics-and-other-helpers)
- [Dashboards](#dashboards)
- [Failure detection](#failure-detection)
- [AI assistants (MCP)](#ai-assistants-mcp)
- [Your own menu, photos and the activity log](#your-own-menu-photos-and-the-activity-log)
- [Good to know](#good-to-know)
- [Tests](#tests)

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
- **Ordering:** Shop, Order everything. Polymaker, MarsWork and Snapmaker items each go into a filled cart on their own site, Amazon items into one Amazon cart (sign in to Amazon in that browser first), and Bambu Lab items go into your own Bambu cart with a bookmark button you set up once (see [Shop](filament.md#shop-parts-and-filament)). A pasted Amazon share link (amzn.to, a.co) or a Polymaker page with a colour chosen joins the right cart by itself. Nothing is bought until you check out on the shop's site.
- **More alerts:** Pushover (with a sound) and Gotify, next to texts, Discord, Slack and ntfy.
- **Statistics:** success by material and by the time of day a print started.
- **Prometheus:** `/metrics` gives temperatures, progress, plug power and print totals. Signed-in browsers can open it; for a scraper, put `PRINT_BENCH_METRICS_TOKEN=<a long random word>` in `.env` next to `compose.yaml` and have it send `Authorization: Bearer <that word>`.

## Dashboards

**Add a dashboard** makes a key that can only read. Send it as the `X-Api-Key` header to `/api/status` to get each printer's state, progress, time left and temperatures as JSON, for example for Home Assistant.

## Failure detection

With your own **Obico** server (self-hosted; Print Bench uses its `ml_api` container, usually on port 3333), Print Bench sends each printing printer's camera picture to it every 20 seconds. Obico marks spaghetti and other failures; when several looks in a row are bad, you get an alert (phone, email, Discord and the rest), the printer's card says so, and if you choose, the print is paused.

**Settings**, **Failure detection**, **Set up**: the Obico ML server's address, **Test**, Print Bench's address as Obico reaches it (Obico fetches each picture from there with a link that works once, for one minute), how sensitive, whether to pause, and which printers. Start with alerts only: a false alarm with pausing on stops a good print.

## AI assistants (MCP)

Claude and other AI assistants that speak MCP (the Model Context Protocol) can read and, if you allow it, control Print Bench. Ask "what is printing and when is it done?", "how much black PLA is left?", "why did my last prints fail?" or "pause the X1".

1. **Settings**, **Slicers and other programs**, **Add an AI assistant**. Give it a name, and turn on **May control printers** only if it should pause, resume and stop prints, switch lights and queue files.
2. Copy the key. The window shows the address (`http://<server>:8484/mcp`) and what to paste:
   - **Claude Code:** `claude mcp add --transport http print-bench http://<server>:8484/mcp --header "Authorization: Bearer <key>"`
   - **Claude Desktop** and others: the settings block shown, which uses `mcp-remote` to add the key.

It can list printers (state, progress, time left, temperatures, filament in each slot), one printer in detail with its errors and queue, the queue, history, files and spools. An assistant can never start a print, because someone has to check the bed; stopping needs it to say the person asked. What it does is in the activity log. A key that only reads is refused anything else. Remove the key to cut it off.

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

---

← [Filament and shopping](filament.md) · [Back to the front page](../README.md)
