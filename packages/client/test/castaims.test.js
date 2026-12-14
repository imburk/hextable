// A harmful area that would catch a friend says what to do (issue #1771, playtest PT3): castaims.js is the pure part; app.js asks the engine who each spot catches.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as aimrange.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'castaims-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { warnsFriends, friendsIn, candidates, safeAim, whereWords, friendWords, windOf } = await imp('castaims.js');
const { newGame } = await imp('shared/scenario.js');
const { gridOf } = await imp('shared/grid.js');
const { aimArea, hostile } = await imp('shared/engine.js');
const { SPELLS } = await imp('shared/content/index.js');
const src = readFileSync(join(here, '../app.js'), 'utf8');

// A caster with a friend beside them and a foe behind it: far enough off the line that some spot near the foe spares the friend (`inLine`: straight behind it, where none does). Everyone else is far away.
function scene(inLine = false) {
  const s = newGame(1), G = gridOf(s.map), b = { q: -8, r: 3 }, put = (id, q, r) => { s.entities[id].pos = { q, r, z: 0 }; };
  put('wizard', b.q, b.r); put('m1', b.q + (inLine ? 5 : 4), b.r + (inLine ? 0 : -1)); put('fighter', b.q + (inLine ? 2 : 1), b.r);
  for (const id of ['rogue', 'cleric', 'm2', 'm3', 'm4', 'm5', 'm6']) put(id, b.q + 20, b.r + 20);
  return { s, G, b, e: s.entities.wizard };
}
const sp = SPELLS['cone-of-cold'];
const catchAt = (s, e) => (h) => { try { return aimArea(s, e, sp.name, sp.area, sp.range, h).targets; } catch { return []; } };

test('only a spell that harms, as a plain shape, warns about friends', () => {
  assert.ok(warnsFriends(sp));
  assert.ok(!warnsFriends({ harmful: false, area: { shape: 'cone' } }));
  assert.ok(!warnsFriends({ harmful: true, area: { shape: 'sphere', choose: true } }));
  assert.ok(!warnsFriends({ harmful: true, area: { shape: 'emanation' } }));
  assert.ok(!warnsFriends({ harmful: true, area: { shape: 'cube', count: 2 } }));
  assert.ok(!warnsFriends(undefined));
});

test('the cone toward the foe through a friend catches the friend; a spot that spares them is found, and it catches the foe', () => {
  const { s, G, b, e } = scene(), at = catchAt(s, e);
  const through = at({ q: b.q + 4, r: b.r - 1 });
  assert.ok(through.some((x) => x.id === 'fighter') && through.some((x) => x.id === 'm1'), 'aimed at the foe, the cone catches the friend too');
  assert.ok(friendsIn(through, e, hostile).length > 0);
  const spots = candidates(G, e, [s.entities.m1], (h) => true);
  assert.ok(spots.length > 1 && spots.every((h) => !(h.q === e.pos.q && h.r === e.pos.r)));
  const alt = safeAim(spots, at, hostile, e, G, { q: b.q + 4, r: b.r - 1 });
  assert.ok(alt, 'a safe spot exists');
  assert.ok(alt.foes.some((x) => x.id === 'm1') && alt.foes.every((x) => hostile(x, e)));
  assert.deepEqual(friendsIn(at(alt.hex), e, hostile), []);
});

test('no spot sparing every friend and catching a foe gives null', () => {
  const { s, G, e } = scene(true), at = catchAt(s, e);
  assert.equal(safeAim(candidates(G, e, [s.entities.m1], () => true), () => [s.entities.fighter, s.entities.m1], hostile, e, G), null);
  assert.equal(safeAim(candidates(G, e, [s.entities.m1], () => true), at, hostile, e, G), null, 'with the foe straight behind the friend, no spot near it spares the friend');
  assert.equal(safeAim([], () => [], hostile, e, G), null);
});

test('a spot that the caller refuses is never tried, and only the nearest foes are looked at', () => {
  const { s, G, e } = scene();
  assert.deepEqual(candidates(G, e, [s.entities.m1], () => false), []);
  const foes = ['m2', 'm3', 'm4'].map((id, i) => { s.entities[id].pos = { q: e.pos.q + 3 + i * 4, r: e.pos.r, z: 0 }; return s.entities[id]; });
  const one = candidates(G, e, foes, () => true, 1), all = candidates(G, e, foes, () => true, 3);
  assert.ok(one.length <= 19 && all.length > one.length);
});

test('the words say who is a friend, what to do, and where to aim instead', () => {
  const { s, G, b, e } = scene();
  assert.equal(windOf(1, 0), 'east'); assert.equal(windOf(0, -1), 'north'); assert.equal(windOf(0, 0), '');
  assert.match(whereWords(G, e, { q: b.q + 2, r: b.r }), /^east, 10 ft$/);
  const w = friendWords('Cone of Cold', { friends: ['Fighter'], fromSelf: true, alt: { where: 'north-east, 15 ft', foes: ['Orc', 'Imp'] } });
  assert.match(w, /Fighter is a friend/); assert.match(w, /Tap another hex/); assert.match(w, /move to change where it starts/);
  assert.match(w, /north-east, 15 ft \(outlined\) would catch Orc and Imp and no friend/);
  assert.match(friendWords('Fireball', { friends: ['A', 'B'], fromSelf: false, alt: null }), /A and B are friends\. Tap another hex .*, or move: no hex in reach catches a foe and spares them/);
});

test('a long list of friends is cut to three names and a count', () => {
  assert.match(friendWords('Cone of Cold', { friends: ['A', 'B', 'C', 'D', 'E', 'F'], fromSelf: true, alt: null }), /^A, B, C and 3 more are friends\./);
});

test('app.js shows the words for a plain aimed area, after the reach check', () => {
  assert.match(src, /from '\.\/castaims\.js'/);
  assert.match(src, /else if \(warnsFriends\(sp\) && aimed && !!mode\.aim/);
});
