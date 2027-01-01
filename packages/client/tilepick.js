// Which tile of a level a ray meets first (#738). The map editor's tile tools used to take the cell where the pointer meets the level's base plane,
// so a raised tile seen at an angle gave the tile behind it. This marches the ray down through the hex columns and returns the first tile whose
// drawn top (or side) it is inside; where it meets no tile it falls back to the base plane, so painting empty ground still works.
// Pure: `topOf(tile)` is the drawn height of a tile top (three-build's surfY at the tile's z), `planeAt` the drawn height of the level's base plane.
export function tileAlongRay({ eye, dir, level, G, topOf, planeAt, step = 0.08, far = 140 }) {
  const tiles = level.tiles ?? {}, tops = Object.values(tiles).map(topOf);
  const floor = Math.min(planeAt, ...tops) - 0.5;
  let fallback = null;
  for (let t = 0; t < far; t += step) {
    const x = eye[0] + dir[0] * t, y = eye[1] + dir[1] * t, z = eye[2] + dir[2] * t;
    if (y < floor) break;
    const h = G.fromWorld(x, z), tile = tiles[G.col(h)];
    if (tile && y <= topOf(tile)) return { hex: { q: h.q + 0, r: h.r + 0 }, tile };
    if (!fallback && y <= planeAt) fallback = { hex: { q: h.q + 0, r: h.r + 0 }, tile: null };
  }
  return fallback;
}

// #1820 (playtest ben6, 14 Dec items 9 and 19): which a tap means when the picture under the finger is a friend's but the floor under the finger is another hex. The ray meets the friend's drawn body first
// (on a phone a body is never narrower than a finger), and `ground` is the hex the same ray comes down on with no creature in the way. With a creature selected and nothing armed the tap is the floor's when
// that hex is empty (no living creature's space includes it) and in reach of a move (`canStop`); otherwise it is the friend's, and selects. A tap on the
// hex the friend stands on has `ground` in its own cells (`own`), and its lower body comes down there too: those select. Returns the hex to move to, or null for "it is the friend".
// `own(h)`: h is one of the picture owner's cells. `filled(h)`: a living creature's space includes h. `canStop(h)`: the mover can end a move on h. All three are asked of the ground hex alone.
export function floorOfFriend(ground, { own, filled, canStop }) {
  if (!ground || own(ground) || filled(ground) || !canStop(ground)) return null;
  return ground;
}

// #1823 (finding 3 of the Warden replay): with an attack, a harmful spell or an action that wants a foe armed, which creature a tap means when the ray met a friend first. `picked` is the creature the walk along the ray chose (a foe the ray
// passes through, else the one met first: pickui.js `sideFirst`); `under` is every creature whose drawn body (foot to head, a finger wide) is under the finger, nearest the eye first (the renderer's `hit.under`): a foe's picture can be under the
// finger where the ray, which is as thin as a cylinder, goes by it. Where `picked` is not a foe the action may take and a foe it may take is under the finger, that foe is meant: the friend drawn in front of it is not. Where none is, `picked` stays,
// so a tap on the friend alone still asks (#1659). `valid(id)`: the action may take it; `want(id)`: it is a foe of the one acting. Only for an aim that prefers foes: a spell that heals takes the friend as it did.
export function foeUnderFinger(picked, { under = [], valid = () => true, want = () => false } = {}) {
  if (!picked || (valid(picked) && want(picked))) return picked;
  const may = (under ?? []).find((id) => id !== picked && valid(id) && want(id));
  if (may) return may;
  // #1842: a foe is under the finger that the action may not take (a wall between, out of reach) and the creature picked is a friend the action is not meant for: the foe is named, so the engine says why it
  // may not be taken, and no confirm is armed for the friend. A picked creature that is itself a foe (it fails the action) keeps its own reason.
  return want(picked) ? picked : (under ?? []).find((id) => id !== picked && want(id)) ?? picked;
}

