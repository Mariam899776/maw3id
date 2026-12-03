import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableSlots, overlaps, weekdayOf, toMin, toHHMM } from '../server/src/slots.js';

test('overlaps detects intersections only', () => {
  assert.equal(overlaps(60, 90, 80, 100), true);
  assert.equal(overlaps(60, 90, 90, 120), false); // back-to-back is fine
  assert.equal(overlaps(60, 90, 30, 60), false);
  assert.equal(overlaps(60, 90, 60, 90), true);
});

test('weekdayOf: 0 = Sunday', () => {
  // 2026-12-06 is a Sunday
  assert.equal(weekdayOf('2026-12-06'), 0);
  assert.equal(weekdayOf('2026-12-04'), 5); // Friday
});

test('toMin / toHHMM round trip', () => {
  assert.equal(toMin('10:30'), 630);
  assert.equal(toHHMM(630), '10:30');
});

test('availableSlots respects working hours and duration', () => {
  const hours = { start_min: 600, end_min: 660 }; // 10:00-11:00
  assert.deepEqual(availableSlots(hours, [], 30, 30), [600, 630]);
  assert.deepEqual(availableSlots(hours, [], 45, 30), [600]); // 10:30+45 > 11:00
});

test('availableSlots excludes taken bookings', () => {
  const hours = { start_min: 600, end_min: 720 };
  const taken = [{ start_min: 630, end_min: 660 }];
  assert.deepEqual(availableSlots(hours, taken, 30, 30), [600, 660, 690]);
});

test('availableSlots hides past times on the same day', () => {
  const hours = { start_min: 600, end_min: 720 };
  assert.deepEqual(availableSlots(hours, [], 30, 30, 615), [630, 660, 690]);
});

test('day off returns no slots', () => {
  assert.deepEqual(availableSlots(null, [], 30, 30), []);
});
