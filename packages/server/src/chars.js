// The history a table server keeps of its characters (docs/specs/portable-characters.md, Decisions 3 and 4; stage P3).
//
// `table.chars` is beside the game in the table's save: never in `state`, so in no view, event, export, undo history or journal. tables.js tells
// this module what `apply()` did; it writes the entries, signs blocks of them with the server's key (identity.js) and, after an undo, a redo or a
// rewind, takes back what was signed by appending `revoked`. A block once made is never changed or removed. Nothing here touches the game, and
// nothing here throws into play.
//
//   table.chars[entityId] = { cid, start: { level }, base, n, head, points, blocks, in, keys, last, full?, unfit? }
//     points  a tree of what has happened, by number: { i, p, fp, lv, e: [entries], seal, o? }. `p` is the point before (0: none), `fp` the
//             character's facts after the action (lineage.js, factsOf), `lv` the level the history had come to, `seal` that the entries belong in a
//             signed block, `o` that the point is outside the undo history (a player who left) and is carried along when the DM goes back.
//     head    the point the game is at. What truly stands is the way from the first point to it, and nothing else.
//     in      for each block, the points whose entries it holds. A block with a point that no longer stands is owed a `revoked`.
//     full    a block did not fit (the file's limits); what is signed can still be taken back.
//     unfit   a `revoked` that was owed cannot be appended: no file may be made from this record.
// A record whose id a new character has taken (an undone creation) is kept under `<entityId>~<cid>`.
// A character a file brought (`bring`) goes on under the file's `cid`: its blocks and their keys come first (`carried` of them, never taken back, their `in`
// empty), and this server's next block follows the last by number and hash. `arrived` is what `joined` says of it, `ref` its own name in the undo history (two
// records may then hold one `cid`), `seq` which of them came later: the later one that stands has the history, and no file is made from the earlier.
//
// Where a game is in its history is a position, not a set of facts: the same facts can follow from different things. tables.js hands each step of the
// DM's undo history `at(table)`, the heads before the action (history.js keeps it as `ref`), and an undo, a redo or a rewind hands back the heads of
// the state it went to (`moved`). The facts are only the check on that: where they disagree, the way is cut back to where they agree.
import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blockHash, blockRules, blockText, entryProblem, factsOf, headOf, leftEntry, LINEAGE_LIMITS, lineageStep, makeBlock, verifyChain, withSignature } from "../../rules/src/lineage.js";
import { OFFICIAL_PUBLIC_KEY } from "./identity.js";

export const MAX_RECORDS = 48;                      // records a table keeps (it holds twelve characters at once)
const SPARE_BLOCKS = 10, SPARE_ENTRIES = 40;        // room left under the file's limits for `revoked`
const ITEM_ENTRIES = 100, ITEM_BLOCKS = 30;         // room left beyond that for levels and XP: things bought, sold and used stop being written first
const HISTORY_BYTES = 76_000, REVOKE_BYTES = 80_000; // the blocks as text: the sheet and the rest must still fit the file's 96 KB
export const HEADS_FILE = "char-heads.json";
const HEADS_MOST = 20000;
// The operator's list of servers trusted at every table (Decision 4, question 12): DATA_DIR/TRUSTED_KEYS, one `<key id> <name>` a line, `#` for a comment.
export const TRUSTED_FILE = "TRUSTED_KEYS";
const TRUSTED_MOST = 200, TRUSTED_BYTES = 64 * 1024, TRUSTED_NAME = 40;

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

