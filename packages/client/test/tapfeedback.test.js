// #1724: a tap on the map says what it did. The pick keeps the ground hex a tap came down on, a creature on a floor the cutaway lifts away is no pick, a drop by climbing or a step onto an open pit asks first,
// and the rewards line waits out a running fight. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder (the vendored Three.js comes too: render-three.js imports it).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'tapfeedback-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { aboveCeiling, withGround } = await import(pathToFileURL(join(tmp, 'render-three.js')));
const { tapAsk, waitShown } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
const { apply, moveOptions } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')));
const H = await import(pathToFileURL(join(tmp, 'shared/hex.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// ---------- the pick ----------
test('a hit on a creature carries the ground hex the same ray came down on', () => {
  const body = { id: 'jed', hex: { q: 1, r: 0, z: 0 }, along: ['jed'] };
  assert.deepEqual(withGround(body, { hex: { q: 2, r: 0, z: 0 }, id: null, along: [] }).ground, { q: 2, r: 0, z: 0 });
  assert.equal(withGround(body, { hex: { q: 2, r: 0, z: 0 } }).id, 'jed', 'the creature is still the hit');
});
test('a hit on the ground, or one with no ground under it, is as it was', () => {
  const floor = { hex: { q: 2, r: 0, z: 0 }, id: null, along: [] };
  assert.equal(withGround(floor, floor), floor);
  const body = { id: 'jed', hex: { q: 1, r: 0, z: 0 }, along: ['jed'] };
  assert.equal(withGround(body, null), body);
  assert.equal(withGround(null, floor), null);
});
test('the renderer marches a second time with no creature in the way, and the first march still tests the creatures first', () => {
  const r = src('render-three.js');
  assert.match(r, /withGround\(exact, exact\?\.id \? this\.#march\(px, py, false, true\) : null\)/);
  assert.match(r, /wide\?\.id \? withGround\(wide, this\.#march\(px, py, false, true\)\) : exact/);
  assert.match(r, /const acts = bare \? \[\] : \[\.\.\.this\.actors\]\.filter\(\(\[id, a\]\) => !this\.state\.entities\[id\]\?\.dead && !a\.above\)/);
});

// ---------- creatures above the cutaway ----------
const map = newMap({ id: 'keep', name: 'Keep', starts: [{ q: 0, r: 0 }], levels: [
  { id: 'ground', name: 'Ground', z: 0, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' }, '2,0': { t: 'stone' } } },
  { id: 'cellar', name: 'Cellar', z: -30, tiles: { '0,0': { t: 'stone' } } },
  { id: 'roof', name: 'Roof', z: 60, tiles: { '1,0': { t: 'stone' } } }] });
test('a creature on a floor above the ceiling is lifted away with it; one on or below it, or over no floor, is not', () => {
  const at = (q, r, z) => ({ pos: { q, r, z } });
  assert.equal(aboveCeiling(map, at(2, 0, 0), -30 + 9), true, 'the ground floor is lifted off a hero in the cellar');
  assert.equal(aboveCeiling(map, at(1, 0, 60), 0 + 9), true, 'so is the roof off a hero on the ground');
  assert.equal(aboveCeiling(map, at(0, 0, -30), -30 + 9), false, 'the hero on the cellar floor is drawn');
  assert.equal(aboveCeiling(map, at(2, 0, 0), 0 + 9), false);
  assert.equal(aboveCeiling(map, at(2, 0, 0), Infinity), false, 'nobody selected: nothing is lifted');
  assert.equal(aboveCeiling(map, at(5, 5, 20), -30 + 9), false, 'over no floor at all it is kept');
});
test('a flyer is judged by the floor under it, not by its height', () => {
  assert.equal(aboveCeiling(map, { pos: { q: 2, r: 0, z: 25 } }, 0 + 9), false, 'a flyer 25 ft over the ground floor is over a drawn floor');
  assert.equal(aboveCeiling(map, { pos: { q: 2, r: 0, z: 25 } }, -30 + 9), true);
});
test('the renderer leaves such a creature out of the drawing, the labels and the pick', () => {
  const r = src('render-three.js');
  assert.match(r, /a\.above = aboveCeiling\(state\.map, e, this\.ceiling, this\.steps\)/);
  assert.match(r, /if \(a\.above\) \{ a\.pup\?\.show\(false\); a\.piece\.show\(false\); a\.blob\.show\(false\);/);
  assert.match(r, /a\.at = p && !a\.above && !buried \? p : null;/);      // #2210: a label under a floor of another level is left out too
  assert.match(r, /a\.el\.style\.display = a\.at \? '' : 'none'/);
});

// ---------- a drop, an open pit ----------
// Open ground, a cellar 30 ft down under one edge hex (reached by climbing the face), a ladder and a stair to another cellar floor, an open pit and a covered one.
function game() {
  const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 4).map((h) => [H.col(h), { t: 'stone' }]));
  delete ground['0,3'];
  const m = newMap({ id: 'drop', name: 'Drop', starts: [{ q: 0, r: 0 }], levels: [
    { id: 'ground', name: 'Ground', z: 0, tiles: ground },
    { id: 'cellar', name: 'Cellar', z: -30, tiles: { '0,3': { t: 'stone' }, '0,4': { t: 'stone' }, '-2,4': { t: 'stone' } } }],
    objects: [
      // #2204: under the ground a face is rock unless something opened it; an open trapdoor at the head of this one.
      { id: 'hatch', def: 'trapdoor', level: 'ground', at: { q: 0, r: 2 }, state: 'open' },
      { id: 'pit', def: 'pit-trap', level: 'ground', at: { q: 2, r: -1 }, state: 'open' },
      { id: 'cover', def: 'pit-trap', level: 'ground', at: { q: -2, r: 1 }, state: 'hidden' },
      { id: 'ladder', def: 'ladder', name: 'Ladder down', level: 'ground', at: { q: -2, r: 3 }, state: 'there', to: { q: -2, r: 4, z: -30 } }] });
  const s = newGame(12);
  ok(apply(s, { type: 'loadMap', map: m }, DM));
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  for (const [id, q, r] of [['fighter', 0, 2], ['rogue', 3, -3], ['cleric', -3, 0], ['wizard', 2, 1]]) s.entities[id].pos = { q, r, z: 0 };
  return s;
}
const ways = (s, e) => () => moveOptions(s, e);

test('a tap that climbs down a face with no ladder says who goes, where and how far, and asks for another tap', () => {
  const s = game(), e = s.entities.fighter, name = e.name;
  assert.ok(moveOptions(s, e).has('0,3,-30'), 'the way down is one the engine offers');
  assert.equal(tapAsk(s, e, { q: 0, r: 3, z: -30 }, ways(s, e)), `This takes ${name} down to the cellar (30 ft). Tap again`);
});
test('a tap that goes down by a ladder, or goes level, or goes up, asks nothing', () => {
  const s = game(), e = s.entities.cleric;
  assert.ok(moveOptions(s, e).has('-2,4,-30'), 'the ladder takes it down');
  assert.equal(tapAsk(s, e, { q: -2, r: 4, z: -30 }, ways(s, e)), null);
  assert.equal(tapAsk(s, e, { q: -3, r: 1, z: 0 }, ways(s, e)), null);
  const low = { ...e, pos: { q: 0, r: 3, z: -30 } };
  assert.equal(tapAsk(s, low, { q: 0, r: 2, z: 0 }, ways(s, e)), null, 'a climb up is no drop');
});
test('the engine is asked only for a tap on a lower floor, and a place it does not offer asks nothing', () => {
  const s = game(), e = s.entities.fighter;
  let asked = 0;
  assert.equal(tapAsk(s, e, { q: 1, r: 1, z: 0 }, () => { asked++; return new Map(); }), null);
  assert.equal(asked, 0);
  assert.equal(tapAsk(s, e, { q: 0, r: 4, z: -30 }, () => { asked++; return new Map(); }), null);
  assert.equal(asked, 1);
  assert.equal(tapAsk(s, e, { q: 0, r: 4, z: -30 }, () => { throw new Error('refused'); }), null);
});
test('a step onto a pit that is open says so, with its depth from the object, and asks for another tap', () => {
  const s = game(), e = s.entities.wizard;
  assert.equal(tapAsk(s, e, { q: 2, r: -1, z: 0 }, ways(s, e)), 'Open pit, 10 ft. Tap again');
});
test('what it says is what the step does: the step onto the open pit is a fall', () => {
  const s = game(), e = s.entities.wizard, r = ok(apply(s, { type: 'move', actor: e.id, to: { q: 2, r: -1, z: 0 } }, DM));
  assert.ok(r.events.some((ev) => ev.type === 'fell'), JSON.stringify(r.events.map((ev) => ev.type)));
});
test('a pit still covered, a hex with no pit, and a pit in another column say nothing', () => {
  const s = game(), e = s.entities.cleric;
  assert.equal(tapAsk(s, e, { q: -2, r: 1, z: 0 }, ways(s, e)), null, 'a covered pit is not known, and has a save besides');
  s.map.objects.find((o) => o.id === 'cover').state = 'found';
  assert.equal(tapAsk(s, e, { q: -2, r: 1, z: 0 }, ways(s, e)), null, 'a spotted one has a save to make, and is not named here');
  assert.equal(tapAsk(s, e, { q: 1, r: -1, z: 0 }, ways(s, e)), null);
});
test('a bare call, no creature or no hex is safe', () => {
  const s = game();
  assert.equal(tapAsk(null, s.entities.fighter, { q: 0, r: 0 }, ways(s, s.entities.fighter)), null);
  assert.equal(tapAsk(s, null, { q: 0, r: 0 }, () => new Map()), null);
  assert.equal(tapAsk(s, s.entities.fighter, null, () => new Map()), null);
});

// ---------- the app: a stray tap moves, a tap that only selects says so, the second tap sends ----------
test('the app moves the selected hero to the ground hex of a tap on another hex beside a party token, and says when a tap only selects', () => {
  const a = src('app.js');
  // #1820: the floor is the tap's only where the hex is empty and in reach (tilepick.js `floorOfFriend`, asked through `floorProbe`); the footprint test it replaces now lives in the probe's `own`.
  assert.match(a, /const stray = tapped && tapped\.side === 'party' && mode\.kind === 'move' && e && mine\(e\) && hit\.ground && !tapped\.melded && !aloft\(S, tapped\) \? floorOfFriend\(hit\.ground, floorProbe\(e, tapped\)\) : null;/);       // a melded or flying creature is tapped on its own marker: it selects
  assert.match(a, /own: \(h\) => within\(tapped, h\)/);
  assert.match(a, /if \(tapped && !stray\) \{/);
  assert.match(a, /const to = stray \?\? hex;/);
  assert.match(a, /act\(\{ type: 'move', actor: e\.id, to \}\)/);
  assert.match(a, /Selected \$\{name\(tapped\.id\)\}\./);
});
test('the app asks first for a drop or an open pit, and sends on a second tap on the same hex; the DM is told who moves', () => {
  const a = src('app.js');
  assert.match(a, /const ask = aloft\(S, e\) \? null : tapAsk\(S, e, to, \(\) => moveOptions\(previewState\(S, e\), e\)\)/);
  assert.match(a, /asked\.id === e\.id && asked\.k === cellKey\(to\) && Date\.now\(\) - asked\.at < MOVE_ASK_MS/);
  assert.match(a, /isDM\(\) && !T\.solo && e\.side === 'party'\) toast\(`Moving \$\{name\(e\.id\)\}\.`, true\)/);
});

// ---------- the rewards line ----------
const pending = (extra = {}) => ({ conclusion: { pending: true, fight: 1 }, entities: {}, ...extra });
test('a player waits under the rewards line only while no fight runs', () => {
  assert.equal(waitShown(pending(), false), true);
  assert.equal(waitShown(pending({ encounter: { id: 2 } }), false), false, 'a new fight is on: the turn line is the news');
});
test('the DM never has the line, and a settled conclusion has none', () => {
  assert.equal(waitShown(pending(), true), false);
  assert.equal(waitShown(pending({ conclusion: { pending: true, empty: true } }), false), false, 'nothing to give yet: no line (#2443)');
  assert.equal(waitShown({ conclusion: { pending: false }, entities: {} }, false), false);
  assert.equal(waitShown({ entities: {} }, false), false);
  assert.equal(waitShown(null, false), false);
});
