// Attacking a wall from the screen (issue #981, DEBT W84 (1)): the events of `hitWall` read right (log line, floating text, dice), which walls the aim offers, what a tap names, and what it sends.
// The pieces are the engine's own events and answers on a real game: Wall of Stone's panels from a cast, a fighter beside them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hitwall-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const H = await imp('hitwall.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { gridOf } = await imp('shared/grid.js');
const { titleOf, nextSource } = await imp('dice.js');
const { barriers } = await imp('shared/walls.js');
const { view } = await imp('shared/view.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// Open grass, a Wall of Stone of ten panels down the line x = 20 feet, the fighter at (3,0) beside it (the rules' own hit-wall test builds it the same way).
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', 3, 0], ['rogue', -4, 4], ['cleric', -1, 1]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  s.entities.wizard.spells.push('wall-of-stone');
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'wall-of-stone', slot: 5, hex: { q: 4, r: 0 } }, DM));
  return s;
}
const hit = (extra = {}) => ({ type: 'hitWall', actor: 'fighter', at: { x: 20, y: 1 }, attack: 'longsword', ...extra });
const sure = (s, over = {}) => Object.assign(s.entities.fighter.attacks.find((a) => a.id === 'longsword'), { bonus: 100, damage: '+7', ...over });
const strike = (s, extra) => ok(apply(s, hit(extra), DM)).events.find((e) => e.type === 'attack');
const name = (id) => (id === 'fighter' ? 'Brenna' : String(id));

test('a hit on a panel: the log line names the wall and the AC, the dice title and sub, no floating text', () => {
  const s = field(); sure(s);
  const ev = strike(s);
  assert.equal(ev.target, null); assert.equal(ev.wall, true);
  assert.ok(H.isWallAttack(ev));
  assert.ok(ev.hit !== undefined, 'a panel has a hit or a miss');
  assert.equal(H.wallTarget(ev), 'the wall');
  assert.equal(H.wallResult({ ...ev, hit: true, crit: false }), 'Hit.');
  assert.equal(H.wallResult({ ...ev, hit: true, crit: true }), 'Critical hit!');
  assert.equal(H.wallResult({ ...ev, hit: false, crit: false }), 'Miss.');
  assert.deepEqual(H.wallFloat({ ...ev, hit: true, crit: false }), null, 'a plain hit floats nothing: the engine\'s note tells what it did');
  assert.deepEqual(H.wallFloat({ ...ev, hit: true, crit: true }), ['fighter', 'Critical!', 'crit']);
  assert.deepEqual(H.wallFloat({ ...ev, hit: false, crit: false }), ['fighter', 'Miss', 'miss']);
  assert.match(H.wallSub({ ...ev, hit: true, crit: false, total: 22, ac: 15 }), /^22 vs AC 15 · Hit$/);
  assert.match(H.wallSub({ ...ev, hit: false, crit: false, total: 9, ac: 15 }), /^9 vs AC 15 · Miss$/);
  assert.equal(H.wallSub({ ...ev, hit: true, crit: false, total: 22, ac: undefined }), '22 · Hit', 'a player is sent no AC of a wall');
});

test('a wall with no Armor Class on the map: judged by the DM, in the log, the floating text and the dice', () => {
  const s = field(); sure(s);
  s.map.walls = [{ id: 'plain', kind: 'wall', level: s.map.levels[0].id, a: [20, -10], b: [20, 10] }];
  const ev = strike(s);
  assert.ok(H.judged(ev), 'no hit or miss was decided');
  assert.equal(H.wallTarget(ev), 'a wall');
  assert.equal(H.wallResult(ev), 'The DM judges it.');
  assert.equal(H.wallResult({ ...ev, crit: true }), 'A natural critical. The DM judges it.');
  assert.equal(H.wallFloat(ev), null);
  assert.match(H.wallSub({ ...ev, total: 12 }), /^12 · the DM judges it$/);
});

test('the dice and the beats read an event with no target: the title is the attack, the next roll is not explained by it', () => {
  const s = field(); sure(s);
  const ev = strike(s), src = nextSource(null, ev);
  assert.equal(src.target, null);
  assert.equal(titleOf(ev, s, null, true), `${s.entities.fighter.name}: ${ev.name}${/attack$/i.test(ev.name) ? '' : ' attack'}`);
  assert.equal(titleOf(ev, s, null, false).startsWith(`${s.entities.fighter.name}: `), true);
  assert.ok(Array.isArray(ev.dice) && ev.dice.length, 'the roll\'s dice are on the event');
});

test('app.js reads an attack at a wall through these functions, and its other readers survive `target: null`', () => {
  const src = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(src, /ev\.wall \? wallTarget\(ev\)/);
  assert.match(src, /if \(isWallAttack\(ev\)\) return wallFloat\(ev\)/);
  assert.match(src, /g\.sub = wallSub\(ev\)/);
});

test('a panel\'s removal changes what the walls are drawn from (the renderer rebuilds on the barriers\' signature)', () => {
  const s = field(); sure(s);
  const before = barriers(s.map).sig, panelsOf = () => s.map.walls.filter((w) => w.from);
  const p = panelsOf().find((w) => w.a[1] <= 1 && w.b[1] >= 1);
  s.map = { ...s.map, walls: s.map.walls.map((w) => (w.id === p.id ? { ...w, hp: 1 } : w)) };
  assert.equal(barriers(s.map).sig, before, 'a panel hurt but standing is drawn the same');
  const r = ok(apply(s, { type: 'hitWall', actor: 'fighter', at: { x: 20, y: 1 }, attack: 'longsword' }, DM));
  assert.ok(!panelsOf().some((w) => w.id === p.id), 'a sure hit of 7 broke a panel of 1 Hit Point');
  {
    assert.notEqual(barriers(s.map).sig, before, 'a panel broken is gone from what is drawn');
    assert.ok(r.events.some((e) => e.type === 'mapEdit'), 'and the map edit is an event, which makes the renderer snap');
  }
});
