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
const time = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const hourName = n => new Date(2026, 0, 1, n).toLocaleTimeString([], { hour: 'numeric' });
const longDate = k => c.dateOf(k).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

const scene = createScene($('scene'), $('clock'), document.querySelector('.watch'));
const PAGES = ['focus', 'today', 'goals', 'drifts', 'friends', 'profile'];
const voyage = createVoyage($('sea'), $('seaTags'));
const ui = { page: 'focus', todoDay: 0, editGoal: null, dropId: null, planDay: 0, range: 13, confirmStop: false, fullDay: null, heatPick: null, hourPick: null };
const ladder = (sessions, now) => c.ladder(sessions, now, store.get('length'));
const settings = () => ({ ...c.DEFAULTS, ...store.get('settings') });
const friends = createFriends({ h, button, say, settings, onPage: () => ui.page === 'friends' && !document.hidden, seg });
let said = null;
let wasActive;

function say(text, undo) {
  said = { text, undo, until: Date.now() + 8000 };
  renderSaid();
}
function renderSaid() {
  if (said && Date.now() > said.until && !$('said').contains(document.activeElement)) said = null;
  const onFocus = ui.page === 'focus';
  $(onFocus ? 'toast' : 'said').replaceChildren();
  const box = $(onFocus ? 'said' : 'toast');
  if (box.shown === said && (!said || box.hasChildNodes())) return;
  box.shown = said;
  box.replaceChildren(...(said ? [said.text, said.undo ? ' ' : '', ...(said.undo ? [button('undo', 'Undo', () => { const f = said.undo; said = null; f(); renderSaid(); }, { class: 'quiet' })] : [])] : []));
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
function drift() {
  const now = Date.now(), id = store.newId();
  store.put('drift', id, { at: now, sessionId: c.activeSession(store.all('session'), now)?.id || null });
  say(`Drift logged at ${time(now)}.`, () => store.remove(id));
}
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
      const l = ladder(store.all('session'), now);
      say(l.minutes > ended.minutes ? `Finished. Your sessions are now ${l.minutes} minutes.` : `Finished. ${ended.minutes} minutes counted.`);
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
  const sessions = store.all('session'), plans = store.all('plan'), drifts = store.all('drift');
  const active = c.activeSession(sessions, now), l = ladder(sessions, now);
  const byDay = c.minutesByDay(sessions, now), tot = c.totals(byDay, today);
  const late = c.lateStart({ sessions, plans, settings: set, now, minutes: l.minutes });
  const lateOn = late.late && ui.fullDay !== today;

  // hero
  const mode = !active ? 'idle' : active.pausedAt ? 'paused' : 'running';
  document.documentElement.dataset.mode = mode;
  scene({ mode, minutes: active?.minutes || l.minutes, count: l.top ? 3 : l.count, drifts: drifts.filter(d => c.dayKey(d.at) === today).length });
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
    ? [button('count', 'Yes, count it', () => { store.put('session', waiting.id, { counted: true }); say(`${c.fmtMin(waiting.minutes)} counted.`); }, { class: 'primary' }),
      button('uncount', 'No, remove it', () => { store.remove(waiting.id); say('Removed. Nothing was counted.'); })]
    : !active
    ? [button('start', `Start ${l.minutes} minutes`, () => start(), { class: 'primary' }), button('drift', 'I drifted', drift)]
    : ui.confirmStop
      ? [button('drift', 'Keep going', () => { ui.confirmStop = false; render(); }, { class: 'primary' }), button('stop', 'Stop, count returns to 0', stop)]
      : [...(active.pausedAt ? [button('pause', 'Resume', pause, { class: 'primary' })] : [button('drift', 'I drifted', drift, { class: 'primary' }), button('pause', 'Pause', pause)]), button('stop', 'Stop early', () => { ui.confirmStop = true; render(); })]));

  // today
  $('date').textContent = longDate(today);
  $('late').hidden = !late.late;
  if (late.late) $('late').replaceChildren(h('div', { class: 'lateness' }, lateOn ? [
    h('strong', {}, late.remaining >= l.minutes ? 'Late start. Here’s what’s still possible.' : `Nothing more fits before ${set.dayEnd}.`),
    h('p', {}, late.remaining >= l.minutes
      ? (late.done >= set.day ? `You’ve met today’s ${c.fmtMin(set.day)} target.` : late.reachable >= set.day ? `Your full ${c.fmtMin(set.day)} target still fits: ${c.fmtMin(set.day - late.done)} to go, with ${c.fmtMin(late.remaining)} left before ${set.dayEnd}.` : `${c.fmtMin(late.remaining)} left before ${set.dayEnd}. You can still reach ${c.fmtMin(late.reachable)} today.`)
      : 'Write tomorrow’s promise and rest.'),
    late.gone.length ? h('p', { class: 'muted' }, `${plural(late.gone.length, 'planned session')} no longer ${late.gone.length === 1 ? 'fits' : 'fit'} today.`) : null,
    h('div', { class: 'row' }, button('full', 'Show the full day', () => { ui.fullDay = today; render(); }, { class: 'quiet' }),
      late.gone.length ? button('move', 'Move them to tomorrow', () => late.gone.forEach(p => store.put('plan', p.id, { day: c.addDays(today, 1) })), { class: 'quiet' }) : null),
  ] : button('full', 'Show only what’s still possible', () => { ui.fullDay = null; render(); }, { class: 'quiet' })));

  renderPromises(today);

  const day = c.addDays(today, ui.planDay);
  seg('planDay', [[0, 'Today'], [1, 'Tomorrow']], ui.planDay, v => ui.planDay = v);
  const hidden = lateOn && !ui.planDay ? new Set(late.gone.map(p => p.id)) : new Set();
  const shown = c.sortPlans(plans.filter(p => p.day === day && !hidden.has(p.id) && !(lateOn && !ui.planDay && c.planDone(p, sessions, now))));
  $('plans').replaceChildren(...(shown.length ? shown.map(p => {
    const done = c.planDone(p, sessions, now), earned = done && !p.done;
    return h('li', { class: done && 'done' },
      check('p' + p.id, done, p.title, () => store.put('plan', p.id, { done: !p.done }), earned),
      p.time ? h('span', { class: 'at num' }, p.time) : null,
      h('span', { class: 't' }, p.title),
      !done && !active && !ui.planDay ? button('go' + p.id, 'Start', () => start(p), { 'aria-label': `Start ${p.title}` }) : null,
      button('x' + p.id, 'Remove', () => store.remove(p.id), { class: 'quiet', 'aria-label': `Remove ${p.title}` }));
  }) : [h('li', { class: 'empty' }, ui.planDay ? 'Nothing planned for tomorrow.' : lateOn ? 'No planned sessions left for today.' : 'Nothing planned today.')]));

  const trips = {};
  for (const k of ['day', 'week', 'month']) {
    const v = tot[k], target = set[k], left = target - v, goals = goalsFor(k, k === 'day' ? c.addDays(today, ui.todoDay) : c.periodKey(k, today));
    trips[k] = Math.min(1, v / target);
    $('amt-' + k).textContent = c.fmtMin(v);
    $('of-' + k).textContent = `of ${c.fmtMin(target)} focused`;
    $('togo-' + k).textContent = left > 0 ? `${c.fmtMin(left)} to go, about ${plural(Math.ceil(left / l.minutes), 'session')}.` : 'Target reached. You’re in harbour.';
    $('count-' + k).textContent = goals.length ? `${goals.filter(g => g.done).length} of ${goals.length} done` : '';
    const list = $('goals-' + k), ahead = k === 'day' && ui.todoDay;
    if (list.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') continue; // don't wipe what you're typing
    list.replaceChildren(...(goals.length ? goals.map(g => ui.editGoal === g.id ? editRow(g) : h('li', { class: g.done && 'done' },
      ahead ? null : check('g' + g.id, g.done, g.text, () => store.put('goal', g.id, { done: !g.done })), h('span', { class: 't' }, g.text),
      button('e' + g.id, 'Edit', () => { ui.editGoal = g.id; render(); list.querySelector('input').select(); }, { class: 'quiet', 'aria-label': `Edit ${g.text}` }),
      button('x' + g.id, 'Remove', () => store.remove(g.id), { class: 'quiet', 'aria-label': `Remove ${g.text}` }))) : [h('li', { class: 'empty' }, k !== 'day' ? 'No goals yet.' : ahead ? 'Nothing for tomorrow yet.' : 'Nothing on today’s list yet.')]));
  }
  seg('todoDay', [[0, 'Today'], [1, 'Tomorrow']], ui.todoDay, v => { ui.todoDay = v; ui.editGoal = null; });
  $('todoLabel').textContent = ui.todoDay ? 'Add for tomorrow' : 'Add for today';

  const todo = goalsFor('day', today), left = goalsFor('day', c.addDays(today, -1)).filter(g => !g.done);
  $('beside').classList.toggle('stack', ui.range === 53); // the full year needs the whole width
  $('todoCount').textContent = todo.length ? `${todo.filter(g => g.done).length} of ${todo.length} done` : '';
  $('todo').replaceChildren(...(todo.length ? todo.map(g => h('li', { class: g.done && 'done' },
    h('button', { type: 'button', class: 'tick', 'data-k': 'd' + g.id, 'aria-pressed': String(!!g.done), onclick: () => store.put('goal', g.id, { done: !g.done }) }, h('i'), h('span', { class: 't' }, g.text))))
    : [h('li', { class: 'empty' }, 'Nothing on today’s list yet.')]));
  $('carry').hidden = !left.length;
  $('carry').replaceChildren(button('carry', `Bring over ${left.length} unfinished from yesterday`, () => left.forEach(g => store.put('goal', g.id, { key: today }))));
  voyage(trips);
  $('voyage').setAttribute('aria-label', `Boats sailing to the lighthouse. Today ${Math.floor(trips.day * 100)}%, this week ${Math.floor(trips.week * 100)}%, this month ${Math.floor(trips.month * 100)}% of the way.`);

  renderHeat(byDay, today, set);
  renderDay(sessions, now);
  renderDrifts(drifts, now);

  friends.render();
  renderProfile(sessions, byDay, l, today, now);
  renderAccount();
  if (key && !document.activeElement?.dataset?.k) document.querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
const goalsFor = (period, key) => store.all('goal').filter(g => g.period === period && g.key === key).sort((a, b) => a.made - b.made);
function editRow(g) {
  const input = h('input', { value: g.text, maxlength: 140, 'aria-label': 'Edit item', required: true });
  const close = text => { input.blur(); ui.editGoal = null; if (text) store.put('goal', g.id, { text }); else render(); };
  input.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  return h('li', {}, h('form', { class: 'editing', onsubmit: e => { e.preventDefault(); if (input.value.trim()) close(input.value.trim()); } },
    input, h('button', { type: 'submit' }, 'Save'), button('c' + g.id, 'Cancel', () => close(), { class: 'quiet' })));
}
const check = (key, on, label, click, disabled) => h('button', { type: 'button', class: 'check', 'data-k': key, 'aria-pressed': String(!!on), 'aria-label': `Done: ${label}`, onclick: click, disabled }, h('i'));

function renderPromises(today) {
  const yest = c.addDays(today, -1), block = (day, title) => {
    const p = store.get('promise:' + day);
    if (!p) return null;
    const mark = v => () => store.put('promise', 'promise:' + day, { result: p.result === v ? null : v });
    return h('div', { class: 'promise' }, h('p', { class: 'muted' }, title), h('blockquote', {}, p.text),
      h('div', { class: 'row' }, button('kept' + day, 'Kept', mark('kept'), { 'aria-pressed': String(p.result === 'kept') }), button('broken' + day, 'Broken', mark('broken'), { 'aria-pressed': String(p.result === 'broken') })));
  };
  const old = store.get('promise:' + yest);
  $('promiseToday').replaceChildren(...[old && !old.result ? block(yest, 'Yesterday’s promise, still unmarked') : null,
    block(today, 'Today’s promise') || h('p', { class: 'promise muted' }, 'No promise for today. Write tomorrow’s tonight.')].filter(Boolean));

  const next = store.get('promise:' + c.addDays(today, 1)), input = $('promiseForm').elements.text;
  if (document.activeElement !== input && input.dataset.saved !== (next?.text || '') + today) { input.value = next?.text || ''; input.dataset.saved = (next?.text || '') + today; }
  $('promiseFor').textContent = `On ${c.dateOf(c.addDays(today, 1)).toLocaleDateString([], { weekday: 'long' })} I will`;
  const days = Array.from({ length: 14 }, (_, i) => c.addDays(today, i - 13)), res = days.map(d => store.get('promise:' + d)?.result);
  const kept = res.filter(r => r === 'kept').length, marked = res.filter(Boolean).length;
  $('promiseLog').replaceChildren(...(marked ? [
    h('div', { class: 'marks', 'aria-hidden': 'true' }, days.map((d, i) => h('span', { class: res[i], title: longDate(d) }, res[i] === 'kept' ? '✓' : res[i] === 'broken' ? '✕' : ''))),
    h('p', { class: 'muted' }, `${kept} kept of ${marked} marked in the last 14 days.`)] : []));
}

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
      : [button('drop' + s.id, 'Remove', () => { ui.dropId = s.id; render(); }, { class: 'quiet', 'aria-label': `Remove the ${c.fmtMin(s.minutes)} session from ${time(s.start)}` })]))));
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

