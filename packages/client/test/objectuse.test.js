// #1918: using a map object from a distance. The reach and plan helpers (objectuse.js): what a hero may do to an object wherever it stands, the cell the walk to it ends on (the engine's own `nearObject` from
// there), the rows of the Use list for what is in sight and out of reach, what a tap on a thing or a door means, and what follows the walk. Run with the rest by `npm test`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'objectuse-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
imp.content = await imp('shared/content/index.js');
const { objectUses, reachPlan, farUseRows, objectsTapped, onStair, onDoorBody, afterWalk, dropWords, usable, askStep, standOf, askSay, armedWords, armUse } = await imp('objectuse.js');
const { newGame } = await imp('shared/scenario.js');
const { usesFor, moveOptions, apply } = await imp('shared/engine.js');
const { gridOf } = await imp('shared/grid.js');

// A PC in the valley with objects set a given number of hexes east of it.
function world(objs) {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.kind === 'pc'), level = s.map.levels[0];
  s.map.objects = objs.map(([id, def, n, state, extra]) => ({ id, def, level: level.id, at: { q: e.pos.q + n, r: e.pos.r }, state, ...(extra ?? {}) }));
  for (const o of s.map.objects) level.tiles[`${o.at.q},${o.at.r}`] ??= { t: 'grass', h: 0 };
  s.encounter = null;
  return { s, e };
}

test('a lever three hexes away is not in the engine\'s own list, but the hero\'s uses of it are known, out of reach', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up']]);
  assert.equal(usesFor(s, e).filter((u) => u.object === 'lever').length, 0);
  const u = objectUses(s, e, 'lever');
  assert.deepEqual(u.map((x) => [x.verb, x.label, x.here, x.why]), [['pull', 'Pull', false, '']]);
});

test('the plan walks to the cheapest cell the engine\'s reach holds from, and the use is offered there', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up']]);
  const plan = reachPlan(s, e, 'lever', moveOptions(s, e));
  assert.equal(plan.kind, 'walk');
  const G = gridOf(s.map);
  assert.ok(G.dist(plan.hex, s.map.objects[0].at) <= 1, 'within 5 ft of the lever');
  assert.ok(plan.cost <= 10 + 1e-9, `two hexes of walking, got ${plan.cost}`);
  const there = structuredClone(s); there.entities[e.id].pos = { ...plan.hex };
  assert.ok(usesFor(there, there.entities[e.id]).some((x) => x.object === 'lever' && x.verb === 'pull'));
});

test('an object in reach needs no walk', () => {
  const { s, e } = world([['lever', 'lever', 1, 'up']]);
  assert.equal(reachPlan(s, e, 'lever', moveOptions(s, e)).kind, 'here');
  assert.equal(objectUses(s, e, 'lever')[0].here, true);
  assert.deepEqual(farUseRows(s, e), []);
});

test('the Use list holds the far lever as a greyed row with how far, a tap walks and pulls', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up'], ['chest', 'chest', 1, 'closed']]);
  const rows = farUseRows(s, e);
  assert.deepEqual(rows.map((r) => r.id), ['usefar:lever:pull']);
  assert.equal(rows[0].kind, 'walkuse'); assert.ok(rows[0].far);
  assert.match(rows[0].sub, /^Lever, 15 ft: walk and pull/);
  assert.deepEqual(rows[0].walk, { object: 'lever', verb: 'pull' });
  assert.equal(rows[0].why, '');
});

test('a fight: too far for this turn says so, and nothing is walked', () => {
  const { s, e } = world([['lever', 'lever', 12, 'up']]);
  const foe = apply(s, { type: 'spawn', monster: 'goblin-minion', at: { q: e.pos.q, r: e.pos.r + 1, z: e.pos.z } }, { role: 'dm' });
  assert.ok(!foe.error, 'spawned');
  apply(s, { type: 'startEncounter', center: e.pos, radius: 14 }, { role: 'dm' });
  const hero = s.entities[e.id], plan = reachPlan(s, hero, 'lever', moveOptions(s, hero));
  assert.equal(plan.kind, 'none');
  assert.equal(plan.fight, true);
  assert.match(plan.words, /too far to reach this turn/);
});

