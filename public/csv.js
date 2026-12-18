// Reads a spool list from a spreadsheet or another filament program.
/** The columns: what we call them, the heading we write, and the headings we understand. */
export const NEED = [
  ['name', 'Name', /^(name|spool ?name|filament|filament ?name|title|color ?name|subtype)$/], ['brand', 'Brand', /^(brand|vendor|vendor ?name|manufacturer|maker)$/], ['material', 'Material', /^(material|type|material ?type|filament ?type)$/], ['color', 'Color', /^(color|colour|hex|color ?hex|colour ?hex|rgba?|color ?code)$/],
  ['total', 'Full (g)', /^(full|total|initial ?weight|net ?weight|label ?weight|weight|filament ?weight|total ?weight)$/], ['remaining', 'Left (g)', /^(left|left ?now|remaining|remaining ?weight|current ?weight|amount ?left)$/], ['used', '', /^(used|used ?weight|weight ?used|consumed)$/], ['empty', 'Empty spool (g)', /^(empty|empty ?spool|spool ?weight|core ?weight|tare)$/],
  ['price', 'Price', /^(price|cost|paid)$/], ['place', 'Place', /^(place|shelf|location|storage ?location|shelf or box|where)$/], ['note', 'Note', /^(notes?|comments?)$/], ['nozzle', 'Nozzle °C', /^nozzle$/], ['bed', 'Bed °C', /^bed$/]];
const plain = t => String(t).replace(/\(.*?\)|[°$€£]|\bc$/gi, ' ').replace(/[_.-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/** A CSV file as rows of cells: commas, semicolons or tabs, with quotes. */
export function readTable(text) {
  text = text.replace(/^\uFEFF/, ''); const first = text.split(/\r?\n/, 1)[0], sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); } else cell += c;
  }
  rows.at(-1).push(cell.replace(/\r$/, ''));
  return rows.filter(r => r.some(x => x.trim()));
}
/** Spools from such a table, whatever order and (usual) names its columns have. Cells that start with ' to be safe in a spreadsheet lose it. */
export function spoolsFrom(rows) {
  const heads = (rows[0] || []).map(plain), at = {};
  for (const [k, , test] of NEED) { const i = heads.findIndex((x, n) => test.test(x) && !Object.values(at).includes(n)); if (i >= 0) at[k] = i; }
  if (at.material === undefined) throw new Error('The first line has to name the columns, with at least Material. Export your list here once to see how it should look.');
  const num = v => { let t = String(v ?? '').replace(/[^\d.,-]/g, ''); t = /,\d{3}(\D|$)/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.'); const n = parseFloat(t); return Number.isFinite(n) ? n : null; };
  return rows.slice(1).map(r => {
    const get = k => (at[k] === undefined ? '' : String(r[at[k]] ?? '').trim().replace(/^'(?=[=+\-@])/, '')), hex = /^#?([0-9a-f]{6})/i.exec(get('color'))?.[1], total = num(get('total')) || 1000, used = num(get('used')), left = num(get('remaining')) ?? (used !== null ? total - used : total), brand = get('brand'), material = get('material') || 'PLA';
    return { name: (get('name') || [brand, material].filter(Boolean).join(' ')).slice(0, 60), brand, material: material.slice(0, 20), color: hex ? `#${hex}` : '#888888', total, remaining: Math.round(Math.max(0, Math.min(total, left)) * 10) / 10, empty: num(get('empty')) || 0, price: num(get('price')) || 0, place: get('place'), note: get('note'), nozzle: get('nozzle'), bed: get('bed') };
  });
}
