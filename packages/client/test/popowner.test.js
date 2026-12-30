// The owner's side of the pop-out windows (#2278, docs/specs/popout-windows.md row 2, and Decision 9), with a fake window: nothing opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROTOCOL, popEnd, readHash } from '../popchannel.js';
import { BLOCKED, ID_KEY, OPEN_ALREADY, WIDE_DESK, canPopOut, createPopOwner, forwarded, popSize, takeId } from '../popowner.js';
import { newGame } from '../../rules/src/scenario.js';

function fakeBC() {
  const all = [], log = [];
  class BC {
    constructor(name) { this.name = name; all.push(this); }
    postMessage(data) { log.push(structuredClone(data)); for (const c of all) if (c !== this && c.name === this.name) c.onmessage?.({ data: structuredClone(data) }); }
    close() { all.splice(all.indexOf(this), 1); }
  }
  return { BC, log };
}
const mem = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
function fakeWin(bus = fakeBC(), { wide = true, sessionStorage = mem() } = {}) {
  const opened = [], later = [], on = {};
  return { bus, opened, later, on, BroadcastChannel: bus.BC, sessionStorage, localStorage: mem(), crypto: globalThis.crypto, location: { pathname: '/game/' },
    matchMedia: (q) => ({ matches: wide && q === WIDE_DESK }), open: (...a) => { opened.push(a); return null; }, setTimeout: (fn) => later.push(fn), addEventListener: (k, fn) => { on[k] = fn; } };
}
const PID = 'feedfacefeedface';
function popFor(win, url) {
  const { id } = readHash(url.slice(url.indexOf('#'))), seen = { state: [], events: [], ui: [], gone: [] };
  const end = popEnd({ BC: win.bus.BC, id, pid: PID, panel: 'turns', on: { state: (m) => seen.state.push(m), events: (e) => seen.events.push(e), ui: (m) => seen.ui.push(m), gone: (w) => seen.gone.push(w) } });
  return { end, seen, id };
}
const owner = (win, over = {}) => createPopOwner({ win, ui: () => ({ theme: 'classic' }), packs: () => [], known: (t) => t === 'harm', act: (a, reply) => reply({ ok: true }), focus() {}, told() {}, ...over });
const YOU = { role: 'dm', userId: 'u1', name: 'Dana', code: 'ABC234', token: 'SECRET-TOKEN', approved: true };

test('the window is opened with a random id in the fragment and no handle on either side', () => {
  const win = fakeWin(), o = owner(win);
  o.open('turns');
  const [url, name, features] = win.opened[0];
  assert.match(url, /^\/game\/popout\.html#popout=[0-9a-f]{32}&panel=turns$/);
  assert.equal(name, 'hextable-pop-turns');
  assert.match(features, /(^|,)noopener(,|$)/);
  const other = fakeWin(); owner(other).open('turns');
  assert.notEqual(other.opened[0][0], url);
});

test('popout.html is opened beside the game page, at a root, in a sub-path and from index.html', () => {
  for (const [pathname, page] of [['/', '/popout.html'], ['/index.html', '/popout.html'], ['/hextable/', '/hextable/popout.html'], ['/hextable/index.html', '/hextable/popout.html']]) {
    const win = fakeWin(); win.location.pathname = pathname;
    owner(win).open('turns');
    assert.equal(win.opened[0][0].split('#')[0], page, pathname);
  }
});

test('an update reaches the pop-out as it was given, without the seed, the timeline, the token or the code', () => {
  const win = fakeWin(), o = owner(win), state = newGame(5);
  state.timeline.push({ type: 'note', text: 'kept for the save' });
  o.open('turns');
  o.update(YOU, state, []);
  const pop = popFor(win, win.opened[0][0]);
  const got = pop.seen.state.at(-1);
  const { rng, timeline, ...rest } = state;
  assert.ok(rng !== undefined && timeline.length);
  assert.deepEqual(got.state, structuredClone(rest), 'the owner\'s view, nothing added');
  assert.deepEqual(got.you, { role: 'dm', userId: 'u1', name: 'Dana' });
  o.update(YOU, state, [{ type: 'note' }]);
  assert.deepEqual(pop.seen.events.at(-1), [{ type: 'note' }]);
  const keys = new Set(), walk = (v) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); } };
  walk(win.bus.log);
  for (const k of ['rng', 'seed', 'timeline', 'token', 'code', 'session']) assert.ok(!keys.has(k), `${k} crossed`);
  assert.ok(!JSON.stringify(win.bus.log).includes('SECRET-TOKEN'));
  assert.equal(forwarded(state).entities, state.entities);
});

