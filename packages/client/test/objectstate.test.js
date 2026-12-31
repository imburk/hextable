// The DM's object states (issue #1221): the rows and buttons offered, a tap's meaning, the action sent, and the words a hero is told at a closed way.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'objectstate-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { objectRows, stateAction, objectTapped, blockerFor, blockerWords, useChecks, roomsBehind, revealAction, levelInView, foldRows, waysIntoUnseen, roomsNearParty, unsentBeside, driveAction } = await imp('objectstate.js');
const { newGame } = await imp('shared/scenario.js');
const { apply, usesFor } = await imp('shared/engine.js');
const DM = { role: 'dm' };

// A hero with a lowered portcullis on the edge between its hex and the one east of it, a door and a pile elsewhere.
function world() {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.kind === 'pc'), level = s.map.levels[0];
  const east = { q: e.pos.q + 1, r: e.pos.r };
  level.tiles[`${east.q},${east.r}`] ??= { t: 'grass', h: 0 };
  s.map.objects = [
    { id: 'gate', def: 'portcullis', level: level.id, at: { q: e.pos.q, r: e.pos.r }, edge: 0, state: 'lowered', name: 'Barracks gate' },
    { id: 'heap', def: 'pile', level: level.id, at: { q: e.pos.q, r: e.pos.r + 3 }, state: 'open' },
    { id: 'door', def: 'door-wooden', level: level.id, at: { q: e.pos.q, r: e.pos.r + 2 }, edge: 1, state: 'closed' },
  ];
  return { s, e, east };
}

test('each object is a row with exactly the states its definition has, in its own words; a heap of items has none', () => {
  const { s } = world(), rows = objectRows(s);
  assert.deepEqual(rows.map((r) => r.id), ['gate', 'door']);
  const gate = rows[0];
  assert.equal(gate.name, 'Barracks gate');
  assert.equal(gate.stateName, 'lowered');
  assert.deepEqual(gate.states, [{ id: 'lowered', name: 'lowered', current: true }, { id: 'raised', name: 'raised', current: false }]);
  assert.deepEqual(rows[1].states.map((x) => x.id), ['closed', 'open', 'locked', 'broken']);
  assert.equal(rows[1].states.find((x) => x.id === 'broken').name, 'broken open');
});

test('a button sends setObject for a state the object has and is not in; the engine takes it for the DM and refuses a player', () => {
  const { s } = world();
  assert.equal(stateAction(s, 'gate', 'lowered'), null);
  assert.equal(stateAction(s, 'gate', 'sprung'), null);
  assert.equal(stateAction(s, 'nothing', 'open'), null);
  const a = stateAction(s, 'gate', 'raised');
  assert.deepEqual(a, { type: 'setObject', object: 'gate', state: 'raised' });
  assert.match(apply(s, a, { role: 'player', userId: 'p' }).error, /Only the DM/);
  assert.equal(s.map.objects[0].state, 'lowered');
  assert.ok(apply(s, a, DM).ok);
  assert.equal(s.map.objects[0].state, 'raised');
});

test('a tap picks the object on the hex, or the nearest within a hex; a tap far from any picks none', () => {
  const { s, e } = world();
  assert.equal(objectTapped(s, { q: e.pos.q, r: e.pos.r }), 'gate');
  assert.equal(objectTapped(s, { q: e.pos.q + 1, r: e.pos.r }), 'gate');
  assert.equal(objectTapped(s, { q: e.pos.q + 15, r: e.pos.r + 15 }), null);
});

test('a hero\'s refused walk past a lowered gate is told what stands there and what to do; a raised gate is no blocker', () => {
  const { s, e, east } = world();
  const b = blockerFor(s, e, east);
  assert.equal(b.id, 'gate');
  assert.deepEqual(b.verbs, [{ id: 'lift', name: 'Lift' }]);
  const near = usesFor(s, e).some((u) => u.object === 'gate');
  assert.equal(blockerWords(b, near), near ? 'The barracks gate is lowered. Use it: lift, from the Use list. Or ask the DM.' : 'The barracks gate is lowered. Go next to it to lift it, or ask the DM.');
  assert.ok(!/DC|\d/.test(blockerWords(b, true)));
  s.map.objects[0].state = 'raised';
  assert.equal(blockerFor(s, e, east), null);
});

