// The shapes tools return, and how to fill them in from the records.
import { z } from 'zod';
import type { Goal, Keeper, Plan, Session } from './keeper.ts';

export const sessionShape = z.object({
  id: z.string(), title: z.string(), plan_id: z.string().nullable(),
  status: z.enum(['running', 'paused', 'waiting', 'done', 'stopped']).describe('waiting: the time ran out unseen, so it counts only if the person says they finished. stopped: ended early, adds nothing.'),
  minutes: z.number().describe('Length in minutes'),
  day: z.string().describe('The Keeper day it belongs to. Days run 4am to 4am.'),
  started_at: z.string(), ends_at: z.string().nullable().describe('When it ends or ended. null while paused, because the end moves.'),
  seconds_left: z.number().int(),
});
export function sessionView(k: Keeper, s: Session): z.infer<typeof sessionShape> {
  const status = k.c.statusOf(s, k.now), live = status === 'running' || status === 'paused';
  return {
    id: s.id, title: typeof s.title === 'string' ? s.title : '', plan_id: s.planId || null, status, minutes: s.minutes, day: k.c.dayKey(s.start), started_at: k.iso(s.start),
    ends_at: status === 'paused' ? null : k.iso(status === 'stopped' ? s.stoppedAt! : k.c.endOf(s, k.now)),
    seconds_left: live ? Math.max(0, Math.ceil((k.c.endOf(s, k.now) - k.now) / 1000)) : 0,
  };
}

const totalShape = z.object({ focused_minutes: z.number(), target_minutes: z.number(), minutes_to_go: z.number(), sessions_to_go: z.number().int().describe('About how many sessions of the current length that is') });
export const statusShape = z.object({
  now: z.string(), time_zone: z.string(), today: z.string().describe('The Keeper day now. Days run 4am to 4am.'),
  session: sessionShape.nullable().describe('The running or paused session, if any'),
  waiting_sessions: z.array(sessionShape).describe('Sessions whose time ran out unseen. Each needs the person to say whether they finished it.'),
  next_session: z.object({
    minutes: z.number(), finished_in_a_row: z.number().int().describe('Finished sessions counted towards the next increase, 0 to 2. Stopping early puts it back to 0.'), more_to_grow: z.number().int().nullable().describe('Finished sessions still needed before the length grows by 5 minutes. null when the length no longer grows.'),
  }),
  totals: z.object({ day: totalShape, week: totalShape.describe('Monday to Sunday'), month: totalShape }),
  streak_days: z.number().int(),
});
export function statusView(k: Keeper): z.infer<typeof statusShape> {
  const { c, now, today, sessions, settings, ladder } = k, byDay = c.minutesByDay(sessions, now), sums = c.totals(byDay, today) as Record<string, number>, active = c.activeSession(sessions, now);
  const total = (p: 'day' | 'week' | 'month') => {
    const left = Math.max(0, settings[p] - sums[p]);
    return { focused_minutes: sums[p], target_minutes: settings[p], minutes_to_go: left, sessions_to_go: Math.ceil(left / ladder.minutes) };
  };
  return {
    now: k.iso(now), time_zone: k.zone, today, session: active && sessionView(k, active), waiting_sessions: waiting(k).map(s => sessionView(k, s)),
    next_session: { minutes: ladder.minutes, finished_in_a_row: ladder.count, more_to_grow: ladder.top ? null : ladder.left },
    totals: { day: total('day'), week: total('week'), month: total('month') }, streak_days: c.streak(byDay, today),
  };
}
export const waiting = (k: Keeper) => k.sessions.filter(s => k.c.statusOf(s, k.now) === 'waiting').sort((a, b) => a.start - b.start);

export const goalShape = z.object({
  id: z.string(), text: z.string(), period: z.enum(['day', 'week', 'month']).describe('day items are to-dos'),
  key: z.string().describe('The day, the Monday of the week (both YYYY-MM-DD), or the month (YYYY-MM)'), done: z.boolean(),
});
export const goalView = (g: Goal): z.infer<typeof goalShape> => ({ id: g.id, text: g.text, period: g.period, key: g.key, done: !!g.done });

export const planShape = z.object({
  id: z.string(), title: z.string(), day: z.string(), time: z.string().nullable().describe('HH:MM on a 24-hour clock, or null if no time was set'),
  done: z.boolean(), done_by_session: z.boolean().describe('True when a finished session completed it. It can’t be unticked then, except by removing that session.'),
});
export function planView(k: Keeper, p: Plan): z.infer<typeof planShape> {
  const done = k.c.planDone(p, k.sessions, k.now);
  return { id: p.id, title: p.title, day: p.day, time: p.time || null, done, done_by_session: done && !p.done };
}
