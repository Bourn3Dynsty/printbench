// Finding the same model added twice, older versions, and files nobody printed in a long time. Nothing is deleted here by
// itself: the page shows the list and someone chooses. Mixed into the Manager.
import { baseName } from './models.js';
import { UserError } from './errors.js';

const OLD = 180 * 864e5;
/** "Bracket v2 (1).stl" and "Bracket.stl" are the same thing with another name. */
export const stem = n => baseName(String(n || '')).replace(/\.(stl|step|stp|obj|3mf)$/i, '').toLowerCase().replace(/\s*\(\d+\)$/, '').replace(/[\s_-]+(copy|final|new|rev\s*\d+|v\s*\d+(\.\d+)?)(?=$|[\s_-])/g, '').replace(/[\s_-]+/g, ' ').trim();

export const cleanup = {
  cleanupList(now = Date.now()) {
    const used = new Map(this.db.all('SELECT file_id AS id, COUNT(*) AS n, MAX(COALESCE(ended, started, created)) AS at FROM jobs WHERE file_id IS NOT NULL GROUP BY file_id').map(r => [r.id, r]));
    const tied = new Map();
    for (const r of this.db.all("SELECT file_id AS id FROM jobs WHERE status IN ('queued', 'sending', 'sent', 'starting', 'printing')")) tied.set(r.id, 'In a queue or printing');
    for (const r of this.db.all('SELECT file_id AS id FROM waiting WHERE approved >= 0')) tied.set(r.id, 'In the queue');
    for (const r of this.db.all('SELECT p.file_id AS id, pr.name FROM parts p JOIN projects pr ON pr.id = p.project_id WHERE pr.closed IS NULL')) if (!tied.has(r.id)) tied.set(r.id, `In the project ${r.name}`);
    const files = this.fileList().map(f => ({ kind: 'file', id: f.id, name: f.name, size: f.size, added: f.added, folder: f.folder, hash: f.hash, for: f.meta.printerModel || '', prints: used.get(f.id)?.n || 0, last: used.get(f.id)?.at || 0, tied: tied.get(f.id) || (f.offer ? 'On the print menu' : '') }));
    const shapes = this.shapeList().map(s => ({ kind: 'shape', id: s.id, name: s.name, size: s.size, added: s.added, folder: s.folder, hash: s.hash, for: '', prints: 0, last: 0, tied: '' }));
    const all = [...files, ...shapes], groups = (list, key) => [...Map.groupBy(list.filter(x => key(x)), x => `${x.kind}|${key(x)}`).values()].filter(g => g.length > 1);
    // In each group the one to keep comes first: one that is in use, then the one printed most, then the oldest.
    const same = groups(all, x => x.hash).map(g => g.sort((a, b) => !!b.tied - !!a.tied || b.prints - a.prints || a.added - b.added || a.id - b.id));
    const extra = new Set(same.flatMap(g => g.slice(1)));
    const versions = groups(all.filter(x => !extra.has(x)), x => stem(x.name) && `${stem(x.name)}|${x.for}`).map(g => g.sort((a, b) => b.added - a.added || b.id - a.id));
    const listed = new Set([...same.flat(), ...versions.flat()]), lately = x => Math.max(x.added, x.last);
    const old = all.filter(x => !listed.has(x) && !x.tied && lately(x) < now - OLD).sort((a, b) => lately(a) - lately(b)).slice(0, 200);
    const out = ({ hash: _, ...x }) => x;
    return { same: same.map(g => g.map(out)), versions: versions.map(g => g.map(out)), old: old.map(out) };
  },
  /** Deletes an exact copy. Its past prints and project parts go over to the one that stays. */
  mergeFile(id, into) {
    const a = this.file(id), b = this.file(into);
    if (a.id === b.id || !a.hash || a.hash !== b.hash) throw new UserError('Those two files are not the same.', { status: 409 });
    if (this.db.get("SELECT 1 FROM jobs WHERE file_id = ? AND status IN ('sending', 'sent', 'starting', 'printing')", id)) throw new UserError(`${a.name} is on a printer right now. Try again when that print is done.`, { status: 409 });
    for (const t of ['jobs', 'parts', 'waiting']) this.db.run(`UPDATE ${t} SET file_id = ? WHERE file_id = ?`, into, id);
    if (a.offer && !b.offer) this.db.run('UPDATE files SET offer = 1 WHERE id = ?', into);
    this.deleteFile(id);
  },
};