// #1935 (playtest KT39): a spell's marking for one creature, a second tap on the body of a creature already marked, with another body drawn under the same finger (Sword 3 behind Gargoyle 1, in the hit's `under`, which the ray never met):
// the tap is for that other creature, as #1929's `markBehind` makes it where a name took the tap. `picked` is the creature the tap came to (`foeUnderTap`'s result), `marked` the creatures marked so far, `under` as `foeUnderFinger`
// (nearest the eye first), `valid(id)` the spell may be aimed at it. Returns the nearest creature in `under` that is not `picked` and is valid, or `picked` as it was (a first tap, a creature not marked, none other under the finger). Pure.
// #1938: only a creature on the side the spell wants (`want(id)`: a friend for Healing Word, a foe for Fire Bolt) is moved to: the second tap on a marked friend went to the foe behind it. `want` unknown: either side, as before.
export function markUnder(picked, { marked = [], under = [], valid = () => true, want = () => true } = {}) {
  if (picked == null || !(marked ?? []).includes(picked)) return picked;
  return (under ?? []).find((id) => id != null && id !== picked && valid(id) && want(id)) ?? picked;
}

// #1881 (survey of 16 Dec, KT19 finding 3 and KT20 finding 4): a creature's name, its Hit Point bar and the marks beside them are drawn over it and take no taps (the labels have no pointer events, so drags and pinches
// that start on one reach the map), and the pick is a ray against a cylinder: at a low tilt the name floats over ground behind the creature, so a tap on it met nothing or the creature standing behind. A name that is drawn counts as part of
// its creature, at that creature's distance from the eye. Pure; the renderer measures the boxes (render-three.js `#labels`, after labels.js has judged which names are kept) and the app asks only where a creature is what the armed action takes.
export const NAME_PAD = 4;
// Which drawn labels a tap at `at` ([x, y], screen pixels) is on. `labels`: [{ id, far, boxes: [{ x, y, w, h }] }], `far` the creature's distance from the eye; only the boxes that are drawn now (a name that gave way to another, a bar that is not shown,
// the label of a creature that is hidden, gone, dead or under a floor: none of these has a box, or is not listed). `pad`: how far outside a box still counts (a finger is not a point). Returns [{ id, far, exact }], nearest the eye first;
// `exact`: the tap is inside a box itself, not only in its margin.
export function namesUnder(at, labels = [], pad = NAME_PAD) {
  const [x, y] = at ?? [];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
  const within = (b, p) => b && b.w > 0 && b.h > 0 && x >= b.x - p && x <= b.x + b.w + p && y >= b.y - p && y <= b.y + b.h + p;
  return (labels ?? [])
    .filter((l) => l?.id != null && Number.isFinite(l.far) && (l.boxes ?? []).some((b) => within(b, pad)))
    .sort((p, q) => p.far - q.far)
    .map((l) => ({ id: l.id, far: l.far, exact: l.boxes.some((b) => within(b, 0)) }));
}
// The creature a tap on a label means, given the one its ray met (`bodyId` at `bodyFar`, or none): the creature of the nearest label the tap is inside of, or failing one the nearest whose margin it is in, when no body was met, or the nearest label the tap is inside of when it stands nearer the eye than the body met; else null (the body is the tap, nothing changes).
// A label of the very creature the ray met is the body's own. `bodyFar` unknown counts as nearer (the body wins): a label never takes a tap from a body it cannot be compared with.
// `margin` false: the margin of a label counts for nothing (the tap's ground is a lit wall's, and a foe's name wins there only where the tap is inside the label itself).
export function nameOrBody({ bodyId = null, bodyFar = null, named = [], margin = true } = {}) {
  if (bodyId == null) return ((named ?? []).find((x) => x?.exact) ?? (margin ? (named ?? [])[0] : null))?.id ?? null;       // a label the tap is inside of comes before another's margin, however near
  const n = (named ?? []).find((x) => x?.id != null && x.exact);       // a body is under the tap: only the drawn label itself takes it from the body, not the margin around it that a finger is allowed
  return n && n.id !== bodyId && Number.isFinite(bodyFar) && n.far < bodyFar ? n.id : null;
}
// The hit the app reads (`raw` from the renderer: `id`, `hex`, `along`, `under`, `ground`, `far`, and `named`, the labels under the tap), where a name is taken for the creature it belongs to: that creature is the hit, standing where it stands, the only one the ray
// met (`along`), and what was ground under the tap stays the ground (`ground`). `posOf(id)` is the creature's space, or null for one that is not on the map (then nothing is taken). A hit that is a fly column (`block`) or the plane of one is left as it was.
// Whether the name of creature `id` counts for the armed action: never the acting hero's own (`self`); with `foe(id)`, only a foe of the one acting (an attack, an action: a friend's name is ground there); with `ids`, only a creature the action can be aimed at (a spell or
// a feature aimed at one creature); with neither, any other creature (the choice of who to follow).
export function nameMay(id, { self = null, foe = null, ids = null } = {}) {
  if (id == null || id === self) return false;
  if (foe && !foe(id)) return false;
  return !ids || ids.includes(id);
}
// Where the name loses to a body, or no label is under the tap, `raw` comes back as it was.
// Which names count is the app's to say (the creatures the armed action is for), `may(id)`: only those labels are looked at, the others are ground (`nameMay`; the acting hero's own name is never one: an attack armed beside a lit wall had the tap on the floor
// next to the hero taken for the hero's own name, which made the hex the hero's and struck nothing); `margin`: see `nameOrBody`; `marked` (#1929): the creatures a spell has marked so far, see `markBehind`.
export function takeName(raw, posOf = () => null, { may = () => true, margin = true, marked = null, bodyWins = false } = {}) {
  if (!raw || raw.block !== undefined || raw.plane) return raw;
  const id = nameOrBody({ bodyId: raw.id ?? null, bodyFar: raw.far ?? null, named: (raw.named ?? []).filter((x) => x && may(x.id)), margin }), pos = id == null ? null : posOf(id);
  if (!pos) return raw;
  const behind = bodyWins ? bodyBehind(raw, id, { may, posOf, ownUnder: true }) : marked ? markBehind(raw, id, { marked, may, posOf }) : null;       // #1929; #1938: a spell aimed at one creature takes the body under the finger on a first tap too
  if (behind) return behind;
  const ground = raw.ground ?? (!raw.id && raw.hex && !raw.hidden ? { q: raw.hex.q, r: raw.hex.r, z: raw.hex.z } : null);
  const { none, hidden, ghost, named, far, ...rest } = raw;
  return { ...rest, id, hex: pos, along: [id], under: (raw.under ?? []).filter((x) => x !== id), ground, byName: true };
}

