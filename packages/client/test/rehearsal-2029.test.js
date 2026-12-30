// #2084 (Part A of #2029): the table-screen stops of Isaac's 20 Dec Cliff Keep rehearsal, the pure parts of each fix. Numbers are the items of #2029.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'rehearsal-2029-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { weaponLabel, attackRows, partyVerb, exploreVerbs } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { nextTake } = await import(pathToFileURL(join(tmp, 'nexttarget.js')));
const { hitOptions } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
const { floatDelay, FLOAT_GAP } = await import(pathToFileURL(join(tmp, 'labels.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' };

// (5) Two buttons named Javelin.
test('(5) a thrown form is named "(throw)" and the plain form beside it "(melee)"; a weapon with one form keeps its name', () => {
  const names = ['Javelin', 'Javelin (thrown)', 'Longsword', 'Dart'];
  assert.equal(weaponLabel('Javelin (thrown)', names), 'Javelin (throw)');
  assert.equal(weaponLabel('Javelin', names), 'Javelin (melee)');
  assert.equal(weaponLabel('Longsword', names), 'Longsword');
  assert.equal(weaponLabel('Dart', names), 'Dart');
  assert.equal(weaponLabel('Javelin +1', ['Javelin +1', 'Javelin +1 (thrown)']), 'Javelin +1 (melee)');
});
test('(5) the Attack rows of a hero with a Javelin say throw and melee, and each still arms its own record', () => {
  const s = newGame(7);
  assert.ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM).ok);
  const e = Object.values(s.entities).find((x) => x.side === 'party' && x.attacks?.length);
  e.attacks = [{ id: 'javelin', name: 'Javelin', type: 'melee', bonus: 5, damage: '1d6+3', dtype: 'piercing', reach: 5, weapon: 'javelin' },
    { id: 'javelin-thrown', name: 'Javelin (thrown)', type: 'ranged', bonus: 5, damage: '1d6+3', dtype: 'piercing', range: [30, 120], weapon: 'javelin' }];
  const rows = attackRows(s, e).filter((r) => r.id.startsWith('atk:'));
  assert.deepEqual(rows.map((r) => [r.id, r.label]), [['atk:javelin', 'Javelin (melee)'], ['atk:javelin-thrown', 'Javelin (throw)']]);
  assert.deepEqual(rows.map((r) => r.arm.id), ['javelin', 'javelin-thrown']);
});

// (13) Lead and Follow beside Search and Hide at the same size.
test('(13) Follow and Lead are the party pair of the Explore verbs, drawn quieter than the finders, and the verbs keep their order', () => {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.side === 'party');
  const verbs = exploreVerbs(s, e).map((r) => r.id);
  assert.deepEqual(verbs, ['search', 'hide', 'follow', 'lead']);
  assert.deepEqual(verbs.map(partyVerb), [false, false, true, true]);
  assert.equal(partyVerb('stopFollow'), true);
  const css = readFileSync(join(here, '../actionpanel.css'), 'utf8');
  const party = /\.ap-row\.ap-verb\.ap-party \{[^}]*min-height: (\d+)px/.exec(css), tile = /\.ap-row\.ap-verb \{[^}]*min-height: (\d+)px/.exec(css);
  assert.ok(party && tile && Number(party[1]) >= 44 && Number(party[1]) < Number(tile[1]), 'the pair is a thumb high, lower than the finders');
  assert.match(readFileSync(join(here, '../actionpanel.js'), 'utf8'), /ap-verb\$\{partyVerb\(r\.id\) \? ' ap-party' : ''\}/);
});

// (10) Next target moves the camera but selects no one.
test('(10) Next target chooses the creature it brings where the aim is a spell at one creature, and only brings it elsewhere', () => {
  assert.equal(nextTake({ kind: 'spell', most: 1, picked: [] }, 'g1'), 'take');
  assert.equal(nextTake({ kind: 'spell', most: 1, picked: ['g2'] }, 'g1'), 'take', 'one target: Next swaps it');
  assert.equal(nextTake({ kind: 'spell', most: 1, picked: ['g1'] }, 'g1'), null, 'never a second tap on the chosen one (that would cast)');
  assert.equal(nextTake({ kind: 'spell', most: 3, picked: [] }, 'g1'), null, 'several: the player counts the choices');
  assert.equal(nextTake({ kind: 'spell', most: undefined }, 'g1'), null, 'an area: nothing to choose');
  assert.equal(nextTake({ kind: 'attack' }, 'g1'), null, 'an attack is sent by a tap: only brought');
  assert.equal(nextTake(null, 'g1'), null);
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /nextTake\(\{ kind: mode\.kind, most: waitFor\?\.most, picked: mode\.picked \}, id\) === 'take'\) R\.onTap\(/);
});

