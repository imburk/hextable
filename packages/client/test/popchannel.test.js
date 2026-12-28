// The pop-out channel (#2278, docs/specs/popout-windows.md row 1), with a fake channel class: nothing here opens a BroadcastChannel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS, PROTOCOL, channelName, isChannelId, newId, ownerEnd, popEnd, popHash, readHash } from '../popchannel.js';

// Delivery is at once and by structured clone, to every other channel of the same name, as a BroadcastChannel's is.
function fakeBC() {
  const all = [], log = [];
  class BC {
    constructor(name) { this.name = name; all.push(this); }
    postMessage(data) { const sent = structuredClone(data); log.push({ name: this.name, data: sent }); for (const c of all) if (c !== this && c.name === this.name) c.onmessage?.({ data: structuredClone(sent) }); }
    close() { all.splice(all.indexOf(this), 1); }
  }
  return { BC, log };
}
const ID = 'a'.repeat(32), PID = '0123456789abcdef';
function pair({ view = { you: { role: 'dm' }, state: { clock: 1, entities: {} }, packs: [] }, act = (a, reply) => reply({ ok: true }) } = {}) {
  const bus = fakeBC(), clock = { t: 1000 }, seen = { acts: [], focus: [], state: [], events: [], ui: [], gone: [] }, box = { view };
  const owner = ownerEnd({ BC: bus.BC, id: ID, now: () => clock.t, known: (t) => t === 'harm' || t === 'mend', current: () => box.view, ui: () => ({ theme: 'classic' }), act: (a, reply) => { seen.acts.push(a); act(a, reply); }, focus: (...a) => seen.focus.push(a) });
  const open = (over = {}) => popEnd({ BC: bus.BC, id: ID, pid: PID, panel: 'turns', now: () => clock.t, on: { state: (m) => seen.state.push(m), events: (e) => seen.events.push(e), ui: (m) => seen.ui.push(m), gone: (w) => seen.gone.push(w) }, ...over });
  const raw = (m) => { const c = new bus.BC(channelName(ID)); c.postMessage(m); c.close(); };
  return { bus, clock, seen, box, owner, open, raw };
}
const msg = (type, body) => ({ v: PROTOCOL, type, pid: PID, ...body });

test('hello gets a whole state, the same as the owner\'s, and nothing added', () => {
  const w = pair(); w.open();
  assert.equal(w.seen.state.length, 1);
  const { you, state, packs } = w.seen.state[0];
  assert.deepEqual({ you, state, packs }, w.box.view);
  assert.deepEqual(Object.keys(w.seen.state[0]).sort(), ['fresh', 'packs', 'seq', 'state', 'type', 'v', 'you']);
  assert.equal(w.seen.ui[0].theme, 'classic');
});

test('an update reaches it; a stale seq is dropped; events of a gap wait for the state', () => {
  const w = pair(); w.open();
  w.box.view = { ...w.box.view, state: { clock: 2, entities: {} } };
  w.owner.update([{ type: 'note' }]);
  assert.equal(w.seen.state.at(-1).state.clock, 2);
  assert.deepEqual(w.seen.events, [[{ type: 'note' }]]);
  const seq = w.seen.state.at(-1).seq, n = w.seen.state.length;
  w.raw({ v: PROTOCOL, type: 'state', seq: seq - 1, fresh: false, state: { clock: 0 } });
  assert.equal(w.seen.state.length, n, 'older than what is shown');
  w.raw({ v: PROTOCOL, type: 'events', seq: seq + 2, events: [{ type: 'gap' }] });
  assert.equal(w.seen.events.length, 1);
  w.raw({ v: PROTOCOL, type: 'state', seq: seq + 2, fresh: false, state: { clock: 3 } });
  w.raw({ v: PROTOCOL, type: 'events', seq: seq + 2, events: [{ type: 'after' }] });
  assert.equal(w.seen.events.length, 2);
});

test('act reaches the owner\'s act and the answer comes back for its id, with the owner\'s words', async () => {
  const w = pair({ act: (a, reply) => (a.type === 'harm' ? reply({ ok: true }) : reply({ ok: false, code: 'refused', error: 'No such creature.' })) });
  const pop = w.open();
  const good = pop.send({ type: 'harm', actor: 'x', amount: 2 }), bad = pop.send({ type: 'mend', actor: 'y', amount: 2 });
  assert.deepEqual(await good, { ok: true });
  assert.deepEqual(await bad, { ok: false, code: 'refused', error: 'No such creature.' });
  assert.deepEqual(w.seen.acts, [{ type: 'harm', actor: 'x', amount: 2 }, { type: 'mend', actor: 'y', amount: 2 }]);
  pop.focus('x', true);
  assert.deepEqual(w.seen.focus, [['x', true]]);
});

