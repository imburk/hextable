// Per-address and per-connection limits for the table server. No network code and no
// timers of its own except an optional sweep; the clock is injectable so tests do not wait.
//
//   const limits = createLimits(limitsFromEnv(process.env));
//   const release = limits.openConnection(addr);    // null when the address has too many open; IPv6 counts by /64
//   limits.allowHost(addr) / limits.allowJoin(addr) // false when over the window's budget
//   const bucket = limits.messageBucket();          // one per connection; bucket.take() -> boolean
//   limits.blocked(kind, addr) / limits.failed(kind, addr)   the failure budgets of the desk messages and of `resume` (kind: "desk" | "open" | "claim" | "resume" | "pair" | "rescue" | "pairDesk" | "reseat" | "reseatMember"; "pairDesk" is keyed by a desk id and "reseatMember" by a table code and member id, not an address: the per-desk lockout after bad pairing codes and the per-member lockout after bad seat codes): `failed` is called for a refusal only, `blocked` before the work; a good DM is never counted
//   limits.allowPack(key)                           // false when a table's DM has sent too many pack messages (add, update, remove) in the window (key: the table code)
//   limits.allowPackData(key)                       // false when a member has asked for pack data too often (key: the member id)
//   limits.allowHealth(addr)                        // false when the address has read /api/health too often
//   limits.allowUpload(addr)                        // false when over the window's budget of uploads
//   const slot = limits.uploadSlot(addr, code)      // { release } or { refused: "server" | "address" | "table" }
//   limits.uploadPace(elapsedMs, bytes)             // null, "slow" or "deadline": cut an upload body off?
//   limits.allowAssetRead(addr)                     // false when the address reads files too fast
//   limits.allowModelUpload(addr)                   // false when the address has put or deleted too many model files this hour (modelpack-http.js; the pictures' budget above cannot carry a session's models)
//   const slot = limits.moduleSlot(code)            // { release } or { refused: "server" | "table" }: an adventure module's upload (adventure-http.js), one per table and a few per server
//   const slot = limits.importSlot(addr)            // { release } or { refused: "server" | "address" }: a saved table's file being read (table-import.js), a few on the server and one per address
//   limits.allowFeedback(addr)                      // false when the address has sent too many feedback reports (a minute's and an hour's budget); IPv6 counts by /64
//   limits.allowForward()                           // false when the server as a whole has filed enough feedback issues on GitHub this hour or day

import { isIP } from "node:net";

export const LIMIT_MESSAGE = "Too many requests. Wait a moment and try again.";


