import * as c from './core.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { createScene } from './scene.js';
import { createVoyage } from './voyage.js';
import { createFriends } from './friends.js';
import { AVATARS, avatar, avatarName } from './avatars.js';

const $ = id => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}
const button = (key, label, onclick, props = {}) => h('button', { type: 'button', 'data-k': key, onclick, ...props }, label);
const time = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const longDate = k => c.dateOf(k).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// Small pixel icons for the actions that repeat on every row.
const ICONS = { edit: '......##. .....#### ....##### ...#####. ..#####.. .#####... ####..... ###...... #........', remove: '##...## ###.### .#####. ..###.. .#####. ###.### ##...##' };
function iconButton(name, key, label, onclick) {
  const rows = ICONS[name].split(' '), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: `0 0 ${rows.length} ${rows.length}`, width: rows.length * 2, height: rows.length * 2, 'shape-rendering': 'crispEdges', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('d', rows.flatMap((r, y) => [...r].map((v, x) => v === '#' ? `M${x} ${y}h1v1h-1z` : '')).join(''));
  svg.append(path);
  return button(key, svg, onclick, { class: 'icon', 'aria-label': label, title: label });
}

const scene = createScene($('scene'), $('clock'), document.querySelector('.watch'));
const PAGES = ['focus', 'today', 'goals', 'friends', 'profile'];
const voyage = createVoyage($('sea'), $('seaTags')), dayTrip = createVoyage($('daySea'), $('dayTags'), { dawn: true }), race = createVoyage($('raceSea'), $('raceTags'), { moon: true });
const ui = { page: 'focus', day: 0, editGoal: null, dropId: null, range: 13, confirmStop: false, fullDay: null, heatPick: null, fresh: false };
const ladder = (sessions, now) => c.ladder(sessions, now, store.get('length'));
const settings = () => ({ ...c.DEFAULTS, ...store.get('settings') });
const friends = createFriends({ h, button, say, settings, onPage: () => ui.page === 'friends' && !document.hidden, seg, race });
let said = null;
let wasActive;

function say(text) {
  said = { text, until: Date.now() + 8000 };
  renderSaid();
}
function renderSaid() {
  if (said && Date.now() > said.until) said = null;
  const onFocus = ui.page === 'focus';
  $(onFocus ? 'toast' : 'said').textContent = '';
  const box = $(onFocus ? 'said' : 'toast'), text = said?.text || '';
  if (box.textContent !== text) box.textContent = text;
}

// ---- pages. They share one document, so the timer keeps running as you move between them
function route() {
  const want = location.hash.slice(1);
  ui.page = PAGES.includes(want) ? want : 'focus';
  document.documentElement.dataset.at = ui.page;
  document.querySelectorAll('[data-page]').forEach(el => el.hidden = el.dataset.page !== ui.page);
  document.querySelectorAll('.bar nav a, .me').forEach(a => a.hash === '#' + ui.page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('heat').dataset.r = ''; // scroll the grid to today once it's on screen
  scrollTo(0, 0);
  if (ui.page === 'profile') loadApps();
}
addEventListener('hashchange', () => { route(); render(); tick(); if (ui.page === 'friends') friends.open(); });

// ---- actions
let audio;
function start(plan) {
  const now = Date.now(), sessions = store.all('session');
  if (c.activeSession(sessions, now)) return;
  try { audio ||= new AudioContext(); audio.resume(); } catch { /* sound is optional */ }
  store.put('session', store.newId(), { start: now, minutes: ladder(sessions, now).minutes, title: plan?.title || '', planId: plan?.id || null, stoppedAt: null, ask: true });
  said = null;
  location.hash = 'focus';
}
function stop() {
  const s = c.activeSession(store.all('session'), Date.now());
  ui.confirmStop = false;
  if (s) { store.put('session', s.id, { stoppedAt: Date.now() }); say('Session stopped. The count towards the next length is back to zero.'); }
  render();
}
function pause() {
  const now = Date.now(), s = c.activeSession(store.all('session'), now);
  if (!s) return;
  ui.confirmStop = false;
  store.put('session', s.id, s.pausedAt ? { pausedAt: null, pausedMs: (s.pausedMs || 0) + now - s.pausedAt } : { pausedAt: now });
}
// A finished session gets the beam swept across the sky, and its square lit up once you can see it.
function celebrate(minutes) {
  const now = Date.now(), l = ladder(store.all('session'), now), target = settings().day;
  const done = c.minutesByDay(store.all('session'), now).get(c.dayKey(now)) || 0;
  say(done >= target && done - minutes < target ? `Finished. That’s today’s ${c.fmtMin(target)} target, and your boat is in harbour.`
    : l.minutes > minutes ? `Finished. Your sessions are now ${l.minutes} minutes.` : `Finished. ${c.fmtMin(minutes)} counted.`);
  scene.sweep();
  ui.fresh = true;
  setTimeout(lightSquare, 400);
}
let heatSeen = false;
function lightSquare() {
  if (!ui.fresh || !heatSeen) return;
  ui.fresh = false;
  $('heat').querySelector(`[data-d="${c.dayKey(Date.now())}"]`)?.classList.add('fresh');
}
new IntersectionObserver(([e]) => { heatSeen = e.isIntersecting; lightSquare(); }, { threshold: .4 }).observe($('heat'));
function chime() {
  if (!audio) return;
  [[392, 0], [523, .35], [659, .7]].forEach(([f, at]) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
    o.frequency.value = f; o.type = 'triangle';
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.22, t + .03); g.gain.exponentialRampToValueAtTime(.001, t + 1.1);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 1.2);
  });
}

