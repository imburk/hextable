// The Three.js renderer (docs/specs/renderer.md, R11): the one renderer (the interface of renderer.js), drawn with the vendored Three.js r187. The hand-written renderer it was ported from, render.js, was deleted in R14 step 2 (#355).
// It is loaded when the kind 'three' is chosen, which is every page but `?renderer=none` (renderer.js imports it dynamically).
// It was written for parity with the old renderer, not as an improvement: the camera, the light and the fog, the shapes and colours, the picking and the beats were the
// old renderer's. Terrain, walls, overlay and pawns are built by three-build.js (pure) into one BufferGeometry per kind and drawn
// with one small ShaderMaterial that does what the old hand-written renderer's shader did (a colour per vertex, one directional light, fog, the hour's
// grade, a tint per draw), so the pictures agree. Picking is still the hex-column march (Decision 8): only the camera ray is Three's.
// Creature models (R12, models.js): a creature with a model in its theme's pack is drawn with it, a pawn while it loads and when it has none. Real shadows (docs/specs/renderer.md, R15): a depth pass from the sun into a shadow map, read by the floors; the blobs
// are drawn when it is off. The governor gives them up before it gives up any pixel ratio.
import * as THREE from './vendor/three/three.module.js';
import { HEX, gridOf, col as cellCol } from './shared/grid.js';
import { STEP_FREE, deckCells, footprint, ground, surfaces, under, waterAt } from './shared/space.js';
import { breathView } from './breath.js';
import { keepNames, numberOf, shortNames, heroColours, isHero, shortRect, shiftIn, tierOf, labelMarks, leaderIds, leadWords, floatY, TIER, onSpot } from './labels.js';
import { symbol, MARK_SYMBOLS } from './symbols.js';       // #2022: the marks of a module's places       // #1945: labelMarks, leaderIds: the lead mark
import { pageRect, edgeNow } from './uiscale.js';       // #1848
import { twoFingers, wellInside, clearOfButtons, AHEAD_FT } from './fromabove.js';       // #2179: two fingers on the map tilt, or pinch and turn
import { barriers, objectBlocks, objectDef, objectSegment } from './shared/walls.js';
import { tileAlongRay, namesUnder, floorHit, rayMeets, isBody, bodyPick } from './tilepick.js';       // #1881: namesUnder
import { fitCamera, ZOOM, USUAL, zoomedBy, ownZoom, bodyBox, bodyInView, inView as pointInView } from './nexttarget.js';       // #1823
import { buildings, insideOf, levelOfPos, markBuildings, riseOf, roomLook } from './floors.js';
import { cheapFx, chooseLights, chooseModelled, createGovernor, fadeStep, lightCap, modelCap, modelRank, shadowLevels } from './governor.js';
// B6: the land, cliff, sea and sky of a map's backdrop (grounds.js) are loaded the first time a map has one, so a page with no backdrop never fetches them.
let GD = null;
// #2111: the shapes of creatures with no model (figures.js, bodyplans.js) are loaded the first time a table has a creature with a stat block; until then it is a pawn.
let FG = null;
const blockOf = (id) => (Object.hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : Object.hasOwn(CONTENT.summons, id) ? CONTENT.summons[id] : undefined);
import { CONTENT } from './shared/content/index.js';
import { Models, addSheet, attackTiming, clipFor, emptyPack, fit, handShape, letGo, makeBase, modelBudget, modelFor, modelsMode, packRules, sheetItem, sheetModel, sheetUse, usedSide, bytesOf, modelTop, shapeTop, tagRise } from './models.js';
import { ObjectModels, objectBudget } from './objectmodels.js';       // #2213, #2220
import { BLOCK, THUMB, LAMP, WARM, growFor, blockBox, planeY, Builder, UNIT, arenaFlashCells, buildEdge, buildDeskLight, buildFlames, buildMist, buildOverlay, barFor, buildTerrain, wellsOf, buildWalls, cutSetFor, deskLights, deskSig, flameSig, girth, lay, lightAt, lightPoints, makeBlob, makePawn, makeShot, makeVeil, mistSig, model, nearestTag, outlineSig, pawnHeight, sightSig, sourceSig, spot, stand, surfY, swingDoor, terrainCells, thingInCell, thingName, tileSig, zoneHexes, zoneLabel, keepOf, shutIn, exploredAt, MIST, MIST_H, yardOf, occluders, shellWall, OPEN, OPEN_GLSL, openedAt, openSteps, hiddenCount, meetsKept, outsideStone, jitter, roofedOver, laidIn, lieOf, downed, liesInSpace, pointsOf } from './three-build.js';

const MARKS = { dying: '✚ Dying', prone: '▼ Prone', dodging: '◆ Dodging', following: '↪ Following', leading: '★ Leading' };
// #2450: the "You" chip over a player's own hero, first of the label's marks (it is one of the words a label never takes away, so other names give way to it).
function youMark(a) {
  const marks = a.el.lastChild, had = marks.querySelector('b.you');
  if (a.you && !had) marks.prepend(Object.assign(document.createElement('b'), { className: 'you', textContent: '▼ You' }));
  else if (!a.you && had) had.remove();
}
// #2450: how wide a word is in a name's own letters, in the label's own pixels. Asked when a label is measured, not every frame.
let pen = null;
function wordWidth(nm, word) {
  pen ??= document.createElement('canvas').getContext('2d');
  pen.font = getComputedStyle(nm).font;
  return pen.measureText(word).width;
}
const TABLE = 'table:';       // a model of the DM's own pack for this table is named so (the theme's are plain ids)
const FLASH = 0.45, SHAKE = 0.5, RETRY_MS = 8000, HOLD_MAX = 4, SLAB = 0.35;
const PLACE_LIT = 2, PLACE_COLOUR = [1, 0.82, 0.25];       // #2055: how long Show on the map lights its place (s), and in what colour
const MELD_SINK = 0.55, MELD_ALPHA = 0.38;       // how plain the marker of a creature merged with stone is drawn
const SECS = { door: 0.5, portcullis: 0.8, region: 0.6, rise: 1.2, sink: 0.6, fall: 0.6, prone: 0.3, stand: 0.4, appear: 0.4, vanish: 0.3, placed: 0.3, drop: 0.6 };
const smooth = (p) => p * p * (3 - 2 * p);
const accel = (p) => p * p;
const tweenAt = (tw, now) => { const p = Math.max(0, Math.min(1, (now - tw.t0) / tw.dur)); return { v: tw.from + (tw.to - tw.from) * (tw.ease ?? smooth)(p), done: p >= 1 }; };
const clock = () => performance.now() / 1000;
const IDLE_MODEL_S = 1 / 15;       // the longest a table with a model on it goes undrawn: its idle breathing plays at this rate when nothing else moves (#1400)
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const SUN = norm([0.45, 0.8, 0.35]);       // the sun of a map with no backdrop (and of `sky: 'day'`): fixed, high in the south-east

// The shader is the old hand-written renderer's, in Three's clothes: the model matrix, the view and projection come from Three.
const VS = `
attribute vec4 aCol;
uniform vec3 uLight, uGrade, uFill; uniform vec4 uTint; uniform float uLit; uniform vec2 uFog;
varying vec4 vCol; varying float vFog;
#ifdef LIGHTS
varying vec3 vLp;
#endif
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
#ifdef LIGHTS
  vLp = w.xyz;
#endif
  vec3 n = normalize(mat3(modelMatrix) * normal);
  float l = mix(1.0, 0.56 + 0.5 * max(dot(n, uLight), 0.0), uLit);
  vCol = vec4(aCol.rgb * uTint.rgb * (l * uGrade + uFill * (uLit * (1.0 - abs(n.y)))), aCol.a * uTint.a);       // uFill: the open sky's light on an upright face, only under a backdrop's sky (else 0)
  gl_Position = projectionMatrix * viewMatrix * w;
  vFog = clamp((gl_Position.w - uFog.x) / uFog.y, 0.0, 1.0);
}`;
// The real lights (S8b): up to four warm points, `uPts` (x, y, z, radius in drawing units) and `uPf` (how strong each is now: the fade and the flicker), one colour `uTorch`. A point warms and brightens what is
// within its radius, falling off with the square of the distance left. Only in a program with LIGHTS defined: a page not on the rule `light` pays nothing, and draws exactly what it drew before.
const LIGHT_FS = `
#ifdef LIGHTS
varying vec3 vLp; uniform vec4 uPts[4]; uniform vec4 uPf; uniform vec3 uTorch;
vec3 lit(vec3 col) {
  float a = 0.0;
  for (int i = 0; i < 4; i++) { float r = uPts[i].w; if (r > 0.0) { float t = clamp(1.0 - distance(vLp, uPts[i].xyz) / r, 0.0, 1.0); a += t * t * uPf[i]; } }
  return col + col * uTorch * min(a, 1.0) * 0.3;
}
#endif`;
const FS = `
varying vec4 vCol; varying float vFog; uniform vec3 uSky;${LIGHT_FS}
void main() {
  vec3 col = vCol.rgb;
#ifdef LIGHTS
  col = lit(col);
#endif
  gl_FragColor = vec4(mix(col, uSky, vFog * 0.8), vCol.a);
}`;
// The see-through pass (#1792): a creature of the party is drawn a second time where something nearer (a wall block, the floor of the level above) hides it, as a screen-door of its own
// colours, so it is never lost behind wall geometry or under a floor. It is opaque (every other pixel is dropped, not blended) so it sorts with the pawns, and it is drawn before them:
// a pawn standing in front of another's silhouette covers it.
const FS_X = `
varying vec4 vCol; varying float vFog; uniform vec3 uSky;
void main() { if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) < 1.0) discard; gl_FragColor = vec4(mix(vCol.rgb, uSky, vFog * 0.8), 1.0); }`;
// Real shadows (R15). The floors read a depth map drawn from the sun: `uSMap` the depths, `uSVP` the sun's matrix, `uSP` = (the size of
// a texel in drawing units, how dark a shadow is, the depth bias, the width of the soft edge in texels). The point is nudged along the
// surface's normal by a texel and a half so a floor does not shadow itself; nine taps, turned a different way at each pixel, make the edge soft.
const SH_VS_DECL = `
#ifdef SHADOWS
varying vec3 vWp, vWn;
#endif`;
const SH_FS = `
#ifdef SHADOWS
varying vec3 vWp, vWn; uniform sampler2D uSMap; uniform mat4 uSVP; uniform vec4 uSP; uniform vec3 uLight;
const vec2 POI[8] = vec2[8](vec2(-0.613392, 0.617481), vec2(0.170019, -0.040254), vec2(-0.299417, 0.791925), vec2(0.645680, 0.493210), vec2(-0.651784, 0.717887), vec2(0.421003, 0.027070), vec2(-0.817194, -0.271096), vec2(-0.705374, -0.668203));
float shadowAt(vec3 wp, vec3 n) {
  float facing = dot(n, uLight);
  if (facing <= 0.02) return 0.0;
  vec3 c = (uSVP * vec4(wp + n * uSP.x * 1.5, 1.0)).xyz * 0.5 + 0.5;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 0.0;
  float fade = smoothstep(0.0, 0.07, min(min(c.x, c.y), min(1.0 - c.x, 1.0 - c.y))) * smoothstep(0.02, 0.3, facing);
  float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec2 texel = 1.0 / vec2(textureSize(uSMap, 0));
  float s = step(texture2D(uSMap, c.xy).r + uSP.z, c.z);
  for (int i = 0; i < 8; i++) s += step(texture2D(uSMap, c.xy + rot * POI[i] * uSP.w * texel).r + uSP.z, c.z);
  return s / 9.0 * fade * uSP.y;
}
#endif`;
const SH_TINT = 'vec3(0.5, 0.55, 0.72)';       // what a full shadow multiplies a floor's colour by (cooler than the light)
const VS_R = VS.replace('varying vec4 vCol;', `${SH_VS_DECL}\nvarying vec4 vCol;`).replace('  gl_Position =', '#ifdef SHADOWS\n  vWp = w.xyz; vWn = n;\n#endif\n  gl_Position =');
const FS_R = `varying vec4 vCol; varying float vFog; uniform vec3 uSky;${SH_FS}${LIGHT_FS}
void main() {
  vec3 col = vCol.rgb;
#ifdef SHADOWS
  col *= mix(vec3(1.0), ${SH_TINT}, shadowAt(vWp, normalize(vWn)));
#endif
#ifdef LIGHTS
  col = lit(col);
#endif
  gl_FragColor = vec4(mix(col, uSky, vFog * 0.8), vCol.a);
}`;
const VS_PIC = `${SH_VS_DECL}
uniform vec2 uFog; varying vec2 vUV; varying float vFog;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
#ifdef SHADOWS
  vWp = w.xyz; vWn = vec3(0.0, 1.0, 0.0);
#endif
  gl_Position = projectionMatrix * viewMatrix * w; vUV = uv; vFog = clamp((gl_Position.w - uFog.x) / uFog.y, 0.0, 1.0);
}`;
const FS_PIC = `varying vec2 vUV; varying float vFog; uniform vec3 uSky, uGrade; uniform sampler2D uTex;${SH_FS}
void main() {
  vec3 col = texture2D(uTex, vUV).rgb * uGrade;
#ifdef SHADOWS
  col *= mix(vec3(1.0), ${SH_TINT}, shadowAt(vWp, vec3(0.0, 1.0, 0.0)));
#endif
  gl_FragColor = vec4(mix(col, uSky, vFog * 0.8), 1.0);
}`;
// #2351: the see-through opening (three-build.js, `openedAt`): a drawing of the map's solid things (terrain, walls, doors, grid, edge, flat shadows, level pictures) takes these words, and drops what is opened.
// They are behind the define OPENING, which is set only while something is opened (`#setOpening`): without it the program is the one drawn before there was an opening, with no `discard` to cost the early depth test.
const openOnly = (words) => `#ifdef OPENING\n${words}\n#endif\n`;
const opening = (vs, fs) => [
  vs.replace('void main() {', `${openOnly('varying vec3 vOpen;')}void main() {\n${openOnly('  vOpen = (modelMatrix * vec4(position, 1.0)).xyz;')}`),
  fs.replace('void main() {', `${openOnly(`varying vec3 vOpen;${OPEN_GLSL}`)}void main() {\n${openOnly('  if (opened(vOpen)) discard;')}`),
];
// The depth pass: only where each triangle lands in the sun's view matters, so there is nothing to colour.
// The only instanced things that cast are the models of the map's things (objectmodels.js): `aTop` flattens a door's shadow caster at the wall's top, as it is cut off there.
const VS_DEPTH = '#include <common>\n#include <skinning_pars_vertex>\n#ifdef USE_INSTANCING\nattribute float aTop;\n#endif\nvoid main() {\n#include <begin_vertex>\n#include <skinbase_vertex>\n#include <skinning_vertex>\nvec4 w = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nw = instanceMatrix * w;\n#endif\nw = modelMatrix * w;\n#ifdef USE_INSTANCING\nw.y = min(w.y, aTop);\n#endif\ngl_Position = projectionMatrix * viewMatrix * w; }';
const FS_DEPTH = 'void main() { gl_FragColor = vec4(1.0); }';

// The shadow setting: the address (`?shadows=on|off|auto`) first, then the device preference `hextable.shadows`, else 'auto'.
// 'auto' is on for a desktop or tablet and off for a phone until the governor sees headroom; 'on' and 'off' are kept.
export const SHADOW_MODES = ['auto', 'on', 'off'];
export function shadowMode(search = '', pref) {
  let q = null;
  try { q = new URLSearchParams(search).get('shadows'); } catch { /* no address */ }
  const k = q ?? pref;
  return SHADOW_MODES.includes(k) ? k : 'auto';
}
// The real-lights setting (S8b): the address (`?lights=on|off`), then the device preference `hextable.lights`, else on. 'off' draws no point of light; the baked light of the ground stays.
export const lightsMode = (search = '', pref) => {
  let q = null;
  try { q = new URLSearchParams(search).get('lights'); } catch { /* no address */ }
  const k = q ?? pref;
  return k === 'off' ? 'off' : 'on';
};
// The camera's ordinary tilt, and the low one a map with a backdrop is first seen with (#2198).
const USUAL_PITCH = 0.95, FIRST_PITCH = 0.47;
// A phone: a touch screen whose shorter side is under 600 CSS pixels. (A tablet is not, and starts with its shadows on.)
export const isPhone = ({ coarse, w, h }) => !!coarse && Math.min(w, h) < 600;
// The follow camera's ease toward its goal (pure: tested in Node). The goal is a point the camera looks at: x and z along the board and `y`, its height in drawing units,
// from the focused creature's place (#1715: a hero on a level at z60 is at y 21, and a camera that looked at 0.6 lost them above the picture). A goal with no `y` (a smoke script's) leaves the height alone.
// Returns true while it still moves; the goal is dropped once it is reached.
// #2198: a `pitchGoal` is the tilt it eases to with them (a turn's framing that comes in from the backdrop's low first look); a player's own turn or tilt drops it.
// #1823: a `distGoal` is how far back it is to stand once the move is done (a turn's framing pulls back to show the foes); it eases as the look-at point does, and a player's own pan or zoom drops it.
export function stepCamera(c, dt) {
  const g = c.goal, k = Math.min(1, dt * 5);
  let moving = false;
  if (c.distGoal != null) {
    c.dist += (c.distGoal - c.dist) * k;
    if (Math.abs(c.distGoal - c.dist) < 0.02) { c.dist = c.distGoal; c.distGoal = null; } else moving = true;
  }
  if (c.pitchGoal != null) {
    c.pitch += (c.pitchGoal - c.pitch) * k;
    if (Math.abs(c.pitchGoal - c.pitch) < 0.005) { c.pitch = c.pitchGoal; c.pitchGoal = null; } else moving = true;
  }
  if (!g) return moving;
  c.x += (g.x - c.x) * k; c.z += (g.z - c.z) * k;
  if (g.y !== undefined) c.y += (g.y - c.y) * k;
  if (Math.hypot(g.x - c.x, g.z - c.z) < 0.02 && (g.y === undefined || Math.abs(g.y - c.y) < 0.02)) { c.goal = null; return moving; }
  return true;
}
// A drag across the board (pixels dx, dy) slides the point the camera looks at, by the same distance on screen whatever its height: the step is the camera's distance from the point, which a look-at that follows the floor keeps true at every level.
export function panBy(c, dx, dy) {
  const k = c.dist * 0.0021; c.goal = null; c.distGoal = null; c.pitchGoal = null;
  c.x -= (Math.cos(c.yaw) * dx + Math.sin(c.yaw) * dy) * k; c.z -= (-Math.sin(c.yaw) * dx + Math.cos(c.yaw) * dy) * k;
}
// The sun's box over the board (pure: tested in Node). `bounds` is the board's extent in drawing units, `focus` where the camera looks,
// `dist` how far away it is, `size` the shadow map's width in texels, `light` the unit vector toward the sun. The box covers the whole
// board if it is small and otherwise the stretch of it that can be on screen, centred on the focus and moved in whole texels so the
// shadows do not crawl as the camera pans. Returns the centre, the half width, the texel's size in drawing units, and the depth range.
export function shadowBox({ bounds, focus, dist, size, light }) {
  const cx = (bounds.x0 + bounds.x1) / 2, cz = (bounds.z0 + bounds.z1) / 2, hb = Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0) / 2 + 1;
  const hs = Math.min(hb, Math.max(14, dist * 1.15)), texel = (2 * hs) / size;
  let c = hs >= hb ? [cx, (bounds.y0 + bounds.y1) / 2, cz] : [focus[0], focus[1], focus[2]];
  if (hs < hb) {
    const r = norm(cross3([0, 1, 0], [-light[0], -light[1], -light[2]])), u = cross3(r, [-light[0], -light[1], -light[2]]);
    const snap = (v) => Math.round(v / texel) * texel, dr = dot3(c, r), du = dot3(c, u);
    c = [c[0] + r[0] * (snap(dr) - dr) + u[0] * (snap(du) - du), c[1] + r[1] * (snap(dr) - dr) + u[1] * (snap(du) - du), c[2] + r[2] * (snap(dr) - dr) + u[2] * (snap(du) - du)];
  }
  const D = hs * 1.3 + (bounds.y1 - bounds.y0) + 8;
  return { centre: c, half: hs, texel, near: 0.5, far: 2 * D, back: D };
}
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// One drawable: a Mesh over a geometry built from a Builder, with its own material (its tint is its own).
// order: draw order among the blended things (the default renderer's order); blend: drawn with alpha and without writing depth.
export class Piece {
  constructor(R, { flat = false, lit = 1, blend = false, offset = false, order = 0, recv = false, cast = false, x = false, lights = false, open = false } = {}) {
    this.R = R; this.x = x; this.geom = null; this.own = true; this.on = true; this.n = 0; this.blend = blend; this.m = null; this.t = null;      // m, t: the last matrix and tint drawn (a frame with no change in them is not drawn again, #1400)
    const shaders = [recv ? VS_R : VS, x ? FS_X : recv ? FS_R : FS], [vertexShader, fragmentShader] = open ? opening(...shaders) : shaders;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { ...(open ? R.u.open : {}), uLight: R.u.light, uGrade: flat ? R.u.flat : R.u.grade, uFill: flat ? R.u.noFill : R.u.fill, uFog: R.u.fog, uSky: R.u.sky, uTint: { value: new THREE.Vector4(1, 1, 1, 1) }, uLit: { value: lit }, ...(recv ? R.u.sh : {}), ...(lights ? R.u.pt : {}) },
      vertexShader, fragmentShader, transparent: blend, depthWrite: !blend && !x, polygonOffset: offset, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    if (x) this.mat.depthFunc = THREE.GreaterDepth;       // drawn only where the depth already there (the nearer thing) is in front of it
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.matrixWorldAutoUpdate = false; this.mesh.renderOrder = order; this.mesh.visible = false;
    if (cast) this.mesh.layers.enable(1);                    // layer 1 is what the sun's camera sees: the things that cast shadows
    if (open) { R.openable.add(this.mat); if (R.opening) this.mat.defines = { ...this.mat.defines, OPENING: '' }; }       // #2351
    if (recv) R.receivers.add(this.mat);
    if (lights) { R.lit.add(this.mat); if (R.lit.on) this.mat.defines = { ...this.mat.defines, LIGHTS: '' }; }       // the real lights (S8b): the terrain and the pawns take them
    R.scene.add(this.mesh);
  }
  #geometry(arr) {
    const g = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer(arr, 10);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(ib, 3, 3));
    g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(ib, 4, 6));
    return g;
  }
  set(builder) { this.#swap(builder.count ? this.#geometry(new Float32Array(builder.d)) : null, true, builder.count); return this; }
  share(piece) { this.#swap(piece.geom, false, piece.n); return this; }        // the same geometry as another piece, which keeps owning it
  // Only `count` vertices from `start` are drawn (a spell's shape appears cell by cell, spellfx.js).
  range(start, count) {
    const g = this.geom; if (!g) return;
    if (g.drawRange.start !== start || g.drawRange.count !== count) { g.setDrawRange(start, count); this.R.dirty = true; }
  }
  #swap(g, own, n) {
    if (this.geom && this.own) this.geom.dispose();
    this.geom = g; this.own = own; this.n = n;
    if (g) this.mesh.geometry = g;
    this.mesh.visible = this.on && n > 0; this.R.dirty = true;
  }
  show(v) { if (this.on !== v) this.R.dirty = true; this.on = v; this.mesh.visible = v && this.n > 0; }
  tint(r, g, b, a) {
    const t = this.t;
    if (!t || t[0] !== r || t[1] !== g || t[2] !== b || t[3] !== a) { this.R.dirty = true; this.t = [r, g, b, a]; }
    this.mat.uniforms.uTint.value.set(r, g, b, a); this.mat.transparent = this.blend || (a < 1 && !this.x); this.mat.depthWrite = !this.blend && !this.x;
  }
  place(m) {
    const o = this.m;
    if (!o) { this.m = m.slice(); this.R.dirty = true; }
    else for (let i = 0; i < 16; i++) if (o[i] !== m[i]) { this.R.dirty = true; for (let j = i; j < 16; j++) o[j] = m[j]; break; }
    this.mesh.matrixWorld.fromArray(m);
  }
  free() { this.R.dirty = true; if (this.geom && this.own) this.geom.dispose(); this.geom = null; this.n = 0; this.R.scene.remove(this.mesh); this.R.receivers.delete(this.mat); this.R.lit.delete(this.mat); this.R.openable?.delete(this.mat); this.mat.dispose(); }
}

// A creature first made in an update that carries its own `moved` path (it walked into the party's view): the first step of that path,
// where its piece starts so that it walks the path forward; null when no such walk comes with it (T262).
// #2018: how a creature's level is said (floors.js `levelOfPos` gives the words). `here` is the level in view, `selected` whether this is the selected creature, `phone` a phone-sized screen.
// The selected creature's level, when it is the level in view, is said once in a corner (`corner`), not on its label. Off a phone: a pill on the label, for a creature on another level. On a phone the pill covered the name and the bar: the level follows the name on the same
// line (`inline`, a creature on another level only), and the selected creature's, when it is the level in view, is said once in a corner (`corner`), not on its label.
export function levelTag({ lvl, here, selected = false, phone = false }) {
  if (!lvl) return { label: '', inline: false, corner: '' };
  const other = lvl.id !== here;
  if (!phone) return { label: other ? lvl.words : '', inline: false, corner: selected && !other ? lvl.words : '' };       // #2358: the selected one's plate lay where a neighbour's name stands
  return { label: other ? lvl.words : '', inline: true, corner: selected && !other ? lvl.words : '' };
}

// #2253 (item 6): on a screen held upright a sea map is first seen from far back (`far`, grounds.js firstDist), and every look at a creature kept that distance. A turn's look comes in to the ordinary
// one while the view still stands there; a zoom of the player's own drops `far` (`zoom`), and a screen held any other way is left alone.
export const standsFar = (cam, far, aspect) => far != null && aspect < 0.8 && Math.abs((cam.distGoal ?? cam.dist) - far) < 0.5;
// #2072: whether a creature's place changed level (5 ft or more up or down: a fall, a stair, a place), for the view to follow it; and whether a place is below the land of the map (its backdrop's, else z 0).
export const levelChanged = (was, is) => !!was && !!is && Math.abs((is.z ?? 0) - (was.z ?? 0)) >= 5;
// #2247: whether a figure's creature is on another level than when it was last drawn, and notes the one it is on now. The figure's own record, not the state drawn before: a hosted table's client
// patches its state in place (patch.js), so that one already holds the new place and a climb or a place by the DM went unseen.
export function newLevel(a, pos) { const was = a.feet; a.feet = pos?.z ?? 0; return was !== undefined && levelChanged({ z: was }, pos); }
export const belowLand = (pos, map) => !!pos && (pos.z ?? 0) < (map?.backdrop?.land?.z ?? 0);
// #2079 (KT53 finding 1): a walk's steps are drawn where each step was taken, so a walk that ends in a fall (onto the rim of a pit) ends at the old height while the creature is already on the floor below.
// `walkEnd(end, w)`: where a creature still walking must be put once its walk is done (`end`, the walk's last step; `w`, its true place), or null when the walk ends there. `drop`: it comes down.
// `restOf(a)`: where a figure will stand once it has done its walk (that place, else its last step, else where it is): what the camera looks at and where a tap finds it.
export const walkEnd = (end, w, eps = 0.01) => (!end || !w || (Math.abs(end.x - w.x) <= eps && Math.abs(end.y - w.y) <= eps && Math.abs(end.z - w.z) <= eps) ? null : { x: w.x, y: w.y, z: w.z, drop: w.y < end.y - eps });
export const restOf = (a) => a.land ?? (a.way.length ? a.way[a.way.length - 1] : a);
// #2072 (KT52 finding 2): the ground an open shell's mist stands on. The outer shell (a map with a backdrop's land) is the buildings on the land: view-map.js shellOf never gives
// one a ground under the land (review of #2072), and the mist stands on the land whatever base it is sent, never as a grey floor at a cellar's height round a hero down there.
// #2077 (look pass 3, item 4): the one cut-away rule. The creature looked at is under cover when, on the map as this screen was sent it, something stands over his own
// column: a floor or roof more than 5 ft above his (a level's tile there), the outer shell's roof more than 5 ft above him, or the rock over him (below the land of a backdrop,
// else below z 0). Under cover, the buildings open and everything more than 9 ft above his floor is cut, under every sight rule (Rooms, Light) and with or without the shell;
// in the open nothing over him is cut and a building nobody is in stays whole (B4). (#2058 cut only under Light, #2072 only on a backdrop map: a cellar or a cave under Rooms
// kept the ground drawn over the hero.)
export function underCover(map, pos) {
  if (!pos || !map) return false;
  const z = pos.z ?? 0, k = cellCol(pos);
  if (belowLand(pos, map)) return true;
  if (map.levels?.some((l) => l.z - z > 5 && l.tiles[k])) return true;
  return !!map.shell?.tiles?.some((t) => t.k === k && t.top - z > 5);
}
// #2077 (look pass 3, item 3): the middle of the keep in drawing units, [x, z], for a phone's first view to look at: the mean of the columns of the outer shell a player
// is sent, else of the columns of the levels over the land (the DM's map), else null.
export function keepMiddle(map) {
  const G = gridOf(map), land = map?.backdrop?.land?.z ?? 0, keys = map?.shell?.tiles?.length ? map.shell.tiles.map((t) => t.k) : [...new Set((map?.levels ?? []).filter((l) => l.z - land > 5).flatMap((l) => Object.keys(l.tiles)))];
  if (!keys.length) return null;
  let x = 0, z = 0;
  for (const k of keys) { const [q, r] = k.split(',').map(Number), w = G.toWorld({ q, r }); x += w.x; z += w.z; }
  return [x / keys.length, z / keys.length];
}
export const shellMistBase = (t, map) => (map?.backdrop?.land ? Math.max(t.base, map.backdrop.land.z ?? 0) : t.base);

