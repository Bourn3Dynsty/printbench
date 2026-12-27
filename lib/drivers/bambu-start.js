// Starting a print on printers with two nozzles (H2D, X2D), a rack of hotends (H2C) or one hotend per spool (H3C, P3C).
// The wrong hotend can print in the air or into the bed, so nothing here is a guess: with a rack the printer itself says
// which hotends to use, as Bambu Studio also has it do, and its answer is checked against the file before anything starts.
import { MODELS } from '../models.js';
import { OWN, ownUnit } from './bambu-settings.js';

const FLOWS = { S: 'Standard', A: 'Standard', X: 'Standard', H: 'High Flow', E: 'High Flow', U: 'TPU High Flow', T: 'TPU285', B: 'E3D High Flow' };
const ASKED = { 'TPU High Flow': 'TPU Flow' }; // the one name that differs in the request by group
const RACK = 16, LEFT = 1, NONE = 0xffff, MOST = 32;
const bits = (hex, at, n) => Number((BigInt('0x' + hex) >> BigInt(at)) & ((1n << BigInt(n)) - 1n));
const isHex = v => /^[0-9a-f]+$/i.test(v || '');
const two = v => Number(v).toFixed(2);

/** The file reached the printer, but the print was not started. It can still be started on the printer's screen. */
export class NotStarted extends Error {}

/** A spool's unit and tray on the wire, and its number in the plain list, which leaves out spools outside the AMS. */
export function wire(slot, model) {
  if (slot >= 247) return { flat: -1, ams_id: MODELS[model].nozzles ? slot : 255, slot_id: 0 };
  const own = ownUnit(slot, model);
  if (own) return { flat: slot, ...own };
  return slot >= 128 ? { flat: slot, ams_id: slot, slot_id: 0 } : { flat: slot, ams_id: slot >> 2, slot_id: slot & 3 };
}

/** Filament id (1-based) -> slot id becomes the two mapping lists the printer expects. */
export function buildMapping(mapping, count, model = 'x1c') {
  const flat = [], detail = [];
  for (let id = 1; id <= count; id++) {
    const slot = mapping[id];
    if (slot === undefined || slot === null) { flat.push(-1); detail.push({ ams_id: 255, slot_id: 255 }); continue; }
    const w = wire(slot, model);
    flat.push(w.flat); detail.push({ ams_id: w.ams_id, slot_id: w.slot_id });
  }
  return { flat, detail, useAms: flat.some(s => s >= 0) };
}

/** Whether it picks hotends from a rack: always on an H2C, and on an H2D once one was added. */
export const hasRack = (data, model) => !!MODELS[model].rack || (!!MODELS[model].two && isHex(data.fun) && bits(data.fun, 60, 1) === 1 && hotends(data).some(n => n.pos >= RACK));
/** Which hotend of the printer a slot feeds, when each has its own. */
const feeds = (slot, model) => (slot >= 247 ? 255 - slot : slot - OWN[MODELS[model].each]);
/** Older files only say left or right for each filament. That is all there is to know on a printer without a rack. */
const sided = plan => (plan.nozzles.length || !plan.maps?.length || !plan.sizes?.length ? plan : { ...plan,
  nozzles: [1, 2].map(e => ({ id: e - 1, extruder: e, side: e === 1 ? 'left' : 'right', size: plan.sizes[e - 1] ?? plan.sizes[0], flow: '' })),
  filaments: plan.filaments.map(f => ({ ...f, groups: [1, 2].includes(plan.maps[f.id - 1]) ? [plan.maps[f.id - 1] - 1] : [] })) });

/** The hotends a printer has, by the number used when starting a print. The one on the head keeps its place in the rack. */
export function hotends(data) {
  const n = data.device?.nozzle || {}, home = Number.isInteger(n.tar_id) && n.tar_id >= RACK && n.tar_id < 255 ? n.tar_id : null;
  return (n.info || []).filter(x => Number(x.diameter) > 0 && ((Number(x.stat) || 0) >> 1 & 3) === 0)
    .map(x => ({ pos: Number(x.id) === 0 && home !== null ? home : Number(x.id), size: Math.round(x.diameter * 100) / 100, flow: FLOWS[String(x.type || '')[1]] || '', wear: x.wear ?? 0, cate: x.fila_id || '', color: x.color_m || '' }));
}

/** Which nozzles a spool can reach on a printer with two: left, right or both. */
export function sidesOf(data, slot) {
  if (slot === 254) return ['left'];
  if (slot >= 247 && slot <= 255) return ['right'];
  const unit = (data.ams?.ams || []).find(u => Number(u.id) === (slot >= 128 ? slot : slot >> 2));
  if (!isHex(unit?.info)) return [];
  const to = bits(unit.info, 8, 4);
  if (to === 14) return isHex(data.aux) && bits(data.aux, 29, 1) ? ['left', 'right'] : []; // both go through a track switch
  return to === 1 ? ['left'] : to === 0 ? ['right'] : [];
}

const fits = (n, g) => n.size === g.size && (!g.flow || !n.flow || n.flow === g.flow);
const asked = g => `${g.size} mm${g.flow && g.flow !== 'Standard' ? ` ${g.flow.toLowerCase()}` : ''}`;

