// What a printer says it is doing, in words. The numbers are the makers' own: Bambu Studio's
// list of stages (82 was reported from an H3C by the Home Assistant project), and the main
// states and action codes in Snapmaker's published U1 firmware.
const BAMBU = {
  1: 'Leveling the bed', 2: 'Heating the bed', 3: 'Calibrating vibration', 4: 'Changing filament', 5: 'Paused by the file', 6: 'Filament ran out', 7: 'Heating the nozzle',
  8: 'Calibrating filament flow', 9: 'Scanning the bed', 10: 'Inspecting the first layer', 11: 'Checking the build plate', 12: 'Calibrating the lidar', 13: 'Homing', 14: 'Cleaning the nozzle',
  15: 'Checking the nozzle temperature', 16: 'Paused by you', 17: 'The front cover came off', 18: 'Calibrating the lidar', 19: 'Calibrating filament flow', 20: 'Nozzle temperature problem',
  21: 'Bed temperature problem', 22: 'Unloading filament', 23: 'The print head lost its position', 24: 'Loading filament', 25: 'Calibrating motor noise', 26: 'Lost contact with the AMS',
  27: 'The nozzle cooling fan is too slow', 28: 'Chamber temperature problem', 29: 'Cooling the chamber', 30: 'Paused by the file', 31: 'Testing motor noise', 32: 'Filament stuck around the nozzle',
  33: 'Filament cutter problem', 34: 'First layer problem', 35: 'The nozzle is clogged', 36: 'Measuring precision', 37: 'Improving precision', 38: 'Measuring precision', 39: 'Calibrating the nozzle offset',
  40: 'Leveling the bed while hot', 41: 'Checking the quick release lever', 42: 'Checking the door and cover', 43: 'Calibrating the laser', 44: 'Checking the platform', 45: 'Checking the top camera',
  46: 'Calibrating the top camera', 47: 'Leveling the bed, part 1', 48: 'Leveling the bed, part 2', 49: 'Heating the chamber', 50: 'Adjusting the bed temperature', 51: 'Printing calibration lines',
  52: 'Checking the material', 53: 'Calibrating the camera', 54: 'Waiting for the bed to heat', 55: 'Checking the material position', 56: 'Calibrating the cutting module', 57: 'Measuring the surface',
  58: 'Warming up for the first layer', 59: 'Homing the blade holder', 60: 'Calibrating the camera offset', 61: 'Calibrating the blade holder', 62: 'Testing hotend changes', 63: 'Waiting for the chamber temperature',
  64: 'Preparing the hotend', 65: 'Calibrating clump detection', 66: 'Cleaning the chamber air', 67: 'Measuring the rotary attachment', 68: 'Moving to the purge chute', 69: 'Cooling the nozzle', 70: 'Moving to the bed center',
  71: 'Fitting arcs', 72: 'Checking the hotend type', 73: 'Checking the build plate position', 74: 'Checking for objects on the bed', 75: 'Checking for objects under the bed', 76: 'Priming the nozzle', 77: 'Preparing the AMS',
  82: 'Letting the bed settle',
};
const PAUSES = new Set([5, 6, 16, 17, 20, 21, 23, 26, 27, 28, 30, 32, 33, 34, 35]);
const CHANGE = { 2: 'Heating the nozzle', 3: 'Cutting filament', 4: 'Pulling filament back', 5: 'Pushing new filament', 6: 'Pushing new filament', 7: 'Purging old filament' };

/** { doing, working }: words for the current step, and whether a printer that is not printing is still busy. */
export function bambuDoing(p, state) {
  const stage = Number(p.stg_cur ?? -1), main = Number(p.ams_status || 0) >> 8 & 255, step = CHANGE[Number(p.ams_status) & 255];
  if (state === 'paused') return { doing: PAUSES.has(stage) ? BAMBU[stage] : '', working: false };
  if (state === 'preparing' || state === 'printing') {
    // A pause reason left over from before is not what it is doing now.
    const text = PAUSES.has(stage) ? '' : BAMBU[stage] || '';
    return { doing: main === 1 && (!text || stage === 4) ? `Changing filament${step ? `: ${step.toLowerCase()}` : ''}` : text, working: false };
  }
  // Outside a print only the filament system says what it is doing. The stage can be left over from the last print.
  if (main === 1) return { doing: step ? `Changing filament: ${step.toLowerCase()}` : 'Changing filament', working: true };
  return { doing: main === 2 ? 'Reading spool tags' : '', working: false };
}

const U1_MAIN = { 2: 'Calibrating print head offsets', 3: 'Leveling the bed', 4: 'Calibrating filament flow', 5: 'Calibrating vibration', 6: 'Updating its firmware', 7: 'Reports a problem, check its screen', 8: 'Adjusting the bed screws', 9: 'Loading filament',
  10: 'Unloading filament', 11: 'Loading filament by hand', 12: 'Calibrating the print head parking', 13: 'Calibrating its home position' };
const U1_STEP = { 1: 'Homing', 2: 'Checking the build plate', 3: 'Heating the chamber', 128: 'Recovering after a power cut', 130: 'Resuming', 131: 'Switching to the next spool', 132: 'Checking the print heads', 133: 'Feeding filament', 134: 'Priming the nozzle',
  135: 'Unloading filament', 136: 'Checking the bed', 192: 'Waiting for you to clean a nozzle', 193: 'Waiting for you to clean a nozzle', 194: 'Waiting for you to clean a nozzle', 195: 'Waiting for you to clean a nozzle', 200: 'Cleaning a nozzle', 201: 'Waiting for a nozzle to cool', 257: 'Heating the bed' };

export function u1Doing(m, state) {
  if (!m) return { doing: '', working: false };
  const main = Number(m.main_state) || 0, text = U1_STEP[Number(m.action_code)] || U1_MAIN[main] || '';
  if (['preparing', 'printing', 'paused'].includes(state)) return { doing: text, working: false };
  return { doing: text, working: main > 1 || Number(m.action_code) === 1 };
}
