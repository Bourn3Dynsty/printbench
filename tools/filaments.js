// Rebuilds public/filaments.json from SpoolmanDB, an open filament list (MIT license, see THIRD-PARTY.md).
// Run with: npm run filaments
// The result is { brand: { material: [[name, "hex hex", [[grams, emptySpool], ...], nozzle, bed], ...] } }
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const SOURCE = 'https://donkie.github.io/SpoolmanDB/filaments.json';
const within = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi;

const temps = (one, range, lo, hi) => {
  const r = Array.isArray(range) ? range : [one, one];
  if (!r.every(n => within(n, lo, hi))) return '';
  return r[0] === r[1] ? `${r[0]}` : `${Math.min(...r)}-${Math.max(...r)}`;
};

// Sold by the shops Print Bench reads but missing from the open list. Sizes are the ones those shops sell; temperatures are left
// empty rather than guessed (the spool form asks for them).
export const ADDED = [
  ['Bambu Lab', 'PPA-CF', ['Black', '000000', [[750, 0]], '', '']],
  ['Polymaker', 'PA612-CF15', ['Fiberon Black', '000000', [[500, 0], [1000, 0], [3000, 0]], '', '']],
];
export function addMissing(out) {
  for (const [brand, material, row] of ADDED) {
    const list = ((out[brand] ??= {})[material] ??= []);
    if (!list.some(r => r[0].toLowerCase() === row[0].toLowerCase())) list.push(structuredClone(row));
  }
  return out;
}

/** People wrote this list, so anything that looks wrong is left out rather than passed on. */
export function build(list) {
  const brands = {};
  for (const f of list) {
    if (f.diameter !== 1.75 || !within(f.weight, 1, 20000)) continue; // all supported printers use 1.75 mm
    const brand = String(f.manufacturer || '').trim().slice(0, 40), material = String(f.material || '').trim().toUpperCase().slice(0, 20);
    const name = String(f.name || '').replace(/\(RFID\)|[™®]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const colors = (f.color_hexes || [f.color_hex]).map(c => /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c || '')?.[1].toUpperCase()).filter(Boolean).slice(0, 4);
    if (!brand || !material || !name || !colors.length) continue;
    const rows = (brands[brand] ??= {})[material] ??= new Map(), key = name.toLowerCase();
    if (!rows.has(key)) rows.set(key, [name, colors.join(' '), [], temps(f.extruder_temp, f.extruder_temp_range, 120, 500), temps(f.bed_temp, f.bed_temp_range, 0, 200)]);
    const sizes = rows.get(key)[2], empty = within(f.spool_weight, 1, 3000) ? Math.round(f.spool_weight) : 0;
    const size = sizes.find(s => s[0] === f.weight);
    if (!size) sizes.push([f.weight, empty]);
    else if (size[1] !== empty) size[1] = 0; // sold on different spools, so the empty weight is not certain
  }
  const abc = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
  return Object.fromEntries(Object.keys(brands).sort(abc).map(b => [b, Object.fromEntries(Object.keys(brands[b]).sort(abc)
    .map(m => [m, [...brands[b][m].values()].sort((x, y) => abc(x[0], y[0])).map(r => { r[2].sort((x, y) => x[0] - y[0]); return r; })]))]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await fetch(SOURCE, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`The filament list could not be downloaded (${r.status}).`);
  const out = addMissing(build(await r.json())), count = Object.values(out).flatMap(b => Object.values(b)).flat().length;
  if (count < 3000) throw new Error(`Only ${count} filaments came back, so the current list was kept.`);
  fs.writeFileSync(new URL('../public/filaments.json', import.meta.url), JSON.stringify(out));
  console.log(`${count} filaments from ${Object.keys(out).length} brands.`);
}
