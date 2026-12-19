// The page for one printer, with everything that can be controlled from here.
import { watchLines } from './watch.js';
import { h, act, open, show, dialog, ask, field, select, toast, api } from './ui.js';
import { app, heldText, ACTIVE, STATE, isFree, lookOf, doingOf, since, time, icon, iconButton, control, send, choices, grams, stateOf } from './common.js';
import { keptView } from './live.js';
import { nozzlesOf, nozzleList } from './wear.js';
import { taskList, outDialog, holdDialog } from './care.js';
import { tempChart } from './temps.js';
import { checkLine } from './checkup.js';
import { problems, progressView, faceView, nextView, queueView, waitingOn, checkPrinter, printerDialog } from './jobs.js';
import { photoDialog, buttonsList } from './shop.js';
import { keptDialog, klipperPanel } from './klipper.js';
import { tapesDialog, firmwareDialog, firmwareState, firmwareNews } from './extras.js';

const read = () => { try { return new Set(JSON.parse(localStorage.getItem('shut') || '[]')); } catch { return new Set(); } };
const shut = read();
/** A panel that can be folded away. Which ones are folded is remembered on this device. title can be [its fixed name, what to show]. */
const panel = (title, ...kids) => {
  const [id, text] = Array.isArray(title) ? title : [title.replace(/ \(.*/, ''), title], el = h('section', { class: shut.has(id) ? 'panel shut' : 'panel', 'aria-label': id }, h('h2', null, h('button', { class: 'fold', 'aria-expanded': shut.has(id) ? 'false' : 'true', onclick: e => {
    const now = el.classList.toggle('shut'); e.currentTarget.setAttribute('aria-expanded', now ? 'false' : 'true');
    if (now) shut.add(id); else shut.delete(id);
    try { localStorage.setItem('shut', JSON.stringify([...shut])); } catch { /* private window */ }
  } }, text, icon('down'))), kids);
  return el;
};
const buttonsPanel = p => panel('Your own commands', buttonsList(p, isIdle(p)));
const isIdle = p => isFree(p.status) && !app.data.jobs.some(j => j.printer_id === p.id && ['starting', 'printing'].includes(j.status));

const bedClear = (p, title, text, label, action) => open(title, [h('p', null, text),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'clear', required: true }), h('span', null, 'The bed is empty and nothing is in the way'))], label, () => send(p, action, 'clear'));

// ---- heat
let draft = { id: 0, set: {} }; // temperatures typed in but not sent yet, so a redraw doesn't lose them
function heatPanel(p) {
  const s = p.status, tool = s.nozzles[s.tool] ? s.tool : 0;
  if (draft.id !== p.id) draft = { id: p.id, set: {} };
  const rows = [...s.nozzles.map((n, i) => ({ k: `n${i}`, label: s.nozzles.length > 1 && i === s.tool ? `${n.label} (in use)` : n.label, t: n, max: p.max.nozzle, send: v => send(p, 'nozzle', { index: i, temp: v }) })), { k: 'bed', label: 'Bed', t: s.bed, max: p.max.bed, send: v => send(p, 'bed', v) }];
  const button = h('button', { class: 'wide' }, 'Set temperatures'), mark = () => button.classList.toggle('primary', rows.some(r => draft.set[r.k] !== undefined && +draft.set[r.k] !== Math.round(r.t.target)));
  const gauge = (t, max) => h('i', { class: t.target > 0 ? 'gauge hot' : 'gauge' }, h('i', { style: `width:${Math.max(0, Math.min(100, t.temp / max * 100))}%` }));
  const line = r => h('label', { class: 'heat' }, h('input', { type: 'number', min: '0', max: String(r.max), required: true, inputmode: 'numeric', value: draft.set[r.k] ?? String(Math.round(r.t.target)), 'aria-label': `${r.label} target`, oninput: e => { draft.set[r.k] = e.target.value; mark(); } }),
    h('span', { class: 'grow' }, h('span', { class: 'num' }, h('b', null, `${r.label}:`), ` ${Math.round(r.t.temp)}°`), gauge(r.t, r.max)));
  const form = h('form', { onsubmit: async e => {
    e.preventDefault(); button.disabled = true;
    const change = rows.filter(r => draft.set[r.k] !== undefined && +draft.set[r.k] !== Math.round(r.t.target)), done = [];
    try { for (const r of change) { await r.send(+draft.set[r.k]); done.push(+draft.set[r.k] ? `${r.label.replace(' (in use)', '')} ${+draft.set[r.k]}°` : `${r.label.replace(' (in use)', '')} off`); delete draft.set[r.k]; } toast(done.length ? `Set: ${done.join(', ')}` : 'Nothing was changed.'); } catch (x) { toast(x.message); }
    document.activeElement?.blur(); app.render(true);
  } }, rows.map(line), s.chamber && h('div', { class: 'heat' }, h('span', { class: 'spare' }), h('span', { class: 'grow' }, h('span', { class: 'num' }, h('b', null, 'Chamber:'), ` ${Math.round(s.chamber.temp)}°`), gauge(s.chamber, 80))), button);
  mark();
  const both = (n, b) => act(async () => { draft.set = {}; await send(p, 'nozzle', { index: tool, temp: n }); await send(p, 'bed', b); });
  return panel('Temperatures', form,
    isIdle(p) && [h('div', { class: 'row presets2' }, app.data.prefs.presets.map(([t, n, b]) => h('button', { onclick: both(n, b), title: `Nozzle ${n}°, bed ${b}°` }, t)), h('button', { onclick: control(p, 'cool') }, 'Cool down')),
      h('p', { class: 'dim small' }, `With nothing printing, heat switches off by itself after ${app.data.prefs.heatOff} minutes, as long as Print Bench is running.`)]);
}

