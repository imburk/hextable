// "Fight here" (packages/client/fighthere.js; docs/specs/travel.md, Decision 7; #2177): what the chooser lists, the foes named on it, what a check found, and that the engine takes the action each choice sends.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'fighthere-'));
mkdirSync(join(tmp, 'shared'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
// fighthere.js borrows the monster search of spawnfind.js, which brings the client's picking screens with it.
for (const f of readdirSync(join(here, '..')).filter((n) => n.endsWith('.js'))) cpSync(join(here, '..', f), join(tmp, f));
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (p) => import(pathToFileURL(join(tmp, p)));
const FH = await load('fighthere.js');
const TR = await load('travel.js');
const { apply, fightChoices } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { indexOf, nodeMapOf, fillMap } = await load('shared/worldpack.js');
const { riverPack } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/world-pack.js')));

const DM = { role: 'dm', userId: 'dm' };
function game(change = () => {}) {
  const pack = riverPack(); change(pack);
  const s = newGame({});
  const run = (a) => apply(s, a.type === 'worldIndex' ? a : fillMap(s, a, pack), { ...DM, nodeMap: (id) => nodeMapOf(s, id, pack) });
  const ok = (a) => { const r = run(a); assert.ok(r.ok, `${a.type}: ${r.error}`); return r.events; };
  ok({ type: 'worldIndex', index: indexOf(pack, 'a'.repeat(64)) });
  ok({ type: 'loadMap', node: 'port' });
  return { s, ok, run };
}
const foes = (s) => Object.values(s.entities).filter((e) => e.side !== 'party');
const rows = (s, who) => FH.groundRows(fightChoices(s, who));

test('the chooser: the map of this spot first, then the ready maps that fit the ground, then the rest, each with what marks it', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  const g = rows(s);
  assert.deepEqual(g.bound.map((r) => [r.key, r.mark]), [['place', 'the map at this pin'], ['map:tavern-map', 'set for this spot']]);
  assert.ok(g.fitting.length && g.others.length);
  assert.ok(g.fitting.every((r) => r.mark === 'fits town streets'), g.fitting.map((r) => r.mark).join());
  assert.ok(g.others.every((r) => r.mark === ''));
  assert.equal(FH.terrainWords('underdark'), 'underground');
});

test('foes by name: those that begin as typed come first; one more, one fewer, and dice are left as they are', () => {
  assert.equal(FH.searchFoes('wolf')[0].id, 'wolf');
  assert.deepEqual(FH.searchFoes('  '), []);
  let list = FH.addFoe(FH.addFoe([], 'wolf'), 'wolf');
  assert.deepEqual(list, [{ monster: 'wolf', count: 2 }]);
  assert.equal(FH.foesText(list), 'Wolf \u00d7 2');
  list = FH.stepFoe(FH.stepFoe(list, 0, -1), 0, -1);
  assert.deepEqual(list, []);
  const dice = [{ monster: 'wolf', count: '1d4+1' }];
  assert.deepEqual(FH.stepFoe(dice, 0, 1), dice);
  assert.deepEqual(FH.stepFoe(dice, 0, -1), []);
});

test('a ready map and the bound map both start a fight with the named foes, and leaving comes back to the pin; a kept place stays', () => {
  for (const pick of ['stock:cave', 'map:tavern-map']) {
    const { s, ok } = game();
    ok({ type: 'jump', pin: 'p-tavern' });
    const g = rows(s), r = [...g.bound, ...g.fitting, ...g.others].find((x) => x.key === pick), list = [{ monster: 'wolf', count: 2 }];
    ok(FH.fightAction(r.entry, { who: Object.values(s.entities).filter((e) => e.side === 'party').map((e) => e.id), foes: list, shown: 1 }));
    assert.ok(s.encounter, pick); assert.equal(foes(s).length, 2);
    assert.equal(s.world.nodes[s.place].site, true);
    ok({ type: 'endEncounter' }); ok({ type: 'leave' });
    assert.equal(s.place, 'port');
    assert.ok(Object.values(s.world.at).every((p) => p === 'p-tavern'));
  }
});

test('the pin\'s own battle map: with nothing named it is gone into as it is', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  const a = FH.fightAction(rows(s).bound[0].entry, { close: true });
  assert.deepEqual(a, { type: 'enter', pin: 'p-tavern' });
  ok(a); assert.equal(s.place, 'tavern'); assert.ok(!s.encounter);
});

