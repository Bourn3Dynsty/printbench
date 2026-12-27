// Runs the app with four pretend printers, so you can try it without touching real ones.
// Uses its own temporary data; nothing here reaches your printers or your real setup.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { MODELS, shortName } from '../lib/models.js';
import { createApp } from '../server.js';
import { Slicer } from '../lib/slice.js';
import { STARTERS } from '../public/partkit.js';
import { Launcher } from '../lib/launch.js';
import { hookStl, planter3mf } from './shape.js';
import { Tailscale, Autostart } from '../lib/access.js';
import { videoClip, jpegs } from './camsim.js';
import { bambuSim, u1Sim, make3mf, makeGcode, drawPng, paths, FRAMES } from './sims.js';

// The shops' pages are kept for a day, so starting the demo often doesn't ask them every time.
const pages = path.join(os.tmpdir(), 'printbench-demo-pages');
fs.mkdirSync(pages, { recursive: true });
const kept = async (url, o) => {
  const f = path.join(pages, url.replace(/[^a-z0-9]+/gi, '_').slice(-120));
  if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 864e5) return new Response(fs.readFileSync(f));
  const r = await fetch(url, o), body = await r.text();
  if (r.ok) fs.writeFileSync(f, body);
  return new Response(body, { status: r.status });
};
const port = Number(process.env.PORT) || 8485;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printbench-demo-'));
// Stopped the hard way, a demo leaves its folder behind. Those from before today go now.
for (const n of fs.readdirSync(os.tmpdir())) if (/^printbench-demo-\w{6}$/.test(n)) { const old = path.join(os.tmpdir(), n); try { if (Date.now() - fs.statSync(old).mtimeMs > 864e5) fs.rmSync(old, { recursive: true, force: true }); } catch { /* still in use */ } }

/** A plain picture of a shaded ball, to stand in for a slicer preview. */
const picture = ([r, g, b]) => drawPng(200, (x, y) => {
  const dx = (x - 100) / 70, dy = (y - 100) / 70, q = dx * dx + dy * dy; if (q >= 1) return null;
  const l = Math.max(0.25, (Math.sqrt(1 - q) - dx * 0.5 - dy * 0.6) / 1.3); return [r * l, g * l, b * l].map(v => Math.min(255, v));
});
/** A plate from above with round parts on it, and the same with a color for each: [number, x, y, radius]. */
const discs = list => { const on = (x, y) => list.find(([, a, b, s]) => (x - a) ** 2 + (y - b) ** 2 < s * s); return { top: drawPng(512, (x, y) => (on(x, y) ? [60, 130, 220] : null)), pick: drawPng(512, (x, y) => { const o = on(x, y); return o ? [o[0] % 256, o[0] >> 8, 0] : null; }) }; };

