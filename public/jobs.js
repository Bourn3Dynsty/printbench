// Adding printers, queueing and starting prints.
import { h, api, act, open, ask, field, select, toast, show, dialog } from './ui.js';
import { plateMap } from './platemap.js';
import { onlyText, app, time, clock, grams, ACTIVE, isFree, photoOf, thumb, plateOf, icon, iconButton, control, send, doingOf, meter, dueField, dueFrom, dueText, dueClass } from './common.js';
import { asks, runs } from './asks.js';
import { printerArt } from './art.js';
import { layerDialog } from './viewer.js';
import { errorHelpButton } from './errorhelp.js';
import { liveView } from './live.js';
import { colorName } from './match.js';
import { cheapStart, cheapLabel, cheapNote } from './cheap.js';
import { findDialog, checkDialog } from './connect.js';
import { riskBox, adviceOn } from './advice.js';

export const addPrinter = () => findDialog(found => printerDialog(null, found));
/** found holds what the network search turned up for a new printer, if anything. */
export function printerDialog(p, found) {
  const { models } = app.data;
  // The model is never guessed: a wrong one could start a print on the wrong nozzle.
  const unsure = found && !found.model;
  const model = p ? null : select('model', [...(unsure ? [['', 'Choose…']] : []), ...Object.entries(models).filter(([, m]) => !found || m.bambu === (found.maker === 'bambu')).map(([k, m]) => [k, m.name])], unsure ? '' : found?.model || 'u1', { required: true });
  const box = h('div', { class: 'stack' });
  const name = h('input', { name: 'name', required: true, maxlength: '40', value: p?.name || found?.name || '' });
  const draw = () => {
    const m = models[p?.model || model.value];
    if (!m) return box.replaceChildren();
    name.placeholder = m.name;
    box.replaceChildren(...[
      m.bambu && field('Serial number', h('input', { name: 'serial', required: true, value: p?.serial || found?.serial || '', autocomplete: 'off' }), "On the printer's screen, in the device or version information."),
      field(m.bambu ? 'Access code' : 'API key (optional)', h('input', { name: 'secret', type: 'password', required: m.bambu && !p, autocomplete: 'off', placeholder: p ? 'Leave blank to keep the current one' : '' }),
        m.bambu ? "On the printer's screen, in the LAN Only settings." : 'Only needed if the printer asks for one.'),
      m.bambu && h('p', { class: 'note' }, 'On the printer, turn on LAN Only mode and then Developer Mode. This disconnects it from the Bambu cloud, so Bambu Handy will stop working for it.'),
      m.nozzles && h('p', { class: 'note' }, 'Keep a USB stick in it. Files from here, timelapses and offline updates all go through that.'),
    ].filter(Boolean));
  };
  model?.addEventListener('change', draw);
  open(p ? `Edit ${p.name}` : 'Add a printer', [
    model && field('Model', model, unsure && 'Only the X1 Carbon, H2C and H3C work with Print Bench.'), field('Name', name),
    field('IP address', h('input', { name: 'host', required: true, value: p?.host || found?.host || '', placeholder: '192.168.1.50', autocomplete: 'off' }), "On the printer's screen, in the network settings."), box,
  ], p ? 'Save' : 'Add printer', async f => {
    const { id } = await api('POST', `/api/printers${p ? '/' + p.id : ''}`, Object.fromEntries(f));
    setTimeout(() => checkPrinter({ id: p?.id ?? id, name: f.get('name') })); // once this dialog has closed
  },
  p && [h('button', { type: 'button', onclick: () => checkPrinter(p) }, 'Check connection'), h('button', { type: 'button', class: 'danger', onclick: () => ask(`Remove ${p.name}?`, 'Its queue, print history and statistics are deleted too. Nothing changes on the printer itself.', 'Remove printer', async () => { await api('DELETE', `/api/printers/${p.id}`); app.go('printers'); }) }, 'Remove')]);
  draw();
}
export const checkPrinter = p => checkDialog(p.id, p.name, found => printerDialog(null, found));