export const DEFAULT_LIMITS = {
  connections: 20,           // open WebSocket connections per address (an IPv6 one as its /64)
  hosts: 5,                  // host messages per address per hostWindowMs
  hostWindowMs: 60 * 60 * 1000,
  joins: 20,                 // join messages per address per joinWindowMs
  joinWindowMs: 10 * 60 * 1000,
  // Failure budgets (dm-desks.md): only a refused attempt counts, so a DM who gets it right is never held back. Per address (an IPv6 one as its /64).
  deskFailures: 10, openFailures: 10, claimFailures: 10, resumeFailures: 20, pairFailures: 10, rescueFailures: 10, pairDeskFailures: 5, reseatFailures: 10, reseatMemberFailures: 5, failureWindowMs: 10 * 60 * 1000,
  packs: 20,                 // pack messages (add, update, remove) from one table's DM per packWindowMs: each one costs a parse and a lint of up to 256 KB
  packWindowMs: 10 * 60 * 1000,
  packData: 30,              // `packData` requests from one member per packDataWindowMs
  packDataWindowMs: 60 * 1000,
  burst: 20,                 // messages a connection may send at once
  perSecond: 5,              // and sustain
  uploads: 30,               // asset uploads (and deletions) per address per uploadWindowMs
  uploadWindowMs: 10 * 60 * 1000,
  assetBytes: 5 * 1024 * 1024,         // one uploaded file
  tableAssetBytes: 50 * 1024 * 1024,   // all the files of one table
  tableAssets: 200,                    // how many files one table may have
  totalAssetBytes: 2 * 1024 * 1024 * 1024,   // all the files of every table on the server (2 GiB)
  // Upload bodies are held in memory until checked, so only a few are read at once, and a slow one
  // cannot hold its place: it must finish by uploadBodyMs and, after uploadGraceMs, keep up
  // uploadMinBytesPerSec on average. (5 MB at 32 KiB/s takes 160 s, inside the 180 s deadline.)
  uploadsAtOnce: 8,                    // on the whole server
  addressUploadsAtOnce: 2,             // from one address
  tableUploadsAtOnce: 2,               // to one table
  uploadBodyMs: 180 * 1000,
  uploadGraceMs: 10 * 1000,
  uploadMinBytesPerSec: 32 * 1024,
  // Adventure modules (docs/specs/adventure-module.md, Decisions 5 and 7; adventure-http.js). The zip is read whole into memory and unpacked there,
  // so one per table and a few per server at once; it is a large file, so its body has a deadline of its own (at the rate below, 100 MB takes
  // about 52 minutes: a DM on a slow line is told the upload was too slow and can send a lean copy). The module room of a table is counted apart
  // from its 50 MB of files for play (Question 2: 400 MB and 1,200 files), inside the server's total.
  moduleBytes: 100 * 1024 * 1024,      // one module's zip
  modulesAtOnce: 2,                    // module uploads being read or unpacked at once, on the whole server
  tableModulesAtOnce: 1,               // and to one table
  moduleBodyMs: 15 * 60 * 1000,
  tableModuleBytes: 400 * 1024 * 1024, // the pictures of every module of one table
  tableModuleFiles: 1200,
  // Opening a saved table (table-import.js): the export's own bounds (24 MiB of pictures as base64, a 4 MiB world, the packs, the game) in 64 MiB; the body is
  // held in memory and parsed once, so two at once on the server and one per address; a body has a deadline of its own and the rate above.
  importBytes: 64 * 1024 * 1024,       // one saved table's file
  importStateBytes: 6 * 1024 * 1024,   // the game inside it, as JSON (500 creatures, two maps of 20,000 tiles and a full timeline come to about 4 MB; see `WEIGHT` in table-import.js)
  importsAtOnce: 2,                    // files being read or opened at once, on the whole server
  addressImportsAtOnce: 1,             // and from one address
  importBodyMs: 10 * 60 * 1000,
  // A DM's own 3D models (docs/specs/model-packs.md, Decision 2; modelpack-http.js). A file is a GLB the DM's browser has checked and the server checks again;
  // the bodies are read as the pictures' are (the slots, deadline and pace above). The server's 1 GiB is for model files alone, apart from the pictures' 2 GiB.
  modelBytes: 4 * 1024 * 1024,         // one model file
  tableModelBytes: 128 * 1024 * 1024,  // all the model files of one table
  tableModels: 450,                    // how many model files one table may have
  totalModelBytes: 1024 * 1024 * 1024, // all the model files of every table on the server (1 GiB)
  modelUploads: 300,                   // model files, lists and deletions per address per modelUploadWindowMs (a session's models are about 30 files; a whole pack of 341 fits)
  modelUploadWindowMs: 60 * 60 * 1000,
  assetReadBurst: 120,                 // file reads per address at once
  assetReadsPerSecond: 10,             // and sustained
  feedbackPerMinute: 5,                // feedback reports (POST /feedback) per address per minute
  feedbackPerHour: 30,                 // and per hour
  forwardPerHour: 20,                  // feedback issues filed on GitHub by the whole server per hour (a report over the cap is kept locally only)
  forwardPerDay: 100,                  // and per day
  healthPerMinute: 30,                 // GET /api/health per address per minute
};

