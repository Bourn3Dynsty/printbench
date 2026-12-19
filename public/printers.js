// The printers page: filter by state, cards or a list, and actions on the ones you pick.
import { h, act, ask, select, api } from './ui.js';
import { app, heldText, time, clock, ACTIVE, READY, isFree, lookOf, doingOf, icon, iconButton, stateOf, control, choices, thumb, plateOf, photoOf } from './common.js';
import { keptView, camOpen, toggleCam } from './live.js';
import { problems, nextView, allTags, pickDialog } from './jobs.js';
import { printerArt } from './art.js';
import { runs } from './asks.js';
import { watchLines } from './watch.js';
import { runOn, heatDialog, homeDialog, speedDialog } from './fleet.js';

const read = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const view = { tag: '', q: '', show: 'all', as: read('printers', 'cards') }, picked = new Set();
export const needsYou = p => p.status.online && (['paused', 'error'].includes(p.status.state) || p.status.errors?.length > 0);
const KINDS = { all: ['All printers', () => true], ready: ['Idle & ready', p => isFree(p.status) && !p.is_out], busy: ['Ongoing', p => ACTIVE.includes(p.status.state) || !!p.status.working], help: ['Needs you', needsYou], off: ['Offline / out of use', p => !p.status.online || p.is_out === 1] };
const jobsOf = p => app.data.jobs.filter(j => j.printer_id === p.id);

/** A slot of the tool changer or AMS as a tile: its color, material and how much is left. */
function slotTile(x) {
  const left = x.remain !== null && x.remain !== undefined && x.remain >= 0 ? x.remain : null, low = left !== null && left <= 15;
  return h('li', { class: `slottile${x.loaded ? ' on' : ''}${x.type ? '' : ' empty'}`, title: [x.label, x.name || x.type || 'Empty', left !== null && `${left}% left`, x.loaded && 'feeding now'].filter(Boolean).join(', ') },
    h('span', { class: 'sw', color: x.color || null }, h('span', null, x.label.replace(/^(Head|Tool|Slot|AMS|HT|External)\s*(?=.)/i, '').replace(/^(left|right)$/, t => t[0].toUpperCase() + t.slice(1)).replace(/^External$/, 'Ext'))),
    h('b', { class: 'clip' }, x.type || 'Empty'),
    h('span', { class: `left${low ? ' low' : ''}${left === null ? ' unknown' : ''}`, 'aria-hidden': 'true' }, h('i', { style: `width:${left ?? 0}%` })),
    h('span', { class: 'sr' }, `${x.label}: ${x.type || 'empty'}${left !== null ? `, ${left}% left` : ''}${x.loaded ? ', feeding now' : ''}`));
}
/** The slots grouped the way they sit: each AMS, the heads, the outside spool. */
function slotGroups(slots) {
  const groups = new Map();
  for (const x of slots) { const m = /^([A-Z])\d$/.exec(x.label), key = m ? `AMS ${m[1]}` : /^(Head|Tool)/i.test(x.label) ? 'Tool heads' : /^External|^Ext/i.test(x.label) ? 'Outside spool' : /^HT /.test(x.label) ? 'AMS HT' : /^AMS/.test(x.label) ? 'AMS' : 'Slots'; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(x); }
  return [...groups].map(([name, list]) => h('div', { class: 'slotgroup' }, groups.size > 1 && h('p', { class: 'gname' }, name), h('ul', { class: 'slottiles', 'aria-label': name }, list.map(slotTile))));
}
const label = (text, ...extra) => h('p', { class: 'blabel' }, h('span', null, text), ...extra);