test('an object with no way to use it says only the DM can change it', () => {
  assert.equal(blockerWords({ name: 'Statue', stateName: 'standing', verbs: [] }, false), 'The statue is standing. Only the DM can change that.');
  assert.equal(blockerWords(null, true), '');
});

test('a use with a check rolls dice (the definition\'s use list); one without does not', () => {
  const { s } = world();
  assert.equal(useChecks(s, { type: 'use', object: 'gate', verb: 'lift' }), true);
  assert.equal(useChecks(s, { type: 'use', object: 'door', verb: 'open' }), false);
  assert.equal(useChecks(s, { type: 'use', object: 'nothing', verb: 'open' }), false);
});

// #2009: a gate between the hero's yard (shown) and a passage (not shown yet), the door a room further on, and a second level.
function keep() {
  const { s, e, east } = world(), k = (h) => `${h.q},${h.r}`, level = s.map.levels[0];
  const far = { q: e.pos.q, r: e.pos.r + 2 }, beyond = { q: far.q + 1, r: far.r };
  s.map.regions = [
    { id: 'yard', name: 'Yard', level: level.id, hexes: [k(e.pos)], revealed: true },
    { id: 'passage', name: '1. Gate passage', level: level.id, hexes: [k(east)], revealed: false },
    { id: 'hall', name: 'Hall', level: level.id, hexes: [k(far), k(beyond)], revealed: false },
  ];
  return { s, e, east, level };
}

test('an open way names the unseen rooms it borders; a closed one, a shown room and a thing that is no way name none', () => {
  const { s } = keep();
  assert.deepEqual(roomsBehind(s, s.map.objects[0]), [], 'lowered: it bars the way, nothing is offered yet');
  s.map.objects[0].state = 'raised';
  assert.deepEqual(roomsBehind(s, s.map.objects[0]), [{ id: 'passage', name: '1. Gate passage' }], 'the yard side is shown already: only the passage');
  assert.deepEqual(objectRows(s)[0].behind, [{ id: 'passage', name: '1. Gate passage' }]);
  s.map.regions[1].revealed = true;
  assert.deepEqual(roomsBehind(s, s.map.objects[0]), [], 'both sides shown: nothing to reveal');
  s.map.regions[1].revealed = false;
  const door = s.map.objects.find((o) => o.id === 'door');
  assert.deepEqual(roomsBehind(s, door), [], 'a closed door offers nothing');
  door.state = 'open';
  assert.deepEqual(roomsBehind(s, door).map((r) => r.id), ['hall'], 'an open door in an unseen room');
  s.map.regions[2].hexes = [];
  assert.deepEqual(roomsBehind(s, door).map((r) => r.id), [], 'an open door whose hexes lie in no region borders no room');
  s.map.objects.push({ id: 'lev', def: 'lever', level: door.level, at: { q: door.at.q, r: door.at.r }, state: 'up' });
  assert.deepEqual(roomsBehind(s, s.map.objects.at(-1)), [], 'a lever is no way');
  s.map.regions = [];
  assert.deepEqual(roomsBehind(s, s.map.objects[0]), [], 'a map with no rooms');
});

test('an object borders both unseen rooms, one button for each, each once', () => {
  const { s, e, east } = keep();
  s.map.objects[0].state = 'raised';
  s.map.regions[0].revealed = false;
  assert.deepEqual(roomsBehind(s, s.map.objects[0]).map((r) => r.id), ['yard', 'passage']);
  void e; void east;
});

test('Reveal under an open way is the Rooms and foes list\'s own action, and the engine does it', () => {
  const { s } = keep();
  assert.deepEqual(revealAction(s, 'passage'), { type: 'revealRegion', region: 'passage', revealed: true });
  assert.equal(revealAction(s, 'yard'), null, 'shown already');
  assert.equal(revealAction(s, 'nowhere'), null);
  const r = apply(s, revealAction(s, 'passage'), DM);
  assert.ok(!r.error, r.error);
  assert.equal(s.map.regions.find((x) => x.id === 'passage').revealed, true);
});

