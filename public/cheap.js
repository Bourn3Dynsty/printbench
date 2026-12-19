// Printing when power is cheap: the setting, and what it offers where a print is started.
import { h, api, act, field, toast } from './ui.js';
import { app, time } from './common.js';

const at = t => new Date(t).toLocaleString([], { weekday: new Date(t).toDateString() === new Date().toDateString() ? undefined : 'short', hour: 'numeric', minute: '2-digit' });
/** When a held print would start, or 0 when power is cheap now or the hours are not set. */
export const cheapStart = () => { const c = app.data.cheap; return c?.on && !c.now && c.starts && c.starts < Date.now() + 47 * 36e5 ? Math.max(c.starts, Date.now() + 90000) : 0; };
export const cheapLabel = () => `When power is cheap (${at(cheapStart())})`;
/** What a print of this length means for the cheap hours. */
export function cheapNote(seconds) {
  const c = app.data.cheap, from = cheapStart(); if (!from || !c.ends || !(seconds > 0)) return '';
  const over = (from + seconds * 1000 - c.ends) / 1000;
  return over > 300 ? `It starts ${at(from)} and takes about ${time(seconds)}, so the last ${time(over)} run at the normal price.` : `It starts ${at(from)} and is done before the cheap hours end.`;
}

export function cheapCard() {
  const c = app.data.cheap; if (!c) return null;
  const cur = app.data.prefs.currency, body = h('div', { class: 'stack' });
  const save = b => api('POST', '/api/cheap', { ...b, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const times = h('form', { class: 'stack', onsubmit: async e => { e.preventDefault(); const d = new FormData(e.target); try { await save({ on: true, from: d.get('from'), to: d.get('to'), weekend: !!d.get('weekend'), price: +d.get('price') || 0 }); toast('Saved'); app.render(true); } catch (x) { toast(x.message); } } },
    h('div', { class: 'pair' }, field('Cheap from', h('input', { name: 'from', type: 'time', value: c.from, required: true })), field('Until', h('input', { name: 'to', type: 'time', value: c.to, required: true }))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'weekend', checked: c.weekend }), h('span', null, 'All day on Saturday and Sunday')),
    field(`Electricity per kWh in those hours (${cur})`, h('input', { name: 'price', type: 'number', min: '0', max: '100', step: 'any', inputmode: 'decimal', value: c.price ? String(c.price) : '', placeholder: 'Optional' }), 'Used for the cost of prints that ran then. The normal price is under Costs.'),
    h('div', { class: 'row' }, h('button', null, c.on ? 'Save' : 'Turn on'), c.on && h('button', { type: 'button', onclick: act(async () => { await save({ on: false }); app.render(true); }) }, 'Turn off')));
  body.append(...[c.on && h('p', { class: 'dim small' }, c.now ? `Power is cheap now${c.ends ? `, until ${at(c.ends)}` : ''}.` : c.starts ? `The next cheap hours start ${at(c.starts)}.` : ''), times].filter(Boolean));
  return h('section', { class: 'panel', 'aria-label': 'Cheap power' }, h('h2', null, 'Cheap power'), h('p', { class: 'dim' }, 'If your electricity is cheaper at some hours, set them here. You can then start a print, or the next print on every free printer, when they begin. You check the beds beforehand, and nothing starts if a printer was used in the meantime.'), body);
}
