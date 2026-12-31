// One person's Keeper for the length of one request: their records, and the rules in their time zone.
import { rules } from './core.gen.js';
import { isZone, zonedDate } from './zoned-date.js';
import { type Data, Db, type Kind, type Row } from './db.ts';
import { ToolError } from './errors.ts';

export type Session = { id: string; start: number; minutes: number; title: string; planId: string | null; stoppedAt?: number | null; pausedAt?: number | null; pausedMs?: number; ask?: boolean; counted?: boolean };
export type Goal = { id: string; text: string; period: 'day' | 'week' | 'month'; key: string; done: boolean; made: number };
export type Plan = { id: string; title: string; time: string; day: string; done: boolean; made: number };
export type Settings = { dayStart: string; dayEnd: string; day: number; week: number; month: number; zone?: string };
export type Status = 'running' | 'paused' | 'waiting' | 'done' | 'stopped';
// core.js has no types, so the ones the tools rely on are named here.
export type Rules = Omit<ReturnType<typeof rules>, 'statusOf' | 'activeSession' | 'ladder' | 'minutesByDay' | 'readDays'> & {
  statusOf(s: Session, now: number): Status;
  activeSession(all: Session[], now: number): Session | null;
  ladder(all: Session[], now: number, set?: { minutes: number; at: number } | null): { minutes: number; count: number; left: number; top: boolean };
  minutesByDay(all: Session[], now: number): Map<string, number>;
  readDays(days: unknown): Map<string, number>;
};
export type FriendsUpdate = 'updated' | 'not_joined' | 'failed';

export const FIXED = { settings: 'settings', length: 'length', me: 'me', friends: 'friend-profile' } as const;
export const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string';
// Damaged records are left out, so one of them can't spoil every total.
const VALID: Partial<Record<Kind, (d: Data) => boolean>> = {
  session: d => num(d.start) && Math.abs(d.start) < 8e15 && num(d.minutes) && d.minutes > 0,
  goal: d => str(d.text) && ['day', 'week', 'month'].includes(d.period as string) && str(d.key),
  plan: d => str(d.title) && str(d.day),
};

export class Keeper {
  now = Date.now();
  zone = '';
  c!: Rules;
  private rows = new Map<string, Row>();
  private LocalDate!: ReturnType<typeof zonedDate>;
  constructor(readonly db: Db) {}

  // Loads the records, and works out the time zone unless the tool doesn't need one.
  async open(zone?: string, needsZone = true) {
    if (zone !== undefined && !isZone(zone)) throw new ToolError('bad_time_zone', 'That isn’t a time zone name. Use one like Europe/London or Asia/Kolkata.');
    await this.load();
    const saved = this.get(FIXED.settings, 'settings')?.zone;
    this.zone = zone || (isZone(saved) ? saved as string : '');
    if (!this.zone && needsZone) throw new ToolError('time_zone_needed', 'Keeper doesn’t know this person’s time zone yet, so it can’t tell which day it is for them. Ask where they are, then call again with time_zone set to a name like Europe/London. Opening the Keeper site while signed in also saves it.');
    if (this.zone) {
      this.LocalDate = zonedDate(this.zone);
      this.c = rules(this.LocalDate) as unknown as Rules;
    }
    return this;
  }
  async load() { this.rows = await this.db.all(); this.now = Date.now(); }