function renderDrifts(drifts, now) {
  const hours = c.driftHours(drifts, now - 30 * 864e5), total = hours.reduce((a, x) => a + x.n, 0), max = Math.max(...hours.map(x => x.n));
  if (!total) { $('driftRead').textContent = ''; $('drifts').replaceChildren(h('p', { class: 'muted' }, 'Tap “I drifted” whenever you reach for your phone. The hours it happens most will show up here.')); return; }
  const peaks = hours.filter(x => x.n === max);
  const base = `${plural(total, 'drift')} in the last 30 days.` + (total >= 5 && peaks.length === 1 ? ` Most often in the hour from ${hourName(peaks[0].hour)}.` : '');
  const tell = x => $('driftRead').textContent = x ? `${hourName(x.hour)} to ${hourName((x.hour + 1) % 24)}: ${plural(x.n, 'drift')}` : base;
  $('drifts').replaceChildren(h('div', { class: 'bars', onpointerleave: () => tell(hours.find(x => x.hour === ui.hourPick)) }, hours.map(x =>
    h('button', { type: 'button', 'data-k': 'h' + x.hour, class: ui.hourPick === x.hour && 'on', 'aria-label': `${hourName(x.hour)}: ${plural(x.n, 'drift')}`, onpointerenter: () => tell(x), onfocus: () => tell(x), onclick: () => { ui.hourPick = ui.hourPick === x.hour ? null : x.hour; render(); } },
      x.n === max && peaks.length === 1 ? h('b', {}, String(x.n)) : null, x.n ? h('i', { style: `height:${x.n / max * 82}%` }) : null))),
    h('div', { class: 'hours', 'aria-hidden': 'true' }, [4, 8, 12, 16, 20, 0].map(n => h('span', {}, hourName(n)))));
  tell(hours.find(x => x.hour === ui.hourPick));
}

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
  const my = me(), kept = store.all('promise').filter(p => p.result === 'kept').length;
  $('pAvatar').replaceChildren(avatar(my.avatar, 144));
  $('pName').textContent = my.name || 'Choose a username';
  const total = [...byDay.values()].reduce((a, b) => a + b, 0);
  $('pStats').replaceChildren(...[
    ['Total focus', c.fmtMin(total)], ['Sessions finished', sessions.filter(s => c.statusOf(s, now) === 'done').length], ['Current streak', plural(c.streak(byDay, today), 'day')],
    ['Best streak', plural(c.bestStreak(byDay), 'day')], ['Session length', c.fmtMin(l.minutes)], ['Promises kept', kept],
  ].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', { class: 'num' }, String(v)))));
  $('picks').replaceChildren(...AVATARS.map(id => button('av' + id, avatar(id, 64), () => store.put('profile', 'me', { ...my, avatar: id }), { 'aria-pressed': String(id === my.avatar), 'aria-label': avatarName(id), title: avatarName(id) })));
  if (document.activeElement !== $('userForm').elements.name) $('userForm').elements.name.value = my.name;
}
function setUsername(name) {
  store.put('profile', 'me', { ...me(), name });
  if (store.get('friend-profile')) store.put('profile', 'friend-profile', { name }); // friends see the same name
}

