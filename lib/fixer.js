// Help with a printer's own error messages, like "AMS B slot 4 feed resistance is too high (0701_2300_0002_0025)".
// Claude is told what Print Bench knows around the error (the slot, the spool in it, the AMS humidity, the maintenance done,
// how often the error came before) and may read Bambu's wiki and forum, then answers what to do now and how to keep it away.
// Mixed into the Manager. Uses the same Anthropic key as the print advice.
import { UserError } from './errors.js';
import { MODELS } from './models.js';
import { Scout } from './scout.js';
import { placeOf } from './meanings.js';
import { GUIDE_STEP, cleanSteps } from './slicefix.js';

const MODEL = 'claude-opus-5-5', KEEP_MS = 30 * 864e5, AUTO_PER_DAY = 10;
// Not Reddit: it shuts out AI readers, and then the whole request is turned down (400), not just that site.
export const SOURCES = ['wiki.bambulab.com', 'forum.bambulab.com', 'bambulab.com'];
const CODE = /[0-9A-F]{4}(?:_[0-9A-F]{4}){1,3}/;
const REPORT = {
  name: 'report_help', strict: true,
  description: 'Hands back the help for this error. Call it once, at the end.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['summary', 'meaning', 'now', 'causes', 'time', 'need', 'safe', 'steps', 'prevent', 'resume', 'sources'],
    properties: {
      summary: { type: 'string', description: 'Two or three plain sentences: what is most likely wrong on this printer, given the facts.' },
      meaning: { type: 'string', description: 'What the printer actually measured or noticed to raise this error, in plain words.' },
      now: { type: 'string', description: 'What to do right now, at the printer, so the print (if one is running) can carry on or be saved.' },
      causes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['cause', 'likelihood', 'why'], properties: { cause: { type: 'string' }, likelihood: { type: 'string', enum: ['high', 'medium', 'low'] }, why: { type: 'string', description: 'Why it fits these facts.' } } } },
      time: { type: 'string', description: 'How long the steps take, such as "10 to 20 minutes".' },
      need: { type: 'array', items: { type: 'string' }, description: 'Tools and parts to have ready. Empty when none.' },
      safe: { type: 'string', description: 'What to watch out for with these steps: heat, moving parts, blades. Empty when nothing.' },
      steps: { type: 'array', items: GUIDE_STEP },
      prevent: { type: 'array', items: { type: 'string' } },
      resume: { type: 'string', enum: ['yes', 'after_fix', 'no', 'no_print'], description: 'Can the running print be resumed: yes, after the fix, no, or no print is running.' },
      sources: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'url'], properties: { title: { type: 'string' }, url: { type: 'string' } } } },
    },
  },
};
const SYSTEM = `You are an experienced Bambu Lab and Klipper repair technician helping someone who runs a few printers at home: Bambu Lab X1C, H2C and H3C with AMS units, and a Snapmaker U1 (Klipper, four tool heads).
They have Bambu's one-line error text already. Go beyond it: explain what the printer is really measuring, then use the facts given (the slot, the spool in it, its brand and how full it is, humidity, maintenance done, how often the error came back, what was printing) to say which cause is most likely for them, and why.
The steps are a very detailed guide for someone who has never opened this printer: 4 to 10 steps in the order to try them, cheapest and quickest first. Each does one thing, in two to seven small actions that name the exact menu, part, side and value, with what they see when it worked and what to do when it did not. The last one gets the print going again or checks that the error is gone. act is always none. Name the parts as Bambu does (PTFE tube, buffer, feeder, first-stage feeder, AMS hub, filament cutter, extruder gears) and mention a spare part only when a step really needs it.
You may search Bambu's wiki and Bambu's forum for this exact error and for what fixed it for others; prefer fixes that several people confirm, and list only pages you actually read as sources.
When the facts don't settle something, say what to check. At most 4 causes, 10 steps and 4 ways to prevent it. Don't repeat the facts back. Never suggest firmware hacks or opening the printer's electronics or mains wiring.
When done, call report_help.`;

