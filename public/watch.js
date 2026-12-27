// Settings for what the camera watches (the first layer, and which object failed), for clearing the bed by itself, and for
// slicing new models for every printer. Also the lines about them on a printer's card.
import { h, api, act, open, show, field, select, dialog, toast } from './ui.js';
import { app, icon } from './common.js';
import { BEDS, toPicture, through, goodCorners } from './plane.js';

const card = (title, ...kids) => h('section', { class: 'panel', 'aria-label': title }, h('h2', null, title), kids);
const sw = (label, note, on, change, disabled) => h('label', { class: 'line' }, h('span', null, label, note && h('small', null, note)), h('input', { type: 'checkbox', role: 'switch', checked: on, disabled, onchange: act(change) }));
const short = m => app.data.models[m].name.replace('Bambu Lab ', '');
const START = [[0.15, 0.88], [0.85, 0.88], [0.72, 0.4], [0.28, 0.4]], SPOT = ['Front left', 'Front right', 'Back right', 'Back left'];

async function takePicture(p) {
  for (let i = 0; i < 4; i++) { const r = await fetch(`/api/printers/${p.id}/camera?size=large`); if (r.status === 200) return URL.createObjectURL(await r.blob()); if (r.status !== 204) throw new Error((await r.json().catch(() => ({}))).error || 'The camera gives no picture.'); }
  throw new Error('The camera gives no picture. Is the printer on?');
}
/** Four points to drag onto the corners of the bed. The grid shows whether they are right. */
export async function cornersDialog(p) {
  let src; try { src = await takePicture(p); } catch (e) { return toast(e.message); }
  const NS = 'http://www.w3.org/2000/svg', s = (t, a) => { const e = document.createElementNS(NS, t); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };
  let c = structuredClone(app.data.eyes.views[p.id] || START); const img = h('img', { src, alt: `The bed of ${p.name}`, draggable: false }), svg = s('svg', { viewBox: '0 0 1 1', preserveAspectRatio: 'none' }), says = h('p', { class: 'small', role: 'status' }), box = h('div', { class: 'corners' }, img, svg);
  const dots = c.map((_, i) => { const b = h('button', { type: 'button', class: 'corner', 'aria-label': `${SPOT[i]} corner. Arrow keys move it.` }, String(i + 1)); box.append(b); return b; });
  const draw = () => {
    const fine = goodCorners(c), m = fine && toPicture(BEDS[p.model], c), [x0, y0, x1, y1] = BEDS[p.model]; svg.replaceChildren();
    dots.forEach((b, i) => { b.style.left = `${c[i][0] * 100}%`; b.style.top = `${c[i][1] * 100}%`; });
    if (m) for (let k = 0; k <= 6; k++) for (const [a, b] of [[[x0 + (x1 - x0) * k / 6, y0], [x0 + (x1 - x0) * k / 6, y1]], [[x0, y0 + (y1 - y0) * k / 6], [x1, y0 + (y1 - y0) * k / 6]]]) { const [u, v] = through(m, ...a), [q, w] = through(m, ...b); svg.append(s('line', { x1: u, y1: v, x2: q, y2: w })); }
    says.className = fine ? 'small dim' : 'small due'; says.textContent = fine ? 'The grid should lie flat on the plate.' : 'The points have to go around the bed once, without crossing.'; submit.disabled = !fine;
  };
  const move = (i, x, y) => { c[i] = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))]; draw(); };
  dots.forEach((b, i) => {
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.focus(); b.setPointerCapture(e.pointerId); });
    b.addEventListener('pointermove', e => { if (!b.hasPointerCapture(e.pointerId)) return; const r = img.getBoundingClientRect(); move(i, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); });
    b.addEventListener('keydown', e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (d) { e.preventDefault(); const n = e.shiftKey ? 0.02 : 0.003; move(i, c[i][0] + d[0] * n, c[i][1] + d[1] * n); } });
  });
  const { submit } = open(`Where is the bed of ${p.name}?`, [h('p', { class: 'dim' }, 'Drag each point onto its corner of the area the printer can print on: 1 front left, 2 front right, 3 back right, 4 back left. Do this with an empty bed, right after a print started or with the bed up at the nozzle, because the bed moves down while it prints.'), box, says], 'Save', async () => { await api('POST', '/api/eyes', { view: { printerId: p.id, corners: c } }); toast('Saved.'); },
    app.data.eyes.views[p.id] && h('button', { type: 'button', class: 'danger', onclick: act(async () => { await api('POST', '/api/eyes', { view: { printerId: p.id, corners: null } }); dialog.close(); }) }, 'Forget'));
  dialog.className = 'slicing wider'; draw(); dialog.addEventListener('close', () => URL.revokeObjectURL(src), { once: true });
}