// #1929 (playtest KT38, probe PICK3): a spell marks first and the die casts (#1884's doubt ask runs only for an attack or a feature), so a name drawn over another creature's body took every tap on that body for the name's creature, and tapping the
// marked creature's name again marked it again: four swords close together, sword 3 nearer the eye, its name over sword 1's body, left sword 1 reachable by its lowest part only. #1881's first-tap rule stays: a nearer label the tap is inside of wins a FIRST tap.
// A SECOND tap, where the creature `id` the name took is already marked (`marked`), is for what the finger is on: the body the ray met (`raw0.id`), else the nearest other body drawn under the finger (`raw0.under`), where `may(id)` says the spell can be
// aimed at it (the test the names pass). Returns the hit to use instead (the renderer's own, no name in it), or null: nothing changes (a first tap, no other body under the finger, or one the spell cannot take). `takeName` asks it where `marked` is given
// (the app gives it for a spell's marking only). `posOf(id)`: as `takeName` (a creature that is not on the map is not taken). Pure.
export function markBehind(raw0, id, { marked = [], may = () => true, posOf = () => null } = {}) {
  if (!(marked ?? []).includes(id)) return null;
  return bodyBehind(raw0, id, { may, posOf });
}
// #1938 (playtest KT40, probe PICK4): the same walk with no marking asked. A name drawn over a body took the tap from it, and with four flying swords in a line on a phone a nearer sword's name took 4 of 12 first taps meant for the body touched, though the
// renderer had that body 48 of 48 (a tap means what is drawn under the finger, #1908). For a spell aimed at one creature (`bodyWins` in `takeName`, which the app gives it) the body under the finger wins where the name's creature `id` is another and the spell can take
// the body: the one the ray met, else the nearest other drawn under the finger. `ownUnder`: where the ray met no body and the name's own creature is among those under the finger, the name is on its own creature and stays (its label over its own body). Attacks keep
// #1884's doubt ask and do not come here. Returns the hit to use instead (no name in it), or null.
export function bodyBehind(raw0, id, { may = () => true, posOf = () => null, ownUnder = false } = {}) {
  if (!raw0 || id == null || raw0.block !== undefined || raw0.plane) return null;
  const other = (x) => x != null && x !== id && may(x) && !!posOf(x);
  if (other(raw0.id)) return { ...raw0, named: [] };
  if (ownUnder && (raw0.under ?? []).includes(id)) return null;
  const to = (raw0.under ?? []).find(other);
  if (to == null) return null;
  const { none, hidden, ghost, far, ...rest } = raw0;
  return { ...rest, id: to, hex: posOf(to), along: [to], under: (raw0.under ?? []).filter((x) => x !== to), ground: raw0.ground ?? null, named: [] };
}

