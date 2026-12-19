// Reads a question about the workshop: what thing, how many, which filament, which printer and by when. No guessing:
// when it is not one of the questions the app can work out, kind stays empty.
import { stem } from './cleanup.js';
import { local, wall } from '../public/planday.js';

const HOUR = 36e5;
export const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const COLORS = ['dark gray', 'light gray', 'dark blue', 'light blue', 'dark green', 'light green', 'dark red', 'light red', 'black', 'white', 'gray', 'grey', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown'];
const KINDS = ['PLA', 'PETG', 'PCTG', 'ABS', 'ASA', 'TPU', 'PA6', 'PA12', 'PAHT', 'PPA', 'PA', 'PC', 'PVA', 'HIPS', 'PET'], SAID = { nylon: 'PA', flexible: 'TPU', polycarbonate: 'PC' };
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, twelve: 12, twenty: 20 };
/** Words that say nothing about which file is meant. */
const FILLER = new Set(('can could will would do does did i we you my our me the a an in on of by for to with from finish finished print prints printed printing make made done ready get have has enough much many more how when what which where is are it ' +
  'there left be if this that these those copies copy pieces piece please need at before until and or out all still time long take cost costs price next best printer printers use using filament spool spools gram grams kg week weekend days day hours hour ' +
  'am pm who why fail fails failed failing often most should start now queue everything first job jobs plate s got free empty').split(' '));
const single = w => (w.length > 3 ? w.replace(/(ch|sh|x|ss)es$/, '$1').replace(/ies$/, 'y').replace(/([^s])s$/, '$1') : w);
export const wordsOf = t => stem(t).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map(single);
/** The same word, or one that starts with the other, as "clip" and "clips" or "organizer" and "organize". */
export const alike = (a, b) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)));

/** "by Friday", "tomorrow at 6 pm", "in 3 days", "by 24 Dec": the moment meant, and the words that said it. */
export function readTime(text, tz, now = Date.now()) {
  const t = ` ${text.toLowerCase()} `, n = local(tz, now), on = (plus, clock) => wall(tz, n.y, n.m, n.d + plus, clock), cut = [];
  const c = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(t) || /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(t) || /\b(noon|midnight)\b/.exec(t);
  let clock = '';
  if (c) {
    cut.push(c[0].trim());
    if (c[1] === 'noon') clock = '12:00'; else if (c[1] === 'midnight') clock = '23:59';
    else { if (c[3] && (+c[1] > 12 || +c[1] < 1)) return null; const h = c[3] ? +c[1] % 12 + (c[3] === 'pm' ? 12 : 0) : +c[1]; clock = `${String(h).padStart(2, '0')}:${c[2] || '00'}`; }
  }
  const end = clock || '23:59', say = (plus, hit) => ({ at: on(plus, end), cut: [...cut, hit.trim()] });
  let m;
  if ((m = /\b(the )?day after tomorrow\b/.exec(t))) return say(2, m[0]);
  if ((m = /\btomorrow\b/.exec(t))) return say(1, m[0]);
  if ((m = /\b(today|tonight|this evening)\b/.exec(t))) return say(0, m[0]);
  if ((m = /\bin (\d+|an?|one|two|three|four|five|six|seven) (hour|day|week)s?\b/.exec(t))) { const k = NUMBERS[m[1]] || +m[1]; return m[2] === 'hour' ? { at: now + k * HOUR, cut: [m[0]] } : say(k * (m[2] === 'week' ? 7 : 1), m[0]); }
  if ((m = /\b(end of (the |this )?week|this week|(this |the )?weekend)\b/.exec(t))) return say((7 - n.wd) % 7, m[0]);
  if ((m = new RegExp(`\\b(next |this )?(${DAYS.join('|')}|mon|tue|wed|thu|fri)\\b`).exec(t))) {
    const d = DAYS.findIndex(x => x.startsWith(m[2])); let plus = (d - n.wd + 7) % 7;
    if (plus === 0 && (m[1] === 'next ' || (clock && on(0, clock) <= now))) plus = 7;
    return say(plus, m[0]);
  }
  const names = MONTHS.join('|'), date = (d, mo, hit) => ({ at: wall(tz, n.y + (mo < n.m || (mo === n.m && d < n.d) ? 1 : 0), mo, d, end), cut: [...cut, hit.trim()] });
  if ((m = new RegExp(`\\b(${names})[a-z]*\\.? (\\d{1,2})(st|nd|rd|th)?\\b`).exec(t))) return date(+m[2], MONTHS.indexOf(m[1]) + 1, m[0]);
  if ((m = new RegExp(`\\b(\\d{1,2})(st|nd|rd|th)? (of )?(${names})[a-z]*\\b`).exec(t))) return date(+m[1], MONTHS.indexOf(m[4]) + 1, m[0]);
  if (clock) { const x = on(0, clock); return { at: x > now ? x : on(1, clock), cut }; }
  return null;
}

