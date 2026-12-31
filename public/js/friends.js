// The Friends page: a code to swap, a leaderboard, and each friend's grid.
import * as c from './core.js';
import * as store from './store.js';
import * as sync from './sync.js';

const $ = id => document.getElementById(id);
const NOUN = { day: 'today', week: 'this week', month: 'this month' };
const nth = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const PROFILE = 'friend-profile'; // synced, so every device knows you've joined

export function createFriends({ h, button, seg, say, settings, onPage, race }) {
  let board = null, problem = '', period = 'week', sent = '', fetched = 0, busy = false, removing = null;
  const joined = () => store.get(PROFILE)?.name || '';
  const signedIn = () => !['local', 'signedout'].includes(sync.getState());
  const explain = e => e.code === 'PGRST202' ? 'Friends needs one more setup step: run supabase/friends.sql in Supabase.' : e.status ? e.message : 'Couldn’t reach the server. Check your connection and try again.';

  // Runs after each sync, so an out-of-date device never overwrites newer numbers.
  async function publish(force) {
    const name = joined();
    if (!name || !signedIn()) return;
    const now = Date.now(), sessions = store.all('session'), today = c.dayKey(now);
    const body = { p_name: name, p_minutes: c.ladder(sessions, now, store.get('length')).minutes, p_target: settings().day, p_days: c.sharedDays(c.minutesByDay(sessions, now), today) };
    const key = sync.user() + JSON.stringify(body);
    if (key === sent && !force) return;
    await sync.rpc('friend_save', body);
    sent = key;
    fetched = 0;
  }
  async function load() {
    fetched = Date.now();
    board = (await sync.rpc('friend_board')).map(p => ({ ...p, byDay: c.readDays(p.days) }));
    problem = '';
  }
  async function refresh() {
    if (!joined() || !signedIn() || busy) return render();
    busy = true;
    try {
      await publish();
      if (Date.now() - fetched > (onPage() ? 15_000 : 60_000)) await load();
    } catch (e) { problem = explain(e); }
    busy = false;
    render();
  }
  async function act(work, done) {
    try { await work(); await load(); if (done) say(done); } catch (e) { say(explain(e)); }
    render();
  }

  const grid = p => {
    const today = c.dayKey(Date.now()), first = c.addDays(c.weekKey(today), -12 * 7), cells = [];
    for (let i = 0; i < 91; i++) {
      const d = c.addDays(first, i), m = p.byDay.get(d) || 0;
      if (d > today) break;
      cells.push(h('span', { class: `d l${c.heatLevel(m, p.target || 60)}`, title: `${c.dateOf(d).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}: ${c.fmtMin(m)}` }));
    }
    return h('div', { class: 'heat small', role: 'img', 'aria-label': `${p.name}’s focus over the past 3 months` }, cells);
  };

  const row = (p, top, mine) => h('li', { class: p === mine && 'you' }, h('span', { class: 'place num' }, String(p.place)),
    h('span', { class: 'who' }, p === mine && p.name !== 'You' ? `${p.name} (you)` : p.name), h('span', { class: 'track' }, h('i', { style: `width:${top ? p.total / top * 100 : 0}%` })), h('span', { class: 'total' }, c.fmtMin(p.total)));
  // The leaders' boats and yours. First place is always nearest the lighthouse.
  const sail = (rows, mine) => {
    const top = rows[0]?.total || 0, four = rows.slice(0, 4);
    if (mine && !four.includes(mine)) four[3] = mine;
    race(four.map(p => ({ id: p.id, name: p === mine ? 'You' : p.name, boat: 'sloop', hull: p === mine ? 'r' : 'n', at: top ? p.total / top * .93 : 0 })));
  };
  const EXAMPLE = [['Maya', 410], ['You', 365], ['Sam', 240], ['Leo', 95]].map(([name, total], i) => ({ id: 'example' + i, name, total, place: i + 1 }));

  function render() {
    const has = signedIn(), name = joined(), asked = (has && name && board || []).filter(p => p.state === 'asked');
    $('friendBadge').hidden = !asked.length;
    $('friendBadge').textContent = asked.length;
    $('friendBadge').setAttribute('aria-label', `${asked.length} friend requests`);
    $('fSignin').hidden = has;
    $('fJoin').hidden = !has || !!name;
    $('fMain').hidden = !has || !name;
    $('fIntro').hidden = has && !!name;
    if (!has || !name) {
      const f = $('joinForm').elements.name;
      if (!f.value) f.value = store.get('me')?.name || '';
      board = null;
      $('fExample').replaceChildren(...EXAMPLE.map(p => row(p, EXAMPLE[0].total, EXAMPLE[1])));
      sail(EXAMPLE, EXAMPLE[1]);
      return;
    }
    $('fProblem').textContent = problem;
    if (!board) return;
    const today = c.dayKey(Date.now()), me = board.find(p => p.state === 'me'), friends = board.filter(p => p.state === 'friend');
    $('myCode').textContent = me?.code ? me.code.slice(0, 5) + '-' + me.code.slice(5) : '';

    $('fAsked').replaceChildren(...asked.map(p => h('div', { class: 'ask' }, h('p', {}, h('strong', {}, p.name), ' wants to compete with you.'),
      h('div', { class: 'row' }, button('yes' + p.id, 'Accept', () => act(() => sync.rpc('friend_answer', { p_id: p.id, p_accept: true }), `You and ${p.name} are now friends.`), { class: 'primary' }),
        button('no' + p.id, 'Decline', () => act(() => sync.rpc('friend_answer', { p_id: p.id, p_accept: false })))))));

    seg('fPeriod', [['day', 'Today'], ['week', 'This week'], ['month', 'This month']], period, v => { period = v; render(); });
    const rows = c.rank([...(me ? [me] : []), ...friends], period, today), top = rows[0]?.total || 0, mine = rows.find(p => p.state === 'me');
    const ahead = mine && rows.filter(p => p.total > mine.total).at(-1), behind = mine && rows.find(p => p.total < mine.total), level = mine && rows.find(p => p !== mine && p.total === mine.total);
    $('fHeadline').textContent = !friends.length ? 'Add a friend to start competing.'
      : !top ? `No one has focused ${NOUN[period]} yet. Be the first.`
      : ahead ? `You’re ${nth(mine.place)} ${NOUN[period]}. ${c.fmtMin(ahead.total - mine.total)} more to catch ${ahead.name}.`
      : level ? `You’re level with ${level.name} at the top ${NOUN[period]}. One session breaks the tie.`
      : `You’re leading ${NOUN[period]}, ${c.fmtMin(mine.total - behind.total)} ahead of ${behind.name}.`;
    $('fBoard').replaceChildren(...rows.map(p => row(p, top, mine)));
    sail(rows, mine);

    $('fGridsHead').hidden = !friends.length;
    $('fGrids').replaceChildren(...friends.sort((a, b) => a.name.localeCompare(b.name)).map(p => {
      const s = c.streak(p.byDay, today);
      return h('article', {}, h('h3', {}, p.name), h('p', { class: 'muted' }, `${s ? `${s}-day streak` : 'No streak right now'}, ${p.minutes}-minute sessions`), grid(p),
        removing === p.id
          ? h('div', { class: 'row' }, button('rm' + p.id, `Remove ${p.name}`, () => { removing = null; act(() => sync.rpc('friend_answer', { p_id: p.id, p_accept: false }), `${p.name} was removed.`); }), button('keep' + p.id, 'Keep', () => { removing = null; render(); }, { class: 'quiet' }))
          : button('rm' + p.id, 'Remove friend', () => { removing = p.id; render(); }, { class: 'quiet', 'aria-label': `Remove ${p.name}` }));
    }));
    const waiting = board.filter(p => p.state === 'waiting');
    $('fWaiting').replaceChildren(...waiting.map(p => h('li', {}, h('span', { class: 't' }, `Waiting for ${p.name} to accept`), button('w' + p.id, 'Cancel', () => act(() => sync.rpc('friend_answer', { p_id: p.id, p_accept: false })), { class: 'quiet', 'aria-label': `Cancel request to ${p.name}` }))));
    if (document.activeElement !== $('nameForm').elements.name) $('nameForm').elements.name.value = name;
  }

  async function saveName(form, first) {
    const name = form.elements.name.value.trim(), old = joined();
    if (!name) return;
    const before = store.get('me');
    store.put('profile', PROFILE, { name });
    store.put('profile', 'me', { name }); // one name everywhere
    try { await publish(true); await load(); if (!first) say('Name saved.'); }
    catch (e) {
      if (before) store.put('profile', 'me', before);
      if (first) store.remove(PROFILE); else store.put('profile', PROFILE, { name: old });
      $(first ? 'joinError' : 'fProblem').textContent = explain(e);
      return;
    }
    render();
  }
  $('joinForm').addEventListener('submit', e => { e.preventDefault(); $('joinError').textContent = ''; saveName(e.target, true); });
  $('nameForm').addEventListener('submit', e => { e.preventDefault(); saveName(e.target, false); });
  $('addForm').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target.elements.code;
    act(async () => { const r = await sync.rpc('friend_add', { p_code: f.value }); f.value = ''; say(r === 'friends' ? 'You’re friends now.' : 'Request sent. They’ll show up once they accept.'); });
  });
  $('copyCode').onclick = async () => {
    try { await navigator.clipboard.writeText($('myCode').textContent); say('Code copied. Send it to a friend.'); }
    catch { getSelection().selectAllChildren($('myCode')); say('Select the code and copy it.'); }
  };
  $('leave').onclick = () => {
    if (!confirm('Stop sharing? This removes your friends and deletes your shared numbers. Your own history stays.')) return;
    act(async () => { await sync.rpc('friend_leave'); store.remove(PROFILE); sent = ''; board = null; }, 'You’ve stopped sharing.');
  };
  $('fSigninBtn').onclick = () => $('account').click();
  sync.onState(() => { if (sync.getState() === 'synced') refresh(); else if (!signedIn()) { sent = ''; render(); } });
  return { render, open: () => { fetched = 0; refresh(); } };
}
