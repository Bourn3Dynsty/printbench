// Looks through MakerWorld's public catalog, so models can be found without leaving Print Bench.
// Only the search words are sent. Files themselves need your own MakerWorld sign-in, so those are fetched there by you.
import { UserError } from './errors.js';

const API = 'https://api.bambulab.com/v1', SITE = 'https://makerworld.com/en/models/', PAGE = 24, KEEP_MS = 10 * 60000, MOST = 200;
const PICTURES = /^https:\/\/makerworld\.bblmw\.com\/[^\s"'<>?#]+$/;
export const ORDERS = { trending: 'hotScore', fitting: 'score', downloads: 'downloadCount', newest: 'newUploads' };

const line = (v, max = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max), count = v => Math.max(0, Math.round(Number(v)) || 0);
/** A smaller copy of one of their pictures, or nothing if the address is not theirs. */
const picture = (v, wide) => { const u = String(v || '').split(/[?#]/)[0]; return PICTURES.test(u) ? `${u}?x-oss-process=image/resize,w_${wide}/format,webp` : ''; };
const LETTERS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Their descriptions are web pages. Only the words are kept. */
export const words = html => String(html || '').slice(0, 60000).replace(/<(script|style)\b[\s\S]*?(<\/\1>|$)/gi, '').replace(/<(br|\/p|\/li|\/h\d|\/div)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, k) => { if (k[0] !== '#') return LETTERS[k.toLowerCase()] ?? ' '; const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : parseInt(k.slice(1)); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' '; })
  .replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);

export class MakerWorld {
  constructor({ get = fetch, now = Date.now } = {}) { Object.assign(this, { get, now, kept: new Map() }); }

  async ask(where) {
    const old = this.kept.get(where);
    if (old && this.now() - old.at < KEEP_MS) return old.body;
    let r, body;
    try { r = await this.get(API + where, { headers: { 'User-Agent': 'PrintBench', Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) }); } catch { throw new UserError("MakerWorld can't be reached right now.", { status: 502 }); }
    if (r.status === 404) throw new UserError('That model is no longer on MakerWorld.', { status: 404 });
    if (r.status === 429) throw new UserError('MakerWorld asks for a pause. Try again in a minute.', { status: 502 });
    try { if (!r.ok) throw new Error(); body = await r.json(); } catch { throw new UserError('MakerWorld gave no usable answer. Open its site instead.', { status: 502 }); }
    this.kept.set(where, { at: this.now(), body });
    if (this.kept.size > MOST) this.kept.delete(this.kept.keys().next().value);
    return body;
  }

  async search({ q = '', order = '', page = 0 }) {
    q = line(q, 100); page = Number(page);
    if (!Number.isInteger(page) || page < 0 || page > 100) throw new UserError('There is no such page.');
    const by = Object.hasOwn(ORDERS, order) ? ORDERS[order] : q ? ORDERS.fitting : ORDERS.trending;
    const { total, hits } = await this.ask(`/search-service/select/design2?${new URLSearchParams({ keyword: q, orderBy: by, limit: PAGE, offset: page * PAGE })}`);
    if (!Array.isArray(hits)) throw new UserError('MakerWorld gave no usable answer. Open its site instead.', { status: 502 });
    return { more: (page + 1) * PAGE < count(total), models: hits.filter(x => Number.isInteger(x?.id) && !x.nsfw).map(x => ({ id: x.id, title: line(x.title), by: line(x.designCreator?.name, 60), picture: picture(x.cover, 400), likes: count(x.likeCount), downloads: count(x.downloadCount), prints: count(x.printCount) })) };
  }

  async model(id) {
    const x = await this.ask(`/design-service/design/${id}`);
    if (x?.id !== id || x.nsfw) throw new UserError('That model is not shown here.', { status: 404 });
    const fits = m => [m?.compatibility, ...(Array.isArray(m?.otherCompatibility) ? m.otherCompatibility : [])].map(c => line(c?.devProductName, 30)).filter(Boolean);
    return {
      id, modelId: /^[A-Za-z0-9]{4,40}$/.test(String(x.modelId || '')) ? String(x.modelId) : '', url: `${SITE}${id}`, title: line(x.titleTranslated || x.title), by: line(x.designCreator?.name, 60), license: line(x.license, 60), text: words(x.summaryTranslated || x.summary),
      likes: count(x.likeCount), downloads: count(x.downloadCount), prints: count(x.printCount), tags: (Array.isArray(x.tags) ? x.tags : []).map(t => line(t, 30)).filter(t => /[a-z]/i.test(t)).slice(0, 12),
      pictures: [...new Set([x.coverUrl || x.cover, ...(x.designExtension?.design_pictures || []).map(p => p?.url)].map(u => picture(u, 900)).filter(Boolean))].slice(0, 12),
      profiles: (Array.isArray(x.instances) ? x.instances : []).slice(0, 30).map(i => ({ id: Number.isInteger(i?.id) ? i.id : 0, profileId: Number.isInteger(i?.profileId) && i.profileId > 0 ? i.profileId : 0, title: line(i?.titleTranslated || i?.title, 80), seconds: count(i?.prediction), grams: count(i?.weight), ams: !!i?.needAms, plates: count(i?.extention?.modelInfo?.plates?.length), printers: [...new Set(fits(i?.extention?.modelInfo))].slice(0, 20) })),
    };
  }
}

const setting = `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
/**
 * What was brought in from MakerWorld, newest first: which model and print profile, and which file in Files it became.
 * A profile that is still in Files isn't fetched again. Kept in settings, at most 100.
 */
export const worldImports = {
  mwList() { try { const v = JSON.parse(this.db.get("SELECT value FROM settings WHERE key = 'makerworld'")?.value || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } },
  mwAlive(x) { return x.shape ? this.shapeList().some(s => s.id === x.id) : this.fileList().some(f => f.id === x.id); },
  mwFound(design, instance) { const x = this.mwList().find(i => i.design === design && i.instance === instance); return x && this.mwAlive(x) ? x : null; },
  mwNote(x) { this.db.run(setting, 'makerworld', JSON.stringify([x, ...this.mwList().filter(i => !(i.design === x.design && i.instance === x.instance))].slice(0, 100))); this.changed(); },
  mwRecent(n = 10) { return this.mwList().filter(x => this.mwAlive(x)).slice(0, Math.min(50, Math.max(1, Number(n) || 10))); },
};