// (4) Two things called Divine Smite.
test('(4) a smite offered with a slot and as a free cast is named by its cost, each with the line that says the difference', () => {
  const q = [{ reaction: 'divine-smite', name: 'Divine Smite', kind: 'spell', slots: [1, 2] },
    { reaction: 'divine-smite@paladins-smite', name: "Divine Smite (Paladin's Smite, no slot)", kind: 'spell', free: true }];
  const out = hitOptions(q);
  assert.deepEqual(out.map((o) => o.name), ['Divine Smite with a spell slot', "Divine Smite, free (Paladin's Smite)"]);
  assert.deepEqual(out.map((o) => o.reaction), ['divine-smite', 'divine-smite@paladins-smite'], 'what each sends is unchanged');
  assert.match(out[0].diff, /spell slot.*free use of Paladin's Smite/);
  assert.match(out[1].diff, /No spell slot: spends a use of Paladin's Smite/);
  assert.notEqual(out[0].name, out[1].name);
  const alone = hitOptions([{ reaction: 'divine-smite', name: 'Divine Smite', kind: 'spell', slots: [1] }, { reaction: 'gwm', name: 'Great Weapon Master', kind: 'feature' }]);
  assert.deepEqual(alone.map((o) => [o.name, o.diff]), [['Divine Smite', undefined], ['Great Weapon Master', undefined]]);
  assert.match(readFileSync(join(here, '../reactionprompt.js'), 'utf8'), /q\.trigger === 'ownHit' \? hitOptions\(q\.options\) : q\.options/);
});
test('(4) numbers over one creature wait for the one before; another creature\'s do not', () => {
  const free = new Map();
  assert.equal(floatDelay(free, 'sk4', 10), 0);
  assert.equal(floatDelay(free, 'sk4', 10), FLOAT_GAP, 'the smite\'s number after the weapon\'s');
  assert.ok(Math.abs(floatDelay(free, 'sk4', 10.1) - (2 * FLOAT_GAP - 0.1)) < 1e-9);
  assert.equal(floatDelay(free, 'sk5', 10.1), 0);
  assert.ok(Math.abs(floatDelay(free, 'sk5', 20, 0.28) - 0.28) < 1e-9, 'a stagger already given is kept');
  assert.match(readFileSync(join(here, '../app.js'), 'utf8'), /R\.floater\(f\[0\], f\[1\], f\[2\], floatDelay\(floatFree, f\[0\]/);
});

// (14) One replay card mixed two results.
test('(14) after a smite cast on the hit, the weapon\'s damage is titled by the attack and the smite\'s own by the smite', async () => {
  const { nextSource, titleOf } = await import(pathToFileURL(join(tmp, 'dice.js')));
  const { hitRollSource } = await import(pathToFileURL(join(tmp, 'timeline.js')));
  const { SPELLS } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
  const state = { entities: { kg: { id: 'kg', name: "Ka'Grul", side: 'party' }, ar: { id: 'ar', name: 'Animated Armor 2', side: 'foe' } } };
  const evs = [{ type: 'attack', actor: 'kg', target: 'ar', hit: true, name: 'Warhammer' }, { type: 'cast', actor: 'kg', spell: 'divine-smite', name: 'Divine Smite', targets: ['ar'], hit: true },
    { type: 'damage', target: 'ar', dtype: 'bludgeoning', amount: 8 }, { type: 'damage', target: 'ar', dtype: 'radiant', amount: 9 }];
  let src = null, hit = null; const titles = [];
  for (const ev of evs) {       // as app.js `throwsOf` keeps them
    const was = src; src = nextSource(src, ev);
    if (ev.type === 'attack' || (ev.type === 'cast' && !ev.hit) || ev.type === 'act') hit = null;
    if (ev.type === 'cast' && ev.hit && was?.kind === 'attack') hit = { atk: was, types: (SPELLS[ev.spell]?.def?.effects ?? []).map((x) => x?.type).filter(Boolean) };
    if (ev.type === 'damage') titles.push(titleOf(ev, state, hitRollSource(was, hit, ev), true));
  }
  assert.deepEqual(titles, ["Ka'Grul: Warhammer damage", "Ka'Grul: Divine Smite damage"]);
  assert.equal(hitRollSource({ kind: 'cast', name: 'Fireball' }, null, evs[2]).name, 'Fireball', 'no smite: as before');
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /label: titleOf\(ev, state, hitRollSource\(was, hitCast, ev\), isDM\(\)\)/);
  assert.match(app, /if \(ev\.type === 'cast' && ev\.hit && was\?\.kind === 'attack'\) hitCast = /);
});

// (11) A help tip covers the foe to tap.
test('(11) the first-time words about the die are a line of the hint bar, not a toast over the map', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8'), css = readFileSync(join(here, '../style.css'), 'utf8');
  assert.doesNotMatch(app, /toast\(DIE_HELP/);
  assert.match(app, /aimHelp\(\)\.hidden = !dieHelpNow;/);
  assert.match(app, /if \(!waitFor \|\| waitFor\.n\) dieHelpNow = false;/, 'kept until a target is chosen or that first aim ends');
  assert.match(app, /if \(mode\.pinned\) dieHelpNow = false;/, 'an area laid by a tap is a target chosen: the bar is not made taller under it');
  assert.match(app, /id: 'aim-help', textContent: DIE_HELP/);
  assert.match(app, /\$\('aim-note'\)\.after\(el\)/, 'inside the hint bar, beside the aim note');
  assert.match(css, /#aim-help \{ flex: 1 0 100%;[^}]*\} #aim-help\[hidden\] \{ display: none; \}/);
});

// (16) A handout reaches a player as a black page with one small line.
test('(16) a handout of words is a light page at a reading size; a picture still coming says so', () => {
  const css = readFileSync(join(here, '../handouts.css'), 'utf8');
  const page = /#viewer-stage:empty \+ #viewer-text \{[^}]*\}/g, all = css.match(page).join(' ');
  assert.match(all, /background: #f3ead6/);
  assert.match(all, /color: #1f1a12/);
  assert.match(all, /font-size: clamp\(18px/);
  assert.match(all, /padding: 24px max\(28px, var\(--psafe-r\)\) max\(24px, var\(--psafe-b\)\) max\(28px, var\(--psafe-l\)\)/, 'the page keeps the room of a TV margin');
  assert.match(css, /#viewer-stage\.ho-wait::before \{ content: "Loading the picture/);
  assert.match(readFileSync(join(here, '../handouts.js'), 'utf8'), /stage\.classList\.add\('ho-wait'\)/);
});

// (1) An attack across a wall, door or window is not explained.
test('(1) the cover words say what stands between: a window, a low wall, a closed door', async () => {
  const { inTheWay, coverWhy } = await import(pathToFileURL(join(tmp, 'aimrange.js')));
  const { gridOf } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));
  const s = newGame(7), G = gridOf(s.map), lv = s.map.levels[0].id;
  const a = { pos: { q: 0, r: 0, z: s.map.levels[0].z } }, b = { pos: { q: 2, r: 0, z: s.map.levels[0].z } };
  const p = G.center(a.pos), q = G.center(b.pos), m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], d = [q[0] - p[0], q[1] - p[1]], n = Math.hypot(...d), u = [-d[1] / n * 3, d[0] / n * 3];
  const across = (kind) => ({ level: lv, a: [m[0] + u[0], m[1] + u[1]], b: [m[0] - u[0], m[1] - u[1]], kind });
  assert.deepEqual(inTheWay(s, a, b), [], 'nothing between');
  s.map.walls = [...(s.map.walls ?? []), across('window')];
  assert.deepEqual(inTheWay(s, a, b), ['a window']);
  assert.equal(coverWhy('three-quarters cover', inTheWay(s, a, b)), 'three-quarters cover (a window)');
  s.map.walls.push(across('rail'));
  assert.equal(coverWhy('half cover', inTheWay(s, a, b)), 'half cover (a window and a low wall)');
  assert.equal(coverWhy('half cover', []), 'half cover', 'cover from a creature in the way: as before');
  const away = { pos: { q: 0, r: 3, z: s.map.levels[0].z } };
  assert.deepEqual(inTheWay(s, a, away), [], 'a wall off the line is not named');
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /cv \? coverWhy\(cv, inTheWay\(S, e, t\)\) : ''/);
});

// (3) Placing across levels is blind.
test('(3) placing names the floor a tap lands on, and the arrows step the cut to the next floor', async () => {
  const { placeFloor, placeFloorWords, floorName } = await import(pathToFileURL(join(tmp, 'placeaim.js')));
  const levels = [{ id: 'ground', name: 'Yard', z: 0 }, { id: 'cellar', name: 'Cellars', z: -30 }, { id: 'tower', name: 'Tower', z: 20 }];
  const f = placeFloor(levels, -30 + 9);       // Zaarth in the cellars: the drawing cut over him
  assert.equal(f.level.z, -30); assert.equal(f.up.z, 0); assert.equal(f.down, null);
  assert.equal(placeFloorWords('Zaarth', f), 'Tap a hex to place Zaarth on Cellars (-30 ft). \u25B2 \u25BC change the floor');
  const up = placeFloor(levels, f.up.z + 9);
  assert.deepEqual([up.level.z, up.up.z, up.down.z], [0, 20, -30]);
  assert.equal(floorName(up.level), 'Yard');
  assert.equal(placeFloorWords('Zaarth', up), 'Tap a hex to place Zaarth on Yard (where it has no ground: the floor under it). \u25B2 \u25BC change the floor');
  assert.equal(floorName(placeFloor(levels, Infinity).level), 'Tower (+20 ft)');
  const one = placeFloor([{ id: 'ground', name: 'Ground', z: 0 }], 9);
  assert.equal(placeFloorWords('Brenna', one), 'Tap a hex to place Brenna on Ground', 'one floor: no arrows offered');
  assert.equal(placeFloor([], 9), null);
  assert.equal(floorName({ name: 'Cellars (-30 ft)', z: -30 }), 'Cellars (-30 ft)', 'a name with its height is not given it twice');
});
test('(3) placing cuts the drawing at the floor the banner names, inside a building or not (#2198)', async () => {
  const { placeFloor, placeCut } = await import(pathToFileURL(join(tmp, 'placeaim.js')));
  const levels = [{ id: 'yard', name: 'Yard', z: 0 }, { id: 'room', name: 'Reading room', z: 20 }, { id: 'roof', name: 'Roof', z: 60 }];
  assert.equal(placeCut(placeFloor(levels, 29)), 29, '9 ft over the floor');
  assert.equal(placeCut(placeFloor([...levels, { id: 'dais', name: 'Dais', z: 5 }], 9)), 4, 'a floor 5 ft up is not drawn over the one named');
  assert.equal(placeCut(placeFloor(levels, 75)), 69, 'and from a height between floors, over the floor named, not over the creature');
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /cut \? placeCut\(pf\) : /);
  assert.match(app, /R\.setCeiling\(top, cut, [^\n]*stepsFor\(S\.map, S\.entities\[selId\]\?\.pos, top\)\);/);
});
test('(3) two levels at one height are one floor: the arrows step past it both ways, and it is named by both', async () => {
  const { placeFloor } = await import(pathToFileURL(join(tmp, 'placeaim.js')));
  const keep = [{ id: 'yard', name: 'Yard', z: 0 }, { id: 'wall', name: 'Wall walk', z: 20 }, { id: 'hall', name: 'Great hall', z: 20 }, { id: 'tower', name: 'Tower', z: 40 }, { id: 'top', name: 'Tower top', z: 60 }];
  const seen = []; let f = placeFloor(keep, 60 + 9);
  while (f) { seen.push(f.level.z); f = f.down ? placeFloor(keep, f.down.z + 9) : null; }
  assert.deepEqual(seen, [60, 40, 20, 0], 'down from the top reaches the yard');
  const mid = placeFloor(keep, 20 + 9);
  assert.equal(mid.level.name, 'Wall walk / Great hall');
  assert.deepEqual([mid.up.z, mid.down.z], [40, 0]);
  const app = readFileSync(join(here, '../app.js'), 'utf8'), css = readFileSync(join(here, '../style.css'), 'utf8');
  assert.match(app, /if \(mode\.kind === 'place'\) hint = gridWords\(placeFloorWords\(name\(selId\), placeFloorNow\(\)\)/);
  assert.match(app, /else if \(e && mode\.kind === 'place'\) placeStep\(1\)/);
  assert.match(css, /#hint-ft \{ max-width: 9em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
});
