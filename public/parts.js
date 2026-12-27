// The parts that wear out or run out, and where each maker sells them. The addresses come from the shop's own list of pages.
// No browser things in here, so the tests can use it too.
const ANY = [['Textured PEI plate', 'bambu-textured-pei-plate', 'plate'], ['Smooth PEI plate', 'bambu-smooth-pei-plate', 'plate'], ['Cool Plate SuperTack', 'bambu-cool-plate-supertack', 'plate'], ['Engineering plate', 'bambu-engineering-plate', 'plate'],
  ['PTFE tubes', 'ptfe-tubes', 'tube'], ['Lubricant grease', 'lubricant-grease', 'grease rails'], ['Lubricant oil', 'lubricant-oil', 'oil rails'], ['Silicone desiccant', 'silicone-desiccant', 'dry ams'], ['Molecular sieve desiccant', 'molecular-sieve-desiccant', 'dry ams']];
/** What the X1 and P1 series share, and what the H2 models do. */
const X1 = [['Silicone sock', 'silicone-sock-for-hotend', 'nozzle sock'], ['Activated carbon filter', 'activated-carbon-air-filter-x1-p1-series', 'filter'], ['Nozzle wiper', 'nozzle-wiper-x1-p1-series', 'wiper nozzle'],
  ['Filament cutter', 'replacement-filament-cutter', 'cutter'], ['XY belt', 'xy-belt', 'belt belts'], ['Z belt', 'z-belt', 'belt belts'], ['Auxiliary part cooling fan', 'auxiliary-part-cooling-fan', 'fan']];
const H2 = [['H2 hotend', 'bambu-hotend-h2-p2s', 'nozzle'], ['High flow hotend', 'bambu-high-flow-hotend-h2-p2s-x2d', 'nozzle'], ['Tungsten carbide nozzle', 'tungsten-carbide-nozzle-h2-p2s', 'nozzle'], ['Silicone sock', 'silicone-sock-for-hotend', 'nozzle sock'],
  ['Air filter', 'air-filter-h2-series', 'filter'], ['Purge wiper', 'purge-wiper-h2-series', 'wiper'], ['Nozzle wiping pad', 'nozzle-wiping-pad-h2-series', 'wiper nozzle'], ['Filament cutter', 'replacement-filament-cutter', 'cutter'],
  ['XY belt', 'xy-belt-h2-series', 'belt belts'], ['Z belt', 'z-belt-h2-series', 'belt belts'], ['Part cooling fan', 'part-cooling-fan-h2-series', 'fan'], ['Hotend cooling fan', 'cooling-fan-for-hotend-h2', 'fan']];
const P1 = [['Hotend', 'bambu-hotend-p1-series', 'nozzle'], ['Stainless steel extruder', 'stainless-steel-extruder-unit-p1-series', 'extruder'], ['Hotend cooling fan', 'cooling-fan-for-hotend-p1p', 'fan'], ...X1, ...ANY];
const HX = [['Hotend', 'bambu-hotend-x1c', 'nozzle'], ['Hardened steel extruder', 'hardened-steel-extruder-unit-x1-series', 'extruder'], ['Hotend cooling fan', 'cooling-fan-for-hotend-x1c', 'fan'], ...X1, ...ANY];
const H2D = [...H2, ['Filament cutter lever', 'filament-cutter-lever-h2d-h2c', 'cutter'], ...ANY];
/** The A1 mini is left out of what only fits the larger one. */
const A1 = mini => [['Hotend', 'bambu-hotend-a1-a2', 'nozzle'], ['Purge wiper', 'purge-wiper-a1-series', 'wiper'], ['Nozzle wiper on the bed', mini ? 'heatbed-nozzle-wiper-a1-mini' : 'heatbed-nozzle-wiper-a1-a2l', 'wiper nozzle'], ['Filament cutter', 'replacement-filament-cutter', 'cutter'],
  ['Filament cutter lever', 'filament-cutter-lever-a1-series', 'cutter'], ['Extruder', 'extruder-unit-a1-series', 'extruder'], ['X belt', mini ? 'x-belt-a1-mini' : 'x-belt-a1', 'belt belts'], ['Y belt', mini ? 'y-belt-a1-mini' : 'y-belt-a1', 'belt belts'],
  ...(mini ? [] : [['Z belt', 'z-belt-a1', 'belt belts']]), ['Part cooling fan', 'part-cooling-fan-a1-series', 'fan'], ['Hotend cooling fan', 'hotend-cooling-fan-a1-series', 'fan'], ['PTFE tube connector', mini ? 'ptfe-tube-connector-a1-mini' : 'ptfe-tube-connector-a1', 'tube'], ...ANY];
