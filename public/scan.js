// Scanning: the barcode on a filament box adds a spool, and NFC stickers say which spool went into which slot.
// What a code stands for is kept on the server, so every phone knows it.
import { h, api, act, open, show, field, select, dialog, toast } from './ui.js';
import { app, icon } from './common.js';
import { runs } from './asks.js';
import { spoolDialog } from './spools.js';
import { readImage } from './barcode.js';
import { native, shell, tell, onShell } from './native.js';

const clean = v => { const c = String(v ?? '').replace(/[\s:-]+/g, '').toUpperCase(); return /^\d{12}$/.test(c) ? `0${c}` : c; };
const isBarcode = c => /^(\d{8}|\d{13,14})$/.test(c);
const known = c => app.data.codes.find(x => x.code === c), spoolOf = id => app.data.spools.find(s => s.id === id);
const slots = () => app.data.printers.flatMap(p => (p.status.slots || []).map(s => ({ p, s, key: `${p.id}:${s.id}`, name: `${p.name}, ${s.label}` })));
const slotOf = c => slots().find(x => x.p.id === c.printer && x.s.id === c.slot);
const save = b => api('POST', '/api/codes', b), now_ = fn => fn().catch(e => toast(e.message));

// ---- NFC: the Print Bench app for Android reads stickers itself. Chrome on Android can too, over https.
const webNfc = () => 'NDEFReader' in window && window.isSecureContext;
export const canNfc = () => (native === 'android' ? !!shell.nfc : webNfc());
let reading = false, wanted = null; // wanted: what the next sticker is for
async function listen() {
  if (native === 'android') return tell({ do: 'nfc', on: true });
  if (reading || !webNfc()) return;
  const r = new window.NDEFReader(); await r.scan(); reading = true; // asks for permission the first time
  r.onreading = e => tapped(e.serialNumber); r.onreadingerror = () => tapped(null);
}
/** The app only listens for stickers when there is a reason to, so paying with the phone still works while it is open. */
const listens = () => tell({ do: 'nfc', on: !!wanted || !!dialog.open || (app.data?.codes || []).some(c => c.what !== 'filament') });
if (native === 'android') {
  addEventListener('native-tag', e => tapped(e.detail.id));
  onShell(() => app.data && listens());
}
export const scanReady = () => { if (native === 'android') listens(); };

let last = null; // the spool or slot tapped just before, for a minute
function tapped(id) {
  if (!app.data || !runs()) return;
  const id_ = clean(id), c = `NFC${id_}`; // marked, as the number of a sticker can look like a barcode
  if (!id_) return toast('That sticker could not be read. Hold the phone still against it.');
  if (/^08\w{6}$/.test(id_)) return toast('That one changes its number every time, like a bank card does. Use a plain NFC sticker, such as NTAG213.');
  if (wanted) { const w = wanted; wanted = null; return now_(async () => { await save({ code: c, ...w.is }); dialog.close(); toast(w.done); }); }
  take(c);
}