// ---- moving
let step = 10;
function movePanel(p) {
  const s = p.status, idle = isIdle(p), ready = idle && s.homed;
  const go = (axis, dir, pic, label) => iconButton(pic, label, act(() => send(p, 'move', { axis, mm: dir * step })), { small: true, disabled: !ready, cls: `to${axis}${dir > 0 ? 'p' : 'm'}` });
  return panel('Control',
    !idle ? h('p', { class: 'dim' }, s.working ? `Wait until it is done: ${s.doing.toLowerCase()}.` : 'Available when nothing is printing.') : !s.homed && h('p', { class: 'dim' }, 'Press Home first, so the printer knows where it is.'),
    h('div', { class: 'jog' },
      h('div', { class: 'pad' }, go('Y', 1, 'up', 'Move back'), go('X', -1, 'left', 'Move left'),
        iconButton('home', 'Home', () => bedClear(p, `Home ${p.name}?`, 'The printer moves to find its position. The bed can come up close to the nozzle.', 'Home', 'home'), { small: true, disabled: !idle, cls: 'center' }),
        go('X', 1, 'right', 'Move right'), go('Y', -1, 'down', 'Move forward')),
      h('div', { class: 'stack' }, h('span', { class: 'dim small' }, 'Nozzle and bed'),
        h('button', { disabled: !ready, onclick: act(() => send(p, 'move', { axis: 'Z', mm: -step })) }, 'Closer'), h('button', { disabled: !ready, onclick: act(() => send(p, 'move', { axis: 'Z', mm: step })) }, 'Farther')),
      h('div', { class: 'stack' }, h('span', { class: 'dim small' }, 'Filament, 10 mm'),
        h('button', { disabled: !idle, onclick: control(p, 'extrude', 10) }, 'Push out'), h('button', { disabled: !idle, onclick: control(p, 'extrude', -10) }, 'Pull back'))),
    h('div', { class: 'row' }, h('span', { class: 'dim small' }, 'Step'), choices('Step', [[1, '1 mm'], [10, '10 mm']], step, v => { step = v; }),
      s.canPickTool && h('label', { class: 'row' }, h('span', { class: 'dim small' }, 'Print head'), select('tool', s.nozzles.map((n, i) => [i, n.label]), s.tool, { disabled: !ready, onchange: e => { const v = +e.target.value; e.target.blur(); send(p, 'tool', v).catch(x => { toast(x.message); app.render(true); }); } }))));
}

