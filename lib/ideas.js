// What to print next: Claude suggests ideas from the filament colors you have, what you searched for and looked at on MakerWorld,
// and what you printed before. Each idea comes with search words, which are looked up on MakerWorld, so every idea shows real models.
// Search history stays in Print Bench; it goes to Anthropic only when someone asks for ideas. Mixed into the Manager.
import { UserError } from './errors.js';
import { MODELS } from './models.js';
import { Scout } from './scout.js';

const MODEL = 'claude-opus-5-5', KEEP = 300;
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['note', 'ideas'],
  properties: {
    note: { type: 'string', description: 'One sentence on what you noticed about their colors and interests.' },
    ideas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'why', 'colors', 'search', 'printer'], properties: {
      title: { type: 'string', description: 'A short name for the idea, like "Two-tone desk organizer".' },
      why: { type: 'string', description: 'One or two sentences: why it suits them, naming the colors and the search or print it builds on.' },
      colors: { type: 'array', items: { type: 'string', description: 'A filament from their list, exactly as written there.' } },
      search: { type: 'string', description: 'Two to five words to search MakerWorld with, in English, that find good models for this idea.' },
      printer: { type: 'string', description: 'Which of their printers suits it best, as named in the list, or an empty string.' },
    } } },
  },
};
const SYSTEM = `You help someone with a few 3D printers decide what to print next. They have Bambu Lab printers with AMS units and a Snapmaker U1 with four tool heads, so prints with several colors are easy for them.
Suggest ideas that use the filament they actually have, in color combinations that look good together, and that build on what they said they want to print, saved for later, searched for, looked at and printed, without repeating what they already printed. At least four of the ideas must follow clearly from one of those. Never suggest what they are not interested in.
Mix useful things and fun things unless they ask for something specific. Mind the material: PETG, ASA or nylon for outdoor or sturdy parts, PLA for decor, TPU for flexible things.
Each idea needs search words that find it on MakerWorld. Keep it to 6 ideas.`;

