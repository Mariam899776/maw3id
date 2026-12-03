import { Router } from 'express';
import crypto from 'node:crypto';
import { getSetting } from './db.js';
import { availableSlots, weekdayOf, isValidDate, todayStr, nowMinutes, toHHMM } from './slots.js';
import { rateLimit } from './auth.js';

const ACTIVE_STATUSES = ['pending', 'confirmed'];

export function publicRoutes(db) {
  const r = Router();
  const bookingLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 20 });

  r.get('/business', (req, res) => {
    res.json({
      name: getSetting(db, 'business_name'),
      phone: getSetting(db, 'business_phone'),
      whatsapp: getSetting(db, 'whatsapp'),
      booking_window_days: Number(getSetting(db, 'booking_window_days', '14')),
    });
  });

  r.get('/services', (req, res) => {
    res.json(db.prepare('SELECT id, name, duration_min, price FROM services WHERE active=1 ORDER BY sort, id').all());
  });

  r.get('/staff', (req, res) => {
    res.json(db.prepare('SELECT id, name, title FROM staff WHERE active=1 ORDER BY id').all());
  });

  r.get('/slots', (req, res) => {
    const { staff_id, service_id, date } = req.query;
    if (!isValidDate(date || '')) return res.status(400).json({ error: 'bad_date' });
    const service = db.prepare('SELECT * FROM services WHERE id=? AND active=1').get(Number(service_id));
    const staff = db.prepare('SELECT * FROM staff WHERE id=? AND active=1').get(Number(staff_id));
    if (!service || !staff) return res.status(404).json({ error: 'not_found' });
    if (db.prepare('SELECT 1 FROM blocked_days WHERE date=?').get(date)) return res.json({ date, slots: [], blocked: true });

    const windowDays = Number(getSetting(db, 'booking_window_days', '14'));
    const today = todayStr();
    if (date < today || date > addDaysSafe(today, windowDays)) return res.status(400).json({ error: 'out_of_window' });

    res.json({ date, slots: slotsFor(db, staff.id, service, date, false).map(toHHMM) });
  });

  r.post('/bookings', bookingLimiter, (req, res) => {
    const { service_id, staff_id, date, time, name, phone, notes } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanPhone = String(phone || '').replace(/[\s-]/g, '');
    if (cleanName.length < 2 || cleanName.length > 80) return res.status(400).json({ error: 'bad_name' });
    if (!/^\+?\d{8,15}$/.test(cleanPhone)) return res.status(400).json({ error: 'bad_phone' });
    if (!isValidDate(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) return res.status(400).json({ error: 'bad_datetime' });

    const service = db.prepare('SELECT * FROM services WHERE id=? AND active=1').get(Number(service_id));
    const staff = db.prepare('SELECT * FROM staff WHERE id=? AND active=1').get(Number(staff_id));
    if (!service || !staff) return res.status(404).json({ error: 'not_found' });

    const [h, m] = time.split(':').map(Number);
    const startMin = h * 60 + m;
    const endMin = startMin + service.duration_min;

    // Transaction: re-check the slot inside the same transaction so two
    // concurrent requests can never take the same seat (double-booking safe).
    const create = db.transaction(() => {
      if (db.prepare('SELECT 1 FROM blocked_days WHERE date=?').get(date)) throw httpError(409, 'day_blocked');
      const free = slotsFor(db, staff.id, service, date, true).includes(startMin);
      if (!free) throw httpError(409, 'slot_taken');
      const code = 'MW-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const info = db.prepare(
        `INSERT INTO bookings (code, service_id, staff_id, date, start_min, end_min, customer_name, customer_phone, notes)
         VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(code, service.id, staff.id, date, startMin, endMin, cleanName, cleanPhone, String(notes || '').slice(0, 500));
      return { id: info.lastInsertRowid, code };
    });

    try {
      const { code } = create();
      res.status(201).json({ code, date, time, service: service.name, staff: staff.name, price: service.price });
    } catch (e) {
      if (e.httpStatus) return res.status(e.httpStatus).json({ error: e.code });
      throw e;
    }
  });

  r.post('/bookings/lookup', (req, res) => {
    const booking = findByCodeAndPhone(db, req.body || {});
    if (!booking) return res.status(404).json({ error: 'not_found' });
    res.json(publicView(db, booking));
  });

  r.post('/bookings/cancel', (req, res) => {
    const booking = findByCodeAndPhone(db, req.body || {});
    if (!booking) return res.status(404).json({ error: 'not_found' });
    if (booking.status === 'cancelled') return res.json({ ok: true, already: true });
    if (booking.date < todayStr()) return res.status(400).json({ error: 'past_booking' });
    db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(booking.id);
    res.json({ ok: true });
  });

  return r;
}

function httpError(status, code) {
  const e = new Error(code);
  e.httpStatus = status;
  e.code = code;
  return e;
}

function addDaysSafe(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return todayStr(d);
}

// Free start times (minutes) for one staff member + service + date.
function slotsFor(db, staffId, service, date, includePastCheck) {
  const hours = db.prepare('SELECT start_min, end_min FROM staff_hours WHERE staff_id=? AND weekday=?')
    .get(staffId, weekdayOf(date));
  const taken = db.prepare(
    `SELECT start_min, end_min FROM bookings
     WHERE staff_id=? AND date=? AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})`
  ).all(staffId, date, ...ACTIVE_STATUSES);
  const step = Number(getSetting(db, 'slot_step_min', '30'));
  const nowMin = date === todayStr() ? nowMinutes() : null;
  return availableSlots(hours || null, taken, service.duration_min, step, nowMin);
}

function findByCodeAndPhone(db, { code, phone }) {
  const cleanPhone = String(phone || '').replace(/[\s-]/g, '');
  return db.prepare('SELECT * FROM bookings WHERE code=? AND customer_phone=?')
    .get(String(code || '').trim().toUpperCase(), cleanPhone);
}

function publicView(db, b) {
  const service = db.prepare('SELECT name, price FROM services WHERE id=?').get(b.service_id);
  const staff = db.prepare('SELECT name FROM staff WHERE id=?').get(b.staff_id);
  return {
    code: b.code, date: b.date, time: toHHMM(b.start_min), status: b.status,
    service: service?.name, price: service?.price, staff: staff?.name,
    customer_name: b.customer_name,
  };
}
