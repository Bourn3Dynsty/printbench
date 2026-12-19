// One box that finds anything: printers, files, spools, projects, past prints, pages and things to do.
import { h, dialog } from './ui.js';
import { app, icon, stateOf, grams, time } from './common.js';
import { files } from './library.js';
import { runs } from './asks.js';
import { askDialog } from './askbox.js';

const has = (text, words) => words.every(w => text.toLowerCase().includes(w));
/** Every result is { pic, name, note } and where it leads: go (a page), run (an action), file or job. extra holds pages and actions from the app itself. */
function find(q, extra) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), { printers, files: sliced, spools, projects, history } = app.data, out = [];
  const printer = p => ({ pic: 'printers', name: p.name, note: stateOf(p), go: `printer/${p.id}` });
  if (!words.length) return [...printers.slice(0, 6).map(printer), ...extra.filter(x => x.run)];
  const add = (list, text, make, most = 5) => { let n = 0; for (const x of list) if (n < most && has(text(x), words)) { out.push(make(x)); n++; } };
  add(printers, p => `${p.name} ${app.data.models[p.model].name}`, printer);
  add(extra, x => x.name, x => x, 4);
  add(projects, p => `${p.name} ${p.customer}`, p => ({ pic: 'projects', name: p.name, note: p.closed ? 'Finished project' : 'Project', go: `project/${p.id}` }));
  add(sliced, f => `${f.name} ${f.folder}`, f => ({ pic: 'files', name: f.name, note: f.meta.plates[0].seconds ? `File, ${time(f.meta.plates[0].seconds)}` : 'File', file: f }));
  add(app.data.shapes, s => `${s.name} ${s.folder} ${s.note}`, s => ({ pic: 'projects', name: s.name, note: 'Model', run: () => { files.kind = 'models'; files.folder = null; files.q = s.name; app.go('files'); } }));
  add(spools, s => `${s.name} ${s.material} ${s.brand}`, s => ({ pic: 'filament', name: s.name, note: `${grams(s.remaining)} left`, go: `spool/${s.id}` }));
  add(history, j => `${j.name} ${j.printer} ${j.remark}`, j => ({ pic: 'history', name: j.name, note: `${j.printer}, ${new Date(j.ended).toLocaleDateString([], { day: 'numeric', month: 'short' })}`, job: j }));
  // A question, or words that find nothing, can be asked instead.
  if (runs() && (words.length > 3 || q.includes('?'))) { const ask = { pic: 'search', name: `Ask: ${q.trim()}`, note: 'Your workshop', run: () => askDialog(q.trim()) }; if (q.includes('?')) out.unshift(ask); else out.push(ask); }
  return out;
}
export function searchDialog(extra, { file, job }) {
  if (!app.data || dialog.open) return;
  let list = [], at = 0;
  const results = h('div', { class: 'found2', role: 'listbox', id: 'found', 'aria-label': 'Results' });
  const input = h('input', { type: 'search', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'found', 'aria-label': 'Search everything', placeholder: 'Printers, files, spools, projects, prints', autocomplete: 'off' });
  const choose = x => { if (!x) return; dialog.close(); if (x.run) x.run(); else if (x.file) file(x.file); else if (x.job) job(x.job); else app.go(x.go); };
  const mark = () => {
    [...results.children].forEach((b, i) => b.setAttribute('aria-selected', i === at ? 'true' : 'false'));
    const b = results.children[at];
    if (b?.id) { input.setAttribute('aria-activedescendant', b.id); b.scrollIntoView({ block: 'nearest' }); }
  };
  const draw = () => {
    list = find(input.value, extra); at = 0;
    results.replaceChildren(...(list.length ? list.map((x, i) => h('button', { class: 'line', role: 'option', id: `found${i}`, tabindex: '-1', onclick: () => choose(x) }, icon(x.pic), h('span', { class: 'grow clip' }, x.name), h('span', { class: 'dim small' }, x.note))) : [h('p', { class: 'dim pad1' }, 'Nothing matches that.')]));
    mark();
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', e => {
    const k = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (k && list.length) { e.preventDefault(); at = (at + k + list.length) % list.length; mark(); } else if (e.key === 'Enter') { e.preventDefault(); choose(list[at]); }
  });
  dialog.className = 'search';
  dialog.replaceChildren(h('div', { class: 'stack' }, h('div', { class: 'find' }, icon('search'), input), results, h('div', { class: 'row end' }, h('button', { onclick: () => dialog.close() }, 'Close'))));
  draw(); dialog.showModal(); input.focus();
}