test('an unknown type, a wrong shape, an unknown action and an oversize message are dropped and counted, not answered', () => {
  const w = pair(); w.open();
  const posted = () => w.bus.log.length, before = posted();
  const bad = [
    msg('state', { seq: 1 }), msg('nonsense', {}), msg('hello', { panel: 'sheet', need: true }), msg('hello', { panel: 'turns', need: true, token: 't' }),
    msg('act', { id: 1, action: { type: 'notAnAction' } }), msg('act', { id: 0, action: { type: 'harm' } }), msg('act', { id: {}, action: { type: 'harm' } }),
    msg('act', { id: 1, action: 'harm' }), msg('act', { id: 1, action: { type: 'harm', x: 'y'.repeat(LIMITS.action) } }),
    msg('focus', { what: 'x'.repeat(65), sheet: false }), { ...msg('focus', { what: 'x', sheet: false }), v: 2 }, { ...msg('bye', {}), pid: 'not a pid' }, null, 'hello',
  ];
  for (const m of bad) w.raw(m);
  assert.equal(w.owner.dropped, bad.length);
  assert.equal(posted() - before, bad.length, 'nothing was posted back');
  assert.deepEqual(w.seen.acts, []);
});

test('a flood is cut at the rate limit, and a second later is heard again', () => {
  const w = pair(); w.open();
  for (let i = 0; i < 100; i++) w.raw(msg('act', { id: i + 1, action: { type: 'harm' } }));
  assert.equal(w.seen.acts.length, LIMITS.perSecond - 1, 'the hello was one of the twenty');
  w.clock.t += 1001;
  w.raw(msg('act', { id: 500, action: { type: 'harm' } }));
  assert.equal(w.seen.acts.length, LIMITS.perSecond);
});

test('no more pop-outs than the cap are kept', () => {
  const w = pair();
  for (let i = 0; i < LIMITS.pops + 5; i++) w.raw({ v: PROTOCOL, type: 'hello', pid: i.toString(16).padStart(8, '0'), panel: 'turns', need: true });
  assert.equal(w.owner.dropped, 5);
});

test('the owner posts nothing with no pop-out, and stops for one silent past the expiry', () => {
  const w = pair();
  w.owner.update([]);
  assert.equal(w.bus.log.length, 0);
  w.open();
  assert.ok(w.owner.has('turns'));
  w.clock.t += LIMITS.expire + 1;
  const n = w.bus.log.length;
  w.owner.update([]);
  assert.equal(w.bus.log.length, n);
  assert.ok(!w.owner.has('turns'));
});

test('bye greys it, it sends nothing, and an owner that returns wakes it with a fresh state', async () => {
  const w = pair(), pop = w.open();
  w.owner.update([]); w.owner.update([]);
  w.owner.bye(false);
  assert.deepEqual(w.seen.gone, ['closed']);
  const acts = w.seen.acts.length;
  assert.equal((await pop.send({ type: 'harm' })).code, 'closed');
  assert.equal(w.seen.acts.length, acts);
  w.owner.close();
  // the owner reloaded: the same id, its numbering starts again
  const again = ownerEnd({ BC: w.bus.BC, id: ID, known: () => true, current: () => w.box.view, ui: () => ({}), act() {}, focus() {} });
  const n = w.seen.state.length;
  pop.tick();
  assert.equal(w.seen.state.length, n + 1);
  assert.equal(w.seen.state.at(-1).seq, 0);
  again.close();
});

test('silence greys it only after three unanswered hellos and ten seconds', () => {
  const w = pair(), pop = w.open();
  w.owner.close();
  w.clock.t += 60000; pop.tick();
  assert.deepEqual(w.seen.gone, [], 'a slow tick is not silence');
  pop.tick(); pop.tick(); pop.tick();
  assert.deepEqual(w.seen.gone, ['silent']);
});

test('the table left for good says so', () => {
  const w = pair(); w.open();
  w.owner.bye(true);
  assert.deepEqual(w.seen.gone, ['gone']);
});

test('another id hears nothing', () => {
  const w = pair();
  w.open({ id: 'b'.repeat(32) });
  w.owner.update([]);
  assert.equal(w.seen.state.length, 0);
  assert.equal(w.seen.ui.length, 0);
});

test('the id is 128 random bits, carried in the fragment, and only a whole fragment is read', () => {
  const a = newId(), b = newId();
  assert.ok(isChannelId(a) && isChannelId(b) && a !== b);
  assert.deepEqual(readHash(popHash(a, 'turns')), { id: a, panel: 'turns' });
  for (const h of ['', '#popout=abc&panel=turns', `#popout=${a}&panel=sheet`, `#popout=${a}&panel=turns&x=1`]) assert.equal(readHash(h), null, h);
});

test('the module has no imports', () => {
  assert.doesNotMatch(readFileSync(new URL('../popchannel.js', import.meta.url), 'utf8'), /^\s*import\b|\bimport\(/m);
});
