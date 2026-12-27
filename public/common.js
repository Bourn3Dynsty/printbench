// What every page shares: the current data, how things are written, and small pictures.
import { h, api, act, field } from './ui.js';
import { saveBlob } from './native.js';

/** data is everything the printers report; me says what this device may do. */
export const app = { data: null, me: null, go() {}, render() {} };

export const time = s => { s = Math.round(s / 60); return s < 1 ? 'under 1 min' : s < 60 ? `${s} min` : `${Math.floor(s / 60)} h ${s % 60} min`; };
export const clock = s => new Date(Date.now() + s * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const grams = g => (g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${Math.round(g)} g`);
export const STATE = { idle: 'Ready', preparing: 'Preparing', printing: 'Printing', paused: 'Paused', finished: 'Finished', failed: 'Stopped', cancelled: 'Cancelled', offline: 'Offline', error: 'Needs attention', unknown: 'Unknown', working: 'Busy', out: 'Out of service' };
export const ACTIVE = ['preparing', 'printing', 'paused'];
export const READY = ['idle', 'finished', 'failed', 'cancelled'];
/** Ready for something new. A printer can also be busy without printing, for example loading filament. */
export const isFree = s => s.online && READY.includes(s.state) && !s.working;
/** "Reserved for Sam until Tue 5:00 PM", while it lasts. */
export const heldText = p => (p.held && p.held.until > Date.now() ? `Reserved for ${p.held.by} until ${new Date(p.held.until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}${p.held.note ? `: ${p.held.note}` : ''}` : '');
export const lookOf = p => (p.is_out && !ACTIVE.includes(p.status.state) ? 'out' : p.status.working ? 'working' : p.status.state);
export const since = t => { if (!t) return ''; const d = new Date(t); return `since ${d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' })}`; };
/** What it is doing right now, next to the state itself. */
export const doingOf = p => (p.status.doing ? h('p', { class: `doing ${lookOf(p)}` }, p.status.doing) : null);

// Simple line drawings, so they follow the text color in light and dark.
const PATHS = {
  bookmark: 'M6.500 4h11a1 1 0 0 1 1 1v15l-6.500-4.500L5.500 20V5a1 1 0 0 1 1-1z', heart: 'M12 20s-7.500-4.600-7.500-10A4.200 4.200 0 0 1 12 7.500 4.200 4.200 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z',
  coin: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M15 8.800c-.6-.9-1.700-1.300-3-1.300-1.700 0-3 .8-3 2.100 0 3 6 1.600 6 4.700 0 1.300-1.300 2.200-3 2.200-1.400 0-2.600-.5-3.200-1.500 M12 5.800v12.400',
  shop: 'M6.200 8h11.600a1 1 0 0 1 1 .9l.9 10a1.500 1.500 0 0 1-1.500 1.600H5.800a1.500 1.500 0 0 1-1.500-1.600l.9-10a1 1 0 0 1 1-.9z M9 10.500V7a3 3 0 0 1 6 0v3.500',
  printers: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z M3 8h18 M10.500 8v2.500h3V8 M12 10.500v1.200 M7.500 17.500h9 M9.500 15.500h5', cameras: 'M5 6.500h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M15 10.500l4.200-2.600a.6.6 0 0 1 .8.5v7.200a.6.6 0 0 1-.8.5L15 13.500 M7 10h.01', files: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v3.500a1.500 1.500 0 0 0 1.500 1.500H19 M12 11.500l3 1.700v3.400l-3 1.700-3-1.700v-3.400z M9 13.200l3 1.700 3-1.700 M12 14.900v3.400',
  filament: 'M5.500 3.500h11 M5.500 20.500h11 M7.500 3.500v17 M14.500 3.500v17 M7.500 8h7 M7.500 12h7 M7.500 16h7 M14.500 12h3.500a1.500 1.500 0 0 1 1.500 1.500v7', history: 'M4 12a8 8 0 1 0 2.300-5.700L4 8.500 M4 4v4.500h4.500 M12 8v4l2.800 1.800',
  stats: 'M4 4v14a2 2 0 0 0 2 2h14 M8 15l3.500-4 3 2.500L19 8', setup: 'M4 7h8 M18 7h2 M15 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z M4 17h2 M12 17h8 M9 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01', pause: 'M8.5 5v14 M15.5 5v14', play: 'M7 4.5 19 12 7 19.5z', stop: 'M6 6h12v12H6z', plus: 'M12 5v14 M5 12h14', close: 'M6 6l12 12 M18 6 6 18',
  power: 'M12 3v8 M7.1 6.3a7 7 0 1 0 9.8 0',
  light: 'M9.5 18h5 M10.5 21h3 M12 3a6 6 0 0 0-3.8 10.6c.8.7 1.3 1.4 1.3 2.4h5c0-1 .5-1.7 1.3-2.4A6 6 0 0 0 12 3z', up: 'M6 14.5 12 8.5l6 6', down: 'M6 9.5l6 6 6-6', left: 'M14.5 6l-6 6 6 6', back: 'M19 12H5 M11 6l-6 6 6 6', right: 'M9.5 6l6 6-6 6',
  home: 'M5 4h4a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M15 4h4a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M15 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z M5 15h4a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z', edit: 'M4 20l1-4.5L16.5 4 20 7.5 8.5 19z', check: 'M5 12.5 10 17.5 19.5 7', alert: 'M12 4 21 20H3z M12 10v4.5 M12 17.2v.1', download: 'M12 4v11 M7 10.5l5 5 5-5 M4 20h16', queue: 'M10 6h10 M10 12h10 M10 18h6 M4.500 4.600 7.500 6l-3 1.400z M4.500 10.600 7.500 12l-3 1.400z M4.500 16.600 7.500 18l-3 1.400z', care: 'M14.5 6.5a4 4 0 0 0 5 5L12 19a2.5 2.5 0 0 1-3.5 0L5 15.500a2.500 2.500 0 0 1 0-3.500l7.500-7.500a4 4 0 0 1 5-1L14.500 6.500z', list: 'M4 6h16 M4 12h16 M4 18h16', search: 'M10.5 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13z M15.500 15.500 20 20', trash: 'M5 7h14 M10 7V4.500h4V7 M7 7l1 12.500h8L17 7', label: 'M4 4h7l9 9-7 7-9-9z M8 8h.01',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3 M16 4h3a1 1 0 0 1 1 1v3 M20 16v3a1 1 0 0 1-1 1h-3 M8 20H5a1 1 0 0 1-1-1v-3 M8 8.500v7 M11 8.500v7 M13.500 8.500v7 M16 8.500v7',
  projects: 'M4 7.500 12 3.500l8 4v9l-8 4-8-4z M4 7.500l8 4 8-4 M12 11.500v9', layers: 'M12 4l9 4.500-9 4.500-9-4.500z M3 12.500l9 4.500 9-4.500 M3 16.500 12 21l9-4.500', minus: 'M5 12h14', full: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  film: 'M4 5h16v14H4z M8 5v14 M16 5v14 M4 9.500h4 M4 14.500h4 M16 9.500h4 M16 14.500h4',
  menu: 'M4 6.500h16 M4 12h16 M4 17.500h16', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2.500v2 M12 19.500v2 M2.500 12h2 M19.500 12h2 M5.300 5.300l1.400 1.400 M17.300 17.300l1.400 1.400 M5.300 18.700l1.400-1.400 M17.300 6.700l1.400-1.400', moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z', person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M4.500 20.500c.8-4 3.800-6 7.500-6s6.700 2 7.500 6',
  nozzle: 'M8 3.500h8V11h-8z M9.500 11v3l2.500 3 2.500-3v-3 M12 17v1.500 M5 21h14', bed: 'M3 17.500h18 M5 21h14 M7 14c-1.500-2 1.500-3 0-5.500 M12 14c-1.500-2 1.500-3 0-5.500 M17 14c-1.500-2 1.500-3 0-5.500', chamber: 'M10 13.500V5.500a2 2 0 1 1 4 0v8a4 4 0 1 1-4 0z M12 9v7', time: 'M7 3.500h10 M7 20.500h10 M8 3.500c0 5 8 5 8 8.500s-8 3.500-8 8.500 M16 3.500c0 5-8 5-8 8.500s8 3.500 8 8.500', weight: 'M5.500 9h13L21 20H3z M12 4a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z', coin: 'M12 3.500v17 M16 7.500c-1-1.300-2.300-1.700-4-1.700-2.200 0-3.800 1-3.800 2.900 0 4.200 8 2.200 8 6.400 0 2-1.800 3.100-4.200 3.100-2 0-3.500-.6-4.500-2.200', upload: 'M12 16V5 M7 9.500l5-5 5 5 M4 20h16',
  truck: 'M3 6.500h10.500v10H3z M13.500 10h4l3 3.500v3h-7 M7 18.500a1.700 1.700 0 1 0 .01 0 M17 18.500a1.700 1.700 0 1 0 .01 0',
  all: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', PATHS[name]); svg.append(path);
  return svg;
}
/** A button with a picture. The label is always there for screen readers, and shown unless small is set. */
export const iconButton = (name, label, onclick, { small, cls, ...rest } = {}) =>
  h('button', { type: 'button', class: [small ? 'square' : 'with', cls].filter(Boolean).join(' '), ...(small && { 'aria-label': label, title: label }), onclick, ...rest }, icon(name), !small && label);

/** A photo you took of the printer, if there is one. */
export const photoOf = p => p.photo > 0 && h('img', { class: 'thumb photo', src: `/api/printers/${p.id}/photo?v=${p.photo}`, alt: '' });
// A leading = + - or @ would be run as a formula by spreadsheet programs.
const cell = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`; return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v; };
/** Saves rows as a file that spreadsheet programs open. */
export function saveTable(lines, name) {
  saveBlob(new Blob(['\ufeff' + lines.map(l => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }), name);
}
export const thumb = (fileId, plate, has) => (has ? h('img', { class: 'thumb', loading: 'lazy', decoding: 'async', src: `/api/files/${fileId}/thumb?plate=${plate}`, alt: '' }) : h('div', { class: 'thumb none' }, icon('files')));
/** A print that is only for some of the objects on its plate, after the others came out well. */
export const onlyText = x => {
  if (!x.only) return '';
  const ids = JSON.parse(x.only), list = app.data.files.find(f => f.id === x.file_id)?.meta.plates.find(p => p.index === x.plate)?.objects || [], names = ids.map(i => list.find(o => String(o.id ?? o[0]) === String(i))).map(o => o && (o.name ?? o[1]));
  return names.every(Boolean) ? `Only ${names.join(' and ')}, the rest is left out` : `Only ${ids.length === 1 ? 'one object' : `${ids.length} objects`}, the rest is left out`;
};
/** Whether a sliced file can print on this printer: the right kind of file, made for it or for one that takes the same files. */
export const fitsOn = (f, p) => { const m = app.data.models[p.model]; return f.name.toLowerCase().endsWith(m.ext) && (!f.meta.printerModel || m.takes.includes(f.meta.printerModel)); };
export const plateOf = j => app.data.files.find(f => f.id === j.file_id)?.meta.plates.find(p => p.index === j.plate);
export const stateOf = p => h('span', { class: `state ${lookOf(p)}`, title: p.since ? `${STATE[lookOf(p)]} ${since(p.since)}` : null }, STATE[lookOf(p)]);

export const send = (p, action, value) => api('POST', `/api/printers/${p.id}/control`, { action, value });
export const control = (p, action, value) => act(() => send(p, action, value));

export function table(heads, rows) {
  const cols = heads.map(x => x.split(':'));
  return h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, cols.map(([t, c]) => h('th', { class: c, scope: 'col' }, t)))),
    h('tbody', null, rows.map(r => h('tr', null, r.map((c, i) => h('td', { class: cols[i][1] }, c)))))));
}
// ---- deadlines: a day, which ends at its last minute
const day = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
export const dueText = t => {
  const n = Math.round((day(t) - day(Date.now())) / 864e5), on = new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return n < 0 ? `Was due ${on}` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : `Due ${on}`;
};
export const dueClass = x => (x.due && !x.closed && x.due - Date.now() < 864e5 ? 'due' : 'dim');
export const dueFrom = v => { if (!v) return null; const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d, 23, 59).getTime(); };
const dayValue = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const dueField = t => field('Deadline (optional)', h('input', { name: 'due', type: 'date', value: t ? dayValue(t) : '' }));

/** How far something is, with the number written on the bar. */
export const meter = (value, label, cls = '') => { const v = Math.max(0, Math.min(100, Math.round(value || 0))); return h('div', { class: `meter ${cls}${v < 14 ? ' little' : ''}`, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(v), 'aria-label': label }, h('i', { style: `width:${v}%` }, h('span', null, `${v}%`))); };
/** One figure with its picture, for the line above a list. */
export const figure = (pic, label, value) => h('div', { class: 'figure' }, icon(pic), h('div', null, h('b', null, label), h('span', { class: 'num' }, value)));
export const theme = { get: () => document.documentElement.dataset.theme || 'auto', set(v) {
  if (v === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v;
  try { localStorage.setItem('theme', v); } catch { /* private window */ }
  document.querySelector('meta[name=theme-color]').content = theme.dark() ? '#1c1f24' : '#ffffff';
}, dark: () => { const t = theme.get(); return t === 'auto' ? matchMedia('(prefers-color-scheme: dark)').matches : t === 'dark'; } };

/** A row of choices where one is picked. */
export function choices(label, options, value, pick, cls) {
  const el = h('div', { class: cls || 'choices', role: 'group', 'aria-label': label });
  const draw = v => el.replaceChildren(...options.map(([k, t]) => h('button', { type: 'button', 'aria-pressed': k === v ? 'true' : 'false', onclick: () => { draw(k); el.querySelector('[aria-pressed=true]').focus(); pick(k); } }, t)));
  draw(value);
  return el;
}
