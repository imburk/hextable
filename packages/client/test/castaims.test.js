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
const { warnsFriends, friendsIn, candidates, spotSearch, clearAim, aimReach, aimClearWords, aimClearFull, AIM_CAP, safeAim, whereWords, friendWords, windOf, spareList, unspared, catchWords } = await imp('castaims.js');
const { view } = await imp('shared/view.js');
const { newMap } = await imp('shared/map.js');
const { newGame } = await imp('shared/scenario.js');
const { gridOf } = await imp('shared/grid.js');
const { aimArea, hostile, apply } = await imp('shared/engine.js');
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
  assert.match(w, /Fighter is a friend/); assert.match(w, /Or tap another hex/);
  // #1879: the button says what it does and how many foes; the line says only where the hex is, and does not name the foes again
  assert.equal(w, 'Fighter is a friend. Outlined: north-east, 15 ft. Or tap another hex');
  assert.equal(friendWords('Cone of Cold', { friends: ['Fighter'], fromSelf: true, alt: { where: 'east, 10 ft', foes: ['Orc'] }, tap: false }), 'Fighter is a friend. Outlined: east, 10 ft. Tap the die to cast here');
  assert.match(friendWords('Cone of Cold', { friends: ['Pip'], fromSelf: true, alt: null, walk: { cost: 15, foes: ['Ghoul 2'] }, tap: false }), /Walking catches Ghoul 2 and no friend\. Tap the die to cast here$/);
  assert.doesNotMatch(friendWords('Cone of Cold', { friends: ['Pip'], fromSelf: true, alt: null, tap: false }), /die/);
  assert.doesNotMatch(w, /Orc|Imp|no friend|Aim clear/);
  assert.equal(aimClearFull(2, 'north-east, 15 ft', ['Orc', 'Imp']), 'Aim clear of friends (2 foes): north-east, 15 ft would catch Orc and Imp and no friend');
  assert.ok(w.length < 90);
  assert.match(friendWords('Fireball', { friends: ['A', 'B'], fromSelf: false, alt: null }), /A and B are friends\. Tap another hex .*, or move: no hex in reach catches a foe and spares them/);
});

test('a long list of friends is cut to four names and a count', () => {
  assert.match(friendWords('Cone of Cold', { friends: ['A', 'B', 'C', 'D', 'E', 'F'], fromSelf: true, alt: null }), /^A, B, C, D and 2 more are friends\./);
  assert.match(friendWords('Cone of Cold', { friends: ['A', 'B', 'C', 'D'], fromSelf: true, alt: null }), /^A, B, C and D are friends\./);
});