// ---- what a code means
/** Anything that was scanned or tapped ends up here. */
export function take(raw) {
  const at = /#spool\/(\d+)/.exec(String(raw)); // one of our own labels
  if (at) { if (dialog.open) dialog.close(); return spoolOf(+at[1]) ? tapSpool(spoolOf(+at[1])) : toast('That spool is no longer in your list.'); }
  const part = /#part\/(\d+)/.exec(String(raw)); if (part) { if (dialog.open) dialog.close(); return app.go(`part/${part[1]}`); } // the label of a printed part
  const c = clean(raw), k = known(c);
  if (c.length < 4) return toast('That code could not be read.');
  if (dialog.open) dialog.close();
  if (k?.what === 'filament') return addKnown(c, k.filament);
  if (k?.what === 'spool' && spoolOf(k.spool)) return tapSpool(spoolOf(k.spool));
  if (k?.what === 'slot' && slotOf(k)) return tapSlot(slotOf(k));
  return isBarcode(c) ? newBarcode(c) : newSticker(c);
}
const recent = what => last && last.what === what && Date.now() - last.at < 60000 && last;
const put = (s, x) => now_(async () => { await api('POST', `/api/spools/${s.id}/place`, { printerId: x.p.id, slot: x.s.id }); last = null; if (dialog.open) dialog.close(); toast(`${s.name} is in ${x.name}`); });
function tapSpool(s) {
  const r = recent('slot'); if (r) { const x = slots().find(y => y.key === r.key); if (x) return put(s, x); }
  last = { what: 'spool', id: s.id, at: Date.now() };
  const here = slots().find(x => x.p.id === s.printer_id && x.s.id === s.slot);
  show(s.name, h('div', { class: 'stack' }, h('p', { class: 'row' }, h('span', { class: 'dot big3', color: s.color }), h('span', null, `${s.material}, ${Math.round(s.remaining)} g left. ${here ? `In ${here.name}.` : s.place ? `On ${s.place}.` : 'On the shelf.'}`)),
    h('p', null, h('b', null, 'Where does it go?'), ' ', canNfc() ? "Tap the slot's sticker, or choose it here." : 'Choose the slot.'),
    h('div', { class: 'stack slotlist' }, slots().map(x => h('button', { class: 'line', disabled: x === here, onclick: () => put(s, x) }, h('span', { class: 'row' }, h('span', { class: x.s.color ? 'reel' : 'reel empty', color: x.s.color }), x.name), h('span', { class: 'dim small' }, x === here ? 'It is here' : x.s.type || 'Empty')))),
    here && h('button', { class: 'line', onclick: act(async () => { await api('POST', `/api/spools/${s.id}/place`, {}); dialog.close(); toast(`${s.name} is out of ${here.name}`); }) }, 'Taken out, back on the shelf')),
  h('button', { onclick: () => spoolDialog(app.data, s) }, 'Edit'), h('button', { onclick: () => dialog.close() }, 'Close'));
}
function tapSlot(x) {
  const r = recent('spool'), s = r && spoolOf(r.id); if (s) return put(s, x);
  last = { what: 'slot', key: x.key, at: Date.now() };
  const now = app.data.spools.find(y => y.printer_id === x.p.id && y.slot === x.s.id), where = select('spool', [['', 'Choose a spool'], ...app.data.spools.filter(y => y !== now).map(y => [y.id, `${y.name} (${Math.round(y.remaining)} g)`])], '', { 'aria-label': 'Spool', onchange: e => { const y = spoolOf(+e.target.value); if (y) put(y, x); } });
  show(x.name, h('div', { class: 'stack' }, h('p', null, now ? `${now.name} is here, with ${Math.round(now.remaining)} g left.` : 'No spool of your list is here.'), h('p', null, h('b', null, 'Putting another one in? '), canNfc() ? "Tap that spool's sticker, or choose it here." : 'Choose it here.'), where), h('button', { onclick: () => dialog.close() }, 'Close'));
}