/** { kind, count, words, material, color, by, printer }. kind: finish, stock, cost, best, free, fails, next, or '' when it is none of them. */
export function readQuestion(text, { tz = 'UTC', printers = [], now = Date.now() } = {}) {
  let t = ` ${String(text).toLowerCase().replace(/[?!"“”]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const q = t, has = r => r.test(q), by = readTime(t, tz, now); for (const c of by?.cut || []) t = t.replace(c, ' ');
  const pattern = p => p.name.toLowerCase().replace(/[^a-z0-9]+/g, '[^a-z0-9]+');
  const who = [...printers].sort((a, b) => b.name.length - a.name.length).find(p => new RegExp(`\\b${pattern(p)}\\b`).test(t)) || null; if (who) t = t.replace(new RegExp(pattern(who)), ' ');
  const color = COLORS.find(c => new RegExp(`\\b${c}\\b`).test(t)) || ''; if (color) t = t.replace(color, ' ');
  const mat = new RegExp(`\\b(${[...KINDS, ...Object.keys(SAID)].sort((a, b) => b.length - a.length).join('|')})(?:[- ]?(cf|gf))?\\b`, 'i').exec(t); if (mat) t = t.replace(mat[0], ' ');
  const num = /\b(\d{1,4})\b(?!\s*(?:g|kg|grams?|mm|%)\b)/.exec(t) || new RegExp(`\\b(${Object.keys(NUMBERS).filter(k => k.length > 2).join('|')})\\b`).exec(t);
  const count = num ? NUMBERS[num[1]] || +num[1] : 0; if (num) t = t.replace(num[0], ' ');
  const things = t.replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !FILLER.has(w)).map(single);
  let kind = '';
  if (has(/\b(fail|fails|failing|failed|fail most|unreliable)\b/)) kind = 'fails';
  else if (things.length && has(/\bcosts?\b|\bprice\b|how expensive/)) kind = 'cost';
  else if (things.length && has(/\bwhich printer\b|\bwhat printer\b|\bbest printer\b|\bwhere should i print\b/)) kind = 'best';
  else if (!things.length && has(/what (should|can|do) i (print|start|do)\b|what('s| is)? next\b|what now\b/)) kind = 'next';
  else if ((mat || color) && !things.length && has(/how much|how many|do (i|we) have|have (i|we) got|is there|enough|left\b/)) kind = 'stock';
  else if (things.length && (by || count || has(/\b(finish|print|make|done|ready|long|enough)\b/))) kind = 'finish';
  else if (!things.length && has(/\b(when|how long|free|done|finished|ready|finish|empty)\b/) && (who || has(/everything|\ball\b|queue|printers?/))) kind = 'free';
  return { kind, count, words: things, material: mat ? `${(SAID[mat[1].toLowerCase()] || mat[1]).toUpperCase()}${mat[2] ? `-${mat[2].toUpperCase()}` : ''}` : '', color: color === 'grey' ? 'gray' : color, by: by?.at || null, printer: who?.id || 0 };
}
