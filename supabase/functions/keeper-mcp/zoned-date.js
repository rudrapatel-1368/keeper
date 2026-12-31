// A stand-in for Date that keeps local time in a named time zone instead of the computer's.
// It has only what public/js/core.js uses. Nothing here is shared between zones, so requests can overlap.
const QUARTER = 900_000; // zones only ever change offset on a quarter hour

export function isZone(name) {
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(name)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return true; } catch { return false; }
}

export function zonedDate(timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const known = new Map();
  // How far local time is ahead of UTC at a moment, in ms.
  function offset(ts) {
    const at = Math.floor(ts / QUARTER) * QUARTER;
    let off = known.get(at);
    if (off === undefined) {
      const p = Object.fromEntries(fmt.formatToParts(at).map(x => [x.type, x.value]));
      off = Date.UTC(p.era === 'BC' ? 1 - p.year : +p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
      known.set(at, off);
    }
    return off;
  }
  // Same choices browsers make: the first of two repeated times, and a skipped time moves forward.
  function moment(local) {
    const before = offset(local - 864e5), after = offset(local + 864e5);
    if (offset(local - before) === before) return local - before;
    return offset(local - after) === after ? local - after : local - before;
  }
  return class ZonedDate {
    constructor(...a) {
      if (!a.length) throw new Error('Pass a time to ZonedDate.');
      this.ts = a.length > 1 ? moment(Date.UTC(...a)) : +a[0];
    }
    get local() { return new Date(this.ts + offset(this.ts)); }
    set local(d) { this.ts = moment(d.getTime()); }
    getTime() { return this.ts; }
    valueOf() { return this.ts; }
    getFullYear() { return this.local.getUTCFullYear(); }
    getMonth() { return this.local.getUTCMonth(); }
    getDate() { return this.local.getUTCDate(); }
    getDay() { return this.local.getUTCDay(); }
    getHours() { return this.local.getUTCHours(); }
    getMinutes() { return this.local.getUTCMinutes(); }
    setDate(n) { const d = this.local; d.setUTCDate(n); this.local = d; return this.ts; }
    setHours(...a) { const d = this.local; d.setUTCHours(...a); this.local = d; return this.ts; }
  };
}
