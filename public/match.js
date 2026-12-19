// Works out which filament in the brand list a printer is talking about.
// A row is [name, "hex hex", [[grams, emptySpool], ...], nozzle, bed].
export const family = t => (t || '').toUpperCase().split(/[\s+-]/)[0];
const LINES = /^(matte|silk|galaxy|sparkle|marble|metal|glow|translucent|aero|lite|tough|hf|basic|support)\b|glow|sparkle|support/i;

const rgb = c => [0, 2, 4].map(i => parseInt(c.replace('#', '').slice(i, i + 2), 16));
/** Rows ordered by how close they look to a color like "#1F6FEB". */
export const byColor = (rows, color) => { const t = rgb(color), far = r => rgb(r[1]).reduce((n, v, i) => n + (v - t[i]) ** 2, 0); return [...rows].sort((a, b) => far(a) - far(b)); };

/** The catalog's name for a material a printer reports, such as TPU for TPU-95A. */
export function materialIn(brand, type) {
  const all = Object.keys(brand || {}), want = (type || '').toUpperCase();
  return all.find(m => m === want) || all.find(m => family(m) === family(want)) || '';
}

/** What a slot holds, as { brand, material, row }. Row is only set when the color matches exactly. */
export function matchSlot(catalog, slot, bambu) {
  // Bambu printers name the product ("PLA Matte") for Bambu's own spools; the U1 names the brand.
  const brand = bambu ? (slot.name ? 'Bambu Lab' : '') : Object.keys(catalog).find(b => b.toLowerCase() === (slot.name || '').toLowerCase()) || '';
  const material = materialIn(catalog[brand], slot.type);
  if (!material) return { brand, material: '', row: null };
  let rows = catalog[brand][material].filter(r => `#${r[1]}` === slot.color);
  if (bambu) {
    const line = slot.name.split(/\s+/).slice(1).join(' ').toLowerCase();
    rows = !line || line === 'basic' ? rows.filter(r => !LINES.test(r[0])) : rows.filter(r => r[0].toLowerCase().includes(line));
  }
  return { brand, material, row: rows.length === 1 ? rows[0] : null }; // two possible answers is not an answer
}

/** The slicer's settings for what a slot holds: the same product if it is known, or else a plain one of the same material. */
export function pickFilament(slot, list) {
  const type = (slot?.type || 'PLA').toUpperCase(), words = (slot?.name || '').toLowerCase(), same = list.filter(f => f.type === type), some = same.length ? same : list.filter(f => family(f.type) === family(type));
  return (slot?.code && list.find(f => f.code === slot.code)) || some.find(f => words && f.label.toLowerCase() === words) || some.find(f => words && f.label.toLowerCase() === `bambu ${words}`)
    
    || (words && (some.find(f => f.label.toLowerCase().startsWith(`${words} `) && /basic|general/i.test(f.label)) || some.find(f => f.label.toLowerCase().startsWith(`${words} `)))) || some.find(f => f.label.toLowerCase() === `generic ${type.toLowerCase()}`) || some.find(f => f.usual) || some.find(f => /^generic /i.test(f.label)) || some[0] || null;
}

/** A color in words, so it doesn't rest on telling two shades apart. */
export function colorName(c) {
  if (!/^#[0-9a-f]{6}/i.test(c || '')) return '';
  const [r, g, b] = rgb(c).map(v => v / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.12) return 'Black';
  if (s < 0.14 || d < 0.08) return l > 0.9 ? 'White' : l > 0.68 ? 'Light gray' : l > 0.38 ? 'Gray' : 'Dark gray';
  let hue = d === 0 ? 0 : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  if (hue < 0) hue += 360;
  if (hue >= 15 && hue < 48 && l < 0.42) return l < 0.25 ? 'Dark brown' : 'Brown';
  const name = hue < 15 || hue >= 345 ? 'Red' : hue < 40 ? 'Orange' : hue < 68 ? 'Yellow' : hue < 160 ? 'Green' : hue < 195 ? 'Teal' : hue < 255 ? 'Blue' : hue < 290 ? 'Purple' : 'Pink';
  return l < 0.28 ? `Dark ${name.toLowerCase()}` : l > 0.78 ? `Light ${name.toLowerCase()}` : name;
}
