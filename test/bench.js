// Measures what a phone downloads and how hard the PC works, with four printers busy,
// 60 files and 200 past prints. Run with: npm run bench
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Manager } from '../lib/manager.js';
import { createApp } from '../server.js';
import { Tailscale, Autostart } from '../lib/access.js';
import { bambuSim, u1Sim, make3mf, FRAMES } from './sims.js';
import { videoClip, jpegs } from './camsim.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-bench-')), wait = ms => new Promise(r => setTimeout(r, ms));
const kb = n => `${(n / 1024).toFixed(1)} KB`;
const clip = await videoClip(), sims = [];
const m = new Manager({ dataDir: path.join(dir, 'data') }), ids = {};
const u1 = await u1Sim({ pictures: await jpegs() });
Object.assign(u1.objects.print_stats, { state: 'printing', filename: 'a.gcode' });
for (const model of ['u1', 'x1c', 'h2c', 'h3c']) {
  let s = {};
  if (model !== 'u1') {
    s = await bambuSim({ serial: model.toUpperCase(), secret: 'x', frame: { ...FRAMES[model], gcode_state: 'RUNNING', subtask_name: 'Part' }, uploads: path.join(dir, model), clip });
    sims.push(s);
  }
  m.driverOptions = { bambu: { mqttPort: s.mqttPort, ftpPort: s.ftpPort, rtspPort: s.rtspPort }, moonraker: { port: u1.port } };
  ids[model] = m.savePrinter({ model, name: model, host: '127.0.0.1', serial: model.toUpperCase(), secret: 'x' });
}
for (let i = 0; i < 60; i++) { const t = path.join(dir, 't'); await make3mf(t); await m.addFile(t, `Some printed part number ${i}.gcode.3mf`); }
for (let i = 0; i < 200; i++) m.db.run(`INSERT INTO jobs (printer_id, name, status, created, started, ended, progress, grams) VALUES (?, ?, 'done', 1, 1, ?, 100, 20)`, ids.x1c, `Some printed part number ${i}`, i + 2);
const app = createApp(m, { tailscale: new Tailscale(1, async () => '{}'), autostart: new Autostart(dir, dir) });
await new Promise(r => app.local.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${app.local.address().port}`;
await wait(1500);

// Printers report about once a second, and most reports change only a temperature.
let n = 0;
const chatter = setInterval(() => { n++; for (const s of sims) s.push({ nozzle_temper: 219 + (n % 5) / 10, wifi_signal: `-${50 + n % 3}dBm` }); }, 1000);

// Bytes as they cross the network, before any unpacking.
const wire = (url, headers = {}, ms) => new Promise((ok, no) => {
  import('node:http').then(({ get }) => {
    const req = get(base + url, { headers: { 'Accept-Encoding': 'gzip', ...headers } }, res => {
      let size = 0, count = 0;
      res.on('data', d => { size += d.length; count++; });
      const end = () => ok({ size, count, status: res.statusCode, headers: res.headers });
      res.on('end', end); if (ms) setTimeout(() => { end(); req.destroy(); }, ms);
    });
    req.on('error', e => (ms ? null : no(e)));
  });
});

const files = ['/', '/style.css', ...fs.readdirSync('public').filter(f => f.endsWith('.js') && f !== 'sw.js').map(f => '/' + f)];
let first = 0, again = 0;
for (const f of files) { const a = await wire(f); first += a.size; again += (await wire(f, a.headers.etag ? { 'If-None-Match': a.headers.etag } : {})).size; }
console.log(`Opening the app:        ${kb(first)} first time, ${kb(again)} after that`);

const cpu0 = process.cpuUsage(), one = await wire('/api/events', {}, 800), live = await wire('/api/events', {}, 10800);
const cpu = process.cpuUsage(cpu0);
console.log(`First picture of state: ${kb(one.size)}`);
console.log(`Live updates:           ${kb((live.size - one.size) * 6)} a minute, ${(live.size - one.size) * 360 / 1048576 | 0} MB an hour`);
console.log(`App CPU while idle:     ${((cpu.user + cpu.system) / 11600 / 10).toFixed(1)}% of one core (includes the pretend printers)`);

const kids = () => Number(execFileSync('powershell', ['-NoProfile', '-Command', "(Get-Process ffmpeg -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*ffmpeg-static*' } | Measure-Object CPU -Sum).Sum"]).toString().trim().replace(',', '.')) || 0;
for (const size of ['', '&small=1']) {
  let bytes = 0, frames = 0, stop = false;
  const watch = id => (async () => {
    for (let after = 0; !stop;) {
      const r = await wire(`/api/printers/${id}/camera?after=${after}${size}`);
      if (r.status === 200) { after = r.headers['x-frame']; bytes += r.size; frames++; } else if (r.status !== 204) await wait(500);
    }
  })();
  const all = Object.values(ids).map(watch);
  await wait(4000); bytes = 0; frames = 0; const c = kids(), t = Date.now(); await wait(10000);
  const s = (Date.now() - t) / 1000, used = kids() - c;
  console.log(`Four cameras${size ? ', small' : ', large'}:    ${(bytes / s / 1048576 * 60).toFixed(0)} MB a minute, ${(frames / s / 4).toFixed(1)} pictures a second each, video CPU ${(used / s * 100).toFixed(0)}% of one core`);
  stop = true; await Promise.all(all);
}
clearInterval(chatter);
app.local.closeAllConnections(); m.close(); for (const s of sims) s.close(); u1.close();
await wait(500);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold a file */ }
process.exit();
