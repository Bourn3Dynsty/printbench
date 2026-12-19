// What each printer is doing in a few words, for the apps: their home screen widget, and so that they know a print was
// running when the server stops answering. Mixed into the Manager.
import { ACTIVE } from './models.js';

export const brief = {
  /** [{ id, name, state, job, percent, left (minutes), needs }], without anything that changes every second. */
  briefly() {
    return this.db.all('SELECT id, name, is_out FROM printers ORDER BY id').map(p => {
      const s = this.drivers.get(p.id)?.status || {}, on = !!s.online && ACTIVE.has(s.state);
      const needs = !!s.online && (['paused', 'error'].includes(s.state) || this.shownErrors(p.id, s).length > 0);
      const left = on && s.remaining > 0 ? Math.max(1, Math.round(s.remaining / 60)) : 0;
      return { id: p.id, name: p.name, state: p.is_out ? 'out' : !s.online ? 'offline' : s.state || 'unknown', ...(on && { job: String(s.jobName || '').replace(/\.(gcode\.3mf|gcode|3mf)$/i, '').slice(0, 60), percent: Math.round(s.progress) || 0, left }), ...(needs && { needs: true }) };
    });
  },
};
