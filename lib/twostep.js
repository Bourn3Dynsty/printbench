// Two-step sign-in: the six numbers an authenticator app shows (RFC 6238), and backup codes for when the phone is gone.
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', STEP = 30000;
const hash = t => createHash('sha256').update(t).digest('hex');

/** A new secret, in the letters authenticator apps take. */
export const newSecret = () => [...randomBytes(32)].map(b => ABC[b % 32]).join('');
function bytes(secret) {
  let bits = ''; for (const c of secret) bits += ABC.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map(x => parseInt(x, 2)));
}
export function codeAt(secret, step) {
  const at = Buffer.alloc(8); at.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', bytes(secret)).update(at).digest(), o = mac[19] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Which 30 seconds a code belongs to, one before and after included for clocks that are off. null when it is wrong or was used. */
export function stepOf(secret, code, after = 0, now = Date.now()) {
  const text = String(code ?? '').replace(/\s/g, ''), at = Math.floor(now / STEP); let found = null;
  if (/^\d{6}$/.test(text)) for (const s of [at - 1, at, at + 1]) if (s > after && same(codeAt(secret, s), text)) found ??= s;
  return found;
}
export function backupCodes() {
  const codes = Array.from({ length: 8 }, () => { const t = [...randomBytes(10)].map(b => ABC[b % 32]).join('').toLowerCase(); return `${t.slice(0, 5)}-${t.slice(5)}`; });
  return { codes, kept: codes.map(c => hash(c)) };
}
const tidy = c => { const t = String(c ?? '').toLowerCase().replace(/[^a-z2-7]/g, ''); return t.length === 10 ? `${t.slice(0, 5)}-${t.slice(5)}` : ''; };
/** Checks either kind of code. Returns what to keep from now on, or null when it is wrong. Each works once. */
export function passes(kept, code, now) {
  const step = stepOf(kept.secret, code, kept.used || 0, now);
  if (step !== null) return { ...kept, used: step };
  const h = tidy(code) && hash(tidy(code));
  return h && kept.codes.includes(h) ? { ...kept, codes: kept.codes.filter(c => c !== h) } : null;
}
export const linkFor = (secret, name) => `otpauth://totp/${encodeURIComponent(`Print Bench:${name}`)}?secret=${secret}&issuer=Print%20Bench`;
