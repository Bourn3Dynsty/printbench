// The printers' numbers in the Prometheus text format, for Grafana, Home Assistant or any other scraper.
import { createHash, timingSafeEqual } from 'node:crypto';

const label = v => String(v ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
const hash = v => createHash('sha256').update(String(v)).digest();

/** True when the Authorization header carries the token set in PRINT_BENCH_METRICS_TOKEN. */
export function metricsAllowed(header, token = process.env.PRINT_BENCH_METRICS_TOKEN) {
  const given = /^Bearer\s+(.+)$/i.exec(header || '')?.[1];
  return !!token && token.length >= 16 && !!given && timingSafeEqual(hash(given), hash(token));
}

export function metricsText(m) {
  const out = [], seen = new Set();
  const put = (name, help, type, value, labels = {}) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return;
    if (!seen.has(name)) { seen.add(name); out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`); }
    const l = Object.entries(labels).map(([k, v]) => `${k}="${label(v)}"`).join(',');
    out.push(`${name}${l ? `{${l}}` : ''} ${Number(value)}`);
  };
  const printers = m.db.all('SELECT id, name, model FROM printers ORDER BY id');
  const sum = new Map(m.db.all(`SELECT printer_id, SUM(status = 'done') AS done, SUM(status IN ('failed', 'cancelled')) AS failed, COALESCE(SUM(grams), 0) AS grams,
    COALESCE(SUM(CASE WHEN started IS NOT NULL AND ended IS NOT NULL THEN ended - started ELSE 0 END), 0) / 1000 AS secs FROM jobs GROUP BY printer_id`).map(r => [r.printer_id, r]));
  for (const p of printers) {
    const s = m.drivers.get(p.id)?.status || {}, l = { printer: p.name, id: p.id, model: p.model }, t = sum.get(p.id) || {};
    put('printbench_printer_online', 'Whether Print Bench can reach the printer.', 'gauge', s.online ? 1 : 0, l);
    put('printbench_printer_printing', 'Whether the printer is printing or paused.', 'gauge', ['printing', 'paused'].includes(s.state) ? 1 : 0, l);
    for (const st of ['idle', 'preparing', 'printing', 'paused', 'finished', 'failed', 'error', 'offline']) put('printbench_printer_state', 'The printer\'s state: 1 for the current one.', 'gauge', s.state === st ? 1 : 0, { ...l, state: st });
    put('printbench_print_progress_percent', 'How far the current print is.', 'gauge', s.state && ['printing', 'paused'].includes(s.state) ? s.progress ?? 0 : null, l);
    put('printbench_print_remaining_seconds', 'Time the printer expects the current print to need.', 'gauge', ['printing', 'paused'].includes(s.state) ? s.remaining ?? null : null, l);
    put('printbench_print_layer', 'Layer being printed.', 'gauge', ['printing', 'paused'].includes(s.state) ? s.layer || null : null, l);
    (s.nozzles || []).forEach((n, i) => {
      put('printbench_nozzle_celsius', 'Nozzle temperature.', 'gauge', n.temp, { ...l, nozzle: n.label || i });
      put('printbench_nozzle_target_celsius', 'Nozzle target temperature.', 'gauge', n.target, { ...l, nozzle: n.label || i });
    });
    put('printbench_bed_celsius', 'Bed temperature.', 'gauge', s.bed?.temp, l);
    put('printbench_bed_target_celsius', 'Bed target temperature.', 'gauge', s.bed?.target, l);
    put('printbench_chamber_celsius', 'Chamber temperature.', 'gauge', s.chamber?.temp ?? (typeof s.chamber === 'number' ? s.chamber : null), l);
    for (const x of s.slots || []) if (typeof x.remain === 'number') put('printbench_spool_remaining_percent', 'Filament left on a spool, as the printer reports it.', 'gauge', x.remain, { ...l, slot: x.label || x.id, type: x.type || '' });
    for (const [i, hum] of (s.humidity || []).entries()) if (typeof hum === 'number') put('printbench_ams_humidity_percent', 'Humidity in an AMS.', 'gauge', hum, { ...l, ams: i });
    const plug = m.plugView?.(p.id);
    if (plug?.reached) {
      put('printbench_plug_on', 'Whether the printer\'s smart plug is on.', 'gauge', plug.on ? 1 : 0, l);
      put('printbench_plug_watts', 'Power the printer draws, from its smart plug.', 'gauge', plug.watts, l);
    }
    put('printbench_prints_done_total', 'Prints that finished.', 'counter', t.done || 0, l);
    put('printbench_prints_failed_total', 'Prints that failed or were cancelled.', 'counter', t.failed || 0, l);
    put('printbench_filament_grams_total', 'Filament the prints were sliced to use.', 'counter', Math.round(t.grams || 0), l);
    put('printbench_print_seconds_total', 'Time spent printing.', 'counter', Math.round(t.secs || 0), l);
  }
  put('printbench_queue_waiting', 'Prints waiting in the queue.', 'gauge', m.db.get('SELECT COUNT(*) AS n FROM waiting WHERE approved = 1').n);
  put('printbench_spools', 'Spools in the inventory.', 'gauge', m.db.get('SELECT COUNT(*) AS n FROM spools').n);
  return out.join('\n') + '\n';
}