// The operator's list, read at start-up: a Map of key id to name ("" for none). A file that cannot be read, or has any line that is not one of these, is
// ignored whole with one log line: half a list is not what its writer meant.
export function readTrusted({ dir, log = (line) => console.error(line) }) {
  const out = new Map();
  try {
    const path = join(dir, TRUSTED_FILE), stat = statSync(path);
    if (!stat.isFile() || stat.size > TRUSTED_BYTES) throw new Error("not a file of that size");
    for (const [i, raw] of readFileSync(path, "utf8").split("\n").entries()) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const m = /^([0-9a-f]{16})(?:\s+([^\p{C}]+))?$/u.exec(line);
      if (!m || out.size >= TRUSTED_MOST) throw new Error(`line ${i + 1}`);
      out.set(m[1], (m[2] ?? "").slice(0, TRUSTED_NAME));
    }
  } catch (err) {
    if (err.code !== "ENOENT") log(`${TRUSTED_FILE} is ignored: it is damaged or cannot be read (${String(err.code ?? err.message)}).`);
    return new Map();
  }
  return out;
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
const count = (points) => points.reduce((n, p) => n + p.e.length, 0);
const blockEntries = (r) => r.blocks.reduce((n, b) => n + b.entries.length, 0);
const pointAt = (r, i) => own(r.points, i);
// The way from the first point to `head`, oldest first. It ends whatever a damaged record links to.
function pathOf(r, head = r.head) {
  const out = [], seen = new Set();
  for (let p = pointAt(r, head); p && !seen.has(p); p = pointAt(r, p.p)) { seen.add(p); out.push(p); }
  return out.reverse();
}
const chainLevel = (r) => pointAt(r, r.head)?.lv ?? r.start.level;
const lastFp = (r) => pointAt(r, r.head)?.fp ?? r.base;
const isItem = (e) => e.kind === "item";
const revokedOf = (r) => new Set(r.blocks.flatMap((b) => b.entries.filter((e) => e.kind === "revoked").map((e) => e.n)));
// The numbers of the blocks that still say something.
const liveOf = (r, gone = revokedOf(r)) => r.blocks.map((b, i) => i + 1).filter((n) => !gone.has(n) && r.blocks[n - 1].entries.some((e) => e.kind !== "revoked"));
const refOf = (r) => r.ref ?? r.cid;
// A later arrival of the same character stands: the history went on with it.
const passed = (t, r) => Object.values(t.chars).some((o) => o !== r && o.cid === r.cid && o.head && (o.seq ?? 0) > (r.seq ?? 0));
const keysOf = (blocks, keys) => Object.fromEntries(blocks.map((b) => [b.key, keys[b.key]]));
const joinedOf = (r, at) => ({ kind: "joined", level: at.level, xp: at.xp, from: r.arrived?.from ?? "none", adjusted: r.arrived?.adjusted ?? 0, ...(r.arrived?.fork && { fork: r.arrived.fork }) });
const owed = (r) => { const standing = new Set(pathOf(r).map((p) => p.i)); return liveOf(r).filter((n) => r.in[n - 1].some((i) => !standing.has(i))); };

