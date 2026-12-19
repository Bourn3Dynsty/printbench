// The activity log: who did what, and when. Only what changed something, in words, without addresses, codes or passwords.
const KEEP = 5000;
const CONTROL = {
  pause: 'Paused the print on', resume: 'Resumed the print on', stop: 'Stopped the print on', light: 'Changed the light of', speed: 'Changed the print speed of', nozzle: 'Set a nozzle temperature on', bed: 'Set the bed temperature on', chamber: 'Set the chamber temperature on', fan: 'Changed a fan on',
  skip: 'Skipped objects on', option: 'Changed a printer setting on', slot: 'Changed what is in a slot of', retag: 'Read a spool tag again on', dry: 'Changed filament drying on', clear: 'Cleared a message on', restart: 'Restarted the controller of', preheat: 'Heated up', cool: 'Cooled down', home: 'Homed', move: 'Moved the head or bed of',
  tool: 'Changed the print head of', extrude: 'Pushed or pulled filament on', load: 'Loaded filament on', unload: 'Unloaded filament on', calibrate: 'Calibrated', button: 'Ran a saved command on', height: 'Nudged the nozzle height on', flow: 'Changed the flow on', halt: 'Pressed the emergency stop of',
};
const TABLE = { profiles: 'profiles', recipes: 'recipes', printers: 'printers', jobs: 'jobs', files: 'files', shapes: 'shapes', spools: 'spools', projects: 'projects', parts: 'parts', care: 'care', keys: 'keys', desktops: 'keys', people: 'users', hooks: 'hooks', stock: 'stock', wants: 'wants', buttons: 'buttons', orders: '(SELECT id, ref AS name FROM orders)', lines: '(SELECT id, title AS name FROM order_lines)', tests: '(SELECT id, label AS name FROM tests)' };
const DO = {
  'POST printers': 'Changed printer', 'POST printers/out': 'Changed the service state of', 'POST printers/hold': 'Changed the reservation of', 'POST printers/tags': 'Changed the tags of', 'POST printers/photo': 'Changed the photo of', 'DELETE printers/photo': 'Removed the photo of', 'POST printers/update': 'Started a firmware update on', 'POST printers/update-file': 'Copied a firmware file to', 'DELETE printers': 'Removed printer', 'POST printers/macro': 'Ran a macro on', 'POST printers/console': 'Typed G-code on', 'POST printers/fetch': 'Copied a file from', 'POST printers/drop': 'Deleted a file on',
  'POST jobs/start': 'Started', 'POST jobs/plan': 'Set a start time for', 'POST jobs/unplan': 'Cancelled the start time of', 'POST jobs/hand': 'Moved to another printer:', 'POST jobs/passport': 'Made a label for', 'POST jobs/release': 'Put back in the shared queue:', 'POST jobs/judge': 'Wrote down the result of', 'POST jobs/advice': 'Asked the AI about', 'DELETE jobs': 'Removed from the queue:', 'DELETE jobs/film': 'Deleted the timelapse of',
  'POST files': 'Moved file', 'DELETE files': 'Deleted file', 'POST shapes': 'Changed model', 'POST shapes/slice': 'Sliced', 'DELETE shapes': 'Deleted model', 'POST spools': 'Changed spool', 'POST spools/opened': 'Opened', 'POST spools/dried': 'Wrote down the drying of', 'POST spools/weigh': 'Weighed', 'DELETE spools': 'Deleted spool',
  'POST projects': 'Changed project', 'POST projects/close': 'Closed or reopened project', 'POST projects/queue': 'Queued project', 'DELETE projects': 'Deleted project',
  'POST care': 'Changed the task', 'POST care/done': 'Did the task', 'DELETE care': 'Deleted the task', 'DELETE keys': 'Removed the key of', 'POST people': 'Changed person', 'DELETE people': 'Removed person', 'DELETE hooks': 'Removed the message service', 'POST hooks/when': 'Changed when to write to', 'DELETE profiles': 'Deleted the slicer profile', 'DELETE recipes': 'Deleted the recipe', 'POST shapes/recipe': 'Sliced with a recipe:', 'POST desktops': 'Changed a setting of the desktop',
  'POST spools/place': 'Moved', 'POST spools/again': 'Put on the shopping list:', 'POST wants': 'Changed on the shopping list:', 'POST wants/arrived': 'Took in', 'DELETE wants': 'Took off the shopping list:',
  'POST printers/nozzle': 'Changed a nozzle of', 'POST projects/quote': 'Changed the quote for', 'DELETE projects/quote': 'Deleted the quote for', 'POST files/merge': 'Deleted a copy of',
  'POST shapes/everywhere': 'Sliced for every printer:', 'POST orders': 'Changed order', 'DELETE orders': 'Deleted order', 'POST lines': 'Linked to a file:', 'POST tests': 'Wrote down the result of a test for', 'DELETE tests': 'Deleted a test for',
  'POST queue/order': 'Changed the order of the queue', 'POST drying': 'Changed when filament is dried', 'POST trials': 'Tried a print again with one change', 'POST trials/drop': 'Stopped using a learned change',
  'POST printers/dismiss': 'Dismissed an alert of', 'POST printers/checks': 'Wrote down a check of', 'DELETE printers/checks': 'Started the check over for', 'POST printers/checks-run': 'Checked something on', 'POST update': 'Asked for an update of Print Bench',
  'POST printers/clearbed': 'Changed the bed clearing of', 'POST printers/clearbed-run': 'Cleared the bed of', 'POST printers/clearbed-photo': 'Kept a picture of the empty bed of',
  'POST stock': 'Changed part', 'POST stock/move': 'Changed how many there are of', 'DELETE stock': 'Deleted part', 'POST buttons': 'Changed saved command', 'DELETE buttons': 'Deleted saved command',
};
const PLAIN = {
  'POST /api/printers': b => `Added printer ${b.name}`, 'POST /api/printers/all': b => `${CONTROL[b.action] || 'Changed'} all printers`, 'POST /api/prefs': () => 'Changed the settings', 'POST /api/files': () => 'Added a file', 'POST /api/jobs': () => 'Added to the queue', 'POST /api/jobs/many': () => 'Started a print on several printers',
  'POST /api/profiles': () => 'Brought in slicer profiles', 'POST /api/recipes': b => `Saved the recipe ${b.name}`, 'POST /api/places': b => `Renamed the place ${b.from} to ${b.to}`, 'POST /api/spools/import': b => `Brought in ${(b.rows || []).length} spools`, 'POST /api/two-step/on': () => 'Turned on two-step sign-in', 'POST /api/two-step/off': () => 'Turned off two-step sign-in', 'POST /api/backups/back': b => `Went back to the copy of ${b.day}`,
  'POST /api/spools': b => `Added spool ${b.name}`, 'POST /api/follow': b => (b.on ? 'Spools now follow what the printers say is loaded' : 'Spools no longer follow what the printers say is loaded'), 'POST /api/spoolman': () => 'Changed the Spoolman settings', 'POST /api/detect': () => 'Changed failure detection', 'POST /api/stagger': b => (b.on ? `Starts printers ${b.minutes || ''} min apart`.replace('  ', ' ') : 'Starts printers together again'), 'POST /api/queue/start': b => `Started the next print on ${(b.printers || []).length} printer(s)`, 'POST /api/spoolman/assign': () => 'Put a Spoolman spool in a slot', 'POST /api/spoolman/add': () => 'Added a spool to Spoolman', 'POST /api/projects': b => `Added project ${b.name}`, 'POST /api/people': b => `Added person ${b.name}`, 'POST /api/keys': b => `Made a key for ${b.name}`, 'POST /api/desktops': b => `Connected desktop ${b.name}`, 'POST /api/hooks': () => 'Added a message service', 'POST /api/friends': b => `Made a link for friend ${b.name}`,
  'POST /api/setup/password': () => 'Changed the password', 'POST /api/password': () => 'Changed their own password', 'POST /api/setup/phone': b => `Turned phone access ${b.on ? 'on' : 'off'}`,
  'POST /api/hunts': b => `Looks out for ${String(b.text ?? '').slice(0, 80)}`, 'POST /api/ai/key': b => (b.key ? 'Gave Print Bench an Anthropic API key' : 'Removed the Anthropic API key'), 'POST /api/ai/daily': b => `Turned the daily Amazon look ${b.on ? 'on' : 'off'}`, 'POST /api/ai/look': () => 'Had the AI look up Amazon prices', 'POST /api/ai/tips': b => `Turned AI advice after failed prints ${b.on ? 'on' : 'off'}`,
  'POST /api/goods/amazon': () => 'Saved a product from Amazon', 'POST /api/ai/brands': b => `Looks for ${String(b.brands ?? '').slice(0, 80) || 'no brand in particular'} on Amazon first`, 'POST /api/goods/want': () => 'Put filament on the shopping list',
  'POST /api/everywhere': () => 'Changed slicing for every printer', 'POST /api/eyes': () => 'Changed the camera checks', 'POST /api/tests': () => 'Made a filament test', 'POST /api/tunes/forget': () => 'Forgot how a filament was tuned',
  'POST /api/designs': () => 'Made a part', 'POST /api/orders': () => 'Changed the shop settings', 'POST /api/orders/import': () => 'Brought in an order list', 'POST /api/orders/queue': () => 'Put orders in the queue',
  'POST /api/codes': b => (b.forget ? 'Forgot a scanned code' : 'Saved what a scanned code stands for'), 'POST /api/day': () => 'Changed the hours of the day plan', 'POST /api/cheap': b => (b.on === false ? 'Turned the cheap power hours off' : 'Changed the cheap power hours'),
  'POST /api/wants': b => `Put on the shopping list: ${String(b.name ?? '').slice(0, 80)}`, 'POST /api/wants/ordered': b => (b.on === false ? 'Put an order back on the shopping list' : 'Noted an order'),
  'POST /api/ai/slicefix': b => `Turned Claude's help with slicing ${b.on ? 'on' : 'off'}`,
  'POST /api/stock': b => `Added part ${b.name}`, 'POST /api/buttons': b => `Added saved command ${b.name}`, 'POST /api/care': b => `Added the task ${b.name}`,
};