// Each limit can be set from the environment (useful for tests and for unusual hosts).
export function limitsFromEnv(env = {}) {
  const n = (name, fallback) => { const v = Number(env[name]); return Number.isFinite(v) && v > 0 ? v : fallback; };
  const d = DEFAULT_LIMITS;
  return {
    connections: n("LIMIT_CONNECTIONS", d.connections),
    hosts: n("LIMIT_HOSTS", d.hosts), hostWindowMs: n("LIMIT_HOST_WINDOW_MS", d.hostWindowMs),
    joins: n("LIMIT_JOINS", d.joins), joinWindowMs: n("LIMIT_JOIN_WINDOW_MS", d.joinWindowMs),
    deskFailures: n("LIMIT_DESK_FAILURES", d.deskFailures), pairFailures: n("LIMIT_PAIR_FAILURES", d.pairFailures), rescueFailures: n("LIMIT_RESCUE_FAILURES", d.rescueFailures), pairDeskFailures: n("LIMIT_PAIR_DESK_FAILURES", d.pairDeskFailures), openFailures: n("LIMIT_OPEN_FAILURES", d.openFailures), reseatFailures: n("LIMIT_RESEAT_FAILURES", d.reseatFailures), reseatMemberFailures: n("LIMIT_RESEAT_MEMBER_FAILURES", n("LIMIT_RESEAT_TABLE_FAILURES", d.reseatMemberFailures)),
    claimFailures: n("LIMIT_CLAIM_FAILURES", d.claimFailures), resumeFailures: n("LIMIT_RESUME_FAILURES", d.resumeFailures),
    failureWindowMs: n("LIMIT_FAILURE_WINDOW_MS", d.failureWindowMs),
    packs: n("LIMIT_PACKS", d.packs), packWindowMs: n("LIMIT_PACK_WINDOW_MS", d.packWindowMs),
    packData: n("LIMIT_PACK_DATA", d.packData), packDataWindowMs: n("LIMIT_PACK_DATA_WINDOW_MS", d.packDataWindowMs),
    burst: n("LIMIT_BURST", d.burst), perSecond: n("LIMIT_RATE", d.perSecond),
    uploads: n("LIMIT_UPLOADS", d.uploads), uploadWindowMs: n("LIMIT_UPLOAD_WINDOW_MS", d.uploadWindowMs),
    assetBytes: n("LIMIT_ASSET_BYTES", d.assetBytes), tableAssetBytes: n("LIMIT_TABLE_ASSET_BYTES", d.tableAssetBytes),
    tableAssets: n("LIMIT_TABLE_ASSETS", d.tableAssets), totalAssetBytes: n("LIMIT_ASSETS_TOTAL_BYTES", d.totalAssetBytes),
    uploadsAtOnce: n("LIMIT_UPLOADS_AT_ONCE", d.uploadsAtOnce), addressUploadsAtOnce: n("LIMIT_ADDRESS_UPLOADS_AT_ONCE", d.addressUploadsAtOnce),
    tableUploadsAtOnce: n("LIMIT_TABLE_UPLOADS_AT_ONCE", d.tableUploadsAtOnce),
    uploadBodyMs: n("LIMIT_UPLOAD_BODY_MS", d.uploadBodyMs), uploadGraceMs: n("LIMIT_UPLOAD_GRACE_MS", d.uploadGraceMs),
    uploadMinBytesPerSec: n("LIMIT_UPLOAD_MIN_RATE", d.uploadMinBytesPerSec),
    moduleBytes: n("LIMIT_MODULE_BYTES", d.moduleBytes), modulesAtOnce: n("LIMIT_MODULES_AT_ONCE", d.modulesAtOnce), tableModulesAtOnce: n("LIMIT_TABLE_MODULES_AT_ONCE", d.tableModulesAtOnce),
    moduleBodyMs: n("LIMIT_MODULE_BODY_MS", d.moduleBodyMs), tableModuleBytes: n("LIMIT_TABLE_MODULE_BYTES", d.tableModuleBytes), tableModuleFiles: n("LIMIT_TABLE_MODULE_FILES", d.tableModuleFiles),
    importBytes: n("LIMIT_IMPORT_BYTES", d.importBytes), importStateBytes: n("LIMIT_IMPORT_STATE_BYTES", d.importStateBytes), importsAtOnce: n("LIMIT_IMPORTS_AT_ONCE", d.importsAtOnce), addressImportsAtOnce: n("LIMIT_ADDRESS_IMPORTS_AT_ONCE", d.addressImportsAtOnce), importBodyMs: n("LIMIT_IMPORT_BODY_MS", d.importBodyMs),
    modelBytes: n("LIMIT_MODEL_BYTES", d.modelBytes), tableModelBytes: n("LIMIT_TABLE_MODEL_BYTES", d.tableModelBytes), tableModels: n("LIMIT_TABLE_MODELS", d.tableModels),
    totalModelBytes: n("LIMIT_MODELS_TOTAL_BYTES", d.totalModelBytes), modelUploads: n("LIMIT_MODEL_UPLOADS", d.modelUploads), modelUploadWindowMs: n("LIMIT_MODEL_UPLOAD_WINDOW_MS", d.modelUploadWindowMs),
    assetReadBurst: n("LIMIT_ASSET_READ_BURST", d.assetReadBurst), assetReadsPerSecond: n("LIMIT_ASSET_READ_RATE", d.assetReadsPerSecond),
    feedbackPerMinute: n("LIMIT_FEEDBACK_MINUTE", d.feedbackPerMinute), feedbackPerHour: n("LIMIT_FEEDBACK_HOUR", d.feedbackPerHour),
    forwardPerHour: n("LIMIT_FEEDBACK_FORWARD_HOUR", d.forwardPerHour), forwardPerDay: n("LIMIT_FEEDBACK_FORWARD_DAY", d.forwardPerDay),
    healthPerMinute: n("LIMIT_HEALTH_MINUTE", d.healthPerMinute),
  };
}

