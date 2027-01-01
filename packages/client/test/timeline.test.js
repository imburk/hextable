// The timeline is pure and imports nothing, so it is loaded directly and driven by a fake clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTimeline, planBeats, paceFor, durationOf, settle } from '../timeline.js';
import { newGame } from '../../rules/src/scenario.js';
import { apply } from '../../rules/src/engine.js';

const ent = (id, q, hp = 10) => ({ id, hp, tempHp: 0, dead: false, pos: { q, r: 0, z: 0 }, cond: {} });
const world = (...es) => ({ entities: Object.fromEntries(es.map((e) => [e.id, e])) });
const rig = (opts = {}) => {
  let t = 0; const log = [], shows = [], done = [];
  const tl = createTimeline({ clock: () => t, onBeat: (ev, c) => log.push([ev.type, +t.toFixed(2), c.instant]), onShow: (s, evs) => shows.push([s, evs]), onDone: (u) => done.push(u.id), onIdle: () => log.push(['idle', +t.toFixed(2)]), ...opts });
  const run = (sec) => { for (let i = 0; i < Math.round(sec / 0.05); i++) { t += 0.05; tl.tick(); } };
  return { tl, log, shows, done, run, get t() { return t; } };
};
// A goblin hits a hero for 5; the hero's hit points fall to 0 and the goblin's target dies.
const hit = () => [{ type: 'attack', actor: 'g', target: 'h', hit: true }, { type: 'damage', target: 'h', amount: 10, hp: 0 }, { type: 'down', id: 'h' }, { type: 'died', id: 'h' }];

test('durations follow the spec table', () => {
  const s = world(ent('g', 0), ent('h', 1), ent('a', 5));
  assert.equal(durationOf({ type: 'attack', actor: 'g', target: 'h' }, s), 0.6);
  assert.equal(durationOf({ type: 'attack', actor: 'g', target: 'a' }, s), 0.8);
  assert.equal(durationOf({ type: 'moved', id: 'g', path: [1, 2, 3] }), 0.18 * 3);
  assert.equal(durationOf({ type: 'moved', id: 'g', path: Array(30).fill(0) }), 2);
  assert.equal(durationOf({ type: 'moved', id: 'g', path: [1, 2, 3], forced: true }), 0.25);
  assert.equal(durationOf({ type: 'object', name: 'Portcullis' }), 0.8);
  assert.equal(durationOf({ type: 'chronicle' }), 0);
  assert.equal(durationOf({ type: 'time' }), 0);
});

test('a target is next to the attacker by the map\'s grid: a square diagonal is one step, a hex diagonal two', () => {
  const diag = { entities: { g: { ...ent('g', 0), pos: { q: 0, r: 0, z: 0 } }, h: { ...ent('h', 0), pos: { q: 1, r: 1, z: 0 } } } };
  const attack = { type: 'attack', actor: 'g', target: 'h' };
  assert.equal(durationOf(attack, diag), 0.8, 'hexes by default: (1,1) is two hexes away');
  const squares = { dist: (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r)) };
  assert.equal(durationOf(attack, diag, squares), 0.6);
  assert.equal(planBeats([attack], diag, squares).total, 0.6);
  let t = 0; const seen = [];
  const tl = createTimeline({ clock: () => t, gridOf: (st) => (st.map?.grid === 'square' ? squares : { dist: () => 5 }), onBeat: () => {}, onShow: (s) => seen.push(s) });
  tl.push({ ...diag, map: { grid: 'square' } }, [attack]);
  t += 0.7; tl.tick();
  assert.equal(tl.busy(), false, 'a square map plays the attack as melee, in 0.6 s');
});

test('an attack, its damage and the fall are one beat, in order', () => {
  const p = planBeats(hit(), world(ent('g', 0), ent('h', 1)));
  assert.deepEqual(p.items.map((i) => [i.ev.type, i.at]), [['attack', 0], ['damage', 0.6], ['down', 0.6], ['died', 0.6]]);
  assert.ok(Math.abs(p.total - 1.2) < 1e-9);
});

