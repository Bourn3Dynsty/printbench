// What was shared to Print Bench from another app on the phone, like sending to Bambu Handy:
// a sliced file goes straight to the print sheet, a model to the slicer, a MakerWorld link to its print profiles.
import { api, toast } from './ui.js';
import { app } from './common.js';
import { runs } from './asks.js';
import { printArrived } from './bambu.js';
import { openModel } from './world.js';
import { printFromLink } from './sites.js';

export const WORLD = /makerworld\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?models\/(\d{1,12})/i;

/** Uploads one file the way the Add files button does, and returns what Print Bench made of it. */
export const upload = (file, name) => api('POST', `/api/files?name=${encodeURIComponent(name)}`, file);

/** The app on Windows or Android sent a file, or was given a link by another app. */
export function fromApp(x) {
  if (x.error) return toast(x.error);
  if (x.added) { toast('File added'); return runs() && x.alone !== false ? printArrived(x.added) : app.go('files'); }
  if (x.text) return takeWords(String(x.text), String(x.title || ''));
}
export async function takeShared() {
  let box;
  try { box = await caches.open('shared'); } catch { return; }
  const said = await box.match('/shared/text');
  if (!said) return;
  const { title, text, url, files } = await said.json(), got = [];
  for (let i = 0; i < files; i++) {
    const r = await box.match(`/shared/file-${i}`);
    if (r) got.push([decodeURIComponent(r.headers.get('X-Name') || `shared-${i}.3mf`), await r.blob()]);
  }
  for (const k of await box.keys()) await box.delete(k);

  if (got.length) {
    let last = null, n = 0;
    for (const [name, blob] of got) {
      toast(`Adding ${name}…`);
      try { last = await upload(blob, name); n++; } catch (e) { toast(`${name}: ${e.message}`); }
    }
    if (n === 1 && runs()) return printArrived(last);
    if (n) { toast(n === 1 ? 'File added' : `${n} files added`); app.go('files'); }
    return;
  }
  return takeWords([url, text, title].filter(Boolean).join(' '), title);
}
function takeWords(words, title) {
  const world = WORLD.exec(words);
  if (world) return openModel({ id: Number(world[1]), profile: Number(/profileId[-=](\d{1,12})/i.exec(words)?.[1]) || 0, title: title || 'MakerWorld model' });
  const link = /https?:\/\/\S+/i.exec(words)?.[0];
  if (link) return printFromLink(link);
  toast('Share a 3MF, G-code or STL file, or a link to a model, to print it here.');
}