export const allTags = () => [...new Map(app.data.printers.flatMap(p => p.tags).map(t => [t.toLowerCase(), t])).values()].sort((a, b) => a.localeCompare(b));
/** Only there once a printer has a tag, or the print already asks for one. */
export function tagField(value = '') {
  const list = allTags(), now = list.find(t => t.toLowerCase() === value.toLowerCase()) || value;
  if (now && !list.includes(now)) list.push(now);
  return list.length > 0 && field('Only on printers tagged', select('tag', [['', 'Any printer'], ...list.map(t => [t, t])], now));
}
/** People who may not start prints ask for one instead. */
function askDialog(f) {
  const { submit } = open('Ask for this print', [h('p', { class: 'dim' }, f.name),
    h('div', { class: 'pair' }, field('Plate', select('plate', f.meta.plates.map(p => [p.index, `Plate ${p.index}${p.seconds ? ` (${time(p.seconds)})` : ''}`]))), field('Copies', h('input', { name: 'copies', type: 'number', min: '1', max: '50', value: '1', required: true }))),
    dueField(), field('Note (optional)', h('input', { name: 'note', maxlength: '200', placeholder: 'Color, material, what it is for' })), h('p', { class: 'dim small' }, 'Someone who runs the printers approves it first. You see the answer under Queue.')],
  'Ask', async d => { await api('POST', '/api/jobs', { fileId: f.id, plate: +d.get('plate'), copies: +d.get('copies'), note: d.get('note'), due: dueFrom(d.get('due')) }); toast('Your request was sent'); app.go('queue'); });
  submit.disabled = false; submit.title = '';
}
export function queueDialog(f, again) {
  if (asks()) return askDialog(f);
  const { printers, models } = app.data, tag = tagField();
  const fits = printers.filter(p => f.name.toLowerCase().endsWith(models[p.model].ext) && (!f.meta.printerModel || f.meta.printerModel === models[p.model].name));
  if (!fits.length) return toast(f.meta.printerModel ? `Add a ${f.meta.printerModel} first. This file was sliced for one.` : 'Add a printer that can use this file first.');
  const where = select('printerId', [[0, 'Any printer that fits'], ...fits.map(p => [p.id, p.name])], fits.find(p => p.id === again?.printer_id)?.id ?? 0), draw = () => { if (tag) tag.hidden = where.value !== '0'; };
  where.addEventListener('change', draw); draw();
  const best = h('p', { class: 'dim small', hidden: true });
  if (fits.length > 1) adviceOn(f.id, again?.plate || f.meta.plates[0].index).then(a => { const b = a.printers.find(x => x.id === a.best); if (b && !b.other) { best.textContent = `${b.name} suits it best. ${a.why}`; best.hidden = false; } }).catch(() => {});
  open('Add to queue', [
    h('p', { class: 'dim' }, f.name),
    field('Printer', where), best, tag,
    h('div', { class: 'pair' },
      field('Plate', select('plate', f.meta.plates.map(p => [p.index, `Plate ${p.index}${p.seconds ? ` (${time(p.seconds)})` : ''}`]), again?.plate)),
      field('Copies', h('input', { name: 'copies', type: 'number', min: '1', max: '50', value: '1', required: true }))),
    h('div', { class: 'pair' }, dueField(), field('Note (optional)', h('input', { name: 'note', maxlength: '200', placeholder: 'For whom, or what to watch for' }), 'Kept while it waits for any printer.')),
  ], 'Add to queue', async d => {
    await api('POST', '/api/jobs', { fileId: f.id, printerId: +d.get('printerId'), plate: +d.get('plate'), copies: +d.get('copies'), note: d.get('note'), due: dueFrom(d.get('due')), tag: d.get('tag') || '' });
    toast('Added to the queue'); app.go('queue');
  });
}

