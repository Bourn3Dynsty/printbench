// The printer's own settings and filament slots on Bambu Lab printers.
// Field positions and command names follow Bambu Studio's published source.
import { MODELS } from '../models.js';

const bit = (flags, n, len = 1) => Number((flags >> BigInt(n)) & ((1n << BigInt(len)) - 1n));
const hex = v => (/^[0-9a-f]+$/i.test(v || '') ? BigInt('0x' + v) : null);
const LEVELS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];

/**
 * Each entry is listed only if this printer reports it, with how to change it:
 * cmd(on, level) gives [type, body] for a command.
 */
function table(p) {
  const cfg = hex(p.cfg), fun = hex(p.fun), x = p.xcam || {}, xc = Number.isInteger(x.cfg) ? BigInt(x.cfg) : null, cam = p.ipcam || {}, ams = p.ams || {};
  const hf = Number.isInteger(p.home_flag) ? BigInt(p.home_flag >>> 0) : null;
  const has = (funBit, flagBit) => (fun !== null && bit(fun, funBit) === 1) || (hf !== null && bit(hf, flagBit) === 1);
  const either = (cfgBit, old) => (cfg !== null ? bit(cfg, cfgBit) === 1 : old);
  const flag = n => (hf === null ? undefined : bit(hf, n) === 1);
  const enabled = v => (v === undefined ? undefined : v === 'enable');
  const watch = (module, level) => (on, l) => ['xcam', { command: 'xcam_control_set', module_name: module, control: on, enable: on, print_halt: true, ...(level && { halt_print_sensitivity: l || level }) }];
  const option = key => on => ['print', { command: 'print_option', [key]: on }];
  const camera = command => on => ['camera', { command, control: on ? 'enable' : 'disable' }];
  const out = [], add = (group, id, label, on, cmd, more) => { if (typeof on === 'boolean') out.push({ group, id, label, on, cmd, ...more }); };

  const W = 'Watching the print';
  if (xc !== null) {
    for (const [id, label, module, at] of [
      ['spaghetti', 'Spot failed prints (spaghetti)', 'spaghetti_detector', 7], ['pileup', 'Spot filament piling up in the chute', 'pileup_detector', 10],
      ['clump', 'Spot filament clumping on the nozzle', 'clump_detector', 13], ['air', 'Spot printing in mid-air', 'airprint_detector', 16],
    ]) {
      const level = LEVELS[bit(xc, at + 1, 2)]?.[0] || 'medium';
      add(W, id, label, bit(xc, at) === 1, watch(module, level), { level, levels: LEVELS });
    }
  } else {
    const level = (cfg !== null ? ['never_halt', 'low', 'medium', 'high'][bit(cfg, 13, 2)] : x.halt_print_sensitivity) || 'medium';
    const known = x.printing_monitor ?? x.spaghetti_detector;
    if (known !== undefined) {
      add(W, 'ai', 'Spot failed prints with the camera', either(15, known), watch(x.printing_monitor === undefined ? 'spaghetti_detector' : 'printing_monitor', level),
        { level, levels: [['never_halt', 'Warn only'], ...LEVELS] });
    }
  }
  if (x.first_layer_inspector !== undefined) add(W, 'firstLayer', 'Inspect the first layer', either(12, x.first_layer_inspector), watch('first_layer_inspector'));
  add(W, 'plate', 'Check that the right build plate is on', x.buildplate_marker_detector, watch('buildplate_marker_detector'));
  if (has(9, 19)) add(W, 'tangle', 'Spot tangled filament', either(23, flag(20)), option('filament_tangle_detect'));
  if (has(13, 25)) add(W, 'blob', 'Spot a blob around the nozzle', either(24, flag(24)), option('nozzle_blob_detect'));
  add(W, 'recovery', 'Recover when the motors lose position', either(16, flag(4)), on => ['print', { command: 'print_option', option: on ? 1 : 0, auto_recovery: on }]);

  add('Camera', 'timelapse', 'Make a time-lapse of prints', either(5, enabled(cam.timelapse)), camera('ipcam_timelapse'));
  add('Camera', 'record', 'Record video while printing', either(3, enabled(cam.ipcam_record)), camera('ipcam_record_set'));

  if (ams.ams?.length) {
    const now = { tray_read_option: either(0, ams.insert_flag), startup_read_option: either(1, ams.power_on_flag), calibrate_remain_flag: either(17, flag(7)) };
    // The printer takes these three together, so the others are sent back as they are.
    const known = Object.values(now).every(v => typeof v === 'boolean'), set = key => on => ['print', { command: 'ams_user_setting', ams_id: -1, ...now, [key]: on }];
    if (known) {
      add('AMS', 'amsInsert', 'Read spool tags when filament goes in', now.tray_read_option, set('tray_read_option'));
      add('AMS', 'amsStart', 'Read spool tags when switched on', now.startup_read_option, set('startup_read_option'));
      add('AMS', 'amsRemain', 'Estimate how much is left', now.calibrate_remain_flag, set('calibrate_remain_flag'));
    }
    add('AMS', 'amsRefill', 'Continue with a matching spool when one runs out', either(18, flag(10)), option('auto_switch_filament'));
  }
  if (has(8, 18)) add('Printer', 'sound', 'Printer sounds', either(22, flag(17)), option('sound_enable'));
  return out;
}