export const PARTS = {
  x1: HX, x1e: HX, p1p: P1, p1s: P1, a1mini: A1(true), a1: A1(false), h2d: H2D, h2dpro: H2D,
  h2s: [...H2, ['Filament cutter lever', 'filament-cutter-lever-h2s', 'cutter'], ['Filament cutter stopper', 'filament-cutter-stopper-h2s', 'cutter'], ['Extruder', 'extruder-unit-h2s', 'extruder'], ...ANY],
  a2l: [['Hotend', 'bambu-hotend-a1-a2', 'nozzle'], ['Purge wiper', 'purge-wiper-a2l', 'wiper'], ['Nozzle wiper', 'nozzle-wiper-a2l', 'wiper nozzle'], ['Nozzle wiper on the bed', 'heatbed-nozzle-wiper-a1-a2l', 'wiper nozzle'], ['Filament cutter lever', 'filament-cutter-lever-a2l', 'cutter'],
    ['Extruder', 'extruder-unit-a2l', 'extruder'], ['X belt', 'x-belt-a2l', 'belt belts'], ['Y belt', 'y-belt-a2l', 'belt belts'], ['Z belt', 'z-belt-a2l', 'belt belts'], ['Part cooling fan', 'part-cooling-fan-a2l', 'fan'], ['Hotend cooling fan', 'cooling-fan-for-hotend-a2l', 'fan'], ['PTFE tube connector', 'ptfe-tube-connector-a2l', 'tube'], ...ANY],
  p2s: [['Hotend', 'bambu-hotend-h2-p2s', 'nozzle'], ['High flow hotend', 'bambu-high-flow-hotend-h2-p2s-x2d', 'nozzle'], ['Tungsten carbide nozzle', 'tungsten-carbide-nozzle-h2-p2s', 'nozzle'], ['Air filter', 'air-filter-p2s', 'filter'], ['Purge wiper', 'purge-wiper-p2s', 'wiper'],
    ['Nozzle wiping pad', 'nozzle-wiping-pad-p2s-x2d', 'wiper nozzle'], ['Filament cutter lever', 'filament-cutter-lever-p2s', 'cutter'], ['Filament cutter stopper', 'filament-cutter-stopper-p2s', 'cutter'], ['XY belt', 'xy-belt-p2s', 'belt belts'], ['Hotend cooling fan', 'cooling-fan-for-hotend-p2s', 'fan'], ...ANY],
  x2d: [['High flow hotend', 'bambu-high-flow-hotend-h2-p2s-x2d', 'nozzle'], ['Auxiliary extruder', 'auxiliary-extruder-x2d', 'extruder'], ['Air filter', 'air-filter-x2d', 'filter'], ['Purge wiper', 'purge-wiper-x2d', 'wiper'], ['Nozzle wiping pad', 'nozzle-wiping-pad-p2s-x2d', 'wiper nozzle'],
    ['Filament cutter lever', 'filament-cutter-lever-x2d', 'cutter'], ['Filament cutter stopper', 'filament-cutter-stopper-x2d', 'cutter'], ['XY belt', 'xy-belt-x2d', 'belt belts'], ['Hotend cooling fan', 'cooling-fan-for-hotend-x2d', 'fan'], ...ANY],
  p3c: [['Hotend', 'bambu-hotend-h3c-p3c', 'nozzle'], ['High flow hotend', 'bambu-high-flow-hotend-h3c-p3c', 'nozzle'], ['Hotend kit, several sizes', 'multi-size-hotends-kit-h3c-p3c', 'nozzle'], ['Purge wiper', 'purge-wiper-h3c-p3c', 'wiper'], ['Nozzle wiping pad', 'nozzle-wiping-pad-h3c-p3c', 'wiper nozzle'],
    ['Filament cutter stopper', 'filament-cutter-stopper-h3c-p3c', 'cutter'], ['XY belt', 'xy-belt-p3c', 'belt belts'], ['Grease for the toolhead', 'grease-for-toolhead-h3c-p3c', 'grease'], ['Part cooling fan', 'part-cooling-fan-h3c-p3c', 'fan'], ['Hotend cooling fan', 'hotend-cooling-fan-h3c-p3c', 'fan'],
    ['Auxiliary part cooling fan', 'auxiliary-part-cooling-fan-p3c', 'fan'], ['PTFE tube connector', 'ptfe-tube-connector-h3c-p3c', 'tube'], ['Chamber liner', 'chamber-liner-p3c', 'chamber'], ...ANY],
  h3c: [['Hotend', 'bambu-hotend-h3c-p3c', 'nozzle'], ['High flow hotend', 'bambu-high-flow-hotend-h3c-p3c', 'nozzle'], ['Hotend kit, several sizes', 'multi-size-hotends-kit-h3c-p3c', 'nozzle'], ['Air filter', 'air-filter-h3c', 'filter'],
    ['Purge wiper', 'purge-wiper-h3c-p3c', 'wiper'], ['Nozzle wiping pad', 'nozzle-wiping-pad-h3c-p3c', 'wiper nozzle'], ['Filament cutter stopper', 'filament-cutter-stopper-h3c-p3c', 'cutter'], ['XY belt', 'xy-belt-h3c', 'belt belts'],
    ['Z belt', 'z-belt-assembly-h3c', 'belt belts'], ['Grease for the toolhead', 'grease-for-toolhead-h3c-p3c', 'grease'], ['Part cooling fan', 'part-cooling-fan-h3c-p3c', 'fan'], ['Hotend cooling fan', 'hotend-cooling-fan-h3c-p3c', 'fan'],
    ['PTFE tube connector', 'ptfe-tube-connector-h3c-p3c', 'tube'], ['Chamber liner', 'chamber-liner-h3c', 'chamber'], ...ANY],
  h2c: [['Induction hotend, right side', 'h2c-induction-hotend-right', 'nozzle'], ...H2D],
  x1c: HX,
};
/** Snapmaker's shop answers directly, so for the U1 only what to search for is kept here. */
export const U1 = ['Hot end', 'Toolhead', 'Extruder', 'Build plate', 'Fan', 'Filament holder'];

