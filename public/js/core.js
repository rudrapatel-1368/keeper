// The tracking rules. No page or storage code in here, so tests/ can check it directly.

export const MIN = 60_000;
export const LADDER = { start: 15, step: 5, every: 3, max: 120 };
export const LENGTH = { min: 5, max: 180 }; // what you can set by hand
export const DEFAULTS = { dayStart: '09:00', dayEnd: '23:00', day: 60, week: 300, month: 1200 };
export const LATE_GRACE = 30; // minutes after dayStart before a day counts as a late start
const ROLL = 4; // a "day" runs 4am to 4am, so writing at half past midnight still belongs to tonight

const pad = n => String(n).padStart(2, '0');
export const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dateOf = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12); };

export function dayKey(ts) {
  const d = new Date(ts);
  if (d.getHours() < ROLL) d.setDate(d.getDate() - 1);
  return keyOf(d);
}
export function addDays(key, n) {
  const d = dateOf(key);
  d.setDate(d.getDate() + n);
  return keyOf(d);
}
export function weekKey(key) { return addDays(key, -((dateOf(key).getDay() + 6) % 7)); } // Monday
export const monthKey = key => key.slice(0, 7);
export const periodKey = (period, key) => period === 'day' ? key : period === 'week' ? weekKey(key) : monthKey(key);

