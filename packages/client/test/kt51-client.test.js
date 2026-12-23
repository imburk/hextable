// #2058: the client findings of dress rehearsal KT51.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'kt51-'));
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !p.startsWith(join(here, '..', 'test')) });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { tapAgainCasts, wallFriendWords } = await imp('castaims.js');
const { aimedWords } = await imp('tablecontrols.js');
const { HEX, SQUARE } = await imp('shared/grid.js');
const { routedUses } = await imp('objectstate.js');
const { farUseRows } = await imp('objectuse.js');
const { newGame } = await imp('shared/scenario.js');

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = read('app.js');
const hostile = (a, b) => a.side !== b.side;
const me = { side: 'party' }, friend = { side: 'party' }, foe = { side: 'foe' };

test('a second tap casts an area unless it harms and a friend is in it', () => {
  assert.equal(tapAgainCasts(true, [foe], me, hostile), true);
  assert.equal(tapAgainCasts(true, [], me, hostile), true);
  assert.equal(tapAgainCasts(true, [foe, friend], me, hostile), false);
  assert.equal(tapAgainCasts(true, [me], me, hostile), false);
  assert.equal(tapAgainCasts(false, [friend], me, hostile), true);
});

test('the hint says a second tap casts only where it does', () => {
  const G = HEX, sq = SQUARE;
  assert.equal(aimedWords(G, true), 'Aimed: tap another hex to move it, or tap the die or that hex again to cast');
  assert.equal(aimedWords(sq, true), 'Aimed: tap another square to move it, or tap the die or that square again to cast');
  assert.equal(aimedWords(G, false), 'Aimed: tap another hex to move it, or tap the die');
  assert.doesNotMatch(wallFriendWords('Wall of Fire catches Ana'), /again/);
});

test('both second-tap paths of an aimed area ask first whether a friend is in it (app.js)', () => {
  assert.match(app, /next\.cast && Date\.now\(\) - pinnedAt > 400 && waitFor && mode\.tapCasts !== false\) return confirmDie\(\)/);
  assert.match(app, /if \(same && Date\.now\(\) - pinnedAt > 400 && waitFor && mode\.tapCasts !== false\) return confirmDie\(\);[^\n]*\n  if \(!same\) pinnedAt/);
});

test('the rests have their own row on DM tools\' first screen, out of a fight (app.js moves the same buttons there)', () => {
  assert.match(app, /restsBox\.lastChild\.append\(\$\('dm-rest'\), \$\('dm-short-rest'\), \$\('dm-rest-all'\), \$\('dm-rest-all-dying'\)\)/);
  assert.match(app, /\$\('dm-table'\)\.before\(restsBox\)/);
  assert.match(app, /if \(r\) r\.hidden = !!enc;/);
});

// A hero on the ground with a lever three hexes east, and the same lever on a cellar level under it.
function cellar() {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.kind === 'pc'), ground = s.map.levels[0];
  const at = { q: e.pos.q + 3, r: e.pos.r }, under = { q: e.pos.q + 4, r: e.pos.r }, z = ground.z - 30;
  delete ground.tiles[`${under.q},${under.r}`];       // open above the cellar lever, so the straight look reaches it
  s.map.levels.push({ id: 'cellar', name: 'Cellar', z, tiles: { [`${under.q},${under.r}`]: { t: 'stone', h: 0 } } });
  s.map.objects = [{ id: 'lever', def: 'lever', level: ground.id, at, state: 'up' }, { id: 'deep', def: 'lever', level: 'cellar', at: under, state: 'up' }];
  s.encounter = null;
  return { s, e };
}

test('a Use row for a thing on another level is offered only with a way to it, and says that way\'s feet', () => {
  const { s, e } = cellar(), rows = farUseRows(s, e);
  assert.ok(rows.some((r) => r.walk.object === 'deep'), 'the straight look finds the cellar lever');
  assert.deepEqual(routedUses(s, e, rows, () => new Map()).map((r) => r.walk.object), ['lever']);
  const there = { q: e.pos.q + 3, r: e.pos.r, z: s.map.levels[1].z };       // beside the cellar lever
  const way = () => new Map([['x', { cost: 55, canStop: true, h: there }]]);
  s.map.levels[1].tiles[`${there.q},${there.r}`] = { t: 'stone', h: 0 };
  const got = routedUses(s, e, rows, way).find((r) => r.walk.object === 'deep');
  assert.match(got.sub, /, 55 ft: walk and pull/);
});

test('the action panel routes its far Use rows (actionpanel.js)', () => {
  const panel = read('actionpanel.js');
  assert.equal(panel.match(/routedUses\(S, e, farUseRows\(S, e\)/g).length, 2);
});

test('under Light a hero below ground has the levels above his own cut (render-three.js)', () => {
  const r = read('render-three.js');
  // #2072 widened it: below the land (z 0 with no backdrop), and on a map with a backdrop under every sight rule; #2077 made it one rule under every sight rule and map (underCover, tested in render-three.test.js).
  assert.match(r, /const deep = top === null && this\.appCeiling !== Infinity && underCover\(s\.map, s\.entities\[this\.hl\?\.selected\]\?\.pos\);/);
  assert.match(r, /export const belowLand = \(pos, map\) => !!pos && \(pos\.z \?\? 0\) < \(map\?\.backdrop\?\.land\?\.z \?\? 0\);/);
  assert.match(r, /if \(\(top !== null \|\| deep\) && !k\.open\.size\)/);
});
