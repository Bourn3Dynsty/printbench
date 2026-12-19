// Ask your workshop: one line to type a question in, and an answer from the real queue, spools and history.
import { h, api, act, show, dialog, toast } from './ui.js';
import { app, icon } from './common.js';
import { runs } from './asks.js';
import { printersDialog } from './advice.js';

const state = { text: '', answer: null, busy: false }; // kept, because the overview is drawn again whenever a printer moves on
/** Examples made from what is really there. */
function examples() {
  const { files, printers, spools } = app.data, f = files[0]?.name.replace(/\.(gcode\.3mf|3mf|gcode)$/i, ''), s = spools[0];
  return [f && `Can I finish 4 ${f} by tomorrow?`, s && `How much ${s.material} do I have?`, printers[0] && 'When is everything done?', 'What should I start next?'].filter(Boolean);
}
function answerView(a) {
  const prints = (a.queue || []).reduce((n, q) => n + q.copies, 0), file = a.compare && app.data.files.find(f => f.id === a.compare.file);
  return h('div', { class: `answer${a.yes === true ? ' yes' : a.yes === false ? ' no' : ''}`, role: 'status' }, h('p', { class: 'row' }, a.yes === null ? null : icon(a.yes ? 'check' : 'alert'), h('b', null, a.title)),
    a.lines.length > 0 && h('ul', { class: 'plain small' }, a.lines.map(l => h('li', null, l))),
    a.ai && h('p', { class: 'dim small' }, `Answered by Claude from your data${a.cost ? `, about $${a.cost.toFixed(3)}` : ''}. Check it before you rely on it.`),
    h('div', { class: 'row wrap' }, a.queue && h('button', { class: 'primary', onclick: act(async () => { for (const q of a.queue) await api('POST', '/api/jobs', { ...q, note: '' }); if (dialog.open) dialog.close(); toast(`${prints} ${prints === 1 ? 'print' : 'prints'} added to the queue`); app.go('queue'); }) }, prints === 1 ? 'Queue it' : `Queue these ${prints} prints`),
      file && h('button', { onclick: () => printersDialog(file, a.compare.plate) }, 'Compare printers'), a.go && h('button', { onclick: () => { if (dialog.open) dialog.close(); app.go(a.go); } }, 'Show me')));
}
function box(quick) {
  const input = h('input', { type: 'text', maxlength: '300', placeholder: 'Can I finish 12 brackets in black PETG by Friday?', 'aria-label': 'Ask your workshop', value: state.text, autocomplete: 'off', enterkeyhint: 'go', oninput: e => { state.text = e.target.value; } });
  const out = h('div'), draw = () => { out.replaceChildren(state.busy ? h('p', { class: 'dim' }, 'Working it out…') : state.answer ? answerView(state.answer) : h('div', { class: 'row wrap tries' }, examples().map(x => h('button', { type: 'button', class: 'small', onclick: () => { input.value = state.text = x; go(); } }, x)))); };
  const go = async () => {
    if (!state.text.trim() || state.busy) return;
    state.busy = true; draw();
    try { state.answer = await api('POST', '/api/ask', { text: state.text, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }); } catch (e) { state.answer = null; toast(e.message); }
    state.busy = false; draw();
  };
  draw(); if (quick) go();
  return h('form', { class: 'askbox', onsubmit: e => { e.preventDefault(); go(); } }, h('div', { class: 'row' }, h('div', { class: 'find grow' }, icon('search'), input), h('button', { class: 'primary' }, 'Ask')), out);
}
export const askPanel = () => runs() && h('section', { class: 'panel', 'aria-label': 'Ask your workshop' }, h('h2', null, 'Ask your workshop'), box());
/** From the search box: the question is already typed. */
export function askDialog(text) { state.text = text; state.answer = null; show('Ask your workshop', box(true), h('button', { onclick: () => dialog.close() }, 'Close')); }
