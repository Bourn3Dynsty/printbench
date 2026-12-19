// The overview: what needs doing now to keep the printers busy, and how things stand.
import { h } from './ui.js';
import { app, time, clock, ACTIVE, STATE, READY, icon, stateOf, lookOf, dueText, grams } from './common.js';
import { needsYou } from './printers.js';
import { suits } from './queue.js';
import { planNow } from './timeline.js';
import { projectCard } from './projects.js';
import { openAsks, runs } from './asks.js';
import { askPanel } from './askbox.js';

/** Everything a person could do right now, most pressing first: [picture, what, why, where to go, urgent]. */
export function todo() {
  const { printers, jobs, waiting, care, spools, projects } = app.data, list = [], here = p => `printer/${p.id}`, nameOf = id => printers.find(p => p.id === id)?.name;
  const own = p => jobs.filter(j => j.printer_id === p.id && ['queued', 'sent'].includes(j.status));
  for (const p of printers) {
    const s = p.status;
    if (needsYou(p)) list.push(['alert', `${p.name}: ${s.doing && s.state === 'paused' ? s.doing : STATE[lookOf(p)].toLowerCase()}`, s.errors?.[0] || 'Open it to see what it needs.', here(p), 1]);
    if (!s.online && !p.is_out && own(p).length) list.push(['alert', `${p.name} is offline`, `${own(p).length} ${own(p).length === 1 ? 'print is' : 'prints are'} waiting for it.`, here(p), 1]);
  }
  if (runs()) for (const w of openAsks()) list.push(['queue', `${w.asked || w.friend || 'Someone'} asks for ${w.name || w.text || 'a print'}`, [w.copies > 1 && `${w.copies} copies.`, w.due && `${dueText(w.due)}.`, 'Approve or decline it under Queue.'].filter(Boolean).join(' '), 'queue']);
  for (const p of printers) {
    const s = p.status, mine = own(p), sent = mine.find(j => j.status === 'sent'), next = mine.find(j => j.status === 'queued'), full = s.state === 'finished';
    if (!s.online || p.is_out || !READY.includes(s.state) || s.working || mine.some(j => j.start_at)) continue;
    if (sent) list.push(['play', `Start ${sent.name} on the screen of ${p.name}`, `${full ? 'Take the finished print off first. ' : ''}The file is already on the printer.`, here(p)]);
    else if (next) list.push(['play', s.noStick ? `Put a ${p.model === 'x1c' ? 'memory card' : 'USB stick'} in ${p.name}` : `Start ${next.name} on ${p.name}`, s.noStick ? `${next.name} is next, and the printer can only take files over the network with one.` : full ? 'Take the finished print off first.' : 'It is next in that queue.', here(p)]);
  }
  // Prints anyone could take: say who can start them, or what to load so that someone can.
  const taken = new Set(list.filter(x => x[0] === 'play').map(x => x[3])), load = new Map();
  for (const w of waiting) {
    const fit = suits(w), go = fit.find(r => r.ready && !r.missing.length && !taken.has(here(r.p)));
    if (go) { taken.add(here(go.p)); list.push(['play', `Start ${w.name} on ${go.p.name}`, `It is ready, with the right material.${go.p.status.state === 'finished' ? ' Take the finished print off first.' : ''}${w.due ? ` ${dueText(w.due)}.` : ''}`, 'queue']); continue; }
    if (!fit.length) { list.push(['queue', `No printer can run ${w.name}`, 'Slice it again for one of your printers.', 'queue']); continue; }
    if (fit.some(r => !r.missing.length && r.p.status.online && !r.p.is_out)) continue; // one will free up
    const r = fit.find(x => x.p.status.online && !x.p.is_out && x.missing.length);
    if (r) { const k = `${r.missing.join(' and ')}|${r.p.id}`; load.set(k, { r, n: (load.get(k)?.n || 0) + w.copies }); }
  }
  for (const { r, n } of load.values()) list.push(['filament', `Load ${r.missing.join(' and ')} on ${r.p.name}`, `${n === 1 ? '1 waiting print needs' : `${n} waiting prints need`} it, and no printer that fits has it loaded.`, here(r.p)]);
  for (const b of planNow().late) list.push(['alert', `${b.name} would be late`, `${dueText(b.due)}. It could be done ${new Date(b.to).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.`, 'queue']);
  for (const p of projects) {
    if (p.closed || !p.parts.length) continue;
    const left = p.parts.reduce((a, x) => a + x.left, 0);
    if (left) list.push(['projects', `Queue ${left} more ${left === 1 ? 'print' : 'prints'} for ${p.name}`, p.parts.some(x => x.left && x.failed) ? 'Some failed and need printing again.' : 'They are not in a queue yet.', `project/${p.id}`]);
    else if (p.parts.every(x => x.done >= x.need)) list.push(['check', `${p.name} is complete`, 'Mark it as finished.', `project/${p.id}`]);
  }
  for (const c of care.filter(x => x.due)) list.push(['care', `${c.name} on ${nameOf(c.printer_id)}`, 'Maintenance is due.', 'care']);
  for (const s of spools.filter(x => x.printer_id && x.remaining / x.total < 0.15)) list.push(['filament', `${s.name} is running low`, `About ${grams(s.remaining)} left on ${nameOf(s.printer_id)}.`, `spool/${s.id}`]);
  return list.sort((a, b) => (b[4] || 0) - (a[4] || 0));
}

