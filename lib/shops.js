// More places that sell the same filament: US resellers whose price list may be read, and big stores only the AI can look in.
// Also what kind of filament something is (TPU by hardness, carbon fiber nylon by grade) and who made it.
// Import this through catalog.js, which it leans on.
import { materialOf, readVariant, money, line } from './catalog.js';
import { picture } from './stores.js';

/** Resellers with a public price list, and the part of it that holds the filament of the followed makers. */
export const RESELLERS = {
  u3dps: { name: 'Ultimate 3D Printing Store', site: 'https://ultimate3dprintingstore.com', lists: ['bambu-lab-filaments'] },
  fabreeko: { name: 'Fabreeko', site: 'https://www.fabreeko.com', lists: ['filament', 'tpu'] },
  universe: { name: 'Shop3D Universe', site: 'https://shop3duniverse.com', lists: ['bambu-lab-filaments'] },
  usa3d: { name: '3D Printing USA', site: 'https://3dprintingusa.com', lists: ['bambu-lab-filaments'] },
  tiny: { name: 'Tiny Machines 3D', site: 'https://www.tinymachines3d.com', lists: ['polymaker-filament'] },
};
/** Stores without a list to read. Prices here come from the AI. */
export const BIG = { 'microcenter.com': 'Micro Center', 'matterhackers.com': 'MatterHackers', 'walmart.com': 'Walmart', 'bestbuy.com': 'Best Buy', 'newegg.com': 'Newegg', 'target.com': 'Target' };
const within = host => Object.keys(BIG).find(d => host === d || host.endsWith(`.${d}`));
export const bigStore = link => { try { const u = new URL(link); return u.protocol === 'https:' && u.pathname.length > 5 ? BIG[within(u.hostname)] || '' : ''; } catch { return ''; } };

const MAKERS = [['Bambu Lab', /\bbam(?:b)?u\b/i], ['Polymaker', /\b(?:polymaker|polyterra|polylite|panchroma|polymax|polysonic|polymide|polyflex|polywood|fiberon)/i], ['MarsWork', /\bmars ?work\b/i]];
/** A plain color at the end of a name, for stores that put it there. */
const LAST = /\s(black|white|natural|nature|clear|gray|grey|red|blue|green|orange|yellow)$/i;
export const makerOf = text => MAKERS.find(([, re]) => re.test(text))?.[0] || '';
/** Who made it. In the makers' own shops that is the shop itself. */
export const brandOf = g => ({ bambu: 'Bambu Lab', polymaker: 'Polymaker', marswork: 'MarsWork' })[g.shop] || makerOf(g.shop === 'amazon' || g.shop === 'web' ? `${g.note} ${g.name}` : g.name) || (g.shop === 'amazon' || g.shop === 'web' ? g.note : '') || 'Other';

