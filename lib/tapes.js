// The timelapses a Bambu printer records itself. They sit on its USB stick or memory card, and are passed straight through:
// nothing is kept here. Only one file moves at a time per printer, because these printers handle more than one badly.
import { MODELS } from './models.js';
import { UserError } from './errors.js';

const NAME = /^[^\\/\0-\x1f]{1,180}\.(mp4|avi)$/i;

export const tapes = {
  async tapeLine(id, what = 'tapes') {
    const d = this.driver(id), p = this.printer(id), late = t => new UserError(t, { status: 409 });
    if (!d[what]) throw late('This printer does not share its own timelapses. Print Bench can make them instead, under Settings.');
    if (!d.status.online) throw late(`${p.name} is offline.`);
    if (d.status.noStick) throw late(`${p.name} has no ${MODELS[p.model].store} in it. ${what === 'tapes' ? 'Timelapses can only be fetched from one, so put one in before the next print.' : 'Put one in to keep files on it.'}`);
    if (this.busy.has(id) || (this.taping ??= new Set()).has(id)) throw late(`${p.name} is busy with another file. Try again in a moment.`);
    this.taping.add(id);
    return { d, done: () => this.taping.delete(id) };
  },
  async tapeList(id) {
    const { d, done } = await this.tapeLine(id);
    try { return (await d.tapes()).filter(f => NAME.test(f.name)).sort((a, b) => b.at - a.at || b.name.localeCompare(a.name)).slice(0, 200); }
    catch (e) { throw new UserError(`The printer did not give its list of timelapses: ${e.message}`, { status: 502 }); } finally { done(); }
  },
  /** Sends one to the browser. begin(size) is called once the printer has it ready. */
  async sendTape(id, name, res, begin) {
    if (!NAME.test(name || '')) throw new UserError('That is not a timelapse.');
    const { d, done } = await this.tapeLine(id);
    try { await d.tape(name, res, begin); }
    catch (e) { if (res.headersSent) { res.destroy(); return; } throw new UserError(`The printer did not send it: ${e.message}`, { status: 502 }); } finally { done(); }
  },
};
