// Creature models (docs/specs/renderer.md, Decision 4 and stage R12). Two halves.
//
// The first half is pure (it runs in Node under test): which model a creature gets from a theme's model pack, which clip of a model plays
// for a beat, and how big a model is drawn. The second half, `Models` and `Puppet`, needs the vendored Three.js and a browser; render-three.js
// imports this file only when a theme has a model pack and a creature first asks for one, so a page that draws no model never fetches it,
// nor the glTF loader, nor a model.
//
// A model pack is plain data in a theme (themes.js, `models`):
//   { base, rigs: { id: file }, models: { id: { file, rig?, clips: { beat: clip name }, speeds?: { beat: n } } },
//     byId: { monster id: model }, byType: { creature type: model }, byClass: { class word: model } }
// Files are under `base`, which is relative to the page.
import { SIZES } from './shared/content/sizes.js';
import { Builder, UNIT, girth } from './three-build.js';

// ---------- pure ----------

// What plays when a model has no clip for a beat: the first of these it has. No `shoot`: `attack` (the spec); no `die`: `fall`, and the other
// way about; no `run`: `walk`; no `cast`: `attack`, so a spell is at least a gesture. A beat with nothing is not played: the model keeps
// doing what it was, and the renderer does what the pawn does (moves the whole model).
const FALLBACK = { shoot: ['attack'], cast: ['attack'], die: ['fall'], fall: ['die'], run: ['walk'], walk: ['run'], fly: ['walk', 'run'], dodge: [], stand: [], prone: [], hit: [] };

// The clip for a beat from a model's table ({ beat: clip name }), or null. `stand` with no clip of its own is `die` or `fall` played
// backwards, which is what getting up is.
export function clipFor(clips, beat) {
  const find = (b, seen = new Set()) => {
    if (seen.has(b)) return null;
    seen.add(b);
    if (clips?.[b]) return clips[b];
    for (const f of FALLBACK[b] ?? []) { const r = find(f, seen); if (r) return r; }
    return null;
  };
  const own = find(beat);
  if (own) return { name: own, reverse: false };
  if (beat === 'stand') { const d = find('die'); if (d) return { name: d, reverse: true }; }
  return null;
}

// Which model of a pack a creature is drawn with (Decision 4): its monster's id, then its creature type (`typeOf(monster id)`), then the
// character's own `look.model`, then its class; a creature in a form, its form's monster first. null is the pawn. Only a model the pack really has is answered.
export function modelFor(pack, e, typeOf = () => null) {
  if (!pack?.models || !e) return null;
  const has = (id) => (typeof id === 'string' && Object.hasOwn(pack.models, id) ? id : null);
  // A creature in a form (Wild Shape, Polymorph: rules forms.js) is drawn as the form's monster; with no model for it, as the pawn of its
  // new size, never as its own model, so the change can be seen.
  const block = typeof e.form?.block === 'string' ? e.form.block : null;
  if (block) {
    const own = has(pack.byId?.[block]); if (own) return own;
    const type = typeOf(block), byType = type && has(pack.byType?.[type]); if (byType) return byType;
    return null;
  }
  // One character by name (a table's pack: `byName`, its keys lower-case), before anything else; never a creature that is not a character.
  if (e.kind === 'pc' && typeof e.name === 'string' && pack.byName) { const named = has(pack.byName[e.name.toLowerCase()]); if (named) return named; }
  if (e.tpl) {
    const own = has(pack.byId?.[e.tpl]); if (own) return own;
    const type = typeOf(e.tpl), byType = type && has(pack.byType?.[type]); if (byType) return byType;
  }
  const look = has(e.look?.model); if (look) return look;
  if (e.kind === 'pc') for (const w of String(e.cls ?? '').toLowerCase().match(/[a-z]+/g) ?? []) { const c = has(pack.byClass?.[w]); if (c) return c; }
  return null;
}

// The rules' model pack module, once a table's model has needed it (`Models` fetches it to check the file): `strikeOf` picks what an attack plays. null before that, and then no model has lines of its own.
export let packRules = null;

// The pack a table's models are drawn from, made of one viewer's sheet (`sheetOf` in the rules package: `{ models: [{ ref, scale, turn, height, clips, speeds, rig }],
// rigs: [ref], by, objects }`). A model is named by its file's SHA-256 (`ref`), which is also the name of its file for `source`, so a model and a rig mean the same
// thing in every sheet however the sheet numbers them. `base` is empty: nothing here is a URL.
export function emptyPack() { return { base: '', rigs: {}, models: {} }; }
// A model already held keeps its object (a drawn creature holds it); its weapon lines and its second file are brought up to date (a party member may carry a new weapon).
export function addSheet(pack, sheet) {
  const seen = new Set();
  for (const m of sheet?.models ?? []) {
    if (seen.has(m.ref)) continue;
    seen.add(m.ref);
    const rig = m.rig === null || m.rig === undefined ? null : sheet.rigs[m.rig], moves = m.moves === null || m.moves === undefined ? null : sheet.rigs[m.moves];
    const lines = { ...(moves ? { moves } : {}), ...(m.attacks ? { attacks: m.attacks } : {}), ...(m.actions ? { actions: m.actions } : {}), ...(m.phone ? { phone: m.phone } : {}), ...(m.stances ? { stances: m.stances } : {}), ...(m.times ? { times: m.times } : {}) };
    if (rig) pack.rigs[rig] = rig;
    if (moves) pack.rigs[moves] = moves;
    if (!Object.hasOwn(pack.models, m.ref)) { pack.models[m.ref] = { file: m.ref, ...(rig ? { rig } : {}), clips: m.clips, speeds: m.speeds, scale: m.scale, turn: m.turn, height: m.height, ...lines }; continue; }
    const was = pack.models[m.ref];
    for (const k of ['moves', 'attacks', 'actions', 'phone', 'stances', 'times']) delete was[k];
    Object.assign(was, lines);
  }
  return pack;
}
// How long a thing is in the air, in seconds, over `cells` spaces of the map.
export const flightSecs = (cells) => Math.min(0.45, 0.08 + 0.03 * Math.max(0, cells || 0));
// What a clip's times mean for one attack ("Weapon attacks", point 5). `line`: the clip's { hit?, release? } at normal speed; `speed` and `len`: how fast it is
// played and how long that takes; `flies`: what leaves the hand (rules modelpack.js `fliesOf`) or null; `cells`: how far the target is. Returns
// { len, land, release?, flight?, flies? }: `land` is when the number and the hit reaction come, `release` when the thing leaves the hand. null when the
// times say nothing about this attack, which then plays as it did without them. Nothing is past the end of the clip.
export function attackTiming(line, { speed = 1, len = 0, flies = null, cells = 0 } = {}) {
  if (!line || !(len > 0)) return null;
  const at = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(len, v / (speed || 1)) : undefined);
  const hit = at(line.hit), release = at(line.release);
  if (flies && release !== undefined) {
    const flight = Math.min(flightSecs(cells), len - release);
    return { len, release, flight, flies, land: release + flight };
  }
  return hit === undefined ? null : { len, land: hit };
}

