// Finding models: MakerWorld can be looked through right here. The other sites open in a new tab, because they offer other
// programs no official way to search. Downloading happens in your browser, and what you download comes in by itself.
import { h, api, toast } from './ui.js';
import { app, icon, choices } from './common.js';
import { worldView, searchWorld } from './world.js';
import { downloadSwitch, connectDesktop } from './desk.js';

const q = encodeURIComponent;
const SITES = [
  ['Snapmaker Space', 'Made for the U1', 'https://space.snapmaker.com/en/models', s => `https://space.snapmaker.com/en/search/featured?keyword=${q(s)}`],
  ['Printables', 'Prusa', 'https://www.printables.com/', s => `https://www.printables.com/search/models?q=${q(s)}`],
  ['Thangs', 'Also searches other sites', 'https://thangs.com/', s => `https://thangs.com/search/${q(s)}?scope=all`],
  ['Thingiverse', 'Shared by its members', 'https://www.thingiverse.com/', s => `https://www.thingiverse.com/search?q=${q(s)}&type=things`],
];
let words = '', typing, where = 'world';

function arrivals() {
  const d = app.data.downloads, on = d?.since > 0;
  if (app.me.web && app.me.admin) {
    const ready = app.data.desktops.filter(x => x.online), any = app.data.desktops.length > 0;
    return h('section', { class: 'panel' }, h('h2', null, 'Getting them into Print Bench'), ready.map(downloadSwitch),
      ready.length ? h('p', { class: 'dim small' }, 'It copies what arrives in the Downloads folder of that PC from the moment you turn it on. Older files are left out, and nothing in that folder is changed.')
        : h('p', { class: 'dim' }, any ? "Your desktop isn't connected. Start Print Bench Desktop there, or choose Add files here." : 'Connect the PC where you slice, and models you download there can come in by themselves. Or choose Add files here.'),
      !any && h('div', null, h('button', { class: 'primary', onclick: () => connectDesktop() }, 'Connect a desktop')));
  }
  if (!d || !app.me.local) {
    return h('section', { class: 'panel' }, h('h2', null, 'Getting them into Print Bench'), h('p', { class: 'dim' }, app.me.local || app.me.web
      ? 'Download the model, then choose Add files here, or save it into the watched folder.' : `Download the model, then choose Add files here. ${on ? 'What you download on the PC that runs Print Bench comes in by itself.' : 'On the PC that runs Print Bench, downloads can come in by themselves.'}`));
  }
  return h('section', { class: 'panel' }, h('h2', null, 'Getting them into Print Bench'),
    h('label', { class: 'line' }, h('span', null, 'Add my downloads by itself', h('small', null, 'New STL, 3MF, STEP, OBJ and G-code files, and models inside zip files')), h('input', { type: 'checkbox', role: 'switch', checked: on, onchange: async e => {
      const want = e.target.checked;
      try { await api('POST', '/api/downloads', { on: want }); toast(want ? 'On. Download a model and it shows up here.' : 'Off. What is already here stays.'); } catch (x) { e.target.checked = !want; toast(x.message); }
    } })),
    h('p', { class: 'dim small' }, 'It copies what arrives in your Downloads folder from the moment you turn it on. Older files are left out, and nothing in that folder is changed.'));
}

export function finderPage() {
  const links = h('div', { class: 'sites' });
  const draw = () => links.replaceChildren(...SITES.map(([name, about, home, search]) => h('a', { class: 'site', target: '_blank', rel: 'noopener noreferrer', href: words.trim() ? search(words.trim()) : home },
    h('span', { class: 'grow' }, h('b', null, name), h('small', { class: 'dim' }, about)), h('span', { class: 'go' }, words.trim() ? 'Search' : 'Open', icon('right')))));
  draw();
  return [h('div', { class: 'tools' }, h('div', { class: 'find' }, icon('search'), h('input', { type: 'search', 'aria-label': 'What are you looking for?', placeholder: 'What are you looking for?', value: words, autocomplete: 'off', oninput: e => { words = e.target.value; draw(); clearTimeout(typing); if (where === 'world') typing = setTimeout(() => searchWorld(words.trim()), 500); } }))),
    choices('Where to look', [['world', 'MakerWorld'], ['other', 'Other sites']], where, v => { where = v; app.render(true); }),
    where === 'world' ? worldView(words.trim()) : [h('p', { class: 'dim small' }, 'These open in a new tab.'), links], arrivals(),
    h('p', { class: 'dim small' }, 'Each model has its own license. Check it before you sell prints of it.')];
}
