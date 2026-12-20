// Makes lib/boxes.json: which filament is in a closed box, by the barcode on it. Run by hand when there are new ones:
//   git clone --depth 1 https://github.com/OpenFilamentCollective/open-filament-database && node tools/boxes.js open-filament-database
// With --shop instead of the folder, only what is new in Polymaker's shop is added to the list there is.
// Bambu Lab and Polymaker come from the Open Filament Database (MIT), and what it lacks from Polymaker's own
// product pages: barcodes, and the article numbers such as PA02054 that are on the label too. Run it after tools/filaments.js, which makes the brand list anew. MarsWork publishes no barcodes: its article numbers are in here, and its colors go into the brand list.
import fs from 'node:fs';
import path from 'node:path';
import { materialOf, readVariant, plainHex, tokens, line } from '../lib/catalog.js';
import { shopRow, ARTICLE } from '../lib/boxes.js';
import { checks } from '../public/barcode.js';

const from = process.argv[2], BRANDS = { bambu_lab: 'Bambu Lab', polymaker: 'Polymaker', marswork: 'MarsWork' }, read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
if (!from) { console.error('Say where the Open Filament Database is.'); process.exit(1); }
const root = path.join(import.meta.dirname, '..'), rows = new Map(), handles = new Set(), mars = [], dirs = d => fs.readdirSync(d, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => path.join(d, x.name));
const pad = c => (/^\d{12}$/.test(c) ? `0${c}` : c), range = (a, b) => (a && b ? `${a}-${b}` : ''), hexOf = v => (Array.isArray(v) ? v : [v]).map(x => String(x || '').replace('#', '').slice(0, 6).toUpperCase()).filter(x => /^[0-9A-F]{6}$/.test(x))[0] || '';
const add = (code, r) => { const list = rows.get(code) || []; if (!list.some(x => x[1] === r[1] && x[4] === r[4])) list.push(r); rows.set(code, list); };
const shopOnly = from === '--shop'; if (shopOnly) for (const [code, ...r] of read(path.join(root, 'lib/boxes.json'))) add(code, r);
if (!shopOnly) for (const [id, brand] of Object.entries(BRANDS)) for (const mat of dirs(path.join(from, 'data', id))) for (const fil of dirs(mat)) {
  const f = read(path.join(fil, 'filament.json')), nozzle = range(f.min_print_temperature, f.max_print_temperature), bed = range(f.min_bed_temperature, f.max_bed_temperature);
  for (const dir of dirs(fil)) {
    const v = read(path.join(dir, 'variant.json')), hex = hexOf(v.color_hex), name = `${line(f.name).replace(/^Polylite/, 'PolyLite').replace(/^Polymax/, 'PolyMax')} ${v.name}`.replace(/\b(\w+) \1\b/i, '$1'), material = materialOf(f.name)[0] || path.basename(mat);
    for (const s of read(path.join(dir, 'sizes.json'))) {
      if (s.diameter && s.diameter !== 1.75) continue;
      const row = [brand, name, material, hex, s.filament_weight, s.spool_refill ? 0 : s.empty_spool_weight || 0, nozzle, bed], ean = String(s.gtin || s.ean || '');
      if (/^\d{8,14}$/.test(ean) && checks(ean)) add(pad(ean), row);
      if (/^\d{12}$/.test(s.barcode_identifier || '')) add(pad(s.barcode_identifier), row);
      for (const l of s.purchase_links || []) { const h = /polymaker\.com\/products\/([a-z0-9-]+)/.exec(l.url)?.[1]; if (h) handles.add(h); }
      if (id === 'marswork' && s.filament_weight === 1000) mars.push([name, hex, s.empty_spool_weight || 250, material]);
    }
  }
}
const known = rows.size; console.log(`${known} codes from the database, ${handles.size} Polymaker pages to look at`);
let differs = 0;
const SHOP = 'https://us.polymaker.com', rest = ms => new Promise(r => setTimeout(r, ms));
/** One page of the shop. When it says it is asked too often, this waits as long as it wants. */
const ask = async url => { for (let n = 0; ; n++) { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); if (r.status !== 429 || n > 8) { if (!r.ok) throw new Error(`the shop answered ${r.status}${r.status === 404 ? ', no longer sold' : ', run this again later'}`); return r.json(); } await rest(Math.min(120, +r.headers.get('retry-after') || 45) * 1000); } };
for (let n = 1; n < 9; n++) { const { products } = await ask(`${SHOP}/products.json?limit=250&page=${n}`); for (const p of products) if (/filament|^polymaker$/i.test(p.product_type)) handles.add(p.handle); if (products.length < 250) break; await rest(1500); }
console.log(`${handles.size} Polymaker pages to look at`);
for (const h of handles) { // one at a time, with a pause: it is somebody's shop
  await rest(3000);
  try {
    const page = await ask(`${SHOP}/products/${h}.js`);
    for (const v of page.variants) {
      const row = shopRow(page, v), x = readVariant(v.title), code = pad(String(v.barcode || '')), sku = String(v.sku || '').trim().toUpperCase(); if (!row) continue;
      const had = rows.get(code);
      if (had) { if (!had.some(y => y[4] === x.size && tokens(y[1]).some(w => tokens(x.color).includes(w)))) { differs++; console.log('differs', code, h, v.title, '|', had[0].slice(1, 5).join(' ')); } } else if (/^\d{13}$/.test(code) && checks(code)) add(code, row);
      if (ARTICLE.test(sku)) add(sku, row);
    }
  } catch (e) { console.log(h, e.message); }
}
if (!shopOnly) try {
  for (const p of (await (await fetch('https://www.marswork3d.com/products.json?limit=250')).json()).products) for (const v of p.variants) {
    const x = readVariant(v.title), kind = /^pla-(basic|matte|silk)$/.exec(p.handle)?.[1]; if (!kind || !/^\d{6,9}$/.test(v.sku || '')) continue;
    const name = `PLA ${kind[0].toUpperCase()}${kind.slice(1)} ${x.color}`, like = mars.find(m => m[0].toLowerCase() === name.toLowerCase().replace('gray', 'grey') || m[0].toLowerCase() === name.toLowerCase());
    add(v.sku, ['MarsWork', name, 'PLA', like?.[1] || plainHex(x.color).slice(1), 1000, x.form === 'refill' ? 0 : like?.[2] || 0, '', '']);
  }
} catch (e) { console.log('MarsWork', e.message); }
const all = [...rows].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([code, l]) => l.map(r => [code, ...r]));
fs.writeFileSync(path.join(root, 'lib/boxes.json'), `[\n${all.map(r => JSON.stringify(r)).join(',\n')}\n]\n`);
const file = path.join(root, 'public/filaments.json'), list = read(file), have = list.MarsWork.PLA, plain = t => t.toLowerCase().replace(/^pla /, '').replace('gray', 'grey'); let more = 0;
for (const [name, hex, empty] of mars) if (hex && !have.some(r => plain(r[0]) === plain(name))) { have.push([name.replace(/^PLA /, ''), hex, [[1000, empty]], '', '']); more++; }
have.sort((a, b) => a[0].localeCompare(b[0])); fs.writeFileSync(file, JSON.stringify(list));
console.log(`${rows.size} codes (${rows.size - known} new), ${differs} differ from the shop, ${more} MarsWork colors added`);
