// DM desks (docs/specs/dm-desks.md, step 1): a DM identity kept on the server, with no email and no password.
// File system and crypto only: no tables, no network, so the tests drive it directly.
//
//   const desks = createDesks({ dir });             // dir: DATA_DIR; the store is dir/desks.json
//   desks.create()                -> { id, key }    the key is shown to the caller once; only its SHA-256 is kept
//   desks.authenticate(credential) -> deskId | null  a desk key or a device key; compared in constant time
//   desks.addTable(id, code)      -> true when the code is now in the desk's list (false: unknown desk, bad code, list full)
//   desks.remove(id)              -> true when an empty desk (no tables, no devices) was taken back
//   desks.tables(id)              -> [code]          a copy
//   desks.addDevice(id, { label }) -> { deviceId, key } | null    a device with a key of its own
//   desks.removeDevice(id, deviceId) -> true         that device's key stops working at once
//   desks.devices(id)             -> [{ id, label, added }]      no key material
//   desks.owner(code)             -> deskId | null   the desk that lists this code
//   desks.has(id)
//
// The file is written whole to desks.json.tmp and then renamed over desks.json, as table saves are, so a crash leaves the old file
// or the new one. A write that fails changes nothing in memory and throws. A file that cannot be read is moved aside (never
// overwritten) and the store starts empty; if it cannot be moved aside, every change throws and nothing is written. Desk ids are random and opaque: not derived from a key or an address.
// A key is 32 random bytes, written as 43 base64url characters; it travels only in WebSocket frames and is never logged.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DESKS_FILE = "desks.json";
export const MAX_DESK_TABLES = 500;
export const MAX_DESK_DEVICES = 20;
const KEY = /^[A-Za-z0-9_-]{43}$/;           // 32 bytes as base64url, no padding
const CODE = /^[A-Z0-9]{6}$/;
const sha = (key) => createHash("sha256").update(Buffer.from(key, "base64url")).digest();
const makeKey = () => randomBytes(32).toString("base64url");
const makeId = () => randomBytes(12).toString("base64url");
const cleanLabel = (s) => String(s ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40);
const isHash = (h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h);

export function createDesks({ dir, now = Date.now, log = (line) => console.error(line) }) {
  const file = join(dir, DESKS_FILE);
  const say = (op, err) => { try { log(JSON.stringify({ event: "desks-error", op, error: String(err?.code ?? err?.message ?? err).slice(0, 80) })); } catch { /* a log that fails is no reason to fail */ } };
  let data = { version: 1, desks: [] };
  let locked = false;       // set when an unreadable file could not be moved aside: nothing is written, so it is never overwritten

  // Keep only what has the shape the store writes: a damaged entry is dropped, the rest is used.
  function clean(raw) {
    const out = [];
    for (const d of Array.isArray(raw?.desks) ? raw.desks : []) {
      if (typeof d?.id !== "string" || !isHash(d.keyHash)) continue;
      out.push({
        id: d.id, keyHash: d.keyHash,
        devices: (Array.isArray(d.devices) ? d.devices : []).filter((x) => typeof x?.id === "string" && isHash(x.keyHash))
          .map((x) => ({ id: x.id, keyHash: x.keyHash, label: cleanLabel(x.label), added: Number(x.added) || 0 })),
        tables: [...new Set((Array.isArray(d.tables) ? d.tables : []).filter((c) => typeof c === "string" && CODE.test(c)))],
      });
    }
    return { version: 1, desks: out };
  }

  if (existsSync(file)) {
    try { data = clean(JSON.parse(readFileSync(file, "utf8"))); }
    catch (err) {
      say("read", err);
      try { renameSync(file, join(dir, `desks.unreadable-${now()}.json`)); } catch (e) { say("aside", e); locked = true; }   // kept, so the next write does not destroy it
    }
  }

  // Change the store and write it. If the write fails the change is undone and the error goes to the caller.
  function commit(change) {
    if (locked) { say("locked", "desks.json is unreadable and could not be moved aside"); throw new Error("desks.json is unreadable and could not be moved aside; refusing to overwrite it"); }
    const before = JSON.stringify(data);
    change();
    try { writeFileSync(file + ".tmp", JSON.stringify(data)); renameSync(file + ".tmp", file); }
    catch (err) { data = JSON.parse(before); say("write", err); throw err; }
  }
  const find = (id) => (typeof id === "string" ? data.desks.find((d) => d.id === id) : undefined);

  return {
    has: (id) => !!find(id),
    size: () => data.desks.length,
    create() {
      const key = makeKey();
      let id = makeId();
      while (find(id)) id = makeId();
      commit(() => data.desks.push({ id, keyHash: sha(key).toString("hex"), devices: [], tables: [] }));
      return { id, key };
    },
    // Every stored hash is compared, with no early exit, so the time taken does not say which desk matched.
    authenticate(credential) {
      if (typeof credential !== "string" || !KEY.test(credential)) return null;
      const want = sha(credential);
      let found = null;
      for (const d of data.desks) {
        let hit = timingSafeEqual(Buffer.from(d.keyHash, "hex"), want);
        for (const dev of d.devices) hit = timingSafeEqual(Buffer.from(dev.keyHash, "hex"), want) || hit;
        if (hit) found = d.id;
      }
      return found;
    },
    addTable(id, code) {
      const d = find(id);
      if (!d || typeof code !== "string" || !CODE.test(code)) return false;
      if (d.tables.includes(code)) return true;
      if (d.tables.length >= MAX_DESK_TABLES) return false;
      commit(() => d.tables.push(code));
      return true;
    },
    // Take back a desk that has no tables and no devices (a host that failed right after making it). False: no such desk, or it is in use.
    remove(id) {
      const d = find(id);
      if (!d || d.tables.length || d.devices.length) return false;
      commit(() => { data.desks = data.desks.filter((x) => x !== d); });
      return true;
    },
    tables: (id) => [...(find(id)?.tables ?? [])],
    owner: (code) => data.desks.find((d) => d.tables.includes(code))?.id ?? null,
    addDevice(id, { label } = {}) {
      const d = find(id);
      if (!d || d.devices.length >= MAX_DESK_DEVICES) return null;
      const key = makeKey();
      let deviceId = makeId();
      while (d.devices.some((x) => x.id === deviceId)) deviceId = makeId();
      commit(() => d.devices.push({ id: deviceId, keyHash: sha(key).toString("hex"), label: cleanLabel(label), added: now() }));
      return { deviceId, key };
    },
    removeDevice(id, deviceId) {
      const d = find(id);
      if (!d || !d.devices.some((x) => x.id === deviceId)) return false;
      commit(() => { d.devices = d.devices.filter((x) => x.id !== deviceId); });
      return true;
    },
    devices: (id) => (find(id)?.devices ?? []).map(({ id: i, label, added }) => ({ id: i, label, added })),
  };
}
