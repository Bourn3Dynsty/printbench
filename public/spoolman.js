// Spoolman on the Filament page: connecting it, what is in each slot there, syncing, and putting a spool in a slot by hand.
import { h, api, act, open, show, dialog, field, select, toast } from './ui.js';
import { app } from './common.js';

const state = { spools: null, busy: false, error: '' };
const can = () => ['owner', 'operator'].includes(app.me.role);
const page = (c, id) => `${c.url.replace(/\/+$/, '')}/spool/show/${id}`;
const flag = (name, label, about, on) => h('label', { class: 'line' }, h('span', null, label, about && h('small', null, about)), h('input', { type: 'checkbox', role: 'switch', name, checked: on }));

function load() {
  if (state.busy) return;
  state.busy = true;
  api('GET', '/api/spoolman/spools').then(r => { state.spools = r.spools; state.error = ''; }, e => { state.error = e.message; })
    .finally(() => { state.busy = false; app.render(true); });
}

export function setupDialog() {
  const c = app.data.spoolman;
  const url = h('input', { name: 'url', type: 'url', maxlength: '300', value: c.url, placeholder: 'http://192.168.1.50:7912', required: true, autocomplete: 'off' });
  const key = h('input', { name: 'key', type: 'password', maxlength: '300', placeholder: c.hasKey ? 'Kept. Type a new one to change it.' : 'Only if a proxy in front of Spoolman asks for one', autocomplete: 'off' });
  const said = h('p', { class: 'dim small', role: 'status' });
  const test = h('button', { type: 'button', onclick: async () => {
    said.textContent = 'Asking Spoolman…';
    try { const r = await api('POST', '/api/spoolman/test', { url: url.value, key: key.value }); said.textContent = `Connected to Spoolman ${r.version}.`; } catch (e) { said.textContent = e.message; }
  } }, 'Test connection');
  open('Spoolman', [h('p', { class: 'dim' }, 'Keep your AMS slots in step with Spoolman, and take what each print used off the spool that fed it. Print Bench\'s own filament list carries on beside it.'),
    flag('on', 'Use Spoolman', '', c.on), field('Address', url), field('Key (optional)', key), h('div', { class: 'row' }, test), said,
    flag('auto', 'Sync by itself', 'Every minute, and when a print ends. Off: only when you press Sync.', c.auto),
    flag('addUnknown', 'Add new Bambu Lab spools by itself', 'Off: a new spool is listed here, to add yourself.', c.addUnknown),
    flag('keepWeight', "Keep Spoolman's weights", "Don't overwrite them with the AMS's estimate. Use this if you weigh spools or trust Spoolman's own tally.", c.keepWeight),
    flag('partial', 'Count failed and stopped prints', 'The share a print got through is taken off too.', c.partial)],
  'Save', async d => {
    await api('POST', '/api/spoolman', { url: d.get('url'), ...(d.get('key') && { key: d.get('key') }), on: d.get('on') === 'on', auto: d.get('auto') === 'on', addUnknown: d.get('addUnknown') === 'on', keepWeight: d.get('keepWeight') === 'on', partial: d.get('partial') === 'on' });
    state.spools = null; toast('Saved.');
  });
}

/** Choose the Spoolman spool in one slot. */
function assignDialog(p, slot, now) {
  const list = state.spools || [];
  open(`${p.name}, ${slot.label}`, [h('p', { class: 'dim' }, `What is loaded: ${[slot.name, slot.type].filter(Boolean).join(' ') || 'nothing'}.`),
    field('Spoolman spool', select('spool', [['', 'None'], ...list.map(s => [String(s.id), `#${s.id} ${s.name}${s.material && !s.name.includes(s.material) ? ` ${s.material}` : ''}, ${s.remaining} g${s.location && s.id !== now ? ` (in ${s.location})` : ''}`])], now ? String(now) : ''))],
  'Save', async d => { await api('POST', '/api/spoolman/assign', { printerId: p.id, slot: slot.id, spoolId: d.get('spool') ? Number(d.get('spool')) : null }); state.spools = null; });
}