export const homeKey = () => [app.data.printers.map(p => [p.id, p.name, p.is_out, lookOf(p), p.status.doing, p.status.progress, p.status.online, p.status.errors, Math.round((p.status.remaining || 0) / 60), p.status.slots?.map(s => s.type)]), app.data.jobs.map(j => [j.id, j.status, j.start_at]), app.data.waiting, app.data.asks, app.data.projects, app.data.care.map(c => [c.id, c.due]), app.data.spools.map(s => [s.id, s.remaining]), app.data.history[0]?.id];
export function homePage() {
  const list = todo(), { printers, history, projects } = app.data, week = history.filter(j => j.ended > Date.now() - 7 * 864e5), good = week.filter(j => j.status === 'done').length, bad = week.filter(j => j.status === 'failed').length;
  const tile = (label, value, note, tone) => h('div', { class: `tile t-${tone}` }, h('h3', null, label), h('p', { class: 'value' }, value), h('p', { class: 'dim small' }, note));
  const busy = printers.filter(p => ACTIVE.includes(p.status.state)), ends = busy.map(p => p.status.remaining).filter(x => x > 0), open = projects.filter(p => !p.closed), seconds = week.reduce((a, j) => a + Math.max(0, j.ended - (j.started ?? j.ended)) / 1000, 0);
  const row = p => { const s = p.status, on = ACTIVE.includes(s.state); return h('li', null, h('div', { class: 'row between' }, h('button', { class: 'title clip grow', onclick: () => app.go(`printer/${p.id}`) }, p.name), on && h('span', { class: 'num small' }, `${s.progress}%${s.remaining > 0 ? `, ${time(s.remaining)} left` : ''}`), stateOf(p)), on && h('progress', { max: 100, value: s.progress, 'aria-label': `${p.name} print progress` })); };
  return [askPanel(), h('div', { class: 'tiles' },
    tile('Printing now', `${busy.length} of ${printers.length}`, !busy.length ? 'Nothing is printing' : ends.length ? `Next one done ${clock(Math.min(...ends))}` : 'Getting started', 'blue'),
    tile('Waiting', String(app.data.waiting.reduce((a, w) => a + w.copies, 0) + app.data.jobs.filter(j => ['queued', 'sent'].includes(j.status)).length), 'Prints in every queue', 'amber'),
    tile('Last 7 days', String(week.length), week.length ? `${time(seconds)} of printing` : 'No prints ended', 'violet'),
    tile('Success', good + bad ? `${Math.round(good / (good + bad) * 100)}%` : '–', bad ? `${bad} failed in the last 7 days` : 'In the last 7 days', 'green')),
  h('div', { class: 'halves' },
    h('section', { class: 'panel', 'aria-label': 'To do' }, h('div', { class: 'row between' }, h('h2', null, 'To do'), h('button', { class: 'small', onclick: () => app.go('queue/day') }, 'Plan my day')), list.length ? h('ul', { class: 'todo' }, list.map(([pic, what, why, to, hot]) => h('li', null, h('button', { class: `line${hot ? ' hot' : ''}`, 'data-page': String(to).split('/')[0], onclick: () => app.go(to) }, icon(pic), h('div', { class: 'grow' }, what, h('small', null, why)), icon('right')))))
      : h('p', { class: 'dim' }, 'Nothing needs you right now.')),
    h('section', { class: 'panel', 'aria-label': 'Printers' }, h('h2', null, 'Printers'), h('ul', { class: 'mini' }, printers.map(row)), h('div', null, h('button', { onclick: () => app.go('wall') }, 'Open the wall screen')))),
  open.length > 0 && h('h2', { class: 'gap' }, 'Projects'), open.length > 0 && h('div', { class: 'grid small' }, open.slice(0, 4).map(projectCard))].filter(Boolean);
}