/** A box scanned before: only how many and where. */
function addKnown(code, f) {
  open(`Add ${f.name}`, [h('p', { class: 'row' }, h('span', { class: 'dot big3', color: f.color }), h('span', null, [f.brand, f.material, f.total >= 1000 ? `${f.total / 1000} kg` : `${f.total} g`].filter(Boolean).join(', '))),
    h('div', { class: 'pair' }, field('How many', h('input', { name: 'count', type: 'number', min: '1', max: '20', value: '1', required: true, inputmode: 'numeric' })), field('Shelf or box', h('input', { name: 'place', maxlength: '40', placeholder: 'Optional', autocomplete: 'off' }))),
    field('The first one goes in', select('where', [['', 'No printer, it goes on the shelf'], ...slots().map(x => [x.key, `${x.name}${x.s.type ? ` (${x.s.type})` : ''}`])], ''))],
  'Add', async d => {
    const [printerId, slot] = d.get('where') ? d.get('where').split(':').map(Number) : [], count = +d.get('count');
    await api('POST', '/api/spools', { ...f, remaining: f.total, place: d.get('place'), printerId, slot, count }); toast(count > 1 ? `${count} spools added` : `${f.name} added`);
  }, h('button', { type: 'button', onclick: () => newBarcode(code) }, 'Not this one?'));
}
const barcodeIs = (code, s) => save({ code, what: 'filament', filament: { name: s.name, brand: s.brand, material: s.material, color: s.color, total: s.total, empty: s.empty, nozzle: s.nozzle, bed: s.bed, price: s.price } });
function newBarcode(code) {
  const kinds = [...new Map(app.data.spools.map(s => [JSON.stringify([s.name, s.brand, s.color]), s])).values()];
  show('A new barcode', h('div', { class: 'stack' }, h('p', null, `Print Bench hasn't seen ${code} before. Say once which filament it is, and from then on scanning it adds the right one.`),
    h('button', { class: 'line', onclick: () => spoolDialog(app.data, null, null, { done: s => barcodeIs(code, s) }) }, h('span', { class: 'row' }, icon('plus'), 'Pick it from the brand list')),
    kinds.length > 0 && field('Or it is the same as', select('same', [['', 'One of your spools'], ...kinds.map(s => [s.id, s.name])], '', { onchange: e => { const s = spoolOf(+e.target.value); if (s) now_(async () => { const { code: c } = await barcodeIs(code, s); addKnown(c, s); }); } }))),
  h('button', { onclick: () => dialog.close() }, 'Cancel'));
}
function newSticker(code) {
  const spool = select('spool', [['', 'Choose a spool'], ...app.data.spools.map(s => [s.id, `#${s.id} ${s.name}`])], ''), slot = select('slot', [['', 'Choose a slot'], ...slots().map(x => [x.key, x.name])], '');
  spool.addEventListener('change', () => { slot.value = ''; }); slot.addEventListener('change', () => { spool.value = ''; });
  open('A new sticker', [h('p', { class: 'dim' }, 'What is it stuck on? You say this once for each sticker.'), field('A spool', spool), field('Or a slot of a printer', slot, 'For the U1, one next to each tool. For an AMS, one for each slot.')], 'Save', async () => {
    if (!spool.value && !slot.value) throw new Error('Choose the spool or the slot it is on.');
    const [printer, s] = slot.value.split(':').map(Number);
    await save(spool.value ? { code, what: 'spool', spool: +spool.value } : { code, what: 'slot', printer, slot: s }); toast('Saved. Tap it again any time.');
  });
}
/** The next sticker tapped belongs to this spool. */
export function stickerFor(s) {
  if (!canNfc()) return show('NFC stickers', h('p', null, native === 'android' ? 'NFC is off on this phone, or it has none. Turn it on in Android\'s settings, then try again.' : 'Reading stickers works in the Print Bench app for Android, and in Chrome on Android when Print Bench has an https address. iPhones don\'t let a page read them: print a label with a code instead.'), h('button', { class: 'primary', onclick: () => dialog.close() }, 'OK'));
  wanted = { is: { what: 'spool', spool: s.id }, done: `From now on, tapping this sticker finds ${s.name}` };
  show(`A sticker for ${s.name}`, h('p', null, 'Hold the back of your phone against the sticker. Any NFC sticker works, such as NTAG213.'), h('button', { onclick: () => dialog.close() }, 'Cancel'));
  dialog.addEventListener('close', () => { wanted = null; scanReady(); }, { once: true });
  Promise.resolve(listen()).catch(e => toast(`NFC could not be started: ${e.message}`));
}