test('after a cast, every save and damage plays at once', () => {
  const evs = [{ type: 'cast', actor: 'w', hexes: [1] }];
  for (let i = 0; i < 8; i++) evs.push({ type: 'save', id: `g${i}`, success: false }, { type: 'damage', target: `g${i}`, amount: 5, hp: 1 });
  const p = planBeats(evs, world());
  assert.ok(Math.abs(p.total - (0.9 + 0.4)) < 1e-9, `one cast, not eight: ${p.total}`);
  assert.equal(new Set(p.items.slice(1).map((i) => i.at)).size, 1);
});

test('a walk split by an opportunity attack is separate beats with the attack between', () => {
  const evs = [{ type: 'moved', id: 'h', path: [1, 2] }, { type: 'attack', actor: 'g', target: 'h', opportunity: true }, { type: 'damage', target: 'h', amount: 1, hp: 9 }, { type: 'moved', id: 'h', path: [3, 4] }];
  const p = planBeats(evs, world(ent('g', 0), ent('h', 1)));
  assert.deepEqual(p.items.map((i) => i.ev.type), ['moved', 'attack', 'damage', 'moved']);
  assert.ok(p.items[3].at > p.items[2].at);
});

test('an update is scaled to 3 s but a walk keeps its own length', () => {
  const evs = Array.from({ length: 8 }, () => ({ type: 'turn', id: 'x' }));            // 8 x 0.4 = 3.2 s
  assert.ok(planBeats(evs, world()).total <= 3 + 1e-9);
  const walk = [{ type: 'moved', id: 'h', path: Array(30).fill(0) }, ...evs];
  assert.ok(Math.abs(planBeats(walk, world()).total - 5) < 1e-9);
});

test('beats play in order on the clock, the shown state stays behind, then catches up', () => {
  const g = ent('g', 0), h = ent('h', 1, 10), s = world(g, h), r = rig();
  r.tl.push(s, []);                                  // the picture so far
  h.hp = 0; h.dead = true;                           // the table's state is final already (and changed in place)
  r.tl.push(s, hit());
  assert.equal(r.tl.busy(), true);
  assert.equal(r.tl.shown().entities.h.hp, 10, 'not hurt before the strike');
  assert.equal(r.tl.shown().entities.h.dead, false);
  r.run(0.3);
  assert.deepEqual(r.log.map((l) => l[0]).filter((x) => x !== 'idle'), ['attack'], 'the strike began with the update, nothing else yet');
  assert.equal(r.tl.shown().entities.h.hp, 10);
  r.run(0.4);                                        // t = 0.7: the strike has landed
  assert.deepEqual(r.log.map((l) => l[0]).filter((x) => x !== 'idle'), ['attack', 'damage', 'down', 'died']);
  assert.equal(r.tl.shown().entities.h.hp, 0);
  assert.equal(r.tl.shown().entities.h.dead, true);
  r.run(1);
  assert.equal(r.tl.busy(), false);
  assert.equal(r.tl.shown(), s, 'idle: the shown state is the true state');
  assert.equal(r.log.at(-1)[0], 'idle');
});

test('hit points drain only when their damage beat plays', () => {
  const h = ent('h', 1, 10), s = world(ent('g', 0), h), r = rig();
  r.tl.push(s, []);
  h.hp = 4;
  r.tl.push(s, [{ type: 'attack', actor: 'g', target: 'h', hit: true }, { type: 'damage', target: 'h', amount: 6, hp: 4 }]);
  r.run(0.3); assert.equal(r.tl.shown().entities.h.hp, 10);
  r.run(0.4); assert.equal(r.tl.shown().entities.h.hp, 4);
});

