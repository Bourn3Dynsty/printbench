// Looks through MakerWorld's public catalog, so models can be found without leaving Print Bench.
// Only the search words are sent. Files themselves need your own MakerWorld sign-in, so those are fetched there by you.
import { UserError } from './errors.js';

const API = 'https://api.bambulab.com/v1', SITE = 'https://makerworld.com/en/models/', PAGE = 24, KEEP_MS = 10 * 60000, MOST = 200;
const PICTURES = /^https:\/\/makerworld\.bblmw\.com\/[^\s"'<>?#]+$/;
const CATEGORY = /^(category_\d{1,6}|CRT\d{6,20}(:PLM\d{6,20})?)$/;
export const ORDERS = { trending: 'hotScore', fitting: 'score', downloads: 'downloadCount', newest: 'newUploads' };

const line = (v, max = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max), count = v => Math.max(0, Math.round(Number(v)) || 0);
/** A smaller copy of one of their pictures, or nothing if the address is not theirs. */
const picture = (v, wide) => { const u = String(v || '').split(/[?#]/)[0]; return PICTURES.test(u) ? `${u}?x-oss-process=image/resize,w_${wide}/format,webp` : ''; };
const avatar = v => { const u = String(v || '').split(/[?#]/)[0]; return /^https:\/\/public-cdn\.bblmw\.com\/[^\s"'<>]+$/.test(u) ? u : ''; };
const LETTERS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Their descriptions are web pages. Only the words are kept. */
export const words = html => String(html || '').slice(0, 60000).replace(/<(script|style)\b[\s\S]*?(<\/\1>|$)/gi, '').replace(/<(br|\/p|\/li|\/h\d|\/div)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, k) => { if (k[0] !== '#') return LETTERS[k.toLowerCase()] ?? ' '; const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : parseInt(k.slice(1)); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' '; })
  .replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);

const usable = list => { if (!Array.isArray(list)) throw new UserError('MakerWorld gave no usable answer. Open its site instead.', { status: 502 }); return list; };
const whole = v => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 200) throw new UserError('There is no such page.'); return n; };
const uid = v => (Number.isSafeInteger(v) && v > 0 ? v : 0);
/** Models as the wall shows them. */
const cards = hits => usable(hits).map(x => x?.design || x).filter(x => Number.isInteger(x?.id) && !x.nsfw).map(x => ({ id: x.id, title: line(x.title), by: line(x.designCreator?.name, 60), maker: uid(x.designCreator?.uid), picture: picture(x.cover || x.coverUrl, 400), likes: count(x.likeCount), downloads: count(x.downloadCount), prints: count(x.printCount), avatar: avatar(x.designCreator?.avatar), picked: !!x.isStaffPicked }));
const told = (c, who) => ({ name: line(who?.name, 60) || 'Someone', avatar: avatar(who?.avatar), text: words(c.contentTranslated || c.content).slice(0, 1500), at: Date.parse(c.createTime) || 0, likes: count(c.likeCount) });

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

  /** The categories along the top of MakerWorld, with those of the season. */
  async categories() {
    const { navs } = await this.ask('/search-service/homepage/nav');
    return (Array.isArray(navs) ? navs : []).filter(x => CATEGORY.test(x?.key) && !/generative/i.test(x.name)).map(x => ({ key: x.key, name: line(String(x.name).replace(/\p{Extended_Pictographic}|\uFE0F/gu, ''), 30) })).filter(x => x.name).slice(0, 20);
  }

  async search({ q = '', order = '', page = 0, category = '' }) {
    q = line(q, 100); page = Number(page);
    if (!Number.isInteger(page) || page < 0 || page > 100) throw new UserError('There is no such page.');
    const by = Object.hasOwn(ORDERS, order) ? ORDERS[order] : q ? ORDERS.fitting : ORDERS.trending;
    if (category && !CATEGORY.test(category)) throw new UserError('There is no such category.');
    // The front page of a category, as MakerWorld arranges it. Seasonal ones have no other order. Otherwise a search inside it.
    const number = /^category_(\d+)$/.exec(category)?.[1], front = category && !q && (!number || !order || order === 'trending');
    const { total, hits } = await this.ask(front ? `/search-service/select/design/nav?${new URLSearchParams({ navKey: category, limit: PAGE, offset: page * PAGE })}`
      : `/search-service/select/design2?${new URLSearchParams({ keyword: q, orderBy: by, limit: PAGE, offset: page * PAGE, ...(number && { categories: number }) })}`);
    return { more: (page + 1) * PAGE < count(total), models: cards(hits) };
  }

  /** What people who printed a model say about it, with their stars and photos. */
  async reviews(id, { page = 0, kind = '' } = {}) {
    page = whole(page);
    const size = 20, { total, hits } = await this.ask(`/comment-service/commentandrating?${new URLSearchParams({ designId: id, offset: page * size, limit: size, type: kind === 'rated' ? 2 : 0, sort: 0 })}`);
    const list = usable(hits).map(x => {
      const r = x?.ratingItem, c = r || x?.comment; if (!uid(c?.id)) return null;
      const why = (Array.isArray(r?.lowScoreDetails) ? r.lowScoreDetails : []).map(d => words(d?.reasonDescriptionTranslated || d?.reasonDescription)).filter(Boolean).join('\n'), t = told(c, r ? r.creator : c.user);
      return { id: c.id, rated: !!r, ...t, text: t.text || why.slice(0, 1500), replies: count(c.replyCount), pictures: (Array.isArray(c.images) ? c.images : []).map(u => picture(typeof u === 'string' ? u : u?.url, 900)).filter(Boolean).slice(0, 9),
        ...(r && { stars: Math.min(5, count(r.score)), printed: !!r.successPrinted, profile: line(r.instInfo?.titleTranslated || r.instInfo?.title, 80) }) };
    }).filter(x => x && (x.stars || x.text || x.pictures.length));
    return { total: count(total), more: (page + 1) * size < count(total), list };
  }
  /** The answers to one comment or rating. */
  async replies(id, rated) {
    const r = await this.ask(`/comment-service/${rated ? 'rating' : 'comment'}/${id}/reply?limit=20`);
    return [r.replies, r.hits].filter(Array.isArray).flat().map(c => told(c, c?.user || c?.creator)).filter(x => x.text);
  }

  /** Someone who makes models: who they are, their collections, and their models, newest first. */
  async maker(id, page = 0) {
    page = whole(page);
    const models = this.ask(`/design-service/published/${id}/design?limit=${PAGE}&offset=${page * PAGE}`);
    if (page) { const { total, hits } = await models; return { more: (page + 1) * PAGE < count(total), models: cards(hits) }; }
    const [x, { total, hits }, sets] = await Promise.all([this.ask(`/user-service/user/profile/${id}`), models, this.ask(`/design-service/favoriteslist/${id}?limit=20`).catch(() => ({}))]);
    if (x?.uid !== id) throw new UserError('That maker is not on MakerWorld any more.', { status: 404 });
    return {
      id, name: line(x.name, 60), avatar: avatar(x.avatar), fans: count(x.fanCount), likes: count(x.likeCount), downloads: count(x.downloadCount), bio: words(x.personal?.bio).slice(0, 600), url: `https://makerworld.com/en/u/${id}`,
      total: count(total), more: PAGE < count(total), models: cards(hits),
      collections: (Array.isArray(sets.hits) ? sets.hits : []).filter(c => uid(c?.id) && count(c.designCnt)).map(c => ({ id: c.id, title: line(c.titleTranslated || c.title, 80), n: count(c.designCnt), picture: picture(c.firstDesign?.cover, 400) })),
    };
  }
  async collection(id, page = 0) {
    page = whole(page);
    const { total, hits } = await this.ask(`/design-service/favorites/${id}/designs?limit=${PAGE}&offset=${page * PAGE}`);
    return { more: (page + 1) * PAGE < count(total), models: cards(hits) };
  }
  /** The newest models of several makers together, newest first. A maker who can't be read is left out. */
  async newest(makers, page = 0) {
    page = whole(page); const all = [], todo = [...makers]; let bad = null, good = 0;
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (let id; (id = todo.shift()); ) try { const { hits } = await this.ask(`/design-service/published/${id}/design?limit=${PAGE}&offset=0`); cards(hits).forEach(m => all.push({ ...m, at: Date.parse(hits.find(h => h?.id === m.id)?.createTime) || 0 })); good++; } catch (e) { bad = e; }
    }));
    if (bad && !good) throw bad;
    all.sort((a, b) => b.at - a.at); return { more: all.length > (page + 1) * PAGE, models: all.slice(page * PAGE, (page + 1) * PAGE) };
  }

  async model(id) {
    const x = await this.ask(`/design-service/design/${id}`);
    if (x?.id !== id || x.nsfw) throw new UserError('That model is not shown here.', { status: 404 });
    const fits = m => [m?.compatibility, ...(Array.isArray(m?.otherCompatibility) ? m.otherCompatibility : [])].map(c => line(c?.devProductName, 30)).filter(Boolean);
    return {
      id, modelId: /^[A-Za-z0-9]{4,40}$/.test(String(x.modelId || '')) ? String(x.modelId) : '', url: `${SITE}${id}`, title: line(x.titleTranslated || x.title), by: line(x.designCreator?.name, 60), maker: uid(x.designCreator?.uid), talk: count(x.commentCount), avatar: avatar(x.designCreator?.avatar), fans: count(x.designCreator?.fanCount), saves: count(x.collectionCount), picked: !!x.isStaffPicked, license: line(x.license, 60), text: words(x.summaryTranslated || x.summary),
      likes: count(x.likeCount), downloads: count(x.downloadCount), prints: count(x.printCount), tags: (Array.isArray(x.tags) ? x.tags : []).map(t => line(t, 30)).filter(t => /[a-z]/i.test(t)).slice(0, 12),
      pictures: [...new Set([x.coverUrl || x.cover, ...(x.designExtension?.design_pictures || []).map(p => p?.url)].map(u => picture(u, 900)).filter(Boolean))].slice(0, 12),
      profiles: (Array.isArray(x.instances) ? x.instances : []).slice(0, 30).map(i => ({ id: Number.isInteger(i?.id) ? i.id : 0, profileId: Number.isInteger(i?.profileId) && i.profileId > 0 ? i.profileId : 0, title: line(i?.titleTranslated || i?.title, 80), seconds: count(i?.prediction), grams: count(i?.weight), ams: !!i?.needAms, picture: picture(i?.cover, 200), stars: count(i?.ratingCount) ? Math.round(10 * Math.min(5, count(i.ratingScoreTotal) / count(i.ratingCount))) / 10 : 0, votes: count(i?.ratingCount),
        filaments: (Array.isArray(i?.instanceFilaments) ? i.instanceFilaments : []).slice(0, 16).map(f => ({ type: line(f?.type, 20), color: /^#[0-9a-f]{6}/i.test(f?.color) ? f.color.slice(0, 7) : '' })), plates: count(i?.extention?.modelInfo?.plates?.length), printers: [...new Set(fits(i?.extention?.modelInfo))].slice(0, 20) })),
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
