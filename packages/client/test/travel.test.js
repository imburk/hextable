// The atlas as each seat reads it, and the words of travel (packages/client/travel.js; docs/specs/travel.md, W9). The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'travel-'));
mkdirSync(join(tmp, 'shared'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../travel.js'), join(tmp, 'travel.js'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (p) => import(pathToFileURL(join(tmp, p)));
const TR = await load('travel.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { view } = await load('shared/view.js');
const { indexOf, nodeMapOf, fillMap } = await load('shared/worldpack.js');
const { riverPack } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/world-pack.js')));

const pack = riverPack();
pack.nodes[2].pins.push({ id: 'p-quay', at: [600, 1500], name: 'The quay' });
pack.routes.push({ id: 'ferry', node: 'port', from: 'p-tavern', to: 'p-quay', mode: 'boat', minutes: 20 });
const DM = { role: 'dm', userId: 'dm' };
function play(...actions) {
  const s = newGame({});
  for (const a of [{ type: 'worldIndex', index: indexOf(pack, 'a'.repeat(64)) }, ...actions]) {
    const r = apply(s, a.type === 'worldIndex' ? a : fillMap(s, a, pack), { ...DM, nodeMap: (id) => nodeMapOf(s, id, pack) });
    assert.ok(r.ok, `${a.type}: ${r.error}`);
  }
  return s;
}
const player = (s) => view(s, { role: 'player', userId: 'u1' });

test('no world, or none a player knows of: no atlas', () => {
  assert.equal(TR.atlasOf(newGame({}), true), null);
  assert.equal(TR.atlasOf(player(play()), false), null);
});

test('at the keep: the DM has every pin and the way out; a player has the keep alone, and no way out', () => {
  const s = play({ type: 'loadMap', node: 'keep' }), dm = TR.atlasOf(s, true), pl = TR.atlasOf(player(s), false);
  assert.deepEqual(dm.nodes.continent.pins.map((p) => [p.id, p.known]), [['p-keep', true], ['p-port', false]]);
  assert.deepEqual(TR.waysOut(dm).map((w) => [w.route.id, w.dir, w.name]), [['road', 'to', 'The port city']]);
  const port = dm.nodes.continent.pins[1];
  assert.equal(TR.waysTo(dm, 'continent', port).length, 1, 'the road ends in the city below this pin');
  assert.equal(TR.wayMinutes(dm, TR.waysOut(dm)[0]), 960);
  assert.equal(TR.markersOn(dm, 'continent')[0].pin.id, 'p-keep');
  const map = TR.mapFor(pl, pl.here);
  assert.deepEqual(pl.nodes[map].pins.map((p) => p.name), ['The keep']);
  assert.deepEqual(TR.waysOut(pl), []);
  assert.ok(!JSON.stringify(pl).includes('port'));
});

test('a way of a day or less between two pins of one map is a step, not a journey', () => {
  const at = TR.atlasOf(play({ type: 'loadMap', node: 'port' }), true);
  assert.equal(TR.waysOut(at).filter((w) => w.route.id === 'ferry').length, 2);
  assert.deepEqual(TR.journeysOut(at).map((w) => w.route.id), ['road'], 'the ferry is left out, the road back is not');
});

// #2361: a step never rolls a table, so a way that has one is offered as a journey however short, which the engine takes as any other.
test('a short way with an encounter table is offered as a journey, and the engine checks on it', () => {
  const rows = [{ range: [1, 20], text: 'Gulls.', scene: true }];
  const with2 = structuredClone(pack);
  with2.tables.push({ id: 'quayside', name: 'Quayside', die: '1d20', rows });
  with2.routes.find((r) => r.id === 'ferry').encounters = { table: 'quayside', every: 10, roll: 'engine' };
  const s = newGame({});
  for (const a of [{ type: 'worldIndex', index: indexOf(with2, 'a'.repeat(64)) }, { type: 'loadMap', node: 'port' }]) assert.ok(apply(s, a.type === 'worldIndex' ? a : fillMap(s, a, with2), DM).ok);
  assert.equal(TR.journeysOut(TR.atlasOf(s, true)).filter((w) => w.route.id === 'ferry').length, 2);
  assert.ok(apply(s, { type: 'journey', route: 'ferry', dir: 'to' }, DM).ok, 'the engine takes it');
  assert.ok(apply(s, { type: 'journeyStep' }, DM).ok);
  assert.deepEqual([s.journey.done, s.journey.total, s.journey.stopped], [10, 20, 'scene']);
  const off = TR.atlasOf(play({ type: 'loadMap', node: 'port' }), true);
  off.routes.find((r) => r.id === 'ferry').raw = { ...off.routes.find((r) => r.id === 'ferry').raw, encounters: { table: 'quayside', every: 10 } };
  assert.equal(TR.journeysOut(off).filter((w) => w.route.id === 'ferry').length, 0, 'a table nobody rolls ("No checks") leaves it a step');
});

test('the travellers are drawn along the way, both ways; a view that does not say the way puts them in the middle and says it is not sure', () => {
  const on = (s) => TR.travellerSpot(TR.atlasOf(s, true), 'continent');
  const out = on(play({ type: 'loadMap', node: 'keep' }, { type: 'journey', route: 'road' }, { type: 'journeyStep', hours: 4 }));
  assert.deepEqual([out.from.id, out.x, out.y], ['p-keep', 1210 + 1720 / 4, 840 + 870 / 4]);
  const s = play({ type: 'loadMap', node: 'port' }, { type: 'journey', route: 'road', dir: 'back' }, { type: 'journeyStep', hours: 4 }), back = on(s);
  assert.deepEqual([back.from.id, back.x], ['p-port', 2930 - 1720 / 4]);
  const at = TR.atlasOf(s, true); at.journey.dir = null;
  assert.equal(TR.travellerSpot(at, 'continent').sure, false);
  assert.equal(TR.travellerSpot(at, 'continent').x, (1210 + 2930) / 2);
  assert.deepEqual([TR.travellerSpot(at, 'continent', { node: 'port' }).from.id, TR.travellerSpot(at, 'continent', { node: 'port' }).x], ['p-port', back.x]);
});

test('the words: times, how far, the log, the watching band', () => {
  assert.deepEqual([0, 20, 60, 150, 960].map(TR.timeText), ['no time', '20 min', '1 hour', '2 hours 30 min', '16 hours']);
  assert.equal(TR.daysText(960), '2 days on the road'); assert.equal(TR.daysText(480), '');
  assert.equal(TR.farText(0, 960), '16 hours to go'); assert.equal(TR.farText(480, 960), '8 hours of 16 hours');
  const n = (id) => ({ a: 'Ada', b: 'Brenna' })[id];
  assert.deepEqual(TR.travelWords({ type: 'jumped', name: 'The quay', ids: ['a', 'b'], minutes: 20 }, n), ['Ada and Brenna go to The quay (20 min).']);
  assert.equal(TR.travelWords({ type: 'journeyBegan', ids: ['a'], pace: 'slow' }, n)[0], 'Ada sets out at a Slow pace.');
  assert.equal(TR.travelWords({ type: 'journeyEnded', how: 'arrived' }, n), null, 'an arrival has its own line');
  assert.equal(TR.travelWords({ type: 'placeStale', name: 'The keep' }, n), null, 'the DM alone is told of a stale place');
  assert.equal(TR.watchingText({ entities: {} }), '');
  const S = { watching: { mode: 'live', at: ['pl2'] }, atlas: { here: 'pl1', nodes: { pl1: { name: 'the keep' }, pl2: { name: 'the port city' } } }, entities: { a: { side: 'party', name: 'Ada' }, b: { side: 'party', name: 'Brenna' }, g: { side: 'foe', name: 'Goblin' } } };
  assert.equal(TR.watchingText(S), 'Watching Ada and Brenna at the keep. Your characters are at the port city. What you watch is not what they know.');
});

test('a place that is stale, or goes stale on the way, is asked about however they arrive, and never answered for the DM', () => {
  const far = play({ type: 'loadMap', node: 'keep' }, { type: 'loadMap', node: 'port' }, { type: 'advanceTime', minutes: 1440 * 9 }, { type: 'journey', route: 'road', dir: 'back' });
  const end = (s, arrive, more) => { const c = structuredClone(s); return { ...apply(c, { type: 'journeyEnd', arrive, ...more }, DM), state: c }; };
  assert.equal(TR.staleDays(end(far, 'now')), null, 'nine days: nothing to ask');
  apply(far, { type: 'advanceTime', minutes: 1440 }, DM); apply(far, { type: 'advanceTime', minutes: 1440 }, DM);
  assert.equal(far.parked.keep.stale !== null, true);
  for (const how of ['now', 'time']) { assert.equal(TR.staleDays(end(far, how)), 11, how); assert.equal(end(far, how, { stale: 'keep' }).ok, true); }
  assert.equal(TR.staleDays({ ok: false, error: 'Nobody is on a journey.' }), null);
});

test('a player is sent the size a map\'s pins are counted in, so both seats put a pin on the same spot', () => {
  const s = play({ type: 'loadMap', node: 'keep' }), dm = TR.atlasOf(s, true).nodes.continent, pl = Object.values(TR.atlasOf(player(s), false).nodes).find((n) => n.kind === 'nav');
  assert.deepEqual(pl.size, [4000, 3000]); assert.deepEqual(pl.size, dm.size); assert.deepEqual(pl.pins[0].at, dm.pins[0].at);
});

test('a split party is told pin by pin', () => {
  const pins = [{ id: 'g', name: 'the gate' }, { id: 'q', name: 'the quay' }], at = { a: 'g', b: 'q', c: 'q', d: null }, say = (ids) => TR.standText(ids, (id) => at[id], pins, (id) => id.toUpperCase());
  assert.equal(say(['a', 'b', 'c']), 'A is at the gate; B and C are at the quay');
  assert.equal(say(['b', 'c']), 'B and C are at the quay'); assert.equal(say(['d']), 'D is here'); assert.equal(say(['a', 'd']), 'A is at the gate; D is at no pin');
});

// #2183: the checks of the journey card take their DCs from the SRD's Travel Terrain table, read here from the text.
test('each terrain offers its Navigation, Foraging and Search DCs as the SRD 5.2.1 table has them', async () => {
  const { readFileSync } = await import('node:fs');
  const lines = readFileSync(join(here, '../../../reference/srd52/srd52-flow.txt'), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
  const top = lines.indexOf('Travel Terrain'), table = lines.slice(top, top + 120);
  const { TRAVEL_TERRAIN } = await load('shared/worldpack.js');
  for (const t of TRAVEL_TERRAIN) {
    const i = table.indexOf(t[0].toUpperCase() + t.slice(1));
    assert.ok(i > 0, t);
    const [forage, navigate, search] = table.slice(i + 3, i + 6).map(Number);      // after the pace and the encounter distance
    assert.deepEqual(TR.travelChecks(t).map((c) => [c.key, c.skill, c.dc]), [['navigate', 'survival', navigate], ['forage', 'survival', forage], ['search', 'perception', search]], t);
  }
  assert.deepEqual(TR.travelChecks(undefined), []);
});

// #2183: a player who joins on the way has not seen the party set out; the marker stands where the DM's does, either way the road is gone.
test("on the way, a player's marker stands where the DM's does with nothing seen before", () => {
  const out = play({ type: 'loadMap', node: 'keep' }, { type: 'journey', route: 'road' }, { type: 'journeyStep', hours: 2 }, { type: 'journeyEnd', arrive: 'time' }, { type: 'rest' }, { type: 'journey', route: 'road' }, { type: 'journeyStep', hours: 3 });
  assert.equal(out.journey.dir, 'back', 'the road is gone the other way');
  const dm = TR.atlasOf(out, true), pl = TR.atlasOf(player(out), false);
  const a = TR.travellerSpot(dm, 'continent', null), b = TR.travellerSpot(pl, Object.values(pl.nodes).find((n) => n.name === dm.nodes.continent.name).id, null);
  assert.equal(b.sure, true);
  assert.deepEqual([b.x, b.y, b.from.name, b.to.name], [a.x, a.y, a.from.name, a.to.name]);
});

// #2187: two spots of one map, a day apart, the far one never shown.
const lane = () => {
  const s = play({ type: 'loadMap', node: 'port' });
  s.world.nodes.port.pins.push({ id: 'p-docks', at: [200, 200], name: 'The docks', held: true });
  s.world.routes.push({ id: 'lane', node: 'port', from: 'p-tavern', to: 'p-docks', mode: 'foot', miles: 48 });
  assert.ok(apply(s, { type: 'jump', pin: 'p-tavern' }, DM).ok);
  return s;
};

test('the DM is told when the players do not know where a way goes, and which pin would tell them; showing it ends that', () => {
  const s = lane(), seen = () => { const at = TR.atlasOf(s, true), w = TR.waysOut(at).find((x) => x.route.id === 'lane' && x.dir === 'to'); return TR.unseenWay(at, w.route, w.dir, w.end); };
  assert.deepEqual(seen(), { name: 'The docks', pin: 'p-docks' });
  assert.ok(apply(s, { type: 'atlasEdit', op: 'pin', do: 'show', node: 'port', pin: 'p-docks' }, DM).ok);
  assert.equal(seen(), null);
});

test('no way is offered to the spot where they all stand, and they are said to be there by its name', () => {
  const s = lane();
  assert.deepEqual(TR.journeysOut(TR.atlasOf(s, true)).filter((w) => w.route.id === 'lane').map((w) => w.name), ['The docks']);
  assert.equal(TR.spotName(TR.atlasOf(s, true), 'port'), 'A tavern');
  assert.equal(TR.spotName(TR.atlasOf(player(s), false), TR.atlasOf(player(s), false).here), 'A tavern', 'the player stands there, so was told of it');
  s.world.at.cleric = 'p-docks';
  assert.equal(TR.spotName(TR.atlasOf(s, true), 'port'), 'The port city', 'at two pins: the place');
  for (const id of Object.keys(s.world.at)) s.world.at[id] = 'p-docks';
  assert.deepEqual(TR.journeysOut(TR.atlasOf(s, true)).filter((w) => w.route.id === 'lane').map((w) => w.name), ['A tavern']);
});

test('a way between two spots of one map is named by the pin it goes to; one that joins two places, by the place', () => {
  const names = (s, route) => {
    const out = apply(s, { type: 'journey', route }, DM), end = apply(s, { type: 'journeyEnd', arrive: 'now' }, DM);
    return [out.events.find((e) => e.type === 'journeyBegan').place, end.events.find((e) => e.type === 'arrived').name];
  };
  assert.deepEqual(names(lane(), 'lane'), ['The docks', 'The docks']);
  const keep = play({ type: 'loadMap', node: 'keep' });
  const at = TR.atlasOf(keep, true), w = TR.waysOut(at)[0];
  assert.equal(TR.unseenWay(at, w.route, w.dir, w.end).name, 'The port city');
  const out = apply(keep, fillMap(keep, { type: 'journey', route: 'road' }, pack), DM), end = apply(keep, fillMap(keep, { type: 'journeyEnd', arrive: 'now' }, pack), { ...DM, nodeMap: (id) => nodeMapOf(keep, id, pack) });
  assert.deepEqual([out.events.find((e) => e.type === 'journeyBegan').place, end.events.find((e) => e.type === 'arrived').name], ['The port city', 'The port city']);
});

test('"Go in" names nobody unless a chip is off; then all at this pin or at none, the dead too, less the unticked', () => {
  const who = (id, more = {}) => [id, { id, side: 'party', ...more }];
  const here = Object.fromEntries([who('fighter'), who('rogue'), who('cleric'), who('fallen', { dead: true }), who('stray'), who('away'), who('hound', { dead: true, bond: { to: 'cleric' } }), ['goblin', { id: 'goblin', side: 'foes' }]]);
  const at = { fighter: 'p-gate', rogue: 'p-gate', cleric: 'p-gate', fallen: 'p-gate', hound: 'p-gate', away: 'p-docks' };
  const ticked = (...ids) => new Set(['fighter', 'rogue', 'cleric', 'stray', 'away', ...ids]);
  assert.equal(TR.goingIn(here, at, 'p-gate', null), null, 'no chip was touched');
  assert.equal(TR.goingIn(here, at, 'p-gate', ticked()), null, 'every chip is on again');
  const off = ticked(); off.delete('away');
  assert.equal(TR.goingIn(here, at, 'p-gate', off), null, 'a chip of another group is not one of these');
  off.delete('rogue');
  assert.deepEqual(TR.goingIn(here, at, 'p-gate', off), ['fighter', 'cleric', 'fallen', 'stray', 'hound']);
  off.delete('cleric');
  assert.deepEqual(TR.goingIn(here, at, 'p-gate', off), ['fighter', 'fallen', 'stray'], 'a dead companion has no chip, and stays with its master');
});

// #2308: what a pin's "Leads to" offers beside the places there are, and the two actions that make a map a place and lead the pin to it.
test("a pin is offered the map in play only while it is no place, the DM's own and the ready maps, and a file", () => {
  const stock = [{ id: 'cave', map: { name: 'Hollow Deep' } }], own = { name: 'My cellar' };
  const s = newGame({});
  assert.deepEqual(TR.mapSources(s, { own, stock }), [['@play', `The map in play: ${s.map.name}`], ['@own', 'Your map: My cellar'], ['@stock:cave', 'Ready map: Hollow Deep'], ['@file', 'A map file...']]);
  assert.deepEqual(TR.mapSources(play({ type: 'loadMap', node: 'port' }), { stock }).map((c) => c[0]), ['@stock:cave', '@file']);
  assert.ok(TR.newPlace('@file') && !TR.newPlace('port') && !TR.newPlace(''));
  assert.equal(TR.placeNameFor(`  ${'x'.repeat(80)}`).length, 58);
});
test('the actions of a new place are taken by the engine: a new pin, and one changed', () => {
  const s = play(), name = TR.placeNameFor(s.map.name);
  assert.ok(apply(s, TR.placeAction(name, 'port', null), DM).ok);
  const r = apply(s, TR.pinToPlace('port', null, [10, 10], name, s.place), DM);
  assert.ok(r.ok, r.error);
  const made = s.world.nodes.port.pins.at(-1);
  assert.deepEqual([made.name, made.to], [name, s.place]);
  assert.ok(apply(s, TR.placeAction('Cellar', 'port', structuredClone(s.map)), DM).ok);
  const changed = apply(s, TR.pinToPlace('port', made, null, name, 'cellar'), DM);
  assert.ok(changed.ok, changed.error);
  assert.deepEqual([s.world.nodes.port.pins.at(-1).to, s.world.nodes.port.pins.at(-1).name], ['cellar', name]);
});

// #2361: a player is sent only the pins they were told of, and may be sent none.
test('"Tap a pin to go there" only where there is a pin to go to', () => {
  const nav = { kind: 'nav', pins: [{ id: 'a' }, { id: 'b' }] }, on = { onIt: true, mayMove: true, dm: false };
  assert.equal(TR.homeTip(nav, [null, null], on), 'Tap a pin to go there.');
  assert.equal(TR.homeTip({ kind: 'nav', pins: [] }, [null, null], on), 'The DM leads the way.');
  assert.equal(TR.homeTip({ kind: 'nav', pins: [{ id: 'a' }] }, ['a', 'a'], on), 'The DM leads the way.', 'the one they stand at is no place to go');
  assert.equal(TR.homeTip({ kind: 'nav', pins: [] }, [null], { ...on, dm: true }), '');
  assert.equal(TR.homeTip(nav, [null], { ...on, mayMove: false }), 'The DM leads the way.');
});

test("a player's second tap says who goes and what time passes for the whole table (#2392)", () => {
  assert.equal(TR.goAgain(["Brenna"], "at least 5 hours 26 min"), "Tap again: Brenna goes, and at least 5 hours 26 min pass for the whole table");
  assert.equal(TR.goAgain(["Brenna", "Pip"], "20 min"), "Tap again: Brenna and Pip go, and 20 min pass for the whole table");
  assert.equal(TR.goAgain(["Brenna"], null), "Tap again: Brenna goes, and any time it takes passes for the whole table");
});

test('#2404: the DM is told of a player\'s Go there, who and how long, and not of his own', () => {
  const name = (id) => ({ a: 'Brenna', b: 'Pip' }[id]);
  const ev = { type: 'jumped', name: 'Bridgewick', ids: ['a'], minutes: 465, by: 'route' };
  assert.equal(TR.wentNotice(ev, name), 'Brenna goes to Bridgewick. 7 hours 45 min pass.');
  assert.equal(TR.wentNotice({ ...ev, ids: ['a', 'b'], minutes: 0 }, name), 'Brenna and Pip go to Bridgewick.');
  assert.equal(TR.wentNotice({ ...ev, by: 'spell' }, name), null);
  assert.equal(TR.wentNotice({ type: 'cut' }, name), null);
  let t = 1000; const w = TR.ownWays(() => t);
  assert.equal(w.took(), false);
  w.sent({ type: 'jump' }); assert.equal(w.took(), true); assert.equal(w.took(), false, 'used up');
  w.sent({ type: 'jump' }); w.refused(); assert.equal(w.took(), false);
  w.sent({ type: 'jump' }); t += 20000; assert.equal(w.took(), false);
  w.sent({ type: 'move' }); assert.equal(w.took(), false);
});
