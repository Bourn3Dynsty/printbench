// Drying filament in an AMS that can heat. Formats, limits and temperatures come from Bambu Studio's source.
// Only temperatures that every loaded material stands are offered, because soft filament can jam the inlet.
import { OWN } from './bambu-settings.js';

const TOP = { 3: 65, 4: 85, 6: 85 }; // highest temperature by kind of unit: AMS 2 Pro, AMS HT, and the one in the H3C
export const DRY = { // temperature, hours, and where each gets soft
  PLA: [45, 12, 50], TPU: [45, 12, 50], PETG: [65, 12, 60], PVA: [65, 12, 75], ABS: [65, 12, 80], ASA: [65, 12, 85], PC: [65, 12, 90], PA: [65, 12, 150],
};
const WHY = ['a print is using it', 'there is not enough power', 'the AMS is busy', 'filament is at the outlet of the AMS, so unload it first', 'it is just starting', 'the printer is in its 2D mode', 'it is drying already', 'it is being updated', 'it needs its own power adapter plugged in', 'it is just stopping', 'filament is at the outlet of the AMS, so pull it out by hand'];
const bits = (hex, at, n) => (/^[0-9a-f]+$/i.test(hex || '') ? Number((BigInt(`0x${hex}`) >> BigInt(at)) & BigInt((1 << n) - 1)) : 0);
/** "PLA Matte" and "PLA-CF" dry like PLA. An unknown material counts as the most delicate. */
export const dryKind = type => {
  const t = String(type || '').toUpperCase().split(/[\s+-]/)[0].replace(/^PET$/, 'PETG').replace(/^PA\d*$/, 'PA');
  return Object.hasOwn(DRY, t) ? t : 'PLA';
};

export function readDryers(p) {
  if (!bits(p.fun2, 5, 1)) return []; // the printer doesn't take this from other programs
  return (p.ams?.ams || []).flatMap(u => {
    const id = Number(u.id), kind = bits(u.info, 0, 4), zones = Array.isArray(u.zone_info) && u.zone_info.length ? u.zone_info : null;
    if (!TOP[kind]) return [];
    // The unit in the H3C has two parts, and only the one with two slots can dry.
    return (zones ? zones.filter(z => z.zone_slots?.length === 2) : [u]).map(z => {
      const slots = zones ? z.zone_slots.map(Number) : (u.tray || []).map(t => Number(t.id));
      const held = (u.tray || []).filter(t => slots.includes(Number(t.id)) && (t.tray_type || t.state & 3)).map(t => dryKind(t.tray_type)); // the state also shows filament the printer can't name
      const most = Math.min(...held.map(k => DRY[k][0]), TOP[kind]);
      return {
        unit: id, zone: zones ? Number(z.zone_id) : 0, left: Number(z.dry_time) > 0 ? Number(z.dry_time) : 0, // minutes
        name: zones ? `AMS slots ${slots.map(s => s + 1).join(' and ')}` : id >= 128 ? `AMS HT ${id - 127}` : `AMS ${String.fromCharCode(65 + id)}`,
        slots: slots.map(s => (id >= 128 ? id : id in OWN ? OWN[id] + s : id * 4 + s)), // as they are numbered everywhere else
        empty: !held.length, kinds: Object.keys(DRY).filter(k => DRY[k][0] <= most), best: held.length ? held.reduce((a, k) => (DRY[k][0] < DRY[a][0] ? k : a)) : 'PLA',
        cant: (z.dry_sf_reason || []).filter(r => Number(r) !== 6).map(r => WHY[Number(r)] || 'the printer is not ready for it'),
      };
    });
  });
}
export const dryCommand = (d, kind, hours) => {
  const [temp, , soft] = DRY[kind];
  return { command: 'ams_filament_drying', ams_id: d.unit, zone_id: d.zone, mode: 1, filament: kind, temp, duration: hours, humidity: 0, rotate_tray: false, cooling_temp: soft, close_power_conflict: false };
};
export const dryStop = d => ({ command: 'ams_filament_drying', ams_id: d.unit, mode: 0, filament: '', temp: 0, duration: 0, humidity: 0, rotate_tray: false, cooling_temp: 0, close_power_conflict: false });
