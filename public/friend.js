// The page a friend opens from their link: ask for a print, and see how their prints are doing.
// It stands on its own: no sign-in, and it only talks to /fapi/<their link>.
const token = location.pathname.split('/')[2] || '', base = `/fapi/${token}`, root = document.getElementById('friend'), dialog = document.querySelector('dialog');
let data = null, drawn = '';

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'class') el.className = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(9)) if (k !== false && k !== null && k !== undefined && k !== '') el.append(k instanceof Node ? k : String(k));
  return el;
}
async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'x-print-bench': '1', ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Try again.');
  return j;
}
const time = s => { if (!s) return ''; const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim(); };
const day = t => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
const plain = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const STATE = {
  waiting: ['waiting', () => 'Waiting for an answer'],
  declined: ['declined', x => `Not this time${x.answer ? `: ${x.answer}` : ''}`],
  queued: ['queued', x => (x.ahead ? `In the queue, ${plain(x.ahead, 'print', 'prints')} before it` : 'Next in the queue')],
  next: ['queued', () => 'On a printer, starting soon'],
  printing: ['printing', x => `Printing, ${x.progress}%${x.left ? `, about ${time(x.left)} left` : ''}`],
  done: ['done', x => `Done ${day(x.at)}`],
  failed: ['failed', () => 'This try did not work out'],
};

function mineList() {
  if (!data.mine.length) return h('p', { class: 'dim' }, 'Nothing yet. Choose something below.');
  return h('ul', { class: 'fmine' }, data.mine.map(x => {
    const [cls, say] = STATE[x.state], pic = x.photo ? `${base}/photo/${x.id}` : x.file ? `${base}/thumb/${x.file}/${x.plate || 1}` : null;
    return h('li', { class: 'fitem' },
      pic ? h('img', { src: pic, alt: '', loading: 'lazy', class: x.photo ? 'photo' : '' }) : h('span', { class: 'noimg', 'aria-hidden': 'true' }, '?'),
      h('div', { class: 'grow' },
        h('p', null, h('b', null, x.name), x.copies > 1 && h('span', { class: 'tag' }, `${x.copies}×`)),
        h('p', { class: `fstate ${cls}` }, say(x)),
        x.state === 'printing' && h('progress', { max: 100, value: x.progress, 'aria-label': 'Progress' }),
        x.link && h('p', { class: 'small clip' }, h('a', { href: x.link, target: '_blank', rel: 'noopener noreferrer' }, x.link)),
        x.note && h('p', { class: 'dim small' }, x.note)),
      ['waiting', 'declined'].includes(x.state) && h('button', { type: 'button', onclick: async () => { try { await call('DELETE', `/ask/${x.kind}/${x.id}`); await load(); } catch (e) { alert(e.message); } } }, x.state === 'waiting' ? 'Take back' : 'Remove'));
  }));
}

const fields = (extra = []) => [
  ...extra,
  h('div', { class: 'pair' },
    h('label', { class: 'field' }, h('span', null, 'How many'), h('input', { name: 'copies', type: 'number', min: '1', max: '10', value: '1', required: true })),
    h('label', { class: 'field' }, h('span', null, 'Needed by (optional)'), h('input', { name: 'due', type: 'date' }))),
  h('label', { class: 'field' }, h('span', null, 'Color you would like (optional)'), h('input', { name: 'color', maxlength: '40', placeholder: 'Any, or say which' })),
  h('label', { class: 'field' }, h('span', null, 'Anything else (optional)'), h('textarea', { name: 'note', maxlength: '200', rows: '2', placeholder: 'Size, what it is for…' })),
];
function askDialog(title, body, extra) {
  const err = h('p', { class: 'ferr', role: 'alert' });
  const form = h('form', { method: 'dialog', class: 'stack' }, h('h2', null, title), ...fields(extra), err,
    h('div', { class: 'row end' }, h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), h('button', { class: 'primary' }, 'Send request')));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = new FormData(form), due = d.get('due');
    try {
      await call('POST', '/ask', { ...body(d), copies: Number(d.get('copies')), color: d.get('color'), note: d.get('note'), due: due ? new Date(`${due}T18:00`).getTime() : null });
      dialog.close(); await load(); document.getElementById('mine')?.scrollIntoView({ behavior: 'smooth' });
    } catch (x) { err.textContent = x.message; }
  });
  dialog.replaceChildren(form); dialog.showModal();
}
function menuCard(f) {
  const p = f.plates[0] || {};
  return h('article', { class: 'card fmenu' },
    p.thumb ? h('img', { src: `${base}/thumb/${f.id}/${p.index}`, alt: '', loading: 'lazy' }) : h('span', { class: 'noimg big', 'aria-hidden': 'true' }, '?'),
    h('div', { class: 'stack' }, h('h3', null, f.name), h('p', { class: 'dim small' }, [p.seconds && `About ${time(p.seconds)} to print`, f.plates.length > 1 && `${f.plates.length} parts`].filter(Boolean).join(' · ')),
      p.colors?.length > 0 && h('p', { class: 'dots', 'aria-label': 'Colors it was made for' }, p.colors.map(c => h('span', { class: 'dot', style: `background:${/^#[0-9a-f]{6,8}$/i.test(c) ? c : '#888'}` }))),
      h('button', { class: 'primary', type: 'button', disabled: data.paused, onclick: () => askDialog(`Ask for ${f.name}`, d => ({ fileId: f.id, plate: Number(d.get('plate')) || p.index }),
        f.plates.length > 1 ? [h('label', { class: 'field' }, h('span', null, 'Which part'), h('select', { name: 'plate' }, f.plates.map(pl => h('option', { value: pl.index }, `Part ${pl.index}${pl.seconds ? `, ${time(pl.seconds)}` : ''}`))))] : []) }, 'Ask for this')));
}
function somethingElse() {
  return h('section', { class: 'panel stack' }, h('h2', null, 'Something else'),
    h('p', { class: 'dim' }, 'Found a model on MakerWorld, Printables, Thangs or another site? Send the link, or just describe what you need.'),
    h('button', { type: 'button', disabled: data.paused, onclick: () => askDialog('Ask for something else', d => ({ link: d.get('link'), text: d.get('text') }), [
      h('label', { class: 'field' }, h('span', null, 'Link to the model'), h('input', { name: 'link', type: 'url', maxlength: '400', placeholder: 'https://makerworld.com/…', inputmode: 'url' })),
      h('label', { class: 'field' }, h('span', null, 'What is it?'), h('input', { name: 'text', maxlength: '120', placeholder: 'A phone stand, a planter…' }))]) }, 'Send a link or an idea'));
}

function draw() {
  const key = JSON.stringify(data);
  if (key === drawn || dialog.open) return;
  drawn = key;
  root.replaceChildren(...[
    h('h1', null, `Hi ${data.name}`),
    h('p', { class: 'dim' }, 'Ask for a print here and follow it until it is done. Nothing is printed until it has been looked at.'),
    data.paused && h('p', { class: 'note' }, 'Requests are paused right now. Your prints below still update.'),
    h('section', { class: 'panel stack', id: 'mine' }, h('h2', null, 'Your prints'), mineList()),
    data.menu.length > 0 && h('section', { class: 'stack' }, h('h2', null, 'Print menu'), h('div', { class: 'grid fgrid' }, data.menu.map(menuCard))),
    somethingElse()].filter(Boolean));
}
async function load() {
  try { data = await call('GET', ''); draw(); } catch (e) { root.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'This link does not work'), h('p', { class: 'dim' }, e.message))); data = null; }
}
await load();
setInterval(() => { if (data && !document.hidden) load(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && data) load(); });