// #2412: the chooser sends the pin's own map the foes named and those ticked, and the engine takes the action.
test('the pin\'s own battle map: the foes named and those taken along go with the action, and the fight starts', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  ok({ type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: 3 } });
  const g = Object.values(s.entities).at(-1), entry = rows(s).bound[0].entry, list = [{ monster: 'wolf', count: 2 }];
  assert.deepEqual(FH.fightAction(entry, { foes: list, shown: 1, take: [g.id], close: true }), { type: 'enter', pin: 'p-tavern', foes: list, take: [g.id], close: true });
  assert.deepEqual(FH.fightAction(entry, { take: [g.id] }), { type: 'enter', pin: 'p-tavern', take: [g.id] });
  assert.equal(FH.fightAction(entry, { foes: list, shown: 1, how: 'talk' }).start, false);
  assert.equal(FH.fightAction(entry, { foes: list, shown: 1, how: 'hidden' }).hidden, true);
  assert.equal(FH.fightAction(entry, { foes: [], take: [g.id] }).foes, undefined);
  ok(FH.fightAction(entry, { foes: list, shown: 1, take: [g.id], close: true }));
  assert.equal(s.place, 'tavern'); assert.ok(s.entities[g.id] && s.encounter); assert.equal(foes(s).length, 3);
  const atlas = readFileSync(join(here, '../atlas.js'), 'utf8');
  assert.match(atlas, /'they stay there afterwards'/); assert.ok(!atlas.includes('add the foes there yourself'));
});

test('let them talk and keep them hidden set the foes down with no fight; with no foes neither is said', () => {
  for (const [how, more] of [['talk', { start: false }], ['hidden', { hidden: true }]]) {
    const { s, ok } = game(), r = rows(s).others[0] ?? rows(s).fitting[0];
    const a = FH.fightAction(r.entry, { foes: [{ monster: 'wolf', count: 1 }], shown: 1, how });
    assert.deepEqual(Object.keys(more).map((k) => a[k]), Object.values(more));
    ok(a); assert.equal(s.encounter ?? null, null); assert.equal(foes(s).length, 1);
    assert.equal(!!foes(s)[0].hidden, how === 'hidden');
    assert.deepEqual(FH.fightAction(r.entry, { how }), { type: 'nodeAdd', node: { site: true }, stock: r.entry.stock });
  }
});

// The road of the river pack, with a check that always finds what `row` says.
const road = (roll, row) => game((pack) => { const r = pack.routes.find((x) => x.id === 'road'); r.encounters.roll = roll; const t = pack.tables[0]; t.rows = [{ range: [1, 20], ...row }]; });
function setOut(g) { g.ok({ type: 'loadMap', node: 'keep' }); g.ok({ type: 'journey', route: 'road' }); g.ok({ type: 'journeyStep' }); return g; }

test('a check finds wolves: the card says so, the fight takes them as found, and the party travels on', () => {
  const { s, ok } = setOut(road('engine', { text: 'Wolves on the road.', foes: [{ monster: 'wolf', count: 3 }] }));
  const stop = FH.stopOf(s);
  assert.deepEqual([stop.kind, stop.text, FH.foesText(stop.foes)], ['fight', 'Wolves on the road.', 'Wolf \u00d7 3']);
  assert.deepEqual(FH.foesShown(s, {}), stop.foes);
  const a = FH.fightAction(rows(s).fitting[0].entry, { journey: true, shown: 1 });
  assert.deepEqual(Object.keys(a).sort(), ['stock', 'type']);
  ok(a); assert.equal(foes(s).length, 3); assert.ok(s.encounter);
  ok({ type: 'endEncounter' });
  assert.equal(FH.stopOf(s).kind, 'wayside');
  ok({ type: 'journeyResume' });
  assert.equal(FH.stopOf(s), null); assert.ok(s.journey);
});

test('with every found foe taken off the list, none are set down', () => {
  const { s, ok } = setOut(road('engine', { text: 'Wolves.', foes: [{ monster: 'wolf', count: 3 }] }));
  ok(FH.fightAction(rows(s).fitting[0].entry, { journey: true, foes: [] }));
  assert.equal(foes(s).length, 0); assert.ok(!s.encounter);
});

test('a scene met on the way has its words and no foes', () => {
  const { s } = setOut(road('engine', { text: 'A merchant.', scene: true }));
  assert.deepEqual(FH.stopOf(s), { kind: 'scene', text: 'A merchant.', foes: [] });
});

