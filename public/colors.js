// "Group by color" for the queue, and what each printer throws away on a print with several colors.
import { h, api, act, show, dialog, toast } from './ui.js';
import { app, thumb, dueText } from './common.js';
import { groupByColor } from './colorsort.js';

const plateOf = x => app.data.files.find(f => f.id === x.file_id)?.meta.plates.find(p => p.index === x.plate);
/** The prints that wait in one queue, with what each needs. printer 0 is the shared queue. */
function waitingIn(printer) {
  const list = printer ? app.data.jobs.filter(j => j.printer_id === printer.id && j.status === 'queued' && !j.start_at) : app.data.waiting;
  const slots = p => (p.status.slots || []).filter(s => s.type).map(s => ({ type: s.type, color: s.color })), all = printer ? [printer] : app.data.printers.filter(p => !p.is_out);
  return { list: list.map(x => ({ id: x.id, name: x.name, due: x.due, file_id: x.file_id, plate: x.plate, need: (plateOf(x)?.filaments || []).map(f => ({ type: f.type, color: f.color })) })), loaded: all.flatMap(slots), places: Math.max(1, all.reduce((n, p) => n + (p.status.slots?.length || 0), 0)) };
}
/** How many spool changes another order would save. */
export function savesChanges(printer = null) { const w = waitingIn(printer); if (w.list.length < 3) return 0; const g = groupByColor(w.list, w.loaded, w.places); return g.before - g.after; }
export function groupDialog(printer = null) {
  const w = waitingIn(printer), g = groupByColor(w.list, w.loaded, w.places);
  const row = (x, i) => h('li', { class: 'row' }, h('span', { class: 'num dim' }, String(i + 1)), thumb(x.file_id, x.plate, plateOf(x)?.thumb), h('div', { class: 'grow' }, h('p', { class: 'clip' }, x.name), x.due && h('p', { class: 'dim small' }, dueText(x.due))), h('span', { class: 'row dots' }, x.need.map(f => h('span', { class: 'dot', color: f.color, title: f.type || 'Filament' }))));
  show(`Group ${printer ? printer.name : 'the queue'} by color`, h('div', { class: 'stack' }, h('p', null, h('b', null, `${g.after} spool ${g.after === 1 ? 'change' : 'changes'} instead of ${g.before}. `), h('span', { class: 'dim' }, 'Counted from what is loaded now. Prints with a date stay first.')), h('ol', { class: 'queue grouped' }, g.order.map(row))),
    h('button', { onclick: () => dialog.close() }, 'Cancel'), h('button', { class: 'primary', onclick: act(async () => { await api('POST', '/api/queue/order', { printerId: printer?.id || 0, ids: g.order.map(x => x.id) }); dialog.close(); toast('The queue has its new order.'); }) }, 'Use this order'));
}

const kept = new Map();
/** Grams thrown away for each printer, asked once per plate. */
export function wasteOn(fileId, plate) {
  const k = `${fileId}/${plate}`; if (kept.has(k)) return kept.get(k);
  const p = api('GET', `/api/files/${fileId}/waste?plate=${plate}`); p.catch(() => {}); kept.set(k, p); setTimeout(() => kept.delete(k), 60000); return p;
}
export function wasteText(x) {
  if (!x.swaps) return 'Nothing to rinse';
  return `${x.guess || !x.own ? 'About ' : ''}${x.grams >= 10 ? Math.round(x.grams) : x.grams} g, ${x.swaps} ${x.swaps === 1 ? 'change' : 'changes'}`;
}
