// The DM's model pack, kept on this device (docs/specs/model-packs.md, Decision 2, solo; stage M2a). No screen: this is the store and the loader.
//
// IndexedDB `hextable-models`: one record per file, keyed by the file's SHA-256 (`glb:<sha>`), and one for the manifest (`manifest`: the manifest with each
// file's hash in it, its own hash and the report of the load). The zip itself is not kept: it is read through modulezip.js (kind 'models') one entry at a
// time, so the peak is one model plus the zip, and every file passes `lintGlb` (with MODEL_LIMITS, written out here) before it is stored. A file that
// fails is left out and named; the pack loads without it (the creature stays a pawn).
//
//   const store = modelStore();                           // the browser's IndexedDB; `modelStore({ backend })` for a test
//   await store.load(file, { onProgress })                -> the report (below); never throws
//   await store.report()                                  -> the stored report, or null
//   await store.manifest()                                -> { manifest, hash } or null (the manifest as stored, with `sha256` on each model)
//   await store.file(sha)                                 -> ArrayBuffer or null
//   await store.remove()                                  -> true
//   report: { ok, problems: [sentence], id, name, version, hash, kept: [id], leftOut: [{ id, file, why: [sentence] }],
//             heavy: [{ id, file, why }], unnamed: [file], files, bytes }
// A browser with no storage, a full one, or a private window answers in words (`problems`), and the game plays on without a pack.
import { MODEL_LIMITS, lintGlb, lintManifest, packReport, packHash, withHashes } from './shared/modelpack.js';

const HEX64 = /^[0-9a-f]{64}$/;
// How long a pack may take to unpack, check and keep, in place of the zip reader's 60 seconds for a module (#2237): it is the DM's own file on the DM's own device, its sizes
// and ratios are bounded, and a page that is drawing at the same time (slowly, in software) has been seen to need more than a minute.
export const UNPACK_MS = 300000;
const NO_STORAGE = 'This browser will not keep model files here (a private window or blocked site data). The game plays on without the pack.';
const FULL = 'This browser has no room left for the model files. Free some space and load the pack again; the game plays on without it.';

// What an export and a saved table name of a pack: { id, name, version, hash }, the hash being the pack's own (the server's `savedRecord` works it out the same way). No pack, null.
export const recordOf = (m) => (m?.manifest && typeof m.manifest.id === 'string' && typeof m.manifest.name === 'string' && typeof m.hash === 'string'
  ? { id: m.manifest.id, name: m.manifest.name, version: Number.isFinite(m.manifest.version) ? m.manifest.version : 1, hash: m.hash } : null);

export async function sha256Hex(bytes) {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

// The IndexedDB behind the store: { get, put, del, keys }, each async. An error is thrown with a `.why` of 'none' (no storage) or 'full'.
export function idbBackend(factory = globalThis.indexedDB) {
  let dbp = null;
  const fail = (e, tx) => Object.assign(new Error('storage'), { why: (tx?.error ?? e?.target?.error ?? e)?.name === 'QuotaExceededError' ? 'full' : 'none' });
  const db = () => (dbp ??= new Promise((resolve, reject) => {
    if (!factory) return reject(fail(null));
    let req;
    try { req = factory.open('hextable-models', 1); } catch (e) { return reject(fail(e)); }
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => { dbp = null; reject(fail(req.error)); };
  }));
  const run = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      let tx, out;
      try { tx = d.transaction('files', mode); out = fn(tx.objectStore('files')); } catch (e) { return reject(fail(e)); }
      tx.oncomplete = () => resolve(out.result);
      tx.onerror = tx.onabort = () => reject(fail(null, tx));
    });
  };
  return {
    get: (id) => run('readonly', (st) => st.get(id)),
    put: (rec) => run('readwrite', (st) => st.put(rec)),
    del: (id) => run('readwrite', (st) => st.delete(id)),
    keys: () => run('readonly', (st) => st.getAllKeys()),
  };
}

// The same four calls over a Map: for the tests, and for a page with no storage to be tried against. `limit` (bytes) makes a full device.
export function memoryBackend({ limit = Infinity } = {}) {
  const m = new Map();
  const used = () => [...m.values()].reduce((n, r) => n + (r.bytes?.byteLength ?? 0), 0);
  return {
    async get(id) { return m.get(id); },
    async put(rec) { if (used() + (rec.bytes?.byteLength ?? 0) > limit) throw Object.assign(new Error('storage'), { why: 'full' }); m.set(rec.id, rec); },
    async del(id) { m.delete(id); },
    async keys() { return [...m.keys()]; },
  };
}