// The surfaces of a column a tap may land on: those at or below the ceiling, the test three-build.js uses to hide a level (a floor drawn away must not take the tap meant for the one beneath).
// The DM's own look through the players' eyes (#2032): his desk is sent the whole map and draws all of it; with `?look=players` on the address (or `hextable.look` = players kept in the browser)
// the parts of a building the cut-away opens that the party has not explored are drawn as grey mist, as a player would have them.
const playersLook = () => { try { return new URLSearchParams(globalThis.location?.search ?? '').get('look') === 'players' || globalThis.localStorage?.getItem('hextable.look') === 'players'; } catch { return false; } };
// The top of the shell a creature of the party (or the one the app looks at) is inside, in feet, else null: its column is one of the shell's, and its floor is more than 5 ft under the roof (#2034).
function shellTop(s, selected, yard = null) {
  const sh = s.map.shell;
  if (!sh?.tiles.length) return null;
  const roof = new Map(sh.tiles.map((t) => [t.k, t.top]));
  let best = null, yardTop = null, yardHero = false;
  for (const e of Object.values(s.entities)) {
    if (!e.pos || e.dead) continue;
    const col = cellCol(e.pos), inYard = yard?.has(col);
    if (inYard) yardTop = Math.max(yardTop ?? -Infinity, e.pos.z ?? 0);       // #2034: whoever stands in the yard sets the ceiling, as in keepOf
    if (!(e.side === 'party' || e.id === selected)) continue;
    const top = roof.get(col);
    if (top !== undefined && top - (e.pos.z ?? 0) > 5 && (best === null || top > best)) best = top;
    else if (inYard && e.side === 'party') yardHero = true;
  }
  if (best === null && yardHero) return yardTop;       // #2034: a hero in the yard of the keep is inside its outline: the shell is open to him, to the height of what stands in the yard
  return best;
}
export const pickable = (map, h, ceiling = Infinity, steps = null) => surfaces(map, h).filter((sf) => sf.level.z <= ceiling || steps?.has(`${sf.level.id}:${cellCol(h)}`));       // `steps` (#2331): the lifted level's steps drawn on their own (floors.js `stepsFor`)
// The floor of a column that the ceiling lifts out of the drawing, when a ray at height y (world units) is inside it and the column has no floor that is drawn (#1711): its hex, else null.
export const liftedFloor = (map, h, y, ceiling = Infinity, steps = null) => {
  if (ceiling === Infinity || pickable(map, h, ceiling, steps).length) return null;
  const all = surfaces(map, h);
  for (let i = all.length - 1; i >= 0; i--) { const top = surfY(all[i].z, all[i].tile); if (y <= top && y >= top - SLAB) return { q: h.q, r: h.r, z: all[i].z }; }
  return null;
};
// Whether the ceiling lifts the floor a creature stands on out of the drawing (the same test as a floor's: its level above the ceiling): it is then not drawn, not named and not tapped. A flyer is judged by the floor under it; a creature over no floor is kept.
export const aboveCeiling = (map, e, ceiling = Infinity, steps = null) => {
  if (ceiling === Infinity || !e?.pos) return false;
  const sf = under(map, e.pos);
  return !!sf && sf.level.z > ceiling && !steps?.has(`${sf.level.id}:${cellCol(e.pos)}`);
};
// A hit on a creature also says which hex the ray came down on (`ground`, the same ray with no creature in the way, #1724): a tap beside or behind a token meets the token first, and the app needs the hex to go there.
// `bare` is that second march; a hit that met no creature already is the ground.
export const withGround = (hit, bare) => (hit?.id && bare?.hex ? { ...hit, ground: { q: bare.hex.q, r: bare.hex.r, z: bare.hex.z } } : hit);
// #1800: a tap on a creature that a nearer bit of the ground is drawn over (the rim of the pit it stands in, the step in front of it) meets that ground first, and the app, finding no creature under the
// finger, may take the hex for the wall beside it and strike that. Two pure tests say when the creature is the tap instead. `restsBy`: the ground the ray came down on is the creature's own space or the next to it,
// higher than its feet (only ground above them can hide them: level ground beside a creature is the tap's own) but no more than 10 ft (a floor overhead is the silhouette's business, #1792). `bodyUnder`: the tap is on the creature's drawn body, the segment from foot to head (screen points), within `r` pixels.
export const restsBy = (hex, e, G) => !!hex && !!e?.pos && (hex.z ?? 0) - e.pos.z > 0 && (hex.z ?? 0) - e.pos.z <= 10 && footprint(e, e.pos, G).some((f) => G.dist(f, hex) <= 1);
export function bodyUnder(tap, foot, head, r) {
  const dx = head.x - foot.x, dy = head.y - foot.y, len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, ((tap[0] - foot.x) * dx + (tap[1] - foot.y) * dy) / len)) : 0;
  return Math.hypot(tap[0] - (foot.x + t * dx), tap[1] - (foot.y + t * dy)) <= r;
}
export const firstSeenStep = (events, id) => events.find((ev) => ev.type === 'moved' && ev.id === id && ev.path?.length)?.path[0] ?? null;

