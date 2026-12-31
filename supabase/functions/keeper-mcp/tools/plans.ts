// Planned focus sessions, and what still fits on a late start.
import { z } from 'zod';
import { ToolError } from '../errors.ts';
import { CLOCK, type Keeper, type Plan } from '../keeper.ts';
import { dayKey, newId, recordId, text, tool, type Tool } from '../tool.ts';
import { planShape, planView } from '../views.ts';

const day = z.enum(['today', 'tomorrow']);
const clock = z.string().regex(CLOCK, 'Use HH:MM on a 24-hour clock, such as 09:30.');
const planId = recordId.describe('The id of a planned session');
const keyFor = (k: Keeper, d: 'today' | 'tomorrow') => d === 'today' ? k.today : k.c.addDays(k.today, 1);

const lateShape = z.object({
  is_late: z.boolean().describe('True when today’s first session began, or none has yet and it is now, more than 30 minutes after the day starts in settings. Only then does the site put away plans that no longer fit.'),
  minutes_left_today: z.number().int().describe('Minutes until the day ends in settings, counted from now or from the end of the running or paused session'),
  reachable_minutes: z.number().describe('How much focus time today can still reach, counting what is done, the running session and the time left, capped at the daily target.'),
  plan_ids_that_fit: z.array(z.string()).describe('Unfinished plans that still fit before the day ends, at the next session length. Set times come first. A plan whose time is more than 10 minutes past is not here, even if there is time left.'),
  plan_ids_that_no_longer_fit: z.array(z.string()).describe('The other unfinished plans. For one whose time has only passed, offer a new time today before moving or removing it. If is_late is true, the site hides these and offers to move them to tomorrow. If false, the site still shows them all, so don’t call them missed or dropped. A plan in neither list is done or is being worked on now.'),
});
function lateView(k: Keeper): z.infer<typeof lateShape> {
  const l = k.c.lateStart({ sessions: k.sessions, plans: k.plans, settings: k.settings, now: k.now, minutes: k.ladder.minutes });
  const ids = (ps: unknown) => (ps as Plan[]).map(p => p.id);
  return { is_late: l.late, minutes_left_today: l.remaining, reachable_minutes: l.reachable, plan_ids_that_fit: ids(l.possible), plan_ids_that_no_longer_fit: ids(l.gone) };
}

export const plans: Tool[] = [
  tool({
    name: 'list_plans', title: 'List planned sessions',
    description: 'Shows the sessions planned for a day, in the site’s order. For today it also says whether the person is starting late and which plans still fit before the day ends. Plans can only be made for today and tomorrow.',
    hints: { readOnly: true },
    input: { date: dayKey.optional().describe('A Keeper day, YYYY-MM-DD. Default today.') },
    output: {
      date: z.string(), today: z.string().describe('The Keeper day now. Days run 4am to 4am.'),
      plans: z.array(planShape),
      late_start: lateShape.nullable().describe('What still fits today. null when date isn’t today.'),
    },
    run: async (args, k) => {
      const date = args.date || k.today;
      return {
        date, today: k.today,
        plans: k.c.sortPlans(k.plans.filter(p => p.day === date)).map(p => planView(k, p as Plan)),
        late_start: date === k.today ? lateView(k) : null,
      };
    },
  }),
  tool({
    name: 'add_plan', title: 'Plan a session',
    description: 'Plans a focus session for today or tomorrow, with or without a time. It doesn’t start the timer. A time before 04:00 counts as after midnight, at the end of that day.',
    hints: {},
    input: {
      title: text(120).describe('What the session is for, up to 120 characters'),
      day: day.optional().describe('Default today'),
      time: clock.optional().describe('HH:MM on a 24-hour clock'),
      id: newId,
    },
    output: { plan: planShape, created: z.boolean().describe('False if this id was used before. Then nothing changed, and this is what was already there.'), time_has_passed: z.boolean().describe('True if the plan has a time and it is already past') },
    run: async (args, k) => {
      const { item, created } = await k.create<Plan>('plan', args.id, { title: args.title, time: args.time || '', day: keyFor(k, args.day || 'today'), done: false, made: k.now });
      return { plan: planView(k, item), created, time_has_passed: !!item.time && k.c.timeOn(item.day, item.time) < k.now };
    },
  }),
  tool({
    name: 'update_plan', title: 'Change a planned session',
    description: 'Changes the title, time or day of a planned session, or ticks or unticks it. A plan completed by a finished session stays done unless that session is removed.',
    hints: { idempotent: true },
    input: {
      plan_id: planId,
      title: text(120).optional().describe('New title'),
      time: clock.nullable().optional().describe('New time as HH:MM, or null to clear it'),
      day: day.optional().describe('Move it to this day'),
      done: z.boolean().optional().describe('true ticks it, false unticks it'),
    },
    output: { plan: planShape },
    run: async (args, k) => {
      if (args.title === undefined && args.time === undefined && !args.day && args.done === undefined) throw new ToolError('nothing_to_change', 'Say what to change: title, time, day or done.');
      await k.change('plan', args.plan_id, p => {
        const old = p as unknown as Plan | null;
        if (!old) throw new ToolError('not_found', 'There is no planned session with that id. It may have been removed. List the plans again to get current ids.');
        const on = args.day && keyFor(k, args.day);
        const bySession = k.c.planDone({ ...old, done: false }, k.sessions, k.now);
        if (args.done === false && bySession) throw new ToolError('done_by_session', 'A finished session completed this plan, so it can’t be unticked. The only way is to remove that session.');
        if (on && on !== old.day && bySession) throw new ToolError('plan_done', 'A finished session already completed that plan, so it can’t move to another day. Add a new plan instead.');
        const time = args.time === null ? '' : args.time;
        const patch = {
          ...(args.title !== undefined && args.title !== old.title && { title: args.title }),
          ...(time !== undefined && time !== (old.time || '') && { time }),
          ...(on && on !== old.day && { day: on }),
          ...(args.done !== undefined && !bySession && args.done !== !!old.done && { done: args.done }),
        };
        return Object.keys(patch).length ? patch : null;
      });
      return { plan: planView(k, k.get<Plan>(args.plan_id, 'plan')!) };
    },
  }),
  tool({
    name: 'remove_plan', title: 'Remove a planned session',
    description: 'Removes a planned session for good. Sessions already done stay in the history.',
    hints: { destructive: true, idempotent: true }, needsZone: false,
    input: { plan_id: planId },
    output: { removed: z.boolean().describe('False if it had already been removed') },
    run: async (args, k) => ({ removed: await k.remove('plan', args.plan_id) }),
  }),
];
