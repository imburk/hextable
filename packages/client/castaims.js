// A harmful area aimed where it would catch a friend (issue #1771, playtest PT3): the preview names who is caught, and now says what to do about it:
// tap another hex, or move to change where it starts, and names a hex that would catch a foe and no friend, if one is in reach.
// Pure: plain data in, plain data out. It decides no rule; every "who is caught" answer is handed in (the engine's own `aimArea`, asked by app.js), and the engine still refuses or allows the cast.
import { FT } from './shared/engine.js';

// The way from one place to another in the words of a compass (north is up the map), from board coordinates (x east, z south).
const WINDS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
export const windOf = (dx, dz) => (!dx && !dz ? '' : WINDS[((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8]);

// Whether the hint has a friend to warn about: a spell that harms, aimed as a plain shape (not a creature picked from those caught, not a shaped wall or cubes), with someone caught who is no foe of the caster.
export const warnsFriends = (sp) => !!sp?.harmful && !!sp.area && !sp.area.choose && !sp.area.placed && !(sp.area.count > 1) && sp.area.shape !== 'emanation';
export const friendsIn = (caught, e, hostile) => caught.filter((x) => !hostile(x, e));

// The spots worth trying: each foe's own space and the spaces within two of it, in reach and on the map, nearest the caster first, at most `most` foes.
// `ok(h)` says whether a spot may be aimed at (it has ground, it is within reach); the foes' spaces come from the caller, so nothing here reads the state.
export function candidates(G, e, foes, ok, most = 8) {
  const seen = new Set(), out = [];
  const near = [...foes].sort((a, b) => G.dist(e.pos, a.pos) - G.dist(e.pos, b.pos)).slice(0, most);
  for (const f of near) {
    for (const h of G.range({ q: f.pos.q, r: f.pos.r }, 2)) {
      const k = `${h.q},${h.r}`;
      if (seen.has(k) || (h.q === e.pos.q && h.r === e.pos.r) || !ok(h)) continue;
      seen.add(k); out.push({ q: h.q, r: h.r });
    }
  }
  return out;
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
// The words after the catch: who is a friend (the first three by name), what to do, and the spot that spares them (or that there is none). The die still casts the spell as aimed.
// { friends: names, fromSelf, alt: { where, foes: names } | null }. The caller passes the words through `gridWords` for a square map.
export function friendWords(name, { friends, fromSelf, alt }) {
  const shown = friends.length > 3 ? [...friends.slice(0, 3), `${friends.length - 3} more`] : friends;
  const who = friends.length === 1 ? `${friends[0]} is a friend` : `${list(shown)} are friends`;
  const todo = fromSelf ? 'Tap another hex to aim it elsewhere, or move to change where it starts' : 'Tap another hex to put it elsewhere, or move';
  const rest = alt ? `${alt.where} (outlined) would catch ${list(alt.foes)} and no friend` : 'no hex in reach catches a foe and spares them';
  return `${who}. ${todo}: ${rest}. The die casts ${name} as aimed`;
}
