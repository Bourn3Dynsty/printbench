// A screen for the wall of the room the printers are in: big, calm and readable from a few steps away.
import { h } from './ui.js';
import { app, time, clock, ACTIVE, STATE, lookOf, thumb, plateOf, iconButton } from './common.js';
import { todo } from './home.js';

const onWall = () => document.body.classList.contains('wall');
let lock = null;
/** Keeps a tablet from going dark. Browsers only allow it on this computer or an encrypted address. */
export async function stayAwake(on) {
  try {
    if (!on) { await lock?.release(); lock = null; } else if (!lock && !document.hidden && navigator.wakeLock) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
      if (!onWall()) stayAwake(false); // left again meanwhile
    }
  } catch { lock = null; }
}
document.addEventListener('visibilitychange', () => { if (onWall()) stayAwake(true); });
// The clock moves on even when no printer reports anything.
setInterval(() => { if (onWall() && !document.hidden) app.render(); }, 15000);

const plain = s => String(s || '').split('/').pop().replace(/(\.gcode)?\.3mf$|\.gcode$/i, '');
function idleText(p, next) {
  const s = p.status;
  if (s.doing) return s.doing;
  if (!s.online) return 'No contact';
  if (p.is_out) return p.out_note || 'Not in use';
  if (s.state === 'finished') return `Take off ${plain(s.jobName) || 'the print'}`;
  return next ? `Next: ${next.name}` : 'Nothing queued';
}
function tile(p) {
  const s = p.status, mine = app.data.jobs.filter(x => x.printer_id === p.id), j = mine.find(x => x.status === 'printing'), pl = j && plateOf(j);
  const left = s.state === 'paused' ? s.doing || 'Waiting for someone' : s.remaining > 0 ? `${time(s.remaining)} left, done ${clock(s.remaining)}` : s.doing || 'Getting ready';
  return h('button', { class: `big is-${lookOf(p)}`, onclick: () => app.go(`printer/${p.id}`) },
    h('div', { class: 'row between' }, h('b', { class: 'clip' }, p.name), h('span', { class: `state ${lookOf(p)}` }, STATE[lookOf(p)])),
    ACTIVE.includes(s.state) ? [h('div', { class: 'now' }, pl?.thumb && thumb(j.file_id, j.plate, true), h('div', { class: 'grow' }, h('p', { class: 'huge num' }, `${s.progress}%`), h('p', { class: 'clip' }, j?.name || plain(s.jobName)))), h('progress', { max: 100, value: s.progress, 'aria-label': 'Print progress' }), h('p', { class: 'num when' }, left)]
      : h('p', { class: 'when' }, idleText(p, mine.find(x => x.status !== 'printing'))));
}
export const wallKey = () => [app.data.printers.map(p => [p.id, p.name, lookOf(p), p.status.doing, p.status.progress, p.status.remaining, p.status.jobName, p.out_note]), app.data.jobs.map(j => [j.id, j.status]), todo().map(x => x[1]), Math.floor(Date.now() / 60000)];
export function wallPage() {
  const list = todo(), full = async () => { try { await (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()); } catch { /* refused by the browser */ } };
  return [h('div', { class: 'row between walltop' }, h('p', { class: 'clock num' }, new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })),
    h('div', { class: 'row' }, document.documentElement.requestFullscreen && iconButton('full', 'Full screen', full, { small: true }), iconButton('close', 'Leave the wall screen', () => { if (document.fullscreenElement) document.exitFullscreen(); app.go('home'); }, { small: true }))),
  h('div', { class: 'wallgrid' }, app.data.printers.map(tile)),
  list.length > 0 && h('ul', { class: 'walltodo' }, list.slice(0, 4).map(x => h('li', { class: x[4] ? 'hot' : '' }, x[1])), list.length > 4 && h('li', { class: 'dim' }, `and ${list.length - 4} more`))].filter(Boolean);
}