test('the DM\'s own roll: the rows with foes are offered, and the row picked is what is set down', () => {
  const { s, ok } = setOut(road('dm', { text: 'Wolves on the road.', foes: [{ monster: 'wolf', count: 2 }] }));
  const stop = FH.stopOf(s);
  assert.deepEqual([stop.kind, stop.table.die, stop.rows.map((r) => [r.row, r.roll])], ['check', '1d20', [[0, '1 to 20']]]);
  assert.deepEqual(FH.foesShown(s, { row: 0 }), [{ monster: 'wolf', count: 2 }]);
  const a = FH.fightAction(rows(s).fitting[0].entry, { journey: true, row: 0, shown: 1 });
  assert.equal(a.row, 0);
  ok(a); assert.equal(foes(s).length, 2);
});

test('on a place made for a fight the party is still shown at the pin it stood at', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  ok(FH.fightAction(rows(s).fitting[0].entry, {}));
  const [mark] = TR.markersOn(TR.atlasOf(s, true), 'port');
  assert.equal(mark.pin?.id, 'p-tavern'); assert.deepEqual(mark.nodes, [s.place]);
});

test('the foes are asked for close only where some are named (#2367)', () => {
  const entry = { kind: 'stock', stock: 'forest-road' };
  assert.equal(FH.fightAction(entry, { journey: true, shown: 1, close: true }).close, true);
  assert.equal(FH.fightAction(entry, { foes: [{ monster: 'wolf', count: 1 }], shown: 1, close: true }).close, true);
  assert.equal(FH.fightAction(entry, { shown: 1, close: false }).close, undefined);
  assert.equal(FH.fightAction(entry, { shown: 0, close: true }).close, undefined);
});

// #2405: those the DM placed at the spot come along, and "Call for initiative" opens this chooser where there is no battle map.
test('those at the spot are listed and taken along: not the party, the dead, or one at another pin; unticked ones stay; the engine takes the action', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  const add = (monster, r) => { ok({ type: 'spawn', monster, at: { q: 0, r } }); return Object.values(s.entities).at(-1); };
  const a = add('goblin-warrior', 3), b = add('goblin-warrior', 5), c = add('wolf', 7), d = add('wolf', 9);
  (s.world.at ??= {})[c.id] = 'elsewhere'; d.dead = true;
  const choices = fightChoices(s), list = FH.takeable(s, choices);
  assert.deepEqual(list.map((g) => g.map((e) => e.id)), [[a.id], [b.id]]);
  assert.equal(FH.takesText(list), `Takes along: ${a.name}, ${b.name}`); assert.equal(FH.takesText([]), 'Takes along: nobody');
  const entry = rows(s).others[0].entry;
  const act = FH.fightAction(entry, { take: [a.id], close: true });
  assert.deepEqual([act.take, act.close, act.start, act.hidden], [[a.id], true, undefined, undefined]);
  assert.equal(FH.fightAction(entry, { take: [a.id], how: 'hidden' }).start, false);
  assert.equal(FH.fightAction(entry, {}).take, undefined);
  assert.equal(FH.fightAction({ kind: 'aboard' }, { journey: true, take: [a.id] }).take, undefined);
  ok(act);
  assert.ok(s.entities[a.id] && !s.entities[b.id] && s.encounter);
  assert.deepEqual(FH.takeable(s, fightChoices(s)), [], 'on a battle map nobody is taken');
});

test('"Call for initiative" asks the atlas for the chooser first, from the DM panel and from a scene', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8'), atlas = readFileSync(join(here, '../atlas.js'), 'utf8');
  assert.match(app, /\$\('dm-start'\)\.onclick = [^\n]*if \(!AT\.callFight\(\)\) setMode\(\{ kind: 'encounter' \}\)/);
  assert.match(app, /startFight: \(\) => \{ if \(S\.encounter \|\| AT\.callFight\(\)\) return;/);
  assert.match(atlas, /function callFight\(\) \{\n\s+if \(!at \|\| !isDM\(\) \|\| fight\(\) \|\| !S\(\)\.map\?\.holding \|\| !fightChoices\(S\(\)\)\) return false;\n\s+open\(\); openFight\(\);/);
});

test('on a journey, whoever was added on the road is listed and goes along to the fight beside it', () => {
  const { s, ok } = game((p) => { Object.assign(p.routes[0], { terrain: 'forest', road: true }); p.routes[0].encounters.roll = 'dm'; });
  ok({ type: 'loadMap', node: 'keep' }); ok({ type: 'journey', route: 'road' });
  ok({ type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: 3 } });
  const a = Object.values(s.entities).at(-1), choices = fightChoices(s), list = FH.takeable(s, choices);
  assert.deepEqual(list.flat().map((e) => e.id), [a.id]);
  ok(FH.fightAction({ kind: 'stock', stock: 'forest-road' }, { journey: true, foes: null, take: [a.id] }));
  assert.ok(s.entities[a.id] && s.encounter);
});

