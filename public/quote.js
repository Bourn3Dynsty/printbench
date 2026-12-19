// Quotes for customers, from what a project costs. The sheet can be printed, saved as a file or copied as text.
import { h, api, act, open, show, ask, field, dialog, toast } from './ui.js';
import { app, icon, iconButton } from './common.js';
import { runs } from './asks.js';
import { native, saveBlob } from './native.js';
import { sums, lineSum, share } from './sums.js';

const day = t => new Date(t).toLocaleDateString([], { dateStyle: 'long' }), pay = (q, v) => `${q.currency}${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATE = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', declined: 'Declined' };
const late = q => q.until && q.until < Date.now() && q.state !== 'accepted';

/** The first version: the asking price shared out over the parts by what each costs. parts: [{ name, need, cost }]. */
export function firstLines(price, parts) {
  if (!parts.length) return [{ text: '3D printing', count: 1, each: Math.round(price * 100) / 100 }];
  return share(price, parts.map(p => p.cost)).map((v, i) => ({ text: parts[i].name, count: parts[i].need, each: Math.round(v / parts[i].need * 100) / 100 }));
}

async function quoteDialog(pr, price, parts) {
  let us; try { us = await api('GET', '/api/business'); } catch (e) { return toast(e.message); }
  const old = pr.quote, lines = h('div', { class: 'quotelines' }), total = h('p', { class: 'num quotetotal', role: 'status' }), cur = app.data.prefs.currency;
  const input = (name, props) => h('input', { name, autocomplete: 'off', ...props }), val = (el, k) => el.querySelector(`[data-k=${k}]`).value;
  const row = l => { const el = h('div', { class: 'quoteline' }, h('input', { 'data-k': 'text', 'aria-label': 'What', maxlength: '160', required: true, value: l.text, placeholder: 'Bracket, black PETG' }), h('input', { 'data-k': 'count', 'aria-label': 'How many', type: 'number', min: '0.01', max: '100000', step: 'any', required: true, value: String(l.count), oninput: () => add() }), h('input', { 'data-k': 'each', 'aria-label': `Price each (${cur})`, type: 'number', min: '0', step: '0.01', required: true, inputmode: 'decimal', value: l.each === '' ? '' : l.each.toFixed(2), oninput: () => add() }), iconButton('trash', 'Remove this line', () => { if (lines.children.length > 1) { el.remove(); add(); } }, { small: true, type: 'button' })); return el; };
  const read = () => [...lines.children].map(el => ({ text: val(el, 'text'), count: +val(el, 'count'), each: +val(el, 'each') }));
  lines.append(...(old?.lines || firstLines(price, parts)).map(row));
  const off = input('off', { type: 'number', min: '0', max: '100', step: 'any', inputmode: 'decimal', value: old?.off ? String(old.off) : '', placeholder: '0', oninput: () => add() }), tax = input('tax', { type: 'number', min: '0', max: '100', step: 'any', inputmode: 'decimal', value: String((old ? old.tax : us.tax) || ''), placeholder: '0', oninput: () => add() });
  const add = () => { const s = sums({ lines: read(), off: +off.value, tax: +tax.value }); total.textContent = `Total ${cur}${s.total.toFixed(2)}${price > 0 ? `. Your price for this project works out at ${cur}${price.toFixed(2)} before tax.` : ''}`; };
  open(old ? `Quote ${old.no}` : `Quote for ${pr.name}`, [
    field('For', h('textarea', { name: 'to', rows: '2', maxlength: '300', placeholder: 'Name and address of your customer' }, old ? old.to : pr.customer)),
    h('div', { class: 'quoteline head small dim' }, h('span', null, 'What'), h('span', null, 'How many'), h('span', null, `Each (${cur})`), h('span')), lines, h('div', null, h('button', { type: 'button', onclick: () => { lines.append(row({ text: '', count: 1, each: '' })); add(); } }, 'Add a line')),
    h('div', { class: 'pair' }, field('Discount (%)', off), field('Tax (%)', tax, 'Added on top.')), total,
    h('div', { class: 'pair' }, field('Valid for (days)', input('days', { type: 'number', min: '1', max: '365', required: true, value: String(us.days) })), field('What you call the tax', input('taxName', { maxlength: '20', value: us.taxName }))),
    field('Note', h('textarea', { name: 'note', rows: '2', maxlength: '1000', placeholder: 'Color, finish, when it is ready' }, old?.note || '')),
    h('details', { open: !us.name }, h('summary', null, 'Your details'), h('p', { class: 'dim small' }, 'At the top of every quote. Kept for the next one.'), field('Name', input('usName', { maxlength: '80', value: us.name })), field('Address', h('textarea', { name: 'usAddress', rows: '2', maxlength: '300' }, us.address)), field('Email or phone', input('usContact', { maxlength: '160', value: us.contact })), field('Terms', h('textarea', { name: 'usTerms', rows: '2', maxlength: '600', placeholder: 'Half in advance. Ready within two weeks.' }, us.terms)))],
  'Save and look at it', async d => {
    await api('POST', `/api/projects/${pr.id}/quote`, { to: d.get('to'), note: d.get('note'), off: +off.value, tax: +tax.value, until: Date.now() + (+d.get('days') || 14) * 864e5, lines: read(), from: { name: d.get('usName'), address: d.get('usAddress'), contact: d.get('usContact'), terms: d.get('usTerms'), taxName: d.get('taxName'), days: +d.get('days') } });
    const was = old?.changed; let n = 0; // the project with its new quote arrives a moment later
    const wait = setInterval(() => { const q = app.data.projects.find(p => p.id === pr.id)?.quote; if (++n > 40) clearInterval(wait); else if (q && q.changed !== was && !dialog.open) { clearInterval(wait); lookAt(pr.id); } }, 100);
  }, old && h('button', { type: 'button', class: 'danger', onclick: () => ask(`Delete quote ${old.no}?`, 'The project stays.', 'Delete quote', () => api('DELETE', `/api/projects/${pr.id}/quote`)) }, 'Delete'));
  add();
}

const CSS = '.quotesheet{background:#fff;color:#15191d;font:14px/1.5 system-ui,sans-serif;padding:32px;max-width:760px;box-sizing:border-box}.quotesheet h1{font-size:26px;margin:0 0 2px;color:#15191d}.quotesheet p{margin:0}.quotesheet .top{display:flex;justify-content:space-between;gap:24px;margin-bottom:26px}.quotesheet .top>div:last-child{text-align:right}.quotesheet .pre{white-space:pre-wrap}.quotesheet .soft{color:#5b6570}.quotesheet table{width:100%;border-collapse:collapse;margin:22px 0 8px}.quotesheet thead,.quotesheet tr{background:none}.quotesheet th{background:none;color:#15191d;font-size:14px;text-transform:none;text-align:left;font-weight:600;border-bottom:2px solid #15191d;padding:6px 8px 6px 0}.quotesheet td,.quotesheet th{white-space:normal;overflow-wrap:anywhere}.quotesheet td{border-bottom:1px solid #dde2e7;padding:8px 8px 8px 0;vertical-align:top}.quotesheet .r{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;padding-right:0;padding-left:10px}.quotesheet tfoot td{border:0;padding-top:4px;padding-bottom:4px}.quotesheet tfoot tr:last-child td{font-weight:700;font-size:17px;border-top:2px solid #15191d;padding-top:8px}.quotesheet .end{margin-top:20px}@media(max-width:520px){.quotesheet{padding:18px}}@media print{.quotesheet{padding:0;max-width:none}}';
/** The sheet itself, without anything of the page around it, so it looks the same on paper and in a file. */
export function sheet(q, us) {
  const s = sums(q), line = (a, b) => h('tr', null, h('td', { colspan: '3', class: 'r' }, a), h('td', { class: 'r' }, b));
  return h('div', { class: 'quotesheet' }, h('style', null, CSS), h('div', { class: 'top' }, h('div', null, h('h1', null, 'Quote'), h('p', null, `No. ${q.no}`), h('p', null, day(q.made)), q.until > 0 && h('p', { class: 'soft' }, `Valid until ${day(q.until)}`)), h('div', null, us.name && h('p', null, h('b', null, us.name)), us.address && h('p', { class: 'pre' }, us.address), us.contact && h('p', null, us.contact))),
    q.to && h('div', null, h('p', { class: 'soft' }, 'For'), h('p', { class: 'pre' }, q.to)),
    h('table', null, h('thead', null, h('tr', null, h('th', null, 'What'), h('th', { class: 'r' }, 'Quantity'), h('th', { class: 'r' }, 'Each'), h('th', { class: 'r' }, 'Amount'))), h('tbody', null, q.lines.map(l => h('tr', null, h('td', null, l.text), h('td', { class: 'r' }, String(l.count)), h('td', { class: 'r' }, pay(q, l.each)), h('td', { class: 'r' }, pay(q, lineSum(l)))))),
      h('tfoot', null, (q.off > 0 || q.tax > 0) && line('Subtotal', pay(q, s.net)), q.off > 0 && line(`Discount ${q.off}%`, `−${pay(q, s.off)}`), q.tax > 0 && line(`${us.taxName || 'Tax'} ${q.tax}%`, pay(q, s.tax)), line('Total', pay(q, s.total)))),
    q.note && h('p', { class: 'pre end' }, q.note), us.terms && h('p', { class: 'pre soft end' }, us.terms));
}
export function asText(q, us) {
  const s = sums(q);
  return [`Quote ${q.no}${us.name ? ` from ${us.name}` : ''}, ${day(q.made)}`, '', ...q.lines.map(l => `${l.count} × ${l.text}: ${pay(q, lineSum(l))}`), '', q.off > 0 && `Discount ${q.off}%: −${pay(q, s.off)}`, q.tax > 0 && `${us.taxName || 'Tax'} ${q.tax}%: ${pay(q, s.tax)}`, `Total: ${pay(q, s.total)}`, q.until > 0 && `Valid until ${day(q.until)}`, q.note && `\n${q.note}`, us.terms && `\n${us.terms}`, us.contact && `\n${us.contact}`].filter(x => x !== false && x !== undefined && x !== null).filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n').trim();
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch { const t = h('textarea', { style: 'position:fixed;opacity:0' }, text); dialog.append(t); t.select(); document.execCommand('copy'); t.remove(); } // without https
  toast('Copied. Paste it in a message or an email.');
}
async function lookAt(id) {
  const pr = app.data.projects.find(p => p.id === id), q = pr?.quote; if (!q) return;
  let us; try { us = await api('GET', '/api/business'); } catch (e) { return toast(e.message); }
  const page = sheet(q, us), file = () => saveBlob(new Blob([`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Quote ${q.no}</title><style>body{margin:0;background:#fff}</style></head><body>${page.outerHTML}</body></html>`], { type: 'text/html' }), `Quote ${q.no}.html`);
  show(`Quote ${q.no}`, h('div', { class: 'stack' }, h('div', { class: 'sheetwrap2' }, page), h('p', { class: 'dim small' }, native === 'android' ? 'Saved as a file, it opens in any browser, where you can print it or make a PDF.' : 'To get a PDF, choose Print and then "Save as PDF" as the printer.')),
    h('button', { onclick: () => dialog.close() }, 'Close'), h('button', { onclick: () => copy(asText(q, us)) }, 'Copy as text'), h('button', { onclick: file }, 'Save as a file'), native !== 'android' && h('button', { class: 'primary', onclick: () => print() }, 'Print'));
}

