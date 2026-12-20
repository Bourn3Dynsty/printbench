// Models picked for you: from what you searched for, opened and saved for later, what you said you want to print, and what you
// printed. No AI and no cost: each interest becomes a MakerWorld search, and the results are mixed. Only those search words are
// sent, nobody's name or history. Every model says why it is there. Mixed into the Manager.
import { UserError } from './errors.js';

const DAY = 86400000, MOST = 6, EACH = 4, PAGE = 24;
const line = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// Words that say nothing about what a thing is.
const EMPTY = new Set(`a an and the of for with to in on by my your no not new best easy simple ultimate perfect cool great mini small large big tiny huge free set kit pack version ver final copy fixed edit remix model models print prints printed printable printing print-in-place place plate plates project untitled file part parts multi color colour colors multicolor single ams support supports supportless without fast quick mm cm kg gram grams pla petg abs asa tpu pa cf gf matte silk basic layer infill nozzle bambu lab bambulab snapmaker x1 x1c h2c h2d h3c p1s p1p a1 u1 orca gcode 3mf stl step obj 3d x1-carbon makerworld printables`.split(' '));
/** The two or three words that say what a thing is: "Dragon_v3 (no supports) 0.2mm.3mf" becomes "dragon". */
export function subject(text, most = 3) {
  const all = line(text, 160).toLowerCase().replace(/\.(gcode\.3mf|3mf|stl|step|stp|obj|gcode|bgcode)$/, '').split(/[|(\[{:–—]| - /).find(x => /\p{L}{3}/u.test(x)) || '';
  return all.replace(/[_+.,!?"'’&/\\]+/g, ' ').split(/\s+/).map(w => w.replace(/^-+|-+$/g, '')).filter(w => /\p{L}{2}/u.test(w) && !/\d/.test(w) && !EMPTY.has(w)).slice(0, most).join(' ');
}
const stem = w => w.replace(/(ies)$/, 'y').replace(/([^s])s$/, '$1'), stems = q => new Set(q.split(/[\s-]+/).map(stem));
/** Whether two interests are the same thing: every word of the shorter one is in the longer one. */
const same = (a, b) => { const x = stems(a), y = stems(b), [few, many] = x.size <= y.size ? [x, y] : [y, x]; return few.size > 0 && [...few].every(w => many.has(w)); };

export const foryou = {
  /** What this person seems to want, strongest first: [{q, why, kind}]. Newer and repeated things count for more. */
  interests(person) {
    person ||= ''; const now = Date.now(), found = [], off = this.db.all("SELECT title FROM picks WHERE person = ? AND kind = 'off'", person).map(x => x.title);
    const add = (q, weight, at, why, kind) => {
      if (!q || (kind !== 'want' && off.some(o => same(o, q)))) return;
      const score = weight * 0.5 ** (Math.max(0, now - at) / (30 * DAY)), old = found.find(f => same(f.q, q));
      if (!old) found.push({ q, why, kind, score, top: score }); else { old.score += score; if (score > old.top) Object.assign(old, { q, why, kind, top: score }); }
    };
    const own = this.db.all("SELECT kind, title, at FROM picks WHERE person = ? AND kind IN ('want', 'later') ORDER BY at DESC LIMIT 60", person);
    for (const x of own) if (x.kind === 'want') add(line(x.title, 60).toLowerCase(), 100, now, 'You want to print this', 'want'); else add(subject(x.title), 5, x.at, `Like ${x.title}, which you saved for later`, 'later');
    for (const x of this.searchHistory(person)) if (x.kind === 'search') { if (x.text.length > 2) add(line(x.text, 60).toLowerCase(), 4, x.at, `You searched for “${x.text}”`, 'search'); } else add(subject(x.text), 2, x.at, `Like ${x.text}, which you looked at`, 'model');
    for (const x of this.mwList().slice(0, 20)) add(subject(x.title), 2.5, x.at, `Like ${x.title}, which you saved to Files`, 'saved');
    for (const x of this.db.all("SELECT name, started AS at FROM jobs WHERE status = 'done' ORDER BY started DESC LIMIT 30")) add(subject(x.name), 1, x.at, `Like ${line(x.name, 60)}, which you printed`, 'print');
    return found.sort((a, b) => b.score - a.score).slice(0, MOST).map(({ q, why, kind }) => ({ q, why, kind }));
  },
  laters(person) { return this.db.all("SELECT design AS id, title, maker AS by, picture FROM picks WHERE person = ? AND kind = 'later' ORDER BY at DESC, id DESC LIMIT 60", person || ''); },
  /** One page of models, a few from every interest in turn. Without any interest: what is trending. */
  async picksFor(person, page, makerworld) {
    page = Number(page); if (!Number.isInteger(page) || page < 0 || page > 50) throw new UserError('There is no such page.');
    const wants = this.interests(person), later = this.laters(person);
    if (!wants.length) return { ...await makerworld.search({ page }), interests: [], later };
    const from = page * EACH, answers = await Promise.all(wants.map(w => makerworld.search({ q: w.q, page: Math.floor(from / PAGE) }).catch(e => ({ models: [], more: false, failed: e }))));
    if (answers.every(a => a.failed)) throw answers[0].failed;
    const gone = new Set([...later.map(x => x.id), ...this.db.all("SELECT design FROM picks WHERE person = ? AND kind = 'hide'", person || '').map(x => x.design), ...this.mwList().map(x => x.design)]);
    const rows = answers.map((a, i) => a.models.slice(from % PAGE, from % PAGE + EACH).map(m => ({ ...m, why: wants[i].why }))), models = [];
    for (let n = 0; n < EACH; n++) for (const r of rows) if (r[n] && !gone.has(r[n].id)) { gone.add(r[n].id); models.push(r[n]); }
    return { models, more: answers.some(a => a.more || a.models.length > from % PAGE + EACH), interests: wants, later };
  },
  /** Saves a model for later, hides it, or takes that back. */
  pickModel(person, b) {
    const id = Number(b.id), title = line(b.title, 120);
    if (!Number.isInteger(id) || id < 1) throw new UserError('That is no MakerWorld model.');
    this.db.run("DELETE FROM picks WHERE person = ? AND design = ? AND kind IN ('later', 'hide')", person || '', id);
    if (b.kind === 'none') return;
    if (!['later', 'hide'].includes(b.kind) || !title) throw new UserError('That could not be saved.');
    const pic = /^https:\/\/makerworld\.bblmw\.com\/[^\s"'<>]+$/.test(String(b.picture || '')) ? String(b.picture).slice(0, 500) : '';
    this.keepPick(person, b.kind, title, id, line(b.by, 60), pic);
  },
  /** The MakerWorld makers this person follows here, newest first. Kept in Print Bench only. */
  following(person) { return this.db.all("SELECT design AS id, title AS name, picture AS avatar FROM picks WHERE person = ? AND kind = 'maker' ORDER BY picks.id DESC LIMIT 60", person || ''); },
  followMaker(person, b) {
    const id = Number(b.id), name = line(b.name, 60);
    if (!Number.isSafeInteger(id) || id < 1) throw new UserError('That is no MakerWorld maker.');
    this.db.run("DELETE FROM picks WHERE person = ? AND design = ? AND kind = 'maker'", person || '', id);
    if (b.on === false) return;
    if (!name) throw new UserError('That could not be saved.');
    if (this.following(person).length >= 60) throw new UserError('You follow 60 makers already. Stop following one first.');
    this.keepPick(person, 'maker', name, id, '', /^https:\/\/public-cdn\.bblmw\.com\/[^\s"'<>]+$/.test(String(b.avatar || '')) ? String(b.avatar).slice(0, 500) : '');
  },
  /** Something you want to print, in your own words, or an interest that should not count. */
  pickTopic(person, b) {
    const q = line(b.q, 60).toLowerCase();
    if (q.length < 2) throw new UserError('Type what you would like to print.');
    const drop = kind => { for (const x of this.db.all('SELECT id, title FROM picks WHERE person = ? AND kind = ?', person || '', kind)) if (same(x.title, q)) this.db.run('DELETE FROM picks WHERE id = ?', x.id); };
    drop('want'); drop('off');
    this.keepPick(person, b.on === false ? 'off' : 'want', q);
  },
  keepPick(person, kind, title, design = 0, maker = '', picture = '') {
    this.db.run('INSERT INTO picks (person, kind, design, title, maker, picture, at) VALUES (?, ?, ?, ?, ?, ?, ?)', person || '', kind, design, title, maker, picture, Date.now());
    this.db.run('DELETE FROM picks WHERE person = ? AND kind = ? AND id NOT IN (SELECT id FROM picks WHERE person = ? AND kind = ? ORDER BY id DESC LIMIT 200)', person || '', kind, person || '', kind);
  },
};
