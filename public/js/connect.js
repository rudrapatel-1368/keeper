// The page where a person allows or denies an app that wants to use their account.
import * as store from './store.js';
import * as sync from './sync.js';

const $ = id => document.getElementById(id);
const id = new URLSearchParams(location.search).get('authorization_id');
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
let back = null, busy = false; // back: where the app shown returns to, if Keeper knows it

const parse = address => { try { return new URL(address); } catch { return null; } };
// Anyone can register an app under any name, so only these may be allowed.
function known(address) {
  const u = parse(address);
  if (!u || u.username || u.password) return null;
  if (u.protocol === 'https:' && ['claude.ai', 'claude.com'].includes(u.host)) return u;
  return u.protocol === 'http:' && LOCAL.includes(u.hostname) ? u : null;
}

// An older service worker may have saved this page's address. Take it out again.
async function forget() {
  try {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const r of await cache.keys()) if (r.url.includes('authorization_id')) await cache.delete(r);
    }
  } catch { /* no cache here */ }
}

function show(view) {
  $('signForm').hidden = view !== 'signForm';
  $('ask').hidden = view !== 'ask';
  $('noteTitle').hidden = $('noteRow').hidden = true;
  $('noteText').textContent = '';
}
function note(title, text, retry) {
  show();
  $('noteTitle').textContent = title;
  $('noteTitle').hidden = !title;
  $('noteText').textContent = text;
  $('noteRow').hidden = !retry;
}
const unknownApp = () => note('Keeper doesn’t know this app', 'Nothing was sent. You can close this page. If you connected it before, you can disconnect it on your Keeper Profile page.');

function fail(e) {
  if (!sync.user() || e.status === 401 || e.status === 403) return show('signForm');
  if (e.status === 404) note('This request has expired', 'Or it was already answered, or it belongs to another account. Start again from Claude.');
  else if (e.status === 400) note('Already answered', 'This request has had its answer. To connect again, start again from Claude.');
  else if (e.status) note('Something went wrong', 'Keeper’s server didn’t answer properly. Try again in a moment.', true);
  else note('You’re offline', 'Couldn’t reach the server. Check your connection and try again.', true);
}

async function go(url) {
  note('', 'Taking you back to the app…');
  await forget();
  location.replace(url.href);
}

async function load() {
  if (!id) return note('Nothing to answer', 'This address is missing the request. Start again from Claude.');
  if (!/^[\w-]+$/.test(id)) return note('This request has expired', 'Start again from Claude.');
  if (!sync.configured) return note('Sync isn’t connected', 'This copy of Keeper has no accounts, so apps can’t connect to it.');
  if (!sync.user()) return show('signForm');
  note('', 'Loading…');
  let d;
  try { d = await sync.authorization(id); } catch (e) { return fail(e); }
  if (!d.client) { // allowed before, so there is nothing to ask
    const to = known(d.redirect_url);
    return to ? go(to) : unknownApp();
  }
  back = known(d.redirect_uri);
  const u = parse(d.redirect_uri), local = back && LOCAL.includes(back.hostname);
  $('appName').textContent = [...(d.client.name || 'An app with no name')].slice(0, 60).join(''); // a long one would push the buttons off the screen
  $('email').textContent = d.user.email;
  $('returns').textContent = local ? `an app on this computer (${back.origin}${back.pathname})` : back ? back.host : u?.host || d.redirect_uri;
  $('unknown').textContent = back ? '' : 'Keeper doesn’t know this app, so it can’t be allowed. Only Claude and apps on this computer can.';
  $('terms').hidden = $('undo').hidden = !back;
  $('allow').hidden = !back;
  $('working').textContent = '';
  $('allow').disabled = $('deny').disabled = false;
  show('ask');
}

async function decide(action) {
  if (busy || (action === 'approve' && !back)) return;
  busy = true;
  $('allow').disabled = $('deny').disabled = true;
  $('working').textContent = 'Working…';
  try {
    const { redirect_url } = await sync.decide(id, action), to = parse(redirect_url);
    if (!back) note('Denied', 'Nothing was shared. You can close this page.');
    else if (to && !to.username && !to.password && to.origin === back.origin && to.pathname === back.pathname) await go(to);
    else note('Keeper stopped here', 'The answer pointed somewhere other than the address shown, so you weren’t sent there. Start again from Claude.');
  } catch (e) { fail(e); }
  busy = false;
}

function showPassword(on) {
  $('password').type = on ? 'text' : 'password';
  $('showPass').textContent = on ? 'Hide' : 'Show';
  $('showPass').setAttribute('aria-label', on ? 'Hide password' : 'Show password');
}

function start() {
  forget();
  addEventListener('load', forget);
  $('allow').onclick = () => decide('approve');
  $('deny').onclick = () => decide('deny');
  $('retry').onclick = load;
  $('showPass').onclick = () => { showPassword($('password').type === 'password'); $('password').focus(); };
  $('signForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target.elements, buttons = e.target.querySelectorAll('button');
    $('signError').textContent = '';
    buttons.forEach(b => b.disabled = true);
    try {
      await sync.signIn(f.email.value.trim(), f.password.value, false);
      // as on the site: the name given at sign-up becomes the username
      if (sync.getState() === 'synced' && !store.get('me')?.name && !store.get('friend-profile')?.name && sync.signupName()) store.put('profile', 'me', { name: sync.signupName() });
      f.password.value = '';
      showPassword(false);
      await load();
    } catch (err) { $('signError').textContent = err.status || err.message.startsWith('Sign-in') ? err.message : 'Couldn’t reach the server. Check your connection and try again.'; }
    buttons.forEach(b => b.disabled = false);
  });
  // signed in from another tab
  addEventListener('storage', e => { if (e.key === 'lh:auth' && !$('signForm').hidden && sync.user()) load(); });
  load();
}

// Inside a frame, another page could trick someone into pressing Allow.
if (window.top !== window.self) note('Keeper can’t show this here', 'Open this page on its own, not inside another site.');
else start();
