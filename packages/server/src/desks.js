// DM desks (docs/specs/dm-desks.md, step 1): a DM identity kept on the server, with no email and no password.
// File system and crypto only: no tables, no network, so the tests drive it directly.
//
//   const desks = createDesks({ dir });             // dir: DATA_DIR; the store is dir/desks.json
//   desks.create()                -> { id, key }    the key is shown to the caller once; only its SHA-256 is kept
//   desks.authenticate(credential) -> deskId | null  a desk key or a device key; compared in constant time
//   desks.addTable(id, code)      -> true when the code is now in the desk's list (false: unknown desk, bad code, list full)
//   desks.removeTable(id, code)   -> true when the code was in the desk's list and is not now
//   desks.remove(id)              -> true when an empty desk (no tables, no devices) was taken back
//   desks.tables(id)              -> [code]          a copy
//   desks.addDevice(id, { label }) -> { deviceId, key } | null    a device with a key of its own
//   desks.removeDevice(id, deviceId) -> true         that device's key stops working at once
//   desks.devices(id)             -> [{ id, label, added }]      no key material
//   desks.owner(code)             -> deskId | null   the desk that lists this code
//   desks.has(id), desks.ids()
//   Step 4 (devices and getting back in):
//   desks.identify(credential)    -> { desk, device } | null   device is the device id, or null for the desk's own key; notes when it was last seen
//   desks.pairAsk(id)             -> { code, expires } | null  a 9-digit pairing code for a signed-in desk (3 digits that name the desk's code, then 6 secret ones), valid PAIR_TTL_MS, one use; the secret is held as a salted hash
//   desks.redeem(code, { label, locked, missed }) -> { desk, deviceId, key } | null   a new device with a key of its own; the code is spent. `locked(deskId)`: codes of a locked desk never match.
//                                                  On a miss `missed(deskIds)` is told the desks whose live code carries the typed 3 digits (none for an unknown part), so only they are charged
//   desks.deviceList(credential)  -> [{ id, label, added, seen, via, current }] | null   the desk's devices, the asker's own marked; no key material
//   desks.signOutOthers(credential) -> { removed, key? } | null   every other device removed, the desk key replaced; `key` is the new desk key when the asker held the desk key
//   desks.generation(id)          -> number         how many sign-outs this desk has made (tables compare their own `gen` with it)
//   desks.rescueRequest(id)       -> { code, expires }          a one-use rescue request in its own file beside the store (scripts/desk-rescue.mjs); redeem finds it
//
// The file is written whole to desks.json.tmp and then renamed over desks.json, as table saves are, so a crash leaves the old file
// or the new one. A write that fails changes nothing in memory and throws. A file that cannot be read is moved aside (never
// overwritten) and the store starts empty; if it cannot be moved aside, every change throws and nothing is written. Desk ids are random and opaque: not derived from a key or an address.
// A key is 32 random bytes, written as 43 base64url characters; it travels only in WebSocket frames and is never logged.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DESKS_FILE = "desks.json";
export const MAX_DESK_TABLES = 500;
export const MAX_DESK_DEVICES = 20;
export const PAIR_TTL_MS = 5 * 60 * 1000;      // a pairing code and a rescue request are good for five minutes
const RESCUE_FILE = /^desk-rescue-[0-9a-f]{16}\.json$/;
const MAX_RESCUE_FILES = 20;
const SEEN_WRITE_MS = 60 * 60 * 1000;          // "last seen" is kept in memory and written with the next change, or at most once an hour on its own
const KEY = /^[A-Za-z0-9_-]{43}$/;           // 32 bytes as base64url, no padding
const CODE = /^[A-Z0-9]{6}$/;
const sha = (key) => createHash("sha256").update(Buffer.from(key, "base64url")).digest();
const makeKey = () => randomBytes(32).toString("base64url");
const makeId = () => randomBytes(12).toString("base64url");
const cleanLabel = (s) => String(s ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 40);
const codeHash = (salt, code) => createHash("sha256").update(salt).update(":").update(String(code)).digest();
const makeCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
const PAIR_CODE = /^[0-9]{9}$/;            // 3 digits that say which live code is meant (a tag, not a secret), then 6 that are the secret
const TAG = /^[0-9]{3}$/;
const makeTag = () => String(randomInt(0, 1000)).padStart(3, "0");
const freeTag = (taken) => { for (let i = 0; i < 50; i++) { const t = makeTag(); if (!taken.has(t)) return t; } return null; };     // bounded: a full table of parts refuses the ask
const DUMMY_SALT = "0000000000000000";
const isHash = (h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h);