// ---- filament
function slotDialog(p, x) {
  const { setSlot } = p.status;
  open(`What is in ${x.label}?`, [h('p', { class: 'dim' }, 'The printer uses this to choose temperatures and to match filaments to a print.'),
    h('div', { class: 'pair' }, field('Material', select('type', setSlot.map(t => [t, t]), setSlot.includes(x.type) ? x.type : 'PLA')), field('Color', h('input', { name: 'color', type: 'color', value: (x.color || '#808080').toLowerCase() })))],
  'Save', d => send(p, 'slot', { id: x.id, type: d.get('type'), color: d.get('color') }));
}
/** The flow dynamics calibrations kept in the printer, for comparing. They are measured and changed on the printer or in Bambu Studio. */
function caliDialog(p) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim', role: 'status' }, 'Asking the printer…'));
  show(`Flow calibrations on ${p.name}`, box, h('button', { onclick: () => dialog.close() }, 'Close'));
  api('GET', `/api/printers/${p.id}/calibrations`).then(({ said, rows }) => box.replaceChildren(...(rows.length ? [h('p', { class: 'dim small' }, 'A higher K pushes more against the lag of the filament. Corners that bulge need a higher K, corners with gaps a lower one.'),
    h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, ['Filament', 'Nozzle', 'K', 'Used by'].map((t, i) => h('th', { class: i === 2 ? 'num' : null }, t)))), h('tbody', null, rows.map(r => h('tr', null, h('td', null, r.name || r.code || 'No name'), h('td', null, [`${r.size} mm`, r.nozzle !== null && p.status.nozzles?.length === 2 && (r.nozzle ? 'left' : 'right')].filter(Boolean).join(', ')), h('td', { class: 'num' }, r.k.toFixed(3)), h('td', null, r.slots.join(', ') || '–')))))),
    h('p', { class: 'dim small' }, 'Measure or change them on the printer\'s screen or in Bambu Studio, under Calibration.')]
    : [h('p', null, said ? 'The printer keeps no calibrations of its own yet. Measure one on its screen or in Bambu Studio, under Calibration.' : 'The printer did not answer. It may be busy: try again in a moment.')])), e => box.replaceChildren(h('p', { class: 'error' }, e.message)));
}
const DRY = { PLA: 45, TPU: 45, PETG: 65, PVA: 65, ABS: 65, ASA: 65, PC: 65, PA: 65 };
function dryDialog(p, d) {
  open(`Dry filament in ${d.name}`, [h('p', null, 'Pull the filament ends out of the inlets first. Warm filament gets soft and can jam there.'),
    h('div', { class: 'pair' }, field('Material', select('kind', d.kinds.map(k => [k, `${k}, ${DRY[k]}°`]), d.best), d.kinds.length < Object.keys(DRY).length && 'Hotter ones are left out because of what is loaded there.'),
      field('For', select('hours', [4, 8, 12, 18, 24].map(n => [n, `${n} hours`]), 12))),
    h('p', { class: 'dim small' }, 'It heats until the time is up, also when Print Bench is off. You can stop it here.')], 'Start drying', async f => { await send(p, 'dry', { unit: d.unit, zone: d.zone, kind: f.get('kind'), hours: +f.get('hours') }); toast('Sent to the printer.'); });
}
const dryRows = (p, idle) => h('div', { class: 'stack' }, p.status.dryers.map(d => h('div', { class: 'row between' }, h('span', { class: d.left ? 'small' : 'dim small' }, d.left ? `${d.name}: drying, ${time(d.left * 60)} left` : d.cant.length ? `${d.name} can't dry now: ${d.cant.join(', ')}` : `${d.name} can dry filament${d.empty ? ', but nothing is loaded there' : ''}`),
  d.left ? h('button', { onclick: control(p, 'dry', { unit: d.unit, zone: d.zone }) }, 'Stop drying') : h('button', { disabled: !idle || d.cant.length > 0, onclick: () => dryDialog(p, d) }, 'Dry'))));
