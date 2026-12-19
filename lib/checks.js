// The guided check of one printer: every thing Print Bench does with it is tried once, and what the printer really did is
// written down. What didn't work is then hidden or left to the printer's screen, until a new check says otherwise.
// Mixed into the Manager.
import path from 'node:path';
import { MODELS, READY, ACTIVE } from './models.js';
import { build } from '../public/partkit.js';
import { family, pickFilament } from '../public/match.js';
import { write3mf } from './make3mf.js';
import { matchSlots } from './autoprint.js';
import { UserError } from './errors.js';

const late = t => new UserError(t, { status: 409 }), MIN = 60000;
export const CHECK_NAME = 'Printer check';
export const isCheckPrint = n => String(n || '').startsWith(CHECK_NAME);
/** In this order. ask: a person says how it went. print: needs the test print. */
export const STEPS = {
  connect: { name: 'Connection' }, slots: { name: 'Filament slots', ask: true }, light: { name: 'Light' }, camera: { name: 'Camera' },
  send: { name: 'Send a file', print: true }, start: { name: 'Start a print', print: true }, pause: { name: 'Pause', print: true }, resume: { name: 'Resume', print: true },
  skip: { name: 'Leave out one object', print: true }, stop: { name: 'Stop', print: true },
};
const bambu = p => MODELS[p.model].driver === 'bambu', DEV = 'On the printer\'s screen, turn on LAN Only and then Developer Mode. Without it the printer refuses commands from other software.';
/** What to do when a step didn't work, and what Print Bench does about it meanwhile. */
const FIX = {
  connect: () => ['Check the address, and for a Bambu printer the access code: it changes when LAN Only is switched.', ''],
  slots: p => [bambu(p) ? 'Spools without a Bambu tag have to be described once: under Filament on the printer\'s page, or on its screen.' : 'Set the material and color of each head on the printer\'s screen, or under Filament on its page.', ''],
  light: p => [bambu(p) ? DEV : 'Update the printer\'s firmware, then check again.', 'The light button is hidden.'],
  camera: p => [bambu(p) ? 'Turn on LAN Only Liveview in the printer\'s network settings, then check again.' : 'Switch the camera on in the printer\'s settings, then check again.', 'Checks that need the camera are skipped on this printer.'],
  send: p => [p.model === 'x1c' ? 'The X1C takes files over the network only with a memory card in it. Put one in, and check that LAN Only is on.' : bambu(p) ? 'Put a USB stick in the printer, and check that LAN Only is on.' : 'Check that the printer has free space.', 'The queue starts nothing here by itself.'],
  start: p => [bambu(p) ? DEV : 'Look at the printer\'s screen: it may be asking something.', 'Print Bench only sends files here. You start them on the printer\'s screen.'],
  pause: p => [bambu(p) ? DEV : 'Update the printer\'s firmware, then check again.', 'The Pause button is hidden. Stop stays.'],
  resume: p => [bambu(p) ? DEV : 'Look at the printer\'s screen: it may be asking something.', 'The Resume button is hidden. Resume on the printer\'s screen.'],
  skip: () => ['The file has to know its objects: in the slicer, turn on "Exclude objects" (Orca) or "Label objects" (Bambu Studio). Some firmware also has to be updated.', 'Leaving out objects is hidden, and a failed object pauses the print instead.'],
  stop: p => [bambu(p) ? DEV : 'Stop it on the printer\'s screen.', 'The Stop button stays, but don\'t rely on it: use the printer\'s screen or its power switch.'],
};

/** Two small squares far enough apart that one can be left out. */
export const checkDesign = () => [['Left square', -20], ['Right square', 20]].map(([name, x]) => ({ name, at: [x, 0], solids: build({ pieces: [{ op: 'add', shape: 'box', name, x: 22, y: 22, z: 4, r: 2 }] }).solids }));