// ---- session length, set by hand
const lengthNow = () => ladder(store.all('session'), Date.now()).minutes;
function setLength(m) {
  m = Math.min(c.LENGTH.max, Math.max(c.LENGTH.min, Math.round(m)));
  if (m !== lengthNow()) store.put('length', 'length', { minutes: m, at: Date.now() });
}
$('less').onclick = () => setLength(Math.ceil(lengthNow() / 5) * 5 - 5);
$('more').onclick = () => setLength(Math.floor(lengthNow() / 5) * 5 + 5);
// Saves as you type, so pressing Start straight after uses the new number.
$('mins').addEventListener('input', e => { const m = +e.target.value; if (m >= c.LENGTH.min && m <= c.LENGTH.max) setLength(m); });
$('mins').addEventListener('change', e => { if (e.target.value) setLength(+e.target.value); e.target.value = lengthNow(); });
$('mins').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

// ---- timer: runs from timestamps, so a sleeping tab or a reload never loses time
function tick() {
  const now = Date.now(), active = c.activeSession(store.all('session'), now), was = wasActive;
  wasActive = active?.id || null; // set first: saving below runs tick again
  if (was !== undefined && was !== (active?.id || null)) {
    let ended = was && store.get(was);
    // On screen as it ran out, so it counts. Otherwise render() asks.
    if (ended && c.statusOf(ended, now) === 'waiting') {
      if (!document.hidden && now - c.endOf(ended, now) < 5000) { store.put('session', ended.id, { counted: true }); ended = store.get(ended.id); }
      else chime();
    }
    if (ended && c.statusOf(ended, now) === 'done') {
      ui.confirmStop = false;
      chime();
      celebrate(ended.minutes);
    }
    render();
  }
  const text = c.fmtClock(active ? c.endOf(active, now) - now : ladder(store.all('session'), now).minutes * c.MIN);
  if ($('clock').dataset.v !== text) {
    $('clock').dataset.v = text;
    $('clock').replaceChildren(...[...text].map(x => h('span', { class: x === ':' && 'colon', 'aria-hidden': 'true' }, x)));
    $('clock').setAttribute('aria-label', active ? `${Math.ceil((c.endOf(active, now) - now) / c.MIN)} minutes left` : `Next session: ${ladder(store.all('session'), now).minutes} minutes`);
  }
  $('mini').hidden = !active || ui.page === 'focus';
  if ($('mini').textContent !== text) $('mini').textContent = text;
  const title = active ? `${active.pausedAt ? 'Paused ' : ''}${text} · Keeper` : `${ui.page[0].toUpperCase() + ui.page.slice(1)} · Keeper`;
  if (document.title !== title) document.title = title;
  renderSaid();
}