let tuckOpen = false;
function filamentPanel(p) {
  const s = p.status, idle = isIdle(p), list = s.slots || [];
  const warm = (title, label, action, v) => ask(title, 'The nozzle heats up and some filament comes out. Keep the area below the nozzle clear.', label, async () => { toast('Working on it. This can take a few minutes.'); send(p, action, v).then(() => {}, e => toast(e.message)); });
  const spare = list.filter(x => /^External/.test(x.label) && !x.type && !x.loaded), tuck = spare.length > 2 ? spare : [];
  const item = x => {
    const sp = app.data.spools.find(y => y.printer_id === p.id && y.slot === x.id);
    return h('li', null, h('span', { class: x.type ? 'reel' : 'reel empty', color: x.color }),
      h('div', null, h('p', { class: 'small' }, h('b', null, x.label)), h('p', { class: 'small' }, x.type || h('span', { class: 'dim' }, x.unknown ? 'Not reported' : 'Empty')), x.loaded ? h('span', { class: 'tag' }, 'In the nozzle') : x.used && h('span', { class: 'tag' }, 'This print'),
        h('p', { class: 'dim small' }, [sp ? `${sp.name}, ${grams(Math.max(0, sp.remaining - (sp.using || 0)))} left${sp.using > 0 ? ` (${grams(sp.using)} used in this print so far)` : ''}` : x.name, x.remain !== null && !sp && `${x.remain}% left`].filter(Boolean).join(', '))),
      h('div', { class: 'row' }, s.setSlot?.length > 0 && !x.tagged && iconButton('edit', `Say what is in ${x.label}`, () => slotDialog(p, x), { small: true, disabled: !s.online || ACTIVE.includes(s.state) }),
      s.canRetag && x.id < 254 && (x.type || x.unknown) && !x.loaded && iconButton('label', `Read the tag in ${x.label} again`, () => ask(`Read the tag in ${x.label} again?`, 'The AMS turns the spool to find its Bambu Lab tag. It takes about half a minute.', 'Read it', () => send(p, 'retag', x.id)), { small: true, disabled: !idle }),
      s.canLoad && x.id < 254 && !x.loaded && h('button', { 'aria-label': `Load ${x.label}`, disabled: !idle || (!x.type && !x.unknown), onclick: () => warm(`Load ${x.type || 'filament'} from ${x.label}?`, 'Load', 'load', x.id) }, 'Load'),
      s.canUnload && (x.loaded || p.model === 'u1') && h('button', { 'aria-label': `Unload ${x.label}`, disabled: !idle || (!x.type && !x.unknown), onclick: () => warm(`Unload ${x.label}?`, 'Unload', 'unload', x.id) }, 'Unload')));
  };
  return panel('Filament', h('ul', { class: 'spools slotgrid' }, list.filter(x => !tuck.includes(x)).map(item)),
  tuck.length > 0 && h('details', { class: 'tuck', open: tuckOpen, ontoggle: e => { tuckOpen = e.currentTarget.open; } }, h('summary', null, `${tuck.length} empty external spools`), h('ul', { class: 'spools slotgrid' }, tuck.map(item))),
  s.dryers?.length > 0 && dryRows(p, idle),
  s.humidity?.length > 0 && h('p', { class: 'dim small' }, `Humidity inside: ${s.humidity.map(v => `${v}%`).join(', ')}`),
  app.data.models[p.model].bambu && h('div', null, h('button', { class: 'link small', onclick: () => caliDialog(p) }, 'Flow calibrations (K values)')),
  !s.canLoad && h('p', { class: 'dim small' }, !app.data.models[p.model].nozzles ? 'This printer has no automatic feeder connected, so load filament at the printer.' : "Load and unload on this model's own screen, where you choose the nozzle."));
}

// ---- hotends
const hotendsPanel = p => panel('Hotends', h('ul', { class: 'hotends' }, p.status.hotends.map(n => h('li', null, h('span', { class: n.color ? 'reel' : 'reel empty', color: n.color }),
  h('div', null, h('p', { class: 'small' }, h('b', null, n.label)), h('p', { class: 'dim small num' }, [`${n.size} mm`, n.flow && 'high flow', n.temp !== null && `${n.temp}°`].filter(Boolean).join(', ')))))),
  h('p', { class: 'dim small' }, 'The color is the filament each one last used.'));

