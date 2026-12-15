// Things only Bambu printers do: timelapses they recorded themselves, and firmware updates.
import { h, api, act, open, show, dialog, toast, field } from './ui.js';
import { app, iconButton, isFree } from './common.js';

const size = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const close = () => h('button', { onclick: () => dialog.close() }, 'Close');
const stick = p => (p.model === 'x1c' ? 'memory card' : 'USB stick');

// ---- timelapses on the printer
export function tapesDialog(p) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Asking the printer…'));
  show(`Timelapses on ${p.name}`, box, close());
  api('GET', `/api/printers/${p.id}/tapes`).then(({ tapes }) => {
    if (!tapes.length) { box.replaceChildren(h('p', null, 'There are none on the printer yet.'), h('p', { class: 'dim small' }, `It records one when Timelapse is on under Printer settings, or when the slicer asks for it. It has to save to the ${stick(p)}: the printer's own storage can't be read over the network. Choose where they go on the printer's screen.`)); return; }
    box.replaceChildren(h('p', { class: 'dim small' }, `These are on the ${stick(p)} in the printer. Download one at a time.`), h('ul', { class: 'tapes' }, tapes.map(t => h('li', { class: 'row' },
      h('div', { class: 'grow' }, h('p', { class: 'clip', title: t.name }, t.name), h('p', { class: 'dim small num' }, [t.at ? new Date(t.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : t.day, size(t.size)].filter(Boolean).join(', '))),
      h('a', { class: 'button', href: `/api/printers/${p.id}/tape?${new URLSearchParams({ name: t.name })}`, download: t.name }, 'Download')))));
  }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}

// ---- firmware
const order = v => v.split('.').reduce((n, x) => n * 1000 + (+x || 0), 0);
/** What to show next to the installed version: newer, the same, or nothing when that isn't known. */
export function firmwareState(p) {
  const s = p.status, last = p.update?.latest;
  if (s.updating) return s.doing;
  if (s.updateReady) return s.updateTo ? `${s.updateTo} is ready to install` : 'an update is ready to install';
  if (!s.firmware || !last) return '';
  return order(last) > order(s.firmware) ? `${last} is out` : 'up to date';
}
export const firmwareNews = p => !p.status.updating && (p.status.updateReady || (!!p.status.firmware && !!p.update?.latest && order(p.update.latest) > order(p.status.firmware)));

export function firmwareDialog(p) {
  const s = p.status, u = p.update, link = (href, t) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, t), mine = app.me.admin, free = isFree(s);
  const file = h('input', { type: 'file', accept: '.zip,.bin,.sig', 'aria-label': 'Update file' }), go = h('button', { class: 'primary', disabled: true }, 'Copy to the printer'), said = h('p', { class: 'small', role: 'status', hidden: true });
  file.addEventListener('change', () => { go.disabled = !file.files[0] || !free; said.hidden = true; });
  go.addEventListener('click', async () => {
    const f = file.files[0]; go.disabled = file.disabled = true; said.hidden = false; said.className = 'small dim'; said.textContent = 'Copying. This can take a few minutes. Keep this open.';
    try { await api('POST', `/api/printers/${p.id}/update-file?${new URLSearchParams({ name: f.name })}`, f); said.className = 'small'; said.textContent = "Copied. Go to the printer now: on its screen open Settings, then Firmware, and choose the offline update. It takes 20 to 30 minutes. Don't switch it off."; }
    catch (e) { said.className = 'error'; said.textContent = e.message; go.disabled = false; } finally { file.disabled = false; }
  });
  show(`Firmware of ${p.name}`, h('div', { class: 'stack' },
    h('dl', { class: 'facts' }, h('div', null, h('dt', null, 'Installed'), h('dd', null, s.firmware || 'Not reported')), h('div', null, h('dt', null, 'Newest'), h('dd', null, s.updateTo || u.latest || 'Not known yet'))),
    h('p', { class: 'small' }, link(u.notes, 'What changed in each version')),
    s.updateError && h('p', { class: 'note' }, s.updateError),
    s.updating ? h('p', { class: 'note' }, `${s.doing}. Don't switch the printer off.`) : !mine ? h('p', { class: 'dim' }, 'Only the owner can update a printer.') : [
      s.updateReady && h('section', { class: 'stack' }, h('h3', null, 'Update now'), h('p', { class: 'dim small' }, 'The printer fetches and installs it by itself. It needs an internet connection.'), h('div', null, h('button', { class: 'primary', disabled: !free, onclick: () => sure(p) }, 'Update now'))),
      h('section', { class: 'stack' }, h('h3', null, s.updateReady ? 'Or with a file' : 'Update with a file'),
        h('p', { class: 'dim small' }, `In LAN Only mode the printer does not look for updates itself, so you bring Bambu's own file. You need a ${stick(p)} in the printer.`),
        h('ol', { class: 'plain small' }, h('li', null, link(u.downloads, "Open Bambu's firmware page"), ` and download the offline update for the ${app.data.models[p.model].name}. Don't rename or unpack it.`), h('li', null, 'Choose that file here. It is copied to the printer as it is.'), h('li', null, 'On the printer, open Settings, then Firmware, and choose the offline update.')),
        s.noStick && h('p', { class: 'note' }, `There is no ${stick(p)} in ${p.name} now.`), !free && h('p', { class: 'note' }, 'Wait until the printer is free.'), h('div', { class: 'row' }, file, go), said)]), close());
}
const sure = p => open(`Update ${p.name}?`, [h('p', null, `It installs ${p.status.updateTo || 'the new version'} and restarts. This takes a while, and it can't print meanwhile.`), h('p', null, "Don't switch it off until it is done. A power cut during an update can leave it unusable."),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', required: true }), h('span', null, 'I will leave it switched on'))], 'Update now', async () => { await api('POST', `/api/printers/${p.id}/update`, { confirm: 'update' }); toast('The printer is starting its update.'); });
