// The part passport: a small label with a code for a finished part. Scanning it shows how the part was made, with Print again.
import { h, api, act, open, show, dialog, toast, field } from './ui.js';
import { app, time, grams, thumb, icon } from './common.js';
import { colorName } from './match.js';
import { money } from './cost.js';
import { runs } from './asks.js';
import { queueDialog } from './jobs.js';
import { printSheet } from './slicer.js';

/** The address a label has to hold so that a phone can open it, and whether this one only works here. */
export async function labelBase() {
  const st = await api('GET', '/api/setup').catch(() => ({})), base = (st.web ? st.url : st.phone?.on ? st.phone.url : '') || location.origin;
  return { base, near: /\/\/(localhost|127\.)/.test(base) };
}
const day = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const SET = { layer_height: ['Layer height', 'mm'], wall_loops: ['Walls', ''], sparse_infill_density: ['Infill', ''], sparse_infill_pattern: ['Infill pattern', ''], nozzle_temperature: ['Nozzle', '°'], curr_bed_type: ['Plate', ''], enable_support: ['Supports', ''], brim_type: ['Brim', ''] };
function settingRows(s) {
  return Object.entries(SET).map(([k, [label, unit]]) => {
    let v = s[k]; if (Array.isArray(v)) v = [...new Set(v)].join(' / '); if (v === undefined || v === '') return null;
    if (k === 'enable_support') v = String(v) === '1' || v === true ? 'Yes' : 'No';
    return [label, `${String(v).replace(/_/g, ' ')}${unit && !String(v).endsWith(unit) ? (unit === '°' ? unit : ` ${unit}`) : ''}`];
  }).filter(Boolean);
}

/** Makes the labels. One print can hold many parts, so it asks how many. */
export async function partLabels(id) {
  let p; try { p = await api('GET', `/api/jobs/${id}/passport`); } catch (e) { return toast(e.message); }
  open('Labels for these parts', [h('p', { class: 'dim' }, `${p.name}, printed ${day(p.ended)} on ${p.printer}.`),
    field('How many labels', h('input', { name: 'n', type: 'number', min: '1', max: '60', value: String(Math.max(1, Math.min(60, p.objects.length))), required: true, inputmode: 'numeric' }), p.objects.length > 1 ? `There were ${p.objects.length} objects on the plate.` : ''),
    field('Extra line (optional)', h('input', { name: 'extra', maxlength: '40', placeholder: 'Left side, order 1042…' }))],
  'Make labels', async d => {
    await api('POST', `/api/jobs/${id}/passport`, {});
    const { base, near } = await labelBase(), { qr } = await api('GET', `/api/qr?text=${encodeURIComponent(`${base}/#part/${id}`)}`), n = +d.get('n'), extra = d.get('extra').trim();
    const what = [...new Set(p.filaments.map(f => [f.material, f.color && colorName(f.color)].filter(Boolean).join(' ')))].slice(0, 2).join(', ');
    setTimeout(() => show(n === 1 ? 'Part label' : `${n} part labels`, h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Scan it with a phone to see how the part was made, and to print it again. It keeps working after the file or the spool is gone.'),
      near && h('p', { class: 'note' }, 'Open Print Bench at the address your phone uses, and make the labels from there. Codes made here only work on this computer.'),
      h('div', { class: 'labels' }, Array.from({ length: n }, () => h('div', { class: 'label' }, h('img', { src: qr, alt: `Code for ${p.name}` }), h('div', null, h('b', null, p.name), what && h('span', null, what), h('span', null, day(p.ended)), extra && h('span', null, extra), h('span', null, `Part ${id}`)))))),
    h('button', { onclick: () => dialog.close() }, 'Close'), h('button', { class: 'primary', onclick: () => print() }, 'Print'))); // once this dialog has closed
  });
}

/** Everything about one printed part. */
export async function passportDialog(id) {
  let p; try { p = await api('GET', `/api/jobs/${id}/passport`); } catch (e) { return toast(e.message); }
  const f = p.file && app.data.files.find(x => x.id === p.file.id), fact = (t, v) => v && h('div', null, h('dt', null, t), h('dd', null, v)), rows = settingRows(p.settings);
  const good = p.status === 'done', spoolThere = x => x.spool && app.data.spools.some(s => s.id === x.spool);
  show(p.name, h('div', { class: 'stack passport' },
    p.film ? h('img', { class: 'film', src: `/api/jobs/${p.id}/photo`, alt: 'The part when it was finished' }) : f && h('div', null, thumb(f.id, p.file.plate, p.file.thumb)),
    h('p', { class: 'row' }, h('span', { class: `result ${p.status}` }, icon(good ? 'check' : 'alert'), good ? 'Came out well' : p.status === 'unknown' ? 'Result not known' : `Stopped at ${p.progress}%`), h('span', { class: 'dim small' }, `Part ${p.id}`)),
    h('dl', { class: 'facts' }, fact('Printed', `${day(p.ended)}, in ${time((p.ended - (p.started || p.ended)) / 1000)}`), fact('Printer', `${p.printer}${p.model && p.model !== p.printer ? ` (${p.model})` : ''}`), fact('Cost', p.cost > 0 && money(app.data.prefs, p.cost)), fact('For', p.project && [p.project.name, p.project.customer].filter(Boolean).join(', ')), fact('Made by', p.who), fact('Printed again', p.again > 0 && `${p.again} ${p.again === 1 ? 'other time' : 'other times'}`)),
    p.filaments.length > 0 && h('div', null, h('h3', null, 'Filament'), h('ul', { class: 'plain' }, p.filaments.map(x => h('li', { class: 'row' }, h('span', { class: 'dot', color: x.color || '#888888' }), h('span', { class: 'grow' }, x.name || [x.color && colorName(x.color), x.material].filter(Boolean).join(' ') || 'Not stated', x.name && x.material && !x.name.toUpperCase().includes(x.material) ? ` (${x.material})` : ''), x.grams > 0 && h('span', { class: 'dim num' }, grams(x.grams)),
      spoolThere(x) && h('button', { class: 'link small', onclick: () => { dialog.close(); app.go(`spool/${x.spool}`); } }, 'Spool'))))),
    (rows.length > 0 || p.profile) && h('div', null, h('h3', null, 'Settings'), h('dl', { class: 'facts' }, fact('Profile', p.profile), p.nozzle > 0 && fact('Nozzle size', `${p.nozzle} mm`), rows.map(([a, b]) => fact(a, b)))),
    (p.reason || p.remark) && h('p', { class: 'note' }, [p.reason, p.remark].filter(Boolean).join('. ')),
    !f && h('p', { class: 'dim small' }, 'The file is no longer here. Add it again to print this part once more.')),
  h('button', { onclick: () => dialog.close() }, 'Close'), runs() && h('button', { onclick: () => partLabels(p.id) }, 'Labels'),
  f && (runs() ? h('button', { class: 'primary', onclick: () => printSheet(f, p.file.plate) }, 'Print again') : h('button', { class: 'primary', onclick: act(async () => queueDialog(f, { plate: p.file.plate }), true) }, 'Ask for another')));
}