function lastRun(last) {
  if (!last) return null;
  const when = new Date(last.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return h('div', { class: 'stack' }, h('p', { class: 'dim small' }, `Last sync ${when}: ${last.synced ?? 0} in step${last.added ? `, ${last.added} added` : ''}${last.skipped?.length ? `, ${last.skipped.length} left out` : ''}.`),
    last.errors?.length > 0 && h('p', { class: 'note' }, last.errors.slice(0, 3).join(' ')),
    last.skipped?.length > 0 && h('details', null, h('summary', { class: 'small' }, 'Left out'), h('ul', { class: 'tapes' }, last.skipped.map(x => h('li', { class: 'row' }, h('span', { class: 'dot', color: x.color }),
      h('div', { class: 'grow' }, h('p', { class: 'small' }, h('b', null, `${x.printer}, ${x.slot}`)), h('p', { class: 'dim small' }, x.why)),
      x.add && can() && h('button', { class: 'small', onclick: act(async () => { await api('POST', '/api/spoolman/add', { printerId: x.printerId, slot: x.slotId }); state.spools = null; toast('Added to Spoolman.'); await api('POST', '/api/spoolman/sync', {}); }) }, 'Add to Spoolman'))))));
}

export function spoolmanPanel() {
  const c = app.data.spoolman;
  if (!c) return null;
  if (!c.on) return app.me.admin ? h('section', { class: 'panel', 'aria-label': 'Spoolman' }, h('div', { class: 'row between' }, h('div', null, h('h2', null, 'Spoolman'), h('p', { class: 'dim small' }, 'Run Spoolman for your spools? Keep it in step with your AMS slots.')), h('button', { onclick: setupDialog }, 'Connect Spoolman'))) : null;
  if (!state.spools && !state.error) load();
  const byId = new Map((state.spools || []).map(s => [s.id, s])), rows = [];
  for (const p of app.data.printers) for (const slot of p.status.slots || []) {
    const id = c.slots?.[`${p.id}:${slot.id}`], s = byId.get(id);
    if (!slot.type && !id) continue;
    rows.push(h('li', { class: 'row' }, h('span', { class: 'dot', color: slot.color }),
      h('div', { class: 'grow' }, h('p', null, h('b', null, `${p.name}, ${slot.label}`), ' ', h('span', { class: 'dim small' }, [slot.name, slot.type].filter(Boolean).join(' ') || 'Empty')),
        h('p', { class: 'dim small' }, s ? `#${s.id} ${s.name}, ${s.remaining} of ${s.total} g` : id ? `Spool #${id}` : slot.uuid ? 'Bambu Lab spool, not synced yet' : 'No Spoolman spool')),
      s && h('a', { class: 'button small', href: page(c, s.id), target: '_blank', rel: 'noopener noreferrer' }, 'Open in Spoolman'),
      can() && h('button', { class: 'small', disabled: !state.spools, onclick: () => assignDialog(p, slot, id) }, id ? 'Change' : 'Assign')));
  }
  return h('section', { class: 'panel', 'aria-label': 'Spoolman' }, h('div', { class: 'row between' }, h('h2', null, 'Spoolman'),
    h('div', { class: 'row' }, can() && h('button', { onclick: act(async () => { const r = await api('POST', '/api/spoolman/sync', {}); state.spools = null; toast(r?.errors?.length ? r.errors[0] : `Synced ${r?.synced ?? 0} slots.`); }) }, 'Sync'),
      app.me.admin && h('button', { onclick: setupDialog }, 'Settings'))),
    state.error ? h('p', { class: 'note' }, state.error) : null,
    rows.length ? h('details', { class: 'smslots', open: state.open ?? rows.length <= 8, ontoggle: e => { state.open = e.currentTarget.open; } }, h('summary', null, `Slots (${rows.length}), ${Object.keys(c.slots || {}).length} with a Spoolman spool`), h('ul', { class: 'tapes smgrid' }, rows)) : h('p', { class: 'dim' }, 'Nothing is loaded in your printers.'),
    lastRun(c.state?.last));
}