// ---- light, fans and speed
function comfortPanel(p) {
  const s = p.status;
  return panel('Light, fans and speed',
    typeof s.light === 'boolean' && toggle('Light', s.light, v => send(p, 'light', v), () => fresh(p)?.light),
    s.speed && h('label', { class: 'line' }, h('span', null, 'Print speed'), select('speed', s.speeds, s.speed, { onchange: e => { const v = +e.target.value; e.target.blur(); send(p, 'speed', v).catch(x => { toast(x.message); app.render(true); }); } })),
    (s.fans || []).map(f => {
      const now = h('output', null, `${f.speed}%`);
      return h('label', { class: 'fan' }, h('span', { class: 'line' }, f.label, now), h('input', { type: 'range', min: '0', max: '100', step: '10', value: String(f.speed), 'aria-label': f.label,
        oninput: e => { now.textContent = `${e.target.value}%`; }, onchange: e => { const v = +e.target.value; e.target.blur(); send(p, 'fan', { id: f.id, speed: v }).catch(x => { toast(x.message); app.render(true); }); } }));
    }));
}

// ---- the printer's own settings
const fresh = p => app.data.printers.find(x => x.id === p.id)?.status;
/** A switch that says so if the printer did not take the change. */
function toggle(label, on, set, now, disabled, hint) {
  return h('label', { class: 'line' }, h('span', null, label, hint && h('small', null, hint)), h('input', { type: 'checkbox', role: 'switch', checked: on, disabled, onchange: async e => {
    const want = e.target.checked;
    try {
      await set(want);
      setTimeout(() => { const v = now(); if (typeof v === 'boolean' && v !== want) { toast(`The printer did not change "${label}".`); app.render(true); } }, 6000);
    } catch (x) { e.target.checked = !want; toast(x.message); }
  } }));
}
function settingsPanel(p) {
  const s = p.status, groups = Map.groupBy(s.options, o => o.group), active = ACTIVE.includes(s.state);
  return panel('Printer settings', h('p', { class: 'dim small' }, 'These are saved on the printer itself.'), [...groups].map(([name, list]) => h('div', { class: 'group' }, h('h3', null, name), list.map(o => [
    toggle(o.label, o.on, v => send(p, 'option', { id: o.id, on: v }), () => fresh(p)?.options?.find(x => x.id === o.id)?.on, active && o.idle, active && o.idle && 'Not while printing'),
    o.levels && o.on && h('label', { class: 'line sub' }, h('span', { class: 'dim' }, 'How easily it reacts'), select(o.id, o.levels, o.level, { 'aria-label': `${o.label}: how easily it reacts`, onchange: e => { const level = e.target.value; e.target.blur(); send(p, 'option', { id: o.id, on: true, level }).catch(x => { toast(x.message); app.render(true); }); } })),
  ]))));
}
const tagDialog = p => open(`Tags for ${p.name}`, [h('p', { class: 'dim' }, 'Sort your printers by room, nozzle or anything else. A print in the queue can be kept for the printers with one tag.'),
  field('Tags', h('input', { name: 'tags', maxlength: '220', value: p.tags.join(', '), placeholder: 'Garage, 0.6 mm nozzle', autocomplete: 'off' }), 'Put a comma between them.')], 'Save', d => api('POST', `/api/printers/${p.id}/tags`, { tags: d.get('tags').split(',') }));
function carePanel(p) {
  const s = p.status;
  return panel('Maintenance', p.is_out === 1 && h('p', { class: 'note' }, `Out of service${p.out_note ? `: ${p.out_note}` : ''}`), heldText(p) && h('p', { class: 'note held' }, heldText(p)), checkLine(p), taskList(p), nozzleList(p), p.tags.length > 0 && h('p', { class: 'tags' }, p.tags.map(t => h('span', { class: 'tag' }, t))), h('div', { class: 'row' }, h('button', { onclick: () => tagDialog(p) }, 'Tags'), h('button', { onclick: outDialog(p) }, p.is_out ? 'Put back in service' : 'Take out of service'), h('button', { onclick: holdDialog(p) }, heldText(p) ? 'End reservation' : 'Reserve'),
    s.canCalibrate && h('button', { disabled: !isIdle(p), onclick: () => bedClear(p, `Calibrate ${p.name}?`, 'It measures the bed and its own vibration. This takes a while, makes noise and shakes the printer.', 'Calibrate', 'calibrate') }, 'Calibrate'),
    app.me.admin && h('button', { onclick: () => app.go(`check/${p.id}`) }, 'Guided check'), app.me.admin && h('button', { onclick: () => checkPrinter(p) }, 'Check connection'),
    app.me.admin && !p.plug && h('button', { onclick: () => plugDialog(p) }, 'Smart plug'),
    app.me.admin && h('button', { onclick: () => wledDialog(p) }, 'Status light'),
    app.me.admin && app.data.models[p.model].bambu && h('button', { onclick: () => plateDialog(p) }, p.plate === 'other' ? 'Build plate: other' : 'Build plate'),
    app.me.admin && h('button', { onclick: () => printerDialog(p) }, 'Edit printer')));
}