const rgb = c => [1, 3, 5].map(i => parseInt((c || '#808080').slice(i, i + 2), 16));
const fam = t => (t || '').toUpperCase().split(/[\s-]/)[0];
export const sameMaterial = (a, b) => fam(a) === fam(b);
/** What fits on a tile: A1 stays A1, Head 2 becomes 2. */
const tileText = l => String(l || '').replace(/^(head|tool|extruder|ams|nozzle)\s*/i, '').slice(0, 4);
/** Far enough apart to point out. */
export const colorFar = (a, b) => !!(a && b) && rgb(a).reduce((t, v, i) => t + (v - rgb(b)[i]) ** 2, 0) > 90 ** 2;
/** A tile of the color with a name on it, in black or white, whichever reads on it. */
export function swatch(c, text, small) {
  const ok = /^#[0-9a-f]{6}/i.test(c || ''), [r, g, b] = rgb(ok ? c : '#808080'), dark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 140;
  return h('span', { class: `swatch${small ? ' small' : ''}${ok ? '' : ' unknown'}`, style: ok ? `background:${c.slice(0, 7)};color:${dark ? '#fff' : '#111'}` : '', 'aria-hidden': 'true' }, text);
}
export function bestSlot(f, slots) {
  const far = s => rgb(s.color).reduce((t, v, i) => t + (v - rgb(f.color)[i]) ** 2, 0);
  return slots.filter(s => s.type && fam(s.type) === fam(f.type)).sort((a, b) => far(a) - far(b))[0]?.id;
}

