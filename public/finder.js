// Finding models: MakerWorld can be looked through right here. The other sites open in a new tab, because they offer other
// programs no official way to search. Downloading happens in your browser, and what you download comes in by itself.
import { h, api, toast } from './ui.js';
import { app, icon } from './common.js';
import { worldView } from './world.js';
import { linkBox } from './sites.js';
import { downloadSwitch, downloadControls, connectDesktop } from './desk.js';

const q = encodeURIComponent;
const SITES = [
  ['Snapmaker Space', 'Made for the U1', 'https://space.snapmaker.com/en/models', s => `https://space.snapmaker.com/en/search/featured?keyword=${q(s)}`],
  ['Printables', 'Prusa', 'https://www.printables.com/', s => `https://www.printables.com/search/models?q=${q(s)}`],
  ['Thangs', 'Also searches other sites', 'https://thangs.com/', s => `https://thangs.com/search/${q(s)}?scope=all`],
  ['Thingiverse', 'Shared by its members', 'https://www.thingiverse.com/', s => `https://www.thingiverse.com/search?q=${q(s)}&type=things`],
];
function arrivals() {
  const d = app.data.downloads, on = d?.since > 0;
  if (app.me.web && app.me.admin) {
    const ready = app.data.desktops.filter(x => x.online), any = app.data.desktops.length > 0;
    return h('section', { class: 'panel' }, h('h2', null, 'Getting them into Print Bench'), ready.map(downloadSwitch),
      ready.length ? h('p', { class: 'dim small' }, 'It copies what arrives in the Downloads folder of that PC from the moment you turn it on. Turn on moving to take them out of Downloads too, into Print Bench\\From Downloads. To add models from your Desktop or other folders too, open ', h('a', { href: '#setup' }, 'Settings'), ', Your desktop.')
        : h('p', { class: 'dim' }, any ? "Your desktop isn't connected. Start Print Bench Desktop there, or choose Add files here." : 'Connect the PC where you slice, and models you download there can come in by themselves. Or choose Add files here.'),
      !any && h('div', null, h('button', { class: 'primary', onclick: () => connectDesktop() }, 'Connect a desktop')));
  }
  if (!d || !app.me.local) {
    return h('section', { class: 'panel' }, h('h2', null, 'Getting them into Print Bench'), h('p', { class: 'dim' }, app.me.local || app.me.web
      ? 'Download the model, then choose Add files here, or save it into the watched folder.' : `Download the model, then choose Add files here. ${on ? 'What you download on the PC that runs Print Bench comes in by itself.' : 'On the PC that runs Print Bench, downloads can come in by themselves.'}`));
  }
  return h('section', { class: 'panel' }, h('h2', null, 'Getting them into Print Bench'),
    downloadControls('Add my downloads by itself', on, !!d.move, b => api('POST', '/api/downloads', b)),
    h('p', { class: 'dim small' }, on && d.move ? 'Models that arrive in your Downloads folder are added, then moved to Print Bench\\From Downloads in your user folder.' : 'It copies what arrives in your Downloads folder from the moment you turn it on. Older files are left out unless you add them, and nothing in that folder is changed.'));
}

/** The sites that can't be looked through here: they open in a new tab. */
const otherSites = words => [linkBox(), h('p', { class: 'dim small' }, 'These open in a new tab.'), h('div', { class: 'sites' }, SITES.map(([name, about, home, search]) => h('a', { class: 'site', target: '_blank', rel: 'noopener noreferrer', href: words ? search(words) : home },
  h('span', { class: 'grow' }, h('b', null, name), h('small', { class: 'dim' }, about)), h('span', { class: 'go' }, words ? 'Search' : 'Open', icon('right'))))), arrivals(), h('p', { class: 'dim small' }, 'Each model has its own license. Check it before you sell prints of it.')];
export const finderPage = () => worldView(otherSites);
