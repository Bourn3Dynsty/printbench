// What each supported printer is and how the app is allowed to drive it. Everything that differs between models is here,
// so that nothing else has to ask for one by name. Sizes, limits and codes come from Bambu Studio's own printer files.
//
// max: the hottest it goes. bed and height: what it can print on, in mm. store: what it keeps files on.
// nozzles: a print also has to pick a physical nozzle, which is checked against the file first.
//   two: a left and a right one. rack: it always carries a rack of hotends. each: one hotend for every spool, in the AMS with this unit number.
// classic: the first generation, which reports named fields and takes G-code. The others pack the same things into numbers.
// cam: 'jpeg' sends single pictures instead of video. slings: the bed moves back and forth. bare: no fans besides the part fan.
// open: nothing measures the air inside. door: where the door is reported, if it has a sensor. cali: what its calibration does.
// tls12: it never answers a newer hello. noflow: it can't measure flow dynamics by itself. code and serial: how it announces itself. says: the name it gives itself. kin: models that take each other's files.
const CARD = 'memory card', STICK = 'USB stick';
const bambu = (name, o) => ({ name: `Bambu Lab ${name}`, driver: 'bambu', ext: '.3mf', remoteStart: true, store: STICK, door: 'stat', ...o });
const first = (name, o) => bambu(name, { classic: true, store: CARD, bed: [256, 256], door: null, ...o });
const small = { cam: 'jpeg', open: true };
export const MODELS = {
  u1:     { name: 'Snapmaker U1', driver: 'moonraker', ext: '.gcode', remoteStart: true, max: { nozzle: 300, bed: 100 }, bed: [270, 270], height: 270 },
  a1mini: first('A1 mini', { ...small, max: { nozzle: 300, bed: 80 }, bed: [180, 180], height: 180, slings: true, bare: true, cali: 6, code: ['N1'], serial: '030', says: /^a1(mini|m)$/, files: ['a1mini', 'a1m'] }),
  a1:     first('A1', { ...small, max: { nozzle: 300, bed: 100 }, height: 256, slings: true, bare: true, cali: 6, code: ['N2S'], serial: '039', says: /^a1$/ }),
  a2l:    bambu('A2L', { ...small, store: CARD, max: { nozzle: 300, bed: 80 }, bed: [330, 320], height: 325, slings: true, bare: true, door: null, code: ['N9'], serial: '26A', says: /^a2l$/ }),
  p1p:    first('P1P', { ...small, max: { nozzle: 300, bed: 100 }, height: 250, cali: 6, noflow: true, code: ['C11'], serial: '01S', says: /^p1p$/, files: ['p1p', 'p1'], kin: 'x1' }),
  p1s:    first('P1S', { ...small, max: { nozzle: 300, bed: 100 }, height: 250, cali: 6, noflow: true, code: ['C12'], serial: '01P', says: /^p1s$/, files: ['p1s', 'p1'], kin: 'x1' }),
  p2s:    bambu('P2S', { tls12: true, max: { nozzle: 300, bed: 110 }, bed: [256, 256], height: 256, code: ['N7'], serial: '22E', says: /^p2s$/ }),
  p3c:    bambu('P3C', { nozzles: true, each: 33, max: { nozzle: 300, bed: 110 }, bed: [256, 256], height: 260, code: ['N11'], serial: '331', says: /^p3c$/ }),
  x1:     first('X1', { max: { nozzle: 300, bed: 110 }, height: 250, door: 'home', cali: 7, code: ['BL-P002', '3DPRINTER-X1'], serial: '00W', says: /^x1$/, files: ['x1', 'x1c'], kin: 'x1' }),
  // Its firmware has called itself several names over the years, so any X1 but the X1E counts.
  x1c:    first('X1 Carbon', { max: { nozzle: 300, bed: 110 }, height: 250, door: 'home', cali: 7, code: ['BL-P001', '3DPRINTER-X1-CARBON'], serial: '00M', says: /^x1(?!e)/, files: ['x1c', 'x1'], kin: 'x1' }),
  x1e:    first('X1E', { max: { nozzle: 320, bed: 110 }, height: 250, door: 'home', cali: 7, code: ['C13'], serial: '03W', says: /^x1e$/, kin: 'x1' }),
  x2d:    bambu('X2D', { nozzles: true, two: true, max: { nozzle: 300, bed: 120 }, bed: [256, 256], height: 256, code: ['N6'], serial: '20P', says: /^x2d$/ }),
  h2s:    bambu('H2S', { max: { nozzle: 350, bed: 120 }, bed: [340, 320], height: 340, code: ['O1S'], serial: '093', says: /^h2s$/ }),
  h2d:    bambu('H2D', { nozzles: true, two: true, max: { nozzle: 350, bed: 120 }, bed: [350, 320], height: 325, code: ['O1D'], serial: '094', says: /^h2d$/, kin: 'h2d' }),
  h2dpro: bambu('H2D Pro', { nozzles: true, two: true, max: { nozzle: 350, bed: 120 }, bed: [350, 320], height: 325, code: ['O1E', 'O2D'], serial: '239', says: /^h2dpro$/, kin: 'h2d' }),
  h2c:    bambu('H2C', { nozzles: true, two: true, rack: true, max: { nozzle: 320, bed: 120 }, bed: [325, 320], height: 325, code: ['O1C2', 'O1C'], serial: '31B', says: /^h2c/ }),
  h3c:    bambu('H3C', { nozzles: true, each: 32, max: { nozzle: 320, bed: 120 }, bed: [325, 320], height: 325, code: ['N10'], serial: '32X', says: /^h3c/ }),
};
/** "X1 Carbon" for "Bambu Lab X1 Carbon", "U1" for "Snapmaker U1". */
export const shortName = k => MODELS[k].name.replace(/^(Bambu Lab|Snapmaker) /, '');
export const BAMBUS = Object.keys(MODELS).filter(k => MODELS[k].driver === 'bambu');

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** The names a file may be sliced for to print on this one: its own, and those Bambu Studio itself accepts for it. */
export const takes = k => Object.keys(MODELS).filter(m => m === k || (MODELS[k].kin && MODELS[m].kin === MODELS[k].kin)).map(m => MODELS[m].name);

