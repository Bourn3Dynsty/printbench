// The optional slicer next to the server: a second container with Bambu Studio and Snapmaker Orca in it, so models can be
// sliced while every PC is off. It is the same helper as on a desktop. Its key is handed over in a folder only the two share.
import fs from 'node:fs';
import path from 'node:path';

export const SIDECAR = 'Slicer on the server';
/** Writes the address and a key for it, unless the one there still works. */
export function linkSidecar(manager, dir, port) {
  if (!dir || !fs.existsSync(dir)) return false;
  const file = path.join(dir, 'connect.json'), url = `http://127.0.0.1:${port}`;
  let was = null; try { was = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first time */ }
  const key = was?.key && manager.keyOf(was.key);
  if (key?.kind === 'desktop' && was.url === (process.env.PRINT_BENCH_SLICER_SEES || url)) return true;
  for (const k of manager.keyList()) if (k.kind === 'desktop' && k.name === SIDECAR) manager.removeKey(k.id);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ url: process.env.PRINT_BENCH_SLICER_SEES || url, key: manager.addKey({ name: SIDECAR, kind: 'desktop' }) }), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return true;
}
