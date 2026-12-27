// The helper for your desktop as one zip file, made from the files of this app, so there is nothing to install but Node.js.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import yazl from 'yazl';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIBS = ['downloads', 'errors', 'files', 'inbox', 'launch', 'models', 'plan3mf', 'plate', 'profiles', 'shapes', 'slice', 'startup', 'watched'], PACKAGES = ['yauzl', 'pend', 'yazl', 'buffer-crc32'];
let parts;
function load() {
  if (parts) return parts;
  const list = [['app/package.json', Buffer.from('{"type":"module","private":true}\n')]], add = (to, from) => list.push([to, fs.readFileSync(path.join(ROOT, from))]);
  add('app/desktop/desktop.js', 'desktop/desktop.js');
  for (const l of LIBS) add(`app/lib/${l}.js`, `lib/${l}.js`);
  for (const p of PACKAGES) for (const f of fs.readdirSync(path.join(ROOT, 'node_modules', p), { recursive: true }).map(x => x.replaceAll('\\', '/'))) if (/\.(c?js|json)$|^LICENSE/i.test(f)) add(`app/node_modules/${p}/${f}`, `node_modules/${p}/${f}`);
  list.push(['Print Bench Desktop.cmd', Buffer.from(fs.readFileSync(path.join(ROOT, 'desktop/Print Bench Desktop.cmd'), 'utf8').replace(/\r?\n/g, '\r\n'))]);
  const sum = createHash('sha256');
  for (const [name, body] of list) sum.update(name).update(body);
  const version = sum.digest('hex').slice(0, 12);
  list.push(['app/version.txt', Buffer.from(version)]);
  return parts = { list, version };
}
export const kitVersion = () => load().version;

/** link: { url, key } connects the helper the first time it runs. Without it, the helper keeps the connection it has. */
export function kit(link) {
  const zip = new yazl.ZipFile(), top = 'Print Bench Desktop/';
  for (const [name, body] of load().list) zip.addBuffer(body, top + name);
  if (link) zip.addBuffer(Buffer.from(JSON.stringify(link)), `${top}app/connect.json`);
  zip.end();
  return new Promise((ok, no) => { const got = []; zip.outputStream.on('data', c => got.push(c)).on('end', () => ok(Buffer.concat(got))).on('error', no); });
}
