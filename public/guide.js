// Shows a step-by-step guide: what it is about, what you need, and steps to tick off. What you ticked is kept on this device.
import { h, api, act, show, dialog } from './ui.js';
import { app } from './common.js';
import { sliceGuide, printerGuide } from './guides.js';

const WHERE = { app: 'In Print Bench', slicer: 'In your slicer', printer: 'At the printer', pc: 'On your PC' };
const GO = { slice: 'Slice again', arrange: 'Arrange on the plate', open: 'Open in slicer', models: 'Open Models', desktop: 'Open Settings' };
const store = { get: k => { try { return JSON.parse(localStorage.getItem(`guide-${k}`)) || []; } catch { return []; } }, set: (k, v) => { try { if (v.length) localStorage.setItem(`guide-${k}`, JSON.stringify(v)); else localStorage.removeItem(`guide-${k}`); } catch { /* private window */ } } };
const short = t => { let n = 0; for (const c of t) n = (n * 31 + c.charCodeAt(0)) | 0; return (n >>> 0).toString(36); };

/** key: what the ticks are kept under. go: { slice: fn, ... } for the buttons that can be used here. */
export function guideView(g, key, go = {}) {
  key = `${key}-${short(g.title + g.steps.map(s => s.step).join())}`;
  const done = new Set(store.get(key).filter(i => i < g.steps.length)), bar = h('progress', { max: String(g.steps.length), 'aria-label': 'Steps done' }), count = h('span', { class: 'dim small num', role: 'status' }), items = [];
  const draw = () => {
    bar.value = done.size; count.textContent = done.size === g.steps.length ? 'All steps done' : `${done.size} of ${g.steps.length} steps done`;
    const next = g.steps.findIndex((_, i) => !done.has(i));
    items.forEach((el, i) => { el.classList.toggle('gd-done', done.has(i)); el.classList.toggle('gd-now', i === next); });
  };
  const list = h('ol', { class: 'gd-steps' }, g.steps.map((s, i) => {
    const body = h('details', { open: !done.has(i) }, h('summary', null, h('b', null, s.step), WHERE[s.where] && h('span', { class: 'pill' }, WHERE[s.where])),
      h('div', { class: 'stack' }, h('ol', null, s.do.map(x => h('li', null, x))),
        s.check && h('p', { class: 'gd-ok' }, h('b', null, 'It worked if: '), s.check), s.if_not && h('p', { class: 'gd-no' }, h('b', null, 'If not: '), s.if_not),
        go[s.act] && h('div', null, h('button', { onclick: go[s.act] }, GO[s.act]))));
    const tick = h('input', { type: 'checkbox', checked: done.has(i), 'aria-label': `Step ${i + 1} done: ${s.step}`, onchange: e => { if (e.target.checked) done.add(i); else done.delete(i); body.open = !e.target.checked; store.set(key, [...done]); draw(); } });
    const el = h('li', null, h('label', { class: 'gd-tick' }, tick, h('span', { class: 'num' }, String(i + 1))), body); items.push(el); return el;
  }));
  draw();
  return h('div', { class: 'stack guide' }, h('h3', null, g.title), g.about && h('p', null, g.about),
    (g.time || g.need?.length > 0) && h('p', { class: 'dim small' }, [g.time && `Takes ${g.time}.`, g.need?.length > 0 && `You need: ${g.need.join(', ').replace(/, ([A-Z])(?=[a-z ])/g, (_, c) => `, ${c.toLowerCase()}`)}.`].filter(Boolean).join(' ')),
    g.safe && h('p', { class: 'note' }, h('b', null, 'Stay safe: '), g.safe), h('div', { class: 'gd-bar' }, bar, count), list);
}
const closing = () => h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close');
const away = { target: '_blank', rel: 'noopener noreferrer' };

/** How to fix a printer's error. more: opens the AI's help, when there is a key. */
export function printerGuideDialog(p, error, more) {
  const code = /\b([0-9A-F]{4}(?:_[0-9A-F]{4})+)\b/.exec(error)?.[1];
  show(`How to fix it: ${p.name}`, h('div', { class: 'stack' }, h('p', { class: 'note' }, error), guideView(printerGuide(error), `p${p.id}`),
    h('p', { class: 'dim small' }, 'This is Print Bench\'s general guide for this kind of error. ', app.data.ai?.ready ? 'The AI can write one for this exact error, using what it knows about your printer.' : 'With an Anthropic key under Shop, Deals, the AI can write one for this exact error.'),
    h('div', { class: 'row wrap' }, app.data.ai?.ready && h('button', { onclick: more }, 'Ask the AI what to do'), code && app.data.models[p.model].wiki && h('a', { href: `https://wiki.bambulab.com/en/${app.data.models[p.model].wiki}/troubleshooting/hmscode/${code}`, ...away }, 'Bambu\'s page for this code'))), closing());
  dialog.className = 'howto';
}
/** How to get a model to slice. j is the failed slice; go: what the buttons in the steps do. */
export async function sliceGuideDialog(j, go = {}) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim', role: 'status' }, 'Looking at the model…')), able = ['owner', 'operator'].includes(app.me.role);
  show(`How to fix it: ${j.name}`, box, closing()); dialog.className = 'howto';
  let x = {}; try { x = await api('GET', `/api/slices/${j.id}/guide`); } catch { /* without its size it is still a good guide */ }
  const draw = () => {
    const q = h('input', { type: 'text', maxlength: '300', placeholder: 'Optional: what you already tried', 'aria-label': 'What you already tried' });
    const write = h('button', { onclick: act(async () => { write.textContent = 'Claude is writing it… (about a minute)'; try { x = { ...x, guide: await api('POST', `/api/slices/${j.id}/guide`, { question: q.value }) }; if (box.isConnected) draw(); } finally { write.textContent = x.guide ? 'Write it again' : 'Write a guide for this model'; } }) }, x.guide ? 'Write it again' : 'Write a guide for this model');
    box.replaceChildren(h('p', { class: 'note' }, j.error), guideView(x.guide || sliceGuide(j.error, x.fit), `s${j.shapeId}`, go),
      x.guide ? h('p', { class: 'dim small' }, `Written by Claude for this model${x.guide.cost ? `, about $${x.guide.cost.toFixed(2)}` : ''}. Menus in your slicer can be named a little differently.`) : h('p', { class: 'dim small' }, app.data.ai?.ready ? 'This is Print Bench\'s guide for this kind of problem. Claude can write one for this exact model, for a few cents.' : 'With an Anthropic key under Shop, Deals, Claude can write one for this exact model.'),
      app.data.ai?.ready && able ? h('div', { class: 'row wrap' }, h('div', { class: 'grow' }, q), write) : '');
  };
  if (box.isConnected) draw();
}