// The model the sheet gives a creature: its ref, or null (the theme's pack, then the pawn, decide). Only a model the pack holds is answered.
export const sheetModel = (pack, sheet, id) => { const m = sheet?.models?.[sheet.by?.[id]]; return m && Object.hasOwn(pack.models, m.ref) ? m.ref : null; };

// The model a held item is drawn with: the first of its lines (`itemKeys`, handslots.js) the sheet's `items` has, as a ref; null draws nothing.
export function sheetItem(pack, sheet, keys) {
  for (const k of keys) {
    const at = sheet?.items && Object.hasOwn(sheet.items, k) ? sheet.models?.[sheet.items[k]] : null;
    if (at && Object.hasOwn(pack.models, at.ref)) return at.ref;
  }
  return null;
}

// The shape in the hand while an attack with that item plays (rules `sheetOf`'s `inUse`, #2251): of the same line `sheetItem` answers from, as a ref; null where it has none.
export function sheetUse(pack, sheet, keys) {
  for (const k of keys) {
    const item = sheet?.items && Object.hasOwn(sheet.items, k) ? sheet.models?.[sheet.items[k]] : null;
    if (!item || !Object.hasOwn(pack.models, item.ref)) continue;
    const use = sheet.models[item.inUse];
    return use && Object.hasOwn(pack.models, use.ref) ? use.ref : null;
  }
  return null;
}

// The renderer's swap (#2287). A swing is { loose?, loosed? }: `loose` is when the clip's `release` comes for something thrown or shot, on the renderer's clock.
// Which hand holds the shape in use: the one `side()` names (handslots.js `swingHand`), while a swing plays that has not let go. A phone holds none, and does not ask.
export const usedSide = (swing, phone, side) => (swing && !swing.loosed && !phone ? side() : null);
// True once, at the first frame at or past the release: the plain shape goes back into the hand then, not at the clip's end. Never for a swing with no `loose`.
export const letGo = (swing, now) => !!swing && !swing.loosed && now >= swing.loose && (swing.loosed = true);
// What a hand holds: `get(true)`, the shape in use, in the hand that swings; `get(false)`, the plain one, elsewhere and while the shape's file has not come.
export const handShape = (side, used, get) => (side === used ? get(true) : null) ?? get(false);

// How much a model may hold in memory before one nobody uses is freed (Decision 5): three quarters of renderer.md's 64 and 256 MB.
export const modelBudget = (phone) => (phone ? 48 : 192) * 1024 * 1024;
// What the models creatures are drawn with hold in memory, each file once: `entries` are the loaded entries of their figures and of what is in their hands (an entry still loading, or none, is nothing).
export const bytesOf = (entries) => [...new Set(entries)].reduce((n, e) => n + (e?.state === 'ready' ? e.bytes : 0), 0);
// Every texture a material holds (any property that is a texture: map, normal, emissive, roughness, occlusion, and what the KHR_materials_* extensions add), once each.
export function texturesOf(material, into = new Set()) {
  for (const m of Array.isArray(material) ? material : [material]) {
    if (!m) continue;
    for (const v of Object.values(m)) if (v && v.isTexture) into.add(v);
  }
  return into;
}
// What a loaded model costs the GPU when no `lintGlb` has said (a theme's file): 56 bytes a vertex and each distinct picture of every texture of every material, decoded, with mipmaps.
// A file from a source has its own estimate from `lintGlb` (`stats.gpuBytes`), which `Models` keeps instead.
export function memoryOf(scene) {
  let n = 0; const seen = new Set();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    n += (o.geometry?.attributes?.position?.count ?? 0) * 56;
    for (const t of texturesOf(o.material)) {
      const im = t.image;
      if (im && !seen.has(im)) { seen.add(im); n += Math.round((im.width || 0) * (im.height || 0) * 4 * (4 / 3)); }
    }
  });
  return n;
}
// Frees what a loaded scene holds on the GPU: each geometry, each material and each texture of it, once.
export function freeScene(scene) {
  const geoms = new Set(), mats = new Set(), texs = new Set();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.geometry) geoms.add(o.geometry);
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) { mats.add(m); texturesOf(m, texs); }
  });
  for (const t of texs) t.dispose();
  for (const m of mats) m.dispose?.();
  for (const g of geoms) g.dispose();
}

