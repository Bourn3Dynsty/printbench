// Before a print starts: what could go wrong with it on this printer, and which printer suits it best.
import { h, api, act, show, dialog, toast } from './ui.js';
import { app, time, icon } from './common.js';
import { money } from './cost.js';
import { runs } from './asks.js';
import { printNow, sliceDialog, canSlice } from './slicer.js';
import { queueDialog } from './jobs.js';
import { wasteOn, wasteText } from './colors.js';

const kept = new Map();
/** Asked once a minute at most, because several places on one page want the same answer. */
export function adviceOn(fileId, plate) {
  const k = `${fileId}/${plate}/${app.data.history[0]?.ended || 0}`, was = kept.get(k);
  if (was && Date.now() - was.at < 60000) return was.answer;
  const answer = api('GET', `/api/files/${fileId}/printers?plate=${plate}`); answer.catch(() => kept.delete(k));
  if (kept.size > 40) kept.clear();
  kept.set(k, { at: Date.now(), answer });
  return answer;
}
const nameOf = id => app.data.printers.find(p => p.id === id)?.name || '';
const odds = x => `${x.rate}% of prints like this come out well here${x.n ? ` (${x.n} with this filament so far)` : ''}`;
const riskItem = r => h('li', null, h('b', null, r.title), h('span', { class: 'dim' }, ` ${r.text}`), r.advice && h('p', { class: 'small' }, h('b', null, 'Do this: '), r.advice));

/** The check in the start dialog. It fills in by itself and never blocks the start. */
export function riskBox(fileId, plate, printerId, go) {
  const box = h('div', { class: 'riskbox', hidden: true });
  if (!fileId) return box;
  adviceOn(fileId, plate).then(a => {
    const me = a.printers.find(x => x.id === printerId), best = a.printers.find(x => x.id === a.best); if (!me?.ok) return;
    const hot = me.risks.some(r => !['care', 'wet'].includes(r.what)) || me.rate < 80, sooner = best && best.id !== me.id && best.free && !best.missing.length && !best.other;
    box.hidden = false; box.classList.toggle('hot', hot);
    box.replaceChildren(...[h('p', { class: 'row' }, icon(hot ? 'alert' : 'check'), h('b', null, hot ? 'Check this first' : me.risks.length ? 'Worth knowing' : 'Nothing speaks against it'), h('span', { class: 'dim small' }, odds(me))),
      me.risks.length > 0 && h('ul', null, me.risks.map(riskItem)),
      sooner && h('p', { class: 'small' }, `${best.name} suits it better: ${a.why[0].toLowerCase()}${a.why.slice(1)} `, go && h('button', { type: 'button', class: 'link', onclick: () => go(best.id) }, `Use ${best.name}`))].filter(Boolean));
  }).catch(() => { /* the print can start without it */ });
  return box;
}
/** One line for the dialogs that start several printers: only there when something is likely to go wrong. */
export function riskLine(fileId, plate, printerId) {
  const out = h('small', { class: 'off', hidden: true });
  if (fileId) adviceOn(fileId, plate).then(a => { const r = a.printers.find(x => x.id === printerId)?.risks?.find(x => !['care', 'wet'].includes(x.what)); if (r) { out.textContent = `${r.title}. ${r.advice}`; out.hidden = false; } }).catch(() => {});
  return out;
}

/** All printers side by side for one plate. */
export async function printersDialog(f, plate = f.meta.plates[0].index) {
  let a; try { a = await adviceOn(f.id, plate); } catch (e) { return toast(e.message); }
  const { prefs } = app.data, fileOf = id => app.data.files.find(x => x.id === id), can = a.printers.filter(x => x.ok), fastest = Math.min(...can.map(x => x.seconds)), cheapest = Math.min(...can.map(x => x.cost ?? Infinity)), safest = Math.max(...can.map(x => x.rate));
  const fact = (label, value, top) => h('div', null, h('dt', null, label), h('dd', { class: top && can.length > 1 ? 'good' : '' }, value));
  const colors = a.printers.some(x => x.colors > 1) || f.meta.plates.find(p => p.index === plate)?.filaments.length > 1, thrown = new Map(a.printers.map(x => [x.id, h('dd', null, '…')]));
  if (colors) wasteOn(f.id, plate).then(w => { const least = Math.min(...w.printers.map(x => x.grams)); for (const x of w.printers) { const el = thrown.get(x.id); if (!el) continue; el.textContent = wasteText(x); if (x.grams === least && w.printers.some(y => y.grams > least)) el.className = 'good'; } }, () => { for (const el of thrown.values()) el.textContent = 'Not known'; });
  const rinse = x => colors && h('div', null, h('dt', null, 'Thrown away'), thrown.get(x.id));
  const card = x => {
    const best = x.id === a.best, shape = x.shape && app.data.shapes.find(s => s.id === x.shape);
    return h('article', { class: `suit${best ? ' best' : ''}${x.ok ? '' : ' no'}`, 'aria-label': x.name }, h('div', { class: 'row between' }, h('b', null, x.name), best ? h('span', { class: 'pill good' }, 'Best') : h('span', { class: 'dim small' }, x.model)),
      x.ok ? [h('dl', null, fact('Print time', x.seconds ? time(x.seconds) : 'Not stated', x.seconds === fastest), fact('Cost', x.cost === null ? 'No prices set' : money(prefs, x.cost), x.cost !== null && x.cost <= cheapest + 0.005), fact('Comes out well', `${x.rate}%`, x.rate === safest), fact('Can start', x.free && !x.wait ? 'Now' : x.wait ? `In ${time(x.wait)}` : 'When it is free', x.free && !x.wait), rinse(x)),
        h('p', { class: 'dim small' }, [x.colors > 1 && `${x.colors} filaments${app.data.models[app.data.printers.find(p => p.id === x.id).model].ext === '.gcode' && x.colors <= 4 ? ', each on its own head' : ''}`, x.missing.length > 0 && `load ${x.missing.join(' and ')} first`, x.other && `from ${fileOf(x.file)?.name || 'another file'}`, !x.n && 'no prints with this filament here yet'].filter(Boolean).join(' · ')),
        x.risks[0] && h('p', { class: 'small off' }, x.risks[0].title)] : [colors && h('dl', null, rinse(x)), h('p', { class: 'dim small' }, x.why)],
      runs() && h('div', { class: 'row' }, x.ok ? h('button', { class: best ? 'primary' : '', onclick: act(async () => { const p = app.data.printers.find(y => y.id === x.id); if (x.free) { await printNow(fileOf(x.file), x.plate, p); } else queueDialog(fileOf(x.file), { printer_id: x.id, plate: x.plate }); }) }, x.free ? 'Print here' : 'Queue here') : shape && canSlice(shape) && h('button', { onclick: () => sliceDialog(shape, x.id) }, 'Slice it for this one')));
  };
  show(`Best printer for ${f.name}`, h('div', { class: 'stack' }, h('p', null, a.best ? h('b', null, `${nameOf(a.best)}. `) : 'No printer can run this now. ', a.why), h('div', { class: 'suits' }, a.printers.map(card)),
    h('p', { class: 'dim small' }, 'Times are the slicer\'s, corrected by how long prints really take on each printer. The chance is from your own history. A sliced file only runs on the printer it was made for, so other printers are compared when the same thing is sliced for them too.', colors && ' Thrown away is what it takes to rinse a nozzle between colors, counted from the file. The tower comes on top, and the slicer may share the colors out differently.')), h('button', { onclick: () => dialog.close() }, 'Close'));
}
