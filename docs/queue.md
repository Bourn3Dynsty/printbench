# Queue, planning and people

[Print Bench](../README.md) · [Install and update](install.md) · [Your printers](printers.md) · [On your phone](phone.md) · [Models, files and slicing](slicing.md) · **Queue, planning and people** · [Filament and shopping](filament.md) · [Connections and settings](connections.md)

Decide what prints where and when, and who may ask.

![Queue with requests to approve](pictures/queue.webp)

- [Queue](#queue)
- [Plan the day, ask, and check before you print](#plan-the-day-ask-and-check-before-you-print)
- [Overview and wall screen](#overview-and-wall-screen)
- [Projects](#projects)
- [People](#people)
- [Friends](#friends)
- [Statistics](#statistics)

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

## Plan the day, ask, and check before you print

- **My day:** Queue, **My day**. Say when you are home and when you sleep, for today or for every working day (**All your hours**). It lays out what to take off and start on every printer, at moments when someone is there: short prints while you are home, long ones for the night. It counts what is loaded, cheap power and deadlines, and names what would be late or can't be planned. It is a plan: nothing starts from it until you press **Start** or **Set it** and confirm the bed. With the reminder on, you get one alert half an hour before you leave or go to sleep, if there is something to start.
- **Ask your workshop:** on the overview, or from the search (Ctrl+K). "Can I finish 12 brackets in black PETG by Friday?", "How much PETG do I have?", "When is everything done?", "What should I start next?", "What do 8 brackets cost?". The answers come from your files, queue, spools and hours. A question it can't read goes to Claude if you set a key for that; the sums are still done by Print Bench.
- **Check this first:** the window that starts a print shows how often prints like it come out well on that printer, and warns about what went wrong before, a worn nozzle, damp filament or maintenance that is due, with what to do about it. Little history counts for little.
- **Best printer for this:** in a file's menu. Time, cost, chance and waiting time side by side. A sliced file only runs on the model it was sliced for. To compare different models, slice the same thing for each and keep the name the same (`Bracket.gcode.3mf`, `Bracket v2.gcode.3mf` or `Bracket H2C.gcode.3mf`).
- **Use up leftovers:** the Filament page matches spools with 250 g or less to files that fit, and finds the mix that uses the most of the spool. Only prints with one filament are counted.
- **Part passport:** in History, open a print and choose **Label for the part**. The printed code opens the part's page: photo, printer, filament, settings and **Print again**. It keeps working after the file or the spool is deleted. Make labels at the address your phone uses, because the code contains that address. Opening one asks for the usual sign-in.

## Overview and wall screen

**Overview** lists what would keep your printers busy: prints that can start, filament to load so that waiting prints can run, projects with missing prints, late prints, low spools and maintenance. **Open the wall screen** shows every printer in large type, for a tablet or TV in the workshop.

Press **Ctrl+K** or **/** to search printers, files, spools, projects and past prints.

## Projects

A project is a set of files and how many good prints you need of each, with a deadline and a customer if you like. **Queue the missing** puts what is still needed in the shared queue. A failed print counts as missing again. The project page adds up what it costs and suggests a price.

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

## Statistics

**Statistics** shows prints, success rate, print time and filament over 30 days, 90 days, 12 months or all time, by printer and by material. You can download everything as a CSV file. Under **Settings**, fill in what filament, electricity and wear cost to see what prints cost. A spool can have its own price. Each print keeps the cost it had when it ended. Older prints use today's prices.

**Day by day** is a calendar of the last year: the darker the square, the more was printed. **Records** has the longest print, the busiest day and the most prints in a row without a failure, and **Success by length of print** shows whether long prints fail more.

Open a print under **History** to correct its result or say why it failed. Statistics adds the reasons up.

**Real print times:** each printer learns, from its last 20 finished prints, how long prints really take there against what the slicer said (heating, leveling, filament changes and its own speed). The queue, its timeline and the start window use that, and **Statistics**, **By printer** shows it as **Real time vs slicer** (for example +12%). It needs 3 finished prints of files in **Files**.

**Compare prints:** under **History**, tick 2 to 5 prints and press **Compare** to see them side by side: result, printer, who started it, how long it took, filament, cost, energy, printer errors, and the slicer settings of each file (layer height, temperatures, plate, walls, infill, speeds, supports and more). Rows that differ are highlighted, and **Only what differs** hides the rest. Useful to see what changed between the print that worked and the one that didn't.

**Filament trends** show, for each material, how much went into prints and whether that is going up or down compared with the time before, how many of those prints finished, how much went into prints that failed or were cancelled, what it cost, and how many days what you have on hand lasts at the pace of the last 30 days.

**AI advice:** with the Anthropic API key from the Shop page, open a print under **History** and press **Ask the AI why it failed** (or how to improve a print that finished), with an optional question. Claude gets the printer, the result and where it stopped, what the printer reported, the filament and spool (and when it was dried), the key slicer settings of the file, how this printer did lately and the last camera picture, and answers with likely causes, steps to try and slicer settings to change. With **After a failed print, ask the AI** on (in the AI settings), this happens by itself and the advice is sent as an alert or text, at most 10 times a day. One answer costs roughly 2 to 8 US cents. Check the advice against what you see; it can be wrong.

It counts prints Print Bench saw end. Prints started from a slicer count too, but their filament use is often unknown, and the page says how many of those there are. A stopped print counts for the share it finished, so the weight is an estimate.

---

← [Models, files and slicing](slicing.md) · [Back to the front page](../README.md) · [Filament and shopping](filament.md) →
