// Reading: how things stand, past days, settings and profile.
import { tool, type Tool } from '../tool.ts';
import { statusShape, statusView } from '../views.ts';

export const read: Tool[] = [
  tool({
    name: 'get_status', title: 'See how today is going',
    description: 'Shows the running or paused session with its time left, sessions waiting for an answer, the length of the next session, focus time today, this week and this month against the targets, and the current streak. Start here for questions about progress or the timer.',
    hints: { readOnly: true }, input: {}, output: statusShape.shape,
    run: async (_, k) => statusView(k),
  }),
];
