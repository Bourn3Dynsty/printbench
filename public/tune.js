// Filament tests: print a small piece, say which step came out best (or let Claude look at a photo), and from then on that
// filament is sliced with what was found for that printer. On the Filament page.
import { h, api, act, open, ask, field, select, toast } from './ui.js';
import { app, icon, iconButton } from './common.js';
import { runs } from './asks.js';

const KINDS = {
  heat: ['Temperature', 'A tower printed from hot to cool. Look for clean bridges, sharp slopes and few strings.'],
  flow: ['Flow', 'Seven tiles with a little less to a little more filament. Look for a closed, even top without ridges.'],
  pressure: ['Pressure advance', 'A tower whose corners change with the height. Look for sharp corners that neither bulge nor have gaps.'],
  size: ['Size', 'A piece to measure with calipers, so holes and lids fit. About 14 g.'],
};
const stepText = (t, v) => (t.kind === 'heat' ? `${v}°` : t.kind === 'flow' ? (v === 1 ? 'as it is' : `${v > 1 ? '+' : '−'}${Math.abs(Math.round((v - 1) * 100))}%`) : String(v));
const nameOf = id => app.data.printers.find(p => p.id === id)?.name || 'a removed printer';
const found = t => [t.heat && `${t.heat}°`, t.flow && (t.flow === 1 ? 'flow as it is' : `flow ${t.flow > 1 ? '+' : '−'}${Math.abs(Math.round((t.flow - 1) * 100))}%`), t.pressure !== null && `pressure advance ${t.pressure}`, t.shrink && `shrinks ${(100 - t.shrink).toFixed(2)}%`, t.hole && `holes ${t.hole > 0 ? '+' : '−'}${Math.abs(t.hole)} mm`].filter(Boolean).join(', ');

export function testDialog(kind = 'heat', printerId) {
  const can = app.data.printers.filter(p => app.data.sliceModels.includes(p.model) && (p.status.slots || []).some(s => s.type));
  if (!can.length) return toast('Tests need a slicer that Print Bench can use, and a printer with filament loaded. See Settings, Your desktop.');
  const where = select('printer', can.map(p => [p.id, p.name]), can.some(p => p.id === printerId) ? printerId : can[0].id), slot = h('select', { name: 'slot', required: true }), what = h('div', { class: 'stack', role: 'radiogroup', 'aria-label': 'Test' });
  const draw = () => {
    const p = can.find(x => x.id === +where.value), bambu = app.data.models[p.model].bambu;
    slot.replaceChildren(...p.status.slots.filter(s => s.type).map(s => { const sp = app.data.spools.find(x => x.printer_id === p.id && x.slot === s.id); return h('option', { value: s.id }, `${s.label}: ${sp ? [sp.brand, sp.material, sp.name].filter(Boolean).join(' ') : !s.name ? s.type : s.name.toUpperCase().includes(s.type.toUpperCase()) ? s.name : `${s.name} ${s.type}`}`); }));
    const pick = what.querySelector(':checked')?.value || kind;
    what.replaceChildren(...Object.entries(KINDS).filter(([k]) => k !== 'pressure' || !bambu).map(([k, [t, d]]) => h('label', { class: 'check pick' }, h('input', { type: 'radio', name: 'kind', value: k, checked: k === pick, required: true }), h('span', null, h('b', null, t), h('small', { class: 'dim' }, d)))), bambu ? h('p', { class: 'dim small' }, 'Bambu printers measure pressure advance themselves, with flow dynamics calibration when a print starts.') : '');
  };
  where.addEventListener('change', draw); draw();
  open('Test a filament', [h('p', { class: 'dim' }, 'Best in this order: temperature, flow, then size. Print Bench remembers the result for this brand and kind of filament on this printer, whatever its color.'), h('div', { class: 'pair' }, field('Printer', where), field('Filament', slot)), what,
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'queue', checked: true }), h('span', null, 'Put it first in that printer\'s queue when it is sliced'))], 'Slice the test', async d => {
    await api('POST', '/api/tests', { kind: d.get('kind'), printerId: +d.get('printer'), slot: +d.get('slot'), queue: !!d.get('queue') });
    toast('The test is being sliced. Print it, then come back here with the result.');
  });
}

