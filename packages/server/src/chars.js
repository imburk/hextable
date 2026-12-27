// The history a table server keeps of its characters (docs/specs/portable-characters.md, Decisions 3 and 4; stage P3).
//
// `table.chars` is beside the game in the table's save: never in `state`, so in no view, event, export, undo history or journal. tables.js tells
// this module what `apply()` did; it writes the entries, signs blocks of them with the server's key (identity.js) and, after an undo, a redo or a
// rewind, takes back what was signed by appending `revoked`. A block once made is never changed or removed. Nothing here touches the game, and
// nothing here throws into play.
//
//   table.chars[entityId] = { cid, start: { level }, base, n, points, shelf, blocks, in, keys, last, full?, unfit? }
//     points  what is true now, oldest first: { i, fp, lv, e: [entries], seal }. `fp` is the character's facts after the action (lineage.js,
//             factsOf), `lv` the level the history has come to, `seal` that the entries belong in a signed block.
//     shelf   the points an undo took back, for a redo (or the undo of a rewind) to bring back.
//     in      for each block, the points whose entries it holds. A block with a point that no longer stands is owed a `revoked`.
//     full    no more entries are taken (the file's limits); what is signed can still be taken back.
//     unfit   a `revoked` that was owed cannot be appended: no file may be made from this record.
// A record whose id a new character has taken (an undone creation) is kept under `<entityId>~<cid>`.
import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blockHash, blockRules, blockText, entryProblem, factsOf, headOf, leftEntry, LINEAGE_LIMITS, lineageStep, makeBlock, verifyChain, withSignature } from "../../rules/src/lineage.js";
import { OFFICIAL_PUBLIC_KEY } from "./identity.js";

export const MAX_RECORDS = 48;                      // records a table keeps (it holds twelve characters at once)
const MAX_QUIET_POINTS = 200;                       // points with no entries, kept so that an undo can be followed
const SPARE_BLOCKS = 10, SPARE_ENTRIES = 40;        // room left under the file's limits for `revoked`
export const HEADS_FILE = "char-heads.json";
const HEADS_MOST = 20000;

const isRec = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const own = (o, k) => (isRec(o) && Object.hasOwn(o, k) ? o[k] : undefined);

// ---------- the fork check (Decision 4) ----------
// The newest block this server signed for each character id, over all its tables: DATA_DIR/char-heads.json.
export function createHeads({ dir, max = HEADS_MOST, log = (line) => console.error(line) }) {
  const path = join(dir, HEADS_FILE);
  let heads = new Map(), writable = true;
  try { heads = new Map(Object.entries(JSON.parse(readFileSync(path, "utf8")))); }
  catch (err) {
    if (err.code !== "ENOENT") {
      try { if (err.code) throw err; renameSync(path, `${path}.bad`); log(`${HEADS_FILE} was damaged and is set aside as ${HEADS_FILE}.bad.`); }
      catch { writable = false; log(`${HEADS_FILE} could not be read (${String(err.code ?? "damaged")}); it is left as it is.`); }
    }
  }
  return {
    note(cid, n, hash, key) {
      heads.delete(cid); heads.set(cid, [n, hash, key]);
      while (heads.size > max) heads.delete(heads.keys().next().value);
      if (!writable) return;
      try { writeFileSync(`${path}.tmp`, JSON.stringify(Object.fromEntries(heads))); renameSync(`${path}.tmp`, path); }
      catch (err) { log(`${HEADS_FILE} could not be written (${String(err.code ?? "error")}).`); }
    },
    // 'head': the file passes through the newest block; 'elsewhere': it holds blocks of this server's and not that one (an older copy, or another
    // branch: "continued here by another copy"); 'unknown': nothing to say. Ask only of a chain `verifyChain` did not find broken.
    check(file) {
      const h = typeof file?.cid === "string" ? heads.get(file.cid) : undefined;
      if (!Array.isArray(h) || !Array.isArray(file.blocks)) return "unknown";
      const [n, hash, key] = h;
      try { if (file.blocks[n - 1] && blockHash(file.blocks[n - 1]) === hash) return "head"; } catch { /* not the block, then */ }
      return file.blocks.some((b) => b?.key === key) ? "elsewhere" : "unknown";
    },
  };
}