/** 'match' | 'mismatch' | 'unknown' */
export function compareModel(modelKey, fileModel) {
  if (!norm(fileModel)) return 'unknown';
  return takes(modelKey).some(n => norm(n) === norm(fileModel)) ? 'match' : 'mismatch';
}

/** True when the printer itself says it is a different model from the one chosen here. */
export function isOther(modelKey, reported) {
  const says = norm(reported).replace(/^bambulab/, '');
  return !!(MODELS[modelKey].says && says && !MODELS[modelKey].says.test(says));
}

/** The model in an announcement, only when it is certain: a wrong one is unsafe. So the code and the serial number have to agree. */
export function modelOf(code, serial) {
  // The X1 Carbon has always been known by either one.
  if (MODELS.x1c.code.includes(code) || serial.startsWith(MODELS.x1c.serial)) return 'x1c';
  return BAMBUS.find(k => MODELS[k].code.includes(code) && serial.startsWith(MODELS[k].serial)) || null;
}

/** What the page needs to know about each. */
export const forPage = () => Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, {
  name: m.name, remoteStart: m.remoteStart, nozzles: !!m.nozzles, ext: m.ext, bambu: m.driver === 'bambu', takes: takes(k), bed: m.bed, height: m.height,
  ...(m.store && { store: m.store }), ...(m.classic && { classic: true }), ...(m.slings && { slings: true }), ...(m.noflow && { noflow: true }), ...(k.startsWith('x1') && { wiki: 'x1' }),
}]));

export const ACTIVE = new Set(['preparing', 'printing', 'paused']);
export const READY = new Set(['idle', 'finished', 'failed', 'cancelled']);

/** A print's name without folders or extensions, so names from different places compare equal. */
export const baseName = s => String(s || '').split('/').pop().replace(/(\.gcode)?\.3mf$|\.gcode$/i, '');

/** Bed leveling, timelapse and flow calibration, as on the printer's own screen. Anything left out keeps the printer's usual choice. */
export const printOptions = o => Object.fromEntries(['level', 'timelapse', 'flow'].filter(k => typeof o?.[k] === 'boolean').map(k => [k, o[k]]));
