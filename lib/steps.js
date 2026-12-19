// Puts lines into a sliced test so that a setting changes with the height, such as 5 degrees less every 8 mm.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { UserError } from './errors.js';

/** steps: [{ z, line }], lowest first. Each line goes in where the first layer above its height begins. */
export function stepText(text, steps) {
  const out = []; let i = 0, put = 0, began = false;
  for (const l of text.split('\n')) {
    if (/^; ?(CHANGE_LAYER|LAYER_CHANGE)/.test(l)) began = true;
    out.push(l);
    const m = began && /^; ?Z(?:_HEIGHT)?: ?([\d.]+)/.exec(l);
    if (!m) continue;
    let line = null;
    while (i < steps.length && Number(m[1]) > steps[i].z + 0.001) { line = steps[i].line; i++; }
    if (line) { out.push(line); put++; }
  }
  if (put < steps.length) throw new UserError('The test came out of the slicer in a way that can\'t be stepped. Update the slicer and try again.', { status: 422 });
  return out.join('\n');
}
export async function stepFile(file, steps) {
  const head = Buffer.alloc(2), fd = fs.openSync(file, 'r'); fs.readSync(fd, head, 0, 2, 0); fs.closeSync(fd);
  if (head.toString() !== 'PK') return fs.writeFileSync(file, stepText(fs.readFileSync(file, 'utf8'), steps));
  const all = await new Promise((ok, no) => yauzl.open(file, { lazyEntries: true }, (err, zip) => {
    if (err) return no(err);
    const got = []; zip.on('error', no); zip.on('end', () => ok(got));
    zip.on('entry', e => { if (e.fileName.endsWith('/')) return zip.readEntry(); zip.openReadStream(e, (er, s) => { if (er) return no(er); const b = []; s.on('data', d => b.push(d)); s.on('error', no); s.on('end', () => { got.push([e.fileName, Buffer.concat(b)]); zip.readEntry(); }); }); });
    zip.readEntry();
  }));
  const at = all.find(([n]) => /^Metadata\/plate_\d+\.gcode$/.test(n));
  if (!at) throw new UserError('The slicer left no printing paths in this test.');
  at[1] = Buffer.from(stepText(at[1].toString('utf8'), steps));
  const sum = all.find(([n]) => n === `${at[0]}.md5`); // the printer checks it
  if (sum) sum[1] = Buffer.from(createHash('md5').update(at[1]).digest('hex').toUpperCase());
  const out = new yazl.ZipFile(), tmp = `${file}.tmp`, done = new Promise((ok, no) => { const w = fs.createWriteStream(tmp); w.on('close', ok); w.on('error', no); out.outputStream.pipe(w); });
  for (const [n, b] of all) out.addBuffer(b, n);
  out.end(); await done; fs.renameSync(tmp, file);
}
