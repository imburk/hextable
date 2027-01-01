// Model packs: the DM's own 3D models for a table (docs/specs/model-packs.md, Decisions 1, 3 and 4; stage M1).
//
// This file is pure and synchronous: no I/O, no clock, no randomness, no Node-only import (it runs in a browser, in the table server
// and in the `scripts/modelpack.mjs` command). It holds
//   MODEL_LIMITS               the one table of numbers every check below reads;
//   lintGlb(bytes, limits)     a GLB file, checked as a hostile author's file: never throws, never loops or allocates by a number the
//                              file states (every count is compared with its limit before it is used), and every offset is checked with
//                              whole-number arithmetic on values already known to be small, so nothing wraps or goes through NaN;
//   lintManifest(manifest)     `models.json`;
//   packReport(manifest, reports)  the manifest as it loads (a model that fails is left out and named);
//   sheetOf(manifest, view, typeOf)  what one viewer may be told of the models (a creature not in the view is not in the sheet);
//   ATTACK_MOVES, moveFor      the closest move a figure that lacks one plays instead (Decision 6, "Weapon attacks");
//   withHashes, packHash       the file hashes in a manifest, and the hash of the pack.
// Every lookup of a name the author chose is an own-property lookup, and a key such as `__proto__` is refused where a file or a
// manifest carries one.
import { CONTENT } from './content/index.js';
import { canonical, sha256 } from './content/packs.js';
import { plainName } from './walls.js';

const KB = 1024, MB = 1024 * 1024;

export const MODEL_LIMITS = Object.freeze({
  // The zip (client/modulezip.js, kind 'models', carries the same four numbers; a test pins them equal).
  zipEntries: 450, zipBytes: 200 * MB, zipUnpackedBytes: 200 * MB, zipNameBytes: 100,
  // One GLB (Decision 3). A refusal over a number is "refused"; "heavy" is reported and loads.
  glbBytes: 4 * MB, jsonBytes: 1 * MB, triangles: 20000, heavyTriangles: 8000, joints: 128, nodes: 600, meshes: 64, materials: 16,
  images: 8, imageSide: 2048, clips: 64, samples: 100000, gpuBytes: 24 * MB, heavyGpuBytes: 8 * MB, nameChars: 64,
  // What the spec leaves to the code: a bound on every list a GLB may hold, so no loop runs on a number the file states.
  textures: 16, samplers: 16, skins: 8, scenes: 4, accessors: 8192, bufferViews: 8192, primitives: 256, attributes: 16, targets: 8,
  channels: 2048, accessorBytes: 32 * MB, nodeDepth: 128, jsonDepth: 24, accessorCount: 200000, vertexBytes: 56,
  // The manifest (Decision 1).
  manifestBytes: 256 * KB, models: 450, idChars: 80, clipNames: 20, tableEntries: 2000, manifestDepth: 8,
  // Weapon attacks: the lines of one `attacks` table (the pack's, or a model's).
  attackLines: 200,
  // The models one line of `byId` may list.
  listModels: 8,
  // A model's `deck`: how high, in feet, a creature that rides on the thing is drawn.
  deckFeet: 10,
  // Hit and release times ("Weapon attacks", point 5): no time in a `times` table is past this many seconds.
  timeSeconds: 10,
});

// ---------- small helpers ----------

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (isObj(o) && hasOwn(o, k) ? o[k] : undefined);
const isInt = (v, lo, hi) => typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;
const isNum = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const num = (n) => Number(n).toLocaleString('en-GB');
const mb = (n) => `${Math.round((n / MB) * 10) / 10} MB`;
const HEX64 = /^[0-9a-f]{64}$/;
const BAD_KEYS = new Set(['__proto__']);
// Text from a hostile file as it may be shown: printable ASCII as it is, anything else a `?`, cut at 40 characters.
const shown = (v) => {
  const s = typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : Array.isArray(v) ? '(a list)' : v === null ? 'null' : `(${typeof v === 'object' ? 'an object' : typeof v})`;
  return `"${s.slice(0, 40).replace(/[^\x20-\x7e]/g, '?')}${s.length > 40 ? '...' : ''}"`;
};
const hasControl = (s) => /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s);
const goodName = (s, max) => typeof s === 'string' && s.length >= 1 && s.length <= max && !hasControl(s);

// ---------- the GLB ----------

const GLB_MAGIC = 0x46546c67, CHUNK_JSON = 0x4e4f534a, CHUNK_BIN = 0x004e4942;
const CSIZE = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]]);
const ACOMP = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT2', 2], ['MAT3', 3], ['MAT4', 4]]);   // matrices: columns
const TOP_KEYS = new Set(['asset', 'extensionsUsed', 'extensionsRequired', 'extensions', 'extras', 'accessors', 'animations', 'buffers', 'bufferViews', 'cameras',
  'images', 'materials', 'meshes', 'nodes', 'samplers', 'scene', 'scenes', 'skins', 'textures']);
// Extensions the loader reads that carry only numbers and texture references: allowed, with each texture reference they hold checked and counted
// like the others. The value is the names of the texture references (a `{ index, texCoord }`) that extension's object may hold.
const MATERIAL_EXT = new Map([
  ['KHR_materials_emissive_strength', []], ['KHR_materials_ior', []], ['KHR_materials_unlit', []], ['KHR_materials_dispersion', []],
  ['KHR_materials_specular', ['specularTexture', 'specularColorTexture']], ['KHR_materials_clearcoat', ['clearcoatTexture', 'clearcoatRoughnessTexture', 'clearcoatNormalTexture']],
  ['KHR_materials_sheen', ['sheenColorTexture', 'sheenRoughnessTexture']], ['KHR_materials_transmission', ['transmissionTexture']], ['KHR_materials_volume', ['thicknessTexture']],
  ['KHR_materials_iridescence', ['iridescenceTexture', 'iridescenceThicknessTexture']], ['KHR_materials_anisotropy', ['anisotropyTexture']], ['KHR_materials_diffuse_roughness', ['diffuseRoughnessTexture']],
]);
const OK_EXT = new Set(['KHR_mesh_quantization', 'KHR_texture_transform', ...MATERIAL_EXT.keys()]);
const EXT_WHY = {
  KHR_draco_mesh_compression: 'is compressed with Draco, which this game cannot unpack; export it without compression',
  EXT_meshopt_compression: 'is compressed with meshopt, which this game cannot unpack; export it without compression',
  KHR_texture_basisu: 'has KTX2/Basis textures, which this game cannot read; use PNG or JPEG pictures',
  EXT_texture_webp: 'uses the WebP extension; put the picture in as an ordinary PNG, JPEG or WebP image',
  KHR_lights_punctual: 'carries lights; a model must not light the table',
  EXT_materials_bump: 'uses a bump extension this game does not take',
  EXT_texture_avif: 'has AVIF pictures, which this game does not take; use PNG or JPEG pictures',
  KHR_meshopt_compression: 'is compressed with meshopt, which this game cannot unpack; export it without compression',
  EXT_mesh_gpu_instancing: 'draws copies of a mesh by instancing, which this game does not take',
  KHR_binary_glTF: 'is in the old binary glTF 1 form; export it as glTF 2',
};
const ATTRIBUTE = /^(POSITION|NORMAL|TANGENT|TEXCOORD_[0-7]|COLOR_[0-7]|JOINTS_[0-7]|WEIGHTS_[0-7])$/;
const PATHS = new Set(['translation', 'rotation', 'scale', 'weights']);
const INTERP = new Set(['LINEAR', 'STEP', 'CUBICSPLINE']);
const FILTER = new Set([9728, 9729, 9984, 9985, 9986, 9987]), WRAP = new Set([33071, 33648, 10497]);
const MAX32 = 0xffffffff;

const emptyStats = () => ({ bytes: 0, triangles: 0, vertices: 0, joints: 0, nodes: 0, meshes: 0, materials: 0, images: 0, textures: [], clips: 0, clipNames: [], samples: 0, imageBytes: 0, gpuBytes: 0, hands: [] });

/**
 * Checks the bytes of one GLB file against `limits` (MODEL_LIMITS by default). Returns
 *   { ok, problems: [sentence...], heavy: [sentence...], stats: { bytes, triangles, vertices, joints, nodes, meshes, materials, images,
 *     textures: [{ type, width, height }], clips, clipNames: [name...], samples, imageBytes, gpuBytes, hands: [node name...] } }.
 * Never throws, for any input. A sentence says what is wrong in words a DM can act on, with no file name (the caller knows it).
 * The decoded size of a picture is read from its header, never decoded; `gpuBytes` is the estimate of Decision 3 (decoded pictures with
 * mipmaps, plus 56 bytes a vertex).
 */
export function lintGlb(bytes, limits = MODEL_LIMITS) {
  const L = { ...MODEL_LIMITS, ...(isObj(limits) ? limits : {}) };
  const out = { ok: false, problems: [], heavy: [], stats: emptyStats() };
  const bad = (m) => { if (out.problems.length < 20 && !out.problems.includes(m)) out.problems.push(m); };
  try { check(bytes, L, out, bad); }
  catch { bad('The file could not be read safely, so it is refused.'); }
  out.ok = out.problems.length === 0;
  return out;
}