export const audit = {
  /** Call before something is done, because its name may be gone afterwards. Returns what to call once it worked. */
  watch(method, pathname) {
    const [, , kind, idText, action = ''] = pathname.split('/'), plain = PLAIN[`${method} ${pathname}`], id = /^\d+$/.test(idText || '') ? Number(idText) : null, table = TABLE[kind];
    const verb = DO[`${method} ${kind}${action ? `/${action}` : ''}`], steer = method === 'POST' && kind === 'printers' && action === 'control';
    if (!plain && !(id !== null && table && (verb || steer))) return null;
    const name = id !== null && table ? this.db.get(`SELECT name FROM ${table} WHERE id = ?`, id)?.name || '' : '';
    return (who, body = {}) => { const text = plain ? plain(body) : steer ? CONTROL[body.action] && `${CONTROL[body.action]} ${name}` : `${verb} ${name}`; if (text) this.note(who, text); };
  },
  note(who, what) {
    this.db.run('INSERT INTO log (at, who, what) VALUES (?, ?, ?)', Date.now(), String(who || '').slice(0, 60), what.replace(/\s+/g, ' ').trim().slice(0, 200));
    this.db.run('DELETE FROM log WHERE id <= (SELECT MAX(id) FROM log) - ?', KEEP);
  },
  logList() { return this.db.all('SELECT at, who, what FROM log ORDER BY id DESC'); },
};