/** On a project's page. price is what Print Bench works out to ask, 0 when no prices are set. */
export function quotePanel(pr, price, parts) {
  const q = pr.quote, mark = state => act(() => api('POST', `/api/projects/${pr.id}/quote`, { mark: state }));
  if (!q && !runs()) return null;
  return h('section', { class: 'panel', 'aria-label': 'Quote' }, h('div', { class: 'row between' }, h('h2', null, 'Quote'), q && h('span', { class: `pill${late(q) ? ' warn' : ''}` }, late(q) ? 'No longer valid' : STATE[q.state])),
    q ? [h('dl', { class: 'facts' }, ...[['Number', q.no], ['Total', pay(q, sums(q).total)], ['Valid until', q.until ? day(q.until) : 'No end']].map(([a, b]) => h('div', null, h('dt', null, a), h('dd', { class: 'num' }, b)))),
      h('div', { class: 'row wrap' }, h('button', { class: 'primary', onclick: () => lookAt(pr.id) }, 'Open'), runs() && h('button', { onclick: () => quoteDialog(pr, price, parts) }, 'Change'), runs() && q.state === 'draft' && h('button', { onclick: mark('sent') }, 'Mark as sent'), runs() && q.state === 'sent' && [h('button', { onclick: mark('accepted') }, 'Accepted'), h('button', { onclick: mark('declined') }, 'Declined')], runs() && ['accepted', 'declined'].includes(q.state) && h('button', { onclick: mark('sent') }, 'Back to sent'))]
      : [h('p', { class: 'dim' }, 'A sheet for your customer with what they get and what it costs. It starts with the price worked out here, and you can change every line.'), h('div', null, h('button', { onclick: () => quoteDialog(pr, price, parts) }, 'Make a quote'))]);
}