/** What the printer is doing, compact: a picture of the print, its name, a bar and the time. */
function statusBox(p) {
  const s = p.status, on = ACTIVE.includes(s.state), j = on && app.data.jobs.find(x => x.printer_id === p.id && x.status === 'printing'), pl = j && plateOf(j);
  const name = j?.name || (on && String(s.jobName || '').split('/').pop()) || '', pct = on ? Math.round(s.progress || 0) : s.state === 'finished' ? 100 : null;
  const sub = on ? [s.layers > 0 && `Layer ${s.layer} / ${s.layers}`, s.remaining > 0 && `${time(s.remaining)} left`, s.remaining > 0 && `done ${clock(s.remaining)}`].filter(Boolean).join(' · ')
    : s.doing ? s.doing : !s.online ? 'Not connected' : isFree(s) ? (s.state === 'finished' ? 'Finished. Take the print off the bed.' : 'Ready to print') : '';
  return h('div', { class: `sbox${s.state === 'paused' ? ' held' : ''}` },
    pl?.thumb ? thumb(j.file_id, j.plate, true) : h('div', { class: 'thumb none' }, icon(on ? 'layers' : 'all')),
    h('div', { class: 'grow' },
      h('p', { class: 'sname clip', title: name || null }, name || h('span', { class: 'dim' }, s.state === 'finished' ? 'Print finished' : 'No active job')),
      h('div', { class: 'sbar' }, h('span', { class: `track${s.state === 'paused' ? ' held' : pct === 100 ? ' full' : ''}`, role: pct === null ? null : 'progressbar', 'aria-valuenow': pct === null ? null : String(pct), 'aria-label': `${p.name} print progress` }, h('i', { style: `width:${pct ?? 0}%` })), h('b', { class: 'num' }, pct === null ? '–%' : `${pct}%`)),
      sub && h('p', { class: 'dim small clip num' }, sub)));
}
/** Every nozzle, the bed and the chamber as small tiles: picture, name, temperature, and where it is heading. */
function tempTiles(s) {
  const n = s.nozzles || [], t = (pic, label, x) => x && h('li', { class: x.target > 0 ? 'hot' : '' }, h('span', { class: 'tl' }, icon(pic), label), h('b', { class: 'num' }, `${Math.round(x.temp)}°`), h('small', { class: 'num' }, x.target > 0 ? `→ ${Math.round(x.target)}°` : 'off'));
  return h('ul', { class: 'temps' }, n.slice(0, 4).map((x, i) => t('nozzle', n.length > 1 ? (x.label || `Nozzle ${i + 1}`).replace(/^Nozzle\s*/i, 'Nozzle ') : 'Nozzle', x)), t('bed', 'Bed', s.bed), t('chamber', 'Chamber', s.chamber));
}
/** The buttons for the printer itself: light, camera, pause or resume, stop, speed, heat and home. */
function controls(p) {
  const s = p.status, on = ACTIVE.includes(s.state), free = isFree(s) && !p.is_out, name = j => j?.name || String(s.jobName || 'this print').split('/').pop();
  return h('div', { class: 'ctrls' },
    typeof s.light === 'boolean' && iconButton('light', s.light ? 'Turn light off' : 'Turn light on', control(p, 'light', !s.light), { small: true, 'aria-pressed': s.light ? 'true' : 'false' }),
    iconButton('cameras', camOpen(p) ? 'Hide camera' : 'Show camera', () => { toggleCam(p); app.render(true); }, { small: true, 'aria-pressed': camOpen(p) ? 'true' : 'false' }),
    runs() && free && h('button', { class: 'small', onclick: () => heatDialog([p]) }, icon('nozzle'), 'Heat'),
    runs() && free && h('button', { class: 'small', onclick: () => homeDialog([p]) }, 'Home'),
    runs() && s.state === 'printing' && iconButton('time', 'Print speed', () => speedDialog([p]), { small: true }),
    h('span', { class: 'grow' }),
    runs() && s.state === 'printing' && h('button', { class: 'small', onclick: control(p, 'pause') }, icon('pause'), 'Pause'),
    runs() && s.state === 'paused' && h('button', { class: 'small go', onclick: control(p, 'resume') }, icon('play'), 'Resume'),
    runs() && on && h('button', { class: 'small danger', onclick: () => ask('Stop this print?', `${name(app.data.jobs.find(x => x.printer_id === p.id && x.status === 'printing'))} on ${p.name} can't be resumed after you stop it.`, 'Stop print', control(p, 'stop')) }, icon('stop'), 'Stop'));
}
/** The smart plug the printer is on, with a switch. Turning it off asks first, and is not offered while it prints. */
function powerRow(p) {
  const on = p.plug.on, busy = ACTIVE.includes(p.status.state), flip = v => act(() => api('POST', `/api/printers/${p.id}/power`, { on: v }));
  return h('div', { class: 'powerrow' }, h('span', { class: `pdot${on ? ' on' : ''}` }), h('b', { class: 'grow clip' }, 'Smart plug'), h('span', { class: 'dim small num' }, !p.plug.reached ? 'Not reached' : on ? (p.plug.watts !== null ? `On · ${Math.round(p.plug.watts)} W` : 'On') : 'Off'),
    runs() && p.plug.reached && (on ? h('button', { class: 'small', disabled: busy, title: busy ? 'Not while it prints' : null, onclick: () => ask(`Turn ${p.name} off?`, 'The plug cuts its power.', 'Turn off', flip(false)) }, icon('power'), 'Off') : h('button', { class: 'small go', onclick: flip(true) }, icon('power'), 'On')));
}