export const checks = {
  checkRows(id) { return this.db.all('SELECT step, result, note, at, firmware FROM checks WHERE printer_id = ?', id); },
  /** Whether something works on this printer. Only a check that went wrong says no: what was never checked is tried as before. */
  worksOn(id, step) { return this.db.get('SELECT result FROM checks WHERE printer_id = ? AND step = ?', id, step)?.result !== 'bad'; },
  /** For the page: results by step, what doesn't work, and what is being tried now. */
  checkOf(id) {
    const rows = this.checkRows(id), p = this.printer(id), st = this.drivers.get(id)?.status || {};
    const out = { bad: rows.filter(r => r.result === 'bad').map(r => r.step), done: {}, doing: this.checking?.get(id) || null };
    for (const r of rows) out.done[r.step] = { result: r.result, note: r.note, at: r.at, ...(r.result === 'bad' && { fix: FIX[r.step](p)[0], meanwhile: FIX[r.step](p)[1] }) };
    const last = rows.filter(r => r.firmware).sort((a, b) => b.at - a.at)[0];
    out.stale = !!(last && st.firmware && last.firmware !== st.firmware); // an update can break or repair anything
    return out;
  },
  noteCheck(id, step, result, note = '') {
    if (!this.db.get('SELECT 1 FROM printers WHERE id = ?', id)) return; // removed meanwhile
    this.db.run('INSERT INTO checks (printer_id, step, result, note, at, firmware) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(printer_id, step) DO UPDATE SET result = excluded.result, note = excluded.note, at = excluded.at, firmware = excluded.firmware',
      id, step, result, String(note).slice(0, 400), Date.now(), String(this.drivers.get(id)?.status.firmware || ''));
    this.changed();
  },
  /** A person's answer, also to correct what Print Bench thought it saw. */
  answerCheck(id, { step, result, note }) {
    this.printer(id);
    if (!Object.hasOwn(STEPS, step)) throw new UserError('Choose a step.');
    if (result === null) { this.db.run('DELETE FROM checks WHERE printer_id = ? AND step = ?', id, step); this.changed(); return; }
    if (!['ok', 'bad', 'skip'].includes(result)) throw new UserError('Say whether it worked.');
    this.noteCheck(id, step, result, note || (result === 'skip' ? 'Left out.' : result === 'ok' ? 'You said it works.' : 'You said it didn\'t work.'));
  },
  forgetChecks(id) { this.printer(id); this.db.run('DELETE FROM checks WHERE printer_id = ?', id); this.changed(); },

  /** The test print of this printer: waiting, on the printer, or running. */
  checkJob(id) { return this.db.all("SELECT * FROM jobs WHERE printer_id = ? AND status IN ('queued', 'sending', 'sent', 'starting', 'printing') ORDER BY id DESC", id).find(j => isCheckPrint(j.name)) || null; },
  /** The sliced test plate for this printer, made once. fileId: one of your own, when nothing here can slice for it. */
  async checkFile(p, fileId) {
    const st = this.driver(p.id).status, fits = (f, plate) => this.canRun(p, f) && f.meta.printerModel && matchSlots(plate.filaments, (st.slots || []).filter(s => s.type)).mapping && (!st.nozzleDiameter || !plate.nozzle || st.nozzleDiameter === plate.nozzle);
    if (fileId) return this.file(fileId);
    const made = this.fileList().find(f => isCheckPrint(f.name) && fits(f, f.meta.plates[0])); if (made) return made;
    if (!this.sliceModels().includes(p.model)) throw late(`Nothing here can slice for the ${MODELS[p.model].name} yet. Start Print Bench Desktop on a PC with ${bambu(p) ? 'Bambu Studio' : 'Snapmaker Orca'}, or choose a small file of your own with two objects.`);
    const x = (st.slots || []).find(s => s.type && s.loaded) || (st.slots || []).find(s => s.type); if (!x) throw late('Load a filament first, and check under "Filament slots" that it shows.');
    const nozzle = ['0.2', '0.4', '0.6', '0.8'].includes(String(st.nozzleDiameter)) ? String(st.nozzleDiameter) : '0.4', offer = await this.sliceChoices(p.model, nozzle);
    const f = pickFilament(x, offer.filaments), q = offer.qualities.find(v => v.usual) || offer.qualities.find(v => /^0\.20mm Standard/.test(v.label)) || offer.qualities[0];
    if (!f || !q || family(f.type || x.type) !== family(x.type)) throw late(`The slicer has no settings for ${x.type} on this printer.`);
    const tmp = path.join(this.dir, 'files', `upload-check-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    await write3mf(tmp, checkDesign());
    const shape = await this.addShape(tmp, `${CHECK_NAME}, ${p.name.replace(/[\\/:*?"<>|]/g, ' ')}.3mf`, 'Tests');
    try {
      const n = await this.startSlice(shape, { printerId: p.id, nozzle, quality: q.name, support: 'none', brim: 'none', bed: 'Textured PEI Plate', infill: 15, walls: 2, copies: 1, scale: 100, tuned: false, filaments: [{ name: f.name, color: x.color, slot: x.id }] }, { name: CHECK_NAME });
      const s = this.slices.get(n); await s.ready;
      if (s.state !== 'done') throw new UserError(s.error || 'Slicing the test print failed.');
      this.slices.delete(n);
      return this.file(s.fileId);
    } finally { try { this.deleteShape(shape); } catch { /* gone already */ } }
  },

  /** Starts one step. It runs in the background, because a printer can take minutes to answer; the page follows along. */
  startCheck(id, step, b = {}) {
    const p = this.printer(id), st = this.driver(id).status; this.checking ??= new Map();
    if (!Object.hasOwn(STEPS, step) || STEPS[step].ask) throw new UserError('Choose a step.');
    if (this.checking.has(id)) throw late('Wait until the step before this one is done.');
    if (step !== 'connect' && !st.online) throw late('The printer is offline. Check the connection first.');
    const job = this.checkJob(id);
    if (['send', 'start'].includes(step)) {
      this.mustBeIdle(id, st);
      if (step === 'start' && b.bed !== true) throw new UserError('Check that the bed is empty first.');
      if (p.is_out) throw late('The printer is out of service.');
    } else if (STEPS[step].print && !(job?.status === 'printing' && ACTIVE.has(st.state))) throw late('This needs the test print to be running. Start it first.');
    if (['pause', 'skip'].includes(step) && st.state !== 'printing') throw late('Wait until it is really printing, not heating up.');
    if (step === 'resume' && st.state !== 'paused') throw late('Pause it first.');
    this.checking.set(id, { step, text: '' }); this.changed();
    const run = this.tryStep(p, step, b, job).then(([result, note]) => this.noteCheck(id, step, result, note), e => {
      if (!(e instanceof UserError)) { console.error(`Printer check: ${e.message}`); this.noteCheck(id, step, 'bad', e.message); return; }
      if (e.status === 409) this.checkSays?.(id, e.message); else this.noteCheck(id, step, 'bad', e.message); // 409: it could not be tried, which says nothing about the printer
    }).finally(() => { this.checking.delete(id); if (!this.closed) this.changed(); });
    this.checkRun = run;
    return run;
  },
  checkSays(id, text) { (this.checkNotes ??= new Map()).set(id, { text, at: Date.now() }); },
  /** Waits for the printer itself to say so, not just for the command to be accepted. */
  async sees(id, fn, ms) {
    const end = Date.now() + (this.checkWait ?? ms);
    while (Date.now() < end && !this.closed) { const v = fn(this.drivers.get(id)?.status || {}); if (v) return v; await new Promise(r => setTimeout(r, Math.min(300, (this.checkWait ?? 3000) / 10))); }
    return null;
  },
  async tryStep(p, step, b, job) {
    const id = p.id, d = this.driver(id), say = text => { if (this.checking.has(id)) { this.checking.set(id, { step, text }); this.changed(); } };
    this.checkNotes?.delete(id);
    if (step === 'connect') {
      const list = await d.check(), bad = list.filter(s => s.level === 'bad');
      return bad.length ? ['bad', bad.map(s => `${s.name}: ${s.text}`).join(' ')] : ['ok', list.filter(s => s.level !== 'ok').map(s => `${s.name}: ${s.text}`).join(' ') || 'It answers, and takes the code.'];
    }
    if (step === 'light') {
      const was = d.status.light;
      if (!d.setLight || typeof was !== 'boolean') return ['skip', 'This printer doesn\'t report a light.'];
      await d.setLight(!was); const ok = await this.sees(id, s => s.light === !was, 10000);
      await d.setLight(was).catch(() => {});
      return ok ? ['ok', 'It switched, and the printer said so.'] : ['bad', 'The command was sent, but the light stayed as it was.'];
    }
    if (step === 'camera') {
      let timer; const none = new Promise((_, no) => { timer = setTimeout(() => no(new Error('No picture came within 25 seconds.')), this.checkWait ?? 25000); });
      try { const f = await Promise.race([d.nextFrame(Date.now(), 'large'), none]); return f?.buf?.length > 1000 ? ['ok', 'A new picture arrived.'] : ['bad', 'The picture was empty.']; } catch (e) { return ['bad', e.message]; } finally { clearTimeout(timer); }
    }
    if (step === 'send' || step === 'start') {
      let j = job && ['queued', 'sent'].includes(job.status) ? job : null;
      if (!j) {
        say('Making the test print'); const f = await this.checkFile(p, b.fileId);
        this.enqueue({ fileId: f.id, printerId: id, plate: f.meta.plates[0].index, front: true });
        j = this.db.get("SELECT * FROM jobs WHERE printer_id = ? AND file_id = ? AND status = 'queued' ORDER BY id DESC LIMIT 1", id, f.id);
        if (!isCheckPrint(j.name)) this.db.run('UPDATE jobs SET name = ? WHERE id = ?', `${CHECK_NAME}, ${j.name}`.slice(0, 150), j.id);
      }
      const plate = this.file(j.file_id).meta.plates.find(x => x.index === j.plate), m = matchSlots(plate.filaments, (d.status.slots || []).filter(s => s.type));
      if (m.missing) throw late(`The test print needs ${m.missing}, and no slot has it. Remove it from the queue, and the next one is made for what is loaded.`);
      say(step === 'send' ? 'Sending the file' : 'Sending and starting it');
      await this.startJob(j.id, { mapping: m.mapping, sendOnly: step === 'send', confirm: ['bed', 'held', 'spool', 'nozzle'] });
      const now = () => this.db.get('SELECT status, note FROM jobs WHERE id = ?', j.id);
      if (step === 'send') return now()?.status === 'sent' ? ['ok', 'The file is on the printer.'] : ['bad', now()?.note || 'The file did not arrive.'];
      say('Waiting for the printer to begin');
      const end = Date.now() + (this.checkWait ?? 10 * MIN);
      while (Date.now() < end && now()?.status === 'starting' && !this.closed) await new Promise(r => setTimeout(r, 200));
      return now()?.status === 'printing' ? ['ok', 'The printer says it is printing this file.'] : ['bad', now()?.note || 'The printer never said that it started.'];
    }
    if (step === 'pause') { await this.control(id, 'pause'); return await this.sees(id, s => s.state === 'paused', MIN) ? ['ok', 'It paused.'] : ['bad', 'The command was sent, but it went on printing.']; }
    if (step === 'resume') { await this.control(id, 'resume'); return await this.sees(id, s => ['printing', 'preparing'].includes(s.state), 2 * MIN) ? ['ok', 'It went on.'] : ['bad', 'The command was sent, but it stayed paused.']; }
    if (step === 'skip') {
      const left = this.objects(id).filter(o => !o.skipped); if (left.length < 2) return ['bad', 'The printer or the file doesn\'t name two objects, so none can be left out.'];
      const o = left.at(-1); await this.control(id, 'skip', [o.id]);
      return await this.sees(id, () => this.objects(id).find(x => x.id === o.id)?.skipped, 45000) ? ['ok', `It left out "${o.name}" and goes on with the rest.`] : ['bad', 'The command was sent, but the printer didn\'t confirm it.'];
    }
    await this.control(id, 'stop');
    return await this.sees(id, s => READY.has(s.state), 2 * MIN) ? ['ok', 'It stopped. Take the test print off the bed.'] : ['bad', 'The command was sent, but the printer went on. Stop it on its screen.'];
  },
  checkView() { return Object.entries(STEPS).map(([id, s]) => ({ id, ...s })); },
};