export class ThreeRenderer {
  constructor(canvas, labels, theme) {
    this.canvas = canvas; this.labels = labels; this.theme = theme;
    this.three = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.three.autoClear = true; this.three.outputColorSpace = THREE.LinearSRGBColorSpace;      // colours are written as they are, as the old renderer did (no sRGB conversion of the clear colour)
    this.scene = new THREE.Scene(); this.scene.matrixWorldAutoUpdate = false;
    this.camera = new THREE.PerspectiveCamera((0.75 * 180) / Math.PI, 1, 0.3, 200);       // the lens the table has always had: 0.75 rad, near 0.3, far 200
    const V3 = (...a) => ({ value: new THREE.Vector3(...a) });
    this.u = { light: V3(...SUN), grade: V3(1, 1, 1), flat: V3(1, 1, 1), fill: V3(0, 0, 0), noFill: V3(0, 0, 0), sky: V3(0, 0, 0), fog: { value: new THREE.Vector2(60, 34) } };
    this.u.pt = { uPts: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 0)) }, uPf: { value: new THREE.Vector4(0, 0, 0, 0) }, uTorch: V3(...WARM) };       // the real lights (S8b): four points, how strong each is, their one colour
    this.u.open = { uOpenTo: { value: new THREE.Vector4(0, 0, 0, 0) }, uOpenEye: { value: new THREE.Vector4(0, 0, 0, 0) }, uOpenStep: { value: Array.from({ length: OPEN.steps }, () => new THREE.Vector3(0, -1e6, 0)) } };       // #2351: the see-through opening
    this.openable = new Set(); this.opening = false; this.prepared = '';       // the materials that can be opened, whether they are now (OPENING), and which shadows and lights the opened programs were compiled ahead for
    this.peek = { r: 0, want: false, key: '', n: 0, at: 0, seen: 0, o: null };       // #2351: its radius now, whether the hero is hidden, what that was last judged from, and the opening as drawn
    this.lit = new Set(); this.lit.on = false;       // the materials that take them, and whether their program has LIGHTS defined now
    this.u.sh = { uSMap: { value: null }, uSVP: { value: new THREE.Matrix4() }, uSP: { value: new THREE.Vector4(0.02, 0.85, 0.01, 4) } };       // what the floors read the shadow map through
    this.receivers = new Set(); this.sh = { on: false, size: 0, rt: null, cam: null, mat: null, key: '', calls: 0, passes: 0 }; this.bounds = { x0: -10, x1: 10, z0: -10, z1: 10, y0: 0, y1: 4 };
    this.images = new Map(); this.picMeshes = []; this.onPicture = null; this.assetUrl = null;
    this.bars = []; this.barZ = 0; this.pins = []; this.pinZ = 0;
    const o = (order, extra) => ({ flat: true, lit: 0, blend: true, order, ...extra });
    this.terrain = new Piece(this, { recv: true, lights: true, open: true }); this.wallMesh = new Piece(this, { cast: true, open: true }); this.doorMesh = new Piece(this, { cast: true, open: true });
    this.grid = new Piece(this, o(10, { offset: true, open: true })); this.shadows = new Piece(this, o(11, { offset: true, open: true })); this.overlay = new Piece(this, o(13, { open: true }));
    this.mist = new Piece(this, o(12)); this.mistKey = '';       // a lasting spell's terrain (fog, Grease, Darkness, Silence): built when `mistSig` changes, not every update (three-build.js, `buildMist`)
    this.reachLine = new Piece(this, o(15, { open: true }));       // the reach's edge and the path to the pointer (three-build.js, `rim`)
    this.overlayX = new Piece(this, o(13)); this.overlayX.mat.depthTest = false;       // the faint outlines of a flyer's plane and column, drawn through walls and floors (three-build.js, `through`)
    this.colEls = [];
    this.trace = new Piece(this, o(13, { offset: true })); this.traceEls = []; this.lastSeen = []; this.traceKey = '';       // last-seen markers (lastseen.js): rings on the ground, and their labels
    try { document.fonts?.ready.then(() => { for (const a of [...this.actors.values(), ...this.areaEls]) a.box = null; this.dirty = true; }); } catch { /* no font set: the sizes stay as measured */ }       // #1845: label sizes are measured again when the fonts have come
    this.areaLine = new Piece(this, o(13, { offset: true })); this.areas = []; this.areaEls = []; this.areaSig = '[]';       // #2125: the shop areas' outlines and their names (`setAreas`)
    this.edge = new Piece(this, o(14, { open: true })); this.edgeId = null; this.edgeBase = 0; this.edgeFx = { phase: 'on', t0: 0 }; this.sinkFx = null; this.anim = 0;
    this.flash = new Piece(this, { flat: true, lit: 0, blend: true, order: 15 }); this.flashAt = null;       // a refused move lights the border cells nearest it (the page event `hextable-arena-flash`, from app.js)
    this.placeLight = new Piece(this, { flat: true, lit: 0, blend: true, order: 16 }); this.placeLight.mat.depthTest = false; this.placeAt = null; this.placeLit = null;       // #2055: the place `lookAt` shows: its light ({ map, t0 }) and, while the app's ceiling is its, { col, z }
    this.onFlash = (ev) => this.#flashEdge(ev.detail); window.addEventListener('hextable-arena-flash', this.onFlash);
    // #2245: the app asks when an attack's blow lands, and says that waiting is over, by page events: a renderer that does not listen answers nothing.
    this.onTimes = (ev) => { ev.detail.times = this.attackTimes(ev.detail.ev, ev.detail.state); }; window.addEventListener('hextable-attack-times', this.onTimes);
    this.onUnwait = () => { this.fx?.clear(); this.unwait(); }; window.addEventListener('hextable-unwait', this.onUnwait);
    // R9: spell shapes and trap effects (spellfx.js), fetched once the table is up, as the grounds are; until then nothing is drawn for them.
    this.fx = null;
    import('./spellfx.js').then((m) => { if (this.dead) return; this.FX = m; this.fx = m.createEffects({ piece: () => new Piece(this, { flat: true, lit: 0, blend: true, offset: true, order: 15 }) }); }).catch(() => {});
    this.figs = new Map();       // #2111: the shapes drawn now, one geometry for all creatures that look alike
    this.actors = new Map(); this.models = null; this.tbl = null; this.capSet = new Set(); this.capAt = 0; this.modelMode = modelsMode(location.search, (() => { try { return JSON.parse(localStorage.getItem('hextable.models')); } catch { return null; } })());
    this.floorData = []; this.cutSig = ''; this.cutYaw = null; this.wallsDirty = false; this.cutLookKey = null; this.cutLook = null; this.cutState = null;       // B4: the selected creature's room, and each run's cut state (hysteresis)
    this.doors = new Map(); this.doorInfo = new Map(); this.seenRegions = null; this.veils = new Map(); this.ghosts = []; this.fell = new Set(); this.now = clock();
    this.flames = new Piece(this, { flat: true, lit: 0, order: 6 }); this.desk = new Map(); this.deskKey = '';       // the DM's desk under the rule light: rings and a flame on each bearer of a light (three-build.js, `buildDeskLight`)
    this.shell = new Piece(this, { cast: true }); this.shellKey = ''; this.shellMarks = []; this.shellOpen = false;       // #2034: the outside of a building nobody has been shown the inside of (`map.shell`)
    this.flameKey = '';       // a flame on each lit map object (three-build.js, `buildFlames`)
    this.reduced = (() => { try { return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();
    this.lightsMode = lightsMode(location.search, (() => { try { return JSON.parse(localStorage.getItem('hextable.lights')); } catch { return null; } })());
    this.lights = { pts: [], chosen: new Set(), fade: new Map(), flickAt: 0, held: new Set() };       // S8b: the sources the view sends now, the ones that are real lights, and how strong each is
    this.blobGeom = new Piece(this, o(12)); this.blobGeom.show(false); this.#makeBlob();
    this.ceiling = Infinity; this.appCeiling = Infinity;       // `ceiling` is what is drawn (#2032: the app's, unless a building nobody is in is closed); `appCeiling` is what the app asked for
    this.bld = null; this.keep = null; this.bldSig = ''; this.yard = null; this.shellCut = { cols: new Set(), walls: new Set(), key: '' }; this.open = new Set(); this.grey = null; this.greySig = ''; this.playersLook = playersLook();
    this.cam = { x: 0, y: 0.6, z: 0, yaw: 0.5, pitch: USUAL_PITCH, dist: 22, goal: null, yawGoal: null }; this.turns = 0; this.hand = 0; this.handAt = 0; this.look = null;      // turns: manual turns of the view so far (keyboard.md: a manual turn suspends following); hand: the player's own pans, zooms and turns so far, handAt: where it stood at the last look the app chose (`frame`, `focus`: #1837); look: the middle that look went to
    this.hl = { move: [], path: [], area: [], range: [], areaBad: false, targets: [], allies: [], selected: null, turn: null, column: null, plane: null };
    this.G = HEX;                             // the grid the map is drawn on (gridOf(map) once there is one)
    this.state = null; this.terrainKey = ''; this.floaters = []; this.shots = []; this.inset = 0;
    this.onTap = () => {}; this.onHover = () => {}; this.onPoint = null; this.onDrag = null;
    this.#input();
    this.phone = isPhone({ coarse: window.matchMedia?.('(pointer: coarse)').matches, w: screen.width, h: screen.height });
    this.shMode = shadowMode(location.search, (() => { try { return JSON.parse(localStorage.getItem('hextable.shadows')); } catch { return null; } })());
    this.#ladder();
    this.onShadows = (ev) => this.setShadows(ev.detail);          // the Settings tab says so (settings.js), for it has no other way to this renderer
    window.addEventListener('hextable-shadows', this.onShadows);
    this.onLights = (ev) => this.setLights(ev.detail);          // the Settings tab says so, when it has the control
    window.addEventListener('hextable-lights', this.onLights);
    this.onModels = (ev) => this.setModelsMode(ev.detail);          // Setup's Models setting (settings.js)
    window.addEventListener('hextable-models', this.onModels);
    // B6 (buildings-look.md, Decision 3): the backdrop's land, cliff, sea and sky (grounds.js), and whether the scenery moves (Setup's "Moving scenery").
    this.u.horizon = V3(0.74, 0.83, 0.9); this.u.zenith = V3(0.25, 0.47, 0.76); this.u.sun = V3(1, 0.93, 0.8); this.u.time = { value: 0 }; this.u.cloud = { value: 1 };
    this.u.invVP = { value: new THREE.Matrix4() }; this.u.eye = V3(0, 0, 0);
    this.gr = { sig: '', data: null, meshes: [], land: [], sea: null, sky: null, t0: clock(), moving: false };
    // The stored choice and the address's, read by grounds.js `sceneryMode` once the module is loaded (#groundsStep); a choice made in Setup replaces them.
    this.sceneryMode = null; this.sceneryAsked = [location.search, (() => { try { return JSON.parse(localStorage.getItem('hextable.scenery')); } catch { return null; } })()];
    this.onScenery = (ev) => { if (['auto', 'on', 'off'].includes(ev.detail)) { this.sceneryMode = ev.detail; this.dirty = true; } };
    window.addEventListener('hextable-scenery', this.onScenery);
    this.onUi = () => { this.room = null; for (const a of this.actors.values()) a.box = null; };          // the size of text and panels changed (uiscale.js): every label is measured again
    window.addEventListener('hextable-ui', this.onUi);
    this.frameTimes = []; this.drawCalls = 0; this.dead = false;
    this.dirty = true; this.renders = 0; this.sig = ''; this.drawnAt = 0;      // dirty: something drawn has changed since the last render (Piece sets it on a real change; every path that changes the scene without a Piece sets it too)
    this.onWake = () => { this.dirty = true; };
    canvas.addEventListener('webglcontextrestored', this.onWake); document.addEventListener('visibilitychange', this.onWake);
    let cw = 0, ch = 0;
    this.ro = new ResizeObserver(() => { if (canvas.clientWidth !== cw || canvas.clientHeight !== ch) { cw = canvas.clientWidth; ch = canvas.clientHeight; this.gov.reset(); } this.#resize(); }); this.ro.observe(canvas);
    this.#resize();
    if (canvas.clientWidth / canvas.clientHeight < 0.8) this.cam.dist = USUAL.upright;
    let last = performance.now();
    const loop = (t) => {
      if (this.dead) return;
      const ms = t - last;
      const drew = this.#frame(Math.min(0.05, ms / 1000)); last = t;
      if (drew) this.#measure(ms, t / 1000);       // a frame not drawn says nothing of how fast the device draws
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  // ---------- public ----------
  // Where a creature's pawn is drawn: at its space, or, merged with stone (Meld into Stone, `melded`), sunk into the wall at the point it went into (feet on the map, as the engine keeps it).
  #sunk(e, map) {
    const m = e.melded, G = this.G;
    const lv = map.levels.find((l) => l.id === m.level), c = G.cell(m.x, m.y), w = G.toWorld(c), n = G.toWorld({ q: c.q + 1, r: c.r }), cf = G.center(c), nf = G.center({ q: c.q + 1, r: c.r });
    const k = Math.hypot(n.x - w.x, n.z - w.z) / (Math.hypot(nf[0] - cf[0], nf[1] - cf[1]) || 1);       // drawing units in a foot
    return { x: w.x + (m.x - cf[0]) * k, y: stand(map, { q: c.q, r: c.r, z: lv?.z ?? e.pos.z }).y - MELD_SINK, z: w.z + (m.y - cf[1]) * k };
  }
  // What is fading or falling is ended first: it is drawn with the old theme's geometry, which is freed below.
  setTheme(theme) { this.dirty = true; this.theme = theme; this.fx?.clear(); this.#finish(false); const old = this.figs; this.figs = new Map(); this.#dropModels(); this.#makeBlob(); this.terrainKey = ''; this.mistKey = ''; this.shellKey = ''; this.gr.sig = '\u0000'; for (const a of this.actors.values()) a.key = ''; if (this.state) this.setState(this.state, []); for (const f of old.values()) f.piece.free(); }

  setState(state, events = [], opt = {}) {
    for (const a of this.actors.values()) { const r = restOf(a); a.was = { x: r.x, y: r.y, z: r.z }; }       // #2306: where each stood before this state (`#keepUp`)
    this.dirty = true;
    const prev = this.state, now = (this.now = clock());
    const snap = !!opt.instant || !prev || prev.map.id !== state.map.id || events.some((e) => e.type === 'map' || e.type === 'mapEdit' || e.type === 'undone' || e.type === 'redone');
    const idsOf = (type) => new Set(events.filter((e) => e.type === type && e.id !== undefined).map((e) => e.id));
    if (snap) { this.#finish(false); this.unwait(); }       // an undo or an urgent update: nothing keeps waiting for a blow
    if (snap) for (const a of this.actors.values()) a.swing = null;       // #2251: and the hands are as the state says, not as the swing had them
    this.state = state; this.G = gridOf(state.map);
    this.#recap();
    const want = lightAt(state.clock ?? 480);
    this.tod = { goal: want, now: this.tod?.now ?? want };
    this.#syncEdge(events, snap, now);
    this.#syncDoors(events, snap, now);
    this.#syncVeils(events, snap, now);
    this.#keep(); this.#buildShell();
    this.#syncGrounds();
    this.#planObjects();
    const tk = `${state.encounter?.id ?? 0}:${state.map.id}:${state.map.levels.map((l) => Object.keys(l.tiles).length).join()}:${tileSig(state.map)}:${barriers(state.map).sig}:${state.map.regions.map((r) => (r.revealed ? 1 : 0)).join('')}:${this.ceiling}:${this.stepKey ?? ''}:${this.greySig}:${this.#pictureSig()}:${sightSig(state.sight)}:${sourceSig(state.map, state.sight, state.entities)}:${outlineSig(state.map)}:${GD && state.map.backdrop ? 'rock' : ''}`;
    this.#fetchPictures();
    const wk = wellsOf(state.map, state.entities, this.ceiling).map((p) => `;${p.q},${p.r},${p.z}`).join('');       // #2289: whoever is down a stair shapes the rock too
    if (tk + wk !== this.terrainKey) { this.terrainKey = tk + wk; this.#buildTerrain(); }
    else if (this.wallsDirty) { this.wallsDirty = false; this.#buildWalls(true); }
    const fk = `${flameSig(state.map)}|${this.ceiling}|${this.greySig}|${this.things?.sig ?? ''}`;
    if (fk !== this.flameKey) { this.flameKey = fk; this.flames.set(buildFlames({ map: state.map, ceiling: this.ceiling, mist: this.grey, models: this.#modelled() })); }
    this.#recapLights(); this.#syncDesk();
    const removed = new Set([...idsOf('removed'), ...idsOf('vanished')]), appeared = new Set([...idsOf('spawned'), ...idsOf('revealed'), ...idsOf('placed')]);
    this.fell = idsOf('fell');
    for (const [id, a] of this.actors) if (!state.entities[id]) {
      if (!snap && removed.has(id) && !a.unseen) { this.#ghost(a, { t0: now, dur: SECS.vanish, el: a.el, label: true }); a.piece.show(false); }      // a removed creature fades out
      else { a.el.remove(); a.piece.free(); }
      a.blob.free(); a.xray.free(); a.dying?.piece.free(); this.#landAll(a); a.pup?.dispose();
      this.actors.delete(id);
    }
    const leaders = leaderIds(state), words = shortNames(state), hues = heroColours(state);       // #1945: who leads the party, once for all the labels; #2450: the heroes' short names and colours
    let climbed = false;                    // #2247: the creature looked at is on another level than it was drawn on
    for (const e of Object.values(state.entities)) {
      let a = this.actors.get(e.id);
      const w = e.melded ? this.#sunk(e, state.map) : spot(state.map, e, e.pos), calm = snap || !!e.hidden;
      if (!a) {
        const el = document.createElement('div');
        el.className = 'label'; el.innerHTML = '<span></span><small class="lvl" hidden></small><button type="button" class="alt" hidden></button><div class="bar"><i></i></div><div class="breath" hidden role="img"><i></i></div><em class="marks"></em>';
        // The height tag of a creature off the ground (fly-swim-control.md): a tap on it asks the app for the column of heights. The renderer only says which tag (a page event, as the arena flash is).
        el.querySelector('.alt').addEventListener('click', (ev) => { ev.stopPropagation(); window.dispatchEvent(new CustomEvent('hextable-height-tag', { detail: { id: e.id, at: [ev.clientX, ev.clientY], pointer: ev.pointerType || (ev.detail ? 'mouse' : 'keyboard') } })); });       // #1897: with the kind of pointer, for the app's choice between the column and a tap on the creature
        this.labels.append(el);
        a = { piece: new Piece(this, { order: 5, cast: true, lights: true }), xray: new Piece(this, { order: 4, x: true, offset: true }), blob: new Piece(this, { flat: true, lit: 0, blend: true, order: 12, offset: true }).share(this.blobGeom), ...w, yaw: 0, way: [], el, key: '', fade: 1 };
        const walk = calm ? null : firstSeenStep(events, e.id);
        if (walk) { Object.assign(a, spot(state.map, e, walk)); a.fade = 0; a.fadeTw = { from: 0, to: 1, t0: now, dur: SECS.appear }; }       // it walks in from the first step sent, fading in there, not held (T262)
        else if (!calm) { a.fade = 0; a.hold = true; a.holdAt = now; }
        this.actors.set(e.id, a);
      }
      if (newLevel(a, e.pos) && e.id === this.hl?.selected) climbed = true;
      a.above = aboveCeiling(state.map, e, this.ceiling, this.steps) || this.#shut(e);       // on a floor the ceiling lifts away, or in a closed building or a part nobody has explored: not drawn, not named, not picked
      a.unseen = !!e.hidden; a.melded = !!e.melded; a.party = e.side === 'party' && !e.dead && !e.hidden && !e.melded; a.lvl = state.map.levels.length > 1 && !e.dead && !a.above ? levelOfPos(state.map, e.pos) : null; a.roofed = state.map.levels.length > 1 && !a.party && roofedOver(state.map, e, this.ceiling);       // #1792: a party creature is shown through what hides it; a creature on a level of a many-levelled map knows which
      if (snap) a.lift = undefined;
      if (a.hold && (calm || appeared.has(e.id))) { a.hold = false; if (calm) a.fade = 1; else a.fadeTw = { from: 0, to: 1, t0: now, dur: SECS.appear }; }
      const mid = this.#modelOf(e);
      if (mid !== (a.pup?.id ?? null)) {
        this.#landAll(a); a.pup?.dispose(); a.pup = null;
        if (mid) { a.pup = (mid.startsWith(TABLE) ? this.tbl.models : this.models).spawn(mid.slice(mid.startsWith(TABLE) ? TABLE.length : 0)); a.pup.id = mid; this.scene.add(a.pup.root); a.pup.root.traverse((o) => { o.renderOrder = 6; }); a.pup.setBase(this.#base(a, e, a.pup), true); a.pup.update(0); }       // order 6: after the see-through silhouettes (4), so a model is never painted over by one
        a.key = '';
      }
      if (a.pup && snap) { const want = this.#base(a, e, a.pup); if (want !== a.pup.base) a.pup.setBase(want, true); }       // at pace instant (and on a new map) a fall or a getting up is not played, as a pawn's tilt is not
      this.#hands(a, e);
      a.size = e.size; a.prone = !!e.cond.prone && e.hp > 0 && !e.dead;
      const hue = hues.get(e.id), fig = a.pup ? null : this.#figure(e, hue), key = `${e.dead}|${e.side}|${e.size}|${this.G.kind}|${a.pup ? 1 : 0}|${fig?.key ?? ''}|${hue ?? ''}`; a.k = girth(e, this.G); a.fig = fig;
      if (key !== a.key) {
        const dies = !calm && a.key !== '' && e.dead && a.wasDead === false;
        if (dies) { const gp = new Piece(this, { order: 5, cast: true, lights: true }); if (fig) gp.share(this.#figure({ ...e, dead: false }, hue).piece); else gp.set(makePawn({ ...e, dead: false }, this.theme, this.G, hue)); a.dying?.piece.free(); a.dying = { piece: gp, t0: now, dur: SECS.fall }; }
        a.key = key;
        if (fig) { a.piece.share(fig.piece); a.xray.share(fig.piece); a.pts = fig.pts; } else { const pawn = makePawn(e, this.theme, this.G, hue); a.piece.set(a.pup ? makeBase(e, this.theme, this.G, hue) : pawn); a.xray.set(pawn); a.pts = pointsOf(pawn.d); }
      }
      a.wasDead = !!e.dead;
      a.el.dataset.side = e.side; a.el.classList.toggle('dead', e.dead); a.el.classList.toggle('down', !e.dead && e.hp <= 0 && !(state.barRule?.foeHealth === 'hidden' && !state.barRule.dm && e.side !== 'party')); a.el.classList.toggle('unseen', !!e.hidden); a.el.classList.toggle('melded', !!e.melded);      // the "(down)" word is health: not for a player under Hidden
      const sf = ground(state.map, e.pos) ? null : under(state.map, e.pos);
      const shown = (e.form?.name ? `${e.name} (${e.form.name})` : e.name) + (e.melded ? ' (in the stone)' : '');             // a druid in Wild Shape: 'Wren (Brown Bear)'
      a.el.firstChild.textContent = shown;
      // #2446, #2450: drawn alone where the whole name has no room: a hero's first word, another creature's number (labels.js, style.css)
      { const word = isHero(e) ? words.get(e.id) : null, n = word && word !== shown ? word : isHero(e) ? null : numberOf(e.name); if (n) a.el.firstChild.dataset.num = n; else delete a.el.firstChild.dataset.num; if (n !== a.num) a.box = null; a.num = n; a.word = !!n && n === word; }
      a.el.classList.toggle('hero', !!hue); if (hue) a.el.style.setProperty('--hero', hue); else a.el.style.removeProperty('--hero');
      { const tag = a.el.querySelector('.alt'), up = sf && !e.dead ? e.pos.z - sf.z : 0, water = e.dead ? null : waterAt(state.map, e.pos), deep = water ? water.z - (e.pos.z ?? 0) : 0;       // #2179: under water, how far under
        tag.hidden = !(up > 0 || deep > 0);
        if (deep > 0) { tag.textContent = `${deep} ft under`; tag.setAttribute('aria-label', `${shown}: ${deep} ft under water. Choose a depth`); }
        else if (up > 0) { tag.textContent = `\u2191${up} ft`; tag.setAttribute('aria-label', `${shown}: ${up} ft up. Choose a height`); } }
      { const bar = barFor(e, { ...state.barRule, fight: !!state.encounter }), el = a.el.querySelector('.bar');
        el.hidden = !bar.show; el.classList.toggle('notch', bar.notch); a.el.querySelector('i').style.width = `${bar.frac * 100}%`; }
      { const air = e.dead ? null : breathView(state, e), el = a.el.querySelector('.breath');       // under the surface and holding breath (breath.js): a bar that empties, in the warning colour in the last two rounds
        el.hidden = !air; if (air) { el.classList.toggle('warn', air.warn); el.firstChild.style.width = `${air.frac * 100}%`; el.setAttribute('aria-label', `${shown}: ${air.words}`); el.title = air.words; } }
      const marks = labelMarks(state, e, leaders);
      const mk = marks.join();
      a.who = e.name;
      if (mk !== a.marks) { a.marks = mk; a.el.lastChild.replaceChildren(...marks.map((m) => Object.assign(document.createElement('b'), { className: m, textContent: m === 'leading' ? leadWords(a.who, a.nameless) : MARKS[m] }))); youMark(a); }
      else if (marks.includes('leading')) { const lb = a.el.querySelector('.marks b.leading'), w = leadWords(a.who, a.nameless); if (lb.textContent !== w) lb.textContent = w; }       // #1962: a label that lost its name says whose lead mark it is
      { const sig = `${a.el.textContent}|${a.el.className}|${a.el.querySelector('.bar').hidden}${a.el.querySelector('.breath').hidden}`; if (sig !== a.sig) { a.sig = sig; a.box = null; } }       // #1845: the label's words or parts changed: it is measured again (labels.js), once, not every frame
      const tilt = e.dead ? 1.45 : e.hp <= 0 ? 1.2 : e.cond.prone ? 0.9 : 0;
      if (a.tilt === undefined || calm) { a.tilt = tilt; a.tiltNow = tilt; a.tiltTw = null; }
      else if (tilt !== a.tilt) {
        a.tiltTw = { from: a.tiltNow, to: tilt, t0: now, dur: tilt < a.tilt ? SECS.stand : e.dead || e.hp <= 0 ? SECS.fall : SECS.prone };
        a.tilt = tilt;
      }
      const floor = e.dead || ground(state.map, e.pos) ? null : under(state.map, e.pos);
      a.air = floor ? Math.max(0, w.y - this.#stand({ q: e.pos.q, r: e.pos.r, z: floor.z }).y) : 0;
    }
    this.#trimFigures();
    for (const ev of events) {
      const a = this.actors.get(ev.id);
      if (ev.type === 'moved' && a) for (const h of ev.path) a.way.push(spot(state.map, state.entities[ev.id], h));
      // A rider climbs on: it walks to its mount's place (then rides, #ride); on getting down it walks to where it lands, from the saddle.
      const here = (x) => spot(state.map, x, x.pos);
      if (ev.type === 'mounted' && a && !snap && !a.unseen && state.entities[ev.mount] && this.actors.has(ev.mount)) { a.boarding = true; a.way.push(here(state.entities[ev.mount])); }
      if (ev.type === 'dismounted' && a && !snap && !a.unseen && state.entities[ev.id]) a.way.push(here(state.entities[ev.id]));
      if (ev.type === 'placed' && a && !snap && !a.unseen && !a.hold && a.fade >= 1) {
        this.#ghost(a, { t0: now, dur: SECS.placed, el: null });
        a.fade = 0; a.fadeTw = { from: 0, to: 1, t0: now, dur: SECS.placed };
      }
      const hurt = this.actors.get(ev.target);
      if (ev.type === 'damage' && hurt && ev.amount > 0) { hurt.flash = FLASH; if (!snap) hurt.pup?.once('hit'); }
      const land = ev.type === 'attack' ? opt.land?.get(ev) ?? 0 : 0;       // #2245: the timeline's hit time for this attack, 0 for one that plays as it always did
      if ((ev.type === 'attack' || ev.type === 'cast') && !snap) this.#strike(ev, state, now, events, land > 0);
      if (ev.type === 'act' && !snap) this.#act(ev, state);
      if (ev.type === 'attack' && hurt && ev.hit && ev.crit) { if (land > 0) hurt.critAt = now + land; else { hurt.shake = SHAKE; hurt.flash = FLASH; } }
    }
    for (const e of Object.values(state.entities)) {
      const a = this.actors.get(e.id), w = e.melded ? this.#sunk(e, state.map) : spot(state.map, e, e.pos);
      if (e.riding && this.actors.has(e.riding.on) && !a.boarding) continue;       // a rider is where its mount is drawn (#ride); the frame sets it
      // a big creature is put at the middle of the cells it fills, on hexes and squares alike (#1219)
      if (!a.way.length && (Math.abs(a.x - w.x) > 0.01 || Math.abs(a.z - w.z) > 0.01)) Object.assign(a, w);
      const yy = e.melded ? w.y : spot(state.map, e, e.pos).y;
      if (a.way.length) { const land = walkEnd(a.way[a.way.length - 1], { x: w.x, y: yy, z: w.z }); if (land) land.fall = !!a.land?.fall || (!snap && !a.unseen && this.fell.has(e.id)); a.land = land; }       // #2079: it is put there when its walk is done (#frame)
      else a.land = null;
      if (!a.way.length && Math.abs(a.y - yy) > 0.01) {
        if (!snap && !a.unseen && this.fell.has(e.id) && yy < a.y) a.fall = { from: a.y, to: yy, t0: now, dur: SECS.drop, ease: accel };
        else if (!a.fall) { a.y = yy; }
      }
    }
    // #2072 (KT52 finding 2): the view follows the creature looked at (a player's own hero) to another level, a fall through a pit, a stair or a place, so it is not left off the screen.
    const sel = this.hl?.selected;
    if (climbed && prev?.map.id === state.map.id && !events.some((e) => e.type === 'mapEdit') && this.focus(sel, this.reduced || snap)) {       // at pace instant too: nothing is animated, and it is still looked at
      const is = state.entities[sel].pos, w = spot(state.map, state.entities[sel], is);
      if (this.cam.goal) this.cam.goal = { x: w.x, y: w.y, z: w.z }; else Object.assign(this.cam, { x: w.x, y: w.y, z: w.z });       // where it lands, not where a fall starts
    }
    this.#playEffects(prev, events, opt);
    this.#buildMist();
    this.#buildOverlay();
    if (Array.isArray(opt.lastSeen)) this.lastSeen = opt.lastSeen;
    this.#syncTrace();
    if (this.areas.length) this.#buildAreas();
  }
  // The last-seen markers (#1961): a faint ring where a creature that left the party's view was last seen, and its name with "(last seen)". No model, no health. lastseen.js decides what is
  // remembered and drops what the player can see is not there now; this only draws the list it is given (`opt.lastSeen` of setState; an update with none keeps the last list).
  #syncTrace() {
    const s = this.state, list = s ? this.lastSeen.filter((g) => !aboveCeiling(s.map, { pos: g.pos }, this.ceiling)) : [];
    const key = `${s?.map.id}|${this.ceiling}|${this.theme.sides?.foe}|${list.map((g) => `${g.id}@${g.pos.q},${g.pos.r},${g.pos.z}:${g.name}:${g.side}:${g.size}`).join(';')}`;
    if (key === this.traceKey) return;
    this.traceKey = key; this.dirty = true;
    const b = new Builder(this.G), th = this.theme, spots = [];
    for (const g of list) {
      const w = spot(s.map, { size: g.size }, g.pos), k = Math.min(1, girth({ size: g.size }, this.G)), c = (th.sides[g.side] || th.sides.foe).map((v) => v * 0.6 + 0.4);       // lightened: it must read on the dimmed ground the party only remembers
      b.flatHex(w.x, w.z, w.y + 0.02, 0.64 * k, 0.74 * k, [c[0], c[1], c[2], 0.75]); b.flatHex(w.x, w.z, w.y + 0.018, 0.74 * k, 0.9 * k, [c[0], c[1], c[2], 0.22]);
      spots.push({ x: w.x, y: w.y + 1.1, z: w.z, text: `${g.name} (last seen)` });
    }
    this.trace.set(b); this.traceSpots = spots;
    while (this.traceEls.length > spots.length) this.traceEls.pop().remove();
    while (this.traceEls.length < spots.length) { const el = document.createElement('div'); el.className = 'label lastseen'; el.style.cssText = 'opacity:0.65;font-style:italic;pointer-events:none;z-index:0'; el.setAttribute('role', 'note'); this.labels.append(el); this.traceEls.push(el); }
    spots.forEach((p, i) => { this.traceEls[i].textContent = p.text; });
  }
  // ---------- shapes (#2111) ----------
  // The shape a creature with no model stands as: { key, spec, fall, piece } (the piece only holds the geometry, for the creatures that look alike to share), or null for a pawn: a character,
  // a stat block this page does not have, and any creature until the module is loaded. Read from the record the viewer holds and from nothing else (bodyplans.js `figureOf`).
  #figure(e, hue) {
    if (typeof (e.form?.block ?? e.tpl) !== 'string') return null;
    if (!FG) {
      this.figLoad ??= import('./figures.js').then((m) => { FG = m; this.#modelsReady(); }).catch(() => { this.figLoad = null; });       // it could not be fetched: a pawn, asked for again at the next update
      return null;
    }
    const spec = FG.figureOf(e, blockOf, { dm: this.state?.barRule?.dm === true && !this.playersLook });       // the app says whose screen this is; a DM who looks as the players do sees what they see
    if (!FG.drawn(spec)) return null;
    const key = FG.figureKey(spec, e, this.G) + (hue ? `|${hue}` : '');
    let f = this.figs.get(key);
    if (!f) { const piece = new Piece(this), b = FG.makeFigure(spec, e, this.theme, this.G, hue); piece.show(false); f = { key, spec, fall: FG.fallOf(spec), piece: piece.set(b), pick: b.pick, seat: b.seat, pts: pointsOf(b.d) }; this.figs.set(key, f); }       // #2116: `pick` its body to a tap, `seat` its saddle
    return f;
  }
  // A long evening shows many creatures: past 48 shapes, those nobody stands as now are freed (not while something is still fading out as one).
  #trimFigures() {
    if (this.figs.size <= 48 || this.ghosts.length) return;
    const used = new Set(); for (const a of this.actors.values()) { if (a.dying) return; if (a.fig) used.add(a.fig.key); }
    for (const [k, f] of this.figs) if (!used.has(k)) { f.piece.free(); this.figs.delete(k); }
  }
  // ---------- models (R12) ----------
  // The model a creature is drawn with now: the first time one is wanted the loader is made and the load started. The id when it is ready,
  // null while it loads (the pawn is drawn) and when the creature has none.
  // Which model a creature would be drawn with, if any: { table, id } (the table's pack, by the sheet; else the theme's, by `modelFor`). Loads nothing.
  #choice(e) {
    if (this.modelMode === 'off') return null;
    const t = this.tbl;
    if (t) {
      this.#sheet();
      const ref = sheetModel(t.pack, t.sheet, e.id);
      if (ref) return { table: true, id: ref };
    }
    const pack = this.theme.models;
    const id = pack && modelFor(pack, e, (tpl) => CONTENT.monsters[tpl]?.type);
    return id ? { table: false, id, pack } : null;
  }
  // The sheet of the table's pack for what is on this screen now: worked out here from the DM's own pack, or the one the table gave.
  #sheet() {
    const t = this.tbl, all = !this.#eyes();
    if (!t.fixed && (t.state !== this.state || t.all !== all)) { t.state = this.state; t.all = all; t.sheet = this.sheetOf(t.manifest, this.state, (tpl) => CONTENT.monsters[tpl]?.type, { foes: all }); addSheet(t.pack, t.sheet); }
    return t.sheet;
  }
  // Which things on the map are drawn with a model now (objectmodels.js): those the sheet names whose file is loaded, the nearest to the camera's focus first. A thing that
  // is not drawn at all here (not yet found, on a level lifted away, in a part not explored) asks for none. When what is drawn changes, the walls are built again: true.
  #planObjects() {
    const sheet = this.modelMode !== 'off' && this.tbl ? this.#sheet() : null, map = this.state.map, wanted = [];
    this.decks = [];       // #2423: the vehicles whose model says how high its deck is (`#aboard`)
    if (sheet?.objects) for (const o of map.objects) {
      const m = Object.hasOwn(sheet.objects, o.id) ? sheet.models[sheet.objects[o.id]] : null;
      if (!m || !Object.hasOwn(this.tbl.pack.models, m.ref) || objectDef(o)?.states[o.state]?.hidden || (map.levels.find((l) => l.id === o.level)?.z ?? 0) > this.ceiling) continue;
      const seg = objectSegment(o, this.G);
      if (!seg && this.grey?.(o.level, cellCol(o.at))) continue;
      const w = seg ? { x: ((seg[0][0] + seg[1][0]) / 2) * UNIT, z: ((seg[0][1] + seg[1][1]) / 2) * UNIT } : this.G.toWorld(o.at);
      wanted.push([o.id, m.ref, { scale: m.scale, turn: (m.turn ?? 0) + (o.turn ?? 0), dist: Math.hypot(w.x - this.cam.x, w.z - this.cam.z) }]);
      const def = m.deck ? objectDef(o) : null;
      if (def?.carries) this.decks.push({ id: o.id, lift: m.deck * UNIT, z: (map.levels.find((l) => l.id === o.level)?.z ?? 0) + (map.levels.find((l) => l.id === o.level)?.tiles[cellCol(o.at)]?.h ?? 0), cells: new Set(deckCells(map, o, def.deck).map(cellCol)) });
    }
    if (!wanted.length && !this.things) return false;
    this.things ??= new ObjectModels(THREE, this.u, this.scene, { budget: objectBudget(this.phone) });
    if (this.phone) this.things.budget = objectBudget(true, bytesOf(this.#creatureModels()));       // #2416: what the creatures leave free, as it is now
    const changed = wanted.length ? this.things.plan(this.#tableModels(), wanted) : this.things.clear();
    if (changed) { this.wallsDirty = true; this.dirty = true; }
    return changed;
  }
  // The loaded entries creatures are drawn with now, or are about to be: the figures and held items of those drawn as models, and the file of each one the cap lets be a model.
  #creatureModels() {
    const out = [];
    for (const a of this.actors.values()) if (a.pup) out.push(a.pup.entry, a.pup.held.l?.entry, a.pup.held.r?.entry);
    for (const id of this.capSet) { const e = this.state.entities[id], c = e && this.#choice(e); if (c) out.push((c.table ? this.tbl?.models : this.models)?.entries.get(c.id)); }
    return out;
  }
  // What buildWalls and buildFlames ask of each thing: what stands for it (objectmodels.js `info`), null where no model is drawn at all.
  #modelled() { const m = this.things; return m ? (o, door) => m.info(o.id, door) : null; }
  #drawThings() {
    if (this.things?.draw((p) => { const d = this.doors.get(p.id); return d?.tw ? tweenAt(d.tw, this.now).v : d ? d.v : p.v; })) this.dirty = true;
  }
  // The creatures that may be drawn as models now: the one whose turn it is, then the heroes, then the nearest to the camera's focus (`modelRank`), at most `modelCap` (12 on a phone, 40 on a desktop, half at the governor's last step).
  // The rest are pawns. A creature that has a model is treated as nearer than it is, so none flickers at the edge. Returns true when the set changed.
  #recap() {
    const S = this.state, cap = modelCap(this.phone, this.gov?.level), items = [];
    if (S) for (const e of Object.values(S.entities)) {
      if (!this.#choice(e)) continue;
      const p = spot(S.map, e, e.pos);
      items.push({ id: e.id, rank: modelRank(S, e), dist: Math.hypot(p.x - this.cam.x, p.z - this.cam.z) });
    }
    const next = chooseModelled(items, cap, this.capSet);
    const same = next.size === this.capSet.size && [...next].every((id) => this.capSet.has(id));
    this.capSet = next;
    return !same;
  }
  // The model a creature is drawn with now: the first time one is wanted the loader is made and the load started. A key when it is ready (the theme's plain id, or `table:` and the
  // file's hash), null while it loads (the pawn is drawn), when the creature has none and when the cap keeps it a pawn.
  #modelOf(e) {
    const c = this.#choice(e);
    if (!c || !this.capSet.has(e.id)) return null;
    if (c.table) {
      return this.#tableModels().want(c.id) ? TABLE + c.id : null;
    }
    if (this.models?.pack !== c.pack) { this.#dropModels(); this.models = new Models(THREE, c.pack, this.u, { onReady: () => this.#modelsReady() }); }
    return this.models.want(c.id) ? c.id : null;
  }
  // Does this screen look as the players do: a player's seat, or a DM who has asked to see what they see? A state that does not say whose it is counts as a player's.
  #eyes() { return !!this.playersLook || this.state?.barRule?.dm !== true; }
  // The hands of a creature drawn as a model (docs/specs/model-packs.md, Decision 6): what each holds, from the state and never from an event, at once. `a.hands` is kept while it is
  // a pawn too, so a weapon is in the hand it was drawn in when the model comes. An item whose file has not come is an empty fist until it has (#modelsReady sets the state again).
  // The rule (handslots.js) is fetched when the first model is drawn; until then every hand is as it was made, open and empty.
  #hands(a, e) {
    if (!this.HS) {
      if (a.pup && !this.hsAsked) { this.hsAsked = true; import('./handslots.js').then((m) => { this.HS = m; this.#modelsReady(); }, () => { /* the page is offline: the hands stay open */ }); }
      return;
    }
    a.hands = this.HS.sidesOf(e, a.hands, { eyes: this.#eyes() });
    if (!a.pup) return;
    let shown = a.swing ? this.HS.swingSides(e, a.hands, a.swing.ev, a.swing.drew) : a.hands;       // while a swing plays, the weapon it names
    if (shown && a.swing?.gone) shown = { ...shown, [a.swing.gone]: null };       // #2245: thrown: the hand is empty until the clip is over
    // #2251: the hand that swings holds the item's shape in use; the ordinary one until that file has come, and again from the release (#2287). A phone never asks for it.
    const used = usedSide(a.swing, this.phone, () => this.HS.swingHand(e, shown, a.swing.ev));
    for (const side of ['l', 'r']) {
      const h = shown?.[side] ?? null, half = side === 'l' && h?.kind !== 'shield';
      a.pup.hold(side, !!h, h ? handShape(side, used, (use) => this.#item(e, h, half, use)) : null);
    }
    a.pup.stand(this.phone ? null : this.HS.stanceOf(a.pup.def.stances, e, a.hands));       // a phone keeps the ordinary three
    if (a.hands) this.#fetchCarried(e);
  }
  // Every weapon a creature whose hands are told carries is asked for ahead, so that one drawn for a swing is there when the swing begins.
  #fetchCarried(e) {
    const t = this.tbl;
    if (!t?.sheet?.items) return;
    for (const slot of this.HS.carriedWeapons(e)) {
      const keys = this.phone && Object.hasOwn(t.sheet.items, '*') ? ['*'] : this.HS.itemKeys(e, slot);
      for (const ref of [sheetItem(t.pack, t.sheet, keys), this.phone ? null : sheetUse(t.pack, t.sheet, keys)]) if (ref) this.#tableModels().ahead(ref);
    }
  }
  // The loaded model of a held item, or of its shape in use, from the table's pack (a pack's items serve the theme's figures too), or null.
  #item(e, h, half, use = false) {
    const t = this.tbl;
    if (!t || (t.fixed && !t.sheet?.items)) return null;
    this.#choice(e);       // the sheet is that of this state
    // A phone puts the pack's one phone weapon (`items['*']`, `phoneItem`) in a hand for any weapon, and never loads the others' files. Shields and lights keep their own lines.
    const one = this.phone && h.kind === 'weapon' && t.sheet?.items && Object.hasOwn(t.sheet.items, '*');
    const ref = (use ? sheetUse : sheetItem)(t.pack, t.sheet, one ? ['*'] : this.HS.itemKeys(e, h));
    return ref ? this.#tableModels().item(ref, half) : null;
  }
  #tableModels() { const t = this.tbl; return (t.models ??= new Models(THREE, t.pack, this.u, { onReady: () => this.#modelsReady(), source: t.source, budget: modelBudget(this.phone), phone: this.phone })); }
  // ---------- real lights (S8b) ----------
  // The sources the view sends (`lightPoints`) and which of them are real lights now: the nearest to the camera's focus, at most `lightCap` (4, 2 on a phone, none at the governor's last step or when the
  // player has turned them off). The rest light the ground by the baked term only. A light that has a place is treated as nearer than it is, so none trades places at the edge of the cap.
  #recapLights() {
    const S = this.state, L = this.lights;
    L.pts = S ? lightPoints({ map: S.map, sight: S.sight, entities: S.entities, settings: S.settings, ceiling: this.ceiling }) : [];
    const cap = lightCap(this.phone, this.gov?.level, this.lightsMode === 'on');
    const next = chooseLights(L.pts.map((p) => ({ id: p.id, dist: Math.hypot(p.x - this.cam.x, p.z - this.cam.z) })), cap, L.held);
    const same = next.size === L.chosen.size && [...next].every((id) => L.chosen.has(id));
    L.chosen = next; L.held = next;
    for (const p of L.pts) { const f = L.fade.get(p.id) ?? (L.fade.set(p.id, { v: 0, x: p.x, y: p.y, z: p.z, r: p.r }), L.fade.get(p.id)); Object.assign(f, { x: p.x, y: p.y, z: p.z, r: p.r }); }
    if (!same) this.dirty = true;
  }
  // Each frame: every light's strength eases toward its goal (about 0.25 s), a carried light follows its bearer's drawn place, and the four strongest fill the shader's points. The program has LIGHTS
  // defined only while some point is lit (so a table with none draws as it always did), and a slow 2 % flicker is left off with reduced motion.
  #lightStep(dt) {
    const L = this.lights, ids = new Set(L.pts.map((p) => p.id));
    let moving = false;
    for (const [id, f] of L.fade) {
      const goal = L.chosen.has(id) && ids.has(id) ? 1 : 0, v = fadeStep(f.v, goal, dt);
      if (v !== f.v) { f.v = v; moving = true; }
      if (v === 0 && goal === 0) L.fade.delete(id);
    }
    const live = [...L.fade.entries()].filter(([, f]) => f.v > 0).sort((a, b) => b[1].v - a[1].v).slice(0, 4);
    const P = this.u.pt.uPts.value, F = this.u.pt.uPf.value, T = this.u.pt.uTorch.value, w = this.theme.torch ?? WARM;
    T.set(w[0] * 1.15, w[1] * 1.15, w[2] * 1.15);
    const flick = !this.reduced && live.length > 0;
    for (let i = 0; i < 4; i++) {
      const [id, f] = live[i] ?? [];
      if (!f) { P[i].set(0, 0, 0, 0); F.setComponent(i, 0); continue; }
      const a = id.startsWith('e:') ? this.actors.get(id.slice(2)) : null;
      P[i].set(a ? a.x : f.x, a ? a.y + (a.lift ?? 0) + LAMP : f.y, a ? a.z : f.z, f.r);
      F.setComponent(i, f.v * (flick ? 1 + 0.02 * Math.sin(this.now * 2.3 + i * 1.9) + 0.01 * Math.sin(this.now * 5.1 + i) : 1));
    }
    const on = live.length > 0;
    if (on !== this.lit.on) {
      this.lit.on = on;
      for (const m of this.lit) { const d = { ...m.defines }; if (on) d.LIGHTS = ''; else delete d.LIGHTS; m.defines = d; m.needsUpdate = true; }
      this.dirty = true;
    }
    if (moving || (on && live.some(([id]) => id.startsWith('e:') && this.actors.get(id.slice(2))?.way.length))) this.dirty = true;
    else if (flick && this.now - L.flickAt >= 0.12) { L.flickAt = this.now; this.dirty = true; }
    if (!flick) this.flames.tint(1, 1, 1, 1);
    else if (this.dirty) this.flames.tint(1, Math.round((1 + 0.05 * Math.sin(this.now * 7)) * 100) / 100, 1, 1);       // a flame stirs about eight times a second; a table of no lights is drawn only when something changes
  }
  // The DM's desk, on a table of the rule `light` (sight.md, Decision 7): the floor stays fully lit, and each creature that carries a light gets its bright and dim rings and a flame over its head, in a piece of its
  // own that follows its drawn place (`#placeDesk`). Nothing under another rule or for a player: `deskLights` is empty.
  #syncDesk() {
    const S = this.state, th = this.theme, ls = S ? deskLights({ map: S.map, sight: S.sight, entities: S.entities, settings: S.settings, ceiling: this.ceiling }) : [];
    const key = `${deskSig(ls)}|${(th.torch ?? WARM).join()}|${th.name ?? ''}|${this.terrainKey}`;       // the ground it lies on
    if (key === this.deskKey) { this.deskNow = ls; return; }
    this.deskKey = key; this.deskNow = ls;
    const ids = new Set(ls.map((l) => l.id));
    for (const [id, p] of this.desk) if (!ids.has(id)) { p.free(); this.desk.delete(id); }
    for (const l of ls) {
      const p = this.desk.get(l.id) ?? new Piece(this, { flat: true, lit: 0, blend: true, offset: true, order: 7 });
      this.desk.set(l.id, p.set(buildDeskLight({ ...l, ...S.entities[l.id] }, { theme: th, G: this.G, torch: th.torch ?? WARM, map: S.map })));
    }
    this.dirty = true;
  }
  #placeDesk() {
    for (const l of this.deskNow ?? []) {
      const p = this.desk.get(l.id), a = this.actors.get(l.id);
      if (!p) continue;
      if (!a || a.above) { if (!a) { const w = stand(this.state.map, l.pos); p.place(model(w.x, w.y, w.z, 0, 0)); p.show(true); } else p.show(false); continue; }
      p.place(model(a.x, a.y + (a.lift ?? 0), a.z, 0, 0)); p.tint(1, 1, 1, a.fade ?? 1); p.show(true);
    }
  }
  // The lights setting changed (`hextable-lights`, or a script): 'on' or 'off'.
  setLights(mode) {
    const m = mode === 'off' ? 'off' : 'on';
    if (m === this.lightsMode) return;
    this.lightsMode = m; this.#recapLights(); this.dirty = true;
  }
  // The Models setting changed (Setup: `hextable.models`): drawn again at once, with no reload.
  setModelsMode(mode) {
    const m = mode === 'off' ? 'off' : 'on';
    if (m === this.modelMode) return;
    this.modelMode = m;
    this.#landAll(); for (const a of this.actors.values()) { a.pup?.dispose(); a.pup = null; a.key = ''; }
    this.dirty = true;
    if (this.state && !this.dead) this.setState(this.state, [], { instant: true });
  }
  // The DM's pack for this table (modelstore.js): `manifest` with each model's hash, `source(sha) -> ArrayBuffer`. null takes it away; the theme's models and the pawns are drawn as before.
  async setModelPack(manifest, source) {
    if (manifest && !this.sheetOf) this.sheetOf = (await import('./shared/modelpack.js')).sheetOf;       // the checks and the sheet are fetched only by a table that has a pack
    if (this.dead) return;
    this.#landAll(); for (const a of this.actors.values()) { a.pup?.dispose(); a.pup = null; a.key = ''; }
    this.tbl?.models?.dispose();
    this.tbl = manifest ? { manifest, source, pack: emptyPack(), models: null, state: null, sheet: null } : null;
    this.dirty = true;
    if (this.state && !this.dead) this.setState(this.state, [], { instant: true });
  }
  // At a hosted table every browser is given its own sheet by the table (the `models` frame; docs/specs/model-packs.md, Decision 4) and `source(sha)` fetches a file: nothing is
  // worked out here, and no list is ever held. A sheet with no model puts the table's models away. The files already loaded are kept for the next sheet; a file that failed to
  // arrive is tried again with it (Models.forgetFailed, a few times at most). A DM's own pack on this device (setModelPack) is not replaced by a sheet.
  setModelSheet(sheet, source) {
    if (this.dead || (this.tbl && !this.tbl.fixed)) return;
    const has = !!sheet && Array.isArray(sheet.models) && sheet.models.length > 0;
    if (!has) {
      if (!this.tbl) return;
      this.#landAll(); for (const a of this.actors.values()) { a.pup?.dispose(); a.pup = null; a.key = ''; }
      this.tbl.models?.dispose(); this.tbl = null; this.dirty = true;
      if (this.state) this.setState(this.state, [], { instant: true });
      return;
    }
    if (!this.tbl) this.tbl = { fixed: true, manifest: null, source, pack: emptyPack(), models: null, state: null, sheet };
    else { this.tbl.sheet = sheet; this.tbl.source = source; }
    addSheet(this.tbl.pack, sheet);
    this.tbl.models?.forgetFailed();
    this.dirty = true;
    this.#modelsReady();
  }
  // A model has loaded (or failed, and the pawn stays): the creatures that wait for it are drawn again.
  #modelsReady() {
    if (this.dead || !this.state) return;
    for (const a of this.actors.values()) a.key = '';
    this.setState(this.state, []);
  }
  #dropModels() {
    this.#landAll(); for (const a of this.actors.values()) { a.pup?.dispose(); a.pup = null; a.key = ''; }
    this.models?.dispose(); this.models = null;
  }
  // What a model does while nothing else is asked of it.
  #base(a, e, p) {
    if ((e.dead || e.hp <= 0) && p.has('die')) return 'die';
    const air = a.air > 0 && !!p.def.clips?.fly;
    return a.way.length ? (air ? 'fly' : p.has('run') ? 'run' : 'walk') : air ? 'fly' : 'idle';
  }
  // R9: the shape of a spell or an action with an area, and a sprung trap's effect (spellfx.js). `opt.spans` (timeline.js) names the events whose beat is playing and how long it
  // has; a skipped beat has none. With reduced motion, or shown at once, it is one still flash.
  #playEffects(prev, events, opt) {
    const fx = this.fx, state = this.state;
    if (!fx) return;
    if (prev && (prev.map.id !== state.map.id || events.some((e) => e.type === 'map' || e.type === 'mapEdit' || e.type === 'undone' || e.type === 'redone'))) fx.clear();
    if (!prev || prev.map.id !== state.map.id) return;
    for (const ev of events) {
      const span = opt.spans?.get(ev); if (!span) continue;
      const plan = ev.type === 'triggered' ? this.FX.trapPlan(state, ev, { ceiling: this.ceiling }) : this.FX.spellPlan(state, ev, span.after, { ceiling: this.ceiling });
      const played = fx.play(plan, { theme: this.theme, secs: span.secs, still: this.reduced, cheap: cheapFx(this.phone, this.gov.level), now: this.now });
      if (played && ev.type === 'triggered' && plan.kind === 'flash' && ev.name) this.floater(ev.id, ev.name, '');       // a trap the renderer has no picture for says which it is
    }
  }
  // An attack or a spell: its maker turns to the target and plays the clip (a far target is shot at); a melee blow also steps in.
  #strike(ev, state, now, events, timed = false) {
    const who = this.actors.get(ev.actor), p = who?.pup;
    if (!p && !who?.fig) return;
    const tid = ev.type === 'attack' ? ev.target : ev.targets?.[0], t = this.actors.get(tid), te = state.entities[tid], me = state.entities[ev.actor];
    let dx = 0, dz = 0, d = 0;
    if (t && t !== who) { dx = t.x - who.x; dz = t.z - who.z; d = Math.hypot(dx, dz); if (d > 0.01 && !who.way.length) who.face = Math.atan2(dx, dz); }
    const far = ev.type === 'attack' && me && te && this.G.dist(me.pos, te.pos) > 1;
    if (!p) { if (!far && ev.type === 'attack' && d > 0.01 && !this.reduced) who.lunge = { x: dx / d, z: dz / d, t0: now, dur: 0.35 }; return; }       // a shape has no clip: it turns and steps in
    // A table's figure may have a move for the weapon (rules modelpack.js `strikeOf`); any other plays as it always did.
    const move = ev.type === 'attack' ? this.#move(p, ev, far) : null;
    const timing = timed && move ? this.#timing(p, ev, move, far, me && te ? this.G.dist(me.pos, te.pos) : 0) : null;       // before the clip starts: it asks what the figure has
    const len = move?.clip ? p.strike(move.clip) : p.once(move?.beat ?? (ev.type === 'cast' ? 'cast' : far ? 'shoot' : 'attack'));
    // The weapon the event names is in the hand for the swing (handslots.js `swingSides`); `#puppets` puts the hands back when it is over.
    if (len > 0 && ev.type === 'attack' && me) { who.swing = { ev, shot: p.shot, loose: timing?.flies ? now + timing.release : undefined, drew: events.find((x) => x.type === 'hands' && x.id === ev.actor && typeof x.drew === 'string')?.drew ?? null }; this.#hands(who, me); }
    // #2245: what leaves the hand does so at the clip's `release`, by the clock the timeline counts the hit time on, so a number never comes before the thing arrives.
    if (len > 0 && timing?.flies && t && t !== who && !t.above) this.shots.push({ who, t, pup: p, shot: p.shot, at: now + timing.release, dur: Math.max(0.05, timing.flight), kind: timing.flies, ev, thing: null, t0: null });
    if (len > 0 && ev.type === 'attack' && !far && d > 0.01 && !(move?.clip && ev.use === 'thrown')) who.lunge = { x: dx / d, z: dz / d, t0: now, dur: len };
  }
  // A named action that is no attack roll (a breath, a save): a figure whose model has a line of `actions` for it turns to where it goes and plays it. Every other figure, and a shape, does
  // as before: nothing. The `attack` event of an action with an attack roll is `#strike`'s.
  #act(ev, state) {
    const who = this.actors.get(ev.actor), p = who?.pup, move = p && this.#move(p, ev, false);
    if (!move) return;
    // An area is faced by its middle (a cone, a line); one round the maker itself turns nobody. Else the first creature it is at.
    const at = ev.hexes?.length ? ev.hexes.map((h) => this.G.toWorld(h)) : [this.actors.get(ev.targets?.[0])].filter((t) => t && t !== who);
    if (at.length && !who.way.length) {
      const dx = at.reduce((n, w) => n + w.x, 0) / at.length - who.x, dz = at.reduce((n, w) => n + w.z, 0) / at.length - who.z;
      if (Math.hypot(dx, dz) > 0.5) who.face = Math.atan2(dx, dz);
    }
    if (move.clip) p.strike(move.clip); else p.once(move.beat);
  }
  // What an attack plays on a figure (rules modelpack.js `strikeOf`), or null before the rules' pack module is there.
  #move(p, ev, far) { return packRules?.strikeOf(p.def, ev, { phone: this.phone, far, has: (c) => p.hasClip(c) }) ?? null; }
  // The hit and release times of the clip that move is (#2245; models.js `attackTiming`), or null where the pack says none.
  #timing(p, ev, move, far, cells) {
    if (!p.def.times || p.base === 'die') return null;
    const name = move.clip ?? clipFor(p.def.clips, move.beat)?.name, clip = name === undefined ? null : p.entry.clips.get(name);
    if (!clip || !Object.hasOwn(p.def.times, name)) return null;
    const speed = p.def.speeds?.[move.clip ? 'attack' : move.beat] ?? 1;
    return attackTiming(p.def.times[name], { speed, len: clip.duration / speed, flies: ev.type === 'act' ? null : packRules.fliesOf(ev, far), cells });
  }
  // For the timeline (`timesOf`): when an attack's or a named action's blow lands on the figure that is drawn now, or null (a pawn, no times, a creature not on screen).
  attackTimes(ev, state) {
    const p = this.actors.get(ev.actor)?.pup, me = state?.entities?.[ev.actor], te = state?.entities?.[ev.target];
    if (!p || !me?.pos || (ev.type === 'attack' && !te?.pos)) return null;
    const cells = te?.pos ? this.G.dist(me.pos, te.pos) : 0, far = cells > 1, move = this.#move(p, ev, far);
    return move ? this.#timing(p, ev, move, far, cells) : null;
  }
  // The things on their way: each waits for its release, leaves the right hand, and is gone when it arrives. A thrown weapon is the one that was held, when a
  // model of it was; anything else is a shape made here (three-build.js `makeShot`).
  #fly() {
    this.shots = this.shots.filter((s) => {
      if (s.t0 === null) {
        if (s.pup !== s.who.pup || s.pup.shot !== s.shot) return false;       // the swing was broken off before it let go
        if (this.now < s.at) return true;
        this.#launch(s);
      }
      const k = (this.now - s.t0) / s.dur;
      if (k >= 1 || (s.kind === 'thrown' && (s.pup !== s.who.pup || s.pup.shot !== s.shot))) { this.#land(s); return false; }
      const to = [s.t.x, s.t.y + (s.t.lift ?? 0) + 1.1, s.t.z], at = s.from.map((v, i) => v + (to[i] - v) * Math.max(0, k));
      at[1] += Math.sin(Math.PI * Math.max(0, k)) * Math.min(0.9, Math.hypot(to[0] - s.from[0], to[2] - s.from[2]) * 0.08);       // a low arc
      const dir = new THREE.Vector3(to[0] - s.from[0], to[1] - s.from[1], to[2] - s.from[2]).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      // A spear, a javelin, a trident or a dart goes point first; any other weapon thrown turns end over end.
      if (s.spin) q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(dir.z, 0, -dir.x).normalize(), k * Math.PI * 4));
      const pos = new THREE.Vector3(...at);
      if (s.thing.node) { s.thing.node.position.copy(pos); s.thing.node.quaternion.copy(q); s.thing.node.updateMatrixWorld(true); }
      else s.thing.piece.place(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1)).elements);
      this.dirty = true;
      return true;
    });
  }
  #launch(s) {
    const slot = s.pup.hands.r.slot, v = slot ? slot.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(s.who.x, s.who.y + 1.3, s.who.z);
    s.from = [v.x, v.y, v.z]; s.t0 = this.now;
    let thing = null;
    if (s.kind === 'thrown') {
      const e = this.state?.entities[s.ev.actor], named = s.who.swing && typeof s.ev.weapon === 'string' && e;
      if (named && s.who.hands && this.HS) {
        const shown = this.HS.swingSides(e, s.who.hands, s.ev, s.who.swing.drew), side = this.HS.swingHand(e, shown, s.ev);
        if (side) {
          s.pup.hold(side, true, this.#item(e, shown[side], side === 'l'));       // #2251: what flies is the ordinary shape
          thing = s.pup.take(side); s.who.swing.gone = side;
          if (thing) { const n = thing.node, size = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Quaternion(); n.matrixWorld.decompose(p, q, size); this.scene.add(n); n.position.copy(p); n.quaternion.copy(q); n.scale.copy(size); }
          s.spin = !/^(javelin|spear|trident|dart)$/.test(s.ev.weapon);
        }
      }
    }
    s.thing = thing ?? { piece: new Piece(this, { order: 6 }).set(makeShot(s.kind)) };
    this.dirty = true;
  }
  #land(s) { if (s.thing?.done) s.thing.done(); else s.thing?.piece.free(); s.thing = null; this.dirty = true; }
  // Every thing in the air (or those of one creature) is put away at once.
  #landAll(a = null) { if (!this.shots?.length) return; this.shots = this.shots.filter((s) => { if (a && s.who !== a && s.t !== a) return true; this.#land(s); return false; }); }
  // A creature that stays on screen a moment after it is gone from where it was: it fades out as a copy of its pawn (its geometry is shared).
  #ghost(a, g) {
    const piece = new Piece(this, { order: 5, cast: true, lights: true }).share(a.piece);
    this.ghosts.push({ piece, src: a, x: a.x, y: a.y, z: a.z, lift: a.lift ?? 0, yaw: a.yaw, tiltNow: a.tiltNow ?? 0, k: a.k ?? 1, fig: a.fig, size: a.size, pts: a.pts, ...g });
  }

  #flashEdge(hex) {
    const st = this.state, cols = st ? arenaFlashCells(st.map, st.encounter, hex, this.ceiling) : [];
    if (!cols.length) return;
    this.flash.set(buildEdge({ map: st.map, enc: st.encounter, theme: this.theme, ceiling: this.ceiling, only: new Set(cols), tall: 1.1 }).b); this.flashAt = this.now;
  }
  #syncEdge(events, snap, now) {
    const enc = this.state.encounter, eid = enc ? enc.id ?? 0 : null;
    if (eid !== this.edgeId) {
      const old = this.edgeId !== null;
      if (old) {
        this.sinkFx?.piece.free();
        this.sinkFx = !snap ? { piece: this.edge, base: this.edgeBase, phase: 'hold', t0: now, since: now } : (this.edge.free(), null);
        this.edge = new Piece(this, { flat: true, lit: 0, blend: true, order: 14 });
      }
      this.edgeId = eid;
      this.edgeFx = { phase: eid === null || snap ? 'on' : 'hold', t0: now, since: now };
    }
    for (const ev of events) {
      if (ev.type === 'encounterStart' && this.edgeFx.phase === 'hold') this.edgeFx = { phase: 'rise', t0: now, since: now };
      if (ev.type === 'encounterEnd' && this.sinkFx?.phase === 'hold') this.sinkFx.phase = 'sink', this.sinkFx.t0 = now;
    }
  }
  #syncDoors(events, snap, now) {
    const map = this.state.map, live = new Set();
    for (const o of map.objects) {
      if (!objectSegment(o, this.G)) continue;
      live.add(o.id);
      const goal = objectBlocks(o, 'move') ? 0 : 1;
      let d = this.doors.get(o.id);
      if (!d || snap) { if (d?.tw) this.wallsDirty = true; this.doors.set(o.id, (d = { v: goal, goal, tw: null, since: now })); this.wallsDirty = true; continue; }
      if (d.goal !== goal) { d.goal = goal; d.since = now; }
      if (d.v === goal && !d.tw) continue;
      if (!d.tw && events.some((ev) => ev.type === 'object' && ev.object === o.id)) {
        d.tw = { from: d.v, to: goal, t0: now, dur: /portcullis/i.test(`${o.def} ${o.name ?? ''}`) ? SECS.portcullis : SECS.door };
        this.wallsDirty = true;
      }
    }
    for (const id of [...this.doors.keys()]) if (!live.has(id)) { this.doors.delete(id); this.doorInfo.delete(id); this.wallsDirty = true; }
  }
  #syncVeils(events, snap, now) {
    const map = this.state.map, shown = new Set(map.regions.filter((r) => r.revealed).map((r) => r.id));
    if (!this.seenRegions || snap) { for (const v of this.veils.values()) v.piece.free(); this.veils.clear(); this.seenRegions = shown; return; }
    for (const [id, v] of this.veils) if (!shown.has(id)) { v.piece.free(); this.veils.delete(id); }
    for (const r of map.regions) if (r.revealed && !this.seenRegions.has(r.id)) this.veils.set(r.id, { piece: new Piece(this, { flat: true, lit: 0, blend: true, order: 16 }).set(makeVeil(map, r)), alpha: 1, tw: null, since: now });
    this.seenRegions = shown;
    for (const ev of events) { const v = ev.type === 'region' && this.veils.get(ev.region); if (v && !v.tw) v.tw = { from: 1, to: 0, t0: now, dur: SECS.region }; }
  }

  settle() { this.dirty = true; this.now = clock(); this.#finish(true); }
  // #2245: the beats were skipped, so nothing waits for a blow: a waiting number shows (keeping its place behind another over the same creature), and what is in the air is put away.
  unwait() {
    for (const f of this.floaters) if (f.blow && f.t < 0) { f.t = Math.min(0, f.t + f.blow); f.blow = 0; }
    for (const a of this.actors.values()) a.critAt = null;
    this.#landAll(); this.dirty = true;
  }
  #finish(build) {
    for (const a of this.actors.values()) {
      a.tiltTw = null; a.tiltNow = a.tilt; a.fadeTw = null; a.hold = false; a.fade = 1;
      if (a.fall) { a.y = a.fall.to; a.fall = null; }
      if (a.dying) { a.dying.piece.free(); a.dying = null; }
    }
    for (const g of this.ghosts) this.#dropGhost(g);
    this.ghosts = [];
    for (const d of this.doors.values()) if (d.tw || d.v !== d.goal) { d.v = d.goal; d.tw = null; this.wallsDirty = true; }
    for (const v of this.veils.values()) v.piece.free();
    this.veils.clear();
    this.edgeFx = { phase: 'on', t0: this.now };
    if (this.sinkFx) { this.sinkFx.piece.free(); this.sinkFx = null; }
    if (build && this.wallsDirty && this.state) { this.wallsDirty = false; this.#buildWalls(true); }
  }
  #dropGhost(g) { if (g.label) { g.el.remove(); g.src.piece.free(); } g.piece.free(); }

  // `cut` (#2198): the app is naming the floor a tap lands on (the DM placing a creature), so the drawing is cut there whoever is inside what: no building stays closed over it.
  setCeiling(z, cut = false, steps = []) { const sk = steps.join(); if (z !== this.appCeiling || cut !== !!this.cut || sk !== (this.stepKey ?? '')) { this.stepKey = sk; this.steps = new Set(steps); this.appCeiling = z; this.cut = cut; if (this.placeAt && this.placeAt.z !== z) this.placeAt = null; this.#keep(); this.terrainKey = ''; if (this.state) this.setState(this.state, []); } }
  // Which buildings are open (#2032): one with a party creature, or the creature the app has selected, inside it (its floor under a roof). A map with a building
  // draws every level, closed, while none is open; once one is, the app's ceiling lifts what is above whoever is looked at, as before. `grey` is the test for a tile of an
  // open building that the viewer has not explored, set only for the players' look: the DM's desk sees everything.
  #keep() {
    const s = this.state;
    if (!s) { this.ceiling = this.appCeiling; return; }
    const m = s.map, sig = `${m.id}:${m.levels.map((l) => `${l.id}:${Object.keys(l.tiles).length}`).join()}:${m.shell?.tiles.length ?? 0}:${m.walls.length}:${m.objects.length}`;
    if (sig !== this.bldSig) {
      this.bldSig = sig; this.bld = buildings(m);
      // #2034: the yard of the keep: the columns the buildings (and what the shell tells of) and the walls shut in. A hero standing there is inside its outline.
      const fp = new Set(m.shell?.tiles.map((t) => t.k) ?? []);
      if (this.bld.count) for (const l of m.levels) for (const kk in l.tiles) if (this.bld.at(kk) !== null) fp.add(kk);
      this.yard = fp.size ? yardOf(m, fp, m.shell?.walls ?? []) : null;
    }
    let k = keepOf({ state: s, bl: this.bld, appCeiling: this.appCeiling, selected: this.hl?.selected, eyes: this.playersLook || s.barRule?.dm === false, yard: this.yard, cut: !!this.cut });       // a player's seat (the app says whose), or the DM looking as the players do
    // #2034: a player is sent the shell of a keep, not the rooms nor the roof over them, so a hero standing in a room of it stands under no roof the map sent. He is inside by the shell: the building is open, as if it were.
    const top = shellTop(s, this.hl?.selected, this.yard);
    // #2058 (KT51, finding 6): under Light a hero below ground may be sent no floor above his own column, so he is inside no building the map shows and every level was drawn over him. The levels above his own are cut, as under Rooms.
    // #2072 (KT52 finding 2): on a map with a backdrop, under every rule: a player is sent the cellar he stands in and no floor over it (the outer shell leaves out a column he has a tile of), so the same holds under Rooms.
    // #2077: one rule under every sight rule and map (underCover).
    const deep = top === null && this.appCeiling !== Infinity && underCover(s.map, s.entities[this.hl?.selected]?.pos);
    this.shellOpen = k.open.size > 0 || top !== null || deep;
    if ((top !== null || deep) && !k.open.size) {
      const open = new Set(); for (let i = 0; i < this.bld.count; i++) open.add(i);
      const eyes = this.playersLook || s.barRule?.dm === false, bl = this.bld;
      k = { open, ceiling: this.appCeiling !== Infinity ? this.appCeiling : top + 9, grey: eyes ? (levelId, key) => { const b = bl.at(key); return b !== null && !exploredAt(s, levelId, key); } : null, sig: `shell:${eyes ? 'g' : ''}` };
    }
    // #2055: a place shown inside a building nobody is in: the building is opened, or its roof would hide what the DM asked to see.
    if (this.placeAt && !k.open.size && this.bld.count && this.appCeiling !== Infinity && this.bld.at(this.placeAt.col) !== null) {
      const open = new Set(); for (let i = 0; i < this.bld.count; i++) open.add(i);
      k = { open, ceiling: this.appCeiling, grey: null, sig: 'place' };
    }
    this.keep = k; this.open = k.open; this.ceiling = k.ceiling; this.grey = k.grey; this.greySig = k.sig;
  }
  setHighlights(hl) { this.dirty = true; const was = this.hl?.selected; this.hl = { move: [], area: [], range: [], areaBad: false, targets: [], allies: [], marked: null, selected: null, turn: null, column: null, plane: null, ...hl };
    if (this.hl.selected !== was) this.placeAt = null;
    if (this.state && this.bld?.count && this.hl.selected !== was) { const k = `${this.ceiling}|${this.greySig}`; this.#keep(); if (k !== `${this.ceiling}|${this.greySig}`) { this.terrainKey = ''; this.setState(this.state, []); } }       // #2032: whoever is looked at may open or close a building
    if (this.state) this.#buildOverlay(); }
  focus(id, snap = false, turn = false) {       // `turn`: a turn's look (standsFar); 'first' (#2339): a map's first look, which comes in from a far start and leaves the tilt; 'hero' (#2344): a player's look at their own hero, at the ordinary tilt, unless they have moved the view since the sea map's first look
    const a = this.actors.get(id); if (!a) return false;      // false: it has no figure yet (app.js's first look tries again, #1737)
    const aspect = (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1);
    // #2344: 'hero' does not ask that the view still stands where the sea map's first look left it (a party look may have pulled it back), only that no finger has moved it since.
    if (turn === 'hero' && this.hand !== (this.firstHand ?? 0)) turn = false;
    if (turn && (turn === 'hero' ? this.firstFar != null && aspect < 0.8 : standsFar(this.cam, this.firstFar, aspect))) {
      const c = this.cam, tilt = turn !== 'first' && c.pitch === FIRST_PITCH;       // the ordinary tilt too, as `frame` takes it (#2198)
      if (turn === 'first') this.firstFar = USUAL.upright;       // still a far start to a turn's look, which takes the tilt
      if (snap) { c.dist = USUAL.upright; c.distGoal = null; if (tilt) { c.pitch = USUAL_PITCH; c.pitchGoal = null; } } else { c.distGoal = USUAL.upright; if (tilt) c.pitchGoal = USUAL_PITCH; }
    }
    const end = restOf(a); this.handAt = this.hand; this.look = { x: end.x, z: end.z };
    // The view goes to the creature's place at its height too (#1715), so a level above or below the ground is looked at, not past.
    if (snap) { this.cam.x = end.x; this.cam.y = end.y; this.cam.z = end.z; this.cam.goal = null; } else this.cam.goal = { x: end.x, y: end.y, z: end.z };
    return true;
  }
  // #2055 (docs/specs/adventure-places.md, Decision 4): look at a place of the map and light `hexes` ('q,r') for two seconds. `at`: { level, q, r }. With `rect` (page pixels:
  // the part of the map no menu covers) the place comes to its middle, the zoom as it is. The floors above are the app's to lift (`setCeiling`, before this). Sent to nobody: it is this screen's view.
  lookAt(at, hexes = [], rect = null) {
    const s = this.state, lv = s?.map.levels.find((l) => l.id === at?.level); if (!lv) return false;
    const spotOf = (q, r) => stand(s.map, { q, r, z: lv.z }), w = spotOf(at.q, at.r), c0 = this.cam;
    let g = { x: w.x, y: w.y, z: w.z };
    if (rect && this.C) {
      let got = null;
      try { got = fitCamera({ project: (c, x, y, z) => this.#project(this.#camera(c), x, y, z), cam: { ...g, dist: c0.dist, yaw: c0.yaw, pitch: c0.pitch }, bodies: [{ ...g, up: 0.2, pad: 22 }], rect, centre: true, zoom: false }); }
      finally { this.#camera(); }
      if (got) g = { x: got.cam.x, y: got.cam.y, z: got.cam.z };
    }
    this.handAt = this.hand; this.look = { x: g.x, z: g.z }; c0.distGoal = null;
    if (this.reduced) { Object.assign(c0, g); c0.goal = null; } else c0.goal = g;
    const b = new Builder(this.G);
    for (const k of hexes) {
      const [q, r] = String(k).split(',').map(Number), p = spotOf(q, r);
      b.flatHex(p.x, p.z, p.y + 0.04, 0, 0.94, [...PLACE_COLOUR, 0.4]); b.flatHex(p.x, p.z, p.y + 0.05, 0.74, 0.94, [...PLACE_COLOUR, 0.95]);
    }
    this.placeLight.set(b); this.placeLight.show(true); this.placeLight.tint(1, 1, 1, 1);
    this.placeAt = { col: `${at.q},${at.r}`, z: this.appCeiling }; this.placeLit = { map: s.map.id, t0: clock() };
    const was = `${this.ceiling}|${this.greySig}`; this.#keep();
    if (was !== `${this.ceiling}|${this.greySig}`) { this.terrainKey = ''; this.setState(s, []); }
    this.dirty = true;
    return true;
  }
  // The place's light: steady with a slow pulse, gone after its two seconds or with the map it belongs to.
  #placeStep() {
    if (!this.placeLight.on) return;
    const p = this.placeLit, age = p ? this.now - p.t0 : Infinity;
    if (!p || p.map !== this.state?.map.id || age > PLACE_LIT) return void this.placeLight.show(false);
    this.placeLight.tint(1, 1, 1, age > PLACE_LIT - 0.4 ? Math.max(0, (PLACE_LIT - age) / 0.4) : 0.8 + 0.2 * Math.cos(age * 9));
  }
  // Where a creature's drawn body is on the screen (#1823): its foot, its head and how wide a finger must be to take it (the width of its cylinder, and on a phone never under 22 pixels: the same body `#march` and `#bodyAt` tap).
  // null where it has no figure (or none the viewer is shown). `at` is the camera's matrices (the current ones by default).
  bodyOf(id, C = this.C) {
    const a = this.actors.get(id); if (!a || !C || a.unseen) return null;
    const end = restOf(a), y0 = end.y + (a.lift ?? 0), b = this.#body(a), lies = this.hl.bodies && isBody(this.state?.entities[id]) ? this.#lying(C, a) : null;       // #2387: while a body is aimed at, it is where it lies, not where it stood
    const foot = this.#project(C, ...(lies?.foot ?? [end.x, y0, end.z])), head = this.#project(C, ...(lies?.head ?? [end.x, y0 + b.h, end.z])); if (!foot || !head) return null;
    return { x: foot.x, y: foot.y, head, r: this.#fingerR(C, end.x, y0, end.z, b.r) };
  }
  #fingerR(C, x, y, z, r) {       // r: the body's radius in drawing units (`#body`)
    const pxUnit = this.canvas.clientHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360)), far = Math.hypot(x - C.eye[0], y - C.eye[1], z - C.eye[2]) || 1;
    return Math.max(r * pxUnit / far, this.phone ? 22 : 0);
  }
  // The camera that shows the creatures `ids` (the first, the hero, always) whole in `rect` (page pixels: the part of the map that shows, `visibleRect`), or false where it is not needed or cannot be done: the caller then looks at the first as before.
  // It slides the middle towards the group and pulls back as far as the zoom may go (#1823); `centre`: bring just the first to the middle of `rect`, the zoom as it is (Next target); `snap` at once.
  // The view is a goal the camera eases to: the player's own pan or zoom drops it. Creatures with no figure, hidden ones, ones the ceiling lifts away and ones still appearing are not shown by it: they are left out.
  // `refit` (#1837): the same look asked again because the clear part of the map has changed (an armed attack's hint bar is taller): it is done only while the view is as the last `frame` or `focus` left it, from where the camera stands now; a pan, a zoom or a turn of the player's since drops it (false).
  // `near` (#2198): the camera may also come in, to no nearer than the ordinary look at one hero, unless the player has zoomed by hand in this fight.
  frame(ids, rect, { snap = false, centre = false, zoom = true, refit = false, near = false, walk = false } = {}) {
    if (walk) return this.#keepUp(ids[0], rect, walk === 'centre');
    const hero = this.actors.get(ids[0]); if (!hero || !this.C || !rect) return false;
    if (refit && this.hand !== this.handAt) return false;
    if (refit) { const to = this.cam.goal ?? this.cam; if (!this.look || Math.hypot(to.x - this.look.x, to.z - this.look.z) > 0.3) return false; }       // the view stands somewhere else than that look left it (set there by anything but a look): it is kept
    if (!refit) this.handAt = this.hand;
    const at = restOf, he = at(hero), c0 = this.cam;
    const keep = ids.filter((id, i) => { const a = this.actors.get(id); return i === 0 || (a && !a.unseen && !a.above && !a.melded && a.fade >= 1 && !this.state?.entities[id]?.dead); });
    const start = refit ? { x: c0.goal?.x ?? c0.x, y: he.y, z: c0.goal?.z ?? c0.z, dist: c0.distGoal ?? c0.dist, yaw: c0.yaw, pitch: c0.pitchGoal ?? c0.pitch }       // where the camera is going, or stands
      : { x: centre ? c0.x : he.x, y: he.y, z: centre ? c0.z : he.z, dist: c0.dist, yaw: c0.yaw, pitch: c0.pitchGoal ?? c0.pitch };
    const bodies = keep.map((id) => { const a = this.actors.get(id), e = at(a), y0 = e.y + (a.lift ?? 0), b = this.#body(a); return { x: e.x, y: y0, z: e.z, up: b.h, pad: this.#fingerR(this.C, e.x, y0, e.z, b.r) }; });
    let got = null;
    const usual = (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1) < 0.8 ? USUAL.upright : USUAL.wide, coming = near && !ownZoom(this.pinched, this.state?.encounter?.id);
    if (near && !refit && standsFar(c0, this.firstFar, (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1))) start.dist = usual;       // #2253: from the ordinary distance, pulled back as far as the foes need
    // #2198: still at the low tilt a backdrop map is first seen with, which nobody chose: coming in also takes the ordinary tilt, or the near walls stand in front of the figures.
    if (coming && start.pitch === FIRST_PITCH) start.pitch = USUAL_PITCH;
    const project = (c, x, y, z) => this.#project(this.#camera(c), x, y, z);
    const fit = (area) => fitCamera({ project, cam: start, bodies, rect: area, centre, zoom, near: coming ? usual : null });
    // #2306: `rect.clear`, the boxes of the buttons over the map's edge: nothing the look takes in is left under one.
    const under = (cam, b, box) => { const f = project(cam, b.x, b.y, b.z), h = project(cam, b.x, b.y + b.up, b.z); if (!f || !h) return false; const o = bodyBox({ x: f.x, y: f.y, head: h, r: b.pad }); return o.right > box.left && o.left < box.right && o.bottom > box.top && o.top < box.bottom; };
    try { got = clearOfButtons({ rect, buttons: rect.clear, fit, most: bodies.length, covered: (g, box) => bodies.slice(0, g?.kept ?? bodies.length).some((b) => under(g?.cam ?? start, b, box)) }); }
    finally { this.#camera(); }       // the picking reads the lens as the camera left it: put it back
    if (!got) return false;
    const g = got.cam; this.look = { x: g.x, z: g.z };
    if (snap) { c0.x = g.x; c0.y = g.y; c0.z = g.z; c0.dist = g.dist; c0.pitch = g.pitch; c0.goal = null; c0.distGoal = null; c0.pitchGoal = null; }
    else { c0.goal = { x: g.x, y: g.y, z: g.z }; c0.distGoal = g.dist === c0.dist ? null : g.dist; c0.pitchGoal = g.pitch === c0.pitch ? null : g.pitch; }
    return true;
  }
  // #2306: a phone's look after the hero `id` has walked (asked at once after `setState`, while the figure still stands where it set out). The camera moves only if it must: the hero is to end well inside `rect`
  // with the ground ahead of the walk showing, and then the two are brought to the middle of it, the zoom as it is. It is left alone while a finger is on the map, and by a player who has moved the map themselves
  // (since their last tap on it, or the last look) so far that the hero was off it. A finger that lands while it is on its way stops it. False where it cannot be judged, or with `centre` (a creature that can fly or swim:
  // its column of heights and the ground under it want it in the middle) where the view may move: the caller looks at it as before.
  #keepUp(id, rect, centre = false) {
    const a = this.actors.get(id); if (!a || !this.C || !rect) return false;
    if (this.fingers?.size) return true;
    const c = this.cam, end = restOf(a), was = a.was ?? end, b = this.#body(a), lift = a.lift ?? 0;
    const at = (p) => ({ x: p.x, y: p.y + lift, z: p.z, up: b.h, pad: this.#fingerR(this.C, p.x, p.y + lift, p.z, b.r) });
    const project = (cam, x, y, z) => this.#project(this.#camera(cam), x, y, z);
    const screen = (cam, o) => { const f = project(cam, o.x, o.y, o.z), h = project(cam, o.x, o.y + o.up, o.z); return f && h ? { x: f.x, y: f.y, head: h, r: o.pad } : null; };
    const to = { x: c.goal?.x ?? c.x, y: c.goal?.y ?? c.y, z: c.goal?.z ?? c.z, dist: c.distGoal ?? c.dist, yaw: c.yaw, pitch: c.pitchGoal ?? c.pitch };       // where the camera is going, or stands
    const hero = at(end), dx = end.x - was.x, dz = end.z - was.z, far = Math.hypot(dx, dz), k = AHEAD_FT * UNIT / (far || 1);
    const ahead = far > 0.1 ? at({ x: end.x + dx * k, y: end.y, z: end.z + dz * k }) : null;
    let got = null;
    try {
      if (this.hand > Math.max(this.handAt, this.tapHand ?? 0) && !bodyInView(screen(c, at(was)), rect)) return true;       // looking elsewhere
      if (centre) return false;
      if (bodyInView(screen(to, hero), wellInside(rect)) && (!ahead || pointInView(project(to, ahead.x, ahead.y, ahead.z), rect))) return true;
      got = fitCamera({ project, cam: { x: hero.x, y: end.y, z: hero.z, dist: to.dist, yaw: to.yaw, pitch: to.pitch }, bodies: ahead ? [hero, ahead] : [hero], rect, centre: true, zoom: false });
    } finally { this.#camera(); }
    if (!got) return false;
    this.handAt = this.hand; this.look = { x: got.cam.x, z: got.cam.z }; c.distGoal = null;
    c.goal = this.walkGoal = { x: got.cam.x, y: got.cam.y, z: got.cam.z };
    return true;
  }
  // A tap the menu's dimmed map took on the canvas's behalf (#793): x and y are the page's (client) coordinates; it goes where a tap on the canvas would.
  tapAt(cx, cy, pointer = 'touch') {
    const r = this.canvas.getBoundingClientRect(), p = [cx - r.left, cy - r.top];
    if (this.onPoint) { this.onPoint(p[0], p[1]); return; }
    this.#tapped(p, pointer);
  }
  // What a tap reports (#1820: a tap that met nothing is reported as that, so the app can say so). #1881: with `named`, the labels under the tap, and `far`, the distance of the creature the ray met, for the app's choice between them (tilepick.js `takeName`).
  #tapped(p, pointer) { this.onTap(this.#hitOf(p, pointer)); }
  #hitOf(p, pointer) {
    const hit = this.#pick(...p), named = hit?.body ? [] : this.#namesAt(...p), a = hit?.id ? this.actors.get(hit.id) : null, far = a && this.C ? this.#farOf(a, this.C) : null;
    const shellHex = hit ? null : this.#shellHex(...p);       // #2049: a tap that met no floor but met the closed keep's drawn shell
    const more = { ...(named.length ? { named, ...(far !== null ? { far } : {}) } : {}), ...(shellHex ? { shellHex } : {}) };
    return hit ? { ...hit, ...more, pointer, at: p } : { none: true, hex: null, id: null, along: [], ...more, pointer, at: p };
  }
  // #2049 (dress rehearsal KT50, finding 5): the hex under the closed keep's roof or wall that a tap met, as { q, r, z } (z: the ground the shell sends for that column), or null. Only a column of `map.shell.tiles` (what the player was
  // sent) is ever named, and only while the shell is drawn closed: no tile of the inside is read, nor any hex the ray passes beyond. The app takes it as the tap's hex for an armed area, never for a walk.
  #shellHex(px, py) {
    const C = this.C, sh = this.state?.map.shell, sc = this.shell;
    if (!C || !sh?.tiles.length || this.shellOpen || !sc.geom) return null;
    const d = this.#dir(C, px, py), near = nearestTag(C.eye, d, sc.geom.attributes.position.data.array, sc.n, this.shellMarks);
    if (!near) return null;
    for (const dt of [0, 0.25]) {       // a wall is met on the edge of its column: a step on, into the building's own
      const t = near.t + dt, h = this.G.fromWorld(C.eye[0] + d[0] * t, C.eye[2] + d[2] * t), k = `${h.q},${h.r}`, tile = sh.tiles.find((x) => x.k === k);
      if (tile) return { q: h.q, r: h.r, z: tile.base };
    }
    return null;
  }
  // #1897: what a tap at a page point would report, sent nowhere: the app asks it for what lies under a height tag besides the tag's own creature.
  hitAt(cx, cy, pointer = 'touch') { const r = this.canvas.getBoundingClientRect(); return this.#hitOf([cx - r.left, cy - r.top], pointer); }
  planeHex(px, py, feet = 0) { const p = this.#plane(px, py, feet); return p && this.G.fromWorld(p[0], p[1]); }
  // The cell of a level's tile that the ray through a pixel meets first, at the tile's drawn top (the map editor's tap, #738); the base plane's cell where it meets none.
  tileHex(px, py, level) {
    const C = this.C; if (!C || !level) return null;
    const hit = tileAlongRay({ eye: C.eye, dir: this.#dir(C, px, py), level, G: this.G, topOf: (t) => surfY(level.z + (t.h ?? 0), t), planeAt: planeY(level.z) });
    return hit?.hex ?? null;
  }
  planePoint(px, py, feet = 0) { const p = this.#plane(px, py, feet); return p && [p[0] / UNIT, p[1] / UNIT]; }
  #plane(px, py, feet) {
    const C = this.C; if (!C) return null;
    const d = this.#dir(C, px, py), t = (surfY(feet) - C.eye[1]) / d[1];
    if (!(t > 0) || t > 400) return null;
    return [C.eye[0] + d[0] * t, C.eye[2] + d[2] * t];
  }
  // The direction of the ray through a canvas pixel: Three unprojects it (the inset is in the projection matrix).
  #dir(C, px, py) {
    const v = new THREE.Vector3((px / this.canvas.clientWidth) * 2 - 1, 1 - (py / this.canvas.clientHeight) * 2, 0.5).unproject(this.camera);
    return norm([v.x - C.eye[0], v.y - C.eye[1], v.z - C.eye[2]]);
  }
  // The camera's turn about the board and its height above it (radians), read-only: the dice lie in the board's plane as seen from here.
  // `at` is the point it looks at in drawing units (its y the floor there, which the camera follows, #1715); `project(x, y, z)` takes a point of the world to the page's pixels ({ x, y }, null behind the eye)
  // and `ground(px, py, y)` takes a pixel to the point of the horizontal plane at height `y` it shows ({ x, z }, null above the horizon): the 3D dice stand on the board with them (dice.js).
  cameraAngles() {
    const c = this.cam;
    return { yaw: c.yaw, pitch: c.pitch, turns: this.turns, at: [c.x, c.y, c.z],
      project: (x, y, z) => { const C = this.C; return C ? this.#project(C, x, y, z) : null; },
      ground: (px, py, y) => { const C = this.C; if (!C) return null; const d = this.#dir(C, px, py), t = (y - C.eye[1]) / d[1]; return t > 0 && t < 400 ? { x: C.eye[0] + d[0] * t, z: C.eye[2] + d[2] * t } : null; } };
  }
  screenAxes() {
    const C = this.C ?? this.#camera(), u = (a) => { const l = Math.hypot(a[0], a[2]) || 1; return [a[0] / l, a[2] / l]; };
    return { right: u(C.r), up: u(C.f) };
  }
  // #2022 (adventure-places.md, Decision 5): the DM's marks of a module's places, as `marksFor` (adventurepanel.js) gives them: [{ key, level, q, r, symbols, words, faint, lit }]. Each is a button over the map, placed each
  // frame at its cell like a creature's label, 44 px to the finger: a tap is `onPlaceMark(key)` and never reaches the map; a mouse over it or a press of 400 ms is `onMarkHover(mark, how, point)` ('hover',
  // 'press', 'clear'). `small`: a fight is on, an action is armed or the editor is open: drawn small, and they take no taps. Never drawn in the players' look; a mark of a level lifted away is not drawn.
  setPlaceMarks(marks = [], { small = false } = {}) {
    const list = this.playersLook ? [] : marks, sig = JSON.stringify([list, small, !!this.playersLook]);
    if (sig === this.markSig) return;
    this.markSig = sig;
    for (const m of this.markEls ?? []) m.el.remove();
    this.markEls = list.map((m) => {
      const el = document.createElement('button');
      el.type = 'button'; el.className = `place-mark${m.faint ? ' faint' : ''}${m.lit ? ' lit' : ''}${small ? ' small' : ''}`; el.dataset.key = m.key; el.setAttribute('aria-label', m.words);
      el.innerHTML = `<span class="pm-in">${m.symbols.map((x) => `<span class="pm-s">${symbol(MARK_SYMBOLS[x.kind])}${x.n > 1 ? `<small>${x.n}</small>` : ''}</span>`).join('')}</span>`;
      if (small) { el.tabIndex = -1; el.setAttribute('aria-hidden', 'true'); }
      else {
        let timer = 0, pressed = false;
        const at = () => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 8 }; };
        el.addEventListener('pointerenter', (ev) => { if (ev.pointerType === 'mouse') this.onMarkHover?.(m, 'hover', at()); });
        el.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') this.onMarkHover?.(null, 'clear'); });
        el.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); pressed = false; clearTimeout(timer); if (ev.pointerType !== 'mouse') timer = setTimeout(() => { pressed = true; this.onMarkHover?.(m, 'press', at()); }, 400); });
        for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, () => clearTimeout(timer));
        el.addEventListener('contextmenu', (ev) => ev.preventDefault());
        el.addEventListener('click', (ev) => { ev.stopPropagation(); if (pressed) { pressed = false; return; } this.onPlaceMark?.(m.key); });
      }
      this.labels.append(el);
      return { m, el, box: null, at: null };
    });
    this.dirty = true;
  }
  // #2125 (docs/specs/shops.md, Decision 8): the outlines of the shop areas, as shopareas.js `outlines` gives them: [{ key, level, name, dashed, sides: [{ a, b, at }] }]. A line just inside each side that faces out,
  // with a faint band of the same tint behind it (it shows where the line runs along a wall's foot), dashed when no store there is shown to players. On the ground and under the creatures; the name is
  // words over the map that take no tap. The players' look draws no dashed one. A map with none builds nothing.
  setAreas(areas = []) {
    const sig = JSON.stringify(areas); if (sig === this.areaSig) return;
    this.areaSig = sig; this.areas = this.playersLook ? areas.filter((a) => !a.dashed).map((a) => ({ ...a, name: a.shown ?? a.name })) : areas; this.dirty = true;
    for (const k of this.areaEls) k.el.remove();
    this.areaEls = this.areas.map((a) => { const el = document.createElement('div'); el.className = `area-name${a.dashed ? ' dashed' : ''}`; el.textContent = a.name; el.style.display = 'none'; this.labels.append(el); return { a, el, at: null, box: null, spots: [] }; });
    if (this.state) this.#buildAreas();
  }
  #buildAreas() {
    const b = new Builder(this.G), m = this.state.map, line = [0.36, 0.9, 0.82, 0.95], ink = [0.04, 0.1, 0.1, 0.55];
    for (const k of this.areaEls) {
      k.spots = [];
      if (!(m.levels.find((l) => l.id === k.a.level)?.z <= this.ceiling)) continue;       // a level lifted away
      for (const { a, b: e, at, by } of k.a.sides) {
        const c = stand(m, at), rim = by ? stand(m, by).y - c.y : 0, y = c.y + (rim > 0 && rim < 0.4 ? rim : 0) + 0.03, ax = a[0] * UNIT, az = a[1] * UNIT, dx = e[0] * UNIT - ax, dz = e[1] * UNIT - az, len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
        const s = (c.x - ax) * -uz + (c.z - az) * ux > 0 ? 1 : -1, nx = -uz * s, nz = ux * s;       // n: from the side into the area
        // A strip from `t0` to `t1` along the side, `d0` to `d1` inside it, face up whichever way the side runs.
        const strip = (t0, t1, d0, d1, h, col) => {
          const p = (t, d) => [ax + ux * t + nx * d, y + h, az + uz * t + nz * d], q = [p(t0, d0), p(t0, d1), p(t1, d1), p(t1, d0)];
          if (s > 0) b.quad(q[0], q[1], q[2], q[3], col); else b.quad(q[3], q[2], q[1], q[0], col);
        };
        strip(0, len, 0, 0.3, 0, [line[0], line[1], line[2], 0.2]);
        const runs = k.a.dashed ? [0, 1].map((i) => [len * (i * 0.5 + 0.1), len * (i * 0.5 + 0.4)]) : [[0, len]];
        for (const [t0, t1] of runs) { strip(t0, t1, 0.02, 0.14, 0.004, ink); strip(t0, t1, 0.045, 0.115, 0.008, line); }
        k.spots.push({ x: ax + dx / 2, y, z: az + dz / 2, at });
      }
    }
    this.areaLine.set(b); this.dirty = true;
  }
  // Where each area's name goes this frame: under the side of the outline nearest the viewer that no creature's body is on, and not over a closed building; none free, no name.
  #placeAreas(C, items) {
    if (!this.areaEls.length) return;
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight, bodies = [];
    for (const [id, a] of this.actors) { const p = a.above ? null : this.bodyOf(id, C); if (p) bodies.push({ x: p.x - p.r, y: p.head.y, w: 2 * p.r, h: p.y - p.head.y }); }
    for (const k of this.areaEls) {
      k.at = null;
      const on = k.spots.map((s) => ({ s, p: this.#project(C, s.x, s.y, s.z) })).filter(({ p }) => p && p.x > 0 && p.x < W && p.y > 0 && p.y < H);
      if (!on.length) continue;
      if (!k.box) { const was = k.el.style.display; k.el.style.display = ''; const r = pageRect(k.el); k.el.style.display = was; k.box = { w: r.width, h: r.height }; }
      const mid = on.reduce((n, o) => n + o.p.x, 0) / on.length, { w, h } = k.box;
      on.sort((o, q) => (q.p.y - Math.abs(q.p.x - mid) * 0.3) - (o.p.y - Math.abs(o.p.x - mid) * 0.3));
      for (const { s, p } of on.slice(0, 12)) {
        const box = { x: p.x - w / 2, y: p.y + 3, w, h };
        if (this.#shut({ pos: s.at }) || bodies.some((r) => box.x < r.x + r.w && r.x < box.x + w && box.y < r.y + r.h && r.y < box.y + h)) continue;
        k.at = { x: p.x, y: box.y }; items.push({ id: `area:${k.a.key}`, mark: true, tier: TIER.mark, dist: 0, name: box }); break;
      }
    }
  }
  setPins(points, levelZ = 0) { this.pins = points.map((p) => [...p]); this.pinZ = levelZ; if (this.state) this.#buildOverlay(); }
  setBars(bars, levelZ = 0) { this.bars = bars; this.barZ = levelZ; if (this.state) this.#buildOverlay(); }
  screenPoint(x, y, feet = 0) { return this.C ? this.#project(this.C, x * UNIT, surfY(feet), y * UNIT) : null; }
  hasPicture(levelId) {
    const l = this.state?.map.levels.find((x) => x.id === levelId);
    return !!l?.image && this.images.get(l.image.asset)?.state === 'ready';
  }
  zonesAt(hex) {
    if (!hex || !this.state) return [];
    const at = (hs) => hs?.some((h) => h.q === hex.q && h.r === hex.r);
    return (this.state.effects ?? []).filter((fx) => at(zoneHexes(this.state, fx)?.hexes) || at(terrainCells(this.state, fx)?.cells)).map(zoneLabel);
  }
  screenOf(hex, up = 0) { const w = this.#stand(hex); return this.C ? this.#project(this.C, w.x, w.y + up, w.z) : null; }       // `up`: drawing units above the floor (a rider's saddle)
  screenOfPawn(id, up = 0) { const a = this.actors.get(id); return a && this.C ? this.#project(this.C, a.x, a.y + up, a.z) : null; }       // where a pawn is drawn, `up` drawing units over its foot (the smoke script's, to tap a rider and a mount apart)
  rotate(d) { this.cam.yaw += d; this.#turned(); }
  // The follow camera (docs/specs/keyboard.md): turn, eased, to look along `yaw`; `snap` at once (reduced motion). A manual turn cancels it.
  face(yaw, snap = false) {
    const c = this.cam, goal = c.yaw + Math.atan2(Math.sin(yaw - c.yaw), Math.cos(yaw - c.yaw));
    if (snap) { c.yaw = goal; c.yawGoal = null; } else c.yawGoal = goal;
  }
  tilt(d) { this.cam.pitch = Math.max(0.45, Math.min(1.45, this.cam.pitch + d)); this.#turned(); }
  #turned() { this.cam.yawGoal = null; this.cam.pitchGoal = null; this.turns++; this.hand++; }
  pan(dx, dy) { panBy(this.cam, dx, dy); this.#turned(); }       // #1840: the pan keys; a manual move of the view, counted as a turn (following stops until the next walk or Space)
  zoom(f) { this.hand++; this.firstFar = null; this.pinched = zoomedBy(this.pinched, this.state?.encounter?.id, f); this.cam.distGoal = null; this.cam.pitchGoal = null; this.cam.dist = Math.max(ZOOM.min, Math.min(Math.max(ZOOM.max, this.cam.dist), this.cam.dist * f)); }       // #2077: the first view of a backdrop may stand farther back than the zoom goes: zooming in from it is smooth, and out never goes past it
  stats() {
    const f = this.frameTimes, s = [...f].sort((a, b) => a - b);
    return { frameMs: s.length ? s[s.length >> 1] : 0, triangles: this.three.info.render.triangles, grounds: this.gr.data ? { tris: Math.round(this.gr.data.tris), moving: this.gr.moving, meshes: this.gr.meshes.length } : null, quality: this.gov.step, pixelRatio: this.gov.ratio, drawCalls: this.drawCalls, shadows: this.sh.on, shadowMode: this.shMode, shadowCalls: this.sh.calls, shadowPasses: this.sh.passes, renders: this.renders, shadowSize: this.sh.on ? this.sh.size : 0 };
  }
  dispose() {
    if (this.dead) return;
    this.dead = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); this.off?.(); this.canvas.removeEventListener('webglcontextrestored', this.onWake); document.removeEventListener('visibilitychange', this.onWake); window.removeEventListener('hextable-shadows', this.onShadows); window.removeEventListener('hextable-models', this.onModels); window.removeEventListener('hextable-scenery', this.onScenery); this.#groundsFree(); window.removeEventListener('hextable-ui', this.onUi); window.removeEventListener('hextable-arena-flash', this.onFlash); window.removeEventListener('hextable-attack-times', this.onTimes); window.removeEventListener('hextable-unwait', this.onUnwait); this.#shadowFree();
    this.fx?.clear(); this.#landAll();
    for (const a of this.actors.values()) { a.el.remove(); a.piece.free(); a.xray.free(); a.blob.free(); a.dying?.piece.free(); a.pup?.dispose(); }
    for (const m of [...(this.markEls ?? []), ...this.areaEls]) m.el.remove();
    this.things?.clear(); this.models?.dispose(); this.tbl?.models?.dispose(); this.models = null; this.tbl = null;
    for (const f of this.figs.values()) f.piece.free();
    for (const g of this.ghosts) this.#dropGhost(g);
    for (const v of this.veils.values()) v.piece.free();
    for (const f of this.floaters) f.el.remove();
    for (const el of this.traceEls) el.remove();
    for (const p of [this.trace, this.terrain, this.wallMesh, this.grid, this.overlay, this.reachLine, this.mist, this.shadows, this.edge, this.flash, this.doorMesh, this.blobGeom, this.shell, this.placeLight, this.areaLine, this.sinkFx?.piece, ...this.desk.values()]) p?.free();
    this.#clearPictures();
    for (const r of this.images.values()) r.tex?.dispose();
    this.actors.clear(); this.floaters = []; this.state = null;
    this.three.dispose();
  }
  #measure(ms, now) {
    this.frameTimes.push(ms); if (this.frameTimes.length > 120) this.frameTimes.shift();
    this.drawCalls = this.three.info.render.calls;
    if (this.gov.sample(ms, now) !== null) { this.#applyLevel(); this.#resize(); this.#recapLights(); if (this.#recap()) this.#modelsReady(); }       // the last step halves the cap
  }
  floater(id, text, cls = '', delay = 0, blow = 0) {       // blow: how much of the delay waits for a hit time (#2245)
    const el = document.createElement('div');
    el.className = `floater ${cls}`; el.textContent = text; el.style.visibility = 'hidden';
    this.labels.append(el);
    this.floaters.push({ id, el, t: -delay, blow, life: 1.5, once: text === 'Spotted!' });
  }

  // ---------- building ----------
  #stand(h) { return stand(this.state.map, h); }
  #makeBlob() { this.blobGeom.set(makeBlob(this.theme)); this.blobGeom.show(false); for (const a of this.actors.values()) a.blob.share(this.blobGeom); }

  // ---------- level pictures ----------
  #pictureSig() {
    return this.state.map.levels.map((l) => (l.image ? `${l.image.asset}@${l.image.feet}@${l.image.origin}@${l.z}@${this.images.get(l.image.asset)?.state === 'ready' ? 1 : 0}` : '-')).join('|');
  }
  #fetchPictures() {
    if (!this.assetUrl) return;
    const now = performance.now();
    for (const l of this.state.map.levels) {
      const id = l.image?.asset, had = id && this.images.get(id);
      if (!id || (had && (had.state !== 'failed' || had.tries >= 3 || now - had.at < RETRY_MS))) continue;
      this.#loadPicture(id, (had?.tries ?? 0) + 1);
    }
  }
  async #loadPicture(id, tries) {
    const rec = { state: 'loading', tex: null, at: performance.now(), tries };
    this.images.set(id, rec);
    try {
      const img = new Image();
      img.src = await this.assetUrl(id);
      await img.decode();
      const max = Math.min(2048, this.three.capabilities.maxTextureSize), pot = (n) => 2 ** Math.max(0, Math.min(Math.log2(max), Math.round(Math.log2(Math.max(1, n)))));
      const cv = document.createElement('canvas');
      cv.width = pot(img.naturalWidth); cv.height = pot(img.naturalHeight);
      const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, cv.width, cv.height);
      const tex = new THREE.CanvasTexture(cv);
      tex.flipY = false; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      rec.tex = tex; rec.state = 'ready';
      if (this.dead) { tex.dispose(); return; }
      if (this.state) this.setState(this.state, []);
      this.onPicture?.();
    } catch {
      rec.state = 'failed'; rec.at = performance.now();
      if (tries < 3) setTimeout(() => this.state && !this.dead && this.#fetchPictures(), RETRY_MS + 100);
    }
  }
  #clearPictures() { for (const m of this.picMeshes) { this.scene.remove(m); m.geometry.dispose(); this.receivers.delete(m.material); this.openable.delete(m.material); m.material.dispose(); } this.picMeshes = []; }

  // ---------- grounds (B6) ----------
  // The backdrop's meshes, made again only when the backdrop or the outline of the map's ground changes (grounds.js `groundsSig`).
  #syncGrounds() {
    const map = this.state?.map, sig = !map?.backdrop ? '' : GD ? GD.groundsSig(map) : '\u0001';      // '\u0001': a backdrop, the module not loaded yet
    if (sig === this.gr.sig) return;
    if (sig && !GD) {                                      // the module comes first; then the grounds are built from the map as it is then
      if (!this.gr.loading) this.gr.loading = import('./grounds.js').then((m) => { GD = m; this.gr.sig = '\u0000'; if (this.state && !this.dead) this.setState(this.state, []); this.dirty = true; }).catch(() => { this.gr.loading = null; });       // setState: the grounds, and the terrain with the rock below the land (#2072)
      return;
    }
    this.#groundsFree(); this.gr.sig = sig; this.dirty = true;
    const t = this.theme?.tiles ?? {}, data = sig ? GD.buildGrounds(map, { grass: t.grass, rock: t.rock }) : null;
    this.gr.data = data;
    if (!data) return;
    // A new map with a backdrop is first seen from behind the party, looking over it at the headland and out to sea (grounds.js firstYaw), drawn back to the
    // farthest zoom and as low as the cameras go, so with the lens of a shallow view (lensShift) the party is in the foreground and the keep, its cliff, the sea
    // and the sky beyond (the app's own following moves the middle, not the turn). Only once per map: a backdrop the DM changes keeps the view where it is.
    if (data.seaward && map.id !== this.gr.framed) {
      this.gr.framed = map.id;
      const pc = Object.values(this.state.entities).find((e) => e.side === 'party' && e.pos), w = pc ? spot(map, pc, pc.pos) : { x: data.centre[0], z: data.centre[1] };
      // #2077 (look pass 3, item 3): a narrow screen (a phone held upright) looks straight at the headland and stands back until the keep is across the picture (grounds.js firstDist).
      const aspect = (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1), narrow = aspect < 0.8 && !belowLand(pc?.pos, map), yaw = GD.firstYaw(narrow ? { ...data, centre: keepMiddle(map) ?? data.centre } : data, [w.x, w.z], GD.sunAt(this.state?.clock ?? 480, data.sky) ?? SUN, narrow);
      Object.assign(this.cam, { yaw, yawGoal: null, pitch: FIRST_PITCH, pitchGoal: null, dist: narrow ? GD.firstDist(data, [w.x, w.z], { yaw, pitch: FIRST_PITCH, aspect, min: ZOOM.max }) : ZOOM.max, distGoal: null });       // a hero in the cellars is looked at as before
      this.firstFar = narrow ? this.cam.dist : null; this.firstHand = this.hand;
      queueMicrotask(() => { if (!this.dead) window.dispatchEvent(new CustomEvent('hextable-first-view')); });       // #2339: the page looks at its heroes, after a drawing that may have come late (grounds.js is loaded when first needed)
    }
    const u = this.u, mesh = (geom, mat, order) => { const m = new THREE.Mesh(geom, mat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.renderOrder = order; this.scene.add(m); this.gr.meshes.push(m); return m; };
    const tris = (arr) => {
      const g = new THREE.BufferGeometry(), ib = new THREE.InterleavedBuffer(arr, 9);
      g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0)); g.setAttribute('normal', new THREE.InterleavedBufferAttribute(ib, 3, 3)); g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(ib, 3, 6));
      return g;
    };
    const landMat = new THREE.ShaderMaterial({ uniforms: { uLight: u.light, uGrade: u.grade, uFill: u.fill, uFog: u.fog, uHorizon: u.horizon, uSun: u.sun, uEye: u.eye, uTime: u.time, uCloud: u.cloud }, vertexShader: GD.LAND_VS, fragmentShader: GD.LAND_FS, side: THREE.DoubleSide });
    this.gr.land = [];
    for (const arr of [data.land, data.fill, data.cliff]) if (arr.length) { const m = mesh(tris(arr), landMat, -2); m.layers.enable(1); this.gr.land.push(m); }       // the land and the cliff cast shadows into the map's sun as the walls do
    const deep = { value: new THREE.Vector3(0.02, 0.14, 0.22) };       // the deep water's colour, shared with the sky's sea past the far plane
    // #2077: what lies past the far plane (grounds.js FAR_GLSL), the same uniforms for the sky and the far part of the sea, so they meet without a seam.
    const far = { uSea: { value: data.sea ? 1 : 0 }, uLandY: { value: data.yLand }, uSeaward: { value: new THREE.Vector2(...(data.seaward ?? [0, 0])) }, uCoast: { value: new THREE.Vector3(...(data.coast ? [data.coast[0], data.coast[1], 1] : [0, 0, data.allLand ? 2 : 0])) }, uLandCol: { value: new THREE.Vector3(...(data.landColour ?? [0.43, 0.56, 0.33])) } };
    if (data.sea) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(data.sea.pos, 3)); g.setAttribute('aShore', new THREE.BufferAttribute(data.sea.shore, 1)); g.setIndex(data.sea.index);
      const lake = data.sea.kind === 'lake';
      deep.value.set(...(lake ? [0.05, 0.16, 0.17] : [0.02, 0.14, 0.22]));
      this.gr.sea = mesh(g, new THREE.ShaderMaterial({ uniforms: { uTime: u.time, uAmp: { value: lake ? 0.06 : 0.16 }, uFoam: { value: lake ? 0.35 : 1 }, uFog: u.fog, uCloud: u.cloud, uHorizon: u.horizon, uZenith: u.zenith, uSun: u.sun, uLight: u.light, uGrade: u.grade, uEye: u.eye,
        uDeep: deep, ...far, uShallow: { value: new THREE.Vector3(...(lake ? [0.12, 0.28, 0.25] : [0.07, 0.36, 0.4])) } }, vertexShader: GD.SEA_VS, fragmentShader: GD.SEA_FS }), -1);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.gr.sky = mesh(sg, new THREE.ShaderMaterial({ uniforms: { uInvVP: u.invVP, uHorizon: u.horizon, uZenith: u.zenith, uSun: u.sun, uLight: u.light, uTime: u.time, uCloud: u.cloud,
      uEye: u.eye, uDeep: deep, uGrade: u.grade, uSeaY: { value: data.sea?.y ?? 0 }, ...far }, vertexShader: GD.SKY_VS, fragmentShader: GD.SKY_FS, depthWrite: false, depthFunc: THREE.LessEqualDepth }), 999);
  }
  #groundsFree() {
    const mats = new Set();
    for (const m of this.gr.meshes) { this.scene.remove(m); m.geometry.dispose(); mats.add(m.material); }
    for (const m of mats) m.dispose();
    this.gr.meshes = []; this.gr.land = []; this.gr.sea = null; this.gr.sky = null; this.gr.data = null; this.gr.sig = '';
  }
  // Each frame: the sky's colours for the hour (they are the fog colour too, so the map and the sea fade into the horizon), the fog drawn out to the far plane, the
  // land and cliff hidden while the view is under the land (a cellar), and the clock of the waves: it runs only while the scenery moves and the page is shown, and then
  // the table is drawn at the idle rate (IDLE_MODEL_S) and no faster. Returns the sky colour to clear with, or null with no backdrop.
  #groundsStep(lt, c) {
    const d = this.gr.data;
    if (!d) return null;
    const show = d.landZ === null || this.ceiling >= d.landZ;
    const clk = this.state?.clock ?? 480, col = show ? GD.skyColours(lt, d.sky, clk) : GD.underColours(), u = this.u;
    u.horizon.value.set(...col.horizon); u.zenith.value.set(...col.zenith); u.sun.value.set(...col.sun);
    // The sun of the hour (low and warm late in the day), the sky's light on upright faces, and the warmth of a low sun on everything: only while a backdrop is drawn.
    // #2072: below the land none of it: the fixed sun of a map with no backdrop, no sky light, no warmth, and the dark of the rock for the clear and fog colour.
    u.light.value.set(...((show && GD.sunAt(clk, d.sky)) || SUN)); u.fill.value.set(...col.fill);
    const start = Math.min(c.dist + 30, 120); u.fog.value.set(start, Math.max(40, 196 - start));
    if (this.gr.sky && this.gr.sky.visible !== show) { this.gr.sky.visible = show; this.dirty = true; }       // #2072: no sky inside the rock
    for (const m of this.gr.land) if (m.visible !== show) { m.visible = show; this.dirty = true; }
    // #2072 (KT52 finding 2): nor the sea: a cellar is inside the rock, not a platform over open water.
    if (this.gr.sea && this.gr.sea.visible !== show) { this.gr.sea.visible = show; this.dirty = true; }
    this.sceneryMode ??= GD.sceneryMode(...this.sceneryAsked);
    const moving = GD.sceneryMoves(this.sceneryMode, this.gov.level, this.reduced) && !document.hidden;
    if (moving !== this.gr.moving) { this.gr.moving = moving; this.dirty = true; }
    const tick = GD.sceneryClock({ moving, now: this.now, drawnAt: this.drawnAt, t0: this.gr.t0, idle: IDLE_MODEL_S });
    if (tick) { u.time.value = tick.time; if (tick.redraw) this.dirty = true; }
    return col;
  }

  // #2072 (KT52 finding 2): below the land of a backdrop, the rock round the level looked at (grounds.js rockAround), for buildTerrain; null otherwise or before grounds.js is loaded.
  #rock() {
    const r = GD && this.state?.map.backdrop ? GD.rockAround(this.state.map, this.ceiling) : null;
    return r && { ...r, wells: wellsOf(this.state.map, this.state.entities, this.ceiling), steps: this.steps, colour: (i) => GD.rockColour(i, r.rings) };       // #2289: and the bowl round whoever is down a stair
  }
  #buildTerrain() {
    const s = this.state, built = buildTerrain({ map: s.map, enc: s.encounter, sight: s.sight, entities: s.entities, theme: this.theme, ceiling: this.ceiling, steps: this.steps, rock: this.#rock(), hasPicture: (id) => this.hasPicture(id), mist: this.grey, closed: this.bld?.count ? (k) => { const b = this.bld.at(k); return b !== null && !this.open.has(b); } : null });
    this.#clearPictures();
    for (const p of built.pictures) {                                      // a level's picture: a textured quad, lit by the hour and fogged like the rest
      const g = new THREE.BufferGeometry(), { x0, x1, z0, z1, y } = p;
      g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0], 2));
      const [vertexShader, fragmentShader] = opening(VS_PIC, FS_PIC);
      const m = new THREE.ShaderMaterial({ uniforms: { uFog: this.u.fog, uSky: this.u.sky, uGrade: this.u.grade, uLight: this.u.light, uTex: { value: this.images.get(p.asset)?.tex }, ...this.u.sh, ...this.u.open }, vertexShader, fragmentShader, side: THREE.DoubleSide });
      m.defines = { ...(this.sh.on && { SHADOWS: '' }), ...(this.opening && { OPENING: '' }) }; this.receivers.add(m); this.openable.add(m);
      const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.matrixWorldAutoUpdate = false; mesh.renderOrder = 1;
      this.scene.add(mesh); this.picMeshes.push(mesh);
    }
    this.overgrown = built.overgrown;                                      // how many overgrown tiles the map drew (the smoke pass reads it)
    this.floorData = built.floorData; markBuildings(this.floorData, this.bld); this.#measureBoard(built.terrain.d);
    this.terrain.set(built.terrain); this.grid.set(built.grid); this.shadows.set(built.shadows);
    const e = buildEdge({ map: s.map, enc: s.encounter, theme: this.theme, ceiling: this.ceiling }); this.edge.set(e.b); this.edgeBase = e.base;
    this.#buildWalls(true);
  }
  // B4 (buildings-look.md, Decision 2): the room the selected creature stands in, which the cut-away opens. Null with nobody selected: the rule by
  // facing alone. Only the buildings keepOf opens (one someone is in) are cut at all.
  #lookKey() { const e = this.state?.entities[this.hl?.selected]; return e?.pos ? `${e.id}:${e.pos.q},${e.pos.r},${e.pos.z ?? 0}` : ''; }
  #cutLook() {
    const s = this.state, e = s?.entities[this.hl?.selected], look = e?.pos && this.floorData.length ? roomLook(s.map, this.floorData, e.pos) : null;
    return look ? { ...look, reach: 60, building: this.bld?.count ? insideOf(s.map, this.bld, e.pos) : null } : null;
  }
  #buildWalls(force = false) {
    const lk = this.#lookKey();
    if (force || lk !== this.cutLookKey) { this.cutLookKey = lk; const was = this.cutLook?.room; this.cutLook = this.#cutLook(); if (this.cutLook?.room !== was) this.cutState = null; }
    const look = this.cutLook, open = (r) => r.building === null || r.building === undefined || this.open.has(r.building);       // a building nobody is in stays closed (keepOf)
    const cut = cutSetFor(this.theme, this.floorData, this.cam.yaw, open, look, this.cutState), sig = cut ? [...cut].sort().join() : '';
    this.cutState = cut?.state ?? null;
    this.cutYaw = this.cam.yaw;
    if (!force && sig === this.cutSig) return;
    this.cutSig = sig; this.wallsDirty = false;
    const { b, doorInfo, modelled, ghost } = buildWalls({ map: this.state.map, theme: this.theme, ceiling: this.ceiling, floorData: this.floorData, cut, doors: this.doors, mist: this.grey, rise: this.bld?.count ? (lv, pt) => riseOf(this.state.map, this.bld, this.open, lv, pt) : null, models: this.#modelled() });
    this.standIns = ghost; this.things?.place(modelled);
    this.#drawThings();
    this.doorInfo = doorInfo; this.wallMarks = b.marks;       // #2023: what each run of triangles is, for the pointer
    this.wallMesh.set(b);
  }
  // A creature that is not drawn, named or picked because of where it stands (#2032): inside a building no one is in (a creature of the party or the one selected would open it), or on a tile of an open
  // building the viewer has not explored.
  #shut(e) { return shutIn(this.state, this.bld, this.keep, e); }
  // The outside of a building the party has not been shown the inside of (#2034, rules view-map.js `shellOf`): while no one is inside, its roof and its outer walls, drawn as the closed keep (a wall to the roof,
  // the roof over all), where the map sent no tile of its own; once someone is inside, the roof and the walls lift away and a column of it that nothing was sent of is a block of grey mist, as the cut-away does for a room not explored.
  // The blocks and wall pieces of the shell as they stand now, in drawing units: what hides a creature that is drawn (#2034). Closed, a roof slab over each column and the walls up to it; open, the low mist of
  // each column nothing was sent of. `at` and `cut` are the same for the drawing and for the test of what stands in the way.
  // #2072: open, a column whose ground is over the ceiling (a hero in the cellars under it) is cut with the levels above him: no slab of mist hangs over the cellar.
  #shellParts() {
    const s = this.state, sh = s.map.shell;
    if (!sh?.tiles.length || !this.theme) return null;
    const G = gridOf(s.map), blocks = [], walls = [];
    const sentAt = (k, z) => s.map.levels.some((l) => l.tiles[k] && l.z + (l.tiles[k].h ?? 0) >= z);       // a surface this high is in the map: it is drawn as sent
    for (const t of sh.tiles) {
      const [q, r] = t.k.split(',').map(Number), w = G.toWorld({ q, r });
      if (this.shellOpen) { const base = shellMistBase(t, s.map); if (s.map.levels.some((l) => l.tiles[t.k]) || base > this.ceiling) continue; const y = base * UNIT + 0.6; blocks.push({ k: t.k, x: w.x, z: w.z, base: y - 0.35, top: y + MIST_H, w, y }); }
      else { if (sentAt(t.k, t.top)) continue; const y = t.top * UNIT + 0.6; blocks.push({ k: t.k, x: w.x, z: w.z, base: y - 0.35, top: y, w, y, low: t.base * UNIT + 0.6 + MIST_H }); }
    }
    if (!this.shellOpen) sh.walls.forEach((w, i) => walls.push({ i, a: [w.a[0] * UNIT, w.a[1] * UNIT], b: [w.b[0] * UNIT, w.b[1] * UNIT], base: w.z0 * UNIT + 0.55, top: w.z0 * UNIT + 0.55 + (w.z1 - w.z0) * UNIT, w }));
    return { blocks, walls };
  }
  // What of the shell stands between the camera and a creature that is drawn (#2034): those columns and wall pieces are cut (low mist; a wall at the cut-wall height), so a shut keep never hides a fight beside it.
  // Called as the camera or a creature moves; rebuilds the shell when the set changes.
  #shellCutStep() {
    const sh = this.state?.map.shell;
    if (!sh?.tiles.length) { if (this.shellCut.key) { this.shellCut = { cols: new Set(), walls: new Set(), key: '' }; } return; }
    const parts = this.#shellParts(); if (!parts) return;
    const c = this.cam, cp = Math.cos(c.pitch), eye = [c.x + c.dist * cp * Math.sin(c.yaw), c.y + c.dist * Math.sin(c.pitch), c.z + c.dist * cp * Math.cos(c.yaw)], targets = [];
    for (const [id, a] of this.actors) { const e = this.state.entities[id]; if (!e || e.dead || a.above || a.unseen) continue; targets.push({ x: a.x, y: a.y + (a.lift ?? 0), z: a.z, h: 1.7 * (a.k ?? 1) }); }
    const hit = targets.length ? occluders({ eye, targets, blocks: parts.blocks, walls: parts.walls }) : { cols: new Set(), walls: new Set() };
    const key = `${[...hit.cols].sort().join(';')}|${[...hit.walls].sort((x, y) => x - y).join(',')}`;
    if (key === this.shellCut.key) return;
    this.shellCut = { ...hit, key };
    this.#buildShell();
  }
  // #2351: the opening's words are put into the programs, or taken out. Three keeps both programs of a material once compiled, so a switch after the first costs nothing.
  #setOpening(on) {
    if (on === this.opening) return;
    this.opening = on;
    for (const m of this.openable) { const d = { ...m.defines }; if (on) d.OPENING = ''; else delete d.OPENING; m.defines = d; m.needsUpdate = true; }
    this.dirty = true;
  }
  // The opened programs compiled ahead (again when shadows or the lights change what a program is), so the first opening does not hitch.
  #prepareOpening() {
    const key = `${this.sh.on}|${this.lit.on}`;
    if (key === this.prepared || this.opening) return;
    this.prepared = key;
    this.#setOpening(true); this.three.compile(this.scene, this.camera); this.#setOpening(false);
  }
  // #2351: whether something solid of the map hides the selected hero (judged again as the view, he or the map changes, about ten times a second), and the opening eased in and out as that says.
  // It opens when two of six points of him are hidden and closes when fewer than two have been for 0.6 s, so it does not flicker at a wall's edge, nor stay open over one corner clipped by a wall.
  #openStep(C, dt) {
    const p = this.peek, s = this.state, id = this.hl.selected, e = s.entities[id], a = this.actors.get(id);
    let o = null;
    if (e && a && e.side === 'party' && !e.dead && !a.above && !a.unseen && !a.melded) {
      const k = a.k ?? 1, x = a.x, y = a.y + (a.lift ?? 0), z = a.z;
      o = { eye: C.eye, to: [x, y + OPEN.chest * k, z], r: OPEN.r, foot: y, steps: [] };
      const drawn = [this.terrain, this.wallMesh, this.doorMesh];
      const key = `${id}|${[...C.eye, x, y, z].map((v) => Math.round(v * 20)).join()}|${e.pos?.q},${e.pos?.r},${e.pos?.z}|${[...drawn.map((pc) => `${pc.geom?.id}:${pc.n}`), ...this.picMeshes.map((m) => m.geometry.id)].join()}`;
      if (key !== p.key && this.now - p.at >= 0.09) {
        p.key = key; p.at = this.now; p.steps = openSteps(s.map, e.pos);
        const lx = x - C.eye[0], lz = z - C.eye[2], ll = Math.hypot(lx, lz) || 1, sx = (-lz / ll) * 0.35 * k, sz = (lx / ll) * 0.35 * k;
        const up = (h) => y + h * k, samples = [[x, up(0.3), z], [x, up(0.65), z], [x, up(1), z], [x, up(1.5), z], [x + sx, up(0.65), z + sz], [x - sx, up(0.65), z - sz]];       // mostly low: a hero is covered from the feet up
        const soups = [...drawn.map((pc) => ({ arr: pc.geom?.attributes.position.data.array, n: pc.n })), ...this.picMeshes.map((m) => ({ arr: m.geometry.attributes.position.array, n: 6, stride: 3 }))];
        const n = hiddenCount({ ...o, steps: p.steps }, samples, soups);
        p.n = n;
      }
      o.steps = p.steps ?? [];
      if (p.n >= 2) { p.want = true; p.seen = this.now; } else if (p.want && this.now - p.seen >= 0.6) p.want = false;
    } else { p.want = false; p.key = ''; p.n = 0; }
    const target = p.want ? OPEN.r : 0, was = p.r;
    p.r = this.reduced || !o ? target : p.r < target ? Math.min(target, p.r + (OPEN.r * dt) / 0.2) : Math.max(target, p.r - (OPEN.r * dt) / 0.2);
    p.o = p.r > 0 && o ? { ...o, r: p.r } : null;
    const U = this.u.open, T = U.uOpenTo.value;
    this.#setOpening(!!p.o);
    if (!p.o) { if (T.w !== 0 || was > 0) { T.w = 0; p.drawn = ''; this.dirty = true; } return; }
    const E = U.uOpenEye.value, sig = [...p.o.to, p.o.r, ...p.o.eye, p.o.foot].join();
    if (sig !== p.drawn) { p.drawn = sig; this.dirty = true; }
    T.set(...p.o.to, p.o.r); E.set(...p.o.eye, p.o.foot);
    U.uOpenStep.value.forEach((v, i) => { const t = p.o.steps[i]; if (t) v.set(t.x, t.y, t.z); else v.set(0, -1e6, 0); });
  }
  // Whether the floor whose top is at height `top` in column `h`, met by the ray at [x, y, z], is opened there: judged where the ray comes down on the top, or where it came into the side.
  #openFloor(h, top, d, x, y, z) {
    const o = this.peek.o; if (!o) return false;
    const t = d[1] < 0 ? (top - o.eye[1]) / d[1] : -1, px = o.eye[0] + d[0] * t, pz = o.eye[2] + d[2] * t, at = t > 0 ? this.G.fromWorld(px, pz) : null;
    return at && at.q === h.q && at.r === h.r ? openedAt(o, px, top, pz) : openedAt(o, x, y, z);
  }
  #buildShell() {
    const s = this.state, sh = s.map.shell, th = this.theme;
    const sig = sh && th ? `${s.map.id}|${sh.tiles.length}:${sh.walls.length}|${[...new Set(sh.tiles.map((t) => `${t.b}:${t.base}:${t.top}`))].join()}|${sh.walls.reduce((n, w) => n + w.z0 + w.z1, 0)}|${this.shellOpen ? `1:${this.ceiling}` : 0}|${s.map.levels.map((l) => Object.keys(l.tiles).length).join()}|${this.shellCut.key}` : '';
    if (sig === this.shellKey) return;
    this.shellKey = sig;
    const b = new Builder(gridOf(s.map));
    if (sig) {
      const stone = outsideStone(th), roof = [stone[0] * 0.8, stone[1] * 0.8, stone[2] * 0.84, 1], mist = [...MIST, 1];       // #2068 look pass: the roof a flagstone a shade under the walls' stone
      const parts = this.#shellParts(), cut = this.shellCut, G = gridOf(s.map);
      // #2072: the drawn height of each closed roof of the footprint that is not cut (a cut column is low mist: the face over it goes down to its ground).
      const lowerTop = new Map((parts?.blocks ?? []).map((c) => [c.k, this.shellOpen ? null : cut.cols.has(c.k) ? c.low - MIST_H : c.y]).filter(([, y]) => y !== null));
      // A column of grey mist: low, the cut-wall height the shown rooms use, never to the roof; flat where it would hide a creature.
      const block = (c, y, h) => {
        const top = b.cellRing(c.w.x, c.w.z, 1.02, y + h), bot = b.cellRing(c.w.x, c.w.z, 1.02, y - 0.35);
        b.flatHex(c.w.x, c.w.z, y + h, 0, 1.02, mist);
        for (let i = 0; i < top.length; i++) { const n = (i + 1) % top.length; b.quad(top[i], top[n], bot[n], bot[i], mist); }
      };
      for (const c of parts?.blocks ?? []) {
        const hid = cut.cols.has(c.k);
        b.mark(null);       // #2042: mist is no roof; only a drawn roof is named
        if (this.shellOpen) block(c, c.y, hid ? 0.08 : MIST_H);
        else if (hid) block(c, c.low - MIST_H, MIST_H);       // a roof that is in the way: the column is low mist from the ground
        else {
          b.mark({ k: 'shell', roof: true });
          const top = b.cellRing(c.w.x, c.w.z, 1.01, c.y), bot = b.cellRing(c.w.x, c.w.z, 1.01, c.y - 0.35);
          const [q, r] = c.k.split(',').map(Number), f = 0.94 + 0.1 * jitter(q, r), slate = [roof[0] * f, roof[1] * f, roof[2] * f, 1];       // each column's flagstones a little lighter or darker
          b.flatHex(c.w.x, c.w.z, c.y, 0, 1.01, slate);
          for (let i = 0; i < top.length; i++) { const n = (i + 1) % top.length; b.quad(top[i], top[n], bot[n], bot[i], roof); }
          // #2072: the outer shell has a top for each column (a tower over a roof, a wall-walk over the gate): the side of a column over a lower one of the footprint is a face of the outside stone, down to the lower roof.
          // (The footprint's own edge has the shell's walls; a face there would stand out of a straightened wall as a saw.)
          for (let i = 0; i < top.length; i++) {
            const n = (i + 1) % top.length, mx = (top[i][0] + top[n][0]) / 2, mz = (top[i][2] + top[n][2]) / 2;
            const nb = lowerTop.get(cellCol(G.cell((c.w.x + 1.6 * (mx - c.w.x)) / UNIT, (c.w.z + 1.6 * (mz - c.w.z)) / UNIT)));
            if (nb === undefined || nb > c.y - 0.3) continue;
            b.quad(top[i], top[n], [top[n][0], nb, top[n][2]], [top[i][0], nb, top[i][2]], stone);
          }
        }
      }
      for (const pw of parts?.walls ?? []) {
        b.mark({ k: 'shell', wall: pw.i });       // #2042: named from what the shell sends (its kind), nothing of the inside
        shellWall(b, pw.w, th, { low: cut.walls.has(pw.i), lowH: MIST_H });       // #2068 look pass: the outside stone, its coping and battlements, as the open building's outer walls
      }
    }
    this.shell.set(b); this.shellMarks = b.marks;
  }
  #buildMist() {
    const k = mistSig(this.state, this.theme);
    if (k === this.mistKey) return;
    this.mistKey = k; this.mist.set(k ? buildMist({ state: this.state, theme: this.theme }) : new Builder(this.G));
  }
  #buildOverlay() {
    const b = buildOverlay({ state: this.state, hl: this.hl, theme: this.theme, pins: this.pins, pinZ: this.pinZ, bars: this.bars, barZ: this.barZ });
    this.overlay.set(b); this.overlayX.set(b.through); this.reachLine.set(b.rim);
    this.#columnLabels();
  }
  // The height numbers on the side of a flyer's column: at every 10 ft, on the picked block and on the ground (fly-swim-control.md, "Cost on the column").
  #columnLabels() {
    const col = this.hl.column, want = col ? col.blocks.filter((k) => k.picked || k.ground || k.hover || Math.round(k.ft) % 10 === 0) : [];
    while (this.colEls.length > want.length) this.colEls.pop().el.remove();
    while (this.colEls.length < want.length) { const el = document.createElement('div'); el.className = 'label col-label'; this.labels.append(el); this.colEls.push({ el }); }
    want.forEach((k, i) => {
      const c = this.colEls[i], bx = blockBox(this.state.map, col.at, k.z);
      Object.assign(c, { x: bx.x, y: (bx.y0 + bx.y1) / 2, z: bx.z });
      c.el.textContent = k.ground ? 'Ground' : `${k.ft} ft`; c.el.classList.toggle('picked', !!k.picked); c.el.dataset.ft = String(k.ft);
    });
  }
  // The block of the column, or the place of the plane, that the ray through a pixel meets first: { block: z } or { hex, plane: true }, with how far along the ray (t).
  #pickFly(px, py) {
    const C = this.C, col = this.hl.column, pl = this.hl.plane; if (!C || !this.state || (!col && !pl)) return null;
    const d = this.#dir(C, px, py), e = C.eye;
    let best = null;
    if (col) {
      const R = BLOCK.r * Math.hypot(...this.G.corners({ q: 0, r: 0 })[0]) * UNIT * 0.93;       // a cylinder just inside the prism
      for (const k of col.blocks) {
        const bx = blockBox(this.state.map, col.at, k.z), ox = e[0] - bx.x, oz = e[2] - bx.z;
        // A block drawn smaller than a thumb is picked over an area 1.5 times as tall (heights.js, growFor); where two grown areas overlap, the block whose middle is nearer the point wins.
        const p0 = this.#project(C, bx.x, bx.y0, bx.z), p1 = this.#project(C, bx.x, bx.y1, bx.z), tall = p0 && p1 ? Math.abs(p0.y - p1.y) : THUMB, g = (growFor(tall) - 1) * (bx.y1 - bx.y0) / 2;
        bx.y0 -= g; bx.y1 += g;
        const off = p0 && p1 ? Math.abs(py - (p0.y + p1.y) / 2) : 0;
        const a = d[0] * d[0] + d[2] * d[2], b = 2 * (ox * d[0] + oz * d[2]), c = ox * ox + oz * oz - R * R, disc = b * b - 4 * a * c;
        let t = null;
        if (a > 1e-9 && disc >= 0) { const t1 = (-b - Math.sqrt(disc)) / (2 * a), y = e[1] + d[1] * t1; if (t1 > 0 && y >= bx.y0 && y <= bx.y1) t = t1; }
        if (t === null && d[1] < 0) { const tc = (bx.y1 - e[1]) / d[1], x = e[0] + d[0] * tc - bx.x, z = e[2] + d[2] * tc - bx.z; if (tc > 0 && x * x + z * z <= R * R) t = tc; }
        if (t !== null && (!best || off < best.off)) best = { t, off, block: k.z };
      }
    }
    if (pl && !pl.ground && !pl.faint && d[1] < 0) {
      const t = (planeY(pl.z) - e[1]) / d[1];
      if (t > 0 && (!best || t < best.t)) {
        const h = this.G.fromWorld(e[0] + d[0] * t, e[2] + d[2] * t), cell = pl.cells.find((x) => x.h.q === h.q && x.h.r === h.r);
        if (cell) best = { t, hex: cell.h, plane: true, id: null };
      }
    }
    return best;
  }

  // ---------- shadows ----------
  // The governor's ladder for this device and setting: shadows are given up before any pixel ratio.
  #ladder() {
    const { levels, start } = shadowLevels(window.devicePixelRatio, { shadows: this.shMode, phone: this.phone, half: true });
    this.gov = createGovernor(levels, { start });
    this.#applyLevel();
  }
  // The setting changed (the Settings tab): 'auto', 'on' or 'off'.
  setShadows(mode) {
    if (!SHADOW_MODES.includes(mode) || mode === this.shMode) return;
    this.shMode = mode; this.#ladder(); this.#resize();
  }
  #applyLevel() {
    const on = !!(this.gov.level?.shadows ?? false);
    if (on === this.sh.on) return;
    this.sh.on = on;
    if (on) this.#shadowMake(); else this.#shadowFree();
    const defines = on ? { SHADOWS: '' } : {};
    for (const m of this.receivers) { m.defines = { ...defines, ...(this.lit.on && this.lit.has(m) ? { LIGHTS: '' } : {}), ...(this.opening && this.openable.has(m) ? { OPENING: '' } : {}) }; m.needsUpdate = true; }
    this.u.sh.uSMap.value = on ? this.sh.rt.depthTexture : null;
  }
  #shadowMake() {
    const sh = this.sh, max = this.three.capabilities.maxTextureSize;
    sh.size = Math.min(max, this.phone ? 1024 : 2048);
    sh.rt = new THREE.WebGLRenderTarget(sh.size, sh.size, { depthBuffer: true });
    sh.rt.depthTexture = new THREE.DepthTexture(sh.size, sh.size);
    sh.rt.depthTexture.minFilter = sh.rt.depthTexture.magFilter = THREE.NearestFilter;
    sh.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 100); sh.cam.layers.set(1);
    sh.mat = new THREE.ShaderMaterial({ vertexShader: VS_DEPTH, fragmentShader: FS_DEPTH, side: THREE.DoubleSide, colorWrite: false });
    sh.key = '';
  }
  #shadowFree() {
    const sh = this.sh;
    sh.rt?.depthTexture?.dispose(); sh.rt?.dispose(); sh.mat?.dispose();
    sh.rt = null; sh.cam = null; sh.mat = null; sh.key = '';
  }
  // The board's extent, from the terrain's vertices (position is the first three of ten floats).
  #measureBoard(d) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < d.length; i += 10) { const x = d[i], y = d[i + 1], z = d[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    if (x0 <= x1) this.bounds = { x0, x1, z0, z1, y0: Math.min(y0, 0), y1: y1 + 4 };       // walls and creatures stand up to four units above the highest floor
  }
  // Draws what casts into the shadow map, from the sun. It is redrawn only when something that casts has moved (or the box has), so a
  // table at rest costs nothing here.
  #shadowPass(c) {
    const sh = this.sh, L = this.u.light.value;
    const box = shadowBox({ bounds: this.bounds, focus: [c.x, c.y, c.z], dist: c.dist, size: sh.size, light: [L.x, L.y, L.z] });
    const cam = sh.cam, ctr = box.centre;
    cam.left = -box.half; cam.right = box.half; cam.top = box.half; cam.bottom = -box.half; cam.near = box.near; cam.far = box.far;
    cam.position.set(ctr[0] + L.x * box.back, ctr[1] + L.y * box.back, ctr[2] + L.z * box.back);
    cam.up.set(0, 1, 0); cam.lookAt(ctr[0], ctr[1], ctr[2]); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    this.u.sh.uSVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const bias = Math.max(0.03, box.texel * 2);
    this.u.sh.uSP.value.set(box.texel, 0.85, bias / (box.far - box.near), Math.max(1.5, Math.min(6, 0.1 / box.texel)));
    // has anything that casts changed? (a hash of where each caster is, which geometry it has, and the box)
    let h = 17;
    const mix = (v) => { h = (Math.imul(h, 31) + Math.round(v * 1000)) | 0; };
    for (const m of this.scene.children) if (m.layers.isEnabled(1)) { mix(m.visible ? 1 : 0); mix(m.geometry.id); mix(m.userData.rev ?? 0); for (const e of m.matrixWorld.elements) mix(e); }
    for (const a of this.actors.values()) if (a.pup) { mix(a.pup.sig()); for (const e of a.pup.root.matrix.elements) mix(e); }
    for (const e of this.u.sh.uSVP.value.elements) mix(e);
    if (h === sh.key) return;
    sh.key = h;
    const prev = { rt: this.three.getRenderTarget() };
    this.three.setRenderTarget(sh.rt);
    this.scene.overrideMaterial = sh.mat;
    this.three.render(this.scene, cam);
    this.scene.overrideMaterial = null;
    this.three.setRenderTarget(prev.rt);
    sh.calls = this.three.info.render.calls; sh.passes++;
  }

  // ---------- frame ----------
  #resize() {
    const dpr = this.gov.ratio, c = this.canvas;
    this.dirty = true;
    this.three.setPixelRatio(dpr);
    this.three.setSize(Math.max(1, c.clientWidth), Math.max(1, c.clientHeight), false);
  }
  // The camera's matrices as the last frame left them, made again when anything they come from has changed since (a tap, `screenOf` and the like are
  // asked between frames, and a table at rest has no frame to bring them up to date: the editor sets `inset` and its caller asks at once, #1400).
  #camKey() { const c = this.cam; return `${c.x},${c.y},${c.z},${c.yaw},${c.pitch},${c.dist},${this.inset},${this.canvas.width},${this.canvas.height},${!!this.gr?.data}`; }
  get C() {
    if (!this.Cs) return null;
    const k = this.#camKey();
    if (k !== this.Ckey) { this.Cs = this.#camera(); this.Ckey = k; this.dirty = true; }
    if (this.cam.pitch !== this.saidPitch) { this.saidPitch = this.cam.pitch; globalThis.dispatchEvent?.(new CustomEvent('hextable-tilt', { detail: this.cam.pitch })); }       // #2179: the From above button says whether the view is from above
    return this.Cs;
  }
  set C(v) { this.Cs = v; this.Ckey = v ? this.#camKey() : ''; }
  // The camera: the eye on a sphere round the focus, a 0.75 rad lens, and the picture slid up by the inset.
  #camera(c = this.cam) {
    const cp = Math.cos(c.pitch), cam = this.camera;
    cam.position.set(c.x + c.dist * cp * Math.sin(c.yaw), c.y + c.dist * Math.sin(c.pitch), c.z + c.dist * cp * Math.cos(c.yaw));
    cam.up.set(0, 1, 0); cam.lookAt(c.x, c.y, c.z);
    cam.aspect = this.canvas.width / this.canvas.height; cam.updateProjectionMatrix();
    const shift = this.inset / (this.canvas.clientHeight || 1) + (this.gr?.data ? GD.lensShift(c.pitch) : 0);       // a shallow view over a backdrop has the horizon in it (grounds.js lensShift)
    cam.projectionMatrix.elements[9] = -shift;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
    const e = cam.matrixWorld.elements, vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    return { eye: [cam.position.x, cam.position.y, cam.position.z], r: [e[0], e[1], e[2]], u: [e[4], e[5], e[6]], f: [-e[8], -e[9], -e[10]], vp, shift };
  }
  #project(C, x, y, z) {
    const m = C.vp, w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0.1) return null;
    return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * this.canvas.clientWidth,
             y: (1 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5)) * this.canvas.clientHeight };
  }
  #frame(dt) {
    const th = this.theme, c = this.cam;
    this.#animate((this.now = clock()));
    if (c.yawGoal != null) { const d = c.yawGoal - c.yaw; if (Math.abs(d) < 0.002) { c.yaw = c.yawGoal; c.yawGoal = null; } else c.yaw += d * Math.min(1, dt * 6); }
    stepCamera(c, dt);
    for (const a of this.actors.values()) {
      let step = dt * 9 * Math.max(1, a.way.length / 5), walked = 0;
      while (a.way.length && step > 0) {
        const w = a.way[0], dx = w.x - a.x, dz = w.z - a.z, d = Math.hypot(dx, dz);
        if (d > 0.001) a.face = Math.atan2(dx, dz);
        if (d <= step) { Object.assign(a, { x: w.x, y: w.y, z: w.z }); a.way.shift(); step -= d; walked += d; }
        else { a.x += (dx / d) * step; a.z += (dz / d) * step; a.y += (w.y - a.y) * Math.min(1, step / d); walked += step; step = 0; }
      }
      if (!a.way.length && a.land) { const l = a.land; a.land = null; a.x = l.x; a.z = l.z; if (l.fall && l.drop) a.fall = { from: a.y, to: l.y, t0: this.now, dur: SECS.drop, ease: accel }; else a.y = l.y; }       // #2079: the walk is done: down to the floor it fell to (or where the state has it)
      if (a.face !== undefined) { const turn = Math.atan2(Math.sin(a.face - a.yaw), Math.cos(a.face - a.yaw)); a.yaw += Math.abs(turn) < 0.0005 ? turn : turn * Math.min(1, dt * 16); }
      a.walk = a.way.length ? (a.walk ?? 0) + walked : 0;
      if (a.critAt && this.now >= a.critAt) { a.critAt = null; a.shake = SHAKE; a.flash = FLASH; }
      a.flash = Math.max(0, (a.flash ?? 0) - dt); a.shake = Math.max(0, (a.shake ?? 0) - dt);
      a.hop = a.way.length && !a.air ? 0.13 * Math.abs(Math.sin((Math.PI * a.walk) / 1.732)) : 0;
    }
    this.#ride(dt);
    this.#puppets(dt);
    this.#fly();
    this.fx?.step(this.now);
    const C = (this.C = this.#camera());
    const td = this.tod, k = Math.min(1, dt * 1.5);
    if (td) {
      const n = td.now, g = td.goal;
      td.now = Math.abs(g.sky - n.sky) < 0.0005 && n.light.every((v, i) => Math.abs(g.light[i] - v) < 0.0005) ? { light: g.light.slice(), sky: g.sky }       // arrived: the ease would never quite end
        : { light: n.light.map((v, i) => v + (g.light[i] - v) * k), sky: n.sky + (g.sky - n.sky) * k };
    }
    const lt = td?.now ?? { light: [1, 1, 1], sky: 1 }, gs = this.#groundsStep(lt, c), sky = gs?.horizon ?? th.sky.map((v, i) => v * lt.sky * (0.5 + 0.5 * lt.light[i])), grade = gs?.grade ?? lt.light;
    if (!gs) { this.u.light.value.set(...SUN); this.u.fill.value.set(0, 0, 0); }       // a map with no backdrop: the fixed sun and no sky fill, as always
    const L = this.u.light.value, F = this.u.fill.value;
    this.three.setClearColor(new THREE.Color().setRGB(sky[0], sky[1], sky[2], THREE.LinearSRGBColorSpace), 1);
    this.u.sky.value.set(...sky); this.u.grade.value.set(...grade);
    if (!this.gr.data) this.u.fog.value.set(c.dist + th.fog[0] * 0.5, th.fog[1]);
    if (this.gr.sky) { this.u.invVP.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).invert(); this.u.eye.value.copy(this.camera.position); }
    const sig = [c.x, c.y, c.z, c.yaw, c.pitch, c.dist, this.inset, this.canvas.width, this.canvas.height, ...sky, ...grade, L.x, L.y, L.z, F.x, th.fog[1], this.sh.on, !!this.state].join();
    if (sig !== this.sig) { this.sig = sig; this.dirty = true; }       // the camera, the picture's size, the light of the hour, the shadow setting
    if (!this.state) { if (this.dirty) { this.three.clear(); this.dirty = false; this.renders++; return true; } return false; }
    if (this.cutYaw === null || Math.abs(Math.atan2(Math.sin(c.yaw - this.cutYaw), Math.cos(c.yaw - this.cutYaw))) > 0.015 || this.#lookKey() !== this.cutLookKey) this.#buildWalls();
    this.#shellCutStep();       // #2034
    this.#prepareOpening(); this.#openStep(C, dt);      // #2351
    this.#placeThings(dt);
    this.#lightStep(dt);
    this.anim += dt;
    // A model's skeleton moves with no Piece to say so (its idle clip breathes): while one is shown, the table is drawn at least IDLE_MODEL_S apart
    // (a walk, a blow or a turn changes a Piece and so is drawn every frame). A table of pawns, or of nothing but still things, is not drawn at all.
    if (!this.dirty && this.now - this.drawnAt >= IDLE_MODEL_S) for (const a of this.actors.values()) if (a.pup?.root.visible) { this.dirty = true; break; }
    const drew = this.dirty;
    if (drew) {
      this.dirty = false; this.drawnAt = this.now;
      if (this.sh.on) this.#shadowPass(c);
      this.three.render(this.scene, this.camera);
      this.renders++;
    }
    if (drew || this.floaters.length) this.#labels(C, dt);
    return drew;
  }
  // Each model plays what its creature is doing: down, walking, flying, or standing; a blow or a hit has played once already (setState).
  #puppets(dt) {
    this.capAt += dt;
    if (this.capAt >= 0.5) { this.capAt = 0; this.#recapLights(); const near = this.#recap(), moved = this.things && this.things.budget !== Infinity && this.#planObjects(); if (near || moved) this.#modelsReady(); }       // the camera moved: the nearest creatures and things are the ones with models
    for (const [id, a] of this.actors) {
      const p = a.pup, e = this.state?.entities[id];
      if (!p || !e) continue;
      p.setBase(this.#base(a, e, p));
      p.update(dt);
      if (a.swing && p.shot !== a.swing.shot) { a.swing = null; this.#hands(a, e); this.dirty = true; }
      else if (letGo(a.swing, this.now)) { this.#hands(a, e); this.dirty = true; }       // #2287: a drawn bow or sling is its plain shape again
    }
  }
  // How much higher a creature is drawn for the deck it stands on (#2423; model packs `deck`), in drawing units: only on a vehicle drawn with its model, so a marker lifts nobody. Who is
  // aboard is the rules' answer (engine/world.js `aboard`: the whole body on the deck's cells, at its height); while it walks, the cell it is drawn over.
  #aboard(a, e) {
    if (!e?.pos || e.melded || e.bond?.thing) return 0;
    for (const d of this.decks ?? []) {
      if (!this.things?.has(d.id) || Math.abs((e.pos.z ?? 0) - d.z) > STEP_FREE) continue;
      if (a.way.length ? d.cells.has(cellCol(this.G.fromWorld(a.x, a.z))) : footprint(e, e.pos, this.G).every((h) => d.cells.has(cellCol(h)))) return d.lift;
    }
    return 0;
  }
  // A rider is drawn on its mount (docs/specs/companions.md, C10): where the mount is drawn, so the pair moves as one with no frame between,
  // and its pawn raised by the height of the mount's (`lift`, a drawing offset like `hop`; it eases, so mounting, a reveal and getting down are not jumps).
  // Only what the view sends is used: a rider shows `riding` only where the mount is sent too, and a mount shows `rider` likewise.
  #ride(dt) {
    const S = this.state;
    for (const a of this.actors.values()) a.carry = false;
    for (const [id, a] of this.actors) {
      const e = S?.entities[id], m = e?.riding && S.entities[e.riding.on], ma = m && this.actors.get(e.riding.on);
      if (a.boarding && !a.way.length) a.boarding = false;
      let want = 0;
      if (ma && ma !== a) {
        want = this.#aboard(ma, m) + (ma.fig?.seat ?? pawnHeight(this.theme, m, this.G)) * Math.cos(Math.min(1.45, ma.tiltNow ?? 0));       // #2116: on a mount drawn as its shape, the shape's back
        if (!a.boarding) { a.x = ma.x; a.y = ma.y; a.z = ma.z; a.way.length = 0; a.fall = null; a.land = null; a.yaw = ma.yaw; a.face = ma.face; a.hop = ma.hop; a.walk = ma.walk; }
        ma.carry = true;
      }
      a.rides = !!ma && ma !== a;
      if (!a.rides) want = this.#aboard(a, e);
      a.lift = a.lift === undefined ? want : a.lift + (want - a.lift) * Math.min(1, dt * 12);
      if (Math.abs(a.lift - want) < 0.004) a.lift = want;
    }
  }
  // The matrix a pawn or a shape is drawn with at `at` ([x, y, z, yaw, tilt]): one that is going down or lies there, Medium or smaller, stays inside its own space (#2416, three-build.js `laidIn`).
  #downed(a, at) {
    return downed(a.fig?.fall, at, a.k ?? 1, liesInSpace(a.size) ? a.pts : null, this.G);
  }
  // The same for a model, which falls by a clip of its own (or, with none, is tipped as a pawn is): where its body is, is read from its vertices as posed, again only when the pose has moved on.
  #downedModel(a, m, yaw, tilt) {
    const p = a.pup, falls = p.base === 'die' || p.shot?.beat === 'stand';
    if (!(falls || tilt) || !liesInSpace(a.size)) return m;
    const key = `${p.clip}|${p.cur?.time.toFixed(2)}|${p.cur?.getEffectiveWeight().toFixed(2)}`;
    if (a.posed?.pup !== p || a.posed.key !== key) { const pts = p.points(); a.posed = { pup: p, key, pts, top: pts.reduce((t, v, i) => (i % 3 === 1 ? Math.max(t, v) : t), 0) }; }
    const down = falls ? (0.9 - a.posed.top / p.entry.dim.h) / 0.3 : 0;       // by how low it has come: upright 0, lying 1
    const lie = lieOf(model(0, 0, 0, yaw, tilt ? 1.45 : 0, p.scale), p.restPoints(!tilt), this.G);       // the turn is the lying pose's: not the fall's on its way, nor the lying clip's stirring
    return laidIn(m, a.posed.pts, m[12], m[14], Math.max(0, Math.min(1, Math.max(down, tilt / 0.9))), this.G, lie);
  }
  // Puts every moving thing where it is now and sets how it is drawn: pawns (solid, fading, dying, ghosts), blob shadows, the arena edge, veils, doors.
  #placeThings() {
    const ident = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const pawn = (a, piece, alpha) => {
      const f = a.flash ? Math.min(1, a.flash / FLASH) : 0, sh = a.shake ? (a.shake / SHAKE) ** 2 * 0.16 * Math.sin(a.shake * 70) : 0, tl = a.tiltNow ?? 0;
      let lx = 0, lz = 0;
      if (a.lunge && !a.pup) { const k = (this.now - a.lunge.t0) / a.lunge.dur; if (k >= 1) a.lunge = null; else { lx = a.lunge.x * 0.4 * Math.sin(Math.PI * k); lz = a.lunge.z * 0.4 * Math.sin(Math.PI * k); } }
      const at = [a.x + lx + sh * Math.cos(this.cam.yaw), a.y + (a.lift ?? 0) + 0.15 * Math.min(1, tl / 0.5) + (a.hop ?? 0), a.z + lz - sh * Math.sin(this.cam.yaw), a.yaw, tl];
      piece.place(this.#downed(a, at));
      if (f) piece.tint(1 + f * 1.4, 1 - f * 0.55, 1 - f * 0.55, alpha); else piece.tint(1, 1, 1, alpha);
      piece.mat.transparent = alpha < 1; piece.mat.depthWrite = true;
    };
    const puppet = (a, alpha) => {
      const p = a.pup, f = a.flash ? Math.min(1, a.flash / FLASH) : 0, sh = a.shake ? (a.shake / SHAKE) ** 2 * 0.16 * Math.sin(a.shake * 70) : 0;
      const tl = p.has('die') ? (a.prone ? Math.min(a.tiltNow ?? 0, 0.9) : 0) : a.tiltNow ?? 0;       // a model with a fall lies down by it; one without is tipped as a pawn is
      let lx = 0, lz = 0;
      if (a.lunge) { const k = (this.now - a.lunge.t0) / a.lunge.dur; if (k >= 1) a.lunge = null; else { lx = a.lunge.x * 0.4 * Math.sin(Math.PI * k); lz = a.lunge.z * 0.4 * Math.sin(Math.PI * k); } }
      const y = a.y + (a.lift ?? 0) + 0.15 * Math.min(1, tl / 0.5);
      // A table's pack may trim the fit (`scale`, inside it), turn a model that faces the wrong way (`turn`, degrees) and float it (`height`, feet). Footprint, picking and reach do not change.
      const d = p.def, trim = d.scale ?? 1;
      p.scale = fit(p.entry.dim, a.size, this.G.kind) * trim;
      const yaw = a.yaw + (d.turn ?? 0) * Math.PI / 180;
      p.place(this.#downedModel(a, model(a.x + lx + sh * Math.cos(this.cam.yaw), y + (d.height ?? 0) * UNIT, a.z + lz - sh * Math.sin(this.cam.yaw), yaw, tl, p.scale), yaw, tl));
      if (f) p.tint(1 + f * 1.4, 1 - f * 0.55, 1 - f * 0.55, alpha); else p.tint(1, 1, 1, alpha);
      p.show(true);
      a.piece.place(model(a.x, a.y + (a.lift ?? 0), a.z, a.yaw, 0)); a.piece.tint(1, 1, 1, alpha); a.piece.show(true);       // the token it stands on
    };
    for (const [id, a] of this.actors) {
      if (a.above) { a.pup?.show(false); a.piece.show(false); a.blob.show(false); a.xray.show(false); a.dying?.piece.show(false); continue; }       // on a floor the ceiling lifts away: nothing of it is drawn
      const seen = (a.party || id === this.hl.selected) && !a.unseen && !a.melded && a.fade >= 1;       // #1792: shown through a wall block or a floor that hides it, where it truly is
      a.xray.show(seen);
      if (seen) { const at = [a.x, a.y + (a.lift ?? 0) + 0.15 * Math.min(1, (a.tiltNow ?? 0) / 0.5) + (a.hop ?? 0), a.z, a.yaw, a.tiltNow ?? 0]; a.xray.place(this.#downed(a, at)); a.xray.tint(1.1, 1.15, 1.35, 1); }
      const fading = a.fade < 1, ghostly = a.melded ? MELD_ALPHA * a.fade : fading ? a.fade : 1;       // merged with stone: a faint marker on the wall point
      if (a.pup) { puppet(a, ghostly); a.dying?.piece.show(false); }
      else { a.piece.show(!(a.dying && fading)); pawn(a, a.piece, ghostly); }
      if (a.dying && !a.pup) { a.dying.piece.show(true); pawn(a, a.dying.piece, 1 - Math.min(1, (this.now - a.dying.t0) / a.dying.dur)); }
      const k = a.k ?? 1, fade = 1 / (1 + a.air * 0.5);
      a.blob.show((!this.sh.on || a.melded) && !a.rides);       // a rider's shadow is its mount's
      a.blob.place(model(a.x - 0.14 * k, a.y - a.air + 0.016 + (a.melded ? MELD_SINK : 0), a.z - 0.1 * k, 0, 0, 0.92 * k * (0.6 + 0.4 * fade))); if (a.melded) a.blob.tint(0.62, 0.64, 0.7, 0.85); else a.blob.tint(1, 1, 1, fade * (a.fade ?? 1));       // merged with stone: a stone-grey ring under the marker
    }
    for (const g of this.ghosts) { pawn(g, g.piece, 1 - Math.min(1, (this.now - g.t0) / g.dur)); }
    let swinging = false;
    for (const d of this.doors.values()) if (d.tw) swinging = true;
    if (swinging) {
      this.#drawThings();
      const b = new Builder();
      for (const [id, info] of this.doorInfo) { const d = this.doors.get(id); if (d?.tw) swingDoor(b, info, tweenAt(d.tw, this.now).v); }
      this.doorMesh.set(b);
    } else if (this.doorMesh.n) this.doorMesh.set(new Builder());
    const fx = this.edgeFx, sk = this.sinkFx, enc = this.state.encounter;
    const edgeM = (rise, base) => [1, 0, 0, 0, 0, Math.max(0.001, rise), 0, 0, 0, 0, 1, 0, 0, (1 - rise) * base, 0, 1];
    if (enc && fx.phase !== 'hold') {
      const age = fx.phase === 'on' ? 9 : this.now - fx.t0, k = Math.min(1, age / SECS.rise), pulse = 0.82 + 0.18 * Math.sin(this.anim * 2.4), burst = Math.max(0, 1 - age / 1.6) * 0.8, rise = smooth(k);
      this.edge.show(true); this.edge.place(edgeM(rise, this.edgeBase)); this.edge.tint(1 + burst, 1 + burst, 1 + burst, k * k * pulse);
    } else this.edge.show(false);
    this.#placeStep();
    if (this.flashAt !== null) {                                                  // the flash of a refused move: two quick pulses over 1.1 s
      const age = this.now - this.flashAt;
      if (age > 1.1 || !enc) { this.flashAt = null; this.flash.show(false); }
      else { this.flash.show(true); this.flash.place(ident); this.flash.tint(1.5, 1.5, 1.5, Math.sqrt(1 - age / 1.1) * (0.8 + 0.2 * Math.cos(age * 11))); }
    }
    if (sk) {
      const p = sk.phase === 'hold' ? 0 : Math.min(1, (this.now - sk.t0) / SECS.sink), pulse = 0.82 + 0.18 * Math.sin(this.anim * 2.4), sink = 1 - smooth(p);
      sk.piece.place(edgeM(Math.max(0.001, sink), sk.base)); sk.piece.tint(1, 1, 1, (1 - p * p) * pulse);
    }
    for (const v of this.veils.values()) v.piece.tint(1, 1, 1, v.alpha);
    for (const p of [this.terrain, this.wallMesh, this.doorMesh, this.grid, this.shadows, this.overlay, this.reachLine, this.mist, this.trace, this.areaLine, this.shell]) p.place(ident);
    for (const v of this.veils.values()) v.piece.place(ident);
    this.#placeDesk();
  }
  // #2018: the level of the selected creature, when it is the level in view, is said once in a corner (not on its label).
  #cornerLevel(words) {
    if (!this.cornerEl) { if (!words) return; const el = document.createElement('div'); el.className = 'level-corner'; el.setAttribute('role', 'note'); el.hidden = true; this.labels.append(el); this.cornerEl = el; }
    if (this.cornerEl.textContent !== words) { this.cornerEl.textContent = words; this.cornerEl.hidden = !words; }
  }
  #labels(C, dt) {
    // #1792: the level in view is the selected creature's (else where most of the party is). A creature on another level names it; the selected one's is said in the corner (a map of several levels).
    let here = null;
    if (this.state?.map.levels.length > 1) {
      const sel = this.actors.get(this.hl.selected);
      if (sel?.lvl) here = sel.lvl.id;
      else { const n = {}; let best = 0; for (const a of this.actors.values()) if (a.party && a.lvl) { n[a.lvl.id] = (n[a.lvl.id] ?? 0) + 1; if (n[a.lvl.id] > best) { best = n[a.lvl.id]; here = a.lvl.id; } } }
    }
    let corner = '';
    for (const [id, a] of this.actors) {
      { const tag = a.el.querySelector('.lvl'), t = levelTag({ lvl: a.lvl, here, selected: id === this.hl.selected, phone: this.phone }), words = t.inline ? '' : t.label, inl = t.inline ? t.label : '';
        if (tag.textContent !== words) { tag.textContent = words; tag.hidden = !words; a.box = null; }
        if ((a.el.dataset.lv ?? '') !== inl) { if (inl) a.el.dataset.lv = inl; else delete a.el.dataset.lv; a.el.firstChild.dataset.lv = inl; a.box = null; }       // #2018: on a phone the level follows the name on its own line (style.css)
        if (t.corner) corner = t.corner; }
      // A mount with a rider drawn on it is named at its foot (on a deck, the deck's): the space above it is the rider's. A model of the table's pack has its tag by its own height (#2425), a Large
      // shape by its own top (#2446).
      const d = a.pup?.id.startsWith(TABLE) ? a.pup.def : null, top = d ? modelTop(a.pup.entry.dim, fit(a.pup.entry.dim, a.size, this.G.kind) * (d.scale ?? 1), d.height ?? 0) : a.pup ? null : shapeTop(a.fig, a.k ?? 1);
      const p = this.#project(C, a.x, a.y + tagRise({ carry: a.carry, lift: a.lift ?? 0, tilt: a.tiltNow ?? 0, k: a.k ?? 1, top }), a.z);
      const buried = a.roofed && id !== this.hl.selected && a.lvl?.id !== here;       // #2210: under a floor of another level than the one in view: its label would show through
      a.at = p && !a.above && !buried ? p : null;
      a.el.style.display = a.at ? '' : 'none';
      { const you = !!this.hl.own?.includes(id) && !a.wasDead; if (you !== !!a.you) { a.you = you; a.el.classList.toggle('mine', you); youMark(a); a.box = null; } }       // #2450: a player's own hero in a crowd
      { const on = id === this.hl.marked; if (on !== a.keymark) { a.keymark = on; a.el.classList.toggle('keymark', on); a.box = null; } }       // #1839: the creature the keys marked: a ring and a word on its label (style.css), not a colour alone
    }
    this.#cornerLevel(corner);
    // #1845: where two names would be drawn over each other, the more important keeps its name (labels.js). The sizes are measured only for a label whose words changed
    // (all reads together, one layout), and nothing else here reads the page.
    const items = [], eye = C.eye;
    // #1858: the room a name may use sideways, measured when the page's size or margin changes and kept (not every frame).
    if (!this.room || this.room.cw !== this.canvas.clientWidth) { const e = edgeNow(), vw = this.canvas.clientWidth; this.room = { cw: vw, lo: e.l + 4, hi: vw - e.r - 4 }; }
    for (const [id, a] of this.actors) {
      if (!a.at) continue;
      if (!a.box) {
        const el = a.el, nm = el.firstChild, pl = el.querySelector('.lvl');
        // #1848: in page pixels (the pixels the label is placed in): the parts of a label are zoomed (style.css), and offsetWidth and offsetLeft answer in a zoomed element's own pixels.
        const er = pageRect(el), rel = (x) => { const r = pageRect(x); return [r.left - er.left, r.top - er.top, r.width, r.height]; };
        // #1851: what else is drawn on the label and is never taken away (the bar, the breath bar, the height tag, the marks but "Following"), and "Following" itself, which gives way.
        const parts = [...el.querySelectorAll('.alt, .marks b:not(.following)')].map(rel), bars = [...el.querySelectorAll('.bar, .breath')].map(rel), fol = el.querySelector('.marks b.following');
        a.box = { w: er.width, h: er.height, sw: a.word ? wordWidth(nm, a.num) * (rel(nm)[2] / (nm.offsetWidth || rel(nm)[2] || 1)) : 0, n: rel(nm), p: pl.hidden ? null : rel(pl), f: fol ? rel(fol) : null, parts, bars };
      }
      const b = a.box, rm = this.room; a.dx = shiftIn(a.at.x, b.w, rm.lo, rm.hi, rm.cw);       // #1858: moved inward by what hangs over the edge, while its creature is on the screen
      const x0 = a.at.x + a.dx - b.w / 2, y0 = a.carry ? a.at.y + 6 : a.at.y - b.h, rect = (r) => (r && r[2] > 0 && r[3] > 0 ? { x: x0 + r[0], y: y0 + r[1], w: r[2], h: r[3] } : null);
      items.push({ id, tier: tierOf(id, this.hl, a.wasDead), dist: Math.hypot(a.x - eye[0], a.y - eye[1], a.z - eye[2]), name: rect(b.n), short: shortRect(rect(b.n), a.num, b.sw), shorted: !!a.short, pill: rect(b.p), follow: rect(b.f), parts: b.parts.map(rect).filter(Boolean), bars: b.bars.map(rect).filter(Boolean), named: !a.nameless, pilled: !a.pillless, followed: !a.followless });
    }
    // #2022: the marks of a module's places, at their cell (not on a level lifted away, nor off the screen), judged with the names: a mark gives way to every one of them.
    const marks = this.markEls ?? [];
    for (const k of marks) {
      const lv = this.state.map.levels.find((l) => l.id === k.m.level), w = lv && lv.z <= this.ceiling ? stand(this.state.map, { q: k.m.q, r: k.m.r, z: lv.z }) : null, p = w && this.#project(C, w.x, w.y + 0.15, w.z);
      k.at = p && p.x > -40 && p.x < this.canvas.clientWidth + 40 && p.y > -40 && p.y < this.canvas.clientHeight + 40 ? p : null;
      if (!k.at) continue;
      if (!k.box) { const r = k.el.querySelector('.pm-in')?.getBoundingClientRect(); k.box = r && r.width ? { w: r.width, h: r.height } : null; }
      const bw = k.box?.w ?? 30, bh = k.box?.h ?? 26;
      items.push({ id: `mark:${k.m.key}`, mark: true, tier: TIER.mark, dist: 0, name: { x: k.at.x - bw / 2, y: k.at.y - bh, w: bw, h: bh } });
    }
    this.#placeAreas(C, items);
    const keep = keepNames(items), drawnBy = new Map(items.map((it) => [it.id, it]));
    for (const k of marks) {
      const on = !!k.at && keep.marks.has(`mark:${k.m.key}`);
      k.el.style.display = on ? '' : 'none';
      if (on) k.el.style.transform = `translate(${Math.round(k.at.x)}px, ${Math.round(k.at.y)}px) translate(-50%, -100%)`;
    }
    for (const k of this.areaEls) {
      const on = !!k.at && keep.marks.has(`area:${k.a.key}`);
      k.el.style.display = on ? '' : 'none';
      if (on) k.el.style.transform = `translate(${Math.round(k.at.x)}px, ${Math.round(k.at.y)}px) translate(-50%, 0)`;
    }
    for (const [id, a] of this.actors) {
      if (!a.at) { a.boxes = null; continue; }
      const nameless = !keep.names.has(id), pillless = !keep.pills.has(id), short = keep.shorts.has(id);
      if (short !== !!a.short) { a.short = short; a.el.classList.toggle('short', short); }       // #2446: still `nameless`: the whole name stays in the page, drawn in no colour
      if (nameless !== !!a.nameless) { a.nameless = nameless; a.el.classList.toggle('nameless', nameless); const lb = a.el.querySelector('.marks b.leading'); if (lb) lb.textContent = leadWords(a.who, nameless); }       // #1962
      if (pillless !== !!a.pillless) { a.pillless = pillless; a.el.classList.toggle('pillless', pillless); }
      const followless = !keep.follows.has(id);
      if (followless !== !!a.followless) { a.followless = followless; a.el.classList.toggle('followless', followless); }
      const z = keep.z.has(id) ? String(keep.z.get(id)) : '';       // #1851: a label that keeps its name is over the ones that lost theirs, the more important over the less (labels.js)
      if (z !== a.zTop) { a.zTop = z; a.el.style.zIndex = z; }
      a.el.style.transform = `translate(${a.at.x + a.dx}px, ${a.at.y}px) translate(-50%, ${a.carry ? '6px' : '-100%'})`;
      // #1881: what is drawn of this label now, for a tap on it (`#namesAt`): the name where it kept its name, the bar and the marks always (the ones that are not shown have no size).
      const it = drawnBy.get(id); a.boxes = it ? [...(nameless ? [] : [it.name]), ...it.parts, ...it.bars].filter(Boolean) : null;
      if (short && a.boxes) a.boxes.push(it.short);       // #2446: the number that is drawn is part of the creature to a tap
    }
    (this.traceSpots ?? []).forEach((t, i) => { const el = this.traceEls[i], p = el && this.#project(C, t.x, t.y, t.z); if (el) { el.style.display = p ? '' : 'none'; if (p) el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`; } });
    for (const c of this.colEls) { const p = this.#project(C, c.x, c.y, c.z); c.el.style.display = p ? '' : 'none'; if (p) c.el.style.transform = `translate(${p.x}px, ${p.y}px) translate(34px, -50%)`; }
    const spotted = this.floaters.filter((f) => f.spot).map((f) => f.spot);       // #2108: where "Spotted!" is up
    this.floaters = this.floaters.filter((f) => {
      f.t += dt;
      if (f.t < 0) return true;
      const a = this.actors.get(f.id), k = f.t / f.life;
      const p = a && this.#project(C, a.x, a.y + (a.lift ?? 0) + 2.3 + k * 1.2, a.z);
      if (k >= 1 || !p) { f.el.remove(); return false; }
      if (f.once && !f.spot) {       // drawn once to a spot: a second on the same one goes unseen
        const at = this.#project(C, a.x, a.y + (a.lift ?? 0) + 2.3, a.z);
        if (at && onSpot(spotted, at)) { f.el.remove(); return false; }
        if (at) spotted.push((f.spot = at));
      }
      f.el.style.visibility = 'visible'; f.el.style.opacity = String(Math.min(1, (1 - k) * 2.5));
      // #2098: a label with a badge ("Prone", "Dying") is not written over: the number rises from above it.
      const top = a.at && a.box && !a.carry && a.el.querySelector('.marks b:not(.following)') ? a.at.y - a.box.h : null;
      f.el.style.transform = `translate(${p.x}px, ${floatY(p.y, top, k)}px) translate(-50%, -100%)`;
      return true;
    });
  }
  #animate(now) {
    for (const a of this.actors.values()) {
      if (a.tiltTw) { const r = tweenAt(a.tiltTw, now); a.tiltNow = r.v; if (r.done) a.tiltTw = null; }
      if (a.fadeTw) { const r = tweenAt(a.fadeTw, now); a.fade = r.v; if (r.done) a.fadeTw = null; }
      else if (a.hold && now - a.holdAt > HOLD_MAX) { a.hold = false; a.fade = 1; }
      if (a.fall) { const r = tweenAt(a.fall, now); a.y = r.v; if (r.done) a.fall = null; }
      if (a.dying && now - a.dying.t0 >= a.dying.dur) { a.dying.piece.free(); a.dying = null; }
      const op = a.fade < 1 ? a.fade.toFixed(2) : a.melded ? '0.7' : '';
      if (op !== a.opa) { a.opa = op; a.el.style.opacity = op; }
    }
    if (this.ghosts.length) {
      this.ghosts = this.ghosts.filter((g) => {
        const p = (now - g.t0) / g.dur;
        if (p >= 1) { this.#dropGhost(g); return false; }
        if (g.el) g.el.style.opacity = String(1 - p);
        return true;
      });
    }
    for (const d of this.doors.values()) {
      if (d.tw && tweenAt(d.tw, now).done) { d.v = d.tw.to; d.tw = null; this.wallsDirty = true; }
      else if (!d.tw && d.v !== d.goal && now - d.since > HOLD_MAX) { d.v = d.goal; this.wallsDirty = true; }
    }
    for (const [id, v] of this.veils) {
      if (v.tw) { const r = tweenAt(v.tw, now); v.alpha = r.v; if (!r.done) continue; }
      else if (now - v.since <= HOLD_MAX) continue;
      v.piece.free(); this.veils.delete(id);
    }
    const fx = this.edgeFx;
    if (fx.phase === 'hold' && now - fx.since > HOLD_MAX) this.edgeFx = { phase: 'on', t0: now };
    const sk = this.sinkFx;
    if (sk && (sk.phase === 'hold' ? now - sk.since > HOLD_MAX : now - sk.t0 >= SECS.sink)) { sk.piece.free(); this.sinkFx = null; }
    if (this.wallsDirty && this.state) this.#buildWalls(true);
  }

  // ---------- picking and input ----------
  // The hex-column march, as the old renderer had it (Decision 8); only the ray comes from Three.
  // A creature the ray meets as it is wins; only where it meets none, a finger's width is allowed (a widened cylinder in front must not steal a tap that is on another creature).
  // #2116: the upright cylinder a creature is tapped in, { r, h } in drawing units: a pawn's (0.5 wide, 1.7 tall, by its girth), or its shape's own (figures.js `PICK` and its top).
  // A mount that carries a rider is tapped only up to its saddle: the space above it is the rider's.
  #body(a) { const k = a.k ?? 1, p = a.fig?.pick, h = p ? p.h : 1.7 * k; return { r: p ? p.r : 0.5 * k, h: a.carry && a.fig ? Math.min(h, a.fig.seat) : h }; }
  // #1823: the creatures whose drawn bodies (foot to head, a finger wide on a phone) are under a pixel, nearest the eye first, however the ray met them. A friend drawn over a foe is met first by the ray;
  // `under` tells the app the foe's body is under the same finger, so that an attack aimed at a foe is not given to the friend (tilepick.js `foeUnderFinger`).
  #bodiesUnder(px, py) {
    const C = this.C; if (!C || !this.state) return [];
    const near = [];
    for (const [id, a] of this.actors) {
      const e = this.state.entities[id];
      if (!e || e.dead || e.melded || a.above || a.unseen || a.fade < 1) continue;
      const y0 = a.y + (a.lift ?? 0), b = this.#body(a), foot = this.#project(C, a.x, y0, a.z), head = this.#project(C, a.x, y0 + b.h, a.z);
      if (foot && head && bodyUnder([px, py], foot, head, this.#fingerR(C, a.x, y0, a.z, b.r))) near.push({ id, far: Math.hypot(a.x - C.eye[0], y0 - C.eye[1], a.z - C.eye[2]) });
    }
    return near.sort((p, q) => p.far - q.far).map((n) => n.id);
  }
  // #1881: the creatures whose drawn label (name, bar, marks) is under a pixel, nearest the eye first (tilepick.js `namesUnder`). The same creatures `#bodiesUnder` leaves out have no label to tap: hidden from the viewer, dead, merged with stone, lifted
  // away by the ceiling, still fading in. The label has no pointer events of its own: a drag or a pinch that starts on it still reaches the map; the app decides whether a tap on one means its creature (tilepick.js `takeName`).
  #namesAt(px, py) {
    const C = this.C; if (!C || !this.state) return [];
    const list = [];
    for (const [id, a] of this.actors) {
      const e = this.state.entities[id];
      if (!a.boxes?.length || !e || e.dead || e.melded || a.above || a.unseen || a.fade < 1) continue;
      list.push({ id, far: this.#farOf(a, C), boxes: a.boxes });
    }
    return namesUnder([px, py], list);
  }
  #farOf(a, C) { return Math.hypot(a.x - C.eye[0], a.y + (a.lift ?? 0) - C.eye[1], a.z - C.eye[2]); }
  // #2023: the name of the wall, window, door or thing under a pixel, as the viewer's own map gives it ({ text, x, y }, the page's point), or null: a creature under the pointer is named by its label already.
  // A ray meets what is drawn (the walls' triangles, tagged by three-build.js); a floor met first hides it. A thing in a cell of its own is also named by the cell the pick landed on, since a finger is wider than a post.
  #thingAt(px, py, hit) {
    const C = this.C, s = this.state; if (!C || !s || hit?.id) return null;
    let tag = null;
    const pc = this.wallMesh, d = this.#dir(C, px, py), sc = this.shell;
    const O = this.peek.o, gone = O && ((t) => openedAt(O, C.eye[0] + d[0] * t, C.eye[1] + d[1] * t, C.eye[2] + d[2] * t));       // #2351: a wall that is opened names nothing
    let near = pc.geom && nearestTag(C.eye, d, pc.geom.attributes.position.data.array, pc.n, this.wallMarks, 10, 200, gone);
    const outer = sc.geom && nearestTag(C.eye, d, sc.geom.attributes.position.data.array, sc.n, this.shellMarks);       // #2042: the building's outer shell
    if (outer && (!near || outer.t < near.t)) near = outer;
    const gh = this.standIns, stood = gh?.count && nearestTag(C.eye, d, gh.d, gh.count, gh.marks);       // #2213, #2220: a thing drawn as a model is named by what stands in for it
    if (stood && (!near || stood.t < near.t)) near = stood;
    if (near) {
      let hidden = false;
      for (let t = 1; t < near.t - 0.1 && !hidden; t += 0.08) {
        const x = C.eye[0] + d[0] * t, y = C.eye[1] + d[1] * t, z = C.eye[2] + d[2] * t, column = pickable(s.map, this.G.fromWorld(x, z), this.ceiling, this.steps);
        const h = this.G.fromWorld(x, z);
        hidden = floorHit(column.map((sf) => surfY(sf.z, sf.tile)).map((top) => (this.#openFloor(h, top, d, x, y, z) ? -Infinity : top)), y) >= 0;
      }
      if (!hidden) tag = near.tag;
    }
    tag ??= thingInCell(s.map, hit?.hex, this.G);
    const text = tag && thingName(s.map, tag); if (!text) return null;
    const r = this.canvas.getBoundingClientRect();
    return { text, x: r.left + px, y: r.top + py, tag };       // #2022: the tag, so the app can add what a module places in a thing's cell
  }
  // What a pointer at a pixel reports to the app's hover: the cell and the pick, with `thing` on the pick where something names itself (a pick of nothing is then { thing } alone).
  #hovered(p) {
    const hit = this.#pick(...p), h = hit?.hidden ? null : hit, thing = this.#thingAt(p[0], p[1], h);
    return [h?.hex ?? null, thing ? { ...(h ?? {}), thing } : h];
  }
  // #2387: where a dead creature is drawn lying, as the two ends of its body. A model falls by an animation of its own, so its ends are read from its bones as they stand: the two farthest apart, `foot` the one
  // nearer where it is placed. A pawn or a shape is the matrix `#placeThings` lays it with.
  #lying(C, a) {
    const bones = [];
    a.pup?.body.traverse((o) => { if (o.isBone) bones.push([o.matrixWorld.elements[12], o.matrixWorld.elements[13], o.matrixWorld.elements[14]]); });
    if (bones.length > 1) {
      let foot = bones[0], head = bones[1], best = -1;
      for (let i = 0; i < bones.length; i++) for (let j = i + 1; j < bones.length; j++) { const d = Math.hypot(...bones[i].map((v, k) => v - bones[j][k])); if (d > best) { best = d; foot = bones[i]; head = bones[j]; } }
      const from = (p) => Math.hypot(p[0] - a.x, p[2] - a.z);
      if (from(head) < from(foot)) [foot, head] = [head, foot];
      return { foot, head, mid: foot.map((v, i) => (v + head[i]) / 2) };
    }
    const end = restOf(a), h = this.#body(a).h, tl = a.tiltNow ?? 0;
    const at = [end.x, end.y + (a.lift ?? 0) + 0.15 * Math.min(1, tl / 0.5), end.z, a.yaw, tl];
    const m = this.#downed(a, at);
    const foot = [m[12], m[13], m[14]], head = foot.map((v, i) => v + m[4 + i] * h);
    return { foot, head, mid: foot.map((v, i) => (v + head[i]) / 2) };
  }
  // #2387: while a spell of the dead is aimed (`hl.bodies`), the body under a pixel, else the one on the floor hex under it (tilepick.js `bodyPick`). Only bodies are asked, so no living creature takes the tap from one.
  // A body that is not drawn (lifted away by the ceiling, in a closed building, still fading in) is never picked. As wide as a finger on a phone (44 px), as any creature is.
  #corpseAt(px, py) {
    const C = this.C; if (!C || !this.state || !this.hl.bodies) return null;
    const list = [...this.actors].filter(([id, a]) => isBody(this.state.entities[id]) && !a.above && !a.unseen && a.fade >= 1);
    if (!list.length) return null;
    const hex = this.#march(px, py, false, true)?.hex;       // bare: the floor, whoever stands before it
    const bodies = list.map(([id, a]) => {
      const e = this.state.entities[id], at = this.#lying(C, a), foot = this.#project(C, ...at.foot), head = this.#project(C, ...at.head);
      return { id, far: Math.hypot(...at.mid.map((v, i) => v - C.eye[i])), drawn: !!foot && !!head && bodyUnder([px, py], foot, head, this.#fingerR(C, ...at.mid, this.#body(a).r)),
        lies: !!hex && e.pos.z === hex.z && footprint(e, e.pos, this.G).some((f) => f.q === hex.q && f.r === hex.r) };
    });
    return bodyPick(bodies);
  }
  #pick(px, py) {
    const corpse = this.#corpseAt(px, py);
    if (corpse) return { id: corpse, hex: this.state.entities[corpse].pos, along: [corpse], body: true };
    const hit = this.#pickAt(px, py);
    if (hit?.id && !hit.hidden) { const under = this.#bodiesUnder(px, py); if (under.length) hit.under = under; }
    return hit;
  }
  #pickAt(px, py) {
    const hit = this.#pickDrawn(px, py);
    // #1908: where the ray comes down on nothing drawn (the black of a place the party has not seen), a creature whose drawn body is under the finger is still the tap: it was met by way of the far ground before.
    if (!hit) { const [id] = this.#bodiesUnder(px, py); if (id) return { id, hex: this.state.entities[id].pos, along: [id] }; }
    const ground = hit && !hit.id && hit.hex && !hit.hidden && !hit.plane && hit.block === undefined;
    // #1800: a creature drawn under the finger wins over the ground drawn in front of it (see `restsBy`): the tap is on it, not on the wall beside it.
    const body = ground ? this.#bodyAt(px, py, hit.hex) : null;
    // #2418: the selected creature's figure as drawn (no finger round it) is named too, as `self`: the hit stays the ground (a place or an area is aimed there), and the app takes the name where a tap selects or walks.
    if (ground && !body && this.#onSelf(px, py, hit.hex)) return { ...hit, self: this.hl.selected };
    if (body) return { id: body, hex: this.state.entities[body].pos, along: [body], ground: { q: hit.hex.q, r: hit.hex.r, z: hit.hex.z } };
    // #1792: a tap on the silhouette of a party creature the floor above hides is also a tap on it. The hit stays the floor hex under the finger (every mode that aims at a hex, a place or an area, uses that);
    // `ghost` names the creature, and the app takes it for a pick only where a tap selects (mode move).
    if (ground) { const ghost = this.#ghostAt(px, py); if (ghost) return { ...hit, ghost }; }
    return hit;
  }
  // The creature whose drawn body (foot to head, at least a finger wide on a phone) is under a pixel where the ray met only ground beside or in front of it (#1800), the nearest to the eye.
  #bodyAt(px, py, at) {
    const C = this.C; if (!C || !this.state) return null;
    const pxUnit = this.canvas.clientHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    let best = null;
    for (const [id, a] of this.actors) {
      const e = this.state.entities[id];
      if (!e || id === this.hl.selected || e.dead || e.melded || a.above || a.unseen || a.fade < 1 || !restsBy(at, e, this.G)) continue;       // never the creature acting: a tap beside it is the ground's
      const y0 = a.y + (a.lift ?? 0), b = this.#body(a), far = Math.hypot(a.x - C.eye[0], y0 - C.eye[1], a.z - C.eye[2]) || 1;
      const foot = this.#project(C, a.x, y0, a.z), head = this.#project(C, a.x, y0 + b.h, a.z);
      if (foot && head && bodyUnder([px, py], foot, head, Math.max(b.r * pxUnit / far, this.phone ? 22 : 0)) && (!best || far < best.far)) best = { id, far };
    }
    return best?.id ?? null;
  }
  #onSelf(px, py, at) {
    const id = this.hl.selected, a = this.actors.get(id), e = this.state?.entities[id], C = this.C;
    if (!a || !e || !C || e.dead || e.melded || a.above || a.unseen || a.fade < 1 || !restsBy(at, e, this.G)) return false;
    const y0 = a.y + (a.lift ?? 0), b = this.#body(a), foot = this.#project(C, a.x, y0, a.z), head = this.#project(C, a.x, y0 + b.h, a.z);
    const pxUnit = this.canvas.clientHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    return !!foot && !!head && bodyUnder([px, py], foot, head, b.r * pxUnit / (Math.hypot(a.x - C.eye[0], y0 - C.eye[1], a.z - C.eye[2]) || 1));
  }
  // The party creature whose see-through silhouette (a floor over it hides the pawn itself) is under a pixel: the ray goes on through the floors, as the pawn is drawn.
  #ghostAt(px, py) {
    const C = this.C; if (!C || !this.state) return null;
    const acts = [...this.actors].filter(([id, a]) => a.party && !a.above && !a.unseen && !a.melded && !this.state.entities[id]?.dead);
    if (!acts.length) return null;
    const d = this.#dir(C, px, py), pxUnit = this.canvas.clientHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    for (let t = 1; t < 140; t += 0.08) {
      const x = C.eye[0] + d[0] * t, y = C.eye[1] + d[1] * t, z = C.eye[2] + d[2] * t;
      let top = null;
      for (const [id, a] of acts) {
        const y0 = a.y + (a.lift ?? 0), minR = this.phone ? 22 * Math.hypot(a.x - C.eye[0], a.y - C.eye[1], a.z - C.eye[2]) / pxUnit : 0;
        const b = this.#body(a);
        if (y > y0 && y < y0 + b.h && Math.hypot(x - a.x, z - a.z) < Math.max(b.r, minR) && (!top || y0 > top.y0)) top = { id, y0 };
      }
      if (top) return top.id;
      if (y < -60) break;
    }
    return null;
  }
  #pickDrawn(px, py) {
    const fly = this.#pickFly(px, py);
    if (fly) return fly.block !== undefined ? { block: fly.block, hex: { ...this.hl.column.at, z: fly.block }, id: null } : fly;
    const exact = this.#march(px, py, false);
    if (exact?.id || !this.phone) return withGround(exact, exact?.id ? this.#march(px, py, false, true) : null);
    const wide = this.#march(px, py, true);
    return wide?.id ? withGround(wide, this.#march(px, py, false, true)) : exact;
  }
  #march(px, py, widen, bare = false) {
    const C = this.C; if (!C || !this.state) return null;
    const d = this.#dir(C, px, py);
    const acts = bare ? [] : [...this.actors].filter(([id, a]) => !this.state.entities[id]?.dead && !a.above);       // a creature the ceiling lifts away is no pick: the tap falls through to the floor beneath
    // On a phone a creature is never narrower than 44 CSS pixels to a finger (Decision 4): its cylinder is widened to that where it is smaller.
    const pxUnit = this.canvas.clientHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360)), minR = widen ? (a) => 22 * Math.hypot(a.x - C.eye[0], a.y - C.eye[1], a.z - C.eye[2]) / pxUnit : () => 0;
    // `along` is every creature the ray meets on its way to the ground, nearest first (#1387): the one met first is the hit as before, but an attack or a hostile spell that
    // aims at one creature may prefer a foe further along the ray to a friend drawn in front of it (app.js, pickui.js `foeFirst`).
    const along = []; let first = null, lifted = null, deepAt = null;       // `lifted`: the first column the ray met whose only floors are lifted out of the drawing by the ceiling (#1711)
    const meet = (id) => { if (id && !along.includes(id)) along.push(id); };
    const land = (h, column, i) => {
      const hex = { q: h.q, r: h.r, z: column[i].z };
      const here = Object.values(this.state.entities).filter((e) => !e.dead && !e.melded && e.pos.z === hex.z && footprint(e, e.pos, this.G).some((f) => f.q === hex.q && f.r === hex.r));
      const occ = here.find((e) => !e.riding) ?? here[0];       // on the ground of a ridden pair: the mount (the rider is on top of it)
      meet(occ?.id);
      return first ? { id: first, hex: this.state.entities[first].pos, along } : { hex, id: occ?.id ?? null, along };
    };
    for (let t = 1; t < 140; t += 0.08) {
      const x = C.eye[0] + d[0] * t, y = C.eye[1] + d[1] * t, z = C.eye[2] + d[2] * t;
      // A ridden pair stands on one spot: the rider's pawn is the higher, so where both are met the rider is the one tapped.
      let top = null;
      for (const [id, a] of acts) {
        const y0 = a.y + (a.lift ?? 0);
        const b = this.#body(a);
        if (y > y0 && y < y0 + b.h && Math.hypot(x - a.x, z - a.z) < Math.max(b.r, minR(a)) && (!top || y0 > top.y0)) top = { id, y0 };
      }
      if (top) { meet(top.id); first ??= top.id; continue; }
      const h = this.G.fromWorld(x, z), column = pickable(this.state.map, h, this.ceiling, this.steps);
      const tops = column.map((sf) => surfY(sf.z, sf.tile)), i = floorHit(tops, y);       // #1908: inside what is drawn of the floor (tilepick.js), not at any depth below its top
      // #2351: a floor that is opened here is not there for a tap.
      const left = this.peek.o ? tops.map((top) => (this.#openFloor(h, top, d, x, y, z) ? -Infinity : top)) : tops, met = left === tops ? i : floorHit(left, y);
      if (met >= 0) return land(h, column, met);
      if (!deepAt) { const j = floorHit(left, y, true); if (j >= 0) deepAt = { h, column, j }; }       // where the old rule would have landed: used only if something is drawn along the ray (below)
      if (!lifted && !column.length) lifted = liftedFloor(this.state.map, h, y, this.ceiling, this.steps);
      if (y < -60) break;
    }
    // #1908: no floor is drawn where the ray comes down. If a wall, a door or a face of the terrain is drawn along it (a cliff of a room's drop, a wall: the pick is the floor the ray comes down on, as it was), the tap is that; if nothing is, it is
    // black under the finger (a place the party has not seen is not sent) and the tap goes nowhere.
    const drawnAlong = (pc) => pc.geom && (this.peek.o ? meetsKept(this.peek.o, C.eye, d, pc.geom.attributes.position.data.array, pc.n) : rayMeets(C.eye, d, pc.geom.attributes.position.data.array, pc.n));
    if (!first && !lifted && deepAt && [this.terrain, this.wallMesh, this.doorMesh].some(drawnAlong)) return land(deepAt.h, deepAt.column, deepAt.j);
    if (!first && !lifted && deepAt && this.standIns?.count && rayMeets(C.eye, d, this.standIns.d, this.standIns.count)) return land(deepAt.h, deepAt.column, deepAt.j);       // #2213: a thing drawn as a model is met by its stand-in
    // Nothing drawn was met, but the tap fell on a floor the ceiling lifts away: reported, so the app can say so (#1711). A tap on a visible floor or a creature never gets here.
    return first ? { id: first, hex: this.state.entities[first].pos, along } : lifted ? { hidden: true, hex: lifted, id: null, along } : null;
  }
  #input() {
    const el = this.canvas, pts = (this.fingers = new Map()), c = this.cam, ac = new AbortController(), on = { signal: ac.signal };
    this.off = () => ac.abort();
    let moved = 0, downAt = 0, two = null, tilted = false, stroke = false, press = 0, pressed = false, labelled = false;
    const xy = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    el.addEventListener('contextmenu', (e) => e.preventDefault(), on);
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId); pts.set(e.pointerId, xy(e));
      if (this.walkGoal && c.goal === this.walkGoal) c.goal = null;       // #2306: the look after a walk stops under a finger
      if (pts.size === 1) { moved = 0; downAt = e.timeStamp; pressed = false; tilted = false; stroke = !!this.onDrag?.down(...xy(e), e); }
      else if (stroke) { stroke = false; moved = 99; this.onDrag.cancel(); }
      two = null;
      // A touch that stays where it fell for 400 ms is a press, not a tap and not a drag: the app may show what it knows of the space (the cost of a walk there). If it took the press (returned true), the lift is no tap and nothing moves.
      clearTimeout(press);
      if (e.pointerType === 'touch' && labelled) { labelled = false; this.onHover(null, null, 'clear'); }
      if (e.pointerType === 'touch' && pts.size === 1 && !stroke && !this.onPoint) press = setTimeout(() => {
        const at = pts.get(e.pointerId); if (!at || pts.size !== 1 || moved >= 8 || stroke) return;
        const took = this.onHover(...this.#hovered(at), 'press');
        if (took) { pressed = true; labelled = true; }
      }, 400);
    }, on);
    el.addEventListener('pointermove', (e) => {
      const p = xy(e), old = pts.get(e.pointerId);
      if (!old) { if (e.pointerType === 'mouse') { const [hex, h] = this.#hovered(p); this.canvas.title = [...new Set(this.zonesAt(hex))].join(', '); this.onHover(hex, h); } return; }
      if (pts.size === 2 && !two) two = { ids: [...pts.keys()], g: twoFingers(...pts.values()) };       // #2179: from where the two stood before this move
      pts.set(e.pointerId, p);
      if (stroke && pts.size === 1) { this.onDrag.move(...p); return; }
      const dx = p[0] - old[0], dy = p[1] - old[1];
      if (pts.size === 1) {
        if (tilted) return;       // #2179: the finger left after a tilt does not slide the map as it lifts
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved < 8) return;
        if (labelled) { labelled = false; this.onHover(null, null, 'clear'); }       // the map is moving under a label: it goes
        if (e.buttons === 2 || e.shiftKey) { c.yaw -= dx * 0.008; c.pitch = Math.max(0.45, Math.min(1.45, c.pitch + dy * 0.006)); this.#turned(); }
        else {
          panBy(c, dx, dy); this.hand++;
        }
      } else if (pts.size === 2) {
        moved = 99;
        const i = two.ids.indexOf(e.pointerId), did = i < 0 ? null : two.g.move(i, p);       // fromabove.js: a tilt, or a pinch and a turn
        if (!did) return;
        if ('tilt' in did) { tilted = true; this.tilt(did.tilt); }
        else { this.zoom(did.zoom); c.yaw += did.turn; if (did.turn) this.#turned(); }      // the map turns the way the fingers turn
      }
    }, on);
    // A tap is a press of under 600 ms by the events' own times (when the finger moved), not by when the page got round to them: on a busy phone a quick tap was handled late and lost.
    const up = (e) => {
      const p = pts.get(e.pointerId); pts.delete(e.pointerId); two = null; clearTimeout(press);
      if (pressed && !pts.size) { pressed = false; return; }       // the press was answered with a label: it is not a tap
      if (stroke) { stroke = false; if (e.type === 'pointerup') this.onDrag.end(); else this.onDrag.cancel(); return; }
      if (p && e.type === 'pointerup' && !pts.size && moved < 8 && e.timeStamp - downAt < 600 && e.button !== 2) {
        if (this.onPoint) { this.onPoint(p[0], p[1]); return; }
        this.tapHand = this.hand;       // #2306: a tap on the map: the player is done looking about
        this.#tapped(p, e.pointerType);       // #1820: a tap that met nothing is reported as that, so the app can say so
      }
    };
    el.addEventListener('pointerup', up, on); el.addEventListener('pointercancel', up, on);
    el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.onHover(null, null); }, on);
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.1 : 0.9); }, { passive: false, signal: ac.signal });
  }
}
