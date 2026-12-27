<p align="center">
  <img src="public/logo.svg" alt="Print Bench logo" width="96" />
</p>

<h1 align="center">Print Bench</h1>

<p align="center">
  <strong>One app for a Snapmaker U1 and every Bambu Lab printer, in your browser and on your phone.</strong>
  <br />
  Runs on your own server with Docker or on a Windows PC. No Print Bench account, no monthly fee.
</p>

<p align="center">
  <img src="docs/pictures/printers.webp" alt="The Printers page: four printers side by side, each with its live camera, progress, temperatures and controls" width="900" />
  <br />
  <em>Every picture here is the real app with pretend printers: the camera views are drawn and the numbers are made up.</em>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#see-it-work">See it work</a> ·
  <a href="#supported-printers">Printers</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#how-it-fits-together">How it fits together</a> ·
  <a href="#what-it-takes">What it takes</a> ·
  <a href="#guides">Guides</a>
</p>

> **Only partly tested on real printers.** Status, filament, hotends, cameras and saving a small test file were checked on a real H2C or H3C, and a phone alert was sent through a real push service. Starting prints, controls, drying and firmware updates have only been tested against simulated printers, and so has everything on the other models. The numbers those use come from Bambu Studio's own files and Bambu's firmware pages. Follow [First print](docs/printers.md#first-print) and stay next to the printer.

## Quickstart

### 1. Start it

**On a home server** with Docker, the Compose plugin and git, on the same network as the printers:

```
git clone https://github.com/Bourn3Dynsty/printbench.git print-bench
cd print-bench
docker compose up -d --build
docker compose logs
```

The log shows a **setup code**. Open `http://<your server's address>:8484`, enter the code and choose a password.

**On a Windows PC:** install [Node.js](https://nodejs.org) 22.13 or newer, download this repository, double-click `Start Print Bench.cmd` and open http://localhost:8484.

**Just looking?** With Node.js, `npm install` and `npm run demo` start it with pretend printers at http://localhost:8485.

### 2. Add your printers

On a Bambu printer, turn on **LAN Only** mode and then **Developer Mode**, and put in its memory card or USB stick. This disconnects it from Bambu's cloud, so Bambu Handy stops working for it. A Snapmaker U1 needs nothing special.

Then choose **Add printer**. Print Bench looks for printers on your network, checks each one and says what to fix. [Step by step](docs/printers.md#set-up-the-printers)

### 3. Add what you need

| You want | Do this |
|---|---|
| It on your phone, also away from home | `docker compose --profile phone up -d`, then [follow these steps](docs/phone.md#your-phone-with-a-server) |
| Slicing on the server | `docker compose --profile slicer up -d --build` ([more](docs/slicing.md#slice-from-the-app)) |
| Slicing on your desktop instead | **Settings**, **Your desktop**, **Connect a desktop** ([more](docs/slicing.md#your-desktop-slice-there-print-from-the-server)) |
| An app for Windows or Android | **Settings**, **Apps for Windows and Android** ([more](docs/install.md#the-apps-for-windows-and-android)) |
| A newer version | `git pull`, then the `docker compose` command you use, with `--build`, or [an **Update now** button](docs/install.md#run-it-on-a-home-server-with-docker) |

## See it work

### From a model to a print

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/pictures/slice.gif" alt="Opening a planter, seeing the settings that came with it, slicing it and getting the result in 3D" width="375" />
      <br />
      <strong>1. Slice it the way it was made</strong>
      <br />
      <sub>A 3MF brings its layer height, walls, infill, supports and brim along.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/pictures/layers.gif" alt="Dragging through the layers of a sliced planter in 3D" width="375" />
      <br />
      <strong>2. Look through every layer</strong>
      <br />
      <sub>In 3D and in the colors it will have, before you spend filament on it.</sub>
    </td>
  </tr>
</table>

### From your phone

<table>
  <tr>
    <td align="center" width="38%">
      <img src="docs/pictures/phone.gif" alt="On a phone: tap Print, choose the printer, check the filament and the bed on camera, and start" width="280" />
    </td>
    <td>
      <strong>3. Tap Print</strong>
      <br /><br />
      Pick the printer, check the filament for each slot, and look at the bed on the live camera before you start.
      <br /><br />
      <strong>Matches filament by itself.</strong> The best slot for each color is already chosen.
      <br /><br />
      <strong>Tells you what it knows.</strong> How often prints like this come out well, and what is due for maintenance.
      <br /><br />
      <strong>Follows along.</strong> After starting, you land on the printer with its camera.
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/pictures/phone.webp" alt="Five phone screens: all printers, one printer, starting a print, filament in the AMS, and the queue" width="860" />
</p>

### All cameras on one page

<p align="center">
  <img src="docs/pictures/cams.gif" alt="Live camera views of several printers at once" width="860" />
</p>

### The rest of the workshop

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/pictures/files.webp" alt="Files with pictures and Print buttons" width="375" /><br /><strong>Files</strong><br /><sub>Sorted in folders, one tap from printing.</sub></td>
    <td align="center" width="50%"><img src="docs/pictures/arrange.webp" alt="Plate editor with a planter and its saucer" width="375" /><br /><strong>Arrange</strong><br /><sub>Lay out the plate yourself.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/pictures/queue.webp" alt="Queue with requests to approve" width="375" /><br /><strong>Queue</strong><br /><sub>With requests from friends and family.</sub></td>
    <td align="center"><img src="docs/pictures/day.webp" alt="A day plan for five printers" width="375" /><br /><strong>My day</strong><br /><sub>Plans prints around when you are home.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/pictures/filament.webp" alt="Filament shelf with spools and amounts" width="375" /><br /><strong>Filament</strong><br /><sub>What is left, what it cost, how long it lasts.</sub></td>
    <td align="center"><img src="docs/pictures/shop.webp" alt="Shopping list for Polymaker, Bambu Lab and Amazon" width="375" /><br /><strong>Shop</strong><br /><sub>One list, sorted by store.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/pictures/stats.webp" alt="Statistics with a chart by day" width="375" /><br /><strong>Statistics</strong><br /><sub>Time, success, filament and cost.</sub></td>
    <td align="center"><img src="docs/pictures/home.webp" alt="Overview with to-do list and printers" width="375" /><br /><strong>Overview</strong><br /><sub>What needs you now.</sub></td>
  </tr>
</table>

## Supported printers

| Printers | Needs in it | Good to know |
|---|---|---|
| **Snapmaker U1** | Nothing | Also fine height, flow, bed map, macros and console |
| **Bambu Lab P1P, P1S, X1, X1C, X1E** | Memory card | They take each other's sliced files. Load and unload from here, with an AMS |
| **Bambu Lab A1 mini, A1, A2L** | Memory card | Load and unload from here, with an AMS. No first-layer check by camera, because the bed moves |
| **Bambu Lab P2S, H2S** | USB stick | Load and unload filament from here, with an AMS |
| **Bambu Lab X2D, H2D, H2D Pro, H2C** | USB stick | Load and unload filament on the printer's screen |
| **Bambu Lab P3C, H3C** | USB stick | Load and unload filament on the printer's screen |

All of them have the live camera, status and alerts, pause, resume and stop, temperatures, moving, the queue, starting a print from here, and slicing. [What each printer can do, line by line](docs/printers.md#what-each-printer-can-do)

## What it does

| | |
|---|---|
| **Watch and control** | Every printer on one page, what each is doing right now, skipping one failed object, firmware updates, and [step-by-step help with errors](docs/phone.md#print-from-your-phone-like-bambu-handy) |
| **Find and slice** | [MakerWorld and Printables search](docs/phone.md#print-from-your-phone-like-bambu-handy), links people send you, [slicing without opening the slicer](docs/slicing.md#slice-from-the-app), and sending from [OrcaSlicer, PrusaSlicer or Cura](docs/slicing.md#send-prints-from-your-slicer) |
| **Plan** | [A queue](docs/queue.md#queue) that suggests the best printer, deadlines, [a day plan](docs/queue.md#plan-the-day-ask-and-check-before-you-print), and starts at a set time |
| **Filament** | [What is left on every spool](docs/filament.md#track-your-filament), [barcode scanning](docs/filament.md#filament-nozzles-power-and-quotes), drying before it's needed, and [ordering](docs/filament.md#shop-parts-and-filament) from Bambu Lab, Polymaker, Amazon and more |
| **Tell you** | [Alerts on your phone](docs/phone.md#alerts), by email, text, [Discord, Slack or ntfy](docs/phone.md#text-messages-and-discord-slack-ntfy-or-another-program), and an evening summary |
| **Share** | [Separate sign-ins](docs/queue.md#people) for the people around you, and [private links for friends](docs/queue.md#friends) who want something printed |
| **Connect** | [Home Assistant, smart plugs, status lights](docs/connections.md#smart-plugs-metrics-and-other-helpers), [Obico failure detection](docs/connections.md#failure-detection) and [AI assistants](docs/connections.md#ai-assistants-mcp) |

**The queue doesn't start the next print by itself.** You confirm that the bed is empty each time. The exceptions are a print you set to start at a certain time, after confirming the bed, and a printer with a plate changer or ejector that you [set up for it](docs/slicing.md#design-tune-rescue-and-sell).

## How it fits together

```mermaid
flowchart LR
  phone["Your phone<br>cameras, control, alerts"] --> server
  browser["Any browser at home"] --> server
  desktop["Your desktop<br>slicing, new downloads"] --> server
  server["Print Bench<br>on your server or PC"] --> bambu["Bambu Lab printers"]
  server --> u1["Snapmaker U1"]
```

The server runs day and night and looks after the printers. Your desktop or the server does the slicing. Print Bench talks to the printers over your home network, not through a cloud.

## What it takes

| | |
|---|---|
| **To run it** | A Linux server with Docker, or a Windows PC that stays on |
| **To slice** | Bambu Studio for the Bambu printers and Snapmaker Orca for the U1, on the server or on your PC |
| **Away from home** | [Tailscale](https://tailscale.com) or a VPN into your home network. Never forward the port through your router |
| **Optional: Claude** | Your own Anthropic API key, for error help, fixing models that won't slice, and ideas for what to print. Most answers cost a few cents. The app works without it |
| **Optional: Bambu Lab account** | To fetch print profiles from MakerWorld |
| **Your data** | Stays on your machine, in the `data` volume or folder. It holds your printers' access codes, so never share it |

## Guides

| Guide | What is in it |
|---|---|
| [Install and update](docs/install.md) | Docker, Windows, moving from a PC to a server, updating, the Windows and Android apps |
| [Your printers](docs/printers.md) | Adding them, the first print, what each model can do, control, firmware, maintenance |
| [On your phone](docs/phone.md) | Reaching it from anywhere, alerts, printing like in Bambu Handy, text messages |
| [Models, files and slicing](docs/slicing.md) | Slicing, arranging the plate, your desktop, sending from a slicer, designing parts |
| [Queue, planning and people](docs/queue.md) | Queue, day plan, projects, sign-ins, friends, statistics |
| [Filament and shopping](docs/filament.md) | Spools, scanning, Spoolman, nozzle wear, deals, carts |
| [Connections and settings](docs/connections.md) | Smart plugs, Home Assistant, AI assistants, failure detection, the menu, tests |

## Development

`npm test` runs the app against simulated printers, `npm run demo` starts it with pretend ones, and `npm run apps` builds the Windows and Android apps. Other people's work used here is listed in [THIRD-PARTY.md](THIRD-PARTY.md).
