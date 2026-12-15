// Print advice from Claude: why a print failed and what to change, from what Print Bench knows about it
// (printer, filament, slicer settings, the printer's own error messages, earlier prints) and the last camera picture.
// Mixed into the Manager. Uses the same Anthropic key as the Amazon prices.
import fs from 'node:fs';
import { UserError } from './errors.js';
import { MODELS } from './models.js';
import { Scout } from './scout.js';

const MODEL = 'claude-opus-5-5', AUTO_PER_DAY = 10;
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary', 'causes', 'fixes', 'settings', 'photo'],
  properties: {
    summary: { type: 'string', description: 'Two or three plain sentences: what most likely happened, or how this print can be better.' },
    causes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['cause', 'likelihood', 'why'], properties: { cause: { type: 'string' }, likelihood: { type: 'string', enum: ['high', 'medium', 'low'] }, why: { type: 'string' } } } },
    fixes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['step', 'detail'], properties: { step: { type: 'string' }, detail: { type: 'string' } } } },
    settings: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['setting', 'now', 'suggest', 'why'], properties: { setting: { type: 'string', description: 'The name as the slicer shows it.' }, now: { type: 'string' }, suggest: { type: 'string' }, why: { type: 'string' } } } },
    photo: { type: 'string', description: 'What the picture shows that matters, or an empty string when there is no picture.' },
  },
};
const SYSTEM = `You are an experienced 3D printing technician helping someone who runs a few printers at home: Bambu Lab X1C, H2C and H3C (Bambu Studio, AMS) and a Snapmaker U1 (Klipper, four tool heads, Orca-based slicer).
Give practical advice for this one print, based on the facts you are given. Name the most likely causes first. Fixes are concrete steps in the order to try them, and slicer changes use the setting names Bambu Studio or Orca Slicer show, with the current and suggested value when known.
When the facts don't settle something, say so and say what to check. Keep it short: at most 4 causes, 5 fixes and 5 setting changes. Don't repeat the facts back. Don't suggest firmware changes or opening the printer's electronics.`;

const ago = ms => (ms < 3600e3 ? `${Math.round(ms / 60000)} min` : ms < 2 * 864e5 ? `${Math.round(ms / 3600e3)} h` : `${Math.round(ms / 864e5)} days`);

