'use strict';
// Database layer: uses Node's built-in SQLite (node:sqlite, Node >= 22.13) so there are
// no native modules to compile on the server.
process.removeAllListeners('warning'); // silence the "SQLite is experimental" warning
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'helpdesk.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS divisions (
  id INTEGER PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id),
  name TEXT NOT NULL,
  UNIQUE(department_id, name)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee','agent','admin')),
  department_id INTEGER REFERENCES departments(id),
  division_id INTEGER REFERENCES divisions(id),
  floor TEXT, room TEXT, phone TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY,
  asset_tag TEXT NOT NULL UNIQUE COLLATE NOCASE,
  type TEXT NOT NULL,
  model TEXT, serial TEXT,
  user_id INTEGER REFERENCES users(id),
  department_id INTEGER REFERENCES departments(id),
  floor TEXT, notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS subcategories (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(type, name)
);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY,
  number TEXT UNIQUE,
  requester_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  subcategory_id INTEGER REFERENCES subcategories(id),
  asset_id INTEGER REFERENCES assets(id),
  asset_tag_text TEXT,
  priority TEXT NOT NULL DEFAULT 'normal',
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  -- location snapshot at creation time (employees move; stats must not change)
  department_id INTEGER REFERENCES departments(id),
  division_id INTEGER REFERENCES divisions(id),
  floor TEXT, room TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  assigned_to INTEGER REFERENCES users(id),
  first_agent_id INTEGER REFERENCES users(id),
  reopen_count INTEGER NOT NULL DEFAULT 0,
  resolution TEXT,
  rating INTEGER,
  closed_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  accepted_at TEXT, resolved_at TEXT, closed_at TEXT, reopened_at TEXT, escalated_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_t_requester ON tickets(requester_id);
CREATE INDEX IF NOT EXISTS ix_t_assigned ON tickets(assigned_to);
CREATE INDEX IF NOT EXISTS ix_t_status ON tickets(status);
CREATE INDEX IF NOT EXISTS ix_t_asset ON tickets(asset_id);
CREATE INDEX IF NOT EXISTS ix_t_created ON tickets(created_at);
CREATE TABLE IF NOT EXISTS ticket_events (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  from_status TEXT, to_status TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ev_ticket ON ticket_events(ticket_id);
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id),
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  ticket_id INTEGER REFERENCES tickets(id),
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_n_user ON notifications(user_id, is_read);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// ---- migrations for databases created by earlier versions
db.exec(`CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0
)`);
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('users', 'job_title', 'TEXT');
addColumn('users', 'team_id', 'INTEGER REFERENCES teams(id)');
addColumn('tickets', 'team_id', 'INTEGER REFERENCES teams(id)');
db.exec('CREATE INDEX IF NOT EXISTS ix_t_team ON tickets(team_id)');
if (!db.prepare('SELECT COUNT(*) c FROM teams').get().c) {
  db.prepare("INSERT INTO teams(code, name, is_default) VALUES ('helpdesk', 'الهيلب ديسك', 1)").run();
  db.prepare("INSERT INTO teams(code, name) VALUES ('soc', 'SOC')").run();
  db.prepare("INSERT INTO teams(code, name) VALUES ('noc', 'NOC')").run();
}
{
  const def = db.prepare('SELECT id FROM teams WHERE is_default = 1').get().id;
  db.prepare('UPDATE tickets SET team_id = ? WHERE team_id IS NULL').run(def);
  db.prepare("UPDATE users SET team_id = ? WHERE team_id IS NULL AND role = 'agent'").run(def);
}

// password_set_at: when the current password was set by the admin (initial or reset)
{ const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!cols.includes('password_set_at')) db.exec('ALTER TABLE users ADD COLUMN password_set_at TEXT'); }

const now = () => new Date().toISOString();

// Run fn inside a transaction.
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const q = {
  get: (sql, ...p) => db.prepare(sql).get(...p),
  all: (sql, ...p) => db.prepare(sql).all(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
};

const DEFAULT_SETTINGS = {
  reopen_accept_hours: '2',   // reopened ticket goes back to queue if its agent doesn't accept in time
  auto_close_days: '3',       // resolved ticket auto-closes if employee doesn't respond
  reopen_window_days: '7',    // employee can reopen a closed ticket within this many days
  new_escalate_minutes: '60', // admins are notified if a new ticket is not accepted in time
  default_password_days: '7', // initial/reset password stops working after N days if never changed (0 = off)
  admin_allowed_ips: '',      // admin login only from these IPs/ranges (empty = anywhere); localhost always allowed
};

const DEFAULT_PASSWORD = process.env.DEFAULT_PASSWORD || 'Aa12341234';

function getSetting(key) {
  const r = q.get('SELECT value FROM settings WHERE key = ?', key);
  return r ? r.value : DEFAULT_SETTINGS[key];
}

function seed() {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    q.run('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', k, v);
  }
  const hasSub = q.get('SELECT COUNT(*) c FROM subcategories').c;
  if (!hasSub) {
    const defaults = {
      pc: ['لا تشتغل', 'بطيئة', 'شاشة زرقاء / إعادة تشغيل', 'مشكلة بالشاشة', 'كيبورد / ماوس'],
      printer: ['لا تطبع', 'ورق عالق', 'حبر / تونر', 'طباعة غير واضحة', 'غير معرّفة على الحاسبة'],
      scanner: ['لا يسكن', 'غير معرّف على الحاسبة', 'جودة سيئة'],
      network: ['لا يوجد إنترنت', 'إنترنت بطيء', 'لا يتصل بالشبكة الداخلية'],
      account: ['نسيان الباسورد', 'حساب مقفول', 'طلب صلاحيات'],
      software: ['تنصيب برنامج', 'البرنامج لا يعمل', 'تحديث / تفعيل'],
      other: ['أخرى'],
    };
    for (const [type, names] of Object.entries(defaults)) {
      for (const n of names) q.run('INSERT INTO subcategories(type, name) VALUES (?, ?)', type, n);
    }
  }
}
seed();

// The team that receives new tickets automatically (helpdesk).
const defaultTeamId = () => (q.get('SELECT id FROM teams WHERE is_default = 1 ORDER BY id LIMIT 1')
  || q.get('SELECT id FROM teams ORDER BY id LIMIT 1')).id;

module.exports = { db, q, tx, now, getSetting, defaultTeamId, DATA_DIR, UPLOAD_DIR, DEFAULT_PASSWORD };