// ---- page
function seg(id, options, value, pick) {
  $(id).replaceChildren(...options.map(([v, label]) => button(id + v, label, () => { pick(v); render(); }, { 'aria-pressed': String(v === value) })));
}
function render() {
  const key = document.activeElement?.dataset?.k;
  const now = Date.now(), today = c.dayKey(now), set = settings();
  const sessions = store.all('session'), plans = store.all('plan');
  const active = c.activeSession(sessions, now), l = ladder(sessions, now);
  const byDay = c.minutesByDay(sessions, now), tot = c.totals(byDay, today);
  const late = c.lateStart({ sessions, plans, settings: set, now, minutes: l.minutes });
  const lateOn = late.late && ui.fullDay !== today;

  // hero
  const mode = !active ? 'idle' : active.pausedAt ? 'paused' : 'running';
  document.documentElement.dataset.mode = mode;
  scene({ mode, minutes: active?.minutes || l.minutes, count: l.top ? 3 : l.count });
  $('now').textContent = active ? (active.title || 'Focus session') + (active.pausedAt ? ', paused' : `, until ${time(c.endOf(active, now))}`) : 'Your next session';
  $('rung').textContent = l.top ? `Sessions stop growing at ${c.LADDER.max} minutes.` : `Finish ${l.left} more in a row for ${l.minutes + c.LADDER.step} minutes.`;
  const waiting = active ? null : sessions.filter(s => c.statusOf(s, now) === 'waiting').sort((a, b) => a.start - b.start)[0];
  $('length').hidden = !!active || !!waiting;
  if (waiting) {
    const end = c.endOf(waiting, now), day = c.dayKey(waiting.start);
    $('now').textContent = `Did you finish your ${c.fmtMin(waiting.minutes)} session?`;
    $('rung').textContent = `It ended ${day === today ? '' : `on ${longDate(day)} `}at ${time(end)}, when Keeper wasn’t on screen. It only counts if you say so.`;
  }
  if (document.activeElement !== $('mins')) $('mins').value = l.minutes;
  $('less').disabled = l.minutes <= c.LENGTH.min;
  $('more').disabled = l.minutes >= c.LENGTH.max;
  $('mainControls').replaceChildren(...(waiting
    ? [button('count', 'Yes, count it', () => { store.put('session', waiting.id, { counted: true }); celebrate(waiting.minutes); }, { class: 'primary' }),
      button('uncount', 'No, remove it', () => { store.remove(waiting.id); say('Removed. Nothing was counted.'); })]
    : !active
    ? [button('start', `Start ${l.minutes} minutes`, () => start(), { class: 'primary' })]
    : ui.confirmStop
      ? [button('keepgoing', 'Keep going', () => { ui.confirmStop = false; render(); }, { class: 'primary' }), button('stop', 'Stop, count returns to 0', stop)]
      : [active.pausedAt ? button('pause', 'Resume', pause, { class: 'primary' }) : button('pause', 'Pause', pause), button('stop', 'Stop early', () => { ui.confirmStop = true; render(); })]));

  // today
  const day = c.addDays(today, ui.day), dayEnd = time(c.timeOn(today, set.dayEnd));
  $('hToday').textContent = ui.day ? 'Tomorrow' : 'Today';
  $('date').textContent = longDate(day);
  seg('whichDay', [[0, 'Today'], [1, 'Tomorrow']], ui.day, v => { ui.day = v; ui.editGoal = null; });
  $('soFar').hidden = !!ui.day;
  $('late').hidden = !late.late;
  if (late.late) $('late').replaceChildren(h('div', { class: 'lateness' }, lateOn ? [
    h('strong', {}, late.remaining >= l.minutes ? 'Late start. Here’s what’s still possible.' : `Nothing more fits before ${dayEnd}.`),
    h('p', {}, late.remaining >= l.minutes
      ? (late.done >= set.day ? `You’ve met today’s ${c.fmtMin(set.day)} target.` : late.reachable >= set.day ? `Your full ${c.fmtMin(set.day)} target still fits: ${c.fmtMin(set.day - late.done)} to go, with ${c.fmtMin(late.remaining)} left before ${dayEnd}.` : `${c.fmtMin(late.remaining)} left before ${dayEnd}. You can still reach ${c.fmtMin(late.reachable)} today.`)
      : 'Plan tomorrow and rest.'),
    late.gone.length ? h('p', { class: 'muted' }, `${plural(late.gone.length, 'planned session')} no longer ${late.gone.length === 1 ? 'fits' : 'fit'} today.`) : null,
    h('div', { class: 'row' }, button('full', 'Show the full day', () => { ui.fullDay = today; render(); }, { class: 'quiet' }),
      late.gone.length ? button('move', 'Move them to tomorrow', () => late.gone.forEach(p => store.put('plan', p.id, { day: c.addDays(today, 1) })), { class: 'quiet' }) : null),
  ] : button('full', 'Show only what’s still possible', () => { ui.fullDay = null; render(); }, { class: 'quiet' })));

  const hidden = lateOn && !ui.day ? new Set(late.gone.map(p => p.id)) : new Set();
  const shown = c.sortPlans(plans.filter(p => p.day === day && !hidden.has(p.id) && !(lateOn && !ui.day && c.planDone(p, sessions, now))));
  $('plans').replaceChildren(...(shown.length ? shown.map(p => {
    const done = c.planDone(p, sessions, now), earned = done && !p.done;
    return h('li', { class: done && 'done' },
      check('p' + p.id, done, p.title, () => store.put('plan', p.id, { done: !p.done }), earned),
      h('span', { class: 't' }, p.title, p.time ? h('small', {}, time(c.timeOn(p.day, p.time))) : null),
      !done && !active && !ui.day ? button('go' + p.id, 'Start', () => start(p), { 'aria-label': `Start ${p.title}` }) : null,
      iconButton('remove', 'x' + p.id, `Remove ${p.title}`, () => store.remove(p.id)));
  }) : [h('li', { class: 'empty' }, ui.day ? 'Nothing planned for tomorrow.' : lateOn ? 'No planned sessions left for today.' : 'Nothing planned today.')]));

  const trips = {};
  for (const k of ['day', 'week', 'month']) {
    const v = tot[k], target = set[k], left = target - v, goals = goalsFor(k, k === 'day' ? c.addDays(today, ui.day) : c.periodKey(k, today));
    trips[k] = Math.min(1, v / target);
    $('amt-' + k).textContent = c.fmtMin(v);
    $('of-' + k).textContent = `of ${c.fmtMin(target)} focused`;
    $('togo-' + k).textContent = left > 0 ? `${c.fmtMin(left)} to go, about ${plural(Math.ceil(left / l.minutes), 'session')}.` : 'Target reached. You’re in harbour.';
    $('count-' + k).textContent = goals.length ? `${goals.filter(g => g.done).length} of ${goals.length} done` : '';
    const list = $('goals-' + k), ahead = k === 'day' && ui.day;
    if (list.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') continue; // don't wipe what you're typing
    list.replaceChildren(...(goals.length ? goals.map(g => ui.editGoal === g.id ? editRow(g) : h('li', { class: g.done && 'done' },
      ahead ? null : check('g' + g.id, g.done, g.text, () => store.put('goal', g.id, { done: !g.done })), h('span', { class: 't' }, g.text),
      iconButton('edit', 'e' + g.id, `Edit ${g.text}`, () => { ui.editGoal = g.id; render(); list.querySelector('input').select(); }),
      iconButton('remove', 'x' + g.id, `Remove ${g.text}`, () => store.remove(g.id)))) : [h('li', { class: 'empty' }, k !== 'day' ? 'No goals yet.' : ahead ? 'Nothing for tomorrow yet.' : 'Nothing on today’s list yet.')]));
  }
  $('todoLabel').textContent = ui.day ? 'Add for tomorrow' : 'Add for today';

  const todo = goalsFor('day', today), left = goalsFor('day', c.addDays(today, -1)).filter(g => !g.done);
  $('beside').classList.toggle('stack', ui.range === 53); // the full year needs the whole width
  $('todoCount').textContent = todo.length ? `${todo.filter(g => g.done).length} of ${todo.length} done` : '';
  $('todo').replaceChildren(...(todo.length ? todo.map(g => h('li', { class: g.done && 'done' },
    h('button', { type: 'button', class: 'tick', 'data-k': 'd' + g.id, 'aria-pressed': String(!!g.done), onclick: () => store.put('goal', g.id, { done: !g.done }) }, h('i'), h('span', { class: 't' }, g.text))))
    : [h('li', { class: 'empty' }, 'Nothing on today’s list yet.')]));
  for (const [id, show] of [['carryFocus', true], ['carryToday', !ui.day]]) {
    $(id).hidden = !left.length || !show;
    $(id).replaceChildren(button(id, `Bring over ${left.length} unfinished from yesterday`, () => left.forEach(g => store.put('goal', g.id, { key: today }))));
  }
  dayTrip([{ id: 'day', name: 'Today', boat: 'small', at: trips.day }]);
  voyage([{ id: 'month', name: 'This month', boat: 'ship', at: trips.month }, { id: 'week', name: 'This week', boat: 'sloop', at: trips.week }]);
  $('dayScene').setAttribute('aria-label', `A boat sailing to the lighthouse, ${Math.floor(trips.day * 100)}% of the way to today’s target.`);
  $('voyage').setAttribute('aria-label', `Boats sailing to the lighthouse. This week ${Math.floor(trips.week * 100)}%, this month ${Math.floor(trips.month * 100)}% of the way.`);

  renderHeat(byDay, today, set);
  renderDay(sessions, now);

  friends.render();
  renderProfile(sessions, byDay, l, today, now);
  renderAccount();
  if (key && !document.activeElement?.dataset?.k) document.querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
const goalsFor = (period, key) => store.all('goal').filter(g => g.period === period && g.key === key).sort((a, b) => a.made - b.made);
function editRow(g) {
  const input = h('input', { value: g.text, maxlength: 140, 'aria-label': 'Edit item', required: true });
  const close = text => {
    input.blur(); ui.editGoal = null;
    if (text && store.get(g.id)) return store.put('goal', g.id, { text });
    if (text) say('That item was removed somewhere else, so it wasn’t saved.');
    render();
  };
  input.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  return h('li', {}, h('form', { class: 'editing', onsubmit: e => { e.preventDefault(); if (input.value.trim()) close(input.value.trim()); } },
    input, h('button', { type: 'submit' }, 'Save'), button('c' + g.id, 'Cancel', () => close(), { class: 'quiet' })));
}
const check = (key, on, label, click, disabled) => h('button', { type: 'button', class: 'check', 'data-k': key, 'aria-pressed': String(!!on), 'aria-label': `Done: ${label}`, onclick: click, disabled }, h('i'));

function renderHeat(byDay, today, set) {
  seg('range', [[53, 'Past year'], [13, 'Past 3 months']], ui.range, v => { ui.range = v; ui.heatPick = null; $('heat').dataset.r = ''; });
  const first = c.addDays(c.weekKey(today), -(ui.range - 1) * 7), cells = [h('span')];
  ['Mon', '', 'Wed', '', 'Fri', '', ''].forEach(w => cells.push(h('span', { class: 'w' }, w)));
  let sum = 0, days = 0;
  for (let w = 0; w < ui.range; w++) {
    const mon = c.addDays(first, w * 7), prev = c.addDays(mon, -7);
    const label = w > 0 && c.monthKey(mon) !== c.monthKey(prev) && w < ui.range - 1;
    cells.push(h('span', { class: 'm' }, label ? c.dateOf(mon).toLocaleDateString([], { month: 'short' }) : ''));
    for (let i = 0; i < 7; i++) {
      const d = c.addDays(mon, i), m = byDay.get(d) || 0;
      if (d > today) { cells.push(h('span')); continue; }
      if (m) { sum += m; days++; }
      cells.push(h('span', { class: `d l${c.heatLevel(m, set.day)}${ui.heatPick === d ? ' on' : ''}`, 'data-d': d, 'data-m': m }));
    }
  }
  const box = $('heat'), left = box.scrollLeft;
  box.replaceChildren(h('div', { class: ui.range === 53 ? 'heat year' : 'heat', role: 'img', 'aria-label': `${c.fmtMin(sum)} of focus over ${plural(days, 'day')}` }, cells));
  if (box.dataset.r !== String(ui.range)) { box.scrollLeft = box.scrollWidth; box.dataset.r = ui.range; } else box.scrollLeft = left;
  box.dataset.sum = sum ? `${c.fmtMin(sum)} of focus over ${plural(days, 'day')}.` : `No study in the past ${ui.range === 53 ? 'year' : '3 months'} yet. Start a session to light up today.`;
  heatText(ui.heatPick && box.querySelector(`[data-d="${ui.heatPick}"]`));
  $('legend').replaceChildren(h('span', {}, 'Less'), ...[0, 1, 2, 3, 4].map(n => h('i', { class: 'l' + n })), h('span', {}, 'More'));
  $('steps').textContent = `Click a day to see its sessions or remove one. Squares step up at 25%, 50% and 100% of your ${c.fmtMin(set.day)} daily target.`;
}
// The picked day's finished sessions, so a wrong one can be taken out.
function renderDay(sessions, now) {
  const list = ui.heatPick ? sessions.filter(s => c.dayKey(s.start) === ui.heatPick && c.statusOf(s, now) === 'done').sort((a, b) => a.start - b.start) : [];
  $('daySessions').hidden = !list.length;
  $('daySessions').replaceChildren(...list.map(s => h('li', {},
    h('span', { class: 't' }, `${c.fmtMin(s.minutes)}${s.title ? `, ${s.title}` : ''}`, h('small', {}, `${time(s.start)} to ${time(c.endOf(s, now))}`)),
    ...(ui.dropId === s.id
      ? [button('drop' + s.id, 'Yes, remove', () => { ui.dropId = null; store.remove(s.id); }), button('keep' + s.id, 'Keep', () => { ui.dropId = null; render(); }, { class: 'quiet' })]
      : [iconButton('remove', 'drop' + s.id, `Remove the ${c.fmtMin(s.minutes)} session from ${time(s.start)}`, () => { ui.dropId = s.id; render(); })]))));
}
function heatText(el) { $('heatRead').textContent = el ? `${longDate(el.dataset.d)}: ${+el.dataset.m ? c.fmtMin(+el.dataset.m) : 'no finished sessions'}` : $('heat').dataset.sum; }
$('heat').addEventListener('pointerover', e => heatText(e.target.closest('.d')));
$('heat').addEventListener('pointerleave', () => heatText(null));
$('heat').addEventListener('click', e => { const d = e.target.closest('.d')?.dataset.d; ui.heatPick = ui.heatPick === d ? null : d || null; render(); });
$('heat').addEventListener('keydown', e => {
  if (!e.key.startsWith('Arrow')) return;
  e.preventDefault();
  const today = c.dayKey(Date.now()), d = c.addDays(ui.heatPick || today, { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key]);
  if ($('heat').querySelector(`[data-d="${d}"]`)) { ui.heatPick = d; render(); $('heat').querySelector('.on').scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
});

const STATES = { local: 'This device only', signedout: 'Sign in', idle: 'Synced', syncing: 'Syncing', synced: 'Synced', offline: 'Offline', error: 'Sync problem' };
const DETAIL = { offline: 'You’re offline. Changes are saved here and will sync when you reconnect.', error: 'The server refused the last sync. Your changes are safe here. Check that supabase/schema.sql has been run.', syncing: 'Syncing now.' };
const me = () => ({ name: store.get('friend-profile')?.name || '', avatar: 'keeper', ...store.get('me') });
function renderAccount() {
  const s = sync.getState(), inn = !['local', 'signedout'].includes(s), my = me();
  $('account').textContent = STATES[s];
  $('account').hidden = ['idle', 'syncing', 'synced'].includes(s); // speaks up only when something needs you
  $('notSet').hidden = s !== 'local';
  $('signForm').hidden = s !== 'signedout';
  if ($('meLink').dataset.v !== my.avatar) { $('meLink').dataset.v = my.avatar; $('meLink').replaceChildren(avatar(my.avatar, 40)); }
  $('meLink').setAttribute('aria-label', my.name ? `Your profile, ${my.name}` : 'Your profile');
  $('meLink').title = my.name || 'Your profile';
  $('who').textContent = sync.user() || 'Not signed in';
  $('syncText').textContent = !inn ? 'Your records are only in this browser. Sign in to keep them safe and use them on your other devices.' : DETAIL[s] || 'Everything is synced.';
  $('inRow').hidden = !inn;
  $('outRow').hidden = inn;
}
function renderProfile(sessions, byDay, l, today, now) {
  const my = me();
  $('pAvatar').replaceChildren(avatar(my.avatar, 144));
  $('pName').textContent = my.name || 'Choose a username';
  const total = [...byDay.values()].reduce((a, b) => a + b, 0);
  $('pStats').replaceChildren(...[
    ['Total focus', c.fmtMin(total)], ['Sessions finished', sessions.filter(s => c.statusOf(s, now) === 'done').length], ['Current streak', plural(c.streak(byDay, today), 'day')],
    ['Best streak', plural(c.bestStreak(byDay), 'day')], ['Session length', c.fmtMin(l.minutes)],
  ].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, String(v)))));
  $('picks').replaceChildren(...AVATARS.map(id => button('av' + id, avatar(id, 64), () => store.put('profile', 'me', { ...my, avatar: id }), { 'aria-pressed': String(id === my.avatar), 'aria-label': avatarName(id), title: avatarName(id) })));
  if (document.activeElement !== $('userForm').elements.name) $('userForm').elements.name.value = my.name;
}
function setUsername(name) {
  store.put('profile', 'me', { ...me(), name });
  if (store.get('friend-profile')) store.put('profile', 'friend-profile', { name }); // friends see the same name
}