test('the list folds to the level the selected creature stands on, else where the party is; the chosen row stays; Show all gives every row', () => {
  const { s, e } = keep();
  const up = { id: 'up', name: 'Upper', z: 30, tiles: { '0,0': { t: 'stone', h: 0 } } };
  s.map.levels.push(up);
  s.map.objects.push({ id: 'attic', def: 'door-wooden', level: 'up', at: { q: 0, r: 0 }, edge: 0, state: 'closed' });
  const ground = s.map.levels[0].id;
  assert.equal(levelInView(s, e.id), ground);
  assert.equal(levelInView(s, 'nobody'), ground, 'no selection: the level most of the party stands on');
  const rows = objectRows(s);
  assert.deepEqual(rows.map((r) => r.levelId), [ground, ground, 'up']);
  assert.deepEqual(foldRows(rows, { view: ground }).map((r) => r.id), ['gate', 'door']);
  assert.deepEqual(foldRows(rows, { view: ground, chosen: 'attic' }).map((r) => r.id), ['gate', 'door', 'attic'], 'the one the DM picked stays');
  assert.deepEqual(foldRows(rows, { view: ground, all: true }).map((r) => r.id), ['gate', 'door', 'attic']);
  assert.deepEqual(foldRows(rows, { view: null }).map((r) => r.id), ['gate', 'door', 'attic'], 'no level in view: all');
  s.map.levels.pop();
  assert.equal(levelInView(s, e.id), null, 'a map of one level folds nothing');
});

test('a player is told of the open ways that stand beside ground no tile was sent for', () => {
  const { s, e, east } = keep();
  assert.deepEqual(waysIntoUnseen(s), [], 'lowered: not an open way');
  s.map.objects[0].state = 'raised';
  const level = s.map.levels[0];
  delete level.tiles[`${east.q},${east.r}`];       // the passage is not sent
  const w = waysIntoUnseen(s);
  assert.equal(w.length, 1);
  assert.equal(w[0].id, 'gate');
  assert.equal(w[0].name, 'Barracks gate');
  assert.ok(w[0].hexes.some((h) => h.q === east.q && h.r === east.r), 'the unsent hex is one of them');
  assert.ok(w[0].hexes.every((h) => !level.tiles[`${h.q},${h.r}`]), 'only unsent hexes');
  level.tiles[`${east.q},${east.r}`] = { t: 'stone', h: 0 };
  for (const n of [{ q: east.q + 1, r: east.r }, { q: east.q, r: east.r - 1 }, { q: east.q + 1, r: east.r - 1 }, { q: east.q, r: east.r + 1 }, { q: east.q - 1, r: east.r + 1 }, { q: east.q - 1, r: east.r }, { q: e.pos.q, r: e.pos.r - 1 }, { q: e.pos.q - 1, r: e.pos.r }, { q: e.pos.q - 1, r: e.pos.r + 1 }, { q: e.pos.q, r: e.pos.r + 1 }, { q: e.pos.q + 1, r: e.pos.r - 1 }]) level.tiles[`${n.q},${n.r}`] ??= { t: 'stone', h: 0 };
  assert.deepEqual(waysIntoUnseen(s), [], 'everything around it is sent: nothing unseen past it');
});

// #2035 (KT48 finding 1): a passage runs into an unseen room with nothing between them.
// A line of floor along row r: the party's room (shown) at q 0..2, the yard (not shown) at q 3..5, open floor between, no wall.
function passage(contents = false) {
  const s = newGame(7), level = s.map.levels[0], k = (q, r) => `${q},${r}`;
  for (const key of Object.keys(level.tiles)) delete level.tiles[key];
  for (let q = 0; q <= 5; q++) level.tiles[k(q, 40)] = { t: 'stone', h: 0 };
  s.map.walls = []; s.map.objects = [];
  s.map.regions = [
    { id: 'passage', name: '1. Gate passage', level: level.id, hexes: [k(0, 40), k(1, 40), k(2, 40)], revealed: true },
    { id: 'yard', name: '2. Gatehouse yard', level: level.id, hexes: [k(3, 40), k(4, 40), k(5, 40)], revealed: false },
  ];
  const pcs = Object.values(s.entities).filter((x) => x.kind === 'pc'); pcs.forEach((p, i) => { p.pos = { q: 0, r: 40, z: 0 }; if (i) p.dead = true; });
  if (contents) { const foe = Object.values(s.entities).find((x) => x.side !== 'party'); foe.pos = { q: 4, r: 40, z: 0 }; }
  return { s, level, pc: pcs[0], k };
}

