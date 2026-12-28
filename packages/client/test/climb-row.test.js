// "Climb down/up <name>" (#1700): the Move row for a ladder or stair (an object that `connects`), read from the state and `moveOptions` only. The client imports the rules as ./shared,
// so the test lays the two side by side in a temporary folder, as water-walk-rows.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'climbrow-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { climbRows, moveRows, groupRows } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { apply, current, moveOptions } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { playerView } = await import(pathToFileURL(join(tmp, 'shared/view.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')));
const H = await import(pathToFileURL(join(tmp, 'shared/hex.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// Open ground; a ladder at -3,2 up to a platform 15 ft over the same hex; a "stair" down from 2,2 to a cellar at -20 ft under the hex 3,2 beside it.
function game({ fight = false } = {}) {
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: 'stone' }]));
  const map = newMap({ id: 'rungs', name: 'Rungs', starts: [{ q: -1, r: 0 }],
    levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'deck', name: 'Deck', z: 15, tiles: { '-3,2': { t: 'stone' } } }, { id: 'cellar', name: 'Cellar', z: -20, tiles: { '3,2': { t: 'stone' }, '3,3': { t: 'stone' } } }],
    objects: [{ id: 'ladder', def: 'ladder', level: 'ground', at: { q: -3, r: 2 }, state: 'there', to: { q: -3, r: 2, z: 15 } },
      { id: 'stair', def: 'ladder', name: 'Stair down', level: 'ground', at: { q: 2, r: 2 }, state: 'there', to: { q: 3, r: 2, z: -20 } }] });
  const s = newGame(12);
  ok(apply(s, { type: 'loadMap', map }, DM));
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  for (const [id, q, r] of [['fighter', -3, 2], ['rogue', 0, 0], ['cleric', 5, -3], ['wizard', 4, 0]]) s.entities[id].pos = { q, r, z: 0 };
  if (fight) {
    const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 6, r: -2 } }, DM)).events.find((e) => e.type === 'spawned').id;
    Object.assign(s.entities[g], { hp: 500, maxHp: 500 });
    ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 20 && current(s) !== 'fighter'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  }
  return s;
}
const rows = (s, id = 'fighter') => climbRows(s, s.entities[id]);

test('at the foot of a ladder the row is "Climb up Ladder", and its send is the move the engine lists', () => {
  const s = game();
  const [r] = rows(s);
  assert.equal(r.id, 'climb:ladder'); assert.equal(r.label, 'Climb up Ladder'); assert.equal(r.why, '');
  assert.deepEqual(r.send, { type: 'move', actor: 'fighter', to: { q: -3, r: 2, z: 15 } });
  assert.match(r.sub, /Up 15 ft/);
  ok(apply(s, r.send, DM));
  assert.deepEqual(s.entities.fighter.pos, { q: -3, r: 2, z: 15 });
  const [back] = rows(s);
  assert.equal(back.label, 'Climb down Ladder');
  assert.deepEqual(back.send.to, { q: -3, r: 2, z: 0 });
  ok(apply(s, back.send, DM));
  assert.deepEqual(s.entities.fighter.pos, { q: -3, r: 2, z: 0 });
});

test('beside the ladder the row is offered too, and it is a stair when it is named one', () => {
  const s = game();
  s.entities.fighter.pos = { q: -2, r: 2, z: 0 };
  assert.deepEqual(rows(s).map((r) => r.id), ['climb:ladder']);
  ok(apply(s, rows(s)[0].send, DM));
  assert.equal(s.entities.fighter.pos.z, 15);
  s.entities.rogue.pos = { q: 1, r: 2, z: 0 };
  const [st] = rows(s, 'rogue');
  assert.equal(st.label, 'Take the stair'); assert.match(st.sub, /Stair down · Down 20 ft/);
  assert.deepEqual(st.send.to, { q: 3, r: 2, z: -20 });
  ok(apply(s, st.send, DM));
  assert.deepEqual(s.entities.rogue.pos, { q: 3, r: 2, z: -20 });
});

test('the far end that cannot be tapped is left from the cellar, and a creature far from both ends has no row', () => {
  const s = game();
  s.entities.wizard.pos = { q: 3, r: 2, z: -20 };
  const [up] = rows(s, 'wizard');
  assert.equal(up.id, 'climb:stair'); assert.deepEqual(up.send.to, { q: 2, r: 2, z: 0 });
  assert.deepEqual(rows(s, 'cleric'), []);
  assert.deepEqual(rows(s, 'rogue'), []);
  assert.deepEqual(rows(s, 'cleric'), []);
});

