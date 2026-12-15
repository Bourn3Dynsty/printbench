// What a printer last reported, for finding out why something looks wrong.
// Anything that says whose printer it is, where it is or what it prints is left out.
const PRIVATE = /(^|_)(sn|serial|ip|host|ssid|mac|token|secret|password|passwd|auth|key|uid|uuid|url|user|email|bind|ticket|cert|nickname|path|file|filename|name|message)(_|$)/i;
const KEEP = new Set(['product_name', 'module_name']);

export function cleanReport(data, secrets = []) {
  const hide = secrets.filter(s => String(s || '').length > 3).map(String);
  const walk = (v, key, inModule) => {
    if (Array.isArray(v)) return v.map(x => walk(x, key, key === 'module'));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, inModule)]));
    if (typeof v === 'string') {
      // Whether a spool has a tag matters, which one does not.
      if (v && PRIVATE.test(key) && !KEEP.has(key) && !(inModule && key === 'name')) return /^0+$/.test(v) ? v : '(left out)';
      if (hide.some(s => v.includes(s))) return '(left out)';
      return v.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, m => /^0\d|\.0\d/.test(m) ? m : '(address)'); // versions are written 01.02.03.04
    }
    if (typeof v === 'number' && /^ip$/i.test(key)) return 0;
    return v;
  };
  return walk(data, '', false);
}
