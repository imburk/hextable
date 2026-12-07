// Naming Earthquake's fissures (issue #1408, engine #1403): which spells, the taps, undo, what the cast carries, the cells offered and the bands lit.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'fissureaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { isFissureSpell, newFissures, fissureEdge, fissureTap, fissureUndo, fissureBegun, fissureArgs, fissureKeys, fissureProblem, fissureWords, fissureMost } = await imp('fissureaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { gridOf, key } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');
const { onEdge, fissureBand } = await imp('shared/zones.js');
const { areaHexes } = await imp('shared/engine.js');

const S = newGame(7), G = gridOf(S.map), sp = SPELLS.earthquake;
const e = Object.values(S.entities).find((x) => x.pos && !x.object);
const aim = { q: e.pos.q, r: e.pos.r };

test('only a spell whose zone names fissures is aimed this way', () => {
  assert.ok(isFissureSpell(sp));
  for (const id of ['fireball', 'moonbeam', 'web', 'spirit-guardians']) assert.ok(!isFissureSpell(SPELLS[id]), id);
});

test('the cells offered are the engine\'s own edge of the circle as it lies on the map (the DM names any of it)', () => {
  const { cells, edge } = fissureEdge(S, e, sp, aim, G);
  const hexes = areaHexes(S, e, sp, aim);
  assert.equal(cells.size, hexes.length);
  assert.ok(edge.length > 0 && edge.length < hexes.length);
  for (const h of edge) assert.ok(onEdge(G, cells, h));
  assert.equal(edge.length, hexes.filter((h) => onEdge(G, cells, h)).length);
  assert.deepEqual(fissureEdge(S, e, sp, null, G).edge, []);
});

test('a tap on an edge cell starts a fissure, the same cell takes it back, another ends it', () => {
  const { edge } = fissureEdge(S, e, sp, aim, G), [a, b, c] = edge;
  let r = fissureTap(newFissures(), a, edge);
  assert.deepEqual(r.st, { list: [], from: { q: a.q, r: a.r } }); assert.equal(r.why, '');
  assert.deepEqual(fissureTap(r.st, a, edge).st, { list: [], from: null });
  r = fissureTap(r.st, b, edge);
  assert.deepEqual(r.st, { list: [{ from: { q: a.q, r: a.r }, to: { q: b.q, r: b.r } }], from: null });
  assert.ok(fissureBegun(r.st));
  assert.match(fissureWords('Earthquake', r.st), /1 fissure named\. Fissure 2 of up to 6/);
  assert.match(fissureWords('Earthquake', fissureTap(r.st, c, edge).st), /fissure 2 of up to 6: tap the edge space where it ends/);
  assert.match(fissureWords('Earthquake', newFissures()), /fissure 1 of up to 6/);
});

test('a tap off the edge changes nothing and says why; the most is held', () => {
  const { cells, edge } = fissureEdge(S, e, sp, aim, G), inner = areaHexes(S, e, sp, aim).find((h) => !onEdge(G, cells, h));
  const st = newFissures(), r = fissureTap(st, inner, edge);
  assert.equal(r.st, st); assert.match(r.why, /edge of the circle/);
  let cur = newFissures();
  for (let i = 0; i < fissureMost; i++) cur = fissureTap(fissureTap(cur, edge[0], edge).st, edge[i + 1], edge).st;
  assert.equal(cur.list.length, fissureMost);
  const full = fissureTap(cur, edge[1], edge);
  assert.equal(full.st, cur); assert.match(full.why, /6 fissures is the most/);
  assert.match(fissureWords('Earthquake', cur), /6 fissures named, the most/);
});

test('undo takes back a waiting start first, then the last whole fissure', () => {
  const { edge } = fissureEdge(S, e, sp, aim, G);
  let st = fissureTap(fissureTap(newFissures(), edge[0], edge).st, edge[3], edge).st;
  st = fissureTap(st, edge[5], edge).st;
  assert.equal(st.from.q, edge[5].q);
  st = fissureUndo(st); assert.equal(st.from, null); assert.equal(st.list.length, 1);
  st = fissureUndo(st); assert.equal(st.list.length, 0); assert.ok(!fissureBegun(st));
  assert.deepEqual(fissureUndo(newFissures()), { list: [], from: null });
});

test('the cast carries whole fissures only, and nothing when none is named', () => {
  const { edge } = fissureEdge(S, e, sp, aim, G);
  assert.deepEqual(fissureArgs(newFissures()), {});
  assert.deepEqual(fissureArgs({ list: [], from: edge[0] }), {});
  const st = fissureTap(fissureTap(newFissures(), edge[0], edge).st, edge[4], edge).st;
  assert.deepEqual(fissureArgs(st), { fissures: [{ from: { q: edge[0].q, r: edge[0].r }, to: { q: edge[4].q, r: edge[4].r } }] });
});

test('the band lit is the engine\'s own, the engine\'s refusals are its words, and a waiting start is lit alone', () => {
  const { cells, edge } = fissureEdge(S, e, sp, aim, G), a = edge[0], b = edge[Math.floor(edge.length / 2)];
  const st = { list: [{ from: a, to: b }], from: null };
  assert.deepEqual(new Set(fissureKeys(st, cells, G)), new Set(fissureBand(G, cells, a, b).map(key)));
  assert.deepEqual(fissureKeys({ list: [], from: a }, cells, G), [key(a)]);
  assert.equal(fissureProblem(G, cells, st, 'Earthquake'), '');
  assert.match(fissureProblem(G, cells, { list: [{ from: a, to: a }], from: null }, 'Earthquake'), /two ends are the same/);
  assert.equal(fissureProblem(G, cells, newFissures(), 'Earthquake'), '');
});
