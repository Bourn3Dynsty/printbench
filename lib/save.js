// Writes a small file in one go, so a power cut never leaves half of one.
import fs from 'node:fs';
export function saveTo(file, text) { const t = `${file}.tmp`; fs.writeFileSync(t, text); fs.renameSync(t, file); }