// How wide a creature's footprint is, in feet, by size: 5, 9, 15 and 19 across for 1, 3, 7 and 12 hexes (Decision 4); on squares a
// Large creature fills 2 by 2 and so on.
const ACROSS = { hex: { large: 9, huge: 15, gargantuan: 19 }, square: { large: 10, huge: 15, gargantuan: 20 } };
// Drawing units per unit of the model: its width to the footprint and its height to the size's height, whichever is smaller. `dim` is
// the model's own { w, h } (the wider of its width and depth, and its height) in its own units, measured standing.
export function fit(dim, size, gridKind = 'hex') {
  const s = SIZES[size] ?? SIZES.medium, across = ACROSS[gridKind]?.[size] ?? 5;
  return (Math.min(across / Math.max(dim.w, 1e-6), s.height / Math.max(dim.h, 1e-6)) || 1) * UNIT;
}

// How far over its foot a creature's name tag and health bar hang, in drawing units (#2425). A pawn's, a marker's and a game figure's: 1.95 by
// its girth `k`, coming down to 0.9 as it tips over (`tilt`, radians). `top` is the height of a pack model as drawn (`modelTop`): the tag follows
// it, no lower than TAG_MIN, and a lying one's is never raised. Under a rider the tag is at the foot; `lift` (a vehicle's deck, a saddle) holds either way.
const TAG_GAP = 0.25, TAG_MIN = 0.6;
export const modelTop = (dim, scale, height = 0) => height * UNIT + dim.h * scale;       // `height`: feet the pack floats it
// #2446: a shape made in code (figures.js) that is Large or more is often lower than a pawn of its size (a horse), and a tag at the pawn's height lay over whoever stood behind it. Its tag goes by its
// own top (`fig.pick.h`), never higher than the pawn's. Null: the pawn's height.
export const shapeTop = (fig, k = 1) => (fig?.pick && k > 1 ? Math.min(fig.pick.h, 1.95 * k - TAG_GAP) : null);
export function tagRise({ carry = false, lift = 0, tilt = 0, k = 1, top = null }) {
  if (carry) return lift;
  const down = Math.min(1, tilt / 0.9), up = top === null ? 1.95 * k : Math.max(TAG_MIN, top + TAG_GAP);
  return lift + up + (Math.min(up, 0.9 * k) - up) * down;
}

// The model address of a file in a pack: `base` is relative to the page, the file to the base.
export const urlOf = (pack, file, page = globalThis.location?.href ?? 'http://localhost/') => new URL(`${pack.base}${file}`, page).href;

// The token a model stands on: the pawn's foot disc (the side's colour), so friend and foe read as they do for a pawn.
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export function makeBase(e, th, G, hue) {       // `hue` (#2450): a hero's own colour
  const b = new Builder(G), k = girth(e, G), col = [...(hue ? rgbOf(hue) : th.sides[e.side] || th.sides.foe), 1];
  b.lathe(0, 0, 0, th.pawn.profile.slice(0, 3).map(([r, y]) => [r * k, y * k]), th.pawn.sides, th.pawn.sides === 4 ? Math.PI / 4 : 0, () => col);
  return b;
}

// The setting: the address (`?models=off|on`) first, then the device preference `hextable.models`, else on.
export function modelsMode(search = '', pref) {
  let q = null;
  try { q = new URLSearchParams(search).get('models'); } catch { /* no address */ }
  const k = q ?? pref;
  return k === 'off' ? 'off' : 'on';
}

// ---------- the browser half ----------

const VS = `
#include <common>
#include <skinning_pars_vertex>
uniform vec3 uLight; uniform vec2 uFog;
varying vec2 vUV; varying float vL; varying float vFog;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 w = modelMatrix * vec4(transformed, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * objectNormal);
  vL = 0.56 + 0.5 * max(dot(n, uLight), 0.0);
  vUV = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
  vFog = clamp((gl_Position.w - uFog.x) / uFog.y, 0.0, 1.0);
}`;
// The same lighting, grade, fog and tint as a pawn (render-three.js): a colour from the picture and the material's colour, one light, the hour's
// grade, a tint for the hit flash and the fade, and the sky mixed in with distance. Colours are written as they are (the renderer does not
// convert them), so a picture is read as it is, with no conversion.
const FS = `
varying vec2 vUV; varying float vL; varying float vFog;
uniform vec3 uSky, uGrade, uBase, uEmit; uniform vec4 uTint; uniform sampler2D uTex; uniform float uHasTex;
void main() {
  vec4 t = uHasTex > 0.5 ? texture2D(uTex, vUV) : vec4(1.0);
  vec3 c = t.rgb * uBase * vL * uTint.rgb * uGrade + uEmit * uGrade;
  gl_FragColor = vec4(mix(c, uSky, vFog * 0.8), t.a * uTint.a);
}`;

const FADE = 0.15;       // seconds to cross from one clip to the next
const LOOPS = new Set(['idle', 'walk', 'run', 'fly']);

// A table's sheet names a file before the table holds it: the DM's browser sends the list first and the files after it, which can take minutes (#2237). After the two
// quick tries a file that could not be fetched is waited for by the clock, so a table where nothing happens asks too: these waits in ms, then once a minute (`#late`).
const WAITS = Object.freeze([10000, 20000, 30000]);
const MINUTE = 60100;       // past the minute `#late` and `#moves` count

// The hands of a figure (docs/specs/model-packs.md, Decision 6): two shapes a side, by the names in the file. The loader takes the dot out of `node.name`
// ("handslotl") and keeps the file's own in `userData.name`, which is the one read here.
const HAND = /^hand_(open|closed)\.([lr])$/;
const fileName = (o) => (typeof o.userData?.name === 'string' ? o.userData.name : o.name);
// The clips that need a hand closed whatever it holds, while they play ("Stances and hands"): both hands for two-handed moves, by the clip's own name.
export const FISTS = Object.freeze({ l: Object.freeze(['BigSlash', 'BigSmash', 'Spear', 'Sweep', 'Staff', 'Bow', 'Crossbow', 'Blowgun', 'Punch']), r: Object.freeze(['Punch']) });
// A clip may turn a `handslot` bone (a weapon swung in the fist) but not move it out of the hand: KayKit's Death_A slides both half a metre away, as if what was held flew off, and the
// game says when a thing is dropped. Those tracks are left out as a model loads; no part of a figure hangs on the bone, so nothing else is changed.
const SLOT_MOVES = /^handslot\.?[lr]\.position$/;
// { l: { open, closed, slot }, r: ... }: the nodes of a loaded figure, each null when the file has none. A name twice in a file: the first is the one.
export function handsOf(scene) {
  const out = { l: { open: null, closed: null, slot: null }, r: { open: null, closed: null, slot: null } };
  scene.traverse((o) => {
    const n = fileName(o), m = HAND.exec(n);
    if (m) out[m[2]][m[1]] ??= o;
    else if (n === 'handslot.l' || n === 'handslot.r') out[n.at(-1)].slot ??= o;
  });
  return out;
}