// ---- connected apps, on the Profile page. Fetched when the page opens and after a change, not on each redraw
let apps = [], appsFor = null, appsProblem = '', dropping = null, asked = 0;
async function loadApps() {
  const who = sync.user(), n = ++asked;
  if (who !== appsFor) { apps = []; appsProblem = ''; dropping = null; appsFor = who; renderApps(); }
  if (!who || !sync.configured) return;
  let list = [], problem = '';
  try { list = await sync.grants() || []; }
  catch (e) { if (e.status !== 404) problem = 'Couldn’t load your connected apps.'; }
  if (n !== asked || sync.user() !== who) return;
  apps = list.map(g => ({ ...g, client: { ...g.client, name: [...(g.client.name || 'An app with no name')].slice(0, 60).join('') } })); appsProblem = problem;
  renderApps();
}
function renderApps() {
  const key = document.activeElement?.dataset?.k;
  $('apps').hidden = !apps.length && !appsProblem;
  $('appList').hidden = $('appsNote').hidden = !apps.length;
  $('appsProblem').textContent = appsProblem;
  $('appList').replaceChildren(...apps.map(({ client, granted_at }) => h('li', {},
    h('span', { class: 't' }, h('bdi', {}, client.name), h('small', {}, `Allowed ${new Date(granted_at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}`)),
    h('span', { class: 'row' }, dropping === client.id
      ? [button('app' + client.id, 'Yes, disconnect', () => disconnect(client), { 'aria-label': `Yes, disconnect ${client.name}` }),
        button('stay' + client.id, 'Keep', () => { dropping = null; renderApps(); $('appList').querySelector(`[data-k="app${CSS.escape(client.id)}"]`)?.focus(); }, { class: 'quiet' })]
      : [button('app' + client.id, 'Disconnect', () => { dropping = client.id; renderApps(); }, { class: 'quiet', 'aria-label': `Disconnect ${client.name}` })]))));
  if (key?.startsWith('app')) $('appList').querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
async function disconnect(client) {
  $('appList').querySelectorAll('button').forEach(b => b.disabled = true);
  try { await sync.disconnect(client.id); say(`${client.name} was disconnected.`); }
  catch { say('Couldn’t disconnect. Check your connection and try again.'); }
  dropping = null;
  await loadApps();
}
sync.onState(() => { if (ui.page === 'profile' && sync.user() !== appsFor) loadApps(); });

// ---- forms
const onSubmit = (id, f) => $(id).addEventListener('submit', e => { e.preventDefault(); f(e.target.elements, e); });
onSubmit('planForm', f => {
  if (!f.title.value.trim()) return;
  store.put('plan', store.newId(), { title: f.title.value.trim(), time: f.time.value, day: c.addDays(c.dayKey(Date.now()), ui.day), done: false, made: Date.now() });
  const now = Date.now(), t = f.time.value, day = c.dayKey(now), set = settings();
  if (!ui.day && t && c.timeOn(day, t) < now - 10 * c.MIN && ui.fullDay !== day && c.lateStart({ sessions: store.all('session'), plans: [], settings: set, now, minutes: 15 }).late) say(`${time(c.timeOn(day, t))} has already passed, so that session is put away.`);
  f.title.value = f.time.value = ''; f.title.focus();
});
document.querySelectorAll('[data-goal]').forEach(form => form.addEventListener('submit', e => {
  e.preventDefault();
  const input = form.elements.text, period = form.dataset.goal;
  if (!input.value.trim()) return;
  store.put('goal', store.newId(), { text: input.value.trim(), period, key: c.periodKey(period, c.addDays(c.dayKey(Date.now()), period === 'day' ? ui.day : 0)), done: false, made: Date.now() });
  input.value = '';
}));
$('editTargets').onclick = () => $('openSettings').click();
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
$('openSettings').onclick = () => {
  const s = settings(), f = $('settingsForm').elements;
  f.dayStart.value = s.dayStart; f.dayEnd.value = s.dayEnd; f.day.value = s.day; f.week.value = s.week / 60; f.month.value = s.month / 60;
  $('settingsError').textContent = '';
  $('settings').showModal();
};
onSubmit('settingsForm', f => {
  const k = c.dayKey(Date.now());
  if (c.timeOn(k, f.dayEnd.value) <= c.timeOn(k, f.dayStart.value)) { $('settingsError').textContent = 'The day has to end after it starts. Bedtimes up to 3:59 in the morning are fine.'; return; }
  store.put('settings', 'settings', { dayStart: f.dayStart.value, dayEnd: f.dayEnd.value, day: +f.day.value, week: Math.round(f.week.value * 60), month: Math.round(f.month.value * 60) });
  $('settings').close();
});
function showPassword(on) {
  $('password').type = on ? 'text' : 'password';
  $('showPass').textContent = on ? 'Hide' : 'Show';
  $('showPass').setAttribute('aria-label', on ? 'Hide password' : 'Show password');
}
$('showPass').onclick = () => { showPassword($('password').type === 'password'); $('password').focus(); };
$('signin').addEventListener('close', () => showPassword(false));
let creating = false;
function signMode(create) {
  creating = create;
  $('hSign').textContent = create ? 'Create your account' : 'Welcome back';
  $('signIntro').textContent = create ? 'Records already in this browser come with you.' : 'Use the same account on your phone and laptop.';
  $('userField').hidden = !create;
  $('signForm').elements.username.required = create;
  $('password').autocomplete = create ? 'new-password' : 'current-password';
  $('signGo').textContent = create ? 'Create account' : 'Sign in';
  $('swapText').textContent = create ? 'Already have an account?' : 'New here?';
  $('swap').textContent = create ? 'Sign in' : 'Create an account';
}
const signSays = (text, good) => { $('signError').textContent = text; $('signError').classList.toggle('good', !!good); };
$('swap').onclick = () => { signSays(''); signMode(!creating); $('signForm').elements[creating ? 'username' : 'email'].focus(); };
function openSignin() {
  if (sync.user()) { location.hash = 'profile'; return; }
  signSays('');
  signMode(false);
  $('signin').showModal();
}
$('account').onclick = $('pSignin').onclick = openSignin;
$('syncNow').onclick = () => sync.sync();
$('signOut').onclick = () => { sync.signOut(); render(); say('Signed out.'); };
onSubmit('userForm', f => { const n = f.name.value.trim(); if (n) { setUsername(n); say('Username saved.'); } });
onSubmit('signForm', async f => {
  const btns = $('signForm').querySelectorAll('button'), name = f.username.value.trim();
  signSays('');
  if (creating && !name) { signSays('Choose a username.'); return; }
  btns.forEach(b => b.disabled = true);
  try {
    const r = await sync.signIn(f.email.value.trim(), f.password.value, creating, name);
    if (r === 'confirm') { signMode(false); signSays('Check your email for a link from Supabase. Open it, then sign in here. No email? You may already have an account.', true); }
    else {
      if (!store.get('me')?.name && !me().name && sync.signupName()) setUsername(sync.signupName());
      f.password.value = '';
      $('signin').close();
    }
  } catch (err) { signSays(err.status || err.message.startsWith('Sign-in') ? err.message : 'Couldn’t reach the server. Check your connection and try again.'); }
  btns.forEach(b => b.disabled = false);
  render();
});

addEventListener('error', e => { if (e.error?.name === 'QuotaExceededError') say('This browser is out of storage, so that wasn’t saved.'); });
store.onChange(() => { render(); tick(); });
sync.onState(renderAccount);
route();
render();
tick();
setInterval(tick, 250);
// Redraw as time passes, but never under someone's finger or pointer mid-press.
setInterval(() => { if (!document.hidden) render(); }, 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); tick(); } });
if ('serviceWorker' in navigator && location.hostname !== 'localhost') navigator.serviceWorker.register('sw.js');
navigator.storage?.persist?.();
