// Fixtures for the model-pack server tests (#1841): packs made from the shipped CC0 GLB files (assets/models; nothing is added to the repo), and the
// hostile files made by changing those files' bytes. Not a test itself (npm test runs *.test.js).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const shipped = (p) => Buffer.from(readFileSync(fileURLToPath(new URL(`../../../assets/models/${p}`, import.meta.url))));
export const KNIGHT = shipped("kaykit-adventurers/Knight.glb");
export const BARBARIAN = shipped("kaykit-adventurers/Barbarian.glb");
export const ROGUE = shipped("kaykit-adventurers/Rogue.glb");
export const MAGE = shipped("kaykit-adventurers/Mage.glb");
export const RIG = shipped("kaykit-rig-medium/Rig_Medium.glb");
export const BLOB = shipped("quaternius-monsters/Blob_Orc.glb");       // an external texture (`uri`): refused in a pack
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// A pack: `models` is { id: { bytes, ids: [creature ids it is for], items?: [`byItem` lines it is for], rig?: "rig id" } }, `rigs` { id: bytes }, `types` { creature type: model id }.
// -> { manifest (the list with every file's SHA-256, as the DM's browser sends it), files: Map(sha -> bytes), shaOf: { model id | "rig:<id>": sha } }
export function makePack({ models, rigs = {}, types = {}, id = "test-pack" }) {
  const files = new Map(), shaOf = {};
  const manifest = { format: "hextable-models", v: 1, id, name: "Test pack", version: 1, models: {}, byId: {}, byType: types };
  for (const [mid, m] of Object.entries(models)) {
    const h = sha256(m.bytes);
    files.set(h, m.bytes); shaOf[mid] = h;
    manifest.models[mid] = { file: `${mid}.glb`, sha256: h, ...(m.rig && { rig: m.rig }) };
    for (const c of m.ids ?? []) manifest.byId[c] = mid;
    for (const c of m.items ?? []) (manifest.byItem ??= {})[c] = mid;
  }
  if (Object.keys(rigs).length) {
    manifest.rigs = {}; manifest.rigHashes = {};
    for (const [rid, bytes] of Object.entries(rigs)) { const h = sha256(bytes); files.set(h, bytes); shaOf[`rig:${rid}`] = h; manifest.rigs[rid] = `${rid}.glb`; manifest.rigHashes[rid] = h; }
  }
  return { manifest, files, shaOf };
}