function card(p) {
  const s = p.status, active = ACTIVE.includes(s.state), open = () => app.go(`printer/${p.id}`), trouble = problems(p), slots = (s.slots || []).filter(x => x.type || !/^External/.test(x.label)), waiting = jobsOf(p).filter(j => j.status !== 'printing').length;
  const model = app.data.models[p.model].name.replace('Bambu Lab ', ''), due = app.data.care.some(c => c.printer_id === p.id && c.due);
  return h('article', { class: `card printer bench is-${lookOf(p)}`, 'data-printer': String(p.id), 'aria-label': p.name },
    h('div', { class: 'row head' },
      h('span', { class: 'pic', 'aria-hidden': 'true' }, photoOf(p) || printerArt(p.model, s.online)),
      h('div', { class: 'who' }, h('h2', null, h('button', { class: 'title', onclick: open }, p.name)), h('p', { class: 'sub' }, [model.toLowerCase() !== p.name.toLowerCase() && model, ...p.tags].filter(Boolean).join(' · '))),
      stateOf(p)),
    h('p', { class: 'chips' },
      h('span', { class: `chip ${s.online ? 'ok' : 'off'}` }, icon(s.online ? 'check' : 'power'), s.online ? 'Connected' : 'Offline'),
      s.errors?.length > 0 && h('span', { class: 'chip bad' }, icon('alert'), `${s.errors.length} alert${s.errors.length > 1 ? 's' : ''}`),
      waiting > 0 && h('span', { class: 'chip' }, icon('queue'), `${waiting} queued`),
      due && h('button', { class: 'chip warn', onclick: () => app.go('care') }, icon('care'), 'Maintenance due'),
      p.pace?.pace && Math.abs(p.pace.pace - 1) >= 0.05 && h('span', { class: 'chip', title: 'How its prints run against what the slicer said' }, icon('time'), `${Math.round(p.pace.pace * 100)}% of slicer time`)),
    camOpen(p) && s.online && keptView(p, 'printers'),
    h('section', { class: 'block' }, label('Status'),
      h('div', { class: 'inner stack' }, statusBox(p),
        !active && s.online && !s.working && s.state !== 'error' && !p.is_out && h('div', { class: 'nextbox' }, nextView(p)),
        active && waiting > 0 && h('button', { class: 'link small', onclick: open }, `${waiting} more in the queue`),
        s.online && tempTiles(s),
        p.is_out === 1 && p.out_note && h('p', { class: 'note' }, p.out_note), heldText(p) && h('p', { class: 'note held' }, heldText(p)), p.watch?.flagged && h('p', { class: 'note' }, `The camera looks like a failed print (${p.watch.score}%). Check it.`), watchLines(p), trouble)),
    s.online && h('section', { class: 'block' }, label('Controls'), controls(p)),
    s.online && slots.length > 0 && h('section', { class: 'block' }, label('Filament', h('span', { class: 'dim' }, `${slots.filter(x => x.type).length} of ${slots.length} loaded`)), h('div', { class: 'inner' }, slotGroups(slots))),
    p.plug && h('section', { class: 'block' }, label('Power'), powerRow(p)),
    h('footer', { class: 'row acts' },
      iconButton('setup', `Control ${p.name}`, open, { small: true }),
      h('span', { class: 'grow' }),
      runs() && s.online && isFree(s) && !p.is_out && h('button', { class: 'primary small', onclick: () => pickDialog(p) }, icon('play'), 'Print'),
      !(runs() && s.online && isFree(s) && !p.is_out) && h('button', { class: 'small', onclick: open }, 'Open')));
}

