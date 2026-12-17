// The printers page: filter by state, cards or a list, and actions on the ones you pick.
import { h, act, ask, select, api } from './ui.js';
import { app, heldText, time, clock, ACTIVE, READY, isFree, lookOf, doingOf, icon, iconButton, stateOf, control, choices, thumb, plateOf } from './common.js';
import { keptView, camOpen, toggleCam } from './live.js';
import { problems, progressView, faceView, nextView, allTags } from './jobs.js';
import { runOn, heatDialog, homeDialog, speedDialog } from './fleet.js';

const read = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const view = { tag: '', q: '', show: 'all', as: read('printers', 'cards') }, picked = new Set();
export const needsYou = p => p.status.online && (['paused', 'error'].includes(p.status.state) || p.status.errors?.length > 0);
const KINDS = { all: ['All printers', () => true], ready: ['Idle & ready', p => isFree(p.status) && !p.is_out], busy: ['Ongoing', p => ACTIVE.includes(p.status.state) || !!p.status.working], help: ['Needs you', needsYou], off: ['Offline / out of use', p => !p.status.online || p.is_out === 1] };
const jobsOf = p => app.data.jobs.filter(j => j.printer_id === p.id);

function card(p) {
  const s = p.status, active = ACTIVE.includes(s.state), open = () => app.go(`printer/${p.id}`), trouble = problems(p), slots = (s.slots || []).filter(x => x.type || !/^External/.test(x.label)), shown = slots.filter(x => x.type), waiting = jobsOf(p).filter(j => j.status !== 'printing').length;
  return h('article', { class: `card printer is-${lookOf(p)}`, 'aria-label': p.name },
    h('div', { class: 'row head' }, stateOf(p), h('span', { class: 'grow' }),
      s.online && shown.length > 0 && h('ul', { class: 'reels', 'aria-label': 'Filament' }, shown.slice(0, 5).map(x => h('li', { title: [x.label, x.name || x.type, x.remain !== null && `${x.remain}%`].filter(Boolean).join(', ') }, h('span', { class: x.loaded ? 'reel loaded' : 'reel', color: x.color }), h('span', { class: 'sr' }, `${x.label}: ${x.type}`))), shown.length > 5 && h('li', { class: 'small dim' }, `+${shown.length - 5}`)),
      p.plug?.reached && p.plug.on === false && iconButton('power', `Turn ${p.name} on`, act(() => api('POST', `/api/printers/${p.id}/power`, { on: true })), { small: true, cls: 'bare' }),
      s.online && typeof s.light === 'boolean' && iconButton('light', s.light ? 'Turn light off' : 'Turn light on', control(p, 'light', !s.light), { small: true, cls: 'bare', 'aria-pressed': s.light ? 'true' : 'false' }),
      s.online && iconButton('cameras', camOpen(p) ? 'Hide camera' : 'Show camera', () => { toggleCam(p); app.render(true); }, { small: true, cls: 'bare', 'aria-pressed': camOpen(p) ? 'true' : 'false' }),
      iconButton('setup', `Control ${p.name}`, open, { small: true, cls: 'bare' })),
    h('div', { class: 'name' }, h('h2', null, h('button', { class: 'title', onclick: open }, p.name)), h('p', { class: 'tags' }, ((m => m.toLowerCase() !== p.name.toLowerCase() && h('span', { class: 'dim small' }, m))(app.data.models[p.model].name.replace('Bambu Lab ', ''))), p.tags.map(t => h('span', { class: 'tag' }, t)))),
    camOpen(p) && s.online && keptView(p, 'printers'),
    h('section', { class: 'stack' },
      active ? progressView(p, true) : [faceView(p, true), s.doing && h('div', { class: 'jobname' }, doingOf(p)), s.online && !s.working && s.state !== 'error' && !p.is_out && nextView(p)],
      active && waiting > 0 && h('button', { class: 'link small', onclick: open }, `${waiting} more in the queue`),
      p.is_out === 1 && p.out_note && h('p', { class: 'note' }, p.out_note), heldText(p) && h('p', { class: 'note held' }, heldText(p)), p.watch?.flagged && h('p', { class: 'note' }, `The camera looks like a failed print (${p.watch.score}%). Check it.`), trouble,
      app.data.care.some(c => c.printer_id === p.id && c.due) && h('button', { class: 'link due small', onclick: () => app.go('care') }, icon('care'), 'Maintenance due')));
}

function row(p) {
  const s = p.status, active = ACTIVE.includes(s.state), now = jobsOf(p).find(j => j.status === 'printing'), next = jobsOf(p).filter(j => j.status !== 'printing').length, t = (label, x) => x && h('span', null, h('span', { class: 'dim' }, label), h('span', { class: x.target > 0 ? 'hot' : '' }, ` ${Math.round(x.temp)}°`), x.target > 0 && h('span', { class: 'dim' }, ` / ${Math.round(x.target)}°`));
  return h('article', { class: `prow is-${lookOf(p)}`, 'aria-label': p.name },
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
  return [{ id: 'counts', key: JSON.stringify([counts, view.show, next && [next.id, next.name, Math.round(next.status.remaining / 60)]]), draw: () => h('div', { class: 'counts' },
    h('button', { class: 'c-next', disabled: !next, onclick: () => app.go(`printer/${next.id}`) }, h('b', null, 'Next printer finish'), h('span', { class: 'num' }, next ? time(next.status.remaining) : '–', next && h('small', { class: 'dim' }, ` ${next.name}`))),
    h('div', { role: 'group', 'aria-label': 'Show' }, counts.map(([k, label, n]) => h('button', { class: `c-${k}`, 'aria-pressed': view.show === k ? 'true' : 'false', onclick: () => { view.show = view.show === k ? 'all' : k; app.render(true); } }, h('b', null, label), h('span', { class: 'num' }, String(n)))))) },
  { id: 'bar', key: JSON.stringify([view.as, view.tag, tags]), draw: () => h('div', { class: 'row toolbar' },
    h('div', { class: 'find' }, icon('search'), h('input', { type: 'search', 'aria-label': 'Search printers', placeholder: 'Search', value: view.q, autocomplete: 'off', oninput: e => { view.q = e.target.value; app.render(); } })),
    tags.length > 0 && select('tag', [['', 'Every tag'], ...tags.map(t => [t, t])], view.tag, { 'aria-label': 'Tag', class: 'bytag', onchange: e => { view.tag = e.target.value; e.target.blur(); app.render(true); } }), h('span', { class: 'grow' }),
    choices('View', [['cards', [icon('all'), h('span', { class: 'sr' }, 'Cards')]], ['list', [icon('list'), h('span', { class: 'sr' }, 'List')]]], view.as, v => { view.as = v; try { localStorage.setItem('printers', v); } catch { /* private window */ } app.render(true); }, 'choices dark')) },
  view.as === 'list' && chosen().length > 0 && { id: 'bulk', key: JSON.stringify(chosen().map(p => [p.id, p.status.state, p.status.working, p.status.light, p.status.online, p.status.bed?.target > 0, p.status.nozzles?.some(n => n.target > 0)])), draw: () => bulk(chosen()) }].filter(Boolean);
};
