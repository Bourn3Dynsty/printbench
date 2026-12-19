// Updating the server from the app. Print Bench can't touch Docker or the server it runs on, and should not be able to: it
// only leaves a note in its own data folder. tools/updater.sh on the server finds it, does the work, and writes back how it
// went. Mixed into the Manager.
import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const FRESH = 4 * 60000, TEXT = ['state', 'said', 'from', 'to', 'branch', 'next', 'trouble'], STATES = ['idle', 'working', 'done', 'same', 'back', 'failed'];
/** The helper's plain lines, like "state=done". Anything unexpected is left out. */
export function readStatus(text) {
  const out = { state: 'idle', said: '', from: '', to: '', branch: '', next: '', trouble: '', behind: 0, seen: 0, ended: 0, news: [] };
  for (const line of String(text).slice(0, 20000).split(/\r?\n/)) {
    const m = /^([a-z]+)=(.*)$/.exec(line); if (!m) continue;
    const [, k, v] = m, t = v.trim().slice(0, 300);
    if (k === 'news') { if (t && out.news.length < 12) out.news.push(t.slice(0, 160)); } else if (k === 'behind') out.behind = Number(t) || 0;
    else if (k === 'seen' || k === 'ended') out[k] = (Number(t) || 0) * 1000; else if (TEXT.includes(k)) out[k] = t;
  }
  if (!STATES.includes(out.state)) out.state = 'idle';
  return out;
}

export const updater = {
  updatePath(name = 'status') { return path.join(this.dir, 'update', name); },
  updateStatus() { try { return readStatus(fs.readFileSync(this.updatePath(), 'utf8')); } catch { return null; } },
  /** null where there is nothing to update this way: the Windows app brings its own updates. */
  updateView(now = Date.now()) {
    const s = this.updateStatus(); if (!s && process.env.PRINT_BENCH_SERVER !== '1') return null;
    const asked = ['update', 'look'].find(w => fs.existsSync(this.updatePath(w))) || '';
    if (!s) return { version: VERSION, helper: false, asked, state: 'idle', behind: 0, news: [] };
    const { seen, ...rest } = s;
    // While it restarts the app nobody reports, so that takes longer to count as gone.
    return { version: VERSION, helper: now - seen < (s.state === 'working' ? 30 * 60000 : FRESH), asked, ...rest };
  },
  /** Why this is a bad moment, or nothing. */
  updateStop() {
    const j = this.db.get("SELECT name, status FROM jobs WHERE status IN ('sending', 'starting')");
    if (j) return `"${j.name}" is being ${j.status === 'sending' ? 'sent' : 'started'}. Wait until it is printing.`;
    if ([...this.slices?.values() || []].some(s => s.state === 'busy')) return 'A model is being sliced. Wait until it is done.';
    if (this.checking?.size) return 'A printer check is running. Wait until it is done.';
    return [...this.clearRun?.values() || []].some(r => r.busy) ? 'A printer is clearing its bed. Wait until it is done.' : '';
  },
  askUpdate(what) {
    const v = this.updateView(); if (!['update', 'look'].includes(what)) throw new UserError('Choose what to do.');
    if (!v?.helper) throw new UserError('The server\'s update helper is not running. Set it up first.', { status: 409 });
    if (v.state === 'working') throw new UserError('It is updating already.', { status: 409 });
    if (what === 'update') { const stop = this.updateStop(); if (stop) throw new UserError(stop, { status: 409 }); }
    fs.mkdirSync(path.dirname(this.updatePath()), { recursive: true }); fs.writeFileSync(this.updatePath(what), ''); // it says nothing but its name
    this.changed();
  },
  /** The helper writes every minute. The page only hears about it when something is different. */
  async updateTick() {
    const key = JSON.stringify(this.updateView()); if (key === this.updateKey) return;
    const first = this.updateKey === undefined; this.updateKey = key; if (!first) this.changed();
  },
};
