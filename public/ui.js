// Small building blocks shared by every screen.
export const $ = s => document.querySelector(s);
export const dialog = $('dialog');
export const hooks = { signedOut() {}, look: false }; // look: this person may only look, so buttons that change something are switched off
const LOOK = 'You can look, but not change this.';

/** Builds an element. Text is always inserted as text, never as HTML. */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) { el.addEventListener(k.slice(2), v); if (hooks.look && v.acts) { el.disabled = true; el.title = LOOK; } }
    else if (k === 'color') el.style.setProperty('--c', v);
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}

export async function api(method, url, body) {
  const raw = body instanceof Blob;
  const send = () => fetch(url, { method, headers: { 'X-Print-Bench': '1' }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  let r;
  // Only reading is tried again after a dropped connection: anything else might be done twice.
  try { r = await send().catch(e => { if (method !== 'GET') throw e; return new Promise(d => setTimeout(d, 600)).then(send); }); }
  catch { throw new Error("Can't reach Print Bench."); }
  const out = await r.json().catch(() => ({}));
  if (out.signIn) hooks.signedOut();
  if (!r.ok) throw Object.assign(new Error(out.error || 'Something went wrong.'), { confirm: out.confirm, link: out.link, command: out.command, second: out.second });
  return out;
}

let toastTimer;
export function toast(text) {
  const t = $('#toast');
  t.textContent = text; t.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 5000);
}
/** A click handler that disables its button while working and shows any error. */
export const act = (fn, anyone) => Object.assign(async e => {
  const b = e.currentTarget;
  b.disabled = true;
  try { await fn(); } catch (err) { toast(err.message); } finally { b.disabled = false; }
}, { acts: !anyone });

export function open(title, kids, submitLabel, onSubmit, extra) {
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const submit = h('button', { class: 'primary' }, submitLabel);
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    submit.disabled = true; error.hidden = true;
    try { await onSubmit(new FormData(form)); dialog.close(); }
    catch (err) { error.textContent = err.message; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); }
    finally { submit.disabled = false; }
  } }, h('h2', null, title), kids, error,
  h('div', { class: 'row end' }, extra, h('span', { class: 'grow' }), h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), submit));
  if (hooks.look) { submit.disabled = true; submit.title = LOOK; }
  dialog.className = '';
  dialog.replaceChildren(form);
  if (!dialog.open) dialog.showModal();
  return { form, submit };
}
/** A dialog that only shows something, with its own buttons. */
export function show(title, kids, ...buttons) {
  dialog.className = '';
  dialog.replaceChildren(h('div', { class: 'sheet' }, h('h2', null, title), kids, h('div', { class: 'row end' }, buttons)));
  if (!dialog.open) dialog.showModal();
}
// Also stops any camera inside. The event arrives late, when another dialog may already be open.
dialog.addEventListener('close', () => { if (!dialog.open) dialog.replaceChildren(); });

export const ask = (title, body, label, fn) => open(title, h('p', null, body), label, fn);
export const field = (label, input, hint) => h('label', { class: 'field' }, label, input, hint && h('small', null, hint));
export const select = (name, options, value, props) => {
  const s = h('select', { name, ...props }, options.map(([v, t]) => h('option', { value: String(v) }, t)));
  if (value !== undefined && value !== null) s.value = String(value);
  return s;
};
