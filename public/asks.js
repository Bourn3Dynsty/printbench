// Print requests: what people who may not start prints ask for, and the answer they get.
import { h, api, act, open, field } from './ui.js';
import { app, time, grams, thumb, dueText, dueClass } from './common.js';
import { wishLine } from './friendlinks.js';

/** Whether this person runs the printers, or only looks or asks. */
export const runs = () => ['owner', 'operator'].includes(app.me.role);
export const asks = () => app.me.role === 'member';
export const openAsks = () => [...app.data.asks.filter(w => w.approved === 0), ...(app.data.wishes || []).filter(w => w.state === 'open')];

const decline = w => open(`Decline ${w.name}?`, [h('p', null, `${w.asked || 'They'} will see your answer next to the request.`), field('Why (optional)', h('input', { name: 'answer', maxlength: '200', placeholder: 'Out of blue. Is orange fine?' }))],
  'Decline', d => api('POST', `/api/asks/${w.id}`, { yes: false, answer: d.get('answer') }));
function line(w) {
  const pl = app.data.files.find(f => f.id === w.file_id)?.meta.plates.find(p => p.index === w.plate), mine = asks() && w.user_id === app.me.id, no = w.approved === -1;
  return h('li', { class: 'job' }, thumb(w.file_id, w.plate, pl?.thumb),
    h('div', { class: 'grow' }, h('p', null, h('b', null, w.name), w.copies > 1 && h('span', { class: 'tag' }, `${w.copies} copies`), w.friend_id && h('span', { class: 'tag' }, 'Friend')),
      h('p', { class: 'dim small num' }, [w.asked && `Asked by ${mine ? 'you' : w.asked}`, pl?.seconds && time(pl.seconds * w.copies), pl?.grams && grams(pl.grams * w.copies)].filter(Boolean).join(' · ')),
      (w.due || w.note) && h('p', { class: 'small' }, w.due && h('span', { class: dueClass(w) }, dueText(w.due)), w.due && w.note && ' · ', w.note),
      no ? h('p', { class: 'small' }, h('b', null, 'Declined'), w.answer && `: ${w.answer}`) : !runs() && h('p', { class: 'dim small' }, 'Waiting for an answer')),
    h('div', { class: 'row' },
      runs() && !no && h('button', { onclick: () => decline(w), 'aria-label': `Decline ${w.name}` }, 'Decline'),
      runs() && !no && h('button', { class: 'primary', 'aria-label': `Approve ${w.name}`, onclick: act(() => api('POST', `/api/asks/${w.id}`, { yes: true })) }, 'Approve'),
      (mine || (runs() && no)) && h('button', { 'aria-label': `Remove ${w.name}`, onclick: act(() => api('DELETE', `/api/asks/${w.id}`), true) }, no ? 'Remove' : 'Take back')));
}
/** The panel above the queue. Not there at all while nobody has asked for anything. */
export const asksPanel = () => (app.data.asks.length > 0 || app.data.wishes?.length > 0) && h('section', { class: 'panel asks', 'aria-label': 'Requests' }, h('h2', null, 'Requests'), h('ol', { class: 'jobs' }, app.data.asks.map(line), (app.data.wishes || []).map(w => wishLine(w, runs()))),
  runs() && openAsks().length > 0 && h('p', { class: 'dim small' }, 'Approved prints go to the end of the queue. Nothing starts until you confirm the bed.'));