// #1907 (replay KT27, 17 Dec): a tap on the drawn name of a creature the action cannot be aimed at (two flyers over one hex, both out of reach) met the body of the other, and the refusal spoke of that body: Sword 3's name
// and distance for a tap on Sword 2's name. Where the tap ends in a refusal and it was inside a label (`exact`), the refusal speaks of the label's creature: the nearest label the tap is inside of whose creature `ok(id)` counts
// (alive, on the map, a foe where the action is for foes) and `aim(id)` says cannot be aimed at (so the words are true of it), and which is not the creature the refusal would name (`tapped`) nor the acting hero's own (`self`).
// WORDS ONLY (#1881, settled): this never decides where a tap goes, only whom a refusal that comes anyway is about. Returns the creature's id, or null (the refusal stands as it was).
export function labelBehind(raw, { tapped = null, self = null, ok = () => true, aim = () => false } = {}) {
  if (!raw || raw.block !== undefined || raw.plane) return null;
  return (raw.named ?? []).find((x) => x?.id != null && x.exact && x.id !== tapped && x.id !== self && ok(x.id) && !aim(x.id))?.id ?? null;
}

// #1884 (replay KT24, 17 Dec): where a name takes a tap, is the tap in doubt? An attack goes on the tap itself, and a name drawn over another creature's body took two of five taps meant for that body. The tap is in doubt where the creature
// `takeName` would take it for is not the only one the tap could be for, and the action armed could be aimed at both: the body the ray met (`raw.id`) is another creature the action may take, or, where no body was met, another creature's label is under the
// tap too (the margin of one name against another's, or two names over each other). `raw` is the hit as the renderer made it, before `takeName`; `may(id)`: the name of that creature counts for the armed action (`nameMay`); `aim(id)`: the action can be aimed at it now
// (in reach, not behind a wall); `margin`: as `takeName`. Returns null where one tap is plain, else `{ took, other }`: the creature the tap is taken for and the one it may have been meant for. Pure.
export function nameDoubt(raw, { may = () => true, aim = () => true, margin = true } = {}) {
  if (!raw || raw.block !== undefined || raw.plane) return null;
  const named = (raw.named ?? []).filter((x) => x && may(x.id));
  const took = nameOrBody({ bodyId: raw.id ?? null, bodyFar: raw.far ?? null, named, margin });
  if (took == null || !aim(took)) return null;
  if (raw.id != null) return raw.id !== took && may(raw.id) && aim(raw.id) ? { took, other: raw.id } : null;
  const other = named.find((x) => x.id != null && x.id !== took && (x.exact || margin) && aim(x.id));
  return other ? { took, other: other.id } : null;
}

// #1897: a tap on a creature's height tag is for that creature (`took`), but the tag is drawn over a name, a bar and often another creature's body, and an attack goes on the tap itself. Is the tap in doubt? As `nameDoubt`:
// where the pixel under the tag is also on another creature the armed action may be aimed at now: the body the ray met (`raw.id`), else another creature's label under it (a margin counts only where margins count). `raw` is the hit
// the renderer reports for that point (`hitAt`), `may(id)` and `aim(id)` as in `nameDoubt`. Returns null (one tap is plain) or `{ took, other }`. Pure.
export function tagDoubt(raw, took, { may = () => true, aim = () => true, margin = true } = {}) {
  if (!raw || took == null || !aim(took)) return null;
  if (raw.id != null && raw.id !== took && may(raw.id) && aim(raw.id)) return { took, other: raw.id };
  const other = (raw.named ?? []).find((x) => x && x.id != null && x.id !== took && may(x.id) && (x.exact || margin) && aim(x.id));
  return other ? { took, other: other.id } : null;
}

