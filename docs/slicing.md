# Models, files and slicing

[Print Bench](../README.md) · [Install and update](install.md) · [Your printers](printers.md) · [On your phone](phone.md) · **Models, files and slicing** · [Queue, planning and people](queue.md) · [Filament and shopping](filament.md) · [Connections and settings](connections.md)

Bring models in, slice them here or on your desktop, and look at the result.

![Plate editor with a planter and its saucer](pictures/arrange.webp)

- [Slice from the app](#slice-from-the-app)
- [Your desktop: slice there, print from the server](#your-desktop-slice-there-print-from-the-server)
- [Send prints from your slicer](#send-prints-from-your-slicer)
- [Look inside a file](#look-inside-a-file)
- [Design, tune, rescue and sell](#design-tune-rescue-and-sell)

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

Slicing was tried with both real slicers for the U1, X1C, H2C and H3C, with single models and with real multi-color 3MF files. **No print made this way has been printed yet.** Look at the layers and stay for the first one.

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

## Your desktop: slice there, print from the server

On your desktop, open the server's page, then **Settings**, **Your desktop**, **Connect a desktop**. You get a zip file. Unzip it somewhere it can stay and double-click `Print Bench Desktop.cmd`. It needs [Node.js](https://nodejs.org) 22.13 or newer on that PC. Leave the window open, or turn on starting with Windows from the same card.

While it runs:

- **Open in slicer** on the server's page opens the model in the Bambu Studio, OrcaSlicer, Snapmaker Orca, PrusaSlicer or Cura on your desktop.
- **Alerts on your PC:** a Windows notification (or macOS, or Linux with notify-send) when a print finishes or fails, a print looks like it failed, or a request or maintenance needs you. Turn it off under **Settings**, **Your desktop**, **Show alerts on this PC**.
- **A copy of the data on your PC:** every few hours it fetches the server's newest daily backup into the `Backups` folder inside its folder (the last 14 are kept), so a dead server disk doesn't take your printers, history and spools with it. It holds your printers' access codes, so keep that folder private. To use one: stop Print Bench on the server, copy the file over `printbench.db` in its data (with Docker: `docker compose cp printbench-2026-12-16.db print-bench:/data/printbench.db`), and start it again.
- Anything you save or export into the **Print Bench** folder in your user folder is sent to the server. This is the easy way for **Bambu Studio**: use its export of the sliced plate file and save it there. A file that was sent moves to `Sent` inside that folder.
- With **Add models from my Desktop by itself** on, models and sliced files you put on your Windows Desktop, or in a folder on it, are added by themselves. **Watch another folder** opens a window on that PC to choose more folders, up to 10. Only new and re-saved files come in unless you choose **Also add what is there already**. A file you save again is added as a new entry, and your originals are never moved or changed.
- With **Add my downloads by itself** on, models you download from MakerWorld, Printables and other sites appear under **Files**.

OrcaSlicer, PrusaSlicer and Cura can also send straight to the server. See [Send prints from your slicer](#send-prints-from-your-slicer).

It also does the slicing when you press **Slice** on a model in Print Bench, as long as that PC is on. See [Slice from the app](#slice-from-the-app).

The desktop calls the server, so nothing has to be opened in its firewall. The zip holds a key that can only do the things above. Remove a desktop under **Settings** and its key stops working. If the server is off, files wait and are sent later.

This was tested with the server and the desktop program as two separate programs on one Windows PC, with a stand-in for the slicer.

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

## Look inside a file

Press a file's picture, or its layers button, to see the print in 3D, made of the lines the printer will draw. Drag the slider or press play to build it up layer by layer. **Layer** shows one layer at a time from above. Both are colored by filament or by line type. In a very large print the 3D view leaves out the inside of the layers below the one you are on, and may join layers, so it still turns smoothly; **Layer** always shows everything. While a print from Print Bench is running, the same button on its printer follows along. Large files take a moment the first time.

## Design, tune, rescue and sell

- **Slice for every printer:** the printer button on a model's card slices it once for each kind of printer you have, with the filament that is loaded there. Switch it on for every new model under Settings, **Slice for every printer**. Best printer and the day plan can then use all of them.
- **Make a part:** under Files, Models. Start from a hook, an open box, a spacer, a bracket, a cable clip or a bit holder, or describe what you need ("A wall hook for a 32 mm pipe with two screw holes"). Change the sizes with the sliders, save it as a model and slice it. **Change sizes** on its card opens it again. Describing needs an Anthropic API key and costs a few cents. The holes are cut by the slicer, so use Snapmaker Orca, Bambu Studio or OrcaSlicer. Don't use these parts where someone could get hurt if they break.
- **Filament that tunes itself:** on the Filament page, **Test a filament** slices a small temperature, flow, pressure advance (U1 only) or size test. Say which step came out best, or let Claude look at a photo. Slices for that filament on that printer use the result from then on. The size test needs calipers: it corrects shrinking, walls and holes. When your desktop does the slicing, Print Bench Desktop has to be 0.47.0 or newer.
- **First-layer check:** under Settings, **Camera checks**, mark the corners of each bed on its camera picture (not on an A1, A1 mini or A2L, whose bed moves while it prints). After the first layer, Print Bench compares the picture with the file and tells you, pauses, or leaves out the object that is missing. It can't judge filament in the color of the plate; then it says so, or asks Claude if you allow that.
- **Prints that rescue themselves:** with failure detection on, only the object that failed is left out. The rest finishes, and the missing piece goes back into the queue by itself. The printer has to support leaving out objects, and the file needs them labeled by the slicer.
- **Shop orders:** under Projects, **Shop orders**. Connect a Shopify shop with an access token that can only read orders, or bring in the "Order Items" list that Etsy lets you download. Link each product to a file once. Orders then fill the queue with their due dates, show when they are ready to pack, print labels, and show what is left after fees, shipping, filament and power. Names and addresses are not kept.
- **Clearing the bed by itself:** for printers with a plate changer or an ejector, under Settings. You paste the command that comes with the device. After a print that finished well, Print Bench waits for the bed to cool, clears it, compares the camera picture with your picture of the empty bed, and only then starts the next print. Any doubt stops it. **Never switch this on without such a device**: the nozzle would hit the finished print.

---

← [On your phone](phone.md) · [Back to the front page](../README.md) · [Queue, planning and people](queue.md) →
