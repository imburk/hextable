// #2023: the things of the map that name themselves under a pointer: a wall, a window, a door, a chest. A mouse over one shows its name; a press of 400 ms on a phone does the same (render-three.js `#input`).
// The names come from the map the viewer is given and nothing else: a player's map (view-map.js) has an undiscovered door among its walls, as a wall, and leaves a hidden object out, so neither can be named
// as what it is; an object's own name is already the one players are told (vision.js `nameSent`). Pure: no DOM, no Three.js.
import { objectDef, objectSegment } from './shared/walls.js';

export const WALL_NAMES = { wall: 'Wall', window: 'Window', rail: 'Low wall', curtain: 'Curtain' };

// The words for a thing: "Wall", "Window", "Wooden door (closed)", "Chest (locked)". `tag` is { k: 'wall' | 'object', id } (three-build.js `Builder.mark`). Null where the map holds no such thing.
export function thingName(map, tag) {
  if (!map || !tag) return null;
  if (tag.k === 'wall') { const w = (map.walls ?? []).find((x) => x.id === tag.id); return w ? WALL_NAMES[w.kind] ?? 'Wall' : null; }
  const o = (map.objects ?? []).find((x) => x.id === tag.id), def = o && objectDef(o);
  if (!o) return null;
  const name = o.name ?? def?.name ?? o.def, state = def?.states?.[o.state]?.name;
  return state && state !== name ? `${name} (${state})` : name;
}

// The thing standing in a cell of its own (a chest, a lever, a glyph) where the pointer is over that cell: a finger is wider than a post. `hex` is { q, r, z? } as the renderer's pick gives it; `z` is the floor the pointer met,
// and a thing on another level of the same column is not meant (the tolerance is the height of a step, 5 ft). A door or a window on a cell's edge is not here: the ray meets it.
export function thingInCell(map, hex, G) {
  if (!map || !hex) return null;
  for (const o of map.objects ?? []) {
    if (objectSegment(o, G) || o.at.q !== hex.q || o.at.r !== hex.r) continue;
    const lv = map.levels.find((l) => l.id === o.level), top = (lv?.z ?? 0) + (lv?.tiles?.[`${o.at.q},${o.at.r}`]?.h ?? 0);
    if (hex.z !== undefined && Math.abs(hex.z - top) > 5) continue;
    return { k: 'object', id: o.id };
  }
  return null;
}

// The nearest tagged triangle a ray meets: { tag, t } or null. `arr` is a builder's data (`stride` floats a vertex, position first, three vertices to a triangle, `n` vertices), `marks` its `marks`: a mark owns the
// triangles from its `at` (a vertex number) to the next mark. Either face counts: a wall is seen from both sides. `far` is the ray's reach in drawing units.
export function nearestTag(eye, dir, arr, n, marks, stride = 10, far = 200) {
  if (!arr || !(n >= 3) || !marks?.length) return null;
  const [ox, oy, oz] = eye, [dx, dy, dz] = dir;
  let best = null;
  for (let m = 0; m < marks.length; m++) {
    const tag = marks[m].tag; if (!tag) continue;
    const end = m + 1 < marks.length ? marks[m + 1].at : n;
    for (let v = marks[m].at; v + 2 < end + 0.5; v += 3) {
      const i = v * stride, ax = arr[i], ay = arr[i + 1], az = arr[i + 2];
      const e1x = arr[i + stride] - ax, e1y = arr[i + stride + 1] - ay, e1z = arr[i + stride + 2] - az, e2x = arr[i + 2 * stride] - ax, e2y = arr[i + 2 * stride + 1] - ay, e2z = arr[i + 2 * stride + 2] - az;
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, w = (dx * qx + dy * qy + dz * qz) * inv;
      if (w < 0 || u + w > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > 0 && t < far && (!best || t < best.t)) best = { tag, t };
    }
  }
  return best;
}