// #1908 (replay KT28, 17 Dec: a tap on the black of an unrevealed passage walked the party ten hexes to the first revealed floor behind it). A player is never sent the tiles of a place the party has not seen, so the ray of a tap on the
// black passes over empty columns; the march then called the lowest floor of a column "under the finger" at ANY depth below its top (a plane without a bottom), so the ray, sinking as it goes on, came into the side of a revealed yard far
// beyond, below anything drawn. The drawing gives the lowest floor of a column a skirt of 1.5 units (three-build.js `buildTerrain`: `Math.min(-1.5, y - 1.5)`); a floor above another is drawn a slab thick (`SLAB`). A tap means what is drawn under
// the finger: the pick takes a floor only where the ray is inside what is drawn of it, and a ray that comes into no drawn thing meets nothing (the app says so, `TAP_WORDS.void`, the same words as at the edge of the map: nothing tells an unseen
// place from no place). `tops`: the drawn tops of a column's floors, lowest first (after the ceiling has lifted some away); `y`: the ray's height. Returns the index of the highest floor the ray is inside, or -1.
export const SKIRT = 1.5, SLAB = 0.35;
export const drawnBottom = (top, lowest) => (lowest ? Math.min(-SKIRT, top - SKIRT) : top - SLAB);
// `deep`: the lowest floor taken at any depth, as the pick did before #1908 (see `rayMeets`).
export function floorHit(tops, y, deep = false) {
  for (let i = (tops?.length ?? 0) - 1; i >= 0; i--) if (y <= tops[i] && (y >= drawnBottom(tops[i], i === 0) || (deep && i === 0))) return i;
  return -1;
}

// #1908, second round (CI: three-parity): the skirt is not all that is drawn. The face of a drop between two floors of a room goes down to the lower floor (three-build.js `toTop`), a wall stands up from its floor, a door swings, so a ray
// that comes into the side of a floor deeper than the skirt may still be on a drawn face. The pick no longer guesses from numbers: only where the bounded rule met no floor, it asks whether anything is drawn along the ray at all (`rayMeets`
// over the triangles of the terrain, the walls and the doors, as the renderer draws them: a face seen from behind is not drawn). Where something is, the pick is what it was before (`floorHit` with `deep`: a tap on a wall or a cliff is for
// the floor the ray comes down on); where nothing is, it is black under the finger and the tap meets nothing.
// Whether the ray from `eye` along unit `dir` meets a triangle of `arr` (positions at the start of each vertex, `stride` floats apart, three vertices to a triangle, `n` vertices) from its front (counter-clockwise, as Three.js draws a
// FrontSide material) within `far`. The test is Three.js's own `Ray.intersectTriangle` with back faces culled.
export function rayMeets(eye, dir, arr, n, stride = 10, far = 200) {
  if (!arr || !(n >= 3)) return false;
  const [ox, oy, oz] = eye, [dx, dy, dz] = dir;
  for (let v = 0; v + 2 < n; v += 3) {
    const i = v * stride, ax = arr[i], ay = arr[i + 1], az = arr[i + 2];
    const e1x = arr[i + stride] - ax, e1y = arr[i + stride + 1] - ay, e1z = arr[i + stride + 2] - az, e2x = arr[i + 2 * stride] - ax, e2y = arr[i + 2 * stride + 1] - ay, e2z = arr[i + 2 * stride + 2] - az;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    let DdN = dx * nx + dy * ny + dz * nz;
    if (!(DdN < 0)) continue;                    // behind it, or edge-on: not drawn
    DdN = -DdN;
    const qx = ox - ax, qy = oy - ay, qz = oz - az;
    const DdQxE2 = -(dx * (qy * e2z - qz * e2y) + dy * (qz * e2x - qx * e2z) + dz * (qx * e2y - qy * e2x));
    if (DdQxE2 < 0) continue;
    const DdE1xQ = -(dx * (e1y * qz - e1z * qy) + dy * (e1z * qx - e1x * qz) + dz * (e1x * qy - e1y * qx));
    if (DdE1xQ < 0 || DdQxE2 + DdE1xQ > DdN) continue;
    const QdN = qx * nx + qy * ny + qz * nz;      // -sign * diff.n with sign -1
    if (QdN < 0) continue;
    const t = QdN / DdN;
    if (t > 0 && t < far) return true;
  }
  return false;
}