export function createCharRecords({ identity, heads = null, operator = new Map(), now = Date.now, log = (line) => console.error(line) }) {
  let held = null;                                  // the heads noted since `holdHeads`, not yet told
  const note = (...block) => { if (held) held.push(block); else heads?.note(...block); };
  // For a step that may be taken back (the send-off, whose table may fail to be written): call the answer with true to keep the heads noted since, false to drop them.
  function holdHeads() {
    held = [];
    return (ok) => { const blocks = held ?? []; held = null; if (ok) for (const b of blocks) heads?.note(...b); };
  }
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
    return (chars[id] = { cid: randomBytes(16).toString("base64url"), start: { level }, base: facts, n: 0, head: 0, points: {}, blocks: [], in: [], keys: {}, last: null });
  }
  function retire(t, id) {
    const r = t.chars[id];
    if (r.blocks.length || Object.keys(r.points).length) t.chars[`${id}~${refOf(r)}`] = r;
    delete t.chars[id];
  }

  // The new record `r` of character `id` is the one `file` brought. The file is one `verifyChain` did not find broken: its blocks are kept as they are, signed by
  // whoever signed them, and vouched for by nobody. Where a player here already plays that id, this one is a fork: a new id, a chain of its own.
  function bring(t, id, r, { file, from = "none", adjusted = 0 }) {
    r.arrived = { from, adjusted };
    r.ref = randomBytes(12).toString("base64url");
    const played = new Set([...pcsOf(t.state).values()].filter((c) => c.owner && c.id !== id).map((c) => c.id));
    if (Object.entries(t.chars).some(([key, o]) => o !== r && o.cid === file.cid && o.head && played.has(key))) { r.arrived.fork = file.cid; return; }
    r.seq = 1 + Math.max(0, ...Object.values(t.chars).map((o) => o.seq ?? 0));
    r.cid = file.cid;
    r.blocks = structuredClone(file.blocks ?? []);
    r.in = r.blocks.map(() => []);
    r.keys = keysOf(r.blocks, file.keys ?? {});
    r.carried = r.blocks.length;
  }

  // One more point after the head: what the character is now, and the entries that brought it there. `before`: its level and XP before the action.
  // `outside`: true for a new point that no undo takes back, or the number that one carried along was first made under.
  function add(r, fp, entries, before, seal, outside) {
    const path = pathOf(r);
    let level = chainLevel(r), e = entries;
    const has = path.some((p) => p.e.length);
    if (e.length) {
      if (e[0].kind === "born" && has) e = [{ kind: "reset", from: level, to: e[0].level, basis: "dm" }, ...e.slice(1)];
      else if (!has && e[0].kind !== "born" && e[0].kind !== "joined" && before) e = [joinedOf(r, before), ...e];
      else if (has && before && before.level !== level) e = [{ kind: "reset", from: level, to: before.level, basis: "dm" }, ...e];          // a change nothing recorded
      if (!has && !r.blocks.length && (e[0].kind === "born" || e[0].kind === "joined")) r.start.level = e[0].level;
      e = e.filter((x) => !entryProblem(x) || (once(`an entry of kind "${x.kind}" could not be written`), false));
      const held = count(path), most = LINEAGE_LIMITS.entries - SPARE_ENTRIES;
      if (held + e.length > most - ITEM_ENTRIES) e = e.filter((x) => !isItem(x));
      if (held + e.length > most) { r.full = true; e = []; }
    }
    for (const x of e) level = x.kind === "born" || x.kind === "joined" ? x.level : x.kind === "levelUp" || x.kind === "reset" ? x.to : level;
    const i = ++r.n;
    r.points[i] = { i, p: r.head, fp, lv: level, e, seal: seal && e.length > 0, ...(outside !== undefined && { o: outside === true ? i : outside }) };
    r.head = i;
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
    if (JSON.stringify([...r.blocks, signed]).length > (revoking ? REVOKE_BYTES : HISTORY_BYTES)) return false;
    r.blocks.push(signed); r.in.push(ids); r.keys[identity.keyId] = identity.publicKey;
    note(r.cid, signed.n, blockHash(signed), identity.keyId);
    return true;
  }
  // Bring the signed blocks up to what stands: first take back what no longer does, then sign what is waiting for a block. Without a key both wait.
  function settle(t, r) {
    if (!identity?.keyId || r.unfit || passed(t, r)) return;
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
    const waiting = pathOf(r).filter((p) => p.e.length && !covered.has(p.i));
    if (!waiting.some((p) => p.seal) || !r.last) return;
    const born = r.blocks[0]?.entries[0]?.kind === "born";              // said once, in the first block, revoked or not
    let entries = waiting.flatMap((p) => p.e).filter((e) => !(born && e.kind === "born"));
    if (blockEntries(r) + entries.length > LINEAGE_LIMITS.entries - SPARE_ENTRIES - ITEM_ENTRIES) entries = entries.filter((e) => !isItem(e));
    if (!entries.length || (entries.every(isItem) && r.blocks.length >= ITEM_BLOCKS)) return;
    if (!append(t, r, entries, { ...r.last, level: chainLevel(r) }, waiting.map((p) => p.i), false)) { r.full = true; return once(`table ${t.code}: a history is full; nothing more is signed for it`); }
    for (const p of waiting) p.seal = true;
  }
  const settleAll = (t) => { for (const r of Object.values(recordsOf(t) ?? {})) safely(t, () => settle(t, r)); };

  // ---------- what tables.js tells ----------
  // Where the histories stand: the head of each, by character id; undefined when none has one. For the undo history to keep.
  function at(t) {
    const out = {};
    safely(t, () => { for (const r of Object.values(recordsOf(t) ?? {})) if (r?.head) out[refOf(r)] = r.head; });
    return Object.keys(out).length ? out : undefined;
  }
  // Drop the points nothing can come back to: `refs` are the places the undo history still holds (`history.refs()`).
  function keep(t, refs = []) {
    safely(t, () => {
      for (const [key, r] of Object.entries(recordsOf(t) ?? {})) safely(t, () => {
        const heads = new Set([r.head, ...refs.map((x) => own(x, refOf(r)))]);
        const needed = (p) => heads.has(p.i) || p.e.length > 0 || p.o !== undefined;
        const live = new Set();
        for (const h of heads) for (let p = pointAt(r, h); p && !live.has(p); p = pointAt(r, p.p)) live.add(p);
        for (const p of live) {                       // a point that says nothing and that nothing goes back to is stepped over
          if (!needed(p)) continue;
          let q = pointAt(r, p.p);
          for (const seen = new Set(); q && !needed(q) && !seen.has(q); q = pointAt(r, q.p)) seen.add(q);
          p.p = q?.i ?? 0;
        }
        for (const [i, p] of Object.entries(r.points)) if (!live.has(p) || !needed(p)) delete r.points[i];
        if (key.includes("~") && !r.blocks.length && !Object.keys(r.points).length) delete t.chars[key];
      });
    });
  }
  // An accepted action: `before` the game as it was (history.js, mark), `events` what `apply` returned, `arrival` the file an `admit` brought in (`bring`).
  function acted(t, before, events, arrival = null) {
    safely(t, () => {
      const chars = recordsOf(t);
      if (!chars) return;
      const was = pcsOf(before), is = pcsOf(t.state);
      const conclusion = events.some((e) => e?.type === "conclusion");
      for (const id of new Set([...was.keys(), ...is.keys()])) safely(t, () => {
        const b = was.get(id) ?? null, a = is.get(id) ?? null;
        if (!b && a && own(t.chars, id)) retire(t, id);
        let r = own(t.chars, id);
        if (!r && !a?.sheet) return;                   // no record is begun for a character that leaves or has no sheet
        const fb = factsOf(b), fa = factsOf(a);
        const admitted = !b && !!a?.sheet && events.some((e) => e?.type === "admitted" && e.id === id);
        let entries = [];
        if (a?.sheet) entries = admitted ? [{ kind: "joined" }] : lineageStep({ before: b, after: a, events });
        else if (!a && b?.sheet && r) entries = [leftEntry(b)];
        if (!entries.length && fb.key === fa.key) return;
        r ??= open(t, id, fb.key, (a?.sheet ? fa : fb).level ?? 1);
        if (!r) return;
        if (admitted) { if (arrival) bring(t, id, r, arrival); entries = [joinedOf(r, fa)]; }
        if (a?.sheet || b?.sheet) r.last = headOf(a?.sheet ? a : b);
        if (lastFp(r) !== fb.key) add(r, fb.key, [], null, false);       // something changed it that was not told here
        const seal = entries.some((e) => e.kind === "joined" || e.kind === "levelUp" || e.kind === "left") || (conclusion && entries.some((e) => e.kind === "xp" || e.kind === "item"));
        add(r, fa.key, entries, b?.sheet ? fb : null, seal);
      });
      settleAll(t);
    });
  }
  // What no undo takes back, carried to where the head now is: a player who left has left. `p` is the point as it was made. Its figures are only ever
  // the character's own: where the game went back past the character itself (its admission undone or rewound) there are none to give, so nothing is
  // said, and the redo (or the undo of the rewind) that brings the character back brings the entry with it.
  function carry(r, p, c) {
    if (!c?.sheet) return;
    const f = factsOf(c), said = leftEntry(c);
    const same = !p.e.length || JSON.stringify(p.e.at(-1)) === JSON.stringify(said);      // coins are no fact of a point: looked at on their own
    if (p.p === r.head && p.fp === f.key && same) r.head = p.i;          // nothing under it changed: the point itself stands
    else add(r, f.key, [said], f, true, p.o);                            // said again, with what the character has now
  }
  // The DM's undo, redo or rewind has happened: `ref` is where the histories stood in the state the game went to, `refs` what the history now holds.
  // Each head moves there; `settle` appends the `revoked` blocks, and signs again what still stands.
  function moved(t, ref, refs = []) {
    safely(t, () => {
      const chars = recordsOf(t);
      if (!chars) return;
      const is = pcsOf(t.state);
      const target = (r) => { const i = own(ref, refOf(r)); return Number.isInteger(i) && pointAt(r, i) ? i : 0; };
      const lost = (r) => { r.unfit = "the game does not match its record"; once(`table ${t.code}: ${r.unfit}`); };
      // Under an id that has had two characters, the one that stands after this is the id's record.
      for (const key of Object.keys(chars)) safely(t, () => {
        const r = chars[key], [id, cid] = key.split("~");
        if (cid === undefined || !target(r)) return;
        const now = own(chars, id);
        if (now && target(now)) return;
        delete chars[key];
        if (now) chars[`${id}~${now.cid}`] = now;
        chars[id] = r;
      });
      for (const [key, r] of Object.entries(chars)) safely(t, () => {
        const current = !key.includes("~"), c = current ? is.get(key) ?? null : null;
        if (c?.sheet) r.last = headOf(c);
        let head = target(r);
        if (own(ref, refOf(r)) !== undefined && !head) return lost(r);                // the point the game went to is not in the record
        if (head === r.head) return;
        if (current && head) {                                                      // the facts are the check
          const fp = factsOf(c).key, agrees = pathOf(r, head).findLast((p) => p.fp === fp);
          if (!agrees && r.base !== fp) return lost(r);                             // nowhere on the way: nothing is known, so nothing is signed
          head = agrees?.i ?? 0;
        }
        const outside = pathOf(r).filter((p) => p.o !== undefined);
        r.head = head;
        const there = new Set(pathOf(r).map((p) => p.o));
        for (const p of outside) if (!there.has(p.o)) carry(r, p, c);
      });
      settleAll(t);
    });
    keep(t, refs);
  }
  // A player (their member id) left the table for good: the histories of their characters say so. Asked before the characters are released.
  function left(t, user) {
    safely(t, () => {
      for (const [id, c] of pcsOf(t.state)) if (c.owner === user) safely(t, () => {
        const r = own(recordsOf(t), id);
        if (!c.sheet || !r) return;
        r.last = headOf(c);
        const f = factsOf(c);
        add(r, f.key, [leftEntry(c)], f, true, true);
      });
      settleAll(t);
    });
  }

  // What a record says stands: `signed` in blocks no `revoked` has taken back, `waiting` for one. For the DM's eyes and for tests.
  function standing(t, id) {
    const r = own(t.chars, id);
    if (!r) return { signed: [], waiting: [] };
    const live = liveOf(r), covered = new Set(live.flatMap((n) => r.in[n - 1]));
    return structuredClone({ signed: live.flatMap((n) => r.blocks[n - 1].entries), waiting: pathOf(r).filter((p) => !covered.has(p.i)).flatMap((p) => p.e) });
  }

  // What a file of this character would carry from this table: { cid, blocks, keys }, or null. For the owner or the DM alone (P5, P9): never for another player.
  // One a file brought keeps its id whatever happens here, with the blocks it came with when this table's part cannot be vouched for (nothing signed, or a
  // `revoked` owed). One made here has a file only when its record tells the truth. Null too when the history went on with a later arrival of it.
  function fileFields(t, id) {
    const r = own(t.chars, id);
    if (!r || passed(t, r)) return null;
    const sound = !r.unfit && !owed(r).length;
    if (!r.ref && (!r.blocks.length || !sound)) return null;
    const blocks = sound ? r.blocks : r.blocks.slice(0, r.carried ?? 0);
    return structuredClone({ cid: r.cid, blocks, keys: keysOf(blocks, r.keys) });
  }
  // What this server makes of an arriving file: `verifyChain` with its own key and the official one, and whether another copy went on from here.
  async function judge(file, { trusted = [], content = null } = {}) {
    const r = await verifyChain(file, { trusted: [...operator.keys(), ...trusted], content, own: identity?.keyId ?? null, official: OFFICIAL_PUBLIC_KEY || null });
    return { ...r, continued: r.verdict !== "broken" && heads?.check(file) === "elsewhere" };
  }

  // The name the operator's list gives a key ("" for none), or null when the key is not on it.
  const listed = (keyId) => operator.get(keyId) ?? null;

  return { at, keep, acted, moved, left, standing, fileFields, holdHeads, judge, listed };
}
