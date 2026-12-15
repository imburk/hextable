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