export function createLimits(config = {}, now = Date.now) {
  const c = { ...DEFAULT_LIMITS, ...config };
  const open = new Map();          // address -> open connections
  const hosts = new Map();         // address -> timestamps of recent host messages
  const joins = new Map();         // address -> timestamps of recent join messages
  const failures = { desk: new Map(), open: new Map(), claim: new Map(), resume: new Map(), pair: new Map(), rescue: new Map(), pairDesk: new Map(), reseat: new Map(), reseatMember: new Map() };   // kind -> address -> timestamps of recent refusals
  const failureMax = { desk: c.deskFailures, open: c.openFailures, claim: c.claimFailures, resume: c.resumeFailures, pair: c.pairFailures, rescue: c.rescueFailures, pairDesk: c.pairDeskFailures, reseat: c.reseatFailures, reseatMember: c.reseatMemberFailures };
  const packMsgs = new Map();      // table code -> timestamps of recent pack messages
  const packDatas = new Map();     // member id -> timestamps of recent packData requests
  const uploads = new Map();       // address -> timestamps of recent uploads and deletions
  const modelUploads = new Map();  // address -> timestamps of recent model files, lists and deletions
  const uploading = { all: 0, byAddr: new Map(), byTable: new Map() };   // upload bodies being read now
  const importing = { all: 0, byAddr: new Map() };                         // saved tables' files being read or opened now
  const moduling = { all: 0, byTable: new Map() };                        // module uploads being read or unpacked now
  const reads = new Map();         // address -> { tokens, last }: file reads
  const healthReads = new Map();   // address -> timestamps of recent /api/health reads
  const feedback = new Map();      // address (an IPv6 one as its /64) -> timestamps of feedback reports in the last hour
  const forwards = [];             // timestamps of issues filed in the last day, whole server
  const bump = (map, key, by) => { const n = (map.get(key) ?? 0) + by; if (n > 0) map.set(key, n); else map.delete(key); };

  // Sliding window: count the events still inside the window, admit this one if there is room.
  function admit(map, addr, max, windowMs) {
    const t = now(), recent = (map.get(addr) ?? []).filter((x) => t - x < windowMs);
    if (recent.length >= max) { map.set(addr, recent); return false; }
    recent.push(t);
    map.set(addr, recent);
    return true;
  }

  return {
    // Counted as the failure budgets are: an IPv6 address by its /64, so one subscriber's 2^64 addresses share one count (#1392).
    openConnection(address) {
      const addr = rateKey(address);
      const n = open.get(addr) ?? 0;
      if (n >= c.connections) return null;
      open.set(addr, n + 1);
      let done = false;
      return () => {                                   // call once when the connection closes
        if (done) return;
        done = true;
        const left = (open.get(addr) ?? 1) - 1;
        if (left > 0) open.set(addr, left); else open.delete(addr);
      };
    },
    allowHost: (addr) => admit(hosts, addr, c.hosts, c.hostWindowMs),
    allowJoin: (addr) => admit(joins, addr, c.joins, c.joinWindowMs),
    // True when this address has used up its failures of this kind in the window. Asking costs nothing.
    blocked(kind, addr) {
      const map = failures[kind];
      if (!map) return false;
      const k = rateKey(addr), t = now(), recent = (map.get(k) ?? []).filter((x) => t - x < c.failureWindowMs);
      if (recent.length) map.set(k, recent); else map.delete(k);
      return recent.length >= failureMax[kind];
    },
    // Record one refused attempt. Kept to the budget's size, so a flood cannot grow the list.
    failed(kind, addr) {
      const map = failures[kind];
      if (!map) return;
      const k = rateKey(addr), t = now(), recent = (map.get(k) ?? []).filter((x) => t - x < c.failureWindowMs);
      recent.push(t);
      map.set(k, recent.slice(-failureMax[kind]));
    },
    allowPack: (key) => admit(packMsgs, key, c.packs, c.packWindowMs),
    allowPackData: (key) => admit(packDatas, key, c.packData, c.packDataWindowMs),
    allowHealth: (addr) => admit(healthReads, rateKey(addr), c.healthPerMinute, 60_000),
    allowUpload: (addr) => admit(uploads, addr, c.uploads, c.uploadWindowMs),
    allowModelUpload: (addr) => admit(modelUploads, addr, c.modelUploads, c.modelUploadWindowMs),
    // Two windows at once: a report is admitted only if both the minute's and the hour's budget have room (a refusal costs nothing).
    allowFeedback(address) {
      const addr = rateKey(address);
      const t = now(), hour = (feedback.get(addr) ?? []).filter((x) => t - x < 3_600_000);
      const ok = hour.length < c.feedbackPerHour && hour.filter((x) => t - x < 60_000).length < c.feedbackPerMinute;
      if (ok) hour.push(t);
      if (hour.length) feedback.set(addr, hour); else feedback.delete(addr);
      return ok;
    },
    // The whole server's budget for filing issues, hour and day; a refusal costs nothing.
    allowForward() {
      const t = now();
      while (forwards.length && t - forwards[0] >= 86_400_000) forwards.shift();
      if (forwards.length >= c.forwardPerDay || forwards.filter((x) => t - x < 3_600_000).length >= c.forwardPerHour) return false;
      forwards.push(t);
      return true;
    },
    config: c,
    uploadSlot(addr, code) {
      if (uploading.all >= c.uploadsAtOnce) return { refused: "server" };
      if ((uploading.byAddr.get(addr) ?? 0) >= c.addressUploadsAtOnce) return { refused: "address" };
      if ((uploading.byTable.get(code) ?? 0) >= c.tableUploadsAtOnce) return { refused: "table" };
      uploading.all++; bump(uploading.byAddr, addr, 1); bump(uploading.byTable, code, 1);
      let done = false;
      return { release() { if (done) return; done = true; uploading.all--; bump(uploading.byAddr, addr, -1); bump(uploading.byTable, code, -1); } };
    },
    moduleSlot(code) {
      if (moduling.all >= c.modulesAtOnce) return { refused: "server" };
      if ((moduling.byTable.get(code) ?? 0) >= c.tableModulesAtOnce) return { refused: "table" };
      moduling.all++; bump(moduling.byTable, code, 1);
      let done = false;
      return { release() { if (done) return; done = true; moduling.all--; bump(moduling.byTable, code, -1); } };
    },
    importSlot(addr) {
      const a = rateKey(addr);
      if (importing.all >= c.importsAtOnce) return { refused: "server" };
      if ((importing.byAddr.get(a) ?? 0) >= c.addressImportsAtOnce) return { refused: "address" };
      importing.all++; bump(importing.byAddr, a, 1);
      let done = false;
      return { release() { if (done) return; done = true; importing.all--; bump(importing.byAddr, a, -1); } };
    },
    // `deadlineMs`: a module's body has its own (moduleBodyMs); a file's is uploadBodyMs.
    uploadPace(elapsedMs, bytes, deadlineMs = c.uploadBodyMs) {
      if (elapsedMs >= deadlineMs) return "deadline";
      if (elapsedMs >= c.uploadGraceMs && bytes < (elapsedMs / 1000) * c.uploadMinBytesPerSec) return "slow";
      return null;
    },
    allowAssetRead(addr) {
      const t = now(), b = reads.get(addr) ?? { tokens: c.assetReadBurst, last: t };
      b.tokens = Math.min(c.assetReadBurst, b.tokens + ((t - b.last) / 1000) * c.assetReadsPerSecond);
      b.last = t;
      reads.set(addr, b);
      if (b.tokens < 1) return false;
      b.tokens -= 1;
      return true;
    },
    // A token bucket: holds `burst` messages, refills `perSecond` a second.
    messageBucket() {
      let tokens = c.burst, last = now();
      return {
        take() {
          const t = now();
          tokens = Math.min(c.burst, tokens + ((t - last) / 1000) * c.perSecond);
          last = t;
          if (tokens < 1) return false;
          tokens -= 1;
          return true;
        },
      };
    },
    // Forget addresses whose windows have passed, so the maps do not grow for ever.
    sweep() {
      const t = now();
      for (const [map, windowMs] of [[hosts, c.hostWindowMs], [joins, c.joinWindowMs], [uploads, c.uploadWindowMs], [modelUploads, c.modelUploadWindowMs], [packMsgs, c.packWindowMs], [packDatas, c.packDataWindowMs]]) {
        for (const [addr, list] of map) if (!list.some((x) => t - x < windowMs)) map.delete(addr);
      }
      for (const map of Object.values(failures)) for (const [addr, list] of map) if (!list.some((x) => t - x < c.failureWindowMs)) map.delete(addr);
      for (const [addr, list] of healthReads) if (!list.some((x) => t - x < 60_000)) healthReads.delete(addr);
      for (const [addr, list] of feedback) if (!list.some((x) => t - x < 3_600_000)) feedback.delete(addr);
      for (const [addr, b] of reads) if (b.tokens + ((t - b.last) / 1000) * c.assetReadsPerSecond >= c.assetReadBurst) reads.delete(addr);
    },
    stats: () => ({ addresses: open.size, hosts: hosts.size, joins: joins.size }),
    uploadStats: () => ({ uploading: uploading.all, reads: reads.size }),
  };
}

