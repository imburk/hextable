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

// A pack: `models` is { id: { bytes, ids: [creature ids it is for], rig?: "rig id" } }, `rigs` { id: bytes }, `types` { creature type: model id }.
// -> { manifest (the list with every file's SHA-256, as the DM's browser sends it), files: Map(sha -> bytes), shaOf: { model id | "rig:<id>": sha } }
export function makePack({ models, rigs = {}, types = {}, id = "test-pack" }) {
  const files = new Map(), shaOf = {};
  const manifest = { format: "hextable-models", v: 1, id, name: "Test pack", version: 1, models: {}, byId: {}, byType: types };
  for (const [mid, m] of Object.entries(models)) {
    const h = sha256(m.bytes);
    files.set(h, m.bytes); shaOf[mid] = h;
    manifest.models[mid] = { file: `${mid}.glb`, sha256: h, ...(m.rig && { rig: m.rig }) };
    for (const c of m.ids ?? []) manifest.byId[c] = mid;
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
