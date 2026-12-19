// The forecast on the filament page: which filament runs out when, at the pace of the last month and with what is queued.
import { h, api, act, toast } from './ui.js';
import { app, grams } from './common.js';
import { buyAgain } from './buy.js';
import { runs } from './asks.js';

const when = d => { const t = new Date(Date.now() + d * 864e5); return t.toLocaleDateString([], d < 6 ? { weekday: 'long' } : { day: 'numeric', month: 'short' }); };
export function runoutPanel() {
  const all = (app.data.forecast || []).filter(f => f.days !== null), soon = all.filter(f => f.days <= 21 || f.short), list = soon.slice(0, 8);
  if (!all.length) return null;
  const spool = f => app.data.spools.find(s => s.id === f.spool), words = f => `${f.material} ${f.color}`;
  const hunt = f => act(async () => { try { await api('POST', '/api/hunts', { text: words(f) }); toast(`Looking out for deals on ${f.color.toLowerCase()} ${f.material}. See Shop.`); } catch (e) { if (!/already/.test(e.message)) throw e; toast('You already look out for that one. See Shop for its best price.'); } });
  const line = f => h('li', null, h('span', { class: 'reel', color: f.hex }), h('div', { class: 'grow' }, h('p', null, h('b', null, `${f.color} ${f.material}`), ' ', h('span', { class: f.days <= 10 ? 'pill warn' : 'pill' }, f.short ? 'Not enough for the queue' : f.days === 0 ? 'Used up by the queue' : `About ${f.days} ${f.days === 1 ? 'day' : 'days'}, ${when(f.days)}`)),
    h('p', { class: 'dim small num' }, [`${grams(f.left)} left`, f.used > 0 && `${grams(f.used)} used in 30 days`, f.queued > 0 && `${grams(f.queued)} in the queue`].filter(Boolean).join(' · '))),
  runs() && h('div', { class: 'row' }, h('button', { class: 'small', 'aria-label': `Look for a deal on ${words(f)}`, onclick: hunt(f) }, 'Watch for a deal'), spool(f) && h('button', { class: 'small', 'aria-label': `Buy ${words(f)} again`, onclick: buyAgain('spool', spool(f)) }, 'Buy again')));
  return h('section', { class: 'panel runout', 'aria-label': 'Runs out soon' }, h('details', { open: list.some(f => f.days <= 10) }, h('summary', null, h('b', null, 'Runs out soon'), h('span', { class: 'count' }, String(soon.length))),
    list.length ? h('ul', null, list.map(line)) : h('p', { class: 'dim small' }, `Nothing in the next three weeks. First is ${all[0].color.toLowerCase()} ${all[0].material}, in about ${all[0].days} days.`),
    h('p', { class: 'dim small' }, 'From what you used in the last 30 days, less what the queue will take. Spools of the same material and color count together. You get an alert (Maintenance) when one has about 10 days left.')));
}