test('an action goes to the owner\'s act, and a refusal returns with the owner\'s words', async () => {
  const acts = [];
  const win = fakeWin(), o = owner(win, { act: (a, reply) => { acts.push(a); reply(a.amount > 0 ? { ok: true } : { ok: false, code: 'refused', error: 'Type an amount first.' }); } });
  o.open('turns'); o.update(YOU, newGame(5), []);
  const pop = popFor(win, win.opened[0][0]);
  assert.deepEqual(await pop.end.send({ type: 'harm', actor: 'fighter', amount: 2 }), { ok: true });
  assert.deepEqual(await pop.end.send({ type: 'harm', actor: 'fighter', amount: 0 }), { ok: false, code: 'refused', error: 'Type an amount first.' });
  assert.equal(acts.length, 2);
});

test('a second request does not open a second window; a window never heard from is said to be blocked', () => {
  const told = [], win = fakeWin(), o = owner(win, { told: (w) => told.push(w) });
  o.open('turns');
  win.later.shift()();
  assert.deepEqual(told, [BLOCKED]);
  popFor(win, win.opened[0][0]);
  assert.equal(o.open('turns'), false);
  assert.equal(win.opened.length, 1);
  assert.deepEqual(told, [BLOCKED, OPEN_ALREADY]);
});

test('leaving the table closes the pop-outs, and nothing of it is served after', () => {
  const win = fakeWin(), o = owner(win);
  o.open('turns'); o.update(YOU, newGame(5), []);
  const pop = popFor(win, win.opened[0][0]);
  o.leave();
  assert.deepEqual(pop.seen.gone, ['gone']);
  const n = win.bus.log.filter((m) => m.type === 'state').length;
  pop.end.tick();
  assert.equal(win.bus.log.filter((m) => m.type === 'state').length, n);
});

test('a reload keeps the id; a duplicated tab does not copy it; a second window has its own', () => {
  const store = mem(), win = fakeWin(undefined, { sessionStorage: store });
  let first;
  win.BroadcastChannel = class extends win.bus.BC { constructor(name) { super(name); first = this; } };
  const o = owner(win);
  o.open('turns');
  assert.equal(store.m.has(ID_KEY), false, 'not in storage while the window runs, so a duplicate copies nothing');
  o.update(YOU, newGame(5), []);
  const pop = popFor(win, win.opened[0][0]);
  win.on.pagehide();
  assert.deepEqual(pop.seen.gone, ['closed']);
  assert.equal(store.m.get(ID_KEY), pop.id);
  first.close();       // the page is gone
  const again = owner(fakeWin(win.bus, { sessionStorage: store }));
  again.update(YOU, newGame(5), []);
  pop.end.tick();
  again.update(YOU, newGame(5), []);
  assert.equal(pop.seen.state.length, 3, 'the reloaded owner woke it');
  assert.equal(takeId(mem()), null);
});

test('offered only with a fine pointer on a wide screen and a browser that has the pieces (Decision 7 and 8)', () => {
  assert.equal(canPopOut(fakeWin()), true);
  assert.equal(canPopOut(fakeWin(undefined, { wide: false })), false);
  assert.equal(canPopOut({ ...fakeWin(), BroadcastChannel: undefined }), false);
  const phone = fakeWin(undefined, { wide: false });
  assert.equal(owner(phone).open('turns'), false);
  assert.deepEqual(phone.opened, []);
});

test('the remembered size is a size and is kept in bounds', () => {
  const s = mem();
  assert.deepEqual(popSize(s, 'turns'), { w: 440, h: 640 });
  s.setItem('hextable.popout.turns', JSON.stringify({ w: 9, h: 1e9 }));
  assert.deepEqual(popSize(s, 'turns'), { w: 320, h: 1600 });
  s.setItem('hextable.popout.turns', 'nonsense');
  assert.deepEqual(popSize(s, 'turns'), { w: 440, h: 640 });
  assert.equal(PROTOCOL, 1);
});