// Timestamp of a clock time ("HH:MM") inside a given 4am-to-4am day.
export function timeOn(key, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = dateOf(h < ROLL ? addDays(key, 1) : key);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

// ---- sessions: { id, start, minutes, title, planId, stoppedAt, pausedAt, pausedMs, ask, counted }
// With `ask`, running out of time isn't enough: it counts once Keeper saw it end on screen, or you say you finished.
// While paused, the end moves back with the clock, so the time left stands still.
const plannedEnd = s => s.start + s.minutes * MIN + (s.pausedMs || 0);
export const endOf = (s, now) => plannedEnd(s) + (s.pausedAt && s.pausedAt < plannedEnd(s) ? Math.max(0, now - s.pausedAt) : 0);
export function statusOf(s, now) {
  if (s.stoppedAt && s.stoppedAt < endOf(s, s.stoppedAt)) return 'stopped';
  if (s.pausedAt && s.pausedAt < plannedEnd(s)) return 'paused';
  return now < plannedEnd(s) ? 'running' : s.ask && !s.counted ? 'waiting' : 'done';
}
export const activeSession = (sessions, now) =>
  sessions.filter(s => ['running', 'paused'].includes(statusOf(s, now))).sort((a, b) => a.start - b.start)[0] || null;

// Replays every session in order, so two devices always agree on the current rung.
// `set` is a length chosen by hand, { minutes, at }: sessions from then on grow from it.
export function ladder(sessions, now, set) {
  let minutes = LADDER.start, count = 0, todo = set;
  for (const s of [...sessions].sort((a, b) => a.start - b.start)) {
    if (todo && s.start >= todo.at) { minutes = todo.minutes; todo = null; }
    const st = statusOf(s, now);
    if (st === 'stopped') count = 0;
    else if (st === 'done' && minutes < LADDER.max && ++count === LADDER.every) {
      count = 0;
      minutes = Math.min(LADDER.max, minutes + LADDER.step);
    }
  }
  if (todo) minutes = todo.minutes;
  return { minutes, count, left: LADDER.every - count, top: minutes >= LADDER.max };
}

export function minutesByDay(sessions, now) {
  const out = new Map();
  for (const s of sessions) if (statusOf(s, now) === 'done') {
    const k = dayKey(s.start);
    out.set(k, (out.get(k) || 0) + s.minutes);
  }
  return out;
}
export function totals(byDay, today) {
  const w = weekKey(today), m = monthKey(today), t = { day: byDay.get(today) || 0, week: 0, month: 0 };
  for (const [k, v] of byDay) {
    if (weekKey(k) === w) t.week += v;
    if (monthKey(k) === m) t.month += v;
  }
  return t;
}
// 0 none, 1 some, then steps at 25%, 50% and 100% of the daily target
export function heatLevel(min, target) {
  if (!min) return 0;
  const r = min / target;
  return r >= 1 ? 4 : r >= .5 ? 3 : r >= .25 ? 2 : 1;
}

// ---- late start: only what can still happen before the day ends
export function lateStart({ sessions, plans, settings, now, minutes }) {
  const today = dayKey(now);
  const first = sessions.filter(s => dayKey(s.start) === today).reduce((a, s) => Math.min(a, s.start), now);
  const late = first > timeOn(today, settings.dayStart) + LATE_GRACE * MIN;
  const active = activeSession(sessions, now);
  const free = active ? endOf(active, now) : now; // nothing else can begin while a session runs
  const end = timeOn(today, settings.dayEnd);
  const remaining = Math.max(0, Math.floor((end - free) / MIN));
  const done = totals(minutesByDay(sessions, now), today).day + (active && dayKey(active.start) === today ? active.minutes : 0);
  const possible = [], gone = [];
  let room = Math.floor(remaining / minutes);
  const open = plans.filter(p => p.day === today && !planDone(p, sessions, now) && p.id !== active?.planId);
  // Fixed times claim their slot first; anything untimed fits in what's left.
  for (const p of sortPlans(open)) {
    const at = p.time ? timeOn(today, p.time) : free;
    if (room > 0 && at >= now - 10 * MIN && at + minutes * MIN <= end) { possible.push(p); room--; }
    else gone.push(p);
  }
  return { late, remaining, done, reachable: Math.min(settings.day, done + remaining), possible, gone };
}
export const planDone = (p, sessions, now) =>
  !!p.done || sessions.some(s => s.planId === p.id && statusOf(s, now) === 'done');
const clockRank = t => { if (!t) return 9999; const [h, m] = t.split(':').map(Number); return (h < ROLL ? h + 24 : h) * 60 + m; };
export const sortPlans = ps => [...ps].sort((a, b) => clockRank(a.time) - clockRank(b.time) || a.made - b.made);

// ---- drifts, counted by hour from 4am
export function driftHours(drifts, since) {
  const hours = Array.from({ length: 24 }, (_, i) => ({ hour: (i + ROLL) % 24, n: 0 }));
  for (const d of drifts) if (d.at >= since) hours[(new Date(d.at).getHours() - ROLL + 24) % 24].n++;
  return hours;
}

export function fmtMin(m) {
  const h = Math.floor(m / 60), r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
}
export function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

// ---- friends. Only these numbers ever leave your account
export const SHARED_DAYS = 91;
export function sharedDays(byDay, today) {
  const first = addDays(today, 1 - SHARED_DAYS), out = {};
  for (const [k, v] of [...byDay].sort()) if (k >= first && k <= today) out[k] = v;
  return out;
}
// Friends' numbers come from their devices, so anything odd is dropped.
export const readDays = days => new Map(Object.entries(days || {}).filter(([k, v]) => /^\d{4}-\d\d-\d\d$/.test(k) && Number.isFinite(v) && v > 0).map(([k, v]) => [k, Math.min(1440, Math.round(v))]));
export function streak(byDay, today) {
  let d = byDay.get(today) ? today : addDays(today, -1), n = 0; // today still counts as open
  while (byDay.get(d)) { n++; d = addDays(d, -1); }
  return n;
}
export function bestStreak(byDay) {
  let best = 0, run = 0, prev = '';
  for (const k of [...byDay.keys()].sort()) { run = prev && addDays(prev, 1) === k ? run + 1 : 1; best = Math.max(best, run); prev = k; }
  return best;
}
// Equal times share a place.
export function rank(people, period, today) {
  const rows = people.map(p => ({ ...p, total: totals(p.byDay, today)[period] })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  rows.forEach((r, i) => r.place = i && rows[i - 1].total === r.total ? rows[i - 1].place : i + 1);
  return rows;
}
