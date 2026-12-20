// Weekly posting slots, such as Tuesday at 8:30, in your own time zone.

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function validZone(tz) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

/** The year, month, day, hour and minute that a moment shows in a time zone. */
export function partsIn(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute), wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}

/** The moment when a wall-clock time happens in a time zone (the earlier one if the clocks go back). */
export function zonedTime(y, m, d, h, min, tz) {
  let guess = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 3; i++) {
    const p = partsIn(guess, tz);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    guess += Date.UTC(y, m - 1, d, h, min) - shown;
  }
  return guess;
}

/** Slots are { day: 0-6 (Sunday first), time: 'HH:MM' }. */
export function cleanSlots(slots) {
  if (!Array.isArray(slots)) throw new Error('Slots should be a list.');
  const out = [];
  for (const s of slots.slice(0, 21)) {
    const day = Number(s?.day);
    const time = String(s?.time ?? '');
    if (!(Number.isInteger(day) && day >= 0 && day <= 6) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Each slot needs a day and a time like 08:30.');
    if (!out.some((o) => o.day === day && o.time === time)) out.push({ day, time });
  }
  return out.sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
}

/** The upcoming slot times from now, for the next few weeks. */
export function upcomingSlots(slots, tz, now, weeks = 6) {
  const out = [];
  const today = partsIn(now, tz);
  for (let i = 0; i < weeks * 7; i++) {
    const base = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    const wd = base.getUTCDay();
    for (const s of slots.filter((x) => x.day === wd)) {
      const [h, min] = s.time.split(':').map(Number);
      const at = zonedTime(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, min, tz);
      if (at > now + 60e3) out.push(at);
    }
  }
  return out.sort((a, b) => a - b);
}

/** The first slot that no other post is taking. */
export function nextFreeSlot(slots, tz, now, taken = []) {
  const busy = new Set(taken.map((t) => Math.round(t / 60e3)));
  return upcomingSlots(slots, tz, now).find((t) => !busy.has(Math.round(t / 60e3))) ?? null;
}
