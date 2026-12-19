import { DatabaseSync } from 'node:sqlite';

export function openDb(path) {
  const db = new DatabaseSync(path);
  try { db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS printers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, model TEXT NOT NULL, host TEXT NOT NULL, serial TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, size INTEGER NOT NULL, added INTEGER NOT NULL, meta TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE,
      file_id INTEGER REFERENCES files(id) ON DELETE SET NULL, name TEXT NOT NULL, plate INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL, mapping TEXT NOT NULL DEFAULT '{}', remote_name TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, started INTEGER, ended INTEGER, progress INTEGER NOT NULL DEFAULT 0, grams REAL, note TEXT NOT NULL DEFAULT '', stopping INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS spools (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, material TEXT NOT NULL, color TEXT NOT NULL, total REAL NOT NULL, remaining REAL NOT NULL,
      printer_id INTEGER REFERENCES printers(id) ON DELETE SET NULL, slot INTEGER);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pushes (endpoint TEXT PRIMARY KEY, sub TEXT NOT NULL, kinds TEXT NOT NULL, session_id INTEGER REFERENCES sessions(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS waiting (id INTEGER PRIMARY KEY AUTOINCREMENT, file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE, plate INTEGER NOT NULL,
      copies INTEGER NOT NULL, position INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS care (id INTEGER PRIMARY KEY AUTOINCREMENT, printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, name TEXT NOT NULL,
      hours REAL, days INTEGER, since INTEGER NOT NULL, told INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS care_log (id INTEGER PRIMARY KEY AUTOINCREMENT, printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, used REAL NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, at INTEGER NOT NULL, state TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS events_by_printer ON events (printer_id, id);
    CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, customer TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', due INTEGER,
      minutes REAL NOT NULL DEFAULT 0, extra REAL NOT NULL DEFAULT 0, created INTEGER NOT NULL, closed INTEGER);
    CREATE TABLE IF NOT EXISTS parts (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
      name TEXT NOT NULL, plate INTEGER NOT NULL, need INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL, password TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS keys (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, token TEXT NOT NULL UNIQUE, printer_id INTEGER REFERENCES printers(id) ON DELETE SET NULL, created INTEGER NOT NULL, seen INTEGER);
    CREATE TABLE IF NOT EXISTS shapes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, size INTEGER NOT NULL, added INTEGER NOT NULL, folder TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', thumb INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS hooks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, url TEXT NOT NULL, style TEXT NOT NULL, kinds TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stock (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, count INTEGER NOT NULL, low INTEGER NOT NULL, place TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS wants (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL, shop TEXT NOT NULL DEFAULT '', store TEXT NOT NULL DEFAULT '', variant TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', pic TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', stock_id INTEGER REFERENCES stock(id) ON DELETE SET NULL, spool TEXT NOT NULL DEFAULT '{}', state INTEGER NOT NULL DEFAULT 0, track TEXT NOT NULL DEFAULT '', added INTEGER NOT NULL, ordered INTEGER, came INTEGER);
    CREATE TABLE IF NOT EXISTS goods (
      shop TEXT NOT NULL, sku TEXT NOT NULL, handle TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, material TEXT NOT NULL, family TEXT NOT NULL, color TEXT NOT NULL, hex TEXT NOT NULL, size INTEGER NOT NULL, form TEXT NOT NULL, note TEXT NOT NULL,
      price REAL NOT NULL, full REAL NOT NULL, currency TEXT NOT NULL, available INTEGER NOT NULL, picture TEXT NOT NULL, link TEXT NOT NULL, seen INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (shop, sku));
    CREATE INDEX IF NOT EXISTS goods_page ON goods (shop, handle);
    CREATE TABLE IF NOT EXISTS prices (shop TEXT NOT NULL, sku TEXT NOT NULL, at INTEGER NOT NULL, price REAL NOT NULL, currency TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS prices_of ON prices (shop, sku, at);
    CREATE TABLE IF NOT EXISTS watches (shop TEXT NOT NULL, sku TEXT NOT NULL, price REAL NOT NULL, currency TEXT NOT NULL, PRIMARY KEY (shop, sku));
    CREATE TABLE IF NOT EXISTS uses (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, spool_id INTEGER, brand TEXT NOT NULL, name TEXT NOT NULL, material TEXT NOT NULL, color TEXT NOT NULL, grams REAL NOT NULL, printer_id INTEGER, job_id INTEGER);
    CREATE INDEX IF NOT EXISTS uses_at ON uses (at);
    CREATE TABLE IF NOT EXISTS friends (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, seen INTEGER, paused INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS wishes (id INTEGER PRIMARY KEY AUTOINCREMENT, friend_id INTEGER NOT NULL REFERENCES friends(id) ON DELETE CASCADE, link TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', copies INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '', due INTEGER, created INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open', answer TEXT NOT NULL DEFAULT '', waiting_id INTEGER);
    CREATE TABLE IF NOT EXISTS advice (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, at INTEGER NOT NULL, data TEXT NOT NULL, cost REAL NOT NULL DEFAULT 0, auto INTEGER NOT NULL DEFAULT 0, question TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS error_help (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, model TEXT NOT NULL, printer_id INTEGER, error TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, cost REAL NOT NULL DEFAULT 0, auto INTEGER NOT NULL DEFAULT 0, question TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS error_seen (id INTEGER PRIMARY KEY AUTOINCREMENT, printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, key TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS searches (id INTEGER PRIMARY KEY AUTOINCREMENT, person TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS hushed (printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, key TEXT NOT NULL, at INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (printer_id, key));
    CREATE TABLE IF NOT EXISTS picks (id INTEGER PRIMARY KEY AUTOINCREMENT, person TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, design INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL, maker TEXT NOT NULL DEFAULT '', picture TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS hunts (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, most REAL NOT NULL DEFAULT 0, told REAL NOT NULL DEFAULT 0, added INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS buttons (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, model TEXT NOT NULL, code TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, base TEXT NOT NULL, type TEXT NOT NULL, settings TEXT NOT NULL, added INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS nozzles (printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, tool INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '', size REAL NOT NULL DEFAULT 0,
      since INTEGER NOT NULL, grams REAL NOT NULL DEFAULT 0, rough REAL NOT NULL DEFAULT 0, hours REAL NOT NULL DEFAULT 0, life REAL NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (printer_id, tool));
    CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, what TEXT NOT NULL, spool_id INTEGER REFERENCES spools(id) ON DELETE CASCADE, printer_id INTEGER REFERENCES printers(id) ON DELETE CASCADE, slot INTEGER,
      data TEXT NOT NULL DEFAULT '{}', added INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tunes (printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, key TEXT NOT NULL, label TEXT NOT NULL, material TEXT NOT NULL DEFAULT '', heat INTEGER, flow REAL, pressure REAL,
      shrink REAL, wall REAL, hole REAL, at INTEGER NOT NULL, PRIMARY KEY (printer_id, key));
    CREATE TABLE IF NOT EXISTS tests (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, key TEXT NOT NULL, label TEXT NOT NULL, material TEXT NOT NULL DEFAULT '', levels TEXT NOT NULL,
      created INTEGER NOT NULL, file_id INTEGER REFERENCES files(id) ON DELETE SET NULL, result TEXT NOT NULL DEFAULT '', ended INTEGER);
    CREATE TABLE IF NOT EXISTS designs (id INTEGER PRIMARY KEY AUTOINCREMENT, shape_id INTEGER, data TEXT NOT NULL, vals TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, ref TEXT NOT NULL, placed INTEGER NOT NULL, due INTEGER, total REAL NOT NULL DEFAULT 0, shipping REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'open', told INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL, UNIQUE (source, ref));
    CREATE TABLE IF NOT EXISTS order_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, sku TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, variant TEXT NOT NULL DEFAULT '', qty INTEGER NOT NULL, price REAL NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS wares (key TEXT PRIMARY KEY, file_id INTEGER REFERENCES files(id) ON DELETE SET NULL, plate INTEGER NOT NULL DEFAULT 1, makes INTEGER NOT NULL DEFAULT 1, none INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS checks (printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, step TEXT NOT NULL, result TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, firmware TEXT NOT NULL DEFAULT '', PRIMARY KEY (printer_id, step));
    CREATE TABLE IF NOT EXISTS trials (id INTEGER PRIMARY KEY AUTOINCREMENT, shape_id INTEGER, thing TEXT NOT NULL, printer_id INTEGER NOT NULL REFERENCES printers(id) ON DELETE CASCADE, reason TEXT NOT NULL DEFAULT '', change TEXT NOT NULL, title TEXT NOT NULL,
      data TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'trying', good INTEGER NOT NULL DEFAULT 0, file_id INTEGER REFERENCES files(id) ON DELETE SET NULL, at INTEGER NOT NULL, ended INTEGER);
    CREATE TABLE IF NOT EXISTS recipes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data TEXT NOT NULL);
  `); } catch (e) { db.close(); throw e; } // a damaged file must be let go so it can be moved
  // Columns added since the first version, for data made before they existed.
  const grow = (table, columns) => {
    const has = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
    for (const c of columns) if (!has.has(c.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c}`);
  };
  grow('care', ['prints INTEGER', 'grams REAL']);
  grow('jobs', ['energy REAL']); // watt-hours a smart plug measured while it printed // also due after some prints, or some filament
  grow('jobs', ["materials TEXT NOT NULL DEFAULT ''", "reason TEXT NOT NULL DEFAULT ''", "remark TEXT NOT NULL DEFAULT ''", 'part_id INTEGER REFERENCES parts(id) ON DELETE SET NULL', 'due INTEGER', 'cost REAL', 'start_at INTEGER', "start_with TEXT NOT NULL DEFAULT ''", 'film INTEGER NOT NULL DEFAULT 0', "who TEXT NOT NULL DEFAULT ''"]);
  grow('sessions', ['user_id INTEGER REFERENCES users(id) ON DELETE CASCADE']);
  // approved: 1 is in the queue, 0 waits for an answer, -1 was declined. asked is who wanted it.
  grow('waiting', ['part_id INTEGER REFERENCES parts(id) ON DELETE SET NULL', 'due INTEGER', "tag TEXT NOT NULL DEFAULT ''", 'approved INTEGER NOT NULL DEFAULT 1', "asked TEXT NOT NULL DEFAULT ''", 'user_id INTEGER REFERENCES users(id) ON DELETE SET NULL', "answer TEXT NOT NULL DEFAULT ''"]);
  grow('jobs', ["asked TEXT NOT NULL DEFAULT ''"]);
  grow('files', ["folder TEXT NOT NULL DEFAULT ''"]);
  grow('printers', ["plate TEXT NOT NULL DEFAULT ''", 'is_out INTEGER NOT NULL DEFAULT 0', "out_note TEXT NOT NULL DEFAULT ''", "tags TEXT NOT NULL DEFAULT ''", 'photo INTEGER NOT NULL DEFAULT 0', "plug TEXT NOT NULL DEFAULT ''", "wled TEXT NOT NULL DEFAULT ''"]);
  grow('spools', ["brand TEXT NOT NULL DEFAULT ''", 'empty REAL NOT NULL DEFAULT 0', "nozzle TEXT NOT NULL DEFAULT ''", "bed TEXT NOT NULL DEFAULT ''", 'price REAL NOT NULL DEFAULT 0', "place TEXT NOT NULL DEFAULT ''", 'dried INTEGER', "note TEXT NOT NULL DEFAULT ''"]);
  grow('uses', ['cost REAL']);
  grow('jobs', ["errors TEXT NOT NULL DEFAULT ''"]);
  grow('jobs', ["feed TEXT NOT NULL DEFAULT ''"]);
  grow('spools', ["tag TEXT NOT NULL DEFAULT ''"]); // a Bambu Lab spool's own number, from its tag // for a print started elsewhere: which slot fed it for how many percent
  grow('hooks', ["extra TEXT NOT NULL DEFAULT ''"]);
  grow('printers', ["held_by TEXT NOT NULL DEFAULT ''", 'held_until INTEGER NOT NULL DEFAULT 0', "held_note TEXT NOT NULL DEFAULT ''"]);
  grow('users', ["twostep TEXT NOT NULL DEFAULT ''"]);
  grow('waiting', ['friend_id INTEGER REFERENCES friends(id) ON DELETE SET NULL']);
  grow('jobs', ['friend_id INTEGER REFERENCES friends(id) ON DELETE SET NULL']);
  grow('files', ['offer INTEGER NOT NULL DEFAULT 0']);
  grow('files', ["hash TEXT NOT NULL DEFAULT ''"]); // to notice the same file added twice
  grow('shapes', ["hash TEXT NOT NULL DEFAULT ''"]);
  grow('jobs', ["passport TEXT NOT NULL DEFAULT ''"]); // what a labelled part was made with, kept for when the file or spool is gone
  grow('projects', ["quote TEXT NOT NULL DEFAULT ''"]);
  grow('jobs', ["profile TEXT NOT NULL DEFAULT ''", "colors TEXT NOT NULL DEFAULT ''"]); // what it was sliced with, kept for when the file is gone
  grow('goods', ["origin TEXT NOT NULL DEFAULT ''"]);
  grow('goods', ['rating REAL NOT NULL DEFAULT 0', 'ratings INTEGER NOT NULL DEFAULT 0']); // Amazon's stars and how many rated it
  grow('goods', ["coupon TEXT NOT NULL DEFAULT ''"]); // how the price gets this low, like "Clip the 10% coupon"
  // only: the objects wanted from a plate, when not all of them. rescued: the print they were lost from. order_line: what it is for.
  grow('waiting', ["only TEXT NOT NULL DEFAULT ''", 'rescued INTEGER', 'order_line INTEGER REFERENCES order_lines(id) ON DELETE SET NULL']);
  grow('jobs', ["only TEXT NOT NULL DEFAULT ''", 'order_line INTEGER REFERENCES order_lines(id) ON DELETE SET NULL']);
  grow('printers', ["clear TEXT NOT NULL DEFAULT ''"]);
  grow('spools', ['air REAL NOT NULL DEFAULT 0', 'air_at INTEGER', 'sealed INTEGER NOT NULL DEFAULT 0']); // hours in ordinary room air since it was dried, and counted until when
  grow('files', ["made TEXT NOT NULL DEFAULT ''"]); // what it was sliced with here, to try it again with one thing changed
  grow('pushes', ["options TEXT NOT NULL DEFAULT '{}'"]);
  const cache = new Map();
  const prep = sql => {
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };
  return {
    all: (sql, ...a) => prep(sql).all(...a).map(r => ({ ...r })),
    get: (sql, ...a) => { const r = prep(sql).get(...a); return r && { ...r }; },
    run: (sql, ...a) => prep(sql).run(...a),
    close: () => db.close(),
  };
}