// ---------- the records ----------
// Every character of the game: in the place in play, in a parked one, or held in a creature's pocket dimension.
function pcsOf(state) {
  const out = new Map();
  for (const place of [state, ...Object.values(state?.parked ?? {})]) for (const e of Object.values(place?.entities ?? {})) {
    for (const x of [e, ...Object.values(e?.pocket ?? {})]) if (x?.kind === "pc" && !out.has(x.id)) out.set(x.id, x);
  }
  return out;
}
const count = (lists) => lists.reduce((n, p) => n + p.e.length, 0);
const blockEntries = (r) => r.blocks.reduce((n, b) => n + b.entries.length, 0);
const chainLevel = (r) => r.points.at(-1)?.lv ?? r.start.level;
const lastFp = (r) => r.points.at(-1)?.fp ?? r.base;
const revokedOf = (r) => new Set(r.blocks.flatMap((b) => b.entries.filter((e) => e.kind === "revoked").map((e) => e.n)));
// The numbers of the blocks that still say something.
const liveOf = (r, gone = revokedOf(r)) => r.blocks.map((b, i) => i + 1).filter((n) => !gone.has(n) && r.blocks[n - 1].entries.some((e) => e.kind !== "revoked"));
const owed = (r) => { const standing = new Set(r.points.map((p) => p.i)); return liveOf(r).filter((n) => r.in[n - 1].some((i) => !standing.has(i))); };

