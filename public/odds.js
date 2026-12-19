// How likely a print is to come out well, and what went wrong with prints like it before. From your own history only.
import { failurePatterns, WHY } from './patterns.js';

const DAY = 864e5, kind = t => String(t || '').trim().toUpperCase();
const judged = r => r.s === 'done' || r.s === 'failed';

/**
 * The chance that it finishes. Few prints say little, so each step leans on the one before:
 * all other prints, then this printer, then this material on it, then this very file on the others, then this very file here. No print counts twice.
 */
export function oddsOf(rows, { printer, mats = [], file = '' }, now = Date.now()) {
  const all = rows.filter(r => judged(r) && r.t > now - 365 * DAY), want = new Set(mats.map(kind));
  const lean = (list, base, weight) => (list.filter(r => r.s === 'done').length + base * weight) / (list.length + weight);
  const here = all.filter(r => r.p === printer), same = here.filter(r => (r.m || []).some(([t]) => want.has(kind(t)))), it = file ? here.filter(r => r.n === file) : [], far = file ? all.filter(r => r.p !== printer && r.n === file) : []; // far: this file on the other printers
  const not = (list, part) => { const s = new Set(part); return list.filter(r => !s.has(r)); };
  const rate = lean(it, lean(far, lean(not(same, it), lean(not(here, [...same, ...it]), lean(not(all, [...here, ...far]), 0.92, 5), 8), 6), 6), 4);
  return { rate: Math.round(rate * 100), n: same.length, done: same.filter(r => r.s === 'done').length, here: here.length };
}

/** What is known to go wrong with this: [{ title, text, advice }], at most three, the clearest first. */
export function risksOf(rows, { printer, mats = [], file = '', seconds = 0 }, names = new Map(), now = Date.now()) {
  const kinds = new Set(mats.map(kind)), out = [], who = names.get(printer) || 'this printer';
  const want = g => (g.what === 'pair' && g.p === printer && kinds.has(g.m)) || (g.what === 'material' && kinds.has(g.m)) || (g.what === 'printer' && g.p === printer) || (g.what === 'file' && g.name === file) || (g.what === 'length' && seconds >= 8 * 3600);
  const tries = rows.filter(r => judged(r) && r.p === printer && r.n === file).sort((a, b) => b.t - a.t);
  const run = tries.findIndex(r => r.s === 'done'), bad = run < 0 ? tries.length : run;
  if (bad >= 2) {
    const why = tries.slice(0, bad).map(r => r.r).find(Boolean);
    out.push({ what: 'file', title: `It failed the last ${bad} times on ${who}`, text: why ? `Last reason: ${why.toLowerCase()}.` : 'No reason was written down.', advice: WHY[why] || 'Change something before trying again: add a brim or supports, turn it, or slice it with another profile.' });
  }
  for (const g of failurePatterns(rows, { days: 180, want }, names, now).list) {
    if (g.what === 'file' && bad >= 2) continue;
    if (g.what === 'material') { // fails elsewhere, but not on this printer: nothing to warn about
      const mine = rows.filter(r => judged(r) && r.p === printer && r.t > now - 180 * DAY && (r.m || []).some(([t]) => kind(t) === g.m)), f = mine.filter(r => r.s === 'failed').length;
      if (mine.length >= 5 && f / mine.length * 100 < g.rate / 2) continue;
    }
    const name = g.what === 'length' ? 'Long prints' : g.what === 'file' ? 'This file' : g.name;
    out.push({ what: g.what, title: `${name} ${g.what === 'printer' || g.what === 'material' || g.what === 'pair' || g.what === 'file' ? 'fails' : 'fail'} more often than the rest`, text: `${g.f} of ${g.n} failed (${g.rate}%), against ${g.rest}% for everything else.${g.reason ? ` Mostly: ${g.reason.toLowerCase()}.` : ''}`, advice: g.advice });
  }
  return out.slice(0, 3);
}