// The key a feedback budget, a failure budget or the count of open connections is kept under: an IPv4 address as it is, an IPv4-mapped IPv6 address (::ffff:a.b.c.d) as that IPv4 address, any other IPv6 address as its /64 (one subscriber holds 2^64 of them).
export function rateKey(addr) {
  const a = String(addr ?? "");
  if (!a.includes(":")) return a;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(a);       // an IPv4 address a dual-stack socket reports as ::ffff:a.b.c.d is that IPv4 address
  if (mapped) return mapped[1];
  const [head, tail = null] = a.split("::");
  const h = head ? head.split(":") : [], t = tail === null ? [] : tail ? tail.split(":") : [];
  const groups = tail === null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  const four = groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16));
  return four.length === 4 ? `${four.join(":")}::/64` : a;
}

// ---------- who is connecting ----------
// The address that per-address limits are keyed on. Safe by default: with no setting the socket's own
// address is used and every forwarding header is ignored, because a client can write whatever it likes
// in x-forwarded-for. Behind a proxy, say how far to trust it:
//   TRUST_PROXY       number of proxies in front of the server that append to x-forwarded-for (default 0).
//                     The Nth entry from the RIGHT is the client; never the leftmost, which the client chose.
//   CLIENT_IP_HEADER  a header the platform sets itself and overwrites (for example x-real-ip). Used in
//                     preference to x-forwarded-for, but only when TRUST_PROXY is above 0.
// Anything that does not parse as an IP address falls back to the socket's address.
export function proxyFromEnv(env = {}) {
  const hops = /^\d{1,2}$/.test(String(env.TRUST_PROXY ?? "").trim()) ? Number(env.TRUST_PROXY) : 0;
  const name = String(env.CLIENT_IP_HEADER ?? "").trim().toLowerCase();
  return { trustProxy: hops, clientIpHeader: /^[a-z0-9-]+$/.test(name) ? name : null };
}

