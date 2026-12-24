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
const { PLANS, COLOURS, HAND_SET, planOf, fallback, figureOf, saysWhat, namedBlock } = await load('bodyplans.js');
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
  assert.equal(figureOf({ kind: 'pc', side: 'party', name: 'Wren', form: { block: 'brown-bear', name: 'Brown Bear' } }, look).kind, 'bear');
  assert.equal(figureOf({ tpl: 'giant-insect', side: 'party', name: "Wren's Giant Spider" }, look).kind, 'spider'); assert.equal(figureOf({ tpl: 'giant-insect', name: 'Giant Wasp 1' }, look).kind, 'wasp');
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
const player = (e) => figureOf(e, look), desk = (e) => figureOf(e, look, { dm: true });
test('the shape is read from the record a player is sent: its stat block, its form, its side and its name only', () => {
  const { ids, seen } = spawned([{ monster: 'wolf', name: 'Wolf 9' }]);
  const e = seen[ids['Wolf 9']], read = new Set();
  assert.ok(e && !('abilities' in e) && !('maxHp' in e), 'this is the record of a creature only seen');
  assert.equal(player(new Proxy(e, { get: (o, k) => { read.add(k); return o[k]; } })).kind, 'wolf'); assert.deepEqual([...read].filter((k) => !['tpl', 'form', 'name', 'side'].includes(k)), []);
});
test('a player sees a shape only where the name says what it is; the DM sees every shape', () => {
  const shown = [['goblin-warrior', 'Goblin Warrior 2'], ['skeleton', 'Captain Skeleton 1'], ['imp', 'Imp'], ['ogre', 'The Old  ogre'], ['wolf', 'WOLF 12']];
  const hidden = [['oni', 'Monica'], ['deva', 'Devan'], ['horned-devil', 'Hooded stranger'], ['vampire', 'Vampire hunter'], ['doppelganger', 'Old Tom'], ['wolf', 'Wolf the Terrible'], ['mimic', 'Chest'], ['commoner', 'Old Meg'], ['ghoul', '7'], ['imp', 'Imp 2 ft']];
  const { s, ids, seen } = spawned([...shown, ...hidden].map(([monster, name]) => ({ monster, name })));
  for (const [id, name] of shown) { assert.equal(seen[ids[name]].name, name); assert.deepEqual(player(seen[ids[name]]), planOf(id, look), name); }
  for (const [, name] of hidden) assert.equal(player(seen[ids[name]]), null, `${name} tells a player what it is`);
  for (const [id, name] of [...shown, ...hidden]) assert.deepEqual(desk(s.entities[ids[name]]), planOf(id, look), `the DM's ${name}`);
  assert.ok(player({ tpl: 'wolf', side: 'party', name: 'Fang' }), 'the party\'s own keeps its shape under any name');
});
test('"Goblin 2": the block\'s whole name with a number, and never a part of a word', () => {
  for (const n of ['Goblin', 'Goblin 2', 'goblin 14', 'Old Goblin 2']) assert.ok(saysWhat(n, 'Goblin'), n);
  for (const n of ['Hobgoblin 2', 'Goblins', 'Goblin2', 'Goblin King', 'Goblin 2 b', '', '2', undefined]) assert.ok(!saysWhat(n, 'Goblin'), String(n));
  assert.ok(!saysWhat('Goblin', undefined)); assert.ok(!saysWhat('variant', look('giant-insect').name), 'the key a summon block is read by is no name');
});
test('the names the game itself gives say what a creature is', () => {
  for (const [id, m] of Object.entries(CONTENT.monsters)) for (const n of [m.name, `${m.name} 3`, `Ria's ${m.name}`]) assert.deepEqual(player({ tpl: id, side: 'foe', name: n }), planOf(id, look), n);
  for (const [id, m] of Object.entries(CONTENT.summons)) for (const n of typeof m.name === 'string' ? [m.name] : m.variants.map((v) => m.name[v])) assert.ok(player({ tpl: id, side: 'foe', name: `${n} 1` }), n);
  const s = newGame(3); let n = 0; for (const e of Object.values(s.entities)) if (e.kind !== 'pc') { assert.ok(player(e), e.name); n++; }
  assert.ok(n >= 6, 'the starter valley has its creatures');
});
test('one in a form is the form: neither its own shape nor that it is in a form', () => {
  const { s, ids } = spawned([{ monster: 'druid', name: 'Druid 1' }]);
  Object.assign(s.entities[ids['Druid 1']], { form: { block: 'brown-bear', name: 'Brown Bear' }, size: 'large' });
  const e = view(s, { role: 'player', userId: 'p1' }).entities[ids['Druid 1']];
  assert.equal(e.tpl, 'brown-bear'); assert.deepEqual(figureOf(e, look), planOf('brown-bear', look)); assert.ok(SIZES[e.size]);
});

test("a player's shape comes from the name alone, so a creature under another's name looks like that other", () => {
  for (const real of ['doppelganger', 'commoner', 'oni', 'vampire']) assert.deepEqual(player({ tpl: real, side: 'foe', name: 'Commoner 3' }), planOf('commoner', look), real);
  assert.equal(namedBlock('Old Minotaur Skeleton 2', look), 'minotaur-skeleton');
  assert.deepEqual(player({ tpl: 'skeleton', side: 'foe', name: 'Minotaur Skeleton' }), player({ tpl: 'minotaur-skeleton', side: 'foe', name: 'Minotaur Skeleton' }));
  assert.deepEqual(player({ tpl: 'imp', side: 'foe', name: 'Raven' }), planOf('raven', look), 'an imp called Raven is drawn as a raven');
  for (const n of ['Hooded stranger', 'Monica', '', undefined]) assert.equal(player({ tpl: 'horned-devil', side: 'foe', name: n }), null);
});
test('#2116: the weak reads have shapes of their own: aboleth, spirit naga, lamia, allosaurus', () => {
  const of = (id) => planOf(id, look);
  assert.deepEqual([of('aboleth').plan, of('aboleth').kind], ['fish', 'aboleth'], 'a fish with three eyes and feelers, not an eel');
  assert.deepEqual([of('lamia').plan, of('lamia').kind], ['beast', 'lamia'], 'a person on a great cat, not a person on a coil like a medusa');
  assert.equal(of('spirit-naga').mane, 1); assert.equal(of('guardian-naga').mane, undefined, 'the guardian naga keeps its hood');
  assert.equal(of('allosaurus').kind, 'rex'); assert.ok(of('allosaurus').crest && of('allosaurus').stripes && !of('tyrannosaurus-rex').crest, 'an allosaurus is not a green tyrannosaurus');
  assert.notEqual(of('allosaurus').c, of('tyrannosaurus-rex').c);
  for (const id of ['aboleth', 'lamia', 'spirit-naga', 'allosaurus', 'ape', 'giant-ape']) assert.ok(drawn(of(id)) && HAND_SET.includes(id), id);
});