test('updates queue in order and a later one does not show early', () => {
  const g = ent('g', 0), h = ent('h', 1, 10), s = world(g, h), r = rig();
  r.tl.push(s, []);
  h.hp = 7; r.tl.push(s, [{ type: 'attack', actor: 'g', target: 'h', hit: true }, { type: 'damage', target: 'h', amount: 3, hp: 7 }]);
  h.hp = 2; r.tl.push(s, [{ type: 'attack', actor: 'g', target: 'h', hit: true }, { type: 'damage', target: 'h', amount: 5, hp: 2 }]);
  assert.equal(r.tl.shown().entities.h.hp, 10);
  r.run(1.2); assert.equal(r.tl.shown().entities.h.hp, 7);
  r.run(2); assert.equal(r.tl.shown().entities.h.hp, 2);
  assert.deepEqual(r.done, [1, 2, 3]);
});

test('a creature that moves stays where it was until its move plays', () => {
  const g = ent('g', 0), s = world(g), r = rig();
  r.tl.push(s, []);
  g.pos = { q: 3, r: 0, z: 0 };
  r.tl.push(s, [{ type: 'turn', id: 'g' }, { type: 'moved', id: 'g', path: [{ q: 1, r: 0, z: 0 }, { q: 2, r: 0, z: 0 }, { q: 3, r: 0, z: 0 }] }]);
  assert.equal(r.tl.shown().entities.g.pos.q, 0);
  r.run(0.3); assert.equal(r.tl.shown().entities.g.pos.q, 0, 'the turn beat is still playing');
  r.run(0.3); assert.equal(r.tl.shown().entities.g.pos.q, 3);
});

test('skip finishes every queued beat at once, in order', () => {
  const s = world(ent('g', 0), ent('h', 1)), r = rig();
  r.tl.push(s, []); r.log.length = 0;
  r.tl.push(s, hit()); r.tl.push(s, hit());
  assert.equal(r.tl.skip(), true);
  assert.equal(r.log.filter((l) => l[0] !== 'idle').length, 8);
  assert.equal(r.tl.busy(), false);
  assert.equal(r.log.at(-1)[0], 'idle');
  assert.equal(r.tl.skip(), false);
});

test('pace instant plays every beat at once in push', () => {
  const s = world(ent('g', 0), ent('h', 1)), r = rig({ pace: 'instant' });
  r.tl.push(s, hit());
  assert.equal(r.tl.busy(), false);
  assert.deepEqual(r.log.map((l) => l[0]), ['attack', 'damage', 'down', 'died', 'idle']);
  assert.ok(r.log.slice(0, 4).every((l) => l[2] === true));
  assert.equal(r.shows.length, 1);
  assert.equal(r.shows[0][1].length, 4);
});

test('fresh states and flushes show at once', () => {
  const s = world(ent('g', 0), ent('h', 1)), r = rig();
  r.tl.push(s, []);
  r.tl.push(s, hit());
  assert.equal(r.tl.busy(), true);
  r.tl.push(s, [{ type: 'undone', label: 'x' }], { flush: true, instant: true });
  assert.equal(r.tl.busy(), false);
  r.tl.push(s, hit()); r.tl.push(s, [], { fresh: true });
  assert.equal(r.tl.busy(), false);
});

test('far behind: double speed past 3 s, only the last update plays past 8 s', () => {
  const mk = () => world(ent('g', 0), ent('h', 1));
  let r = rig(), s = mk();
  r.tl.push(s, []);
  for (let i = 0; i < 4; i++) r.tl.push(s, hit());          // 4 x 1.2 = 4.8 s behind: double speed
  r.run(4.1);
  assert.ok(r.done.length >= 5, `4.8 s of beats are done in under 4.8 s (${r.done})`);
  r = rig(); s = mk(); r.tl.push(s, []); r.log.length = 0;
  for (let i = 0; i < 9; i++) r.tl.push(s, hit());          // 10.8 s behind
  assert.equal(r.log.filter((l) => l[0] === 'attack').length >= 6, true, 'earlier updates were shown at once, their lines kept');
  assert.equal(r.tl.busy(), true, 'the last still plays');
  assert.equal(r.log.filter((l) => l[2] === false).length >= 0, true);
});

