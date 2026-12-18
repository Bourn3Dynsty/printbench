// What may be done to a printer, and when. Mixed into the Manager.
// Anything that moves the printer runs alone, and never around a print.
import { MODELS, ACTIVE, READY } from './models.js';
import { UserError } from './errors.js';
import { DRY } from './drivers/bambu-dry.js';

const late = message => new UserError(message, { status: 409 });
const needHome = d => { if (!d.status.homed) throw late('Press Home first, so the printer knows where it is.'); };
const bedClear = v => { if (v !== 'clear') throw new UserError('Check that the bed is empty first.', { status: 409, confirm: 'bed' }); };

const MOVES = {
  home: (m, id, d, v) => { bedClear(v); return d.home(); },
  move: (m, id, d, v) => {
    if (!['X', 'Y', 'Z'].includes(v?.axis) || ![1, 10].includes(Math.abs(v.mm))) throw new UserError('Choose a direction and 1 or 10 mm.');
    needHome(d);
    return d.move(v.axis, v.mm);
  },
  tool: (m, id, d, v) => {
    if (!d.status.canPickTool || !Number.isInteger(v) || !d.status.nozzles[v]) throw new UserError("That print head can't be chosen here.");
    needHome(d);
    return d.pickTool(v);
  },
  extrude: (m, id, d, v) => {
    if (![-10, 10].includes(v)) throw new UserError('Choose 10 mm in or out.');
    const n = d.status.nozzles[d.status.tool];
    if (!n) throw late('The printer has not said which nozzle is in use.');
    if (n.temp < 170) throw late('Heat the nozzle to at least 170° first. Use the temperature your filament needs.');
    return d.extrude(d.status.tool, v);
  },
  load: async (m, id, d, v) => {
    const s = d.status.canLoad && d.status.slots.find(x => x.id === v && x.id < 254);
    if (!s) throw late('That slot can only be loaded on the printer.');
    if (!s.type && !s.unknown) throw late(`${s.label} is empty or not described yet. Say what is in it first.`);
    try { await d.load(v); } finally { m.autoOff(id); }
  },
  unload: async (m, id, d, v) => {
    if (!d.status.canUnload) throw late('There is nothing that can be unloaded from here.');
    try { await d.unload(v); } finally { m.autoOff(id); }
  },
  button: async (m, id, d, v) => {
    const b = m.row('buttons', v?.id, 'command');
    if (b.model !== m.printer(id).model) throw new UserError('That command was made for another printer model.');
    bedClear(v.bed);
    try { await (d.script ? d.script(b.code, 600000) : d.gcode(b.code)); } finally { m.autoOff(id); } // it may have turned heat on
  },
  raw: async (m, id, d, v) => { bedClear(v.bed); try { await d.script(v.text, 600000); } finally { m.autoOff(id); } }, // a macro or a typed line, already checked
  calibrate: (m, id, d, v) => {
    if (!d.status.canCalibrate) throw new UserError('Calibrate this model on its own screen.');
    bedClear(v);
    return d.calibrate();
  },
};

// The same idea of speed on printers that count it differently: Bambu in four levels, Snapmaker in percent.
const PACE = { quiet: [1, 50], normal: [2, 100], fast: [3, 125] };
const paceOf = (s, pace) => Object.hasOwn(PACE, pace ?? '') && PACE[pace].find(v => s.speeds?.some(([x]) => x === v));

// Where an action on every printer at once makes sense.
const ALL = {
  pause: s => s.state === 'printing',
  resume: s => s.state === 'paused',
  stop: s => ACTIVE.has(s.state),
  light: (s, on) => typeof s.light === 'boolean' && s.light !== !!on,
  preheat: s => READY.has(s.state) && !s.working && !!s.nozzles,
  speed: (s, pace) => s.state === 'printing' && !!paceOf(s, pace),
  home: s => READY.has(s.state) && !s.working,
  cool: s => READY.has(s.state) && [s.bed, ...s.nozzles].some(t => t.target > 0),
};

