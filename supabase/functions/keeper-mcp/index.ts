import { createHandler } from './server.ts';
import { read } from './tools/read.ts';
import { timer } from './tools/timer.ts';
import { goals } from './tools/goals.ts';
import { plans } from './tools/plans.ts';
import { profile } from './tools/profile.ts';
import { friends } from './tools/friends.ts';

Deno.serve(createHandler([...read, ...timer, ...goals, ...plans, ...profile, ...friends]));