function check(bytes, L, out, bad) {
  const st = out.stats;
  const u8 = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
  if (!u8) return bad('No file was given to check.');
  const len = u8.length;
  st.bytes = len;
  if (len > L.glbBytes) return bad(`The file is ${num(len)} bytes; a model may be at most ${num(L.glbBytes)}.`);
  if (len < 20) return bad('The file is too short to be a model.');
  const dv = new DataView(u8.buffer, u8.byteOffset, len);

  // The header and the chunks: a JSON chunk, at most one BIN chunk, each 4-aligned, nothing after.
  if (dv.getUint32(0, true) !== GLB_MAGIC) return bad(u8[0] === 0x7b ? 'This is a glTF text file; export it as a binary .glb.' : 'This is not a .glb model file (it does not begin with "glTF").');
  if (dv.getUint32(4, true) !== 2) return bad(`The file is glTF version ${dv.getUint32(4, true)}; only version 2 is read.`);
  if (dv.getUint32(8, true) !== len) return bad(`The file says it is ${num(dv.getUint32(8, true))} bytes but it holds ${num(len)}; it was cut short or has extra bytes.`);
  let at = 12;
  const chunk = (which) => {      // { type, start, length } of the chunk at `at`, or null (a problem is reported)
    if (len - at < 8) { bad(`There are ${num(len - at)} stray bytes after the last part of the file.`); return null; }
    const length = dv.getUint32(at, true), type = dv.getUint32(at + 4, true);
    if (length % 4 !== 0) { bad(`The ${which} part's length (${num(length)}) is not a multiple of 4.`); return null; }
    if (length > len - at - 8) { bad(`The ${which} part claims ${num(length)} bytes but only ${num(len - at - 8)} are left in the file.`); return null; }
    const c = { type, start: at + 8, length };
    at += 8 + length;
    return c;
  };
  const first = chunk('JSON');
  if (!first) return;
  if (first.type !== CHUNK_JSON) return bad('The first part of the file is not the model description (JSON).');
  if (first.length > L.jsonBytes) return bad(`The model description is ${num(first.length)} bytes; it may be at most ${num(L.jsonBytes)}.`);
  let bin = null;
  if (at < len) {
    const c = chunk('binary');
    if (!c) return;
    if (c.type !== CHUNK_BIN) return bad('The second part of the file is not binary model data; the file has a part this game does not read.');
    bin = u8.subarray(c.start, c.start + c.length);
    if (at < len) return bad(`There are ${num(len - at)} bytes after the binary part (an extra part); the file is refused.`);
  }

  // The JSON text, then one pass over every value of it.
  let json;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(first.start, first.start + first.length))); }
  catch { return bad('The model description is not valid JSON text.'); }
  if (!isObj(json)) return bad('The model description is not a JSON object.');
  const flaw = walk(json, L.jsonDepth);
  if (flaw) return bad(flaw);
  for (const k of Object.keys(json)) if (!TOP_KEYS.has(k)) bad(`The model has a section ${shown(k)} this game does not read.`);
  if (own(json.asset, 'version') !== '2.0') bad('The model does not say it is glTF 2.0.');

  // A list the model keeps: its length is compared with the limit before anything loops over it.
  const list = (key, max, what) => {
    if (!hasOwn(json, key)) return [];
    const a = json[key];
    if (!Array.isArray(a)) { bad(`The model's ${what} are not a list.`); return []; }
    if (a.length > max) { bad(`The model has ${num(a.length)} ${what}; it may have at most ${num(max)}.`); return []; }
    return a.map((x, i) => { if (isObj(x)) return x; bad(`${what[0].toUpperCase()}${what.slice(1)} ${i} is not an object.`); return {}; });
  };
  const sub = (o, key, max, what) => {      // a list inside an object
    if (!hasOwn(o, key)) return [];
    const a = o[key];
    if (!Array.isArray(a) || a.length > max) { bad(Array.isArray(a) ? `${what} has ${num(a.length)} entries; at most ${num(max)} are read.` : `${what} is not a list.`); return null; }
    return a;
  };
  const ref = (v, n) => isInt(v, 0, n - 1);

  // Extensions, cameras and uris: what the loader here cannot run or fetch.
  const extOf = (o, where) => {
    if (!hasOwn(o, 'extensions')) return;
    if (!isObj(o.extensions)) return bad(`${where} has extensions that are not an object.`);
    for (const k of Object.keys(o.extensions)) if (hasOwn(EXT_WHY, k)) bad(`${where} uses the extension ${shown(k)}, which ${EXT_WHY[k]}.`);
  };
  for (const k of ['extensionsUsed', 'extensionsRequired']) {
    const a = hasOwn(json, k) ? json[k] : [];
    if (!Array.isArray(a) || a.length > 64 || a.some((x) => typeof x !== 'string')) { bad(`The model's ${k} is not a short list of names.`); continue; }
    // What needs a decoder or draws something else is refused when named at all; an extension the game does not know is refused only when the file requires it.
    for (const x of a) {
      if (hasOwn(EXT_WHY, x)) bad(`The model ${EXT_WHY[x]}${k === 'extensionsRequired' ? ' (and requires it)' : ''}.`);
      else if (k === 'extensionsRequired' && !OK_EXT.has(x)) bad(`The model needs the extension ${shown(x)}, which this game does not read.`);
    }
  }
  extOf(json, 'The model');
  if (hasOwn(json, 'cameras')) bad('The model carries cameras; a model must not.');

  // Buffers: one, inside the file.
  const buffers = list('buffers', 1, 'buffers');
  let avail = 0;
  if (buffers.length) {
    const b = buffers[0];
    extOf(b, 'The buffer');
    if (hasOwn(b, 'uri')) bad(`The model reads its data from another file or address (${shown(b.uri)}); a pack file must hold everything inside it.`);
    else if (!bin) bad('The model describes a buffer but the file has no binary part.');
    else if (!isInt(b.byteLength, 1, MAX32) || b.byteLength > bin.length || bin.length - b.byteLength > 3) bad(`The buffer's length (${shown(b.byteLength)}) does not match the file's binary part (${num(bin.length)} bytes).`);
    else avail = b.byteLength;
  }
  // Buffer views: inside the buffer, with sizes that fit.
  const views = list('bufferViews', L.bufferViews, 'buffer views').map((v, i) => {
    const w = { ok: false, off: 0, len: 0, stride: 0 };
    extOf(v, `Buffer view ${i}`);
    const off = hasOwn(v, 'byteOffset') ? v.byteOffset : 0;
    if (v.buffer !== 0 || !isInt(off, 0, MAX32) || !isInt(v.byteLength, 1, MAX32)) { bad(`Buffer view ${i} has a buffer, offset or length that is not valid.`); return w; }
    if (!avail) { bad('The model\'s buffer views point into data the file does not have.'); return w; }
    if (off + v.byteLength > avail) { bad(`Buffer view ${i} runs past the end of the model's data (it ends at ${num(off + v.byteLength)}, the data is ${num(avail)} bytes).`); return w; }
    if (hasOwn(v, 'byteStride')) { if (!isInt(v.byteStride, 4, 252) || v.byteStride % 4 !== 0) { bad(`Buffer view ${i} has a stride that is not valid.`); return w; } w.stride = v.byteStride; }
    return Object.assign(w, { ok: true, off, len: v.byteLength });
  });
  // Accessors: count, type, offsets and the whole run inside their view.
  let accBytes = 0;      // what every accessor reads in all (count x element size): many may share one buffer view
  const acc = list('accessors', L.accessors, 'accessors').map((a, i) => {
    const info = { ok: false, count: 0, type: '', ctype: 0 };
    extOf(a, `Accessor ${i}`);
    const cs = CSIZE.get(a.componentType), comps = ACOMP.get(a.type);
    if (!cs || !comps || !isInt(a.count, 1, L.accessorCount)) { bad(`Accessor ${i} has a count, type or component type that is not valid (counts over ${num(L.accessorCount)} are refused).`); return info; }
    if (hasOwn(a, 'sparse')) { bad(`Accessor ${i} is sparse; this game does not read sparse data.`); return info; }
    if (!hasOwn(a, 'bufferView')) { bad(`Accessor ${i} has no data of its own (no buffer view); the loader would make it from nothing, so it is refused.`); return info; }
    if (hasOwn(a, 'normalized') && typeof a.normalized !== 'boolean') { bad(`Accessor ${i} has a "normalized" that is not true or false.`); return info; }
    for (const k of ['min', 'max']) if (hasOwn(a, k) && (!Array.isArray(a[k]) || a[k].length > 16)) { bad(`Accessor ${i} has a "${k}" that is not a short list.`); return info; }
    const mat = a.type.startsWith('MAT');
    const elem = mat ? Math.ceil((comps * cs) / 4) * 4 * comps : comps * cs;      // a matrix column is padded to 4 bytes
    Object.assign(info, { count: a.count, type: a.type, ctype: a.componentType });
    accBytes += a.count * elem;
    const v = ref(a.bufferView, views.length) ? views[a.bufferView] : null;
    const aoff = hasOwn(a, 'byteOffset') ? a.byteOffset : 0;
    if (!v || !v.ok || !isInt(aoff, 0, MAX32)) { if (avail) bad(`Accessor ${i} points at a buffer view or offset that is not valid.`); return info; }
    const step = v.stride || elem;
    if (step < elem) { bad(`Accessor ${i}'s buffer view has a stride smaller than one element.`); return info; }
    const start = v.off + aoff, end = aoff + step * (a.count - 1) + elem;
    if (end > v.len) { bad(`Accessor ${i} reads ${num(end)} bytes of a buffer view that holds ${num(v.len)}; the file's lengths are wrong.`); return info; }
    if (start % cs !== 0) { bad(`Accessor ${i} does not start on a multiple of its component size.`); return info; }
    return Object.assign(info, { ok: true });
  });
  if (accBytes > L.accessorBytes) bad(`The model's accessors read ${mb(accBytes)} of data in all (several may read the same bytes); the most is ${mb(L.accessorBytes)}.`);
  const A = (i) => (ref(i, acc.length) && acc[i].ok ? acc[i] : null);

  // Pictures: inside the file, PNG, JPEG or WebP by their bytes, and no bigger than the limit by their own header.
  const images = list('images', L.images, 'pictures');
  const imageGpu = images.map((im, i) => {
    extOf(im, `Picture ${i}`);
    if (hasOwn(im, 'uri')) { bad(`Picture ${i} is a separate file or address (${shown(im.uri)}); a pack file must hold its pictures inside it.`); return 0; }
    const v = ref(im.bufferView, views.length) ? views[im.bufferView] : null;
    if (!v || !v.ok || v.stride) { if (avail) bad(`Picture ${i} does not point at bytes inside the file.`); return 0; }
    const kind = pictureOf(bin.subarray(v.off, v.off + v.len));
    if (!kind) { bad(`Picture ${i} is not a PNG, JPEG or WebP picture (judged by its bytes).`); return 0; }
    if (hasOwn(im, 'mimeType') && im.mimeType !== kind.type) { bad(`Picture ${i} says it is ${shown(im.mimeType)} but its bytes are ${kind.type}.`); return 0; }
    if (!kind.width || !kind.height) { bad(`Picture ${i}'s size cannot be read from its header, so it is refused.`); return 0; }
    st.textures.push({ type: kind.type, width: kind.width, height: kind.height });
    if (kind.width > L.imageSide || kind.height > L.imageSide) { bad(`Picture ${i} is ${num(kind.width)} x ${num(kind.height)} pixels; the most is ${num(L.imageSide)} x ${num(L.imageSide)}. Shrink it in your 3D program.`); return 0; }
    const decoded = kind.width * kind.height * 4;
    st.imageBytes += decoded;
    return Math.ceil((decoded * 4) / 3);      // with mipmaps
  });
  st.images = images.length;
  // Textures and samplers, and the materials that use them.
  const samplers = list('samplers', L.samplers, 'samplers');
  samplers.forEach((s, i) => {
    extOf(s, `Sampler ${i}`);
    for (const k of ['magFilter', 'minFilter']) if (hasOwn(s, k) && !FILTER.has(s[k])) bad(`Sampler ${i} has a ${k} that is not valid.`);
    for (const k of ['wrapS', 'wrapT']) if (hasOwn(s, k) && !WRAP.has(s[k])) bad(`Sampler ${i} has a ${k} that is not valid.`);
  });
  const textures = list('textures', L.textures, 'textures');
  textures.forEach((t, i) => {
    extOf(t, `Texture ${i}`);
    if (!ref(t.source, images.length)) bad(`Texture ${i} names a picture the file does not have.`);
    if (hasOwn(t, 'sampler') && !ref(t.sampler, samplers.length)) bad(`Texture ${i} names a sampler the file does not have.`);
  });
  const materials = list('materials', L.materials, 'materials');
  st.materials = materials.length;
  const texInfo = (o, k, where) => {
    if (!hasOwn(o, k)) return;
    const t = o[k];
    if (!isObj(t) || !ref(t.index, textures.length)) return bad(`${where} names a texture the file does not have.`);
    if (hasOwn(t, 'texCoord') && !isInt(t.texCoord, 0, 7)) bad(`${where} has a texture coordinate set that is not valid.`);
    extOf(t, where);
  };
  materials.forEach((m, i) => {
    const where = `Material ${i}`;
    extOf(m, where);
    if (hasOwn(m, 'alphaMode') && !['OPAQUE', 'MASK', 'BLEND'].includes(m.alphaMode)) bad(`${where} has an alpha mode that is not valid.`);
    if (hasOwn(m, 'doubleSided') && typeof m.doubleSided !== 'boolean') bad(`${where} has a "doubleSided" that is not true or false.`);
    for (const k of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) texInfo(m, k, where);
    if (isObj(m.extensions)) {
      for (const [name, keys] of MATERIAL_EXT) {
        if (!hasOwn(m.extensions, name)) continue;
        const x = m.extensions[name];
        if (!isObj(x)) { bad(`${where}'s ${name} is not an object.`); continue; }
        for (const k of keys) texInfo(x, k, `${where}'s ${name}`);
      }
    }
    if (hasOwn(m, 'pbrMetallicRoughness')) {
      const p = m.pbrMetallicRoughness;
      if (!isObj(p)) return bad(`${where} has a surface that is not an object.`);
      extOf(p, where);
      for (const k of ['baseColorTexture', 'metallicRoughnessTexture']) texInfo(p, k, where);
    }
  });

  // Meshes: every attribute and index accessor valid; triangles and vertices counted once a mesh, drawn once a node that uses it.
  const meshes = list('meshes', L.meshes, 'meshes');
  st.meshes = meshes.length;
  let primitives = 0;
  const meshTri = meshes.map((m, i) => {
    extOf(m, `Mesh ${i}`);
    if (hasOwn(m, 'name') && !goodName(m.name, L.nameChars)) bad(`Mesh ${i} has a name that is empty, over ${L.nameChars} characters or holds control characters.`);
    const prims = sub(m, 'primitives', L.primitives, `Mesh ${i}`);
    if (!prims) return 0;
    if (hasOwn(m, 'weights') && !Array.isArray(m.weights)) bad(`Mesh ${i} has weights that are not a list.`);
    let tris = 0;
    primitives += prims.length;
    if (primitives > L.primitives) { bad(`The model has more than ${num(L.primitives)} mesh parts.`); return 0; }
    prims.forEach((p) => {
      if (!isObj(p)) return bad(`Mesh ${i} has a part that is not an object.`);
      extOf(p, `A part of mesh ${i}`);
      const attrs = p.attributes;
      if (!isObj(attrs) || !hasOwn(attrs, 'POSITION')) return bad(`A part of mesh ${i} has no positions.`);
      const names = Object.keys(attrs);
      if (names.length > L.attributes) return bad(`A part of mesh ${i} has ${num(names.length)} attributes; at most ${L.attributes} are read.`);
      for (const k of names) if (!ATTRIBUTE.test(k)) bad(`A part of mesh ${i} has an attribute ${shown(k)} this game does not read.`);
      for (const k of names) if (ATTRIBUTE.test(k) && k !== 'POSITION' && A(attrs[k]) && A(attrs.POSITION) && A(attrs[k]).count !== A(attrs.POSITION).count) bad(`A part of mesh ${i} has ${num(A(attrs[k]).count)} values of ${k} for ${num(A(attrs.POSITION).count)} positions; the counts must be equal.`);
      for (const k of names) if (avail && ATTRIBUTE.test(k) && !A(attrs[k])) bad(`A part of mesh ${i} reads ${shown(k)} from data that is missing or outside the file.`);
      const mode = hasOwn(p, 'mode') ? p.mode : 4;
      if (mode !== 4 && mode !== 5 && mode !== 6) bad(`A part of mesh ${i} draws points or lines; only triangles are read.`);
      if (hasOwn(p, 'material') && !ref(p.material, materials.length)) bad(`A part of mesh ${i} names a material the file does not have.`);
      const pos = A(attrs.POSITION);
      let n = pos ? pos.count : 0;
      if (pos) st.vertices += pos.count;
      if (hasOwn(p, 'indices')) {
        const ix = A(p.indices);
        if (!ix || ix.type !== 'SCALAR' || ![5121, 5123, 5125].includes(ix.ctype)) bad(`A part of mesh ${i} has indices that are missing or not whole numbers.`);
        else n = ix.count;
      }
      tris += mode === 4 ? Math.floor(n / 3) : Math.max(0, n - 2);
      const targets = sub(p, 'targets', L.targets, `A part of mesh ${i}: its morph targets`);
      for (const t of targets ?? []) {
        if (!isObj(t)) { bad(`A morph target of mesh ${i} is not an object.`); continue; }
        const ks = Object.keys(t);
        if (ks.length > 3) bad(`A morph target of mesh ${i} has too many attributes.`);
        else for (const k of ks) {
          if (!['POSITION', 'NORMAL', 'TANGENT'].includes(k) || !A(t[k])) bad(`A morph target of mesh ${i} reads data that is missing or outside the file.`);
          else if (pos && A(t[k]).count !== pos.count) bad(`A morph target of mesh ${i} has ${num(A(t[k]).count)} values of ${k} for ${num(pos.count)} positions; the counts must be equal.`);
        }
      }
    });
    return tris;
  });

  // Nodes: references valid, and a tree (one parent each, no loop, not deeper than the limit).
  const nodes = list('nodes', L.nodes, 'nodes');
  st.nodes = nodes.length;
  const skins = list('skins', L.skins, 'skins');
  const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => {
    extOf(n, `Node ${i}`);
    if (hasOwn(n, 'name') && !goodName(n.name, L.nameChars)) bad(`Node ${i} has a name that is empty, over ${L.nameChars} characters or holds control characters.`);
    if (hasOwn(n, 'camera')) bad(`Node ${i} holds a camera; a model must not.`);
    if (hasOwn(n, 'mesh') && !ref(n.mesh, meshes.length)) bad(`Node ${i} names a mesh the file does not have.`);
    if (hasOwn(n, 'skin') && !ref(n.skin, skins.length)) bad(`Node ${i} names a skin the file does not have.`);
    for (const [k, size] of [['matrix', 16], ['translation', 3], ['rotation', 4], ['scale', 3], ['weights', L.targets]]) {
      if (!hasOwn(n, k)) continue;
      const a = n[k];
      if (!Array.isArray(a) || (k === 'weights' ? a.length > size : a.length !== size) || a.some((x) => typeof x !== 'number')) bad(`Node ${i} has a ${k} that is not valid.`);
    }
    const kids = sub(n, 'children', L.nodes, `Node ${i}'s children`);
    for (const c of kids ?? []) {
      if (!ref(c, nodes.length)) bad(`Node ${i} has a child the file does not have.`);
      else if (parent[c] !== -1) bad(`Node ${c} has more than one parent; the model's nodes must form a tree.`);
      else parent[c] = i;
    }
  });
  for (let i = 0; i < nodes.length; i++) {
    let d = 0, p = parent[i];
    while (p !== -1 && d <= L.nodeDepth) { d++; p = parent[p]; }
    if (d > L.nodeDepth) { bad(`The model's nodes are nested more than ${L.nodeDepth} deep, or loop back on themselves.`); break; }
  }
  // The hands of a figure (Decision 6), as the names in the file: the four shapes that have a mesh, and the bones an item is fixed to. Told, never refused.
  for (const n of nodes) if (typeof n.name === 'string' && (/^handslot\.[lr]$/.test(n.name) || (/^hand_(open|closed)\./.test(n.name) && hasOwn(n, 'mesh')))) st.hands.push(n.name);
  // What is drawn: a mesh is drawn once for each node that uses it.
  let triangles = 0;
  for (const n of nodes) if (ref(n.mesh, meshes.length)) triangles += meshTri[n.mesh];
  st.triangles = triangles;

  // Skins and joints.
  skins.forEach((s, i) => {
    extOf(s, `Skin ${i}`);
    const j = sub(s, 'joints', L.joints, `Skin ${i}'s joints`);
    if (!j || !j.length) return bad(`Skin ${i} has no joints or too many (the most is ${L.joints}).`);
    st.joints += j.length;
    if (j.some((x) => !ref(x, nodes.length))) bad(`Skin ${i} names a joint the file does not have.`);
    if (hasOwn(s, 'skeleton') && !ref(s.skeleton, nodes.length)) bad(`Skin ${i} names a skeleton node the file does not have.`);
    if (hasOwn(s, 'inverseBindMatrices')) { const m = A(s.inverseBindMatrices); if (!m || m.type !== 'MAT4' || m.count < j.length) bad(`Skin ${i}'s inverse bind matrices are missing or too few.`); }
  });
  if (st.joints > L.joints) bad(`The model has ${num(st.joints)} joints; it may have at most ${num(L.joints)}.`);

  // Animations (the clips): samplers and channels valid, keyframes counted.
  const anims = list('animations', L.clips, 'animations');
  st.clips = anims.length;
  anims.forEach((a, i) => {
    extOf(a, `Animation ${i}`);
    if (hasOwn(a, 'name') && !goodName(a.name, L.nameChars)) bad(`Animation ${i} has a name that is empty, over ${L.nameChars} characters or holds control characters.`);
    else if (hasOwn(a, 'name')) st.clipNames.push(a.name);
    const sm = sub(a, 'samplers', L.channels, `Animation ${i}'s samplers`), ch = sub(a, 'channels', L.channels, `Animation ${i}'s channels`);
    if (!sm || !ch) return;
    sm.forEach((s) => {
      if (!isObj(s)) return bad(`Animation ${i} has a sampler that is not an object.`);
      const inp = A(s.input), outp = A(s.output);
      if (!inp || !outp || inp.type !== 'SCALAR' || inp.ctype !== 5126) return bad(`Animation ${i} has a sampler whose data is missing, outside the file or not times.`);
      if (hasOwn(s, 'interpolation') && !INTERP.has(s.interpolation)) bad(`Animation ${i} has an interpolation that is not valid.`);
      st.samples += inp.count;
    });
    for (const c of ch) {
      if (!isObj(c) || !ref(c.sampler, sm.length) || !isObj(c.target) || !PATHS.has(c.target.path)) { bad(`Animation ${i} has a channel that is not valid.`); continue; }
      extOf(c, `A channel of animation ${i}`); extOf(c.target, `A channel target of animation ${i}`);
      if (hasOwn(c.target, 'node') && !ref(c.target.node, nodes.length)) { bad(`Animation ${i} animates a node the file does not have.`); continue; }
      // The values a channel needs: its path's kind of value, and as many of them as its times need (three each for CUBICSPLINE, one for each morph target for weights).
      const sp = sm[c.sampler];
      const inp = isObj(sp) ? A(sp.input) : null, outp = isObj(sp) ? A(sp.output) : null;
      if (!inp || !outp) continue;
      const path = c.target.path;
      if (outp.type !== (path === 'rotation' ? 'VEC4' : path === 'weights' ? 'SCALAR' : 'VEC3')) { bad(`Animation ${i} has a ${path} channel whose values are not the right kind (${outp.type}).`); continue; }
      let per = sp.interpolation === 'CUBICSPLINE' ? 3 : 1;
      if (path === 'weights' && hasOwn(c.target, 'node')) {
        const mesh = ref(nodes[c.target.node].mesh, meshes.length) ? meshes[nodes[c.target.node].mesh] : null;
        const t0 = Array.isArray(mesh?.primitives) && isObj(mesh.primitives[0]) && Array.isArray(mesh.primitives[0].targets) ? mesh.primitives[0].targets.length : 0;
        per *= Math.max(1, t0);
      }
      if (outp.count < inp.count * per) bad(`Animation ${i} has a ${path} channel with ${num(outp.count)} values where its ${num(inp.count)} times need ${num(inp.count * per)}.`);
    }
  });
  if (st.samples > L.samples) bad(`The clips hold ${num(st.samples)} animation samples; the most is ${num(L.samples)}.`);

  // Scenes.
  const scenes = list('scenes', L.scenes, 'scenes');
  scenes.forEach((s, i) => { extOf(s, `Scene ${i}`); const a = sub(s, 'nodes', L.nodes, `Scene ${i}'s nodes`); if (a?.some((x) => !ref(x, nodes.length))) bad(`Scene ${i} names a node the file does not have.`); });
  if (hasOwn(json, 'scene') && !ref(json.scene, scenes.length)) bad('The model names a starting scene it does not have.');

  // The limits that are reports, not parse errors.
  // The loader uploads a picture once for each distinct (picture, sampler) pair of the textures that use it, so that is what is counted
  // (a picture no texture uses once).
  const uploaded = new Set(), usedPics = new Set();
  let texBytes = 0;
  for (const t of textures) {
    if (!ref(t.source, images.length)) continue;
    usedPics.add(t.source);
    const im = images[t.source], key = `${hasOwn(im, 'bufferView') ? im.bufferView : `i${t.source}`}:${hasOwn(t, 'sampler') ? t.sampler : 'none'}`;
    if (!uploaded.has(key)) { uploaded.add(key); texBytes += imageGpu[t.source]; }
  }
  images.forEach((_, i) => { if (!usedPics.has(i)) texBytes += imageGpu[i]; });
  st.gpuBytes = texBytes + st.vertices * L.vertexBytes;
  if (st.triangles > L.triangles) bad(`The model draws ${num(st.triangles)} triangles; the most this game takes is ${num(L.triangles)}. Reduce it in your 3D program.`);
  else if (st.triangles > L.heavyTriangles) out.heavy.push(`${num(st.triangles)} triangles is a lot (over ${num(L.heavyTriangles)}); it will draw, but a phone may struggle with many of them.`);
  if (st.gpuBytes > L.gpuBytes) bad(`The model would need about ${mb(st.gpuBytes)} of graphics memory; the most this game takes is ${mb(L.gpuBytes)}. Use smaller pictures.`);
  else if (st.gpuBytes > L.heavyGpuBytes) out.heavy.push(`About ${mb(st.gpuBytes)} of graphics memory is a lot (over ${mb(L.heavyGpuBytes)}); a phone holds only a few models this size.`);
}