test('a heap of items, a ladder and an object the hero cannot use are not offered', () => {
  const { s, e } = world([['pile', 'pile', 2, 'open'], ['lad', 'ladder', 2, 'up'], ['stat', 'statue', 3, 'standing']]);
  assert.deepEqual(s.map.objects.filter((o) => usable(s, o)).map((o) => o.id).filter((id) => id !== 'stat'), []);
  assert.deepEqual(farUseRows(s, e).filter((r) => /pile|lad/.test(r.id)), []);
});

test('a tap on a thing\'s own cell means it; a tap on the hex beside it does not; a door is only meant by a finger on it', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up'], ['door', 'door-wooden', 5, 'closed', { edge: 0 }]]);
  const L = s.map.objects[0], D = s.map.objects[1];
  assert.deepEqual(objectsTapped(s, e, { hex: { q: L.at.q, r: L.at.r } }).map((x) => x.id), ['lever']);
  assert.deepEqual(objectsTapped(s, e, { hex: { q: L.at.q - 1, r: L.at.r } }), []);
  const screen = (h) => ({ x: h.q * 40, y: h.r * 40 });
  const flank = { q: D.at.q + 1, r: D.at.r };
  const mid = { x: (D.at.q + flank.q) * 20, y: (D.at.r + flank.r) * 20 };
  assert.deepEqual(objectsTapped(s, e, { hex: D.at, at: [mid.x, mid.y], screen }).map((x) => x.id + x.how), ['doordoor']);
  assert.deepEqual(objectsTapped(s, e, { hex: D.at, at: [mid.x + 200, mid.y], screen }), []);
  assert.deepEqual(objectsTapped(s, e, { hex: D.at }), [], 'a tap with no finger point (a key) walks to the hex as before');
});

test('after the walk: wait until it moves, go when it stands on the hex or can use from where it stopped, drop on a new turn or a stop short', () => {
  const w = { actor: 'a', object: 'lever', verb: 'pull', from: { q: 0, r: 0, z: 0 }, hex: { q: 2, r: 0, z: 0 }, at: 1000, turn: 'none' };
  const v = (o) => ({ now: 2000, hero: { pos: { q: 0, r: 0, z: 0 } }, turn: 'none', pending: false, can: false, ...o });
  assert.equal(afterWalk(w, v({})), 'wait');
  assert.equal(afterWalk(w, v({ hero: { pos: { q: 2, r: 0, z: 0 } }, can: true })), 'go');
  assert.equal(afterWalk(w, v({ hero: { pos: { q: 1, r: 0, z: 0 } }, pending: true })), 'wait');
  assert.equal(afterWalk(w, v({ hero: { pos: { q: 1, r: 0, z: 0 } }, can: true })), 'go');
  assert.equal(afterWalk(w, v({ hero: { pos: { q: 1, r: 0, z: 0 } } })), 'drop');
  assert.equal(afterWalk(w, v({ turn: '1:2:3' })), 'drop');
  assert.equal(afterWalk(w, v({ now: 40000 })), 'drop');
  assert.equal(afterWalk(w, v({ hero: null })), 'drop');
  assert.equal(afterWalk(w, v({ echo: true })), 'drop', 'the move was taken and the hero did not leave: nothing more is coming');
  assert.equal(afterWalk(w, v({ echo: true, pending: true })), 'wait', 'a question waits: the walk may still come');
});

test('#1955: every drop has its words: the hero gone, a new turn, too long, did not move, reached but nothing to do, stopped short', () => {
  const w = { actor: 'a', object: 'lever', verb: 'pull', from: { q: 0, r: 0, z: 0 }, hex: { q: 2, r: 0, z: 0 }, at: 1000, turn: 'none' }, n = { who: 'Zaarth', what: 'lever' };
  const v = (o) => ({ now: 2000, hero: { pos: { q: 0, r: 0, z: 0 } }, turn: 'none', ...o });
  assert.match(dropWords(w, v({ hero: null }), n), /no longer on the map/);
  assert.match(dropWords(w, v({ turn: '1:2:3' }), n), /turn moved on before Zaarth reached the lever/);
  assert.match(dropWords(w, v({ now: 40000 }), n), /took too long/);
  assert.equal(dropWords(w, v({}), n), 'Zaarth did not move, so the lever was not used.');
  assert.match(dropWords(w, v({ hero: { pos: { q: 2, r: 0, z: 0 } } }), n), /reached the lever, but there is nothing to do there now/);
  assert.equal(dropWords(w, v({ hero: { pos: { q: 1, r: 0, z: 0 } } }), n), 'Zaarth stopped short of the lever.');
  for (const o of [{ hero: null }, { turn: 'x' }, { now: 99999 }, {}, { hero: { pos: { q: 1, r: 0, z: 0 } } }]) assert.ok(dropWords(w, v(o)).length > 10, 'never empty');
});