function row(p) {
  const s = p.status, active = ACTIVE.includes(s.state), now = jobsOf(p).find(j => j.status === 'printing'), next = jobsOf(p).filter(j => j.status !== 'printing').length, t = (label, x) => x && h('span', null, h('span', { class: 'dim' }, label), h('span', { class: x.target > 0 ? 'hot' : '' }, ` ${Math.round(x.temp)}°`), x.target > 0 && h('span', { class: 'dim' }, ` / ${Math.round(x.target)}°`));
  return h('article', { class: `prow is-${lookOf(p)}`, 'data-printer': String(p.id), 'aria-label': p.name },
    h('input', { type: 'checkbox', checked: picked.has(p.id), 'aria-label': `Pick ${p.name}`, onchange: e => { if (e.target.checked) picked.add(p.id); else picked.delete(p.id); app.render(); } }),
    h('div', { class: 'who' }, h('h2', null, h('button', { class: 'title', onclick: () => app.go(`printer/${p.id}`) }, p.name)), h('p', { class: 'dim small clip' }, [app.data.models[p.model].name, ...p.tags].join(', '))), stateOf(p),
    h('div', { class: 'what' }, active ? [now && thumb(now.file_id, now.plate, plateOf(now)?.thumb), h('div', { class: 'grow' }, h('p', { class: 'row between small' }, h('span', { class: 'clip' }, now?.name || s.jobName), h('b', { class: 'num' }, `${s.progress}%`)), h('progress', { max: 100, value: s.progress, 'aria-label': `${p.name} print progress` }), h('p', { class: 'dim small num clip' }, [s.doing, s.remaining > 0 && `${time(s.remaining)} left, done ${clock(s.remaining)}`].filter(Boolean).join(' · ')))]
      : s.doing ? doingOf(p) : h('p', { class: 'dim small' }, p.is_out && p.out_note ? p.out_note : next ? `${next} in its queue` : 'Nothing queued')),
    h('p', { class: 'heatline small num' }, s.online && s.nozzles && [t('Nozzle', s.nozzles[s.tool] || s.nozzles[0]), t('Bed', s.bed)]),
    h('div', { class: 'row end2' }, s.state === 'printing' && iconButton('pause', `Pause ${p.name}`, control(p, 'pause'), { small: true }), s.state === 'paused' && iconButton('play', `Resume ${p.name}`, control(p, 'resume'), { small: true }),
      s.online && typeof s.light === 'boolean' && iconButton('light', s.light ? `Turn light off on ${p.name}` : `Turn light on for ${p.name}`, control(p, 'light', !s.light), { small: true, 'aria-pressed': s.light ? 'true' : 'false' }), iconButton('right', `Control ${p.name}`, () => app.go(`printer/${p.id}`), { small: true })));
}

/** The actions on the printers that were picked in the list. */
function bulk(list) {
  const ids = list.map(p => p.id), on = f => list.some(p => p.status.online && f(p.status));
  const run = (action, value) => runOn(action, value, ids);
  return h('div', { class: 'bulk', role: 'group', 'aria-label': 'Picked printers' }, h('b', null, `${list.length} picked`), list.length < app.data.printers.length && h('button', { class: 'link', onclick: () => { for (const p of app.data.printers) picked.add(p.id); app.render(true); } }, 'Pick all'),
    h('button', { disabled: !on(s => s.state === 'printing'), onclick: act(run('pause')) }, 'Pause'), h('button', { disabled: !on(s => s.state === 'paused'), onclick: act(run('resume')) }, 'Resume'),
    h('button', { disabled: !on(s => s.state === 'printing'), onclick: () => speedDialog(list) }, 'Speed'), h('button', { disabled: !on(isFree), onclick: () => heatDialog(list) }, 'Heat up'), h('button', { disabled: !on(isFree), onclick: () => homeDialog(list) }, 'Home'),
    h('button', { disabled: !on(s => s.light === false), onclick: act(run('light', true)) }, 'Light on'), h('button', { disabled: !on(s => s.light === true), onclick: act(run('light', false)) }, 'Light off'),
    h('button', { disabled: !on(s => READY.includes(s.state) && [s.bed, ...s.nozzles].some(t => t.target > 0)), onclick: act(run('cool')) }, 'Heat off'),
    h('button', { class: 'danger', disabled: !on(s => ACTIVE.includes(s.state)), onclick: () => ask('Stop these prints?', `${list.filter(p => ACTIVE.includes(p.status.state)).map(p => p.name).join(', ')} will stop. The prints can't be resumed.`, 'Stop prints', run('stop')) }, 'Stop'),
    h('button', { class: 'link', onclick: () => { picked.clear(); app.render(true); } }, 'Clear'));
}

