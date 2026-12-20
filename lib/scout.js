// Amazon and the big stores have no price list to read, and Amazon lets no AI open its pages. So Claude searches their listings, reads
// price trackers that follow Amazon, and looks in the makers' own shops for coupons, codes, bulk prices and bundles. One look is several
// short passes (what you want, everyday filament, TPU, engineering filament, coupons): each stays on its subject, and one that fails loses nothing else.
// Off until you give it an Anthropic API key (or ANTHROPIC_API_KEY is set). Each look costs a little; the page shows how much.
import { UserError } from './errors.js';
import { AMAZON, BIG, bigStore, readAmazon, money, materialOf, plainHex, makerOf } from './catalog.js';

const MODEL = 'claude-opus-5-5';
// List prices per million tokens and per search, to show roughly what a look cost.
const RATE = { input: 4, output: 20, search: 0.01 };
const KEY = /^sk-ant-[\w-]{20,300}$/;
/** Brands looked for first. */
export const BRANDS = ['Bambu Lab', 'Polymaker', 'MarsWork'];
/** Listings below this many stars, or with fewer ratings, are not kept: cheap filament with bad reviews is no deal. */
export const RATED = { stars: 4.0, count: 20 }, ASK = { stars: 4.3, count: 100 };

/** Sites that compare filament prices, Amazon's included, and may be read. */
const TRACKERS = ['filamenthound.com', 'spoolhound.com'];
/** The makers' own shops, for coupons and bulk prices. A deal's link has to lead to one of these, or to Amazon. */
const MAKERS = ['marswork3d.com', 'polymaker.com', 'bambulab.com', 'elegoo.com', 'sunlu.com', 'esun3d.com'];
const EVERY = [24, 12, 6, 3];
/** The passes of one look, with how many searches each may use. */
const LANES = [['want', 12], ['daily', 10], ['tpu', 8], ['tough', 10], ['promo', 8]];
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const REPORT = {
  name: 'report_offers',
  description: 'Hands back the listings you found. Call it once, at the end, with every listing whose price you saw and every store-wide deal.',
  strict: true,
  input_schema: {
    type: 'object', additionalProperties: false, required: ['offers', 'promos'],
    properties: { offers: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['target', 'title', 'brand', 'color', 'link', 'price', 'grams', 'in_stock', 'rating', 'ratings', 'before', 'coupon'],
      properties: {
        target: { type: 'integer', description: 'The number of the filament in the list that this listing matches.' },
        title: { type: 'string', description: 'The product title, shortened to its brand, line, material and color.' },
        brand: { type: 'string' },
        color: { type: 'string' },
        link: { type: 'string', description: 'The product page itself, like https://www.amazon.com/dp/B0XXXXXXXX or the page of that product at the other store' },
        price: { type: 'number', description: 'What one item costs without the currency sign, after a coupon anyone can clip or a code anyone can use. Not a Subscribe & Save or Prime-only price.' },
        grams: { type: 'integer', description: 'Filament weight of one item in grams; 1000 for a 1 kg spool. For a pack of several spools, the total.' },
        in_stock: { type: 'boolean' },
        rating: { type: 'number', description: 'The average customer rating in stars, out of 5, as shown in the store (like 4.5). 0 when you did not see it.' },
        ratings: { type: 'integer', description: 'How many customer ratings it has, as shown in the store. 0 when you did not see it.' },
        before: { type: 'number', description: 'The price before the coupon or discount. 0 when there is none.' },
        coupon: { type: 'string', description: 'How to get the price, like "Clip the 10% coupon" or "Code SAVE15". Empty when it is simply the price.' },
      },
    } },
    promos: { type: 'array', description: 'Deals for a whole shop or line: bulk prices, bundles, coupon codes and sales running right now.', items: {
      type: 'object', additionalProperties: false, required: ['store', 'title', 'detail', 'code', 'link', 'ends'],
      properties: { store: { type: 'string' }, title: { type: 'string', description: 'Short, like "4 rolls or more: 20% off".' }, detail: { type: 'string', description: 'What it counts for, in one sentence.' }, code: { type: 'string', description: 'The coupon code, or empty.' }, link: { type: 'string', description: 'The page of the deal in the shop itself.' }, ends: { type: 'string', description: 'The last day as YYYY-MM-DD, or empty.' } },
    } } },
  },
};