/** later.at: a start time to fill in, from the day plan. */
export function startDialog(j, later_ = {}) {
  const { data } = app, p = data.printers.find(x => x.id === j.printer_id), m = data.models[p.model], busyNow = !isFree(p.status), pl = plateOf(j), slots = p.status.slots || [];
  const confirm = new Set(), noStart = p.checks.bad.includes('start'); // found out in the guided check
  const spoolIn = s => data.spools.find(x => x.printer_id === p.id && x.slot === s.id);
  // Each filament of the file, with the slots as color tiles to tap: the color, the slot's name on it, and what is loaded.
  const rows = (pl?.filaments || []).map(f => {
    const best = bestSlot(f, slots), picked = h('span', { class: 'picked' });
    const show = () => {
      const s = slots.find(x => String(x.id) === box.querySelector('input:checked')?.value);
      picked.replaceChildren(...(s ? ['→ ', swatch(s.color, tileText(s.label), true), ` ${s.label}`, colorFar(f.color, s.color) && h('span', { class: 'off' }, ' Not the same color as the file')].filter(Boolean) : [h('span', { class: 'dim' }, 'Tap the slot to use')]));
    };
    const box = h('div', { class: 'slotchips', role: 'radiogroup', 'aria-label': `Slot for ${f.type || 'filament'} ${f.id}, ${colorName(f.color)}` }, slots.map(s => {
      const sp = spoolIn(s), short = sp && f.grams > sp.remaining ? `Only ${grams(sp.remaining)} left` : '', what = s.type || (s.unknown || s.id >= 247 ? 'Not reported' : 'Empty');
      return h('label', { class: `slotchip${s.type && !sameMaterial(s.type, f.type) ? ' other' : ''}${!s.type ? ' none' : ''}`, title: [s.label, s.name, s.type, s.color && colorName(s.color), short].filter(Boolean).join(', ') },
        h('input', { type: 'radio', name: `f${f.id}`, value: String(s.id), checked: s.id === best, required: true, 'data-pick': '', onchange: show }),
        swatch(s.color, tileText(s.label)), h('span', { class: 'what' }, h('b', null, what), s.color ? ` ${colorName(s.color)}` : ''),
        (s.name && s.name !== s.type) ? h('span', { class: 'dim small clip' }, s.name) : null,
        short ? h('span', { class: 'off small' }, short) : s.id === best ? h('span', { class: 'good small' }, 'Best match') : null);
    }));
    show();
    return h('fieldset', { class: 'pickfil' }, h('legend', null, swatch(f.color, String(f.id)), h('span', null, h('b', null, `${f.type || 'Filament'} ${f.id}`), ` ${colorName(f.color)}`, h('span', { class: 'dim num' }, f.grams ? `, ${Math.round(f.grams)} g` : '')), picked), box);
  });
  const warn = h('p', { class: 'note', hidden: true });
  /** The same print on the printer that suits it better: back to the shared queue, then given to that one. */
  const moveTo = async to => {
    try { const { job } = await api('POST', `/api/jobs/${j.id}/hand`, { printerId: to }); for (let i = 0; i < 40; i++) { const x = app.data.jobs.find(y => y.id === job); if (x) return startDialog(x); await new Promise(ok => setTimeout(ok, 100)); } } catch (e) { toast(e.message); }
  };
  // The same switches as on the printer's screen and in Bambu Handy. They start as the printer would choose.
  const toggle = (name, label, on, note) => h('label', { class: 'switch' }, h('input', { type: 'checkbox', name, checked: on }), h('span', { class: 'grow' }, label, note && h('small', { class: 'dim' }, note)));
  const opts = m.bambu && h('div', { class: 'stack opts' }, h('h3', null, 'Print options'),
    toggle('level', 'Bed leveling', true, 'Measures the bed first. Leave it on unless the bed has just been leveled.'),
    toggle('timelapse', 'Timelapse', !!p.status.timelapse, 'Saved on the USB stick.'),
    toggle('flow', 'Flow dynamics calibration', false, 'Worth it for a new filament.'));
  // Starting later: the same checks now, and the printer must not have been touched when the time comes.
  const two = n => String(n).padStart(2, '0'), stamp = t => { const x = new Date(t); return `${x.getFullYear()}-${two(x.getMonth() + 1)}-${two(x.getDate())}T${two(x.getHours())}:${two(x.getMinutes())}`; };
  const when = select('when', [['now', 'Now'], ...(cheapStart() ? [['cheap', cheapLabel()]] : []), ['later', 'At a set time'], ...(m.nozzles || noStart ? [['send', 'Only send the file']] : [])].filter(([k]) => !noStart || k === 'send'), noStart || (m.nozzles && busyNow) ? 'send' : 'now'), at = h('input', { name: 'at', type: 'datetime-local', value: stamp(Date.now() + 3600000), min: stamp(Date.now()), max: stamp(Date.now() + 2 * 864e5) }), atField = field('Start at', at);
  const cheap = () => when.value === 'cheap', later = () => when.value === 'later' || cheap(), only = () => when.value === 'send', label = () => (later() ? 'Set the start' : only() ? 'Send file' : 'Start print');
  const laterNote = h('p', { class: 'note' }, 'The nozzle and bed heat up with nobody there to check. It only starts if Print Bench is running and nothing was printed on it, and no filament changed, after you confirm this. Keep the bed empty.');
  const cheapLine = h('p', { class: 'dim small', hidden: true }, cheapNote(pl?.seconds ? (p.pace?.pace || 1) * pl.seconds : 0));
  const bed = h('input', { type: 'checkbox', name: 'bed' }), bedBox = h('div', { class: 'stack' }, h('h3', null, 'Check the bed'), liveView(p), h('label', { class: 'check' }, bed, h('span', null, 'The bed is empty and the build plate is on')));
  const sendNote = h('p', { class: 'note' }, noStart ? `${p.name} didn't start from here in the printer check, so this only copies the file. Press Start on its screen.` : "This only copies the file. Open it on the printer's screen, check the nozzles and press Start there."), nozzleNote = m.nozzles && h('p', { class: 'dim small' }, 'The nozzles are checked against the file first. If they don\'t match, nothing starts.');
  const drawWhen = () => { bedBox.hidden = only(); bed.required = !only(); sendNote.hidden = !only(); if (nozzleNote) nozzleNote.hidden = only(); for (const s of form?.querySelectorAll('[data-pick]') || []) s.required = !only(); atField.hidden = !later() || cheap(); laterNote.hidden = !later(); at.required = later() && !cheap(); cheapLine.hidden = !cheap() || !cheapLine.textContent; warn.hidden = true; submit.textContent = label(); };
  when.addEventListener('change', () => drawWhen());
  let form;
  const dlg = open(`Print on ${p.name}`, [
    h('div', { class: 'now' }, thumb(j.file_id, j.plate, pl?.thumb), h('div', null, h('h3', null, j.name), h('p', { class: 'dim' }, `Plate ${j.plate}${pl?.seconds ? `, about ${time((p.pace?.pace || 1) * pl.seconds)}` : ''}`))),
    riskBox(j.file_id, j.plate, p.id, j.status === 'queued' && moveTo),
    rows.length > 0 && h('div', { class: 'stack' }, h('h3', null, 'Filament'), rows), opts,
    p.status.noStick && h('p', { class: 'note' }, `There is no ${m.nozzles ? 'USB stick' : 'memory card'} in ${p.name}. It can't take a file over the network without one, so put one in first.`),
    bedBox, h('div', { class: 'pair' }, field('When', when), atField), cheapLine, laterNote, sendNote, nozzleNote,
    warn,
  ], 'Start print', async d => {
    if (d.get('bed') && !only()) confirm.add('bed');
    const mapping = {};
    for (const f of pl?.filaments || []) if (d.get(`f${f.id}`)) mapping[f.id] = +d.get(`f${f.id}`);
    const set = cheap() ? cheapStart() : later() ? new Date(d.get('at')).getTime() : 0, options = m.bambu ? { level: !!d.get('level'), timelapse: !!d.get('timelapse'), flow: !!d.get('flow') } : undefined;
    try { await api('POST', `/api/jobs/${j.id}/${set ? 'plan' : 'start'}`, { mapping, confirm: [...confirm], options, ...(set && { at: set }), ...(only() && { sendOnly: true }) }); if (set) toast(`Set to start ${new Date(set).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}`);
      // As on Bambu Handy: on a phone, the printer's own page with its camera comes up once the print is sent.
      if (!set && !only() && j.printer_id && matchMedia('(max-width: 760px)').matches) setTimeout(() => { location.hash = `printer/${j.printer_id}`; }, 50);
    }
    catch (e) {
      if (!e.confirm || e.confirm === 'bed') throw e;
      confirm.add(e.confirm); // pressing the button again accepts exactly this warning
      warn.textContent = e.message; warn.hidden = false; submit.textContent = 'Continue anyway';
      throw new Error('Check the warning above. Press Continue anyway if that is right.');
    }
  });
  const { submit } = dlg; form = dlg.form;
  if (later_.at > Date.now()) { const c = cheapStart(); if (c && Math.abs(c - later_.at) < 180000) when.value = 'cheap'; else { when.value = 'later'; at.value = stamp(later_.at); } }
  // A changed choice needs checking again.
  for (const r of rows) r.addEventListener('change', () => { confirm.delete('material'); confirm.delete('spool'); confirm.delete('hardened'); warn.hidden = true; submit.textContent = label(); });
  drawWhen();
}