// A valid IPv4 or IPv6 address in a canonical form, or null. IPv4-mapped IPv6 (::ffff:1.2.3.4) becomes
// plain IPv4, so one client is one address whichever way the socket and the proxy wrote it. A port
// ("1.2.3.4:5678", "[::1]:80") is accepted and dropped; a zone ("fe80::1%eth0") is dropped.
export function normaliseAddress(value) {
  let v = String(value ?? "").trim();
  if (!v || v.length > 64) return null;
  const bracket = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(v);
  if (bracket) v = bracket[1];
  else if (/^[\d.]+:\d{1,5}$/.test(v)) v = v.slice(0, v.lastIndexOf(":"));
  v = v.replace(/%[\w.-]+$/, "");
  if (isIP(v) === 0) return null;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(v);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(v);
  if (hex) { const a = parseInt(hex[1], 16), b = parseInt(hex[2], 16); return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`; }
  return isIP(v) === 6 ? v.toLowerCase() : v;
}

// req: anything with .headers and .socket. proxy: the result of proxyFromEnv.
export function clientAddress(req, proxy = {}) {
  const socket = normaliseAddress(req.socket?.remoteAddress) ?? "unknown";
  const hops = proxy.trustProxy ?? 0;
  if (!(hops > 0)) return socket;
  const header = (name) => { const v = req.headers?.[name]; return Array.isArray(v) ? v.join(",") : typeof v === "string" ? v : ""; };
  if (proxy.clientIpHeader) {
    const one = header(proxy.clientIpHeader);
    if (!one.includes(",")) { const a = normaliseAddress(one); if (a) return a; }
    return socket;
  }
  const chain = header("x-forwarded-for").split(",");
  if (chain.length < hops) return socket;                          // fewer entries than trusted proxies: not from our proxy
  return normaliseAddress(chain[chain.length - hops]) ?? socket;
}

// ---------- the proxy check, for /api/health (#662) ----------
// An address a proxy or the host's own network uses rather than a visitor's: private ranges, shared (carrier-grade) space, loopback, link-local.
export function isInternalAddress(a) {
  const v4 = /^(\d{1,3})\.(\d{1,3})\./.exec(a);
  if (v4) {
    const [x, y] = [Number(v4[1]), Number(v4[2])];
    return x === 0 || x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || (x === 169 && y === 254)
      || (x === 198 && (y === 18 || y === 19)) || /^192\.0\.0\./.test(a) || x >= 224;
  }
  return /^(::1?$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i.test(a);
}
// What the server sees for this caller and whether TRUST_PROXY is on: only the caller's own request, nothing about anyone else.
// `note` says in a sentence what it means, so the owner need not read the rest.
export function proxyReport(req, proxy = {}) {
  const socketAddress = normaliseAddress(req.socket?.remoteAddress) ?? "unknown";
  const address = clientAddress(req, proxy);
  const hops = proxy.trustProxy ?? 0, on = hops > 0;
  const hasHeader = (name) => req.headers?.[name] !== undefined;
  const sawForwardedFor = hasHeader("x-forwarded-for");
  let note;
  if (!on && (isInternalAddress(socketAddress) || sawForwardedFor)) note = "TRUST_PROXY is off, but this request came through a proxy: every visitor shares the proxy's address and its limits. Set TRUST_PROXY to 1 (see the README).";
  else if (!on) note = "TRUST_PROXY is off and the request came straight to the server: right for a server with no proxy in front.";
  else if (address === socketAddress) note = "TRUST_PROXY is on, but the server could not read a visitor address from the proxy's header, so it uses the connection's own address. Check the number set for TRUST_PROXY and CLIENT_IP_HEADER.";
  else note = "TRUST_PROXY is on and the address below was read from the proxy's header. If it is your own public address, it is set right.";
  // What the host's own network looks like is shown only to a caller who came through it; a caller who connected straight from the internet is told
  // nothing about how the server is set up beyond whether TRUST_PROXY is on.
  const inside = isInternalAddress(socketAddress);
  return { trustProxy: on, hops, address, sawForwardedFor, ...(inside && { clientIpHeader: proxy.clientIpHeader ?? null, socketAddress }), note };
}
