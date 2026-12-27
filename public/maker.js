// Describe a part and print it: a sentence, or a ready-made part, becomes a design with sizes to change, shown in 3D.
import { h, api, open, show, dialog, toast } from './ui.js';
import { app } from './common.js';
import { STARTERS, build, carve, valuesOf, volume, DesignError } from './partkit.js';
import { base64 } from './native.js';
import { sliceDialog, canSlice } from './slicer.js';
import { modelView, stage3d, putModel, bedOfModel } from './stage.js';

const ONE = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], BLUE = '#3b82f6';
const partOf = (d, v) => { const flat = Float32Array.from(carve(build(d, v).solids)); return [{ name: d.name, place: ONE, verts: flat, tris: Uint32Array.from({ length: flat.length / 3 }, (_, i) => i) }]; };
async function picture(parts) {
  let st; try { st = await stage3d(h('canvas'), { fixed: [480, 360] }); putModel(st, parts, { colors: [BLUE] }); st.now(); return await base64(await new Promise(ok => st.canvas.toBlob(ok, 'image/png'))); } catch { return ''; } finally { st?.stop(); }
}

/** Starts empty, from a ready-made part, or from one made before (saved: { id, design, values }). */
export function makerDialog(saved = null) {
  let design = saved?.design || null, values = saved?.values || {}, view = null, parts = null, wait;
  const ai = app.data.ai.ready, text = h('textarea', { rows: '2', maxlength: '1000', 'aria-label': 'What you need', placeholder: 'A wall hook for a 32 mm pipe with two screw holes' });
  const says = h('p', { class: 'small', role: 'status' }), stage = h('div', { class: 'stage' }, h('p', { class: 'dim' }, 'The part shows up here.')), sizes = h('div', { class: 'stack' }), go = h('button', { type: 'button', class: 'primary', onclick: () => describe() }, design ? 'Change it' : 'Make it');
  const draw = () => {
    if (!design) return;
    try {
      const made = build(design, values); parts = partOf(design, values); values = valuesOf(design, values);
      view.model.parts = parts; view.load();
      says.className = made.warn ? 'small due' : 'small dim'; says.textContent = made.warn || `${made.size.map(s => +s.toFixed(1)).join(' × ')} mm, about ${(volume(parts[0].verts) / 1000).toFixed(1)} cm³ of plastic when solid.`; submit.disabled = false;
    } catch (e) { if (!(e instanceof DesignError)) throw e; says.className = 'small due'; says.textContent = e.message; submit.disabled = true; }
  };
  const fill = () => {
    if (!view) { const model = { name: design.name, parts: partOf(design, values) }; view = Object.assign(modelView(model, { area: bedOfModel(app.data.printers[0]?.model) || USUAL, small: true }), { model }); stage.replaceChildren(view.el); }
    sizes.replaceChildren(h('h3', null, design.name), design.note && h('p', { class: 'dim small' }, design.note), ...design.sizes.map(s => {
      const step = Number.isInteger(s.value) && s.max - s.min > 20 ? '1' : '0.1', n = h('input', { type: 'number', min: String(s.min), max: String(s.max), step: 'any', value: String(values[s.id] ?? s.value), inputmode: 'decimal', 'aria-label': `${s.label}, number` }), r = h('input', { type: 'range', min: String(s.min), max: String(s.max), step, value: String(values[s.id] ?? s.value), 'aria-label': s.label });
      const set = (from, to) => { to.value = from.value; const v = +from.value; if (!(v >= s.min && v <= s.max)) return; values = { ...values, [s.id]: v }; clearTimeout(wait); wait = setTimeout(draw, 120); };
      r.addEventListener('input', () => set(r, n)); n.addEventListener('input', () => set(n, r));
      return h('div', { class: 'sizeline' }, h('span', null, s.label), r, n);
    }));
    draw();
  };
  const use = d => { design = d; values = {}; fill(); };
  const describe = async () => {
    if (text.value.trim().length < 5) return text.focus();
    go.disabled = true; go.textContent = 'Designing… (up to a minute)';
    try { const r = await api('POST', '/api/designs/describe', { text: text.value, ...(design && { design }) }); text.value = ''; use(r.design); } catch (e) { says.className = 'small due'; says.textContent = e.message; }
    go.disabled = false; go.textContent = design ? 'Change it' : 'Make it';
  };
  text.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); describe(); } });
  const { submit } = open(saved ? `Change ${design.name}` : 'Make a part', [stage,
    ai ? h('div', { class: 'stack' }, text, h('div', { class: 'row between wrap' }, h('p', { class: 'dim small grow' }, 'Give the measures that matter. Claude designs it from simple shapes; a design costs a few cents.'), go))
      : h('p', { class: 'dim small' }, 'Pick a ready-made part and change its sizes. To describe one in your own words, add an Anthropic API key under Shop, AI search.'),
    !saved && h('div', { class: 'tries', role: 'group', 'aria-label': 'Ready-made parts' }, STARTERS.map(d => h('button', { type: 'button', class: 'small', onclick: () => use(d) }, d.name))),
    sizes, says], saved ? 'Save' : 'Save as model', async () => {
    const r = await api('POST', '/api/designs', { design, values, ...(saved && { id: saved.id }), picture: await picture(parts) });
    toast(saved ? 'Changed. Slice it again to print the new size.' : 'Saved under Files, Models.');
    for (let i = 0; i < 40; i++) { const s = app.data.shapes.find(x => x.id === r.shape); if (s) { if (canSlice(s)) setTimeout(() => ready(s)); return; } await new Promise(ok => setTimeout(ok, 100)); }
  });
  submit.disabled = true; dialog.className = 'slicing two maker';
  if (design) fill(); else says.textContent = '';
}
const ready = s => show(`${s.name.replace(/\.3mf$/i, '')} is ready`, h('p', null, 'It is saved under Files, Models. Slice it now?'), h('button', { onclick: () => dialog.close() }, 'Later'), h('button', { class: 'primary', onclick: () => { dialog.close(); sliceDialog(s); } }, 'Slice'));
export const changeDesign = async id => { try { makerDialog(await api('GET', `/api/designs/${id}`)); } catch (e) { toast(e.message); } };