test('a creature that cannot get across is shown the row greyed with a reason, and a fight asks for the turn', () => {
  const s = game({ fight: true });
  const [r] = rows(s);
  assert.equal(r.why, ''); assert.equal(r.keep, true);
  s.encounter.budget.move = 0;
  assert.match(rows(s)[0].why, /movement left/);
  const other = rows(s, 'rogue');
  assert.deepEqual(other, []);
  s.entities.rogue.pos = { q: -3, r: 2, z: 0 };
  assert.ok(rows(s, 'rogue')[0].why, 'not its turn: greyed with the engine\'s reason');
});

test('the row is among the Move rows, the Move group and the explore tiles; a map without a ladder has none', () => {
  const s = game();
  const f = s.entities.fighter;
  assert.ok(moveRows(s, f).some((r) => r.id === 'climb:ladder'));
  assert.ok(groupRows(s, f, 'explore').some((r) => r.id === 'climb:ladder' && r.grid));
  const t = game({ fight: true });
  assert.ok(groupRows(t, t.entities.fighter, 'move').some((r) => r.id === 'climb:ladder'));
  const plain = newGame(12);
  plain.entities.fighter.pos = { q: 0, r: 0, z: 0 };
  assert.deepEqual(climbRows(plain, plain.entities.fighter), []);
  assert.ok(!moveRows(plain, plain.entities.fighter).some((r) => r.id.startsWith('climb:')));
});

// #1705: the leader who climbed first stands on the landing. A ladder down to a cellar of three hexes: with the landing taken the row aims at the nearest hex around it; with none around it, it says why.
function cellar(tiles) {
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: 'stone' }]));
  const map = newMap({ id: 'well', name: 'Well', starts: [{ q: -1, r: 0 }],
    levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'cellar', name: 'Cellar', z: -30, tiles: Object.fromEntries(tiles.map((c) => [c, { t: 'stone' }])) }],
    objects: [{ id: 'ladder', def: 'ladder', level: 'ground', at: { q: 1, r: 1 }, state: 'there', to: { q: 3, r: 1, z: -30 } }] });
  const s = newGame(12);
  ok(apply(s, { type: 'loadMap', map }, DM));
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  for (const [id, q, r] of [['fighter', 1, 1], ['rogue', 3, 1], ['cleric', 5, -3], ['wizard', 4, 0]]) s.entities[id].pos = { q, r, z: id === 'rogue' ? -30 : 0 };
  return s;
}
test('the landing is taken: the row aims at a free hex beside it, and the engine takes that move', () => {
  const s = cellar(['3,1', '4,1', '3,2']);
  const [r] = rows(s);
  assert.equal(r.why, ''); assert.equal(r.label, 'Climb down Ladder');
  const to = r.send.to;
  assert.notDeepEqual([to.q, to.r], [3, 1]); assert.equal(to.z, -30);
  assert.equal(H.dist(to, { q: 3, r: 1 }), 1);
  ok(apply(s, r.send, DM));
  assert.deepEqual(s.entities.fighter.pos, to);
});

test('the landing is taken and nothing around it can be reached: the row is greyed and names who blocks it', () => {
  const s = cellar(['3,1']);
  const [r] = rows(s);
  assert.match(r.why, /^Rogue|is in the way/); assert.ok(r.why.includes(s.entities.rogue.name));
  s.entities.rogue.hidden = true;
  assert.equal(rows(s)[0].why, 'The way down is blocked.');
});

// #2214: a player whose hero stands on the well rungs, the floor below never shown: the ladder comes without `to`, only with which way it leads (view-map.js), and the row's move goes down.
// As in Cliff Keep there is a roof 40 ft over the hex and a cave far under the cellar in the same column.
function well() {
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 4).map((h) => [H.col(h), { t: 'stone' }]));
  const under = () => ({ '2,0': { t: 'stone' }, '3,0': { t: 'stone' } });
  const map = newMap({ id: 'well', name: 'Well', starts: [{ q: -1, r: 0 }],
    levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'roof', name: 'Roof', z: 40, tiles: under() }, { id: 'cellar', name: 'Cellar', z: -30, tiles: under() }, { id: 'cave', name: 'Cave', z: -140, tiles: under() }],
    objects: [{ id: 'rungs', def: 'ladder', name: 'Well rungs (30 ft down to C1)', level: 'ground', at: { q: 2, r: 0 }, state: 'there', to: { q: 2, r: 0, z: -30 } }],
    regions: [{ id: 'yard', name: 'Yard', level: 'ground', hexes: Object.keys(ground), revealed: true },
      ...['roof', 'cellar', 'cave'].map((id) => ({ id, name: id, level: id, hexes: Object.keys(under()), revealed: false }))] });
  const s = newGame(12);
  ok(apply(s, { type: 'loadMap', map }, DM));
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  for (const [id, q, r] of [['fighter', 2, 0], ['rogue', 0, 0], ['cleric', -2, 1], ['wizard', -2, 0]]) s.entities[id].pos = { q, r, z: 0 };
  Object.assign(s.entities.fighter, { owner: 'pat', ownerName: 'Pat' });
  return s;
}

