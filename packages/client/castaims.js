// A harmful area aimed where it would catch a friend (issue #1771, playtest PT3): the preview names who is caught, and now says what to do about it:
// tap another hex, or move to change where it starts, and names a hex that would catch a foe and no friend, if one is in reach.
// Pure: plain data in, plain data out. It decides no rule; every "who is caught" answer is handed in (the engine's own `aimArea`, asked by app.js), and the engine still refuses or allows the cast.
import { FT } from './shared/engine.js';
import { chooseWalk } from './walkup.js';

// The way from one place to another in the words of a compass (north is up the map), from board coordinates (x east, z south).
const WINDS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
export const windOf = (dx, dz) => (!dx && !dz ? '' : WINDS[((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8]);

// Whether the hint has a friend to warn about: a spell that harms, aimed as a plain shape (not a creature picked from those caught, not a shaped wall or cubes), with someone caught who is no foe of the caster.
export const warnsFriends = (sp) => !!sp?.harmful && !!sp.area && !sp.area.choose && !sp.area.placed && !(sp.area.count > 1) && sp.area.shape !== 'emanation';
export const friendsIn = (caught, e, hostile) => caught.filter((x) => !hostile(x, e));
// A zone that spares whom the caster names (Spirit Guardians): the cast spares the caster's side (`spareList`), so the aim does not say it catches them (`unspared`, #2161).
export const spareList = (entities, e, hostile) => Object.values(entities).filter((x) => !x.dead && x.id !== e.id && !hostile(x, e)).map((x) => x.id);
export const unspared = (sp, caught, e, hostile) => (sp?.def?.zone?.spare ? caught.filter((x) => hostile(x, e)) : caught);
// #2058: a second tap on an aimed area casts it, except when the area harms and a friend is in it: then only the die casts.
export const tapAgainCasts = (harmful, caught, e, hostile) => !(harmful && friendsIn(caught, e, hostile).length);
// A wall's line with a friend in it: the second tap does not cast, so it is not offered.
export const wallFriendWords = (hit) => `${hit}. Tap another space to turn or move it. Only the die casts with a friend in it`;

// How far from a foe a spot can still catch it, in hexes: a Sphere's (or Cylinder's) radius, a Cube set at a spot by its side; two for the rest (a Cone, a Line or a Cube from Self is aimed by direction, so the spots beside a foe stand for the ways to it).
export const aimReach = (area, range) => {
  if (!area) return 2;
  if (area.shape === 'sphere' || area.shape === 'cylinder') return Math.max(2, Math.ceil(area.size / FT));
  if (area.shape === 'cube' && range > 0) return Math.max(2, Math.ceil(area.size / FT));
  return 2;
};
// The most spots the engine is asked about for one state of the table (#1864): a sphere of 20 ft around eight foes is up to 488 spots, which is more than a phone should be asked in one go.
export const AIM_CAP = 240;

// The spots worth trying: each foe's own space and the spaces within `radius` of it (a number, or what a foe's own reach is: a Large foe's body is wider than its anchor), in reach and on the map,
// ring by ring (every foe's own space, then every foe's ring of one, and so on), nearer foes first, so a cut of the list takes the farthest. At most `most` foes and `cap` spots.
// `ok(h)` says whether a spot may be aimed at (it has ground, it is within reach); the foes' spaces come from the caller, so nothing here reads the state.
// Returns { spots, cut }: `cut` is true when spots that could catch a foe were left out (by the cap, or by `most`), so that "none" is not known to be true.
export function spotSearch(G, e, foes, ok, { most = 8, radius = 2, cap = Infinity } = {}) {
  const seen = new Set(), spots = [], rad = (f) => (typeof radius === 'function' ? radius(f) : radius);
  const sorted = [...foes].sort((a, b) => G.dist(e.pos, a.pos) - G.dist(e.pos, b.pos)), near = sorted.slice(0, most);
  let cut = sorted.length > near.length, top = 0;
  const rings = near.map((f) => { const n = rad(f), by = []; top = Math.max(top, n); for (const h of G.range({ q: f.pos.q, r: f.pos.r }, n)) (by[G.dist(f.pos, h)] ??= []).push(h); return by; });
  for (let d = 0; d <= top; d++) {
    for (const by of rings) {
      for (const h of by[d] ?? []) {
        const k = `${h.q},${h.r}`;
        if (seen.has(k) || (h.q === e.pos.q && h.r === e.pos.r)) continue;
        seen.add(k);
        if (!ok(h)) continue;
        if (spots.length >= cap) { cut = true; continue; }
        spots.push({ q: h.q, r: h.r });
      }
    }
  }
  return { spots, cut };
}
export const candidates = (G, e, foes, ok, most = 8, opts = {}) => spotSearch(G, e, foes, ok, { ...opts, most }).spots;

// The clear aim for this state of the table (#1864): the spots are found and the engine asked who each catches once for a `key` (the state, the caster, the spell), and kept in `memo`, so a pointer moving over the map asks nothing.
// `caught(h)` is the engine's answer for a spot. Returns { memo, alt, cut, calls }: `alt` is `safeAim`'s, `calls` how many spots the engine has been asked about so far.
export function clearAim(memo, key, { G, e, foes, ok, radius, most = Infinity, cap = AIM_CAP, caught, hostile, now }) {
  if (!memo || memo.key !== key) { const f = spotSearch(G, e, foes, ok, { most, radius, cap }); memo = { key, spots: f.spots, cut: f.cut, got: new Map() }; }
  const m = memo, at = (h) => { const k = `${h.q},${h.r}`; if (!m.got.has(k)) m.got.set(k, caught(h)); return m.got.get(k); };
  const alt = safeAim(m.spots, at, hostile, e, G, now);
  return { memo: m, alt, cut: m.cut, calls: m.got.size };
}
// The best of those spots: one that catches at least one foe and no friend, the most foes first, then the nearest to where it is aimed now (a small move), then the nearest the caster.
// `caughtAt(h)` is who the cast would catch there. Returns { hex, foes } (names are the caller's) or null when no spot spares every friend and still catches a foe.
export function safeAim(spots, caughtAt, hostile, e, G, now) {
  let best = null;
  for (const h of spots) {
    const got = caughtAt(h);
    if (!got.length || got.some((x) => !hostile(x, e))) continue;
    const near = now ? G.dist(now, h) : 0, far = G.dist(e.pos, h);
    if (!best || got.length > best.foes.length || (got.length === best.foes.length && (near < best.near || (near === best.near && far < best.far)))) best = { hex: h, foes: got, near, far };
  }
  return best && { hex: best.hex, foes: best.foes };
}
// Where a spot is from the caster, in words: "north-east, 15 ft".
export function whereWords(G, e, h) {
  const o = G.toWorld(e.pos), w = G.toWorld(h), ft = G.dist(e.pos, h) * FT;
  return `${windOf(w.x - o.x, w.z - o.z)}, ${ft} ft`;
}
const list = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
// #2249: where a friend is caught the catch itself counts the foes (the friends are named after it), so that a phone's warning stays short: "Fireball catches 9 foes".
export const catchWords = (name, foes) => `${name} catches ${foes ? `${foes} ${foes === 1 ? 'foe' : 'foes'}` : 'no foe'}`;
// The words after the catch: who is a friend (up to four by name), what to do, and the spot that spares them (or that there is none).
// { friends: names, fromSelf, alt: { where, foes: names } | null, cut }. `cut`: the search was cut short, so "none" is not claimed. The caller passes the words through `gridWords` for a square map.
export const CAST_HERE = 'Tap the die to cast here';
export function friendWords(name, { friends, fromSelf, alt, cut = false, walk = null, noWalk = false, tap = true }) {
  const shown = friends.length > 4 ? [...friends.slice(0, 4), `${friends.length - 4} more`] : friends;
  const who = friends.length === 1 ? `${friends[0]} is a friend` : `${list(shown)} are friends`;
  // #1879: short on a phone. The button beside the line says what it does and how many foes the hex catches (its names are in `aimClearFull`, for a screen reader), so the line says only where the hex is.
  // `tap`: false when the hex is aimed. The caller then leaves out its own "Aimed: tap another hex to move it, or tap the die" wherever these words carry `CAST_HERE`, which says it shorter.
  const after = tap ? '. Or tap another hex' : `. ${CAST_HERE}`;
  if (!alt && walk) return `${who}. ${walk.shown ? aimWalkShownWords(walk) : `${aimWalkWords(walk)}${after}`}`;       // #1869: from here there is none; a walk gives one
  if (alt) return `${who}. Outlined: ${alt.where}${after}`;
  const todo = fromSelf ? 'Tap another hex to aim it elsewhere, or move to change where it starts' : 'Tap another hex to put it elsewhere, or move';
  const rest = cut ? 'none found among the hexes nearest the foes' : `no hex in reach catches a foe and spares them${noWalk ? ', nor one within a walk this turn' : ''}`;
  return `${who}. ${todo}: ${rest}`;
}
// The button beside the line (#1864): what it does, and how many foes the hex it aims at catches. It moves the aim there and marks it, as a tap on the hex does; it never casts.
export const aimClearWords = (foes) => `Aim clear of friends (${foes} ${foes === 1 ? 'foe' : 'foes'})`;
// The same button for a screen reader (its accessible name): the full words, with where the hex is and who it catches.
export const aimClearFull = (foes, where, names) => `${aimClearWords(foes)}: ${where} would catch ${list(names)} and no friend`;

// ---------- #1869: no hex from here spares the friends and a walk within the caster's speed gives one ----------
// The most engine calls (`aimArea`, one per spot tried) one refresh may spend on the walk. Measured on the cliff keep (see the issue): a refresh stays within WALK_CALLS calls whatever the map; the search is kept for the state of the table, so a pointer moving over the map asks nothing more.
export const WALK_CALLS = 300;
// The spots tried from one place to stand on: the nearest foes' own spaces and the rings round them, the farthest cut first (`cut` says so, and then a "none" is not claimed).
export const WALK_SPOTS = 30;
// How far from a place a foe can be and still be caught by a shape aimed from there, in hexes (a Cone's or Line's length, a Cube from Self's side); a Large foe's body adds the reach of `radius`, as the aim search does.
export const spanOf = (area) => (area?.size > 0 ? Math.ceil(area.size / FT) : 12);

// The walk that gives a clear aim: the nearest place the caster may stop on (`options`: the engine's `moveOptions`) from which some spot catches a foe and no friend, and that spot.
// `foes` are the creatures to catch (the viewer's own state: nothing hidden from them is in it), `span(f)` how far from a place `f` is still within the shape, `radius(f)` as `clearAim` has it, `ok(from, spot)` whether a spot may be aimed at from a place, `caughtFrom(from, spot)` the engine's own answer to who is caught.
// `from` is a place; the caster there is `{ ...e, pos: from }`. Calls are counted, not timed, so every viewer of the same state gets the same answer. Returns the walk's `{ ok: true, hex, key, cost, provokers, aim, foes, calls }` or `{ ok: false, gaveUp, calls }`:
// `gaveUp` is true when the budget or the cut of the spots could have hidden a place (so "none" is not said).
export function chooseAimWalk({ options, G, e, foes, span, radius, ok, caughtFrom, hostile, provokes = () => [], budget = WALK_CALLS, perStop = WALK_SPOTS, memo = newAimWalkMemo() }) {
  let calls = 0;
  const { hits, none } = memo, k = (h) => `${h.q},${h.r},${h.z ?? 0}`, within = (h) => foes.filter((f) => G.dist(h, f.pos) <= span(f));
  const near = (h) => within(h).length > 0;
  const probe = (h) => {
    const key = k(h);
    if (hits.has(key)) return '';       // #1882: a place an earlier step finished is not asked again
    if (none.has(key)) return 'none';
    const who = { ...e, pos: h }, f = within(h), { spots, cut } = spotSearch(G, who, f, (s) => ok(h, s), { most: Infinity, radius, cap: perStop });
    if (cut) memo.cut = true;
    let spent = false;
    const at = (s) => { if (calls >= budget) { spent = true; return []; } calls++; return caughtFrom(h, s); };
    const alt = safeAim(spots, at, hostile, who, G, null);
    if (spent) return 'none';       // a place the budget cut short is asked again, whole, at the next step: a best aim chosen from some of its spots is not the best
    if (alt) { hits.set(key, alt); return ''; }
    none.add(key);
    return 'none';
  };
  const r = chooseWalk({ options, near, probe, provokes, maxProbes: Infinity, spent: () => calls, budget });
  memo.steps++;
  if (!r.ok) return { ok: false, gaveUp: r.gaveUp || memo.cut, more: r.gaveUp, calls };       // `more`: the budget stopped it, and a next step goes on from here (a cut of the spots does not mend)
  const alt = hits.get(k(r.hex));
  return { ok: true, hex: r.hex, key: r.key, cost: r.cost, provokers: r.provokers, aim: { q: alt.hex.q, r: alt.hex.r }, foes: alt.foes.map((x) => x.name), calls };
}
// #1882: what the search has settled for one state of the table, one caster and one spell: the places that give a clear aim, and those that do not. A step that ran out of calls goes on from it.
export const newAimWalkMemo = () => ({ hits: new Map(), none: new Set(), cut: false, steps: 0 });
// The line that offers it: "Walking catches Ghoul 2 and no friend". The distance is on the button ("Walk 15 ft"), not said again.
export const aimWalkWords = ({ foes }) => `Walking catches ${list(foes)} and no friend`;
// The line once the path and the hex are lit: what the next press does, and the question a walk like any other asks (`ask`).
export const aimWalkShownWords = ({ foes, ask = '' }) => `Lit hex: it catches ${list(foes)} and no friend. ${ask || 'Walk again to go: it aims there, and does not cast'}`;

// #2387: a spell of the dead (`target.creature.dead`: Revivify, Raise Dead, the resurrections). Its cast, not a later action of it, wants a body: the map and the Party list then give one up. `spell` is the spell's profile.
export const aimsAtBody = (mode, spell) => mode?.kind === 'spell' && !mode.again && !!spell?.dead;
export const bodyAimWords = (name) => `${name}: tap a body, then the die`;
export const noBodyWords = (name, range) => `${name}: no body within ${range} ft`;
