// The part passport: what a finished part was made with, found again by the code on its label. Mixed into the Manager.
import { MODELS, baseName } from './models.js';
import { UserError } from './errors.js';

const parse = (t, d) => { try { return t ? JSON.parse(t) : d; } catch { return d; } };

export const passport = {
  /** What is known now, from the job, its file and the spools it used. */
  aboutPart(j) {
    const f = j.file_id ? this.fileList().find(x => x.id === j.file_id) : null, plate = f?.meta.plates.find(x => x.index === j.plate);
    const spools = this.db.all('SELECT brand, name, material, color, SUM(grams) AS grams, MAX(spool_id) AS spool FROM uses WHERE job_id = ? GROUP BY brand, name, material, color', j.id);
    const colors = parse(j.colors, []), mats = parse(j.materials, []);
    return {
      filaments: spools.length ? spools.map(s => ({ name: s.name, brand: s.brand, material: s.material, color: s.color, grams: Math.round(s.grams * 10) / 10, spool: s.spool }))
        : plate?.filaments.length ? plate.filaments.map(x => ({ name: '', brand: '', material: x.type, color: x.color, grams: x.grams })) : mats.map(([t, g], i) => ({ name: '', brand: '', material: t, color: colors[i] || '', grams: Math.round(g * 10) / 10 })),
      settings: f?.meta.settings || {}, profile: j.profile || f?.meta.profile || '', nozzle: plate?.nozzle || 0, objects: (plate?.objects || []).map(o => o.name).slice(0, 60),
    };
  },
  /** Made once a label exists, so that it still knows everything after the file or the spool is gone. */
  stampPart(id) {
    const j = this.job(id); if (!j.ended) throw new UserError('This print has not ended yet.', { status: 409 });
    if (!j.passport) { this.db.run('UPDATE jobs SET passport = ? WHERE id = ?', JSON.stringify(this.aboutPart(j)), id); }
  },
  partPassport(id) {
    const j = this.db.get('SELECT * FROM jobs WHERE id = ?', id); if (!j || !j.ended) throw new UserError('This print is no longer in the history.', { status: 404 });
    const p = this.db.get('SELECT name, model FROM printers WHERE id = ?', j.printer_id), kept = parse(j.passport, null), f = j.file_id ? this.fileList().find(x => x.id === j.file_id) : null;
    const part = j.part_id ? this.db.get('SELECT pr.id, pr.name, pr.customer FROM parts pa JOIN projects pr ON pr.id = pa.project_id WHERE pa.id = ?', j.part_id) : null;
    return { id: j.id, name: baseName(j.name), status: j.status, progress: j.progress, started: j.started, ended: j.ended, printer: p?.name || '', model: MODELS[p?.model]?.name || '', printer_id: j.printer_id, reason: j.reason, remark: j.remark, who: j.who, cost: this.costOf(j), film: j.film,
      file: f ? { id: f.id, name: f.name, plate: j.plate, thumb: !!f.meta.plates.find(x => x.index === j.plate)?.thumb } : null, project: part || null, again: this.db.get('SELECT COUNT(*) AS n FROM jobs WHERE file_id = ? AND file_id IS NOT NULL AND ended IS NOT NULL AND id <> ?', j.file_id, id).n, ...(kept || this.aboutPart(j)) };
  },
};
