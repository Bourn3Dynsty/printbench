// How worn the nozzles are, on the Maintenance page and on a printer's own page.
import { h, api, open, field, select } from './ui.js';
import { app, grams, icon } from './common.js';

const KINDS = [['', "I don't know"], ['brass', 'Brass'], ['steel', 'Stainless steel'], ['hardened', 'Hardened steel'], ['carbide', 'Tungsten carbide']];
const LIFE = { brass: 15, steel: 25, hardened: 100, carbide: 400 };
const kindName = k => KINDS.find(x => x[0] === k)?.[1], soft = n => !n.kind || n.kind === 'brass' || n.kind === 'steel';
export const nozzlesOf = p => app.data.nozzles.filter(n => n.printer_id === p.id);
export const nozzlesDue = () => app.data.nozzles.filter(n => n.due).length;

function nozzleDialog(p, n, fresh) {
  const several = nozzlesOf(p).length > 1, kind = select('kind', KINDS, n.says ? '' : n.kind), life = h('input', { name: 'life', type: 'number', min: '0.5', max: '5000', step: '0.5', inputmode: 'decimal', value: n.own || '' });
  const hint = () => { life.placeholder = String(LIFE[kind.value || (n.says ? n.kind : '')] || 25); }; kind.addEventListener('change', hint); hint();
  open(fresh ? `New nozzle${several ? ` on ${n.label}` : ''}` : `${several ? n.label : 'Nozzle'} of ${p.name}`, [
    fresh && h('p', { class: 'dim' }, 'The count starts again from zero, and the old one goes in the log.'),
    h('div', { class: 'pair' }, field('Made of', kind, n.says ? `The printer says ${kindName(n.kind).toLowerCase()}.` : ''), field('Size (mm)', select('size', [['0', 'Not stated'], ...[0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1].map(x => [String(x), String(x)])], String(n.size || 0)))),
    h('div', { class: 'pair' }, field('Look at it after (kg)', life, 'Of plain filament. Leave empty for the usual amount.'),
      fresh ? field('Note', h('input', { name: 'note', maxlength: '200', placeholder: 'Optional' })) : field('Printed so far (kg)', h('input', { name: 'used', type: 'number', min: '0', max: '5000', step: '0.1', inputmode: 'decimal', value: String(Math.round(n.grams / 100) / 10) }), 'Plain filament. Correct it if it was used before Print Bench counted.')),
    h('p', { class: 'dim small' }, 'Carbon fiber, glass fiber, glow and sparkle filaments count many times over, most of all on brass. These are rough starting points: how the walls look says more than the count.')],
  fresh ? 'New nozzle is in' : 'Save', d => api('POST', `/api/printers/${p.id}/nozzle`, { tool: n.tool, kind: d.get('kind'), size: +d.get('size'), life: +d.get('life') || 0, ...(fresh ? { fresh: true, note: d.get('note') } : +d.get('used') !== Math.round(n.grams / 100) / 10 ? { used: +d.get('used') } : {}) }));
}
/** A bar for each nozzle, with what went through it. */
export function nozzleList(p) {
  const list = nozzlesOf(p); if (!list.length) return null;
  return h('div', { class: 'stack nozzles' }, h('h3', null, list.length > 1 ? 'Nozzles' : 'Nozzle'), h('ul', { class: 'tasks' }, list.map(n => {
    const through = n.grams + n.rough;
    return h('li', null, h('div', { class: 'grow' }, h('p', { class: n.due ? 'due' : '' }, n.due && icon('alert'), h('b', null, list.length > 1 ? n.label : kindName(n.kind) || 'Nozzle'), (list.length > 1 || n.size > 0) && h('span', { class: 'dim small' }, ` ${[list.length > 1 && (n.kind ? kindName(n.kind) : 'material not stated'), n.size > 0 && `${n.size} mm`].filter(Boolean).join(', ')}`)),
      h('p', { class: 'dim small num' }, through > 0 || n.hours > 0 ? [`${grams(through)} in ${n.hours} h`, n.rough > 0 && `${grams(n.rough)} of it with fibers or other hard bits`, n.due ? 'time to look at it' : `${Math.round(n.worn)}% of its life`].filter(Boolean).join(', ') : 'Nothing counted yet'),
      h('progress', { max: 100, value: Math.min(100, n.worn), class: n.worn >= 85 ? 'low' : '', 'aria-label': `${n.label}, worn` })),
    h('button', { 'aria-label': `Change ${n.label} of ${p.name}`, onclick: () => nozzleDialog(p, n) }, n.kind || n.says ? 'Change' : 'Say what it is'), h('button', { class: n.due ? 'primary' : '', 'aria-label': `New nozzle for ${n.label} of ${p.name}`, onclick: () => nozzleDialog(p, n, true) }, 'Replaced'));
  })), p.status.hotends?.length > 2 && h('p', { class: 'dim small' }, 'The hotends in the rack are counted together, because the printer does not say which one it used.'),
  list.some(soft) && list.some(n => n.rough > 50 && soft(n)) && h('p', { class: 'note' }, 'Filament with fibers or other hard bits went through a nozzle that is not hardened. Those wear out quickly.'));
}