test('an object that is hidden is neither listed out of reach nor meant by a tap, even if its definition offered a use in that state', () => {
  const { CONTENT } = imp.content, def = CONTENT.objects['secret-door'], peek = { id: 'peek', name: 'Peek', from: ['secret'], to: 'secret', time: 'free' };
  def.use.push(peek);
  try {
    const { s, e } = world([['sd', 'secret-door', 3, 'secret'], ['lever', 'lever', 4, 'up']]);
    const P = s.map.objects[0];
    assert.deepEqual(farUseRows(s, e).map((r) => r.id), ['usefar:lever:pull']);
    assert.deepEqual(objectsTapped(s, e, { hex: { q: P.at.q, r: P.at.r }, at: [0, 0], screen: () => ({ x: 0, y: 0 }) }), []);
    assert.deepEqual(objectUses(s, e, 'sd'), []);
    P.state = 'closed';
    assert.deepEqual(farUseRows(s, e).map((r) => r.id).sort(), ['usefar:lever:pull', 'usefar:sd:open']);
  } finally { def.use.splice(def.use.indexOf(peek), 1); }
});

test('a wall between the hero and the lever takes its row out of the Use list', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up']]);
  assert.equal(farUseRows(s, e).length, 1);
  const G = gridOf(s.map), [x, y] = G.center(e.pos), [lx, ly] = G.center(s.map.objects[0].at), mx = (x + lx) / 2, my = (y + ly) / 2;
  s.map.walls = [...(s.map.walls ?? []), { id: 'between', kind: 'wall', level: s.map.levels[0].id, a: [mx - (ly - y), my + (lx - x)], b: [mx + (ly - y), my - (lx - x)] }];       // a long line across the way
  assert.deepEqual(farUseRows(s, e), []);
});

test('an object on another level of the same column is not meant by a tap on this one', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up']]);
  const L = s.map.objects[0], z = standOf(s, L).z;
  assert.deepEqual(objectsTapped(s, e, { hex: { q: L.at.q, r: L.at.r, z } }).map((x) => x.id), ['lever']);
  assert.deepEqual(objectsTapped(s, e, { hex: { q: L.at.q, r: L.at.r, z: z + 10 } }), [], 'a tap that met a floor 10 ft above');
  assert.deepEqual(objectsTapped(s, e, { hex: { q: L.at.q, r: L.at.r, z: z - 10 } }), [], 'or below');
});

test('the walk prefers a cell whose tap asks nothing, and takes one that asks only when no other reaches', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up']]);
  const opts = moveOptions(s, e), best = reachPlan(s, e, 'lever', opts);
  assert.equal(best.asks, false);
  const key = `${best.hex.q},${best.hex.r}`;
  const shy = reachPlan(s, e, 'lever', opts, { drop: (h) => (`${h.q},${h.r}` === key ? 'A pit. Tap again.' : null) });
  assert.equal(shy.kind, 'walk'); assert.notEqual(`${shy.hex.q},${shy.hex.r}`, key); assert.equal(shy.asks, false);
  const all = reachPlan(s, e, 'lever', opts, { drop: () => 'A drop. Tap again.' });
  assert.equal(all.kind, 'walk'); assert.equal(all.asks, true);
});

