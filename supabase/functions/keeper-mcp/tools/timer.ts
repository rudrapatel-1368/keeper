// The timer: start, pause, resume and stop, answering for unseen sessions, removing them, and the length.
import { z } from 'zod';
import { ToolError } from '../errors.ts';
import { FIXED, type Keeper, type Plan, type Session, type Status } from '../keeper.ts';
import { friendsUpdated, newId, recordId, text, tool, type Tool } from '../tool.ts';
import { sessionShape, sessionView, statusShape, statusView, waiting } from '../views.ts';

const sessionId = recordId.optional().describe('Leave out to mean the running or paused session.');
const published = friendsUpdated.optional().describe('Whether the totals friends see were updated. Left out when nothing changed. failed: the change is saved, and friends see it next time Keeper is open.');

const activeOf = (k: Keeper) => k.c.activeSession(k.sessions, k.now);
const view = (k: Keeper, id: string) => sessionView(k, found(k.get<Session>(id, 'session')));
function found(s: unknown): Session {
  if (!s) throw new ToolError('not_found', 'There is no session with that id. It may have been removed. Check get_status or get_history for current ids.');
  return s as Session;
}
function busy(k: Keeper, s: Session) {
  const n = Math.max(1, Math.ceil((k.c.endOf(s, k.now) - k.now) / 60_000)), left = `${n} ${n === 1 ? 'minute' : 'minutes'} left`;
  return new ToolError('session_active', k.c.statusOf(s, k.now) === 'paused'
    ? `A session is paused, with ${left}. Resume or stop it first.`
    : `A session is already running, with ${left}. Pause or stop it first.`);
}
// The session meant: the one named, or else the running or paused one.
function target(k: Keeper, id: string | undefined) {
  if (id) return id;
  const s = activeOf(k);
  if (s) return s.id;
  if (waiting(k).length) throw new ToolError('time_ran_out', 'No session is running or paused: its time has run out. Ask whether they finished it, then use resolve_session.');
  throw new ToolError('no_session', 'No session is running or paused. If you just stopped one, that worked.');
}
const WRONG: Record<Status, string> = {
  running: 'That session is still running, so it hasn’t ended yet.',
  paused: 'That session is paused, so it hasn’t ended yet.',
  waiting: 'That session’s time has run out. Ask whether they finished it, then use resolve_session.',
  done: 'That session has already finished and is counted.',
  stopped: 'That session was stopped early, so it has ended.',
};
const wrong = (status: Status, more = '') => new ToolError('wrong_state', WRONG[status] + more);

async function setPaused(k: Keeper, sessionId: string | undefined, pause: boolean) {
  const id = target(k, sessionId);
  let changed = false;
  await k.change('session', id, old => {
    const s = found(old), status = k.c.statusOf(s, k.now);
    changed = status === (pause ? 'running' : 'paused');
    if (!changed) {
      if (status === (pause ? 'paused' : 'running')) return null;
      throw wrong(status);
    }
    return pause ? { pausedAt: k.now } : { pausedAt: null, pausedMs: (s.pausedMs || 0) + k.now - s.pausedAt! };
  });
  return { session: view(k, id), changed, status: statusView(k) };
}
const pausing = { session: sessionShape, changed: z.boolean(), status: statusShape };

