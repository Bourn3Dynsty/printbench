// Two to five prints side by side: what was different between the one that worked and the one that didn't.
import { h, show, dialog } from './ui.js';
import { app, time, grams } from './common.js';
import { money } from './cost.js';

const RESULT = { done: 'Finished', failed: 'Failed', cancelled: 'Cancelled', unknown: 'Lost track' };
// The slicer settings a file keeps, in words.
const SETTINGS = [['print_settings_id', 'Process'], ['filament_settings_id', 'Filament profile'], ['layer_height', 'Layer height', 'mm'], ['initial_layer_print_height', 'First layer height', 'mm'], ['nozzle_diameter', 'Nozzle', 'mm'],
  ['nozzle_temperature', 'Nozzle temperature', '°'], ['nozzle_temperature_initial_layer', 'First layer nozzle', '°'], ['curr_bed_type', 'Plate'], ['hot_plate_temp', 'High temp plate', '°'], ['textured_plate_temp', 'Textured plate', '°'],
  ['cool_plate_temp', 'Cool plate', '°'], ['eng_plate_temp', 'Engineering plate', '°'], ['chamber_temperatures', 'Chamber', '°'], ['wall_loops', 'Walls'], ['sparse_infill_density', 'Infill'], ['sparse_infill_pattern', 'Infill pattern'],
  ['enable_support', 'Supports'], ['support_type', 'Support type'], ['brim_type', 'Brim'], ['brim_width', 'Brim width', 'mm'], ['outer_wall_speed', 'Outer wall speed', 'mm/s'], ['inner_wall_speed', 'Inner wall speed', 'mm/s'],
  ['sparse_infill_speed', 'Infill speed', 'mm/s'], ['initial_layer_speed', 'First layer speed', 'mm/s'], ['travel_speed', 'Travel speed', 'mm/s'], ['fan_min_speed', 'Fan, least', '%'], ['fan_max_speed', 'Fan, most', '%'],
  ['close_fan_the_first_x_layers', 'No fan for first layers'], ['filament_max_volumetric_speed', 'Max flow', 'mm³/s'], ['enable_prime_tower', 'Prime tower'], ['seam_position', 'Seam'], ['z_hop', 'Z hop', 'mm'],
  ['retraction_length', 'Retraction', 'mm'], ['ironing_type', 'Ironing']];
const said = (v, unit) => {
  if (v === undefined || v === null || v === '') return '';
  const list = (Array.isArray(v) ? v : [v]).map(String), one = list.every(x => x === list[0]) ? [list[0]] : list;
  const words = one.map(x => (x === '1' && !unit ? 'On' : x === '0' && !unit ? 'Off' : `${x}${unit && !/[a-z%°]$/i.test(x) ? (unit === '%' || unit === '°' ? unit : ` ${unit}`) : ''}`));
  return words.join(', ');
};

const materials = v => { try { const l = JSON.parse(v); return Array.isArray(l) ? l.map(([t, g]) => `${t || 'Filament'} ${grams(g)}`).join(', ') : String(v); } catch { return v || ''; } };

export function compareDialog(jobs) {
  const files = new Map(app.data.files.map(f => [f.id, f])), priced = jobs.some(j => j.cost > 0);
  const rows = [
    ['Result', j => [RESULT[j.status] || j.status, j.status !== 'done' && j.progress ? ` at ${j.progress}%` : ''].join('')],
    ['Why', j => j.reason], ['Printer', j => j.printer], ['Plate', j => (j.plate > 1 ? `Plate ${j.plate}` : '')],
    ['Started by', j => j.who || j.asked], ['Started', j => (j.started ? new Date(j.started).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')],
    ['Took', j => (j.started && j.ended ? time((j.ended - j.started) / 1000) : '')], ['Filament', j => (j.grams ? grams(j.grams * j.progress / 100) : '')],
    ['Materials', j => materials(j.materials)], ...(priced ? [['Cost', j => (j.cost > 0 ? money(app.data.prefs, j.cost) : '')]] : []),
    ['Energy', j => (j.energy > 0 ? `${(j.energy / 1000).toFixed(2)} kWh` : '')], ['Printer errors', j => j.errors], ['Note', j => j.remark],
    ...SETTINGS.map(([k, name, unit]) => [name, j => said(files.get(j.file_id)?.meta.settings?.[k], unit)]),
  ].map(([name, get]) => [name, jobs.map(j => String(get(j) ?? ''))]).filter(([, v]) => v.some(Boolean));
  const differs = v => new Set(v).size > 1;
  let onlyDiff = false;
  const body = h('tbody'), draw = () => body.replaceChildren(...rows.filter(([, v]) => !onlyDiff || differs(v)).map(([name, v]) =>
    h('tr', { class: differs(v) ? 'differs' : '' }, h('th', { scope: 'row' }, name), v.map(x => h('td', null, x || '–')))));
  draw();
  const lost = jobs.filter(j => !files.has(j.file_id)).length;
  show(`${jobs.length} prints side by side`, h('div', { class: 'stack' },
    h('label', { class: 'line' }, h('span', null, 'Only what differs'), h('input', { type: 'checkbox', role: 'switch', onchange: e => { onlyDiff = e.target.checked; draw(); } })),
    h('div', { class: 'tablewrap compare' }, h('table', null, h('thead', null, h('tr', null, h('th', null, ''), jobs.map(j => h('th', { scope: 'col' }, j.film > 0 && h('img', { src: `/api/jobs/${j.id}/photo`, alt: '', loading: 'lazy' }), j.name)))), body)),
    h('p', { class: 'dim small' }, 'Highlighted rows differ.', lost ? ` Slicer settings are missing for ${lost === 1 ? 'one print' : `${lost} prints`} whose file is no longer in Files.` : '')),
  h('button', { class: 'primary', onclick: () => dialog.close() }, 'Close'));
  dialog.classList.add('look');
}
