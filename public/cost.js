// What a print costs. Used by the server when a print ends, and by the pages for estimates.
/** prefs holds the prices: filament per kg, electricity per kWh, and for each printer its average watts and cost per hour. */
/** wh: the energy a smart plug measured, used instead of the printer's typical watts. */
export function costs(prefs, { grams = 0, seconds = 0, printer, perKg, wh }) {
  const [watts = 0, hourly = 0] = prefs.machines?.[printer] || [], hours = seconds / 3600;
  const filament = (grams || 0) / 1000 * (perKg ?? prefs.price ?? 0), power = (wh ?? watts * hours) / 1000 * (prefs.kwh || 0), machine = hourly * hours;
  return { filament, power, machine, total: filament + power + machine };
}
/** True once any price is set, so nothing is shown as costing 0 only because nobody filled it in. */
export const priced = prefs => prefs.price > 0 || Object.values(prefs.machines || {}).some(([w, hourly]) => hourly > 0 || (w > 0 && prefs.kwh > 0));
/** What to ask for a job: what it costs, your time, anything extra, and your markup on top. */
export const quote = (prefs, cost, { minutes = 0, extra = 0 } = {}) => (cost + minutes / 60 * (prefs.labor || 0) + extra) * (1 + (prefs.markup || 0) / 100);
export const money = (prefs, v) => `${prefs.currency}${v.toFixed(2)}`;
