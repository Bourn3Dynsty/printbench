// Friends: a private link each, no account or password. With it they can ask for something from your print menu
// or send a link to a model, and follow their prints until they are done, with a picture at the end.
// Their requests wait for your answer like any other; nothing reaches a printer without you. Mixed into the Manager.
import fs from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { baseName } from './models.js';
import { UserError } from './errors.js';
import { dueOf } from './projects.js';

const hash = t => createHash('sha256').update(String(t)).digest('hex');
const short = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const OPEN_MAX = 10, DAY = 864e5;
/** Only plain web links to a model; anything else is refused. */
export function modelLink(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { throw new UserError('That is not a web link. Copy it from the address bar of the model\'s page.'); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || s.length > 400) throw new UserError('That is not a web link. Copy it from the address bar of the model\'s page.');
  return u.href;
}

export const friends = {
  friendList() {
    return this.db.all('SELECT * FROM friends ORDER BY name').map(f => {
      const t = this.db.get("SELECT COUNT(*) AS n, COALESCE(SUM(grams * progress / 100.0), 0) AS g, COALESCE(SUM(cost), 0) AS c FROM jobs WHERE friend_id = ? AND status = 'done'", f.id);
      const open = this.db.get('SELECT COUNT(*) AS n FROM waiting WHERE friend_id = ? AND approved = 0', f.id).n + this.db.get("SELECT COUNT(*) AS n FROM wishes WHERE friend_id = ? AND state = 'open'", f.id).n;
      return { id: f.id, name: f.name, created: f.created, seen: f.seen, paused: !!f.paused, prints: t.n, grams: Math.round(t.g), cost: Math.round(t.c * 100) / 100, open };
    });
  },
  /** A new friend, or a new link for one: the old link stops working. The link is shown once. */
  addFriend({ name }) {
    name = short(name, 40);
    if (!name) throw new UserError('Give your friend a name.');
    if (this.db.get('SELECT 1 FROM friends WHERE name = ? COLLATE NOCASE', name)) throw new UserError('You already have a friend by that name.', { status: 409 });
    if (this.db.get('SELECT COUNT(*) AS n FROM friends').n >= 100) throw new UserError('A hundred friends is the most.');
    const token = randomBytes(18).toString('base64url');
    const id = Number(this.db.run('INSERT INTO friends (name, token, created) VALUES (?, ?, ?)', name, hash(token), Date.now()).lastInsertRowid);
    this.changed();
    return { id, link: `/f/${token}` };
  },
  newFriendLink(id) {
    this.row('friends', id, 'friend');
    const token = randomBytes(18).toString('base64url');
    this.db.run('UPDATE friends SET token = ? WHERE id = ?', hash(token), id);
    this.changed();
    return { link: `/f/${token}` };
  },
  pauseFriend(id, on) { this.row('friends', id, 'friend'); this.db.run('UPDATE friends SET paused = ? WHERE id = ?', on ? 1 : 0, id); this.changed(); },
  removeFriend(id) {
    this.row('friends', id, 'friend');
    this.db.run('DELETE FROM waiting WHERE friend_id = ? AND approved <> 1', id);
    this.db.run('DELETE FROM friends WHERE id = ?', id);
    this.changed();
  },
  /** On or off the menu friends choose from. */
  offerFile(id, on) { this.file(id); this.db.run('UPDATE files SET offer = ? WHERE id = ?', on ? 1 : 0, id); this.files = null; this.changed(); },

  /** The friend a link belongs to, or nothing. */
  friendBy(token) {
    if (!/^[\w-]{20,40}$/.test(String(token || ''))) return null;
    const f = this.db.get('SELECT * FROM friends WHERE token = ?', hash(token));
    if (f && Date.now() - (f.seen || 0) > 60000) this.db.run('UPDATE friends SET seen = ? WHERE id = ?', Date.now(), f.id);
    return f || null;
  },
  /** Everything a friend may see: their name, the menu and their own requests. Nothing about other people. */
  friendView(f) {
    const menu = this.db.all('SELECT id, name, meta FROM files WHERE offer = 1 ORDER BY name').map(x => {
      const meta = JSON.parse(x.meta), p = meta.plates[0] || {};
      return { id: x.id, name: baseName(x.name), plates: meta.plates.map(pl => ({ index: pl.index, seconds: pl.seconds, grams: pl.grams, thumb: fs.existsSync(this.thumbPath(x.id, pl.index)), colors: [...new Set((pl.filaments || []).map(c => c.color).filter(Boolean))].slice(0, 6) })), seconds: p.seconds || 0 };
    });
    const ahead = id => this.db.get('SELECT COUNT(*) AS n FROM waiting w2 WHERE w2.approved = 1 AND w2.position < (SELECT position FROM waiting WHERE id = ?)', id).n;
    const asks = this.db.all('SELECT w.*, f.name AS file FROM waiting w JOIN files f ON f.id = w.file_id WHERE w.friend_id = ? ORDER BY w.created DESC', f.id).map(w => ({
      kind: 'ask', id: w.id, name: baseName(w.file), copies: w.copies, file: w.file_id, plate: w.plate, at: w.created, note: w.note,
      state: w.approved === 0 ? 'waiting' : w.approved === -1 ? 'declined' : 'queued', answer: w.answer, ahead: w.approved === 1 ? ahead(w.id) : null }));
    const wishes = this.db.all("SELECT * FROM wishes WHERE friend_id = ? AND state <> 'queued' ORDER BY created DESC", f.id).map(w => ({
      kind: 'wish', id: w.id, name: w.text || w.link, link: w.link, copies: w.copies, at: w.created, note: w.note, state: w.state === 'open' ? 'waiting' : 'declined', answer: w.answer }));
    const jobs = this.db.all(`SELECT j.id, j.name, j.status, j.progress, j.started, j.ended, j.created, j.film, j.printer_id, j.file_id, j.plate FROM jobs j
      WHERE j.friend_id = ? AND (j.ended IS NULL OR j.ended > ?) ORDER BY COALESCE(j.ended, 9e15) DESC, j.id DESC LIMIT 40`, f.id, Date.now() - 45 * DAY).map(j => {
      const s = this.drivers.get(j.printer_id)?.status;
      return { kind: 'job', id: j.id, name: j.name, at: j.ended || j.started || j.created, file: j.file_id, plate: j.plate,
        state: j.status === 'printing' ? 'printing' : j.status === 'queued' ? 'next' : j.status === 'done' ? 'done' : j.status === 'paused' ? 'printing' : 'failed',
        progress: j.status === 'printing' ? (s?.progress ?? j.progress) : j.progress, left: j.status === 'printing' ? s?.remaining ?? null : null, photo: j.film > 0 };
    });
    return { name: f.name, paused: !!f.paused, menu, mine: [...jobs, ...asks, ...wishes].sort((a, b) => b.at - a.at), max: OPEN_MAX };
  },
  /** A friend asks: one of the menu's files, or a link to a model with what they want. */
  friendAsk(f, b) {
    if (f.paused) throw new UserError('Requests are paused right now. Ask again later.', { status: 409 });
    const open = this.db.get('SELECT COUNT(*) AS n FROM waiting WHERE friend_id = ? AND approved = 0', f.id).n + this.db.get("SELECT COUNT(*) AS n FROM wishes WHERE friend_id = ? AND state = 'open'", f.id).n;
    if (open >= OPEN_MAX) throw new UserError(`You have ${OPEN_MAX} requests waiting. Wait for an answer first.`, { status: 409 });
    const copies = Number(b.copies) || 1;
    if (!Number.isInteger(copies) || copies < 1 || copies > 10) throw new UserError('Ask for between 1 and 10.');
    const color = short(b.color, 40), note = [color && `Color: ${color}`, short(b.note, 200)].filter(Boolean).join('. '), due = dueOf(b.due);
    let what;
    if (b.fileId) {
      const file = this.db.get('SELECT * FROM files WHERE id = ? AND offer = 1', Number(b.fileId));
      if (!file) throw new UserError('That is not on the print menu any more.', { status: 404 });
      const plate = Number(b.plate) || 1;
      if (!JSON.parse(file.meta).plates.some(p => p.index === plate)) throw new UserError('That plate is not in this file.');
      const pos = this.db.get('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM waiting').n;
      this.db.run("INSERT INTO waiting (file_id, plate, copies, position, note, created, due, tag, approved, asked, friend_id) VALUES (?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?)", file.id, plate, copies, pos, note.slice(0, 260), Date.now(), due, f.name, f.id);
      what = baseName(file.name);
    } else {
      const link = modelLink(b.link), text = short(b.text, 120);
      if (!link && !text) throw new UserError('Choose something from the menu, or say what you would like.');
      this.db.run('INSERT INTO wishes (friend_id, link, text, copies, note, due, created) VALUES (?, ?, ?, ?, ?, ?, ?)', f.id, link, text, copies, note.slice(0, 260), due, Date.now());
      what = text || new URL(link).hostname.replace(/^www\./, '');
    }
    this.changed();
    this.emit('alert', 'ask', `${f.name} asks for a print`, `${what}${copies > 1 ? `, ${copies} of them` : ''}${color ? `, ${color}` : ''}`, null);
  },
  /** A friend takes back something not answered yet. */
  friendTakeBack(f, kind, id) {
    if (kind === 'wish') {
      if (!this.db.run("DELETE FROM wishes WHERE id = ? AND friend_id = ? AND state <> 'queued'", id, f.id).changes) throw new UserError('That can\'t be taken back any more.', { status: 409 });
    } else if (!this.db.run('DELETE FROM waiting WHERE id = ? AND friend_id = ? AND approved <> 1', id, f.id).changes) throw new UserError('That is already in the queue. Ask to have it taken out.', { status: 409 });
    this.changed();
  },
  /** Pictures a friend may see: the menu's and their own finished prints'. */
  friendThumb(f, fileId, plate) { return this.db.get('SELECT 1 FROM files WHERE id = ? AND (offer = 1 OR id IN (SELECT file_id FROM jobs WHERE friend_id = ?) OR id IN (SELECT file_id FROM waiting WHERE friend_id = ?))', fileId, f.id, f.id) ? this.thumbPath(fileId, plate) : null; },
  friendPhoto(f, jobId) { return this.db.get('SELECT 1 FROM jobs WHERE id = ? AND friend_id = ?', jobId, f.id) ? this.filmFile(jobId, 'photo.jpg') : null; },

  // ---- your answer to a request with a link: the file you sliced for it goes into the queue
  wishList() { return this.db.all("SELECT w.*, f.name AS friend FROM wishes w JOIN friends f ON f.id = w.friend_id WHERE w.state <> 'queued' ORDER BY w.created"); },
  answerWish(id, { yes, answer, fileId, plate }) {
    const w = this.row('wishes', id, 'request');
    if (w.state === 'queued') throw new UserError('This was already approved.', { status: 409 });
    if (yes !== true) { this.db.run("UPDATE wishes SET state = 'declined', answer = ? WHERE id = ?", short(answer, 200), id); this.changed(); return; }
    const file = this.file(Number(fileId)), pl = Number(plate) || 1;
    if (!file.meta.plates.some(p => p.index === pl)) throw new UserError('That plate is not in this file.');
    const pos = this.db.get('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM waiting').n, who = this.db.get('SELECT name FROM friends WHERE id = ?', w.friend_id);
    const wid = Number(this.db.run("INSERT INTO waiting (file_id, plate, copies, position, note, created, due, tag, approved, asked, friend_id) VALUES (?, ?, ?, ?, ?, ?, ?, '', 1, ?, ?)", file.id, pl, w.copies, pos, w.note, Date.now(), w.due, who?.name || '', w.friend_id).lastInsertRowid);
    this.db.run("UPDATE wishes SET state = 'queued', waiting_id = ? WHERE id = ?", wid, id);
    this.changed();
  },
  removeWish(id) { this.row('wishes', id, 'request'); this.db.run('DELETE FROM wishes WHERE id = ?', id); this.changed(); },
};