export function eyesCard() {
  const c = app.data.eyes, marked = app.data.printers.filter(p => c.views[p.id]), put = b => api('POST', '/api/eyes', b);
  return card('Camera checks', h('p', { class: 'dim' }, 'After the first layer, Print Bench compares the camera picture with what the file says should be on the bed. When one object fails, it can leave out just that one, finish the rest and queue the missing piece again.'),
    h('ul', { class: 'queue' }, app.data.printers.map(p => h('li', { class: 'row between' }, h('div', { class: 'grow' }, h('p', null, p.name), h('p', { class: 'dim small' }, c.views[p.id] ? p.eye?.text || 'The bed is marked.' : BEDS[p.model] ? 'Mark the corners of the bed first.' : 'Not possible here: its bed moves back and forth while it prints.')), BEDS[p.model] && h('button', { 'aria-label': `Mark the bed of ${p.name}`, disabled: !p.status.online, onclick: () => cornersDialog(p) }, c.views[p.id] ? 'Change' : 'Mark bed')))),
    h('label', { class: 'line' }, h('span', null, 'If something is missing after the first layer', h('small', null, 'It looks for a few seconds, so the print head doesn\'t hide anything.')), select('first', [['off', 'Don\'t check'], ['tell', 'Tell me'], ['pause', 'Pause and tell me'], ['skip', 'Leave that object out']], c.first, { disabled: !marked.length && c.first === 'off', onchange: e => put({ first: e.target.value }).catch(x => { toast(x.message); app.render(true); }) })),
    sw('Rescue a print when one object fails', app.data.detect?.on ? 'When failure detection sees which object it was, only that one is left out. If it isn\'t clear, the usual alert or pause follows.' : 'Needs failure detection, which is set up below.', c.rescue, () => put({ rescue: !c.rescue }), !marked.length && !c.rescue),
    sw('Ask Claude when the camera can\'t tell', app.data.ai.ready ? 'For filament in the color of the plate. It sends one camera picture to Anthropic, up to 20 times a day, about a cent each. Claude can only tell you or pause.' : 'Needs an Anthropic API key, under Shop, AI search.', c.ai, () => put({ ai: !c.ai }), !app.data.ai.ready && !c.ai));
}

// ---- clearing the bed
async function clearDialog(p) {
  let c; try { c = await api('GET', `/api/printers/${p.id}/clearbed`); } catch (e) { return toast(e.message); }
  const bambu = app.data.models[p.model].bambu, num = (name, v, min, max) => h('input', { name, type: 'number', min: String(min), max: String(max), required: true, inputmode: 'numeric', value: String(v) });
  open(`Clear the bed of ${p.name}`, [h('div', { class: 'note' }, h('p', null, 'Only for a printer with a plate changer or another device that takes the print off. Without one, this can crash the nozzle into a print.')),
    field(bambu ? 'G-code that clears the bed' : 'Macro or G-code that clears the bed', h('textarea', { name: 'code', rows: '6', class: 'mono', maxlength: '8000', spellcheck: false, placeholder: bambu ? 'From the maker of your plate changer' : 'CLEAR_BED' }, c.code), 'Copy it from the maker of the device. Print Bench does not check it.'),
    h('div', { class: 'pair' }, field('Wait until the bed is (°C)', num('cool', c.cool, 20, 60), 'Most prints let go below 35°.'), field('Then give it (seconds)', num('wait', c.wait, 5, 900), 'How long the device needs.')), field('Stop after this many prints', num('most', c.most, 1, 30), 'Then someone has to look and switch it on again.')], 'Save', async d => { await api('POST', `/api/printers/${p.id}/clearbed`, { code: d.get('code'), cool: +d.get('cool'), wait: +d.get('wait'), most: +d.get('most') }); if (d.get('code').trim()) setTimeout(() => clearSteps(p.id)); });
}
function clearSteps(id) {
  const p = app.data.printers.find(x => x.id === id), c = p?.clear, marked = app.data.eyes.views[id]; if (!c) return app.data.printers.length && setTimeout(() => app.data.printers.find(x => x.id === id)?.clear && clearSteps(id), 400);
  const run = () => open(`Run it on ${p.name} now?`, [h('p', null, 'The printer moves. Stay next to it, with your hand on the power switch, the first time.'), h('label', { class: 'check' }, h('input', { type: 'checkbox', required: true }), h('span', null, 'The clearing device is fitted and nothing else is in the way'))], 'Run it', async () => { await api('POST', `/api/printers/${id}/clearbed-run`, { sure: true }); toast('Sent to the printer.'); setTimeout(() => clearSteps(id)); });
  const turnOn = () => open(`Let ${p.name} go on by itself?`, [h('p', null, `After a print that finished well, it waits for ${c.cool}°, clears the bed, and compares the camera picture with your picture of the empty bed. Only if they match does the next print in the queue start, at most ${c.most} in a row. Nobody looks at the bed in between.`), h('label', { class: 'check' }, h('input', { type: 'checkbox', required: true }), h('span', null, 'I watched the command clear this printer\'s bed, and it works'))], 'Switch on', () => api('POST', `/api/printers/${id}/clearbed`, { on: true, sure: true }));
  const step = (done, text, ...b) => h('li', { class: 'row between wrap' }, h('span', { class: 'row grow stepline' }, icon(done ? 'check' : 'more'), h('span', { class: 'grow' }, text)), b);
  show(`Set up bed clearing on ${p.name}`, h('ul', { class: 'queue' }, step(true, 'The command is saved'), step(marked, 'The corners of the bed are marked', !marked && h('button', { onclick: () => cornersDialog(p) }, 'Mark bed')), step(false, 'Run the command with an empty bed and watch it', h('button', { onclick: run }, 'Run it')),
    step(c.photo, 'A picture of the empty bed is kept, taken right after the command ran', h('button', { onclick: act(async () => { await api('POST', `/api/printers/${id}/clearbed-photo`, {}); toast('Kept.'); setTimeout(() => clearSteps(id), 300); }) }, c.photo ? 'Take again' : 'Take picture'))),
  h('button', { onclick: () => dialog.close() }, 'Close'), h('button', { class: 'primary', disabled: !marked || !c.photo, onclick: turnOn }, 'Switch on'));
}
export function clearCard() {
  const list = app.data.printers; if (!list.length) return null;
  return card('Clearing the bed by itself', h('p', { class: 'dim' }, 'With a plate changer or an ejector, the queue can run on for days: cool down, clear, look with the camera, start the next print. It is off unless you set it up, and any doubt stops it.'),
    h('ul', { class: 'queue' }, list.map(p => h('li', { class: 'row between wrap' }, h('div', { class: 'grow' }, h('p', null, p.name), h('p', { class: p.clear?.note ? 'due small' : 'dim small' }, !p.clear ? `${short(p.model)}. Not set up.` : p.clear.on ? `On. ${p.clear.doing || `${p.clear.done} of ${p.clear.most} prints so far`}` : p.clear.note ? `Stopped. ${p.clear.note}` : 'Off.')),
      p.clear?.on ? h('button', { class: 'danger', onclick: act(() => api('POST', `/api/printers/${p.id}/clearbed`, { on: false })) }, 'Switch off') : p.clear && h('button', { onclick: () => clearSteps(p.id) }, 'Switch on…'), h('button', { 'aria-label': `Set up bed clearing on ${p.name}`, onclick: () => clearDialog(p) }, p.clear ? 'Edit' : 'Set up')))));
}