test('the walk asks what a tap would ask on the first press, and goes on the same press again within the time', () => {
  const k = 'a|lever|pull|1,2,0';
  const a = askStep({ say: 'Brenna may strike as you go (Goblin).', key: k, now: 1000 });
  assert.ok(a.ask && /Press again to walk/.test(a.ask)); assert.deepEqual(a.mem, { key: k, at: 1000 });
  assert.deepEqual(askStep({ say: 'x', key: k, mem: a.mem, now: 3000 }), { go: true });
  assert.ok(askStep({ say: 'x', key: k, mem: a.mem, now: 8000 }).ask, 'too late: asked again');
  assert.ok(askStep({ say: 'x', key: 'other', mem: a.mem, now: 2000 }).ask, 'another walk: asked');
  assert.equal(askStep({ say: 'Tap again to move them.', key: k, now: 1 }).ask, 'Tap again to move them.');
  assert.deepEqual(askStep({ say: '', key: k, now: 1 }), { go: true });
  assert.deepEqual(askStep({ say: null, key: k, now: 1 }), { go: true });
});

test('#1922: a use that needs a tool the hero lacks is greyed with its reason before any walk, and not once the hero carries the tool', () => {
  const { s, e } = world([['chest', 'chest', 3, 'locked']]);
  e.gear = (e.gear ?? []).filter((g) => !/thieves/i.test(g));
  const pick = (S, he) => objectUses(S, he, 'chest').find((u) => u.verb === 'pick');
  assert.equal(pick(s, e).why, `${e.name} needs Thieves' Tools for that.`);
  assert.equal(pick(s, e).here, false);
  assert.ok(farUseRows(s, e).find((r) => r.id === 'usefar:chest:pick')?.why, 'the Use list row is greyed too');
  e.gear.push("Thieves' Tools");
  assert.equal(pick(s, e).why, '');
});

test('#1939: the Use list row of a use that only asked is armed with the words of the object card; another hero, another use or a lapsed ask leaves it plain', () => {
  const { s, e } = world([['lever', 'lever', 3, 'up']]);
  const arm = { actor: e.id, object: 'lever', verb: 'pull', say: askSay('Player Two plays Zaarth. Tap again to move them.'), until: 5000 };
  const plain = farUseRows(s, e, { arm: null })[0];
  assert.equal(plain.armed, undefined); assert.equal(plain.label, 'Pull');
  const on = farUseRows(s, e, { arm, now: 1000 })[0];
  assert.equal(on.armed, true); assert.equal(on.label, 'Tap again: Player Two plays Zaarth.'); assert.equal(on.sub, plain.sub, 'the line under it still says what the press does');
  assert.equal(armedWords('Player Two plays Zaarth.'), 'Tap again: Player Two plays Zaarth.'); assert.equal(armedWords(''), 'Tap again');
  assert.equal(askSay('May strike as you go (Goblin). Press again to walk.'), 'May strike as you go (Goblin).');
  assert.equal(farUseRows(s, e, { arm, now: 5000 })[0].armed, undefined, 'lapsed');
  assert.equal(farUseRows(s, e, { arm: { ...arm, actor: 'someone-else' }, now: 1000 })[0].armed, undefined, 'another hero');
  assert.equal(farUseRows(s, e, { arm: { ...arm, verb: 'push' }, now: 1000 })[0].armed, undefined, 'another use');
  assert.equal(farUseRows(s, e, { arm: { ...arm, object: 'chest' }, now: 1000 })[0].armed, undefined, 'another object');
  armUse({ ...arm, until: Date.now() + 60000 });       // the card's own memory is what a bare call reads
  assert.equal(farUseRows(s, e)[0].armed, true); armUse(null); assert.equal(farUseRows(s, e)[0].armed, undefined);
});

