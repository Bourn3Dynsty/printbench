// What stands on each plate of a 3MF. Models can be hundreds of megabytes once unpacked, so their text is read tag by
// tag as it comes out of the zip and is never held as a whole.
import { StringDecoder } from 'node:string_decoder';
import yauzl from 'yauzl';
import { readZip } from './files.js';
import { UserError } from './errors.js';

export const ONE = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const unxml = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
export const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map(m => [m[1], unxml(m[2])]));
export const matrix = s => { const v = String(s || '').trim().split(/\s+/).map(Number); return v.length === 12 && v.every(Number.isFinite) ? v : ONE; };
export const MAIN = /^3D\/3dmodel\.model$/i;

/** Hands every tag of the wanted files to on(file, tag), without its < and >. */
export function readTags(file, wanted, on) {
  return new Promise((ok, no) => yauzl.open(file, { lazyEntries: true }, (err, zip) => {
    if (err) return no(new UserError('This file is damaged or is not a 3MF file.'));
    const fail = e => { zip.close(); no(e); };
    zip.on('error', fail); zip.on('end', ok);
    zip.on('entry', e => {
      if (!wanted(e.fileName)) return zip.readEntry();
      zip.openReadStream(e, (er, s) => {
        if (er) return fail(er);
        const text = new StringDecoder('utf8'); let rest = '';
        s.on('data', d => {
          const now = rest + text.write(d); let at = 0;
          try {
            for (;;) {
              const a = now.indexOf('<', at); if (a < 0) { at = now.length; break; }
              const b = now.indexOf('>', a); if (b < 0) { at = a; break; }
              on(e.fileName, now.slice(a + 1, b)); at = b + 1;
            }
          } catch (x) { s.destroy(); return fail(x); }
          rest = now.slice(at);
          if (rest.length > 5e7) { s.destroy(); fail(new UserError('This file is damaged: its model can\'t be read.')); }
        });
        s.on('error', fail); s.on('end', () => zip.readEntry());
      });
    });
    zip.readEntry();
  }));
}

/** Where a project puts plate n (from 0) of count: plates lie in a square of rows, a fifth of a plate apart. */
export function originOf(n, count, size) {
  if (!size || count < 2) return [0, 0];
  const root = Math.sqrt(count), near = Math.round(root), across = root > near ? near + 1 : near;
  return [(n % across) * size[0] * 1.2, -Math.floor(n / across) * size[1] * 1.2];
}
function bedSize(text) {
  let area; try { area = JSON.parse(text).printable_area; } catch { return null; }
  const p = (Array.isArray(area) ? area : []).map(x => String(x).split('x').map(Number)).filter(x => x.length === 2 && x.every(Number.isFinite));
  if (p.length < 3) return null;
  const span = i => Math.max(...p.map(x => x[i])) - Math.min(...p.map(x => x[i]));
  return [span(0), span(1)];
}

/**
 * { main, settings, objects, plates: [{ name, keep, items: [{ id, place }] }] }. Objects are those of the main file, by id:
 * { name, parts: [{ file, id, m }] }. An item's place is counted from its own plate's corner. Things switched off in the
 * slicer are left out. keep is how the plate is printed (its order, vase mode), for when it is written again.
 */
export async function plan3mf(file) {
  const { names, data } = await readZip(file, n => /^Metadata\/(model_settings|project_settings)\.config$/.test(n), 256e6).catch(e => { throw new UserError(e.message); });
  const main = [...names].find(n => MAIN.test(n));
  if (!main) throw new UserError('There is no model in this file.');
  const settings = data.get('Metadata/model_settings.config')?.toString('utf8') || '', objects = new Map(), build = [], nth = new Map();
  let now = null;
  await readTags(file, n => n === main, (_, t) => {
    if (t.startsWith('vertex') || t.startsWith('triangle')) return; // nearly all of them
    if (/^object\s/.test(t)) { const a = attrs(t); objects.set(a.id, now = { name: a.name || '', parts: [] }); }
    else if (/^component\s/.test(t) && now) { const a = attrs(t); now.parts.push({ file: (a['p:path'] || a.path || '').replace(/^\//, '') || main, id: a.objectid, m: matrix(a.transform) }); }
    else if (/^item\s/.test(t)) {
      const a = attrs(t), k = nth.get(a.objectid) || 0; nth.set(a.objectid, k + 1);
      build.push({ id: a.objectid, nth: k, off: a.printable === '0', place: matrix(a.transform) });
    }
  });
  const told = [...settings.matchAll(/<plate>([\s\S]*?)<\/plate>/g)].map(m => {
    const value = k => unxml(new RegExp(`<metadata key="${k}" value="([^"]*)"`).exec(m[1])?.[1] || '');
    return {
      name: value('plater_name').trim().slice(0, 60),
      keep: ['print_sequence', 'spiral_mode'].map(k => [k, value(k)]).filter(([, v]) => /^[\w -]{1,40}$/.test(v)),
      // An object can be there several times, each copy on another plate.
      has: [...m[1].matchAll(/<model_instance>([\s\S]*?)<\/model_instance>/g)].map(x => `${/key="object_id" value="(\d+)"/.exec(x[1])?.[1]}/${/key="instance_id" value="(\d+)"/.exec(x[1])?.[1] || 0}`),
    };
  });
  const size = bedSize(data.get('Metadata/project_settings.config')?.toString('utf8') || '');
  const take = (list, [x, y]) => list.filter(i => !i.off).map(i => ({ id: i.id, place: [...i.place.slice(0, 9), i.place[9] - x, i.place[10] - y, i.place[11]] }));
  const plates = told.length < 2 ? [{ name: told[0]?.name || '', keep: told[0]?.keep || [], items: take(build, [0, 0]) }]
    : told.map((p, n) => { const on = new Set(p.has); return { name: p.name, keep: p.keep, items: take(build.filter(i => on.has(`${i.id}/${i.nth}`)), originOf(n, told.length, size)) }; });
  return { main, settings, objects, plates };
}
export function plateIn(plan, n) {
  const p = plan.plates[n - 1];
  if (!p) throw new UserError(`This file has no plate ${n}. It has ${plan.plates.length}.`);
  if (!p.items.length) throw new UserError(plan.plates.length > 1 ? `Plate ${n} is empty in this file.` : 'There is nothing on the plate in this file.');
  return p;
}