/** The longest side at most 1568 dots, which is all the AI uses. */
/** A photo made small enough to send, turned upright. */
export async function small(file) {
  const img = await createImageBitmap(file), by = Math.min(1, 1568 / Math.max(img.width, img.height)), c = h('canvas'); c.width = Math.round(img.width * by); c.height = Math.round(img.height * by);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('That picture could not be read.'))), 'image/jpeg', 0.88));
}
function resultDialog(t) {
  if (t.kind === 'size') {
    const mm = (name, label, hint) => field(label, h('input', { name, type: 'number', step: '0.01', min: '1', max: '200', required: true, inputmode: 'decimal' }), hint);
    return open('Measure the piece', [h('p', null, 'Let it cool first. Measure at mid height, not at the bottom edge, and take the middle of three tries.'), mm('long', 'Long side (mm)', 'Meant to be 100.'), mm('wide', 'Short side (mm)', 'Meant to be 40.'), mm('hole', 'Across the hole (mm)', 'Meant to be 20.')], 'Save', async d => { await api('POST', `/api/tests/${t.id}`, Object.fromEntries(['long', 'wide', 'hole'].map(k => [k, +d.get(k)]))); toast('Saved. New slices for this printer are corrected.'); });
  }
  const says = h('p', { class: 'small', role: 'status' }), steps = h('div', { class: 'levels', role: 'radiogroup', 'aria-label': 'Best step' }, t.levels.map((v, i) => h('label', null, h('input', { type: 'radio', name: 'best', value: String(i + 1), required: true }), h('b', null, String(i + 1)), h('small', null, stepText(t, v)))));
  const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: async () => {
    if (!file.files[0]) return;
    says.className = 'small dim'; says.textContent = 'Claude is looking at it…';
    try { const r = await api('POST', `/api/tests/${t.id}/photo`, await small(file.files[0])); if (r.best) steps.querySelector(`[value="${r.best}"]`).checked = true; says.textContent = r.best ? `Claude picks ${r.best}${r.sure === 'high' ? '' : ', but is not sure'}. ${r.why}` : `Claude can't tell from this picture. ${r.why}`; } catch (e) { says.className = 'small due'; says.textContent = e.message; }
    file.value = '';
  } });
  open(`${KINDS[t.kind][0]} test: which is best?`, [h('p', null, KINDS[t.kind][1].replace(/^[^.]*\. /, ''), ' The number is on each step.'), steps,
    app.data.ai.ready ? h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'with', onclick: () => file.click() }, icon('cameras'), 'Let Claude look at a photo'), h('span', { class: 'dim small' }, 'Straight on, in good light, with the numbers readable.'), file) : null, says], 'Save', async d => {
    const r = await api('POST', `/api/tests/${t.id}`, { best: +d.get('best') }); toast(r.note || 'Saved. New slices with this filament on this printer use it.');
  });
}

export function tunePanel() {
  if (!runs()) return null;
  const { found: list, tests } = app.data.tunes, waiting = tests.filter(t => !t.ended);
  if (!app.data.spools.length && !list.length && !waiting.length) return null;
  return h('section', { class: 'panel tunes', 'aria-label': 'Tuned filament' }, h('div', { class: 'row between wrap' }, h('h2', null, 'Tuned filament'), h('button', { onclick: () => testDialog() }, 'Test a filament')),
    waiting.length > 0 && h('ul', { class: 'queue' }, waiting.map(t => h('li', { class: 'row between wrap' }, h('div', { class: 'grow' }, h('p', null, `${KINDS[t.kind][0]} test, ${t.label}`), h('p', { class: 'dim small' }, t.file_id ? `For ${nameOf(t.printer_id)}. Print it, then fill in the result.` : `For ${nameOf(t.printer_id)}. Being sliced.`)), t.file_id && h('button', { class: 'primary', onclick: () => resultDialog(t) }, 'Fill in result'), iconButton('close', `Forget this test of ${t.label}`, act(() => api('DELETE', `/api/tests/${t.id}`)), { small: true })))),
    list.length ? h('ul', { class: 'queue' }, list.map(t => h('li', { class: 'row between wrap' }, h('div', { class: 'grow' }, h('p', null, t.label, h('span', { class: 'dim' }, ` on ${nameOf(t.printer_id)}`)), h('p', { class: 'dim small num' }, found(t) || 'Nothing to correct')), iconButton('trash', `Forget ${t.label} on ${nameOf(t.printer_id)}`, () => ask(`Forget how ${t.label} was tuned?`, `New slices for ${nameOf(t.printer_id)} use the slicer's own settings again.`, 'Forget', () => api('POST', '/api/tunes/forget', { printerId: t.printer_id, key: t.key })), { small: true }))))
      : h('p', { class: 'dim' }, 'Print a small test once, and every later slice uses the best temperature, flow and size for that filament on that printer.'));
}
/** For the slicing dialog: what is known about the filament in a slot, so it is no surprise. */
export function tunedHint(printerId, slotId) {
  const s = app.data.spools.find(x => x.printer_id === printerId && x.slot === slotId), x = app.data.printers.find(p => p.id === printerId)?.status.slots?.find(y => y.id === slotId);
  const key = `${s?.brand || (s ? '' : x?.name) || ''}|${s?.material || x?.type || ''}`.toLowerCase(), t = app.data.tunes.found.find(y => y.printer_id === printerId && y.key === key);
  return t ? `Tuned: ${found(t)}` : '';
}
