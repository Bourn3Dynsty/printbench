// What Bambu's alert codes mean. Bambu publishes the texts as one public list, the same one its own slicer uses.
// The whole list is fetched about once a week and kept, so nothing about your printers is sent, and it works offline after that.
import fs from 'node:fs';

const LIST = 'https://e.bambulab.com/query.php?lang=en', WEEK = 7 * 86400000, HOUR = 3600000;

/** The part of the printer a code is about, for when the list isn't there. */
export function placeOf(code) {
  const m = /^07([0-9A-F]{2})_([0-9A-F]{2})/.exec(code), unit = m && parseInt(m[1], 16), part = m && parseInt(m[2], 16);
  if (!m || unit > 7) return '';
  return `AMS ${String.fromCharCode(65 + unit)}${part >= 0x20 && part <= 0x23 ? `, slot ${part - 0x1f}` : ''}`;
}

export class Meanings {
  constructor(file, { get = fetch, now = Date.now } = {}) {
    Object.assign(this, { file, get, now }); this.texts = {}; this.at = 0; this.tried = 0;
    try { const { at, texts } = JSON.parse(fs.readFileSync(file, 'utf8')); if (texts && typeof texts === 'object') { this.texts = texts; this.at = Number(at) || 0; } } catch { /* not fetched yet */ }
  }

  async refresh() {
    if (this.now() - this.at < WEEK || this.now() - this.tried < HOUR) return;
    this.tried = this.now();
    try {
      const r = await this.get(LIST, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) return;
      const { data } = await r.json(), texts = {};
      for (const kind of ['device_hms', 'device_error']) for (const { ecode, intro } of data?.[kind]?.en || []) {
        const key = String(ecode).toUpperCase(), text = String(intro || '').replace(/\s+/g, ' ').trim().slice(0, 400);
        if (text && /^([0-9A-F]{8}|[0-9A-F]{16})$/.test(key)) texts[key] = text;
      }
      if (!Object.keys(texts).length) return;
      this.texts = texts; this.at = this.now();
      fs.writeFileSync(this.file, JSON.stringify({ at: this.at, texts }));
    } catch { /* offline: tried again in an hour */ }
  }

  /** "Printer alert 0701_2300_0002_0025" with its meaning in front. Anything else stays as it is. */
  explain(error) {
    const code = /^(?:Printer alert|Print error) ([0-9A-F]{4}(?:_[0-9A-F]{4})+)$/.exec(error)?.[1];
    if (!code) return error;
    const text = Object.hasOwn(this.texts, code.replaceAll('_', '')) ? this.texts[code.replaceAll('_', '')] : '';
    if (text) return `${text} (${code})`;
    const place = placeOf(code);
    return place ? `${place}: ${error[0].toLowerCase()}${error.slice(1)}` : error;
  }
}