function skipDialog(p) {
  const j = app.data.jobs.find(x => x.printer_id === p.id && x.status === 'printing'), pl = j && plateOf(j);
  const spot = h('div', { class: 'stack' }, pl?.thumb && h('img', { class: 'plate', src: `/api/files/${j.file_id}/thumb?plate=${j.plate}`, alt: 'The plate as sliced' })), boxes = [];
  let map = null; const told = () => { map?.draw(); const n = boxes.filter(b => b.checked && !b.disabled).length; submit.textContent = n ? `Skip ${n} ${n === 1 ? 'object' : 'objects'}` : 'Skip chosen'; };
  const { submit } = open('Skip objects', [
    h('p', null, "Choose what has gone wrong. The printer leaves those out and finishes the rest. You can't undo this."),
    spot,
    h('div', { class: 'stack' }, p.objects.map((o, i) => h('label', { class: 'check' }, boxes[i] = h('input', { type: 'checkbox', name: `o${i}`, disabled: o.skipped, checked: o.skipped, onchange: () => told() }),
      h('span', { class: o.skipped ? 'dim' : '' }, `${i + 1}. ${o.name}`, o.skipped && ' (skipped)')))),
  ], 'Skip chosen', d => {
    const ids = p.objects.filter((o, i) => !o.skipped && d.get(`o${i}`)).map(o => o.id);
    if (!ids.length) throw new Error('Choose at least one object.');
    return send(p, 'skip', ids);
  });
  plateMap(p.id, p.objects, i => boxes[i].checked, i => { boxes[i].checked = !boxes[i].checked; told(); }).then(m => { if (!m || !spot.isConnected) return; map = m; spot.replaceChildren(h('p', { class: 'dim small' }, 'Tap an object on the plate, or tick it below.'), m.el); m.draw(); }, () => {});
}