// One iterative pass over every value of the parsed JSON: nesting depth, numbers that are finite (JSON text can say 1e999), `__proto__`.
function walk(root, maxDepth) {
  const stack = [[root, 1]];
  while (stack.length) {
    const [v, d] = stack.pop();
    if (typeof v === 'number') { if (!Number.isFinite(v)) return 'The model description holds a number that is not finite.'; continue; }
    if (v === null || typeof v !== 'object') continue;
    if (d > maxDepth) return `The model description is nested more than ${maxDepth} deep.`;
    if (Array.isArray(v)) { for (const x of v) stack.push([x, d + 1]); continue; }
    for (const k of Object.keys(v)) {
      if (BAD_KEYS.has(k)) return 'The model description holds a key "__proto__", which no model has.';
      stack.push([v[k], d + 1]);
    }
  }
  return null;
}

// What a picture is by its bytes, and its size from its own header: { type, width, height } (width 0: not readable) or null.
function pictureOf(b) {
  const n = b.length;
  if (n < 16) return null;
  const be16 = (i) => (b[i] << 8) | b[i + 1], le16 = (i) => b[i] | (b[i + 1] << 8), le24 = (i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const tag = (i, s) => { for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return true; };
  if (b[0] === 0x89 && tag(1, 'PNG') && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a && tag(12, 'IHDR')) {
    if (n < 24) return { type: 'image/png', width: 0, height: 0 };
    return { type: 'image/png', width: ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0, height: ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0 };
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    // Markers in order until a frame header; every step moves forward by at least 2 bytes.
    for (let p = 2; p + 4 <= n;) {
      if (b[p] !== 0xff) break;
      const m = b[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return p + 9 <= n ? { type: 'image/jpeg', width: be16(p + 7), height: be16(p + 5) } : { type: 'image/jpeg', width: 0, height: 0 };
      if (m === 0xda || m === 0xd9) break;
      const seg = be16(p + 2);
      if (seg < 2) break;
      p += 2 + seg;
    }
    return { type: 'image/jpeg', width: 0, height: 0 };
  }
  if (tag(0, 'RIFF') && tag(8, 'WEBP') && n >= 30) {
    if (tag(12, 'VP8 ') && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type: 'image/webp', width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
    if (tag(12, 'VP8L') && b[20] === 0x2f) { const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0; return { type: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }; }
    if (tag(12, 'VP8X')) return { type: 'image/webp', width: le24(24) + 1, height: le24(27) + 1 };
    return { type: 'image/webp', width: 0, height: 0 };
  }
  return null;
}

// ---------- the manifest ----------

export const CLIP_BEATS = Object.freeze(['idle', 'walk', 'run', 'attack', 'cast', 'shoot', 'hit', 'die', 'fall', 'fly', 'dodge', 'stand', 'prone']);
const MANIFEST_KEYS = new Set(['format', 'v', 'id', 'name', 'version', 'defaults', 'rigs', 'models', 'byId', 'byType', 'byName', 'byObject', 'byObjectName', 'byClass', 'byItem', 'rigHashes', 'attacks', 'phoneItem', 'times']);
const MODEL_KEYS = new Set(['file', 'scale', 'turn', 'height', 'clips', 'speeds', 'rig', 'sha256', 'attacks', 'actions', 'moves', 'phone', 'stances', 'times', 'inUse', 'deck']);
const USES = ['one', 'two', 'thrown'];
// The closest move to play when a figure lacks the one asked for, read across until it has one. Every line ends in the figure's own `attack` clip (the caller's: it is not written here).
export const ATTACK_MOVES = Object.freeze({
  Slash: ['Smash', 'OffHand'], Smash: ['Slash'], Stab: ['Thrust', 'Slash'], Thrust: ['Stab', 'Spear', 'Slash'], Flail: ['Smash', 'Slash'], Whip: ['Flail', 'Slash'],
  BigSlash: ['BigSmash', 'Slash'], BigSmash: ['BigSlash', 'Smash'], Spear: ['Thrust', 'Staff'], Sweep: ['BigSlash', 'Staff'], Staff: ['BigSmash', 'Smash'],
  Throw: ['Smash', 'Slash'], ThrowSpear: ['Throw', 'Thrust'], Bow: ['Crossbow', 'HandCrossbow'], Crossbow: ['HandCrossbow', 'Bow'], HandCrossbow: ['Crossbow', 'Throw'],
  Sling: ['Throw', 'Smash'], Blowgun: ['HandCrossbow', 'Throw'], Punch: ['Shove', 'Claw'], Shove: ['ShieldBash', 'Punch'], OffHand: ['Slash'], ShieldBash: ['Shove', 'Punch'], Claw: ['Punch', 'Slash'],
});
// The clip a figure plays for the move `want`: itself when `has(name)` says the figure has it, else the closest one it has by ATTACK_MOVES, else null (its `attack` clip).
export function moveFor(want, has) {
  if (typeof want !== 'string') return null;
  if (has(want)) return want;
  return (hasOwn(ATTACK_MOVES, want) ? ATTACK_MOVES[want] : []).find((m) => has(m)) ?? null;
}
// Stances (Decision 6, "Stances and hands"): a model's `stances` names the clips to stand, walk and run with for what is in its hands (client handslots.js `stanceOf` picks the line).
export const STANCES = Object.freeze(['long', 'longShield', 'one', 'two']);
export const STANCE_BEATS = Object.freeze(['idle', 'walk', 'run']);
function lintStances(o, at, L, bad) {
  if (!isObj(o)) return bad(`${at}: "stances" must be an object.`);
  for (const k of Object.keys(o)) {
    const line = o[k], where = `${at}: "stances" line "${k}"`;
    if (!STANCES.includes(k)) { bad(`${at}: "stances" has a line ${shown(k)}, which is not one of: ${STANCES.join(', ')}.`); continue; }
    if (!isObj(line)) { bad(`${where} must be an object.`); continue; }
    for (const b of Object.keys(line)) {
      if (b === 'except') { const x = line[b]; if (!(Array.isArray(x) && x.length <= L.attackLines && x.every((w) => typeof w === 'string' && KEBAB.test(w) && w.length <= L.idChars))) bad(`${where}: "except" must be a list of at most ${L.attackLines} weapon ids.`); }
      else if (!STANCE_BEATS.includes(b)) bad(`${where} has a key ${shown(b)}; only ${STANCE_BEATS.join(', ')} and except are read.`);
      else if (!goodName(line[b], L.nameChars)) bad(`${where}: "${b}" must be a clip name of up to ${L.nameChars} characters.`);
    }
  }
}
// The lines a viewer is told: the clip names, and of `except` only the weapons `told(id)` allows.
function stancesTold(o, told) {
  const out = {};
  for (const k of STANCES) {
    const line = own(o, k);
    if (!isObj(line)) continue;
    const except = Array.isArray(line.except) ? line.except.filter((w) => typeof w === 'string' && told(w)) : [];
    out[k] = { ...Object.fromEntries(STANCE_BEATS.filter((b) => typeof own(line, b) === 'string').map((b) => [b, line[b]])), ...(except.length ? { except } : {}) };
  }
  return Object.keys(out).length ? out : null;
}
// The move a line of an `attacks` table asks for, for one use of the weapon ('one', 'two' or 'thrown'): a clip name, or { one, two?, thrown? } where a missing one is `one`.
export const attackMove = (line, use) => (typeof line === 'string' ? line : isObj(line) ? own(line, use) ?? own(line, 'one') ?? null : null);

// A stat block's attack names no weapon (a Skeleton's "Shortsword"): the weapon its name is, if it is one of the rules' own, or null. It is read from the name alone, which the viewer
// already has, so it tells nothing more. `far`: the target is more than a space away, so a Melee weapon that has the Thrown property is thrown.
export function weaponNamed(name, far = false) {
  if (typeof name !== 'string') return null;
  const m = /^(.*?)(?: \((two hands|thrown|Bonus Action)\))?$/i.exec(name), bare = m[1].toLowerCase(), said = m[2]?.toLowerCase();
  if (bare === 'unarmed strike') return { weapon: 'unarmed-strike', use: 'one' };
  const id = Object.keys(CONTENT.weapons).find((k) => !k.startsWith('hb-') && CONTENT.weapons[k].name.toLowerCase() === bare);
  if (id === undefined) return null;
  const w = CONTENT.weapons[id], has = (p) => w.properties?.includes(p) === true;
  const thrown = said === 'thrown' || (has('thrown') && (w.kind === 'ranged' || far));
  return { weapon: id, use: thrown ? 'thrown' : said === 'two hands' || has('two-handed') ? 'two' : 'one' };
}

// The id of the action an event names ("Poison Breath" is `poison-breath`), which is a line of a model's `actions`. Players are sent an action's name and never its id, so it is read from
// the name on every screen, the DM's too; every SRD monster's action id is its name written this way (a test holds it).
export function actionNamed(name) {
  return typeof name === 'string' ? name.toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : '';
}

// What an `attack` or `act` event plays on a model of a sheet (Decision 6, "Weapon attacks" and "Named actions"): { clip } (the name of a clip the figure has, by `has`) or { beat } ('attack'
// or 'shoot', the model's own `clips`). `def` is the model's line of the sheet. A model with none of `attacks`, `actions`, `moves` and `phone` plays as it always did: 'shoot' at a far target,
// else 'attack'. The order for an attack: the line of `attacks` for the weapon it names, else the line of `actions` for the action it names, else, for one that names no weapon (a stat
// block's "Slam"), the line '*' of `attacks`, which only a model's own `attacks` may have. A phone reads none of those lines: an attack at a far target is its 'shoot' beat, as on a model with
// none of the keys (what flies is `fliesOf`'s to say), and any other is one attack for all of them: `phone.attack`, else the `attack` clip.
// An `act` event (a breath, a save) plays only where `actions` has its line and the figure has the clip; else null, and nothing plays, as before.
export function strikeOf(def, ev, { phone = false, far = false, has = () => false } = {}) {
  const named = own(own(def, 'actions'), actionNamed(ev?.name));
  const onPhone = () => { const c = own(def.phone, 'attack'); return typeof c === 'string' && has(c) ? { clip: c } : { beat: 'attack' }; };
  if (ev?.type === 'act') {
    if (typeof named !== 'string') return null;
    if (phone) return onPhone();
    const clip = moveFor(named, has);
    return clip ? { clip } : null;
  }
  const plain = { beat: far ? 'shoot' : 'attack' };
  if (!isObj(def) || !(def.attacks || def.actions || def.phone || def.moves)) return plain;
  if (phone) return far ? plain : onPhone();
  const said = typeof ev?.weapon === 'string' ? { weapon: ev.weapon, use: ev.use } : weaponNamed(ev?.name, far);
  const held = said ? own(def.attacks, said.weapon) : undefined;
  if (held === undefined && typeof named === 'string') { const clip = moveFor(named, has); if (clip) return { clip }; }
  const line = said ? held : own(def.attacks, '*');
  if (line === undefined) return plain;
  const clip = moveFor(attackMove(line, said?.use ?? 'one'), has);
  return clip ? { clip } : { beat: 'attack' };
}
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Hit and release times ("Weapon attacks", point 5): `times` is a table by clip name of { hit?, release? }, seconds from the start of the clip at normal speed.
// `hit`: when a blow lands. `release`: when a thing leaves the hand.
export const TIME_KEYS = Object.freeze(['hit', 'release']);
// What leaves the hand for an `attack` event: 'thrown' (the weapon itself), what a ranged weapon looses ('arrow', 'bolt', 'stone', 'needle', 'bullet'), or null.
// It reads only what the viewer's event says (its weapon and use, else its name), as `strikeOf` does.
const LOOSED = Object.freeze({ shortbow: 'arrow', longbow: 'arrow', 'light-crossbow': 'bolt', 'heavy-crossbow': 'bolt', 'hand-crossbow': 'bolt', sling: 'stone', blowgun: 'needle', musket: 'bullet', pistol: 'bullet' });
export function fliesOf(ev, far = false) {
  const said = typeof ev?.weapon === 'string' ? { weapon: ev.weapon, use: ev.use } : weaponNamed(ev?.name, far);
  if (!said) return null;
  return said.use === 'thrown' ? 'thrown' : own(LOOSED, said.weapon) ?? null;
}
// The times of the clips `names` for one model, the model's own lines over the pack's, or null when there are none. Only the names given are read.
function timesTold(pack, model, names) {
  const out = [];
  for (const name of [...new Set(names)].filter((n) => typeof n === 'string').sort()) {
    const line = own(model, name) ?? own(pack, name);
    if (!isObj(line)) continue;
    const told = Object.fromEntries(TIME_KEYS.filter((k) => isNum(own(line, k), 0, MODEL_LIMITS.timeSeconds)).map((k) => [k, line[k]]));
    if (Object.keys(told).length) out.push([name, told]);
  }
  return out.length ? Object.fromEntries(out) : null;
}
const FILE = /^[a-z0-9][a-z0-9._-]{0,95}\.glb$/;
export const MODEL_FORMAT = 'hextable-models';
// How a thing's name is compared with a line of `byObjectName`: as players are told it (without a part in brackets), without capitals.
const nameWord = (name) => plainName({}, name).toLowerCase();

/**
 * Checks a parsed `models.json`. Returns { ok, problems: [sentence...] }. It never throws. It does not look at the zip (a file the manifest
 * names that is not there is `packReport`'s to say), and it checks ids as text, never against content.
 */
export function lintManifest(manifest, limits = MODEL_LIMITS) {
  const L = { ...MODEL_LIMITS, ...(isObj(limits) ? limits : {}) };
  const problems = [];
  const bad = (m) => { if (problems.length < 20) problems.push(m); };
  try { checkManifest(manifest, L, bad); } catch { bad('models.json could not be read safely, so it is refused.'); }
  return { ok: problems.length === 0, problems };
}

function checkManifest(m, L, bad) {
  if (!isObj(m)) return bad('models.json is not a JSON object.');
  const flaw = walk(m, L.manifestDepth);
  if (flaw) return bad(flaw.replace('The model description', 'models.json').replace('which no model has', 'which a pack must not have'));
  for (const k of Object.keys(m)) if (!MANIFEST_KEYS.has(k)) bad(`models.json has a key "${shown(k).slice(1, -1)}" that a model pack does not use.`);
  if (m.format !== MODEL_FORMAT || m.v !== 1) bad(`models.json must say "format": "${MODEL_FORMAT}" and "v": 1.`);
  if (typeof m.id !== 'string' || !KEBAB.test(m.id) || m.id.length > L.idChars) bad(`The pack's "id" must be lower-case letters, digits and single hyphens, at most ${L.idChars} characters.`);
  if (!goodName(m.name, L.idChars)) bad(`The pack's "name" must be text of 1 to ${L.idChars} characters.`);
  if (!isInt(m.version, 1, 2147483647)) bad('The pack\'s "version" must be a whole number from 1.');

  const table = (key, what) => {      // an id table: bounded before it is read
    if (!hasOwn(m, key)) return [];
    if (!isObj(m[key])) { bad(`"${key}" must be an object.`); return []; }
    const ks = Object.keys(m[key]);
    if (ks.length > L.tableEntries) { bad(`"${key}" has ${num(ks.length)} lines; it may have at most ${num(L.tableEntries)}.`); return []; }
    return ks;
  };
  const beats = (o, where, kind) => {      // clips (beat: clip name) or speeds (beat: number)
    if (!isObj(o)) return bad(`${where} must be an object.`);
    const ks = Object.keys(o);
    if (ks.length > L.clipNames) return bad(`${where} has ${num(ks.length)} lines; at most ${L.clipNames} are read.`);
    for (const k of ks) {
      if (!CLIP_BEATS.includes(k)) bad(`${where} names the beat ${shown(k)}, which is not one of: ${CLIP_BEATS.join(', ')}.`);
      else if (kind === 'clips' ? !goodName(o[k], L.nameChars) : !isNum(o[k], 0.1, 4)) bad(`${where}: "${k}" must be ${kind === 'clips' ? `a clip name of up to ${L.nameChars} characters` : 'a speed from 0.1 to 4'}.`);
    }
  };
  if (hasOwn(m, 'defaults')) {
    if (!isObj(m.defaults)) bad('"defaults" must be an object.');
    else {
      for (const k of Object.keys(m.defaults)) if (k !== 'clips' && k !== 'speeds') bad(`"defaults" has a key ${shown(k)}; only clips and speeds are read.`);
      for (const k of ['clips', 'speeds']) if (hasOwn(m.defaults, k)) beats(m.defaults[k], `defaults.${k}`, k);
    }
  }
  const attackTable = (o, where, star = false) => {      // weapon id (a model's own table: or '*') -> a clip name, or { one, two?, thrown? }
    if (!isObj(o)) return bad(`${where} must be an object.`);
    const ks = Object.keys(o);
    if (ks.length > L.attackLines) return bad(`${where} has ${num(ks.length)} lines; at most ${L.attackLines} are read.`);
    for (const k of ks) {
      const v = o[k];
      if (!(star && k === '*') && (!KEBAB.test(k) || k.length > L.idChars)) bad(`${where} has a key ${shown(k)} that is not a weapon's id.`);
      else if (typeof v === 'string' ? !goodName(v, L.nameChars) : !(isObj(v) && hasOwn(v, 'one') && Object.keys(v).every((u) => USES.includes(u) && goodName(v[u], L.nameChars)))) {
        bad(`${where}: "${k}" must be a clip name of up to ${L.nameChars} characters, or { "one", "two", "thrown" } of them with "one" there.`);
      }
    }
  };
  const timeTable = (o, where) => {      // clip name -> { hit?, release? } in seconds
    if (!isObj(o)) return bad(`${where} must be an object.`);
    const ks = Object.keys(o);
    if (ks.length > L.attackLines) return bad(`${where} has ${num(ks.length)} lines; at most ${L.attackLines} are read.`);
    for (const k of ks) {
      const v = o[k];
      if (!goodName(k, L.nameChars)) { bad(`${where} has a key ${shown(k)} that is not a clip name of up to ${L.nameChars} characters.`); continue; }
      if (!isObj(v) || !Object.keys(v).length) { bad(`${where}: "${k}" must be { "hit": seconds }, { "release": seconds } or both.`); continue; }
      for (const t of Object.keys(v)) {
        if (!TIME_KEYS.includes(t)) bad(`${where}: "${k}" has a key ${shown(t)}; only ${TIME_KEYS.join(' and ')} are read.`);
        else if (!isNum(v[t], 0, L.timeSeconds)) bad(`${where}: "${k}": "${t}" must be a number of seconds from 0 to ${L.timeSeconds}.`);
      }
    }
  };
  const actionTable = (o, where) => {      // action id -> a clip name
    if (!isObj(o)) return bad(`${where} must be an object.`);
    const ks = Object.keys(o);
    if (ks.length > L.attackLines) return bad(`${where} has ${num(ks.length)} lines; at most ${L.attackLines} are read.`);
    for (const k of ks) {
      if (!KEBAB.test(k) || k.length > L.idChars) bad(`${where} has a key ${shown(k)} that is not an action's id.`);
      else if (!goodName(o[k], L.nameChars)) bad(`${where}: "${k}" must be a clip name of up to ${L.nameChars} characters.`);
    }
  };
  if (hasOwn(m, 'times')) timeTable(m.times, '"times"');
  if (hasOwn(m, 'attacks')) attackTable(m.attacks, '"attacks"');
  if (hasOwn(m, 'phoneItem') && !(typeof m.phoneItem === 'string' && hasOwn(isObj(m.models) ? m.models : {}, m.phoneItem))) bad(`"phoneItem": ${shown(m.phoneItem)} names a model the pack does not have.`);
  const rigIds = table('rigs');
  for (const r of rigIds) {
    if (!KEBAB.test(r) || r.length > L.idChars) bad(`The rig id ${shown(r)} must be lower-case letters, digits and hyphens.`);
    else if (typeof m.rigs[r] !== 'string' || !FILE.test(m.rigs[r])) bad(`The rig ${r} must name a .glb file (lower-case letters, digits, . _ -).`);
  }
  const modelIds = table('models');
  if (!hasOwn(m, 'models') || modelIds.length === 0) bad('The pack names no models.');
  if (modelIds.length > L.models) bad(`The pack names ${num(modelIds.length)} models; it may name at most ${num(L.models)}.`);
  else for (const id of modelIds) {
    const e = m.models[id], at = `The model ${shown(id)}`;
    if (!KEBAB.test(id) || id.length > L.idChars) { bad(`${at} needs an id of lower-case letters, digits and hyphens, at most ${L.idChars} characters.`); continue; }
    if (!isObj(e)) { bad(`${at} must be an object.`); continue; }
    for (const k of Object.keys(e)) if (!MODEL_KEYS.has(k)) bad(`${at} has a key ${shown(k)} that a model does not use.`);
    if (typeof e.file !== 'string' || !FILE.test(e.file) || e.file.includes('..')) bad(`${at} must name a .glb file (lower-case letters, digits, . _ - and at most 100 characters).`);
    if (hasOwn(e, 'scale') && !isNum(e.scale, 0.5, 1.5)) bad(`${at}: "scale" must be from 0.5 to 1.5.`);
    if (hasOwn(e, 'turn') && !isNum(e.turn, -180, 180)) bad(`${at}: "turn" must be from -180 to 180 degrees.`);
    if (hasOwn(e, 'height') && !isNum(e.height, 0, 30)) bad(`${at}: "height" must be from 0 to 30 feet.`);
    if (hasOwn(e, 'deck') && !isNum(e.deck, 0, L.deckFeet)) bad(`${at}: "deck" must be from 0 to ${L.deckFeet} feet.`);
    if (hasOwn(e, 'clips')) beats(e.clips, `${at}: clips`, 'clips');
    if (hasOwn(e, 'speeds')) beats(e.speeds, `${at}: speeds`, 'speeds');
    if (hasOwn(e, 'rig') && !(typeof e.rig === 'string' && hasOwn(m.rigs ?? {}, e.rig))) bad(`${at} names a rig ${shown(e.rig)} that the pack's rigs do not list.`);
    if (hasOwn(e, 'moves') && !(typeof e.moves === 'string' && hasOwn(m.rigs ?? {}, e.moves))) bad(`${at}: "moves" names ${shown(e.moves)}, which the pack's rigs do not list.`);
    if (hasOwn(e, 'attacks')) attackTable(e.attacks, `${at}: "attacks"`, true);
    if (hasOwn(e, 'actions')) actionTable(e.actions, `${at}: "actions"`);
    if (hasOwn(e, 'times')) timeTable(e.times, `${at}: "times"`);
    if (hasOwn(e, 'stances')) lintStances(e.stances, at, L, bad);
    if (hasOwn(e, 'phone') && !(isObj(e.phone) && Object.keys(e.phone).every((k) => k === 'attack') && goodName(e.phone.attack, L.nameChars))) bad(`${at}: "phone" must be { "attack": "a clip name" }.`);
    if (hasOwn(e, 'sha256') && !(typeof e.sha256 === 'string' && HEX64.test(e.sha256))) bad(`${at}: "sha256" is not 64 hex letters.`);
  }
  if (hasOwn(m, 'rigHashes')) {
    if (!isObj(m.rigHashes)) bad('"rigHashes" must be an object.');
    else for (const k of Object.keys(m.rigHashes)) if (!hasOwn(m.rigs ?? {}, k) || !HEX64.test(String(m.rigHashes[k]))) bad(`"rigHashes" has a line ${shown(k)} that is not a rig with a SHA-256.`);
  }
  // The tables that say which model a creature or object gets.
  const by = (key, keyOk, keyWhy, fold) => {
    const seen = new Set();
    for (const k of table(key)) {
      if (!keyOk(k)) bad(`"${key}" has a key ${shown(k)} that is not ${keyWhy}.`);
      else if (fold && seen.has(k.toLowerCase())) bad(`"${key}" names ${shown(k)} twice (names are compared without capitals).`);
      seen.add(k.toLowerCase());
      if (typeof m[key][k] !== 'string' || !hasOwn(isObj(m.models) ? m.models : {}, m[key][k])) bad(`"${key}": ${shown(k)} names a model the pack does not have.`);
    }
  };
  const id = (k) => KEBAB.test(k) && k.length <= L.idChars;
  // A line of `byId` may list several models: each creature takes one by its own id (`sheetOf`).
  for (const k of table('byId')) {
    if (!id(k)) { bad(`"byId" has a key ${shown(k)} that is not an id.`); continue; }
    const line = m.byId[k];
    if (Array.isArray(line) && (line.length < 1 || line.length > L.listModels)) { bad(`"byId": ${shown(k)} must list 1 to ${L.listModels} models.`); continue; }
    for (const to of Array.isArray(line) ? line : [line]) if (typeof to !== 'string' || !hasOwn(isObj(m.models) ? m.models : {}, to)) bad(`"byId": ${shown(k)} names a model the pack does not have.`);
  }
  // A line for a thing on the map names one model, or one for each state of the thing: { "closed": "...", "open": "..." }. `byObjectName` is tried first, by the thing's name.
  const things = (key, keyOk, keyWhy, fold) => {
    const seen = new Set(), models = isObj(m.models) ? m.models : {};
    const names = (to) => typeof to === 'string' && hasOwn(models, to);
    for (const k of table(key)) {
      if (!keyOk(k)) bad(`"${key}" has a key ${shown(k)} that is not ${keyWhy}.`);
      else if (fold) { const word = fold(k); if (seen.has(word)) bad(`"${key}" names ${shown(k)} twice (names are compared without capitals and without a part in brackets).`); seen.add(word); }
      const line = m[key][k];
      if (!isObj(line)) { if (!names(line)) bad(`"${key}": ${shown(k)} names a model the pack does not have.`); continue; }
      const states = Object.keys(line);
      if (states.length < 1 || states.length > L.clipNames) { bad(`"${key}": ${shown(k)} must name a model for 1 to ${L.clipNames} states.`); continue; }
      for (const st of states) {
        if (!KEBAB.test(st) || st.length > L.idChars) bad(`"${key}": ${shown(k)} has a state ${shown(st)} that is not a state's id.`);
        else if (!names(line[st])) bad(`"${key}": ${shown(k)}, state ${shown(st)}, names a model the pack does not have.`);
      }
    }
  };
  things('byObject', id, 'an id');
  things('byObjectName', (k) => goodName(k, L.idChars) && !BAD_KEYS.has(k), 'a name of 1 to 80 characters', nameWord);
  by('byItem', id, 'an id');
  checkInUse(m, modelIds.length > L.models ? [] : modelIds, bad);
  by('byType', (k) => goodName(k, 40) && !BAD_KEYS.has(k), 'a short creature type');
  by('byClass', (k) => /^[a-z]{1,40}$/.test(k), 'a class word in lower case');
  by('byName', (k) => goodName(k, L.idChars) && !BAD_KEYS.has(k), 'a name of 1 to 80 characters', true);
}

// The shape that is in the hand while an attack with an item plays ("The shape in use", #2251): `inUse` on the item's own entry names another model of the pack. The entry is one a
// `byItem` line names, the shape is no creature's or thing's model, and a shape has no `inUse` of its own.
function checkInUse(m, ids, bad) {
  const values = (t) => (isObj(m[t]) ? Object.values(m[t]).flat() : []);
  const items = new Set(values('byItem'));
  const others = new Set(['byId', 'byType', 'byName', 'byClass', 'byObject', 'byObjectName'].flatMap((t) => values(t).flatMap((v) => (isObj(v) ? Object.values(v) : [v]))));
  for (const id of ids) {
    const e = m.models[id];
    if (!isObj(e) || !hasOwn(e, 'inUse')) continue;
    const use = e.inUse, at = `The model ${shown(id)}: "inUse"`;
    if (typeof use !== 'string' || !hasOwn(m.models, use)) { bad(`${at} names ${shown(use)}, a model the pack does not have.`); continue; }
    if (!items.has(id)) bad(`${at} is only for a held item, and no line of "byItem" names this model.`);
    const shape = m.models[use];
    if (!isObj(shape)) continue;      // said above, as a model
    if (hasOwn(shape, 'inUse')) bad(`${at} names ${shown(use)}, which has an "inUse" of its own; a shape in use has no other.`);
    else if (others.has(use) || hasOwn(shape, 'rig') || hasOwn(shape, 'moves')) bad(`${at} names ${shown(use)}, which is a creature's or a thing's model, not an item's shape.`);
  }
}

/**
 * The pack as it loads. `reports` maps a file name to its `lintGlb` result (`undefined`/`null` for a file the zip does not hold). Returns
 * { manifest: a copy with each model that fails left out (and the lines of the tables that named it), kept: [id], leftOut: [{ id, file, why: [sentence] }],
 * heavy: [{ id, file, why: [sentence] }], unnamed: [file names no model or rig names] } where `files` is the list of every .glb the zip holds.
 * A model whose shared rig fails is left out with it; one whose `moves` rig fails loads without it and is named in `noMoves` (the key is there only when there is one), as is one whose `inUse`
 * shape is left out, in `noUse`.
 * The manifest must have passed `lintManifest`.
 */
export function packReport(manifest, reports, files = []) {
  const get = (f) => (reports instanceof Map ? reports.get(f) : isObj(reports) && hasOwn(reports, f) ? reports[f] : undefined);
  const why = (f) => { const r = get(f); return !r ? ['The file is not in the pack.'] : r.ok ? [] : r.problems; };
  const rigWhy = new Map(Object.keys(manifest.rigs ?? {}).map((r) => [r, why(manifest.rigs[r])]));
  const kept = [], leftOut = [], heavy = [], noMoves = [], used = new Set();
  for (const r of Object.keys(manifest.rigs ?? {})) used.add(manifest.rigs[r]);
  const models = {};
  for (const id of Object.keys(manifest.models ?? {})) {
    const e = manifest.models[id];
    used.add(e.file);
    const problems = [...why(e.file), ...(hasOwn(e, 'rig') && rigWhy.get(e.rig)?.length ? [`Its shared rig ${e.rig} was refused: ${rigWhy.get(e.rig)[0]}`] : [])];
    if (problems.length) { leftOut.push({ id, file: e.file, why: problems }); continue; }
    kept.push(id);
    const copy = { ...e };
    if (hasOwn(copy, 'moves') && rigWhy.get(copy.moves)?.length) { noMoves.push({ id, file: manifest.rigs[copy.moves], why: rigWhy.get(copy.moves) }); delete copy.moves; }
    Object.defineProperty(models, id, { value: copy, enumerable: true, configurable: true, writable: true });
    const h = get(e.file)?.heavy ?? [];
    if (h.length) heavy.push({ id, file: e.file, why: h });
  }
  const noUse = [];
  for (const id of kept) {
    const e = models[id];
    if (!hasOwn(e, 'inUse') || hasOwn(models, e.inUse)) continue;
    noUse.push({ id, shape: e.inUse, why: leftOut.find((x) => x.id === e.inUse)?.why ?? ['The pack does not have it.'] });
    delete e.inUse;
  }
  const out = { ...manifest, models };
  const rigs = Object.fromEntries(Object.entries(manifest.rigs ?? {}).filter(([r]) => !rigWhy.get(r).length));
  if (hasOwn(manifest, 'rigs')) out.rigs = rigs;
  if (hasOwn(manifest, 'byId')) {      // a list loses the models left out, and the line goes when it has none left
    out.byId = Object.fromEntries(Object.entries(manifest.byId).flatMap(([k, line]) => {
      const held = (Array.isArray(line) ? line : [line]).filter((to) => hasOwn(models, to));
      return held.length ? [[k, Array.isArray(line) ? held : line]] : [];
    }));
  }
  for (const t of ['byType', 'byName', 'byClass', 'byItem']) {
    if (hasOwn(manifest, t)) out[t] = Object.fromEntries(Object.entries(manifest[t]).filter(([, to]) => hasOwn(models, to)));
  }
  for (const t of ['byObject', 'byObjectName']) {      // a line with states loses the ones whose model was left out, and goes when it has none left
    if (!hasOwn(manifest, t)) continue;
    out[t] = Object.fromEntries(Object.entries(manifest[t]).flatMap(([k, line]) => {
      if (!isObj(line)) return hasOwn(models, line) ? [[k, line]] : [];
      const states = Object.entries(line).filter(([, to]) => hasOwn(models, to));
      return states.length ? [[k, Object.fromEntries(states)]] : [];
    }));
  }
  if (hasOwn(out, 'phoneItem') && !hasOwn(models, out.phoneItem)) delete out.phoneItem;
  return { manifest: out, kept, leftOut, heavy, unnamed: files.filter((f) => !used.has(f)), ...(noMoves.length ? { noMoves } : {}), ...(noUse.length ? { noUse } : {}) };
}

// The checker's warnings about `actions`: an id that none of the creatures a model stands for has (a misspelt one: "breath" for "fire-breath"). It never refuses. A model is judged only when
// every creature `byId` gives it is a monster of the rules; one that `byId` gives a homebrew creature, or none, is not judged. The manifest must have passed `lintManifest`.
export function actionWarnings(manifest) {
  const out = [];
  for (const [model, e] of Object.entries(manifest.models ?? {})) {
    if (!isObj(e.actions)) continue;
    const creatures = Object.entries(manifest.byId ?? {}).filter(([, to]) => (Array.isArray(to) ? to : [to]).includes(model)).map(([k]) => k);
    if (!creatures.length || !creatures.every((k) => hasOwn(CONTENT.monsters, k))) continue;
    const have = new Set(creatures.flatMap((k) => (CONTENT.monsters[k].actions ?? []).map((a) => a.id)));
    for (const k of Object.keys(e.actions)) if (!have.has(k)) out.push(`The model ${shown(model)}: "actions" names ${shown(k)}, which ${creatures.join(', ')} ${creatures.length === 1 ? 'does' : 'do'} not have (it has: ${[...have].join(', ')}).`);
  }
  return out;
}

// ---------- hashes ----------

/**
 * The manifest the DM's browser sends the server: each model gets its file's SHA-256 (`sha256`), and each rig's goes in `rigHashes`.
 * `hashOf(fileName)` gives the 64-letter hash of the file's bytes, or null for a file that is not held (that model or rig gets none).
 */
export function withHashes(manifest, hashOf) {
  const out = { ...manifest };
  const models = {};
  for (const id of Object.keys(manifest.models ?? {})) {
    const h = hashOf(manifest.models[id].file);
    const { sha256: _written, ...rest } = manifest.models[id];      // a hash the author wrote is never kept: only one of a file that is held
    Object.defineProperty(models, id, { value: { ...rest, ...(h ? { sha256: h } : {}) }, enumerable: true, configurable: true, writable: true });
  }
  out.models = models;
  delete out.rigHashes;
  const rigHashes = isObj(manifest.rigs) ? Object.fromEntries(Object.entries(manifest.rigs).map(([r, f]) => [r, hashOf(f)]).filter(([, h]) => h)) : {};
  if (Object.keys(rigHashes).length) out.rigHashes = rigHashes;
  return out;
}

/** The pack's hash: SHA-256 of the canonical manifest with its file hashes in it (64 lower-case hex letters), or null if it is not plain data. */
export function packHash(hashed) {
  try { return sha256(canonical(hashed)); } catch { return null; }
}

// ---------- what a viewer is told (Decision 4) ----------

export const PHONE_ITEM = '*';
const NOT_WEAPON = new Set(['shield', 'torch', 'lamp', 'hooded-lantern']);
/**
 * The sheet of models for one viewer: `{ models: [{ ref, scale, turn, height, clips, speeds, rig }], rigs: [ref], by: { entityId: index },
 * objects: { objectId: index } }`, worked out from that viewer's own view and nothing else. `ref` is the file's SHA-256 (the manifest must carry the
 * hashes: `withHashes`); `rig` is an index into `rigs` or null; `by` and `objects` index `models`. A creature or object that is not in `view`
 * (hidden, out of sight, scrubbed) is not in the sheet, so a model only its hidden creature has is not in it either. A model with no hash, or
 * whose shared rig has none, is left out (the creature stays a pawn). A thing on the map is resolved by its name as this view holds it (`byObjectName`), else by its
 * kind (`byObject`), and by its state where the line lists states; a state the line does not list gets no model. The order of resolution is Decision 5's:
 * a character by name, then the id (`tpl`), the creature type of the id (`typeOf(tpl)`), `look.model`, then the class; a creature in a form by its form's monster only.
 * `items: { line: index }` (only when there is one) is what the party's creatures of this view carry and `byItem` has a file for (Decision 6): all they carry, so a weapon
 * drawn is there at once, and never a file only a foe's weapon needs, not even when this view should hold a foe's record whole. `foes` is for the DM's own screen: every
 * creature's. Left out, it is the players' answer.
 * Weapon attacks (each key only when the pack says so, so a pack without them makes the sheet it always made): a model's `attacks` is the pack's table with the model's own lines over
 * it; `moves` is the index in `rigs` of its second file of clips (a phone never asks for it); `phone: { attack }` is the clip a phone plays for a near attack. A player's `attacks` has only the lines of
 * the rules' own weapons, `unarmed-strike` and what the party carries, so a line for a homebrew weapon nobody in the party holds is not told. `phoneItem` is `items['*']` (the one model
 * a phone puts in a hand for any weapon), there when a creature whose hands are told carries a weapon. A model's `stances` goes as it is written, its `except` cut to the weapons above.
 * An item's line has `inUse`, the index of the shape that is in the hand while an attack with it plays, only when the pack names one: an in-use shape is in no sheet without its item.
 * A model's `actions` (action id: clip) is there when the pack says one the viewer is told (`actionTold`, below), and a line of `byId` that lists models gives each creature one of them.
 * A model's `deck` (feet) goes as it is written, when over 0: the screen draws that much higher whoever stands on the vehicle drawn with the model.
 * A model's `times` (the pack's table with the model's own lines over it) has only the clips its line of the sheet names for an attack (`clips.attack`, `clips.shoot`, `phone.attack`
 * and the moves of its `attacks` and `actions`), and is there only when the pack says a time for one.
 * Deterministic: the same manifest and view give the same bytes (creatures are taken in id order).
 */
export function sheetOf(manifest, view, typeOf = () => null, { foes = false } = {}) {
  const sheet = { models: [], rigs: [], by: {}, objects: {} };
  if (!isObj(manifest) || !isObj(view) || !isObj(manifest.models)) return sheet;
  const type = (id) => { try { const t = typeOf(id); return typeof t === 'string' ? t : null; } catch { return null; } };
  const table = (k) => (isObj(manifest[k]) ? manifest[k] : {});
  const lookup = (k, key) => { const t = table(k); return typeof key === 'string' && hasOwn(t, key) && typeof t[key] === 'string' && hasOwn(manifest.models, t[key]) ? t[key] : null; };
  const names = new Map();
  for (const [k, to] of Object.entries(table('byName'))) { const low = k.toLowerCase(); if (!names.has(low) && typeof to === 'string') names.set(low, to); }
  const dClips = own(manifest.defaults, 'clips'), dSpeeds = own(manifest.defaults, 'speeds');
  const slot = new Map(), rigSlot = new Map();
  const pairs = (a, b) => ({ ...(isObj(a) ? a : {}), ...(isObj(b) ? b : {}) });
  const entities = isObj(view.entities) ? view.entities : {};
  const held = [];      // for each thing a creature whose hands are told carries: the `byItem` lines that may draw it
  for (const id of Object.keys(entities).sort()) {
    const e = entities[id];
    if (isObj(e) && (foes === true || e.side === 'party')) held.push(...carriedLines(e));
  }
  const carried = new Set(held.map((lines) => lines.at(-1)));
  const told = (k) => foes === true || k === '*' || k === 'unarmed-strike' || carried.has(k) || (!k.startsWith('hb-') && hasOwn(CONTENT.weapons, k));
  const slotOfRig = (name) => {      // the rig's index in the sheet, or null when the pack cannot give it
    const h = own(manifest.rigHashes, name);
    if (typeof h !== 'string' || !HEX64.test(h)) return null;
    if (!rigSlot.has(name)) { rigSlot.set(name, sheet.rigs.length); sheet.rigs.push(h); }
    return rigSlot.get(name);
  };
  // The lines of `actions` this viewer is told: the DM all of them; a player the SRD monsters' actions and those of the party's creatures, so a line for a homebrew foe's own action
  // does not name it before it is used. A breath or a claw is then in the sheet before it is played, as a weapon's line is; its name is the rules', not the creature's.
  let known = null;
  const actionTold = (k) => {
    if (foes === true) return true;
    known ??= new Set([...Object.entries(CONTENT.monsters).filter(([id]) => !id.startsWith('hb-')).flatMap(([, x]) => (x.actions ?? []).map((a) => a.id)),
      ...Object.values(entities).filter((x) => isObj(x) && x.side === 'party' && Array.isArray(x.actions)).flatMap((x) => x.actions.map((a) => actionNamed(a?.name)))]);
    return known.has(k);
  };
  const actionsOf = (e) => (isObj(e.actions) ? Object.fromEntries(Object.entries(e.actions).filter(([k, c]) => typeof c === 'string' && actionTold(k))) : {});
  const movesOf = (e) => {      // the lines of `attacks` this viewer is told for one model
    const all = pairs(own(manifest, 'attacks'), own(e, 'attacks'));
    return Object.fromEntries(Object.keys(all).filter(told).map((k) => [k, typeof all[k] === 'string' ? all[k] : Object.fromEntries(USES.filter((u) => hasOwn(all[k], u)).map((u) => [u, all[k][u]]))]));
  };
  const place = (id) => {      // the model's index in the sheet, or null when the pack cannot give it
    if (slot.has(id)) return slot.get(id);
    const e = manifest.models[id];
    let at = null;
    if (isObj(e) && typeof e.sha256 === 'string' && HEX64.test(e.sha256)) {
      const rig = hasOwn(e, 'rig') ? slotOfRig(e.rig) : null;
      if (!hasOwn(e, 'rig') || rig !== null) {
        at = sheet.models.length;
        const attacks = movesOf(e), actions = actionsOf(e), moves = hasOwn(e, 'moves') ? slotOfRig(e.moves) : null, phone = own(e.phone, 'attack'), stances = stancesTold(own(e, 'stances'), told);
        const clips = pairs(dClips, e.clips);
        // Only the clips this line already names for an attack: a time is never told under a name the sheet did not have.
        const times = timesTold(own(manifest, 'times'), own(e, 'times'), [clips.attack, clips.shoot, phone, ...Object.values(attacks).flatMap((l) => (typeof l === 'string' ? [l] : Object.values(l))), ...Object.values(actions)]);
        sheet.models.push({ ref: e.sha256, scale: isNum(e.scale, 0.5, 1.5) ? e.scale : 1, turn: isNum(e.turn, -180, 180) ? e.turn : 0, height: isNum(e.height, 0, 30) ? e.height : 0,
          clips, speeds: pairs(dSpeeds, e.speeds), rig,
          ...(isNum(e.deck, 0, MODEL_LIMITS.deckFeet) && e.deck > 0 ? { deck: e.deck } : {}), ...(Object.keys(attacks).length ? { attacks } : {}), ...(Object.keys(actions).length ? { actions } : {}), ...(moves !== null ? { moves } : {}), ...(typeof phone === 'string' ? { phone: { attack: phone } } : {}), ...(stances ? { stances } : {}), ...(times ? { times } : {}) });
      }
    }
    slot.set(id, at);
    return at;
  };
  // A creature's line of `byId`: the one model, or the one of the list its own id picks. Creatures are numbered as they are made ("m5", "m6"), so the number takes neighbours through the
  // list in turn; an id with no number is summed. The same on every screen and after a reload, and nothing is kept. Only the model picked goes in the sheet, never how many there are.
  const ofId = (key, id) => {
    const t = table('byId');
    if (typeof key !== 'string' || !hasOwn(t, key)) return null;
    const held = (Array.isArray(t[key]) ? t[key] : [t[key]]).filter((m) => typeof m === 'string' && hasOwn(manifest.models, m));
    const n = /\d{1,9}$/.exec(id)?.[0];
    return held.length ? held[(n !== undefined ? Number(n) : [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0)) % held.length] : null;
  };
  const pick = (e, id) => {
    const block = own(e.form, 'block');
    if (typeof block === 'string') return ofId(block, id) ?? lookup('byType', type(block));      // a form: its monster's model only
    if (e.kind === 'pc' && typeof e.name === 'string') { const n = names.get(e.name.toLowerCase()); if (n && hasOwn(manifest.models, n)) return n; }
    if (typeof e.tpl === 'string') { const m = ofId(e.tpl, id) ?? lookup('byType', type(e.tpl)); if (m) return m; }
    const lm = own(e.look, 'model');
    if (typeof lm === 'string' && hasOwn(manifest.models, lm)) return lm;
    if (e.kind === 'pc') for (const w of (typeof e.cls === 'string' ? e.cls : '').toLowerCase().match(/[a-z]+/g) ?? []) { const c = lookup('byClass', w); if (c) return c; }
    return null;
  };
  const by = [], objects = [];
  for (const id of Object.keys(entities).sort()) {
    const e = entities[id];
    if (!isObj(e)) continue;
    const m = pick(e, id), at = m === null ? null : place(m);
    if (at !== null) by.push([id, at]);
  }
  const objs = isObj(view.map) && Array.isArray(view.map.objects) ? view.map.objects : [];
  const called = new Map();
  for (const [k, line] of Object.entries(table('byObjectName'))) if (!called.has(nameWord(k))) called.set(nameWord(k), line);
  // A thing's line: by the name this view holds (a view without the name gets its kind's), else by its kind; with states, the one for the state this view says it is in.
  const thing = (o) => {
    const line = (typeof o.name === 'string' ? called.get(nameWord(o.name)) : undefined) ?? (typeof o.def === 'string' ? own(table('byObject'), o.def) : undefined);
    const m = isObj(line) ? (typeof o.state === 'string' ? own(line, o.state) : undefined) : line;
    return typeof m === 'string' && hasOwn(manifest.models, m) ? m : null;
  };
  for (const o of objs.filter((x) => isObj(x) && typeof x.id === 'string').sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const m = thing(o), at = m === null ? null : place(m);
    if (at !== null) objects.push([o.id, at]);
  }
  sheet.by = Object.fromEntries(by);
  sheet.objects = Object.fromEntries(objects);
  const items = new Map();
  for (const lines of held) {
    const line = lines.find((k) => lookup('byItem', k) !== null);
    if (line === undefined || items.has(line)) continue;
    const item = lookup('byItem', line), at = place(item);
    if (at === null) continue;
    items.set(line, at);
    // Its shape in use goes with the item and no other way: `inUse` is the index of that model in `models`, only on an item this viewer is told of.
    const shape = own(manifest.models[item], 'inUse'), use = typeof shape === 'string' && shape !== item && hasOwn(manifest.models, shape) ? place(shape) : null;
    if (use !== null) sheet.models[at].inUse = use;
  }
  // The phone's one weapon, under a key no `byItem` line can have (the `models` frame passes `items` through as it is).
  const phoneItem = own(manifest, 'phoneItem');
  if (typeof phoneItem === 'string' && hasOwn(manifest.models, phoneItem) && held.some((lines) => !NOT_WEAPON.has(lines.at(-1)))) {
    const at = place(phoneItem);
    if (at !== null) items.set(PHONE_ITEM, at);
  }
  if (items.size) sheet.items = Object.fromEntries(items);
  return sheet;
}

/**
 * What a creature that keeps its hands (`e.hands`, one made from a sheet) carries that a hand could show: a list for each thing, the `byItem` lines that may draw it, the first
 * that a pack has being the one. A weapon: `item-<magic item>` for a magic one, then the weapon it is made from. A Shield, also while it is put away. A lit held light.
 */
export function carriedLines(e) {
  if (!isObj(e) || !Array.isArray(e.hands)) return [];
  const out = [], entries = Array.isArray(own(e.sheet, 'items')) ? e.sheet.items : [];
  const attacks = Array.isArray(own(own(e.form, 'kept'), 'attacks')) ? e.form.kept.attacks : Array.isArray(e.attacks) ? e.attacks : [];       // in another form the hands are empty, but what comes back with it is there
  for (const a of attacks) {
    if (!isObj(a) || typeof a.weapon !== 'string' || a.spell) continue;
    const key = String(a.id ?? '').replace(/-(two-handed|thrown)$/, ''), magic = own(entries.find((x) => isObj(x) && `item-${x.id}` === key), 'item');
    out.push([...(typeof magic === 'string' ? [`item-${magic}`] : []), a.weapon]);
  }
  if (e.shield || e.shieldStowed) out.push(['shield']);
  const lit = own(e.light, 'item');
  if (typeof lit === 'string' && /^(torch|lamp|hooded-lantern(-lowered)?)$/.test(lit)) out.push([lit.replace(/-lowered$/, '')]);
  return out;
}