export function createDesks({ dir, now = Date.now, log = (line) => console.error(line), readOnly = false }) {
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
        id: d.id, keyHash: d.keyHash, created: Number(d.created) || 0, seen: Number(d.seen) || 0, keyLive: d.keyLive !== false, gen: Number.isInteger(d.gen) && d.gen > 0 ? d.gen : 0,
        devices: (Array.isArray(d.devices) ? d.devices : []).filter((x) => typeof x?.id === "string" && isHash(x.keyHash))
          .map((x) => ({ id: x.id, keyHash: x.keyHash, label: cleanLabel(x.label), added: Number(x.added) || 0, seen: Number(x.seen) || 0, via: cleanLabel(x.via) })),
        tables: [...new Set((Array.isArray(d.tables) ? d.tables : []).filter((c) => typeof c === "string" && CODE.test(c)))],
      });
    }
    return { version: 1, desks: out };
  }

  if (existsSync(file)) {
    try { data = clean(JSON.parse(readFileSync(file, "utf8"))); }
    catch (err) {
      say("read", err);
      if (readOnly) locked = true;
      else try { renameSync(file, join(dir, `desks.unreadable-${now()}.json`)); } catch (e) { say("aside", e); locked = true; }   // kept, so the next write does not destroy it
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
  const pairing = new Map();     // desk id -> { salt, hash, expires, tries }: the code a signed-in desk asked for (in memory: a restart voids it)
  let seenWritten = now();
  const find = (id) => (typeof id === "string" ? data.desks.find((d) => d.id === id) : undefined);

  return {
    has: (id) => !!find(id),
    size: () => data.desks.length,
    ids: () => data.desks.map((d) => d.id),
    // How many times this desk has signed its other devices out. A table keeps the number its DM tokens were last made under; one that holds a lower
    // number (an archived table, not loaded at the sign-out) has its DM tokens replaced when it is next read in. 0 for an unknown desk.
    generation: (id) => find(id)?.gen ?? 0,
    create() {
      const key = makeKey();
      let id = makeId();
      while (find(id)) id = makeId();
      commit(() => data.desks.push({ id, keyHash: sha(key).toString("hex"), created: now(), seen: 0, keyLive: true, gen: 0, devices: [], tables: [] }));
      return { id, key };
    },
    // Every stored hash is compared, with no early exit, so the time taken does not say which desk matched.
    identify(credential) {
      if (typeof credential !== "string" || !KEY.test(credential)) return null;
      const want = sha(credential);
      let found = null;
      for (const d of data.desks) {
        const own = timingSafeEqual(Buffer.from(d.keyHash, "hex"), want) && d.keyLive;
        if (own) found = { desk: d, dev: null };
        for (const dev of d.devices) if (timingSafeEqual(Buffer.from(dev.keyHash, "hex"), want)) found = { desk: d, dev };
      }
      if (!found) return null;
      (found.dev ?? found.desk).seen = now();
      if (now() - seenWritten > SEEN_WRITE_MS && !locked && !readOnly) { seenWritten = now(); try { commit(() => {}); } catch { /* a missed "last seen" is not worth failing a sign-in */ } }
      return { desk: found.desk.id, device: found.dev?.id ?? null };
    },
    authenticate(credential) { return this.identify(credential)?.desk ?? null; },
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
    // Take a code out of a desk's list (scripts/own.mjs --force, when a table changes desk). False: no such desk, or the code was not listed.
    removeTable(id, code) {
      const d = find(id);
      if (!d || !d.tables.includes(code)) return false;
      commit(() => { d.tables = d.tables.filter((c) => c !== code); });
      return true;
    },
    tables: (id) => [...(find(id)?.tables ?? [])],
    owner: (code) => data.desks.find((d) => d.tables.includes(code))?.id ?? null,
    addDevice(id, { label, via = "" } = {}) {
      const d = find(id);
      if (!d || d.devices.length >= MAX_DESK_DEVICES) return null;
      const key = makeKey();
      let deviceId = makeId();
      while (d.devices.some((x) => x.id === deviceId)) deviceId = makeId();
      commit(() => d.devices.push({ id: deviceId, keyHash: sha(key).toString("hex"), label: cleanLabel(label), added: now(), seen: 0, via: cleanLabel(via) }));
      return { deviceId, key };
    },
    removeDevice(id, deviceId) {
      const d = find(id);
      if (!d || !d.devices.some((x) => x.id === deviceId)) return false;
      commit(() => { d.devices = d.devices.filter((x) => x.id !== deviceId); });
      return true;
    },
    devices: (id) => (find(id)?.devices ?? []).map(({ id: i, label, added }) => ({ id: i, label, added })),
    // ---- pairing and the last resort ----
    pairAsk(id) {
      const d = find(id);
      if (!d || d.devices.length >= MAX_DESK_DEVICES) return null;
      const secret = makeCode(), salt = randomBytes(8).toString("hex");
      pairing.delete(id);
      const taken = new Set([...pairing.values()].map((p) => p.tag));
      const tag = freeTag(taken);
      if (!tag) return null;
      pairing.set(id, { tag, salt, hash: codeHash(salt, secret).toString("hex"), expires: now() + PAIR_TTL_MS });
      return { code: tag + secret, expires: now() + PAIR_TTL_MS };
    },
    // The codes that could be typed right now: those asked for in memory and the rescue requests in the folder. Each is { desk, salt, hash, expires, spend() }.
    // A rescue file that is out of date or does not have the shape is removed; at most MAX_RESCUE_FILES are read.
    ...(() => {
      const live = () => {
        const out = [];
        for (const [desk, p] of [...pairing]) {
          if (p.expires <= now() || !find(desk)) { pairing.delete(desk); continue; }
          out.push({ desk, tag: p.tag, salt: p.salt, hash: p.hash, spend: () => { pairing.delete(desk); }, via: "pairing code" });
        }
        let names = [];
        try { names = readdirSync(dir).filter((n) => RESCUE_FILE.test(n)).slice(0, MAX_RESCUE_FILES); } catch { /* no folder: no requests */ }
        for (const n of names) {
          let r = null;
          try { r = JSON.parse(readFileSync(join(dir, n), "utf8")); } catch { /* damaged: dropped below */ }
          const ok = r && typeof r.desk === "string" && typeof r.salt === "string" && TAG.test(r.tag) && isHash(r.hash) && Number(r.expires) > now();
          if (!ok) { if (!readOnly) { try { unlinkSync(join(dir, n)); } catch { /* left for the next sweep */ } } continue; }
          if (!find(r.desk)) continue;
          out.push({ desk: r.desk, tag: r.tag, salt: r.salt, hash: r.hash, spend: () => { unlinkSync(join(dir, n)); }, via: "desk rescue" });
        }
        return out;
      };
      return {
        // The first three digits pick the live codes that carry them (usually one); the last six are hashed with each such code's salt and compared with
        // no early exit. A tag no live code carries is hashed once against a dummy, so it costs the same as a wrong secret and is refused the same way.
        // A code of a locked desk never matches. A request's file must be removed before the device is made, so a code that cannot be spent is never used.
        redeem(code, { label, locked = () => false, missed = () => {} } = {}) {
          const all = live();
          const typed = typeof code === "string" && PAIR_CODE.test(code) ? code : null;
          const tag = typed ? typed.slice(0, 3) : null, secret = typed ? typed.slice(3) : "x";
          const aimed = all.filter((c) => c.tag === tag);
          let hit = null;
          for (const c of aimed.length ? aimed : [{ salt: DUMMY_SALT, hash: "0".repeat(64) }]) {
            const same = timingSafeEqual(codeHash(c.salt, secret), Buffer.from(c.hash, "hex")) && typed !== null && aimed.length > 0;
            if (same && !locked(c.desk) && !hit) hit = c;
          }
          const miss = () => { try { missed([...new Set(aimed.map((c) => c.desk))]); } catch { /* the charge is not worth failing for */ } return null; };
          if (!hit) return miss();
          const d = find(hit.desk);
          if (!d || d.devices.length >= MAX_DESK_DEVICES) return miss();
          try { hit.spend(); } catch (err) { say("spend", err); return miss(); }
          const made = this.addDevice(hit.desk, { label, via: hit.via });
          return made ? { desk: hit.desk, ...made } : null;
        },
        // For scripts/desk-rescue.mjs: one more file beside the store; it holds a salted hash of the code and the desk id, never the code.
        rescueRequest(id) {
          if (!find(id) || locked) throw new Error("no such desk");
          const names = readdirSync(dir).filter((n) => RESCUE_FILE.test(n));
          const secret = makeCode(), salt = randomBytes(8).toString("hex"), name = `desk-rescue-${randomBytes(8).toString("hex")}.json`;
          const expires = now() + PAIR_TTL_MS;
          const taken = new Set([...pairing.values()].map((p) => p.tag));       // this process's codes only; a clash with another process's is told apart by the secret
          for (const n of names) { try { const r = JSON.parse(readFileSync(join(dir, n), "utf8")); if (!(Number(r.expires) > now())) unlinkSync(join(dir, n)); else taken.add(r.tag); } catch { /* left alone */ } }
          const tag = freeTag(taken);
          if (!tag) throw new Error("no free desk part");
          writeFileSync(join(dir, name + ".tmp"), JSON.stringify({ desk: id, tag, salt, hash: codeHash(salt, secret).toString("hex"), expires }), { mode: 0o600 });
          renameSync(join(dir, name + ".tmp"), join(dir, name));
          return { code: tag + secret, expires };
        },
      };
    })(),
    deviceList(credential) {
      const who = this.identify(credential);
      const d = find(who?.desk);
      if (!d) return null;
      const out = d.keyLive ? [{ id: "desk", label: "First device", added: d.created, seen: d.seen, via: "", current: who.device === null }] : [];
      for (const x of d.devices) out.push({ id: x.id, label: x.label, added: x.added, seen: x.seen, via: x.via, current: who.device === x.id });
      return out;
    },
    // Every other device stops working. The desk key is replaced: if the asker held it they are given the new one, and if the asker holds a device
    // key the desk key becomes one nobody holds. The change is written whole or not at all.
    signOutOthers(credential) {
      const who = this.identify(credential);
      const d = find(who?.desk);
      if (!d) return null;
      const removed = d.devices.filter((x) => x.id !== who.device).length + (who.device !== null && d.keyLive ? 1 : 0);
      const fresh = makeKey();
      commit(() => {
        d.devices = d.devices.filter((x) => x.id === who.device);
        d.keyHash = sha(fresh).toString("hex");
        d.keyLive = who.device === null;
        d.gen = (d.gen ?? 0) + 1;
      });
      pairing.delete(d.id);
      return who.device === null ? { removed, key: fresh } : { removed };
    },
  };
}

// Does this request meet every condition of the localhost rescue path (dm-desks.md)? The setting is on; no proxy is configured (TRUST_PROXY and
// CLIENT_IP_HEADER, whatever their values, switch it off); the socket's peer is loopback; the Host is localhost or 127.0.0.1 (a rebinding page sends
// its own name); the request has no Forwarded, X-Forwarded-* or X-Real-IP header; and an Origin, if one is sent, is loopback too.
const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3})$/i;
export function rescueAllowed(req, env = {}) {
  if (env.DESK_LOCALHOST_RESCUE !== "1") return false;
  if (String(env.TRUST_PROXY ?? "").trim() !== "" || String(env.CLIENT_IP_HEADER ?? "").trim() !== "") return false;
  if (!LOOPBACK.test(String(req?.socket?.remoteAddress ?? ""))) return false;
  const h = req.headers ?? {};
  if (typeof h.host !== "string" || !/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(h.host)) return false;
  if (Object.keys(h).some((k) => { const n = k.toLowerCase(); return n === "forwarded" || n === "x-real-ip" || n.startsWith("x-forwarded-"); })) return false;
  if (h.origin !== undefined) {
    let host = null;
    try { host = new URL(h.origin).hostname.toLowerCase(); } catch { /* "null" and the like */ }
    if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]") return false;
  }
  return true;
}