test('app.js: received() hands the update on first, and a pop-out\'s action goes through act()', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /function received\(state, events, fresh\) \{\n {2}POP\.update\(T\.you, state, events, fresh\);/);
  const popAct = /function popAct\(action, reply\) \{[\s\S]*?\n\}/.exec(app)[0];
  assert.match(popAct, /T\.ask\(action, \(\) => \{ went = act\(action\); \}\)/);
  assert.doesNotMatch(popAct, /T\.send\(/);
});

// #2317: the main window was closed, not reloaded, so the new one has a new channel id.
// A window whose page can be taken away: its channels are closed, as the browser closes them.
function dying(bus) {
  const win = fakeWin(bus), mine = [];
  win.BroadcastChannel = class extends win.bus.BC { constructor(name) { super(name); mine.push(this); } };
  win.gone = () => { win.on.pagehide(); for (const c of mine) c.close(); };
  return win;
}
test('a main window opened again in the same seat wakes the pop-outs left behind, and opens no second one', () => {
  const win = dying(), o = owner(win);
  o.open('turns'); o.update(YOU, newGame(5), []);
  const pop = popFor(win, win.opened[0][0]);
  win.gone();
  const next = fakeWin(win.bus), told = [], again = owner(next, { told: (w) => told.push(w) });
  again.update(YOU, newGame(5), [], true);
  assert.equal(pop.seen.state.length, 2, 'woken by the first view of the seat');
  assert.equal(again.has('turns'), true);
  assert.equal(again.open('turns'), false);
  assert.deepEqual(next.opened, []);
  assert.deepEqual(told, [OPEN_ALREADY]);
  again.update(YOU, newGame(5), [{ type: 'note' }]);
  assert.deepEqual(pop.seen.events.at(-1), [{ type: 'note' }]);
});

test('a pop-out that noticed late asks for its seat; another seat\'s window is never followed', () => {
  const win = dying(), o = owner(win);
  o.open('turns'); o.update(YOU, newGame(5), []);
  const pop = popFor(win, win.opened[0][0]);
  const player = owner(fakeWin(win.bus));
  const next = owner(fakeWin(win.bus));
  next.update(YOU, newGame(5), []);       // said while the pop-out still had its owner: not followed
  assert.equal(next.has('turns'), false);
  win.gone();
  player.update({ role: 'player', userId: 'u2', name: 'Pip' }, newGame(5), []);
  pop.end.tick();
  assert.equal(player.has('turns'), false);
  assert.equal(next.has('turns'), true, 'its own seat answered the question');
  assert.equal(pop.seen.state.length, 2);
});

test('a pop-out of a table left for good is not woken', () => {
  const win = dying(), o = owner(win);
  o.open('turns'); o.update(YOU, newGame(5), []);
  const pop = popFor(win, win.opened[0][0]);
  o.leave();
  const again = owner(fakeWin(win.bus));
  again.update(YOU, newGame(5), []);
  pop.end.tick();
  assert.equal(again.has('turns'), false);
});

// #2354 (DEBT T532): solo has one seat name, so the view also says which save it is; a window that only looks says none.
const SOLO = (save) => ({ role: 'dm', userId: 'local', name: 'You', save });
test('a solo pop-out left behind follows the save it was showing, not a copy, a new game or a window that only looks', () => {
  const win = dying(), o = owner(win);
  o.open('turns'); o.update(SOLO('one'), newGame(5), []);
  const pop = popFor(win, win.opened[0][0]);
  win.gone();
  const looking = owner(fakeWin(win.bus)); looking.update(SOLO(null), newGame(6), [], true); pop.end.tick();
  assert.equal(looking.has('turns'), false, 'a read-only window');
  const other = owner(fakeWin(win.bus)); other.update(SOLO('two'), newGame(6), [], true); pop.end.tick();
  assert.equal(other.has('turns'), false, 'another save');
  assert.equal(pop.seen.state.length, 1);
  assert.equal(pop.seen.gone.at(-1), 'other', 'it says its table is gone');
  const back = owner(fakeWin(win.bus)); back.update(SOLO('one'), newGame(5), [], true);
  assert.equal(back.has('turns'), true, 'its own save opened again wakes it');
  assert.equal(pop.seen.state.length, 2);
});
