// The settings a model was made with. A project saved by Bambu Studio or OrcaSlicer says which of the slicer's qualities its
// maker started from and what they changed. Those changes are laid over the same quality on your printer. What belongs to the
// maker's own printer (speeds, line widths, the purge tower) only comes along when yours uses the same profile.
import { cleanOwn } from './slice.js';

const one = v => (Array.isArray(v) ? v[0] : v), list = v => (Array.isArray(v) ? v : []), word = (v, max) => String(one(v) ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const label = n => word(n, 120).split(' @')[0].trim(), same = (a, b) => label(a).toLowerCase().replace(/\s/g, '') === label(b).toLowerCase().replace(/\s/g, '');
/** For files that don't say what was changed: what makers usually set, and what means the same on every printer. */
const USUAL = ['wall_loops', 'sparse_infill_density', 'sparse_infill_pattern', 'top_shell_layers', 'top_shell_thickness', 'bottom_shell_layers', 'bottom_shell_thickness', 'top_surface_pattern', 'bottom_surface_pattern', 'enable_support', 'support_type', 'support_style', 'support_threshold_angle',
  'support_on_build_plate_only', 'support_top_z_distance', 'support_interface_top_layers', 'brim_type', 'brim_width', 'brim_object_gap', 'seam_position', 'ironing_type', 'fuzzy_skin', 'spiral_mode', 'wall_generator', 'wall_sequence', 'raft_layers', 'infill_direction', 'only_one_wall_top', 'detect_thin_wall'];
const NEVER = /^(timelapse_type|exclude_object|filename_format|.*_gcode|reduce_infill_retraction)$/;
const TIED = /speed|acceleration|jerk|line_width|volumetric|standby|ooze|arc_fitting|^resolution$|prime_tower|prime_volume|wipe_tower|^print_sequence$|extruder|interlocking/;
const NOZZLE = /layer_height|layer_print_height|line_width/;
const num = (v, low, high) => { const n = parseFloat(one(v)); return Number.isFinite(n) ? Math.min(high, Math.max(low, Math.round(n))) : undefined; };
const plain = k => k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

/** What tidy() left of a project's settings, as choices and as words; null when the file has none. */
export function madeWith(s) {
  const layer = Number(one(s?.layer_height)), name = word(s?.print_settings_id, 100);
  if (!name || !(layer > 0 && layer <= 2)) return null;
  const base = word(list(s.inherits_group)[0], 120) || name, told = Array.isArray(s.different_settings_to_system);
  const keys = [...new Set(told ? String(s.different_settings_to_system[0] || '').split(';').map(k => k.trim()).filter(Boolean) : USUAL)];
  const all = cleanOwn(Object.fromEntries(keys.filter(k => Object.hasOwn(s, k) && !NEVER.test(k) && !(/_filament$/.test(k) && one(s[k]) === '0')).map(k => [k, s[k]])));
  const on = one(s.enable_support) === '1', kind = word(s.support_type, 30), brim = one(s.brim_type);
  const set = { infill: num(s.sparse_infill_density, 0, 100), walls: num(s.wall_loops, 1, 10), support: on ? (/^(tree|hybrid)/.test(kind) ? 'tree' : 'normal') : 'none', brim: brim === 'no_brim' ? 'none' : !brim || brim === 'auto_brim' ? 'auto' : 'wide' };
  const pattern = word(s.sparse_infill_pattern, 30).replace(/[^\w -]/g, '');
  const facts = [`${layer} mm layers`, set.walls !== undefined && `${set.walls} ${set.walls === 1 ? 'wall' : 'walls'}`, set.infill !== undefined && `${set.infill}%${pattern && set.infill ? ` ${pattern}` : ''} infill`, on ? `${set.support} supports${/manual/.test(kind) ? ', only where they were painted' : ''}` : 'no supports', set.brim === 'none' ? 'no brim' : set.brim === 'wide' && 'a brim'].filter(Boolean);
  // Not told twice: what the facts and the choices in the window already say.
  const shown = /^(layer_height|wall_loops|sparse_infill_density|sparse_infill_pattern|enable_support|support_type|brim_type)$/;
  return { name: label(name), base, layer, nozzle: word(s.nozzle_diameter, 5), printer: word(s.printer_model, 60), set, facts, all, more: told ? Object.entries(all).filter(([k]) => !shown.test(k)).map(([k, v]) => [plain(k), word(v, 60)]) : [] };
}

/** The model's settings for one printer and nozzle: { quality, own, same }. qualities are the slicer's, with their layers. */
export function fitMade(made, qualities, nozzle) {
  const fits = !made.nozzle || Number(made.nozzle) === Number(nozzle), far = q => Math.abs(q.layer - made.layer);
  const exact = qualities.find(q => q.name === made.base);
  const usual = qualities.find(q => q.usual) || qualities.find(q => /standard/i.test(q.label)) || qualities[0];
  const near = [...qualities].sort((a, b) => far(a) - far(b) || !!b.usual - !!a.usual || /standard/i.test(b.label) - /standard/i.test(a.label))[0];
  const at = exact || (fits ? qualities.find(q => same(q.name, made.base)) || near : usual);
  if (!at) return null;
  const own = Object.fromEntries(Object.entries(made.all).filter(([k]) => (exact || !TIED.test(k)) && (fits || !NOZZLE.test(k))));
  if (fits && Math.abs(at.layer - made.layer) > 1e-6) own.layer_height = String(made.layer);
  return { quality: at.name, own, same: !!exact };
}
