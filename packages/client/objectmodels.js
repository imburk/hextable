// The things on the map drawn with a table's own models (docs/specs/model-packs.md, stage M4): doors and gates, and what stands in a hex. Which model a viewer gets for
// a thing is the sheet's to say (`sheetOf`, from that viewer's own view); this module only draws it. buildWalls (three-build.js) decides where a thing is drawn at all
// and hands its place over instead of drawing the slab or the marker: a thing on a level lifted away, in an unexplored part or not yet found is never handed over. A door
// cut down before the camera is handed over with the lowered height as its top, so its model is cut off there.
//
// A file is in metres. A door's: its origin goes on the first end of the door's line and its +X along the line, stretched along X to fit the opening; an opening much
// wider than the piece repeats it. A leaf turns on its hinge and a grille rises by the slab's own values (`swingDoor`, `riseOf`), and what rises above the wall's top (the
// lowered one, where the wall is cut down) is cut off. A node named `frame` (and what hangs under it) stays still. A thing in a hex: its origin is on the floor in the middle of the hex, its front +Z, turned by the
// model's `turn`. A node named `flame` (and what hangs under it) is drawn only while the thing gives light, as bright by night as by day, and casts no shadow. All the
// things of one model are one instanced mesh, so they cost one draw call for each material.
import { UNIT, riseOf } from './three-build.js';
import { modelBudget } from './models.js';

export const METRE = UNIT / 0.3048;       // drawing units for one unit of a file
export const FRAME = 'frame', FLAME = 'flame';
const OUTLINE_MIX = 0.6;
const KEEP = 0.85;              // a model already drawn counts as this much nearer than it is (as `chooseModelled`), so two do not trade places
const NO_CUT = 1e9;             // a thing in a hex is cut off nowhere

// What the models of things may hold of a model cache: on a phone, what the models of the creatures drawn now (`creatures`, bytes) leave free of its memory for models, so
// the two together never pass it and no creature gives up its model for a thing (#2416; before, a fixed quarter, with the rest of the memory often unused). Things past it keep today's drawing.
export const objectBudget = (phone, creatures = 0) => (phone ? Math.max(0, modelBudget(true) - creatures) : Infinity);

// How many copies of a piece `wide` long fill an opening `open` long (same units): one, until a second would be closer to the piece's own length.
export const piecesOf = (open, wide) => Math.max(1, Math.round(open / Math.max(wide, 1e-6)));

// Where each copy of a door's model stands: column-major 4 x 4 matrices from the file's own units to the drawing. `door` is { seg: [p, q] in map feet,
// y0: its foot, h: the leaf's height, grille } as buildWalls hands it over, `wide` the piece's own length in the file, `v` 0 shut to 1 open, `still` the part
// that does not move (a frame).
export function doorMatrices(door, wide, v, still = false) {
  const [p, q] = door.seg, dx = (q[0] - p[0]) * UNIT, dz = (q[1] - p[1]) * UNIT, open = Math.hypot(dx, dz), n = piecesOf(open, wide * METRE);
  const f = still ? 0 : v, turn = door.grille ? 0 : (f * Math.PI) / 2, along = door.grille ? 1 : 1 - 0.2 * f;       // the slab's own swing and shortening
  const a = Math.atan2(dz, dx) + turn, cos = Math.cos(a), sin = Math.sin(a), sx = (open / (n * wide)) * along;
  const y = door.y0 + (door.grille && !still ? riseOf(f, door.h).y : 0);
  return Array.from({ length: n }, (_, i) => [cos * sx, 0, sin * sx, 0, 0, METRE, 0, 0, -sin * METRE, 0, cos * METRE, 0, p[0] * UNIT + cos * sx * wide * i, y, p[1] * UNIT + sin * sx * wide * i, 1]);
}

// Where a thing in a hex stands: column-major 4 x 4 from the file's own units to the drawing. `at` is its place on the floor [x, y, z], `turn` in degrees about +Y.
export function thingMatrix(at, turn = 0, scale = 1) {
  const a = (turn * Math.PI) / 180, k = METRE * scale, cos = Math.cos(a) * k, sin = Math.sin(a) * k;
  return [cos, 0, -sin, 0, 0, k, 0, 0, sin, 0, cos, 0, at[0], at[1], at[2], 1];
}