const ago = ms => (ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60000))} min` : ms < 2 * 864e5 ? `${Math.round(ms / 3600e3)} h` : `${Math.round(ms / 864e5)} days`);
/** The part of an error that stays the same each time it comes: the code, or the words. */
export const errorKey = e => CODE.exec(String(e))?.[0] || String(e).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 160);
/** "AMS B slot 4" or the slot code in Print Bench's own words ("B4"). */
export function slotOf(error) {
  const code = CODE.exec(String(error))?.[0], place = code ? placeOf(code) : '', m = /AMS ([A-H])(?:,)? slot (\d)/i.exec(place || String(error));
  return m ? `${m[1].toUpperCase()}${m[2]}` : '';
}

export const fixer = {
  errorHelpOf(printerId, error) {
    const model = this.printer(printerId).model, a = this.db.get('SELECT * FROM error_help WHERE key = ? AND model = ? ORDER BY id DESC LIMIT 1', errorKey(error), model);
    return a ? { at: a.at, auto: !!a.auto, cost: a.cost, question: a.question, ...JSON.parse(a.data) } : null;
  },
  /** Everything Print Bench knows around one error, in plain text. */
  errorFacts(printerId, error) {
    const p = this.printer(printerId), s = this.drivers.get(p.id)?.status || {}, model = MODELS[p.model]?.name || p.model, key = errorKey(error), label = slotOf(error);
    const slot = label && (s.slots || []).find(x => x.label === label);
    const spool = slot && this.db.get('SELECT * FROM spools WHERE printer_id = ? AND slot = ?', p.id, slot.id);
    const unit = label ? label.charCodeAt(0) - 65 : -1, humid = unit >= 0 ? s.humidity?.[unit] : undefined;
    const before = this.db.all('SELECT at FROM error_seen WHERE printer_id = ? AND key = ? ORDER BY at DESC LIMIT 50', p.id, key);
    const elsewhere = this.db.get('SELECT COUNT(DISTINCT printer_id) AS n FROM error_seen WHERE key = ? AND printer_id <> ?', key, p.id).n;
    const care = this.db.all('SELECT name, at, note FROM care_log WHERE printer_id = ? ORDER BY at DESC LIMIT 8', p.id);
    const jobs = this.db.all('SELECT status, errors FROM jobs WHERE printer_id = ? AND ended IS NOT NULL ORDER BY ended DESC LIMIT 20', p.id);
    const others = (s.slots || []).filter(x => x.type && x.label !== label && /^[A-H]\d$/.test(x.label) && x.label[0] === label[0]);
    return [
      `Printer: ${p.name} (${model})${s.firmware ? `, firmware ${s.firmware}` : ''}`,
      `The error: ${error}`,
      `State now: ${s.state || 'unknown'}${s.jobName ? `, printing ${s.jobName} at ${s.progress ?? '?'}%${s.layer ? `, layer ${s.layer}${s.layers ? ` of ${s.layers}` : ''}` : ''}` : ''}`,
      (s.errors || []).length > 1 && `Other messages at the same time: ${s.errors.filter(e => e !== error).join('; ')}`,
      slot && `In slot ${label}: ${slot.type ? `${slot.name || slot.type} (${slot.type})${slot.remain != null ? `, about ${slot.remain}% left` : ''}${slot.tagged ? ', a Bambu spool with a tag' : ', no tag (not a Bambu spool or a refill)'}${slot.loaded ? ', loaded in the nozzle now' : ''}` : 'empty, as the printer reports it'}`,
      spool && `Print Bench's record of that spool: ${spool.name}, ${spool.brand || 'brand not given'} ${spool.material}, ${Math.round(spool.remaining)} of ${Math.round(spool.total)} g left${spool.empty ? `, empty spool weighs ${spool.empty} g` : ''}${spool.dried ? `, dried ${ago(Date.now() - spool.dried)} ago` : ', no drying noted'}`,
      others.length > 0 && `Other slots in the same AMS: ${others.map(x => `${x.label} ${x.name || x.type}`).join(', ')}`,
      humid !== undefined && `That AMS reports humidity ${humid}${humid <= 5 ? ' (on the 1 to 5 scale, 1 is driest)' : '%'}`,
      `This error on this printer before: ${before.length ? `${before.length} time${before.length === 1 ? '' : 's'}, last ${ago(Date.now() - before[0].at)} ago` : 'never seen by Print Bench'}${elsewhere ? `; also seen on ${elsewhere} other printer${elsewhere === 1 ? '' : 's'} here` : ''}`,
      `Maintenance logged: ${care.length ? care.map(c => `${c.name} ${ago(Date.now() - c.at)} ago${c.note ? ` (${c.note})` : ''}`).join('; ') : 'none'}`,
      jobs.length > 0 && `Last ${jobs.length} prints: ${jobs.filter(j => j.status === 'done').length} finished, ${jobs.filter(j => j.status === 'failed').length} failed${jobs.some(j => j.errors?.includes(key)) ? `, ${jobs.filter(j => j.errors?.includes(key)).length} of them with this error` : ''}`,
    ].filter(Boolean).join('\n');
  },
  /** Remembers when each error came, so "it keeps coming back" is known. Called with the printer's errors on each report. */
  noteErrors(printerId, errors) {
    const last = (this.errorsNow ??= new Map()).get(printerId) || new Set(), now = new Set(errors.map(errorKey)), fresh = errors.filter(e => !last.has(errorKey(e)));
    this.errorsNow.set(printerId, now);
    // A reconnect shows the same error again: that is not a new time.
    for (const e of fresh) if (!(Date.now() - (this.db.get('SELECT MAX(at) AS at FROM error_seen WHERE printer_id = ? AND key = ?', printerId, errorKey(e)).at || 0) < 10 * 60000)) this.db.run('INSERT INTO error_seen (printer_id, key, at) VALUES (?, ?, ?)', printerId, errorKey(e), Date.now());
    return fresh;
  },
  /** Asks Claude about one error. Kept for a month per error and printer model, unless asked again or with a question. */
  async helpWithError(printerId, error, { again = false, question = '', auto = false } = {}) {
    const p = this.printer(printerId), key = errorKey(error);
    error = String(error || '').replace(/\s+/g, ' ').trim().slice(0, 400); question = String(question || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!error) throw new UserError('Which error?');
    const kept = this.db.get('SELECT * FROM error_help WHERE key = ? AND model = ? ORDER BY id DESC LIMIT 1', key, p.model);
    const old = kept && JSON.parse(kept.data); // short answers from before the guides are only kept for alerts
    if (kept && !again && !question && Date.now() - kept.at < KEEP_MS && (auto || old.v === 2)) return { ...old, at: kept.at, cost: 0, kept: true };
    if (kept && Date.now() - kept.at < 60000) throw new UserError('The AI just looked at this error. Try again in a minute.', { status: 429 });
    if (auto && this.db.get('SELECT COUNT(*) AS n FROM error_help WHERE auto = 1 AND at > ?', Date.now() - 864e5).n >= AUTO_PER_DAY) return null;
    (this.helping ??= new Set());
    const busy = `${p.id}:${key}`;
    if (this.helping.has(busy)) throw new UserError('The AI is already looking at this error.', { status: 409 });
    this.helping.add(busy); this.changed();
    const used = { input: 0, output: 0, search: 0 };
    try {
      const { Anthropic, client } = await this.scout.client();
      const messages = [{ role: 'user', content: `${this.errorFacts(p.id, error)}\n\n${question ? `Their question: ${question}` : 'What does this mean for this printer, what do I do now, and how do I keep it from coming back?'}` }];
      let read = SOURCES;
      const tools = () => [
        ...(read.length ? [{ type: 'web_search_20260318', name: 'web_search', max_uses: 4, allowed_domains: read }, { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 3, allowed_domains: read }] : []),
        REPORT,
      ];
      let data = null, container, nudged = false;
      try {
        for (let turn = 0; turn < 6 && !data; turn++) {
          const send = () => client.beta.messages.create({ model: MODEL, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', system: SYSTEM,
            output_config: { effort: 'high' }, tools: tools(), messages, ...(container && { container }) });
          let r;
          try { r = await send(); } catch (e) {
            // A site can close itself to AI at any time. Go on without it, and without the web when none is left.
            const shut = turn === 0 && e instanceof Anthropic.BadRequestError ? Scout.closed(e, read) : [];
            if (!shut.length) throw e;
            read = read.filter(d => !shut.includes(d)); r = await send();
          }
          used.input += (r.usage?.input_tokens || 0) + (r.usage?.cache_creation_input_tokens || 0) + (r.usage?.cache_read_input_tokens || 0) * 0.1;
          used.output += r.usage?.output_tokens || 0; used.search += r.usage?.server_tool_use?.web_search_requests || 0;
          container = r.container?.id || container;
          if (r.stop_reason === 'refusal') throw new UserError('The AI would not answer this one.');
          const call = r.content.find(b => b.type === 'tool_use' && b.name === 'report_help');
          if (call) { data = call.input; break; }
          messages.push({ role: 'assistant', content: r.content });
          if (r.stop_reason === 'pause_turn') continue;
          if (r.stop_reason === 'max_tokens' || nudged) break;
          nudged = true; messages.push({ role: 'user', content: 'Now call report_help with your answer.' });
        }
      } catch (e) { throw Scout.failure(e, Anthropic); }
      if (!data) throw new UserError('The AI gave no answer back. Try again.', { status: 502 });
      const text = (v, n) => String(v || '').slice(0, n), web = u => { try { const x = new URL(u); return x.protocol === 'https:' && SOURCES.some(d => x.host === d || x.host.endsWith(`.${d}`)) ? x.href : ''; } catch { return ''; } };
      const clean = {
        error, summary: text(data.summary, 1200), meaning: text(data.meaning, 800), now: text(data.now, 800), resume: ['yes', 'after_fix', 'no', 'no_print'].includes(data.resume) ? data.resume : 'no_print',
        causes: (data.causes || []).slice(0, 4).map(c => ({ cause: text(c.cause, 200), likelihood: ['high', 'medium', 'low'].includes(c.likelihood) ? c.likelihood : 'low', why: text(c.why, 500) })),
        v: 2, time: text(data.time, 60), need: (data.need || []).slice(0, 8).map(x => text(x, 100)), safe: text(data.safe, 400), steps: cleanSteps(data.steps),
        prevent: (data.prevent || []).slice(0, 4).map(x => text(x, 300)),
        sources: (data.sources || []).map(x => ({ title: text(x.title, 120), url: web(x.url) })).filter(x => x.url).slice(0, 5),
      };
      const cost = Math.round(Scout.price({ input_tokens: used.input, output_tokens: used.output, server_tool_use: { web_search_requests: used.search } }) * 1000) / 1000;
      this.db.run('INSERT INTO error_help (key, model, printer_id, error, at, data, cost, auto, question) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', key, p.model, p.id, error, Date.now(), JSON.stringify(clean), cost, auto ? 1 : 0, question);
      return { ...clean, at: Date.now(), cost };
    } finally {
      const spent = Math.round(Scout.price({ input_tokens: used.input, output_tokens: used.output, server_tool_use: { web_search_requests: used.search } }) * 100) / 100;
      if (spent) this.scout.keep({ spent: Math.round(((this.scout.conf().spent || 0) + spent) * 100) / 100 });
      this.helping.delete(busy); this.changed();
    }
  },
  /** A new error, with AI tips switched on: help by itself, sent as an alert. Each error at most once a month per model. */
  async helpAfterError(printerId, error) {
    const ai = this.scout.view();
    if (!ai.ready || !ai.tips) return;
    try {
      const a = await this.helpWithError(printerId, error, { auto: true });
      if (!a) return;
      this.emit('alert', 'tips', `What to do: ${error.replace(/\s*\([0-9A-F_]+\)$/, '').slice(0, 80)}`, [a.now || a.summary, a.steps[0] && `First try: ${a.steps[0].step}.`].filter(Boolean).join(' '), printerId);
    } catch (e) { console.error(`Error help: ${e.message}`); }
  },
};