const can = () => ['owner', 'operator'].includes(app.me.role);
/** Takes a message off every screen. A print error is cleared on the printer as well. */
const hush = (p, error) => act(async () => {
  const r = await api('POST', `/api/printers/${p.id}/dismiss`, { error });
  toast(r.cleared ? 'Dismissed, and cleared on the printer.' : 'Dismissed. It comes back if the printer raises it again later.');
});
function hushedDialog(p) {
  show('Dismissed alerts', h('div', { class: 'stack' }, h('p', { class: 'dim' }, `${p.name} still reports these. They go away by themselves once the cause is gone.`),
    h('ul', { class: 'tapes' }, (p.status.hushed || []).map(e => h('li', { class: 'row' }, h('p', { class: 'grow' }, e), can() && h('button', { onclick: act(async () => { await api('POST', `/api/printers/${p.id}/dismiss`, { error: e, on: false }); dialog.close(); }) }, 'Show again'))))),
  h('button', { onclick: () => dialog.close() }, 'Close'));
}
export function problems(p) {
  const s = p.status;
  return [
    s.message && h('p', { class: 'dim' }, s.message),
    app.me.admin && (!s.online || s.controlLocked) && h('div', null, h('button', { onclick: () => checkPrinter(p) }, 'Check connection')),
    s.controlLocked && h('p', { class: 'note' }, 'Developer Mode is off on this printer, so it will refuse pause, stop and start from here.'),
    can() && s.errors?.length > 1 && h('div', null, h('button', { onclick: hush(p) }, `Dismiss all ${s.errors.length}`)),
    (s.errors || []).map(e => {
      const code = /[0-9A-F]{4}(?:_[0-9A-F]{4}){3}/.exec(e)?.[0];
      return h('div', { class: 'note stack' }, h('p', null, e, code && p.model === 'x1c' && [' ', h('a', { href: `https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/${code}`, target: '_blank', rel: 'noopener noreferrer' }, 'Bambu\'s wiki')]), h('div', { class: 'row wrap' }, errorHelpButton(p, e), can() && h('button', { onclick: hush(p, e) }, 'Dismiss')));
    }),
    s.hushed?.length > 0 && h('div', { class: 'row between wrap' }, h('span', { class: 'dim small' }, `${s.hushed.length} dismissed ${s.hushed.length === 1 ? 'alert' : 'alerts'}`), h('button', { class: 'link small', onclick: () => hushedDialog(p) }, 'Show')),
    s.canRestart && h('div', { class: 'row' }, h('button', { onclick: () => ask(`Restart the software on ${p.name}?`, 'Do this once the cause is fixed. The printer is unavailable for about a minute.', 'Restart', () => send(p, 'restart')) }, 'Restart printer software')),
  ].flat().filter(Boolean);
}

