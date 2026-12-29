// Sign-in and two-way sync with Supabase over its plain web API.
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';
import * as store from './store.js';

const URL_ = SUPABASE_URL.replace(/\/+$/, '');
export const configured = !!(URL_ && SUPABASE_KEY);
const AUTH = 'lh:auth', OWNER = 'lh:owner', CURSOR = 'lh:cursor';
const OVERLAP = 50, PAGE = 500; // re-read a few recent rows in case two devices saved at the same moment

const auth = () => { try { return JSON.parse(localStorage.getItem(AUTH)); } catch { return null; } };
export const user = () => auth()?.email || null;
export const signupName = () => auth()?.username || '';

let state = 'idle', timer, busy = false, again = false;
const listeners = new Set();
export const onState = f => listeners.add(f);
export const getState = () => !configured ? 'local' : !auth() ? 'signedout' : state;
const set = s => { state = s; listeners.forEach(f => f()); };

async function call(path, { token, ...opts } = {}) {
  const res = await fetch(URL_ + path, {
    ...opts,
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...opts.headers },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(body?.msg || body?.error_description || body?.message || `Server error ${res.status}`), { status: res.status, code: body?.code });
  return body;
}

function keep(s) {
  localStorage.setItem(AUTH, JSON.stringify({
    access: s.access_token, refresh: s.refresh_token, email: s.user.email, uid: s.user.id, username: s.user.user_metadata?.username || '',
    expires: Date.now() + (s.expires_in - 60) * 1000,
  }));
}
async function token() {
  const a = auth();
  if (!a) return null;
  if (Date.now() < a.expires) return a.access;
  try {
    keep(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: a.refresh }) }));
  } catch (e) {
    const now = auth();
    if (now && now.refresh !== a.refresh) return now.access; // another tab renewed it first
    if (e.status === 400 || e.status === 401 || e.status === 403) localStorage.removeItem(AUTH);
    throw e;
  }
  return auth().access;
}

// Returns 'ok', or 'confirm' when Supabase has emailed a confirmation link.
export async function signIn(email, password, create, username) {
  const s = await call(create ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password, ...(create && { data: { username } }) }) });
  if (!s.access_token) return 'confirm';
  const owner = localStorage.getItem(OWNER);
  if (owner && owner !== s.user.id) {
    if (!store.isEmpty() && !confirm('This browser holds records from a different account. Remove them from this browser and continue?')) throw new Error('Sign-in cancelled.');
    store.wipe();
  }
  if (owner !== s.user.id) localStorage.removeItem(CURSOR);
  localStorage.setItem(OWNER, s.user.id);
  keep(s);
  await sync();
  return 'ok';
}
export function signOut() {
  const a = auth();
  localStorage.removeItem(AUTH);
  if (a) call('/auth/v1/logout?scope=local', { method: 'POST', token: a.access }).catch(() => {});
  set('idle');
}

export async function sync() {
  if (!configured || !auth()) return;
  if (busy) { again = true; return; }
  busy = true;
  set('syncing');
  try {
    const t = await token();
    const out = store.dirty();
    for (let i = 0; i < out.length; i += PAGE) {
      const part = out.slice(i, i + PAGE);
      await call('/rest/v1/records?on_conflict=user_id,id', {
        method: 'POST', token: t,
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(part.map(r => ({ id: r.id, kind: r.kind, data: r.data, updated_at: r.updatedAt, deleted: r.deleted }))),
      });
      store.clean(part);
    }
    let from = Math.max(0, Number(localStorage.getItem(CURSOR) || 0) - OVERLAP), rows;
    do {
      rows = await call(`/rest/v1/records?select=id,kind,data,updated_at,deleted,rev&rev=gt.${from}&order=rev.asc&limit=${PAGE}`, { token: t });
      store.merge(rows.map(r => ({ id: r.id, kind: r.kind, data: r.data, updatedAt: r.updated_at, deleted: r.deleted })));
      if (rows.length) from = rows.at(-1).rev;
      localStorage.setItem(CURSOR, Math.max(from, Number(localStorage.getItem(CURSOR) || 0)));
    } while (rows.length === PAGE);
    set('synced');
  } catch (e) {
    if (e.status === 401) { const a = auth(); if (a) localStorage.setItem(AUTH, JSON.stringify({ ...a, expires: 0 })); }
    console.warn('Sync failed:', e.message);
    set(e.status ? 'error' : 'offline');
  } finally {
    busy = false;
    if (again) { again = false; soon(); }
  }
}
export const rpc = async (name, args = {}) => call('/rest/v1/rpc/' + name, { method: 'POST', token: await token(), body: JSON.stringify(args) });
export function soon(ms = 600) { clearTimeout(timer); timer = setTimeout(sync, ms); }

store.onChange(local => { if (local) soon(); });
addEventListener('online', () => soon(0));
document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(0); });
setInterval(() => { if (!document.hidden) sync(); }, 20_000);
sync();