// #2332 (play test V159, finding 4): the head of a stair under a slab. A tap on the top step walks; the slab is meant by a finger on the slab.
test('a tap on a stair step the hero can walk to is the step\'s; a finger on the door as drawn, or a step out of reach, still means the door', () => {
  const { s, e } = world([['door', 'door-wooden', 5, 'closed', { edge: 0 }]]);
  const D = s.map.objects[0], level = s.map.levels[0], step = { q: D.at.q + 1, r: D.at.r };
  level.tiles[`${D.at.q},${D.at.r}`] = { t: 'stone', h: 0 };
  level.tiles[`${step.q},${step.r}`] = { t: 'stone', h: -5 };
  const screen = (h, up = 0) => ({ x: (h.q + h.r / 2) * 40, y: h.r * 35 - up * 20 });       // a tilted look: north is up, a height goes up the page
  const a = screen(D.at), b = screen(step), mid = [(a.x + b.x) / 2, a.y];                    // the door stands between them
  const hex = { ...step, z: level.z - 5 }, onStep = [b.x, b.y + 4], walk = () => true;
  assert.equal(onStair(s, hex), true);
  assert.equal(onDoorBody(s, D, mid, screen), true, 'the middle of the leaf');
  assert.equal(onDoorBody(s, D, [mid[0], mid[1] - 30], screen), true, 'higher up the leaf');
  assert.equal(onDoorBody(s, D, onStep, screen), false, 'the middle of the step beside it');
  const ids = (at, canStop, h = hex) => objectsTapped(s, e, { hex: h, at, screen, canStop }).map((x) => x.id);
  assert.deepEqual(ids(onStep, walk), [], 'the step: walk');
  assert.deepEqual(ids(mid, walk), ['door'], 'the door itself');
  assert.deepEqual(ids(onStep, () => false), ['door'], 'a step the hero cannot walk to keeps the card');
  level.tiles[`${step.q},${step.r}`] = { t: 'stone', h: 0 };
  assert.equal(onStair(s, { ...step, z: level.z }), false);
  assert.deepEqual(ids(onStep, walk, { ...step, z: level.z }), ['door'], 'flat floor beside a door is as it was');
});

test('#2402: a closed door written on the side of it nobody was sent still offers Open to the hero beside it, and a tap on it means it', () => {
  const { s, e } = world([]), level = s.map.levels[0], G = gridOf(s.map);
  const far = { q: e.pos.q + 2, r: e.pos.r }, near = { q: e.pos.q + 1, r: e.pos.r };
  const edge = G.edgeOf(far, near);
  s.map.objects = [{ id: 'd', def: 'door-wooden', level: level.id, at: far, edge, state: 'closed' }];
  e.pos = { ...near, z: e.pos.z };
  level.tiles[`${near.q},${near.r}`] = { t: 'grass', h: 0 };
  delete level.tiles[`${far.q},${far.r}`];       // as a player is sent it: the door, not the floor behind it
  assert.ok(usesFor(s, e).some((u) => u.object === 'd' && u.verb === 'open'), 'the sheet offers it');
  assert.deepEqual(objectUses(s, e, 'd').filter((u) => u.verb === 'open').map((u) => u.here), [true], 'and so does the tap');
  const screen = () => ({ x: 100, y: 100 });
  assert.deepEqual(objectsTapped(s, e, { hex: near, at: [100, 100], screen }).map((o) => o.id), ['d']);
  assert.deepEqual([standOf(s, s.map.objects[0]).q, standOf(s, s.map.objects[0]).r], [near.q, near.r], 'the card stands on the side that was sent');
});

test('#2449: a player working a lever is words for the DM\'s screen; the DM\'s own use, a hero nobody else runs, a pile and a player\'s screen are not', async () => {
  const { workedWords, ownUses } = await imp('objectuse.js');
  const { s, e } = world([['l', 'lever', 1, 'up', { name: 'Lever 2' }]]);
  const { events } = apply(s, { type: 'use', actor: e.id, object: 'l', verb: objectUses(s, e, 'l')[0].verb }, { role: 'dm', userId: 'dm' });
  const ev = events.find((x) => x.type === 'object'), line = [`${e.name}: Lever 2 is now down.`, ''];
  const at = { dm: true, solo: false, played: true, own: false };
  assert.equal(workedWords(ev, line, at), line[0]);
  assert.equal(workedWords(ev, line, { ...at, own: true }), null);
  assert.equal(workedWords(ev, line, { ...at, played: false }), null);
  assert.equal(workedWords(ev, line, { ...at, dm: false }), null);
  assert.equal(workedWords(ev, line, { ...at, solo: true }), null);
  assert.equal(workedWords({ ...ev, verb: 'pickup' }, line, at), null);
  assert.equal(workedWords({ ...ev, actor: undefined }, line, at), null, 'a linked object, and the DM\'s own tool, name nobody');
  let t = 1000;
  const own = ownUses(() => t);
  own.sent({ type: 'use', actor: e.id, object: 'l' });
  assert.equal(own.took(ev), true);
  assert.equal(own.took(ev), false, 'the note is used up');
  own.sent({ type: 'use', actor: e.id, object: 'l' });
  t += 20000;
  assert.equal(own.took(ev), false, 'a use the table refused does not swallow a player\'s later one');
});