const VS = `
attribute float aTop; attribute vec4 aTint;
uniform vec3 uLight; uniform vec2 uFog;
varying vec2 vUV; varying float vL; varying float vFog; varying float vUp; varying vec4 vTint;
void main() {
  mat4 m = modelMatrix * instanceMatrix;
  vec4 w = m * vec4(position, 1.0);
  vec3 n = normalize(mat3(m) * normal);
  vL = 0.56 + 0.5 * max(dot(n, uLight), 0.0);
  vUV = uv; vUp = w.y - aTop; vTint = aTint;
  gl_Position = projectionMatrix * viewMatrix * w;
  vFog = clamp((gl_Position.w - uFog.x) / uFog.y, 0.0, 1.0);
}`;
// The lighting, grade and fog of a creature's model (models.js), cut off above the wall's top (`vUp`), with an outline's colour mixed in.
const FS = `
varying vec2 vUV; varying float vL; varying float vFog; varying float vUp; varying vec4 vTint;
uniform vec3 uSky, uGrade, uBase; uniform sampler2D uTex; uniform float uHasTex, uCut, uGlow;
void main() {
  if (vUp > 0.0) discard;
  vec4 t = uHasTex > 0.5 ? texture2D(uTex, vUV) : vec4(1.0);
  if (t.a < uCut) discard;
  vec3 c = mix(t.rgb * uBase * mix(vL, 1.1, uGlow), vTint.rgb, vTint.a) * uGrade;
  gl_FragColor = vec4(mix(c, uSky, vFog * 0.8), 1.0);
}`;

const named = (o) => (typeof o.userData?.name === 'string' ? o.userData.name : o.name);
const under = (o, name) => { for (let x = o; x; x = x.parent) if (named(x) === name) return true; return false; };

// One loaded file made ready: its meshes baked into the file's own space (plain floats, so a quantised file bakes too) and joined by material, the frame's and the
// flame's apart. `wide` is how far it reaches along +X from its origin, `box` what it takes up without its flame. null for a file with nothing to draw.
export function partsOf(THREE, BGU, scene) {
  scene.updateMatrixWorld(true);
  const groups = new Map(), all = new THREE.Box3();
  let wide = 0, flames = false;
  scene.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const src = o.geometry, g = new THREE.BufferGeometry(), count = src.attributes.position.count;
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
      const at = src.attributes[name], out = new Float32Array(count * size);
      if (at) for (let i = 0; i < count; i++) { out[i * size] = at.getX(i); out[i * size + 1] = at.getY(i); if (size === 3) out[i * size + 2] = at.getZ(i); }
      g.setAttribute(name, new THREE.BufferAttribute(out, size));
    }
    g.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: count }, (_, i) => i));
    g.applyMatrix4(o.matrixWorld);
    if (!src.attributes.normal) g.computeVertexNormals();
    g.computeBoundingBox();
    wide = Math.max(wide, g.boundingBox.max.x);
    const material = Array.isArray(o.material) ? o.material[0] : o.material, still = under(o, FRAME), flame = under(o, FLAME), key = `${still}|${flame}|${material.uuid}`;
    if (flame) flames = true; else all.union(g.boundingBox);
    if (!groups.has(key)) groups.set(key, { still, flame, material, list: [] });
    groups.get(key).list.push(g);
  });
  const parts = [...groups.values()].map(({ still, flame, material, list }) => ({ still, flame, material, geometry: list.length > 1 ? BGU.mergeGeometries(list, false) : list[0] }));
  const box = all.isEmpty() ? { x0: 0, x1: 0, z0: 0, z1: 0, y1: 0 } : { x0: all.min.x, x1: all.max.x, z0: all.min.z, z1: all.max.z, y1: all.max.y };
  return parts.length ? { parts, wide, box, flame: flames } : null;
}

