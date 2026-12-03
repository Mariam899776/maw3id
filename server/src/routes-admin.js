import { Router } from 'express';
import { getSetting } from './db.js';
import { verifyPassword, hashPassword, signToken, requireAdmin, rateLimit } from './auth.js';
import { toHHMM, toMin, isValidDate, todayStr } from './slots.js';

export function adminRoutes(db) {
  const r = Router();
  const loginLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 10 });

  r.post('/login', loginLimiter, (req, res) => {
    const { username, password } = req.body || {};
    const user = getSetting(db, 'admin_username');
    const hash = getSetting(db, 'admin_password_hash');
    if (username !== user || !verifyPassword(String(password || ''), hash)) {
      return res.status(401).json({ error: 'bad_credentials' });
    }
    res.json({ token: signToken({ role: 'admin' }) });
  });

  r.use(requireAdmin);

  r.post('/change-password', (req, res) => {
    const { current_password, new_password } = req.body || {};
    const hash = getSetting(db, 'admin_password_hash');
    if (!verifyPassword(String(current_password || ''), hash)) {
      return res.status(401).json({ error: 'bad_credentials' });
    }
    if (String(new_password || '').length < 8) return res.status(400).json({ error: 'weak_password' });
    db.prepare('UPDATE settings SET value=? WHERE key=?').run(hashPassword(String(new_password)), 'admin_password_hash');
    res.json({ ok: true });
  });

  // --- Dashboard summary ---
  r.get('/summary', (req, res) => {
    const today = todayStr();
    const todayRows = db.prepare(
      `SELECT b.*, s.name AS service_name, s.price, st.name AS staff_name
       FROM bookings b JOIN services s ON s.id=b.service_id JOIN staff st ON st.id=b.staff_id
       WHERE b.date=? ORDER BY b.start_min`
    ).all(today).map(withTime);
    const byStatus = Object.fromEntries(
      db.prepare('SELECT status, COUNT(*) n FROM bookings GROUP BY status').all().map((x) => [x.status, x.n])
    );
    const last14 = db.prepare(
      `SELECT date, COUNT(*) n, SUM(CASE WHEN status!='cancelled' THEN (SELECT price FROM services WHERE id=service_id) ELSE 0 END) revenue
       FROM bookings WHERE date >= date(?, '-13 days') GROUP BY date ORDER BY date`
    ).all(today);
    const upcoming = db.prepare(
      "SELECT COUNT(*) n FROM bookings WHERE date>=? AND status IN ('pending','confirmed')"
    ).get(today).n;
    res.json({ today: todayRows, byStatus, last14, upcoming });
  });

  r.get('/bookings', (req, res) => {
    const { date, status } = req.query;
    const cond = [], params = [];
    if (date && isValidDate(date)) { cond.push('b.date=?'); params.push(date); }
    if (status) { cond.push('b.status=?'); params.push(status); }
    const where = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
    res.json(db.prepare(
      `SELECT b.*, s.name AS service_name, s.price, st.name AS staff_name
       FROM bookings b JOIN services s ON s.id=b.service_id JOIN staff st ON st.id=b.staff_id
       ${where} ORDER BY b.date DESC, b.start_min LIMIT 500`
    ).all(...params).map(withTime));
  });

  r.patch('/bookings/:id', (req, res) => {
    const { status } = req.body || {};
    if (!['pending', 'confirmed', 'completed', 'cancelled', 'no_show'].includes(status)) {
      return res.status(400).json({ error: 'bad_status' });
    }
    const info = db.prepare('UPDATE bookings SET status=? WHERE id=?').run(status, Number(req.params.id));
    if (!info.changes) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
  });

  // --- Services CRUD ---
  r.get('/services', (req, res) => {
    res.json(db.prepare('SELECT * FROM services ORDER BY sort, id').all());
  });
  r.post('/services', (req, res) => {
    const v = validateService(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    const info = db.prepare('INSERT INTO services (name, duration_min, price, sort) VALUES (?,?,?,?)')
      .run(v.name, v.duration_min, v.price, v.sort);
    res.status(201).json({ id: info.lastInsertRowid });
  });
  r.put('/services/:id', (req, res) => {
    const v = validateService(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    const active = req.body.active === undefined ? 1 : (req.body.active ? 1 : 0);
    const info = db.prepare('UPDATE services SET name=?, duration_min=?, price=?, sort=?, active=? WHERE id=?')
      .run(v.name, v.duration_min, v.price, v.sort, active, Number(req.params.id));
    if (!info.changes) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
  });

  // --- Staff CRUD + working hours ---
  r.get('/staff', (req, res) => {
    const staff = db.prepare('SELECT * FROM staff ORDER BY id').all();
    const hours = db.prepare('SELECT * FROM staff_hours ORDER BY weekday').all();
    res.json(staff.map((s) => ({ ...s, hours: hours.filter((h) => h.staff_id === s.id) })));
  });
  r.post('/staff', (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (name.length < 2) return res.status(400).json({ error: 'bad_name' });
    const info = db.prepare('INSERT INTO staff (name, title) VALUES (?,?)')
      .run(name, String(req.body?.title || '').slice(0, 80));
    res.status(201).json({ id: info.lastInsertRowid });
  });
  r.put('/staff/:id', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (name.length < 2) return res.status(400).json({ error: 'bad_name' });
    const active = b.active === undefined ? 1 : (b.active ? 1 : 0);
    const info = db.prepare('UPDATE staff SET name=?, title=?, active=? WHERE id=?')
      .run(name, String(b.title || '').slice(0, 80), active, Number(req.params.id));
    if (!info.changes) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
  });
  r.put('/staff/:id/hours', (req, res) => {
    const sid = Number(req.params.id);
    if (!db.prepare('SELECT 1 FROM staff WHERE id=?').get(sid)) return res.status(404).json({ error: 'not_found' });
    const entries = Array.isArray(req.body?.hours) ? req.body.hours : [];
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM staff_hours WHERE staff_id=?').run(sid);
      const ins = db.prepare('INSERT INTO staff_hours (staff_id, weekday, start_min, end_min) VALUES (?,?,?,?)');
      for (const h of entries) {
        const start = toMin(h.start), end = toMin(h.end);
        if (h.weekday < 0 || h.weekday > 6 || !(start < end)) throw new Error('bad_hours');
        ins.run(sid, h.weekday, start, end);
      }
    });
    try { tx(); } catch { return res.status(400).json({ error: 'bad_hours' }); }
    res.json({ ok: true });
  });

  // --- Blocked days (holidays) ---
  r.get('/blocked-days', (req, res) => {
    res.json(db.prepare('SELECT * FROM blocked_days ORDER BY date').all());
  });
  r.post('/blocked-days', (req, res) => {
    const { date, reason } = req.body || {};
    if (!isValidDate(date || '')) return res.status(400).json({ error: 'bad_date' });
    db.prepare('INSERT OR REPLACE INTO blocked_days (date, reason) VALUES (?,?)')
      .run(date, String(reason || '').slice(0, 120));
    res.status(201).json({ ok: true });
  });
  r.delete('/blocked-days/:date', (req, res) => {
    db.prepare('DELETE FROM blocked_days WHERE date=?').run(req.params.date);
    res.json({ ok: true });
  });

  // --- Settings ---
  r.get('/settings', (req, res) => {
    const keys = ['business_name', 'business_phone', 'whatsapp', 'slot_step_min', 'booking_window_days', 'admin_username'];
    const out = {};
    for (const k of keys) out[k] = getSetting(db, k);
    res.json(out);
  });
  r.put('/settings', (req, res) => {
    const allowed = ['business_name', 'business_phone', 'whatsapp', 'slot_step_min', 'booking_window_days'];
    const up = db.prepare('UPDATE settings SET value=? WHERE key=?');
    for (const k of allowed) {
      if (req.body?.[k] !== undefined) up.run(String(req.body[k]).slice(0, 120), k);
    }
    res.json({ ok: true });
  });

  return r;
}

function withTime(b) {
  return { ...b, time: toHHMM(b.start_min), end_time: toHHMM(b.end_min) };
}

function validateService(b) {
  const name = String(b.name || '').trim();
  const duration = Number(b.duration_min);
  const price = Number(b.price);
  if (name.length < 2 || name.length > 80) return { error: 'bad_name' };
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) return { error: 'bad_duration' };
  if (!Number.isFinite(price) || price < 0) return { error: 'bad_price' };
  return { name, duration_min: duration, price, sort: Number(b.sort) || 0 };
}