const clip = await videoClip();
const sims = {}, dataDir = path.join(dir, 'data');
for (const k of ['x1c', 'h2c', 'h3c']) sims[k] = await bambuSim({ serial: k.toUpperCase() + 'DEMO', secret: 'demo', product: `Bambu Lab ${{ x1c: 'X1 Carbon' }[k] || k.toUpperCase()}`, frame: FRAMES[k], uploads: path.join(dir, k), clip });
const u1 = await u1Sim({ pictures: await jpegs() });
// Looking for printers is pretend too: nothing on your network is contacted.
// A pretend Claude for the demo: it "finds" one Amazon listing per filament, marked (demo), with a made-up product number.
const demoAi = { env: { ANTHROPIC_API_KEY: 'demo' }, sdk: async () => ({ default: class { constructor() { this.beta = { messages: { create: async r => {
  await new Promise(ok => setTimeout(ok, 3000));
  if (r.tools?.some(t => t.name === 'report_help')) return { stop_reason: 'tool_use', usage: { input_tokens: 9000, output_tokens: 1100, server_tool_use: { web_search_requests: 2 } }, content: [{ type: 'tool_use', id: 'h', name: 'report_help', input: {
    summary: '(Demo answer) The AMS motor for slot B4 had to pull harder than it is allowed to. With a nearly empty spool that has no tag, the most likely cause is the spool itself dragging, not the tubes.',
    meaning: 'Each AMS slot measures how much current its feed motor needs to pull filament. Above a limit it stops and raises this alert, to avoid grinding the filament.',
    now: 'Pause is already on. Lift the B4 spool, check it turns freely and that the filament is not crossed under itself, push it back on its rollers, then resume on the printer.', resume: 'after_fix',
    causes: [{ cause: 'The spool drags on the rollers', likelihood: 'high', why: 'A cardboard or refill spool near its end is light and often tips sideways and rubs.' }, { cause: 'Tangled filament on the spool', likelihood: 'medium', why: 'Common when the end of a spool was let go once.' }, { cause: 'A kinked or worn PTFE tube from slot 4 to the hub', likelihood: 'low', why: 'Other slots in the same AMS feed fine.' }],
time: '10 to 15 minutes', need: ['Side cutters', 'A flashlight'], safe: 'Switch the printer off before you take a tube off.',
    steps: [{ step: 'Spin the B4 spool by hand', where: 'printer', do: ['Open the lid of AMS B.', 'Turn the spool in slot 4, at the right, with one finger.', 'Look for a loop of filament that runs under another one.'], check: 'It turns with a light touch and no scraping.', if_not: 'Put the filament on a plastic spool.', act: 'none' }, { step: 'Unload and reload B4', where: 'printer', do: ['Unload slot 4 on the screen.', 'Cut 5 cm off the end, at a slant.', 'Push it back in until the motor takes it.'], check: 'It loads without the motor stalling.', if_not: 'Go on to the tube.', act: 'none' }, { step: 'Check the B4 tube', where: 'printer', do: ['Switch the printer off.', 'Press the ring at the hub and pull the tube out.', 'Feel along it for a bend or a bulge.'], check: 'Filament slides through by hand.', if_not: 'Replace the tube.', act: 'none' }],
    prevent: ['Put refills on a plastic reusable spool', 'Keep the tubes between AMS and buffer short and in gentle curves', 'Swap spools under about 50 g before a long print'],
    sources: [{ title: 'AMS feed resistance too high, Bambu wiki', url: 'https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/0701_2300_0002_0025' }] } }] };
  if (/could not be sliced\. Write a very detailed guide/.test(r.system || '')) return { stop_reason: 'end_turn', usage: { input_tokens: 2500, output_tokens: 1800 }, content: [{ type: 'text', text: JSON.stringify({ title: '(Demo answer) The helmet is too tall', about: 'It is 25 mm taller than this printer can reach.', time: '10 minutes', need: [], steps: [{ step: 'Slice it at 90%', where: 'app', do: ['Open the slicing window.', 'Set Size (%) to 90.'], check: 'The helmet is inside the plate.', if_not: 'Use 88.', act: 'slice' }] }) }] };
  if (/decide what to print/.test(r.system || '')) return { stop_reason: 'end_turn', usage: { input_tokens: 2500, output_tokens: 700 }, content: [{ type: 'text', text: JSON.stringify({ note: '(Demo answer) You have greens, white and orange, and you keep looking at planters.', ideas: [
    { title: 'Two-tone self-watering planter', why: 'Your green and white PLA together, building on your planter searches.', colors: ['PLA Basic', 'PolyTerra PLA'], search: 'self watering planter', printer: 'X1 Carbon' },
    { title: 'Cable clips in your desk colors', why: 'Quick and useful, and you printed clips before.', colors: [], search: 'cable clip', printer: '' },
    { title: 'Articulated dragon in orange PETG', why: 'A fun print for the orange PETG that is running low.', colors: [], search: 'articulated dragon', printer: 'H2C' }] }) }] };
  if (/about their own 3D printing workshop/.test(r.system || '')) return { stop_reason: 'end_turn', usage: { input_tokens: 2200, output_tokens: 120 }, content: [{ type: 'text', text: JSON.stringify({ kind: 'other', file: '', count: 0, material: '', color: '', by: '', answer: '(Demo answer) You printed mostly PLA lately, and the X1 Carbon did most of it.' }) }] };
  const say = x => ({ stop_reason: 'end_turn', usage: { input_tokens: 2500, output_tokens: 900 }, content: [{ type: 'text', text: JSON.stringify(x) }] });
  if (/You design simple functional parts/.test(r.system || '')) return say({ ...STARTERS[0], note: '(Demo answer) Screw it to the wall and hang the pipe in the hook.' });
  if (/You judge 3D printing test pieces/.test(r.system || '')) return say({ best: 3, sure: 'high', why: '(Demo answer) Step 3 has a straight bridge and no strings.', seen: 5 });
  if (r.output_config?.format) return { stop_reason: 'end_turn', usage: { input_tokens: 3500, output_tokens: 500 }, content: [{ type: 'text', text: JSON.stringify({ summary: '(Demo answer) The print most likely came loose from the plate early on: the first layer had too little grip for this PETG.', causes: [{ cause: 'Poor first-layer grip', likelihood: 'high', why: 'It stopped in the first fifth, which is when a part lets go.' }, { cause: 'Wet filament', likelihood: 'medium', why: 'No drying is noted for this spool.' }], fixes: [{ step: 'Clean the plate', detail: 'Warm water and dish soap, then do not touch it.' }, { step: 'Dry the spool', detail: '65 °C for 6 to 8 hours.' }, { step: 'Add a brim', detail: '5 mm is enough for tall parts.' }], settings: [{ setting: 'Brim type', now: 'No brim', suggest: 'Outer brim only, 5 mm', why: 'More grip at the edges.' }, { setting: 'Bed temperature (first layer)', now: '70', suggest: '75', why: 'PETG grips better a little warmer.' }], photo: '' }) }] };
  const asked = [...r.messages[0].content.matchAll(/^(\d+)\. (.+?) \(/gm)];
  return { stop_reason: 'tool_use', usage: { input_tokens: 18000, output_tokens: 900, server_tool_use: { web_search_requests: 4 } }, content: [{ type: 'tool_use', id: 't', name: 'report_offers', input: { offers: asked.map(([, n, title], i) => ({ target: +n, title: `${title} (demo)`, brand: 'Polymaker', color: title.split(' ').slice(-2).join(' '), link: `https://www.amazon.com/dp/B0DEMO${String(1000 + i)}`, price: 14.99 + i, grams: 1000, in_stock: true, rating: 4.6 - i / 10, ratings: 2400 - i * 300 })) } }] };
} } }; } static APIError = Error; } }) };
const m = new Manager({ dataDir, ai: demoAi, shops: { get: kept }, slicer: new Slicer({ launcher: new Launcher() }), firmware: { refresh: async () => false, of: k => (k === 'u1' ? null : { latest: k === 'h2c' ? '01.09.50.00' : '01.09.00.00', notes: 'https://wiki.bambulab.com/', downloads: 'https://bambulab.com/en/support/firmware-download/all' }) } });
m.find = async () => {
  await new Promise(r => setTimeout(r, 1500));
  return [{ maker: 'snapmaker', model: 'u1', name: 'Snapmaker U1', host: '192.168.1.40', serial: '', state: 'added' },
    { maker: 'bambu', model: 'x1c', name: 'Garage X1C', host: '192.168.1.41', serial: '00MPRETEND0001', state: 'new' },
    { maker: 'bambu', model: null, name: 'Office printer', host: '192.168.1.42', serial: '99XPRETEND0002', state: 'new' }];
};
// Each pretend printer listens on its own port, so each one is attached with its own settings.
const ids = {};
// All of them live on this computer, each on its own ports, also after one is edited.
const attach = m.attach.bind(m);
m.attach = p => { const sim = sims[p.serial.replace('DEMO', '').toLowerCase()]; m.driverOptions = { bambu: { mqttPort: sim?.mqttPort, ftpPort: sim?.ftpPort, rtspPort: sim?.rtspPort, camPort: sim?.camPort }, moonraker: { port: u1.port } }; attach(p); };
for (const [model, name] of [['u1', 'Snapmaker'], ['x1c', 'X1 Carbon'], ['h2c', 'H2C'], ['h3c', 'H3C']]) {
  ids[model] = m.savePrinter({ model, name, host: '127.0.0.1', serial: model.toUpperCase() + 'DEMO', secret: 'demo' });
}
// A second X1C, for printing one file on several printers.
sims.x1c2 = await bambuSim({ serial: 'X1C2DEMO', secret: 'demo', product: 'Bambu Lab X1 Carbon', frame: FRAMES.x1c, uploads: path.join(dir, 'x1c2'), clip });
// PRINTERS=a1,h2d adds more kinds to look at.
for (const k of (process.env.PRINTERS || '').split(',').filter(x => FRAMES[x] && !sims[x])) {
  sims[k] = await bambuSim({ serial: `${k.toUpperCase()}DEMO`, secret: 'demo', product: MODELS[k].name, frame: FRAMES[k], uploads: path.join(dir, k), ...(MODELS[k].cam === 'jpeg' ? { pictures: await jpegs() } : { clip }) });
  ids[k] = m.savePrinter({ model: k, name: shortName(k), host: '127.0.0.1', serial: `${k.toUpperCase()}DEMO`, secret: 'demo' });
}
ids.x1c2 = m.savePrinter({ model: 'x1c', name: 'X1 Carbon 2', host: '127.0.0.1', serial: 'X1C2DEMO', secret: 'demo' });
for (const [k, tags] of [['u1', ['Garage']], ['x1c', ['Garage', '0.4 mm']], ['x1c2', ['Office', '0.4 mm']], ['h3c', ['Office']]]) m.setTags(ids[k], tags);
const add = async (name, make) => { const t = path.join(dir, 'tmp'); await make(t); return m.addFile(t, name); };
const a = await add('Cable clip set.gcode.3mf', t => make3mf(t, { gcode: paths({ tools: [0, 2], layers: 120 }), thumb: picture([31, 111, 235]), plates: [{ filaments: [{ id: 1, type: 'PLA', color: '#1F6FEB', g: 20 }, { id: 3, type: 'PETG', color: '#E4572E', g: 10 }],
  objects: [[11, 'Clip, large'], [12, 'Clip, small'], [13, 'Clip, small']], ...discs([[11, 200, 230, 70], [12, 340, 190, 26], [13, 330, 300, 12]]) }] }));
const b = await add('Dragon, articulated.gcode', t => makeGcode(t, { gcode: paths({ layers: 90, cx: 135, cy: 135, r: 45, tools: [0, 2], turns: 1.4 }), thumb: picture([245, 124, 0]) }));
const c = await add('Planter, nine color.gcode.3mf', t => make3mf(t, { model: 'Bambu Lab H3C', gcode: paths({ layers: 140, cx: 160, cy: 160, r: 60 }), thumb: picture([67, 160, 71]) }));
// A few files that are on the printers already.
u1.uploads['Dragon, articulated.gcode'] = fs.readFileSync(m.filePath(b)); await makeGcode(path.join(dir, 'tmp')); u1.uploads['Gifts/Key ring.gcode'] = fs.readFileSync(path.join(dir, 'tmp')); fs.rmSync(path.join(dir, 'tmp'));
fs.copyFileSync(m.filePath(a), path.join(dir, 'x1c', 'Cable clip set.gcode.3mf'));
m.enqueue({ fileId: a, printerId: ids.x1c, plate: 1, copies: 2 });
m.enqueue({ fileId: b, printerId: ids.u1, plate: 1 });
m.enqueue({ fileId: c, printerId: ids.h3c, plate: 1 });
m.saveSpool({ name: 'Galaxy blue PLA', material: 'PLA', color: '#1F6FEB', total: 1000, remaining: 640, printerId: ids.x1c, slot: 0 });
m.saveSpool({ name: 'Orange PETG', material: 'PETG', color: '#E4572E', total: 1000, remaining: 85, printerId: ids.x1c, slot: 2 });
m.saveStock({ name: 'Hotend, 0.4 mm', count: 1, low: 1, place: 'Drawer 3', link: 'https://us.store.bambulab.com/products/bambu-hotend-x1c' });
m.saveSpool({ name: 'Bambu Lab PLA Basic Jade White', brand: 'Bambu Lab', material: 'PLA', color: '#FFFFFF', total: 1000, remaining: 120 });
for (const [name, brand, material, color, left, n, used] of [['Polymaker Panchroma Matte PLA Charcoal Black', 'Polymaker', 'PLA', '#3A3B3D', 1000, 4, 610], ['Polymaker PolyLite ASA White', 'Polymaker', 'ASA', '#F4F4F4', 730, 1, 270], ['Bambu Lab PETG HF Black', 'Bambu Lab', 'PETG', '#1C1C1E', 1000, 2, 350], ['Bambu Lab PLA Basic Bambu Green', 'Bambu Lab', 'PLA', '#00AE42', 410, 1, 590]]) {
  m.saveSpool({ name, brand, material, color, total: 1000, remaining: left, price: 19.99, place: 'Dry box 1' });
  for (let i = 1; i < n; i++) m.saveSpool({ name, brand, material, color, total: 1000, remaining: 1000, price: 19.99, place: 'Shelf' });
  m.db.run('INSERT INTO uses (at, spool_id, brand, name, material, color, grams) VALUES (?, NULL, ?, ?, ?, ?, ?)', Date.now() - 20 * 864e5, brand, name, material, color, used);
}
m.db.run('UPDATE uses SET cost = grams / 1000 * 19.99');
m.addHunt({ text: 'PLA Matte Charcoal Black', most: 18 }); m.addHunt({ text: 'PETG Black' });
// A friend with a link, a print menu, one request from the menu and one with a link.
for (const f of m.fileList().slice(0, 4)) m.offerFile(f.id, true);
const pal = m.addFriend({ name: 'Jordan' }), palRow = m.db.get('SELECT * FROM friends WHERE id = ?', pal.id);
m.friendAsk(palRow, { fileId: m.fileList().find(f => f.offer).id, copies: 2, color: 'Teal', note: 'For the shelf' });
for (const s of ['self watering planter', 'cable clip']) m.noteSearch('', 'search', s);
m.noteSearch('', 'model', 'Articulated Crystal Dragon');
m.friendAsk(palRow, { link: 'https://makerworld.com/en/models/12345', text: 'Headphone hook' });
process.env.DEMO_FRIEND = pal.link;
m.saveSpool({ name: 'Matte black PLA', material: 'PLA', color: '#222222', total: 1000, remaining: 1000 });

m.savePrefs({ price: 22, kwh: 0.28, labor: 25, markup: 20, machines: { [ids.u1]: [120, 0.2], [ids.x1c]: [110, 0.35], [ids.h2c]: [180, 0.5], [ids.h3c]: [190, 0.6] } });
// A pretend past, so History and Statistics have something to show.
let dice = 7; const roll = n => { dice = (dice * 16807) % 2147483647; return dice % n; };
const THINGS = [['Cable clip set', 'PLA', 30, 90], ['Dragon, articulated', 'PLA', 84, 410], ['Shelf bracket', 'PETG', 62, 190], ['Gearbox housing', 'ABS', 145, 520], ['Phone stand', 'PLA', 41, 130], ['Drawer divider', 'PETG', 96, 300], ['Seal ring', 'TPU', 12, 55], ['Planter', 'PLA', 210, 640]];
for (let day = 200; day > 0; day--) for (let k = roll(day > 120 ? 3 : 4); k > 0; k--) {
  const [name, type, g, min] = THINGS[roll(THINGS.length)], id = Object.values(ids)[[0, 1, 1, 2, 2, 3][roll(6)]], x = roll(20), status = x < 17 ? 'done' : x < 19 ? 'failed' : 'cancelled', pc = status === 'done' ? 100 : 10 + roll(80);
  const ended = Date.now() - day * 864e5 + roll(9) * 36e5;
  m.db.run("INSERT INTO jobs (printer_id, name, status, created, started, ended, progress, grams, materials) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", id, name, status, ended, Math.round(ended - min * 6e4 * pc / 100), ended, pc, g, JSON.stringify([[type, g * pc / 100]]));
}

const DAY = 864e5, eve = d => { const x = new Date(Date.now() + d * DAY); x.setHours(23, 59, 0, 0); return +x; };
const desk = m.saveProject({ name: 'Desk organizer', customer: 'Sam', note: 'Blue, with orange clips. Add felt pads.', due: eve(1), minutes: 45, extra: 6.5 }), gift = m.saveProject({ name: 'Birthday dragons', due: eve(6), minutes: 20 });
m.savePart(desk, { fileId: a, plate: 1, need: 6 }); m.savePart(gift, { fileId: b, plate: 1, need: 3 });
const [deskPart] = m.partList(desk);
for (const [i, st] of ['done', 'done', 'failed', 'done'].entries()) m.db.run("INSERT INTO jobs (printer_id, file_id, plate, name, status, created, started, ended, progress, grams, materials, part_id) VALUES (?, ?, 1, 'Cable clip set', ?, ?, ?, ?, ?, 30, ?, ?)", ids.x1c, a, st, Date.now(), Date.now() - (30 - i * 5) * 36e5, Date.now() - (28.5 - i * 5) * 36e5, st === 'done' ? 100 : 62, '[["PLA",20],["PETG",10]]', deskPart.id);
m.queueProject(gift);

// Models to slice, and programs and people that may connect.
for (const [name, folder, note] of [['Wall hook.stl', 'Home', 'PETG, 4 walls'], ['Planter, nine color.3mf', 'Garden', ''], ['Gearbox housing.step', 'Workshop', 'ABS, dry it first']]) {
  const t = path.join(dir, 'model');
  if (name.endsWith('.3mf')) await make3mf(t, { sliced: false, thumb: null, shape: planter3mf() }); else fs.writeFileSync(t, name.endsWith('.stl') ? hookStl() : 'ISO-10303-21;\n'.repeat(4000));
  await m.addAny(t, name, folder); if (note) m.editShape(m.shapeList()[0].id, { folder, note });
}
// Tuned filament, a test that waits for its result, a design with its sizes, and orders from a shop.
const tuned = m.tuneKey(ids.x1c, 0);
m.db.run('INSERT INTO tunes (printer_id, key, label, material, heat, flow, shrink, wall, hole, at) VALUES (?, ?, ?, ?, 215, 0.97, 99.7, 0.02, 0.08, ?)', ids.x1c, tuned.key, tuned.label, tuned.material, Date.now() - 5 * DAY);
m.db.run("INSERT INTO tests (kind, printer_id, key, label, material, levels, created, file_id) VALUES ('heat', ?, ?, ?, ?, '[230,220,210,200,190]', ?, ?)", ids.h2c, 'polymaker|petg', 'Polymaker PETG', 'PETG', Date.now(), a);
await m.saveDesign({ design: STARTERS[0], values: {} }, picture([59, 130, 246]));
const out8 = d => new Date(Date.now() - d * DAY).toLocaleDateString('en-US');
m.importOrders(`Sale Date,Item Name,Quantity,Price,Order ID,Variations,Currency,Order Shipping,SKU
${out8(3)},Cable clips set of three,2,9.50,3301447,Color:Blue,USD,4.20,CLIP
${out8(1)},Articulated dragon,1,24.00,3301502,Color:Orange,USD,5.10,DRAGON
${out8(1)},Gift card,1,3.00,3301502,,USD,0,CARD
${out8(0)},Nine color planter,1,32.00,3301533,,USD,7.90,PLANT`);
const line8 = t => m.db.get('SELECT id FROM order_lines WHERE title LIKE ?', t).id;
m.linkWare(line8('Cable%'), { fileId: a, plate: 1, each: 1 }); m.linkWare(line8('Gift%'), { none: true });
m.addKey({ name: 'OrcaSlicer on the workshop PC', kind: 'slicer' }); m.addKey({ name: 'PrusaSlicer', kind: 'slicer', printerId: ids.u1 }); m.addKey({ name: 'Home Assistant', kind: 'read' });

const why = ['Came off the bed', 'Spaghetti', 'Clogged nozzle', 'Came off the bed', ''];
m.db.all("SELECT id FROM jobs WHERE status = 'failed'").forEach((j, i) => m.db.run('UPDATE jobs SET reason = ? WHERE id = ?', why[i % why.length], j.id));
m.fileInto(a, 'Workshop'); m.fileInto(b, 'Gifts'); m.fileInto(c, 'Garden');
m.addWaiting({ fileId: a, plate: 1, copies: 3, note: 'For the desk under the window' });
m.addWaiting({ fileId: b, plate: 1 });
m.addWaiting({ fileId: a, plate: 1, tag: 'Office' });
m.addWaiting({ fileId: c, plate: 1, due: eve(0) });
for (const [model, name, hours, days, ago] of [['x1c', 'Clean and grease the rails', 60, null, 45], ['x1c', 'Clean the build plate', 25, null, 4], ['u1', 'Check the belts', 500, 180, 100], ['h2c', 'Clean the nozzle and check for wear', 150, null, 60], ['h3c', 'Check the air filter', null, 90, 80]]) {
  m.saveCare({ printerId: ids[model], name, hours, days });
  m.db.run('UPDATE care SET since = ? WHERE id = (SELECT MAX(id) FROM care)', Date.now() - ago * 864e5);
}
m.careDone(m.careList().find(x => x.name === 'Clean the build plate').id, 'Washed with dish soap');
// A day of made-up activity, and a few things only newer printers report.
for (const [model, list] of Object.entries({
  x1c: [['offline', 19], ['idle', 18.5], ['preparing', 9], ['printing', 8.8, '', 'Cable clip set'], ['paused', 7.5, 'Filament ran out', 'Cable clip set'], ['printing', 7.2, '', 'Cable clip set'], ['finished', 6, '', 'Cable clip set'], ['working', 2, 'Changing filament: purging old filament'], ['idle', 1.9]],
  h2c: [['idle', 20], ['preparing', 2, '', 'Gearbox housing'], ['printing', 1.8, '', 'Gearbox housing']], u1: [['finished', 11, '', 'Dragon, articulated'], ['working', 3, 'Calibrating print head offsets'], ['idle', 2.6]], h3c: [['cancelled', 14, '', 'Planter'], ['idle', 5]],
})) {
  m.db.run('DELETE FROM events WHERE printer_id = ?', ids[model]); m.marks.delete(ids[model]);
  for (const [state, ago, why = '', name = ''] of list) m.db.run('INSERT INTO events (printer_id, at, state, why, name) VALUES (?, ?, ?, ?, ?)', ids[model], Date.now() - ago * 36e5, state, why, name);
}
sims.x1c.push({ wifi_signal: '-48dBm' }); sims.h2c.push({ wifi_signal: '-66dBm' }); sims.h3c.push({ wifi_signal: '-55dBm', stat: '46A58008', upgrade_state: { new_version_state: 1 }, fun2: '20', ams: { ams: [{ id: '32', info: '6', zone_info: [{ zone_id: 0, zone_slots: [5, 7], dry_time: 214, dry_sf_reason: [6] }] }] } });
// One printer shows an AMS alert, so the AI help can be tried.
sims.x1c2.push({ hms: [{ attr: 0x07012300, code: 0x00020025 }] });
sims.x1c.push({ fun2: '20', ams: { ams: [{ id: '0', info: '3', dry_time: 0, dry_sf_reason: [] }] } });
// An hour of made-up temperatures, so the charts are not empty.
for (const id of Object.values(ids)) m.temps.set(id, [...Array(355)].map((_, i) => {
  const hot = i > 60 && i < 250, up = Math.min(1, (i - 60) / 18), down = Math.exp(-(i - 250) / 40), k = hot ? up : i >= 250 ? down : 0;
  return [Date.now() - (355 - i) * 1e4, Math.round(24 + 196 * k + (hot && up === 1 ? Math.sin(i) : 0)), Math.round(23 + 37 * k), id === ids.u1 ? null : Math.round(24 + 11 * (i > 60 ? Math.min(1, (i - 60) / 150) : 0))];
}));

// A filament that fails more than the others, two copies of a file, known barcodes, nozzles and cheap hours.
m.db.run("UPDATE jobs SET status = 'failed', progress = 12, reason = 'Came off the bed' WHERE ended IS NOT NULL AND materials LIKE '%ABS%' AND id % 2 = 0 AND ended > ?", Date.now() - 90 * DAY);
{
  const t = path.join(dir, 'tmp'); fs.copyFileSync(m.filePath(b), t); await m.addFile(t, 'Dragon, articulated (1).gcode'); makeGcode(t, { thumb: picture([245, 124, 0]) }); await m.addFile(t, 'Dragon, articulated v2.gcode');
  m.db.run('UPDATE files SET added = ? WHERE id = ?', Date.now() - 300 * DAY, c);
}
m.saveCode({ code: '6975337031236', what: 'filament', filament: { name: 'Polymaker PolyLite PETG Teal', brand: 'Polymaker', material: 'PETG', color: '#0E8C8C', total: 1000, empty: 140, price: 21.99 } });
for (const [at, kind, size, used, rough] of [[0, 'brass', 0.4, 9.4, 160], [1, 'hardened', 0.6, 6, 900], [2, '', 0, 2.1, 0]]) { try { m.saveNozzle(ids.u1, at, { kind, size, used }); m.db.run('UPDATE nozzles SET rough = ?, hours = ? WHERE printer_id = ? AND tool = ?', rough, used * 31, ids.u1, at); } catch (e) { console.error(`Nozzles: ${e.message}`); } }
m.setCheap({ on: true, from: `${String((new Date().getHours() + 3) % 24).padStart(2, '0')}:00`, to: `${String((new Date().getHours() + 11) % 24).padStart(2, '0')}:00`, price: 0.11, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });

// Prints of all sizes for the day plan, the same bracket sliced for two printers, and spools with a little left.
{
  const t = path.join(dir, 'tmp'), one = (type, color, g, seconds, objects) => ({ plates: [{ filaments: [{ id: 1, type, color, g }], seconds, objects }], thumb: picture([90, 90, 100]) });
  const put = async (name, model, ...a) => { await make3mf(t, { model, ...one(...a) }); return m.addFile(t, name); };
  const four = [[21, 'Shelf bracket'], [22, 'Shelf bracket'], [23, 'Shelf bracket'], [24, 'Shelf bracket']];
  const x1 = await put('Shelf bracket.gcode.3mf', 'Bambu Lab X1 Carbon', 'PETG', '#1C1C1E', 62, 11400, four); await put('Shelf bracket v2.gcode.3mf', 'Bambu Lab H2C', 'PETG', '#1C1C1E', 60, 9000, four);
  const big = await put('Gearbox housing.gcode.3mf', 'Bambu Lab X1 Carbon', 'PLA', '#1F6FEB', 145, 31200), ring = await put('Key ring.gcode.3mf', 'Bambu Lab X1 Carbon', 'PLA', '#FFFFFF', 18, 2400); await put('Cable tie.gcode.3mf', 'Bambu Lab X1 Carbon', 'PETG', '#E4572E', 26, 3000);
  m.addWaiting({ fileId: x1, plate: 1, copies: 2, due: eve(1) }); m.addWaiting({ fileId: big, plate: 1 }); m.addWaiting({ fileId: ring, plate: 1, copies: 2 });
  m.setDay({ on: true, up: '07:00', leave: '08:30', back: '18:00', sleep: '23:00', work: [1, 2, 3, 4, 5], tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
}

// A pretend timelapse on one print: the simulated camera's pictures, squeezed into a moment.
{
  const j = m.db.get('SELECT * FROM jobs WHERE part_id = ? ORDER BY id DESC LIMIT 1', deskPart.id), pics = await jpegs(), fd = m.filmDir(j.id);
  fs.mkdirSync(fd, { recursive: true });
  for (let i = 0; i < 45; i++) fs.writeFileSync(path.join(fd, `f${String(i).padStart(5, '0')}.jpg`), pics[i % pics.length]);
  m.endFilm(j).catch(e => console.error(e.message));
}

// Pretend prints move along one percent at a time.
setInterval(() => {
  for (const s of Object.values(sims)) {
    const st = s.state;
    if (st.gcode_state === 'PREPARE') s.push({ gcode_state: 'RUNNING', total_layer_num: 120, mc_remaining_time: 90, nozzle_temper: 219, nozzle_target_temper: 220, bed_temper: 60, bed_target_temper: 60 });
    else if (st.gcode_state === 'RUNNING') {
      const pc = st.mc_percent + 1;
      s.push(pc >= 100 ? { gcode_state: 'FINISH', mc_percent: 100 } : { mc_percent: pc, layer_num: Math.round(st.total_layer_num * pc / 100), mc_remaining_time: Math.max(1, st.mc_remaining_time - 1) });
    }
  }
  const ps = u1.objects.print_stats;
  if (!u1.objects.exclude_object.objects.length) u1.objects.exclude_object.objects = [['HEAD', 100, 150, 30], ['WING_L', 60, 90, 18], ['WING_R', 150, 90, 18]].map(([name, x, y, r]) => ({ name, center: [x, y], polygon: Array.from({ length: 7 }, (_, n) => [x + r * Math.cos(n), y + r * Math.sin(n)]) }));
  if (ps.state === 'printing') {
    const f = u1.objects.virtual_sdcard.progress = Math.min(1, u1.objects.virtual_sdcard.progress + 0.01);
    u1.objects.display_status.progress = f;
    if (f >= 1) { ps.state = 'complete'; u1.objects.virtual_sdcard.progress = 0; }
  }
}, 3000);

// Phone access is pretend here too, so the demo never changes your real Tailscale or Startup folder.
let shared = false;
const tailscale = new Tailscale(port + 2, async args => {
  if (args[0] === 'status') return JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'demo-pc.example.ts.net.' } });
  if (args[1] === 'status') return shared ? JSON.stringify({ Web: { 'demo-pc.example.ts.net:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${port + 2}` } } } } }) : '{}';
  shared = args[1] === '--bg';
  return '';
});
// Two models that would not slice: one Claude got to work, and one it can only offer something for.
const boxes = m.shapeList();
if (boxes.length) {
  const job = more => ({ shapeId: boxes[0].id, model: 'x1c', printerId: ids.x1c, error: '', fileId: null, at: Date.now(), where: '', ...more });
  m.slices = new Map([[901, job({ id: 901, name: 'Lamp shade.stl', state: 'done', fileId: m.fileList()[0]?.id, why: '(Demo answer) Parts of the wall are thinner than the nozzle can draw.', fixed: ['Wall generator: arachne', 'Detect thin wall: 1'] })],
    [902, job({ id: 902, name: 'Helmet.stl', state: 'failed', error: 'The model does not fit on this printer. Make it smaller.', why: '(Demo answer) The helmet is 281 mm tall, and this printer reaches 256 mm.', advice: 'Print it smaller, or cut it into two parts in your slicer.', offer: { scale: 88, text: 'Slice it at 88% size' }, tried: ['Turned on the plate'], fit: { printer: 'Bambu Lab X1 Carbon', size: [190, 220, 281], room: [252, 252, 248], best: 88, lay: 0 },
      asked: { printerId: ids.x1c, nozzle: '0.4', quality: '', support: 'none', brim: 'auto', bed: 'Textured PEI Plate', infill: 15, walls: 2, copies: 1, scale: 100, filaments: [] } })]]); m.sliceCount = 902;
}
const app = createApp(m, { remotePort: port + 2, tailscale, autostart: new Autostart(dir, dir) });
await app.access.setPassword('demo password');
await app.access.savePerson({ name: 'Sam', role: 'operator', password: 'demo password' });
await app.access.savePerson({ name: 'Kim', role: 'viewer', password: 'demo password' });
await app.access.savePerson({ name: 'Robin', role: 'member', password: 'demo password' });
const robin = { id: m.db.get("SELECT id FROM users WHERE name = 'Robin'").id, name: 'Robin' };
m.ask({ fileId: b, plate: 1, copies: 2, note: 'One orange, one black please' }, robin); m.ask({ fileId: c, plate: 1 }, robin);
m.answerAsk(m.snapshot().asks[1].id, { yes: false, answer: 'Too big for this week. Ask again on Monday.' });
for (const [i, j] of m.db.all("SELECT id FROM jobs WHERE ended IS NOT NULL ORDER BY ended DESC LIMIT 60").entries()) if (i % 3) m.db.run('UPDATE jobs SET who = ? WHERE id = ?', i % 3 === 1 ? 'Sam' : 'Alex', j.id);
app.remote.listen(port + 2, '127.0.0.1');
// The same app as a home server would show it, with a sign-in.
app.web.listen(port + 4, '127.0.0.1');
m.db.run("UPDATE jobs SET friend_id = ? WHERE id IN (SELECT id FROM jobs WHERE status = 'done' AND file_id IS NOT NULL ORDER BY ended DESC LIMIT 2) OR id IN (SELECT id FROM jobs WHERE status = 'printing' LIMIT 1)", pal.id);
// A shopping list from three shops, for Order everything.
m.addWant({ kind: 'spool', name: 'Fiberon PA6-CF20', detail: 'Black, 1 kg', count: 2, store: 'polymaker', variant: '39574343254073', shop: 'Polymaker', link: 'https://shop.polymaker.com/products/fiberon-pa6-cf20?variant=39574343254073', price: 52.99, currency: 'USD' });
m.addWant({ kind: 'spool', name: 'PolyTerra PLA', detail: 'Charcoal Black, 1 kg', count: 1, store: 'polymaker', variant: '39574343254074', shop: 'Polymaker', link: 'https://shop.polymaker.com/products/polyterra-pla?variant=39574343254074', price: 19.99, currency: 'USD' });
m.addWant({ kind: 'spool', name: 'PAHT-CF', detail: 'Black, 1 kg', count: 1, shop: 'Bambu Lab', link: 'https://us.store.bambulab.com/products/paht-cf?id=42851556556936', price: 56.99, currency: 'USD' });
m.addWant({ kind: 'part', name: 'Hardened steel nozzle 0.4 mm', count: 1, shop: 'Bambu Lab', link: 'https://us.store.bambulab.com/products/hardened-steel-nozzle?id=1', price: 19.99, currency: 'USD' });
m.addWant({ kind: 'spool', name: 'PLA Basic', detail: 'Jade White, 1 kg', count: 3, shop: 'Bambu Lab', link: 'https://us.store.bambulab.com/products/pla-basic-filament?id=2', price: 19.99, currency: 'USD', spool: { total: 1000, material: 'PLA' } });
m.orderWants([m.wantList().at(-1).id], true);
m.addWant({ kind: 'part', name: 'PEI build plate', count: 1, shop: 'Amazon', link: 'https://www.amazon.com/dp/B0ABCDEFGH', price: 24.99, currency: 'USD' });
// A printer check that found something, an update that is waiting, a spool that is too damp for a planned print, and a print that keeps failing.
for (const [k, list] of [['u1', { connect: 1, slots: 1, light: 1, camera: 1, send: 1, start: 1, pause: 1, resume: 1, skip: 1, stop: 1 }], ['x1c', { connect: 1, slots: 1, light: 1, camera: 1, send: 1, start: 1, pause: 1, resume: 1, skip: 0, stop: 1 }], ['h2c', { connect: 1, slots: 1 }]]) {
  for (const [s, ok] of Object.entries(list)) m.noteCheck(ids[k], s, ok ? 'ok' : 'bad', ok ? { connect: 'It answers, and takes the code.', slots: 'You said it works.', light: 'It switched, and the printer said so.', camera: 'A new picture arrived.', send: 'The file is on the printer.', start: 'The printer says it is printing this file.', pause: 'It paused.', resume: 'It went on.', skip: 'It left out "Right square" and goes on with the rest.', stop: 'It stopped. Take the test print off the bed.' }[s] : 'The command was sent, but the printer didn\'t confirm it.');
}
{
  const update = path.join(m.dir, 'update'), tell = () => { fs.writeFileSync(path.join(update, 'status'), `seen=${Math.floor(Date.now() / 1000)}\nstate=idle\nbranch=main\nbehind=3\nnext=0.49.0\nnews=Cameras start faster\nnews=Fix the order of the queue after a restart\nnews=New filament brands\n`); };
  fs.mkdirSync(update, { recursive: true }); tell(); setInterval(tell, 60000).unref();
  const t = path.join(dir, 'tmp'); await make3mf(t, { model: 'Bambu Lab X1 Carbon', thumb: picture([228, 87, 46]), plates: [{ filaments: [{ id: 1, type: 'PETG', color: '#E4572E', g: 74 }], seconds: 15000 }] }); const sign = await m.addFile(t, 'Garden sign.gcode.3mf');
  m.enqueue({ fileId: sign, printerId: ids.x1c2, plate: 1 }); const j = m.db.get('SELECT MAX(id) AS id FROM jobs').id; m.db.run('UPDATE jobs SET start_at = ?, start_with = ? WHERE id = ?', Date.now() + 18 * 36e5, '{"mapping":{"1":2}}', j);
  m.saveSpool({ name: 'Prusament PETG Orange', brand: 'Prusament', material: 'PETG', color: '#E4572E', total: 1000, remaining: 820, printerId: ids.x1c2, slot: 2 }); m.db.run("UPDATE spools SET dried = ?, air = 380, air_at = ? WHERE name = 'Prusament PETG Orange'", Date.now() - 20 * DAY, Date.now());
  const hook = m.shapeList().find(s => s.name === 'Wall hook.stl'), set = { nozzle_temperature: ['250'], textured_plate_temp: ['70'], curr_bed_type: 'Textured PEI Plate', initial_layer_speed: '50' };
  await make3mf(t, { model: 'Bambu Lab X1 Carbon', thumb: picture([120, 120, 130]), plates: [{ filaments: [{ id: 1, type: 'PETG', color: '#222222', g: 12 }], seconds: 2400 }] }); const f = await m.addFile(t, 'Wall hook (X1 Carbon, 0.20mm).gcode.3mf');
  m.db.run('UPDATE files SET meta = ? WHERE id = ?', JSON.stringify({ ...m.file(f).meta, settings: set }), f); m.files = null; m.noteMade(f, hook.id, { brim: 'auto', support: 'none' }, []);
  for (const n of [3, 2, 1]) m.db.run("INSERT INTO jobs (printer_id, file_id, name, plate, status, reason, created, started, ended, progress, grams) VALUES (?, ?, 'Wall hook (X1 Carbon, 0.20mm)', 1, 'failed', 'Came off the bed', 1, ?, ?, 18, 12)", ids.x1c, f, Date.now() - n * 30 * 36e5, Date.now() - n * 30 * 36e5 + 6e5);
  m.db.run("INSERT INTO trials (shape_id, thing, printer_id, reason, change, title, data, state, good, at, ended) VALUES (?, 'wall hook', ?, 'Came off the bed', 'brim', 'A wide brim', '{\"brim\":\"wide\"}', 'dropped', 0, ?, ?)", hook.id, ids.x1c, Date.now() - 4 * DAY, Date.now() - 3 * DAY);
  m.db.run("INSERT INTO trials (shape_id, thing, printer_id, reason, change, title, data, state, good, at, ended) VALUES (NULL, 'shelf bracket', ?, 'Spaghetti', 'support', 'Tree supports', '{\"support\":\"tree\"}', 'kept', 1, ?, ?)", ids.h2c, Date.now() - 9 * DAY, Date.now() - 8 * DAY);
  await m.learnTick(); await m.dryTick();
}
{ // Two closed boxes, and a pretend reader for labels.
  m.addSpools({ ...m.boxOf('6975337030041').list[0], remaining: 1000, count: 2, sealed: true, place: 'Shelf' });
  const real = m.askAi.bind(m); m.askAi = q => (/label on a closed box/.test(q.system) ? Promise.resolve({ cost: 0.01, data: { readable: true, brand: 'MarsWork', product: 'PLA Matte', material: 'PLA', color: 'Apple Green', hex: '#76CD26', grams: 1000, refill: false, barcode: '0850069227999', sure: 'high' } }) : real(q));
}
app.local.listen(port, '127.0.0.1', () => console.log(`Demo with pretend printers: http://localhost:${port}\nA friend's page: http://localhost:${port}${process.env.DEMO_FRIEND}`));
process.on('exit', () => { m.close(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ } });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit());

// Two pretend timelapses on the H3C's stick.
fs.mkdirSync(path.join(dir, 'h3c', 'timelapse'), { recursive: true });
for (const n of ['video_2026-12-12_09-14-02.mp4', 'video_2026-12-13_18-40-51.mp4']) fs.writeFileSync(path.join(dir, 'h3c', 'timelapse', n), Buffer.alloc(3e6));