const line = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export const ideas = {
  /** A MakerWorld search or a model someone opened, kept to make better suggestions. */
  noteSearch(person, kind, text) {
    text = line(text, 100);
    if (!text || this.prefs?.noHistory) return;
    const last = this.db.get('SELECT id, kind, text, at FROM searches WHERE person = ? ORDER BY id DESC LIMIT 1', person || '');
    if (last?.text === text) return;
    // The search box looks while you type, so "plan" on the way to "planter" is not a search of its own.
    if (kind === 'search' && last?.kind === 'search' && Date.now() - last.at < 60000 && text.toLowerCase().startsWith(last.text.toLowerCase())) { this.db.run('UPDATE searches SET text = ?, at = ? WHERE id = ?', text, Date.now(), last.id); return; }
    this.db.run('INSERT INTO searches (person, kind, text, at) VALUES (?, ?, ?, ?)', person || '', kind, text, Date.now());
    this.db.run('DELETE FROM searches WHERE id <= (SELECT id FROM searches ORDER BY id DESC LIMIT 1 OFFSET ?)', KEEP);
  },
  searchHistory(person) {
    return this.db.all('SELECT kind, text, at FROM searches WHERE person = ? ORDER BY id DESC LIMIT 60', person || '');
  },
  forgetSearches(person) { this.db.run('DELETE FROM searches WHERE person = ?', person || ''); this.db.run("DELETE FROM settings WHERE key = ?", `ideas:${person || ''}`); this.changed(); },

  /** The filament on hand, by color: spools with something left, and what is loaded in the printers. */
  colorsOnHand() {
    const out = new Map(), add = (name, material, hex, grams, where) => {
      const key = `${name}|${material}`.toLowerCase();
      const o = out.get(key) || out.set(key, { name: line(name, 60), material, hex: hex || '', grams: 0, where: new Set() }).get(key);
      o.grams += grams || 0; if (where) o.where.add(where);
    };
    for (const s of this.db.all('SELECT s.*, p.name AS printer FROM spools s LEFT JOIN printers p ON p.id = s.printer_id WHERE s.remaining > 30')) add(s.name, s.material, s.color, s.remaining, s.printer ? `in ${s.printer}` : '');
    for (const p of this.db.all('SELECT id, name FROM printers')) for (const x of this.drivers.get(p.id)?.status?.slots || []) if (x.type) add(x.name || x.type, x.type, x.color, 0, `loaded in ${p.name} ${x.label}`);
    return [...out.values()].map(o => ({ ...o, where: [...o.where] })).slice(0, 40);
  },
  /** What Claude is told, in plain text. */
  ideaFacts(person, b = {}) {
    const colors = this.colorsOnHand().filter(c => !b.colors?.length || b.colors.includes(c.name));
    const history = this.searchHistory(person), jobs = this.db.all('SELECT name, status FROM jobs ORDER BY started DESC LIMIT 25');
    const picks = kind => this.db.all('SELECT title FROM picks WHERE person = ? AND kind = ? ORDER BY id DESC LIMIT 20', person || '', kind).map(x => x.title).join('; ');
    const printers = this.db.all('SELECT name, model FROM printers').map(p => `${p.name} (${MODELS[p.model]?.name || p.model})`);
    return [
      `Their printers: ${printers.join(', ') || 'none added yet'}`,
      `Filament on hand: ${colors.length ? colors.map(c => `${c.name} (${c.material}${c.hex ? `, ${c.hex}` : ''}${c.grams ? `, ${Math.round(c.grams)} g` : ''}${c.where.length ? `, ${c.where.join(', ')}` : ''})`).join('; ') : 'not recorded'}`,
      history.some(x => x.kind === 'search') && `Searched MakerWorld for: ${[...new Set(history.filter(x => x.kind === 'search').map(x => x.text))].slice(0, 30).join('; ')}`,
      history.some(x => x.kind === 'model') && `Models they opened: ${[...new Set(history.filter(x => x.kind === 'model').map(x => x.text))].slice(0, 20).join('; ')}`,
      picks('want') && `They said they want to print: ${picks('want')}`,
      picks('later') && `Models they saved to print later: ${picks('later')}`,
      picks('off') && `Not interested in: ${picks('off')}`,
      jobs.length > 0 && `Printed lately: ${[...new Set(jobs.map(j => j.name))].join('; ')}`,
      b.wish && `What they have in mind: ${line(b.wish, 200)}`,
    ].filter(Boolean).join('\n');
  },
  lastIdeas(person) { const r = this.db.get('SELECT value FROM settings WHERE key = ?', `ideas:${person || ''}`); try { return r ? JSON.parse(r.value) : null; } catch { return null; } },
  /** Asks Claude for ideas, then finds models for each on MakerWorld. */
  async suggestPrints(person, b = {}, makerworld) {
    const last = this.lastIdeas(person);
    if (last && Date.now() - last.at < 60000) throw new UserError('Ideas were just made. Try again in a minute.', { status: 429 });
    (this.ideating ??= new Set());
    if (this.ideating.has(person || '')) throw new UserError('Claude is already thinking of ideas.', { status: 409 });
    this.ideating.add(person || '');
    try {
      const { Anthropic, client } = await this.scout.client();
      let r;
      try {
        r = await client.beta.messages.create({ model: MODEL, max_tokens: 8000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', system: SYSTEM,
          output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } }, messages: [{ role: 'user', content: this.ideaFacts(person, b) }] });
      } catch (e) { throw Scout.failure(e, Anthropic); }
      if (r.stop_reason === 'refusal') throw new UserError('Claude would not answer this one.');
      let data;
      try { data = JSON.parse(r.content.find(x => x.type === 'text')?.text || ''); } catch { throw new UserError('Claude gave an answer that could not be read. Try again.', { status: 502 }); }
      const known = new Map(this.colorsOnHand().map(c => [c.name.toLowerCase(), c]));
      const list = (data.ideas || []).slice(0, 6).map(i => ({ title: line(i.title, 80), why: line(i.why, 400), search: line(i.search, 60), printer: line(i.printer, 40),
        colors: (i.colors || []).map(c => known.get(String(c).toLowerCase())).filter(Boolean).slice(0, 4).map(c => ({ name: c.name, hex: c.hex, material: c.material })) })).filter(i => i.title && i.search);
      // Real models for each idea. A search MakerWorld can't answer leaves that idea with its search words only.
      await Promise.all(list.map(async i => { try { i.models = (await makerworld.search({ q: i.search })).models.slice(0, 4); } catch { i.models = []; } }));
      const cost = Math.round(Scout.price(r.usage) * 1000) / 1000, out = { at: Date.now(), note: line(data.note, 300), ideas: list, cost, wish: line(b.wish, 200) };
      this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', `ideas:${person || ''}`, JSON.stringify(out));
      this.scout.keep({ spent: Math.round(((this.scout.conf().spent || 0) + cost) * 100) / 100 });
      return out;
    } finally { this.ideating.delete(person || ''); }
  },
};
