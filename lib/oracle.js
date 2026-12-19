// Ask your workshop: plain questions answered from the real queue, spools and history. The sums are done here, never by the
// AI. Only a question the app can't read goes to Claude, with the facts, when there is a key for it. Mixed into the Manager.
import { UserError } from './errors.js';
import { baseName, MODELS } from './models.js';
import { Scout } from './scout.js';
import { costs, priced, money } from '../public/cost.js';
import { family, colorName } from '../public/match.js';
import { failurePatterns } from '../public/patterns.js';
import { local, wall } from '../public/planday.js';
import { readQuestion, wordsOf, alike, DAYS } from './question.js';

const MODEL = 'claude-opus-5-5', HOUR = 36e5, DAY = 864e5, MOST = 200;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const weigh = g => (g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${Math.round(g)} g`);
const took = s => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const ABOUT_FILE = ['finish', 'cost', 'best'];

const SCHEMA = { type: 'object', additionalProperties: false, required: ['kind', 'file', 'count', 'material', 'color', 'by', 'answer'], properties: {
  kind: { type: 'string', enum: ['finish', 'stock', 'cost', 'best', 'free', 'fails', 'next', 'other'], description: 'finish: can some number of a thing be printed, or by when. stock: how much of a filament there is. cost: what printing a thing costs. best: which printer suits a thing. free: when a printer or everything is done. fails: what fails. next: what to print now. other: anything else.' },
  file: { type: 'string', description: 'The file meant, exactly as in the list, or an empty string.' }, count: { type: 'integer', description: 'How many, or 0.' }, material: { type: 'string' }, color: { type: 'string' },
  by: { type: 'string', description: 'The deadline as YYYY-MM-DDTHH:MM in their local time, or an empty string.' },
  answer: { type: 'string', description: 'Only for kind other: the answer in at most four short sentences, from the facts alone. Say so when the facts do not answer it. Empty otherwise.' } } };
const SYSTEM = `You read a question someone asks about their own 3D printing workshop and sort it into one of the kinds. For every kind but "other" the app does the sums itself, so leave the answer empty then. For "other", answer only from the facts given. Never make up numbers, dates or files.`;

export const oracle = {
  /** The file someone means by a few words. At least half of them have to be in its name or in the names of its objects. */
  findFile(list, { words, material, color }) {
    if (!words.length) return null;
    return list.map(f => {
      const all = [...new Set([...wordsOf(f.name), ...f.meta.plates.flatMap(p => (p.objects || []).flatMap(o => wordsOf(o.name)))])], hit = words.filter(w => all.some(x => alike(x, w))).length, fil = f.meta.plates.flatMap(p => p.filaments);
      return { f, hit, score: hit / words.length * 10 + hit / Math.max(1, wordsOf(f.name).length) + (material && fil.some(x => family(x.type) === family(material)) ? 1.5 : 0) + (color && fil.some(x => colorName(x.color).toLowerCase().includes(color)) ? 0.3 : 0) };
    }).filter(r => r.hit && r.hit >= words.length / 2).sort((a, b) => b.score - a.score || a.f.name.length - b.f.name.length || b.f.added - a.f.added)[0]?.f || null;
  },
  /** Filament of a kind on every spool, and what the queue will take of it. */
  onHand(material, color) {
    const ok = (m, c) => (!material || family(m) === family(material)) && (!color || colorName(c).toLowerCase().includes(color)), files = new Map(this.fileList().map(f => [f.id, f]));
    const spools = this.db.all('SELECT * FROM spools ORDER BY remaining DESC').filter(s => ok(s.material, s.color)); let queued = 0;
    const take = (id, plate, n) => { for (const x of files.get(id)?.meta.plates.find(p => p.index === plate)?.filaments || []) if (ok(x.type, x.color)) queued += (x.grams || 0) * n; };
    for (const w of this.db.all('SELECT file_id, plate, copies FROM waiting WHERE approved = 1')) take(w.file_id, w.plate, w.copies);
    for (const j of this.db.all("SELECT file_id, plate FROM jobs WHERE status IN ('queued', 'sending', 'sent', 'starting', 'printing') AND file_id IS NOT NULL")) take(j.file_id, j.plate, 1);
    return { spools, left: spools.reduce((a, s) => a + s.remaining, 0), queued };
  },

  /** { title, lines, yes (true, false or null), go?, compare?, queue?, ai? } */
  async askWorkshop(text, { tz = 'UTC' } = {}, now = Date.now()) {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300); if (text.length < 3) throw new UserError('Type a question first.');
    try { local(tz, now); } catch { tz = 'UTC'; }
    const printers = this.db.all('SELECT * FROM printers ORDER BY id'), files = this.fileList(), q = readQuestion(text, { tz, printers, now }), needs = ABOUT_FILE.includes(q.kind), file = needs ? this.findFile(files, q) : null;
    if (q.kind && (!needs || file)) return this.answerOf({ ...q, file }, { tz, now, printers });
    const ai = this.scout.view().ready;
    if (ai) { const r = await this.askClaude(text, { tz, now, printers, files }); if (r) return r; }
    if (needs) return { title: `No file here matches "${q.words.join(' ')}".`, lines: ['Use a word from the name of the file, or add the sliced file first.'], yes: null, go: 'files' };
    return { title: 'That is not something I can work out.', yes: null, lines: ['I can tell you whether something is done in time, how much filament you have, what a print costs, which printer suits it, when printers are free, what fails most and what to start next.', ...(ai ? [] : ['With an Anthropic API key (under Shop, Deals), Claude also answers other questions from your own data.'])] };
  },

  answerOf(q, ctx) {
    const { tz, now, printers } = ctx, nameOf = id => printers.find(p => p.id === id)?.name || '';
    const at = t => {
      const l = local(tz, t), n = local(tz, now), gap = Math.round((Date.UTC(l.y, l.m - 1, l.d) - Date.UTC(n.y, n.m - 1, n.d)) / DAY), hour = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(t);
      return gap === 0 ? `today at ${hour}` : gap === 1 ? `tomorrow at ${hour}` : gap < 7 ? `${DAYS[l.wd][0].toUpperCase()}${DAYS[l.wd].slice(1)} at ${hour}` : `${new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' }).format(t)} at ${hour}`;
    };
    if (q.kind === 'stock') {
      const { spools, left, queued } = this.onHand(q.material, q.color), what = [q.color, q.material].filter(Boolean).join(' ');
      if (!spools.length) return { title: `There is no ${what} on your spool list.`, lines: [], yes: false, go: 'filament' };
      return { title: `You have ${weigh(left)} of ${what}, on ${plural(spools.length, 'spool')}.`, yes: null, go: 'filament',
        lines: [queued > 0 && `The queue will use ${weigh(queued)}, which leaves ${weigh(Math.max(0, left - queued))}.`, ...spools.slice(0, 4).map(s => `${s.name}: ${weigh(s.remaining)}, ${s.printer_id ? `in ${nameOf(s.printer_id)}` : s.place || 'on the shelf'}`)].filter(Boolean) };
    }
    if (q.kind === 'fails') {
      const f = failurePatterns(this.pastRows(), { days: 180, printer: q.printer }, this.printerNames(), now), hit = f.list, name = x => (x.what === 'length' ? 'Long prints' : x.name);
      return { title: !f.judged ? 'No prints have ended yet.' : hit.length ? `${name(hit[0])}: ${hit[0].f} of ${hit[0].n} failed.` : 'Nothing fails clearly more often than the rest.', yes: null, go: 'stats',
        lines: [f.judged > 0 && `In all, ${f.failed} of ${f.judged} prints failed in the last 180 days.`, ...hit.slice(0, 3).map(x => `${name(x)}: ${x.rate}% fail, against ${x.rest}% for the rest. ${x.advice}`)].filter(Boolean) };
    }
    if (q.kind === 'next') {
      const { steps } = this.dayPlan(now), go = steps.filter(s => s.at <= now + 600000), next = steps.find(s => s.at > now + 600000);
      return { title: go.length ? `Start ${go[0].name} on ${nameOf(go[0].printer)}.` : next ? `Nothing right now. Next is ${next.name} on ${nameOf(next.printer)}, ${at(next.at)}.` : 'Nothing is waiting in the queue.', yes: null, go: go.length || next ? 'queue/day' : 'queue',
        lines: go.slice(0, 5).map(s => `${nameOf(s.printer)}: ${s.clear ? `take off ${s.clear}, ` : ''}${s.load.length ? `load ${s.load.join(' and ')}, ` : ''}start ${s.name}${s.sure ? `, done ${at(s.to)}` : ''}`) };
    }
    if (q.kind === 'free') {
      const plan = this.dayPlan(now, { hours: 24 * 14, cheap: false });
      if (q.printer) {
        const bars = plan.bars[q.printer] || [], cur = bars.find(b => b.kind === 'now'), last = bars.at(-1), name = nameOf(q.printer), go = `printer/${q.printer}`;
        if (!bars.length) return { title: `${name} has nothing to do now.`, lines: [], yes: null, go };
        return { title: cur ? `${name} finishes ${cur.name} ${at(cur.to)}.` : `${name} is not printing now.`, lines: [bars.length > (cur ? 1 : 0) && `With what is planned on it after that, it is done ${at(last.to)}.`].filter(Boolean), yes: null, go };
      }
      const ends = Object.entries(plan.bars).filter(([, b]) => b.length).map(([id, b]) => [nameOf(+id), Math.max(...b.map(x => x.to))]).sort((a, b) => a[1] - b[1]);
      if (!ends.length) return { title: 'Nothing is printing or waiting.', lines: [], yes: null, go: 'queue' };
      return { title: `Everything could be done ${at(ends.at(-1)[1])}.`, yes: null, go: 'queue/day', lines: [...ends.map(([n, t]) => `${n}: ${at(t)}`), ...plan.lost.slice(0, 3).map(x => `Not counted: ${x.name}, because ${x.why}.`), this.hoursNote(plan.conf)] };
    }

    // The rest is about one file. The plate with most of what was asked for on it counts.
    const f = q.file, name = baseName(f.name), hits = p => (p.objects || []).filter(o => wordsOf(o.name).some(x => q.words.some(w => alike(x, w)))).length;
    const pl = [...f.meta.plates].sort((a, b) => hits(b) - hits(a))[0], per = Math.max(1, hits(pl)), compare = { file: f.id, plate: pl.index };
    if (q.kind === 'best') {
      const a = this.adviceFor(f.id, pl.index, now), b = a.printers.find(x => x.id === a.best);
      return { title: b ? `${b.name} for ${name}.` : `No printer can run ${name} now.`, yes: null, compare, lines: [a.why, ...a.printers.slice(0, 5).map(x => (x.ok ? `${x.name}: ${x.seconds ? took(x.seconds) : 'time not stated'}${x.cost ? `, ${money(this.prefs, x.cost)}` : ''}, ${x.rate}% likely to come out well` : `${x.name}: ${x.why.toLowerCase()}`))].filter(Boolean) };
    }
    const count = q.count || 1, prints = Math.ceil(count / per), want = Math.min(prints, MOST), grams = (pl.grams || 0) * prints;
    if (q.kind === 'cost') {
      if (!priced(this.prefs)) return { title: 'Fill in your prices first.', lines: ['Under Settings, Costs: filament per kilogram, and electricity if you like.'], yes: null, go: 'setup' };
      const p = printers.find(x => this.canRun(x, f)), one = costs(this.prefs, { grams: pl.grams, seconds: pl.seconds * ((p && this.paceOf(p.id)?.pace) || 1), printer: p?.id });
      return { title: `${count} × ${name} ${count === 1 ? 'costs' : 'cost'} about ${money(this.prefs, one.total * prints)}.`, yes: null, compare,
        lines: [per > 1 && `${per} on a plate, so ${plural(prints, 'print')}.`, `Filament ${money(this.prefs, one.filament * prints)} for ${weigh(grams)}, power ${money(this.prefs, one.power * prints)}${one.machine ? `, wear ${money(this.prefs, one.machine * prints)}` : ''}.`, (this.prefs.labor || this.prefs.markup) && 'Your time and markup are not in this. A quote from a project counts those.'].filter(Boolean) };
    }

    // Can it be done, and by when: the day planner, with these prints added to the real queue.
    const ways = this.versionsOf(f).map(v => this.wayOf(v, v.meta.plates.some(x => x.index === pl.index) ? pl.index : v.meta.plates[0].index)).filter(o => o?.fits.size);
    if (!ways.length) return { title: `None of your printers can run ${name}.`, lines: ['Slice it again for one of them.'], yes: false, go: 'files' };
    const by = q.by, sliced = [...new Set(pl.filaments.map(x => x.type).filter(Boolean))], other = !!q.material && !sliced.some(t => family(t) === family(q.material)), type = q.material || sliced[0] || '';
    const hours = Math.min(24 * 30, Math.max(48, by ? (by - now) / HOUR + 72 : 24 * 14)), plan = this.dayPlan(now, { hours, cheap: false, extra: [{ key: 'ask', name, copies: want, due: by, options: other ? ways.map(o => ({ ...o, types: [q.material] })) : ways }] });
    const mine = plan.steps.filter(s => s.key === 'ask'), end = mine.length ? Math.max(...mine.map(s => s.to)) : 0, inTime = by ? mine.filter(s => s.to <= by).length : mine.length;
    const one = pl.filaments.length === 1 || !!q.material || !!q.color, stock = this.onHand(type, q.color), what = [q.color, type].filter(Boolean).join(' '), short = one && grams > 0 && stock.left < grams, unsure = !(pl.seconds > 0), ok = !unsure && !short && mine.length >= want && (!by || end <= by);
    const label = `${count} × ${name}`, lines = []; let title;
    if (unsure) title = `The file of ${name} does not say how long it takes, so I can't tell.`;
    else if (!mine.length) title = `No, there is no way to start ${name} now.`;
    else if (ok) title = `${by ? 'Yes. ' : ''}${label} can be done ${at(end)}.`;
    else if (short) title = `${by ? 'No' : 'Not yet'}: there is not enough ${what}.`;
    else title = `No. ${by ? `By then you would have ${Math.min(count, inTime * per)} of ${count}${mine.length >= want ? `. All of them ${at(end)}` : ''}.` : `Only ${Math.min(count, mine.length * per)} of ${count} fit in the next ${Math.round(hours / 24)} days.`}`;
    if (!unsure && mine.length) lines.push(`${prints === 1 ? 'One print' : `${prints} prints`} of about ${took(pl.seconds)}${per > 1 ? `, with ${per} on each` : ''}, on ${[...new Set(mine.map(s => nameOf(s.printer)))].join(', ')}.`);
    if (one && grams > 0) lines.push(stock.spools.length ? `${prints === 1 ? 'It takes' : 'They take'} ${weigh(grams)}. You have ${weigh(stock.left)} of ${what}${stock.queued > 0 ? `, and the queue will use ${weigh(stock.queued)} of it` : ''}.${!short && stock.left - stock.queued < grams ? ' That is not enough for both.' : ''}` : `${prints === 1 ? 'It takes' : 'They take'} ${weigh(grams)}, and there is no ${what} on your spool list.`);
    if (one && !short && stock.spools.length && Math.max(...stock.spools.map(s => s.remaining)) < pl.grams) lines.push('No single spool has enough for one print, so you would change spools on the way.');
    if (other) lines.push(`The file is sliced for ${sliced.join(' and ') || 'something else'}. Slice it again for ${q.material}; the time and weight here are from the file as it is.`);
    const load = [...new Set(mine.filter(s => s.load.length).map(s => `${s.load.join(' and ')} in ${nameOf(s.printer)}`))]; if (load.length) lines.push(`Load ${load.join(', and ')} first.`);
    const on = mine[0] && this.adviceFor(f.id, pl.index, now).printers.find(x => x.id === mine[0].printer);
    if (on?.rate < 90) lines.push(`About ${on.rate}% of prints like it come out well on ${on.name}${prints > 2 ? `, so count on ${plural(Math.max(1, Math.round(prints * (1 - on.rate / 100))), 'extra print')}` : ''}.`);
    if (by && ok && by - end < 3 * HOUR) lines.push('That is tight: one failed print and it is late.');
    const before = new Set(plan.late.length > 0 ? this.dayPlan(now, { hours, cheap: false }).late.map(s => s.key) : []), after = plan.late.find(s => s.key !== 'ask' && !before.has(s.key)); if (after) lines.push(`${after.name}, which is due ${at(after.due)}, would be late.`);
    const no = printers.filter(p => !p.is_out && !ways.some(o => o.fits.has(p.id))); if (!ok && !short && mine.length && no.length) lines.push(`It is not sliced for ${no.map(p => p.name).join(', ')}. Sliced for those too, it goes faster.`);
    lines.push(this.hoursNote(plan.conf));
    return { title, lines, yes: unsure ? null : by || short || !mine.length ? ok : null, compare, ...(mine.length && !other && prints <= 50 && { queue: [...Map.groupBy(mine, s => `${s.file}/${s.plate}`).values()].map(l => ({ fileId: l[0].file, plate: l[0].plate, copies: l.length, due: by })) }) };
  },
  hoursNote(conf) { return conf.on ? 'Counted with the hours you are home, as set in the day plan.' : 'This assumes someone can change prints at any hour. Set your hours in the day plan for a truer answer.'; },

  /** What Claude is told: names and numbers of this workshop, nothing about who asks. */
  askFacts({ tz, now, printers, files }) {
    const l = local(tz, now), two = n => String(n).padStart(2, '0'), state = p => { const s = this.drivers.get(p.id)?.status || {}; return `${p.name} (${MODELS[p.model].name}, ${p.is_out ? 'out of service' : !s.online ? 'offline' : s.state}${s.remaining > 0 ? `, ${took(s.remaining)} left` : ''}; loaded: ${(s.slots || []).filter(x => x.type).map(x => `${colorName(x.color)} ${x.type}`.trim()).join(', ') || 'not known'})`; };
    const plates = f => f.meta.plates.slice(0, 4).map(p => `plate ${p.index}: ${took(p.seconds || 0)}, ${Math.round(p.grams || 0)} g ${[...new Set(p.filaments.map(x => x.type))].join('+')}${p.objects?.length ? `, ${p.objects.length} objects` : ''}`).join('; ');
    return [
      `Now: ${l.y}-${two(l.m)}-${two(l.d)} ${two(l.h)}:${two(l.min)}, ${DAYS[l.wd]}`, `Printers: ${printers.map(state).join('; ') || 'none'}`,
      `Files: ${files.slice(0, 120).map(f => `${f.name} [${f.meta.printerModel || 'any'}; ${plates(f)}]`).join(' | ') || 'none'}`,
      `Spools: ${this.db.all('SELECT * FROM spools ORDER BY name LIMIT 80').map(s => `${s.name} (${s.material}, ${colorName(s.color)}, ${Math.round(s.remaining)} g)`).join('; ') || 'none'}`,
      `Planned next 48 hours: ${this.dayPlan(now).steps.slice(0, 30).map(s => `${s.name} on ${printers.find(p => p.id === s.printer)?.name}`).join('; ') || 'nothing'}`,
      `Last prints: ${this.db.all('SELECT j.name, j.status, j.reason, p.name AS printer, j.ended FROM jobs j JOIN printers p ON p.id = j.printer_id WHERE j.ended IS NOT NULL ORDER BY j.ended DESC LIMIT 40').map(j => `${j.name} on ${j.printer}: ${j.status}${j.reason ? ` (${j.reason})` : ''}, ${Math.round((now - j.ended) / DAY)} days ago`).join('; ') || 'none'}`,
      `Projects: ${this.projectList().filter(p => !p.closed).slice(0, 20).map(p => `${p.name}: ${p.parts.map(x => `${x.done} of ${x.need} done`).join(', ') || 'no parts'}`).join('; ') || 'none'}`,
    ].join('\n');
  },
  async askClaude(text, ctx) {
    if (this.asking) throw new UserError('Another question is being answered. Try again in a moment.', { status: 409 });
    this.asking = true;
    try {
      const { Anthropic, client } = await this.scout.client(); let r, d;
      try {
        r = await client.beta.messages.create({ model: MODEL, max_tokens: 8000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', system: SYSTEM,
          output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } }, messages: [{ role: 'user', content: `${this.askFacts(ctx)}\n\nTheir question: ${text}` }] });
      } catch (e) { throw Scout.failure(e, Anthropic); }
      const cost = Math.round(Scout.price(r.usage) * 1000) / 1000; this.scout.keep({ spent: Math.round(((this.scout.conf().spent || 0) + cost) * 100) / 100 });
      if (r.stop_reason === 'refusal') throw new UserError('The AI would not answer this one.');
      try { d = JSON.parse(r.content.find(b => b.type === 'text')?.text || ''); } catch { throw new UserError('The AI gave an answer that could not be read.', { status: 502 }); }
      if (!SCHEMA.properties.kind.enum.includes(d.kind) || d.kind === 'other') return d.answer ? { title: String(d.answer).slice(0, 900), lines: [], yes: null, ai: true, cost } : null;
      const file = ctx.files.find(f => f.name === d.file) || null; if (ABOUT_FILE.includes(d.kind) && !file) return null;
      const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d)/.exec(d.by || ''), who = ctx.printers.find(p => text.toLowerCase().includes(p.name.toLowerCase()));
      return { cost, ...this.answerOf({ kind: d.kind, count: Math.max(0, Math.min(9999, +d.count || 0)), words: wordsOf(text), material: String(d.material || '').toUpperCase().slice(0, 20), color: String(d.color || '').toLowerCase().slice(0, 20), by: m ? wall(ctx.tz, +m[1], +m[2], +m[3], m[4]) : null, printer: who?.id || 0, file }, ctx) };
    } finally { this.asking = false; }
  },
};
