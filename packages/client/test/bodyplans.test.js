// #2111: one table from monster to body plan. Every monster of the pack stands as a shape, and the shape is read from what the viewer was sent and no more.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'bodyplans-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['bodyplans.js', 'figures.js', 'three-build.js', 'floors.js']) cpSync(join(here, '..', f), join(tmp, f));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { PLANS, COLOURS, HAND_SET, PASSES, planOf, fallback, figureOf } = await load('bodyplans.js');
const { drawn } = await load('figures.js');
const { CONTENT } = await load('shared/content/index.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { view } = await load('shared/view.js');
const { SIZES } = await load('shared/content/sizes.js');
const look = (id) => (Object.hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : CONTENT.summons[id]);
const DM = { role: 'dm', userId: 'dm' };

test('every monster of the pack, and every summoned creature, stands as a plan that can be drawn', () => {
  const ids = Object.keys(CONTENT.monsters);
  assert.ok(ids.length >= 329, `${ids.length} monsters`);
  const used = new Set();
  for (const id of [...ids, ...Object.keys(CONTENT.summons)]) {
    const s = planOf(id, look);
    assert.ok(s && PLANS.includes(s.plan) && drawn(s), `${id} has no shape: ${JSON.stringify(s)}`);
    for (const c of [s.c, s.c2]) assert.ok(Object.hasOwn(COLOURS, c), `${id}: ${c} is no colour`);
    used.add(s.plan);
  }
  assert.deepEqual(PLANS.filter((p) => !used.has(p)), [], 'a plan nobody stands as');
  assert.deepEqual(HAND_SET.filter((id) => !look(id)), [], 'an id set by hand that is no creature');
});
test('a dragon is its colour, and its age shows', () => {
  for (const c of ['red', 'blue', 'green', 'black', 'white', 'gold', 'silver', 'brass', 'bronze', 'copper']) for (const id of [`${c}-dragon-wyrmling`, `young-${c}-dragon`, `adult-${c}-dragon`, `ancient-${c}-dragon`]) {
    const s = planOf(id, look); assert.equal(s.plan, 'dragon', id); assert.equal(s.c, c, id);
  }
  assert.deepEqual(['red-dragon-wyrmling', 'young-red-dragon', 'adult-red-dragon', 'ancient-red-dragon'].map((i) => planOf(i, look).age), ['wyrmling', 'young', 'adult', 'ancient']);
});
test('a stat block the table does not name is told by its type, its speeds and its immunities', () => {
  const p = (m) => { const s = fallback({ id: 'x', speed: { walk: 30 }, ...m }); return s && [s.plan, s.kind]; };
  assert.deepEqual(p({ type: 'beast' }), ['beast', 'wolf']); assert.deepEqual(p({ type: 'beast', speed: { walk: 10, fly: 60 } }), ['winged', 'bird']); assert.deepEqual(p({ type: 'beast', speed: { walk: 0, swim: 40 } }), ['fish', 'shark']);
  assert.deepEqual(p({ type: 'elemental', immune: ['fire'] }), ['elemental', 'fire']); assert.deepEqual(p({ type: 'elemental', immune: ['cold'] }), ['elemental', 'water']); assert.deepEqual(p({ type: 'elemental' }), ['elemental', 'earth']);
  assert.deepEqual(p({ type: 'swarm of tiny beasts' }), ['swarm', 'bug']); assert.equal(fallback({ id: 'x', type: 'fiend', speed: { fly: 60 } }).wings, 1);
  for (const type of ['aberration', 'celestial', 'construct', 'dragon', 'fey', 'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead']) assert.ok(drawn(fallback({ id: 'x', type })), type);
  assert.equal(fallback({ id: 'x', type: 'toString' }), null); assert.equal(fallback({}), null); assert.equal(fallback(undefined), null);
});
test('a character is a pawn, a stat block the page does not have is a pawn, a form is the form', () => {
  assert.equal(figureOf({ kind: 'pc', name: 'Wren' }, look), null); assert.equal(figureOf({ tpl: 'somebody-elses-homebrew', name: 'Grumm' }, look), null); assert.equal(figureOf({ tpl: 'constructor', name: 'x' }, (id) => (Object.hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : undefined)), null);
  assert.equal(figureOf({ kind: 'pc', name: 'Wren', form: { block: 'brown-bear', name: 'Brown Bear' } }, look).kind, 'bear');
  assert.equal(figureOf({ tpl: 'giant-insect', name: "Wren's Giant Spider" }, look).kind, 'spider'); assert.equal(figureOf({ tpl: 'giant-insect', name: 'Giant Wasp 1' }, look).kind, 'wasp');
});

// What a player is sent of a foe he sees: the record of view-seen.js.
const spawned = (list) => {
  const s = newGame(3), ids = {};
  s.settings.sight = 'rooms'; for (const r of s.map.regions) r.revealed = true;
  const free = Object.values(s.entities).find((e) => e.kind === 'pc').pos;
  for (const x of list) {
    let ok = null;
    for (let q = -9; q <= 9 && !ok; q++) for (let r = -9; r <= 9 && !ok; r++) { const g = apply(s, { type: 'spawn', at: { q: free.q + q, r: free.r + r }, ...x }, DM); if (g.ok) ok = g.events.find((e) => e.type === 'spawned').id; }
    assert.ok(ok, `no room for ${x.monster}`); ids[x.name] = ok;
  }
  return { s, ids, seen: view(s, { role: 'player', userId: 'p1' }).entities };
};
test('the shape is read from the record a player is sent, and from its stat block, its form and its name only', () => {
  const { ids, seen, s } = spawned([{ monster: 'wolf', name: 'Grey One' }, { monster: 'zombie', name: 'Zombie 9' }]);
  const e = seen[ids['Grey One']], read = new Set();
  assert.ok(e && !('abilities' in e) && !('maxHp' in e), 'this is the record of a creature only seen');
  const spec = figureOf(new Proxy(e, { get: (o, k) => { read.add(k); return o[k]; } }), look);
  assert.equal(spec.kind, 'wolf'); assert.deepEqual([...read].filter((k) => !['tpl', 'form', 'name'].includes(k)), []);
  for (const id of Object.values(ids)) assert.deepEqual(figureOf(seen[id], look), figureOf(s.entities[id], look), 'the DM and the player see one shape');
});
test('a creature that passes for another, under another name, is the very shape of what it passes for', () => {
  const { ids, seen } = spawned([{ monster: 'doppelganger', name: 'Old Tom' }, { monster: 'commoner', name: 'Old Meg' }, { monster: 'werewolf', name: 'The miller' }, { monster: 'doppelganger', name: 'Doppelganger 2' }]);
  const f = (n) => figureOf(seen[ids[n]], look);
  assert.deepEqual(f('Old Tom'), f('Old Meg')); assert.deepEqual(f('The miller'), f('Old Meg')); assert.notDeepEqual(f('Doppelganger 2'), f('Old Meg'), 'named for what it is, it is drawn as what it is');
  for (const [id, spec] of Object.entries(PASSES)) { assert.ok(look(id), id); assert.ok(drawn(spec), id); assert.deepEqual(figureOf({ tpl: id, name: 'Nobody' }, look), spec); assert.deepEqual(figureOf({ tpl: id, name: `${look(id).name} 1` }, look), planOf(id, look)); }
});
test('one in a form is the form: neither its own shape nor that it is in a form', () => {
  const { s, ids } = spawned([{ monster: 'druid', name: 'Druid 1' }]);
  Object.assign(s.entities[ids['Druid 1']], { form: { block: 'brown-bear', name: 'Brown Bear' }, size: 'large' });
  const e = view(s, { role: 'player', userId: 'p1' }).entities[ids['Druid 1']];
  assert.equal(e.tpl, 'brown-bear'); assert.deepEqual(figureOf(e, look), planOf('brown-bear', look)); assert.ok(SIZES[e.size]);
});
