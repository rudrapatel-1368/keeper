// The server's copy of the rules, in a named zone, must agree with core.js running on a device in that zone.
//   node --test tests/plugin/rules.test.mjs     (needs nothing running)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as core from '../../public/js/core.js';
import { rules } from '../../supabase/functions/keeper-mcp/core.gen.js';
import { isZone, zonedDate } from '../../supabase/functions/keeper-mcp/zoned-date.js';

const ZONES = ['UTC', 'Asia/Kolkata', 'Europe/London', 'America/Los_Angeles', 'Australia/Lord_Howe', 'America/St_Johns', 'Pacific/Chatham', 'Africa/Cairo', 'America/Santiago', 'Asia/Beirut'];
const MIN = 60_000, DAY = 1440 * MIN;

// ---- the part that runs in a process of its own, with TZ set to the zone
if (process.env.KEEPER_ZONE) {
  const zone = process.env.KEEPER_ZONE, r = rules(zonedDate(zone));
  assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone); // some zones have two names
  const same = (name, ...args) => assert.deepEqual(r[name](...args), core[name](...args), `${zone} ${name} ${JSON.stringify(args).slice(0, 200)}`);
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 17 * MIN) same('dayKey', t);
  let key = '2026-01-01';
  for (let i = 0; i < 730; i++) {
    for (const h of ['00:00', '00:30', '01:00', '01:30', '02:00', '02:30', '03:00', '03:59', '04:00', '09:00', '23:59']) same('timeOn', key, h);
    same('weekKey', key); same('monthKey', key); same('addDays', key, 1); same('addDays', key, -45);
    key = core.addDays(key, 1);
  }
  // Made-up histories, the same every run.
  let seed = 7;
  const rnd = n => (seed = seed * 48271 % 2147483647) % n;
  for (let round = 0; round < 150; round++) {
    const now = Date.UTC(2026, 0, 1) + rnd(700) * DAY + rnd(1440) * MIN;
    const sessions = Array.from({ length: rnd(60) }, (_, i) => {
      const start = now - rnd(100 * 1440) * MIN, minutes = 5 + rnd(120), s = { id: 's' + i, start, minutes, title: '', planId: rnd(4) ? null : 'p' + rnd(6), stoppedAt: null };
      if (rnd(3)) s.ask = true;
      if (rnd(3)) s.counted = true;
      if (!rnd(5)) s.stoppedAt = start + rnd(minutes * 2) * MIN;
      if (!rnd(6)) s.pausedAt = start + rnd(minutes * 2) * MIN;
      if (!rnd(6)) s.pausedMs = rnd(90) * MIN;
      return s;
    });
    const today = core.dayKey(now), byDay = core.minutesByDay(sessions, now), set = rnd(2) ? { minutes: 5 + rnd(175), at: now - rnd(60) * DAY } : null;
    same('minutesByDay', sessions, now); same('ladder', sessions, now, set); same('activeSession', sessions, now);
    same('totals', byDay, today); same('streak', byDay, today); same('bestStreak', byDay); same('sharedDays', byDay, today);
    for (const s of sessions) { same('statusOf', s, now); same('endOf', s, now); }
    const plans = Array.from({ length: rnd(7) }, (_, i) => ({ id: 'p' + i, title: 'x', time: rnd(3) ? `${String(rnd(24)).padStart(2, '0')}:${String(rnd(60)).padStart(2, '0')}` : '', day: rnd(4) ? today : core.addDays(today, 1), done: !rnd(4), made: i }));
    same('sortPlans', plans);
    same('lateStart', { sessions, plans, now, minutes: 15 + rnd(40), settings: { ...core.DEFAULTS, dayStart: ['06:00', '09:00', '11:30'][rnd(3)], dayEnd: ['21:00', '23:00', '00:30', '03:30'][rnd(4)] } });
  }
  process.exit();
}

// ---- the tests
test('the copy in the function is up to date with core.js', () => {
  execFileSync('node', [fileURLToPath(new URL('../../tools/build-core.mjs', import.meta.url)), '--check']);
});
test('every zone agrees with a device in that zone, through every clock change in 2026 and 2027', async t => {
  for (const zone of ZONES) await t.test(zone, () => { execFileSync('node', [fileURLToPath(import.meta.url)], { env: { ...process.env, TZ: zone, KEEPER_ZONE: zone, NODE_TEST_CONTEXT: '' }, stdio: ['ignore', 'pipe', 'pipe'] }); });
});

const day = (zone, utc) => rules(zonedDate(zone)).dayKey(Date.parse(utc));
test('3:59am belongs to the day before, 4:00am to the new one', () => {
  for (const [zone, early, late] of [
    ['Asia/Kolkata', '2026-06-09T22:29:59Z', '2026-06-09T22:30:00Z'],
    ['Europe/London', '2026-06-10T02:59:59Z', '2026-06-10T03:00:00Z'], // summer time
    ['America/Los_Angeles', '2026-06-10T10:59:59Z', '2026-06-10T11:00:00Z'],
  ]) assert.deepEqual([day(zone, early), day(zone, late)], ['2026-06-09', '2026-06-10'], zone);
});
test('London, on the nights the clocks change', () => {
  // Forward at 01:00 on 29 March 2026, so 4am is 03:00 UTC. Back at 02:00 on 25 October, so 4am is 04:00 UTC.
  assert.deepEqual([day('Europe/London', '2026-03-29T02:59:00Z'), day('Europe/London', '2026-03-29T03:00:00Z')], ['2026-03-28', '2026-03-29']);
  assert.deepEqual([day('Europe/London', '2026-10-25T03:59:00Z'), day('Europe/London', '2026-10-25T04:00:00Z')], ['2026-10-24', '2026-10-25']);
});
test('two zones used at once do not affect each other', () => {
  const a = rules(zonedDate('Asia/Kolkata')), b = rules(zonedDate('America/Los_Angeles')), t = Date.parse('2026-06-10T00:00:00Z');
  assert.deepEqual([a.dayKey(t), b.dayKey(t), a.dayKey(t), b.dayKey(t)], ['2026-06-10', '2026-06-09', '2026-06-10', '2026-06-09']);
});
test('zone names are checked', () => {
  for (const ok of ['Europe/London', 'Asia/Calcutta', 'America/Argentina/Buenos_Aires', 'UTC']) assert.ok(isZone(ok), ok);
  for (const bad of ['', 'Mars/Base', '+05:30', 'Europe/London; drop', '../etc', null, undefined, 5, {}]) assert.ok(!isZone(bad), String(bad));
});
