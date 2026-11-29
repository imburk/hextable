// Aiming a wall and rolling a sphere (issue #795): the taps, what the cast carries, and the roll control; the shape is the engine's own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'wallaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { isStone, stoneMost, chainTap, chainPanels, stoneArgs, panelKeys, stonePreview, panelWords, panelFeet, isWall, wallTap, wallToward, towardArg, wallWords, rollers, rollMode, rollAct } = await imp('wallaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { areaHexes, apply } = await imp('shared/engine.js');
const { gridOf } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');
const { key } = await imp('shared/grid.js');

const A = { q: 2, r: 1 }, B = { q: 4, r: 0 };

test('only a placed Line is a wall', () => {
  for (const id of ['wall-of-fire', 'wall-of-thorns', 'blade-barrier']) assert.ok(isWall(SPELLS[id]), id);
  for (const id of ['fireball', 'web', 'burning-hands', 'flaming-sphere']) assert.ok(!isWall(SPELLS[id]), id);
});

test('the first tap places the wall; the same spot again casts it across; another space names the way', () => {
  let st = wallTap({}, A);
  assert.deepEqual(st, { aim: A, toward: null, cast: false });
  assert.equal(wallTap(st, A).cast, true);
  st = wallTap(st, B);
  assert.deepEqual(st, { aim: A, toward: B, cast: false });
  assert.deepEqual(towardArg(st), { toward: B });
  assert.equal(wallTap(st, B).cast, true);
  assert.deepEqual(wallTap(st, B).toward, B);
  const skipped = wallTap(st, A);       // the wall's own spot: skip the direction
  assert.deepEqual(skipped, { aim: A, toward: null, cast: false });
  assert.deepEqual(towardArg(skipped), {});
  assert.deepEqual(wallTap(st, { q: 0, r: 0 }).toward, { q: 0, r: 0 });
});

test('a hover previews a direction until one is chosen, and never the spot itself', () => {
  assert.deepEqual(wallToward({ aim: A, hoverTo: B }), B);
  assert.deepEqual(wallToward({ aim: A, toward: { q: 0, r: 0 }, hoverTo: B }), { q: 0, r: 0 });
  assert.equal(wallToward({ aim: A, hoverTo: A }), null);
  assert.deepEqual(towardArg({ aim: A, toward: A }), {});
});

test('the words name who is caught and how to turn or cast', () => {
  assert.match(wallWords('Wall of Fire', {}, []), /Tap another space.*nobody|nobody.*Tap another space/s);
  assert.match(wallWords('Wall of Fire', { toward: B }, ['Orc']), /Orc.*again to cast/s);
});

test("the preview is the engine's own: a direction changes the cells and the cast carries it", () => {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.kind === 'pc'), sp = SPELLS['wall-of-fire'];
  const at = { q: e.pos.q + 5, r: e.pos.r };
  const across = areaHexes(s, e, sp, at).map(key), along = areaHexes(s, e, sp, at, { q: at.q, r: at.r + 3 }).map(key), other = areaHexes(s, e, sp, at, { q: at.q + 3, r: at.r }).map(key);
  assert.ok(across.length > 3);
  assert.notDeepEqual([...along].sort(), [...other].sort());
});

test('a creature that cast Flaming Sphere has a roll control; nobody else', () => {
  const e = { id: 'a' }, S = { effects: [{ id: 'fx1', name: 'Flaming Sphere', spell: 'flaming-sphere', source: 'a' }, { id: 'fx2', name: 'Wall of Fire', spell: 'wall-of-fire', source: 'a' }, { id: 'fx3', name: 'Flaming Sphere', spell: 'flaming-sphere', source: 'b' }] };
  const r = rollers(S, e);
  assert.deepEqual(r, [{ id: 'fx1', name: 'Flaming Sphere', feet: 30 }]);
  assert.deepEqual(rollers(S, { id: 'c' }), []);
  assert.deepEqual(rollers(null, e), []);
  assert.deepEqual(rollAct('a', rollMode(r[0]), { q: 3, r: 4, z: 0 }), { type: 'moveZone', actor: 'a', to: { q: 3, r: 4 }, effect: 'fx1' });
});

// ---------- Wall of Stone: a chain of panels (issue #947) ----------
const DM = { role: 'dm', userId: 'dm' };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -3, 2], ['rogue', -4, 4], ['cleric', -1, 1]]) assert.ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM).ok);
  s.entities.wizard.spells.push('wall-of-stone');
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  return s;
}
const run = (c, a) => apply(c, a, DM);
const cast = (extra) => ({ type: 'cast', actor: 'wizard', spell: 'wall-of-stone', slot: 5, ...extra });

test('only a spell with a wall step is a stone wall, and it lays 10 panels', () => {
  assert.ok(isStone(SPELLS['wall-of-stone']));
  assert.equal(stoneMost(SPELLS['wall-of-stone']), 10);
  for (const id of ['wall-of-fire', 'fireball', 'web']) assert.ok(!isStone(SPELLS[id]), id);
});

