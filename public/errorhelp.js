// Help from the AI with one of the printer's own error messages: what it really means, what to do now and how to keep it away.
import { h, api, show, dialog, toast } from './ui.js';
import { app } from './common.js';
import { guideView, printerGuideDialog } from './guide.js';

const LIKELY = { high: 'Likely', medium: 'Possible', low: 'Less likely' };
const RESUME = { yes: 'You can resume the print once it is cleared.', after_fix: 'Fix it first, then resume the print.', no: 'This print is unlikely to be saved.', no_print: '' };
const away = { target: '_blank', rel: 'noopener noreferrer' };

function helpView(a) {
  const when = new Date(a.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return h('div', { class: 'stack advice' }, h('p', null, a.summary),
    a.now && h('div', { class: 'note' }, h('b', null, 'Right now: '), a.now, RESUME[a.resume] && h('span', null, ' ', RESUME[a.resume])),
    a.meaning && h('div', null, h('h4', null, 'What the printer noticed'), h('p', { class: 'dim' }, a.meaning)),
    a.causes.length > 0 && h('div', null, h('h4', null, 'Causes'), h('ul', { class: 'plain' }, a.causes.map(c => h('li', null, h('span', { class: `pill ${c.likelihood === 'high' ? 'warn' : ''}` }, LIKELY[c.likelihood] || c.likelihood), ' ', h('b', null, c.cause), h('span', { class: 'dim' }, ` ${c.why}`))))),
    a.steps[0]?.do?.length ? guideView({ title: 'Step by step', time: a.time, need: a.need, safe: a.safe, steps: a.steps }, `ai${a.at}`) : a.steps.length > 0 && h('div', null, h('h4', null, 'What to try, in this order'), h('ol', null, a.steps.map(f => h('li', null, h('b', null, f.step), h('span', { class: 'dim' }, ` ${f.detail}`))))),
    a.prevent.length > 0 && h('div', null, h('h4', null, 'Keep it from coming back'), h('ul', null, a.prevent.map(x => h('li', null, x)))),
    a.sources.length > 0 && h('div', null, h('h4', null, 'Read by the AI'), h('ul', { class: 'small' }, a.sources.map(x => h('li', null, h('a', { href: x.url, ...away }, x.title || x.url))))),
    h('p', { class: 'dim small' }, `${a.kept ? `Kept from ${when}, so it cost nothing this time` : `AI help from ${when}${a.cost ? `, about $${a.cost.toFixed(2)}` : ''}`}. Check it against what you see, and switch the printer off before reaching inside.`));
}

/** p is the printer, error the message as Print Bench shows it. */
export function errorHelpDialog(p, error) {
  const out = h('div', { class: 'stack' });
  const q = h('input', { type: 'text', maxlength: '300', placeholder: 'Optional: what you already tried, or what you see', 'aria-label': 'Question for the AI', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } } });
  const ask = async again => {
    go.disabled = true; go.textContent = 'Looking… (up to two minutes)';
    if (!out.firstChild || again) out.replaceChildren(h('p', { class: 'dim' }, 'The AI is reading what Print Bench knows about this printer, and Bambu\'s wiki, forum and Reddit.'));
    try { out.replaceChildren(helpView(await api('POST', `/api/printers/${p.id}/errorhelp`, { error, again, question: q.value }))); q.value = ''; }
    catch (e) { out.replaceChildren(h('p', { class: 'note' }, e.message)); toast(e.message); }
    go.disabled = false; go.textContent = 'Ask again';
  };
  const go = h('button', { type: 'button', onclick: () => ask(true) }, 'Ask again');
  show(`Help: ${p.name}`, h('div', { class: 'stack' }, h('p', { class: 'note' }, error), out, h('div', { class: 'row' }, q, go)), h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close'));
  dialog.className = 'howto'; ask(false);
}
/** The buttons beside an error: the guide for everyone, the AI's when an Anthropic key is set up. */
export function errorHelpButton(p, error) {
  const more = () => errorHelpDialog(p, error);
  return [h('button', { class: 'small', onclick: () => printerGuideDialog(p, error, more) }, 'How to fix it'), app.data.ai?.ready ? h('button', { class: 'small', onclick: more }, 'Ask the AI what to do') : null];
}