export const controls = {
  async control(id, action, value) {
    const d = this.driver(id), st = d.status;
    if (!st.online) throw late('The printer is offline.');
    if (action === 'pause' && st.state === 'printing') { this.watcher.expect(id); await d.pause(); }
    else if (action === 'resume' && st.state === 'paused') await d.resume();
    else if (action === 'stop' && ACTIVE.has(st.state)) {
      // Marked first: the printer can report the stop before it answers the command.
      const mark = v => this.db.run(`UPDATE jobs SET stopping = ? WHERE printer_id = ? AND status IN ('starting', 'printing')`, v, id);
      mark(1);
      this.watcher.expect(id);
      try { await d.stop(); } catch (e) { mark(0); throw e; }
    } else if (action === 'light' && d.setLight) await d.setLight(!!value);
    else if (action === 'speed' && st.speeds?.some(([v]) => v === value)) await d.setSpeed(value);
    else if (action === 'height' && typeof st.height === 'number' && st.homed) {
      const by = Number(value);
      if (![0.01, 0.05].includes(Math.abs(by))) throw new UserError('Choose 0.01 or 0.05 mm.');
      if (Math.abs(st.height + by) > 1) throw late('That is more than 1 mm from where the printer found the bed. Level the bed instead.');
      await d.setHeight(by);
    } else if (action === 'flow' && typeof st.flow === 'number') {
      if (!Number.isInteger(value) || value < 75 || value > 125) throw new UserError('Choose a flow from 75 to 125%.');
      await d.setFlow(value);
    } else if (action === 'halt' && d.halt) { if (value !== 'halt') throw new UserError('Confirm the emergency stop first.'); this.watcher.expect(id); await d.halt(); }
    else if (action === 'nozzle' || action === 'bed') await this.heat(id, d, action, value);
    else if (action === 'fan' && d.setFan && st.fans?.some(f => f.id === value?.id) && value.speed >= 0 && value.speed <= 100) await d.setFan(value.id, value.speed);
    else if (action === 'skip') await this.skipObjects(id, d, value);
    else if (action === 'option') await this.setOption(d, value);
    else if (action === 'slot') await this.setSlot(d, value);
    else if (action === 'retag' && d.retag) {
      if (!st.slots?.some(s => s.id === value) || value >= 254) throw new UserError('Choose a slot of the AMS.');
      this.mustBeIdle(id, st); await d.retag(value);
    } else if (action === 'dry') await this.dryFilament(id, d, value);
    else if (action === 'clear' && st.canClear) await d.clearError();
    else if (action === 'restart' && st.canRestart) await d.restart();
    else if (action === 'preheat') {
      this.mustBeIdle(id, st);
      if (st.controlLocked) throw late('Turn on Developer Mode on the printer first. It is refusing commands from other software.');
      await this.heat(id, d, 'nozzle', { index: st.tool ?? 0, temp: value?.nozzle });
      await this.heat(id, d, 'bed', value?.bed);
    } else if (action === 'cool') { this.mustBeIdle(id, st); await this.coolDown(id); }
    else if (action !== 'raw' && Object.hasOwn(MOVES, action)) await this.moving(id, d, action, value);
    else throw late('The printer is not in a state where that works.');
  },

  mustBeIdle(id, st) {
    if (st.working) throw late(`The printer is busy: ${st.doing.toLowerCase()}. Wait until it is done.`);
    if (!READY.has(st.state) || this.busy.has(id) || this.db.get(`SELECT 1 FROM jobs WHERE printer_id = ? AND status IN ('starting', 'printing')`, id)) {
      throw late('That only works while nothing is printing or about to.');
    }
  },

  async moving(id, d, action, value) {
    this.mustBeIdle(id, d.status);
    if (d.status.controlLocked) throw late('Turn on Developer Mode on the printer first. It is refusing commands from other software.');
    if (this.inMotion.has(id)) throw late('Wait until the last movement has finished.');
    this.inMotion.add(id);
    try { await MOVES[action](this, id, d, value); } finally { this.inMotion.delete(id); }
  },

  async setOption(d, value) {
    const o = d.status.options?.find(x => x.id === value?.id);
    if (!o) throw new UserError('This printer does not have that setting.');
    if (o.idle && ACTIVE.has(d.status.state)) throw late('That setting can only be changed when nothing is printing.');
    if (value.level !== undefined && !o.levels?.some(([l]) => l === value.level)) throw new UserError('Choose one of the listed levels.');
    await d.setOption(o.id, !!value.on, value.level);
  },

  /** The flow calibrations a Bambu printer keeps, with which slot uses which. */
  async calibrationsOf(id) {
    const d = this.driver(id);
    if (!d.calibrations) throw new UserError('This printer doesn\'t share its calibrations.');
    if (!d.status.online) throw late('The printer is offline.');
    const { said, list, slots } = await d.calibrations();
    return { said, rows: list.map(({ id: idx, ...x }) => ({ ...x, slots: slots.filter(s => s.cali === idx).map(s => s.label) })).sort((a, b) => a.name.localeCompare(b.name)) };
  },

  async setSlot(d, value) {
    const s = d.status.slots?.find(x => x.id === value?.id);
    if (!s || !d.status.setSlot?.includes(value.type) || !/^#[0-9a-f]{6}$/i.test(value.color)) throw new UserError('Choose a material and a color for a slot this printer has.');
    if (s.tagged) throw late('This spool describes itself with its tag, so it can only be changed on the printer.');
    if (ACTIVE.has(d.status.state)) throw late('Wait until the print has finished.');
    await d.setSlot(s.id, value.type, value.color);
  },

  /** value: { unit, zone, kind, hours }, or without a kind to stop. */
  async dryFilament(id, d, value) {
    const x = d.status.dryers?.find(y => y.unit === value?.unit && y.zone === value.zone);
    if (!x) throw late("This printer can't dry filament from here.");
    if (!value.kind) { if (x.left) { this.watcher.expect(id); await d.dry(x); } return; }
    this.mustBeIdle(id, d.status);
    if (d.status.controlLocked) throw late('Turn on Developer Mode on the printer first. It is refusing commands from other software.');
    if (x.left) throw late(`${x.name} is drying already.`);
    if (x.cant.length) throw late(`${x.name} can't dry now: ${x.cant.join(', ')}.`);
    if (!Object.hasOwn(DRY, value.kind) || !x.kinds.includes(value.kind)) throw new UserError('That is too hot for a filament that is loaded there.');
    if (![4, 8, 12, 18, 24].includes(value.hours)) throw new UserError('Choose one of the listed times.');
    await d.dry(x, value.kind, value.hours);
  },

  /** One action on every printer where it makes sense. Says what happened on each. */
  async controlAll(action, value, only) {
    if (!Object.hasOwn(ALL, action ?? '')) throw new UserError("That can't be done on every printer at once.");
    if (action === 'home' && !Array.isArray(only)) throw new UserError('Say which printers have an empty bed.');
    const list = this.db.all('SELECT id, name FROM printers').filter(p => { const s = this.drivers.get(p.id).status; return (!Array.isArray(only) || only.includes(p.id)) && s.online && ALL[action](s, value); });
    const results = await Promise.allSettled(list.map(p => this.control(p.id, action, action === 'speed' ? paceOf(this.drivers.get(p.id).status, value) : value)));
    return {
      done: list.filter((_, i) => results[i].status === 'fulfilled').map(p => p.name),
      failed: list.flatMap((p, i) => (results[i].reason ? [{ name: p.name, error: results[i].reason.message }] : [])),
    };
  },

  async heat(id, d, part, value) {
    const max = MODELS[this.printer(id).model].max[part], temp = part === 'bed' ? value : value?.temp, index = value?.index;
    if (!Number.isInteger(temp) || temp < 0 || temp > max) throw new UserError(`Choose a temperature from 0 to ${max}°.`);
    if (part === 'nozzle' && !(Number.isInteger(index) && d.status.nozzles?.[index])) throw new UserError('That nozzle does not exist.');
    if (part === 'bed') await d.setBed(temp); else await d.setNozzle(index, temp);
    if (temp === 0 || ACTIVE.has(d.status.state)) return;
    this.autoOff(id);
  },
  /** Heat turned on with no print running goes off by itself, in case it is forgotten while you are away. */
  autoOff(id) {
    this.endPreheat(id);
    if (!this.drivers.has(id)) return; // removed meanwhile
    this.preheats.set(id, setTimeout(() => this.coolDown(id).catch(e => console.error(e.message)), this.preheatMs ?? this.prefs.heatOff * 60000));
  },
  endPreheat(id) { clearTimeout(this.preheats.get(id)); this.preheats.delete(id); },
  async coolDown(id) {
    const d = this.drivers.get(id);
    this.endPreheat(id);
    if (!d?.status.online || ACTIVE.has(d.status.state)) return;
    await d.setBed(0);
    for (const i of d.status.nozzles.keys()) await d.setNozzle(i, 0);
  },
};
