// Your Bambu Lab account, for printing MakerWorld print profiles straight from Print Bench, as Bambu Handy does.
import { h, api, act, open, field, show, dialog, toast } from './ui.js';
import { app, icon, isFree } from './common.js';
import { printSheet, printNow, sliceDialog } from './slicer.js';
import { queueDialog } from './jobs.js';

export const bambuAccount = () => api('GET', '/api/bambu');

const later = fn => setTimeout(fn); // once the dialog before has closed

/** Signing in, one step at a time: password, then a code by e-mail or from an authenticator app if Bambu Lab asks. */
export function signInDialog(done = () => {}) {
  const finish = () => { toast('Signed in to Bambu Lab.'); done(); };
  let account = '';
  const codeStep = () => open('Code from Bambu Lab', [h('p', null, `Bambu Lab e-mailed a code to ${account}.`), field('Code', h('input', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '8' }))],
    'Sign in', async d => { await api('POST', '/api/bambu/signin', { account, code: d.get('code').trim() }); later(finish); });
  const tfaStep = key => open('Authenticator code', [h('p', null, 'Type the 6 numbers your authenticator app shows for Bambu Lab.'), field('Code', h('input', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6' }))],
    'Sign in', async d => { await api('POST', '/api/bambu/signin', { account, tfaKey: key, code: d.get('code').trim() }); later(finish); });
  const mail = h('input', { name: 'account', type: 'email', required: true, autocomplete: 'username' });
  const { form } = open('Sign in to Bambu Lab', [
    h('p', null, 'The same account as Bambu Handy and MakerWorld. Print Bench uses it only to fetch MakerWorld print profiles.'),
    field('E-mail', mail), field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password' }), 'Leave it empty to get a code by e-mail instead.'),
    h('p', { class: 'dim small' }, 'The password goes to Bambu Lab once and is not kept. Print Bench keeps only the sign-in Bambu Lab gives back, with your printers\' access codes.'),
  ], 'Sign in', async d => {
    account = d.get('account').trim();
    const r = d.get('password') ? await api('POST', '/api/bambu/signin', { account, password: d.get('password') }) : await api('POST', '/api/bambu/code', { account });
    if (r.done) return later(finish);
    later(() => (r.step === 'tfa' ? tfaStep(r.tfaKey) : codeStep()));
  });
  form.querySelector('[name=account]').focus();
}

/** The card in Settings. */
export async function accountCard(reload) {
  let a; try { a = await bambuAccount(); } catch { return null; }
  return h('section', { class: 'panel', 'aria-label': 'Bambu Lab account' }, h('h2', null, 'Bambu Lab account'),
    h('p', { class: 'dim' }, 'Sign in to print MakerWorld models from their print profiles, from this page or your phone, like in Bambu Handy. Your printers keep working without it.'),
    a.signedIn ? h('div', { class: 'row between' }, h('p', null, icon('check'), ` Signed in as ${a.account}`, h('span', { class: 'dim small' }, ` until ${new Date(a.until).toLocaleDateString()}`)),
      h('button', { onclick: act(async () => { await api('DELETE', '/api/bambu'); reload(); }) }, 'Sign out'))
      : h('div', { class: 'row between' }, h('p', { class: 'dim' }, a.expired ? 'Your sign-in has run out.' : 'Not signed in.'), h('button', { class: 'primary', onclick: () => signInDialog(reload) }, 'Sign in')));
}

/** Waits until a new file or model shows up in the data, since the page learns of it a moment after the answer. */
async function arrive(list, id) {
  for (let i = 0; i < 50; i++) { const x = app.data[list].find(y => y.id === id); if (x) return x; await new Promise(r => setTimeout(r, 100)); }
  return null;
}

/** Fetches one MakerWorld print profile and goes on to print it: straight away if it is sliced, else through the slicer.
 *  then 'queue' adds it to the queue instead, slicing it first if it needs that. */
export async function printProfile(x, title, then = 'print') {
  show(`Getting ${title}`, h('div', { class: 'stack' }, h('p', { role: 'status' }, h('progress', { 'aria-label': 'Downloading' })), h('p', { class: 'dim' }, `Fetching "${x.title || 'the print profile'}" from MakerWorld. It is saved under Files, in the folder MakerWorld.`)), h('button', { onclick: () => dialog.close() }, 'Close'));
  let r;
  try { r = await api('POST', '/api/makerworld/get', { instance: x.id, profile: x.profileId || 0, model: x.model || '', design: x.design || 0, title, profileTitle: x.title || '' }); } catch (e) {
    if (/sign in/i.test(e.message) && app.me.admin) { dialog.close(); return signInDialog(() => printProfile(x, title, then)); }
    return show('That did not work', h('p', { class: 'note' }, e.message), h('button', { onclick: () => dialog.close() }, 'Close'));
  }
  dialog.close();
  return printArrived(r, then);
}
/** A sliced file for one printer: the print sheet when it is free, its queue when it is busy. */
function printOn(f, p) {
  const { models } = app.data, fits = f.name.toLowerCase().endsWith(models[p.model].ext) && (!f.meta.printerModel || f.meta.printerModel === models[p.model].name);
  if (!fits) return toast(`${f.name} was added to Files, but it was sliced for ${f.meta.printerModel || 'another kind of printer'}, not for ${p.name}.`);
  return isFree(p.status) && f.meta.plates.length === 1 ? printNow(f, f.meta.plates[0].index, p) : queueDialog(f, { printer_id: p.id });
}
/** After a file was added: a sliced one opens the print sheet, a model the slicer, as soon as the page knows of it. */
export async function printArrived(r, then = 'print', printer = null) {
  if (r.shape) { const s = await arrive('shapes', r.id); return s ? sliceDialog(s, printer?.id, then) : app.go('files'); }
  const f = await arrive('files', r.id);
  return !f ? app.go('files') : then === 'queue' ? queueDialog(f) : printer ? printOn(f, printer) : printSheet(f);
}