const wordsOf = (e) => (e?.why === 'full' ? FULL : NO_STORAGE);
const exact = (u8) => (u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));

export function modelStore({ backend, readZip, hash = sha256Hex, persist = true } = {}) {
  let be = backend ?? null;
  const store = () => (be ??= idbBackend());
  const zip = readZip ?? (async (file, opts) => (await import('./modulezip.js')).readModuleZip(file, { kind: 'models', ...opts }));
  let busy = Promise.resolve();      // loads and removals one after another: two cannot cross
  const one = (fn) => { const p = busy.then(fn); busy = p.catch(() => {}); return p; };
  const refused = (problems) => ({ ok: false, problems, kept: [], leftOut: [], heavy: [], unnamed: [], files: 0, bytes: 0 });

  const read = async () => { try { return (await store().get('manifest')) ?? null; } catch { return null; } };

  async function load(file, { onProgress = () => {} } = {}) {
    try { await store().keys(); } catch (e) { return refused([wordsOf(e)]); }      // storage first: no point reading 200 MB that cannot be kept
    if (persist) { try { globalThis.navigator?.storage?.persist?.(); } catch { /* an asking, not a need */ } }
    const old = await read(), held = new Set(), reports = new Map(), hashes = new Map();
    let bytes = 0, stored = 0;
    const undo = async () => { const keep = new Set(Object.values(old?.manifest?.models ?? {}).map((m) => m.sha256).concat(Object.values(old?.manifest?.rigHashes ?? {}))); for (const s of held) if (!keep.has(s)) { try { await store().del(`glb:${s}`); } catch { /* it will be cleaned next load */ } } };
    let r;
    try {
      r = await zip(file, {
        timeLimitMs: UNPACK_MS,
        checkManifest: (m) => lintManifest(m, MODEL_LIMITS).problems,
        async onFile(name, u8) {
          const lint = lintGlb(u8, MODEL_LIMITS);
          reports.set(name, lint);
          onProgress({ name, ok: lint.ok, done: ++stored });
          if (!lint.ok) return;
          const sha = await hash(u8);
          hashes.set(name, sha);
          if (held.has(sha)) return;
          const have = await store().get(`glb:${sha}`);
          if (!have) await store().put({ id: `glb:${sha}`, bytes: exact(u8) });
          held.add(sha); bytes += u8.byteLength;
        },
      });
    } catch (e) {
      await undo();
      return refused([e?.why ? wordsOf(e) : 'The pack could not be read.']);
    }
    if (!r.ok) { await undo(); return refused(r.problems); }
    const rep = packReport(r.manifest, reports, [...r.found, ...(r.unnamed ?? [])]);
    if (!rep.kept.length) { await undo(); return { ...refused(['None of the pack\'s models could be used, so it was not loaded.']), id: r.manifest.id, name: r.manifest.name, version: r.manifest.version, leftOut: rep.leftOut, unnamed: rep.unnamed }; }
    const hashed = withHashes(rep.manifest, (f) => hashes.get(f) ?? null), h = packHash(hashed);
    const report = { ok: true, problems: [], id: hashed.id, name: hashed.name, version: hashed.version, hash: h, kept: rep.kept, leftOut: rep.leftOut, heavy: rep.heavy, unnamed: rep.unnamed, files: held.size, bytes };
    try {
      await store().put({ id: 'manifest', manifest: hashed, hash: h, report });
      const keep = new Set(Object.values(hashed.models).map((m) => m.sha256).concat(Object.values(hashed.rigHashes ?? {})));
      for (const k of await store().keys()) if (typeof k === 'string' && k.startsWith('glb:') && !keep.has(k.slice(4))) await store().del(k);
    } catch (e) { await undo(); return refused([wordsOf(e)]); }
    return report;
  }

  return {
    load: (file, opts) => one(() => load(file, opts)),
    async report() { return (await read())?.report ?? null; },
    async manifest() { const r = await read(); return r ? { manifest: r.manifest, hash: r.hash } : null; },
    async file(sha) {
      if (typeof sha !== 'string' || !HEX64.test(sha)) return null;
      try { return (await store().get(`glb:${sha}`))?.bytes ?? null; } catch { return null; }
    },
    remove: () => one(async () => {
      try { for (const k of await store().keys()) await store().del(k); return true; } catch { return false; }
    }),
  };
}
