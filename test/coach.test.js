// Texts through Twilio, AI advice about a print (with a pretend Anthropic SDK), and the daily price summary.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Manager } from '../lib/manager.js';
import { Hooks } from '../lib/hooks.js';
import { keySettings } from '../lib/files.js';

const SID = `AC${'a'.repeat(32)}`, TOKEN = 'b'.repeat(32);

test('texts go through Twilio, and its token never comes back', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-sms-')), m = new Manager({ dataDir: dir });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const sent = []; let answer = { ok: true, status: 201 };
  const hooks = new Hooks(m.db, null, () => '', async (url, body, auth) => { sent.push({ url, body: Object.fromEntries(new URLSearchParams(body)), auth }); return answer; });
  const good = { style: 'sms', sid: SID, token: TOKEN, from: '+1 (555) 123-4567', to: '+15557654321', kinds: ['done', 'problem', 'tips'] };
  for (const [bad, why] of [[{ sid: 'nope' }, /Account SID/], [{ token: 'x' }, /Auth Token/], [{ from: '555' }, /Twilio number/], [{ to: '' }, /mobile number/], [{ kinds: [] }, /at least one/]]) assert.throws(() => hooks.add({ ...good, ...bad }), why);
  hooks.add(good);
  const [h] = hooks.list();
  assert.deepEqual([h.style, h.host, h.kinds], ['sms', 'text to …4321', ['done', 'problem', 'tips']]);
  assert.equal(JSON.stringify(hooks.list()).includes(TOKEN), false);
  await hooks.send('problem', 'H2C stopped', 'Benchy did not finish. Nozzle clog detected.', 2);
  await hooks.send('progress', 'H2C is at 50%', 'quiet', 2); // not chosen
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].url, sent[0].body, sent[0].auth], [`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, { To: '+15557654321', From: '+15551234567', Body: 'H2C stopped\nBenchy did not finish. Nozzle clog detected.' }, `${SID}:${TOKEN}`]);
  answer = { ok: false, status: 401 };
  await assert.rejects(hooks.test(h.id), /did not accept the Account SID/);
});

test('the slicer settings that matter are kept from a 3MF', () => {
  assert.deepEqual(keySettings({ layer_height: '0.2', nozzle_temperature: ['220', '230'], secret_thing: 'x', enable_support: '0' }), { layer_height: '0.2', nozzle_temperature: ['220', '230'], enable_support: '0' });
});

test('AI advice about a failed print, sent as an alert, and the daily price summary', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-coach-')), seen = [], answers = [];
  class APIError extends Error {}
  class Anthropic { constructor(o) { this.o = o; this.beta = { messages: { create: async r => { seen.push(structuredClone(r)); const a = answers.shift(); if (a instanceof Error) throw a; return a; } } }; } static APIError = APIError; static AuthenticationError = class extends APIError {}; static PermissionDeniedError = class extends APIError {}; static RateLimitError = class extends APIError {}; static BadRequestError = class extends APIError {}; }
  // The printer row is added after start, so no driver tries to reach it.
  const m = new Manager({ dataDir: dir, ai: { sdk: async () => ({ default: Anthropic }), env: {} } });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const alerts = []; m.on('alert', (...a) => alerts.push(a));
  m.db.run("INSERT INTO printers (id, name, model, host) VALUES (7, 'H2C', 'h2c', '0.0.0.0')");
  m.db.run('INSERT INTO files (id, name, size, added, meta) VALUES (1, ?, 1, 1, ?)', 'Vase.gcode.3mf', JSON.stringify({ kind: '3mf', plates: [{ index: 1, filaments: [{ id: 1, type: 'PETG', color: '#FF0000' }] }], settings: { layer_height: '0.2', hot_plate_temp: '70' } }));
  const now = Date.now();
  m.db.run("INSERT INTO jobs (id, printer_id, file_id, name, status, progress, started, ended, materials, errors, created) VALUES (5, 7, 1, 'Vase', 'failed', 12, ?, ?, ?, 'The nozzle may be clogged.', ?)", now - 3600e3, now, JSON.stringify([['PETG', 14]]), now);
  m.saveSpool({ name: 'Bambu Lab PETG Basic Red', brand: 'Bambu Lab', material: 'PETG', color: '#FF0000', total: 1000, remaining: 500 });
  m.db.run("INSERT INTO uses (at, spool_id, brand, name, material, color, grams, job_id) VALUES (?, 1, 'Bambu Lab', 'x', 'PETG', '#FF0000', 14, 5)", now);
  fs.mkdirSync(m.filmDir(5), { recursive: true }); fs.writeFileSync(path.join(m.filmDir(5), 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

  // Without a key nothing is asked and nothing breaks.
  await m.adviseAfterFailure(5); assert.equal(seen.length, 0);
  await assert.rejects(m.advise(5), /API key first/);
  m.scout.setKey(`sk-ant-api03-${'x'.repeat(40)}`);
  const reply = { summary: 'The nozzle clogged early on, most likely from wet PETG.', causes: [{ cause: 'Wet filament', likelihood: 'high', why: 'PETG takes up water and was never dried.' }], fixes: [{ step: 'Dry the spool', detail: '65 °C for 8 hours.' }, { step: 'Clear the nozzle', detail: 'Cold pull.' }], settings: [{ setting: 'Nozzle temperature', now: '240', suggest: '250', why: 'Better flow.' }], photo: 'Stringy blob on the plate.' };
  answers.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }], usage: { input_tokens: 4000, output_tokens: 600 } });
  await m.adviseAfterFailure(5);
  const [r] = seen;
  assert.equal(r.model, 'claude-opus-5-5'); assert.equal(r.output_config.format.type, 'json_schema'); assert.equal(r.fallbacks, 'default');
  assert.equal(r.messages[0].content[0].type, 'image', 'the last picture goes along');
  const facts = r.messages[0].content[1].text;
  for (const bit of ['Printer: H2C (Bambu Lab H2C)', 'failed at 12%', 'The printer reported: The nozzle may be clogged.', 'PETG 14 g', 'layer_height=0.2', 'no drying noted']) assert.ok(facts.includes(bit), bit);
  const a = m.adviceOf(5);
  assert.deepEqual([a.summary, a.fixes.length, a.auto, a.photoUsed, a.cost], [reply.summary, 2, true, true, 0.028]);
  assert.deepEqual(alerts.at(-1).slice(0, 2), ['tips', 'Why Vase failed on H2C']); assert.match(alerts.at(-1)[2], /First try: Dry the spool\./);
  await assert.rejects(m.advise(5), /just looked/, 'not again within a minute');
  // A person can ask about a print that went well, with their own question.
  m.db.run('UPDATE advice SET at = 0');
  answers.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ ...reply, summary: 'Fine.' }) }], usage: {} });
  m.db.run("UPDATE jobs SET status = 'done', progress = 100 WHERE id = 5");
  assert.equal((await m.advise(5, { question: 'The top layer is rough' })).summary, 'Fine.');
  assert.match(seen[1].messages[0].content[1].text, /Their question: The top layer is rough/);
  answers.push({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }], usage: {} }); m.db.run('UPDATE advice SET at = 0');
  await assert.rejects(m.advise(5), /could not be read/);
  m.scout.setTips(false); m.db.run('UPDATE advice SET at = 0'); await m.adviseAfterFailure(5); assert.equal(seen.length, 3, 'switched off');

  // The daily summary: after nine, once a day, with what you want and its best price.
  m.scout.setDaily(false);
  m.catalog.keepAmazon({ link: 'https://www.amazon.com/dp/B0TEST0001', name: 'Polymaker PETG Red', color: 'Red', material: 'PETG', size: 1000, price: 18 });
  m.addHunt({ text: 'PETG Red', most: 20 });
  const morning = new Date(); morning.setHours(7);
  assert.equal(await m.dailyDeals(morning), null, 'too early');
  morning.setHours(10);
  assert.deepEqual(await m.dailyDeals(morning), ['PETG Red: 18.00 USD at Amazon, under your price']);
  assert.deepEqual(alerts.at(-1).slice(0, 3), ['deals', 'Filament deals today: 1 worth a look', 'PETG Red: 18.00 USD at Amazon, under your price']);
  assert.equal(await m.dailyDeals(morning), null, 'once a day');
  m.catalog.keepAmazon({ link: 'https://www.amazon.com/dp/B0TEST0001', name: 'Polymaker PETG Red', color: 'Red', material: 'PETG', size: 1000, price: 16 });
  const tomorrow = new Date(morning.getTime() + 864e5);
  assert.match((await m.dailyDeals(tomorrow))[0], /16\.00 USD at Amazon, down from 18\.00\/kg/);
});

test('AI help with a printer error: the facts around it, kept for a month, and sent once by itself', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-fix-')), seen = [], answers = [];
  class APIError extends Error {}
  class Anthropic { constructor(o) { this.o = o; this.beta = { messages: { create: async r => { seen.push(structuredClone(r)); const a = answers.shift(); if (a instanceof Error) throw a; return a; } } }; } static APIError = APIError; static AuthenticationError = class extends APIError {}; static PermissionDeniedError = class extends APIError {}; static RateLimitError = class extends APIError {}; static BadRequestError = class extends APIError {}; }
  const m = new Manager({ dataDir: dir, ai: { sdk: async () => ({ default: Anthropic }), env: {} } });
  t.after(() => { m.drivers.delete(7); m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const alerts = []; m.on('alert', (...a) => alerts.push(a));
  const error = 'AMS B slot 4 feed resistance is too high. Please reduce spool rotation resistance and avoid over-bent or over-long filament tubes. (0701_2300_0002_0025)';
  m.db.run("INSERT INTO printers (id, name, model, host) VALUES (7, 'X1 Carbon', 'x1c', '0.0.0.0')");
  m.drivers.set(7, { status: { state: 'paused', jobName: 'Bracket', progress: 41, layer: 80, layers: 200, errors: [error], humidity: [2, 4],
    slots: [{ id: 7, label: 'B4', type: 'PETG', name: 'PETG HF', remain: 12, tagged: false, loaded: true }, { id: 6, label: 'B3', type: 'PLA', name: 'PLA Basic' }] }, close() {} });
  m.saveSpool({ name: 'Polymaker PETG Black', brand: 'Polymaker', material: 'PETG', color: '#000000', total: 1000, remaining: 120 });
  m.db.run('UPDATE spools SET printer_id = 7, slot = 7');
  m.db.run("INSERT INTO care_log (printer_id, name, at) VALUES (7, 'Replace the PTFE tubes', ?)", Date.now() - 200 * 864e5);
  assert.deepEqual(m.noteErrors(7, [error]), [error]); assert.deepEqual(m.noteErrors(7, [error]), [], 'still the same error');
  const facts = m.errorFacts(7, error);
  for (const want of [/In slot B4: PETG HF \(PETG\), about 12% left, no tag/, /Polymaker PETG, 120 of 1000 g left/, /humidity 4/, /B3 PLA Basic/, /Replace the PTFE tubes 200 days ago/, /1 time, last/, /printing Bracket at 41%/]) assert.match(facts, want);

  await m.helpAfterError(7, error); assert.equal(seen.length, 0, 'no key, nothing asked');
  m.scout.setKey(`sk-ant-api03-${'x'.repeat(40)}`); m.scout.setTips(true);
  const help = { summary: 'The cardboard refill spool drags in the AMS.', meaning: 'The AMS motor needed more force than allowed to pull filament.', now: 'Free the spool, then resume.', resume: 'after_fix',
    causes: [{ cause: 'Cardboard spool rubbing', likelihood: 'high', why: 'No tag and nearly empty.' }], time: '10 minutes', need: ['Side cutters'], safe: 'Hot nozzle.', steps: [{ step: 'Spin the spool by hand', where: 'printer', do: ['Open the AMS.', 'Turn the spool.'], check: 'It turns freely.', if_not: 'Use another spool.', act: 'none' }], prevent: ['Use a plastic spool ring'],
    sources: [{ title: 'Wiki', url: 'https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/0701_2300_0002_0025' }, { title: 'Bad', url: 'https://evil.example/x' }] };
  answers.push({ stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } }], usage: { input_tokens: 3000, output_tokens: 100, server_tool_use: { web_search_requests: 1 } }, container: { id: 'c9' } });
  answers.push({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'report_help', input: help }], usage: { input_tokens: 5000, output_tokens: 900 } });
  await m.helpAfterError(7, error);
  assert.equal(seen.length, 2); const [r] = seen;
  assert.equal(r.model, 'claude-opus-5-5'); assert.equal(r.fallbacks, 'default'); assert.deepEqual(r.tools[0].allowed_domains, ['wiki.bambulab.com', 'forum.bambulab.com', 'bambulab.com'], 'not Reddit, which shuts out AI and gets the whole request turned down');
  assert.match(r.messages[0].content, /In slot B4/); assert.equal(seen[1].container, 'c9');
  assert.match(alerts.at(-1)[1], /What to do: AMS B slot 4 feed resistance/); assert.match(alerts.at(-1)[2], /Free the spool.*First try: Spin the spool by hand/);
  const kept = await m.helpWithError(7, error);
  assert.deepEqual([kept.time, kept.need, kept.steps[0].do.length, kept.steps[0].where, kept.steps[0].act], ['10 minutes', ['Side cutters'], 2, 'printer', '']);
  assert.equal(kept.kept, true); assert.equal(seen.length, 2, 'kept, so not asked again');
  assert.deepEqual(kept.sources.map(s => s.title), ['Wiki'], 'only pages from the allowed sites');
  await assert.rejects(m.helpWithError(7, error, { again: true }), /just looked/);

  // A site that closes itself to AI later: the same question again without it, and without the web when none is left.
  const no = list => new Anthropic.BadRequestError(`400 The following domains are not accessible to our user agent: ['${list.join("', '")}']. Read more: https://support.anthropic.com/en/articles/1`);
  const done = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'report_help', input: help }], usage: {} };
  seen.length = 0; answers.push(no(['forum.bambulab.com']), done);
  assert.equal((await m.helpWithError(7, 'Another error')).summary, help.summary);
  assert.deepEqual(seen.map(x => x.tools[0].allowed_domains), [['wiki.bambulab.com', 'forum.bambulab.com', 'bambulab.com'], ['wiki.bambulab.com', 'bambulab.com']]);
  seen.length = 0; answers.push(no(['wiki.bambulab.com', 'forum.bambulab.com', 'bambulab.com']), done);
  await m.helpWithError(7, 'A third error'); assert.deepEqual(seen[1].tools.map(x => x.name), ['report_help']);
  seen.length = 0; answers.push(new Anthropic.BadRequestError('400 something else')); await assert.rejects(m.helpWithError(7, 'A fourth error'), /answered with an error/); assert.equal(seen.length, 1, 'any other refusal is not tried again');
});

