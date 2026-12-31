// Sign-in, token checks, what a connected app can reach, and two accounts kept apart. Local stack only.
//   node --test tests/plugin/signin.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHmac, createPublicKey, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { API, KEY, MCP, MIN, authorize, call, claimsOf, connect, exchange, finished, http, listTools, mint, newUser, put, ready, records, register, rpc, sql } from './lib.mjs';
import { DIR } from './stack.mjs';

const started = new Date(Date.now() - 2000).toISOString();
const AUTH = API + '/auth/v1';
const JWT = /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/;
const secrets = new Set(); // every token and record text used here, for the log check at the end
const ok = r => assert.equal(r.status, 200, r.text);
const list = token => rpc(token, 'tools/list');
const account = async name => { const u = await ready(name); for (const s of [u.token, u.app, u.connection.refresh]) secrets.add(s); return u; };
const consent = (user, id, action) => http(`/auth/v1/oauth/authorizations/${id}/consent`, { token: user.token, body: { action } });
const details = (user, id) => http('/auth/v1/oauth/authorizations/' + id, { token: user.token });
const refreshGrant = app => http('/auth/v1/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: app.refresh, client_id: app.client } });

async function refused(token, label) {
  const r = await list(token);
  assert.equal(r.status, 401, `${label}: ${r.status} ${r.text.slice(0, 200)}`);
  assert.match(r.headers.get('www-authenticate') || '', /^Bearer .*error="invalid_token"/, label);
  assert.ok(!JWT.test(r.text) && (!token || !r.text.includes(token)), `${label}: the refusal repeats a token`);
  // and calling a tool directly is refused too
  assert.equal((await rpc(token, 'tools/call', { name: 'get_status', arguments: {} })).status, 401, label);
}

describe('sign-in and access', { concurrency: true }, () => {
  test('discovery: from a 401 to the authorization server, with S256', async () => {
    const r = await http(MCP, { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    assert.equal(r.status, 401);
    const url = r.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1];
    assert.ok(!r.headers.get('www-authenticate').includes('invalid_token'), 'no token was sent, so none is invalid');
    const meta = await http(url);
    ok(meta);
    assert.equal(meta.json.resource, MCP);
    const issuer = new URL(meta.json.authorization_servers[0]), path = issuer.pathname.replace(/\/$/, '');
    // The three places the MCP specification tells a client to look, in order.
    const places = [`${issuer.origin}/.well-known/oauth-authorization-server${path}`, `${issuer.origin}/.well-known/openid-configuration${path}`, `${issuer.origin}${path}/.well-known/openid-configuration`];
    let found = null;
    for (const p of places) { const m = await http(p); if (m.status === 200 && m.json?.authorization_endpoint) { found = m.json; break; } }
    assert.ok(found, 'no authorization server metadata at ' + places.join(', '));
    assert.equal(found.issuer, meta.json.authorization_servers[0]);
    for (const k of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) assert.ok(found[k], k);
    assert.ok(found.code_challenge_methods_supported.includes('S256'));
  });

  test('whole flow: register, authorize, details, allow, exchange, call a tool, refresh', async () => {
    const user = await newUser('Flow');
    await put(user, 'settings', 'settings', { zone: 'Europe/London' });
    const reg = await register('https://claude.ai/api/mcp/auth_callback', 'Flow app');
    assert.ok(reg.status < 300 && reg.json.client_id, reg.text);
    const a = await authorize({ clientId: reg.json.client_id });
    assert.equal(a.status, 302);
    assert.match(a.page, /\/connect\.html\?authorization_id=/);
    const d = await details(user, a.id);
    ok(d);
    assert.equal(d.json.client.name, 'Flow app');
    const yes = await consent(user, a.id, 'approve');
    ok(yes);
    const back = new URL(yes.json.redirect_url);
    assert.equal(back.origin + back.pathname, a.redirect);
    assert.equal(back.searchParams.get('state'), 'st');
    const t = await exchange(a, back.searchParams.get('code'));
    ok(t);
    const first = await call(t.json.access_token, 'get_status');
    assert.ok(first.ok, first.error);
    const again = await refreshGrant({ refresh: t.json.refresh_token, client: a.client });
    ok(again);
    assert.equal(claimsOf(again.json.access_token).aud, MCP);
    const second = await call(again.json.access_token, 'get_status');
    assert.ok(second.ok, second.error);
  });

  test('deny gives access_denied and no code', async () => {
    const user = await newUser('Deny'), a = await authorize();
    ok(await details(user, a.id));
    const no = await consent(user, a.id, 'deny');
    ok(no);
    const q = new URL(no.json.redirect_url).searchParams;
    assert.equal(q.get('error'), 'access_denied');
    assert.equal(q.get('code'), null);
  });

  test('wrong PKCE verifier, reused code and unregistered return address fail', async () => {
    const user = await newUser('Pkce');
    const code = async a => { await details(user, a.id); return new URL((await consent(user, a.id, 'approve')).json.redirect_url).searchParams.get('code'); };
    const a = await authorize();
    const wrong = await exchange({ ...a, verifier: randomBytes(48).toString('base64url') }, await code(a));
    assert.ok(wrong.status >= 400 && !wrong.json.access_token, wrong.text);
    const b = await authorize(), c = await code(b);
    ok(await exchange(b, c));
    const reused = await exchange(b, c);
    assert.ok(reused.status >= 400 && !reused.json.access_token, reused.text);
    const reg = (await register()).json;
    const other = await authorize({ clientId: reg.client_id, redirect: 'https://evil.example/callback' });
    assert.ok(other.status >= 400 && !other.page, `${other.status} ${other.page}`);
  });

  // Supabase compares return addresses exactly, port included.
  for (const host of ['localhost', '127.0.0.1']) for (const port of [43111, 52999]) {
    test(`http://${host}:${port}/callback works when registered, and another port is refused`, async () => {
      const user = await newUser('Port'), redirect = `http://${host}:${port}/callback`;
      const reg = await register(redirect);
      assert.ok(reg.json.client_id, reg.text);
      const app = await connect(user, { clientId: reg.json.client_id, redirect });
      ok(await list(app.token));
      const other = await authorize({ clientId: reg.json.client_id, redirect: `http://${host}:${port + 1}/callback` });
      assert.ok(other.status >= 400 && !other.page, `another port gave ${other.status} ${other.page}`);
    });
  }

  test('the hook: site tokens keep aud "authenticated" and still work; OAuth tokens name the server', async () => {
    const u = await account('Hook');
    assert.equal(claimsOf(u.token).aud, 'authenticated');
    assert.equal(claimsOf(u.token).client_id, undefined);
    assert.equal(claimsOf(u.app).aud, MCP);
    ok(await http('/rest/v1/records?select=id', { token: u.token }));
    const r = await http('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: u.session.refresh_token } });
    ok(r);
    assert.equal(claimsOf(r.json.access_token).aud, 'authenticated');
    ok(await http('/rest/v1/records?select=id', { token: r.json.access_token }));
  });

  test('tokens that are not for this server are refused', async t => {
    const u = await account('Forge'), now = Math.floor(Date.now() / 1000);
    ok(await list(mint(u.app, {}))); // the control: a re-signed token with nothing changed is accepted
    const [head, body, sig] = u.app.split('.'), b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const hs = key => { const text = b64({ alg: 'HS256', typ: 'JWT', kid: JSON.parse(Buffer.from(head, 'base64url')).kid }) + '.' + body; return text + '.' + createHmac('sha256', key).update(text).digest('base64url'); };
    const [jwk] = JSON.parse(readFileSync(join(DIR, 'supabase/signing_keys.json'), 'utf8')), { d, key_ops, ...pub } = jwk;
    const pem = createPublicKey({ key: pub, format: 'jwk' }).export({ type: 'spki', format: 'pem' });
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    const cases = {
      expired: mint(u.app, { exp: now - 120, iat: now - 3720 }),
      'another audience': mint(u.app, { aud: `${API}/functions/v1/other` }),
      'audience authenticated': mint(u.app, { aud: 'authenticated' }),
      'audience array without ours': mint(u.app, { aud: ['authenticated', 'https://example.com'] }),
      'no audience': mint(u.app, { aud: undefined }),
      'wrong issuer': mint(u.app, { iss: 'https://example.com/auth/v1' }),
      'no client_id': mint(u.app, { client_id: undefined }),
      'no exp': mint(u.app, { exp: undefined }),
      'role anon': mint(u.app, { role: 'anon' }),
      'role service_role': mint(u.app, { role: 'service_role' }),
      'changed signature': `${head}.${body}.${flipped}`,
      'changed claims': `${head}.${b64({ ...claimsOf(u.app), sub: randomUUID() })}.${sig}`,
      'alg none, empty signature': `${b64({ alg: 'none', typ: 'JWT' })}.${body}.`,
      'alg none': `${b64({ alg: 'none', typ: 'JWT' })}.${body}.x`,
      'HS256 with the publishable key': hs(KEY),
      'HS256 with the public JWK': hs(JSON.stringify(pub)),
      'HS256 with the public PEM': hs(pem),
      'the site’s own token': u.token,
      'the refresh token': u.connection.refresh,
      garbage: 'not-a-token',
      'garbage in three parts': 'aaa.bbb.ccc',
    };
    for (const [label, token] of Object.entries(cases)) await t.test(label, () => refused(token, label));
  });

  test('the publishable, anon, secret and service_role keys are refused', async () => {
    const [bin, ...pre] = (process.env.SUPABASE_BIN || 'supabase').split(' ');
    const status = JSON.parse(execFileSync(bin, [...pre, 'status', '-o', 'json', '--workdir', DIR], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    for (const name of ['PUBLISHABLE_KEY', 'ANON_KEY', 'SECRET_KEY', 'SERVICE_ROLE_KEY']) {
      assert.ok(status[name], name + ' missing from supabase status');
      await refused(status[name], name);
    }
  });

  test('a deleted session, a logged-out session and a deleted account are refused at once', async () => {
    const [a, b, c] = await Promise.all(['Gone', 'Out', 'Deleted'].map(account));
    for (const u of [a, b, c]) ok(await list(u.app));
    sql(`delete from auth.sessions where id = '${claimsOf(a.app).session_id}';`);
    await refused(a.app, 'deleted session');
    const out = await http('/auth/v1/logout?scope=global', { token: b.token, method: 'POST' });
    assert.ok(out.status < 300, out.text);
    await refused(b.app, 'logged out everywhere');
    sql(`delete from auth.users where id = '${c.id}';`);
    await refused(c.app, 'deleted account');
  });

  test('disconnecting an app works straight away, and only for that app', async () => {
    const u = await account('Disconnect'), second = await connect(u);
    ok(await list(u.app));
    const r = await http('/auth/v1/user/oauth/grants?client_id=' + u.connection.client, { token: u.token, method: 'DELETE' });
    assert.ok(r.status < 300, r.text);
    await refused(u.app, 'disconnected');
    const again = await refreshGrant(u.connection);
    assert.ok(again.status >= 400 && !again.json.access_token, again.text);
    ok(await list(second.token));
  });

  test('an OAuth token used directly on the database and on auth', async () => {
    const u = await account('Direct'), other = await account('Bystander');
    await put(u, 'plan', 'mine-plan', { title: 'x', day: '2026-01-01', time: '', done: false, made: 1 });
    await put(u, 'promise', 'old-promise', { text: 'old promise' });
    await put(u, 'drift', 'old-drift', { text: 'old drift' });
    await put(other, 'plan', 'theirs', { title: 'theirs', day: '2026-01-01', time: '', done: false, made: 1 });
    const everything = () => records(u);
    const before = await everything(), app = { token: u.app };

    const seen = await http('/rest/v1/records?select=*', app);
    ok(seen);
    assert.deepEqual(seen.json.map(r => r.id).sort(), ['mine-plan', 'settings']);
    assert.ok(seen.json.every(r => r.user_id === u.id));
    for (const q of [`user_id=eq.${other.id}`, 'kind=in.(promise,drift)', 'id=in.(old-promise,old-drift,theirs)']) assert.deepEqual((await http('/rest/v1/records?select=*&' + q, app)).json, [], q);

    for (const kind of ['promise', 'drift', 'anything']) {
      const r = await http('/rest/v1/records', { ...app, body: { id: 'new-' + kind, kind, data: {}, updated_at: Date.now() } });
      assert.ok(r.status >= 400, `inserted a ${kind}: ${r.status}`);
    }
    const forOther = await http('/rest/v1/records', { ...app, body: { user_id: other.id, id: 'planted', kind: 'plan', data: {}, updated_at: Date.now() } });
    assert.ok(forOther.status >= 400, 'inserted into another account');
    // turning a current record into an old kind, or giving it away
    for (const body of [{ kind: 'promise' }, { user_id: other.id }]) {
      const r = await http('/rest/v1/records?id=eq.mine-plan', { ...app, method: 'PATCH', body: { ...body, updated_at: Date.now() + 1000 } });
      assert.ok(r.status >= 400, JSON.stringify(body) + ' ' + r.status);
    }
    const touched = await http('/rest/v1/records?id=in.(old-promise,old-drift)', { ...app, method: 'PATCH', body: { data: {}, updated_at: Date.now() + 1000 }, headers: { Prefer: 'return=representation' } });
    assert.ok(touched.status >= 400 || touched.json.length === 0, touched.text);
    for (const q of ['id=eq.mine-plan', 'id=not.is.null']) await http('/rest/v1/records?' + q, { ...app, method: 'DELETE' });
    assert.deepEqual(await everything(), before, 'a row was deleted or changed');

    const email = `taken-${randomUUID().slice(0, 8)}@example.com`, password = 'new-' + randomUUID();
    for (const body of [{ email }, { password }]) {
      const r = await http('/auth/v1/user', { ...app, method: 'PUT', body });
      assert.ok(r.status >= 400, `changed ${Object.keys(body)}: ${r.status}`);
    }
    const login = (e, p) => http('/auth/v1/token?grant_type=password', { body: { email: e, password: p } });
    ok(await login(u.email, u.password));
    assert.ok((await login(u.email, password)).status >= 400);
    assert.equal((await http('/auth/v1/user', { token: u.token })).json.email, u.email);
  });

  test('an OAuth token can’t save an edit time that would break the site’s sync', async () => {
    const u = await account('Far'), path = '/rest/v1/records?id=eq.far', body = t => ({ id: 'far', kind: 'goal', data: {}, updated_at: t });
    ok(await http('/rest/v1/records', { token: u.token, body: body(1) }).then(r => ({ ...r, status: r.status === 201 ? 200 : r.status })));
    for (const t of ['9223372036854775807', '4102444800000']) {
      const r = await fetch(API + path, { method: 'PATCH', headers: { apikey: KEY, Authorization: 'Bearer ' + u.app, 'Content-Type': 'application/json' }, body: `{"updated_at":${t}}` });
      assert.equal(r.status, 403, t);
    }
    assert.equal((await records(u, '&id=eq.far'))[0].updated_at, 1);
    const fine = await http(path, { method: 'PATCH', token: u.app, body: { updated_at: Date.now() } });
    assert.ok(fine.status < 300, fine.text);
  });
  test('every tool: one account cannot read or change another’s things', async t => {
    const [a, b] = await Promise.all([account('Alice'), account('Bella')]);
    const mark = 'SECRETA-' + randomUUID().slice(0, 8), text = k => `${mark} ${k}`;
    secrets.add(mark);
    const must = async (user, name, args) => { const r = await user.call(name, args); assert.ok(r.ok, name + ': ' + r.error); return r.data; };
    const goal = (await must(a, 'add_goal', { text: text('goal'), period: 'day' })).goal.id;
    const plan = (await must(a, 'add_plan', { title: text('plan') })).plan.id;
    const done = await finished(a, 300, 15, { title: text('done') });
    const waiting = await finished(a, 100, 15, { title: text('waiting'), counted: false });
    const running = await finished(a, 1, 60, { title: text('running'), counted: false });
    await must(a, 'update_profile', { name: text('me').slice(-24), icon: 'whale' });
    await must(a, 'join_friends', {});
    await must(b, 'join_friends', { name: 'Bella' });
    const aIds = [a.id, goal, plan, done, waiting, running];
    const aRows = await records(a);
    const board = async user => (await http('/rest/v1/rpc/friend_board', { token: user.token, body: {} })).json;
    const aBoard = await board(a), aCode = aBoard.find(r => r.state === 'me').code;
    const aName = aBoard.find(r => r.state === 'me').name;

    // Every attempt B makes, while none of A's ids exists in B's own account.
    const tries = {
      get_status: [{}], get_history: [{}, { from: '2026-01-01' }], get_settings: [{}], get_profile: [{}],
      list_goals: [{}], list_plans: [{}],
      start_session: [{ plan_id: plan }],
      pause_session: [{ session_id: running }, {}], resume_session: [{ session_id: running }, {}],
      stop_session: [{ session_id: running }, { session_id: waiting }, {}],
      resolve_session: [{ session_id: waiting, finished: true }, { session_id: waiting, finished: false }, { session_id: done, finished: false }],
      remove_session: [{ session_id: done }, { session_id: waiting }, { session_id: running }],
      set_session_length: [{ minutes: 45 }],
      add_goal: [{ text: 'mine', period: 'day' }],
      update_goal: [{ goal_id: goal, text: 'taken', done: true }], remove_goal: [{ goal_id: goal }],
      add_plan: [{ title: 'mine' }],
      update_plan: [{ plan_id: plan, title: 'taken', done: true }], remove_plan: [{ plan_id: plan }],
      update_settings: [{ daily_target_minutes: 500, day_start: '07:00' }], update_profile: [{ name: 'Mallory', icon: 'crab' }],
      get_leaderboard: [{ include_days: true }], list_friend_requests: [{}], join_friends: [{}],
      add_friend: [{ code: a.id.slice(0, 16) }],
      answer_friend_request: [{ person_id: a.id, accept: true }, { person_id: a.id, accept: false }],
      remove_friend: [{ person_id: a.id }],
      leave_friends: [{}],
    };
    const names = (await listTools(b.app)).map(x => x.name);
    assert.deepEqual(Object.keys(tries).sort(), names.sort(), 'every tool needs an attempt here');
    const attempt = async (name, args, ids) => {
      const got = JSON.stringify(await b.call(name, args));
      for (const id of ids) assert.ok(!got.includes(id), `${name} gave B A’s id: ${got.slice(0, 300)}`);
      for (const s of [mark, aCode, aName, aCode.slice(0, 5) + '-' + aCode.slice(5)]) assert.ok(!got.includes(s), `${name} gave B A’s text or code: ${got.slice(0, 300)}`);
      assert.ok(!JWT.test(got), name);
    };
    const untouched = async name => {
      assert.equal(JSON.stringify(await records(a)), JSON.stringify(aRows), name + ' changed A’s records');
      assert.equal(JSON.stringify(await board(a)), JSON.stringify(aBoard), name + ' changed A’s friends');
    };
    // leave_friends is last in the list, so the other friend tools run while B is in Friends.
    for (const [name, attempts] of Object.entries(tries)) await t.test(name, async () => {
      for (const args of attempts) await attempt(name, args, aIds);
      await untouched(name);
    });
    // Ids are only unique per account: B may create rows with A's ids, and then change B's own copies.
    await t.test('the same ids in B’s own account', async () => {
      await b.call('stop_session', {});
      for (const [name, args] of [['add_goal', { text: 'mine', period: 'day', id: goal }], ['add_plan', { title: 'mine', id: plan }], ['start_session', { id: running }]]) {
        await attempt(name, args, [a.id]);
        await untouched(name);
      }
      for (const name of ['pause_session', 'resume_session', 'stop_session', 'update_goal', 'remove_goal', 'update_plan', 'remove_plan']) {
        for (const args of tries[name]) await attempt(name, args, [a.id]);
        await untouched(name);
      }
      assert.ok((await records(b)).some(r => r.id === goal), 'B really had a row with A’s id');
    });
  });

  test('wrong methods, a large body and broken JSON', async () => {
    const u = await account('Other');
    for (const method of ['GET', 'DELETE']) assert.equal((await http(MCP, { token: u.app, method })).status, 405, method);
    const send = body => fetch(MCP, { method: 'POST', headers: { Authorization: `Bearer ${u.app}`, apikey: KEY, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body }).then(async r => ({ status: r.status, text: await r.text() }));
    const big = await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_goal', arguments: { period: 'day', text: 'x'.repeat(150_000) } } }));
    assert.ok(big.status >= 400 && big.status < 500, `${big.status} ${big.text.slice(0, 200)}`);
    for (const body of ['{not json', '', '[]', 'null', '"x"', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: null })]) {
      const r = await send(body);
      assert.ok(r.status < 500, `${JSON.stringify(body)}: ${r.status} ${r.text.slice(0, 200)}`);
      assert.ok(!JWT.test(r.text) && !/at file:|\.ts:\d/.test(r.text), r.text);
    }
    ok(await list(u.app));
    assert.equal((await records(u)).filter(r => r.kind === 'goal').length, 0);
  });

  test('30 parallel requests from two users never mix data', async () => {
    const users = await Promise.all(['ParallelOne', 'ParallelTwo'].map(account));
    const marks = users.map((_, i) => `PAR${i}-${randomUUID().slice(0, 8)}`);
    marks.forEach(m => secrets.add(m));
    await Promise.all(users.map((u, i) => u.call('add_goal', { text: marks[i] + ' seed', period: 'day' })));
    const results = await Promise.all(Array.from({ length: 30 }, (_, n) => {
      const i = n % 2, u = users[i];
      const [tool, args] = n % 6 < 2 ? ['add_plan', { title: `${marks[i]} ${n}` }] : n % 6 < 4 ? ['list_goals', {}] : ['list_plans', {}];
      return u.call(tool, args).then(r => ({ i, n, tool, r }));
    }));
    for (const { i, n, tool, r } of results) {
      assert.ok(r.ok, `${tool} ${n}: ${r.error}`);
      const got = JSON.stringify(r.data);
      assert.ok(!got.includes(marks[1 - i]), `request ${n} (${tool}) got the other user’s data`);
      if (tool !== 'list_plans') assert.ok(got.includes(marks[i]), `${tool} ${n}: ${got}`);
    }
    for (const [i, u] of users.entries()) {
      const rows = JSON.stringify(await records(u));
      assert.ok(rows.includes(marks[i]) && !rows.includes(marks[1 - i]));
      assert.equal((await records(u)).filter(r => r.kind === 'plan').length, 5);
    }
  });
});

// Last, so that everything above has been through the function.
test('the function log holds no token and no record text', async () => {
  const u = await account('Logs'), mark = 'LOGMARK-' + randomUUID().slice(0, 8);
  secrets.add(mark);
  await u.call('add_goal', { text: mark, period: 'day' });
  await u.call('update_goal', { goal_id: 'no-such-goal', text: mark });
  await u.call('add_goal', { text: mark.repeat(20), period: 'day' }); // refused as too long
  await list(mint(u.app, { aud: 'x' }));
  await new Promise(r => setTimeout(r, 1500));
  const out = spawnSync('docker', ['logs', '--since', started, 'supabase_edge_runtime_keeper-test'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(out.status, 0, out.stderr);
  const log = out.stdout + out.stderr;
  assert.match(log, /update_goal not_found/, 'the log capture must see the function’s own messages');
  assert.ok(!JWT.test(log), 'a token is in the log');
  for (const s of secrets) assert.ok(!log.includes(s), 'a token or record text is in the log: ' + s.slice(0, 12));
});