test('#2249: the warning counts the foes and names the friends once', () => {
  assert.equal(catchWords('Fireball', 9), 'Fireball catches 9 foes');
  assert.equal(catchWords('Fireball', 1), 'Fireball catches 1 foe');
  assert.equal(catchWords('Fireball', 0), 'Fireball catches no foe');
  assert.match(src, /if \(warn\) hint = `\$\{catchWords\(sp\.name, caught\.length - friendsIn\(caught, e, hostile\)\.length\)\}/);
});

test('app.js shows the words for a plain aimed area, after the reach check', () => {
  assert.match(src, /from '\.\/castaims\.js'/);
  assert.match(src, /else if \(warnsFriends\(sp\) && aimed && !!mode\.aim/);
});

// ---------- #1864: a sphere's clear hex is looked for as far as the sphere reaches; the button; the cap ----------
const fb = SPELLS.fireball, DM = { role: 'dm' };
// A big open meadow with a wizard at the west edge; every other creature is put far off the field, then the test places what it needs.
function meadow() {
  const s = newGame(1), N = 36, o = {};
  for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
  s.map = newMap({ id: 'big', name: 'Big', starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] });
  Object.values(s.entities).forEach((x, i) => { x.pos = { q: 30 - (i % 5), r: -34 + 3 * Math.floor(i / 5), z: 0 }; });       // parked far off, out of every area used here
  s.entities.wizard.pos = { q: -20, r: 0, z: 0 };
  return { s, G: gridOf(s.map), e: s.entities.wizard };
}
const put = (s, id, q, r) => { s.entities[id].pos = { q, r, z: 0 }; };
const fbCatch = (s, e) => (h) => { try { return aimArea(s, e, fb.name, fb.area, fb.range, h).targets; } catch { return []; } };
const okIn = (s, e) => (h) => !!s.map.levels[0].tiles[`${h.q},${h.r}`] && Math.hypot(h.q - e.pos.q, h.r - e.pos.r) * 5 <= fb.range + 100;
const ofFoes = (s, e) => Object.values(s.entities).filter((x) => !x.dead && hostile(x, e));
const search = (s, e, G, o = {}) => clearAim(null, 'k', { G, e, hostile, now: null, foes: ofFoes(s, e), radius: aimReach(fb.area, fb.range), ok: okIn(s, e), caught: fbCatch(s, e), ...o });

test('a sphere reaches as far as its radius: Fireball is 4 hexes, a Cube set at a spot by its side, the rest 2', () => {
  assert.equal(aimReach(fb.area, fb.range), 4);
  assert.equal(aimReach({ shape: 'cube', size: 15 }, 60), 3);
  assert.equal(aimReach({ shape: 'cube', size: 15 }, 0), 2);
  assert.equal(aimReach(SPELLS['cone-of-cold'].area, 0), 2);
  assert.equal(aimReach({ shape: 'sphere', size: 5 }, 60), 2, 'never less than the two the first search had');
  assert.equal(aimReach(undefined, 0), 2);
});

test('a Fireball whose only clear hex is 4 from the foe is found; two hexes of reach says there is none', () => {
  const { s, G, e } = meadow();
  put(s, 'm1', 0, 0); put(s, 'fighter', -1, 0);       // a friend on the west side of the foe: every hex within 2 of the foe is within 4 of the friend
  const at = fbCatch(s, e);
  assert.ok(at({ q: 0, r: 0 }).some((x) => x.id === 'fighter'), 'aimed at the foe, the ball catches the friend');
  const old = safeAim(candidates(G, e, ofFoes(s, e), okIn(s, e)), at, hostile, e, G, null);
  assert.equal(old, null, 'what the old search looked at: nothing');
  const r = search(s, e, G);
  assert.ok(r.alt, 'a hex 4 from the foe spares the friend');
  assert.ok([3, 4].includes(G.dist(r.alt.hex, { q: 0, r: 0 })), `it is ${G.dist(r.alt.hex, { q: 0, r: 0 })} from the foe`);
  assert.deepEqual(r.alt.foes.map((x) => x.id), ['m1']);
  assert.deepEqual(friendsIn(at(r.alt.hex), e, hostile), []);
  assert.equal(r.cut, false);
});

test('when no hex at all spares the friends, the words are the true ones; when the search was cut they are not claimed', () => {
  const { s, G, e } = meadow();
  put(s, 'm1', 0, 0);
  const ring = [['fighter', 2, 0], ['rogue', -2, 0], ['cleric', 0, 2], ['m2', 0, -2]];
  s.entities.m2.side = 'party';
  for (const [id, q, r] of ring) put(s, id, q, r);
  const r = search(s, e, G);
  assert.equal(r.alt, null, 'friends on every side: no hex in reach catches the foe and spares them');
  assert.equal(r.cut, false);
  assert.match(friendWords('Fireball', { friends: ['A'], fromSelf: false, alt: null, cut: r.cut }), /no hex in reach catches a foe and spares them/);
  assert.doesNotMatch(friendWords('Fireball', { friends: ['A'], fromSelf: false, alt: null, cut: true }), /no hex in reach/);
  assert.match(friendWords('Fireball', { friends: ['A'], fromSelf: false, alt: null, cut: true }), /none found among the hexes nearest the foes/);
});

test('the cap: the engine is asked about no more than AIM_CAP spots, the nearest to the foes first, and the search says it was cut', () => {
  const { s, G, e } = meadow();
  const foes = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'], at = [[0, 0], [12, 0], [-12, 6], [0, 12], [12, -12], [-6, -12]];
  foes.forEach((id, i) => put(s, id, at[i][0], at[i][1]));
  let calls = 0;
  const r = search(s, e, G, { caught: (h) => (calls++, fbCatch(s, e)(h)) });
  assert.equal(AIM_CAP, 240);
  assert.equal(r.memo.spots.length, AIM_CAP);
  assert.equal(calls, AIM_CAP, 'one engine call for each spot, no more');
  assert.equal(r.cut, true);
  const first = r.memo.spots.slice(0, 6);
  assert.ok(first.every((h) => foes.some((id) => h.q === s.entities[id].pos.q && h.r === s.entities[id].pos.r)), 'each foe\'s own space comes first');
  const near = (h) => Math.min(...foes.map((id) => G.dist(h, s.entities[id].pos))), have = new Set(r.memo.spots.map((h) => `${h.q},${h.r}`));
  for (const id of foes) for (const h of G.range(s.entities[id].pos, 3)) if (okIn(s, e)(h)) assert.ok(have.has(`${h.q},${h.r}`), `${h.q},${h.r} is within 3 of a foe and must be asked`);
  const all = spotSearch(G, e, ofFoes(s, e), okIn(s, e), { most: Infinity, radius: 4 });
  assert.ok(all.spots.length > AIM_CAP && all.cut === false);
  assert.ok(Math.max(...r.memo.spots.map(near)) <= 4 && r.memo.spots.filter((h) => near(h) === 4).length < all.spots.filter((h) => near(h) === 4).length, 'a cut takes the farthest ring, not a nearer one');
  const some = spotSearch(G, e, ofFoes(s, e), okIn(s, e), { most: 2, radius: 4 });
  assert.equal(some.cut, true, 'foes left out of the search count as a cut');
});

test('the answer is kept for a state of the table: a pointer moving over the map asks the engine nothing more', () => {
  const { s, G, e } = meadow();
  put(s, 'm1', 0, 0); put(s, 'fighter', -1, 0);
  let calls = 0;
  const caught = (h) => (calls++, fbCatch(s, e)(h)), a = search(s, e, G, { caught });
  const n = calls;
  assert.ok(n > 0 && n === a.calls);
  for (const now of [{ q: 1, r: 1 }, { q: 5, r: -2 }, { q: -3, r: 0 }, null]) {
    const b = clearAim(a.memo, 'k', { G, e, hostile, now, foes: [], radius: 4, ok: () => false, caught });
    assert.equal(b.memo, a.memo); assert.equal(calls, n, 'no further call'); assert.ok(b.alt);
  }
  const c = clearAim(a.memo, 'k2', { G, e, hostile, now: null, foes: ofFoes(s, e), radius: 4, ok: okIn(s, e), caught });
  assert.notEqual(c.memo, a.memo, 'a new state of the table asks again');
  assert.ok(calls > n);
});

test('the button says how many foes the hex catches', () => {
  assert.equal(aimClearWords(1), 'Aim clear of friends (1 foe)');
  assert.equal(aimClearWords(2), 'Aim clear of friends (2 foes)');
  assert.equal(aimClearWords(5), 'Aim clear of friends (5 foes)');
});

test('a creature the players do not know of changes nothing they are told', () => {
  const { s, G, e } = meadow();
  put(s, 'm1', 0, 0); put(s, 'fighter', -1, 0);
  const without = structuredClone(s);
  put(s, 'm2', 6, 0);       // a second foe, hidden: a hex that catches it and the first would be the better aim, if it were known
  assert.ok(apply(s, { type: 'reveal', actor: 'm2', hidden: true }, DM).ok);
  const seen = view(s, { role: 'player', userId: 'pat' }), seenWithout = view(without, { role: 'player', userId: 'pat' });
  assert.ok(!seen.entities.m2, 'the hidden foe is not in the players\' view');
  const ask = (v) => { const me = v.entities.wizard; return clearAim(null, 'k', { G, e: me, hostile, now: null, foes: Object.values(v.entities).filter((x) => !x.dead && x.pos && hostile(x, me)), radius: 4, ok: okIn(v, me), caught: fbCatch(v, me) }); };
  const a = ask(seen), b = ask(seenWithout);
  assert.deepEqual(a.alt && { hex: a.alt.hex, foes: a.alt.foes.map((x) => x.id) }, b.alt && { hex: b.alt.hex, foes: b.alt.foes.map((x) => x.id) });
  assert.deepEqual(a.memo.spots, b.memo.spots);
  assert.equal(a.calls, b.calls);
  assert.deepEqual(a.alt.foes.map((x) => x.id), ['m1']);
  const dm = ask(s);       // the DM's own screen holds the whole state, and does count it
  assert.deepEqual(dm.alt.foes.map((x) => x.id).sort(), ['m1', 'm2']);
});

test('app.js lends the engine to the search, keeps one memo for a state, and the go button aims there and casts nothing', () => {
  assert.match(src, /clearAim\(friendMemo, key,/);
  assert.match(src, /const key = `\$\{stamp\}\|/);
  assert.match(src, /aimClearWords\(clearNow\.foes\)/);
  assert.match(src, /if \(aimUi && clearNow\) return aimClearGo\(\)/);
  const go = src.slice(src.indexOf('function aimClearGo()'), src.indexOf('// Highlights and the hint for an action being aimed.'));
  assert.match(go, /a\.stamp !== stamp/);
  assert.match(go, /mode\.pinned = true/);
  assert.doesNotMatch(go, /act\(|confirmDie|castAimed/);
});

// ---------- #1869: the walk that gives a clear aim ----------
const awaitedCast = await imp('castaims.js');
const { chooseAimWalk, spanOf, WALK_CALLS, WALK_SPOTS, aimWalkWords, aimWalkShownWords } = await imp('castaims.js');
// Every place within `n` hexes of the caster, as the engine's move options hold them: five feet a hex, all of them stops.
const stops = (G, e, n) => new Map(G.range(e.pos, n).filter((h) => G.dist(e.pos, h) > 0).map((h) => [`${h.q},${h.r}`, { cost: G.dist(e.pos, h) * 5, canStop: true, h: { q: h.q, r: h.r, z: 0 } }]));
const spokes = (s, e, G, o = {}) => {
  const conePass = { calls: 0 };
  const inMap = (h) => !!s.map.levels[0].tiles[`${h.q},${h.r}`];
  const r = chooseAimWalk({
    options: o.options ?? stops(G, e, 4), G, e, foes: o.foes ?? ofFoes(s, e), hostile, span: () => spanOf(sp.area) + 1, radius: () => 2, ok: (from, h) => inMap(h),
    caughtFrom: (from, h) => { conePass.calls++; const who = { ...e, pos: from }; return catchAt({ ...s, entities: { ...s.entities, [e.id]: who } }, who)(h); }, ...o.more,
  });
  return { r, conePass };
};

test('the nearest walk that gives a clear aim is chosen: none cheaper does, and from it the aim catches the foe and no friend', () => {
  const { s, G, e } = scene(true);
  const from = safeAim(candidates(G, e, ofFoes(s, e), () => true), catchAt(s, e), hostile, e, G, null);
  assert.equal(from, null, 'from here the foe stands straight behind the friend: no hex spares them');
  const { r } = spokes(s, e, G);
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(r.cost > 0 && r.cost <= 20);
  const clearFrom = (h) => { const who = { ...e, pos: h }, W = { ...s, entities: { ...s.entities, [e.id]: who } }; return safeAim(candidates(G, who, ofFoes(W, who), () => true), catchAt(W, who), hostile, who, G, null); };
  for (const [, v] of stops(G, e, 4)) if (v.cost < r.cost) assert.equal(clearFrom(v.h), null, `${v.h.q},${v.h.r} costs less and has no clear aim`);
  const alt = clearFrom(r.hex);
  assert.ok(alt, 'the hex chosen has one');
  const who = { ...e, pos: r.hex }, caught = catchAt({ ...s, entities: { ...s.entities, [e.id]: who } }, who)(r.aim);
  assert.ok(caught.length >= 1 && caught.every((x) => hostile(x, e)), 'the aim catches foes and no friend');
  assert.deepEqual(r.foes, caught.map((x) => x.name));
  assert.ok(r.calls > 0 && r.calls <= WALK_CALLS);
});

test('the search is nearest first: it stops at the first cost that has a place, and asks no farther', () => {
  const { s, G, e } = scene(true);
  const seen = new Set();
  const { r } = spokes(s, e, G, { more: { caughtFrom: (from, h) => { seen.add(G.dist(e.pos, from) * 5); const who = { ...e, pos: from }; return catchAt({ ...s, entities: { ...s.entities, [e.id]: who } }, who)(h); } } });
  assert.ok(r.ok);
  assert.ok(Math.max(...seen) <= r.cost, `asked of places up to ${Math.max(...seen)} ft; the walk is ${r.cost} ft`);
  assert.equal(Math.min(...seen), 5, 'it began with the nearest places');
});

test('the budget: a search that ran out says nothing, never "none"', () => {
  const { s, G, e } = scene(true);
  const { r: whole } = spokes(s, e, G);
  assert.ok(whole.ok && whole.calls > 5);
  const { r, conePass } = spokes(s, e, G, { more: { budget: 5 } });
  assert.equal(r.ok, false);
  assert.equal(r.gaveUp, true, 'out of calls: not "none"');
  assert.ok(conePass.calls <= 5, `the engine was asked ${conePass.calls} times for a budget of 5`);
  const cut = spokes(s, e, G, { more: { perStop: 1 } }).r;
  assert.ok(!cut.ok ? cut.gaveUp : true, 'spots cut from a place could have hidden a clear aim');
  assert.ok(WALK_CALLS >= 100 && WALK_CALLS <= 600 && WALK_SPOTS >= 10);
});

test('a walk that gives none, searched whole, says none; no place to stand says it too', () => {
  const { s, G, e } = scene(true);
  const all = (from, h) => [s.entities.fighter, s.entities.m1];       // every aim from every place catches the friend too
  const none = spokes(s, e, G, { options: stops(G, e, 1), more: { caughtFrom: all } }).r;       // one hex of walking: 6 places, all of them asked within the budget
  assert.ok(none.calls > 0 && none.calls < WALK_CALLS);
  assert.equal(spokes(s, e, G, { more: { caughtFrom: all } }).r.gaveUp, true, 'a longer walk than the budget can search: said nothing of');
  assert.equal(none.ok, false);
  assert.equal(none.gaveUp, false, 'every place was searched: there is none');
  const still = spokes(s, e, G, { options: new Map() }).r;
  assert.equal(still.ok, false);
  assert.equal(still.gaveUp, false);
  assert.equal(still.calls, 0, 'no movement left, nothing asked');
  const far = spokes(s, e, G, { foes: [] }).r;
  assert.equal(far.ok, false);
  assert.equal(far.calls, 0, 'no foe in reach of any place: nothing asked');
});

test('the same state gives the same walk: a hidden creature changes nothing that is told', () => {
  const { s, G, e } = scene(true);
  const without = structuredClone(s);
  put(s, 'm2', -2, 0);       // a second foe the players do not know of
  assert.ok(apply(s, { type: 'reveal', actor: 'm2', hidden: true }, { role: 'dm' }).ok);
  const seen = view(s, { role: 'player', userId: 'pat' }), seenWithout = view(without, { role: 'player', userId: 'pat' });
  assert.ok(!seen.entities.m2, 'the hidden foe is not in the players\' view');
  const ask = (v) => { const me = v.entities.wizard; return spokes(v, me, G, { foes: Object.values(v.entities).filter((x) => !x.dead && x.pos && hostile(x, me)), options: stops(G, me, 4) }).r; };
  const a = ask(seen), b = ask(seenWithout);
  assert.deepEqual(a, b);
  assert.ok(a.ok);
  const dm = spokes(s, s.entities.wizard, G, {}).r;       // the DM's own screen holds the whole state, and counts it
  assert.ok(dm.ok && dm.foes.length >= a.foes.length);
});

test('the words: one line that offers the walk, one that shows it, and the old ones where it is not offered', () => {
  // #1879: the distance is on the button ("Walk 15 ft"), the line names who the walk catches
  assert.equal(aimWalkWords({ cost: 15, foes: ['Ghoul 2'] }), 'Walking catches Ghoul 2 and no friend');
  assert.equal(aimWalkWords({ cost: 10, foes: ['A', 'B', 'C'] }), 'Walking catches A, B and C and no friend');
  assert.match(aimWalkShownWords({ cost: 15, foes: ['Ghoul 2'] }), /^Lit hex: it catches Ghoul 2 and no friend\. .*does not cast/);
  assert.match(aimWalkShownWords({ cost: 15, foes: ['Ghoul 2'], ask: 'Pip may strike you as you go' }), /Pip may strike you as you go$/);
  const off = friendWords('Cone of Cold', { friends: ['Pip'], fromSelf: true, alt: null, walk: { cost: 15, foes: ['Ghoul 2'] } });
  assert.equal(off, 'Pip is a friend. Walking catches Ghoul 2 and no friend. Or tap another hex');
  assert.match(friendWords('Cone of Cold', { friends: ['Pip'], fromSelf: true, alt: null, walk: { cost: 15, foes: ['Ghoul 2'], shown: true } }), /Lit hex: it catches Ghoul 2/);
  assert.match(friendWords('Cone of Cold', { friends: ['Pip'], fromSelf: true, alt: null, noWalk: true }), /no hex in reach catches a foe and spares them, nor one within a walk this turn/);
  assert.doesNotMatch(friendWords('Cone of Cold', { friends: ['Pip'], fromSelf: true, alt: null }), /walk/);
  assert.match(friendWords('Cone of Cold', { friends: ['Pip'], fromSelf: true, alt: { where: 'east, 10 ft', foes: ['A'] }, walk: { cost: 5, foes: ['B'] } }), /Outlined: east, 10 ft/, 'a hex from here comes first');
});

// ---------- #1882: a search that ran out of calls goes on from where it stopped ----------
test('a search that ran out of calls is taken up again from the places it settled, each step within the budget, and ends where one whole search does', () => {
  const { newAimWalkMemo } = awaitedCast;
  const { s, G, e } = scene(true);
  // the friend stands in every shape aimed from the three rings nearest: they give nothing, and spend the calls
  const more = { caughtFrom: (from, h) => { const who = { ...e, pos: from }; return G.dist(e.pos, from) <= 3 ? [s.entities.fighter] : catchAt({ ...s, entities: { ...s.entities, [e.id]: who } }, who)(h); } };
  const whole = spokes(s, e, G, { more: { ...more, budget: 5000 } }).r;
  assert.ok(whole.ok && whole.cost > 15 && whole.calls > 2 * WALK_CALLS / 3, `a whole search needs many calls: ${JSON.stringify(whole)}`);
  const budget = 40, memo = newAimWalkMemo();
  let r, steps = 0, asked = 0;
  do {
    r = spokes(s, e, G, { more: { ...more, budget, memo } }).r; steps++; asked += r.calls;
    assert.ok(r.calls <= budget, `step ${steps} asked ${r.calls} times, budget ${budget}`);
    if (!r.ok) assert.ok(r.gaveUp && r.more, 'a step that ran out says it may go on');
  } while (!r.ok && r.more && steps < 100);
  assert.ok(r.ok, `it found no walk after ${steps} steps: ${JSON.stringify(r)}`);
  assert.ok(steps > 1, 'one step was not enough');
  assert.equal(r.key, whole.key, 'the walk a whole search chooses');
  assert.ok(asked < whole.calls + budget, `the places settled are not asked again: ${asked} against ${whole.calls}`);
  // without the memo each step begins again at the nearest places, and never gets past them
  const fresh = spokes(s, e, G, { more: { ...more, budget } }).r;
  assert.ok(!fresh.ok && fresh.gaveUp && fresh.more);
});

test('aimWalkFor goes on with the search by itself, a few times, and keeps the plan only when it is done', () => {
  const body = src.slice(src.indexOf('function aimWalkFor('), src.indexOf('// The Walk button\'s first press'));
  assert.match(body, /memo/);
  assert.match(body, /plan\.more && memo\.steps <= WALK_TRIES\) setTimeout\(/);
  assert.match(body, /else m\.plans\.set\(id, plan\)/);
});

test('a zone that spares the caster\'s side does not say it catches them (#2161)', () => {
  const e = { id: 'c', side: 'party' }, ally = { id: 'a', side: 'party' }, foe = { id: 'f', side: 'foe' }, gone = { id: 'd', side: 'party', dead: true };
  const hostile = (x, me) => x.side !== me.side, sg = { def: { zone: { spare: true } } };
  assert.deepEqual(spareList({ c: e, a: ally, f: foe, d: gone }, e, hostile), ['a']);
  assert.deepEqual(unspared(sg, [ally, foe], e, hostile), [foe]);
  assert.deepEqual(unspared({ def: {} }, [ally, foe], e, hostile), [ally, foe]);
});