/** Everything that can be checked before the file is sent. plan is what the file needs, mapping filament id -> slot. */
export function checkPlan(data, model, plan, mapping, slots = []) {
  const { each } = MODELS[model], rack = !each && hasRack(data, model); if (!each && !rack) plan = sided(plan);
  const name = s => slots.find(x => x.id === s)?.label || `slot ${s}`, have = hotends(data);
  const groupsOf = f => f.groups.map(id => plan.nozzles.find(n => n.id === id)).filter(Boolean);
  if (!have.length) throw new Error('The printer has not said which hotends it has. Wait a moment, then try again.');
  if (!plan.filaments.length) throw new Error('This file does not say which filaments it uses, so it can only be started on the printer.');
  if (!each && !rack && plan.dynamic) throw new Error('This file was sliced for a printer with a rack of hotends, and this one has none. Slice it again.');
  for (const f of plan.filaments) {
    const slot = mapping[f.id], groups = groupsOf(f);
    if (slot === undefined) throw new Error(`Choose where filament ${f.id} comes from.`);
    if (each) {
      const k = feeds(slot, model), at = have.find(n => n.pos === RACK + k);
      if (!at) throw new Error(`Hotend ${k + 1}, which ${name(slot)} feeds, is missing or needs attention.`);
      const g = groups.find(x => !fits(at, x));
      if (g) throw new Error(`Filament ${f.id} was sliced for a ${asked(g)} nozzle, but ${name(slot)} feeds hotend ${k + 1}, which is ${asked(at)}.`);
      continue;
    }
    if (!groups.length) throw new Error('This file does not say which nozzle prints what. Slice it again with a current Bambu Studio, or start it on the printer.');
    const can = sidesOf(data, slot);
    for (const g of groups) {
      if (!can.includes(g.side)) throw new Error(`Filament ${f.id} prints with the ${g.side} nozzle, but ${name(slot)} ${can.length ? `only reaches the ${can[0]} one` : 'does not say which one it reaches'}. Choose another spool, or slice it again.`);
      if (!have.some(n => (g.side === 'left' ? n.pos === LEFT : rack ? n.pos >= RACK : n.pos === 0) && fits(n, g))) throw new Error(`Filament ${f.id} needs a ${asked(g)} nozzle on the ${g.side}, and the printer has none.`);
    }
  }
}

/** The question to the printer, or null when there is nothing to ask. It only works something out: nothing moves. */
export function nozzleRequest(data, model, plan, mapping) {
  if (MODELS[model].each ? !plan.dynamic : !hasRack(data, model)) return null; // each spool has its own hotend, or there are just the two
  if (plan.dynamic) {
    const used = new Set(plan.filaments.flatMap(f => f.groups));
    return { command: 'get_auto_nozzle_mapping', group_info: plan.nozzles.filter(n => used.has(n.id)).map(n => ({ id: n.id, ext: n.extruder, dia: n.size, vol: ASKED[n.flow] || n.flow || 'Standard' })), version: 1 };
  }
  if (!plan.nozzles.some(n => n.side === 'right' && plan.filaments.some(f => f.groups.includes(n.id)))) return null; // the left one is fixed
  const most = Math.max(...plan.filaments.map(f => f.id)), seq = Array(most + 1).fill(-1), from = Array(MOST + 1).fill(NONE), info = [];
  plan.order.forEach((id, i) => { if (id <= most && seq[id] === -1) seq[id] = i; });
  for (const f of plan.filaments) {
    const w = wire(mapping[f.id], model), units = mapping[f.id] >= 247 ? (data.vir_slot || []) : (data.ams?.ams || []).find(u => Number(u.id) === w.ams_id)?.tray || [];
    const t = units.find(x => Number(x.id) === (mapping[f.id] >= 247 ? w.ams_id : w.slot_id)) || {};
    from[f.id] = w.ams_id << 8 | w.slot_id;
    for (const id of f.groups) {
      const n = plan.nozzles.find(x => x.id === id);
      if (n) info.push({ id: f.id, direction: n.extruder === 1 ? 1 : 2, group: n.id, nozzle_d: two(n.size), nozzle_v: n.flow || 'Standard', cate: t.tray_info_idx || '', color: t.tray_color || '' });
    }
  }
  return { command: 'get_auto_nozzle_mapping', calibration: 2, extrude_cali_manual_mode: 0, filament_seq: seq, ams_mapping: from, fila_info: info,
    nozzle_info: hotends(data).map(n => ({ pos: n.pos, nozzle_d: two(n.size), nozzle_v: n.flow, wear: n.wear, cate: n.cate, color: n.color })) };
}

/** Checks the printer's answer against the file and the hotends it has. Returns the list to send along. */
export function checkAnswer(data, model, plan, mapping, reply) {
  const no = why => { throw new NotStarted(`${why} Nothing was started. The file is on the printer: open it on its screen, check the nozzles and start it there.`); };
  if (!reply) no('The printer did not say which nozzles to use.');
  const list = reply.mapping, byGroup = plan.dynamic, each = MODELS[model].each, have = hotends(data), taken = new Map();
  if (!!Number(reply.version) !== byGroup) no('The printer answered a different question about its nozzles.');
  if (!Array.isArray(list) || !list.length || !list.every(Number.isInteger)) no('The printer could not work out which nozzles to use.');
  for (const f of plan.filaments) {
    for (const id of f.groups) {
      const g = plan.nozzles.find(n => n.id === id), pos = list[byGroup ? id : f.id - 1];
      if (!each && g?.side === 'left') { if (![LEFT, -1, NONE, undefined].includes(pos)) no(`The printer chose nozzle ${pos} for filament ${f.id}, which belongs to the left one.`); continue; }
      const n = have.find(x => x.pos === pos && x.pos >= RACK);
      if (!g || !n || !fits(n, g)) no(`The printer's choice of nozzle for filament ${f.id} does not match the file.`);
      if (each && pos !== RACK + feeds(mapping[f.id], model)) no(`The printer chose a hotend for filament ${f.id} that its spool does not feed.`);
      if (byGroup && taken.has(pos) && taken.get(pos) !== id) no('The printer chose one nozzle for two jobs that need their own.');
      taken.set(pos, id);
    }
  }
  return list.slice(0, MOST);
}