// #1913 (replays KT28 and KT30, 17 Dec): the player taps the hex right in front of the selected hero and the tap is taken for him: his body is drawn over that hex (the hero's head and shoulders stand over the floor behind him), he is selected
// already, so nothing happens, and a second tap opens his sheet. Measured on the flat valley (390x844 touch and 1280x800, camera 22 and 14 away, tilt 0.95 and 0.6, every yaw tried): 22 to 25% of the floor of the hex ahead answered with the hero
// (28 to 36% at the low tilt), and all of that was the upper part of his body: the lower half of the body (foot to waist) is over his own hex at every tilt measured, the head over the next one. So the part of the selected hero's body that stands
// over ANOTHER hex's floor goes to that hex, where it is empty and in reach (`floorOfFriend`); his feet and trunk (`SELF_CORE`, the lower half of the segment from foot to head, a finger wide), his own hex's floor and his drawn name stay his, and a tap on
// his body that meets no other floor selects him as before (#1741, #1820). Since #2418 a tap on the selected creature's figure is always the creature's (a DM or a player lost their place); only the Party walk (`walkSpot`) still asks this. `t` is where the tap falls along the body, 0 at the foot and 1 at the head (the nearest point of the segment); `body`: { x, y, head: { x, y } } as the renderer's `bodyOf` says.
export const SELF_CORE = 0.5;
export function alongBody(at, body) {
  const [x, y] = at ?? [], f = body, h = body?.head;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !f || !h) return null;
  const dx = h.x - f.x, dy = h.y - f.y, len = dx * dx + dy * dy;
  return len ? Math.max(0, Math.min(1, ((x - f.x) * dx + (y - f.y) * dy) / len)) : 0;
}
// Whether the tap on the selected hero's own body is on the part that gives way to the floor behind it: above the trunk, and not on his own drawn name (`named`: the labels under the tap, `self`: his id). Unknown geometry: no, the hero is the tap.
export function headOverFloor(at, body, named = [], self = null) {
  if ((named ?? []).some((n) => n?.id != null && n.id === self && n.exact)) return false;
  const t = alongBody(at, body);
  return t !== null && t > SELF_CORE;
}

// #2090 (dress rehearsal KT53, item 2): a phone gives a figure 22 px either side to the finger, and the gate passage at default zoom is a strip 30 px tall under the leader: a tap on its far end was taken for the hero standing
// there. A finger picks the figure where it is drawn: within FIGURE_SHARE of its height on the screen either side of the line from foot to head (never under FIGURE_MIN_PX, never past the finger's width `body.r`). Further out is
// the margin: the floor under it is meant. A mouse has no margin, and a tap inside the creature's own drawn name is its own. `body`: the renderer's `bodyOf`.
export const FIGURE_SHARE = 0.3, FIGURE_MIN_PX = 10;
export function marginTap(at, body, { named = [], id = null, pointer = null } = {}) {
  const t = alongBody(at, body);
  if (t === null || (pointer !== 'touch' && pointer !== 'pen') || (named ?? []).some((n) => n?.id != null && n.id === id && n.exact)) return false;
  const dx = body.head.x - body.x, dy = body.head.y - body.y;
  return Math.hypot(at[0] - body.x - t * dx, at[1] - body.y - t * dy) > Math.min(body.r ?? Infinity, Math.max(FIGURE_MIN_PX, FIGURE_SHARE * Math.hypot(dx, dy)));
}
// The same finding, for the Party walk: the space a tap walks the party to. Nothing is picked while the walk is armed, so a tap the ray gave to a party member goes to the floor under the finger where that is not one of
// its own spaces (`own(h)`) and the finger is beside the figure or on the part that stands over the floor behind (`headOverFloor`). Elsewhere the hit's own space. Null: beside the figure with no floor under the finger at
// all (the black of a place not shown). `party`: the creature the hit names is of the party.
export function walkSpot(hit, { party = false, body = null, named = [], own = () => false } = {}) {
  if (!hit?.id || !party) return hit?.hex ?? null;
  const beside = marginTap(hit.at, body, { named, id: hit.id, pointer: hit.pointer });
  if (!hit.ground) return beside ? null : hit.hex;
  return !own(hit.ground) && (beside || headOverFloor(hit.at, body, named, hit.id)) ? hit.ground : hit.hex;
}

