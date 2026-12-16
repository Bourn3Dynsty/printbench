// What each supported printer is and how the app is allowed to drive it.
// nozzles is true where a print also has to pick a physical hotend. There the printer is asked, and its answer checked.
export const MODELS = {
  u1:  { name: 'Snapmaker U1', driver: 'moonraker', ext: '.gcode', remoteStart: true, max: { nozzle: 300, bed: 100 } },
  x1c: { name: 'Bambu Lab X1 Carbon', driver: 'bambu', ext: '.3mf', remoteStart: true, max: { nozzle: 300, bed: 110 } },
  h2c: { name: 'Bambu Lab H2C', driver: 'bambu', ext: '.3mf', remoteStart: true, nozzles: true, max: { nozzle: 320, bed: 120 } },
  h3c: { name: 'Bambu Lab H3C', driver: 'bambu', ext: '.3mf', remoteStart: true, nozzles: true, max: { nozzle: 320, bed: 120 } },
};

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** 'match' | 'mismatch' | 'unknown' */
export function compareModel(modelKey, fileModel) {
  if (!norm(fileModel)) return 'unknown';
  return norm(fileModel) === norm(MODELS[modelKey].name) ? 'match' : 'mismatch';
}

/** True when the printer itself says it is a different model from the one chosen here. */
export function isOther(modelKey, reported) {
  const tag = { x1c: /x1/i, h2c: /h2c/i, h3c: /h3c/i }[modelKey];
  return !!(tag && reported && !tag.test(reported));
}

export const ACTIVE = new Set(['preparing', 'printing', 'paused']);
export const READY = new Set(['idle', 'finished', 'failed', 'cancelled']);

/** A print's name without folders or extensions, so names from different places compare equal. */
export const baseName = s => String(s || '').split('/').pop().replace(/(\.gcode)?\.3mf$|\.gcode$/i, '');

/** Bed leveling, timelapse and flow calibration, as on the printer's own screen. Anything left out keeps the printer's usual choice. */
export const printOptions = o => Object.fromEntries(['level', 'timelapse', 'flow'].filter(k => typeof o?.[k] === 'boolean').map(k => [k, o[k]]));
