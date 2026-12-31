// The site and the consent page in a real browser, together with the tools. Local stack only.
//   node tests/plugin/stack.mjs up        (in another terminal)
//   node --test tests/plugin/site.test.mjs
// The browser can't look up any host but this computer, and every other request is stopped before it is sent.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as core from '../../public/js/core.js';
import { SITE, authorize, call, claimsOf, exchange, finished, http, newUser, put, ready, record, records, register, rpc, sql, MIN } from './lib.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const repo = fileURLToPath(new URL('../../', import.meta.url));
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const WIDTHS = [1280, 375];
const PAGES = ['focus', 'today', 'goals', 'friends', 'profile'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

let browser;
const contexts = new Set(), live = [];
before(async () => {
  browser = await chromium.launch({ args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(live, [], 'requests to a live service were attempted');
});

// ---- helpers
async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try { const v = await check(); if (v) return v; last = v; } catch (e) { last = e.message; }
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
    await sleep(120);
  }
}
// A browser context that can only reach this computer. `seen` collects what the page did.
async function open(t, { width = 1280, sw = 'block', zone, state } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, serviceWorkers: sw, ...(zone && { timezoneId: zone }), ...(state && { storageState: state }) });
  const seen = { errors: [], away: [], blocked: [] };
  contexts.add(context);
  context.on('request', r => { if (/supabase\.(co|in)\b/.test(new URL(r.url()).hostname)) live.push(r.url()); });
  await context.route(url => !['127.0.0.1', 'localhost'].includes(url.hostname), route => {
    const u = new URL(route.request().url());
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return route.fulfill({ body: '', contentType: 'text/css', headers: { 'access-control-allow-origin': '*' } });
    if (['claude.ai', 'evil.example'].includes(u.hostname)) { seen.away.push(u.href); return route.fulfill({ body: '<!doctype html><title>returned</title>', contentType: 'text/html' }); }
    seen.blocked.push(u.href);
    return route.abort();
  });
  context.on('page', p => {
    p.on('console', m => { if (m.type() === 'error') seen.errors.push(`${m.text()} @ ${m.location().url.split('?')[0]}`); });
    p.on('pageerror', e => seen.errors.push('page error: ' + e.message));
    p.on('dialog', d => { seen.errors.push('dialog: ' + d.message()); d.dismiss(); });
  });
  t.after(async () => { contexts.delete(context); await context.close(); assert.deepEqual(seen.blocked, [], 'the page asked for another host'); });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  return { context, page, seen };
}
// Signs in through the site's own dialog.
async function signIn(page, user) {
  await page.goto(SITE + '/#profile');
  await page.click('#pSignin');
  await page.fill('#signForm [name=email]', user.email);
  await page.fill('#password', user.password);
  await page.click('#signGo');
  await page.locator('#inRow').waitFor();
  await page.locator('#signin').waitFor({ state: 'hidden' });
}
const sync = page => page.evaluate(() => import('/js/sync.js').then(m => m.sync()));
// Syncs until the check passes. sync() does nothing while another is running, so it is asked again.
const synced = (page, check, what) => until(async () => { await sync(page); return check(); }, what);
const text = async (page, selector) => (await page.locator(selector).textContent()) || '';
async function layout(page, where) {
  const found = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth - innerWidth,
    short: [...document.querySelectorAll('button')]
      .filter(b => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && b.getBoundingClientRect().height < 43.5)
      .map(b => `${b.closest('[id]')?.id || ''} "${(b.getAttribute('aria-label') || b.textContent).trim()}" ${Math.round(b.getBoundingClientRect().height)}px`),
  }));
  return { wide: found.wide > 0 ? [`${where}: ${found.wide}px sideways`] : [], short: found.short.map(s => `${where}: ${s}`) };
}
async function tool(user, name, args) {
  const r = await user.call(name, args);
  assert.ok(r.ok, `${name}: ${r.error}`);
  return r.data;
}
const consentReady = page => page.locator('#ask').waitFor();
const noteTitle = async page => { await page.locator('#noteTitle').waitFor(); return text(page, '#noteTitle'); };

