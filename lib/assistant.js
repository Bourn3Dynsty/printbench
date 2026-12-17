// AI assistants (Claude and others that speak MCP, the Model Context Protocol): they read what the printers are doing,
// the queue, files, history and spools, and with a key that allows it pause, resume, stop, switch the light or queue a file.
// One POST endpoint, /mcp, answering JSON-RPC 2.0. A key from Settings is the only way in, so a website can't use it.
import fs from 'node:fs';
import { UserError } from './errors.js';
import { MODELS } from './models.js';

const PKG = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const ACTIVE = new Set(['printing', 'paused', 'preparing']);
const str = (d, extra = {}) => ({ type: 'string', description: d, ...extra });
const num = (d, extra = {}) => ({ type: 'integer', description: d, ...extra });
const PRINTER = { printer: str('The printer: its name, or its id from list_printers.') };
const obj = (props = {}, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });

const READ = [
  ['list_printers', 'Every printer: whether it is online, what it is doing, progress and time left, temperatures, and the filament in each slot.', obj()],
  ['get_printer', 'One printer in detail: state, current print, progress, time left, temperatures, errors it reports, filament slots and what is queued for it.', obj(PRINTER, ['printer'])],
  ['list_queue', 'What is queued, per printer, and what waits for any printer that fits.', obj()],
  ['list_history', 'Prints that ended, newest first: result, why it failed if someone said, printer, time and filament.', obj({ limit: num('How many, 1 to 100. Default 20.', { minimum: 1, maximum: 100 }), result: str('Only these: done, failed, cancelled.', { enum: ['done', 'failed', 'cancelled'] }) })],
  ['list_files', 'Sliced files that can be printed, with their plates, print time, filament and the printer they were sliced for.', obj({ search: str('Only files whose name has these words.') })],
  ['list_spools', 'The filament on hand: material, color, brand, grams left and where each spool is.', obj({ low_only: { type: 'boolean', description: 'Only spools running low.' } })],
];
const CONTROL = [
  ['pause_print', 'Pause the print on a printer.', obj(PRINTER, ['printer'])],
  ['resume_print', 'Resume a paused print.', obj(PRINTER, ['printer'])],
  ['stop_print', 'Stop (cancel) the print on a printer. It can not be resumed. Only do this when the person asked for it.', obj({ ...PRINTER, confirm: { type: 'boolean', description: 'Must be true: the person asked to stop this print.' } }, ['printer', 'confirm'])],
  ['set_light', 'Switch the chamber light on or off.', obj({ ...PRINTER, on: { type: 'boolean', description: 'true for on.' } }, ['printer', 'on'])],
  ['queue_file', 'Add a sliced file to the queue. Nothing starts by itself: someone checks the bed and presses Start.', obj({ file_id: num('The file id from list_files.'), printer: str('A printer, or leave out for any printer that fits.'), plate: num('Plate number. Default 1.', { minimum: 1 }), copies: num('How many. Default 1.', { minimum: 1, maximum: 20 }) }, ['file_id'])],
];
const tool = ([name, description, inputSchema], control) => ({ name, description, inputSchema, annotations: { readOnlyHint: !control, destructiveHint: name === 'stop_print', openWorldHint: false } });
export const assistantTools = control => [...READ.map(t => tool(t, false)), ...(control ? CONTROL.map(t => tool(t, true)) : [])];

const round = x => (typeof x === 'number' ? Math.round(x) : null);
const temp = x => (x ? { now: round(x.temp), target: round(x.target || 0) } : null);
const slotsOf = s => (s.slots || []).map(x => ({ slot: x.label, material: x.type || null, name: x.name || null, color: x.color || null, left_percent: x.remain ?? null, in_use: !!x.used }));

