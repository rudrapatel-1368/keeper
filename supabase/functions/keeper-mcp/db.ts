// Reads and writes `records` as the signed-in person, so row level security applies.
import { config } from './config.ts';
import { AuthError, ToolError } from './errors.ts';

export const KINDS = ['session', 'goal', 'plan', 'settings', 'length', 'profile'] as const; // old promise and drift records stay unseen
export type Kind = typeof KINDS[number];
export type Data = Record<string, unknown>;
export type Row = { id: string; kind: string; data: Data; updated_at: number; deleted: boolean; rev: number };

const FIELDS = 'id,kind,data,updated_at,deleted,rev', PAGE = 1000, TRIES = 5;

export class Db {
  constructor(private token: string) {}

  private async call(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    const writing = !!init.method && init.method !== 'GET';
    let res: Response, text: string;
    try {
      res = await fetch(config.api + '/rest/v1/' + path, {
        ...init, signal: AbortSignal.timeout(15_000),
        headers: { apikey: config.key, Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', ...init.headers },
      });
      text = await res.text();
    } catch {
      throw new ToolError('unreachable', writing ? 'Keeper’s database didn’t answer, so the change may or may not be saved. Read the current state before trying again.' : 'Keeper’s database didn’t answer. Try again in a moment.');
    }
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, ok: res.ok, body };
  }
  private fail(r: { status: number; body: { code?: string } | null }): never {
    if (r.status === 401) throw new AuthError('The database refused the token.');
    console.error('database', r.status, r.body?.code || '');
    throw new ToolError('database', 'Keeper’s database refused the request. Nothing was changed. Try again in a moment.');
  }

  // Everything, in pages, because the server returns at most 1,000 rows at a time.
  async all(): Promise<Map<string, Row>> {
    const rows = new Map<string, Row>();
    let from = -1, page: Row[];
    do {
      const r = await this.call(`records?select=${FIELDS}&kind=in.(${KINDS})&deleted=is.false&rev=gt.${from}&order=rev.asc&limit=${PAGE}`);
      if (!r.ok) this.fail(r);
      page = r.body;
      for (const row of page) { rows.set(row.id, row); from = row.rev; }
    } while (page.length); // a server set to smaller pages still gives everything
    return rows;
  }
  async one(id: string): Promise<Row | null> {
    const r = await this.call(`records?select=${FIELDS}&id=eq.${encodeURIComponent(id)}`);
    if (!r.ok) this.fail(r);
    return r.body[0] || null;
  }
  // null when the id is already in use.
  async insert(kind: Kind, id: string, data: Data): Promise<Row | null> {
    const r = await this.call(`records?select=${FIELDS}`, { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ id, kind, data, updated_at: Date.now(), deleted: false }) });
    if (r.status === 409) return null;
    if (!r.ok || !r.body?.[0]) this.fail(r);
    return r.body[0];
  }
  // Writes only if nobody changed the record since `old` was read. null means somebody did.
  async replace(old: Row, next: { kind: Kind; data: Data; deleted: boolean }): Promise<Row | null> {
    const r = await this.call(`records?select=${FIELDS}&id=eq.${encodeURIComponent(old.id)}&updated_at=eq.${old.updated_at}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ ...next, updated_at: Math.max(Date.now(), old.updated_at + 1) }),
    });
    if (!r.ok) this.fail(r);
    return r.body?.[0] || null;
  }
  // Runs `step` until it writes. It returns undefined when another change got in first.
  async retry<T>(step: () => Promise<T | undefined>): Promise<T> {
    for (let i = 0; i < TRIES; i++) {
      if (i) await new Promise(r => setTimeout(r, 40 * i + Math.random() * 60));
      const done = await step();
      if (done !== undefined) return done;
    }
    throw new ToolError('conflict', 'This kept changing on another device while it was being saved, so nothing was changed. Read the current state and try again.');
  }

  // Friends functions. Their own messages are safe to pass on: they are fixed text from supabase/friends.sql.
  async rpc(name: string, args: Data = {}) {
    const r = await this.call('rpc/' + name, { method: 'POST', body: JSON.stringify(args) });
    if (r.ok) return r.body;
    if (r.body?.code === 'P0001') throw new ToolError('friends', FRIEND_ERRORS[r.body.message] || 'Friends couldn’t do that. Check the details and try again.');
    if (r.body?.code === 'PGRST202') throw new ToolError('friends_not_set_up', 'Friends isn’t set up on this Keeper yet. Whoever runs it needs to run supabase/friends.sql.');
    this.fail(r);
  }
}
const FRIEND_ERRORS: Record<string, string> = {
  'Use a name of 1 to 24 characters.': 'Use a name of 1 to 24 characters.',
  'Choose a name first.': 'You haven’t joined Friends yet. Use join_friends first.',
  'No one has that code. Check it and try again.': 'No one has that code. Check it with your friend and try again.',
  'That is your own code. Send it to a friend.': 'That is your own code. Send it to a friend, or ask for theirs.',
  'You have reached 50 friend requests.': 'You have reached the limit of 50 friends and sent requests. Remove one first.',
};