// ---- one model for every printer
export function everyCard() {
  const c = app.data.everywhere, can = new Set(app.data.sliceModels), list = [...new Set(app.data.printers.map(p => p.model))], not = list.filter(m => !can.has(m));
  return card('Slice for every printer', h('p', { class: 'dim' }, 'A new model is sliced for each kind of printer you have, so the day plan and "Best printer for this" can choose between all of them. You can also do it for one model from its card under Files.'),
    sw('Do it for every new model', 'Not for models you add as sliced files.', c.auto, () => api('POST', '/api/everywhere', { auto: !c.auto })),
    h('label', { class: 'line' }, h('span', null, 'Supports', h('small', null, 'It can\'t see which models need them.')), select('support', [['none', 'None'], ['tree', 'Tree'], ['normal', 'Normal']], c.support, { onchange: e => api('POST', '/api/everywhere', { support: e.target.value }).catch(x => toast(x.message)) })),
    not.length > 0 && h('p', { class: 'note' }, `No slicer is connected for ${not.map(short).join(', ')}. They are left out.`));
}
export async function sliceEverywhere(s) {
  try {
    const r = await api('POST', `/api/shapes/${s.id}/everywhere`, {}), names = l => l.map(x => x.replace('Bambu Lab ', '')).join(', '), not = r.not.map(n => `${n.name.replace('Bambu Lab ', '')} (${n.why})`).join(', ');
    if (r.started.length && !r.not.length) return toast(`Slicing for ${names(r.started)}.`);
    show(r.started.length ? 'Slicing' : 'Nothing to slice', h('div', { class: 'stack' }, r.started.length > 0 && h('p', null, `For ${names(r.started)}. The files show up under Files.`), not && h('p', { class: 'dim' }, `Not for ${not}.`)), h('button', { onclick: () => dialog.close() }, 'Close'));
  } catch (e) { toast(e.message); }
}

/** On a printer's card: what the camera made of the first layer, and what bed clearing is doing. */
export const watchLines = p => [
  p.eye && ['printing', 'paused'].includes(p.status.state) && ['ok', 'missing', 'unsure'].includes(p.eye.verdict) && h('p', { class: p.eye.verdict === 'missing' ? 'note' : 'dim small row' }, p.eye.verdict === 'ok' && icon('check'), p.eye.text),
  p.clear?.on && h('p', { class: 'dim small row' }, icon('care'), p.clear.doing || `Clears its bed by itself, ${p.clear.done} of ${p.clear.most} so far`), p.clear && !p.clear.on && p.clear.note && h('p', { class: 'note' }, `Bed clearing stopped. ${p.clear.note}`)].filter(Boolean);
