// Build plates from other makers (a BIQU Cool Plate, for example) have no Bambu marker, so the printer's camera
// stops the print to say the plate was not found or is the wrong type. For a printer set to "other plates",
// Print Bench switches that check off before each print it starts, and if the printer stops for it anyway
// (a print started on the printer, or a model that ignores the switch), clears the message and carries on. Mixed into the Manager.
import { UserError } from './errors.js';
import { MODELS } from './models.js';

/** Bambu's camera checks of the plate's marker and type. "Not placed properly" (force sensors) is left alone: that can be real. */
export const PLATE_CHECKS = ['0C00_0300_0002_000C', '0C00_8009', '0300_8006', '0300_8011'];
export const isPlateCheck = e => PLATE_CHECKS.some(c => String(e).includes(c)) || /localization marker was not detected|build plate marker was not detected|Detected build plate is not the same as the Gcode/i.test(String(e));

export const plates = {
  plateOf(id) { return this.db.get('SELECT plate FROM printers WHERE id = ?', id)?.plate || ''; },
  async savePlate(id, other) {
    const p = this.printer(id);
    if (MODELS[p.model].driver !== 'bambu') throw new UserError('Only Bambu Lab printers check the build plate.');
    this.db.run('UPDATE printers SET plate = ? WHERE id = ?', other ? 'other' : '', p.id);
    this.changed();
    if (other) await this.plateCheckOff(p.id).catch(() => {});
  },
  /** Switches the camera's plate check off on the printer. Sent even when the printer doesn't report the setting. */
  plateCheckOff(id) {
    const d = this.drivers.get(id);
    if (!d?.send) return Promise.resolve();
    return d.send('xcam', { command: 'xcam_control_set', module_name: 'buildplate_marker_detector', control: false, enable: false, print_halt: false });
  },
  /** Before a print starts from here. */
  async beforeStart(id) { if (this.plateOf(id) === 'other') await this.plateCheckOff(id).catch(e => console.error(`Plate check: ${e.message}`)); },
  /** The printer stopped for the plate anyway: clear it and carry on, at most once a minute per printer. */
  plateWatch(id, s) {
    if (s.state !== 'paused' || !(s.errors || []).some(isPlateCheck) || this.plateOf(id) !== 'other') return;
    const last = (this.plateCleared ??= new Map()).get(id) || 0;
    if (Date.now() - last < 60000) return;
    this.plateCleared.set(id, Date.now());
    const d = this.drivers.get(id);
    (async () => {
      await this.plateCheckOff(id).catch(() => {});
      await d.clearError?.(); await d.resume();
      this.db.run('INSERT INTO events (printer_id, at, state, why, name) VALUES (?, ?, ?, ?, ?)', id, Date.now(), 'printing', 'Carried on past the build plate check (other plates)', s.jobName || '');
      this.changed();
    })().catch(e => console.error(`Plate check: ${e.message}`));
  },
};