test('print ideas from your colors and MakerWorld searches, with real models for each', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-ideas-')), seen = [], answers = [];
  class APIError extends Error {}
  class Anthropic { constructor(o) { this.o = o; this.beta = { messages: { create: async r => { seen.push(structuredClone(r)); return answers.shift(); } } }; } static APIError = APIError; static AuthenticationError = class extends APIError {}; static PermissionDeniedError = class extends APIError {}; static RateLimitError = class extends APIError {}; static BadRequestError = class extends APIError {}; }
  const m = new Manager({ dataDir: dir, ai: { sdk: async () => ({ default: Anthropic }), env: {} } });
  t.after(() => { m.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  m.saveSpool({ name: 'PolyTerra PLA Forest Green', brand: 'Polymaker', material: 'PLA', color: '#2E7D32', total: 1000, remaining: 700 });
  m.saveSpool({ name: 'PLA Basic Jade White', brand: 'Bambu Lab', material: 'PLA', color: '#FFFFFF', total: 1000, remaining: 400 });
  m.saveSpool({ name: 'Nearly gone', brand: 'x', material: 'PETG', color: '#FF0000', total: 1000, remaining: 10 });
  m.noteSearch('Alex', 'search', 'planter'); m.noteSearch('Alex', 'search', 'planter'); m.noteSearch('Alex', 'model', 'Self-watering planter');
  m.noteSearch('Sam', 'search', 'dice tower');
  assert.equal(m.searchHistory('Alex').length, 2, 'the same search twice is kept once');
  const facts = m.ideaFacts('Alex', { wish: 'for the garden' });
  assert.match(facts, /PolyTerra PLA Forest Green \(PLA, #2E7D32, 700 g\)/); assert.doesNotMatch(facts, /Nearly gone/, 'spools that are nearly empty are left out');
  assert.match(facts, /Searched MakerWorld for: planter/); assert.match(facts, /Models they opened: Self-watering planter/); assert.doesNotMatch(facts, /dice tower/, 'only this person');
  assert.match(facts, /What they have in mind: for the garden/);
  m.scout.setKey(`sk-ant-api03-${'x'.repeat(40)}`);
  answers.push({ stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 600 }, content: [{ type: 'text', text: JSON.stringify({ note: 'You like plants.', ideas: [
    { title: 'Two-tone planter', why: 'Green and white.', colors: ['PolyTerra PLA Forest Green', 'pla basic jade white', 'Made up'], search: 'two color planter', printer: '' },
    { title: 'Plant labels', why: 'Small.', colors: [], search: 'plant labels', printer: '' }] }) }] });
  const makerworld = { search: async ({ q }) => { if (q === 'plant labels') throw new Error('down'); return { models: [1, 2, 3, 4, 5].map(id => ({ id, title: `${q} ${id}` })) }; } };
  const out = await m.suggestPrints('Alex', { wish: 'for the garden' }, makerworld);
  assert.equal(seen[0].output_config.format.type, 'json_schema'); assert.equal(seen[0].fallbacks, 'default');
  assert.deepEqual(out.ideas[0].colors.map(c => c.name), ['PolyTerra PLA Forest Green', 'PLA Basic Jade White'], 'only colors they have');
  assert.equal(out.ideas[0].models.length, 4); assert.deepEqual(out.ideas[1].models, []);
  assert.equal(m.lastIdeas('Alex').ideas.length, 2);
  await assert.rejects(m.suggestPrints('Alex', {}, makerworld), /just made/);
  m.forgetSearches('Alex'); assert.equal(m.searchHistory('Alex').length, 0); assert.equal(m.lastIdeas('Alex'), null); assert.equal(m.searchHistory('Sam').length, 1);
});
