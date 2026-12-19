// Codes on things: the barcode on a filament box, and NFC stickers on spools and on the printers' slots.
// The server only remembers what each one stands for. Reading them is up to the phone. Mixed into the Manager.
import { UserError } from './errors.js';

const short = (v, max) => String(v ?? '').trim().slice(0, max);
/** Written one way, so the same code is found again: no spaces, and a UPC with the zero in front that makes it an EAN. */
export const cleanCode = v => { const c = String(v ?? '').replace(/[\s:-]+/g, '').toUpperCase(); return /^\d{12}$/.test(c) ? `0${c}` : c; };

export const codes = {
  codeList() {
    return this.db.all('SELECT * FROM codes ORDER BY added DESC, code').map(c => ({ code: c.code, what: c.what, ...(c.what === 'spool' && { spool: c.spool_id }), ...(c.what === 'slot' && { printer: c.printer_id, slot: c.slot }), ...(c.what === 'filament' && { filament: JSON.parse(c.data) }) }));
  },
  /** what: filament (a barcode, with what to fill in for a new spool), spool or slot (a sticker). */
  saveCode(b) {
    const code = cleanCode(b.code);
    if (!/^[0-9A-Z./+_]{4,64}$/.test(code)) throw new UserError('That code could not be used.');
    let spool = null, printer = null, slot = null, data = '{}';
    if (b.what === 'spool') spool = this.row('spools', b.spool, 'spool').id;
    else if (b.what === 'slot') {
      printer = this.printer(b.printer).id; slot = b.slot;
      if (!this.drivers.get(printer).status.slots?.some(s => s.id === slot)) throw new UserError('That printer has no such slot.');
    } else if (b.what === 'filament') {
      const f = b.filament || {}, n = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));
      if (!short(f.name, 60) || !short(f.material, 20)) throw new UserError('Say which filament this is.');
      data = JSON.stringify({ name: short(f.name, 60), brand: short(f.brand, 40), material: short(f.material, 20), color: /^#[0-9a-f]{6}$/i.test(f.color || '') ? f.color : '#888888', total: n(f.total, 20000) || 1000, empty: n(f.empty, 20000), nozzle: short(f.nozzle, 12), bed: short(f.bed, 12), price: n(f.price, 10000) });
    } else throw new UserError('Choose what this code is for.');
    if (!this.db.get('SELECT 1 FROM codes WHERE code = ?', code) && this.db.get('SELECT COUNT(*) AS n FROM codes').n >= 2000) throw new UserError('That is the most codes Print Bench keeps. Remove some first.', { status: 409 });
    this.db.run('INSERT INTO codes (code, what, spool_id, printer_id, slot, data, added) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET what = excluded.what, spool_id = excluded.spool_id, printer_id = excluded.printer_id, slot = excluded.slot, data = excluded.data', code, b.what, spool, printer, slot, data, Date.now());
    this.changed();
    return code;
  },
  dropCode(code) { this.db.run('DELETE FROM codes WHERE code = ?', cleanCode(code)); this.changed(); },
};
