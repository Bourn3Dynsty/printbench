// Amazon has no price list to read, so Claude looks the prices up with web search, only on Amazon.
// Off until you give it an Anthropic API key (or ANTHROPIC_API_KEY is set). Each look costs a little; the page shows how much.
import { UserError } from './errors.js';
import { AMAZON, readAmazon, money } from './catalog.js';

const MODEL = 'claude-opus-5-5';
// List prices per million tokens and per search, to show roughly what a look cost.
const RATE = { input: 4, output: 20, search: 0.01 };
const KEY = /^sk-ant-[\w-]{20,300}$/;
/** Brands looked for first. MarsWork sells mostly on Amazon, so it is only found there. */
export const BRANDS = ['Bambu Lab', 'Polymaker', 'MarsWork'];
/** Listings below this many stars, or with fewer ratings, are not kept: cheap filament with bad reviews is no deal. */
export const RATED = { stars: 4.0, count: 20 }, ASK = { stars: 4.3, count: 100 };

const REPORT = {
  name: 'report_offers',
  description: 'Hands back the Amazon listings you found. Call it once, at the end, with every listing whose price you saw.',
  strict: true,
  input_schema: {
    type: 'object', additionalProperties: false, required: ['offers'],
    properties: { offers: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['target', 'title', 'brand', 'color', 'link', 'price', 'grams', 'in_stock', 'rating', 'ratings'],
      properties: {
        target: { type: 'integer', description: 'The number of the filament in the list that this listing matches.' },
        title: { type: 'string', description: 'The product title, shortened to its brand, line, material and color.' },
        brand: { type: 'string' },
        color: { type: 'string' },
        link: { type: 'string', description: 'The product page, like https://www.amazon.com/dp/B0XXXXXXXX' },
        price: { type: 'number', description: 'The price for one item, as shown on Amazon, without the currency sign.' },
        grams: { type: 'integer', description: 'Filament weight of one item in grams; 1000 for a 1 kg spool. For a pack of several spools, the total.' },
        in_stock: { type: 'boolean' },
        rating: { type: 'number', description: 'The average customer rating in stars, out of 5, as shown on Amazon (like 4.5). 0 when you did not see it.' },
        ratings: { type: 'integer', description: 'How many customer ratings it has, as shown on Amazon. 0 when you did not see it.' },
      },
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
    return { brands: this.brands(), ready: !!(c.key || this.env.ANTHROPIC_API_KEY), own: !!c.key, daily: !!c.daily, tips: c.tips !== false, at: c.at || 0, spent: c.spent || 0, last: c.last || 0, found: c.found ?? null, note: c.note || '', busy: !!this.busy, site: AMAZON[this.region()] || AMAZON.us };
  }
  setKey(key) {
    key = String(key ?? '').trim();
    if (key && !KEY.test(key)) throw new UserError('That doesn\'t look like an Anthropic API key. It starts with sk-ant-.');
    const c = this.conf();
    this.keep({ key, note: '', ...(key && !c.key && c.daily === undefined && { daily: true }), ...(key && c.tips === undefined && { tips: true }) });
  }
  setDaily(on) { this.keep({ daily: !!on }); }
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
  /** What went wrong, in words a person can act on. */
  static failure(e, Anthropic) {
    if (e instanceof UserError) return e;
    const A = Anthropic;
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
    if (!this.busy && c.at && this.now() - c.at < 10 * 60000) throw new UserError('Amazon was looked at a few minutes ago. Try again later.', { status: 429 });
    return this.start(targets);
  }
  lookIfDue(targets) {
    const c = this.conf();
    if (c.daily && this.view().ready && targets.length && !this.busy && this.now() - (c.at || 0) > 22 * 3600e3) this.start(targets).catch(() => {});
  }
  start(targets) {
    return this.busy ??= this.run(targets.slice(0, 8)).catch(e => { this.keep({ at: this.now(), note: e.message }); throw e; }).finally(() => { this.busy = null; this.changed(); });
  }

  async run(targets) {
    this.keep({ at: this.now() }); // also starts the ten minutes, even when it fails
    const { Anthropic, client } = await this.client();
    const site = AMAZON[this.region()] || AMAZON.us, domain = site.replace(/^www\./, '');
    const asked = targets.map((t, i) => `${i + 1}. ${t.title} (${t.family}${t.finish.length ? `, ${t.finish.join(' ')}` : ''}, color ${t.color.join(' ')}), 1 kg spool or near it`).join('\n');
    const messages = [{ role: 'user', content: `Find the current price on ${site} for each of these 3D printer filaments (1.75 mm):\n${asked}\n\nFor each one, find up to 3 listings of the same material, finish and color. Grades matter: PA6-CF, PA12-CF, PAHT-CF, PPA-CF and PA6-GF are different materials, and carbon fiber (CF) and glass fiber (GF) are different fillers; a wish that only says \"carbon fiber nylon\" may be any nylon (PA) with carbon fiber. Name the grade in the title you report. Look for these brands first, by name, when Amazon sells them: ${this.brands().join(', ') || 'none in particular'}; other well-known brands are fine too. Only report well-rated listings: ${ASK.stars} stars or more from at least ${ASK.count} ratings. Skip anything rated lower, even when it is cheaper, and report each listing's star rating and number of ratings as Amazon shows them. Only report a price you actually saw for that listing in a search result or on its page; never guess or carry a price over from another listing. Give each listing's own product link on ${site} (with /dp/ and its ASIN). When you are done, call report_offers once with everything you found, or with an empty list if you found nothing.` }];
    const tools = [
      { type: 'web_search_20260318', name: 'web_search', max_uses: Math.min(16, 3 * targets.length + 2), allowed_domains: [domain] },
      { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: Math.min(12, 2 * targets.length), allowed_domains: [domain] },
      REPORT,
    ];
    const used = { input: 0, output: 0, search: 0 };
    let offers = null, container, nudged = false;
    try {
      for (let turn = 0; turn < 8 && !offers; turn++) {
        const r = await client.beta.messages.create({
          model: MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
          system: 'You look up filament prices on Amazon for a person who runs a few 3D printers. Be exact about prices and links; a missing price is better than a wrong one.',
          output_config: { effort: 'medium' }, tools, messages, ...(container && { container }),
        });
        used.input += (r.usage?.input_tokens || 0) + (r.usage?.cache_creation_input_tokens || 0) + (r.usage?.cache_read_input_tokens || 0) * 0.1;
        used.output += r.usage?.output_tokens || 0;
        used.search += r.usage?.server_tool_use?.web_search_requests || 0;
        container = r.container?.id || container;
        if (r.stop_reason === 'refusal') throw new UserError('The AI would not look this up.');
        const call = r.content.find(b => b.type === 'tool_use' && b.name === 'report_offers');
        if (call) { offers = Array.isArray(call.input?.offers) ? call.input.offers : []; break; }
        messages.push({ role: 'assistant', content: r.content });
        if (r.stop_reason === 'pause_turn') continue;
        if (r.stop_reason === 'max_tokens' || nudged) break;
        nudged = true;
        messages.push({ role: 'user', content: 'Now call report_offers with what you found.' });
      }
    } catch (e) {
      throw Scout.failure(e, Anthropic);
    } finally {
      const last = Math.round((used.input / 1e6 * RATE.input + used.output / 1e6 * RATE.output + used.search * RATE.search) * 100) / 100;
      this.keep({ last, spent: Math.round(((this.conf().spent || 0) + last) * 100) / 100 });
    }
    const found = this.save(offers || [], targets);
    this.keep({ found, note: offers ? '' : 'The AI gave no list back.' });
    this.after();
    return found;
  }

  /** Puts what the AI found into the catalog as Amazon items. Anything that isn't an Amazon product link, or has no believable price, is left out. */
  save(offers, targets) {
    let n = 0;
    for (const o of offers.slice(0, 40)) {
      const t = targets[Number(o?.target) - 1], grams = Number(o?.grams);
      if (!t || !money(o.price) || !(grams >= 100 && grams <= 20000)) continue;
      const stars = Number(o.rating) || 0, count = Number(o.ratings) || 0;
      if (stars < RATED.stars || count < RATED.count) continue; // not rated, or not well rated
      try { readAmazon(o.link); } catch { continue; }
      try {
        this.catalog.keepAmazon({ link: o.link, name: String(o.title || '').slice(0, 120), brand: o.brand, color: o.color || t.color.join(' '), material: t.family, size: grams, price: o.price, available: o.in_stock !== false, hex: t.hex, rating: stars, ratings: count }, 'ai');
        n++;
      } catch { /* a listing that doesn't read is skipped */ }
    }
    return n;
  }
}