// The models of the things on one screen. `plan` says which things are drawn with which loaded file, `place` takes what buildWalls handed over, `draw` sets them.
export class ObjectModels {
  constructor(THREE, uniforms, scene, { budget = Infinity } = {}) {
    this.THREE = THREE; this.u = uniforms; this.scene = scene; this.budget = budget;
    this.models = null; this.held = new Map(); this.sizes = new Map(); this.chosen = new Map(); this.looks = new Map(); this.last = new Map(); this.places = []; this.sig = '';
  }
  has(id) { return this.chosen.has(id); }
  // What buildWalls is told of a thing drawn with a model, or null (today's drawing). A door: true. A thing in a hex, in drawing units: `r` its half width, `top` its
  // height, `flame` whether it has a flame of its own.
  info(id, door = false) {
    const ref = this.chosen.get(id), held = ref && this.held.get(ref);
    if (!held || (door && !(held.wide > 0.05))) return null;
    if (door) return true;
    const k = METRE * this.looks.get(id).scale, b = held.box;
    return { r: (k * (b.x1 - b.x0 + b.z1 - b.z0)) / 4, top: k * b.y1, flame: held.flame };
  }
  // `wanted` is [[object id, ref, { scale, turn, dist }]] from this viewer's sheet; `models` the table's `Models`. The nearest (`dist`) are served first. A file is asked for
  // here (on a phone one at a time, so no more than one past its share is ever held), one past the share is dropped again, and while a thing's new file has not come it
  // keeps the model it had. True when what is drawn changed.
  plan(models, wanted) {
    if (models !== this.models) { this.clear(); this.models = models; }
    const accept = new Set(), near = new Map();
    let total = 0, waiting = false;
    const take = (ref, bytes) => { accept.add(ref); total += bytes; };
    for (const [, ref, how] of wanted) near.set(ref, Math.min(near.get(ref) ?? Infinity, how?.dist ?? 0));
    const rank = (ref) => near.get(ref) * (this.held.has(ref) ? KEEP : 1);
    for (const ref of [...near.keys()].sort((a, b) => rank(a) - rank(b) || this.held.has(b) - this.held.has(a))) {
      const size = this.sizes.get(ref);
      if (size !== undefined && total + size > this.budget) continue;
      if (this.held.has(ref)) { take(ref, size); continue; }
      if (waiting && this.budget !== Infinity) continue;
      const got = models.item(ref);
      if (!got) { waiting ||= models.state(ref) === 'loading'; continue; }
      this.sizes.set(ref, got.entry.bytes);
      if (total + got.entry.bytes > this.budget) { models.drop(ref); continue; }
      const made = partsOf(this.THREE, models.lib.BufferGeometryUtils, got.entry.scene);
      if (!made) continue;
      got.entry.users = (got.entry.users ?? 0) + 1;
      this.held.set(ref, { entry: got.entry, wide: made.wide, box: made.box, flame: made.flame, parts: made.parts.map((p) => ({ ...p, material: this.#material(p.material, p.flame), mesh: null, room: 0 })) });
      take(ref, got.entry.bytes);
    }
    const chosen = new Map(), looks = new Map();
    for (const [id, ref, how] of wanted) {
      const was = this.last.get(id), tooBig = this.sizes.has(ref) && !accept.has(ref);
      const use = accept.has(ref) ? ref : !tooBig && this.held.has(was) ? was : null;
      if (use) { chosen.set(id, use); looks.set(id, { scale: how?.scale ?? 1, turn: how?.turn ?? 0 }); this.last.set(id, use); } else this.last.delete(id);
    }
    for (const id of [...this.last.keys()]) if (!chosen.has(id)) this.last.delete(id);
    const used = new Set(chosen.values());
    for (const ref of [...this.held.keys()]) if (!used.has(ref)) {       // the old model of a thing that waited for its new one goes now
      this.#release(ref);
      if (near.has(ref) && !accept.has(ref)) models.drop(ref);       // one that made way for a nearer one is let go of altogether
    }
    this.chosen = chosen; this.looks = looks;
    const sig = [...chosen].map(([id, ref]) => `${id}:${ref}:${looks.get(id).scale}:${looks.get(id).turn}`).sort().join();
    const changed = sig !== this.sig;
    this.sig = sig;
    return changed;
  }
  #material(src, flame) {
    const THREE = this.THREE, u = this.u;
    return new THREE.ShaderMaterial({
      uniforms: { uLight: u.light, uGrade: flame ? u.flat : u.grade, uFog: u.fog, uSky: u.sky, uTex: { value: src.map ?? null }, uHasTex: { value: src.map ? 1 : 0 }, uGlow: { value: flame ? 1 : 0 },
        uCut: { value: src.alphaTest || (src.transparent ? 0.5 : 0) }, uBase: { value: new THREE.Vector3(src.color?.r ?? 1, src.color?.g ?? 1, src.color?.b ?? 1) } },
      vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide,
    });
  }
  // What buildWalls drew no slab or marker for. A door: { id, seg, y0, h, top, grille, v, outline: [r, g, b] | null }. A thing in a hex: { id, at: [x, y, z], lit }.
  place(places) { this.places = places; }
  // Sets every copy where it is now; `open(door)` is its 0..1. True when something on screen changed.
  draw(open) {
    const rows = new Map(), add = (part, row) => { if (!rows.has(part)) rows.set(part, []); rows.get(part).push(row); };
    for (const p of this.places) {
      const ref = this.chosen.get(p.id), held = ref && this.held.get(ref);
      if (!held) continue;
      if (p.at) {
        const { scale, turn } = this.looks.get(p.id), m = thingMatrix(p.at, turn, scale);
        for (const part of held.parts) if (p.lit || !part.flame) add(part, { m, top: NO_CUT, tint: null });
        continue;
      }
      const v = open(p);
      for (const part of held.parts) for (const m of doorMatrices(p, held.wide, v, part.still)) add(part, { m, top: p.top, tint: p.outline });
    }
    let changed = false;
    for (const held of this.held.values()) for (const part of held.parts) {
      const list = rows.get(part) ?? [], key = list.map((r) => `${r.m.join()};${r.top};${r.tint}`).join('|');
      if (key === (part.key ?? '')) continue;
      part.key = key; changed = true;
      if (list.length > part.room) this.#grow(part, list.length);
      const mesh = part.mesh;
      if (!mesh) continue;
      mesh.count = list.length; mesh.visible = list.length > 0;
      const top = mesh.geometry.attributes.aTop, tint = mesh.geometry.attributes.aTint;
      list.forEach((r, i) => { mesh.instanceMatrix.array.set(r.m, i * 16); top.array[i] = r.top; tint.array.set(r.tint ? [...r.tint, OUTLINE_MIX] : [0, 0, 0, 0], i * 4); });
      mesh.instanceMatrix.needsUpdate = true; top.needsUpdate = true; tint.needsUpdate = true;
      mesh.userData.rev = (mesh.userData.rev ?? 0) + 1;       // for the shadow pass to know it must draw again
    }
    return changed;
  }
  #grow(part, n) {
    const THREE = this.THREE, rev = part.mesh?.userData.rev ?? 0;
    this.#unmesh(part);
    part.geometry.setAttribute('aTop', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
    part.geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, n);
    mesh.frustumCulled = false; mesh.userData.rev = rev;
    if (!part.flame) mesh.layers.enable(1);       // layer 1: it casts a shadow
    part.mesh = mesh; part.room = n;
    this.scene.add(mesh);
  }
  #unmesh(part) {
    if (!part.mesh) return;
    this.scene.remove(part.mesh); part.mesh.dispose(); part.geometry.dispose(); part.mesh = null; part.room = 0;
  }
  #release(ref) {
    const held = this.held.get(ref);
    this.held.delete(ref);
    for (const part of held.parts) { this.#unmesh(part); part.geometry.dispose(); part.material.dispose(); }
    held.entry.users = Math.max(0, (held.entry.users ?? 1) - 1);
  }
  // Puts everything away: no pack, Models off, another table. True when something was drawn.
  clear() {
    const was = this.chosen.size > 0;
    for (const ref of [...this.held.keys()]) this.#release(ref);
    this.models = null; this.sizes.clear(); this.chosen = new Map(); this.looks = new Map(); this.last.clear(); this.places = []; this.sig = '';
    return was;
  }
}