/** What every saved code stands for, and taking one off. */
function codesDialog() {
  const list = app.data.codes, name = c => (c.what === 'filament' ? c.filament.name : c.what === 'spool' ? spoolOf(c.spool)?.name || 'A spool that is gone' : slotOf(c)?.name || `${app.data.printers.find(p => p.id === c.printer)?.name || 'A printer'}, slot ${c.slot}`);
  show('Saved codes', list.length ? h('ul', { class: 'queue' }, list.map(c => h('li', { class: 'row between' }, h('div', { class: 'grow clip' }, h('p', { class: 'clip' }, name(c)), h('p', { class: 'dim small num' }, `${{ filament: 'Barcode', spool: 'Sticker on a spool', slot: 'Sticker on a printer' }[c.what]}, ${c.code}`)),
    h('button', { class: 'danger', 'aria-label': `Forget ${name(c)}`, onclick: act(async () => { await save({ code: c.code, forget: true }); dialog.close(); toast('Forgotten'); }) }, 'Forget')))) : h('p', { class: 'dim' }, 'None yet.'), h('button', { onclick: () => dialog.close() }, 'Close'));
}

// ---- the scan dialog
export function scanDialog() {
  const said = h('p', { class: 'note', role: 'status', hidden: true }), tellUser = t => { said.textContent = t; said.hidden = !t; };
  const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    tellUser('Reading the photo…');
    try { const pic = await createImageBitmap(f), code = readImage(pic, pic.width, pic.height) || await detect(pic); pic.close(); if (code) take(code); else tellUser('No barcode found. Get the whole code in the picture, sharp and straight, or type its number below.'); } catch { tellUser('That picture could not be opened.'); }
  } });
  const number = h('input', { name: 'code', inputmode: 'numeric', autocomplete: 'off', maxlength: '64', placeholder: '6975337031234', 'aria-label': 'The number under the barcode' });
  const video = h('video', { playsinline: true, muted: true, class: 'scanview', hidden: true }), live = !native && window.isSecureContext && navigator.mediaDevices?.getUserMedia;
  let stream = null;
  const stop = () => { for (const t of stream?.getTracks() || []) t.stop(); stream = null; };
  const watch = act(async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } }); } catch { return tellUser('The camera could not be used. Take a photo or type the number.'); }
    if (!video.isConnected) return stop();
    video.srcObject = stream; video.hidden = false; await video.play();
    while (stream) {
      if (video.videoWidth) { const code = readImage(video, video.videoWidth, video.videoHeight, [1200]) || await detect(video); if (code && stream) { stop(); return take(code); } }
      await new Promise(r => setTimeout(r, 120));
    }
  });
  open('Scan', [h('p', { class: 'dim' }, "Scan the barcode on a filament box to add it. The first time, you say which filament it is."),
    video, h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'primary with', onclick: () => file.click() }, icon('cameras'), 'Photograph the barcode'), live && h('button', { type: 'button', onclick: watch }, 'Use the camera live')), file, said,
    field('Or the number under it', number, 'A USB or Bluetooth scanner types it here by itself.'),
    h('p', { class: 'dim small' }, canNfc() ? 'NFC stickers: tap one on a spool, then one on a printer, and Print Bench knows what is loaded. A new sticker asks what it is on.' : 'NFC stickers on spools and printers work with the Print Bench app for Android.'),
    !native && webNfc() && h('div', null, h('button', { type: 'button', onclick: act(async () => { await listen(); tellUser('Hold the phone against a sticker.'); }) }, 'Read an NFC sticker'))],
  'Look it up', () => { const c = number.value; if (clean(c).length < 4) throw new Error('Type the number under the barcode.'); setTimeout(() => take(c), 0); },
  app.data.codes.length > 0 && h('button', { type: 'button', onclick: codesDialog }, `Saved codes (${app.data.codes.length})`));
  dialog.addEventListener('close', () => { stop(); scanReady(); }, { once: true });
  if (native === 'android') listen();
  number.focus();
}
/** The browser's own reader, where there is one. It also knows QR codes, such as those on Print Bench's labels. */
let reader;
async function detect(from) {
  if (!('BarcodeDetector' in window)) return '';
  try { reader ??= new window.BarcodeDetector(); return (await reader.detect(from))[0]?.rawValue || ''; } catch { return ''; }
}
