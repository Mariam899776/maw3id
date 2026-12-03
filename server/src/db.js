import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth.js';

export function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  seed(db);
  return db;
}

function migrate(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 480),
    price REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS staff_hours (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0 = Sunday
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    UNIQUE (staff_id, weekday)
  );
  CREATE TABLE IF NOT EXISTS blocked_days (
    date TEXT PRIMARY KEY, -- YYYY-MM-DD
    reason TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    service_id INTEGER NOT NULL REFERENCES services(id),
    staff_id INTEGER NOT NULL REFERENCES staff(id),
    date TEXT NOT NULL,
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','completed','cancelled','no_show')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_bookings_slot ON bookings (staff_id, date, start_min, end_min);
  CREATE INDEX IF NOT EXISTS idx_bookings_phone ON bookings (customer_phone);
  `);
}

function seed(db) {
  const has = db.prepare('SELECT COUNT(*) AS n FROM services').get().n;
  const set = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  set.run('business_name', 'عيادة النور لطب الأسنان');
  set.run('business_phone', '01000000000');
  set.run('whatsapp', '201000000000');
  set.run('slot_step_min', '30');
  set.run('booking_window_days', '14');
  set.run('admin_username', 'admin');
  if (!db.prepare('SELECT value FROM settings WHERE key=?').get('admin_password_hash')) {
    set.run('admin_password_hash', hashPassword('clinic123'));
  }
  if (has > 0) return;

  const svc = db.prepare('INSERT INTO services (name, duration_min, price, sort) VALUES (?,?,?,?)');
  svc.run('كشف عام', 30, 200, 1);
  svc.run('تنظيف وتلميع الأسنان', 45, 350, 2);
  svc.run('حشو أسنان', 60, 500, 3);
  svc.run('متابعة تقويم', 30, 250, 4);

  const st = db.prepare('INSERT INTO staff (name, title) VALUES (?,?)');
  const d1 = st.run('د. أحمد محمود', 'طبيب أسنان').lastInsertRowid;
  const d2 = st.run('د. سارة علي', 'أخصائية تقويم').lastInsertRowid;

  const hrs = db.prepare('INSERT INTO staff_hours (staff_id, weekday, start_min, end_min) VALUES (?,?,?,?)');
  // Sunday(0) to Thursday(4), 10:00-21:00. Friday/Saturday off.
  for (const sid of [d1, d2]) for (let w = 0; w <= 4; w++) hrs.run(sid, w, 10 * 60, 21 * 60);
}

export function getSetting(db, key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return row ? row.value : fallback;
}