// One creature's model: a copy of the loaded model with its own skeleton, its own materials (the tint is its own) and its own mixer.
// `root` is what is placed in the scene (render-three.js sets its matrix); `body` is the model inside it, lifted so its feet are on the floor.
// One draw call for each material of a model instead of one for each part (a hero is seven to nine pieces of one material on one skeleton). Parts that share
// a skeleton, a material and a bind matrix, and whose geometries have the same attributes, are joined; any other part is left as it is (nothing is lost).
export function mergeSkinned(THREE, BGU, scene) {
  const parts = [];
  const hands = new Set();      // the hand shapes stay parts of their own (one is shown a side), whatever hangs under them (a shape of two materials is a group)
  scene.traverse((o) => { if (HAND.test(fileName(o))) o.traverse((x) => hands.add(x)); });
  scene.traverse((o) => { if (o.isSkinnedMesh && !hands.has(o) && !Array.isArray(o.material) && !o.geometry.morphAttributes?.position) parts.push(o); });
  const groups = new Map();
  for (const m of parts) {
    const k = [...Object.keys(m.geometry.attributes), !!m.geometry.index, m.skeleton.uuid, m.material.uuid, m.parent.uuid, m.bindMatrix.elements.join(','), m.matrix.elements.join(',')].join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(m);
  }
  let joined = 0;
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const [first] = g, geometry = BGU.mergeGeometries(g.map((m) => m.geometry), false);
    if (!geometry) continue;
    const merged = new THREE.SkinnedMesh(geometry, first.material);
    merged.name = first.name; merged.matrix.copy(first.matrix); merged.matrix.decompose(merged.position, merged.quaternion, merged.scale);
    first.parent.add(merged);
    merged.bind(first.skeleton, first.bindMatrix);
    for (const m of g) { m.parent.remove(m); m.geometry.dispose(); }
    joined++;
  }
  return joined;
}

