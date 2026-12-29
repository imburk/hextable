// Looking down on the map (#2179): what two fingers do (a tilt, or a pinch and a turn, never both) and the From above button's two taps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { twoFingers, aboveTap, isAbove, ABOVE, USUAL, TILT_RATE, wellInside, turnFoes, clearOfButtons } from '../fromabove.js';
import { apply, hostile } from '../../rules/src/engine.js';
import { newGame } from '../../rules/src/scenario.js';
import { gridOf } from '../../rules/src/grid.js';
import { view } from '../../rules/src/view.js';

// Both fingers go from where they are to `to` in `steps` moves, one finger's move and then the other's, as a browser sends them.
// What the view was told, added up: the tilt, the factor of the camera's distance, the yaw.
function swipe(from, to, steps = 12, order = [0, 1]) {
  const g = twoFingers(from[0], from[1]), sum = { tilt: 0, zoom: 1, turn: 0 };
  const take = (d) => { if (!d) return; if ('tilt' in d) sum.tilt += d.tilt; else { sum.zoom *= d.zoom; sum.turn += d.turn; } };
  for (let s = 1; s <= steps; s++) for (const i of order) take(g.move(i, [0, 1].map((k) => from[i][k] + ((to[i][k] - from[i][k]) * s) / steps)));
  return { ...sum, kind: g.kind };
}
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why ?? ''} ${a} is not ${b}`);
const SIDE = [[140, 400], [250, 400]];

test('two fingers going down or up together tilt by the way they have come, and neither zoom nor turn', () => {
  for (const dy of [120, -120]) for (const steps of [1, 3, 30]) {
    const r = swipe(SIDE, SIDE.map(([x, y]) => [x + 4, y + dy]), steps);
    assert.equal(r.kind, 'tilt'); near(r.tilt, dy * TILT_RATE); near(r.zoom, 1); near(r.turn, 0);
  }
});

test('a tilt with the fingers one over the other, or one a little faster than the other, is still a tilt', () => {
  assert.equal(swipe([[180, 300], [190, 420]], [[182, 400], [192, 520]]).kind, 'tilt');
  const r = swipe(SIDE, [[140, 500], [250, 470]]);
  assert.equal(r.kind, 'tilt'); near(r.tilt, 85 * TILT_RATE);
});

test('a spread or a squeeze zooms by the whole of it and never tilts, along any line', () => {
  for (const [from, to] of [
    [SIDE, [[60, 400], [330, 400]]],                              // sideways
    [[[195, 380], [195, 420]], [[195, 260], [195, 540]]],         // up and down
    [[[175, 380], [215, 420]], [[115, 320], [275, 480]]],         // on a slant
    [SIDE, [[180, 400], [210, 400]]],                             // a squeeze
  ]) {
    const r = swipe(from, to), d = (p) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
    assert.equal(r.kind, 'turn'); near(r.tilt, 0); near(r.zoom, d(from) / d(to));
  }
});

test('two fingers turning about their middle turn the view and never tilt', () => {
  const about = (ang) => [[195 - 55 * Math.cos(ang), 400 - 55 * Math.sin(ang)], [195 + 55 * Math.cos(ang), 400 + 55 * Math.sin(ang)]];
  for (const from of [0, Math.PI / 2]) {       // side by side, and one over the other
    const g = twoFingers(...about(from)); let turn = 0, zoom = 1;
    for (let s = 1; s <= 12; s++) for (const i of [0, 1]) { const d = g.move(i, about(from + s * 0.07)[i]); if (d) { turn += d.turn; zoom *= d.zoom; } }
    assert.equal(g.kind, 'turn'); near(turn, 0.84); near(zoom, 1);
  }
});

test('one finger resting while the other moves is a pinch or a turn, even straight up or down', () => {
  for (const to of [[250, 560], [250, 240], [330, 400]]) assert.equal(swipe(SIDE, [SIDE[0], to], 12, [1]).kind, 'turn');
  // Both fingers heavy: the thumb drifts down a little while the other pulls far down. A pinch, not a tilt.
  assert.equal(swipe([[190, 300], [190, 380]], [[190, 314], [190, 460]]).kind, 'turn');
});

test('a fast swipe whose first finger is heard from a long way before the second is still a tilt', () => {
  const g = twoFingers(...SIDE);
  assert.equal(g.move(0, [140, 450]), null);
  near(g.move(1, [250, 450]).tilt, 50 * TILT_RATE);
});

test('a thumb that trembles while the other finger pulls is a pinch or a turn', () => {
  const g = twoFingers(...SIDE);
  for (let s = 1; s <= 10; s++) { g.move(0, [140 + (s % 2) * 3, 400]); g.move(1, [250, 400 + s * 12]); }
  assert.equal(g.kind, 'turn');
});

test('a finger that only trembles does nothing at all', () => {
  const r = swipe(SIDE, [[143, 406], [247, 395]]);
  assert.equal(r.kind, null); near(r.zoom, 1); near(r.tilt, 0); near(r.turn, 0);
});

test('From above: up, then back to the tilt before; from a view tilted to the top by hand, back to the usual one', () => {
  const up = aboveTap(0.47);
  assert.deepEqual(up, { to: ABOVE, back: 0.47, up: true });
  assert.deepEqual(aboveTap(ABOVE, up.back), { to: 0.47, back: null, up: false });
  assert.deepEqual(aboveTap(ABOVE, null), { to: USUAL, back: null, up: false });
  // Tilted down by hand since: the next tap goes up again and keeps that tilt.
  assert.deepEqual(aboveTap(0.8, 0.47), { to: ABOVE, back: 0.8, up: true });
  assert.ok(isAbove(1.45) && !isAbove(1.3));
});

// ---------- #2306: what a phone's camera does by itself ----------
test('well inside is clear of every edge of the clear map, the holes kept', () => {
  const rect = { left: 0, right: 200, top: 100, bottom: 300, holes: [1] };
  assert.deepEqual(wellInside(rect), { left: 30, right: 170, top: 130, bottom: 270, holes: [1] });
});

test('a creature the player is not sent never moves the turn look: a hidden foe leaves what it takes in as it was', () => {
  const DM = { role: 'dm', userId: 'dm' }, player = { role: 'player', userId: 'p1' };
  const looked = (hidden) => {
    const s = newGame({});
    const ok = (a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); };
    s.entities.fighter.owner = 'p1';
    const at = s.entities.fighter.pos;
    ok({ type: 'spawn', monster: 'goblin-warrior', at: { q: at.q + 6, r: at.r - 3 } });
    if (hidden) ok({ type: 'spawn', monster: 'goblin-warrior', at: { q: at.q + 2, r: at.r - 1 }, hidden: true });
    const v = view(s, player), G = gridOf(v.map), me = v.entities.fighter;
    return { sent: Object.values(v.entities).filter((e) => e.side === 'foe').length, ids: turnFoes(v.entities, me, { dist: (a, b) => G.dist(a, b), hostile, reach: 40, most: 12 }), all: Object.values(s.entities).filter((e) => e.side === 'foe').length };
  };
  const without = looked(false), with_ = looked(true);
  assert.equal(with_.all, without.all + 1, 'the hidden foe is on the map');
  assert.equal(with_.sent, without.sent, 'and the player is not sent it');
  assert.ok(without.ids.length, 'there is a foe to look at');
  assert.deepEqual(with_.ids, without.ids);
  // The DM, and a solo table, hold the hidden one: it is left out all the same.
  const near = { id: 'h', side: 'foe', pos: { q: 1, r: 0 }, hidden: true }, me = { id: 'me', side: 'party', pos: { q: 0, r: 0 } };
  assert.deepEqual(turnFoes({ me, h: near }, me, { dist: () => 1, hostile: () => true, reach: 14, most: 12 }), []);
});

test('a look is fitted again left of a button only where it leaves something under it, and stands where it cannot be', () => {
  const rect = { left: 0, right: 384 }, cam = { left: 330 }, party = { left: 304 };
  const asked = [];
  const run = (under, can = () => true) => { asked.length = 0; return clearOfButtons({ rect, buttons: [party, cam], fit: (a) => { asked.push(a.right); return can(a) ? { right: a.right } : null; }, covered: (g, b) => under(g, b) }); };
  assert.deepEqual(run(() => false), { right: 384 });
  assert.deepEqual(run((g, b) => b === cam && g.right > 324), { right: 324 });
  assert.deepEqual(asked, [384, 324]);
  assert.deepEqual(run((g, b) => b === cam, (a) => a.right === 384), { right: 384 }, 'what was had before stands');
  // The zoom is at its end: left of the button only two of the three fit, so the look with all three stands, whether it was fitted (kept: 3) or the camera had them already (null).
  const fewer = (first) => clearOfButtons({ rect, buttons: [cam], most: 3, fit: (a) => (a.right === 384 ? first : { right: a.right, kept: 2 }), covered: () => true });
  assert.deepEqual(fewer({ right: 384, kept: 3 }), { right: 384, kept: 3 });
  assert.equal(fewer(null), null);
});