/** Bambu Lab's own filaments, by the name on the spool. */
export const FILAMENT = [['PLA Basic', 'pla-basic-filament'], ['PLA Matte', 'pla-matte'], ['PLA Silk+', 'pla-silk-upgrade'], ['PLA Tough+', 'pla-tough-upgrade'], ['PLA Translucent', 'pla-translucent'], ['PLA-CF', 'pla-cf'], ['PLA Galaxy', 'pla-galaxy'], ['PLA Glow', 'pla-glow'], ['PLA Marble', 'pla-marble'],
  ['PLA Metal', 'pla-metal'], ['PLA Sparkle', 'pla-sparkle'], ['PLA Wood', 'pla-wood'], ['PETG Basic', 'petg-basic'], ['PETG HF', 'petg-hf'], ['PETG Translucent', 'petg-translucent'], ['PETG-CF', 'petg-cf'], ['ABS', 'abs-filament'], ['ASA', 'asa-filament'], ['TPU for AMS', 'tpu-for-ams'], ['TPU 95A HF', 'tpu-95a-hf'], ['Support for PLA', 'support-for-pla-new']];
/** Every filament page of Bambu Lab's shop that the catalog reads. */
export const BAMBU = [...FILAMENT, ['PLA Silk Multi-Color', 'pla-silk-multi-color'], ['PLA Basic Gradient', 'pla-basic-gradient'], ['PLA Aero', 'pla-aero'], ['PLA Pure', 'pla-pure'], ['PETG Matte', 'petg-matte'], ['ABS-GF', 'abs-gf'], ['ASA-CF', 'asa-cf'], ['ASA Aero', 'asa-aero'], ['TPU 85A / 90A', 'tpu-85a-tpu-90a'], ['PC', 'pc-filament'], ['PC FR', 'pc-fr'],
  ['PA6-CF', 'pa6-cf'], ['PA6-GF', 'pa6-gf'], ['PAHT-CF', 'paht-cf'], ['PET-CF', 'pet-cf'], ['PPA-CF', 'ppa-cf'], ['PPS-CF', 'pps-cf'], ['PVA', 'pva'], ['Support for PLA/PETG', 'support-for-pla-petg'], ['Support for ABS', 'support-for-abs'], ['Support for PA/PET', 'support-for-pa-pet']];
export const bambuPage = (region, slug) => `https://${region}.store.bambulab.com/products/${slug}`;
export const bambuSearch = (region, q) => `https://${region}.store.bambulab.com/search?q=${encodeURIComponent(q)}`;
const plain = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const LONGEST = [...FILAMENT].sort((a, b) => b[0].length - a[0].length);
/** The page of a Bambu Lab spool. The longest name that fits wins, so "ABS-GF" style names never land on something shorter by accident. */
export const bambuFilament = s => { const t = ` ${plain(`${s.name} ${s.material}`)} `; return LONGEST.find(([n]) => t.includes(` ${plain(n)} `))?.[1] || ''; };
/** Parts that go with a maintenance task, so "Check the air filter" leads to the filter. */
export const partsFor = (model, task) => { const t = plain(task).split(' '); return (PARTS[model] || []).filter(([, , words]) => words.split(' ').some(w => t.includes(w))); };