export class Puppet {
  constructor(THREE, lib, entry, uniforms, pack, def) {
    this.THREE = THREE; this.entry = entry; this.def = def; this.pack = pack; entry.users = (entry.users ?? 0) + 1;
    this.root = new THREE.Group(); this.root.matrixAutoUpdate = false; this.root.matrixWorldAutoUpdate = true;
    this.body = lib.SkeletonUtils.clone(entry.scene); this.body.position.y = -entry.foot;
    this.root.add(this.body);
    this.mats = new Map(); this.tintV = new THREE.Vector4(1, 1, 1, 1); this.meshes = []; this.u = uniforms; this.lib = lib;
    this.body.traverse((o) => { if (o.isMesh) { this.#dress(o); this.meshes.push(o); } });
    // The hands: open and empty until `hold` says otherwise. A side with one shape, or with the hand in the arm's mesh, keeps it.
    this.hands = handsOf(this.body); this.held = { l: null, r: null }; this.handRev = 0;
    this.grasp = { l: false, r: false }; this.clip = null; this.line = null; this.worn = null;       // what `hold` last said of each hand, the clip that plays, the stance's line and the clip of it last started
    for (const side of ['l', 'r']) this.#close(side, false);
    this.mixer = new THREE.AnimationMixer(this.body);
    this.actions = new Map(); this.cur = null; this.curKey = ''; this.base = 'idle'; this.shot = null; this.time = 0; this.heldDown = false;
    this.go('idle', {});
    this.mixer.update(0);
    // What undoes the scale the bones are under (a figure exported in centimetres), standing: an item's metre is then the figure's own.
    this.slotScale = {};
    this.root.updateMatrixWorld(true);
    for (const side of ['l', 'r']) { const n = this.hands[side].slot, v = n ? n.getWorldScale(new THREE.Vector3()) : null; this.slotScale[side] = new THREE.Vector3(1 / (v?.x || 1), 1 / (v?.y || 1), 1 / (v?.z || 1)); }
  }
  #dress(o) {
    const THREE = this.THREE, uniforms = this.u, src = o.material;
    if (!this.mats.has(src)) {
      const emit = src.emissive && src.emissive.getHex() ? src.emissive : null;
      this.mats.set(src, new THREE.ShaderMaterial({
        uniforms: {
          uLight: uniforms.light, uGrade: uniforms.grade, uFog: uniforms.fog, uSky: uniforms.sky, uTint: { value: this.tintV },
          uTex: { value: src.map ?? null }, uHasTex: { value: src.map ? 1 : 0 },
          uBase: { value: emit && !src.map ? new THREE.Vector3(0, 0, 0) : new THREE.Vector3(src.color?.r ?? 1, src.color?.g ?? 1, src.color?.b ?? 1) },
          uEmit: { value: emit ? new THREE.Vector3(emit.r, emit.g, emit.b) : new THREE.Vector3(0, 0, 0) },
        },
        vertexShader: VS, fragmentShader: FS, side: src.side === THREE.DoubleSide ? THREE.DoubleSide : THREE.FrontSide, transparent: this.tintV.w < 1,
      }));
    }
    o.material = this.mats.get(src); o.frustumCulled = false; o.layers.enable(1);       // layer 1: it casts a shadow
    return src;
  }
  #close(side, holding) {
    const h = this.hands[side], closed = holding || FISTS[side].includes(this.clip);
    if (!h.open || !h.closed || h.is === closed) return;
    h.open.visible = !closed; h.closed.visible = closed;
    if (h.is !== undefined) this.handRev++;
    h.is = closed;
  }
  // What one hand does now, at once and in any clip: `closed`, and the held item's model (`id`, its loaded `entry`, its `scale`) or null for none (nothing held, no file for it, or
  // its file has not come). The item is a child of the `handslot` bone, so every clip carries it; its file is in the units of the figure's, whatever scale the bones
  // are under. `half`: turned half round its Y axis (a weapon in the left hand: that bone's X points the other way).
  hold(side, closed, item = null) {
    this.grasp[side] = closed;
    this.#close(side, closed);
    const slot = this.hands[side].slot, was = this.held[side], want = slot ? item : null;
    if ((was?.entry ?? null) === (want?.entry ?? null) && (!was || (was.half === !!want.half && was.scale === (want.scale ?? 1)))) return;
    if (was) this.#drop(side);
    if (want) {
      const THREE = this.THREE, node = this.lib.SkeletonUtils.clone(want.entry.scene), grip = new THREE.Group(), srcs = new Set();
      node.traverse((o) => { if (o.isMesh) { srcs.add(this.#dress(o)); o.renderOrder = this.meshes[0]?.renderOrder ?? 0; } });
      const k = want.scale ?? 1;
      grip.scale.copy(this.slotScale[side]).multiplyScalar(k);
      if (want.half) grip.rotation.y = Math.PI;
      grip.add(node); slot.add(grip); grip.updateMatrixWorld(true);
      want.entry.users = (want.entry.users ?? 0) + 1;
      this.held[side] = { id: want.id, entry: want.entry, half: !!want.half, scale: k, grip, srcs };
    }
    this.handRev++;
  }
  #drop(side) {
    const h = this.held[side], other = this.held[side === 'l' ? 'r' : 'l'];
    if (!h) return;
    this.held[side] = null;
    h.grip.removeFromParent();
    this.#release(h, other);
  }
  // What an item no longer drawn held: its file is used once less, and a material nothing else wears is freed.
  #release(h, other = null) {
    h.entry.users = Math.max(0, (h.entry.users ?? 1) - 1);
    const held = [other, this.held.l, this.held.r];
    for (const m of h.srcs) if (!held.some((x) => x?.srcs.has(m)) && !this.meshes.some((o) => o.material === this.mats.get(m))) { this.mats.get(m)?.dispose(); this.mats.delete(m); }       // two of one weapon share their materials, and a pack may name the figure's own file
  }
  // About `n` points of the figure as it is posed now, in the model's own space ([x, y, z, ...]; what it holds is not counted): where its body is, for a renderer that keeps a lying one in its space (#2416).
  points(n = 160) {
    this.root.updateMatrixWorld(true);
    const back = this.root.matrixWorld.clone().invert(), v = this.root.position.clone(), seen = this.meshes.filter((m) => m.visible), out = [];
    const step = Math.max(1, Math.floor(seen.reduce((t, m) => t + m.geometry.attributes.position.count, 0) / n));
    for (const m of seen) for (let i = 0; i < m.geometry.attributes.position.count; i += step) { m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).applyMatrix4(back); out.push(v.x, v.y, v.z); }
    return out;
  }
  // The same in the pose it lies in, whatever it is doing now: `fallen`, the end of its fall, else its idle pose (a renderer tips that one over). Its own pose is put back.
  restPoints(fallen) {
    const beat = fallen && this.has('die') ? 'die' : 'idle', c = clipFor(this.def.clips, beat), clip = c && this.entry.clips.get(c.name);
    if (!clip) return this.points();
    const kept = (this.rests ??= new Map());
    if (kept.get(beat)?.clip !== clip) {
      const THREE = this.THREE, mixer = new THREE.AnimationMixer(this.body), a = mixer.clipAction(clip);
      a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.play();
      a.time = beat === 'die' && !c.reverse ? clip.duration : 0;
      mixer.update(0);
      kept.set(beat, { clip, pts: this.points() });
      mixer.stopAllAction(); mixer.uncacheRoot(this.body);
    }
    return kept.get(beat).pts;
  }
  has(beat) { return !!clipFor(this.def.clips, beat); }
  hasClip(name) { return this.entry.clips.has(name); }
  // The stance's clip for a beat, where there is one and the figure has it (yet), else null.
  #worn(beat) {
    const name = beat === 'idle' || beat === 'walk' || beat === 'run' ? this.line?.[beat] : undefined;
    return name !== undefined && this.entry.clips.has(name) ? name : null;
  }
  #action(beat) {
    const stance = this.#worn(beat), c = stance !== null ? { name: stance, reverse: false } : clipFor(this.def.clips, beat);
    if (!c) return null;
    const clip = this.entry.clips.get(c.name);
    if (!clip) return null;
    return { a: this.#actionOf(c.name, clip), reverse: c.reverse, clip, speed: (this.def.speeds?.[beat] ?? 1) };
  }
  // The action of a clip, kept by name; one made for an earlier clip of the name (a second file of clips since replaced) is made again.
  #actionOf(name, clip) {
    let a = this.actions.get(name);
    if (a && a.getClip() !== clip) { if (a !== this.cur) a.stop(); a = null; }
    if (!a) { a = this.mixer.clipAction(clip); this.actions.set(name, a); }
    return a;
  }
  // A clip by its own name (a weapon's move), at the speed of `attack`.
  #named(name) {
    const clip = this.entry.clips.get(name);
    if (!clip) return null;
    return { a: this.#actionOf(name, clip), reverse: false, clip, speed: this.def.speeds?.attack ?? 1 };
  }
  // An attack with the clip of this name, once, then the base again; as `once`.
  strike(name) {
    if (this.base === 'die') return 0;
    const len = this.go('attack', { once: true, named: name });
    if (len > 0) this.shot = { beat: 'attack', until: this.time + len };
    return len;
  }
  // A thrown thing leaves this hand (#2245): the held item's node is taken off the bone and handed to the caller, who draws it in the air and calls `done` when it has
  // landed. The hand then holds nothing until `hold` is told again. null when nothing is held there.
  take(side) {
    const h = this.held[side];
    if (!h) return null;
    this.held[side] = null; this.handRev++;
    this.grasp[side] = false; this.#close(side, false);
    h.grip.updateWorldMatrix(true, true);
    const node = h.grip;
    return { node, done: () => { node.removeFromParent(); this.#release(h); } };
  }
  // Starts a clip for a beat, crossing over from the one that plays. `hold`: stay on the last frame. Returns how long it plays, in seconds.
  go(beat, { once = false, hold = false, instant = false, named = null } = {}) {
    const x = named === null ? this.#action(beat) : this.#named(named);
    if (!x) return 0;
    const { a, clip, reverse, speed } = x, THREE = this.THREE;
    const key = `${beat}`;
    if (this.cur && this.cur !== a) { if (instant) this.cur.stop(); else this.cur.fadeOut(FADE); }
    a.reset();
    a.setLoop(once || hold ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = hold || once;
    a.timeScale = (reverse ? -1 : 1) * speed;
    if (reverse) a.time = clip.duration;
    if (instant && hold && !reverse) a.time = clip.duration;
    if (instant || this.cur === a) a.setEffectiveWeight(1); else a.fadeIn(FADE);       // the clip that plays, started again (a second swing): nothing to cross from, and a fade from nothing would show the file's own pose
    a.play();
    this.cur = a; this.curKey = key;
    if (beat === this.base) this.worn = this.#worn(beat);
    this.clip = clip.name;
    for (const side of ['l', 'r']) this.#close(side, this.grasp[side]);
    return clip.duration / speed;
  }
  // The stance for what is held: { idle?, walk?, run? } of clip names, or null for the figure's own. At once on a figure not yet seen; else `update` crosses over to it.
  stand(line) {
    if (this.line === line) return;
    this.line = line;
    if (this.time === 0 && !this.shot && this.base !== 'die' && this.#action(this.base)) { this.go(this.base, { instant: true }); this.mixer.update(0); }
  }
  // What it does while nothing else is asked: 'idle', 'walk', 'run', 'fly' or 'die' (down: it holds the last frame of the fall).
  setBase(beat, instant = false) {
    if (beat === this.base && !instant) return;
    const was = this.base; this.base = beat;
    this.shot = null;
    if (beat === 'die') { this.go('die', { hold: true, instant }); this.heldDown = true; return; }
    if (was === 'die' && !instant && this.has('stand')) {      // getting up: the fall, backwards, then on its feet
      const len = this.go('stand', { once: true });
      this.heldDown = false;
      if (len > 0) { this.shot = { beat: 'stand', until: this.time + len }; return; }
    }
    this.heldDown = false;
    this.go(beat, { instant });
  }
  // A beat that plays once and then the base again (attack, shoot, cast, hit). Not while it is down. Returns its length in seconds.
  once(beat) {
    if (this.base === 'die' || !this.has(beat)) return 0;
    const len = this.go(beat, { once: true });
    if (len > 0) this.shot = { beat, until: this.time + len };
    return len;
  }
  get busy() { return !!this.shot; }
  update(dt) {
    this.time += dt;
    if (this.shot && this.time >= this.shot.until) { this.shot = null; this.go(this.base, {}); }
    else if (!this.shot && this.base !== 'die' && this.#worn(this.base) !== this.worn) { this.worn = this.#worn(this.base); this.go(this.base, {}); this.movedAt = this.time; }      // the stance changed, or its clip has come (`moves`)
    this.mixer.update(dt);
  }
  tint(r, g, b, a) { this.tintV.set(r, g, b, a); for (const m of this.mats.values()) { m.transparent = a < 1; m.depthWrite = true; } }
  place(matrix) { this.root.matrix.fromArray(matrix); this.root.matrixWorldNeedsUpdate = true; this.root.updateMatrixWorld(true); }
  show(v) { this.root.visible = v; }
  // A number that changes when the picture of this model does, for the shadow pass to know it must draw again. Standing and breathing do not count
  // (a table at rest costs nothing there, as for a pawn): a strike, a walk, a hit, a fall or a getting up does, and for a moment after it.
  sig() {
    if (!this.root.visible) return 0;
    return this.#still() + this.handRev * 0.001;      // a hand that opens or closes, an item taken or put away: the shadow is drawn again
  }
  #still() {
    const a = this.cur, down = this.base === 'die' && a && a.time >= a.getClip().duration - 0.001 && a.timeScale > 0;
    if (this.shot || (this.base !== 'idle' && !down)) this.movedAt = this.time;
    return this.movedAt !== undefined && this.time - this.movedAt < 0.4 ? Math.floor(this.time * 20) + 2 : 1;
  }
  dispose() { this.#drop('l'); this.#drop('r'); if (!this.gone) { this.gone = true; this.entry.users = Math.max(0, (this.entry.users ?? 1) - 1); } for (const m of this.mats.values()) m.dispose(); this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.body); this.root.removeFromParent(); }
}

// The models loaded for one theme's pack. `want(id)` starts a load the first time and says whether the model is ready; `onReady` is told
// when one has loaded (or failed, so the pawn is kept for good). Nothing is fetched until `want` is called.
export class Models {
  // `source(file) -> ArrayBuffer` (a table's pack: the DM's store) makes the pack's files come from bytes, not an address; each one passes `lintGlb` before the
  // loader sees it (a file from outside is untrusted). `budget` is the bytes of models held before one nobody uses is freed, least recently used first.
  constructor(THREE, pack, uniforms, { onReady = () => {}, page, source = null, budget = Infinity, now = () => Date.now(), phone = false } = {}) {
    this.phone = phone;          // a phone never asks for a model's second file of clips (`moves`)
    this.now = now; this.THREE = THREE; this.pack = pack; this.u = uniforms; this.onReady = onReady; this.page = page; this.source = source; this.budget = budget; this.tick = 0;
    this.entries = new Map(); this.rigs = new Map(); this.lib = null; this.libP = null;
  }
  #libs() {
    return (this.libP ??= Promise.all([import('./vendor/three/GLTFLoader.js'), import('./vendor/three/SkeletonUtils.js'), import('./vendor/three/BufferGeometryUtils.js')]).then(([g, s, b]) => { this.lib = { GLTFLoader: g.GLTFLoader, SkeletonUtils: s, BufferGeometryUtils: b }; return this.lib; }));
  }
  state(id) { return this.entries.get(id)?.state ?? null; }
  // Asks for a file before it is drawn, once: one freed again to make room is not asked for until a creature holds it.
  ahead(id) { this.asked ??= new Set(); if (!this.asked.has(id)) { this.asked.add(id); this.want(id); } }
  want(id) {
    const def = Object.hasOwn(this.pack.models, id) ? this.pack.models[id] : null;
    if (!def) return false;
    let e = this.entries.get(id);
    if (e && this.#late(id, e)) { this.entries.delete(id); e = undefined; }
    if (e) e.used = ++this.tick;
    if (e?.state === 'ready') this.#moves(def, e);
    if (!e) { e = { state: 'loading' }; this.entries.set(id, e); this.#load(id, def, e).catch((err) => { if (this.gone) return; e.failedAt = this.now(); e.state = 'failed'; e.fetchFailed = !!err?.fetchFailed; e.error = String(err?.message ?? err); this.#again(id, e); this.onReady(id, false); }); }
    return e.state === 'ready';
  }
  // The loader reads a texture inside a model through an image element, not its default (fetching a blob: address, which the page's
  // Content-Security-Policy, `connect-src 'self'`, refuses). A plugin is the loader's own way to change that.
  async #gltf(url) {
    const { GLTFLoader } = await this.#libs(), THREE = this.THREE, loader = new GLTFLoader();
    loader.register((parser) => { parser.textureLoader = new THREE.TextureLoader(parser.options.manager); return { name: 'hextable_texture_loader' }; });
    if (!this.source) return loader.loadAsync(url);
    // A file from the DM's store: its bytes are checked with the pack's own limits first, and only a file that passes is parsed.
    packRules = await import('./shared/modelpack.js');
    const { lintGlb, MODEL_LIMITS } = packRules;
    let bytes;
    try { bytes = await this.source(url); } catch (err) { err.fetchFailed = true; throw err; }
    if (!(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes)) throw new Error('The model file is not on this device.');
    const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const lint = lintGlb(new Uint8Array(buf), MODEL_LIMITS);
    if (!lint.ok) throw new Error(lint.problems[0] ?? 'The model file was refused.');
    return new Promise((resolve, reject) => loader.parse(buf, '', (g) => { g.gpuBytes = lint.stats.gpuBytes; resolve(g); }, reject));
  }
  #file(file) { return this.source ? file : urlOf(this.pack, file, this.page); }
  async #rig(name) {
    if (!this.rigs.has(name)) this.rigs.set(name, this.#gltf(this.#file(this.pack.rigs[name])).then((g) => g.animations, (err) => { this.rigs.delete(name); throw err; }));       // a rig that failed is asked again by the next try
    return this.rigs.get(name);
  }
  // The model's second file of clips (`moves`), on anything but a phone, asked for once the model is drawn: its clips join the model's, and a name the model already has stays the model's own.
  // A later sheet may name another file (the DM loaded the pack again with it mended): what came from the earlier one goes when the new one has come, or at once when there is none.
  // Until it has come, and where it can't be had, an attack plays the closest clip the model itself has. A file that was not there is asked again later (the DM may still be sending it), ten times at most.
  #moves(def, e) {
    const of = def.moves;
    if (this.phone || e.moves === of || e.movesBusy) return;
    const drop = () => { for (const n of e.extra ?? []) e.clips.delete(n); e.extra = new Set(); e.moves = undefined; };
    if (!of) { drop(); return; }
    if (e.movesFailed && (e.movesFailed.of === def.moves) && (e.movesFailed.n >= 10 || this.now() - e.movesFailed.at < (e.movesFailed.n < 3 ? 1500 : 60000))) return;
    e.movesBusy = true;
    this.#rig(of).then((anims) => {
      e.movesBusy = false;
      if (this.gone) return;
      drop();
      for (const c of anims) { c.tracks = c.tracks.filter((t) => !SLOT_MOVES.test(t.name)); if (!e.clips.has(c.name)) { e.clips.set(c.name, c); e.extra.add(c.name); } }
      e.moves = of;
    }, (err) => {
      e.movesBusy = false;
      const n = err?.fetchFailed ? (e.movesFailed?.n ?? 0) + 1 : 10;
      e.movesFailed = { of, n, at: this.now() };
      if (n < 10 && !this.gone) this.#later(n < 3 ? 1600 : MINUTE, () => this.onReady(of, false));       // drawn again, so `want` comes back here
    });
  }
  async #load(id, def, e) {
    const THREE = this.THREE, lib = await this.#libs();
    const [g, rig] = await Promise.all([this.#gltf(this.#file(def.file)), def.rig ? this.#rig(def.rig) : []]);
    if (this.gone) { freeScene(g.scene); return; }       // the table's models were put away while this loaded: what it made goes with them
    const clips = new Map();
    for (const c of [...rig, ...g.animations]) { c.tracks = c.tracks.filter((t) => !SLOT_MOVES.test(t.name)); clips.set(c.name, c); }
    g.scene.traverse((o) => { if (o.isMesh && o.material?.map) o.material.map.colorSpace = THREE.NoColorSpace; });      // read as they are
    mergeSkinned(THREE, lib.BufferGeometryUtils, g.scene);
    // Its size, standing: the box of the idle pose (the file's own pose may be a T).
    const probe = lib.SkeletonUtils.clone(g.scene), holder = new THREE.Group(); holder.add(probe);
    const idle = def.clips?.idle && clips.get(def.clips.idle);
    if (idle) { const m = new THREE.AnimationMixer(probe); m.clipAction(idle).play(); m.update(0); }
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(probe, true), size = box.getSize(new THREE.Vector3());
    e.scene = g.scene; e.clips = clips; e.foot = box.min.y; e.dim = { w: Math.max(size.x, size.z), h: size.y };
    e.bytes = g.gpuBytes ?? memoryOf(g.scene); e.users = e.users ?? 0; e.used = ++this.tick;
    e.state = 'ready';
    this.trim(id);
    this.onReady(id, true);
  }
  // Frees ready models that no creature uses, least recently used first, while what is held passes the budget (`keep` is never freed: the one just loaded).
  trim(keep) {
    let total = 0;
    for (const e of this.entries.values()) if (e.state === 'ready') total += e.bytes;
    if (total <= this.budget) return;
    const idle = [...this.entries].filter(([k, e]) => k !== keep && e.state === 'ready' && !e.users).sort((a, b) => a[1].used - b[1].used);
    for (const [k, e] of idle) {
      if (total <= this.budget) break;
      total -= e.bytes;
      freeScene(e.scene);
      this.entries.delete(k);
    }
  }
  // Frees one loaded model nobody uses, at once (a door's model past the share of a phone's memory that things may take: objectmodels.js).
  drop(id) { const e = this.entries.get(id); if (e?.state === 'ready' && !e.users) { freeScene(e.scene); this.entries.delete(id); } }
  // A file that could not be fetched (the table did not have it yet, the network dropped) is a pawn for now, and is also tried at once when the table gives a new sheet, while it has
  // had fewer than three tries (`#again` asks by the clock). A file the checks refused is not: it is a pawn for the session.
  forgetFailed() {
    for (const [k, e] of [...this.entries]) if (e.state === 'failed' && e.fetchFailed && this.#spend(k)) this.entries.delete(k);
  }
  // A try is spent (three in all for a file, whichever way it is asked again); false when there are none left.
  #spend(id) { this.tries ??= new Map(); const n = (this.tries.get(id) ?? 0) + 1; if (n >= 3) return false; this.tries.set(id, n); return true; }
  // After the quick tries are spent, a file that could not be fetched (a slow link of the DM's, a big pack) is asked for again when the table next draws the creature (each update
  // does, and `#again` sees that it is drawn), at most once a minute and ten times in all. A file `lintGlb` refused never is.
  #late(id, e) {
    if (e.state !== 'failed' || !e.fetchFailed || (this.tries?.get(id) ?? 0) < 2) return false;
    this.slow ??= new Map();
    const l = this.slow.get(id) ?? { n: 0, at: -Infinity }, t = this.now();
    if (l.n >= 10 || t - l.at < 60000 || (e.failedAt !== undefined && t - e.failedAt < 60000)) return false;
    this.slow.set(id, { n: l.n + 1, at: t });
    return true;
  }
  // A file that was not there to be fetched (the DM's browser is still sending it) is asked for again later, with no new sheet and no update needed: two quick tries, then
  // `WAITS`, then once a minute while `#late` has tries left. A file that is truly missing stops being asked for after about ten minutes.
  #again(id, e) {
    if (!e.fetchFailed) return;
    const quick = this.#spend(id);
    this.waited ??= new Map();
    const n = this.waited.get(id) ?? 0;
    let wait = [1500, 5000][(this.tries.get(id) ?? 1) - 1] ?? 5000, drop = true;
    if (!quick) {
      if (n < WAITS.length) { wait = WAITS[n]; this.waited.set(id, n + 1); }
      else if ((this.slow?.get(id)?.n ?? 0) < 10) { wait = MINUTE; drop = false; }       // `#late` lets the entry go, and counts
      else return;
    }
    this.#later(wait, () => {
      if (this.entries.get(id) !== e) return;
      if (drop) this.entries.delete(id);
      this.asked?.delete(id);       // one asked for before it is held (`ahead`) is asked for again
      this.onReady(id, false);
    });
  }
  #later(ms, fn) {
    this.timers ??= new Set();
    const t = setTimeout(() => { this.timers.delete(t); if (!this.gone) fn(); }, ms);
    t.unref?.(); this.timers.add(t);
  }
  // The pack's models are put away (the table was left, the pack taken off, the theme's pack replaced): every model held is freed on the GPU, the retries stop, and a load that
  // ends later frees what it made. No creature may be drawn with one of them afterwards (the renderer drops its puppets first).
  dispose() {
    this.gone = true;
    for (const t of this.timers ?? []) clearTimeout(t);
    this.timers?.clear();
    for (const e of this.entries.values()) if (e.state === 'ready') freeScene(e.scene);
    this.entries.clear(); this.rigs.clear();
  }
  // What is held, in bytes, for the tests and the panel.
  held() { let n = 0; for (const e of this.entries.values()) if (e.state === 'ready') n += e.bytes; return n; }
  // A held item's model for `Puppet.hold`, or null while it loads or when it cannot be had; asking starts the load.
  item(id, half = false) { return this.want(id) ? { id, entry: this.entries.get(id), scale: this.pack.models[id].scale ?? 1, half } : null; }
  spawn(id) {
    const e = this.entries.get(id);
    if (!e || e.state !== 'ready') return null;
    e.used = ++this.tick;
    return new Puppet(this.THREE, this.lib, e, this.u, this.pack, this.pack.models[id]);
  }
  dim(id) { return this.entries.get(id)?.dim ?? null; }
}