const short = []; // buttons under 44px that the layout walks saw
describe('site and consent page', { concurrency: 8 }, () => {
  test('the existing rule tests in tests/index.html all pass', async t => {
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
    const server = createServer((req, res) => {
      let path = new URL(req.url, 'http://x').pathname;
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(repo, path));
      try { if (!file.startsWith(repo)) throw 0; res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(readFileSync(file)); } catch { res.writeHead(404).end(); }
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const { page, seen } = await open(t);
    await page.goto(`http://127.0.0.1:${server.address().port}/tests/`);
    const summary = await until(async () => { const s = await text(page, '#r'); return /passed|FAILED/.test(s) && s; }, 'the summary');
    t.diagnostic(`tests/index.html: ${summary}`);
    assert.equal(summary, 'All passed');
    assert.deepEqual(seen.errors.filter(e => !e.includes('favicon')), []);
  });

  // ---- layout and console
  async function walkSite(t, width, user) {
    const { page, seen } = await open(t, { width });
    const wide = [];
    const look = async where => { const l = await layout(page, `${where} ${width}px ${user ? 'signed in' : 'signed out'}`); wide.push(...l.wide); short.push(...l.short); };
    if (user) await signIn(page, user); else await page.goto(SITE + '/');
    for (const name of PAGES) {
      await page.goto(`${SITE}/#${name}`);
      await page.locator(`[data-page=${name}]`).first().waitFor();
      if (user && name === 'friends') await page.locator('#fMain').waitFor();
      if (user && name === 'profile') await page.locator('#apps').waitFor();
      await sleep(150);
      await look(name);
    }
    await page.click('#openSettings');
    await look('settings dialog');
    await page.keyboard.press('Escape');
    if (!user) { await page.click('#pSignin'); await look('sign-in dialog'); await page.click('#swap'); await look('create-account dialog'); }
    assert.deepEqual(wide, [], 'sideways scrolling');
    assert.deepEqual(seen.errors, [], 'console and page errors');
  }
  describe('layout', { concurrency: 4 }, () => {
    let user;
    before(async () => {
      user = await ready('Layout');
      await tool(user, 'add_goal', { text: 'A to-do with a long unbroken word ' + 'x'.repeat(100), period: 'day' });
      await tool(user, 'add_goal', { text: 'Week goal', period: 'week' });
      await tool(user, 'add_plan', { title: 'Plan ' + 'y'.repeat(100) });
      await finished(user, 90);
      await tool(user, 'join_friends', { name: 'Layout W' });
    });
    for (const width of WIDTHS) {
      test(`signed out at ${width}px: no errors, no sideways scroll`, t => walkSite(t, width, null));
      test(`signed in at ${width}px: no errors, no sideways scroll`, t => walkSite(t, width, user));
      test(`consent page at ${width}px: no errors, no sideways scroll, buttons 44px`, async t => {
        const { page, seen } = await open(t, { width });
        const problems = [], look = async where => { const l = await layout(page, `${where} ${width}px`); problems.push(...l.wide, ...l.short); };
        const who = await newUser('Narrow' + width);
        const long = (await register(CALLBACK, 'A very long app name ' + 'z'.repeat(900))).json.client_id;
        const a = await authorize({ clientId: long });
        await page.goto(a.page);
        await page.locator('#signForm').waitFor();
        await look('sign-in form');
        await page.fill('#signForm [name=email]', who.email);
        await page.fill('#password', who.password);
        await page.click('#signGo');
        await consentReady(page);
        await look('question');
        assert.ok((await page.locator('#deny').boundingBox()).y < 1100, 'a long name pushed the buttons away');
        const unknown = await authorize({ redirect: 'https://evil.example/cb', clientId: (await register('https://evil.example/cb')).json.client_id });
        await page.goto(unknown.page);
        await consentReady(page);
        await look('unknown app');
        await page.goto(SITE + '/connect.html');
        await noteTitle(page);
        await look('missing request');
        assert.deepEqual(problems, []);
        assert.deepEqual(seen.errors, []);
      });
    }
  });

  // ---- consent page
  test('consent: signed out, sign in, same request; shows the app, host, account and access; Allow gives a working token', async t => {
    const user = await newUser('Allow'), name = '<img src=x onerror=alert(1)>';
    const client = (await register(CALLBACK, name)).json.client_id, a = await authorize({ clientId: client });
    const { page, seen } = await open(t);
    await page.goto(a.page);
    await page.locator('#signForm').waitFor();
    assert.ok(await page.locator('#ask').isHidden());
    await page.fill('#signForm [name=email]', user.email);
    await page.fill('#password', user.password);
    await page.click('#signGo');
    await consentReady(page);
    assert.equal(new URL(page.url()).searchParams.get('authorization_id'), a.id);
    assert.equal(await text(page, '#appName'), name);
    assert.equal(await page.locator('main img').count(), 0, 'the name became an element');
    assert.equal(await text(page, '#returns'), 'claude.ai');
    assert.equal(await text(page, '#email'), user.email);
    const terms = await page.locator('#terms').innerText();
    assert.match(terms, /able to read[\s\S]*history[\s\S]*settings and profile[\s\S]*friends/i);
    assert.match(terms, /able to change[\s\S]*Sessions[\s\S]*To-dos[\s\S]*Friends/i);
    const [allow, deny] = [await page.locator('#allow').boundingBox(), await page.locator('#deny').boundingBox()];
    assert.ok(Math.abs(allow.width - deny.width) < 1 && Math.abs(allow.height - deny.height) < 1, `Allow ${allow.width}x${allow.height}, Deny ${deny.width}x${deny.height}`);
    assert.ok(allow.height >= 44);
    await page.click('#allow');
    await page.waitForURL(u => u.hostname === 'claude.ai');
    const back = new URL(seen.away.at(-1));
    assert.equal(back.origin + back.pathname, CALLBACK);
    assert.equal(back.searchParams.get('state'), 'st');
    const token = (await exchange(a, back.searchParams.get('code'))).json.access_token;
    assert.ok(token, 'the code gave no token');
    assert.equal(claimsOf(token).sub, user.id);
    const status = await call(token, 'get_status', { time_zone: 'Europe/London' });
    assert.ok(status.ok, status.error);
    assert.deepEqual(seen.errors, []);
  });

  test('consent: Deny sends access_denied and no code', async t => {
    const user = await newUser('Deny'), a = await authorize();
    const { page, seen } = await open(t);
    await signIn(page, user);
    await page.goto(a.page);
    await consentReady(page);
    await page.click('#deny');
    await page.waitForURL(u => u.hostname === 'claude.ai');
    const back = new URL(seen.away.at(-1));
    assert.equal(back.searchParams.get('error'), 'access_denied');
    assert.equal(back.searchParams.get('code'), null);
  });

  test('consent: an unknown return address gets no Allow', async t => {
    const user = await newUser('Unknown'), { page, seen } = await open(t);
    await signIn(page, user);
    let posts = 0;
    page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/consent')) posts++; });
    for (const redirect of ['https://evil.example/cb', 'https://claude.ai@evil.example/cb']) {
      const registered = await register(redirect, 'Claude');
      t.diagnostic(`register ${redirect}: ${registered.status}`);
      let address;
      if (registered.status < 300) address = (await authorize({ clientId: registered.json.client_id, redirect })).page;
      // Also the page on its own, in case the server ever lets such an address through.
      const answer = async route => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ authorization_id: 'made-up', redirect_uri: redirect, client: { name: 'Claude' }, user: { email: user.email } }) });
      for (const url of [address, SITE + '/connect.html?authorization_id=made-up'].filter(Boolean)) {
        if (url.includes('made-up')) await page.route('**/oauth/authorizations/made-up', answer);
        await page.goto(url);
        await consentReady(page);
        assert.ok(await page.locator('#allow').isHidden(), `Allow is offered for ${redirect}`);
        assert.ok(await page.locator('#terms').isHidden());
        assert.equal(await text(page, '#returns'), 'evil.example');
        assert.match(await text(page, '#unknown'), /doesn’t know this app/);
        await page.evaluate(() => document.getElementById('allow').click()); // even pressed from a script
      }
    }
    await sleep(400);
    assert.equal(posts, 0, 'an answer was sent');
    assert.deepEqual(seen.away, []);
  });

  test('consent: an expired, unknown or missing request shows a plain message', async t => {
    const user = await newUser('Expired'), { page, seen } = await open(t);
    await signIn(page, user);
    const a = await authorize();
    assert.match(a.id, /^[\w-]+$/);
    sql(`update auth.oauth_authorizations set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' where authorization_id = '${a.id}';`);
    for (const [url, title] of [
      [a.page, /expired|already answered/i],
      [SITE + '/connect.html?authorization_id=doesnotexist', /expired/i],
      [SITE + '/connect.html?authorization_id=..%2F..%2Fuser', /expired/i],
      [SITE + '/connect.html', /nothing to answer/i],
    ]) {
      await page.goto(url);
      assert.match(await noteTitle(page), title, url);
      assert.ok(await page.locator('#ask').isHidden() && await page.locator('#signForm').isHidden(), url);
      assert.doesNotMatch(await page.locator('main').innerText(), /undefined|\[object|\{"|Server error/);
    }
    assert.deepEqual(seen.errors.filter(e => e.startsWith('page error')), []);
    assert.deepEqual(seen.away, []);
  });

  test('consent: refuses to work inside a frame', async t => {
    const user = await newUser('Framed'), a = await authorize();
    const server = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><iframe src="${a.page.replace(/&/g, '&amp;')}" width="600" height="700"></iframe>`));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const { page } = await open(t);
    await signIn(page, user);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const frame = page.frameLocator('iframe');
    await frame.locator('#noteTitle').waitFor();
    assert.match(await frame.locator('#noteTitle').textContent(), /can’t show this here/);
    await sleep(500);
    assert.ok(await frame.locator('#ask').isHidden());
    assert.ok(await frame.locator('#signForm').isHidden());
  });

  test('Profile: a connected app is listed, asks once more, and disconnecting stops its next call', async t => {
    const user = await ready('Disconnect'), { page, seen } = await open(t);
    assert.equal((await rpc(user.app, 'tools/list')).status, 200);
    await signIn(page, user);
    await page.locator('#apps').waitFor();
    assert.match(await text(page, '#appList'), /Claude/);
    await page.click('#appList button:has-text("Disconnect")');
    assert.equal((await rpc(user.app, 'tools/list')).status, 200, 'disconnected on the first press');
    await page.click('#appList button:has-text("Yes, disconnect")');
    await page.locator('#apps').waitFor({ state: 'hidden' });
    assert.equal((await rpc(user.app, 'tools/list')).status, 401);
    assert.equal((await rpc(user.app, 'tools/call', { name: 'get_status', arguments: {} })).status, 401);
    assert.deepEqual(seen.errors, []);
  });

  // ---- both directions
  test('what a tool does shows on the open page after a sync', async t => {
    const user = await ready('ToPage'), { page, seen } = await open(t);
    await signIn(page, user);
    await page.goto(SITE + '/#focus');
    await tool(user, 'start_session', { title: 'Read chapter four' });
    await synced(page, async () => /^Read chapter four, until /.test(await text(page, '#now')), 'the started session');
    await tool(user, 'pause_session');
    await synced(page, async () => (await text(page, '#now')) === 'Read chapter four, paused', 'the pause');
    assert.match(await text(page, '#mainControls'), /Resume/);
    await tool(user, 'resume_session');
    await synced(page, async () => /, until /.test(await text(page, '#now')), 'the resume');
    await tool(user, 'add_goal', { text: 'Added by the tool', period: 'day' });
    await synced(page, async () => (await text(page, '#todo')).includes('Added by the tool'), 'the to-do');
    await tool(user, 'update_settings', { daily_target_minutes: 45 });
    await page.goto(SITE + '/#today');
    await synced(page, async () => (await text(page, '#of-day')) === `of ${core.fmtMin(45)} focused`, 'the daily target');
    assert.deepEqual(seen.errors, []);
  });

  test('what the person does on the page reaches the tools', async t => {
    const user = await ready('FromPage'), { page, seen } = await open(t);
    await signIn(page, user);
    await page.goto(SITE + '/#today');
    await page.fill('form[data-goal=day] [name=text]', 'Typed on the page');
    await page.click('form[data-goal=day] [type=submit]');
    const goals = async () => (await tool(user, 'list_goals', { period: 'day' })).day;
    await until(async () => (await goals()).find(g => g.text === 'Typed on the page' && !g.done), 'the new to-do');
    await page.goto(SITE + '/#focus');
    await page.click('#todo .tick');
    await until(async () => (await goals())[0]?.done === true, 'the tick');
    await page.click('#mainControls button:has-text("Start")');
    const session = await until(async () => (await tool(user, 'get_status')).session, 'the started session');
    assert.equal(session.status, 'running');
    await page.click('#mainControls button:has-text("Stop early")');
    await page.click('#mainControls button:has-text("Stop, count returns to 0")');
    await until(async () => (await tool(user, 'get_status')).session === null, 'the stop');
    await until(async () => (await record(user, session.id)).data.stoppedAt, 'the stopped record');
    const history = await tool(user, 'get_history');
    assert.equal(history.sessions.find(s => s.id === session.id)?.status, 'stopped');
    assert.deepEqual(seen.errors, []);
  });

  async function settingsForm(page, day) {
    await page.click('#openSettings');
    await page.fill('#settingsForm [name=day]', String(day));
    await page.click('#settingsForm [type=submit]');
  }
  const bothKept = async (user, page) => {
    await sleep(1200);
    await sync(page);
    const s = await tool(user, 'get_settings');
    assert.deepEqual({ daily: s.daily_target_minutes, day_start: s.day_start }, { daily: 75, day_start: '06:30' });
  };
  test('settings changed on both sides: the page saves first, then a tool changes another field', async t => {
    const user = await ready('BothA'), { page } = await open(t);
    await signIn(page, user);
    await settingsForm(page, 75);
    await until(async () => (await record(user, 'settings')).data.day === 75, 'the page’s save');
    await tool(user, 'update_settings', { day_start: '06:30' });
    await bothKept(user, page);
  });
  test('settings changed on both sides: a tool changes one field just before the page saves another', { todo: 'the newest edit wins for the whole record, as between two devices. See Known risks in docs/plugin.md' }, async t => {
    const user = await ready('BothB'), { page } = await open(t);
    await signIn(page, user);
    await sync(page);
    await tool(user, 'update_settings', { day_start: '06:30' });
    await settingsForm(page, 75); // the page hasn't synced since the tool's change
    await bothKept(user, page);
  });

  test('changes made offline on the page reach the tools once back online', async t => {
    const user = await ready('Offline'), { context, page } = await open(t);
    await signIn(page, user);
    await page.goto(SITE + '/#today');
    await sync(page);
    await context.setOffline(true);
    await page.fill('form[data-goal=day] [name=text]', 'Written offline');
    await page.click('form[data-goal=day] [type=submit]');
    await settingsForm(page, 85);
    await sleep(1500);
    assert.deepEqual((await tool(user, 'list_goals', { period: 'day' })).day, [], 'it got through while offline');
    await context.setOffline(false);
    await until(async () => (await tool(user, 'list_goals', { period: 'day' })).day.some(g => g.text === 'Written offline'), 'the offline to-do');
    await until(async () => (await tool(user, 'get_settings')).daily_target_minutes === 85, 'the offline target');
  });

  // ---- sessions that end
  async function endingAt(user, id, end) {
    const r = await record(user, id);
    await put(user, 'session', id, { ...r.data, start: end - r.data.minutes * MIN }, Math.max(Date.now(), r.updated_at + 1));
  }
  test('a tool’s session that ended with the site closed asks "did you finish"', async t => {
    const user = await ready('Unseen'), { session } = await tool(user, 'start_session', { title: 'Unseen' });
    await endingAt(user, session.id, Date.now() - 2 * MIN);
    const { page, seen } = await open(t);
    await signIn(page, user);
    await page.goto(SITE + '/#focus');
    await synced(page, async () => /^Did you finish your .* session\?$/.test(await text(page, '#now')), 'the question');
    await sleep(800); // several ticks
    assert.ok(!(await record(user, session.id)).data.counted, 'counted without being asked');
    let status = await tool(user, 'get_status');
    assert.equal(status.totals.day.focused_minutes, 0);
    assert.deepEqual(status.waiting_sessions.map(s => s.id), [session.id]);
    await page.click('#mainControls button:has-text("Yes, count it")');
    await until(async () => (await record(user, session.id)).data.counted === true, 'the answer');
    status = await tool(user, 'get_status');
    assert.deepEqual(status.waiting_sessions, []);
    assert.deepEqual(seen.errors, []);
  });

  test('a tool’s session that ends while the page is visible counts by itself', async t => {
    const user = await ready('Watched'), { session } = await tool(user, 'start_session', { title: 'Watched' });
    const { page, seen } = await open(t);
    await signIn(page, user);
    await page.goto(SITE + '/#focus');
    const end = Date.now() + 4000;
    await endingAt(user, session.id, end);
    await synced(page, async () => /^Watched, until /.test(await text(page, '#now')), 'the running session');
    assert.ok(Date.now() < end, 'the session ended before the page showed it');
    await until(async () => (await record(user, session.id)).data.counted === true, 'it to count', 10_000);
    const status = await tool(user, 'get_status');
    assert.equal(status.session, null);
    assert.deepEqual(status.waiting_sessions, []);
    assert.doesNotMatch(await text(page, '#now'), /Did you finish/);
    assert.deepEqual(seen.errors, []);
  });

  // ---- time zone
  const zoneOf = page => page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const dayIn = (zone, ts) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts - 4 * 60 * MIN);
  test('the browser’s time zone is saved once, beside the other settings, and tools use it', async t => {
    const user = await ready('Zone', null);
    await put(user, 'settings', 'settings', { day: 90, dayStart: '07:15' });
    const without = await user.call('get_status');
    assert.ok(!without.ok && /time zone/i.test(without.error), 'a tool guessed a zone');
    const { page } = await open(t, { zone: 'Asia/Kolkata' });
    await signIn(page, user);
    const zone = await zoneOf(page);
    assert.match(zone, /^Asia\/(Kolkata|Calcutta)$/);
    const saved = await until(async () => { const r = await record(user, 'settings'); return r.data.zone && r; }, 'the zone');
    assert.deepEqual(saved.data, { day: 90, dayStart: '07:15', zone });
    for (let i = 0; i < 3; i++) { await sync(page); await sleep(400); }
    await page.reload();
    await sleep(1500);
    assert.equal((await record(user, 'settings')).updated_at, saved.updated_at, 'rewritten with nothing to change');

    // 4am in Kolkata is 22:30 UTC the day before.
    const date = new Date(Date.now() - 5 * 1440 * MIN).toISOString().slice(0, 10), four = Date.parse(date + 'T22:30:00Z');
    for (const [start, minutes] of [[four - 40 * MIN, 15], [four + MIN, 20]]) await put(user, 'session', crypto.randomUUID(), { start, minutes, title: '', planId: null, stoppedAt: null, ask: true, counted: true });
    const status = await tool(user, 'get_status');
    assert.equal(status.time_zone, zone);
    assert.equal(status.today, dayIn(zone, Date.parse(status.now)));
    const history = await tool(user, 'get_history', { from: date, to: dayIn(zone, four + MIN) });
    assert.deepEqual(history.days, [{ day: dayIn(zone, four - 40 * MIN), focused_minutes: 15 }, { day: dayIn(zone, four + MIN), focused_minutes: 20 }]);
  });

  test('two browsers in different zones don’t take turns rewriting the zone', async t => {
    const user = await ready('Travel', null);
    await put(user, 'settings', 'settings', { day: 90 });
    const a = await open(t, { zone: 'Asia/Kolkata' }), b = await open(t, { zone: 'America/Los_Angeles' });
    await signIn(a.page, user);
    await until(async () => /Calcutta|Kolkata/.test((await record(user, 'settings')).data.zone), 'the first zone');
    await signIn(b.page, user);
    await until(async () => (await record(user, 'settings')).data.zone === 'America/Los_Angeles', 'the second zone');
    await sleep(1200);
    const settled = await record(user, 'settings');
    for (let i = 0; i < 3; i++) for (const { page } of [a, b]) { await sync(page); await sleep(500); }
    await a.page.reload();
    await sleep(1500);
    const now = await record(user, 'settings');
    assert.equal(now.data.zone, 'America/Los_Angeles');
    assert.equal(now.data.day, 90);
    assert.equal(now.updated_at, settled.updated_at, 'the zone was written again');
    assert.equal((await records(user, '&kind=eq.settings')).length, 1);
  });

  test('home from a trip, the zone changes back even if another device saved the trip’s zone first', async t => {
    const user = await ready('Trip', null), LONDON = 'Europe/London', TOKYO = 'Asia/Tokyo';
    const saved = async zone => { await until(async () => (await record(user, 'settings'))?.data.zone === zone, zone); await sleep(500); };
    const moved = async (from, zone) => { const to = await open(t, { zone, state: await from.context.storageState() }); await to.page.goto(SITE); await sync(to.page); return to; };
    let laptop = await open(t, { zone: LONDON }), phone = await open(t, { zone: LONDON });
    await signIn(laptop.page, user); await saved(LONDON);
    await signIn(phone.page, user); await sync(phone.page); await sleep(500);
    phone = await moved(phone, TOKYO); await saved(TOKYO);
    laptop = await moved(laptop, TOKYO); await sleep(1500);
    laptop = await moved(laptop, LONDON); await saved(LONDON);
  });

  test('saving an edit to a to-do Claude just removed doesn’t bring back half of it', async t => {
    const user = await ready('Edit'), { page } = await open(t);
    const { goal } = await tool(user, 'add_goal', { text: 'Draft', period: 'day' });
    await signIn(page, user);
    await page.goto(SITE + '/#today');
    await sync(page);
    await page.getByRole('button', { name: /edit.*draft/i }).first().click();
    await page.fill('form.editing input', 'Final');
    await tool(user, 'remove_goal', { goal_id: goal.id });
    await page.evaluate(id => import('/js/sync.js').then(async m => { const s = await import('/js/store.js'); for (let i = 0; i < 20 && s.get(id); i++) { await m.sync(); await new Promise(r => setTimeout(r, 100)); } }), goal.id);
    if (await page.locator('form.editing input').count()) await page.press('form.editing input', 'Enter');
    await sleep(1200);
    assert.deepEqual([(await record(user, goal.id)).deleted, (await record(user, goal.id)).data], [true, {}]);
  });

  test('an app with no name can still be answered, listed and disconnected', async t => {
    const user = await newUser('Nameless'), { page, seen } = await open(t);
    const made = await http('/auth/v1/oauth/clients/register', { body: { redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' } });
    const a = await authorize({ clientId: made.json.client_id });
    await signIn(page, user);
    await page.goto(a.page);
    await consentReady(page);
    assert.equal(await text(page, '#appName'), 'An app with no name');
    await page.click('#allow');
    await page.waitForURL(/claude\.ai/);
    await page.goto(SITE + '/#profile');
    await page.getByRole('button', { name: 'Disconnect An app with no name' }).waitFor();
    assert.deepEqual(seen.errors, []);
  });

  // ---- service worker
  test('service worker: never caches the consent page or a request id; FILES exist; the site opens offline', async t => {
    const source = readFileSync(join(repo, 'public/sw.js'), 'utf8');
    const files = [...source.match(/const FILES = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    for (const f of files) assert.ok(existsSync(join(repo, 'public', f === './' ? 'index.html' : f)), `FILES lists ${f}, which is not in public/`);

    const user = await newUser('Worker'), { context, page, seen } = await open(t, { sw: 'allow' });
    await signIn(page, user);
    await page.goto(SITE + '/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.reload();
    const a = await authorize();
    await page.goto(a.page);
    await consentReady(page);
    await page.goto(SITE + '/connect.html');
    await noteTitle(page);
    await page.goto(SITE + '/');
    await sleep(1000);
    const cached = await page.evaluate(async () => {
      const out = [];
      for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) out.push(r.url);
      return out;
    });
    assert.ok(cached.length >= files.length, `only ${cached.length} entries cached`);
    assert.deepEqual(cached.filter(u => /\/connect(\.html)?([?#/]|$)|authorization_id/.test(u)), []);
    // Everything the site loaded from itself is in the install list.
    const loaded = cached.filter(u => u.startsWith(SITE + '/') && !/connect\.js/.test(u)).map(u => new URL(u).pathname.slice(1) || './');
    assert.deepEqual([...new Set(loaded)].filter(f => !files.includes(f)), [], 'loaded but not in FILES');

    assert.deepEqual(seen.errors, []);
    await context.setOffline(true);
    assert.equal(await page.evaluate(() => fetch('/not-cached-' + Math.random()).then(() => 'reached', () => 'offline')), 'offline');
    await page.reload();
    await page.locator('#mainControls button').first().waitFor();
    assert.match(await text(page, '#mainControls'), /Start \d+ minutes/);
    assert.deepEqual(seen.errors.filter(e => e.startsWith('page error')), []);
  });
});

// Runs after the layout walks above, which collect every button they see.
test('site buttons are at least 44px tall on every page', { todo: 'the day and period switches were 40px before the plugin' }, () => {
  const kinds = new Map();
  for (const s of short) {
    const key = s.replace(/^.*?px signed (in|out): /, '').replace(/ "[^"]*" /, ' … ');
    kinds.set(key, [...(kinds.get(key) || []), s]);
  }
  assert.equal(short.length, 0, `${short.length} short buttons, by place:\n${[...kinds].map(([k, v]) => `  ${k} (×${v.length}), e.g. ${v[0]}`).join('\n')}`);
});
