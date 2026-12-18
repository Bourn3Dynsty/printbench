// The spool list as a whole: the places spools are kept, and lists brought in from a spreadsheet or another program.
// Mixed into the Manager.
import { UserError } from './errors.js';

export const shelf = {
  /** Gives every spool in one place another place. To a place that exists, the two become one. */
  renamePlace(from, to) {
    from = String(from ?? '').trim(); to = String(to ?? '').trim().slice(0, 40);
    if (!from) throw new UserError('Choose a place.');
    const n = this.db.run('UPDATE spools SET place = ? WHERE place = ?', to, from).changes;
    if (!n) throw new UserError('No spool is there any more.', { status: 404 });
    this.changed(); return Number(n);
  },
  /** Takes rows of a list. All of them, or none when one is wrong, so a list is never half in. */
  importSpools(rows) {
    if (!Array.isArray(rows) || !rows.length) throw new UserError('There are no spools in that list.');
    if (rows.length > 500) throw new UserError('Bring in at most 500 spools at a time.');
    let i = 0;
    this.db.run('BEGIN');
    try { for (const r of rows) { i++; this.saveSpool({ ...r, printerId: null, slot: null }); } this.db.run('COMMIT'); }
    catch (e) { this.db.run('ROLLBACK'); throw e instanceof UserError ? new UserError(`Spool ${i} (${String(rows[i - 1]?.name || 'no name').slice(0, 60)}): ${e.message}`) : e; }
    this.changed(); return rows.length;
  },
};