  get today() { return this.c.dayKey(this.now); }
  // Local time with its offset, such as 2026-12-31T14:05:00+05:30.
  iso(ts: number) {
    const local = new this.LocalDate(ts).local, off = Math.round((local.getTime() - ts) / 60_000), abs = Math.abs(off), two = (n: number) => String(n).padStart(2, '0');
    return `${local.toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
  }

  all<T = Data & { id: string }>(kind: Kind): T[] {
    return [...this.rows.values()].filter(r => r.kind === kind && (VALID[kind]?.(r.data) ?? true)).map(r => ({ ...r.data, id: r.id }) as T);
  }
  get<T = Data & { id: string }>(id: string, kind: Kind): T | null {
    const r = this.rows.get(id);
    return r?.kind === kind && (VALID[kind]?.(r.data) ?? true) ? { ...r.data, id } as T : null;
  }
  savedOrder(id: string) { return this.rows.get(id)?.rev ?? Infinity; } // lower was saved first
  get sessions() { return this.all<Session>('session'); }
  get goals() { return this.all<Goal>('goal').sort((a, b) => a.made - b.made); }
  get plans() { return this.all<Plan>('plan'); }
  get settings(): Settings {
    const s = this.get(FIXED.settings, 'settings') || {} as Data, d = this.c.DEFAULTS;
    const clock = (v: unknown, or: string) => str(v) && CLOCK.test(v) ? v : or, target = (v: unknown, or: number) => num(v) && v > 0 ? v : or;
    return { dayStart: clock(s.dayStart, d.dayStart), dayEnd: clock(s.dayEnd, d.dayEnd), day: target(s.day, d.day), week: target(s.week, d.week), month: target(s.month, d.month) };
  }
  get ladder() {
    const set = this.get<{ id: string; minutes: number; at: number }>(FIXED.length, 'length');
    return this.c.ladder(this.sessions, this.now, set && num(set.minutes) && num(set.at) ? set : null);
  }
  get friendName() { const n = this.get(FIXED.friends, 'profile')?.name; return str(n) ? n : ''; }
  // The same merge as me() in app.js.
  get me(): { name: string; avatar: string } {
    const { id: _, ...mine } = this.get(FIXED.me, 'profile') || { id: '' }, m = { name: this.friendName, avatar: 'keeper', ...mine };
    return { name: str(m.name) ? m.name : '', avatar: str(m.avatar) ? m.avatar : 'keeper' };
  }

  // Adds a record. With an id that was used before, gives back the one already there instead of a second.
  async create<T>(kind: Kind, id: string | undefined, data: Data): Promise<{ item: T; created: boolean }> {
    if (id && Object.values(FIXED).includes(id as never)) throw new ToolError('id_taken', 'That id is reserved. Leave id out, or use a new random one.');
    const key = id || crypto.randomUUID(), row = await this.db.insert(kind, key, data);
    if (row) { this.rows.set(key, row); return { item: { ...row.data, id: key } as T, created: true }; }
    const old = await this.db.one(key);
    if (!old || old.deleted || old.kind !== kind) throw new ToolError('id_taken', 'That id belongs to something else, or to something since removed. Use a new one.');
    this.rows.set(key, old);
    return { item: { ...old.data, id: key } as T, created: false };
  }
  // Merges what `patch` returns into the record. If another device changed something meanwhile, everything is read
  // again and `patch` runs again, so its checks always see current records. It may throw, or return null to leave it be.
  async change(kind: Kind, id: string, patch: (now: (Data & { id: string }) | null) => Data | null, orCreate = false): Promise<void> {
    let first = true;
    await this.db.retry(async () => {
      if (!first) await this.load();
      first = false;
      const old = this.rows.get(id), p = patch(this.get(id, kind));
      if (!p) return true;
      if (old) {
        if (old.kind !== kind) throw new ToolError('not_found', 'There is nothing with that id. List the items again to get current ids.');
        // Writing the same values again would give the row a newer time, and beat an edit still on its way from a device.
        if (Object.entries(p).every(([key, v]) => Object.is(old.data[key], v))) return true;
        return this.kept(await this.db.replace(old, { kind, data: { ...old.data, ...p }, deleted: false }));
      }
      if (!orCreate) throw new ToolError('not_found', 'There is nothing with that id. It may have been removed on another device. List the items again to get current ids.');
      // A fixed record such as settings: new, or removed earlier.
      const gone = await this.db.one(id);
      return this.kept(gone ? gone.deleted ? await this.db.replace(gone, { kind, data: p, deleted: false }) : null : await this.db.insert(kind, id, p));
    });
  }
  // Marks a record as deleted, as the site does. Users can't delete rows. False if it was already gone.
  async remove(kind: Kind, id: string, check?: (now: (Data & { id: string }) | null) => void): Promise<boolean> {
    let first = true;
    return await this.db.retry(async () => {
      if (!first) await this.load();
      first = false;
      const old = this.rows.get(id);
      if (!old || old.kind !== kind) {
        const gone = await this.db.one(id);
        if (gone?.deleted && gone.kind === kind) return false;
        if (gone?.kind === kind) return undefined; // appeared since we read
        throw new ToolError('not_found', 'There is nothing with that id. List the items again to get current ids.');
      }
      check?.(this.get(id, kind));
      if (!await this.db.replace(old, { kind, data: {}, deleted: true })) return undefined;
      this.rows.delete(id);
      return true;
    });
  }
  private kept(row: Row | null) {
    if (!row) return undefined;
    this.rows.set(row.id, row);
    return true;
  }

  // Sends friends the new numbers, but only for people who joined Friends. Same four values as publish() in friends.js.
  // Reads everything again first, so a change made elsewhere at the same time isn't left out.
  async publish(): Promise<FriendsUpdate> {
    if (!this.friendName) return 'not_joined';
    try { await this.load(); if (!this.friendName) return 'not_joined'; await this.saveFriend(this.friendName); return 'updated'; } catch (e) {
      console.error('publish', e instanceof ToolError ? e.code : 'error');
      return 'failed'; // the change itself is saved, and an open Keeper page will send the numbers later
    }
  }
  async saveFriend(name: string) {
    await this.db.rpc('friend_save', { p_name: name, p_minutes: this.ladder.minutes, p_target: this.settings.day, p_days: this.c.sharedDays(this.c.minutesByDay(this.sessions, this.now), this.today) });
  }
}