/** The nozzle in use, any other that is heating, the bed and the chamber. */
function heats(p) {
  const s = p.status, row = (pic, label, t) => t && h('p', { class: t.target > 0 ? 'hot' : '', title: `${label}: ${Math.round(t.temp)}°${t.target > 0 ? `, heating to ${Math.round(t.target)}°` : ''}` }, icon(pic), h('span', { class: 'sr' }, `${label} `), `${Math.round(t.temp)}°`);
  return [...(s.nozzles || []).filter((n, i) => i === (s.tool || 0) || n.target > 0).slice(0, 3).map(n => row('nozzle', n.label, n)), row('bed', 'Bed', s.bed), row('chamber', 'Chamber', s.chamber)];
}
const plain = s => String(s || '').split('/').pop();
/** The print or the printer in the middle, with the layer and temperatures on its left and the time on its right. */
export function faceView(p, temps) {
  const s = p.status, on = ACTIVE.includes(s.state), j = on && app.data.jobs.find(x => x.printer_id === p.id && x.status === 'printing'), pl = j && plateOf(j);
  const fact = (pic, label, ...v) => h('div', { class: 'fact' }, h('p', null, pic && icon(pic), label), v);
  return h('div', { class: 'hero' },
    h('div', null, on && s.layers > 0 && fact('layers', 'Layer', h('p', { class: 'num' }, `${s.layer} / ${s.layers}`)), temps && s.online && fact(null, 'Temps', h('div', { class: 'heats num' }, heats(p)))),
    pl?.thumb ? thumb(j.file_id, j.plate, true) : photoOf(p) || printerArt(p.model, s.online),
    h('div', null, on && s.remaining > 0 && fact(null, 'Finished in', h('p', { class: 'num' }, h('b', null, time(s.remaining))), h('p', { class: 'dim small num' }, clock(s.remaining)))));
}
/** The running print: how far it is, and the buttons for it. */
export function progressView(p, card) {
  const s = p.status, current = app.data.jobs.find(j => j.printer_id === p.id && j.status === 'printing'), name = current?.name || plain(s.jobName), f = current?.file_id && app.data.files.find(x => x.id === current.file_id);
  const layers = () => layerDialog(f, current.plate, () => app.data.printers.find(x => x.id === p.id)?.status.layer || 0);
  return [
    faceView(p, card),
    h('div', { class: 'jobname' }, f ? h('button', { class: 'link clip', title: `${name}: look inside`, onclick: layers }, name) : h('p', { class: 'clip', title: name }, name), s.doing && doingOf(p)),
    meter(s.progress, `${p.name} print progress`, s.state === 'paused' ? 'held' : 'live'),
    h('div', { class: 'row big2' },
      s.state === 'printing' && !p.checks.bad.includes('pause') && iconButton('pause', 'Pause', control(p, 'pause'), { cls: 'hold' }),
      s.state === 'paused' && !p.checks.bad.includes('resume') && iconButton('play', 'Resume', control(p, 'resume'), { cls: 'go' }),
      iconButton('stop', 'Stop', () => ask('Stop this print?', `${name} on ${p.name} can't be resumed after you stop it.`, 'Stop print', () => send(p, 'stop')), { cls: 'danger' }),
      f && iconButton('layers', 'Look at the layers', layers, { small: true })),
    !card && p.objects.length > 1 && h('button', { onclick: () => skipDialog(p) }, 'Skip objects'),
  ];
}
/** Pick a file for this printer. */
export function pickDialog(p) {
  const m = app.data.models[p.model], list = app.data.files.filter(f => f.name.toLowerCase().endsWith(m.ext) && (!f.meta.printerModel || f.meta.printerModel === m.name));
  show(`What should ${p.name} print?`, list.length ? h('div', { class: 'stack picks' }, list.slice(0, 30).map(f => h('button', { class: 'line', onclick: () => queueDialog(f, { printer_id: p.id }) }, h('span', { class: 'row' }, thumb(f.id, f.meta.plates[0].index, f.meta.plates[0].thumb), h('span', { class: 'clip' }, f.name)), h('span', { class: 'dim small' }, f.meta.plates[0].seconds && time(f.meta.plates[0].seconds)))))
    : h('p', { class: 'dim' }, `No sliced file for the ${m.name} yet. Add a ${m.ext === '.3mf' ? '.gcode.3mf' : m.ext} file first.`), h('button', { onclick: () => dialog.close() }, 'Cancel'), !list.length && h('button', { class: 'primary', onclick: () => { dialog.close(); app.go('files'); } }, 'Go to Files'));
}
/** What a printer that isn't printing can do next: its next print, or picking one. */
export function nextView(p) {
  const s = p.status, waiting = waitingOn(p), j = waiting[0];
  if (j && (j.status !== 'queued' || j.start_at)) return queueView(p, 1);
  const { sendOnly, canStart } = readyFor(p, waiting);
  return [s.state === 'finished' && meter(100, `${p.name} print progress`, 'full'),
    j ? [h('p', { class: 'jobname small clip', title: j.name }, h('span', { class: 'dim' }, s.state === 'finished' ? 'Clear the bed, then: ' : 'Next: '), j.name), j.note && h('p', { class: 'note' }, j.note), h('div', { class: 'row big2' }, runs() && iconButton(sendOnly ? 'upload' : 'play', sendOnly ? 'Send file' : 'Start print', () => startDialog(j), { cls: 'go', disabled: !canStart }))]
      : [h('p', { class: 'jobname small dim' }, s.state === 'finished' ? 'Finished. Take the print off the bed.' : 'Nothing queued'), runs() && h('div', { class: 'row big2' }, app.data.waiting.length > 0 && s.online && !p.is_out && iconButton('play', s.state === 'finished' ? 'Bed is clear, start next' : 'Start next', () => import('./many.js').then(m => m.nextDialog(p.id)), { cls: 'go' }), iconButton('plus', 'Choose a print', () => pickDialog(p), { cls: app.data.waiting.length ? '' : 'go', disabled: !s.online || !!p.is_out }))],
    waiting.length > 1 && h('button', { class: 'link small', onclick: () => app.go(`printer/${p.id}`) }, `${waiting.length - 1} more in the queue`)];
}

