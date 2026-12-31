// The reading, timer, goals, plans, settings and profile tools, checked against the rows they leave behind.
//   node --test tests/plugin/tools.test.mjs     (needs the local stack running)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MIN, finished, http, listTools, put, ready, record, records, rpc } from './lib.mjs';

const DAY = 1440 * MIN;
const CORE = new URL('../../public/js/core.js', import.meta.url).href;

// ---- calling tools. Every success must carry the same result as text and as structured content.
async function call(user, name, args = {}) {
  const r = await rpc(user.app, 'tools/call', { name, arguments: args });
  const m = r.json || JSON.parse(r.text.split('\n').filter(l => l.startsWith('data: ')).at(-1)?.slice(6) || 'null');
  if (!m?.result) return { ok: false, error: m?.error?.message || r.text };
  if (m.result.isError) return { ok: false, error: m.result.content[0].text };
  assert.ok(m.result.structuredContent, `${name}: no structuredContent`);
  assert.deepEqual(JSON.parse(m.result.content[0].text), m.result.structuredContent, `${name}: text and structured content differ`);
  return { ok: true, data: m.result.structuredContent };
}
async function ok(user, name, args) {
  const r = await call(user, name, args);
  assert.ok(r.ok, `${name} ${JSON.stringify(args)} failed: ${r.error}`);
  return r.data;
}
async function no(user, name, args, like) {
  const r = await call(user, name, args);
  assert.ok(!r.ok, `${name} ${JSON.stringify(args)} should have failed, got ${JSON.stringify(r.data)?.slice(0, 300)}`);
  if (like) assert.match(r.error, like, `${name} ${JSON.stringify(args)}`);
  return r.error;
}