/** The kind of filament: a group to filter by, and the exact type prices are compared in. */
export function typeOf(g) {
  const t = `${g.name} ${['amazon', 'web'].includes(g.shop) ? '' : g.note}`.toUpperCase(), m = g.material || '', fill = /-(CF|GF)$/.exec(m)?.[1] || '', f = g.family;
  if (f === 'TPU') {
    if (/\bFOR AMS\b/.test(t)) return ['TPU', 'TPU for AMS'];
    const hard = /\bTPU[\s-]*(\d\d)\s?[AD]?\b(?!.*\bTPU[\s-]*\d\d)/.exec(t)?.[1] || /\b(\d\d)\s?A\b/.exec(t)?.[1] || /\bSHORE\s*A?\s*(\d\d)\b/.exec(t)?.[1];
    if (!hard) return ['TPU', /\bTPU[\s-]*\d\d/.test(t) ? 'TPU 85A / 90A' : 'TPU, hardness not given'];
    return ['TPU', `TPU ${hard}A${/\bHF\b|HIGH[\s-]?(?:FLOW|SPEED)|\bHS\b/.test(t) ? ' HF' : ''}`];
  }
  if (f === 'PA') return fill === 'CF' ? ['CF nylon', m === 'PA-CF' ? 'Nylon CF, grade not given' : m] : ['Nylon', /ESD/.test(t) ? `${m || 'PA'} ESD` : m === 'PA' ? 'Nylon' : m];
  if (f === 'PLA') {
    if (fill) return ['PLA', `PLA-${fill}`];
    if (/SILK|SATIN/.test(t)) return ['PLA', 'PLA Silk'];
    if (/WOOD|GLOW|LUMINOUS|MARBLE|SPARKLE|METAL|GALAXY|GRADIENT|TRANSLUCENT|STARLIGHT|CELESTIAL|AERO|CRYSTAL|NEON|TEMPERATURE|\bUV\b|MULTI-?COLOR|DUAL|PALETTE/.test(t)) return ['PLA', 'PLA special'];
    if (/MATTE|POLYTERRA/.test(t)) return ['PLA', 'PLA Matte'];
    if (/TOUGH|\bPRO\b|POLYMAX|\bHT\b|PURE|LW/.test(t)) return ['PLA', 'PLA Tough and Pro'];
    return ['PLA', 'PLA Basic'];
  }
  if (f === 'PETG') return ['PETG', fill ? `PETG-${fill}` : /MATTE/.test(t) ? 'PETG Matte' : /TRANSLUCENT/.test(t) ? 'PETG Translucent' : /\bHF\b|HIGH[\s-]?(?:FLOW|SPEED)|RAPID/.test(t) ? 'PETG HF' : 'PETG'];
  if (['ABS', 'ASA', 'PC', 'PET', 'PPS'].includes(f)) return [f, /AERO/.test(t) ? `${m} Aero` : /\bFR\b/.test(t) ? `${m} FR` : m || f];
  return ['Other', m || 'Other'];
}

const SIZE = /(?<![\d.])(\d*\.?\d+)\s*(kg|g)\b(?!\s*\/)/i, grams = m => Math.round(m[1] * (/kg/i.test(m[2]) ? 1000 : 1));
/** How much is in a pack: "5 x 1kg", "1kg x 4", "250g x12", or one spool. */
function weigh(text) {
  const t = String(text).replace(/\b[12]\.\d+\s*mm/gi, ' '), m = SIZE.exec(t); if (!m) return { size: 0, many: 1 };
  const many = Number(/(\d{1,2})\s*x\s*\d*\.?\d+\s*k?g/i.exec(t)?.[1] || /\d\s*k?g\s*x\s*(\d{1,2})/i.exec(t)?.[1]) || 1;
  return { size: grams(m) * many, many };
}
const bare = s => String(s).replace(/\((?:[^()]|\([^()]*\))*\)/g, ' ').replace(/\s+/g, ' ').trim();
/**
 * One reseller's list. Each writes titles its own way: "Gray - Bambu Lab PETG Basic - 1.75mm, 1kg", "Bambu Lab TPU 90A Filament - 1.75mm (1kg) - Blaze".
 * Anything whose weight isn't clear is left out, because its price per kilogram would be wrong.
 */