const tagged = () => { if (view.tag && !allTags().includes(view.tag)) view.tag = ''; const q = view.q.trim().toLowerCase(); return app.data.printers.filter(p => (!view.tag || p.tags.some(t => t.toLowerCase() === view.tag.toLowerCase())) && (!q || `${p.name} ${app.data.models[p.model].name} ${p.tags.join(' ')}`.toLowerCase().includes(q))); };
const chosen = () => app.data.printers.filter(p => picked.has(p.id));
export const printersWrap = () => (view.as === 'list' ? 'plist' : 'grid cards');
export const printersItems = () => {
  const shown = tagged().filter(KINDS[view.show][1]), list = view.as === 'list';
  if (!shown.length) return [{ id: 'none', key: view.show, draw: () => h('p', { class: 'dim pad1' }, view.q ? 'No printer matches that.' : 'No printer is in this state right now.') }];
  return shown.map(p => ({ id: `${view.as}${p.id}`, key: JSON.stringify([p, jobsOf(p), list ? picked.has(p.id) : camOpen(p), app.data.care.filter(c => c.printer_id === p.id && c.due).length]), draw: () => (list ? row(p) : card(p)) }));
};
export const printersTop = () => {
  const counts = Object.entries(KINDS).map(([k, [label, test]]) => [k, label, tagged().filter(test).length]), tags = allTags();
  const next = app.data.printers.filter(p => p.status.state === 'printing' && p.status.remaining > 0).sort((a, b) => a.status.remaining - b.status.remaining)[0];
  return [{ id: 'counts', key: JSON.stringify([counts, view.show, next && [next.id, next.name, Math.round(next.status.remaining / 60), Math.round(next.status.progress)]]), draw: () => h('div', { class: 'counts' },
    h('button', { class: 'c-next', disabled: !next, onclick: () => app.go(`printer/${next.id}`) }, h('b', null, 'Next printer finish'), h('span', { class: 'num' }, next ? time(next.status.remaining) : '–', next && h('small', { class: 'dim' }, ` ${next.name}`)), next && h('span', { class: 'nextbar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round(next.status.progress)}%` }))),
    h('div', { role: 'group', 'aria-label': 'Show' }, counts.map(([k, label, n]) => h('button', { class: `c-${k}`, 'aria-pressed': view.show === k ? 'true' : 'false', onclick: () => { view.show = view.show === k ? 'all' : k; app.render(true); } }, h('b', null, label), h('span', { class: 'num' }, String(n)))))) },
  { id: 'bar', key: JSON.stringify([view.as, view.tag, tags]), draw: () => h('div', { class: 'row toolbar' },
    h('div', { class: 'find' }, icon('search'), h('input', { type: 'search', 'aria-label': 'Search printers', placeholder: 'Search', value: view.q, autocomplete: 'off', oninput: e => { view.q = e.target.value; app.render(); } })),
    tags.length > 0 && select('tag', [['', 'Every tag'], ...tags.map(t => [t, t])], view.tag, { 'aria-label': 'Tag', class: 'bytag', onchange: e => { view.tag = e.target.value; e.target.blur(); app.render(true); } }), h('span', { class: 'grow' }),
    choices('View', [['cards', [icon('all'), h('span', { class: 'sr' }, 'Cards')]], ['list', [icon('list'), h('span', { class: 'sr' }, 'List')]]], view.as, v => { view.as = v; try { localStorage.setItem('printers', v); } catch { /* private window */ } app.render(true); }, 'choices dark')) },
  view.as === 'list' && chosen().length > 0 && { id: 'bulk', key: JSON.stringify(chosen().map(p => [p.id, p.status.state, p.status.working, p.status.light, p.status.online, p.status.bed?.target > 0, p.status.nozzles?.some(n => n.target > 0)])), draw: () => bulk(chosen()) }].filter(Boolean);
};
