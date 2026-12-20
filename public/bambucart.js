// Puts a whole list into the cart at Bambu Lab's store. Their cart only takes things from their own pages, so this runs there: you keep it
// as a bookmark button and press it on the page Print Bench opened. It calls the store's own "add to cart", so it never sees your sign-in,
// and it never checks out.

/** What the bookmark does. It is turned into text, so it can only use what is inside it. The list is in the page's address, after #printbench=. */
export async function fill() {
  const say = (title, rows = [], done = false) => {
    let box = document.getElementById('print-bench-cart');
    if (!box) { box = document.createElement('div'); box.id = 'print-bench-cart'; document.body.append(box); }
    box.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;width:min(360px,calc(100vw - 32px));max-height:80vh;overflow:auto;box-sizing:border-box;padding:16px;border-radius:12px;background:#fff;color:#111;font:15px/1.45 system-ui,sans-serif;box-shadow:0 8px 40px #0006';
    box.setAttribute('role', 'status');
    const put = (tag, text, css = '') => { const e = document.createElement(tag); e.textContent = text; e.style.cssText = css; box.append(e); return e; };
    box.replaceChildren();
    put('b', `Print Bench: ${title}`);
    for (const [text, href] of rows) { const p = put('p', text, 'margin:8px 0 0'); if (href) { const a = document.createElement('a'); a.href = href; a.textContent = ' Open its page'; a.style.cssText = 'text-decoration:underline'; p.append(a); } }
    if (done) {
      const css = 'margin:12px 8px 0 0;padding:8px 14px;border-radius:8px;border:1px solid #111;font:inherit;cursor:pointer;';
      if (done === 'cart') put('button', 'Show the cart', `${css}background:#111;color:#fff`).onclick = () => location.assign('/cart');
      put('button', 'Close', `${css}background:#fff;color:#111`).onclick = () => box.remove();
    }
  };
  if (!/^[a-z]{2,6}\.store\.bambulab\.com$/.test(location.hostname)) return alert("This button works on Bambu Lab's store. In Print Bench, open Shop, press Order everything, then Send to the Bambu Lab cart.");
  if (window.printBenchBusy) return;
  const list = new Map();
  for (const part of (/^#printbench=(.+)$/.exec(location.hash)?.[1] || '').split(',').slice(0, 100)) {
    const m = /^([\w-]{1,120})\.(\d{0,30})\.(\d{1,2})$/.exec(part), k = m && `${m[1]}.${m[2]}`;
    if (m && +m[3]) list.set(k, { handle: m[1], sku: m[2], count: Math.min(99, (list.get(k)?.count || 0) + +m[3]) });
  }
  if (!list.size) return say('no list on this page', [['In Print Bench, press Send to the Bambu Lab cart, then press this button on the page that opens.']], true);
  window.printBenchBusy = true;
  try {
    say('reading the list…');
    // The store's own function for adding to the cart. Its page can still be loading.
    let add;
    for (let i = 0; i < 40 && !add; i++) {
      try {
        let need; window.webpackChunk_N_E.push([[Symbol('print-bench')], {}, r => { need = r; }]);
        const mark = '/mall-order/v1/cart/add"', id = Object.keys(need.m).find(k => String(need.m[k]).includes(mark));
        add = Object.values(need(id)).find(f => typeof f === 'function' && String(f).includes(mark));
      } catch { /* not there yet */ }
      if (!add) await new Promise(r => setTimeout(r, 250));
    }
    if (!add) return say("this can't reach the cart", [['Bambu Lab may have changed its store. In Print Bench, use One page at a time.']], true);

    const pages = new Map(), ready = [], left = [];
    await Promise.all([...new Set([...list.values()].map(x => x.handle))].map(async handle => {
      try {
        const r = await fetch(`/products/${handle}`), j = JSON.parse(/<script[^>]*id="product-jsonld"[^>]*>([\s\S]*?)<\/script>/.exec(await r.text())[1]);
        pages.set(handle, { name: String(j.name), id: String(j.productGroupID || ''), kinds: Array.isArray(j.hasVariant) ? j.hasVariant : [] });
      } catch { /* said below */ }
    }));
    for (const x of list.values()) {
      const p = pages.get(x.handle), v = p && (x.sku ? p.kinds.find(k => String(k.sku) === x.sku) : p.kinds.length === 1 && p.kinds[0]);
      const name = v ? String(v.name) : p?.name || x.handle, page = `/products/${x.handle}${x.sku ? `?id=${x.sku}` : ''}`;
      if (!p || !p.id) left.push([`${name}: its page could not be read.`, page]);
      else if (!v) left.push([x.sku ? `${name}: that color or size is not sold here now.` : `${name}: choose which one on its page (${x.count}×).`, page]);
      // The store says yes to things that are sold out, and then leaves them out.
      else if (!/InStock/.test(v.offers?.availability)) left.push([`${name}: out of stock.`, page]);
      else ready.push({ text: `✓ ${x.count}× ${name}`, name, page, item: { quantity: x.count, productSkuId: String(v.sku), productId: p.id, subItems: [] } });
    }
    const took = [], send = async some => (await add(some.map(x => x.item), [], 0, { silent: true }))?.status === 0;
    if (ready.length) {
      say('adding to your cart…');
      // Once this starts the list is off the address, so pressing again can't add it twice.
      history.replaceState(history.state, '', location.pathname);
      try {
        if (await send(ready)) took.push(...ready);
        // One it doesn't take stops them all, with nothing added. Then one by one.
        else for (const x of ready) { if (ready.length > 1 && await send([x])) took.push(x); else left.push([`${x.name}: the store did not take it.`, x.page]); }
      } catch {
        return say('the store stopped answering', [['Look in the cart for what is already there before you send the list again.'], ...took.map(x => [x.text])], 'cart');
      }
    }
    const n = took.reduce((a, x) => a + x.item.quantity, 0);
    say(n ? `${n} in your cart` : 'nothing added', [...took.map(x => [x.text]), ...left.map(([t, p]) => [`✗ ${t}`, p])], 'cart');
  } finally { window.printBenchBusy = false; }
}
/** The bookmark itself. */
export const bookmark = () => `javascript:${encodeURIComponent(`void(${fill})()`)}`;