test('a player on rungs to a floor never shown gets "Climb down", and its move goes down', () => {
  const s = well(), PAT = { role: 'player', userId: 'pat' };
  const v = playerView(s, PAT), o = v.map.objects.find((x) => x.id === 'rungs');
  assert.equal(o.to, undefined); assert.equal(o.leads, 'down');
  const [r] = climbRows(v, v.entities.fighter);
  assert.equal(r.label, 'Climb down Well rungs'); assert.equal(r.sub, 'Down'); assert.equal(r.why, '');
  assert.deepEqual(r.send, { type: 'move', actor: 'fighter', climb: 'rungs' });
  ok(apply(s, r.send, PAT));
  assert.deepEqual(s.entities.fighter.pos, { q: 2, r: 0, z: -30 });
  const after = playerView(s, PAT);
  assert.equal(after.map.objects.find((x) => x.id === 'rungs').leads, undefined, 'the floor is shown now: `to` is sent instead');
  assert.equal(climbRows(after, after.entities.fighter)[0].label, 'Climb up Well rungs');
});

test('beside those rungs, or in the air a flyer sees over them, the row is offered and its move still goes down them (#2217)', () => {
  const PAT = { role: 'player', userId: 'pat' };
  for (const [q, fly] of [[1, false], [2, true]]) {
    const s = well();
    s.entities.fighter.pos = { q, r: 0, z: 0 };
    if (fly) s.entities.fighter.speeds = { fly: 30 };
    const v = playerView(s, PAT), [r] = climbRows(v, v.entities.fighter);
    assert.equal(r.label, 'Climb down Well rungs');
    ok(apply(s, r.send, PAT));
    assert.deepEqual(s.entities.fighter.pos, { q: 2, r: 0, z: -30 });
  }
});

// #2214, #2217: floors at 0, 10 and 20 ft in one column, the hero on the middle one and the far one never shown. The move names the ladder, so "Climb up" goes up though a floor below is seen, and nearer.
test('"Climb up" goes up and "Climb down" down where the player sees a place in the column the other way', () => {
  const PAT = { role: 'player', userId: 'pat' }, one = () => ({ '2,0': { t: 'stone' } });
  const stack = (farZ, seenZ) => {
    const map = newMap({ id: 'stack', name: 'Stack', starts: [{ q: 1, r: 0 }],
      levels: [{ id: 'mid', name: 'Mid', z: 10, tiles: Object.fromEntries(['2,0', '1,0', '0,0', '0,1', '1,1', '-1,1'].map((k) => [k, { t: 'stone' }])) }, { id: 'seen', name: 'Seen', z: seenZ, tiles: one() }, { id: 'far', name: 'Far', z: farZ, tiles: one() }],
      objects: [{ id: 'blind', def: 'ladder', level: 'mid', at: { q: 2, r: 0 }, state: 'there', to: { q: 2, r: 0, z: farZ } },
        { id: 'known', def: 'ladder', level: 'mid', at: { q: 2, r: 0 }, state: 'there', to: { q: 2, r: 0, z: seenZ } }],
      regions: [{ id: 'mid', name: 'Mid', level: 'mid', hexes: ['2,0', '1,0', '0,0', '0,1', '1,1', '-1,1'], revealed: true }, { id: 'seen', name: 'Seen', level: 'seen', hexes: ['2,0'], revealed: true },
        { id: 'far', name: 'Far', level: 'far', hexes: ['2,0'], revealed: false }] });
    const s = newGame(12);
    ok(apply(s, { type: 'loadMap', map }, DM));
    apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
    for (const [id, x] of Object.entries(s.entities)) if (x.side !== 'party' || id !== 'fighter') delete s.entities[id];
    Object.assign(s.entities.fighter, { pos: { q: 2, r: 0, z: 10 }, owner: 'pat' });
    return { s, v: playerView(s, PAT) };
  };
  for (const [farZ, seenZ, way] of [[20, 0, 'up'], [0, 20, 'down']]) {
    const { s, v } = stack(farZ, seenZ);
    assert.equal(v.map.objects.find((o) => o.id === 'blind').leads, way);
    assert.ok([...moveOptions(v, v.entities.fighter).values()].some((n) => n.canStop && n.h.q === 2 && n.h.r === 0 && n.h.z === seenZ), 'the player sees that the hero could stop there');
    assert.deepEqual(climbRows(v, v.entities.fighter).map((r) => r.id), ['climb:blind', 'climb:known']);
    ok(apply(s, climbRows(v, v.entities.fighter)[0].send, PAT));
    assert.equal(s.entities.fighter.pos.z, farZ);
  }
});