/** Plates without Bambu's marker, like a BIQU Cool Plate: the printer's camera stops the print for them unless told not to look. */
function plateDialog(p) {
  open(`Build plate on ${p.name}`, [h('p', { class: 'dim' }, 'Bambu printers look for the marker printed on Bambu\'s own plates, and stop the print when they can\'t find it or think it is the wrong plate. Plates from other makers, like the BIQU Cool Plate, have no marker.'),
    field('Plates you use', select('plate', [['', 'Bambu Lab plates, with the marker'], ['other', 'Other plates (BIQU Cool Plate and others)']], p.plate || '')),
    h('p', { class: 'dim small' }, 'With other plates, Print Bench switches the plate check off on the printer before each print it starts. If the printer still stops for the plate marker or plate type, Print Bench clears the message and carries on, and notes it in the activity. "Build plate not placed properly" is never skipped, as that comes from the bed sensors and can be real. Pick the plate type (Cool Plate, Textured PEI…) in your slicer to match, so the bed temperature is right.')],
  'Save', d => api('POST', `/api/printers/${p.id}/plate`, { other: d.get('plate') === 'other' }));
}
/** A friendlier name, without going through the connection settings. */
export function renameDialog(p) {
  open(`Rename ${p.name}`, [field('Name', h('input', { name: 'name', required: true, maxlength: '40', value: p.name, autocomplete: 'off', placeholder: 'Garage X1C' }), 'Shown everywhere in Print Bench, in alerts and in Home Assistant.')],
    'Rename', d => api('POST', `/api/printers/${p.id}/rename`, { name: d.get('name') }));
}

const PLUGS = [['tasmota', 'Tasmota'], ['shelly', 'Shelly (first generation)'], ['shelly2', 'Shelly Plus, Pro or Gen3']];
function plugDialog(p) {
  const g = p.plug || {};
  open(`Smart plug for ${p.name}`, [h('p', { class: 'dim' }, 'A Tasmota or Shelly plug on your home network, between the printer and the wall. Print Bench talks to it directly; nothing goes through the cloud.'),
    field('Kind of plug', select('kind', [['', 'No plug'], ...PLUGS], g.kind || 'tasmota')),
    field('Address', h('input', { name: 'host', maxlength: '120', value: g.host || '', placeholder: '10.0.0.70', autocomplete: 'off', inputmode: 'url' }), 'As shown in the plug\'s own app or your router.'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'autoOff', checked: g.autoOff ?? true }), h('span', null, 'Turn the printer off after a print', h('small', { class: 'dim', style: 'display:block' }, 'Only once the nozzle and the bed are below 45 °C, and never while something prints.'))),
    field('Wait after the print (minutes)', h('input', { name: 'minutes', type: 'number', min: '0', max: '240', inputmode: 'numeric', value: String(g.minutes ?? 10) }))],
  'Save', d => api('POST', `/api/printers/${p.id}/plug`, { kind: d.get('kind'), host: d.get('host'), autoOff: !!d.get('autoOff'), minutes: +d.get('minutes') }));
}
function wledDialog(p) {
  const w = p.wled || {};
  open(`Status light for ${p.name}`, [h('p', { class: 'dim' }, 'A WLED light strip shows how the printer is doing: blue filling up while it prints, yellow when paused, green when done, red when it needs you, dim white when ready.'),
    field('Address of the WLED light', h('input', { name: 'host', maxlength: '120', value: w.host || '', placeholder: '10.0.0.71', autocomplete: 'off', inputmode: 'url' }), 'Leave empty to stop using it.'),
    field('Brightness', h('input', { name: 'bri', type: 'range', min: '10', max: '255', value: String(w.bri ?? 128) }))],
  'Save', d => api('POST', `/api/printers/${p.id}/wled`, { host: d.get('host'), bri: +d.get('bri') }));
}
/** The printer's power, through its smart plug. Shown also when the printer is off, so it can be turned on. */
function powerPanel(p) {
  const g = p.plug, busy = ['printing', 'paused'].includes(p.status.state), flip = on => act(() => api('POST', `/api/printers/${p.id}/power`, { on }));
  const left = g.offAt && Math.max(0, Math.round((g.offAt - Date.now()) / 60000));
  return panel('Power', h('dl', { class: 'facts' },
    h('div', null, h('dt', null, 'Smart plug'), h('dd', null, !g.reached ? 'Not reached' : g.on ? 'On' : 'Off')),
    g.watts !== null && g.reached && h('div', null, h('dt', null, 'Drawing now'), h('dd', { class: 'num' }, `${Math.round(g.watts)} W`)),
    g.autoOff && h('div', null, h('dt', null, 'After a print'), h('dd', null, g.offAt ? (left ? `Turns off in ${left} min, once cool` : 'Turns off once cool') : `Turns off ${g.minutes} min later, once cool`))),
  h('div', { class: 'row' }, g.on !== true && h('button', { class: 'primary', onclick: flip(true) }, 'Turn on'),
    g.on !== false && h('button', { disabled: busy, title: busy ? 'Not while printing' : '', onclick: () => ask(`Turn ${p.name} off?`, 'Its smart plug cuts the power.', 'Turn off', () => api('POST', `/api/printers/${p.id}/power`, { on: false })) }, 'Turn off'),
    app.me.admin && h('button', { onclick: () => plugDialog(p) }, 'Plug settings')));
}

