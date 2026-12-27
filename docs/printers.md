# Your printers

[Print Bench](../README.md) · [Install and update](install.md) · **Your printers** · [On your phone](phone.md) · [Models, files and slicing](slicing.md) · [Queue, planning and people](queue.md) · [Filament and shopping](filament.md) · [Connections and settings](connections.md)

Add them, control them, and see what each model can do.

![Live camera views of several printers at once](pictures/cams.gif)

- [Set up the printers](#set-up-the-printers)
- [First print](#first-print)
- [What each printer can do](#what-each-printer-can-do)
- [See and control every printer](#see-and-control-every-printer)
- [Files on the printer](#files-on-the-printer)
- [Timelapses](#timelapses)
- [Firmware](#firmware)
- [Your own commands](#your-own-commands)
- [Snapmaker U1: fine tuning and tools](#snapmaker-u1-fine-tuning-and-tools)
- [Maintenance](#maintenance)
- [Know what works, update, waste less, learn](#know-what-works-update-waste-less-learn)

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

## Files on the printer

**Files on the printer**, on a printer's page, lists what is on a Bambu printer's USB stick or memory card, or in the U1's own storage. **Print** copies the file to Print Bench first and then opens the usual start screen, so its filaments and nozzles get the same checks as any other print. You can also delete files there.

## Timelapses

Print Bench takes a picture from the camera every 30 seconds or more while printing, and makes a short video when the print ends. Find it under **History**, where you can play, save or delete it. The last 100 are kept, in `data/films`. You can turn this off under **Settings**. It needs the printer's camera to work in Print Bench.

**The printer's own timelapses:** on a Bambu printer's page, **Status**, **Timelapses on the printer** lists the ones it made and saves them to your device. Only those on its memory card or USB stick can be fetched, so set the printer to save them there, on its own screen.

## Firmware

On a Bambu printer's page, **Status**, **Firmware** shows the installed version, the newest one and Bambu's release notes. Two ways to update:

- **Update now** appears when the printer itself offers one. It only works with nothing printing, and the printer restarts.
- **Update with a file** puts a file you downloaded from Bambu on its memory card or USB stick. You then start the update on its screen.

Never switch a printer off during an update. Neither way has been tried on a real printer from here.

## Your own commands

The owner can save G-code under **Your own commands** on a printer's page, for example to park the head. It becomes a button on every printer of that model. Each press asks you to confirm that the bed is empty, and it only works with nothing printing. The G-code is sent exactly as written, and a wrong line can damage the printer.

## Snapmaker U1: fine tuning and tools

The U1 runs Klipper, so its page has a few things the Bambu printers don't offer:

- **Nozzle height** in steps of 0.01 and 0.05 mm, and **Flow**, also while it prints. The height can't go more than 1 mm from where the printer found the bed, and the printer forgets it when it restarts.
- **Bed map** shows how even the bed was when it was last measured.
- **Macros** and **Console** (owner only) run what is on the printer or a line you type. Only with nothing printing and the bed empty, and heat switches off by itself afterwards.
- **System** shows the software version, how warm its computer is and the space left.
- **Emergency stop** cuts all heat and motors at once. The printer software has to be restarted afterwards.

All of this was tested against a simulated U1 only.

## Maintenance

Give each printer tasks that come due after a number of print hours, days, or whichever comes first. **Common tasks** are rough starting points, so check your printer's own guide. Print hours only count prints this app saw. You can take a printer out of service, which blocks starting prints on it from here.

**Spare parts** counts your nozzles, belts, filters and the like, with a place, a shop link and the number at which to order more. You get one maintenance alert when a part reaches that number. When you mark a task as done, you can say which part you used, and it is taken off the count.

## Know what works, update, waste less, learn

- **Guided check for each printer:** on a printer's page choose **Guided check**, or **Check what works** under Settings. It tries the connection, the filament slots, the light and the camera, then sends, starts, pauses, resumes and stops a small test print, and leaves out one of its two objects. It believes the printer, not the command. What doesn't work is hidden or worked around on that printer until a new check says otherwise: a printer that won't start from here only gets its files sent, and a failed object pauses the print if leaving it out doesn't work. After a firmware update it asks you to check again.
- **Update from the app:** see [Updating](install.md#run-it-on-a-home-server-with-docker).
- **Less color waste:** **Best printer for this** shows for a print with several colors how much filament each printer would throw away while rinsing its nozzle. The order of the colors comes from the sliced file, so it is close, but the slicer decides in the end which color goes to which nozzle, and the tower is not counted. On the Queue page, **Group by color** puts prints that share a spool next to each other when that saves changes. Prints with a date stay first.
- **Dry filament before it's needed:** on the Filament page. Print Bench adds up how long each spool has been in the air, counts the humidity of its AMS, and counts a place called "Dry box" or "Sealed bag" as dry. Before a print with a start time, or one in the day plan, it tells you what to dry and from when. With an AMS 2 Pro, an AMS HT or the one in the H3C it can also start by itself, only if you switch that on, only while the printer is free, and only at a temperature that everything loaded there stands.
- **Learn from failures:** on the Statistics page. When the same model fails twice in a row, or a filament keeps failing on a printer, it suggests one change: a brim, supports, a warmer bed, a slower first layer and so on, by the reason you gave. **Slice and queue** prints it again with only that changed. If it comes out well the change is used from then on for that model or filament on that printer, and it is dropped if it fails again. A single good print is a good sign, not proof.

---

← [Install and update](install.md) · [Back to the front page](../README.md) · [On your phone](phone.md) →
