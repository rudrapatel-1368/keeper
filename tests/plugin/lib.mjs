// Helpers for the plugin tests: invented accounts, a real OAuth sign-in, and tool calls. Local stack only.
import { createHash, createPrivateKey, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIR, sql } from './stack.mjs';

export { sql };
export const { API, SITE, KEY } = JSON.parse(readFileSync(join(DIR, 'stack.json'), 'utf8'));
if (!/^http:\/\/127\.0\.0\.1:/.test(API)) throw new Error('These tests only run against the local stack.');
export const MCP = `${API}/functions/v1/keeper-mcp`;
const CALL = process.env.KEEPER_MCP || MCP; // another copy of the server, while working on a tool
export const MIN = 60_000;

export async function http(path, { token, body, form, method, headers } = {}) {
  const res = await fetch(path.startsWith('http') ? path : API + path, {
    method: method || (body !== undefined || form ? 'POST' : 'GET'), redirect: 'manual',
    headers: { apikey: KEY, ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    body: form ? new URLSearchParams(form) : body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}

// ---- accounts and sign-in
export async function newUser(name = 'Test') {
  const email = `${name.toLowerCase().replace(/\W/g, '')}-${randomUUID().slice(0, 8)}@example.com`, password = 'test-' + randomUUID();
  const { json } = await http('/auth/v1/signup', { body: { email, password, data: { username: name } } });
  if (!json?.access_token) throw new Error('Sign-up failed: ' + JSON.stringify(json));
  return { id: json.user.id, email, password, token: json.access_token, session: json };
}
export const register = (redirect = 'https://claude.ai/api/mcp/auth_callback', name = 'Claude') =>
  http('/auth/v1/oauth/clients/register', { body: { client_name: name, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' } });
// Starts a request as an app would. Gives back what the app keeps and the consent page's address.
export async function authorize({ clientId, redirect = 'https://claude.ai/api/mcp/auth_callback' } = {}) {
  const client = clientId || (await register(redirect)).json.client_id, verifier = randomBytes(48).toString('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, state: 'st', resource: MCP, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  const r = await http('/auth/v1/oauth/authorize?' + q), to = r.headers.get('location');
  return { client, redirect, verifier, status: r.status, page: to, id: to && new URL(to).searchParams.get('authorization_id') };
}
export const exchange = (a, code) => http('/auth/v1/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: a.client, redirect_uri: a.redirect, code_verifier: a.verifier } });
// The whole sign-in, with the person pressing Allow.
export async function connect(user, opts) {
  const a = await authorize(opts), details = await http('/auth/v1/oauth/authorizations/' + a.id, { token: user.token });
  const back = details.json.redirect_url || (await http(`/auth/v1/oauth/authorizations/${a.id}/consent`, { token: user.token, body: { action: 'approve' } })).json.redirect_url;
  const { json } = await exchange(a, new URL(back).searchParams.get('code'));
  if (!json.access_token) throw new Error('No token: ' + JSON.stringify(json));
  return { ...a, token: json.access_token, refresh: json.refresh_token };
}
export const claimsOf = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
// A token signed with the local stack's own key, with some claims changed.
export function mint(token, changes) {
  const [jwk] = JSON.parse(readFileSync(join(DIR, 'supabase/signing_keys.json'), 'utf8')), b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claims = { ...claimsOf(token), ...changes };
  for (const k in claims) if (claims[k] === undefined) delete claims[k];
  const text = b64({ alg: 'ES256', typ: 'JWT', kid: jwk.kid }) + '.' + b64(claims);
  return text + '.' + sign('sha256', Buffer.from(text), { key: createPrivateKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }).toString('base64url');
}

// ---- tools
export async function rpc(token, method, params = {}) {
  const send = () => http(CALL, { token, body: { jsonrpc: '2.0', id: 1, method, params }, headers: { Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' } });
  const r = await send();
  // The local runtime replaces a worker after 1 to 2 seconds of processing in total, which hundreds of quick tests reach, and
  // drops what it was doing. This text is the runtime's own, never the function's. It's retried once, and always reported.
  if (r.status !== 500 || !r.text.includes('Request failed due to an internal server error')) return r;
  console.warn(`The local runtime dropped a request (${params.name || method}). Trying once more.`);
  return send();
}
const parse = r => r.json || JSON.parse(r.text.split('\n').filter(l => l.startsWith('data: ')).at(-1)?.slice(6) || 'null');
export const listTools = async token => parse(await rpc(token, 'tools/list')).result.tools;
// { ok, data } when it worked, { ok: false, error } when the tool explained a problem.
export async function call(token, name, args = {}) {
  const r = await rpc(token, 'tools/call', { name, arguments: args }), m = parse(r);
  if (!m?.result) return { ok: false, status: r.status, error: m?.error?.message || r.text };
  return m.result.isError ? { ok: false, error: m.result.content[0].text } : { ok: true, data: m.result.structuredContent };
}

// ---- records, written the way the site writes them
export const records = async (user, query = '') => (await http('/rest/v1/records?select=*&order=rev.asc' + query, { token: user.token })).json;
export const record = async (user, id) => (await records(user, `&id=eq.${encodeURIComponent(id)}`))[0] || null;
export async function put(user, kind, id, data, updated_at = Date.now(), deleted = false) {
  const r = await http('/rest/v1/records?on_conflict=user_id,id', { token: user.token, body: [{ id, kind, data, updated_at, deleted }], headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
  if (r.status >= 300) throw new Error('put: ' + r.text);
}
// A signed-up, connected account whose time zone is saved, as the site saves it.
export async function ready(name, zone = 'Europe/London') {
  const user = await newUser(name);
  if (zone) await put(user, 'settings', 'settings', { zone });
  const app = await connect(user);
  return { ...user, app: app.token, connection: app, call: (tool, args) => call(app.token, tool, args) };
}
// A finished session some minutes ago.
export const finished = (user, minutesAgo, minutes = 15, more = {}) => {
  const id = randomUUID();
  return put(user, 'session', id, { start: Date.now() - minutesAgo * MIN, minutes, title: '', planId: null, stoppedAt: null, ask: true, counted: true, ...more }).then(() => id);
};