test('a mount and its rider, or a master and its companion, are one tick that names them all: unticked, none of them comes', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  const add = (monster, r) => { ok({ type: 'spawn', monster, at: { q: 0, r } }); return Object.values(s.entities).at(-1); };
  const goblin = add('goblin-warrior', 3), wolf = add('wolf', 6), master = add('goblin-warrior', 9), pet = add('wolf', 12);
  goblin.riding = { on: wolf.id }; wolf.rider = goblin.id; pet.bond = { to: master.id };
  (s.world.at ??= {})[pet.id] = 'elsewhere';
  const groups = FH.takeable(s, fightChoices(s));
  assert.deepEqual(groups.map((g) => g.map((e) => e.id)), [[wolf.id, goblin.id], [master.id, pet.id]]);
  assert.equal(FH.takeName(groups[0]), `${wolf.name}, with ${goblin.name}`);
  assert.equal(FH.takesText(groups), `Takes along: ${wolf.name}, with ${goblin.name}; ${master.name}, with ${pet.name}`);
  ok(FH.fightAction(rows(s).others[0].entry, { take: groups[1].map((e) => e.id) }));
  assert.ok(s.entities[master.id] && s.entities[pet.id] && !s.entities[wolf.id] && !s.entities[goblin.id]);
});

test('what goes with a hero who is not in this fight is not offered, nor a companion whose master lies dead', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  const add = (monster, r) => { ok({ type: 'spawn', monster, at: { q: 0, r } }); return Object.values(s.entities).at(-1); };
  const horse = add('wolf', 3), hound = add('wolf', 6), master = add('goblin-warrior', 9), pet = add('wolf', -3), free = add('goblin-warrior', -6);
  s.entities.wizard.riding = { on: horse.id }; horse.rider = 'wizard'; hound.bond = { to: 'wizard' }; (s.world.at ??= {}).wizard = 'elsewhere';
  pet.bond = { to: master.id }; master.dead = true;
  const who = ['fighter', 'rogue', 'cleric'];
  assert.deepEqual(FH.takeable(s, fightChoices(s, who), who).flat().map((e) => e.id), [free.id]);
});

test('on a navigation map a creature at no pin is listed unticked, one added where the party stands ticked, one of another pin not listed (#2409)', () => {
  const { s, ok } = game();
  const add = (monster, r) => { ok({ type: 'spawn', monster, at: { q: 0, r } }); return Object.values(s.entities).at(-1); };
  const loose = add('wolf', 3);                                    // the party at no pin
  ok({ type: 'jump', pin: 'p-tavern' });
  const near = add('goblin-warrior', 6), far = add('goblin-warrior', 9);
  s.world.at[far.id] = 'elsewhere';
  const choices = fightChoices(s), list = FH.takeable(s, choices);
  assert.deepEqual(list.map((g) => g[0].id), [loose.id, near.id]);
  assert.deepEqual(list.map((g) => FH.startsTicked(s, choices, g)), [false, true]);
  s.journey = {}; assert.equal(FH.startsTicked(s, choices, [loose]), true, 'the road has no pins');
});

test('a rider on the companion of a master that is dead is not offered with it (#2409)', () => {
  const { s, ok } = game();
  ok({ type: 'jump', pin: 'p-tavern' });
  const add = (monster, r) => { ok({ type: 'spawn', monster, at: { q: 0, r } }); return Object.values(s.entities).at(-1); };
  const master = add('goblin-warrior', 3), pet = add('wolf', 6), rider = add('goblin-warrior', 9), free = add('wolf', 12);
  pet.bond = { to: master.id }; master.dead = true; rider.riding = { on: pet.id }; pet.rider = rider.id;
  assert.deepEqual(FH.takeable(s, fightChoices(s)).flat().map((e) => e.id), [free.id]);
});