export function readReseller(body, shop) {
  const out = [], { site } = RESELLERS[shop];
  for (const p of Array.isArray(body?.products) ? body.products : []) {
    const title = line(p?.title, 200), maker = makerOf(`${p?.vendor} ${title}`);
    if (!maker || !/^[a-z0-9][a-z0-9_%-]{0,200}$/i.test(p.handle || '') || /reusable spool(?!s\))|dryer|heater|buffer|sensor|cutter|nozzle|hot ?end|module|switch|\bhub\b|accessor|parts/i.test(`${title} ${p.product_type}`.replace(/\(.*?\)/g, ''))) continue;
    const wide = /2\.85\s*mm/i.test(title), hex = t => /#\s?([0-9a-f]{6})\b/i.exec(t)?.[1];
    // The color stands before the maker's name, after the last dash, or after "in".
    const front = /^([\w ]{3,40}?) - (?=bamb?u|poly)/i.exec(title)?.[1] || '', rest = title.slice(front ? front.length + 3 : 0);
    const back = / - (?!\d)([A-Za-z][\w +/&-]*)$/.exec(bare(rest))?.[1] || /\bin ([A-Z][\w ]+)$/.exec(bare(rest))?.[1] || '';
    let name = bare(rest); if (back && name.endsWith(back)) name = name.slice(0, -back.length).replace(/( -|\bin)\s*$/i, '');
    name = name.replace(/\bby bambu ?lab\b|\bbamb?u(?: ?labs?)?\b|\bpolymaker\b(?! pc)|\bbamu\b/gi, ' ').replace(/\b(?:filament|with spool|refill|for h3c|1\.75\s*mm|2\.85\s*mm)\b/gi, ' ').replace(/\b\d*\.?\d+\s*k?g\b(\s*x\s*\d+)?|\b\d+\s*x(?=\s|$)/gi, ' ').replace(/\s[-,](?=\s|$)|,(?=\s|$)/g, ' ').replace(/\s+\+/g, '+').replace(/\s+/g, ' ').trim();
    const [material, family] = materialOf(`${name} ${/^pla$/i.test(p.product_type || '') ? 'PLA' : ''}`), all = weigh(title), bundle = all.many > 1 || /bundle|kit\b|\bset\b|\bpack\b/i.test(title);
    if (!name || !family || (!material && family === 'Other')) continue;
    const text = bare(String(p.body_html || '').slice(0, 20000).replace(/<[^>]+>/g, ' ').replace(/\(\s*(\d*\.?\d+\s*k?g)\s*\)/gi, ' $1 '));
    const label = name.replace(LAST, '');
    for (const v of Array.isArray(p.variants) ? p.variants : []) {
      const raw = line(v.title, 200), r = readVariant(bare(raw.replace(/\/\s*(\d*\.?\d+)\s+(k?g)\b/gi, '/ $1$2')).replace(/\b(?:refill|filament with (?:a )?spool)\s+\d\s?kg\b/gi, x => x.replace(/\s+\d\s?kg/i, '')));
      if (!/^\d{1,20}$/.test(String(v.id)) || !money(v.price) || (r.wide && !wide)) continue;
      const own = weigh(raw).size, said = all.size || (new RegExp(`(?:1\\.75 ?mm|${material || 'x'}) {1,3}(0?\\.\\d+|1) ?kg`, 'i').exec(text)?.[1] || 0) * 1000;
      // A plain spool without a weight is one kilogram; engineering filament comes in half and three-quarter kilograms, so there it has to be said.
      const size = own || r.size || said || (['PLA', 'PETG', 'ABS', 'ASA', 'TPU'].includes(family) && !bundle && shop === 'fabreeko' ? 1000 : 0);
      if (!size) continue;
      const refill = r.form === 'refill' || /spool free|refill/i.test(`${raw} ${title}`), color = (/^(?:\d*\.?\d+\s*k?g\b|spool free$|filament with)/i.test(r.color) ? r.color.replace(/^\S*\d\s*k?g\b|^spool free$|^filament with.*$/i, '').trim() : r.color) || front || back || LAST.exec(name)?.[1] || '';
      out.push({ shop, sku: String(v.id), handle: `${maker} ${label}${wide ? ' 285' : ''}${bundle ? ` ${p.handle}` : ''}`.toLowerCase().replace(/[^a-z0-9+]+/g, '-').replace(/\+/g, 'plus').slice(0, 150), name: `${maker} ${label}`, kind: bundle ? 'pack' : 'filament', material, family, color: color.replace(/^[\s-]+/, ''), hex: hex(raw) ? `#${hex(raw).toUpperCase()}` : '', size, form: refill ? 'refill' : 'spool',
        note: [r.grade, wide && '2.85 mm', r.note].filter(Boolean).join(', '), price: money(v.price), full: money(v.compare_at_price), currency: 'USD', available: v.available ? 1 : 0, picture: picture(v.featured_image?.src || p.images?.[0]?.src), link: `${site}/products/${p.handle}?variant=${v.id}` });
    }
  }
  return out;
}