export class Scout {
  constructor({ db, now = Date.now, catalog, region = () => 'us', changed = () => {}, after = () => {}, env = process.env, sdk = () => import('@anthropic-ai/sdk') }) {
    Object.assign(this, { db, now, catalog, region, changed, after, env, sdk, busy: null });
  }
  conf() { return JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'ai'")?.value || '{}'); }
  keep(next) { this.db.run("INSERT INTO settings (key, value) VALUES ('ai', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...this.conf(), ...next })); this.changed(); }
  /** What the page may know. The key itself never leaves the server. */
  view() {
    const c = this.conf();
    return { month: this.month(), cap: this.cap(), brands: this.brands(), every: EVERY.includes(c.every) ? c.every : 24, ready: !!(c.key || this.env.ANTHROPIC_API_KEY), own: !!c.key, daily: !!c.daily, tips: c.tips !== false, slicefix: c.slicefix !== false, at: c.at || 0, spent: c.spent || 0, last: c.last || 0, found: c.found ?? null, note: c.note || '', busy: !!this.busy, site: AMAZON[this.region()] || AMAZON.us };
  }
  setKey(key) {
    key = String(key ?? '').trim();
    if (key && !KEY.test(key)) throw new UserError('That doesn\'t look like an Anthropic API key. It starts with sk-ant-.');
    const c = this.conf();
    this.keep({ key, note: '', ...(key && !c.key && c.daily === undefined && { daily: true }), ...(key && c.tips === undefined && { tips: true }) });
  }
  setDaily(on, every, cap) {
    if (cap !== undefined && !(Number(cap) >= 1 && Number(cap) <= 1000)) throw new UserError('Set the monthly limit between 1 and 1000 dollars.');
    this.keep({ daily: !!on, ...(EVERY.includes(Number(every)) && { every: Number(every) }), ...(cap !== undefined && { cap: Math.round(Number(cap)) }) });
  }
  /** What price looks may cost in a month before they stop by themselves, and what they cost this month. */
  cap() { return this.conf().cap || 20; }
  month() { const m = this.conf().month; return m?.of === new Date(this.now()).toISOString().slice(0, 7) ? m.spent : 0; }
  addCost(usd) { const of = new Date(this.now()).toISOString().slice(0, 7), cents = v => Math.round(v * 100) / 100; this.keep({ month: { of, spent: cents(this.month() + usd) }, spent: cents((this.conf().spent || 0) + usd) }); }
  /** Deals for a whole shop that still run, for two weeks at most. */
  promos() { const now = this.now(); return (this.conf().promos || []).filter(p => now - p.at < 14 * 864e5 && !(p.ends && Date.parse(`${p.ends}T23:59:59`) < now)); }
  brands() { const b = this.conf().brands; return Array.isArray(b) ? b : BRANDS; }
  setBrands(list) {
    const b = (Array.isArray(list) ? list : String(list ?? '').split(',')).map(x => String(x).trim().slice(0, 40)).filter(Boolean);
    if (b.length > 12) throw new UserError('Name at most 12 brands.');
    this.keep({ brands: b.filter((x, i) => b.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i) });
  }
  setTips(on) { this.keep({ tips: !!on }); }

  /** The SDK and a client with the saved key, or the one in the environment. Also used for print advice. */
  async client() {
    if (!this.view().ready) throw new UserError('Give Print Bench an Anthropic API key first.', { status: 409 });
    let Anthropic;
    try { ({ default: Anthropic } = await this.sdk()); } catch { throw new UserError('The AI part needs its package: run npm install @anthropic-ai/sdk in the Print Bench folder.', { status: 503 }); }
    const key = this.conf().key;
    return { Anthropic, client: new Anthropic(key ? { apiKey: key } : {}) };
  }
  /** The sites a turned-down request names as closed to AI. Whole names only: wiki.bambulab.com does not close bambulab.com. */
  static closed(e, sites) { const named = /not accessible/i.test(e.message) ? String(e.message).toLowerCase().match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) || [] : []; return sites.filter(d => named.includes(d)); }
  /** What went wrong, in words a person can act on. */
  static failure(e, Anthropic) {
    if (e instanceof UserError) return e;
    const A = Anthropic;
    if (e instanceof A.BadRequestError) console.error(`Anthropic turned the request down: ${String(e.message).replace(/sk-ant-[\w-]+/g, 'sk-ant-…').slice(0, 400)}`); // the reason, for the log
    return new UserError(e instanceof A.AuthenticationError ? 'Anthropic did not accept the API key.'
      : e instanceof A.PermissionDeniedError ? 'That API key may not use this model or web search.'
      : e instanceof A.RateLimitError ? 'Anthropic says to slow down. Try again later.'
      : e instanceof A.BadRequestError && /credit/i.test(e.message) ? 'The Anthropic account has no credit left.'
      : e instanceof A.APIError ? `The AI answered with an error${e.status ? ` (${e.status})` : ''}.`
      : 'The AI could not be reached.', { status: 502 });
  }
  /** Rough list price of one answer, in US dollars. */
  static price(usage) { return ((usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0) + (usage?.cache_read_input_tokens || 0) * 0.1) / 1e6 * RATE.input + (usage?.output_tokens || 0) / 1e6 * RATE.output + (usage?.server_tool_use?.web_search_requests || 0) * RATE.search; }
  /** Asked for by a person: not again within ten minutes. */
  look(targets) {
    const c = this.conf();
    if (!this.view().ready) throw new UserError('Give Print Bench an Anthropic API key first.', { status: 409 });
    if (!targets.length) throw new UserError('Add a filament to look out for first.', { status: 409 });
    if (!this.busy && c.at && this.now() - c.at < 10 * 60000) throw new UserError('Prices were looked up a few minutes ago. Try again later.', { status: 429 });
    return this.start(targets);
  }
  lookIfDue(targets) {
    const c = this.conf(), v = this.view();
    // After a look that went wrong, it tries again sooner.
    if (!c.daily || !v.ready || this.busy || this.now() - (c.at || 0) < (c.note ? Math.min(3, v.every) : v.every) * 3600e3 - 20 * 60000) return;
    if (this.month() + (c.last || 0) > this.cap()) return; // the monthly limit; a person can still press the button
    const list = typeof targets === 'function' ? targets() : targets;
    if (list.length) this.start(list).catch(e => console.error(`Filament deals: ${e.message}`));
  }
  start(targets) {
    return this.busy ??= this.run(targets.slice(0, 20)).catch(e => { this.keep({ at: this.now(), note: e.message }); throw e; }).finally(() => { this.busy = null; this.changed(); });
  }

  async run(targets) {
    this.keep({ at: this.now() }); // also starts the ten minutes, even when it fails
    const { Anthropic, client } = await this.client();
    let found = 0, done = 0, last = 0, wrong = null; const fresh = [];
    for (const [lane, searches] of LANES) {
      const mine = targets.filter(t => (t.lane || 'want') === lane);
      if (lane !== 'promo' && !mine.length) continue;
      try {
        const r = await this.pass(client, Anthropic, lane, mine, searches, usd => { last += usd; });
        if (!r) continue;
        done++; found += this.save(r.offers, mine);
        if (lane === 'promo') fresh.push(...this.savePromos(r.promos));
        this.changed(); // what a pass found shows up right away
      } catch (e) { wrong = Scout.failure(e, Anthropic); break; } // no credit, a wrong key or no connection: the next pass would fail too
    }
    this.keep({ last: Math.round(last * 100) / 100 });
    if (wrong && !done) throw wrong;
    this.keep({ found, note: wrong ? `It stopped early: ${wrong.message}` : !done ? 'The AI gave no list back.' : found ? '' : 'It found no price it could be sure of this time.' });
    this.after(fresh);
    return found;
  }
  /** What one pass asks for. */
  ask(lane, targets, site) {
    const brands = this.brands().join(', ') || 'none in particular', us = this.region() === 'us', stores = us ? ` and at ${Object.values(BIG).join(', ')}` : '';
    if (lane === 'promo') return `Look for deals on 3D printer filament that run right now in the shops of these brands: ${brands}. Look for bulk prices, bundles, coupon codes and sales, on their own sites (${MAKERS.slice(0, 3).join(', ')}) first, then on ${site}. Report them as promos, only when the shop or a page from the last two weeks shows they still run. Leave out old codes.\n\nWhen you are done, call report_offers once, with the deals as promos and an empty offers list.`;
    const asked = targets.map((t, i) => (t.any ? `${i + 1}. ${t.title}, any color: for each type and each brand, the cheapest listing at each store that has it`
      : `${i + 1}. ${t.title} (${t.family}${t.finish.length ? `, ${t.finish.join(' ')}` : ''}${t.color.length ? `, color ${t.color.join(' ')}` : ''}), 1 kg spool or near it, or a pack of them: up to 4 listings`)).join('\n');
    const who = lane === 'want' ? `Look for these brands first, by name: ${brands}; other well-known brands are fine too.` : `Only these brands: ${brands}. Search for each brand by name with each type. A brand that doesn't make a type can be skipped.`;
    return `Find the best current prices on ${site}${stores} for these 3D printer filaments (1.75 mm):\n${asked}\n\nHow to look: search ${site}'s listings, and read price trackers that follow Amazon (${TRACKERS.join(', ')}; filamenthound.com/cheapest-filament and filamenthound.com/brand/<name> are good starts). Amazon doesn't let you open its own pages, so don't try; what a search result or a tracker shows is enough.${us ? ' At the other stores, search first and open a product page when its price is not in the result. Only report what the store sells itself or the brand sells there, not other sellers.' : ''} The brands' own shops are read separately, so leave them out here.\n\n${who} Only report well-rated listings: ${ASK.stars} stars or more from at least ${ASK.count} ratings. Skip anything you see rated lower, even when it is cheaper. Report the star rating and number of ratings when you see them, and 0 when you don't.\n\nFor a filament with a name, report only the same material, finish and color. Grades matter: PA6-CF, PA12-CF, PAHT-CF, PPA-CF and PA6-GF are different materials, carbon fiber (CF) and glass fiber (GF) are different fillers, and TPU 85A, 90A, 95A and TPU for AMS are different types. Name the exact grade or hardness in the title you report. Check the weight of the spool: engineering filament often comes as 500 g or 750 g. Include multi-packs and bundles, with the total weight. Only report a price you actually saw for that listing; never guess or carry a price over from another listing. Give each listing's own product link (on ${site} with /dp/ and its ASIN).\n\nWhen you are done, call report_offers once with everything you found, or with empty lists if you found nothing. Leave promos empty.`;
  }
  /** One pass: its own short conversation. Gives back what was reported, or nothing. */
  async pass(client, Anthropic, lane, targets, searches, cost) {
    const site = AMAZON[this.region()] || AMAZON.us, domain = site.replace(/^www\./, ''), big = this.region() === 'us' && lane !== 'promo' ? Object.keys(BIG) : [];
    const messages = [{ role: 'user', content: this.ask(lane, targets, site) }], used = { input: 0, output: 0, search: 0 };
    let look = [domain, ...TRACKERS, ...big, ...(lane === 'promo' ? MAKERS : [])], read = [...TRACKERS, ...big, ...(lane === 'promo' ? MAKERS : [])], container, nudged = false;
    const tools = () => [
      { type: 'web_search_20260318', name: 'web_search', max_uses: searches, allowed_domains: look },
      { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 8, allowed_domains: read, max_content_tokens: 25000 },
      REPORT,
    ];
    const send = () => client.beta.messages.create({
      model: MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', cache_control: { type: 'ephemeral' },
      system: 'You look up filament prices and deals for a person who runs a few 3D printers. Be exact about prices, weights and links; a missing price is better than a wrong one.',
      output_config: { effort: 'medium' }, tools: tools(), messages, ...(container && { container }),
    });
    try {
      for (let turn = 0; turn < 8; turn++) {
        let r;
        try { r = await send(); } catch (e) {
          // A store can close itself to AI at any time, and then the whole request is turned down. Go on without it.
          const shut = e instanceof Anthropic.BadRequestError ? Scout.closed(e, look).filter(d => d !== domain) : [];
          if (!shut.length || turn) throw e;
          look = look.filter(d => !shut.includes(d)); read = read.filter(d => !shut.includes(d));
          r = await send();
        }
        used.input += (r.usage?.input_tokens || 0) + (r.usage?.cache_creation_input_tokens || 0) * 1.25 + (r.usage?.cache_read_input_tokens || 0) * 0.1;
        used.output += r.usage?.output_tokens || 0;
        used.search += r.usage?.server_tool_use?.web_search_requests || 0;
        container = r.container?.id || container;
        if (r.stop_reason === 'refusal') return null;
        const call = r.content.find(b => b.type === 'tool_use' && b.name === 'report_offers'), list = v => (Array.isArray(v) ? v : []);
        if (call) return { offers: list(call.input?.offers), promos: list(call.input?.promos) };
        messages.push({ role: 'assistant', content: r.content });
        if (r.stop_reason === 'pause_turn') continue;
        if (r.stop_reason === 'max_tokens' || nudged) return null;
        nudged = true;
        messages.push({ role: 'user', content: 'Now call report_offers with what you found.' });
      }
      return null;
    } finally {
      const usd = used.input / 1e6 * RATE.input + used.output / 1e6 * RATE.output + used.search * RATE.search;
      cost(usd); this.addCost(usd);
    }
  }

  /** Keeps the deals that lead to a shop's own page. Gives back the ones not seen before. */
  savePromos(list) {
    const ours = h => [...MAKERS, 'amazon.com', (AMAZON[this.region()] || AMAZON.us).replace(/^www\./, '')].some(d => h === d || h.endsWith(`.${d}`)), old = this.conf().promos || [], keyOf = p => `${p.store}|${p.code || p.title}`.toLowerCase(), had = new Set(old.map(keyOf)), out = new Map();
    for (const p of list.slice(0, 20)) {
      let u; try { u = new URL(p?.link); } catch { continue; }
      if (u.protocol !== 'https:' || !ours(u.hostname)) continue;
      const x = { store: text(p.store, 40), title: text(p.title, 100), detail: text(p.detail, 220), code: /^[\w-]{3,30}$/.test(p.code || '') ? p.code : '', link: u.href.slice(0, 400), ends: /^\d{4}-\d\d-\d\d$/.test(p.ends || '') ? p.ends : '', origin: 'ai', at: this.now() };
      if (x.store && x.title) out.set(keyOf(x), x);
    }
    this.keep({ promos: [...out.values()] });
    return this.promos().filter(p => !had.has(keyOf(p)));
  }
  /** Puts what the AI found into the catalog. Anything that doesn't link to a product at Amazon or a store we know, or has no believable price, is left out. */
  save(offers, targets) {
    let n = 0;
    const known = this.brands().map(b => b.toLowerCase()), usual = new Map();
    for (const g of this.db.all("SELECT material, price, size FROM goods WHERE gone = 0 AND kind = 'filament' AND origin <> 'ai' AND currency = 'USD' AND size > 0 AND price > 0")) (usual.get(g.material) || usual.set(g.material, []).get(g.material)).push(g.price / g.size * 1000);
    const middle = m => { const l = (usual.get(m) || []).sort((a, b) => a - b); return l.length >= 3 ? l[l.length >> 1] : 0; };
    for (const o of offers.slice(0, 60)) {
      const t = targets[Number(o?.target) - 1], grams = Number(o?.grams);
      if (!t || !money(o.price) || !(grams >= 100 && grams <= 20000)) continue;
      const stars = Number(o.rating) || 0, count = Number(o.ratings) || 0;
      // Badly or barely rated is left out. A tracker shows no stars, so without any the brand has to be one you follow.
      if (count > 0 || stars > 0 ? stars < RATED.stars || count < RATED.count : !known.includes(String(o.brand || '').trim().toLowerCase())) continue;
      const [material, family] = materialOf(o.title);
      if (t.any && (family !== t.family || (t.fill && !material.endsWith(`-${t.fill}`)))) continue;
      if (t.any && t.lane && known.length && !known.includes((makerOf(`${o.brand} ${o.title}`) || String(o.brand || '')).toLowerCase())) continue; // these passes are about the brands you follow
      // Under two fifths of what the shops ask is a misread weight or a fake, not a deal.
      if (this.region() === 'us' && o.price / grams * 1000 < middle(material) * 0.4) continue;
      let amazon = true; try { readAmazon(o.link); } catch { amazon = false; }
      if (!amazon && !(this.region() === 'us' && bigStore(o.link))) continue;
      try {
        this.catalog[amazon ? 'keepAmazon' : 'keepWeb']({ link: o.link, name: String(o.title || '').slice(0, 120), brand: o.brand, color: o.color || t.color.join(' '), material: material || t.family, size: grams, price: o.price, full: o.before, coupon: o.coupon, available: o.in_stock !== false, hex: t.hex || plainHex(o.color || ''), rating: stars, ratings: count }, 'ai');
        n++;
      } catch { /* a listing that doesn't read is skipped */ }
    }
    return n;
  }
}