const COLORS = { black: '#1C1C1E', charcoal: '#333333', white: '#FFFFFF', grey: '#8E9089', gray: '#8E9089', silver: '#A6A9AA', red: '#C12E1F', orange: '#FF6A13', yellow: '#F4EE2A', green: '#00AE42', blue: '#0A2989', cyan: '#0086D6', teal: '#00B1B7', purple: '#5E43B7', pink: '#F55A74', magenta: '#EC008C', brown: '#9D432C', beige: '#F7E6DE', gold: '#E4BD68' };
/** Reads what a spool is from the words a shop uses for it. What the words don't say stays open for the person to fill in. */
export function spoolFrom(name, detail, shop) {
  const all = `${detail} ${name}`, hex = /\(#?([0-9a-f]{6})\)/i.exec(all)?.[1], word = Object.keys(COLORS).find(c => new RegExp(`\\b${c}\\b`, 'i').test(detail));
  const kg = /(\d+(?:\.\d+)?)\s*kg\b/i.exec(all), g = /\b(\d{3,4})\s*g\b/i.exec(all), type = /\b(PLA|PETG|ABS|ASA|TPU|PCTG|PC|PVA|PA6|PA12|PA|PET|HIPS)\b(?:[\s-]?(CF|GF)\b)?(\+?)/i.exec(name);
  return { brand: shop, material: type ? `${type[1]}${type[2] ? `-${type[2]}` : type[3] || ''}`.toUpperCase() : '', color: hex ? `#${hex.toUpperCase()}` : word ? COLORS[word] : '', total: kg ? Math.round(kg[1] * 1000) : g ? Number(g[1]) : 1000 };
}
/** A name short enough for a label: "Matte PLA Filament (RFID) - 1kg" in "Carbon Black (000000)" becomes "Snapmaker Matte PLA Carbon Black". */
export function spoolName(name, detail, shop) {
  const tidy = s => s.replace(/\([^)]*\)/g, ' ').replace(/[™®]/g, '').replace(/\b(3D Printer|3D Printing|Filament|\d+(\.\d+)?\s*(kg|g|mm))(?!\w)/gi, ' ').replace(/\s+-\s*(?=$|\s)/g, ' ').replace(/\s+/g, ' ').trim();
  const base = tidy(name) || name.trim(), color = tidy(detail.split(' / ')[0]);
  return [shop && !base.toLowerCase().startsWith(shop.toLowerCase()) && shop, base, color].filter(Boolean).join(' ').slice(0, 60).trim();
}
export const isFilament = (kind, name) => /filament|\b(PLA|PETG|ABS|ASA|TPU|PCTG|PVA)\b/i.test(`${kind} ${name}`) && !/\b(dryer|dry ?box|holder|nozzle|hot ?end|plate|toolhead|hub|reel|sensor|feeder|extruder|sample)\b/i.test(name);

/** What is worth ordering: parts at their lowest number, filaments that are nearly gone, and material the queue needs more of than there is. */
export function needs({ stock, spools, wants, waiting = [], jobs = [], files = [], prefs }) {
  const open = wants.filter(w => w.state < 2), out = [], groups = new Map();
  for (const s of stock) if (s.count <= s.low && !open.some(w => w.stock_id === s.id || w.name === s.name)) out.push({ kind: 'part', name: s.name, why: s.count ? `${s.count} left` : 'None left', part: s });
  for (const s of spools) { const k = plain(`${s.name} ${s.material} ${s.color}`), g = groups.get(k) || { spool: s, left: 0 }; g.left += s.remaining; groups.set(k, g); }
  const listed = s => open.some(w => w.kind === 'spool' && (plain(w.name) === plain(s.name) || plain(w.spool.label) === plain(s.name) || (w.spool.color && w.spool.material === s.material && w.spool.color === s.color)));
  for (const { spool, left } of groups.values()) if (left <= prefs.lowSpool && !listed(spool)) out.push({ kind: 'spool', name: spool.name, why: `${Math.round(left)} g left`, spool });
  const need = {}, have = {}, plates = new Map(files.map(f => [f.id, f]));
  for (const w of [...waiting, ...jobs.filter(j => j.status === 'queued')]) {
    for (const f of plates.get(w.file_id)?.meta.plates.find(p => p.index === w.plate)?.filaments || []) if (f.type && f.grams > 0) { const t = f.type.toUpperCase(); need[t] = (need[t] || 0) + f.grams * (w.copies || 1); }
  }
  for (const s of spools) have[s.material] = (have[s.material] || 0) + s.remaining;
  const coming = t => open.reduce((a, w) => a + (w.kind === 'spool' && w.spool.material === t ? w.spool.total * w.count : 0), 0);
  // Without any spool of a material being tracked there is nothing to compare with.
  for (const [type, g] of Object.entries(need)) if (have[type] > 0 && g > have[type] + coming(type)) out.push({ kind: 'queue', name: `${type} for the queue`, why: `The queue needs ${Math.round(g)} g and you have ${Math.round(have[type])} g`, type, short: Math.round(g - have[type] - coming(type)) });
  return out;
}