// ---- days, worked out here and not with the code under test
function dayIn(zone, ts = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(ts).map(x => [x.type, x.value]));
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day, 12));
  if (+p.hour < 4) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const plus = (key, n) => new Date(Date.parse(key + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
const monday = key => plus(key, -((new Date(key + 'T12:00:00Z').getUTCDay() + 6) % 7));
const ZONE = 'Europe/London';
const today = () => dayIn(ZONE);

const data = async (user, id) => (await record(user, id))?.data;
const snapshot = async user => (await records(user)).map(r => [r.id, r.kind, r.data, r.updated_at, r.deleted]).sort((a, b) => a[0].localeCompare(b[0]));
const session = (user, id, more = {}, at) => put(user, 'session', id, { start: Date.now() - MIN, minutes: 15, title: '', planId: null, stoppedAt: null, ask: true, ...more }, at);
const goal = (user, id, more = {}, at) => put(user, 'goal', id, { text: 'Read', period: 'day', key: today(), done: false, made: 1, ...more }, at);
const plan = (user, id, more = {}, at) => put(user, 'plan', id, { title: 'Essay', time: '', day: today(), done: false, made: 1, ...more }, at);
const uid = () => randomUUID();
const near = (ts, since) => assert.ok(Number.isInteger(ts) && ts >= since - 5000 && ts <= Date.now() + 5000, `timestamp ${ts} not from just now`);
async function isRemoved(user, id, kind) {
  const r = await record(user, id);
  assert.deepEqual([r.kind, r.deleted, r.data], [kind, true, {}]);
}
// The row is untouched: same data, same updated_at, same rev.
async function unchanged(user, id, run) {
  const before = await record(user, id), out = await run();
  assert.deepEqual(await record(user, id), before, `${id} was written again`);
  return out;
}
const NEEDS_ZONE = /time zone/i;

describe('tools', { concurrency: 10 }, () => {
  // ================= 7. the list of tools
  test('every tool has a title, an output schema and honest annotations', async () => {
    const u = await ready('Meta'), tools = await listTools(u.app);
    const mine = ['get_status', 'get_history', 'get_settings', 'get_profile', 'update_settings', 'update_profile', 'start_session', 'pause_session', 'resume_session', 'stop_session',
      'resolve_session', 'remove_session', 'set_session_length', 'list_goals', 'add_goal', 'update_goal', 'remove_goal', 'list_plans', 'add_plan', 'update_plan', 'remove_plan'];
    for (const n of mine) assert.ok(tools.some(t => t.name === n), 'missing ' + n);
    const destructive = ['stop_session', 'resolve_session', 'remove_session', 'remove_goal', 'remove_plan', 'answer_friend_request', 'remove_friend', 'leave_friends'];
    const idempotent = ['pause_session', 'resume_session', 'stop_session', 'resolve_session', 'remove_session', 'set_session_length', 'update_goal', 'remove_goal', 'update_plan', 'remove_plan', 'update_settings', 'update_profile'];
    for (const t of tools) {
      assert.ok(t.title && t.description, t.name);
      assert.equal(t.outputSchema?.type, 'object', t.name + ' outputSchema');
      assert.equal(t.inputSchema?.additionalProperties, false, t.name + ' accepts unknown fields');
      const a = t.annotations, reads = /^(get|list)_/.test(t.name);
      assert.equal(a.readOnlyHint, reads, t.name + ' readOnlyHint');
      assert.equal(a.destructiveHint, destructive.includes(t.name), t.name + ' destructiveHint');
      if (mine.includes(t.name)) {
        assert.equal(a.idempotentHint, reads || idempotent.includes(t.name), t.name + ' idempotentHint');
        assert.equal(a.openWorldHint, false, t.name + ' openWorldHint');
      }
    }
  });

  // ================= 1. success, result and row
  test('reading tools on a new account', async () => {
    const u = await ready('Empty'), before = await snapshot(u);
    const s = await ok(u, 'get_status');
    assert.equal(s.session, null); assert.deepEqual(s.waiting_sessions, []); assert.equal(s.today, today()); assert.equal(s.time_zone, ZONE);
    assert.deepEqual(s.next_session, { minutes: 15, finished_in_a_row: 0, more_to_grow: 3 });
    assert.deepEqual(s.totals.day, { focused_minutes: 0, target_minutes: 60, minutes_to_go: 60, sessions_to_go: 4 });
    assert.deepEqual([s.totals.week.target_minutes, s.totals.month.target_minutes, s.streak_days], [300, 1200, 0]);
    const h = await ok(u, 'get_history');
    assert.deepEqual(h, { from: plus(today(), -13), to: today(), total_focused_minutes: 0, days: [], sessions: [], more_sessions: false });
    assert.deepEqual(await ok(u, 'get_settings'), { day_start: '09:00', day_end: '23:00', daily_target_minutes: 60, weekly_target_minutes: 300, monthly_target_minutes: 1200, time_zone: ZONE, time_zone_saved: true });
    const p = await ok(u, 'get_profile');
    assert.deepEqual(p.icon, { id: 'keeper', name: 'Old keeper' });
    assert.deepEqual(p.icons.map(i => i.id), ['keeper', 'gull', 'crab', 'octopus', 'whale', 'boat']);
    assert.deepEqual([p.total_focused_minutes, p.sessions_finished, p.streak_days, p.best_streak_days, p.session_minutes, p.joined_friends], [0, 0, 0, 0, 15, false]);
    assert.deepEqual(await snapshot(u), before, 'reading wrote something');
  });

  test('get_history: sessions, range and include_sessions', async () => {
    const u = await ready('History');
    const id = await finished(u, 60, 25, { title: 'Maths' });
    const old = await finished(u, 40 * 1440, 30);
    const h = await ok(u, 'get_history'), row = await data(u, id);
    assert.equal(h.total_focused_minutes, 25);
    assert.deepEqual(h.days, [{ day: dayIn(ZONE, row.start), focused_minutes: 25 }]);
    assert.equal(h.sessions.length, 1);
    const s = h.sessions[0];
    assert.deepEqual([s.id, s.title, s.plan_id, s.status, s.minutes, s.seconds_left], [id, 'Maths', null, 'done', 25, 0]);
    assert.equal(Date.parse(s.started_at), Math.floor(row.start / 1000) * 1000);
    assert.equal(Date.parse(s.ends_at), Math.floor((row.start + 25 * MIN) / 1000) * 1000);
    const all = await ok(u, 'get_history', { from: plus(today(), -50) });
    assert.deepEqual(all.sessions.map(x => x.id), [id, old]); assert.equal(all.total_focused_minutes, 55);
    const short = await ok(u, 'get_history', { include_sessions: false });
    assert.ok(!('sessions' in short) && !('more_sessions' in short));
  });

  test('a session without ask still counts', async () => {
    const u = await ready('NoAsk'), id = uid();
    await put(u, 'session', id, { start: Date.now() - 60 * MIN, minutes: 20, title: '', planId: null });
    const s = await ok(u, 'get_status');
    assert.equal(s.totals.day.focused_minutes + (dayIn(ZONE, Date.now() - 60 * MIN) === today() ? 0 : 20), 20);
    assert.deepEqual(s.waiting_sessions, []);
    assert.equal((await ok(u, 'get_profile')).total_focused_minutes, 20);
  });

  test('update_settings writes what the site writes and keeps the zone', async () => {
    const u = await ready('Settings');
    const r = await ok(u, 'update_settings', { day_start: '08:30', day_end: '01:00', daily_target_minutes: 90, weekly_target_minutes: 450, monthly_target_minutes: 1800 });
    assert.deepEqual(await data(u, 'settings'), { zone: ZONE, dayStart: '08:30', dayEnd: '01:00', day: 90, week: 450, month: 1800 });
    assert.equal((await record(u, 'settings')).kind, 'settings');
    assert.deepEqual(r, { day_start: '08:30', day_end: '01:00', daily_target_minutes: 90, weekly_target_minutes: 450, monthly_target_minutes: 1800, time_zone: ZONE, time_zone_saved: true, friends_updated: 'not_joined' });
    const one = await ok(u, 'update_settings', { day_start: '07:00' });
    assert.equal(one.friends_updated, undefined);
    assert.deepEqual(await data(u, 'settings'), { zone: ZONE, dayStart: '07:00', dayEnd: '01:00', day: 90, week: 450, month: 1800 });
    await no(u, 'update_settings', { day_start: '10:00', day_end: '09:00' }, /end after it starts/);
    await no(u, 'update_settings', { day_end: '06:00' }, /end after it starts/);
    assert.equal((await data(u, 'settings')).dayEnd, '01:00');
  });

  test('update_settings with no record yet, zone given in the call', async () => {
    const u = await ready('NewSettings', null);
    const r = await ok(u, 'update_settings', { daily_target_minutes: 30, time_zone: ZONE });
    assert.equal(r.time_zone_saved, false);
    const row = await record(u, 'settings');
    assert.deepEqual([row.kind, row.deleted, row.data], ['settings', false, { day: 30 }]);
  });

  test('update_profile writes me, and friend-profile only for people who joined', async () => {
    const u = await ready('Profile');
    const r = await ok(u, 'update_profile', { name: '  Ada  ' });
    assert.equal(r.name, 'Ada'); assert.equal(r.friends_updated, 'not_joined');
    assert.deepEqual(await data(u, 'me'), { name: 'Ada', avatar: 'keeper' });
    assert.equal((await record(u, 'me')).kind, 'profile');
    assert.equal(await record(u, 'friend-profile'), null);
    const i = await ok(u, 'update_profile', { icon: 'whale' });
    assert.deepEqual(i.icon, { id: 'whale', name: 'Whale' }); assert.equal(i.friends_updated, undefined);
    assert.deepEqual(await data(u, 'me'), { name: 'Ada', avatar: 'whale' });
    await put(u, 'profile', 'friend-profile', { name: 'Ada' });
    const j = await ok(u, 'update_profile', { name: 'Grace' });
    assert.equal(j.friends_updated, 'updated'); assert.equal(j.joined_friends, true);
    assert.deepEqual(await data(u, 'friend-profile'), { name: 'Grace' });
    assert.deepEqual(await data(u, 'me'), { name: 'Grace', avatar: 'whale' });
    assert.equal((await ok(u, 'update_settings', { daily_target_minutes: 45 })).friends_updated, 'updated');
  });

  test('timer: start, pause, resume, stop write the site’s fields', async () => {
    const u = await ready('Timer'), since = Date.now();
    const r = await ok(u, 'start_session', { title: ' Essay ' });
    assert.equal(r.created, true);
    const id = r.session.id;
    let row = await record(u, id);
    near(row.data.start, since);
    assert.deepEqual([row.kind, row.deleted], ['session', false]);
    assert.deepEqual(row.data, { start: row.data.start, minutes: 15, title: 'Essay', planId: null, stoppedAt: null, ask: true });
    assert.deepEqual([r.session.status, r.session.minutes, r.status.session.id], ['running', 15, id]);
    assert.ok(r.session.seconds_left > 890 && r.session.seconds_left <= 900);
    await no(u, 'start_session', {}, /already running/);
    const p = await ok(u, 'pause_session');
    assert.deepEqual([p.changed, p.session.status, p.session.ends_at], [true, 'paused', null]);
    const paused = await data(u, id);
    near(paused.pausedAt, since);
    assert.deepEqual(paused, { ...row.data, pausedAt: paused.pausedAt });
    await no(u, 'start_session', {}, /paused/);
    const q = await ok(u, 'resume_session');
    assert.deepEqual([q.changed, q.session.status], [true, 'running']);
    const resumed = await data(u, id);
    assert.ok(resumed.pausedMs > 0 && resumed.pausedMs < 30_000, 'pausedMs ' + resumed.pausedMs);
    assert.deepEqual(resumed, { ...row.data, pausedAt: null, pausedMs: resumed.pausedMs });
    const s = await ok(u, 'stop_session');
    assert.deepEqual([s.session.status, s.count_reset, s.friends_updated, s.status.session], ['stopped', false, 'not_joined', null]);
    const stopped = await data(u, id);
    near(stopped.stoppedAt, since);
    assert.deepEqual(stopped, { ...resumed, stoppedAt: stopped.stoppedAt });
    await no(u, 'pause_session', { session_id: id }, /stopped early/);
    await no(u, 'resume_session', { session_id: id }, /stopped early/);
    await no(u, 'remove_session', { session_id: id }, /stopped early/);
    await no(u, 'resolve_session', { session_id: id, finished: true }, /stopped early/);
    await no(u, 'resolve_session', { session_id: id, finished: false }, /stopped early/);
    await no(u, 'pause_session', {}, /No session is running/);
  });

  test('start_session from a plan', async () => {
    const u = await ready('FromPlan'), p = uid(), later = uid(), ticked = uid();
    await plan(u, p, { title: 'Chapter 3' }); await plan(u, later, { day: plus(today(), 1) }); await plan(u, ticked, { done: true });
    await no(u, 'start_session', { plan_id: later }, /not today/);
    await no(u, 'start_session', { plan_id: ticked }, /already done/);
    await no(u, 'start_session', { plan_id: p, title: 'x' }, /not both/);
    const id = uid(), r = await ok(u, 'start_session', { plan_id: p, id });
    assert.deepEqual([r.session.id, r.session.title, r.session.plan_id], [id, 'Chapter 3', p]);
    const d = await data(u, id);
    assert.deepEqual(d, { start: d.start, minutes: 15, title: 'Chapter 3', planId: p, stoppedAt: null, ask: true });
  });

  test('a session past its end waits, and counts only once resolved', async () => {
    const u = await ready('Waiting'), yes = uid(), gone = uid(), start = Date.now() - 20 * MIN;
    await session(u, yes, { start }); await session(u, gone, { start: start - 60 * MIN });
    const s = await ok(u, 'get_status');
    assert.equal(s.session, null);
    assert.deepEqual(s.waiting_sessions.map(x => [x.id, x.status]), [[gone, 'waiting'], [yes, 'waiting']]);
    assert.equal(s.totals.month.focused_minutes, 0);
    assert.equal((await ok(u, 'get_history')).total_focused_minutes, 0);
    await no(u, 'pause_session', {}, /resolve_session/);
    await no(u, 'resume_session', {}, /resolve_session/);
    await no(u, 'stop_session', {}, /resolve_session/);
    await no(u, 'stop_session', { session_id: yes }, /can’t be stopped/);
    const before = await data(u, yes);
    const r = await ok(u, 'resolve_session', { session_id: yes, finished: true });
    assert.deepEqual([r.session.status, r.friends_updated], ['done', 'not_joined']);
    assert.deepEqual(await data(u, yes), { ...before, counted: true });
    assert.equal((await ok(u, 'get_profile')).total_focused_minutes, 15);
    await no(u, 'resolve_session', { session_id: yes, finished: false }, /remove_session/);
    const f = await ok(u, 'resolve_session', { session_id: gone, finished: false });
    assert.deepEqual([f.session, f.friends_updated, f.status.waiting_sessions], [null, 'not_joined', []]);
    await isRemoved(u, gone, 'session');
    const rm = await ok(u, 'remove_session', { session_id: yes });
    assert.deepEqual([rm.removed, rm.friends_updated], [true, 'not_joined']);
    await isRemoved(u, yes, 'session');
    assert.equal((await ok(u, 'get_profile')).total_focused_minutes, 0);
  });

  test('remove_session takes a waiting one, not a running or paused one', async () => {
    const u = await ready('Remove'), w = uid(), live = uid();
    await session(u, w, { start: Date.now() - 100 * MIN }); await session(u, live);
    await no(u, 'remove_session', { session_id: live }, /running/);
    await no(u, 'resolve_session', { session_id: live, finished: true }, /still running/);
    await no(u, 'resolve_session', { session_id: live, finished: false }, /still running/);
    await ok(u, 'pause_session');
    await no(u, 'remove_session', { session_id: live }, /paused/);
    await no(u, 'resolve_session', { session_id: live, finished: true }, /paused/);
    assert.equal((await record(u, live)).deleted, false);
    assert.equal((await ok(u, 'remove_session', { session_id: w })).removed, true);
    await isRemoved(u, w, 'session');
  });

  test('three finished grow the length; stopping resets the count, not the length', async () => {
    const u = await ready('Ladder');
    for (const m of [300, 280, 260]) await finished(u, m);
    assert.deepEqual((await ok(u, 'get_status')).next_session, { minutes: 20, finished_in_a_row: 0, more_to_grow: 3 });
    await finished(u, 200, 20); await finished(u, 170, 20);
    assert.deepEqual((await ok(u, 'get_status')).next_session, { minutes: 20, finished_in_a_row: 2, more_to_grow: 1 });
    const r = await ok(u, 'start_session');
    assert.equal((await data(u, r.session.id)).minutes, 20);
    const s = await ok(u, 'stop_session');
    assert.deepEqual(s.status.next_session, { minutes: 20, finished_in_a_row: 0, more_to_grow: 3 });
    assert.equal(await record(u, 'length'), null, 'no length record should be saved unless set by hand');
  });

  test('set_session_length writes { minutes, at }', async () => {
    const u = await ready('Length'), since = Date.now();
    const same = await ok(u, 'set_session_length', { minutes: 15 });
    assert.deepEqual([same.changed, same.friends_updated], [false, undefined]);
    assert.equal(await record(u, 'length'), null);
    const r = await ok(u, 'set_session_length', { minutes: 180 });
    assert.deepEqual([r.changed, r.friends_updated, r.status.next_session.minutes, r.status.next_session.more_to_grow], [true, 'not_joined', 180, null]);
    const row = await record(u, 'length');
    near(row.data.at, since);
    assert.deepEqual([row.kind, row.deleted, row.data], ['length', false, { minutes: 180, at: row.data.at }]);
    await ok(u, 'set_session_length', { minutes: 5 });
    assert.equal((await data(u, 'length')).minutes, 5);
    const s = await ok(u, 'start_session');
    assert.equal((await data(u, s.session.id)).minutes, 5);
    await no(u, 'set_session_length', { minutes: 30 }, /running/);
    await ok(u, 'pause_session');
    await no(u, 'set_session_length', { minutes: 30 }, /paused/);
    assert.equal((await data(u, 'length')).minutes, 5);
  });

  test('goals: add, list, update, remove', async () => {
    const u = await ready('Goals'), since = Date.now(), t = today();
    const keys = { day: t, week: monday(t), month: t.slice(0, 7) }, ids = {};
    for (const period of ['day', 'week', 'month']) {
      const r = await ok(u, 'add_goal', { text: ` ${period}\nitem `, period });
      ids[period] = r.goal.id;
      assert.equal(r.created, true);
      assert.deepEqual(r.goal, { id: r.goal.id, text: `${period} item`, period, key: keys[period], done: false });
      const row = await record(u, r.goal.id);
      near(row.data.made, since);
      assert.deepEqual([row.kind, row.deleted], ['goal', false]);
      assert.deepEqual(row.data, { text: `${period} item`, period, key: keys[period], done: false, made: row.data.made });
    }
    const tm = await ok(u, 'add_goal', { text: 'later', period: 'day', day: 'tomorrow' });
    assert.equal((await data(u, tm.goal.id)).key, plus(t, 1));
    await no(u, 'add_goal', { text: 'x', period: 'week', day: 'today' }, /only for to-dos/);
    const y = uid(), yd = uid();
    await goal(u, y, { key: plus(t, -1), text: 'left over' }); await goal(u, yd, { key: plus(t, -1), done: true });
    const l = await ok(u, 'list_goals');
    assert.deepEqual([l.date, l.today], [t, t]);
    assert.deepEqual(l.day.map(g => g.id), [ids.day]); assert.deepEqual(l.next_day.map(g => g.id), [tm.goal.id]);
    assert.deepEqual(l.week.map(g => g.id), [ids.week]); assert.deepEqual(l.month.map(g => g.id), [ids.month]);
    assert.deepEqual(l.unfinished_day_before.map(g => g.id), [y]);
    const w = await ok(u, 'list_goals', { period: 'week' });
    assert.deepEqual(Object.keys(w).sort(), ['date', 'today', 'week']);
    assert.deepEqual((await ok(u, 'list_goals', { date: plus(t, -1), period: 'day' })).day.map(g => g.id).sort(), [y, yd].sort());

    const made = (await data(u, ids.day)).made;
    const up = await ok(u, 'update_goal', { goal_id: ids.day, text: 'new', done: true });
    assert.deepEqual(up.goal, { id: ids.day, text: 'new', period: 'day', key: t, done: true });
    assert.deepEqual(await data(u, ids.day), { text: 'new', period: 'day', key: t, done: true, made });
    await ok(u, 'update_goal', { goal_id: ids.day, done: false });
    assert.equal((await data(u, ids.day)).done, false);
    await ok(u, 'update_goal', { goal_id: y, day: 'today' });
    assert.equal((await data(u, y)).key, t);
    await ok(u, 'update_goal', { goal_id: ids.week, done: true });
    assert.equal((await data(u, ids.week)).done, true);
    await no(u, 'update_goal', { goal_id: ids.week, day: 'today' }, /Only a to-do/);
    await no(u, 'update_goal', { goal_id: tm.goal.id, done: true }, /later day/);
    await no(u, 'update_goal', { goal_id: ids.day, day: 'tomorrow', done: true }, /later day/);
    assert.deepEqual(await data(u, ids.day), { text: 'new', period: 'day', key: t, done: false, made });
    assert.deepEqual(await ok(u, 'remove_goal', { goal_id: ids.day }), { removed: true });
    await isRemoved(u, ids.day, 'goal');
    await no(u, 'update_goal', { goal_id: ids.day, text: 'back' }, /no to-do or goal/);
    await isRemoved(u, ids.day, 'goal');
  });

  test('plans: add, list, update, remove', async () => {
    const u = await ready('Plans'), since = Date.now(), t = today();
    const a = await ok(u, 'add_plan', { title: ' Essay ' });
    assert.deepEqual(a.plan, { id: a.plan.id, title: 'Essay', day: t, time: null, done: false, done_by_session: false });
    assert.deepEqual([a.created, a.time_has_passed], [true, false]);
    let row = await record(u, a.plan.id);
    near(row.data.made, since);
    assert.deepEqual([row.kind, row.deleted], ['plan', false]);
    assert.deepEqual(row.data, { title: 'Essay', time: '', day: t, done: false, made: row.data.made });
    const b = await ok(u, 'add_plan', { title: 'Early', time: '04:00' });
    assert.equal(b.plan.time, '04:00');
    const nowHM = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.now());
    if (nowHM > '04:00') assert.equal(b.time_has_passed, true);
    const c = await ok(u, 'add_plan', { title: 'Night', time: '03:59', day: 'tomorrow' });
    assert.deepEqual([c.plan.day, c.time_has_passed], [plus(t, 1), false]);
    const l = await ok(u, 'list_plans');
    assert.deepEqual(l.plans.map(p => p.id), [b.plan.id, a.plan.id]);
    assert.ok(l.late_start && typeof l.late_start.minutes_left_today === 'number');
    assert.deepEqual([...l.late_start.plan_ids_that_fit, ...l.late_start.plan_ids_that_no_longer_fit].sort(), [a.plan.id, b.plan.id].sort());
    const tl = await ok(u, 'list_plans', { date: plus(t, 1) });
    assert.deepEqual([tl.plans.map(p => p.id), tl.late_start], [[c.plan.id], null]);
    const made = row.data.made;
    const up = await ok(u, 'update_plan', { plan_id: a.plan.id, title: 'Essay 2', time: '22:15', day: 'tomorrow', done: true });
    assert.deepEqual(up.plan, { id: a.plan.id, title: 'Essay 2', day: plus(t, 1), time: '22:15', done: true, done_by_session: false });
    assert.deepEqual(await data(u, a.plan.id), { title: 'Essay 2', time: '22:15', day: plus(t, 1), done: true, made });
    await ok(u, 'update_plan', { plan_id: a.plan.id, time: null, done: false, day: 'today' });
    assert.deepEqual(await data(u, a.plan.id), { title: 'Essay 2', time: '', day: t, done: false, made });
    await finished(u, 30, 15, { planId: a.plan.id });
    const d = (await ok(u, 'list_plans')).plans.find(p => p.id === a.plan.id);
    assert.deepEqual([d.done, d.done_by_session], [true, true]);
    await no(u, 'update_plan', { plan_id: a.plan.id, done: false }, /can’t be unticked/);
    await unchanged(u, a.plan.id, () => ok(u, 'update_plan', { plan_id: a.plan.id, done: true }));
    assert.deepEqual(await ok(u, 'remove_plan', { plan_id: a.plan.id }), { removed: true });
    await isRemoved(u, a.plan.id, 'plan');
    await no(u, 'update_plan', { plan_id: a.plan.id, title: 'back' }, /no planned session/);
    await isRemoved(u, a.plan.id, 'plan');
  });

  // ================= 2. bad input
  // Each case must fail, and afterwards the account's records must be exactly what they were.
  async function refused(u, cases) {
    const before = await snapshot(u), wrong = [];
    for (const [name, args] of cases) {
      const r = await call(u, name, args);
      if (r.ok) wrong.push(`${name} accepted ${JSON.stringify(args)}`);
      else if (/Something went wrong/.test(r.error)) wrong.push(`${name} ${JSON.stringify(args)} crashed: ${r.error}`);
    }
    assert.deepEqual(wrong, []);
    assert.deepEqual(await snapshot(u), before, 'a refused call wrote something');
  }
  test('bad input: reading tools, settings and profile', async () => {
    const u = await ready('BadRead'), t = today();
    await refused(u, [
      ...['get_status', 'get_history', 'get_settings', 'get_profile'].flatMap(n => [[n, { extra: 1 }], [n, { time_zone: 5 }], [n, { time_zone: '' }], [n, { time_zone: 'Mars/Base' }], [n, { time_zone: 'x'.repeat(65) }]]),
      ['get_history', { from: 5 }], ['get_history', { from: '' }], ['get_history', { from: '2026-13-01' }], ['get_history', { to: '2026-02-30' }], ['get_history', { from: '1/2/2026' }],
      ['get_history', { include_sessions: 'yes' }], ['get_history', { from: plus(t, 1) }], ['get_history', { from: plus(t, -366), to: t }],
      ['update_settings', {}], ['update_settings', { extra: 1 }], ['update_settings', { day: 90 }], ['update_settings', { daily_target_minutes: 90, extra: 1 }], ['update_settings', { zone: 'Asia/Kolkata' }],
      ...['', '9:00', '24:00', '12:60', 900, null].flatMap(v => [['update_settings', { day_start: v }], ['update_settings', { day_end: v }]]),
      ...[4, 1201, 10.5, '60', null].map(v => ['update_settings', { daily_target_minutes: v }]),
      ...[0, 29, 45, 8430, '60'].map(v => ['update_settings', { weekly_target_minutes: v }]),
      ...[0, 29, 45, 36030, '60'].map(v => ['update_settings', { monthly_target_minutes: v }]),
      ['update_profile', {}], ['update_profile', { name: '' }], ['update_profile', { name: '   ' }], ['update_profile', { name: '\n\t' }], ['update_profile', { name: 'x'.repeat(25) }],
      ['update_profile', { name: 5 }], ['update_profile', { name: null }], ['update_profile', { icon: 'shark' }], ['update_profile', { icon: '' }], ['update_profile', { avatar: 'crab' }], ['update_profile', { name: 'ok', extra: 1 }],
    ]);
  });
  test('exactly at the limit is accepted', async () => {
    const u = await ready('Limits'), t = today();
    await ok(u, 'get_history', { from: plus(t, -365), to: t });
    await ok(u, 'update_settings', { day_start: '04:00', day_end: '03:59', daily_target_minutes: 5, weekly_target_minutes: 30, monthly_target_minutes: 30 });
    await ok(u, 'update_settings', { daily_target_minutes: 1200, weekly_target_minutes: 8400, monthly_target_minutes: 36000 });
    assert.deepEqual(await data(u, 'settings'), { zone: ZONE, dayStart: '04:00', dayEnd: '03:59', day: 1200, week: 8400, month: 36000 });
    await ok(u, 'update_profile', { name: 'n'.repeat(24) });
    assert.equal((await data(u, 'me')).name, 'n'.repeat(24));
    const g = await ok(u, 'add_goal', { text: 'g'.repeat(140), period: 'week', id: 'a'.repeat(64) });
    assert.equal((await data(u, g.goal.id)).text.length, 140);
    await ok(u, 'update_goal', { goal_id: g.goal.id, text: 'h'.repeat(140) });
    const p = await ok(u, 'add_plan', { title: 'p'.repeat(120), id: 'eightchr', time: '23:59' });
    await ok(u, 'update_plan', { plan_id: p.plan.id, title: 'q'.repeat(120) });
    const s = await ok(u, 'start_session', { title: 's'.repeat(120) });
    assert.equal((await data(u, s.session.id)).title, 's'.repeat(120));
  });
  test('bad input: timer tools', async () => {
    const u = await ready('BadTimer'), g = uid(), p = uid(), done = uid();
    await goal(u, g); await plan(u, p); await session(u, done, { start: Date.now() - 100 * MIN, counted: true });
    await put(u, 'profile', 'me', { name: 'a', avatar: 'crab' }); await put(u, 'length', 'length', { minutes: 15, at: 1 });
    const badIds = [5, '', 'a b', '../x', 'x'.repeat(65), 'no-such-session', g, p, 'settings', 'length', 'me', 'friend-profile'];
    await refused(u, [
      ['start_session', { title: '' }], ['start_session', { title: '   ' }], ['start_session', { title: 'x'.repeat(121) }], ['start_session', { title: 5 }], ['start_session', { extra: 1 }], ['start_session', { minutes: 25 }],
      ...['short77', 'x'.repeat(65), 'has space', 12345678, 'settings', 'friend-profile', 'length', 'me', g].map(id => ['start_session', { id }]),
      ...['no-such-plan', g, done, 'settings', 'me', '', 5].map(plan_id => ['start_session', { plan_id }]),
      ...['pause_session', 'resume_session', 'stop_session', 'remove_session'].flatMap(n => [...badIds.map(session_id => [n, { session_id }]), [n, { session_id: done, extra: 1 }]]),
      ['remove_session', {}], ['resolve_session', {}], ['resolve_session', { session_id: done }], ['resolve_session', { finished: true }],
      ['resolve_session', { session_id: done, finished: 'yes' }], ['resolve_session', { session_id: done, finished: true, extra: 1 }],
      ...badIds.flatMap(session_id => [['resolve_session', { session_id, finished: true }], ['resolve_session', { session_id, finished: false }]]),
      ['set_session_length', {}], ...[4, 181, 10.5, '25', null, 0, -5].map(minutes => ['set_session_length', { minutes }]), ['set_session_length', { minutes: 25, extra: 1 }],
    ]);
  });
  test('bad input: goals and plans', async () => {
    const u = await ready('BadLists'), g = uid(), p = uid(), s = uid();
    await goal(u, g); await plan(u, p); await session(u, s, { start: Date.now() - 100 * MIN, counted: true });
    await put(u, 'profile', 'me', { name: 'a', avatar: 'crab' }); await put(u, 'length', 'length', { minutes: 15, at: 1 });
    const badIds = [5, '', 'a b', 'x'.repeat(65), 'no-such-thing', s, 'settings', 'length', 'me', 'friend-profile'];
    const newIds = ['short77', 'x'.repeat(65), 'has space', 'settings', 'friend-profile', 'length', 'me', s];
    await refused(u, [
      ['list_goals', { period: 'year' }], ['list_goals', { date: 'today' }], ['list_goals', { date: '2026-02-30' }], ['list_goals', { extra: 1 }],
      ['add_goal', {}], ['add_goal', { text: 'x' }], ['add_goal', { period: 'day' }], ['add_goal', { text: '', period: 'day' }], ['add_goal', { text: '  ', period: 'day' }],
      ['add_goal', { text: 'x'.repeat(141), period: 'day' }], ['add_goal', { text: 5, period: 'day' }], ['add_goal', { text: 'x', period: 'year' }], ['add_goal', { text: 'x', period: 'day', day: 'yesterday' }], ['add_goal', { text: 'x', period: 'day', done: true }],
      ...newIds.map(id => ['add_goal', { text: 'x', period: 'day', id }]), ['add_goal', { text: 'x', period: 'day', id: p }],
      ['update_goal', { goal_id: g }], ['update_goal', { text: 'x' }], ['update_goal', { goal_id: g, text: '' }], ['update_goal', { goal_id: g, text: 'x'.repeat(141) }], ['update_goal', { goal_id: g, done: 'true' }],
      ['update_goal', { goal_id: g, day: 'yesterday' }], ['update_goal', { goal_id: g, period: 'week' }],
      ...[...badIds, p].flatMap(goal_id => [['update_goal', { goal_id, text: 'x' }], ['remove_goal', { goal_id }]]), ['remove_goal', {}], ['remove_goal', { goal_id: g, extra: 1 }],
      ['list_plans', { date: 'tomorrow' }], ['list_plans', { extra: 1 }],
      ['add_plan', {}], ['add_plan', { title: '' }], ['add_plan', { title: 'x'.repeat(121) }], ['add_plan', { title: 5 }], ['add_plan', { title: 'x', day: '2026-01-01' }], ['add_plan', { title: 'x', extra: 1 }],
      ...['', '9:30', '24:00', '12:60', 930, null].map(time => ['add_plan', { title: 'x', time }]),
      ...newIds.map(id => ['add_plan', { title: 'x', id }]), ['add_plan', { title: 'x', id: g }],
      ['update_plan', { plan_id: p }], ['update_plan', { title: 'x' }], ['update_plan', { plan_id: p, title: '' }], ['update_plan', { plan_id: p, title: 'x'.repeat(121) }],
      ['update_plan', { plan_id: p, time: '25:00' }], ['update_plan', { plan_id: p, time: '' }], ['update_plan', { plan_id: p, day: 'yesterday' }], ['update_plan', { plan_id: p, done: 1 }], ['update_plan', { plan_id: p, extra: 1 }],
      ...[...badIds, g].flatMap(plan_id => [['update_plan', { plan_id, title: 'x' }], ['remove_plan', { plan_id }]]), ['remove_plan', {}], ['remove_plan', { plan_id: p, extra: 1 }],
    ]);
  });

  // ================= 3. repeating
  test('the same id twice adds one record', async () => {
    const u = await ready('SameId');
    for (const [name, args, key, kind] of [['add_goal', { text: 'one', period: 'day' }, 'goal', 'goal'], ['add_plan', { title: 'one' }, 'plan', 'plan'], ['start_session', { title: 'one' }, 'session', 'session']]) {
      const id = uid(), a = await ok(u, name, { ...args, id });
      const b = await unchanged(u, id, () => ok(u, name, { ...args, id }));
      assert.deepEqual([a.created, b.created, b[key].id], [true, false, id], name);
      assert.equal((await records(u, `&kind=eq.${kind}`)).length, 1, name);
    }
    const sid = (await records(u, '&kind=eq.session'))[0].id;
    await ok(u, 'stop_session');
    assert.equal((await ok(u, 'start_session', { id: sid })).created, false);
    assert.equal((await records(u, '&kind=eq.session')).length, 1);
    // An id whose record was removed is not brought back.
    const gid = (await records(u, '&kind=eq.goal'))[0].id;
    await ok(u, 'remove_goal', { goal_id: gid });
    await no(u, 'add_goal', { text: 'again', period: 'day', id: gid }, /removed/);
    await isRemoved(u, gid, 'goal');
  });
  test('the same add in parallel adds one record', async () => {
    const u = await ready('Parallel');
    for (const [name, args, kind] of [['add_goal', { text: 'one', period: 'day' }, 'goal'], ['add_plan', { title: 'one' }, 'plan']]) {
      const id = uid(), all = await Promise.all([1, 2, 3, 4].map(() => ok(u, name, { ...args, id })));
      assert.equal(all.filter(r => r.created).length, 1, name);
      assert.equal((await records(u, `&kind=eq.${kind}`)).length, 1, name);
    }
  });
  test('two starts at once never leave two sessions running', async () => {
    const u = await ready('TwoStarts');
    const all = await Promise.all([call(u, 'start_session', { title: 'a' }), call(u, 'start_session', { title: 'b' })]);
    const live = (await records(u, '&kind=eq.session')).filter(r => !r.deleted);
    assert.ok(live.length <= 1, `${live.length} sessions running`);
    assert.equal(all.filter(r => r.ok).length, live.length, 'a start reported success without leaving a session, or the reverse: ' + JSON.stringify(all.map(r => r.error || 'ok')));
  });
  test('repeating a timer tool changes nothing', async () => {
    const u = await ready('Repeat'), id = uid(), w = uid(), x = uid();
    await session(u, id);
    await ok(u, 'pause_session');
    const p = await unchanged(u, id, () => ok(u, 'pause_session', { session_id: id }));
    assert.equal(p.changed, false);
    await ok(u, 'resume_session');
    assert.equal((await unchanged(u, id, () => ok(u, 'resume_session'))).changed, false);
    await ok(u, 'stop_session');
    const s = await unchanged(u, id, () => ok(u, 'stop_session', { session_id: id }));
    assert.deepEqual([s.count_reset, s.already_stopped, s.friends_updated], [false, true, undefined]);
    await session(u, w, { start: Date.now() - 100 * MIN }); await session(u, x, { start: Date.now() - 200 * MIN });
    await ok(u, 'resolve_session', { session_id: w, finished: true });
    const r = await unchanged(u, w, () => ok(u, 'resolve_session', { session_id: w, finished: true }));
    assert.equal(r.friends_updated, undefined);
    await ok(u, 'resolve_session', { session_id: x, finished: false });
    const f = await unchanged(u, x, () => ok(u, 'resolve_session', { session_id: x, finished: false }));
    assert.deepEqual([f.session, f.friends_updated], [null, undefined]);
    assert.equal((await unchanged(u, x, () => ok(u, 'remove_session', { session_id: x }))).removed, false);
    await ok(u, 'remove_session', { session_id: w });
    assert.equal((await unchanged(u, w, () => ok(u, 'remove_session', { session_id: w }))).removed, false);
    await ok(u, 'set_session_length', { minutes: 25 });
    assert.equal((await unchanged(u, 'length', () => ok(u, 'set_session_length', { minutes: 25 }))).changed, false);
  });
  test('repeating a goal or plan tool changes nothing', async () => {
    const u = await ready('RepeatLists'), g = uid(), p = uid();
    await goal(u, g); await plan(u, p);
    const gu = { goal_id: g, text: 'new', done: true, day: 'today' }, pu = { plan_id: p, title: 'new', time: '10:00', day: 'today', done: true };
    await ok(u, 'update_goal', gu); await unchanged(u, g, () => ok(u, 'update_goal', gu));
    await ok(u, 'update_plan', pu); await unchanged(u, p, () => ok(u, 'update_plan', pu));
    await ok(u, 'remove_goal', { goal_id: g }); assert.equal((await unchanged(u, g, () => ok(u, 'remove_goal', { goal_id: g }))).removed, false);
    await ok(u, 'remove_plan', { plan_id: p }); assert.equal((await unchanged(u, p, () => ok(u, 'remove_plan', { plan_id: p }))).removed, false);
  });
  test('repeating update_settings changes nothing', async () => {
    const u = await ready('RepeatSet'), args = { day_start: '08:00', daily_target_minutes: 90 };
    await ok(u, 'update_settings', args);
    await unchanged(u, 'settings', () => ok(u, 'update_settings', args));
  });
  test('repeating update_profile changes nothing', async () => {
    const u = await ready('RepeatProf'), args = { name: 'Ada', icon: 'gull' };
    await ok(u, 'update_profile', args);
    await unchanged(u, 'me', () => ok(u, 'update_profile', args));
  });

  // ================= 4. conflicting edits
  test('4a: parallel changes to one goal and one plan all land', async () => {
    const u = await ready('ParGoal');
    for (let round = 0; round < 3; round++) {
      const g = uid(), p = uid();
      await goal(u, g, { key: plus(today(), -1) }); await plan(u, p);
      await Promise.all([{ text: 'new' }, { done: true }, { day: 'today' }].map(x => ok(u, 'update_goal', { goal_id: g, ...x })));
      assert.deepEqual(await data(u, g), { text: 'new', period: 'day', key: today(), done: true, made: 1 });
      await Promise.all([{ title: 'new' }, { time: '10:00' }, { day: 'tomorrow' }, { done: true }].map(x => ok(u, 'update_plan', { plan_id: p, ...x })));
      assert.deepEqual(await data(u, p), { title: 'new', time: '10:00', day: plus(today(), 1), done: true, made: 1 });
    }
  });
  test('4a: parallel changes to settings and profile all land', async () => {
    const u = await ready('ParSet');
    await Promise.all([{ day_start: '07:00' }, { day_end: '22:00' }, { daily_target_minutes: 90 }, { weekly_target_minutes: 600 }, { monthly_target_minutes: 2400 }].map(x => ok(u, 'update_settings', x)));
    assert.deepEqual(await data(u, 'settings'), { zone: ZONE, dayStart: '07:00', dayEnd: '22:00', day: 90, week: 600, month: 2400 });
    // Neither record exists yet, then both do.
    for (const [name, icon] of [['Ada', 'crab'], ['Grace', 'boat']]) {
      await Promise.all([ok(u, 'update_profile', { name }), ok(u, 'update_profile', { icon })]);
      assert.deepEqual(await data(u, 'me'), { name, avatar: icon });
    }
  });
  test('a done item can’t be moved to tomorrow', async () => {
    const u = await ready('Done'), plan = uid(), goal = uid();
    await ok(u, 'add_plan', { title: 'A', id: plan }); await session(u, uid(), { start: Date.now() - 60 * MIN, planId: plan, counted: true });
    await no(u, 'update_plan', { plan_id: plan, day: 'tomorrow' }, /already completed/);
    await ok(u, 'add_goal', { text: 'B', period: 'day', id: goal }); await ok(u, 'update_goal', { goal_id: goal, done: true });
    await no(u, 'update_goal', { goal_id: goal, day: 'tomorrow' }, /later day/);
    await ok(u, 'update_goal', { goal_id: goal, day: 'tomorrow', done: false });
  });
  test('bad input gets a plain message', async () => {
    const u = await ready('Plain');
    await no(u, 'set_session_length', { minutes: 7.5 }, /whole number/);
    await no(u, 'set_session_length', { minutes: 4 }, /Use 5 or more/);
    await no(u, 'set_session_length', { minutes: 'ten' }, /Send a number/);
    await no(u, 'add_goal', { period: 'day' }, /needed/);
    await no(u, 'add_goal', { text: 'x', period: 'year' }, /Use one of: day, week, month/);
    await no(u, 'list_goals', { date: '2026-02-30' }, /YYYY-MM-DD/);
    await no(u, 'remove_friend', { person_id: 'x' }, /list_friend_requests/);
    await no(u, 'get_status', { colour: 1 }, /no input called colour/);
  });
  test('4a: parallel timer calls are applied once', async () => {
    const u = await ready('ParTimer'), id = uid(), w = uid(), start = Date.now() - 5 * MIN;
    await session(u, uid(), { start: Date.now() - 60 * MIN, counted: true });
    await session(u, id, { start, pausedAt: Date.now() - MIN });
    const r = await Promise.all([1, 2, 3].map(() => ok(u, 'resume_session', { session_id: id })));
    assert.equal(r.filter(x => x.changed).length, 1);
    const d = await data(u, id);
    assert.ok(d.pausedMs >= MIN && d.pausedMs < 2 * MIN, 'paused time counted ' + d.pausedMs);
    const s = await Promise.all([1, 2, 3].map(() => ok(u, 'stop_session', { session_id: id })));
    assert.equal(s.filter(x => x.count_reset).length, 1); // one had finished before
    await session(u, w, { start: Date.now() - 100 * MIN });
    await Promise.all([1, 2, 3].map(() => ok(u, 'resolve_session', { session_id: w, finished: true })));
    const rm = await Promise.all([1, 2, 3].map(() => ok(u, 'remove_session', { session_id: w })));
    assert.equal(rm.filter(x => x.removed).length, 1);
  });

  test('4b + 4c: a record from a fast clock can be changed, and a stale write doesn’t undo it', async () => {
    const u = await ready('Future'), future = Date.now() + 30 * DAY;
    const g = uid(), g2 = uid(), p = uid(), p2 = uid(), live = uid(), w = uid(), x = uid(), d = uid();
    await goal(u, g, {}, future); await goal(u, g2, {}, future); await plan(u, p, {}, future); await plan(u, p2, {}, future);
    await session(u, live, {}, future);
    await session(u, w, { start: Date.now() - 100 * MIN }, future); await session(u, x, { start: Date.now() - 200 * MIN }, future);
    await session(u, d, { start: Date.now() - 300 * MIN, counted: true }, future);
    await put(u, 'settings', 'settings', { zone: ZONE }, future);
    await put(u, 'profile', 'me', { name: 'Old', avatar: 'keeper' }, future);
    await put(u, 'profile', 'friend-profile', { name: 'Old' }, future);
    // The tool must change the row, move updated_at forward, and then survive the device's earlier copy.
    async function changes(id, name, args, check) {
      const before = await record(u, id), out = await ok(u, name, args), after = await record(u, id);
      assert.ok(after.updated_at >= before.updated_at + 1, `${name}: updated_at ${before.updated_at} -> ${after.updated_at}`);
      check(after);
      await put(u, before.kind, id, before.data, before.updated_at, before.deleted);
      assert.deepEqual(await record(u, id), after, `${name}: a stale write undid the change`);
      return out;
    }
    const has = want => row => { for (const k in want) assert.deepEqual(row.data[k], want[k], k); };
    const gone = row => assert.deepEqual([row.deleted, row.data], [true, {}]);
    await changes(g, 'update_goal', { goal_id: g, text: 'new' }, has({ text: 'new' }));
    await changes(g2, 'remove_goal', { goal_id: g2 }, gone);
    await changes(p, 'update_plan', { plan_id: p, title: 'new' }, has({ title: 'new' }));
    await changes(p2, 'remove_plan', { plan_id: p2 }, gone);
    await changes(live, 'pause_session', {}, r => assert.ok(r.data.pausedAt));
    await changes(live, 'resume_session', {}, has({ pausedAt: null }));
    await changes(live, 'stop_session', {}, r => assert.ok(r.data.stoppedAt));
    await changes(w, 'resolve_session', { session_id: w, finished: true }, has({ counted: true }));
    await changes(x, 'resolve_session', { session_id: x, finished: false }, gone);
    await changes(d, 'remove_session', { session_id: d }, gone);
    await changes('settings', 'update_settings', { daily_target_minutes: 90 }, has({ day: 90, zone: ZONE }));
    await changes('me', 'update_profile', { icon: 'crab' }, has({ avatar: 'crab' }));
    await changes('me', 'update_profile', { name: 'New' }, has({ name: 'New' }));
    assert.equal((await data(u, 'friend-profile')).name, 'New');
    await put(u, 'length', 'length', { minutes: 30, at: 1 }, future);
    await changes('length', 'set_session_length', { minutes: 50 }, has({ minutes: 50 }));
  });
  test('4b: adding over a fixed record removed by a fast clock still lands', async () => {
    const u = await ready('Revive'), future = Date.now() + 30 * DAY;
    await put(u, 'length', 'length', {}, future, true); await put(u, 'profile', 'me', {}, future, true);
    await ok(u, 'set_session_length', { minutes: 40 });
    await ok(u, 'update_profile', { icon: 'whale' });
    for (const id of ['length', 'me']) assert.ok((await record(u, id)).updated_at >= future + 1);
    assert.equal((await record(u, 'length')).deleted, false);
    assert.equal((await data(u, 'length')).minutes, 40);
    assert.equal((await data(u, 'me')).avatar, 'whale');
  });
  test('4d: a record removed by another device isn’t brought back', async () => {
    const u = await ready('Deleted'), g = uid(), p = uid(), s = uid(), w = uid();
    await goal(u, g); await plan(u, p); await session(u, s); await session(u, w, { start: Date.now() - 100 * MIN });
    await ok(u, 'list_goals');
    for (const [kind, id] of [['goal', g], ['plan', p], ['session', s], ['session', w]]) await put(u, kind, id, {}, Date.now(), true);
    const before = await snapshot(u);
    await no(u, 'update_goal', { goal_id: g, text: 'x' });
    await no(u, 'update_plan', { plan_id: p, title: 'x' });
    await no(u, 'pause_session', { session_id: s }); await no(u, 'resume_session', { session_id: s }); await no(u, 'stop_session', { session_id: s });
    await no(u, 'resolve_session', { session_id: w, finished: true });
    assert.equal((await ok(u, 'remove_goal', { goal_id: g })).removed, false);
    assert.equal((await ok(u, 'remove_plan', { plan_id: p })).removed, false);
    assert.equal((await ok(u, 'remove_session', { session_id: w })).removed, false);
    assert.deepEqual(await snapshot(u), before);
  });
  test('4d: removing while updates run leaves it removed', async () => {
    const u = await ready('DelRace');
    for (let i = 0; i < 4; i++) {
      const g = uid();
      await goal(u, g);
      const [a, b, c] = await Promise.all([call(u, 'update_goal', { goal_id: g, text: 'x' }), call(u, 'remove_goal', { goal_id: g }), call(u, 'update_goal', { goal_id: g, done: true })]);
      assert.ok(b.ok, b.error);
      for (const r of [a, c]) if (!r.ok) assert.match(r.error, /no to-do or goal|nothing with that id/);
      await isRemoved(u, g, 'goal');
    }
  });

  // ================= 5. traps
  test('no saved zone: every tool that needs one asks, writes nothing, and works with time_zone', async () => {
    const u = await ready('NoZone', null), g = uid(), p = uid(), live = uid(), w = uid(), d = uid();
    await goal(u, g); await plan(u, p); await session(u, live);
    await session(u, w, { start: Date.now() - 100 * MIN }); await session(u, d, { start: Date.now() - 200 * MIN, counted: true });
    const calls = [
      ['get_status', {}], ['get_history', {}], ['get_settings', {}], ['get_profile', {}], ['list_goals', {}], ['list_plans', {}],
      ['pause_session', {}], ['resume_session', {}], ['stop_session', {}], ['resolve_session', { session_id: w, finished: true }], ['remove_session', { session_id: d }],
      ['set_session_length', { minutes: 25 }], ['start_session', {}],
      ['add_goal', { text: 'x', period: 'day' }], ['update_goal', { goal_id: g, text: 'y' }], ['add_plan', { title: 'x' }], ['update_plan', { plan_id: p, title: 'y' }],
      ['update_settings', { daily_target_minutes: 90 }], ['update_profile', { name: 'Zed' }],
    ];
    const before = await snapshot(u);
    for (const [name, args] of calls) await no(u, name, args, /time_zone/);
    assert.deepEqual(await snapshot(u), before);
    for (const [name, args] of calls) await ok(u, name, { ...args, time_zone: ZONE });
    assert.equal((await data(u, 'settings')).zone, undefined, 'a tool saved a zone on its own');
    await ok(u, 'remove_goal', { goal_id: g }); await ok(u, 'remove_plan', { plan_id: p });
  });
  test('an unusable saved zone counts as none', async () => {
    const u = await ready('BadZone', null);
    await put(u, 'settings', 'settings', { zone: 'Mars/Base' });
    await no(u, 'get_status', {}, NEEDS_ZONE);
    await no(u, 'add_goal', { text: 'x', period: 'day' }, NEEDS_ZONE);
    assert.equal((await ok(u, 'get_status', { time_zone: ZONE })).time_zone, ZONE);
  });
  test('time_zone overrides the saved one', async () => {
    const u = await ready('Override', 'Pacific/Kiritimati');
    const there = 'Pacific/Pago_Pago'; // 25 hours behind, so always another date
    const a = await ok(u, 'get_status'), b = await ok(u, 'get_status', { time_zone: there });
    assert.deepEqual([a.time_zone, a.today, b.time_zone, b.today], ['Pacific/Kiritimati', dayIn('Pacific/Kiritimati'), there, dayIn(there)]);
    assert.match(a.now, /\+14:00$/); assert.match(b.now, /-11:00$/);
    const g = await ok(u, 'add_goal', { text: 'x', period: 'day', time_zone: there });
    assert.equal((await data(u, g.goal.id)).key, dayIn(there));
    const p = await ok(u, 'add_plan', { title: 'x', time_zone: there });
    assert.equal((await data(u, p.plan.id)).day, dayIn(there));
    const s = await ok(u, 'get_settings', { time_zone: there });
    assert.deepEqual([s.time_zone, s.time_zone_saved], [there, true]);
    await ok(u, 'update_settings', { daily_target_minutes: 90, time_zone: there });
    assert.equal((await data(u, 'settings')).zone, 'Pacific/Kiritimati');
  });
  test('old promise and drift records never appear', async () => {
    const u = await ready('Old'), pr = 'old-promise-1', dr = 'old-drift-001';
    const old = { start: Date.now() - 60 * MIN, minutes: 77, title: 'SECRETOLD', text: 'SECRETOLD', period: 'day', key: today(), day: today(), time: '', done: false, made: 1, name: 'SECRETOLD' };
    await put(u, 'promise', pr, old); await put(u, 'drift', dr, old);
    const rows = async () => (await records(u)).filter(r => ['promise', 'drift'].includes(r.kind));
    const before = await rows();
    assert.equal(before.length, 2);
    for (const name of ['get_status', 'get_history', 'get_settings', 'get_profile', 'list_goals', 'list_plans']) {
      const text = JSON.stringify(await ok(u, name));
      assert.ok(!/SECRETOLD|old-promise|old-drift/.test(text), name + ': ' + text);
    }
    assert.equal((await ok(u, 'get_profile')).total_focused_minutes, 0);
    for (const id of [pr, dr]) {
      for (const [name, args] of [['update_goal', { goal_id: id, text: 'x' }], ['update_plan', { plan_id: id, title: 'x' }], ['remove_goal', { goal_id: id }], ['remove_plan', { plan_id: id }], ['remove_session', { session_id: id }],
        ['pause_session', { session_id: id }], ['stop_session', { session_id: id }], ['resolve_session', { session_id: id, finished: false }], ['add_goal', { text: 'x', period: 'day', id }], ['add_plan', { title: 'x', id }], ['start_session', { id }]]) {
        assert.ok(!/SECRETOLD/.test(await no(u, name, args)));
      }
    }
    assert.deepEqual(await rows(), before);
  });
  test('more than 1,000 records are all counted', async () => {
    const u = await ready('Many'), now = Date.now();
    const rows = Array.from({ length: 1300 }, (_, i) => ({ id: `bulk-${String(i).padStart(5, '0')}`, kind: 'session', updated_at: now, deleted: false, data: { start: now - (i + 1) * 6 * 60 * MIN, minutes: 5, title: '', planId: null, stoppedAt: null, ask: true, counted: true } }));
    const r = await http('/rest/v1/records', { token: u.token, body: rows, headers: { Prefer: 'return=minimal' } });
    assert.ok(r.status < 300, r.text);
    const p = await ok(u, 'get_profile');
    assert.deepEqual([p.sessions_finished, p.total_focused_minutes], [1300, 6500]);
    assert.ok(p.streak_days >= 325, 'streak ' + p.streak_days); // 1300 sessions, 6 hours apart
    const h = await ok(u, 'get_history', { from: plus(today(), -365) });
    assert.equal(h.total_focused_minutes, 6500);
    assert.deepEqual([h.sessions.length, h.more_sessions], [100, true]);
    assert.equal(h.sessions[0].id, 'bulk-00000');
    // The last row saved is past the first page: it can still be reached.
    assert.equal((await ok(u, 'remove_session', { session_id: 'bulk-01299' })).removed, true);
    assert.equal((await ok(u, 'get_profile')).total_focused_minutes, 6495);
  });
  test('damaged records don’t break totals', async () => {
    const u = await ready('Damaged');
    await finished(u, 60, 15);
    const bad = [['session', { minutes: 15 }], ['session', { start: 'yesterday', minutes: 15 }], ['session', { start: Date.now() - 90 * MIN }], ['session', { start: Date.now() - 90 * MIN, minutes: -5 }],
      ['session', { start: 1e20, minutes: 15 }], ['session', {}], ['goal', { period: 'day' }], ['plan', {}], ['length', { minutes: 'x' }]];
    for (const [kind, d] of bad) await put(u, kind, kind === 'length' ? 'length' : uid(), d);
    const s = await ok(u, 'get_status');
    assert.deepEqual([s.session, s.waiting_sessions, s.next_session.minutes], [null, [], 15]);
    assert.equal((await ok(u, 'get_profile')).total_focused_minutes, 15);
    assert.equal((await ok(u, 'get_history')).total_focused_minutes, 15);
    await ok(u, 'list_goals'); await ok(u, 'list_plans');
  });

  // ================= 6. the whole status, against core.js on a device in that zone
  const DEVICE = `import * as c from ${JSON.stringify(CORE)};
    let text = ''; for await (const x of process.stdin) text += x;
    const { sessions, set, now, from, to } = JSON.parse(text), byDay = c.minutesByDay(sessions, now), today = c.dayKey(now), l = c.ladder(sessions, now, set);
    const days = [...byDay].filter(([d]) => d >= from && d <= to).sort().map(([day, focused_minutes]) => ({ day, focused_minutes }));
    console.log(JSON.stringify({ today, totals: c.totals(byDay, today), streak: c.streak(byDay, today), best: c.bestStreak(byDay), days,
      total: days.reduce((a, d) => a + d.focused_minutes, 0), all: [...byDay.values()].reduce((a, b) => a + b, 0),
      next: { minutes: l.minutes, finished_in_a_row: l.count, more_to_grow: l.top ? null : l.left } }));`;
  const HISTORIES = [['Asia/Kolkata', 11], ['Europe/London', 23], ['America/Los_Angeles', 37], ['Europe/London', 41], ['America/Los_Angeles', 53]];
  for (const [zone, start] of HISTORIES) test(`status and history agree with core.js: ${zone} #${start}`, async () => {
    const u = await ready('Agree', zone), now = Date.now();
    let seed = start;
    const rnd = n => (seed = seed * 48271 % 2147483647) % n;
    const rows = [];
    for (let i = 0; i < 160; i++) {
      // Mostly recent, several a day, some far back, and none ending within ten minutes of now.
      const minutes = 5 + rnd(120), back = (i < 60 ? rnd(8 * 1440) : rnd(100 * 1440)) + 300, at = now - back * MIN;
      const d = { start: at, minutes, title: '', planId: null, stoppedAt: null };
      if (rnd(3)) d.ask = true;
      if (rnd(4)) d.counted = true;
      if (!rnd(8)) d.stoppedAt = at + rnd(minutes) * MIN;
      if (!rnd(8)) d.pausedMs = rnd(60) * MIN;
      rows.push({ id: `h-${start}-${i}`, kind: 'session', updated_at: now, deleted: false, data: d });
    }
    const set = start % 2 ? { minutes: 5 + rnd(100), at: now - (10 + rnd(30)) * DAY } : null;
    if (set) rows.push({ id: 'length', kind: 'length', updated_at: now, deleted: false, data: set });
    const r = await http('/rest/v1/records', { token: u.token, body: rows, headers: { Prefer: 'return=minimal' } });
    assert.ok(r.status < 300, r.text);
    const s = await ok(u, 'get_status'), from = plus(s.today, -120);
    const h = await ok(u, 'get_history', { from, to: s.today }), p = await ok(u, 'get_profile');
    const want = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', DEVICE], {
      env: { ...process.env, TZ: zone, NODE_TEST_CONTEXT: '' }, encoding: 'utf8',
      input: JSON.stringify({ sessions: rows.filter(x => x.kind === 'session').map(x => ({ id: x.id, ...x.data })), set, now: Date.parse(s.now), from, to: s.today }),
    }));
    assert.ok(want.total > 0);
    assert.equal(s.today, want.today);
    assert.deepEqual({ day: s.totals.day.focused_minutes, week: s.totals.week.focused_minutes, month: s.totals.month.focused_minutes }, want.totals);
    assert.equal(s.streak_days, want.streak);
    assert.deepEqual(s.next_session, want.next);
    assert.deepEqual(h.days, want.days);
    assert.equal(h.total_focused_minutes, want.total);
    assert.deepEqual([p.total_focused_minutes, p.streak_days, p.best_streak_days, p.session_minutes], [want.all, want.streak, want.best, want.next.minutes]);
    for (const t of Object.values(s.totals)) {
      assert.equal(t.minutes_to_go, Math.max(0, t.target_minutes - t.focused_minutes));
      assert.equal(t.sessions_to_go, Math.ceil(t.minutes_to_go / want.next.minutes));
    }
  });
});