test('a ladder that comes out in another column, its floor unseen, is sent only as leading down, and its row goes there (#2217)', () => {
  const s = well(), PAT = { role: 'player', userId: 'pat' };
  s.map.objects[0].to = { q: 3, r: 0, z: -30 };
  const v = playerView(s, PAT), o = v.map.objects.find((x) => x.id === 'rungs');
  assert.deepEqual([o.to, o.leads], [undefined, 'down']);
  ok(apply(s, climbRows(v, v.entities.fighter)[0].send, PAT));
  assert.deepEqual(s.entities.fighter.pos, { q: 3, r: 0, z: -30 });
});

test('a ladder remembered but out of view is sent with no way it leads, so that a change made unseen is not told', () => {
  const at = (q) => {
    const s = well(), PAT = { role: 'player', userId: 'pat' };
    ok(apply(s, { type: 'setting', key: 'sight', value: 'light' }, DM));
    const ground = s.map.levels.find((l) => l.id === 'ground');
    ground.light = 'dark';
    for (let x = -20; x <= 4; x++) ground.tiles[`${x},0`] = { t: 'stone' };
    for (const [id, x] of Object.entries(s.entities)) if (id !== 'fighter') delete s.entities[id];
    Object.assign(s.entities.fighter, { pos: { q, r: 0, z: 0 } });
    s.map.seen = { tiles: { ground: ['2,0'] }, objects: { rungs: 'there' } };
    return playerView(s, PAT).map.objects.find((x) => x.id === 'rungs');
  };
  assert.equal(at(2).leads, 'down', 'in view');
  const far = at(-20);
  assert.ok(far, 'the rungs are remembered');
  assert.deepEqual([far.to, far.leads], [undefined, undefined]);
});

// #2248: a map may hold two things for one stair, one drawn at each end, each coming out beside the other's foot. To the same place the same way is one row, with the name that says more.
test('#2248: two things for one stair are one row, named for the way taken; two that go to different places stay two', () => {
  const made = (far) => {
    const s = game();
    s.map.levels.find((l) => l.id === 'cellar').tiles['5,2'] = { t: 'stone' };
    s.map.objects = [
      { id: 'from-above', def: 'ladder', name: 'Stair down to the vault', level: 'ground', at: { q: 2, r: 2 }, state: 'there', to: { q: 3, r: 2, z: -20 } },
      { id: 'from-below', def: 'ladder', name: 'Stair up to the yard', level: 'cellar', at: { q: 3, r: far }, state: 'there', to: { q: 1, r: 2, z: 0 } }];
    return s;
  };
  const at = (s, pos) => { s.entities.fighter.pos = pos; return climbRows(s, s.entities.fighter); };
  // At the foot: one row, up, named for the way up, and the engine takes it.
  let s = made(3);
  const up = at(s, { q: 3, r: 2, z: -20 });
  assert.deepEqual(up.map((r) => [r.label, r.sub.split(' · ').slice(0, 2).join(' · ')]), [['Take the stair', 'Stair up to the yard · Up 20 ft']]);
  ok(apply(s, up[0].send, DM));
  assert.equal(s.entities.fighter.pos.z, 0);
  // At the head: one row, down.
  s = made(3);
  const down = at(s, { q: 2, r: 2, z: 0 });
  assert.equal(down.length, 1);
  assert.match(down[0].sub, /^Stair down to the vault · Down 20 ft/);
  // Coming out two hexes apart is another place: two rows.
  s = made(2);
  s.map.objects[1].at = { q: 5, r: 2 };
  s.map.objects[1].to = { q: 3, r: 2, z: 0 };
  assert.equal(at(s, { q: 2, r: 2, z: 0 }).length, 2);
});
