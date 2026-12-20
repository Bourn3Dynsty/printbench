// Looks for a list from Print Bench in the store page's address (#printbench=...). Any website could make such a link, so a list is only
// added by itself when it carries the mark of a Print Bench you said yes to before. Otherwise it asks first.
(async () => {
  const text = /^#printbench=(.+)$/.exec(location.hash)?.[1];
  if (!text) return;
  const parts = text.split(','), mark = parts.map(p => /^from~([0-9a-f]{32})$/.exec(p)?.[1]).find(Boolean);
  const things = parts.reduce((n, p) => n + (Number(/^[\w-]{1,120}\.\d{0,30}\.(\d{1,2})$/.exec(p)?.[1]) || 0), 0);
  if (!things) return;
  if (document.readyState !== 'complete') await new Promise(r => addEventListener('load', r, { once: true }));
  const { known = [] } = await browser.storage.local.get('known'), fill = () => browser.runtime.sendMessage('fill');
  if (mark && known.includes(mark)) return fill();

  const box = document.createElement('div'), root = box.attachShadow({ mode: 'closed' }), put = (tag, words, css, on) => { const e = document.createElement(tag); e.textContent = words; e.style.cssText = css; if (on) e.addEventListener('click', x => { if (x.isTrusted) on(); }); panel.append(e); return e; };
  const panel = document.createElement('div'), button = 'margin:12px 8px 0 0;padding:8px 14px;border-radius:8px;border:1px solid #111;font:inherit;cursor:pointer;';
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Print Bench');
  panel.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:16px;border-radius:12px;background:#fff;color:#111;font:15px/1.45 system-ui,sans-serif;box-shadow:0 8px 40px #0006';
  put('b', `Print Bench: add ${things} ${things === 1 ? 'thing' : 'things'} to your cart?`, '');
  put('p', mark ? 'This is the first list from this Print Bench. If you just sent it, add it. The next ones then go in by themselves.' : 'A link opened this page with a list. Only add it if you sent it.', 'margin:8px 0 0');
  put('button', 'Add them', `${button}background:#111;color:#fff`, async () => {
    box.remove();
    if (mark) await browser.storage.local.set({ known: [mark, ...known].slice(0, 20) });
    fill();
  });
  put('button', 'No', `${button}background:#fff;color:#111`, () => { box.remove(); history.replaceState(history.state, '', location.pathname + location.search); });
  root.append(panel); document.body.append(box);
})();
