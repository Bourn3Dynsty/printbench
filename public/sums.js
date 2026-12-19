// Adding up a quote. Used by the server and by the page, so both always say the same.
const cents = v => Math.round((v + Number.EPSILON) * 100) / 100;
export const lineSum = l => cents(l.count * l.each);
/** Each line is rounded by itself, as it is on the sheet, so the sheet always adds up. */
export function sums(q) {
  const net = cents(q.lines.reduce((a, l) => a + lineSum(l), 0)), off = cents(net * (q.off || 0) / 100), tax = cents((net - off) * (q.tax || 0) / 100);
  return { net, off, tax, total: cents(net - off + tax) };
}
/** Splits a price over several lines by weight, to the cent, with what rounding leaves on the last one. */
export function share(total, weights) {
  const all = weights.reduce((a, w) => a + w, 0); let left = cents(total);
  return weights.map((w, i) => { if (i === weights.length - 1) return cents(left); const v = cents(total * (all > 0 ? w / all : 1 / weights.length)); left -= v; return v; });
}