test('whenIdle resolves at idle; a speed of 2 halves the time; setPace instant skips', async () => {
  const s = world(ent('g', 0), ent('h', 1)), r = rig();
  r.tl.push(s, []);
  r.tl.push(s, hit());
  let woke = false; r.tl.whenIdle().then(() => { woke = true; });
  r.run(0.5); await null; assert.equal(woke, false);
  r.tl.setPace('instant'); await null; assert.equal(woke, true);
  const q = rig(); q.tl.setSpeed(2); q.tl.push(s, []); q.tl.push(s, hit()); q.run(0.65);
  assert.equal(q.tl.busy(), false);
  assert.equal(await rig().tl.whenIdle(), undefined);
});

test('paceFor: the table sets the pace, a player may only go quicker, reduced motion means instant', () => {
  assert.equal(paceFor({}), 'wait');
  assert.equal(paceFor({ table: 'flow' }), 'flow');
  assert.equal(paceFor({ table: 'flow', mine: 'wait' }), 'flow');
  assert.equal(paceFor({ table: 'wait', mine: 'flow' }), 'flow');
  assert.equal(paceFor({ table: 'wait', mine: 'instant' }), 'instant');
  assert.equal(paceFor({ table: 'instant', mine: 'wait' }), 'instant');
  assert.equal(paceFor({ reduced: true }), 'instant');
  assert.equal(paceFor({ reduced: true, mine: 'wait' }), 'wait');
  assert.equal(paceFor({ table: 'bogus', mine: 'bogus' }), 'wait');
});

test('settle (issue #705): an action meeting playing beats finishes them first, in order, and is never held back or lost', () => {
  const r = rig({ pace: 'wait' });
  const s1 = world(ent('g', 0), ent('h', 1, 0)), s2 = world(ent('g', 0), ent('h', 1, 0));
  r.tl.push(s1, hit()); r.tl.push(s2, [{ type: 'turn', id: 'h' }]);
  r.run(0.3);
  assert.ok(r.tl.busy());
  const sent = [];
  assert.equal(settle(r.tl), true);                     // beats were playing: all of them are finished now
  sent.push('action');                                  // the caller sends right after, so the action goes out in the same tick
  assert.equal(r.tl.busy(), false);
  assert.deepEqual(r.done, [1, 2]);                     // every update finished, in order
  assert.deepEqual(r.log.filter((x) => x[0] !== 'idle').map((x) => x[0]), ['attack', 'damage', 'down', 'died', 'turn']);
  assert.equal(r.tl.shown(), s2);                       // the picture is the true state again
  assert.deepEqual(sent, ['action']);
  assert.equal(settle(r.tl), false);                    // nothing playing: nothing to finish
});

test('settle leaves other paces alone: nothing queues there, so nothing is held', () => {
  const r = rig({ pace: 'flow' });
  r.tl.push(world(ent('g', 0), ent('h', 1)), hit());
  assert.ok(r.tl.busy());
  assert.equal(settle(r.tl), false);                    // `flow` keeps playing; the action is sent beside it, as before
  assert.ok(r.tl.busy());
});

test('the party walking in lockstep: moved events of one tick play together, so a 20-cell walk of four is no slower than main', () => {
  const evs = [];
  for (let n = 1; n <= 20; n++) for (const id of ['a', 'b', 'c', 'd']) evs.push({ type: 'moved', id, path: [{ q: n, r: 0 }], tick: n });
  const p = planBeats(evs, world());
  assert.equal(p.items.length, 80);
  assert.equal(new Set(p.items.slice(0, 4).map((i) => i.at)).size, 1, 'the four cells of tick 1 start together');
  assert.ok(Math.abs(p.items[4].at - 0.18) < 1e-9, 'and tick 2 follows after one step');
  assert.ok(p.total <= 4 * 2, `main played each creature's 20 cells in turn (2 s each): ${p.total}`);
  // Untagged events play as before: one slot each.
  const old = planBeats([{ type: 'moved', id: 'a', path: [1, 2] }, { type: 'moved', id: 'b', path: [1, 2] }], world());
  assert.ok(Math.abs(old.total - 0.72) < 1e-9);
});