// ---- forms
const onSubmit = (id, f) => $(id).addEventListener('submit', e => { e.preventDefault(); f(e.target.elements, e); });
onSubmit('planForm', f => {
  if (!f.title.value.trim()) return;
  store.put('plan', store.newId(), { title: f.title.value.trim(), time: f.time.value, day: c.addDays(c.dayKey(Date.now()), ui.planDay), done: false, made: Date.now() });
  const now = Date.now(), t = f.time.value, day = c.dayKey(now), set = settings();
  if (!ui.planDay && t && c.timeOn(day, t) < now - 10 * c.MIN && ui.fullDay !== day && c.lateStart({ sessions: store.all('session'), plans: [], settings: set, now, minutes: 15 }).late) say(`${t} has already passed, so that session is put away.`);
  f.title.value = f.time.value = ''; f.title.focus();
});
document.querySelectorAll('[data-goal]').forEach(form => form.addEventListener('submit', e => {
  e.preventDefault();
  const input = form.elements.text, period = form.dataset.goal;
  if (!input.value.trim()) return;
  store.put('goal', store.newId(), { text: input.value.trim(), period, key: c.periodKey(period, c.addDays(c.dayKey(Date.now()), period === 'day' ? ui.todoDay : 0)), done: false, made: Date.now() });
  input.value = '';
}));
$('editTargets').onclick = () => $('openSettings').click();
onSubmit('promiseForm', (f, e) => {
  if (!f.text.value.trim()) return;
  store.put('promise', 'promise:' + c.addDays(c.dayKey(Date.now()), 1), { text: f.text.value.trim(), result: null });
  const b = e.target.querySelector('button'); b.textContent = 'Saved'; setTimeout(() => b.textContent = 'Save', 1800);
});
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
