// Slot generation and overlap logic. Pure functions + thin DB helpers,
// so the core rules are unit-testable without a server.

export const WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export function toMin(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function toHHMM(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

// weekday with 0 = Sunday for a YYYY-MM-DD date string (local time)
export function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).getDay(); // JS: 0 = Sunday, matches our convention
}

export function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Available start times for a staff member on a date.
 * @param hours    {start_min, end_min} | null  (working window, null = day off)
 * @param taken    array of {start_min, end_min} already booked
 * @param duration service duration in minutes
 * @param step     slot granularity in minutes
 * @param nowMin   minutes since midnight "now" (bookings in the past are hidden), or null to ignore
 */
export function availableSlots(hours, taken, duration, step, nowMin = null) {
  if (!hours) return [];
  const slots = [];
  for (let start = hours.start_min; start + duration <= hours.end_min; start += step) {
    const end = start + duration;
    if (nowMin !== null && start <= nowMin) continue;
    if (taken.some((b) => overlaps(start, end, b.start_min, b.end_min))) continue;
    slots.push(start);
  }
  return slots;
}

export function isValidDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(s).getTime());
}

export function todayStr(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function nowMinutes(now = new Date()) {
  return now.getHours() * 60 + now.getMinutes();
}

// "Now" in the business timezone (default Cairo), so day boundaries and
// past-slot checks are correct even when the server runs in UTC.
export function localNow(tz = process.env.BIZ_TZ || 'Africa/Cairo') {
  return new Date(new Date().toLocaleString('en-US', { timeZone: tz }));
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return todayStr(dt);
}