export function createCharRecords({ identity, heads = null, now = Date.now, log = (line) => console.error(line) }) {
  const said = new Set();                           // one line for each thing that goes wrong, not one for every action
  const once = (what) => { if (said.size < 200 && !said.has(what)) { said.add(what); log(`Character history: ${what}`); } };
  const safely = (t, fn) => { try { fn(); } catch (err) { once(`table ${t?.code}: not recorded (${String(err?.name)}: ${String(err?.message).slice(0, 160)})`); } };
  const recordsOf = (t) => { if (t.chars === undefined) return {}; if (isRec(t.chars)) return t.chars; once(`table ${t.code}: its records are damaged and are left as they are`); return null; };

  function open(t, id, facts, level) {
    const chars = recordsOf(t);
    if (!chars) return null;
    const keys = Object.keys(chars);
    if (keys.length >= MAX_RECORDS) {
      const spare = keys.find((k) => k.includes("~") && !chars[k].blocks.length) ?? keys.find((k) => !chars[k].blocks.length);
      if (spare === undefined) { once(`table ${t.code}: ${MAX_RECORDS} records are kept; no more characters are recorded`); return null; }
      delete chars[spare];
    }
    t.chars = chars;
    return (chars[id] = { cid: randomBytes(16).toString("base64url"), start: { level }, base: facts, n: 0, points: [], shelf: [], blocks: [], in: [], keys: {}, last: null });
  }
  function retire(t, id) {
    const r = t.chars[id];
    if (r.blocks.length) t.chars[`${id}~${r.cid}`] = r;
    delete t.chars[id];
  }

  // One more point: what the character is now, and the entries that brought it there. `before`: its level and XP before the action.
  function add(r, fp, entries, before, seal) {
    let level = chainLevel(r), e = entries;
    const has = r.points.some((p) => p.e.length);
    if (e.length) {
      if (e[0].kind === "born" && has) e = [{ kind: "reset", from: level, to: e[0].level, basis: "dm" }, ...e.slice(1)];
      else if (!has && e[0].kind !== "born" && e[0].kind !== "joined" && before) e = [{ kind: "joined", level: before.level, xp: before.xp, from: "none", adjusted: 0 }, ...e];
      else if (has && before && before.level !== level) e = [{ kind: "reset", from: level, to: before.level, basis: "dm" }, ...e];          // a change nothing recorded
      if (!has && !r.blocks.length && (e[0].kind === "born" || e[0].kind === "joined")) r.start.level = e[0].level;
      e = e.filter((x) => !entryProblem(x) || (once(`an entry of kind "${x.kind}" could not be written`), false));
      if (r.full || count(r.points) + count(r.shelf) + e.length > LINEAGE_LIMITS.entries - SPARE_ENTRIES) { r.full = true; e = []; }
    }
    for (const x of e) level = x.kind === "born" || x.kind === "joined" ? x.level : x.kind === "levelUp" || x.kind === "reset" ? x.to : level;
    r.points.push({ i: ++r.n, fp, lv: level, e, seal: seal && e.length > 0 });
    const quiet = r.points.filter((p) => !p.e.length);
    if (quiet.length > MAX_QUIET_POINTS) r.points.splice(r.points.indexOf(quiet[0]), 1);
  }

  // ---------- sealing ----------
  // A signed block after the last. False when it did not fit; throws when it could not be made or signed, leaving the record as it was.
  function append(t, r, entries, head, ids, revoking) {
    const spare = revoking ? 0 : 1;
    if (r.blocks.length + 1 > LINEAGE_LIMITS.blocks - spare * SPARE_BLOCKS || blockEntries(r) + entries.length > LINEAGE_LIMITS.entries - spare * SPARE_ENTRIES
      || (!Object.hasOwn(r.keys, identity.keyId) && Object.keys(r.keys).length >= LINEAGE_LIMITS.keys)) return false;
    t.tid ??= randomBytes(9).toString("base64url");
    const block = makeBlock({ cid: r.cid, prev: r.blocks.at(-1) ?? null, tid: t.tid, dm: null, at: new Date(now()).toISOString().slice(0, 10), keyId: identity.keyId, entries, head, rules: blockRules(t.state?.settings) });
    const signed = withSignature(block, identity.sign(blockText(block)));
    r.blocks.push(signed); r.in.push(ids); r.keys[identity.keyId] = identity.publicKey;
    heads?.note(r.cid, signed.n, blockHash(signed), identity.keyId);
    return true;
  }
  // Bring the signed blocks up to what stands: first take back what no longer does, then sign what is waiting for a block. Without a key both wait.
  function settle(t, r) {
    if (!identity?.keyId || r.unfit) return;
    const bad = owed(r);
    if (bad.length) {
      const L = bad[0], back = liveOf(r).filter((n) => n >= L);
      if (back.some((n) => r.blocks[n - 1].key !== identity.keyId)) { r.unfit = "a block to take back was signed with an earlier key"; return once(`table ${t.code}: ${r.unfit}`); }
      const first = r.blocks[0].entries[0];
      const prev = L > 1 ? r.blocks[L - 2].head : { level: first.kind === "born" ? first.level : r.start.level, xp: 0, sheetHash: r.blocks[0].head.sheetHash };
      const head = r.last?.level === prev.level ? { ...r.last } : { ...prev };
      if (!append(t, r, back.map((n) => ({ kind: "revoked", n })), head, [], true)) { r.unfit = "there is no room left to take a block back"; return once(`table ${t.code}: ${r.unfit}`); }
    }
    const covered = new Set(liveOf(r).flatMap((n) => r.in[n - 1]));
    const waiting = r.points.filter((p) => p.e.length && !covered.has(p.i));
    if (!waiting.some((p) => p.seal) || !r.last) return;
    const born = r.blocks[0]?.entries[0]?.kind === "born";              // said once, in the first block, revoked or not
    const entries = waiting.flatMap((p) => p.e).filter((e) => !(born && e.kind === "born"));
    if (!entries.length) return;
    if (!append(t, r, entries, { ...r.last, level: chainLevel(r) }, waiting.map((p) => p.i), false)) { r.full = true; return once(`table ${t.code}: a history is full; nothing more is signed for it`); }
    for (const p of waiting) p.seal = true;
  }
  const settleAll = (t) => { for (const r of Object.values(recordsOf(t) ?? {})) safely(t, () => settle(t, r)); };

  // ---------- what tables.js tells ----------
  // An accepted action: `before` the game as it was (history.js, mark), `events` what `apply` returned. `redoGone`: the DM's redo list is empty.
  function acted(t, before, events, { redoGone = false } = {}) {
    safely(t, () => {
      const chars = recordsOf(t);
      if (!chars) return;
      if (redoGone) for (const r of Object.values(chars)) if (isRec(r)) r.shelf = [];
      const was = pcsOf(before), is = pcsOf(t.state);
      const conclusion = events.some((e) => e?.type === "conclusion");
      for (const id of new Set([...was.keys(), ...is.keys()])) safely(t, () => {
        const b = was.get(id) ?? null, a = is.get(id) ?? null;
        if (!b && a && own(t.chars, id)) retire(t, id);
        let r = own(t.chars, id);
        if (!r && !a?.sheet) return;                   // no record is begun for a character that leaves or has no sheet
        const fb = factsOf(b), fa = factsOf(a);
        let entries = [];
        if (a?.sheet) entries = !b && events.some((e) => e?.type === "admitted" && e.id === id) ? [{ kind: "joined", level: fa.level, xp: fa.xp, from: "none", adjusted: 0 }]
          : lineageStep({ before: b, after: a, events });
        else if (!a && b?.sheet && r) entries = [leftEntry(b)];
        if (!entries.length && fb.key === fa.key) return;
        r ??= open(t, id, fb.key, (a?.sheet ? fa : fb).level ?? 1);
        if (!r) return;
        if (a?.sheet || b?.sheet) r.last = headOf(a?.sheet ? a : b);
        if (lastFp(r) !== fb.key) add(r, fb.key, [], null, false);       // something changed it that was not told here
        const seal = entries.some((e) => e.kind === "joined" || e.kind === "levelUp" || e.kind === "left") || (conclusion && entries.some((e) => e.kind === "xp" || e.kind === "item"));
        add(r, fa.key, entries, b?.sheet ? fb : null, seal);
      });
      settleAll(t);
    });
  }
  // The DM's undo, redo or rewind: `before` the game as it was, the table's now what it was put back to. `forward`: a redo, or the undo of a rewind.
  // The points are moved to where the character's facts are again; `settle` appends the `revoked` blocks, and signs again what still stands.
  function moved(t, before, { forward = false, rewind = false } = {}) {
    safely(t, () => {
      const chars = recordsOf(t);
      if (!chars) return;
      const was = pcsOf(before), is = pcsOf(t.state);
      for (const [id, r] of Object.entries(chars)) safely(t, () => {
        if (rewind) r.shelf = [];                                        // a rewind empties the redo list
        if (id.includes("~")) return;
        const cur = factsOf(is.get(id) ?? null).key;
        if (is.get(id)?.sheet) r.last = headOf(is.get(id));
        if (factsOf(was.get(id) ?? null).key === cur) return;
        let back = r.points.findLastIndex((p) => p.fp === cur);
        const known = back >= 0 || r.base === cur, ahead = r.shelf.findIndex((p) => p.fp === cur);
        if (ahead >= 0 && (forward || !known)) r.points.push(...r.shelf.splice(0, ahead + 1));
        else if (known || !forward) r.shelf.unshift(...r.points.splice(back + 1));       // not known at all: from before the record began
      });
      settleAll(t);
    });
  }
  // A player (their member id) left the table for good: the histories of their characters say so. Asked before the characters are released.
  function left(t, user) {
    safely(t, () => {
      for (const [id, c] of pcsOf(t.state)) if (c.owner === user) safely(t, () => {
        const r = own(recordsOf(t), id);
        if (!c.sheet || !r) return;
        r.last = headOf(c);
        const f = factsOf(c);
        add(r, f.key, [leftEntry(c)], f, true);
      });
      settleAll(t);
    });
  }

  // What a file of this character would carry from this table: { cid, blocks, keys }, or null when there is none that tells the truth (nothing
  // signed, or a block that is owed a `revoked` it has not got). For the owner or the DM alone (P5, P9): never for another player.
  function fileFields(t, id) {
    const r = own(t.chars, id);
    if (!r || !r.blocks.length || r.unfit || owed(r).length) return null;
    return structuredClone({ cid: r.cid, blocks: r.blocks, keys: r.keys });
  }
  // What this server makes of an arriving file: `verifyChain` with its own key and the official one, and whether another copy went on from here.
  async function judge(file, { trusted = [], content = null } = {}) {
    const r = await verifyChain(file, { trusted, content, own: identity?.keyId ?? null, official: OFFICIAL_PUBLIC_KEY || null });
    return { ...r, continued: r.verdict !== "broken" && heads?.check(file) === "elsewhere" };
  }

  return { acted, moved, left, fileFields, judge };
}
