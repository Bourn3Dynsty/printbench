# Filament and shopping

[Print Bench](../README.md) · [Install and update](install.md) · [Your printers](printers.md) · [On your phone](phone.md) · [Models, files and slicing](slicing.md) · [Queue, planning and people](queue.md) · **Filament and shopping** · [Connections and settings](connections.md)

Know what is left, scan new spools, and order more.

![Filament shelf with spools and amounts](pictures/filament.webp)

- [Track your filament](#track-your-filament)
- [Filament, nozzles, power and quotes](#filament-nozzles-power-and-quotes)
- [Shop: parts and filament](#shop-parts-and-filament)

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

## Filament, nozzles, power and quotes

- **Scan a closed box:** Filament, **Scan**. In the Android app, and in a browser with an https address, the camera opens and takes the barcode by itself: just point it at the box. Elsewhere, photograph it. You can also type the number or use a USB scanner. About 2,200 codes from Bambu Lab, Polymaker and MarsWork are known, also Polymaker's article numbers such as PA02054. A Polymaker box that is newer than the list is looked up in their shop. So the name, color, weight and temperatures are filled in. MarsWork publishes no barcodes, and some others are missing too: with an Anthropic API key, **Photograph the label** lets Claude read it (about a cent), and without one you pick it from the brand list once. After that the same barcode is known on every phone. **Still sealed** keeps a spool from counting as damp until a printer has it or you choose **I opened it**. **Add and scan the next** is for a whole delivery.
- **NFC stickers** (NTAG213 or similar) on spools and printer slots: tap the spool, then the slot, and Print Bench knows what is loaded. This works in the Android app, and in Chrome on Android over https. iPhones don't let a page read stickers. Put the first one on from a spool's menu, or tap a new sticker and say what it is on. The app only reads stickers while it is open, and tap to pay doesn't work during that time.
- **Nozzle wear:** Maintenance shows the kilograms and hours of every nozzle. Filament with carbon or glass fiber, glow or sparkle counts many times over, most of all on brass. Say what each nozzle is made of (Bambu printers often report it), and press **Replaced** for a new one. Before such a filament goes through a nozzle that isn't hardened, or that Print Bench knows nothing about, it asks first. The lifetimes are rough starting points and can be changed for each nozzle. The hotends in the rack of an H2C or H3C are counted together.
- **Cheap power:** Settings, **Cheap power**. Set the hours, and *When power is cheap* appears when you start a print or the next prints. The usual rules for planned prints apply: you confirm the bed is empty, and nothing starts if the printer was used or its filament changed in the meantime. With a price for those hours, the cost of a print counts it.
- **Clean up files:** Files, **Clean up** lists exact copies, probable older versions, and what was neither added nor printed in half a year. Only exact copies are ticked beforehand. Nothing is deleted until you press Delete.
- **Runs out soon:** the Filament page says how many days each filament lasts, from the last 30 days and the queue, with buttons to watch for a deal or buy it again. There is one alert when about 10 days are left.
- **Failure patterns:** Statistics names the printer, filament, profile or model that fails clearly more often than the rest, and what to try. It stays silent when the difference could be chance. Profiles are only known for prints that ended after this version was installed.
- **Quotes:** on a project's page, **Make a quote**. It starts with the project's price shared over its parts. Print it (or save it as a PDF from the print window), save it as a file, or copy it as text.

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

---

← [Queue, planning and people](queue.md) · [Back to the front page](../README.md) · [Connections and settings](connections.md) →
