// Opening a program when you sign in to Windows, using a small file in your Startup folder.
import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.js';

export class Autostart {
  constructor(root, dir = process.env.APPDATA && path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'), { name = 'Print Bench.cmd', run = 'Start Print Bench.cmd' } = {}) {
    this.file = process.platform === 'win32' && dir ? path.join(dir, name) : null;
    this.text = `@chcp 65001 >nul\r\n@start "" /min "${path.join(root, run).replace(/%/g, '%%')}" quiet\r\n`;
  }
  get on() { try { return fs.readFileSync(this.file, 'utf8') === this.text; } catch { return false; } }
  turn(on) {
    if (!this.file) throw new UserError('This only works on Windows.');
    if (on) fs.writeFileSync(this.file, this.text); else fs.rmSync(this.file, { force: true });
  }
}
