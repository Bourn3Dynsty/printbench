// Cleaning up Files: exact copies, older versions, and what was not printed in half a year. You tick what goes.
import { h, api, open, show, dialog, toast } from './ui.js';
import { app, thumb } from './common.js';

const size = b => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(b >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);
const day = t => new Date(t).toLocaleDateString([], { dateStyle: 'medium' }), n = (x, one, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
/** True when the same file is here more than once, without asking the server. */
export const hasCopies = () => [app.data.files, app.data.shapes].some(l => { const all = l.map(f => f.hash).filter(Boolean); return new Set(all).size < all.length; });

export async function cleanupDialog() {
  let list; try { list = await api('GET', '/api/cleanup'); } catch (e) { return toast(e.message); }
  const boxes = []; // [checkbox, item, the copy that stays]
  const row = (x, keep, on) => {
    const locked = x.tied && !keep, box = h('input', { type: 'checkbox', checked: on && !locked, disabled: !!locked, 'aria-label': `Delete ${x.name}, added ${day(x.added)}`, onchange: () => count() });
    boxes.push([box, x, keep]);
    const meta = x.kind === 'file' && app.data.files.find(f => f.id === x.id)?.meta.plates[0];
    return h('label', { class: 'check cleanrow' }, box, meta ? thumb(x.id, meta.index, meta.thumb) : h('span', { class: 'kindtag' }, (/\.(\w+)$/.exec(x.name)?.[1] || '').toUpperCase()), h('span', { class: 'grow clip' }, h('span', { class: 'clip' }, x.name), h('small', { class: 'dim num' }, [size(x.size), `added ${day(x.added)}`, x.folder && `in ${x.folder}`, x.prints > 0 ? `${n(x.prints, 'print')}, last ${day(x.last)}` : x.kind === 'file' && 'never printed', x.tied].filter(Boolean).join(' · '))));
  };
  const kept = (x, why) => h('p', { class: 'small' }, h('b', null, 'Keeps '), x.name, h('span', { class: 'dim' }, ` · ${[x.folder && `in ${x.folder}`, `added ${day(x.added)}`, x.prints > 0 && n(x.prints, 'print'), x.tied, why].filter(Boolean).join(' · ')}`));
  const part = (title, note, kids, opened) => kids.length > 0 && h('details', { open: opened }, h('summary', null, h('b', null, title), ' ', h('span', { class: 'count' }, String(kids.length))), h('p', { class: 'dim small' }, note), kids);
  const { same, versions, old } = list;
  if (!same.length && !versions.length && !old.length) return show('Clean up files', h('p', null, 'No file is here twice, there are no older versions, and everything was added or printed in the last half year.'), h('button', { class: 'primary', onclick: () => dialog.close() }, 'OK'));
  const { submit } = open('Clean up files', [
    part('The same file twice', 'Exact copies, down to the last byte. Past prints and projects of a deleted copy go over to the one that stays.', same.map(([a, ...rest]) => h('div', { class: 'cleangroup' }, kept(a), rest.map(x => row(x, a, true)))), true),
    part('Probably older versions', 'The same name, but not the same content. The newest is kept. Tick the ones you no longer need.', versions.map(([a, ...rest]) => h('div', { class: 'cleangroup' }, kept(a, 'the newest'), rest.map(x => row(x, null, false)))), !same.length),
    part('Not printed in half a year', 'Nothing is ticked. History keeps its prints either way.', old.map(x => row(x, null, false)), !same.length && !versions.length),
    h('p', { class: 'note' }, 'Deleted files are gone from Print Bench. A copy you still have on a computer stays there.')],
  'Delete', async () => {
    const go = boxes.filter(([b]) => b.checked); if (!go.length) throw new Error('Tick what should go.');
    let done = 0; const bad = [];
    for (const [, x, keep] of go) try { if (keep && x.kind === 'file') await api('POST', `/api/files/${x.id}/merge`, { into: keep.id }); else await api('DELETE', `/api/${x.kind === 'file' ? 'files' : 'shapes'}/${x.id}`); done++; } catch (e) { bad.push(`${x.name}: ${e.message}`); }
    toast(`${n(done, 'file')} deleted.${bad.length ? ` ${bad.join(' ')}` : ''}`);
  });
  submit.className = 'danger';
  const count = () => { const go = boxes.filter(([b]) => b.checked); submit.disabled = !go.length; submit.textContent = go.length ? `Delete ${n(go.length, 'file')} (${size(go.reduce((a, [, x]) => a + x.size, 0))})` : 'Delete'; };
  count();
}
