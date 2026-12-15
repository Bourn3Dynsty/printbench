// Runs in the slicer container on the server: waits for its key, then slices whatever Print Bench asks for. Nothing else.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Desktop } from './desktop.js';

const link = process.env.PRINT_BENCH_LINK || '/link/connect.json', home = fs.mkdtempSync(path.join(os.tmpdir(), 'slicer-'));
const read = () => { try { return JSON.parse(fs.readFileSync(link, 'utf8')); } catch { return null; } };
process.on('SIGTERM', () => process.exit(0));
for (let told = false; ;) {
  const to = read();
  if (!to?.url || !to.key) { if (!told) console.log('Waiting for Print Bench to start.'); told = true; await new Promise(r => setTimeout(r, 3000)); continue; }
  const d = new Desktop({ home: path.join(home, 'home'), folder: path.join(home, 'folder'), downloadsDir: null, service: true });
  Object.assign(d.config, { url: to.url, key: to.key });
  const found = await d.slicer.engines();
  console.log(found.length ? `Ready to slice with ${found.map(e => e.name).join(' and ')}.` : 'No slicer was found in this container.');
  await d.run(); // ends when its key no longer works
  d.close(); await new Promise(r => setTimeout(r, 10000));
}