// ---- hostile files ----
const dv = (b) => new DataView(b.buffer, b.byteOffset, b.length);
export const truncated = (b) => b.subarray(0, 100);
export const lyingTotal = (b) => { const o = Buffer.from(b); dv(o).setUint32(8, b.length + 4, true); return o; };
export const wrongVersion = (b) => { const o = Buffer.from(b); dv(o).setUint32(4, 1, true); return o; };
export const withTrailing = (b) => Buffer.concat([b, Buffer.alloc(8)]);
// A GLB whose JSON says a picture lives at a URL (a pack file must embed its pictures).
export function withUri(b, uri = "https://evil.example/x.png") {
  const jl = dv(b).getUint32(12, true), json = JSON.parse(b.subarray(20, 20 + jl).toString("utf8"));
  json.images = [{ uri }];
  const j = Buffer.from(JSON.stringify(json)); const pad = Buffer.alloc((4 - (j.length % 4)) % 4, 0x20); const jp = Buffer.concat([j, pad]);
  const rest = b.subarray(20 + jl);
  const head = Buffer.alloc(20); b.copy(head, 0, 0, 12); head.writeUInt32LE(jp.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const out = Buffer.concat([head, jp, rest]); out.writeUInt32LE(out.length, 8);
  return out;
}

// ---- open and closed hands, and held items (#2128; docs/specs/model-packs.md, Decision 6): made by code, no new binary in the repo ----
// A GLB from its JSON and its binary part, both padded as the format wants.
function glbOf(json, bin) {
  const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const body = pad(bin, 0), text = pad(Buffer.from(JSON.stringify({ ...json, buffers: [{ byteLength: body.length }] })), 0x20), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + body.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(body.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, mid, body]);
}
function readGlb(b) {
  const n = b.readUInt32LE(12);
  return { json: JSON.parse(b.subarray(20, 20 + n).toString("utf8")), bin: Buffer.from(b.subarray(28 + n)) };
}
// Adds arrays to a GLB's JSON and binary part, each its own buffer view and accessor.
function adder(json, bin) {
  const parts = [bin];
  let at = bin.length;
  return {
    add(type, comp, array) {
      const raw = Buffer.from(array.buffer, array.byteOffset, array.byteLength), size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type], gap = (4 - (at % 4)) % 4;
      parts.push(Buffer.alloc(gap), raw); at += gap;
      json.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: raw.length }); at += raw.length;
      const acc = { bufferView: json.bufferViews.length - 1, componentType: comp, count: array.length / size, type };
      if (type === "VEC3") for (const [k, f] of [["min", Math.min], ["max", Math.max]]) acc[k] = [0, 1, 2].map((i) => { let v = array[i]; for (let j = i; j < array.length; j += 3) v = f(v, array[j]); return v; });
      json.accessors.push(acc);
      return json.accessors.length - 1;
    },
    bin: () => Buffer.concat(parts),
  };
}
// A box from `lo` to `hi`, as { pos, nor, idx } lists (24 vertices, 12 triangles).
function box(lo, hi) {
  const pos = [], nor = [], idx = [];
  for (let a = 0; a < 3; a++) for (const s of [0, 1]) {
    const u = (a + 1) % 3, v = (a + 2) % 3, base = pos.length / 3;
    for (const [p, q] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const c = [0, 0, 0], n = [0, 0, 0];
      c[a] = s ? hi[a] : lo[a]; c[u] = p ? hi[u] : lo[u]; c[v] = q ? hi[v] : lo[v]; n[a] = s ? 1 : -1;
      pos.push(...c); nor.push(...n);
    }
    idx.push(...(s ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((i) => i + base));
  }
  return { pos, nor, idx };
}

// A held item: boxes in metres, `[{ lo, hi, colour: [r, g, b], glow? }]`, one object with a part for each colour.
export function itemGlb(boxes, name = "Item") {
  const json = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name, mesh: 0 }], meshes: [{ name, primitives: [] }], materials: [], accessors: [], bufferViews: [] }, a = adder(json, Buffer.alloc(0));
  boxes.forEach((b, i) => {
    const g = box(b.lo, b.hi);
    json.materials.push({ name: `m${i}`, pbrMetallicRoughness: { baseColorFactor: [...b.colour, 1], metallicFactor: 0 }, ...(b.glow && { emissiveFactor: b.colour }) });
    json.meshes[0].primitives.push({ attributes: { POSITION: a.add("VEC3", 5126, new Float32Array(g.pos)), NORMAL: a.add("VEC3", 5126, new Float32Array(g.nor)) }, indices: a.add("SCALAR", 5123, new Uint16Array(g.idx)), material: i });
  });
  return glbOf(json, a.bin());
}
const G = 0.018;       // the grip's radius
// The blade along +Y with its edge on +X (the red strip), as for the right hand.
export const SWORD = itemGlb([
  { lo: [-G, -0.09, -G], hi: [G, 0.09, G], colour: [0.35, 0.2, 0.1] }, { lo: [-0.13, 0.09, -0.03], hi: [0.13, 0.13, 0.03], colour: [0.85, 0.7, 0.2] },
  { lo: [-0.045, 0.13, -0.012], hi: [0.03, 0.95, 0.012], colour: [0.85, 0.9, 1] }, { lo: [0.03, 0.13, -0.013], hi: [0.05, 0.95, 0.013], colour: [0.9, 0.1, 0.1] },
], "Sword");
// The painted face (blue, a white bar at its top) along +Z, its top along +Y.
export const SHIELD = itemGlb([
  { lo: [-G, -0.08, -G], hi: [G, 0.08, G], colour: [0.35, 0.2, 0.1] }, { lo: [-0.28, -0.34, 0.05], hi: [0.28, 0.34, 0.08], colour: [0.4, 0.28, 0.15] },
  { lo: [-0.26, -0.32, 0.08], hi: [0.26, 0.2, 0.09], colour: [0.1, 0.3, 0.9] }, { lo: [-0.26, 0.2, 0.08], hi: [0.26, 0.32, 0.09], colour: [1, 1, 1] },
], "Shield");
export const TORCH = itemGlb([{ lo: [-G, -0.15, -G], hi: [G, 0.35, G], colour: [0.4, 0.25, 0.1] }, { lo: [-0.05, 0.35, -0.05], hi: [0.05, 0.52, 0.05], colour: [1, 0.6, 0.1], glow: true }], "Torch");

