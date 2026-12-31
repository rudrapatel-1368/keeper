// Reading: how things stand, past days, settings and profile.
import { z } from 'zod';
import { ToolError } from '../errors.ts';
import { dayKey, tool, type Tool } from '../tool.ts';
import { sessionShape, sessionView, statusShape, statusView } from '../views.ts';
import { profileShape, profileView, settingsShape, settingsView } from './profile.ts';

const MOST_DAYS = 366, MOST_SESSIONS = 100;

export const read: Tool[] = [
  tool({
    name: 'get_status', title: 'See how today is going',
    description: 'Shows the running or paused session with its time left, sessions waiting for an answer, the length of the next session, focus time today, this week and this month against the targets, and the current streak. Start here for questions about progress or the timer.',
    hints: { readOnly: true }, input: {}, output: statusShape.shape,
    run: async (_, k) => statusView(k),
  }),
  tool({
    name: 'get_history', title: 'Look at past days',
    description: `Shows focus minutes for each day that had any, their total, and the sessions in a range of up to ${MOST_DAYS} days, by default the last 14. Use it for past days and trends, or to find a session’s id. Only the newest ${MOST_SESSIONS} sessions are listed; if more_sessions is true, ask for a shorter range to get the rest.`,
    hints: { readOnly: true },
    input: {
      from: dayKey.optional().describe('First day, YYYY-MM-DD. Default: 13 days before to.'), to: dayKey.optional().describe('Last day, YYYY-MM-DD. Default: today.'),
      include_sessions: z.boolean().optional().describe('false leaves out the list of sessions. Default true.'),
    },
    output: {
      from: z.string(), to: z.string(), total_focused_minutes: z.number(),
      days: z.array(z.object({ day: z.string(), focused_minutes: z.number() })).describe('Only days with focus time, oldest first. Days run 4am to 4am.'),
      sessions: z.array(sessionShape).optional().describe('Newest first, whether or not they counted'), more_sessions: z.boolean().optional(),
    },
    run: async (args, k) => {
      const to = args.to ?? k.today, from = args.from ?? k.c.addDays(to, -13);
      if (from > to) throw new ToolError('bad_range', 'from is after to. Swap them, or leave one out.');
      if (from < k.c.addDays(to, 1 - MOST_DAYS)) throw new ToolError('range_too_long', `That is more than ${MOST_DAYS} days. Ask for a shorter range, or several in turn.`);
      const inRange = (day: string) => day >= from && day <= to, all = k.sessions;
      const days = [...k.c.minutesByDay(all, k.now)].filter(([day]) => inRange(day)).sort().map(([day, focused_minutes]) => ({ day, focused_minutes }));
      const result = { from, to, total_focused_minutes: days.reduce((a, d) => a + d.focused_minutes, 0), days };
      if (args.include_sessions === false) return result;
      const found = all.filter(s => inRange(k.c.dayKey(s.start))).sort((a, b) => b.start - a.start);
      return { ...result, sessions: found.slice(0, MOST_SESSIONS).map(s => sessionView(k, s)), more_sessions: found.length > MOST_SESSIONS };
    },
  }),
  tool({
    name: 'get_settings', title: 'See settings and targets',
    description: 'Shows when the day starts and ends, the daily, weekly and monthly focus targets in minutes, and the time zone. Use get_status for progress toward the targets.',
    hints: { readOnly: true }, input: {}, output: settingsShape.shape,
    run: async (_, k) => settingsView(k),
  }),
  tool({
    name: 'get_profile', title: 'See the profile',
    description: 'Shows the username, the profile icon and the icons to choose from, total focus time, sessions finished, current and best streak, session length, and whether they joined Friends.',
    hints: { readOnly: true }, input: {}, output: profileShape.shape,
    run: async (_, k) => profileView(k),
  }),
];