// #1992 (dress rehearsal, finding 3): a phone tap on a drawn map object that stands beside revealed ground (the Cliff Keep's lowered outer portcullis, tapped from outside: the slab is drawn over ground the party has not seen, where no tile
// is sent) met no tile, so the app said "Nothing there. Tap the ground." and the players had no word for the dark bar in front of them. A tap that met nothing (`hex` null) is taken for the object drawn under the finger, if there is one:
// `objects` are the candidates the card read from the state it shows (`{ id, mid }`: the page point of the middle of the object's cells, the middle of a door's stretch; objects a player is not sent are not among them), `at` is the finger's point
// in the same space and `near` how close it must be. The nearest wins. A tap that met a hex is never taken here (a tap beside a gate is a step towards it). Returns the object's id or null. Pure.
export const OBJECT_NEAR_PX = 40;
export function objectUnderFinger(objects, { hex = null, at = null, near = OBJECT_NEAR_PX } = {}) {
  if (hex || !Array.isArray(at) || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) return null;
  let best = null, bestD = Infinity;
  for (const o of objects ?? []) {
    if (!o?.mid || !Number.isFinite(o.mid.x) || !Number.isFinite(o.mid.y)) continue;
    const d = Math.hypot(o.mid.x - at[0], o.mid.y - at[1]);
    if (d <= near && (d < bestD || (d === bestD && o.id < best))) { best = o.id; bestD = d; }
  }
  return best;
}
// What the card says of an object that offers no use from here (the same finding): the line under its name and state. `door`: it is a door kind of thing, `blocks`: its state blocks movement. A gate is worked from a lever or winch
// elsewhere; the words never say where. Pure.
export function objectWhy({ door = false, blocks = false } = {}) {
  return door ? `${blocks ? 'It bars the way. ' : ''}It is worked from elsewhere.` : 'There is nothing to do with it from here.';
}

// #2009 (dress rehearsal KT47, finding 1): the DM raised the gate and the leader tapped the passage beyond it, ground no tile was sent for: "Nothing there. Tap the ground." The way is open; what is past it is not yet shown. `ways` are the open ways that
// stand next to unsent ground (objectstate.js `waysIntoUnseen`), each `{ id, name, spots }`, `spots` the page points of the way's middle and of the unsent hexes by it; `at` is the finger's point in the same space. The way whose nearest spot is nearest
// the finger and within `near` wins (a room is wide: the reach is wider than a tap on an object's own picture). Returns { id, name } or null. Pure.
export const PAST_NEAR_PX = 260;
export function pastOpenWay(ways, { at = null, near = PAST_NEAR_PX } = {}) {
  if (!Array.isArray(at) || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) return null;
  let best = null, bestD = Infinity;
  for (const w of ways ?? []) {
    const d = Math.min(...(w?.spots ?? []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => Math.hypot(p.x - at[0], p.y - at[1])));
    if (d <= near && (d < bestD || (d === bestD && w.id < best.id))) { best = w; bestD = d; }
  }
  return best && { id: best.id, name: best.name };
}
// What the player is told: the room past it is not shown to them yet, and who can change that.
export const pastWays = (w) => `You have not seen past the ${String(w?.name ?? 'way').toLowerCase()}. Ask the DM.`;

// #2035 (dress rehearsal KT48, finding 1): the same tap where no door or gate stands between the shown floor and what is not shown yet (a passage that runs into a room). `spots` are the page points of the hexes no tile was sent for that touch
// a hex that was (objectstate.js `unsentBeside`); a tap within `near` of one is told what the player can know of it, and who can change it. The words never say whether anything is there: they are the same for a room, solid rock and nothing. '' for any other tap. Pure.
export const PAST_EDGE_WORDS = 'Not seen yet.';
export function pastEdge(spots, { at = null, near = PAST_NEAR_PX } = {}) {
  return pastOpenWay([{ id: 'edge', name: '', spots }], { at, near }) ? PAST_EDGE_WORDS : '';
}

