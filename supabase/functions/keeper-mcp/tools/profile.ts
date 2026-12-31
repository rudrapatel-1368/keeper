// Changing settings and the profile. The shapes are shared with read.ts.
import { z } from 'zod';
import { type Data } from '../db.ts';
import { ToolError } from '../errors.ts';
import { CLOCK, FIXED, type Keeper } from '../keeper.ts';
import { friendsUpdated, text, tool, type Tool } from '../tool.ts';
import { isZone } from '../zoned-date.js';

// The ids and names in public/js/avatars.js. Keep the two in step.
export const ICONS = { keeper: 'Old keeper', gull: 'Gull', crab: 'Crab', octopus: 'Octopus', whale: 'Whale', boat: 'Sailboat' } as const;
type Icon = keyof typeof ICONS;
const iconIds = Object.keys(ICONS) as [Icon, ...Icon[]];
const iconShape = z.object({ id: z.string(), name: z.string() });

export const settingsShape = z.object({
  day_start: z.string().describe('HH:MM on a 24-hour clock'), day_end: z.string().describe('HH:MM. Times before 04:00 are after midnight.'),
  daily_target_minutes: z.number(), weekly_target_minutes: z.number(), monthly_target_minutes: z.number(),
  time_zone: z.string().describe('The one in use now'), time_zone_saved: z.boolean().describe('Whether Keeper has a time zone saved for this person'),
});
export function settingsView(k: Keeper): z.infer<typeof settingsShape> {
  const s = k.settings;
  return {
    day_start: s.dayStart, day_end: s.dayEnd, daily_target_minutes: s.day, weekly_target_minutes: s.week, monthly_target_minutes: s.month,
    time_zone: k.zone, time_zone_saved: isZone(k.get(FIXED.settings, 'settings')?.zone),
  };
}

export const profileShape = z.object({
  name: z.string().nullable().describe('null if none was chosen'), icon: iconShape, icons: z.array(iconShape).describe('The icons to choose from'),
  total_focused_minutes: z.number(), sessions_finished: z.number().int(), streak_days: z.number().int(), best_streak_days: z.number().int(),
  session_minutes: z.number().describe('Length of the next session'), joined_friends: z.boolean(),
});
export function profileView(k: Keeper): z.infer<typeof profileShape> {
  const { c, now, sessions, me } = k, byDay = c.minutesByDay(sessions, now);
  const id = Object.hasOwn(ICONS, me.avatar) ? me.avatar as Icon : 'keeper';
  return {
    name: me.name || null, icon: { id, name: ICONS[id] }, icons: iconIds.map(i => ({ id: i, name: ICONS[i] })),
    total_focused_minutes: [...byDay.values()].reduce((a, b) => a + b, 0), sessions_finished: sessions.filter(s => c.statusOf(s, now) === 'done').length,
    streak_days: c.streak(byDay, k.today), best_streak_days: c.bestStreak(byDay), session_minutes: k.ladder.minutes, joined_friends: !!k.friendName,
  };
}

const clock = z.string().regex(CLOCK, 'Use HH:MM on a 24-hour clock, such as 09:00.').optional();
// The site sets weekly and monthly targets in half hours.
const halfHours = (max: number) => z.number().int().min(30).max(max).multipleOf(30, 'Use a multiple of 30 minutes.').optional();
const FIELDS = { day_start: 'dayStart', day_end: 'dayEnd', daily_target_minutes: 'day', weekly_target_minutes: 'week', monthly_target_minutes: 'month' } as const;

export const profile: Tool[] = [
  tool({
    name: 'update_settings', title: 'Change settings and targets',
    description: 'Changes when the day starts and ends, or the daily, weekly or monthly focus targets. Send only what should change. Weekly and monthly targets go in steps of 30 minutes, the day must end after it starts, and friends can see the daily target.',
    hints: { idempotent: true },
    input: {
      day_start: clock, day_end: clock.describe('HH:MM. Up to 03:59 counts as after midnight.'),
      daily_target_minutes: z.number().int().min(5).max(1200).optional(), weekly_target_minutes: halfHours(8400), monthly_target_minutes: halfHours(36000),
    },
    output: { ...settingsShape.shape, friends_updated: friendsUpdated.optional() },
    run: async (args, k) => {
      const patch: Data = {};
      for (const [from, to] of Object.entries(FIELDS)) {
        const v = args[from as keyof typeof FIELDS];
        if (v !== undefined) patch[to] = v;
      }
      if (!Object.keys(patch).length) throw new ToolError('nothing_to_change', 'Nothing to change. Send at least one setting or target.');
      await k.change('settings', FIXED.settings, () => {
        const next = { ...k.settings, ...patch };
        if (k.c.timeOn(k.today, next.dayEnd) <= k.c.timeOn(k.today, next.dayStart)) throw new ToolError('day_order', 'The day has to end after it starts. Bedtimes up to 3:59 in the morning are fine.');
        return patch;
      }, true);
      // The daily target is the only setting friends see.
      const sent = args.daily_target_minutes === undefined ? {} : { friends_updated: await k.publish() };
      return { ...settingsView(k), ...sent };
    },
  }),
  tool({
    name: 'update_profile', title: 'Change name or icon',
    description: 'Changes the username, the profile icon, or both. Send at least one. Someone who joined Friends is shown to friends under the new name, but friends don’t see the icon.',
    hints: { idempotent: true },
    input: { name: text(24).optional(), icon: z.enum(iconIds).optional().describe(iconIds.map(i => `${i}: ${ICONS[i]}`).join(', ')) },
    output: { ...profileShape.shape, friends_updated: friendsUpdated.optional() },
    run: async ({ name, icon }, k) => {
      if (name === undefined && icon === undefined) throw new ToolError('nothing_to_change', 'Nothing to change. Send a name, an icon or both.');
      await k.change('profile', FIXED.me, () => ({ ...k.me, ...(name !== undefined && { name }), ...(icon !== undefined && { avatar: icon }) }), true);
      if (name === undefined) return profileView(k);
      // The name in k.me, so that two renames at once can't leave friends with a different one.
      await k.change('profile', FIXED.friends, now => now && { name: k.me.name });
      const friends_updated = await k.publish();
      return { ...profileView(k), friends_updated };
    },
  }),
];