export const coach = {
  adviceOf(jobId) {
    const a = this.db.get('SELECT * FROM advice WHERE job_id = ? ORDER BY id DESC LIMIT 1', jobId);
    return a ? { at: a.at, auto: !!a.auto, cost: a.cost, question: a.question, ...JSON.parse(a.data) } : null;
  },
  /** Everything worth telling about one print, in plain text. */
  printFacts(j) {
    const p = this.db.get('SELECT * FROM printers WHERE id = ?', j.printer_id), model = MODELS[p?.model]?.name || p?.model || 'unknown';
    const file = j.file_id && this.db.get('SELECT meta FROM files WHERE id = ?', j.file_id), meta = file ? JSON.parse(file.meta) : null, plate = meta?.plates.find(x => x.index === j.plate);
    const took = j.ended && j.started ? (j.ended - j.started) / 1000 : 0;
    const spools = this.db.all('SELECT s.* FROM uses u JOIN spools s ON s.id = u.spool_id WHERE u.job_id = ?', j.id);
    const earlier = this.db.all("SELECT status, reason, materials FROM jobs WHERE printer_id = ? AND ended IS NOT NULL AND id <> ? ORDER BY ended DESC LIMIT 30", j.printer_id, j.id);
    const rate = list => { const d = list.filter(x => x.status === 'done').length, f = list.filter(x => x.status === 'failed').length; return d + f ? `${d} finished and ${f} failed` : 'none ended yet'; };
    const reasons = [...new Set(earlier.map(x => x.reason).filter(Boolean))].slice(0, 5);
    const lines = [
      `Print: ${j.name}`,
      `Printer: ${p?.name || '?'} (${model})`,
      `Result: ${{ done: 'finished', failed: 'failed', cancelled: 'cancelled', unknown: 'unknown' }[j.status] || j.status} at ${j.progress}%${took ? ` after ${ago(took * 1000)}` : ''}`,
      j.reason && `The person says why: ${j.reason}`,
      j.remark && `Their notes: ${j.remark}`,
      j.errors && `The printer reported: ${j.errors}`,
      j.materials && `Filament used: ${JSON.parse(j.materials).map(([t, g]) => `${t || 'not stated'} ${Math.round(g)} g`).join(', ')}`,
      plate?.filaments?.length && `Filaments in the file: ${plate.filaments.map(f => `${f.type || '?'}${f.color ? ` ${f.color}` : ''}`).join(', ')}`,
      ...spools.map(s => `Spool: ${s.name} (${s.brand || 'brand not given'}, ${s.material})${s.dried ? `, dried ${ago(Date.now() - s.dried)} ago` : ', no drying noted'}${s.nozzle ? `, nozzle ${s.nozzle}` : ''}${s.bed ? `, bed ${s.bed}` : ''}`),
      meta?.settings && Object.keys(meta.settings).length && `Slicer settings: ${Object.entries(meta.settings).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('/') : v}`).join('; ')}`,
      `This printer's last ${earlier.length} prints: ${rate(earlier)}${reasons.length ? `; reasons given before: ${reasons.join(', ')}` : ''}`,
    ];
    return lines.filter(Boolean).join('\n');
  },
  /** Asks Claude about one ended print. auto is the run after a failure; a person may add a question. */
  async advise(jobId, { auto = false, question = '' } = {}) {
    const j = this.db.get('SELECT * FROM jobs WHERE id = ?', jobId);
    if (!j || !j.ended) throw new UserError('Only a print that has ended can be looked at.', { status: 404 });
    question = String(question || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const last = this.db.get('SELECT at FROM advice WHERE job_id = ? ORDER BY id DESC LIMIT 1', jobId);
    if (last && Date.now() - last.at < 60000) throw new UserError('The AI just looked at this print. Try again in a minute.', { status: 429 });
    if (auto && this.db.get('SELECT COUNT(*) AS n FROM advice WHERE auto = 1 AND at > ?', Date.now() - 864e5).n >= AUTO_PER_DAY) return null;
    (this.advising ??= new Set());
    if (this.advising.has(jobId)) throw new UserError('The AI is already looking at this print.', { status: 409 });
    this.advising.add(jobId); this.changed();
    try {
      const { Anthropic, client } = await this.scout.client();
      const photo = this.filmFile?.(jobId, 'photo.jpg'), content = [];
      if (photo) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(photo).toString('base64') } });
      content.push({ type: 'text', text: `${this.printFacts(j)}\n\n${photo ? 'The picture is the printer camera\'s last view of this print.' : 'There is no picture of this print.'}\n\n${question ? `Their question: ${question}` : j.status === 'done' ? 'This print finished. How could it come out better or more reliably next time?' : 'Why did this print most likely not finish, and what should be changed before printing it again?'}` });
      let r;
      try {
        r = await client.beta.messages.create({ model: MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', system: SYSTEM,
          output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } }, messages: [{ role: 'user', content }] });
      } catch (e) { throw Scout.failure(e, Anthropic); }
      if (r.stop_reason === 'refusal') throw new UserError('The AI would not answer this one.');
      if (r.stop_reason === 'max_tokens') throw new UserError('The answer was too long. Try again.');
      let data;
      try { data = JSON.parse(r.content.find(b => b.type === 'text')?.text || ''); } catch { throw new UserError('The AI gave an answer that could not be read.', { status: 502 }); }
      const clean = { summary: String(data.summary || '').slice(0, 1200), causes: (data.causes || []).slice(0, 4), fixes: (data.fixes || []).slice(0, 5), settings: (data.settings || []).slice(0, 5), photo: String(data.photo || '').slice(0, 600), photoUsed: !!photo };
      const cost = Math.round(Scout.price(r.usage) * 1000) / 1000;
      this.db.run('INSERT INTO advice (job_id, at, data, cost, auto, question) VALUES (?, ?, ?, ?, ?, ?)', jobId, Date.now(), JSON.stringify(clean), cost, auto ? 1 : 0, question);
      this.scout.keep({ spent: Math.round(((this.scout.conf().spent || 0) + cost) * 100) / 100 });
      return { ...clean, cost };
    } finally { this.advising.delete(jobId); this.changed(); }
  },
  /** After a failed print: advice by itself when switched on, sent as an alert. */
  async adviseAfterFailure(jobId) {
    const ai = this.scout.view();
    if (!ai.ready || !ai.tips) return;
    try {
      const a = await this.advise(jobId, { auto: true });
      if (!a) return;
      const j = this.db.get('SELECT j.name, j.printer_id, p.name AS printer FROM jobs j JOIN printers p ON p.id = j.printer_id WHERE j.id = ?', jobId);
      this.emit('alert', 'tips', `Why ${j.name} failed on ${j.printer}`, [a.summary, a.fixes[0] && `First try: ${a.fixes[0].step}.`].filter(Boolean).join(' '), j.printer_id);
    } catch (e) { console.error(`Print advice: ${e.message}`); }
  },
};