const current = p => app.data.printers.find(x => x.id === p.id) || p;
/** Everything the printer says about itself that is not a control. */
function statusPanel(p) {
  const s = p.status, fact = (t, v) => v && h('div', null, h('dt', null, t), h('dd', null, v));
  return panel('Status', doingOf(p), h('dl', { class: 'facts' }, fact(STATE[lookOf(p)], since(p.since) || 'Just now'),
    fact('In use', s.nozzles?.length > 1 && s.nozzles[s.tool]?.label), fact('Nozzle', s.nozzleDiameter && `${s.nozzleDiameter} mm`),
    fact('Door', typeof s.doorOpen === 'boolean' && (s.doorOpen ? 'Open' : 'Closed')), fact('Position', typeof s.homed === 'boolean' && (s.homed ? 'Homed' : 'Not homed')),
    fact('Wi-Fi', s.wifi), fact('Drying filament', s.drying?.length > 0 && s.drying.map(v => `${time(v * 60)} left`).join(', ')), fact('Firmware', s.firmware && [s.firmware, firmwareState(p)].filter(Boolean).join(', '))),
    s.updateError && h('p', { class: 'note' }, s.updateError),
    h('div', { class: 'row' }, h('button', { onclick: () => keptDialog(p) }, 'Files on the printer'), p.update && h('button', { class: firmwareNews(p) ? 'primary' : '', onclick: () => firmwareDialog(current(p)) }, 'Firmware'), p.update && h('button', { onclick: () => tapesDialog(p) }, 'Timelapses on the printer'), h('button', { onclick: () => photoDialog(current(p)) }, 'Photo')));
}
const WORDS = { idle: 'Became ready', preparing: 'Started preparing', printing: 'Printing', paused: 'Paused', finished: 'Finished', failed: 'Stopped before the end', cancelled: 'Cancelled', offline: 'Went offline', error: 'Needed attention', working: 'Busy', unknown: 'Unknown state' };
function activityPanel(p) {
  const list = h('ol', { class: 'log' }, h('li', { class: 'dim' }, 'Loading…'));
  api('GET', `/api/printers/${p.id}/activity`).then(({ rows }) => list.replaceChildren(...(rows.length ? rows.slice(0, 25).map(r => h('li', null, h('i', { class: `dotstate is-${r.state}` }),
    h('div', { class: 'grow' }, h('p', null, WORDS[r.state] || r.state, r.name && h('span', { class: 'dim' }, `: ${r.name}`)), r.why && h('p', { class: 'dim small' }, r.why)), h('time', { class: 'dim small num' }, new Date(r.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })))) : [h('li', { class: 'dim' }, 'Nothing yet.')])), e => list.replaceChildren(h('li', { class: 'dim' }, e.message)));
  return panel('Activity', list);
}

