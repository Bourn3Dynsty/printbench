// A watched folder: whatever a slicer saves there is added by itself. A folder inside it becomes the folder under Files.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SHAPES, SLICED } from './shapes.js';

const SETTLE_MS = 3000;
const CANT = "Print Bench can't read and write in this folder.";

export const inbox = {
  openInbox(dir) {
    this.inboxDir = dir || path.join(this.dir, 'inbox');
    this.inboxSeen = new Map(); // path -> what it looked like last time, and what came of it
    this.inboxTrouble = '';
    try { fs.mkdirSync(this.inboxDir, { recursive: true }); fs.accessSync(this.inboxDir, fs.constants.R_OK | fs.constants.W_OK); } catch { this.inboxTrouble = CANT; }
  },
  // The helper on a desktop does these three its own way: it sends the file, and keeps the original.
  async takeSliced(tmp, name, folder) {
    const made = await this.addAny(tmp, name, folder);
    if (!made.shape && this.prefs.inbox === 'shared') this.addWaiting({ fileId: made.id, plate: this.file(made.id).meta.plates[0].index });
  },
  putAway(file) { fs.rmSync(file); },
  skips() { return false; },
  inboxView() { return { trouble: this.inboxTrouble, bad: [...this.inboxSeen.values()].filter(x => x.why).map(x => ({ name: x.name, why: x.why })).slice(0, 20) }; },

  async sweepInbox(now = Date.now()) {
    if (this.sweeping || this.closed) return;
    this.sweeping = true;
    try {
      const found = new Set(), was = JSON.stringify(this.inboxView()), list = [];
      const look = (dir, folder) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (/^[.~@#]/.test(e.name)) continue; // hidden, half-written, or made by a network drive
          if (e.isDirectory() && folder === null && !this.skips(e.name)) look(path.join(dir, e.name), e.name);
          else if (e.isFile() && (SHAPES.test(e.name) || SLICED.test(e.name) || /\.(bgcode|ufp)$/i.test(e.name))) list.push([path.join(dir, e.name), e.name, folder || '']);
        }
      };
      try { look(this.inboxDir, null); this.inboxTrouble = ''; } catch { this.inboxTrouble = CANT; }
      for (const [file, name, folder] of list) {
        let st; try { st = fs.statSync(file); } catch { continue; }
        found.add(file);
        const mark = `${st.size}/${st.mtimeMs}`, old = this.inboxSeen.get(file);
        if (old?.mark !== mark) { this.inboxSeen.set(file, { name, mark, at: now }); continue; } // new, or still being written
        if (old.ended || now - old.at < SETTLE_MS || !st.size) continue;
        const tmp = path.join(this.dir, 'files', `upload-${randomUUID()}`);
        try {
          await fs.promises.copyFile(file, tmp);
          await this.takeSliced(tmp, name, folder);
          old.ended = true;
          try { this.putAway(file, name); found.delete(file); } catch { old.why = 'It was added, but could not be taken out of the folder. Delete it there.'; }
        } catch (e) { if (e.again) return; old.ended = true; old.why = e.message; } finally { fs.rmSync(tmp, { force: true }); } // the original stays where it is
      }
      for (const f of this.inboxSeen.keys()) if (!found.has(f)) this.inboxSeen.delete(f);
      if (JSON.stringify(this.inboxView()) !== was) this.changed();
    } finally { this.sweeping = false; }
  },
};