// ---------- #2103 (KT55) ----------
// With nothing armed a phone tap on a foe drawn behind a hero picked the hero: the ray meets the hero's finger-wide cylinder first. A point on the drawn figure itself (as `marginTap` draws it, without
// the finger's margin) of a foe is the foe's, unless it is on the lower half of the picked friend's own figure (`SELF_CORE`: its feet and trunk stay its). `picked`: the creature the tap came to; `along`
// and `under` as the renderer reports them; `body(id)`: its `bodyOf`; `foe(id)`: a living foe of the picked creature. Returns the creature the tap means. Pure.
export const onFigure = (at, body) => alongBody(at, body) !== null && !marginTap(at, body, { pointer: 'touch' });
export function foeFigure(picked, { along = [], under = [], at = null, body = () => null, foe = () => false } = {}) {
  if (!picked || foe(picked)) return picked;
  const mine = body(picked);
  if (onFigure(at, mine) && alongBody(at, mine) <= SELF_CORE) return picked;
  return [...along, ...under].find((id) => id !== picked && foe(id) && onFigure(at, body(id))) ?? picked;
}
// A tap past what the party has been shown names an open way only where that way is really between the hero and the tapped cell (`between(way)`); beside the line, the words name no door. '' where no
// open way is near the finger (`pastOpenWay`): the caller's other words.
export const PAST_FAR_WORDS = 'You have not seen that far. Step closer.';
export function pastWayWords(ways, { at = null, between = () => false } = {}) {
  const way = pastOpenWay((ways ?? []).filter(between), { at });
  if (way) return pastWays(way);
  return pastOpenWay(ways, { at }) ? PAST_FAR_WORDS : '';
}
// At a fight's start: is the creature up on another storey than the one selected, whose ceiling (app.js: its height and 9 ft) would leave the camera away from the fight? Pure.
export const otherStorey = (sel, up) => !!up?.pos && (!sel?.pos || Math.abs((sel.pos.z ?? 0) - (up.pos.z ?? 0)) >= 9);

// ---------- #2108 (KT56) ----------
// A tap on floor not yet seen past an open way walks as far that way as has been shown: of `cells` (where the creature may end a move, by its owner's own state), those on the straight way from `from` to the tapped
// spot `to`, on its own floor, the nearest to `to`. Only a cell nearer than where it stands; null when there is none (`STEP_CLOSER_WORDS`). `G`: the map's grid. Nothing but the viewer's own state goes in. Pure.
export const STEP_CLOSER_WORDS = 'Step closer to see past it.';
export function wayStep(G, from, to, cells) {
  if (!from || !to) return null;
  const a = G.center(from), b = G.center(to), dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  let best = null, near = Math.sqrt(len) - 1e-6, side = Infinity;
  for (const h of cells ?? []) {
    if (Math.abs((h.z ?? 0) - (from.z ?? 0)) > 5) continue;
    const c = G.center(h), t = len ? Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / len)) : 0;
    const off = Math.hypot(c[0] - a[0] - t * dx, c[1] - a[1] - t * dy), d = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (off > G.cornerReach || d > near + 1e-6 || (d > near - 1e-6 && off >= side)) continue;
    best = h; near = d; side = off;
  }
  return best;
}

// #2248: the height the drawing is cut at while the DM picks a door, gate or trap on the map: 9 ft over the floor in view (the selected creature's, `pos`, else `level`, the one the party is on), so
// that a roof stands between the tap and nothing on it, as when a creature walks under one. null when no floor is known (nothing is cut).
export const pickCut = (pos, level) => (pos ? (pos.z ?? 0) + 9 : level ? level.z + 9 : null);

// #2387: the spells of the dead (`target.creature.dead`, Revivify). `isBody`: a creature that lies where it died and may be picked while such an aim is up (not one merged with stone, nor one that vanished).
export const isBody = (e) => !!e?.pos && !!e.dead && !e.melded && !e.vanished;
// Which body a tap means: `bodies` is [{ id, far, drawn, lies }], `drawn`: the finger is on the body as it is drawn; `lies`: the tap met the floor of the hex it lies on; `far`: its distance from the eye.
// A body under the finger goes before one that only shares the hex; of each, the nearest the eye. No living creature is in the list, so none takes the tap from a body. null: no body there.
export function bodyPick(bodies = []) {
  const near = (of) => bodies.filter(of).sort((a, b) => a.far - b.far)[0]?.id ?? null;
  return near((b) => b.drawn) ?? near((b) => b.lies);
}