/** The panels to show, as three columns of { id, key, draw }. A panel is only redrawn when its key changes. */
export function printerPanels(p) {
  const s = p.status, on = s.online, idle = isIdle(p), active = ACTIVE.includes(s.state), { spools, prefs } = app.data, k = (...a) => JSON.stringify(a);
  const jobs = app.data.jobs.filter(j => j.printer_id === p.id);
  const trouble = !on || s.controlLocked || s.errors?.length || s.hushed?.length || s.message;
  // On a phone the columns become one list, and the number says where each panel goes in it.
  const at = (order, id, key, draw) => ({ id, key, draw: () => { const el = draw(); el.style.order = order; return el; } });
  return [
    [
      trouble && at(0, 'trouble', k(s.message, s.errors, s.hushed, s.controlLocked, s.canRestart), () => panel(!on ? 'Offline' : s.errors?.length || s.message || s.controlLocked ? 'Needs attention' : 'Alerts', problems(p))),
      at(1, 'now', k(p.checks.bad, p.eye, p.clear, on, p.photo, p.is_out, s.working, s.doing, s.progress, s.remaining, s.layer, s.state, jobs, p.objects), () => panel(['Print', stateOf(p)], watchLines(p), active ? progressView(p) : [faceView(p), s.doing && h('div', { class: 'jobname' }, doingOf(p)), on && !s.working && s.state !== 'error' && !p.is_out && nextView(p)])),
      on && s.slots?.length > 0 && at(4, 'filament', k(s.slots, s.canLoad, s.canUnload, s.humidity, s.dryers, idle, s.state, spools), () => filamentPanel(p)),
      on && s.hotends?.length > 1 && at(8, 'hotends', k(s.hotends), () => hotendsPanel(p)),
      on && at(9, 'status', k(p.since, lookOf(p), s.doing, s.doorOpen, s.homed, s.wifi, s.drying, s.firmware, s.updateReady, s.updateTo, s.updateError, s.updating, p.update, s.tool, s.nozzleDiameter), () => statusPanel(p)),
      on && s.options?.length > 0 && at(10, 'settings', k(s.options, active), () => settingsPanel(p)),
    ],
    [
      on && at(2, 'camera', 'camera', () => { const el = panel('Camera', keptView(p, 'printer')); el.classList.add('cam'); return el; }),
      on && s.nozzles && at(6, 'move', k(s.homed, s.tool, idle, s.working && s.doing), () => movePanel(p)),
      on && (s.fans?.length > 0 || s.speed || typeof s.light === 'boolean') && at(7, 'comfort', k(s.light, s.fans, s.speed, s.speeds), () => comfortPanel(p)),
      on && (app.me.admin || app.data.buttons.some(b => b.model === p.model)) && at(13, 'buttons', k(app.data.buttons, idle), () => buttonsPanel(p)),
      on && p.model === 'u1' && at(6, 'klipper', k(s.height, s.flow, s.homed, idle, active), () => panel('Fine tuning and tools', klipperPanel(p, idle))),
      p.plug && at(11, 'power', k(p.plug, p.status.state), () => powerPanel(p)),
      at(12, 'activity', k(p.since, lookOf(p), s.working && s.doing), () => activityPanel(p)),
    ],
    [
      on && s.nozzles && at(3, 'heat', k(s.nozzles, s.bed, s.chamber, s.tool, idle, prefs), () => heatPanel(p)),
      at(5, 'queue', k(jobs, s.state, s.working, on), () => panel(waitingOn(p).length ? `Print queue (${waitingOn(p).length})` : 'Print queue', queueView(p))),
      at(8, 'temps', 'temps', () => panel('Last hour', tempChart(p))),
      at(11, 'care', k(p.checks.bad, p.checks.stale, idle, s.canCalibrate, p.is_out, p.out_note, p.held, heldText(p), p.tags, app.data.care.filter(c => c.printer_id === p.id), nozzlesOf(p), s.hotends?.length), () => carePanel(p)),
    ],
  ].map(list => list.filter(Boolean));
}