function queueInfo(j) {
  if (j.status === 'sending' && j.note) return j.note; // waiting its turn to heat
  if (j.status === 'sending') return j.sendProgress > 0 ? `Sending, ${Math.round(j.sendProgress * 100)}%` : 'Sending…';
  if (j.status === 'starting') return 'Sent. Waiting for the printer to begin…';
  if (j.status === 'sent') return "On the printer. Start it on the printer's screen.";
  const p = plateOf(j), k = app.data.printers.find(x => x.id === j.printer_id)?.pace?.pace || 1;
  return [`Plate ${j.plate}`, onlyText(j), p?.seconds && time(p.seconds * k), j.grams && grams(j.grams), j.asked && `asked by ${j.asked}`].filter(Boolean).join(' · ');
}
export const waitingOn = p => app.data.jobs.filter(j => j.printer_id === p.id && j.status !== 'printing');

/** Whether the next print can start on this printer right now. */
const readyFor = (p, waiting) => { const s = p.status, sendOnly = p.checks.bad.includes('start') || (app.data.models[p.model].nozzles && (ACTIVE.includes(s.state) || s.working)), busy = waiting.some(j => ['sending', 'starting'].includes(j.status)); return { sendOnly, canStart: s.online && !p.is_out && !busy && (sendOnly ? !s.updating : !ACTIVE.includes(s.state) && !s.working) }; };
/** What comes next on a printer. limit keeps it short on the overview. */
export function queueView(p, limit = Infinity) {
  const waiting = waitingOn(p), first = waiting.find(j => j.status === 'queued'), { sendOnly, canStart } = readyFor(p, waiting);
  const more = (j, i) => show(j.name, h('div', { class: 'stack' }, [
    j.status === 'queued' && i > 0 && waiting[i - 1].status === 'queued' && ['Move up', 'It prints before the one above it.', () => api('POST', `/api/jobs/${j.id}/move`, { dir: -1 })],
    j.start_at && ["Don't start it by itself", 'It stays in the queue.', () => api('POST', `/api/jobs/${j.id}/unplan`, {})],
    j.status === 'queued' && j.file_id && ['Let any printer take it', 'It goes to the front of the shared queue.', () => api('POST', `/api/jobs/${j.id}/release`, {})],
    ['Remove', 'The file stays in your files.', () => api('DELETE', `/api/jobs/${j.id}`)],
  ].filter(Boolean).map(([t, sub, fn]) => h('button', { class: 'line', onclick: act(async () => { await fn(); dialog.close(); }) }, h('span', null, t, h('small', null, sub))))), h('button', { onclick: () => dialog.close() }, 'Cancel'));
  if (!waiting.length) return [h('p', { class: 'dim' }, 'Nothing waiting. Add a print from Files.')];
  return [h('ol', { class: 'queue' }, waiting.slice(0, limit).map((j, i) => h('li', null,
    h('div', { class: 'row between' },
      thumb(j.file_id, j.plate, plateOf(j)?.thumb),
      h('div', { class: 'grow' }, h('p', { class: 'clip', title: j.name }, j.name), h('p', { class: 'dim small num' }, queueInfo(j)), j.start_at && h('p', { class: 'small planned' }, icon('history'), `Starts by itself ${new Date(j.start_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`), j.due && h('p', { class: `small ${dueClass(j)}` }, dueText(j.due))),
      ['queued', 'sent'].includes(j.status) && limit === Infinity && iconButton('more', `More for ${j.name}`, () => more(j, i), { small: true }),
      j === first && h('button', { class: 'primary', disabled: !canStart, onclick: () => startDialog(j) }, sendOnly ? 'Send' : 'Start')),
    j.status === 'sending' && !j.note && h('progress', { max: 1, value: j.sendProgress > 0 ? j.sendProgress : undefined, 'aria-label': 'Sending' }),
    j.note && j.status !== 'sending' && h('p', { class: 'note' }, icon('alert'), j.note)))),
  waiting.length > limit && h('button', { class: 'link', onclick: () => app.go(`printer/${p.id}`) }, `${waiting.length - limit} more in the queue`)].filter(Boolean);
}
