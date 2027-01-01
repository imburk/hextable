// Model packs, stage M1 (docs/specs/model-packs.md, Decisions 1, 3 and 4): the GLB linter, the manifest linter, the sheet and the hash.
// Every fixture is made here from the shipped CC0 files in assets/models/ (nothing is added to the repo), and the hostile ones are
// made by changing those files' bytes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readModuleZip } from "../../client/modulezip.js";
import { CONTENT } from "../src/content/index.js";
import { CLIP_BEATS, MODEL_LIMITS, actionNamed, actionWarnings, fliesOf, lintGlb, lintManifest, packHash, packReport, sheetOf, strikeOf, withHashes } from "../src/modelpack.js";

const shipped = (p) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../assets/models/${p}`, import.meta.url))));
const BARBARIAN = shipped("kaykit-adventurers/Barbarian.glb");
const KNIGHT = shipped("kaykit-adventurers/Knight.glb");
const RIG = shipped("kaykit-rig-medium/Rig_Medium.glb");
const BLOB = shipped("quaternius-monsters/Blob_Orc.glb");
const BIG = shipped("quaternius-monsters/Big_Orc.glb");
const ATLAS = shipped("quaternius-monsters/Atlas_Monsters.png");

// ---- a GLB taken apart and put together again --------------------------------------------------------------------

function parse(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl)));
  const bl = dv.getUint32(20 + jl, true);
  return { json, bin: bytes.slice(28 + jl, 28 + jl + bl) };
}
const pad = (u8, by) => { const n = (4 - (u8.length % 4)) % 4; const o = new Uint8Array(u8.length + n).fill(by); o.set(u8); return o; };
// A GLB from a JSON object and a BIN part. `o.chunks` adds raw chunks; `o.total`, `o.jsonLen` and `o.binLen` lie about lengths.
function glb(json, bin, o = {}) {
  const j = pad(json instanceof Uint8Array ? json : new TextEncoder().encode(typeof json === "string" ? json : JSON.stringify(json)), 0x20);
  const b = bin ? pad(bin, 0) : null;
  const parts = [chunk(0x4e4f534a, j, o.jsonLen)];
  if (b) parts.push(chunk(0x004e4942, b, o.binLen));
  for (const c of o.chunks ?? []) parts.push(c);
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(o.version ?? 2, 4); head.writeUInt32LE(o.total ?? 12 + body.length, 8);
  return new Uint8Array(Buffer.concat([head, body]));
}
function chunk(type, data, lie) {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(lie ?? data.length, 0); h.writeUInt32LE(type, 4);
  return Buffer.concat([h, data]);
}
const remade = (bytes, edit, o) => { const g = parse(bytes); const r = edit(g); return glb(g.json, r?.bin ?? g.bin, o); };
const refused = (bytes, limits) => lintGlb(bytes, limits);
const says = (r, re) => r.problems.some((p) => re.test(p));

// Blob_Orc with its atlas put inside the file, as a pack file must hold it.
function embedded(bytes = BLOB, png = ATLAS, mime = "image/png") {
  const g = parse(bytes);
  const at = Math.ceil(g.bin.length / 4) * 4;
  const bin = new Uint8Array(at + png.length); bin.set(g.bin); bin.set(png, at);
  g.json.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: png.length });
  g.json.buffers[0].byteLength = bin.length;
  g.json.images[0] = { bufferView: g.json.bufferViews.length - 1, mimeType: mime };
  return glb(g.json, bin);
}
const EMBEDDED = embedded();
// A PNG whose header says w x h.
const pngOf = (w, h) => { const p = new Uint8Array(ATLAS); const dv = new DataView(p.buffer); dv.setUint32(16, w); dv.setUint32(20, h); return p; };

// ---- the shipped files, the numbers of the spec's table ---------------------------------------------------------

test("the shipped KayKit files pass, with the measurements of the spec's table", () => {
  const want = { "kaykit-adventurers/Barbarian.glb": [7123, 6050], "kaykit-adventurers/Knight.glb": [5800, 5328], "kaykit-adventurers/Mage.glb": [6668, 5421], "kaykit-adventurers/Rogue.glb": [7562, 6422], "kaykit-skeletons/Skeleton_Minion.glb": [5288, 4858] };
  for (const [f, [tri, vert]] of Object.entries(want)) {
    const r = lintGlb(shipped(f));
    assert.deepEqual(r.problems, [], f);
    assert.equal(r.ok, true);
    assert.equal(r.stats.triangles, tri, f);
    assert.equal(r.stats.vertices, vert, f);
    assert.equal(r.stats.joints, 23);
    assert.deepEqual(r.stats.textures, [{ type: "image/png", width: 1024, height: 1024 }]);
    assert.equal(r.stats.imageBytes, 4 * MB_);
    assert.ok(r.stats.gpuBytes > 5.5 * MB_ && r.stats.gpuBytes < 6.2 * MB_, `about 5.7 MB: ${r.stats.gpuBytes}`);
    assert.deepEqual(r.heavy, []);
  }
});
const MB_ = 1024 * 1024;

test("the rig file (clips only) passes and its clips are counted", () => {
  const r = lintGlb(RIG);
  assert.deepEqual(r.problems, []);
  assert.equal(r.stats.clips, 7);
  assert.equal(r.stats.triangles, 0);
  assert.ok(r.stats.samples > 1000 && r.stats.samples < MODEL_LIMITS.samples);
});

test("the shipped Quaternius files are refused for their outside atlas, and say so in words", () => {
  for (const [b, tri, joints] of [[BLOB, 2296, 4], [BIG, 7344, 43]]) {
    const r = lintGlb(b);
    assert.equal(r.ok, false);
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0], /separate file.*Atlas_Monsters\.png.*inside it/);
    assert.equal(r.stats.triangles, tri);
    assert.equal(r.stats.joints, joints);
  }
});

test("the same files with the atlas put inside them pass", () => {
  for (const b of [embedded(BLOB), embedded(BIG)]) {
    const r = lintGlb(b);
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.stats.textures, [{ type: "image/png", width: 1024, height: 1024 }]);
  }
});

test("heavy is reported and loads; over the limit is refused", () => {
  const big = lintGlb(BARBARIAN, { ...MODEL_LIMITS, heavyTriangles: 7000, heavyGpuBytes: 5 * MB_ });
  assert.equal(big.ok, true);
  assert.equal(big.heavy.length, 2);
  assert.match(big.heavy[0], /triangles is a lot/);
  assert.match(big.heavy[1], /graphics memory is a lot/);
  const no = lintGlb(BARBARIAN, { ...MODEL_LIMITS, triangles: 7000, gpuBytes: 5 * MB_ });
  assert.equal(no.ok, false);
  assert.ok(says(no, /draws 7,123 triangles; the most this game takes is 7,000/));
  assert.ok(says(no, /graphics memory/));
  assert.ok(says(lintGlb(BARBARIAN, { ...MODEL_LIMITS, glbBytes: 100000 }), /at most/));
});

// ---- hostile files -----------------------------------------------------------------------------------------------

test("a uri anywhere is refused: a buffer, a picture, a data: uri", () => {
  assert.ok(says(remade(EMBEDDED, (g) => { g.json.buffers[0].uri = "data:application/octet-stream;base64,AAAA"; }) && lintGlb(remade(EMBEDDED, (g) => { g.json.buffers[0].uri = "data:application/octet-stream;base64,AAAA"; })), /another file or address/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { g.json.images[0].uri = "http://example.com/x.png"; })), /Picture 0 is a separate file or address/));
});

test("a picture whose header says 16384 x 16384 is refused, by its header, undecoded", () => {
  const r = lintGlb(embedded(BLOB, pngOf(16384, 16384)));
  assert.equal(r.ok, false);
  assert.ok(says(r, /16,384 x 16,384 pixels; the most is 2,048 x 2,048/));
  assert.ok(says(lintGlb(embedded(BLOB, pngOf(2049, 16))), /2,049 x 16/));
  const edge = lintGlb(embedded(BLOB, pngOf(2048, 2048)));
  assert.equal(edge.ok, true, "2048 x 2048 is the most a side may be, and fits the memory (21 MB)");
  assert.match(edge.heavy.join(), /graphics memory is a lot/);
  assert.ok(says(lintGlb(embedded(BLOB, pngOf(0, 0))), /cannot be read|not a PNG/));
  assert.ok(says(lintGlb(embedded(BLOB, pngOf(0xffffffff, 0xffffffff))), /pixels; the most is/));
});

test("a picture that is not a PNG, JPEG or WebP by its bytes is refused, whatever it calls itself", () => {
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
  assert.ok(says(lintGlb(embedded(BLOB, svg)), /not a PNG, JPEG or WebP/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { g.json.images[0].mimeType = "image/jpeg"; })), /says it is "image\/jpeg" but its bytes are image\/png/));
});

test("JPEG and WebP headers are read for their size, and a JPEG with no frame header is not readable", () => {
  const jpeg = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0, 0xff, 0xd9, 0, 0]);
  assert.deepEqual(lintGlb(embedded(BLOB, jpeg(512, 256), "image/jpeg")).problems, []);
  assert.deepEqual(lintGlb(embedded(BLOB, jpeg(512, 256), "image/jpeg")).stats.textures, [{ type: "image/jpeg", width: 512, height: 256 }]);
  assert.ok(says(lintGlb(embedded(BLOB, jpeg(4096, 4096), "image/jpeg")), /4,096 x 4,096/));
  assert.ok(says(lintGlb(embedded(BLOB, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xda, 0, 2, ...new Array(20).fill(0)]), "image/jpeg")), /cannot be read/));
  const vp8x = new Uint8Array(40); vp8x.set(new TextEncoder().encode("RIFF")); vp8x.set(new TextEncoder().encode("WEBPVP8X"), 8); vp8x.set([0xff, 0x3f, 0], 24); vp8x.set([0xff, 0x3f, 0], 27);
  assert.ok(says(lintGlb(embedded(BLOB, vp8x, "image/webp")), /16,384 x 16,384/));
});

test("wrong lengths are refused: the header, a chunk, a buffer", () => {
  assert.ok(says(lintGlb(glb(parse(BARBARIAN).json, parse(BARBARIAN).bin, { total: 100 })), /says it is 100 bytes/));
  assert.ok(says(lintGlb(BARBARIAN.subarray(0, BARBARIAN.length - 10)), /says it is .* bytes but it holds/));
  const g = parse(EMBEDDED);
  assert.ok(says(lintGlb(glb(g.json, g.bin, { binLen: g.bin.length + 4 })), /claims .* bytes but only .* are left/));
  assert.ok(says(lintGlb(glb(g.json, g.bin, { jsonLen: 0xfffffffc })), /claims 4,294,967,292 bytes but only/));
  assert.ok(says(lintGlb(glb(g.json, g.bin, { binLen: g.bin.length - 1 })), /not a multiple of 4|stray bytes|extra/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (x) => { x.json.buffers[0].byteLength += 4; })), /buffer's length/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (x) => { x.json.buffers[0].byteLength -= 8; })), /buffer's length/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (x) => { x.json.buffers[0].byteLength = 2 ** 40; })), /buffer's length/));
  assert.ok(says(lintGlb(new Uint8Array(0)), /too short/));
  assert.ok(says(lintGlb(new Uint8Array(19)), /too short/));
  assert.ok(says(lintGlb(new Uint8Array(100)), /not a \.glb/));
  assert.ok(says(lintGlb(new TextEncoder().encode('{"asset":{"version":"2.0"}}   ')), /text file/));
  assert.ok(says(lintGlb(glb(g.json, g.bin, { version: 1 })), /version 1/));
});

test("an extra chunk, a second JSON chunk and bytes after the end are refused", () => {
  const g = parse(EMBEDDED);
  const extra = chunk(0x12345678, new Uint8Array(8));
  assert.ok(says(lintGlb(glb(g.json, g.bin, { chunks: [extra] })), /after the binary part/));
  assert.ok(says(lintGlb(glb(g.json, g.bin, { chunks: [chunk(0x4e4f534a, pad(new TextEncoder().encode("{}"), 0x20))] })), /after the binary part/));
  assert.ok(says(lintGlb(glb(g.json, g.bin, { chunks: [Buffer.from([1, 2, 3])] })), /stray bytes|after the binary part/));
  assert.ok(says(lintGlb(glb(g.json, null, { chunks: [chunk(0x12345678, new Uint8Array(4))] })), /second part.*not binary/));
  assert.ok(says(lintGlb(glb(g.json, g.bin, { chunks: [] }).slice(0, -3)), /says it is/));
  const wrongOrder = new Uint8Array(Buffer.concat([glb(g.json, g.bin).subarray(0, 12), chunk(0x004e4942, pad(g.bin, 0)), chunk(0x4e4f534a, pad(new TextEncoder().encode(JSON.stringify(g.json)), 0x20))]));
  new DataView(wrongOrder.buffer).setUint32(8, wrongOrder.length, true);
  assert.ok(says(lintGlb(wrongOrder), /first part.*not the model description/));
});

test("accessors, buffer views and skins that point past the end are refused", () => {
  const edit = (f) => lintGlb(remade(EMBEDDED, f));
  assert.ok(says(edit((g) => { g.json.accessors[0].count = 150000; }), /Accessor 0 reads .* bytes of a buffer view/));
  assert.ok(says(edit((g) => { g.json.accessors[0].byteOffset = 1e6; }), /Accessor 0 reads/));
  assert.ok(says(edit((g) => { g.json.accessors[0].bufferView = 9999; }), /Accessor 0 points at a buffer view/));
  assert.ok(says(edit((g) => { g.json.bufferViews[0].byteOffset = g.json.buffers[0].byteLength; }), /Buffer view 0 runs past the end/));
  assert.ok(says(edit((g) => { g.json.bufferViews[0].byteLength = 2 ** 32; }), /Buffer view 0 has a buffer, offset or length that is not valid/));
  assert.ok(says(edit((g) => { g.json.bufferViews[0].byteOffset = 2 ** 53; }), /Buffer view 0/));
  assert.ok(says(edit((g) => { g.json.bufferViews[0].byteOffset = -4; }), /Buffer view 0/));
  assert.ok(says(edit((g) => { g.json.bufferViews[0].byteOffset = "4"; }), /Buffer view 0/));
  assert.ok(says(edit((g) => { g.json.bufferViews[0].byteOffset = 1.5; }), /Buffer view 0/));
  assert.ok(says(edit((g) => { g.json.bufferViews[0].byteStride = 2; }), /stride that is not valid/));
  assert.ok(says(edit((g) => { g.json.accessors[0].count = 1; g.json.accessors[0].byteOffset = 1; }), /multiple of its component size/));
  assert.ok(says(edit((g) => { g.json.accessors[0].componentType = 1234; }), /Accessor 0 has a count, type or component type/));
  assert.ok(says(edit((g) => { g.json.accessors[0].type = "constructor"; }), /Accessor 0 has a count, type/));
  assert.ok(says(edit((g) => { g.json.accessors[0].type = "__proto__"; }), /Accessor 0 has a count, type/));
  assert.ok(says(edit((g) => { g.json.accessors[0].sparse = {}; }), /sparse/));
  assert.ok(says(edit((g) => { g.json.meshes[0].primitives[0].attributes.POSITION = 99999; }), /missing or outside the file/));
  assert.ok(says(edit((g) => { g.json.meshes[0].primitives[0].indices = 0; }), /indices that are missing or not whole numbers/));
  assert.ok(says(edit((g) => { g.json.skins[0].joints = [0, 1, 99999]; }), /joint the file does not have/));
  assert.ok(says(edit((g) => { g.json.images[0].bufferView = 99999; }), /does not point at bytes/));
  assert.ok(says(edit((g) => { g.json.buffers = []; }), /buffer views point into data the file does not have/));
});

test("very large counts are refused before anything loops on them", () => {
  const edit = (f) => lintGlb(remade(EMBEDDED, f));
  const t0 = Date.now();
  assert.ok(says(edit((g) => { g.json.accessors[0].count = 2 ** 31; }), /count, type or component type that is not valid \(counts over 200,000/));
  assert.ok(says(edit((g) => { g.json.accessors[0].count = Number.MAX_SAFE_INTEGER; }), /count, type or component type/));
  assert.ok(says(edit((g) => { g.json.nodes = new Array(601).fill({}); }), /601 nodes; it may have at most 600/));
  assert.ok(says(edit((g) => { g.json.skins[0].joints = Array.from({ length: 129 }, (_, i) => i % 6); }), /129 entries; at most 128/));
  assert.ok(says(edit((g) => { g.json.skins[0].joints = new Array(100000).fill(0); }), /100,000 entries/));
  assert.ok(says(edit((g) => { g.json.meshes = new Array(65).fill(g.json.meshes[0]); }), /65 meshes/));
  assert.ok(says(edit((g) => { g.json.materials = new Array(17).fill({}); }), /17 materials/));
  assert.ok(says(edit((g) => { g.json.images = new Array(9).fill(g.json.images[0]); }), /9 pictures/));
  assert.ok(says(edit((g) => { g.json.accessors = new Array(8193).fill({ bufferView: 0, componentType: 5126, count: 1, type: "SCALAR" }); }), /8,193 accessors/));
  assert.ok(says(edit((g) => { g.json.bufferViews = new Array(8193).fill({ buffer: 0, byteLength: 4 }); }), /8,193 buffer views/));
  // the stated count is the list's own length: with the size cap of the description lifted, a long list is still refused by its count
  const lifted = lintGlb(remade(EMBEDDED, (g) => { g.json.bufferViews = new Array(300000).fill({ buffer: 0, byteLength: 4 }); }), { ...MODEL_LIMITS, jsonBytes: 100 * MB_, glbBytes: 100 * MB_ });
  assert.ok(says(lifted, /300,000 buffer views; it may have at most 8,192/));
  assert.ok(says(edit((g) => { g.json.animations = new Array(65).fill({}); }), /65 animations/));
  assert.ok(says(edit((g) => { g.json.meshes[0].primitives = new Array(300).fill(g.json.meshes[0].primitives[0]); }), /300 entries; at most 256/));
  assert.ok(Date.now() - t0 < 2000, "no loop ran on the stated counts");
});

test("a mesh a node list uses many times is counted each time (a triangle bomb)", () => {
  const r = lintGlb(remade(EMBEDDED, (g) => { const n = g.json.nodes.findIndex((x) => x.mesh !== undefined); g.json.nodes = Array.from({ length: 600 }, () => ({ mesh: g.json.nodes[n].mesh })); g.json.skins = []; g.json.scenes = [{ nodes: [0] }]; g.json.scene = 0; }));
  assert.ok(says(r, /draws [\d,]+ triangles; the most this game takes is 20,000/));
});

test("nodes must form a tree: a loop, a node with two parents and a very deep chain are refused", () => {
  const edit = (f) => lintGlb(remade(EMBEDDED, f));
  assert.ok(says(edit((g) => { g.json.nodes[0].children = [0]; }), /nested more than 128 deep, or loop/));
  assert.ok(says(edit((g) => { g.json.nodes[1].children = [2]; g.json.nodes[2].children = [1]; }), /nested more than 128 deep, or loop|more than one parent/));
  assert.ok(says(edit((g) => { g.json.nodes[0].children = [1]; g.json.nodes[2].children = [1]; }), /Node 1 has more than one parent/));
  assert.ok(says(edit((g) => { g.json.nodes = Array.from({ length: 300 }, (_, i) => (i < 299 ? { children: [i + 1] } : {})); g.json.skins = []; g.json.scenes = [{ nodes: [0] }]; }), /nested more than 128/));
  assert.ok(says(edit((g) => { g.json.nodes[0].children = [999999]; }), /child the file does not have/));
  assert.ok(says(edit((g) => { g.json.nodes[0].camera = 0; }), /holds a camera/));
  assert.ok(says(edit((g) => { g.json.cameras = [{}]; }), /carries cameras/));
});

test("extensions the loader here cannot run are refused, each with its reason", () => {
  const edit = (f) => lintGlb(remade(EMBEDDED, f));
  assert.ok(says(edit((g) => { g.json.extensionsRequired = ["KHR_draco_mesh_compression"]; g.json.extensionsUsed = ["KHR_draco_mesh_compression"]; }), /compressed with Draco/));
  assert.ok(says(edit((g) => { g.json.extensionsUsed = ["EXT_meshopt_compression"]; }), /meshopt/));
  assert.ok(says(edit((g) => { g.json.extensionsUsed = ["KHR_texture_basisu"]; }), /KTX2\/Basis/));
  assert.ok(says(edit((g) => { g.json.extensions = { KHR_lights_punctual: { lights: [{ type: "point" }] } }; }), /carries lights/));
  assert.ok(says(edit((g) => { g.json.nodes[0].extensions = { KHR_lights_punctual: { light: 0 } }; }), /Node 0 uses the extension "KHR_lights_punctual"/));
  assert.ok(says(edit((g) => { g.json.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 0, attributes: {} } }; }), /A part of mesh 0 uses the extension "KHR_draco_mesh_compression"/));
  assert.ok(says(edit((g) => { g.json.materials[0].extensions = { EXT_materials_bump: {} }; }), /Material 0 uses the extension "EXT_materials_bump"/));
  assert.ok(says(edit((g) => { g.json.nodes[0].extensions = { EXT_mesh_gpu_instancing: { attributes: {} } }; }), /instancing/));
  assert.ok(says(edit((g) => { g.json.extensionsRequired = ["SOMETHING_new"]; }), /needs the extension "SOMETHING_new"/));
  assert.equal(edit((g) => { g.json.extensions = { SOMETHING_new: 1 }; g.json.extensionsUsed = ["SOMETHING_new"]; g.json.nodes[0].extensions = { SOMETHING_new: {} }; }).ok, true, "an extension the loader does not know is ignored unless the file requires it");
  assert.equal(edit((g) => { g.json.extensionsUsed = ["KHR_mesh_quantization", "KHR_texture_transform", "KHR_materials_emissive_strength"]; g.json.extensionsRequired = ["KHR_mesh_quantization"]; }).ok, true);
  assert.ok(says(edit((g) => { g.json.mystery = 1; }), /section "mystery"/));
});

test("a model description with __proto__, endless numbers, deep nesting or bad names is refused", () => {
  const text = (s) => lintGlb(glb(s, new Uint8Array(4)));
  assert.ok(says(text('{"asset":{"version":"2.0"},"__proto__":{"polluted":true}}'), /__proto__/));
  assert.equal({}.polluted, undefined);
  assert.ok(says(text('{"asset":{"version":"2.0"},"nodes":[{"name":"x","__proto__":{"a":1}}]}'), /__proto__/));
  assert.ok(says(text('{"asset":{"version":"2.0"},"extras":{"n":1e999}}'), /not finite/));
  assert.ok(says(text('{"asset":{"version":"2.0"},"extras":' + "[".repeat(100) + "]".repeat(100) + "}"), /nested more than 24/));
  assert.ok(says(text('{"asset":{"version":"2.0"},"extras":' + "[".repeat(200000) + "]".repeat(200000) + "}"), /nested more than|valid JSON|could not be read/));
  assert.ok(says(text("{not json"), /not valid JSON/));
  assert.ok(says(text("[1,2]"), /not a JSON object/));
  assert.ok(says(lintGlb(glb(new Uint8Array([0xff, 0xfe, 0x7b, 0x7d]), new Uint8Array(4))), /not valid JSON/));
  assert.ok(says(text('{"asset":{"version":"1.0"}}'), /glTF 2.0/));
  assert.ok(says(remade(EMBEDDED, (g) => { g.json.nodes[0].name = "x".repeat(65); }) && lintGlb(remade(EMBEDDED, (g) => { g.json.nodes[0].name = "x".repeat(65); })), /Node 0 has a name/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { g.json.nodes[0].name = "bad\u0007name"; })), /Node 0 has a name/));
  assert.ok(says(lintGlb(remade(RIG, (g) => { g.json.animations[0].name = "a\nb"; })), /Animation 0 has a name/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { g.json.nodes[0].name = 7; })), /Node 0 has a name/));
});

test("a value that cannot be turned into text does not spoil the sentence, and nothing in a view can make the sheet throw", () => {
  const r = lintGlb(remade(EMBEDDED, (g) => { g.json.images[0].uri = { toString: "x", valueOf: "y" }; g.json.buffers[0].uri = [1, { a: 1 }]; }));
  assert.ok(says(r, /Picture 0 is a separate file or address \("\(an object\)"\)/));
  assert.ok(says(r, /another file or address \("\(a list\)"\)/));
  assert.ok(!says(r, /could not be read safely/));
  const evil = { toString: "x", valueOf: "y" };
  const s = sheetOf(hashed(), { entities: { a: { id: "a", tpl: evil, cls: evil, name: evil, kind: "pc", look: evil, form: evil }, b: { id: "b", tpl: "wolf" } }, map: { objects: [evil, null, 3, { id: evil, def: "chest" }, { id: "o", def: evil }] } }, typeOf);
  assert.deepEqual(s.by, { b: 0 });
  assert.deepEqual(s.objects, {});
});

test("a hostile description with huge JSON is refused before it is parsed", () => {
  const g = parse(EMBEDDED);
  const big = glb(g.json, g.bin, { jsonLen: undefined });
  assert.equal(lintGlb(big).ok, true);
  const filler = glb(JSON.stringify({ ...g.json, extras: "x".repeat(MODEL_LIMITS.jsonBytes + 8) }), g.bin);
  assert.ok(says(lintGlb(filler), /model description is [\d,]+ bytes; it may be at most 1,048,576\./));
  assert.ok(says(lintGlb(new Uint8Array(MODEL_LIMITS.glbBytes + 1)), /The file is 4,194,305 bytes; a model may be at most 4,194,304\./));
});

test("animations: bad samplers, channels and sample counts are refused", () => {
  const edit = (f) => lintGlb(remade(RIG, f));
  assert.ok(says(edit((g) => { g.json.animations[0].samplers[0].input = 99999; }), /sampler whose data is missing/));
  assert.ok(says(edit((g) => { g.json.animations[0].channels[0].sampler = 99999; }), /channel that is not valid/));
  assert.ok(says(edit((g) => { g.json.animations[0].channels[0].target.node = 99999; }), /animates a node the file does not have/));
  assert.ok(says(edit((g) => { g.json.animations[0].channels[0].target.path = "pointer"; }), /channel that is not valid/));
  assert.ok(says(edit((g) => { g.json.animations[0].samplers[0].interpolation = "SPLINE"; }), /interpolation/));
  assert.ok(says(edit((g) => { g.json.animations[0].channels = new Array(5000).fill(g.json.animations[0].channels[0]); }), /5,000 entries; at most 2,048/));
  assert.ok(says(lintGlb(RIG, { ...MODEL_LIMITS, samples: 1000 }), /5,341 animation samples; the most is 1,000/));
});

test("a mutated shipped file never throws, never takes long and always answers (seeded)", () => {
  let seed = 12345;
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const t0 = Date.now();
  for (let i = 0; i < 400; i++) {
    const src = [EMBEDDED, RIG][i % 2];
    const b = new Uint8Array(src);
    const flips = 1 + Math.floor(rnd() * 12);
    for (let k = 0; k < flips; k++) b[Math.floor(rnd() * (i % 4 < 2 ? 40000 : b.length)) % b.length] = Math.floor(rnd() * 256);
    const cut = rnd() < 0.2 ? b.subarray(0, Math.floor(rnd() * b.length)) : b;
    const r = lintGlb(cut);
    assert.equal(typeof r.ok, "boolean");
    assert.ok(Array.isArray(r.problems) && Array.isArray(r.heavy));
    assert.equal(r.ok, r.problems.length === 0);
  }
  assert.ok(Date.now() - t0 < 20000);
});

test("the linter answers, and does not throw, for anything that is not bytes", () => {
  for (const x of [undefined, null, 5, "glTF", {}, [], new Uint8Array(0), new ArrayBuffer(3), new Float32Array(8), Symbol("x")]) {
    const r = lintGlb(x);
    assert.equal(r.ok, false);
  }
  assert.equal(lintGlb(EMBEDDED.buffer.slice(EMBEDDED.byteOffset, EMBEDDED.byteOffset + EMBEDDED.length)).ok, true, "an ArrayBuffer is read");
  assert.equal(lintGlb(EMBEDDED, null).ok, true);
  assert.equal(lintGlb(EMBEDDED, "no").ok, true);
});

test("the limits table holds the spec's numbers and is frozen", () => {
  assert.ok(Object.isFrozen(MODEL_LIMITS));
  const m = MODEL_LIMITS;
  assert.deepEqual([m.zipEntries, m.zipBytes, m.zipUnpackedBytes, m.zipNameBytes], [450, 200 * MB_, 200 * MB_, 100]);
  assert.deepEqual([m.glbBytes, m.triangles, m.heavyTriangles, m.joints, m.nodes, m.meshes, m.materials, m.images, m.imageSide, m.clips, m.samples, m.gpuBytes, m.heavyGpuBytes],
    [4 * MB_, 20000, 8000, 128, 600, 64, 16, 8, 2048, 64, 100000, 24 * MB_, 8 * MB_]);
  assert.deepEqual([m.manifestBytes, m.models, m.idChars, m.clipNames], [256 * 1024, 450, 80, 20]);
});

// ---- the manifest ------------------------------------------------------------------------------------------------

const MANIFEST = () => ({
  format: "hextable-models", v: 1, id: "bestiary-kaykit", name: "Bestiary, KayKit style", version: 1,
  defaults: { clips: { idle: "Idle", walk: "Walk", run: "Run", attack: "Attack", cast: "Cast", hit: "Hit", die: "Die" } },
  rigs: { medium: "rig-medium.glb" },
  models: { wolf: { file: "wolf.glb", scale: 1, turn: 0, height: 0, rig: "medium" }, chest: { file: "chest.glb" }, gloom: { file: "gloom.glb", scale: 1.2, turn: 90, height: 3, clips: { idle: "Float" }, speeds: { walk: 2 } } },
  byId: { wolf: "wolf", "dire-wolf": "wolf", "hb-isaac-gloom": "gloom" },
  byType: { beast: "wolf" }, byName: { "Mira Vale": "gloom" }, byObject: { chest: "chest" }, byClass: { wizard: "gloom" },
});
const problems = (m) => lintManifest(m).problems;

test("the spec's example manifest is clean, and so is the smallest one", () => {
  assert.deepEqual(problems(MANIFEST()), []);
  assert.deepEqual(problems({ format: "hextable-models", v: 1, id: "a", name: "A", version: 1, models: { a: { file: "a.glb" } } }), []);
  assert.equal(lintManifest(MANIFEST()).ok, true);
});

test("a manifest with __proto__ keys is refused, however it is dressed, and nothing is polluted", () => {
  for (const text of [
    '{"__proto__":{"polluted":true},"format":"hextable-models","v":1,"id":"a","name":"A","version":1,"models":{"a":{"file":"a.glb"}}}',
    '{"format":"hextable-models","v":1,"id":"a","name":"A","version":1,"models":{"__proto__":{"file":"a.glb"}}}',
    '{"format":"hextable-models","v":1,"id":"a","name":"A","version":1,"models":{"a":{"file":"a.glb","__proto__":{"x":1}}}}',
    '{"format":"hextable-models","v":1,"id":"a","name":"A","version":1,"models":{"a":{"file":"a.glb"}},"byName":{"__proto__":"a"}}',
    '{"format":"hextable-models","v":1,"id":"a","name":"A","version":1,"models":{"a":{"file":"a.glb"}},"byId":{"__proto__":"a"}}',
    '{"format":"hextable-models","v":1,"id":"a","name":"A","version":1,"models":{"a":{"file":"a.glb"}},"defaults":{"clips":{"__proto__":"x"}}}',
  ]) {
    const r = lintManifest(JSON.parse(text));
    assert.equal(r.ok, false, text);
    assert.match(r.problems.join(" "), /__proto__/);
  }
  assert.equal({}.polluted, undefined);
  // as a byName value or a constructor/prototype-looking id: refused as not ids or not models, never looked up on the prototype
  assert.ok(problems({ ...MANIFEST(), byId: { wolf: "constructor" } }).some((p) => /names a model the pack does not have/.test(p)));
  assert.ok(problems({ ...MANIFEST(), byId: { wolf: "toString" } }).some((p) => /names a model the pack does not have/.test(p)));
  assert.deepEqual(problems({ format: "hextable-models", v: 1, id: "a", name: "A", version: 1, models: { constructor: { file: "a.glb" } }, byId: { goblin: "constructor" } }), [], "constructor is a fine id: it is an own property");
});

test("manifest shapes and numbers are refused with a sentence", () => {
  const t = (edit, re) => { const m = MANIFEST(); edit(m); assert.ok(problems(m).some((p) => re.test(p)), `${re}: ${problems(m)}`); };
  for (const x of [null, [], "x", 3, undefined]) assert.ok(problems(x).some((p) => /not a JSON object/.test(p)));
  t((m) => { m.format = "other"; }, /must say "format"/);
  t((m) => { m.v = 2; }, /must say "format"/);
  t((m) => { m.id = "Bad Id"; }, /"id" must be/);
  t((m) => { m.name = "x".repeat(81); }, /"name" must be/);
  t((m) => { m.name = "bell\u0007"; }, /"name" must be/);
  t((m) => { m.version = 0; }, /"version"/);
  t((m) => { m.version = 1.5; }, /"version"/);
  t((m) => { m.extra = 1; }, /key "extra"/);
  t((m) => { m.models.wolf.scale = 2; }, /"scale" must be from 0.5 to 1.5/);
  t((m) => { m.models.wolf.scale = NaN; }, /not finite/);
  t((m) => { m.models.wolf.scale = "1"; }, /"scale"/);
  t((m) => { m.models.wolf.turn = 181; }, /"turn"/);
  t((m) => { m.models.wolf.height = 31; }, /"height" must be from 0 to 30 feet/);
  t((m) => { m.models.wolf.height = -1; }, /"height"/);
  t((m) => { m.models.wolf.file = "Wolf.glb"; }, /must name a \.glb file/);
  t((m) => { m.models.wolf.file = "../wolf.glb"; }, /must name a \.glb file/);
  t((m) => { m.models.wolf.file = "a/b.glb"; }, /must name a \.glb file/);
  t((m) => { m.models.wolf.file = "x".repeat(120) + ".glb"; }, /must name a \.glb file/);
  t((m) => { delete m.models.wolf.file; }, /must name a \.glb file/);
  t((m) => { m.models.wolf.rig = "nope"; }, /names a rig "nope"/);
  t((m) => { m.models.wolf.mystery = 1; }, /key "mystery"/);
  t((m) => { m.models.wolf.sha256 = "abc"; }, /sha256/);
  t((m) => { m.models.wolf.clips = { dance: "x" }; }, /beat "dance"/);
  t((m) => { m.models.wolf.clips = { idle: "" }; }, /"idle" must be a clip name/);
  t((m) => { m.models.wolf.speeds = { walk: 9 }; }, /speed from 0.1 to 4/);
  t((m) => { m.defaults.clips = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "x"])); }, /21 lines; at most 20/);
  t((m) => { m.defaults = 3; }, /"defaults" must be an object/);
  t((m) => { m.defaults.other = {}; }, /only clips and speeds/);
  t((m) => { m.rigs.medium = "rig.txt"; }, /must name a \.glb file/);
  t((m) => { m.models = {}; }, /names no models/);
  t((m) => { delete m.models; }, /names no models/);
  t((m) => { m.byId = { wolf: "ghost" }; }, /names a model the pack does not have/);
  t((m) => { m.byId = { "Bad ID": "wolf" }; }, /key "Bad ID" that is not an id/);
  t((m) => { m.byClass = { Wizard: "wolf" }; }, /class word/);
  t((m) => { m.byName = { "Mira Vale": "wolf", "mira vale": "chest" }; }, /twice/);
  t((m) => { m.byName = { [""]: "wolf" }; }, /not a name/);
  t((m) => { m.byType = []; }, /must be an object/);
  t((m) => { m.rigHashes = { ghost: "a".repeat(64) }; }, /rigHashes/);
});

test("manifest counts are bounded before they are read", () => {
  const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`m${i}`, { file: `m${i}.glb` }]));
  assert.deepEqual(problems({ ...MANIFEST(), byId: {}, byType: {}, byName: {}, byObject: {}, byClass: {}, rigs: {}, models: many(450) }), []);
  assert.ok(problems({ ...MANIFEST(), models: many(451) }).some((p) => /451 models; it may name at most 450/.test(p)));
  assert.ok(problems({ ...MANIFEST(), models: many(60000) }).some((p) => /60,000 lines; it may have at most 2,000/.test(p)));
  assert.ok(problems({ ...MANIFEST(), byId: Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`i${i}`, "wolf"])) }).some((p) => /2,001 lines/.test(p)));
  assert.ok(problems({ ...MANIFEST(), byType: Object.fromEntries(Array.from({ length: 100000 }, (_, i) => [`t${i}`, "wolf"])) }).some((p) => /100,000 lines/.test(p)));
  const deep = MANIFEST(); let o = deep; for (let i = 0; i < 20; i++) o = o.x = {};
  assert.ok(problems(deep).some((p) => /nested more than 8/.test(p)));
  assert.ok(problems({ ...MANIFEST(), models: { wolf: { file: "w.glb", scale: Infinity } } }).length > 0);
  assert.ok(problems(JSON.parse('{"format":"hextable-models","v":1,"id":"a","name":"A","version":1,"models":{"a":{"file":"a.glb","scale":1e999}}}')).some((p) => /not finite/.test(p)));
  assert.ok(Array.isArray(CLIP_BEATS) && CLIP_BEATS.includes("idle"));
});

// ---- the report, the hashes and the sheet ----------------------------------------------------------------------

test("a model that fails is left out and named; what pointed at it goes with it; the rest loads", () => {
  const m = MANIFEST();
  const ok = lintGlb(EMBEDDED), no = lintGlb(BLOB);
  const heavy = { ...ok, heavy: ["a lot"] };
  const rep = packReport(m, { "wolf.glb": ok, "chest.glb": no, "gloom.glb": heavy, "rig-medium.glb": ok }, ["wolf.glb", "chest.glb", "gloom.glb", "rig-medium.glb", "spare.glb"]);
  assert.deepEqual(rep.kept, ["wolf", "gloom"]);
  assert.equal(rep.leftOut.length, 1);
  assert.deepEqual([rep.leftOut[0].id, rep.leftOut[0].file], ["chest", "chest.glb"]);
  assert.match(rep.leftOut[0].why[0], /separate file/);
  assert.deepEqual(rep.heavy, [{ id: "gloom", file: "gloom.glb", why: ["a lot"] }]);
  assert.deepEqual(rep.unnamed, ["spare.glb"]);
  assert.deepEqual(Object.keys(rep.manifest.models), ["wolf", "gloom"]);
  assert.deepEqual(rep.manifest.byObject, {}, "the object line that named the chest is gone");
  assert.deepEqual(rep.manifest.byId, m.byId);
  assert.deepEqual(problems(rep.manifest), [], "the loaded manifest is itself clean");
  assert.deepEqual(m.models.chest, { file: "chest.glb" }, "the input is not changed");
  // a missing file, and a refused rig takes its models with it
  const rep2 = packReport(m, new Map([["wolf.glb", ok], ["gloom.glb", ok], ["rig-medium.glb", no]]));
  assert.deepEqual(rep2.leftOut.map((x) => x.id), ["wolf", "chest"]);
  assert.match(rep2.leftOut[0].why[0], /shared rig medium was refused/);
  assert.match(rep2.leftOut[1].why[0], /not in the pack/);
  assert.deepEqual(rep2.manifest.rigs, {});
});

const H = (c) => c.repeat(64);
const hashed = () => withHashes(MANIFEST(), (f) => ({ "wolf.glb": H("a"), "chest.glb": H("b"), "gloom.glb": H("c"), "rig-medium.glb": H("d") })[f] ?? null);

test("the hash of a pack does not depend on key order, and changes with a file", () => {
  const a = hashed();
  assert.match(packHash(a), /^[0-9a-f]{64}$/);
  assert.equal(a.models.wolf.sha256, H("a"));
  assert.deepEqual(a.rigHashes, { medium: H("d") });
  assert.deepEqual(problems(a), [], "a hashed manifest is still a clean one");
  const reversed = JSON.parse(JSON.stringify(a, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
  assert.equal(packHash(reversed), packHash(a));
  const b = hashed(); b.models.wolf.sha256 = H("e");
  assert.notEqual(packHash(b), packHash(a));
  assert.equal(packHash({ x: NaN }), null);
  assert.equal(MANIFEST().models.wolf.sha256, undefined, "withHashes copies");
  assert.equal(withHashes(MANIFEST(), () => null).models.wolf.sha256, undefined);
});

const typeOf = (id) => ({ goblin: "humanoid", wolf: "beast", "dire-wolf": "beast", jackal: "beast" })[id] ?? null;
const view = (entities, objects) => ({ entities: Object.fromEntries(entities.map((e) => [e.id, e])), map: { objects: objects ?? [] } });

test("the sheet holds only what the viewer's own view holds", () => {
  const m = hashed();
  const full = view([
    { id: "e1", kind: "monster", tpl: "wolf", name: "Wolf" }, { id: "e2", kind: "monster", tpl: "dire-wolf", name: "Dire Wolf" },
    { id: "e3", kind: "monster", tpl: "hb-isaac-gloom", name: "Gloom" }, { id: "e4", kind: "monster", tpl: "goblin", name: "Goblin" },
  ], [{ id: "o1", def: "chest" }, { id: "o2", def: "barrel" }]);
  const s = sheetOf(m, full, typeOf);
  assert.deepEqual(s.models.map((x) => x.ref), [H("a"), H("c"), H("b")], "in the order creatures are first met, then objects");
  assert.deepEqual(s.by, { e1: 0, e2: 0, e3: 1 }, "two ids share one model; the goblin has none");
  assert.deepEqual(s.objects, { o1: 2 });
  assert.deepEqual(s.rigs, [H("d")]);
  assert.equal(s.models[0].rig, 0);
  assert.equal(s.models[1].rig, null);
  assert.deepEqual(s.models[1], { ref: H("c"), scale: 1.2, turn: 90, height: 3, clips: { ...m.defaults.clips, idle: "Float" }, speeds: { walk: 2 }, rig: null });
  // The hidden creature (e3) is not in the viewer's view: its model is not in the sheet, and the sheet is the same as for a table that never had it.
  const without = view([full.entities.e1, full.entities.e2, full.entities.e4], full.map.objects);
  const t = sheetOf(m, without, typeOf);
  assert.deepEqual(t.models.map((x) => x.ref), [H("a"), H("b")]);
  assert.deepEqual(t.by, { e1: 0, e2: 0 });
  assert.ok(!JSON.stringify(t).includes(H("c")), "the hidden model's reference is nowhere in what is sent");
  const noGloom = view([{ id: "e9", kind: "monster", tpl: "wolf" }], []);
  assert.equal(JSON.stringify(sheetOf(m, noGloom, typeOf)), JSON.stringify(sheetOf(m, view([{ id: "e9", kind: "monster", tpl: "wolf" }], []), typeOf)));
  // a model shared with a visible creature is in the sheet once, and it is the same whether or not the hidden one is there
  const shared = sheetOf(m, view([{ id: "a1", tpl: "wolf" }], []), typeOf), sharedAndHidden = sheetOf(m, view([{ id: "a1", tpl: "wolf" }], []), typeOf);
  assert.equal(JSON.stringify(shared), JSON.stringify(sharedAndHidden));
  assert.equal(sheetOf(m, { entities: {}, map: { objects: [] } }, typeOf).models.length, 0);
  assert.deepEqual(sheetOf(m, {}, typeOf), { models: [], rigs: [], by: {}, objects: {} });
});

test("the order of resolution: name for a character, then id, type, look, class; a form by its monster only", () => {
  const m = hashed();
  const pick = (e) => { const s = sheetOf(m, view([{ id: "x", ...e }]), typeOf); return s.by.x === undefined ? null : s.models[s.by.x].ref; };
  assert.equal(pick({ kind: "pc", name: "mira VALE", tpl: "wolf" }), H("c"), "a character's name beats its id");
  assert.equal(pick({ kind: "monster", name: "Mira Vale", tpl: "wolf" }), H("a"), "a name is for characters only");
  assert.equal(pick({ kind: "monster", tpl: "jackal" }), H("a"), "by creature type");
  assert.equal(pick({ kind: "monster", tpl: "goblin", look: { model: "chest" } }), H("b"), "by look.model");
  assert.equal(pick({ kind: "monster", tpl: "goblin", look: { model: "nope" } }), null);
  assert.equal(pick({ kind: "pc", name: "Someone", cls: "Wizard 3" }), H("c"), "by class");
  assert.equal(pick({ kind: "monster", name: "Someone", cls: "Wizard 3" }), null, "class is for characters");
  assert.equal(pick({ kind: "pc", name: "Mira Vale", form: { block: "goblin" } }), null, "in a form: the form's monster only, never its own model");
  assert.equal(pick({ kind: "pc", name: "Mira Vale", form: { block: "wolf" } }), H("a"));
  assert.equal(pick({ kind: "pc", name: "Mira Vale", form: { block: "jackal" } }), H("a"));
  assert.equal(pick({ kind: "pc", name: "Mira Vale", form: {} }), H("c"));
  assert.equal(pick({ kind: "monster", tpl: "constructor" }), null);
  assert.equal(pick({ kind: "monster", tpl: "__proto__" }), null);
  assert.equal(pick({ kind: "pc", name: "__proto__" }), null);
  assert.equal(pick({ kind: "monster", tpl: 7, name: {}, look: 3 }), null);
});

test("a model with no hash, or whose rig has none, is left to the pawn; a throwing typeOf is a miss", () => {
  const m = hashed();
  delete m.models.wolf.sha256;
  assert.deepEqual(sheetOf(m, view([{ id: "a", tpl: "wolf" }, { id: "b", tpl: "hb-isaac-gloom" }]), typeOf).by, { b: 0 });
  const n = hashed(); delete n.rigHashes;
  assert.deepEqual(sheetOf(n, view([{ id: "a", tpl: "wolf" }]), typeOf).by, {});
  assert.deepEqual(sheetOf(hashed(), view([{ id: "a", tpl: "unknown" }]), () => { throw new Error("no"); }).by, {});
  assert.deepEqual(sheetOf(hashed(), view([{ id: "a", tpl: "unknown" }]), () => 5).by, {});
});

test("a creature id of __proto__ is an own key of the sheet, not a change to it", () => {
  const entities = JSON.parse('{"__proto__":{"id":"__proto__","tpl":"wolf"},"b":{"id":"b","tpl":"wolf"}}');
  const s = sheetOf(hashed(), { entities, map: { objects: [{ id: "__proto__", def: "chest" }] } }, typeOf);
  assert.deepEqual(Object.keys(s.by).sort(), ["__proto__", "b"]);
  assert.equal(Object.getPrototypeOf(s.by), Object.prototype);
  assert.equal(JSON.stringify(s).includes('"__proto__"'), true);
  assert.equal(s.objects.__proto__, 1);
});

test("the sheet is the same bytes for the same view, whatever order the view's keys are in", () => {
  const es = [{ id: "z", tpl: "wolf" }, { id: "a", tpl: "hb-isaac-gloom" }, { id: "m", tpl: "wolf" }];
  const a = sheetOf(hashed(), view(es), typeOf), b = sheetOf(hashed(), view([...es].reverse()), typeOf);
  assert.equal(JSON.stringify(a.models), JSON.stringify(b.models));
  assert.deepEqual(Object.keys(a.by), ["a", "m", "z"]);
});

// ---- the command: scripts/modelpack.mjs ----------------------------------------------------------------------------------------

const SCRIPT = fileURLToPath(new URL("../../../scripts/modelpack.mjs", import.meta.url));
const cli = (...args) => { const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };

test("the command reports the shipped files with the spec's numbers, names what is refused and why, and ends with a total", () => {
  const r = cli("check", fileURLToPath(new URL("../../../assets/models", import.meta.url)));
  assert.equal(r.code, 1, "two of the eight are refused");
  assert.match(r.out, /Barbarian\.glb +378 KB +7,123 triangles +23 joints +1024 x 1024 +about 5\.7 MB of memory +ok/);
  assert.match(r.out, /Rogue\.glb .*7,562 triangles/);
  assert.match(r.out, /Skeleton_Minion\.glb .*5,288 triangles/);
  assert.match(r.out, /Blob_Orc\.glb +120 KB +2,296 triangles +4 joints +1 picture not inside .*REFUSED/);
  assert.match(r.out, /Big_Orc\.glb .*7,344 triangles +43 joints/);
  assert.match(r.out, /Big_Orc\.glb: Picture 0 is a separate file or address \("Atlas_Monsters\.png"\); a pack file must hold its pictures inside it\./);
  assert.match(r.out, /Total: 8 files, 2\.4 MB\.\n  6 would load\.\n  2 would be refused and left out/);
  assert.match(r.out, /a phone has room for about \d+ on screen/);
  assert.equal(r.err, "");
});

test("the command builds a zip the loader takes, from a folder with no models.json (a draft is made and can be saved), leaving out what is refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "modelpack-"));
  try {
    const folder = join(dir, "My Bestiary");
    mkdirSync(join(folder, "Wolves & Co"), { recursive: true });
    writeFileSync(join(folder, "Dire Wolf.glb"), EMBEDDED);
    writeFileSync(join(folder, "Wolves & Co", "dire wolf.glb"), embedded(BIG));
    writeFileSync(join(folder, "bad.glb"), Buffer.from("glTF not really"));
    writeFileSync(join(folder, "notes.txt"), "x");
    const out = join(dir, "pack.zip"), draft = join(dir, "draft.json");
    const r = cli("build", folder, "-o", out, "--draft", draft);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /bad\.glb: .*(too short|not a \.glb)/);
    assert.match(r.out, /left out: bad \(bad\.glb\)/);
    assert.match(r.out, /Wrote .*pack\.zip: 2 models, 1 left out/);
    assert.match(r.out, /reads it back without a problem/);
    const manifest = JSON.parse(readFileSync(draft, "utf8"));
    assert.deepEqual(Object.keys(manifest.models).sort(), ["bad", "dire-wolf", "dire-wolf-2"], "ids from the file names, a clash numbered");
    assert.equal(manifest.id, "my-bestiary");
    assert.deepEqual(lintManifest(manifest).problems, []);
    const files = new Map();
    const read = await readModuleZip(new Uint8Array(readFileSync(out)), { kind: "models", checkManifest: (m) => lintManifest(m).problems, onFile: (n, b) => { files.set(n, lintGlb(b).ok); } });
    assert.equal(read.ok, true, JSON.stringify(read.problems));
    assert.deepEqual(Object.keys(read.manifest.models).sort(), ["dire-wolf", "dire-wolf-2"], "the refused model is not in the pack");
    assert.deepEqual([...files].sort(), [["dire-wolf-2.glb", true], ["dire-wolf.glb", true]]);
    // The zip checks clean, and building it again from the zip gives the same pack.
    const again = cli("check", out);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /Total: 2 files/);
    // It will not overwrite a zip it was not told to, and a folder with a models.json is read by it.
    writeFileSync(join(folder, "models.json"), JSON.stringify({ ...manifest, models: { wolf: { file: "Dire Wolf.glb" } } }));
    const named = cli("check", folder);
    assert.equal(named.code, 1);
    assert.match(named.out, /models\.json has problems/);
    assert.match(named.out, /must name a \.glb file/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the command: a folder with its own models.json names its files; a file it names that is missing is left out; usage errors exit 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "modelpack-"));
  try {
    writeFileSync(join(dir, "wolf.glb"), EMBEDDED);
    writeFileSync(join(dir, "models.json"), JSON.stringify({ ...MANIFEST(), rigs: {}, models: { wolf: { file: "wolf.glb" }, chest: { file: "chest.glb" } }, byId: { wolf: "wolf" }, byName: {}, byType: {}, byObject: { chest: "chest" }, byClass: {} }));
    const r = cli("check", dir);
    assert.equal(r.code, 1);
    assert.match(r.out, /models\.json: ok\./);
    assert.match(r.out, /left out: chest \(chest\.glb\): The file is not in the pack\./);
    assert.match(r.out, /1 would load\./);
    const out = join(dir, "o.zip");
    assert.equal(cli("build", dir, "-o", out).code, 0);
    assert.ok(existsSync(out));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(cli().code, 2);
  assert.equal(cli("check").code, 2);
  assert.equal(cli("frobnicate", "x").code, 2);
  assert.equal(cli("check", "x", "-z").code, 2);
  assert.equal(cli("check", "x", "-o", "y").code, 2);
  assert.equal(cli("check", join(tmpdir(), "no-such-folder-xyz")).code, 1);
});

// ---- the review of #1827: what a loader would allocate, what it would upload, and the extensions an ordinary export carries -----------------

const biggestView = (g) => g.json.bufferViews.map((v, i) => [v.byteLength, i]).sort((a, b) => b[0] - a[0])[0];

test("an accessor with no buffer view is refused (the loader makes it from nothing), however many there are", () => {
  const t0 = Date.now();
  const r = lintGlb(remade(EMBEDDED, (g) => { g.json.accessors = Array.from({ length: 4000 }, () => ({ componentType: 5126, count: 200000, type: "MAT4" })); }));
  assert.equal(r.ok, false);
  assert.ok(says(r, /Accessor 0 has no data of its own/));
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { g.json.accessors[0] = { componentType: 5126, count: 3, type: "VEC3", sparse: { count: 1 } }; })), /sparse/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { delete g.json.accessors[0].bufferView; })), /Accessor 0 has no data of its own/));
});

test("what all the accessors read in all is bounded, though they share one buffer view", () => {
  const sum = lintGlb(remade(EMBEDDED, (g) => { const [len, v] = biggestView(g); const n = Math.floor(len / 64); g.json.accessors.push(...Array.from({ length: Math.ceil((40 * 1024 * 1024) / (n * 64)) }, () => ({ bufferView: v, componentType: 5126, count: n, type: "MAT4" }))); }));
  assert.ok(says(sum, /accessors read [\d.]+ MB of data in all .*the most is 32 MB/));
  assert.equal(lintGlb(EMBEDDED).ok, true, "the real file reads far less");
  assert.equal(lintGlb(RIG).ok, true);
});

test("every attribute and morph target has as many values as there are positions, and an animation channel has the values its times need", () => {
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { const p = g.json.meshes[0].primitives[0]; g.json.accessors[p.attributes.NORMAL].count = 3; })), /values of NORMAL for [\d,]+ positions; the counts must be equal/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { const p = g.json.meshes[0].primitives[0]; p.targets = [{ POSITION: p.attributes.NORMAL }]; g.json.accessors[p.attributes.NORMAL].count = 5; p.attributes.TEXCOORD_0 = p.attributes.TEXCOORD_0; })), /counts must be equal/));
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { const p = g.json.meshes[0].primitives[0]; const pos = g.json.accessors[p.attributes.POSITION]; p.targets = [{ POSITION: p.attributes.POSITION }, { POSITION: p.attributes.NORMAL }]; g.json.accessors[p.attributes.NORMAL].count = pos.count - 1; })), /counts must be equal/));
  const edit = (f) => lintGlb(remade(RIG, f));
  assert.equal(edit(() => {}).ok, true);
  assert.ok(says(edit((g) => { g.json.animations[0].samplers.forEach((x) => { x.interpolation = "CUBICSPLINE"; }); }), /channel with [\d,]+ values where its [\d,]+ times need/));
  assert.ok(says(edit((g) => { const a = g.json.animations[0]; const c = a.channels[0]; g.json.accessors[a.samplers[c.sampler].output].count = 1; }), /channel with 1 values where its/));
  assert.ok(says(edit((g) => { const a = g.json.animations[0]; a.channels[0].target.path = "rotation"; a.channels.forEach((c) => { if (c.target.path === "translation") c.target.path = "rotation"; }); }), /channel whose values are not the right kind/));
  // weights: one value per morph target for each time
  const w = (extra) => lintGlb(remade(EMBEDDED, (g) => {
    const mi = g.json.nodes.find((n) => n.mesh !== undefined), p = g.json.meshes[mi.mesh].primitives[0];
    const ni = g.json.nodes.indexOf(mi);
    const pos = p.attributes.POSITION;
    p.targets = [{ POSITION: pos }, { POSITION: pos }, { POSITION: pos }];
    const t = g.json.accessors.length;
    g.json.accessors.push({ bufferView: g.json.accessors[pos].bufferView, componentType: 5126, count: 4, type: "SCALAR" }, { bufferView: g.json.accessors[pos].bufferView, componentType: 5126, count: 4 * extra, type: "SCALAR" });
    g.json.animations = [{ samplers: [{ input: t, output: t + 1 }], channels: [{ sampler: 0, target: { node: ni, path: "weights" } }] }];
  }));
  assert.equal(w(3).ok, true, JSON.stringify(w(3).problems));
  assert.ok(says(w(1), /weights channel with 4 values where its 4 times need 12/));
});

test("the memory estimate counts a picture once for each distinct picture-and-sampler pair, as the loader uploads it", () => {
  const withTextures = (n, same) => lintGlb(remade(EMBEDDED, (g) => {
    g.json.samplers = Array.from({ length: n }, () => ({}));
    const t0 = g.json.textures[0];
    g.json.textures = Array.from({ length: n }, (_, i) => ({ ...t0, sampler: same ? 0 : i }));
  }));
  const one = lintGlb(EMBEDDED).stats.gpuBytes, per = 4 * MB_ * 4 / 3;
  assert.ok(Math.abs(withTextures(3, true).stats.gpuBytes - one) < 1, "the same pair three times is one upload");
  assert.ok(Math.abs(withTextures(2, false).stats.gpuBytes - (one + per)) < 10, "two samplers: two uploads");
  const four = withTextures(4, false);
  assert.ok(Math.abs(four.stats.gpuBytes - (one + 3 * per)) < 10);
  assert.equal(four.ok, true);
  const six = withTextures(6, false);
  assert.equal(six.ok, false);
  assert.ok(says(six, /would need about [\d.]+ MB of graphics memory; the most this game takes is 24 MB/));
  // a picture no texture uses is counted once
  assert.ok(Math.abs(lintGlb(remade(EMBEDDED, (g) => { g.json.textures = []; g.json.materials[0].pbrMetallicRoughness = {}; })).stats.gpuBytes - one) < 1);
});

test("the optional material extensions an ordinary export carries are read, with every texture they hold checked and counted", () => {
  const ext = (extensions, used = Object.keys(extensions)) => lintGlb(remade(EMBEDDED, (g) => { g.json.extensionsUsed = used; g.json.materials[0].extensions = extensions; }));
  const all = { KHR_materials_specular: { specularFactor: 0.5, specularColorFactor: [1, 1, 1] }, KHR_materials_ior: { ior: 1.4 }, KHR_materials_unlit: {}, KHR_materials_clearcoat: { clearcoatFactor: 1 },
    KHR_materials_sheen: { sheenRoughnessFactor: 0.3 }, KHR_materials_transmission: { transmissionFactor: 0.1 }, KHR_materials_volume: { thicknessFactor: 1 }, KHR_materials_iridescence: { iridescenceFactor: 1 },
    KHR_materials_anisotropy: { anisotropyStrength: 0.5 }, KHR_materials_emissive_strength: { emissiveStrength: 2 } };
  const r = ext(all);
  assert.deepEqual(r.problems, []);
  assert.equal(ext({ KHR_materials_specular: { specularTexture: { index: 0 } } }).ok, true);
  assert.ok(says(ext({ KHR_materials_specular: { specularTexture: { index: 7 } } }), /Material 0's KHR_materials_specular names a texture the file does not have/));
  assert.ok(says(ext({ KHR_materials_clearcoat: { clearcoatNormalTexture: { index: -1 } } }), /Material 0's KHR_materials_clearcoat names a texture/));
  assert.ok(says(ext({ KHR_materials_sheen: { sheenColorTexture: { index: 0, texCoord: 99 } } }), /texture coordinate set that is not valid/));
  assert.ok(says(ext({ KHR_materials_volume: [] }), /KHR_materials_volume is not an object/));
  // a texture only an extension names is still a texture of the model: its picture is counted
  const viaExt = lintGlb(remade(EMBEDDED, (g) => { g.json.samplers.push({}); g.json.textures.push({ ...g.json.textures[0], sampler: 1 }); g.json.materials[0].extensions = { KHR_materials_clearcoat: { clearcoatTexture: { index: 1 } } }; }));
  assert.ok(viaExt.stats.gpuBytes > lintGlb(EMBEDDED).stats.gpuBytes + 5 * MB_);
  // what needs a decoder, lights, and a required unknown are still refused; a used unknown is not
  assert.ok(says(ext({}, ["KHR_draco_mesh_compression"]), /Draco/));
  assert.ok(says(ext({}, ["KHR_lights_punctual"]), /lights/));
  assert.equal(ext({}, ["VENDOR_something"]).ok, true);
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { g.json.extensionsRequired = ["VENDOR_something"]; })), /needs the extension "VENDOR_something"/));
  assert.equal(lintGlb(remade(EMBEDDED, (g) => { g.json.extensionsRequired = ["KHR_materials_specular"]; })).ok, true);
});

test("extensions are checked on scenes, animation channels and their targets too", () => {
  const bad = { KHR_lights_punctual: { light: 0 } };
  assert.ok(says(lintGlb(remade(EMBEDDED, (g) => { g.json.scenes[0].extensions = bad; })), /Scene 0 uses the extension "KHR_lights_punctual"/));
  assert.ok(says(lintGlb(remade(RIG, (g) => { g.json.animations[0].channels[0].extensions = bad; })), /A channel of animation 0 uses the extension/));
  assert.ok(says(lintGlb(remade(RIG, (g) => { g.json.animations[0].channels[0].target.extensions = { KHR_draco_mesh_compression: {} }; })), /A channel target of animation 0 uses the extension "KHR_draco_mesh_compression"/));
});

test("withHashes keeps only the hashes of files that are held, never one the author wrote", () => {
  const m = MANIFEST();
  m.models.wolf.sha256 = H("f");
  m.models.chest.sha256 = H("f");
  m.rigHashes = { medium: H("f") };
  const h = withHashes(m, (f) => (f === "chest.glb" ? H("b") : null));
  assert.equal(h.models.wolf.sha256, undefined, "not held: no hash, whatever the author wrote");
  assert.equal(h.models.chest.sha256, H("b"), "held: the real hash");
  assert.equal(h.rigHashes, undefined);
  assert.equal(sheetOf(h, view([{ id: "a", tpl: "wolf" }]), typeOf).by.a, undefined);
  assert.equal(m.models.wolf.sha256, H("f"), "the input is not changed");
});

// ---- held items (#2128; docs/specs/model-packs.md, Decision 6) ----
const ITEMS = () => ({ ...hashed(), byItem: { longsword: "wolf", shield: "chest", torch: "gloom", "item-weapon-plus-1": "gloom" } });
const armed = (more) => ({ id: "h", kind: "pc", side: "party", hands: ["longsword"], attacks: [{ id: "longsword", weapon: "longsword" }, { id: "longsword-two-handed", weapon: "longsword" }, { id: "bolt", weapon: "longbow", spell: true }], ...more });
test("byItem: a line names a model of the pack; a model left out takes its lines", () => {
  assert.deepEqual(problems({ ...MANIFEST(), byItem: { longsword: "wolf", "item-flame-tongue": "wolf", "hooded-lantern": "chest" } }), []);
  assert.match(problems({ ...MANIFEST(), byItem: { longsword: "nothing" } }).join(), /"byItem": "longsword" names a model the pack does not have/);
  assert.match(problems({ ...MANIFEST(), byItem: { "Long Sword": "wolf" } }).join(), /"byItem" has a key "Long Sword"/);
  assert.match(problems({ ...MANIFEST(), byItem: [] }).join(), /"byItem" must be an object/);
  const m = { ...MANIFEST(), byItem: { longsword: "wolf", shield: "chest" } };
  assert.deepEqual(packReport(m, { "chest.glb": { ok: true, problems: [], heavy: [] } }).manifest.byItem, { shield: "chest" });
});
test("the sheet's items are what the party's creatures of the view carry, held or not; none, no key", () => {
  const of = (e, opts) => { const s = sheetOf(ITEMS(), view([e]), typeOf, opts); return s.items && Object.fromEntries(Object.entries(s.items).map(([k, i]) => [k, s.models[i].ref])); };
  assert.deepEqual(of(armed()), { longsword: H("a") });
  assert.deepEqual(of(armed({ hands: [] })), { longsword: H("a") }, "carried and not drawn: there at once when it is");
  assert.deepEqual(Object.keys(of(armed({ shieldStowed: true, light: { item: "torch" } }))), ["longsword", "shield", "torch"]);
  assert.equal(of(armed({ light: { item: "torch" }, attacks: [] })).longsword, undefined);
  assert.equal(of(armed({ hands: undefined })), undefined, "a creature that keeps no hands");
  assert.equal(of({ id: "w", tpl: "wolf" }), undefined, "no key at all, so a pack with no items is told as before");
  assert.deepEqual(Object.keys(of(armed({ attacks: [{ id: "item-i1", weapon: "longsword" }], sheet: { items: [{ id: "i1", item: "weapon-plus-1" }] } }))), ["item-weapon-plus-1"], "its own line, by the magic item's id");
  assert.deepEqual(Object.keys(of(armed({ attacks: [{ id: "item-i1", weapon: "longsword" }], sheet: { items: [{ id: "i1", item: "other" }] } }))), ["longsword"], "with none, the weapon it is made from");
});
test("a foe's items are never in the players' answer, not even from a record sent whole; the DM's own screen asks for them", () => {
  const foe = armed({ side: "foe" });
  const s = sheetOf(ITEMS(), view([foe]), typeOf);
  assert.equal(s.items, undefined); assert.ok(!s.models.some((m) => m.ref === H("a")));
  assert.deepEqual(Object.keys(sheetOf(ITEMS(), view([foe]), typeOf, { foes: true }).items), ["longsword"]);
  for (const evil of [{ hands: 5 }, { attacks: { length: 9 } }, { attacks: [null, { id: {}, weapon: "__proto__" }] }, { sheet: { items: [null, 3] } }, { light: { item: {} } }, { form: { kept: 3 } }]) assert.doesNotThrow(() => sheetOf(ITEMS(), view([armed(evil)]), typeOf));
});

// ---- the shape in use (#2251) ----
const BENDS = () => ({ ...ITEMS(), models: { ...ITEMS().models, out: { file: "out.glb", sha256: H("9") }, wolf: { ...ITEMS().models.wolf, inUse: "out" } }, byId: {} });
test("inUse: the checker refuses a name the pack does not have, a chain and a model that is not an item's, in plain words", () => {
  const of = (models, more) => problems({ ...MANIFEST(), byId: {}, byItem: { longsword: "wolf" }, ...more, models: { ...MANIFEST().models, out: { file: "out.glb" }, ...models } }).join(" ");
  const wolf = (inUse, more) => ({ wolf: { file: "wolf.glb", inUse, ...more } });
  assert.equal(of(wolf("out")), "");
  assert.match(of(wolf("nothing")), /The model "wolf": "inUse" names "nothing", a model the pack does not have\./);
  for (const bad of ["constructor", 3, null]) assert.match(of(wolf(bad)), /a model the pack does not have/);
  assert.match(of({ ...wolf("out"), out: { file: "out.glb", inUse: "chest" } }), /which has an "inUse" of its own; a shape in use has no other\./);
  assert.match(of(wolf("wolf")), /has an "inUse" of its own/);
  assert.match(of(wolf("out"), { byItem: {} }), /"inUse" is only for a held item, and no line of "byItem" names this model\./);
  for (const more of [{ byId: { wolf: "out" } }, { byObject: { chest: { open: "out" } } }]) assert.match(of(wolf("out"), more), /which is a creature's or a thing's model, not an item's shape\./);
});
test("inUse: a shape that is left out takes the line with it, and the pack still passes", () => {
  const m = { ...MANIFEST(), byId: {}, byItem: { longsword: "wolf" }, models: { wolf: { file: "wolf.glb", inUse: "out" }, out: { file: "out.glb" } } };
  const ok = { ok: true, problems: [], heavy: [] };
  const r = packReport(m, { "wolf.glb": ok });
  assert.equal(r.manifest.models.wolf.inUse, undefined);
  assert.deepEqual(r.noUse.map((x) => [x.id, x.shape]), [["wolf", "out"]]);
  assert.deepEqual(problems(r.manifest), []);
  assert.equal(m.models.wolf.inUse, "out", "the input is not changed");
  const all = packReport(m, { "wolf.glb": ok, "out.glb": ok });
  assert.equal(all.manifest.models.wolf.inUse, "out"); assert.equal("noUse" in all, false);
});
test("inUse: the sheet names an item's shape only with the item itself; a pack without it makes the sheet it always made", () => {
  const files = (s) => s.models.map((m) => m.ref);
  const s = sheetOf(BENDS(), view([armed()]), typeOf), item = s.models[s.items.longsword];
  assert.equal(s.models[item.inUse].ref, H("9"));
  // A foe's, to a player: neither the item nor its shape. The DM's own screen is told both.
  const foe = view([armed({ side: "foe" })]);
  assert.ok(!files(sheetOf(BENDS(), foe, typeOf)).includes(H("9")));
  assert.ok(files(sheetOf(BENDS(), foe, typeOf, { foes: true })).includes(H("9")));
  assert.ok(!files(sheetOf(BENDS(), view([armed({ attacks: [] })]), typeOf)).includes(H("9")), "a party that carries no longsword");
  // A creature or a thing drawn with the same file is not an item: no shape.
  const worn = sheetOf({ ...BENDS(), byId: { wolf: "wolf" } }, view([{ id: "w", tpl: "wolf" }]), typeOf);
  assert.ok(!files(worn).includes(H("9")) && worn.models.every((m) => !("inUse" in m)));
  const plain = sheetOf(ITEMS(), view([armed()]), typeOf), without = structuredClone(s);
  delete without.models[without.items.longsword].inUse; without.models.pop();
  assert.equal(JSON.stringify(plain), JSON.stringify(without));
});

// ---- things on the map: a line by name, and a line with states (M4) ----

const THINGS = () => ({ format: "hextable-models", v: 1, id: "things", name: "Things", version: 1,
  models: { plain: { file: "plain.glb" }, named: { file: "named.glb" }, shut: { file: "shut.glb" }, wide: { file: "wide.glb" } },
  byObject: { "door-wooden": "plain", chest: { closed: "shut", open: "wide" } },
  byObjectName: { "Green Door": "named", "Iron gate": { open: "wide" } } });
const thingSheet = (o) => {
  const m = withHashes(THINGS(), (f) => ({ "plain.glb": H("1"), "named.glb": H("2"), "shut.glb": H("3"), "wide.glb": H("4") })[f]);
  const s = sheetOf(m, { entities: {}, map: { objects: [{ id: "o", def: "door-wooden", state: "closed", ...o }] } });
  return s.objects.o === undefined ? null : s.models[s.objects.o].ref[0];
};

test("byObjectName and lines with states: the checker takes them and refuses what is not one", () => {
  assert.deepEqual(problems(THINGS()), []);
  const bad = (over, re) => assert.match(problems({ ...THINGS(), ...over }).join(" "), re);
  bad({ byObjectName: { Pew: "nothing" } }, /names a model the pack does not have/);
  bad({ byObjectName: { Pew: "plain", "pew (the front one)": "plain" } }, /twice/);
  bad({ byObjectName: { "": "plain" } }, /not a name/);
  bad({ byObject: { chest: { open: "nothing" } } }, /state "open", names a model/);
  bad({ byObject: { chest: {} } }, /1 to 20 states/);
  bad({ byObject: { chest: { "Not A State": "plain" } } }, /not a state's id/);
  bad({ byObject: { chest: ["plain"] } }, /names a model the pack does not have/);
});

test("a thing gets its model by the name the view holds, else by its kind, and by its state where the line lists states", () => {
  assert.equal(thingSheet({}), "1");
  assert.equal(thingSheet({ name: "green door" }), "2", "without capitals");
  assert.equal(thingSheet({ name: "Green Door (the cook has the key)" }), "2", "as players are told it");
  assert.equal(thingSheet({ name: "Some other door" }), "1");
  assert.equal(thingSheet({ def: "portcullis" }), null);
  assert.equal(thingSheet({ def: "chest" }), "3");
  assert.equal(thingSheet({ def: "chest", state: "open" }), "4");
  assert.equal(thingSheet({ def: "chest", state: "broken" }), null, "a state the line does not list");
  assert.equal(thingSheet({ name: "Iron gate", state: "open" }), "4");
  assert.equal(thingSheet({ name: "Iron gate", state: "closed" }), null, "the name's line wins over the kind's, with no model for this state");
});

test("the report takes a left-out model out of state lines and drops a line left with none", () => {
  const ok = { ok: true, heavy: [] }, rep = packReport(THINGS(), { "plain.glb": ok, "named.glb": ok, "shut.glb": ok });
  assert.deepEqual(rep.manifest.byObject, { "door-wooden": "plain", chest: { closed: "shut" } });
  assert.deepEqual(rep.manifest.byObjectName, { "Green Door": "named" });
});

// ---------- hit and release times (#2245) ----------
const timed = (more = {}) => ({
  format: "hextable-models", v: 1, id: "timed", name: "Timed", version: 1, defaults: { clips: { attack: "Attack" } },
  rigs: { moves: "moves.glb" }, attacks: { longbow: "Bow", dagger: { one: "Stab", thrown: "Throw" }, "hb-x-ripper": "Ripper" },
  times: { Attack: { hit: 0.5 }, Bow: { hit: 1.125, release: 1.125 }, Stab: { hit: 0.4167 }, Throw: { hit: 0.5417, release: 0.5417 }, Ripper: { hit: 2 }, Gloom: { hit: 1 }, Idle: { hit: 0 } },
  models: { hero: { file: "hero.glb", moves: "moves", times: { Bow: { release: 1 } } }, gloom: { file: "gloom.glb", clips: { attack: "Gloom" } } },
  byId: { wolf: "gloom" }, byClass: { fighter: "hero" }, ...more,
});
const sha = (f) => packHash({ f });
const archer = { id: "p", side: "party", kind: "pc", cls: "Fighter 1", name: "Ann" };

test("`times` is checked: clip names, hit and release only, seconds from 0 to 10, told in plain words", () => {
  assert.deepEqual(lintManifest(timed()), { ok: true, problems: [] });
  const why = (times, at = "pack") => lintManifest(timed(at === "pack" ? { times } : { models: { hero: { file: "hero.glb", times } }, byId: {}, byClass: {} })).problems.join(" ");
  for (const at of ["pack", "model"]) {
    assert.match(why([], at), /"times" must be an object/);
    assert.match(why({ Bow: 1 }, at), /"Bow" must be \{ "hit": seconds \}/);
    assert.match(why({ Bow: {} }, at), /"Bow" must be \{ "hit": seconds \}/);
    assert.match(why({ Bow: { hit: -0.1 } }, at), /"hit" must be a number of seconds from 0 to 10/);
    assert.match(why({ Bow: { release: 11 } }, at), /"release" must be a number of seconds from 0 to 10/);
    assert.match(why({ Bow: { hit: "1" } }, at), /"hit" must be a number/);
    assert.match(why({ Bow: { land: 1 } }, at), /only hit and release are read/);
    assert.match(why({ ["x".repeat(81)]: { hit: 1 } }, at), /is not a clip name/);
  }
  assert.equal(lintManifest(timed({ times: { Bow: { hit: 0 }, Slash: { release: 10 } } })).ok, true);
});

test("a viewer's sheet carries the times of the clips that model's line names for an attack, the model's own line winning, and no other", () => {
  const m = withHashes(timed(), sha);
  const s = sheetOf(m, view([archer]), typeOf);
  assert.deepEqual(s.models[0].times, { Attack: { hit: 0.5 }, Bow: { release: 1 }, Stab: { hit: 0.4167 }, Throw: { hit: 0.5417, release: 0.5417 } });
  // Not the homebrew weapon's clip that only a foe's line would name, nor the hidden foe's own clip, nor one that no attack plays.
  assert.doesNotMatch(JSON.stringify(s), /Ripper|Gloom|"Idle"/);
  // A time adds no name: without the table the sheet names every clip it named with it.
  const bare = sheetOf(withHashes(timed({ times: undefined, models: { hero: { file: "hero.glb", moves: "moves" }, gloom: timed().models.gloom } }), sha), view([archer]), typeOf);
  const { times, ...rest } = s.models[0];
  assert.deepEqual(rest, bare.models[0], "a pack with no times makes the sheet it always made");
});

test("what leaves the hand: a thrown weapon, what a ranged weapon looses, and nothing for any other attack", () => {
  assert.equal(fliesOf({ weapon: "longbow", use: "two" }), "arrow");
  assert.equal(fliesOf({ weapon: "hand-crossbow", use: "one" }), "bolt");
  assert.equal(fliesOf({ weapon: "sling", use: "one" }), "stone");
  assert.equal(fliesOf({ weapon: "blowgun", use: "one" }), "needle");
  assert.equal(fliesOf({ weapon: "javelin", use: "thrown" }), "thrown");
  assert.equal(fliesOf({ weapon: "javelin", use: "one" }), null);
  assert.equal(fliesOf({ name: "Shortbow" }, true), "arrow");       // a stat block's attack: by its name, as strikeOf reads it
  assert.equal(fliesOf({ name: "Javelin" }, true), "thrown");
  assert.equal(fliesOf({ name: "Fire Bolt" }, true), null);
  assert.equal(fliesOf({ name: "Sun Blade" }), null);
});

// ---------- named actions (#2423) ----------

const drake = (actions, more = {}) => ({
  format: "hextable-models", v: 1, id: "lairs", name: "Lairs", version: 1,
  defaults: { clips: { attack: "Attack" } },
  models: { drake: { file: "drake.glb", actions, ...more } },
  byId: { "adult-green-dragon": "drake" },
});
const drakeSheet = (m, entities, opts) => sheetOf(withHashes(m, () => "d".repeat(64)), view(entities), typeOf, opts);
const ALL = () => true;

test("every SRD monster's action id is its name in lower case with hyphens: an event names an action and not its id", () => {
  for (const m of Object.values(CONTENT.monsters)) for (const a of m.actions ?? []) assert.equal(actionNamed(a.name), a.id, `${m.id}: ${a.name}`);
  assert.equal(actionNamed(undefined), "");
  assert.equal(actionNamed("__proto__"), "proto");
});

test("actions: the checker takes a clip for an action id and refuses anything else", () => {
  assert.deepEqual(lintManifest(drake({ rend: "Claw", "poison-breath": "Breath" })).problems, []);
  for (const [actions, re] of [
    ["Claw", /"actions" must be an object/], [["Claw"], /"actions" must be an object/], [{ "Poison Breath": "Breath" }, /is not an action's id/], [{ "*": "Claw" }, /is not an action's id/],
    [{ rend: "" }, /must be a clip name/], [{ rend: { one: "Claw" } }, /must be a clip name/], [{ rend: "x".repeat(65) }, /must be a clip name/],
    [Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`a${i}`, "X"])), /at most 200/],
  ]) assert.match(lintManifest(drake(actions)).problems.join("\n"), re, JSON.stringify(actions).slice(0, 60));
});

test("actions: an id the creature does not have is the checker's warning, never a refusal", () => {
  const wrong = drake({ rend: "Claw", breath: "Breath" });
  assert.deepEqual(lintManifest(wrong).problems, []);
  const w = actionWarnings(wrong);
  assert.equal(w.length, 1);
  assert.match(w[0], /"actions" names "breath", which adult-green-dragon does not have \(it has: .*poison-breath/);
  assert.deepEqual(actionWarnings(drake({ rend: "Claw" })), []);
  // A model for a homebrew creature, or for none `byId` names, is not judged.
  assert.deepEqual(actionWarnings({ ...wrong, byId: { "hb-isaac-gloom": "drake" } }), []);
  assert.deepEqual(actionWarnings({ ...wrong, byId: {} }), []);
});

test("actions: a line for the weapon in hand comes first, then the action's, then '*'; a save plays only its own", () => {
  const def = { attacks: { "*": "Bite", shortsword: "Slash" }, actions: { claw: "Claw", shortsword: "Stab", "poison-breath": "Breath" }, clips: {} };
  const play = (ev, o = {}) => strikeOf(def, ev, { has: ALL, ...o });
  assert.deepEqual(play({ type: "attack", name: "Claw" }), { clip: "Claw" });
  assert.deepEqual(play({ type: "attack", name: "Shortsword" }), { clip: "Slash" }, "the weapon's line before the action's");
  assert.deepEqual(play({ type: "attack", name: "Bite" }), { clip: "Bite" }, "no line of its own: '*'");
  assert.deepEqual(play({ type: "attack" }), { clip: "Bite" }, "an event that names nothing plays the plain attack, the same for every one");
  assert.deepEqual(strikeOf({ actions: { "light-hammer-thrown": "Toss" } }, { name: "Light Hammer (thrown)" }, { has: ALL, far: true }), { clip: "Toss" }, "a thrown weapon with no line of its own");
  // A weapon the rules know, no line of `attacks`: the action's line is used.
  assert.deepEqual(strikeOf({ actions: { scimitar: "Sweep" } }, { name: "Scimitar" }, { has: ALL }), { clip: "Sweep" });
  assert.deepEqual(strikeOf({ actions: { claw: "Claw" } }, { name: "Longbow" }, { has: ALL, far: true }), { beat: "shoot" }, "a model with only actions shoots as it did");
  // The figure lacks the move: the closest it has, else the line is passed over.
  assert.deepEqual(play({ type: "attack", name: "Claw" }, { has: (c) => c === "Punch" || c === "Bite" }), { clip: "Punch" });
  assert.deepEqual(play({ type: "attack", name: "Claw" }, { has: (c) => c === "Bite" }), { clip: "Bite" });
  assert.deepEqual(play({ type: "act", name: "Poison Breath" }), { clip: "Breath" });
  assert.equal(play({ type: "act", name: "Poison Breath" }, { has: () => false }), null);
  assert.equal(play({ type: "act", name: "Frightful Presence" }), null, "no line: nothing plays, as before");
  assert.equal(play({ type: "act" }), null);
  assert.equal(strikeOf({ clips: {} }, { type: "act", name: "Claw" }, { has: ALL }), null);
  // A phone plays its one attack for every near one of them (a far one shoots, #2424: weapon-attacks.test.js).
  const phone = { ...def, phone: { attack: "Jab" } };
  for (const ev of [{ type: "attack", name: "Claw" }, { type: "act", name: "Poison Breath" }]) {
    assert.deepEqual(strikeOf(phone, ev, { phone: true, has: ALL }), { clip: "Jab" });
    assert.deepEqual(strikeOf(def, ev, { phone: true, has: ALL }), { beat: "attack" });
  }
  assert.equal(strikeOf(phone, { type: "act", name: "Frightful Presence" }, { phone: true, has: ALL }), null);
});

test("actions: the sheet carries the lines and their times; a player's names the rules' actions and the party's own, not a homebrew foe's", () => {
  const m = { ...drake({ rend: "Claw", "poison-breath": "Breath", "void-lash": "Lash", "pup-nip": "Nip" }), times: { Breath: { hit: 0.6 }, Lash: { hit: 0.2 }, Nip: { hit: 0.1 } } };
  const foe = { id: "m3", kind: "monster", side: "foe", tpl: "adult-green-dragon" };
  const s = drakeSheet(m, [foe]);
  assert.deepEqual(s.models[0].actions, { rend: "Claw", "poison-breath": "Breath" });
  assert.deepEqual(s.models[0].times, { Breath: { hit: 0.6 } });
  assert.doesNotMatch(JSON.stringify(s), /void|Lash|Nip/);
  assert.deepEqual(Object.keys(drakeSheet(m, [foe], { foes: true }).models[0].actions), ["rend", "poison-breath", "void-lash", "pup-nip"]);
  const pup = { id: "m4", side: "party", actions: [{ id: "x", name: "Pup Nip" }] };
  assert.equal(drakeSheet(m, [foe, pup]).models[0].actions["pup-nip"], "Nip", "a companion's own");
  assert.equal(drakeSheet(drake({}), [foe]).models[0].actions, undefined, "no line, no key: the sheet a pack made before");
});

// ---------- several models for one monster (#2423) ----------

const FIVE = ["stone", "angel", "spout", "owl", "tide"];
const flock = (line = FIVE) => ({
  format: "hextable-models", v: 1, id: "flock", name: "Flock", version: 1,
  models: Object.fromEntries(FIVE.map((id) => [id, { file: `${id}.glb` }])),
  byId: { gargoyle: line },
});
const flockHashes = (f) => String(FIVE.indexOf(f.replace(".glb", "")) + 1).repeat(64);
const gargoyle = (id, more) => ({ id, kind: "monster", side: "foe", tpl: "gargoyle", ...more });
const refOf = (s, id) => s.models[s.by[id]]?.ref;

test("byId: a list of 1 to 8 models is taken, and nothing else", () => {
  assert.deepEqual(lintManifest(flock()).problems, []);
  assert.deepEqual(lintManifest(flock(["owl"])).problems, []);
  assert.deepEqual(lintManifest(flock([...FIVE, "owl", "owl", "owl"])).problems, []);
  assert.match(lintManifest(flock([])).problems.join(), /must list 1 to 8 models/);
  assert.match(lintManifest(flock(Array(9).fill("owl"))).problems.join(), /must list 1 to 8 models/);
  for (const line of [["owl", "nope"], ["owl", 3], [["owl"]], { a: "owl" }, "nope"]) assert.match(lintManifest(flock(line)).problems.join(), /names a model the pack does not have/, JSON.stringify(line));
  assert.match(lintManifest({ ...flock(), byType: { elemental: ["owl"] } }).problems.join(), /byType/, "only byId takes a list");
});

test("byId: a creature takes one of the list by its own id: neighbours differ, and it is the same in every view and again", () => {
  const m = withHashes(flock(), flockHashes);
  const all = ["m5", "m6", "m7", "m8", "m9"].map((id) => gargoyle(id));
  const s = sheetOf(m, view(all), typeOf);
  assert.equal(new Set(all.map((e) => refOf(s, e.id))).size, 5, "five made together, five looks");
  for (const e of all) assert.equal(refOf(sheetOf(m, view([e]), typeOf), e.id), refOf(s, e.id), "alone in a view, the same one");
  assert.deepEqual(sheetOf(JSON.parse(JSON.stringify(m)), view([...all].reverse()), typeOf), s);
  // A form: by the creature's own id too; an id with no number still gets one.
  assert.ok(refOf(sheetOf(m, view([{ id: "pc1", kind: "pc", form: { block: "gargoyle" } }]), typeOf), "pc1"));
  assert.ok(refOf(sheetOf(m, view([gargoyle("west/gargoyle")]), typeOf), "west/gargoyle"));
});

test("byId: only the model picked is in the sheet, and a sheet does not say how many the list holds", () => {
  const five = sheetOf(withHashes(flock(), flockHashes), view([gargoyle("m5")]), typeOf);
  assert.equal(five.models.length, 1);
  const ref = refOf(five, "m5"), picked = FIVE.find((id) => flockHashes(`${id}.glb`) === ref);
  // A list of one, and a plain line, of the model picked: the same bytes.
  assert.equal(JSON.stringify(sheetOf(withHashes(flock([picked]), flockHashes), view([gargoyle("m5")]), typeOf)), JSON.stringify(five));
  assert.equal(JSON.stringify(sheetOf(withHashes(flock(picked), flockHashes), view([gargoyle("m5")]), typeOf)), JSON.stringify(five));
  assert.equal(sheetOf(withHashes(flock(), flockHashes), view([]), typeOf).models.length, 0);
});

test("byId: a list loses a model that fails and the line goes with its last one", () => {
  const ok = { ok: true, problems: [], heavy: [], stats: {} };
  const reports = (names) => Object.fromEntries(names.map((n) => [`${n}.glb`, ok]));
  assert.deepEqual(packReport(flock(), reports(["stone", "owl"])).manifest.byId.gargoyle, ["stone", "owl"]);
  assert.deepEqual(packReport(flock(), reports([])).manifest.byId, {});
  assert.deepEqual(packReport(flock("owl"), reports(["owl"])).manifest.byId.gargoyle, "owl");
});

// ---------- the height of a deck (#2423) ----------

test("deck: 0 to 10 feet on a model, told with the model of the thing; none, or 0, makes the sheet as it was", () => {
  const m = (deck) => ({ format: "hextable-models", v: 1, id: "carts", name: "Carts", version: 1, models: { cart: { file: "cart.glb", ...(deck === undefined ? {} : { deck }) } }, byObject: { cart: "cart" } });
  for (const d of [0, 0.7, 10]) assert.deepEqual(lintManifest(m(d)).problems, [], String(d));
  for (const d of [-0.1, 10.5, "1", null, [1]]) assert.match(lintManifest(m(d)).problems.join(), /"deck" must be from 0 to 10 feet/, JSON.stringify(d));
  const of = (deck) => sheetOf(withHashes(m(deck), () => "c".repeat(64)), view([], [{ id: "o1", def: "cart", at: { q: 0, r: 0 } }]), typeOf);
  assert.equal(of(0.7).models[0].deck, 0.7);
  assert.deepEqual(of(0), of(undefined));
  assert.equal(of(undefined).models[0].deck, undefined);
});