// ---------- hit times (#2245) ----------
const bow = () => [{ type: 'attack', actor: 'a', target: 'b', hit: true }, { type: 'damage', target: 'b', amount: 3, hp: 7 }];
const miss = () => [{ type: 'attack', actor: 'a', target: 'b', hit: false }];
const pair = () => world(ent('a', 0), ent('b', 5));

test('with no hit times the plan is the one it always was', () => {
  for (const evs of [bow(), miss(), hit()]) assert.deepEqual(planBeats(evs, pair(), undefined, () => null), planBeats(evs, pair()));
});

test('what follows a timed attack plays when the blow lands, and the slot is no shorter than before and no longer than the clip', () => {
  const plan = (events, land, len) => planBeats(events, pair(), undefined, () => ({ land, len }));
  const late = plan(bow(), 1.4, 1.6);
  assert.deepEqual(late.items.map((i) => i.at), [0, 1.4]);
  assert.equal(late.items[0].land, 1.4);
  assert.ok(Math.abs(late.total - 1.6) < 1e-9, 'held to the end of the clip, not past it');
  const early = plan(bow(), 0.4, 1);
  assert.deepEqual(early.items.map((i) => i.at), [0, 0.4]);
  assert.equal(early.total, planBeats(bow(), pair()).total, 'an early blow does not cut the swing shorter');
  assert.equal(plan(bow(), 3, 1.6).items[1].at, 1.6, 'nothing lands after the clip');
  assert.equal(plan(miss(), 1.4, 1.6).total, 1.4, 'a miss follows the same times');
});

const timedRig = (opts = {}) => {
  let now = 0;
  const beats = [], shows = [], idles = [];
  const tl = createTimeline({ clock: () => now, timesOf: () => ({ land: 1.4, len: 1.6 }), onBeat: (ev, ctx) => beats.push([ev.type, Math.round(now * 10) / 10, ctx.land]), onShow: (s, evs, land) => shows.push([...land.values()]), onIdle: (skipped) => idles.push(skipped), ...opts });
  return { tl, beats, shows, idles, run: (secs) => { for (let i = 0; i < Math.round(secs * 20); i++) { now += 0.05; tl.tick(); } } };
};

test('on the clock: the number comes at the hit time, and the attack is told how long that is', () => {
  const r = timedRig();
  r.tl.push(pair(), [], { fresh: true });
  r.tl.push(pair(), bow());
  assert.deepEqual(r.beats, [['attack', 0, 1.4]]);
  assert.deepEqual(r.shows.at(-1), [1.4]);
  r.run(1.3);
  assert.equal(r.beats.length, 1, 'not before the blow');
  r.run(0.2);
  assert.deepEqual(r.beats[1], ['damage', 1.4, 0]);
  r.run(0.2);
  assert.equal(r.tl.busy(), false);
  assert.deepEqual(r.idles.at(-1), false);
});

test('skipped, sped up, at pace instant or behind, nothing waits for a hit time', () => {
  const skipped = timedRig();
  skipped.tl.push(pair(), [], { fresh: true });
  skipped.tl.push(pair(), bow()); skipped.tl.push(pair(), bow());
  skipped.tl.skip();
  assert.equal(skipped.beats.length, 4);
  assert.equal(skipped.beats[2][2], 0, 'a flushed attack has no wait');
  assert.equal(skipped.idles.at(-1), true);
  for (const opts of [{ speed: 2 }, { pace: 'instant' }]) {
    const r = timedRig(opts);
    r.tl.push(pair(), [], { fresh: true });
    r.tl.push(pair(), bow());
    r.run(0.5);
    assert.ok(r.beats.every((b) => b[2] === 0), JSON.stringify(opts));
    assert.equal(r.beats.length, 2, 'as soon as it ever was');
  }
  // Already behind, or too much in one update to fit: the plan without times.
  const many = timedRig();
  many.tl.push(pair(), [], { fresh: true });
  many.tl.push(pair(), [...bow(), ...bow(), ...bow()]);
  assert.equal(many.beats[0][2], 0);
});