test('the DM is offered the room that lies on open floor near the party and is not shown; not one out of reach, behind a closed way, shown already, or with no one of the party near', () => {
  const { s, pc } = passage();
  assert.deepEqual(roomsNearParty(s), [{ id: 'yard', name: '2. Gatehouse yard' }], 'the yard\'s first hex is three hexes from the party at q 0: the passage\'s end, as in KT48');
  assert.deepEqual(roomsNearParty(s, 2), [], 'out of a shorter reach');
  pc.pos = { q: 1, r: 40, z: 0 };
  const act = revealAction(s, 'yard');
  assert.equal(act.type, 'revealRegion', 'the offer is the Rooms and foes list\'s own action');
  const taken = structuredClone(s);
  assert.ok(apply(taken, act, DM).ok && taken.map.regions.find((r) => r.id === 'yard').revealed, 'and the engine takes it');
  const doored = structuredClone(s), level = doored.map.levels[0].id;
  doored.map.objects = [{ id: 'door', def: 'door-wooden', level, at: { q: 2, r: 40 }, edge: 0, state: 'closed' }];
  assert.deepEqual(roomsNearParty(doored), [], 'a closed door on the line: the way\'s own offer (#2009), not this one');
  doored.map.objects[0].state = 'open';
  assert.equal(roomsNearParty(doored).length, 1, 'an open door does not hide it');
  const shown = structuredClone(s); shown.map.regions[1].revealed = true;
  assert.deepEqual(roomsNearParty(shown), [], 'shown already');
  pc.dead = true;
  assert.deepEqual(roomsNearParty(s), [], 'nobody of the party alive near it');
  assert.deepEqual(roomsNearParty({ map: { regions: [], levels: [] }, entities: {} }), []);
  assert.deepEqual(roomsNearParty(null), []);
});

test('a player is told what was not sent beside the shown floor: the same hexes with a room and a foe there as with solid rock', async () => {
  const { view } = await imp('shared/view.js');
  const seenBy = (s) => { const v = view(s, { role: 'player', userId: 'u1' }); return { v, e: Object.values(v.entities).find((x) => x.kind === 'pc' && x.pos) }; };
  const room = passage(true), rock = passage(false);
  for (let q = 3; q <= 5; q++) delete rock.level.tiles[rock.k(q, 40)];      // no yard at all
  rock.s.map.regions.pop();
  const a = seenBy(room.s), b = seenBy(rock.s);
  assert.ok(a.e && b.e, 'the player is sent the hero');
  assert.equal(a.v.map.levels[0].tiles['3,40'], undefined, 'the yard is not sent');
  const got = unsentBeside(a.v, a.e);
  assert.ok(got.some((h) => h.q === 3 && h.r === 40), 'the yard\'s first hex is named');
  assert.ok(got.every((h) => !a.v.map.levels[0].tiles[`${h.q},${h.r}`]), 'only hexes no tile was sent for');
  assert.deepEqual(got, unsentBeside(b.v, b.e), 'a room, a foe and a yard change nothing a player can be told');
  assert.deepEqual(unsentBeside({ map: { levels: [{ id: 'g', tiles: { '0,0': {} } }], regions: [] } }, { pos: { q: 0, r: 0 } }), [], 'a map the table sent no room of: "Nothing there" stays true');
  assert.deepEqual(unsentBeside(null, null), []);
});

test('#2268: a pick on the map reopens DM tools and then shows the picked row, which can take the focus', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8'), src = readFileSync(join(here, '../objectstate.js'), 'utf8');
  assert.match(app, /reopen: \(\) => setTimeout\(\(\) => \{ D\.open\('dm\/map'\);.{0,80}OS\.show\(\)/);
  assert.match(src, /r\.id === chosen \? \{ tabIndex: -1 \}/);
  assert.match(src, /row\.scrollIntoView\(\{ block: 'center' \}\); row\.focus\(\{ preventScroll: true \}\)/);
});

test('a tap while moving a vehicle asks the table to drive it there (W11)', () => {
  const S = { map: { objects: [{ id: 'c', def: 'cart', at: { q: 0, r: 0 } }, { id: 'd', def: 'crate', at: { q: 1, r: 1 } }] } };
  assert.deepEqual(driveAction(S, 'c', { q: 3, r: 2, z: 0 }), { type: 'setObject', object: 'c', to: { q: 3, r: 2 } });
  assert.equal(driveAction(S, 'd', { q: 3, r: 2 }), null);
});
