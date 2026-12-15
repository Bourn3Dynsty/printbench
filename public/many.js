// One file on several printers at once. Every bed is checked and ticked by itself.
import { h, api, open, field, select, show, dialog, toast, hooks } from './ui.js';
import { app, time, STATE, isFree, lookOf } from './common.js';
import { bestSlot } from './jobs.js';
import { fitting } from './queue.js';
import { liveView } from './live.js';

/** What a printer would do with this plate: the filament it would use, or why it is left out. */
function ready(p, plate) {
  const s = p.status, m = app.data.models[p.model], slots = s.slots || [];
  if (p.is_out || !isFree(s)) return { why: p.is_out ? 'out of service' : s.working ? 'busy' : STATE[lookOf(p)].toLowerCase() };
  if (app.data.jobs.some(j => j.printer_id === p.id && ['sending', 'starting', 'printing'].includes(j.status))) return { why: 'getting another print' };
  if (s.noStick) return { why: `no ${m.nozzles ? 'USB stick' : 'memory card'} in it` };
  const mapping = {}, use = [];
  for (const f of plate.filaments) {
    const id = bestSlot(f, slots), slot = slots.find(x => x.id === id);
    if (slot) { mapping[f.id] = id; use.push(`${slot.type} from ${slot.label}`); } else return { why: `no ${f.type || 'matching filament'} loaded` };
  }
  return { mapping, use: use.join(', ') };
}

export function manyDialog(f) {
  const { plates } = f.meta, all = fitting(f), box = h('div', { class: 'stack' });
  const plate = select('plate', plates.map(p => [p.index, `Plate ${p.index}${p.seconds ? ` (${time(p.seconds)})` : ''}`]), plates[0].index);
  let can = [];
  const draw = () => {
    const pl = plates.find(p => p.index === +plate.value), list = all.map(p => ({ p, ...ready(p, pl) })), out = list.filter(x => x.why);
    can = list.filter(x => !x.why);
    box.replaceChildren(...[
      h('div', { class: 'beds' }, can.map(({ p, use }) => h('section', { class: 'bed' }, liveView(p, true), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `p${p.id}` }),
        h('span', null, h('b', null, p.name), h('small', { class: 'dim' }, `The bed is empty and the plate is on. ${use ? `Uses ${use}.` : 'The file does not say which filament it needs.'}`)))))),
      out.length > 0 && h('p', { class: 'dim small' }, `Left out: ${out.map(x => `${x.p.name} (${x.why})`).join(', ')}.`),
      !can.length && h('p', { class: 'note' }, 'No printer can start this right now.')].filter(Boolean));
    submit.disabled ||= !can.length;
  };
  const { submit } = open('Print on several printers', [h('p', { class: 'dim' }, f.name), plates.length > 1 && field('Plate', plate), h('p', null, 'Tick only printers whose bed you can see is empty. Each one prints one copy.'), box], 'Start', async d => {
    const printers = can.filter(x => d.get(`p${x.p.id}`)).map(x => ({ id: x.p.id, mapping: x.mapping, bed: true }));
    if (!printers.length) throw new Error('Tick at least one printer.');
    const { started, failed } = await api('POST', '/api/jobs/many', { fileId: f.id, plate: +plate.value, printers });
    if (started.length) toast(`Sending to ${started.join(', ')}`);
    // Once this dialog has closed, so that it doesn't close the next one too.
    if (failed.length) setTimeout(() => show('Some printers did not start', h('ul', { class: 'queue' }, failed.map(x => h('li', null, h('p', null, h('b', null, x.name)), h('p', { class: 'dim small' }, x.error)))), h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close')));
    else app.go('printers');
  });
  plate.addEventListener('change', () => { submit.disabled = hooks.look; draw(); });
  draw();
}