export const readOptions = p => table(p).map(({ cmd, ...o }) => o);
export function optionCommand(p, id, on, level) {
  const o = table(p).find(x => x.id === id);
  if (!o) throw new Error('This printer does not report that setting.');
  return o.cmd(on, level);
}

// Bambu's generic presets: code, lowest and highest nozzle temperature.
export const GENERIC = {
  PLA: ['GFL99', 190, 240], PETG: ['GFG99', 220, 270], ABS: ['GFB99', 240, 280], ASA: ['GFB98', 240, 280], TPU: ['GFU99', 200, 250],
  PC: ['GFC99', 260, 290], PA: ['GFN99', 240, 280], 'PLA-CF': ['GFL98', 190, 240], 'PETG-CF': ['GFG98', 240, 270],
};

/** Units whose slots don't follow from their number: the AMS Lite of an A2L, and the ones that feed one hotend per spool in the H3C and P3C. */
export const OWN = { 16: 24, 32: 28, 33: 37 };
/** The unit a slot number belongs to on this model, when it is one of those. */
export const ownUnit = (slot, model) => { const u = MODELS[model]?.each || (model === 'a2l' ? 16 : 0); return u && slot >= OWN[u] && slot < 128 ? { ams_id: u, slot_id: slot - OWN[u] } : null; };

/** The app's slot number -> the unit and tray the printer uses. */
export function place(slot, model) {
  // With one nozzle the outside spool is always unit 255 here. A P1S refuses the change under its other number.
  if (slot >= 247) return { ams_id: MODELS[model]?.nozzles ? slot : 255, slot_id: 0, tray_id: 254 };
  const own = ownUnit(slot, model);
  if (own) return { ...own, tray_id: own.slot_id };
  return slot >= 128 ? { ams_id: slot, slot_id: 0, tray_id: 0 } : { ams_id: slot >> 2, slot_id: slot & 3, tray_id: slot & 3 };
}

/** The middle of the temperatures the printer holds for a slot, as Bambu Studio uses when changing filament. */
export function slotTemp(p, slot, model) {
  const at = place(slot, model), t = (p.ams?.ams || []).find(u => Number(u.id) === at.ams_id)?.tray?.find(x => Number(x.id) === at.slot_id);
  const low = Number(t?.nozzle_temp_min), high = Number(t?.nozzle_temp_max);
  return low > 150 && high >= low && high <= 320 ? Math.round((low + high) / 2) : 220;
}
