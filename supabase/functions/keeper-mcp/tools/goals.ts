// To-dos and the week's and month's goals.
import { z } from 'zod';
import { ToolError } from '../errors.ts';
import type { Goal, Keeper } from '../keeper.ts';
import { dayKey, newId, recordId, text, tool, type Tool } from '../tool.ts';
import { goalShape, goalView } from '../views.ts';

const period = z.enum(['day', 'week', 'month']);
const day = z.enum(['today', 'tomorrow']);
const goalId = recordId.describe('The id of a to-do or goal');
const keyFor = (k: Keeper, d: 'today' | 'tomorrow') => d === 'today' ? k.today : k.c.addDays(k.today, 1);

export const goals: Tool[] = [
  tool({
    name: 'list_goals', title: 'List to-dos and goals',
    description: 'Shows the to-dos for a day and the day after, the goals for that week and month, and to-dos left unfinished the day before that date. A to-do is an item with period "day". Set period to get only one kind.',
    hints: { readOnly: true },
    input: {
      period: period.optional().describe('Only this kind. day means to-dos. Left out: everything.'),
      date: dayKey.optional().describe('A Keeper day, YYYY-MM-DD. Default today.'),
    },
    output: {
      date: z.string(), today: z.string().describe('The Keeper day now. Days run 4am to 4am.'),
      day: z.array(goalShape).optional().describe('To-dos for date. Left out if period is week or month.'),
      next_day: z.array(goalShape).optional().describe('To-dos for the day after date. Left out if period is week or month.'),
      week: z.array(goalShape).optional().describe('Goals for the week containing date. Left out if period is day or month.'),
      month: z.array(goalShape).optional().describe('Goals for the month containing date. Left out if period is day or week.'),
      unfinished_day_before: z.array(goalShape).optional().describe('To-dos from the day before date that aren’t done. Older ones aren’t listed: pass an earlier date to find them. Left out if period is week or month.'),
    },
    run: async (args, k) => {
      const date = args.date || k.today, all = k.goals, want = (p: Goal['period']) => !args.period || args.period === p;
      const of = (p: Goal['period'], key: string) => all.filter(g => g.period === p && g.key === key).map(goalView);
      return {
        date, today: k.today,
        ...(want('day') && { day: of('day', date), next_day: of('day', k.c.addDays(date, 1)), unfinished_day_before: of('day', k.c.addDays(date, -1)).filter(g => !g.done) }),
        ...(want('week') && { week: of('week', k.c.periodKey('week', date)) }),
        ...(want('month') && { month: of('month', k.c.periodKey('month', date)) }),
      };
    },
  }),
  tool({
    name: 'add_goal', title: 'Add a to-do or goal',
    description: 'Adds a to-do (period "day", for today or tomorrow) or a goal for this week or this month. It starts unticked. Use add_plan instead for a focus session the person intends to do.',
    hints: {},
    input: {
      text: text(140).describe('What to do, up to 140 characters'),
      period: period.describe('day for a to-do, week or month for a goal'),
      day: day.optional().describe('Only for to-dos (period day). Default today.'),
      id: newId,
    },
    output: { goal: goalShape, created: z.boolean().describe('False if this id was used before. Then nothing changed, and this is what was already there.') },
    run: async (args, k) => {
      if (args.day && args.period !== 'day') throw new ToolError('day_only_for_todos', 'day is only for to-dos. Leave it out, or set period to day.');
      const key = k.c.periodKey(args.period, keyFor(k, args.day || 'today'));
      const { item, created } = await k.create<Goal>('goal', args.id, { text: args.text, period: args.period, key, done: false, made: k.now });
      return { goal: goalView(item), created };
    },
  }),
  tool({
    name: 'update_goal', title: 'Change a to-do or goal',
    description: 'Changes the text of a to-do or goal, ticks or unticks it, or moves a to-do (period "day") to today or tomorrow, which is also how unfinished ones are brought over from yesterday. A to-do for a day after today can’t be ticked.',
    hints: { idempotent: true },
    input: {
      goal_id: goalId,
      text: text(140).optional().describe('New text'),
      done: z.boolean().optional().describe('true ticks it, false unticks it'),
      day: day.optional().describe('Move a to-do to this day. Not for week or month goals.'),
    },
    output: { goal: goalShape },
    run: async (args, k) => {
      if (args.text === undefined && args.done === undefined && !args.day) throw new ToolError('nothing_to_change', 'Say what to change: text, done or day.');
      await k.change('goal', args.goal_id, g => {
        const old = g as unknown as Goal | null;
        if (!old) throw new ToolError('not_found', 'There is no to-do or goal with that id. It may have been removed. List the items again to get current ids.');
        if (args.day && old.period !== 'day') throw new ToolError('day_only_for_todos', 'Only a to-do can be moved to a day. This is a week or month goal, so leave day out.');
        const key = args.day ? keyFor(k, args.day) : old.key;
        if ((args.done ?? (args.day && old.done)) && old.period === 'day' && key > k.today) throw new ToolError('not_yet', 'A to-do for a later day can’t be ticked yet. Untick it, tick it on the day, or move it to today.');
        const patch = {
          ...(args.text !== undefined && args.text !== old.text && { text: args.text }),
          ...(args.done !== undefined && args.done !== !!old.done && { done: args.done }),
          ...(key !== old.key && { key }),
        };
        return Object.keys(patch).length ? patch : null;
      });
      return { goal: goalView(k.get<Goal>(args.goal_id, 'goal')!) };
    },
  }),
  tool({
    name: 'remove_goal', title: 'Remove a to-do or goal',
    description: 'Removes a to-do or a week or month goal for good. To mark it finished and keep it, use update_goal with done instead.',
    hints: { destructive: true, idempotent: true }, needsZone: false,
    input: { goal_id: goalId },
    output: { removed: z.boolean().describe('False if it had already been removed') },
    run: async (args, k) => ({ removed: await k.remove('goal', args.goal_id) }),
  }),
];