export const assistant = {
  /** A printer by id or name, as a person would write it. */
  aiPrinter(v) {
    const all = this.db.all('SELECT id, name, model FROM printers ORDER BY id'), t = String(v ?? '').trim().toLowerCase();
    const p = all.find(x => String(x.id) === t) || all.find(x => x.name.toLowerCase() === t) || (t && all.filter(x => x.name.toLowerCase().includes(t)).length === 1 && all.find(x => x.name.toLowerCase().includes(t)));
    if (!p) throw new UserError(`No printer is called "${String(v ?? '').slice(0, 40)}". These are: ${all.map(x => x.name).join(', ')}.`);
    return p;
  },
  aiPrinterView(p, more) {
    const s = this.drivers.get(p.id)?.status || {}, busy = ACTIVE.has(s.state);
    return {
      id: p.id, name: p.name, model: MODELS[p.model]?.name || p.model, online: !!s.online, state: s.state || 'unknown',
      print: busy ? s.jobName || null : null, progress_percent: busy ? round(s.progress) : null, minutes_left: busy && s.remaining > 0 ? Math.round(s.remaining / 60) : null,
      nozzle: temp(s.nozzle), bed: temp(s.bed), chamber: temp(s.chamber), light: typeof s.light === 'boolean' ? s.light : null, filament: slotsOf(s),
      ...(more && { layer: s.layer ?? null, layers: s.layers ?? null, errors: (s.errors || []).map(e => (typeof e === 'string' ? e : e.text || e.code)).slice(0, 10), out_of_use: !!p.is_out,
        queued: this.db.all(`SELECT id, name, plate FROM jobs WHERE printer_id = ? AND status = 'queued' ORDER BY position, id LIMIT 20`, p.id) }),
    };
  },
  async aiCall(name, a, key) {
    const control = key.kind === 'assistant-control';
    if (CONTROL.some(([n]) => n === name) && !control) throw new UserError('This key may only read. Make a key that may control printers, under Settings, Slicers and other programs.');
    switch (name) {
      case 'list_printers': return { printers: this.db.all('SELECT * FROM printers ORDER BY id').map(p => this.aiPrinterView(p)) };
      case 'get_printer': return this.aiPrinterView(this.db.get('SELECT * FROM printers WHERE id = ?', this.aiPrinter(a.printer).id), true);
      case 'list_queue': return {
        queued: this.db.all(`SELECT j.id, j.name, j.plate, p.name AS printer FROM jobs j JOIN printers p ON p.id = j.printer_id WHERE j.status = 'queued' ORDER BY p.id, j.position, j.id LIMIT 100`),
        waiting_for_any_printer: this.db.all('SELECT w.id, f.name, w.plate, w.copies, w.note FROM waiting w JOIN files f ON f.id = w.file_id ORDER BY w.id LIMIT 100'),
      };
      case 'list_history': {
        const n = Math.min(Math.max(parseInt(a.limit) || 20, 1), 100), only = ['done', 'failed', 'cancelled'].includes(a.result) ? a.result : null;
        return { prints: this.db.all(`SELECT j.id, j.name, j.status AS result, j.reason AS why, j.progress, j.grams, j.started, j.ended, p.name AS printer FROM jobs j JOIN printers p ON p.id = j.printer_id
          WHERE j.status IN ('done', 'failed', 'cancelled') ${only ? 'AND j.status = ?' : ''} ORDER BY j.ended DESC LIMIT ?`, ...(only ? [only] : []), n).map(j => ({
          id: j.id, name: j.name, result: j.result, why: j.why || null, printer: j.printer, ended: j.ended ? new Date(j.ended).toISOString() : null,
          minutes: j.started && j.ended ? Math.round((j.ended - j.started) / 60000) : null, grams: j.grams ? Math.round(j.grams * j.progress / 100) : null })) };
      }
      case 'list_files': {
        const words = String(a.search || '').toLowerCase().split(/\s+/).filter(Boolean);
        return { files: this.fileList().filter(f => words.every(w => f.name.toLowerCase().includes(w))).slice(0, 100).map(f => ({
          id: f.id, name: f.name, folder: f.folder || null, sliced_for: f.meta.printerModel || null,
          plates: f.meta.plates.map(p => ({ plate: p.index, minutes: p.seconds ? Math.round(p.seconds / 60) : null, grams: p.grams ? Math.round(p.grams) : null, filament: (p.filaments || []).map(x => [x.type, x.color].filter(Boolean).join(' ')) })) })) };
      }
      case 'list_spools': {
        const low = this.prefs.lowSpool || 200;
        return { spools: this.db.all('SELECT id, name, brand, material, color, remaining, total, place FROM spools ORDER BY id').filter(s => !a.low_only || s.remaining <= low)
          .map(s => ({ id: s.id, name: s.name, brand: s.brand || null, material: s.material, color: s.color, grams_left: Math.round(s.remaining), of: Math.round(s.total), place: s.place || null })) };
      }
      case 'pause_print': case 'resume_print': case 'stop_print': {
        const p = this.aiPrinter(a.printer), action = name.split('_')[0];
        if (action === 'stop' && a.confirm !== true) throw new UserError('Stopping can not be undone. Ask the person first, then call again with confirm: true.');
        const st = this.drivers.get(p.id)?.status;
        if (action === 'pause' && st?.state !== 'printing') throw new UserError(`${p.name} is not printing (it is ${st?.state || 'unknown'}).`);
        if (action === 'resume' && st?.state !== 'paused') throw new UserError(`${p.name} is not paused (it is ${st?.state || 'unknown'}).`);
        if (action === 'stop' && !ACTIVE.has(st?.state)) throw new UserError(`${p.name} has nothing to stop (it is ${st?.state || 'unknown'}).`);
        await this.control(p.id, action);
        this.note(`${key.name} (AI assistant)`, `${{ pause: 'Paused', resume: 'Resumed', stop: 'Stopped' }[action]} the print on ${p.name}`);
        return { done: true, printer: p.name, action };
      }
      case 'set_light': {
        const p = this.aiPrinter(a.printer);
        if (typeof this.drivers.get(p.id)?.status.light !== 'boolean') throw new UserError(`${p.name} has no light Print Bench can switch.`);
        await this.control(p.id, 'light', !!a.on);
        return { done: true, printer: p.name, light: !!a.on };
      }
      case 'queue_file': {
        const f = this.file(Number(a.file_id)), plate = Number(a.plate) || 1, copies = Math.min(Math.max(Number(a.copies) || 1, 1), 20);
        if (!f.meta.plates.some(x => x.index === plate)) throw new UserError(`${f.name} has no plate ${plate}.`);
        if (a.printer) { const p = this.aiPrinter(a.printer); this.enqueue({ fileId: f.id, printerId: p.id, plate, copies }); } else this.addWaiting({ fileId: f.id, plate, copies, note: `From ${key.name}` });
        this.note(`${key.name} (AI assistant)`, `Queued ${f.name}`);
        return { queued: true, file: f.name, plate, copies, printer: a.printer ? this.aiPrinter(a.printer).name : 'any that fits', note: 'Nothing starts by itself. Someone checks the bed and presses Start in Print Bench.' };
      }
      default: { const e = new Error(`No tool is called ${name}.`); e.rpc = -32602; throw e; }
    }
  },
  async aiOne(m, key) {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Not a JSON-RPC 2.0 request.' } };
    if (m.id === undefined) return null; // a notification, such as notifications/initialized
    const ok = result => ({ jsonrpc: '2.0', id: m.id, result }), p = m.params || {};
    switch (m.method) {
      case 'initialize': return ok({ protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[1], capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'print-bench', title: 'Print Bench', version: PKG.version },
        instructions: `Print Bench runs this person's 3D printers. ${key.kind === 'assistant-control' ? 'You may pause, resume and stop prints, switch lights and queue files; stop only when asked, and never start a print: a person must check the bed.' : 'This key only reads.'} Names of printers work as well as ids.` });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: assistantTools(key.kind === 'assistant-control') });
      case 'tools/call': {
        try { const out = await this.aiCall(String(p.name), p.arguments || {}, key); return ok({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: out }); }
        catch (e) { if (e.rpc) return { jsonrpc: '2.0', id: m.id, error: { code: e.rpc, message: e.message } }; return ok({ content: [{ type: 'text', text: e instanceof UserError || e.status ? e.message : `That did not work: ${e.message}` }], isError: true }); }
      }
      case 'resources/list': return ok({ resources: [] });
      case 'prompts/list': return ok({ prompts: [] });
      default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Unknown method ${m.method}.` } };
    }
  },
  /** /mcp: one JSON answer per POST; no stream, no sessions. */
  async answerAssistant(req, res) {
    const say = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    if (req.method === 'GET' || req.method === 'DELETE') { req.resume(); return say(405, { error: 'Send requests with POST.' }, { Allow: 'POST' }); }
    if (req.method !== 'POST') { req.resume(); return say(405, { error: 'Send requests with POST.' }, { Allow: 'POST' }); }
    const key = this.keyOf(req.headers['x-api-key'] || /^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1]);
    if (!key || !key.kind.startsWith('assistant')) { req.resume(); return say(401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Print Bench does not know this key. Make one for an AI assistant under Settings, Slicers and other programs.' } }); }
    let text = '';
    for await (const c of req) { text += c; if (text.length > 1e5) return say(413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Too much data.' } }); }
    let m; try { m = JSON.parse(text); } catch { return say(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'That is not JSON.' } }); }
    const out = Array.isArray(m) ? (await Promise.all(m.map(x => this.aiOne(x, key)))).filter(Boolean) : await this.aiOne(m, key);
    if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); }
    return say(200, out, VERSIONS.includes(req.headers['mcp-protocol-version']) ? { 'MCP-Protocol-Version': req.headers['mcp-protocol-version'] } : {});
  },
};