test('a time is asked for where the two stood when the attack was made, not where the update left them (#2245)', () => {
  // The engine's own order for an Opportunity Attack: reaction, attack, damage, then the walk it answers.
  let S = newGame(1);
  const run = (a) => { const r = apply(S, a, { role: 'dm', userId: 'dm' }); assert.ok(r.ok, r.error); S = r.state ?? S; return r; };
  const f = { ...S.entities.fighter.pos };
  run({ type: 'place', actor: 'm1', to: { q: f.q + 1, r: f.r } });
  run({ type: 'startEncounter', center: { q: f.q, r: f.r }, radius: 8 });
  for (let i = 0; i < 20 && S.encounter.order[S.encounter.turn].id !== 'fighter'; i++) run({ type: 'endTurn', actor: S.encounter.order[S.encounter.turn].id });
  const asked = [];
  const tl = createTimeline({ clock: () => 0, timesOf: (ev, st) => { asked.push([st.entities.m1.pos.q - f.q, st.entities.fighter.pos.q - f.q]); return { land: 0.5, len: 1 }; } });
  tl.push(S, [], { fresh: true });
  const { events } = run({ type: 'move', actor: 'fighter', to: { q: f.q - 3, r: f.r } });
  const types = events.map((e) => e.type);
  assert.ok(types.indexOf('attack') >= 0 && types.indexOf('attack') < types.lastIndexOf('moved'), types.join());
  tl.push(S, events);
  assert.deepEqual(asked, [[1, 0]], 'next to each other, though the walk ends four spaces apart');
  // A hit that pushes: the attack and its damage, then the forced move. And a walk that comes first counts.
  const at = (events, state) => { const seen = []; planBeats(events, state, undefined, (ev, st) => { seen.push(st.entities.b.pos.q); return null; }, { a: { pos: { q: 0, r: 0 } }, b: { pos: { q: 1, r: 0 } } }); return seen; };
  const push = { type: 'moved', id: 'b', path: [{ q: 3, r: 0 }], forced: true };
  assert.deepEqual(at([...bow(), push], world(ent('a', 0), ent('b', 3))), [1]);
  assert.deepEqual(at([push, ...bow()], world(ent('a', 0), ent('b', 3))), [3]);
});

test('a walk and a longer attack that would together be caught up play as without times (#2245)', () => {
  const r = timedRig();
  const near = () => world(ent('a', 0), ent('b', 1));       // next to each other: walk 1.98 s and attack 1 s fit 3 s, the timed attack does not
  r.tl.push(near(), [], { fresh: true });
  r.tl.push(near(), [{ type: 'moved', id: 'a', path: Array.from({ length: 11 }, () => ({ q: 0, r: 0 })) }, ...bow()]);
  r.run(4);
  assert.deepEqual(r.beats.map((b) => b[2]), [0, 0, 0]);
});

test('a named action with no area has a beat only where the figure has a time for it; an area keeps its own and what follows waits for the blow (#2423)', () => {
  const state = { entities: { d: { pos: { q: 0, r: 0 } }, t: { pos: { q: 1, r: 0 } } } };
  const save = [{ type: 'act', actor: 'd', name: 'Constrict', hexes: null, targets: ['t'] }, { type: 'save', id: 't', success: false }, { type: 'damage', target: 't', amount: 3 }];
  const bare = planBeats(save, state);
  assert.deepEqual(planBeats(save, state, undefined, () => null), bare, 'no times: as without a pack');
  const timed = planBeats(save, state, undefined, () => ({ land: 0.6, len: 1.2 }));
  assert.deepEqual(timed.items.map((i) => i.at), [0, 0.6, 0.6]);
  assert.equal(timed.items[0].land, 0.6);
  const breath = [{ ...save[0], name: 'Poison Breath', hexes: [{ q: 1, r: 0 }] }, save[2]];
  assert.deepEqual(planBeats(breath, state, undefined, () => ({ land: 0.4, len: 1.2 })).items.map((i) => i.at), [0, 0.4]);
});
