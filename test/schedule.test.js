import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upcomingSlots, nextFreeSlot, cleanSlots, zonedTime } from '../src/schedule.js';

const WED = Date.parse('2027-03-10T12:00:00Z');

test('slots are in your own time zone, through a clock change', () => {
  const t = upcomingSlots([{ day: 2, time: '08:30' }, { day: 4, time: '09:00' }], 'America/New_York', WED, 1).map((x) => new Date(x).toISOString());
  // Thursday is still winter time (UTC-5); New York moves its clocks on 14 March, so the next Tuesday is UTC-4.
  assert.deepEqual(t, ['2027-03-11T14:00:00.000Z', '2027-03-16T12:30:00.000Z']);
  assert.equal(new Date(zonedTime(2027, 7, 1, 9, 0, 'Asia/Kolkata')).toISOString(), '2027-07-01T03:30:00.000Z');
});

test('the next free slot skips ones already taken and ones about to start', () => {
  const slots = [{ day: 3, time: '12:00' }, { day: 4, time: '09:00' }];
  assert.equal(new Date(nextFreeSlot(slots, 'UTC', WED)).toISOString(), '2027-03-11T09:00:00.000Z');
  assert.equal(new Date(nextFreeSlot(slots, 'UTC', WED, [Date.parse('2027-03-11T09:00:00Z')])).toISOString(), '2027-03-17T12:00:00.000Z');
  assert.equal(nextFreeSlot([], 'UTC', WED), null);
});

test('slots are checked', () => {
  assert.deepEqual(cleanSlots([{ day: 4, time: '09:00' }, { day: 2, time: '08:30' }, { day: 2, time: '08:30' }]), [{ day: 2, time: '08:30' }, { day: 4, time: '09:00' }]);
  assert.throws(() => cleanSlots([{ day: 7, time: '09:00' }]), /day and a time/);
  assert.throws(() => cleanSlots([{ day: 1, time: '9am' }]), /day and a time/);
});