// A figure with both shapes a side, from a shipped KayKit hero: the triangles of each arm that hang on the hand bone alone become `hand_closed` (its own fist), a flat slab with a
// thumb becomes `hand_open`, and the arm ends at the wrist. `only`: the shapes to keep (default all four).
export function withHands(glb, only = ["hand_open.l", "hand_closed.l", "hand_open.r", "hand_closed.r"]) {
  const { json, bin } = readGlb(glb), a = adder(json, bin);
  const read = (i, T) => {
    const acc = json.accessors[i], v = json.bufferViews[acc.bufferView], n = acc.count * { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type], off = (v.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    if (v.byteStride) throw new Error("the fixture reads files with no stride");
    return new T(bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + n * T.BYTES_PER_ELEMENT));
  };
  const INT = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array }, joints = json.skins[0].joints, ibm = read(json.skins[0].inverseBindMatrices, Float32Array);
  const parent = json.nodes.findIndex((n) => (n.children ?? []).some((c) => json.nodes[c].mesh !== undefined));
  for (const side of ["l", "r"]) {
    const arm = json.nodes.find((n) => new RegExp(side === "l" ? "ArmLeft$" : "ArmRight$").test(n.name ?? "")), prim = json.meshes[arm.mesh].primitives[0], at = prim.attributes;
    const hand = [`hand.${side}`, `handslot.${side}`].map((n) => joints.findIndex((j) => json.nodes[j].name === n));
    const J = read(at.JOINTS_0, INT[json.accessors[at.JOINTS_0].componentType]), W = read(at.WEIGHTS_0, Float32Array), I = read(prim.indices, INT[json.accessors[prim.indices].componentType]), UV = read(at.TEXCOORD_0, Float32Array);
    const onHand = (v) => { let w = 0; for (let k = 0; k < 4; k++) if (hand.includes(J[v * 4 + k])) w += W[v * 4 + k]; return w > 0.5; };
    const fist = [], rest = [];
    for (let i = 0; i < I.length; i += 3) (onHand(I[i]) && onHand(I[i + 1]) && onHand(I[i + 2]) ? fist : rest).push(I[i], I[i + 1], I[i + 2]);
    if (!fist.length || !rest.length) throw new Error("the arm has no hand to part from it");
    prim.indices = a.add("SCALAR", 5123, new Uint16Array(rest));
    const node = (name, primitive) => { if (!only.includes(name)) return; json.meshes.push({ name: `${name}-mesh`, primitives: [primitive] }); json.nodes.push({ name, mesh: json.meshes.length - 1, skin: 0 }); json.nodes[parent].children.push(json.nodes.length - 1); };
    node(`hand_closed.${side}`, { ...prim, attributes: { ...at }, indices: a.add("SCALAR", 5123, new Uint16Array(fist)) });
    // The open hand in the hand bone's own space (its Y runs down the arm), put into the file's by the inverse of its bind matrix (a rotation and a move).
    const m = ibm.subarray(hand[0] * 16, hand[0] * 16 + 16), out = (p, move) => [0, 1, 2].map((r) => { const q = p.map((x, i) => x - (move ? m[12 + i] : 0)); return m[r * 4] * q[0] + m[r * 4 + 1] * q[1] + m[r * 4 + 2] * q[2]; });
    const pos = [], nor = [], idx = [];
    for (const [lo, hi] of [[[-0.03, -0.02, -0.11], [0.03, 0.3, 0.08]], [[-0.03, 0.02, 0.08], [0.03, 0.14, 0.14]]]) { const g = box(lo, hi), n0 = pos.length / 3; for (let i = 0; i < g.pos.length; i += 3) { pos.push(...out(g.pos.slice(i, i + 3), true)); nor.push(...out(g.nor.slice(i, i + 3), false)); } idx.push(...g.idx.map((i) => i + n0)); }
    const n = pos.length / 3, uv = new Float32Array(n * 2), jo = new Uint8Array(n * 4), we = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { uv[i * 2] = UV[fist[0] * 2]; uv[i * 2 + 1] = UV[fist[0] * 2 + 1]; jo[i * 4] = hand[0]; we[i * 4] = 1; }
    node(`hand_open.${side}`, { material: prim.material, attributes: { POSITION: a.add("VEC3", 5126, new Float32Array(pos)), NORMAL: a.add("VEC3", 5126, new Float32Array(nor)), TEXCOORD_0: a.add("VEC2", 5126, uv), JOINTS_0: a.add("VEC4", 5121, jo), WEIGHTS_0: a.add("VEC4", 5126, we) }, indices: a.add("SCALAR", 5123, new Uint16Array(idx)) });
  }
  return glbOf(json, a.bin());
}
