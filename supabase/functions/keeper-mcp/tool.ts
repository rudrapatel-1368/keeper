// How a tool is described. Each file in tools/ exports a list made with tool().
import { z } from 'zod';
import type { Keeper } from './keeper.ts';

type Shape = z.ZodRawShape;
export type Hints = { readOnly?: boolean; destructive?: boolean; idempotent?: boolean; openWorld?: boolean };
export type Tool = {
  name: string; title: string; description: string; hints: Hints;
  input: z.ZodObject; output: z.ZodObject; needsZone: boolean;
  run(args: Record<string, unknown>, k: Keeper): Promise<Record<string, unknown>>;
};
// Plain messages for bad input, where a field has none of its own.
const KINDS: Record<string, string> = { string: 'Send text.', number: 'Send a number.', int: 'Send a whole number.', boolean: 'Send true or false.', array: 'Send a list.', object: 'Send an object.' };
z.config({
  customError: issue => {
    if (issue.code === 'invalid_type') return issue.input === undefined ? 'This is needed. ' + (KINDS[issue.expected] ?? '') : KINDS[issue.expected];
    if (issue.code === 'too_small') return `Use ${issue.minimum} or more${issue.origin === 'string' ? ' characters' : ''}.`;
    if (issue.code === 'too_big') return `Use ${issue.maximum} or less${issue.origin === 'string' ? ' characters' : ''}.`;
    if (issue.code === 'invalid_value') return 'Use one of: ' + issue.values.join(', ') + '.';
    if (issue.code === 'unrecognized_keys') return `This tool has no input called ${issue.keys.map(k => k.slice(0, 40)).slice(0, 5).join(', ')}.`;
  },
});
const timeZone = z.string().max(64).optional().describe('IANA name such as Europe/London. Only needed if Keeper says it doesn’t know the time zone, or the person is somewhere else now. Used for this call only, not saved: opening the Keeper site saves it.');

// needsZone: false is for tools that never ask what day it is.
export function tool<I extends Shape, O extends Shape>(t: {
  name: string; title: string; description: string; hints: Hints; input: I; output: O; needsZone?: boolean;
  run(args: z.infer<z.ZodObject<I>>, k: Keeper): Promise<z.infer<z.ZodObject<O>>>;
}): Tool {
  const needsZone = t.needsZone ?? true;
  return { ...t, needsZone, input: z.strictObject(needsZone ? { ...t.input, time_zone: timeZone } : t.input), output: z.object(t.output) } as unknown as Tool;
}

// Text a person typed: trimmed, not empty, no longer than the site allows, on one line.
export const text = (max: number) => z.string().transform(s => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()).pipe(z.string().min(1, 'Can’t be empty.').max(max, `Use at most ${max} characters.`));
export const recordId = z.string().min(1).max(64).regex(/^[\w-]+$/, 'Use an id exactly as another tool returned it.');
export const newId = z.string().min(8).max(64).regex(/^[\w-]+$/, 'Use 8 to 64 letters, digits, - or _.').optional()
  .describe('A new random id, such as a UUID, that you choose. Send the same one if you have to repeat the call, so nothing is added twice.');
export const dayKey = z.iso.date('Use a real date as YYYY-MM-DD.');
export const friendsUpdated = z.enum(['updated', 'not_joined', 'failed']).describe('Whether the totals friends see were updated. failed: the change is saved, and friends see it next time Keeper is open.');