test('the chain: the first tap is an end, each next one is a panel long from the last, touching it', () => {
  const G = gridOf(newGame(5).map);
  let c = chainTap([], { q: 2, r: 0 }, 10, G).chain;
  assert.equal(c.length, 1);
  assert.deepEqual(c[0], G.center({ q: 2, r: 0 }).map((n) => Math.round(n * 1000) / 1000));
  c = chainTap(c, { q: 6, r: 0 }, 10, G).chain;
  c = chainTap(c, { q: 6, r: 4 }, 10, G).chain;
  const ps = chainPanels(c);
  assert.equal(ps.length, 2);
  for (const p of ps) assert.ok(Math.abs(Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) - 10) < 0.01);
  assert.deepEqual(ps[1].a, ps[0].b);
  assert.equal(panelFeet({ thick: false }), 20);
  assert.equal(panelFeet({}), 10);
});

test('the chain: the last end taken off by a tap on its cell, ten panels at most, the same space as the last end is no direction', () => {
  const G = gridOf(newGame(5).map);
  let c = chainTap([], { q: 0, r: 0 }, 10, G).chain;
  c = chainTap(c, { q: 5, r: 0 }, 10, G).chain;
  const last = G.cell(c[1][0], c[1][1]);
  assert.equal(chainTap(c, last, 10, G).chain.length, 1);
  assert.equal(chainTap(chainTap(c, last, 10, G).chain, { q: 0, r: 0 }, 10, G).chain.length, 0);
  let big = [[0, 0]];
  for (let i = 0; i < 10; i++) big = chainTap(big, { q: 30, r: 0 }, 10, G).chain;
  assert.equal(big.length, 11);
  const more = chainTap(big, { q: 30, r: 0 }, 10, G);
  assert.equal(more.chain.length, 11);
  assert.match(more.why, /10 panels/);
});

test('the cast carries what was chosen and nothing that is the default', () => {
  assert.equal(stoneArgs({ laying: 'chain', chain: [[0, 0]] }), null);
  assert.equal(stoneArgs({ laying: 'straight' }), null);
  assert.deepEqual(stoneArgs({ laying: 'straight', aim: A, toward: B }), { hex: A, toward: B });
  assert.deepEqual(stoneArgs({ laying: 'straight', aim: A, thick: false, side: 'far' }), { thick: false, side: 'far', hex: A });
  assert.deepEqual(stoneArgs({ laying: 'chain', chain: [[0, 0], [10, 0]], thick: true, side: 'near' }), { panels: [{ a: [0, 0], b: [10, 0] }] });
});

test('a chain laid by the taps is accepted by the engine, and the preview is the engine\'s own cut list', () => {
  const s = field(), G = gridOf(s.map);
  // a chain of three panels, across the way of the fighter's friend at the middle
  let c = chainTap([], { q: 4, r: -2 }, 10, G).chain;
  for (const h of [{ q: 4, r: 8 }, { q: 8, r: 8 }, { q: 12, r: 8 }]) c = chainTap(c, h, 10, G).chain;
  const st = { laying: 'chain', chain: c }, act = cast(stoneArgs(st));
  const pv = stonePreview(s, act, run);
  assert.equal(pv.ok, true, pv.why);
  assert.equal(pv.panels.length, 3);
  assert.ok(panelKeys(pv.panels, G).length >= 3);
  assert.equal(s.map.walls.filter((w) => w.from).length, 0, 'the preview is a dry run: the state is untouched');
  const r = apply(s, act, DM);
  assert.ok(r.ok, r.error);
  assert.equal(s.map.walls.filter((w) => w.from).length, 3);
});

test('the preview lists a creature the wall would push, and the engine\'s words for a refusal', () => {
  const s = field(), G = gridOf(s.map);
  assert.ok(apply(s, { type: 'place', actor: 'fighter', to: { q: 4, r: 0 } }, DM).ok);
  const pv = stonePreview(s, cast(stoneArgs({ laying: 'straight', aim: { q: 4, r: 0 } })), run);
  assert.equal(pv.ok, true, pv.why);
  assert.deepEqual(pv.moved.map((m) => m.id), ['fighter']);
  assert.match(panelWords('Wall of Stone', { laying: 'straight', aim: { q: 4, r: 0 } }, pv, (id) => s.entities[id].name), /moves Aldric|moves \w+/);
  const far = stonePreview(s, cast({ panels: [{ a: [400, 0], b: [410, 0] }] }), run);
  assert.equal(far.ok, false);
  assert.match(far.why, /reaches 120 ft/);
  assert.match(panelWords('Wall of Stone', { laying: 'chain', chain: [[0, 0], [10, 0]] }, far), /reaches 120 ft/);
  assert.equal(stonePreview(s, cast({}), () => { throw new Error('no dice'); }).ok, null);
  assert.equal(stonePreview(s, null, run).ok, null);
});