export const timer: Tool[] = [
  tool({
    name: 'start_session', title: 'Start a focus session',
    description: 'Starts a focus session of the current length now, optionally with a title or for one of today’s plans (not both). Only one session can be running or paused at a time. It counts by itself only if the Keeper site is on screen when it ends; otherwise it waits for the person to say whether they finished.',
    hints: {},
    input: {
      title: text(120).optional().describe('What they are working on'),
      plan_id: recordId.optional().describe('A plan for today that isn’t done. The session takes its title.'),
      id: newId,
    },
    output: { session: sessionShape, created: z.boolean(), status: statusShape },
    run: async ({ title, plan_id, id }, k) => {
      const old = id ? k.get<Session>(id, 'session') : null;
      if (old) return { session: sessionView(k, old), created: false, status: statusView(k) };
      if (title && plan_id) throw new ToolError('title_or_plan', 'Give either title or plan_id, not both. A session for a plan takes the plan’s title.');
      let plan: Plan | null = null;
      if (plan_id) {
        plan = k.get<Plan>(plan_id, 'plan');
        if (!plan) throw new ToolError('not_found', 'There is no plan with that id. Use list_plans to get current ids.');
        if (plan.day !== k.today) throw new ToolError('plan_not_today', `That plan is for ${plan.day}, not today. Move it to today with update_plan first, then start it.`);
        if (k.c.planDone(plan, k.sessions, k.now)) throw new ToolError('plan_done', 'That plan is already done. Pick another plan, or start a session with a title instead.');
      }
      const running = activeOf(k);
      if (running) throw busy(k, running);
      const { item, created } = await k.create<Session>('session', id, { start: k.now, minutes: k.ladder.minutes, title: plan ? plan.title : title || '', planId: plan?.id || null, stoppedAt: null, ask: true });
      if (created) {
        // Another call or device may have started one too. Ours gives way if the other began or was saved first.
        // Checking both means two can't each miss the other. In a rare mix both give way, and the person starts again.
        try { await k.load(); } catch {
          throw new ToolError('start_unsure', 'The session was saved, but Keeper couldn’t check that it’s the only one. Use get_status to see what is running before starting again.');
        }
        const other = k.sessions.find(s => s.id !== item.id && ['running', 'paused'].includes(k.c.statusOf(s, k.now)) && (s.start < item.start || k.savedOrder(s.id) < k.savedOrder(item.id)));
        if (other) {
          await k.remove('session', item.id);
          throw busy(k, other);
        }
      }
      return { session: view(k, item.id), created, status: statusView(k) };
    },
  }),
  tool({
    name: 'pause_session', title: 'Pause the session',
    description: 'Pauses the running session, so the time left stands still until it is resumed. If it is already paused, nothing changes.',
    hints: { idempotent: true }, input: { session_id: sessionId }, output: pausing,
    run: async ({ session_id }, k) => setPaused(k, session_id, true),
  }),
  tool({
    name: 'resume_session', title: 'Resume the session',
    description: 'Resumes the paused session with the time it had left. If it is already running, nothing changes.',
    hints: { idempotent: true }, input: { session_id: sessionId }, output: pausing,
    run: async ({ session_id }, k) => setPaused(k, session_id, false),
  }),
  tool({
    name: 'stop_session', title: 'Stop the session early',
    description: 'Ends the running or paused session early, and it can’t be restarted. A stopped session adds no focus time, and the count of three finished sessions towards a longer length goes back to zero. If finished sessions would be lost from that count, say so once and offer pausing; a plain yes is then enough. A session whose time already ran out can’t be stopped.',
    hints: { destructive: true, idempotent: true }, input: { session_id: sessionId },
    output: {
      session: sessionShape, count_reset: z.boolean().describe('True when this call took finished sessions off the count of three. False if there were none to lose.'),
      already_stopped: z.boolean().optional(), status: statusShape, friends_updated: published,
    },
    run: async ({ session_id }, k) => {
      const id = target(k, session_id);
      let stopped = false, count_reset = false;
      await k.change('session', id, old => {
        const s = found(old), status = k.c.statusOf(s, k.now);
        stopped = status === 'running' || status === 'paused';
        count_reset = stopped && k.ladder.count > 0;
        if (stopped) return { stoppedAt: k.now };
        if (status === 'stopped') return null;
        throw wrong(status, ' It can’t be stopped.');
      });
      const friends_updated = stopped ? await k.publish() : undefined;
      return { session: view(k, id), count_reset, friends_updated, ...(!stopped && { already_stopped: true }), status: statusView(k) };
    },
  }),
  tool({
    name: 'resolve_session', title: 'Answer whether a session was finished',
    description: 'Settles a session whose time ran out unseen: finished true counts it, finished false removes it for good. Use only when the person themselves has said whether they finished; never guess, never infer from the time that passed.',
    hints: { destructive: true, idempotent: true },
    input: { session_id: recordId, finished: z.boolean().describe('What the person said') },
    output: { session: sessionShape.nullable().describe('null once removed'), status: statusShape, friends_updated: published },
    run: async ({ session_id, finished }, k) => {
      let wrote = false;
      if (finished) {
        await k.change('session', session_id, old => {
          const status = k.c.statusOf(found(old), k.now);
          wrote = status === 'waiting';
          if (wrote) return { counted: true };
          if (status === 'done') return null;
          throw wrong(status);
        });
      } else {
        wrote = await k.remove('session', session_id, old => {
          const status = k.c.statusOf(found(old), k.now);
          if (status !== 'waiting') throw wrong(status, status === 'done' ? ' To take it out, use remove_session.' : '');
        });
      }
      const friends_updated = wrote ? await k.publish() : undefined;
      return { session: finished ? view(k, session_id) : null, status: statusView(k), friends_updated };
    },
  }),
  tool({
    name: 'remove_session', title: 'Remove a session',
    description: 'Permanently removes a finished or waiting session, taking its time out of the totals, streak and session length. It can’t be undone, so confirm with the person first. Running, paused and stopped sessions can’t be removed.',
    hints: { destructive: true, idempotent: true }, input: { session_id: recordId },
    output: { removed: z.boolean().describe('false if it was already gone'), status: statusShape, friends_updated: published },
    run: async ({ session_id }, k) => {
      const removed = await k.remove('session', session_id, old => {
        const status = k.c.statusOf(found(old), k.now);
        if (status === 'stopped') throw new ToolError('wrong_state', 'That session was stopped early. It adds nothing, and removing it would undo the reset of the count, so it stays.');
        if (status === 'running' || status === 'paused') throw new ToolError('wrong_state', `That session is ${status}. Use stop_session to end it instead.`);
      });
      const friends_updated = removed ? await k.publish() : undefined;
      return { removed, status: statusView(k), friends_updated };
    },
  }),
  tool({
    name: 'set_session_length', title: 'Set the session length',
    description: 'Sets how long the next sessions are, from 5 to 180 minutes. Not possible while a session is running or paused. The length still grows by 5 minutes after every three finished in a row, up to 120, and a length set above 120 stays.',
    hints: { idempotent: true }, input: { minutes: z.number().int().min(5).max(180) },
    output: { changed: z.boolean(), status: statusShape, friends_updated: published },
    run: async ({ minutes }, k) => {
      let changed = false;
      await k.change('length', FIXED.length, () => {
        const s = activeOf(k);
        if (s) throw new ToolError('session_active', `The length can’t change while a session is ${k.c.statusOf(s, k.now)}. Change it after this session ends. Stopping it now would lose its time and the count towards a longer length.`);
        changed = k.ladder.minutes !== minutes;
        return changed ? { minutes, at: k.now } : null;
      }, true);
      const friends_updated = changed ? await k.publish() : undefined;
      return { changed, status: statusView(k), friends_updated };
    },
  }),
];
