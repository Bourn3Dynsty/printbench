// Models from other sites. A link to a file (GitHub, Dropbox, Google Drive, a maker's own site) is downloaded here,
// so it can be printed straight away. Printables can be searched and read here; its downloads ask for a person
// (a bot check), so the file is fetched on its site. Thingiverse, Thangs, Cults3D and MyMiniFactory turn programs away,
// so their links open on their site. Print Bench never tries to get past a site's checks.
import fs from 'node:fs';
import dns from 'node:dns/promises';
import net from 'node:net';
import { UserError } from './errors.js';

const FILE = /\.(gcode\.3mf|3mf|stl|step|stp|obj|gcode|bgcode)$/i, MOST = 300 * 1024 * 1024;
const PAGES = [
  [/(^|\.)thingiverse\.com$/, 'Thingiverse'], [/(^|\.)thangs\.com$/, 'Thangs'], [/(^|\.)cults3d\.com$/, 'Cults3D'], [/(^|\.)myminifactory\.com$/, 'MyMiniFactory'],
  [/(^|\.)printables\.com$/, 'Printables'], [/(^|\.)makerworld\.com$/, 'MakerWorld'], [/(^|\.)thangs\.com$/, 'Thangs'], [/(^|\.)yeggi\.com$/, 'Yeggi'],
];
const line = (v, n = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** What a pasted or shared link is: a MakerWorld or Printables model, a file to download, or a page on another site. */
export function readModelLink(text) {
  let u; try { u = new URL(/https?:\/\/\S+/i.exec(String(text))?.[0]); } catch { throw new UserError('Paste the link of a model or a file.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new UserError('Paste the link of a model or a file.');
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  let m;
  if (/(^|\.)makerworld\.com$/.test(host) && (m = /\/models\/(\d+)/.exec(u.pathname))) return { kind: 'makerworld', id: Number(m[1]), profile: Number(/profileId[-=](\d{1,12})/i.exec(u.hash + u.search)?.[1]) || 0, url: u.href };
  if (/(^|\.)printables\.com$/.test(host) && (m = /\/model\/(\d+)/.exec(u.pathname))) return { kind: 'printables', id: m[1], url: `https://www.printables.com/model/${m[1]}` };
  // Share pages that hide the file behind a button: their direct form.
  if (host === 'github.com' && (m = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(u.pathname)) && FILE.test(m[3])) return { kind: 'file', url: `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`, name: decodeURIComponent(m[3].split('/').pop()) };
  if (/(^|\.)dropbox\.com$/.test(host) && FILE.test(u.pathname)) { u.searchParams.set('dl', '1'); return { kind: 'file', url: u.href, name: decodeURIComponent(u.pathname.split('/').pop()) }; }
  if (host === 'drive.google.com' && (m = /\/file\/d\/([\w-]{10,})/.exec(u.pathname) || (u.searchParams.get('id') && [0, u.searchParams.get('id')]))) return { kind: 'file', url: `https://drive.google.com/uc?export=download&id=${m[1]}`, name: '' };
  const site = PAGES.find(([re]) => re.test(host))?.[1];
  if (FILE.test(u.pathname) && !site) return { kind: 'file', url: u.href, name: decodeURIComponent(u.pathname.split('/').pop()) };
  return { kind: 'page', site: site || host, url: u.href };
}

/** Addresses inside a home or company network, or this computer: never fetched for a link someone pasted. */
export function privateAddress(ip) {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:') && privateAddress(v.slice(7));
}

/** Downloads a model file from a link to dest. Returns the file's name. Only public addresses, at most 300 MB, only model files. */
export async function fetchModelFile(link, dest, { get = fetch, lookup = h => dns.lookup(h, { all: true }) } = {}) {
  const first = readModelLink(link);
  if (first.kind !== 'file') throw new UserError('That is a page, not a file. Open it and download the file there.');
  let url = new URL(first.url), r;
  for (let hop = 0; ; hop++) {
    if (hop > 5) throw new UserError('That link sends Print Bench round in circles.');
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UserError('That link leads somewhere Print Bench can\'t follow.');
    const ips = net.isIP(url.hostname) ? [{ address: url.hostname }] : await lookup(url.hostname).catch(() => { throw new UserError(`${url.hostname} can't be found.`); });
    if (!ips.length || ips.some(a => privateAddress(a.address))) throw new UserError('Print Bench only fetches files from the internet, not from your own network.');
    try { r = await get(url.href, { redirect: 'manual', headers: { 'User-Agent': 'PrintBench' }, signal: AbortSignal.timeout(120000) }); } catch { throw new UserError(`${url.hostname} can't be reached right now.`, { status: 502 }); }
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!to) break;
    url = new URL(to, url);
  }
  if (r.status === 403 || r.status === 401) throw new UserError(`${url.hostname} wants you to sign in or prove you are a person. Download the file there, then add it to Print Bench.`, { status: 502 });
  if (!r.ok) throw new UserError(`${url.hostname} answered with an error (${r.status}).`, { status: 502 });
  const said = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(r.headers.get('content-disposition') || '')?.[1];
  let name = line(decodeURIComponent(said || first.name || url.pathname.split('/').pop() || ''), 150).replace(/[\\/:*?"<>|]/g, '_');
  if (!FILE.test(name)) {
    if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new UserError('That link opened a web page, not a file. It may need a sign-in there; download it there, then add it to Print Bench.', { status: 502 });
    throw new UserError('That is not a model or print file (3MF, STL, STEP, OBJ or G-code).');
  }
  if (Number(r.headers.get('content-length')) > MOST) throw new UserError('That file is over 300 MB.');
  const out = fs.createWriteStream(dest);
  let size = 0;
  try {
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > MOST) throw new UserError('That file is over 300 MB.');
      if (!out.write(chunk)) await new Promise(ok => out.once('drain', ok));
    }
  } finally { await new Promise(ok => out.end(ok)); }
  return name;
}

/** Printables: search and read models. Files are downloaded on its site. */
export class Printables {
  constructor({ get = fetch, now = Date.now } = {}) { Object.assign(this, { get, now, kept: new Map() }); }
  async ask(query, variables) {
    const key = JSON.stringify(variables) + query.length, old = this.kept.get(key);
    if (old && this.now() - old.at < 10 * 60000) return old.data;
    let r, body;
    try { r = await this.get('https://api.printables.com/graphql/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'PrintBench' }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) }); } catch { throw new UserError("Printables can't be reached right now.", { status: 502 }); }
    try { if (!r.ok) throw new Error(); body = await r.json(); } catch { throw new UserError('Printables gave no usable answer. Open its site instead.', { status: 502 }); }
    if (!body?.data) throw new UserError('Printables gave no usable answer. Open its site instead.', { status: 502 });
    this.kept.set(key, { at: this.now(), data: body.data });
    if (this.kept.size > 200) this.kept.delete(this.kept.keys().next().value);
    return body.data;
  }
  static picture(p) { return /^media\/[\w./%+-]+$/.test(p || '') ? `https://media.printables.com/${p}` : ''; }
  async search({ q = '', page = 0 }) {
    q = line(q, 100); page = Number(page) || 0;
    if (!q) return { models: [], more: false };
    const d = await this.ask('query S($q: String!, $limit: Int, $offset: Int) { searchPrints2(query: $q, limit: $limit, offset: $offset) { totalCount items { id name likesCount downloadCount image { filePath } user { publicUsername } } } }', { q, limit: 24, offset: page * 24 });
    const s = d.searchPrints2 || {};
    return { more: (page + 1) * 24 < (s.totalCount || 0), models: (s.items || []).map(x => ({ id: String(x.id), title: line(x.name), by: line(x.user?.publicUsername, 60), picture: Printables.picture(x.image?.filePath), likes: x.likesCount || 0, downloads: x.downloadCount || 0, site: 'printables' })) };
  }
  async model(id) {
    if (!/^\d{1,10}$/.test(String(id))) throw new UserError('That is not a Printables model.');
    const d = await this.ask('query P($id: ID!) { print(id: $id) { id name summary likesCount downloadCount license { name } user { publicUsername } images { filePath } stls { name fileSize } gcodes { name fileSize } } }', { id: String(id) });
    const x = d.print;
    if (!x) throw new UserError('That model is no longer on Printables.', { status: 404 });
    return { id: String(x.id), site: 'printables', url: `https://www.printables.com/model/${x.id}`, title: line(x.name), by: line(x.user?.publicUsername, 60), license: line(x.license?.name, 60), text: String(x.summary || '').slice(0, 2000),
      likes: x.likesCount || 0, downloads: x.downloadCount || 0, pictures: (x.images || []).map(i => Printables.picture(i.filePath)).filter(Boolean).slice(0, 10),
      files: [...(x.stls || []), ...(x.gcodes || [])].slice(0, 40).map(f => ({ name: line(f.name, 150), size: f.fileSize || 0 })) };
  }
}
