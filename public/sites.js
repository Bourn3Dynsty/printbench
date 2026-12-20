// Models from any site: a link to a file is fetched and goes on to printing, a MakerWorld or Printables model opens here,
// and a page on a site that turns programs away (Thingiverse, Thangs, Cults3D…) says how to bring its file in.
import { h, api, show, dialog } from './ui.js';
import { app } from './common.js';
import { printArrived } from './bambu.js';
import { openModel } from './world.js';

const away = { target: '_blank', rel: 'noopener noreferrer' };
const size = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
const BRING = 'Download the file there, then add it here: on a phone, Share it and choose Print Bench; on a computer, drop it on any page or press Import under Files. A sliced file opens the print sheet, a model the slicer.';

export async function printFromLink(link) {
  show('Opening the link', h('p', { role: 'status' }, h('progress', { 'aria-label': 'Working' }), ' Looking at the link, and fetching the file if it is one…'));
  let r;
  try { r = await api('POST', '/api/models/link', { link }); } catch (e) { return show('That did not work', h('p', { class: 'note' }, e.message), h('button', { onclick: () => dialog.close() }, 'Close')); }
  dialog.close();
  if (r.kind === 'file') return printArrived(r.added);
  if (r.kind === 'makerworld') return openModel({ id: r.id, profile: r.profile || 0, title: 'MakerWorld model' });
  if (r.kind === 'printables') return printablesDialog({ id: r.id, title: 'Printables model' });
  show(`On ${r.site}`, h('div', { class: 'stack' }, h('p', null, `${r.site} doesn't let other programs fetch its files, so this one comes in by hand.`), h('p', { class: 'dim' }, BRING)),
    h('button', { onclick: () => dialog.close() }, 'Close'), h('a', { class: 'button primary', href: r.url, ...away }, `Open it on ${r.site}`));
}

/** One Printables model: pictures, files and a way to get them. */
export function printablesDialog(m) {
  const box = h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Loading…'));
  show(m.title, box, h('button', { onclick: () => dialog.close() }, 'Close'), h('a', { class: 'button primary', href: `https://www.printables.com/model/${m.id}`, ...away }, 'Get the files on Printables'));
  api('GET', `/api/printables/${m.id}`).then(d => {
    dialog.querySelector('h2') && (dialog.querySelector('h2').textContent = d.title);
    box.replaceChildren(...[d.pictures[0] && h('img', { class: 'worldpic', src: d.pictures[0], alt: d.title, referrerpolicy: 'no-referrer' }),
      h('p', { class: 'dim small' }, [d.by && `By ${d.by}`, `${d.likes} likes`, `${d.downloads} downloads`, d.license].filter(Boolean).join(' · ')),
      d.text && h('details', null, h('summary', null, 'Description'), h('p', { class: 'dim small pre' }, d.text)),
      d.files.length > 0 && h('div', null, h('h3', null, 'Files'), h('ul', { class: 'small' }, d.files.map(f => h('li', null, f.name, h('span', { class: 'dim' }, ` · ${size(f.size)}`))))),
      h('p', { class: 'note' }, `Printables asks a person to press its download button, so this step happens there. ${BRING}`)].filter(Boolean));
  }, e => box.replaceChildren(h('p', { class: 'note' }, e.message)));
}

/** The box for pasting a link, on Find models. */
export function linkBox() {
  if (!app.me.admin && app.me.role === 'member') return null;
  const input = h('input', { type: 'url', class: 'grow', placeholder: 'Paste a link: MakerWorld, Printables, Thingiverse, GitHub, Dropbox, Google Drive or any .3mf or .stl', 'aria-label': 'Link to a model or file', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } } });
  const go = h('button', { class: 'primary', onclick: () => { if (input.value.trim()) printFromLink(input.value.trim()); } }, 'Print from link');
  return h('div', { class: 'row' }, input, go);
}
