// Opening a saved table as a new one (docs/specs/dm-desks.md, "Opening a saved table"; #1818).
//
//   POST /table-import          the file the DM's "Export table" saved, as it is (application/json). The sender needs no seat: they become the DM of a NEW table.
//     headers   X-Hextable-Desk   the sender's desk key, if the browser holds one (never in the URL); the new table joins that desk, or a desk is made for it, as `host` does
//               X-Hextable-Name   the DM's name at the new table (URL-encoded, as `host`'s `name`)
//               X-Hextable-File   the file's name, URL-encoded, for the sentence "Opened from <name>"
//     -> 201 { code, token, userId, name, deskKey?, from, savedOn, notice, notes: [sentence], left: [{ name, why }] }   the page then sits down with `{t:"resume", code, token}`
//     -> 400 not a saved table (empty, not JSON, not the right shape)    -> 403 origin, or a desk key that is not recognised
//     -> 404 a path with more after it, 405, 408 too slow, 413 too large, 415 not JSON, 429 too many, 503 full: as the other upload routes answer them
//     -> 422 { error, reason? } the file is refused (reason "newer": a state version or a part this server does not know), with the sentence to show; nothing was made
//     -> 507 the server has no room for the pictures
//
// Why HTTP and not a frame: an export is up to about 56 MB (24 MiB of pictures as 32 MiB of base64, a 4 MiB world pack, the packs and the game), and a
// connection's frame is at most 4 MiB for a DM and 8 KiB before one is seated. The route is the way the adventure modules arrive (adventure-http.js): the
// body is counted as it comes, held to a deadline and a minimum rate, and parsed once, when all of it is here.
//
// THE FILE IS UNTRUSTED. In order, and a refusal at any step makes nothing:
//   1  who and how often: a page of this site (Origin), a desk key that is known (the failure budget of the desk messages), room on the server, the hosting
//      budget (`limits.allowHost`: the same five an hour as `host`), and a few bodies being read at once, one per address;
//   2  the size, from Content-Length before a byte is read and again as the bytes come (`importBytes`); the pace of the body;
//   3  the bytes SCANNED first (`scanRaw`: values, fields and nesting counted outside strings, in turns of the event loop, refused before a parse), then parsed
//      ONCE; closed top-level keys; no key anywhere that is `__proto__`, `constructor` or `prototype`; the game's own size (`importStateBytes`) taken from its JSON
//      (`readSaved`, here); the game COUNTED (`weigh`: creatures, tiles, parked places, effects, the timeline, each creature's shape) before the rules see it;
//   A module's picture is not in the file: the export's note names each one the game shows by id and SHA-256 (`integrity.shown`). The game keeps
//      those names, the table waits for bytes with that hash (assets.js `expect`), and until they come nobody is sent the name (`withoutPictures`).
//   4  the pictures (`readPictures`, here): each is decoded from base64 strictly, its type read from its bytes (`sniff`), its size and SHA-256 checked; one that is
//      too large, over the table's count or room, damaged or not a picture is LEFT OUT and named, never stored;
//   5  the rest (tables.js `openSaved`, where the rules are read): the state version, the packs through the loader a DM's upload goes through, the world
//      through `loadWorld`, the state through `migrate` and the map linter, and a try on a copy (views, a step, a fight and a turn through apply()), each step within a time, all before the
//      pictures are stored, a desk joined or the table exists. Any throw, a version this server does not know or a wrong shape is a plain refusal.
// Nothing of the file's members, tokens, owner, desk, reseat codes, invitations or undo history is read: an export has none, and a part this code does not
// name is a refusal. The dice get a new key.
//
// This file reads no rules (packs.test.js: only tables.js may), so what needs the rules is done in tables.js.
import { createHash } from "node:crypto";
import { ID, sniff } from "./assets.js";
import { LIMIT_MESSAGE } from "./limits.js";

export const IMPORT_PATH = "/table-import";
export const DESK_HEADER = "x-hextable-desk";
export const NAME_HEADER = "x-hextable-name";
export const FILE_HEADER = "x-hextable-file";
// What the file may have at its top: the export's own parts (tables.js `export`).
export const TOP_KEYS = Object.freeze(["code", "exportedAt", "state", "integrity", "packs", "homebrew", "world", "assets", "assetsSkipped", "assetLimit", "modelPack", "came"]);
// 24 MiB of pictures as base64 (32 MiB), a 4 MiB world pack, four packs of 256 KB, the game (IMPORT_STATE_BYTES) and the notes: under 64 MiB.
export const IMPORT_BYTES = 64 * 1024 * 1024;
export const IMPORT_STATE_BYTES = 6 * 1024 * 1024;
export const IMPORT_VALUES = 1_200_000;            // JSON values in the file, counted from the bytes before it is parsed (`scanRaw`: each `[`, `{` and `,` outside a string); a picture's text is none. A table of 500 creatures and 5,000 timeline entries is about 164,000
export const IMPORT_KEYS = 400_000;               // fields of records (each `:` outside a string): a record of very many distinct fields is slow to parse (400,000 of them 0.3 s with the walk after, 1.5 million 1.5 s); a long campaign has about 230,000 (500 creatures of 150 fields, 40,000 tiles, 5,000 timeline entries, a world)
export const IMPORT_DEPTH = 48;
export const MAX_FILE_PICTURES = 1000;             // records read from the file at all; the table keeps at most `tableAssets` of them
export const MAX_SHOWN = 2000;                     // module pictures the export's note may name (a table keeps at most `tableModuleFiles`)
// A name every object has (`toString`, `hasOwnProperty`, `__proto__`, `constructor`, ...) is no key of a saved table: the engine looks creatures and the like up by key (#1401, DEBT T176).
const BAD_KEYS = { has: (k) => k === "prototype" || Reflect.has(Object.prototype, k) };
const isRec = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const mb = (n) => `${Math.floor(n / 1048576 * 10) / 10} MB`;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
// A one-pixel picture a world's picture stands for while the world is checked, when the file does not hold the picture itself.
export const PLACEHOLDER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

// A name the page may show: no control characters, nothing that is markup, at most `most` letters.
export const cleanLabel = (v, most = 80, fallback = "") => String(v ?? "").replace(/[\u0000-\u001f\u007f<>"'`\\/]/g, "").trim().slice(0, most) || fallback;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// "15 December 2026" from the date the file says; null when it is not one. The text of the file is never shown, only this.
export function savedOn(exportedAt) {
  if (typeof exportedAt !== "string" || exportedAt.length > 40) return null;
  const d = new Date(exportedAt);
  if (!Number.isFinite(d.getTime())) return null;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// The raw path, never decoded. Null for anything not under /table-import, else { bad } (a path with more after it, or a query, is bad).
export function importRoute(rawUrl) {
  const [path, query = ""] = String(rawUrl ?? "").split("?");
  if (path !== IMPORT_PATH && !path.startsWith(`${IMPORT_PATH}/`)) return null;
  return { bad: path !== IMPORT_PATH || query !== "" };
}

// ---------- step 3a: the file as bytes, before it is parsed ----------
// `JSON.parse` of a hostile file stalls every table on the server for as long as it takes (a 65 MB file of `[[],[],...]` took 11 s, of `{},{},...` 24 s,
// of `[[[[...` 3.6 GB), and its count of values can only be read after it. So the bytes are scanned first, in turns of the event loop: a machine that knows
// where the strings are (a `\"` inside one, a quote or a backslash that falls on the edge between two chunks) and counts the `[`, `{`, `,` and `:` outside them
// (every value past the first of a list or record is one comma, every list and record one opening bracket, every field one colon), follows the nesting, and refuses past the
// limits before a byte is parsed. A picture is one long string, so it costs one scan step per byte and no value. Not a validator: a file it lets through is
// still parsed (and refused there) if it is not JSON.
export const SCAN_CHUNK = 1024 * 1024;
export async function scanRaw(bytes, { values = IMPORT_VALUES, keys = IMPORT_KEYS, depth = IMPORT_DEPTH, chunk = SCAN_CHUNK, turn = settle } = {}) {
  let count = 0, fields = 0, level = 0, deepest = 0, inString = false, escaped = false;
  const n = bytes.length, step = Math.max(1, chunk | 0);
  for (let from = 0; from < n; from += step) {
    const to = Math.min(n, from + step);
    for (let i = from; i < to; i++) {
      const c = bytes[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === 0x5c) escaped = true;
        else if (c === 0x22) inString = false;
        continue;
      }
      if (c === 0x22) inString = true;
      else if (c === 0x2c) count++;
      else if (c === 0x3a) { if (++fields > keys) return { ok: false, status: 422, error: "This is not a saved table. It has more fields than a saved table can." }; }
      else if (c === 0x5b || c === 0x7b) { count++; if (++level > deepest) deepest = level; if (level > depth) return { ok: false, status: 422, error: "This is not a saved table. It nests deeper than a saved table does." }; }
      else if (c === 0x5d || c === 0x7d) { if (--level < 0) return { ok: false, status: 400, error: NOT_A_TABLE }; }
      if (count > values) return { ok: false, status: 422, error: "This is not a saved table. It holds more than a saved table can." };
    }
    if (to < n) await turn();
  }
  return { ok: true, values: count, fields, depth: deepest };
}

// ---------- step 3: the file as parsed ----------
// One iterative walk over the parsed file (a recursion would run out of stack on a nesting bomb JSON.parse itself accepts): no key that names what every object
// has, nesting and the count of values within the bounds. Returns a sentence, or null.
function walk(root) {
  let values = 0;
  const stack = [[root, 1]];
  while (stack.length) {
    const [v, depth] = stack.pop();
    if (depth > IMPORT_DEPTH) return "It nests deeper than a saved table does.";
    if (Array.isArray(v)) {
      values += v.length + 1;
      if (values > IMPORT_VALUES) return "It holds more than a saved table can.";
      for (let i = 0; i < v.length; i++) { const x = v[i]; if (x !== null && typeof x === "object") stack.push([x, depth + 1]); }
    } else {
      const keys = Object.keys(v);
      values += keys.length + 1;
      if (values > IMPORT_VALUES) return "It holds more than a saved table can.";
      for (const k of keys) {
        if (BAD_KEYS.has(k)) return `It has a name, "${k}", that a saved table never has.`;
        if (k.length > 1000) return "It has a name that is far longer than a saved table has.";
        const x = v[k];
        if (x !== null && typeof x === "object") stack.push([x, depth + 1]);
      }
    }
  }
  return null;
}

const NOT_A_TABLE = "This is not a saved table. Choose a file the game saved with Export table (it is called hextable-….json).";
const refusal = (status, error, extra = {}) => ({ ok: false, status, error, ...extra });

// The bytes of the body as the file's parts. Never throws. -> { ok: true, file } | { ok: false, status, error, reason? }
// file: { state, packs, world, assets: [{ record, data }], skipped, exportedAt, savedOn, edited, stateBytes }
export function readSaved(bytes, { stateBytes = IMPORT_STATE_BYTES } = {}) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return refusal(400, "The file is empty.");
  let text = bytes.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!/^\s*\{/.test(text.slice(0, 64))) return refusal(400, NOT_A_TABLE);
  let top;
  try { top = JSON.parse(text); } catch { return refusal(400, "This is not a saved table: the file could not be read (it is damaged, or it is not JSON). Choose a file the game saved with Export table."); }
  text = null;
  if (!isRec(top)) return refusal(400, NOT_A_TABLE);
  const stray = Object.keys(top).filter((k) => !TOP_KEYS.includes(k));
  if (stray.length) return refusal(422, `This is not a saved table this game can open: it has a part, "${cleanLabel(stray[0], 40)}", that this game does not know. It may be from a newer version of the game.`, { reason: "newer" });
  const problem = walk(top);
  if (problem) return refusal(422, `This is not a saved table. ${problem}`);
  const { state, packs = [], world = null, assets = [], assetsSkipped = [], modelPack = null } = top;
  if (!isRec(state)) return refusal(400, NOT_A_TABLE);
  if (!Number.isInteger(state.version) || state.version < 1 || !isRec(state.entities) || !isRec(state.map)) return refusal(400, NOT_A_TABLE);
  if (!Array.isArray(packs) || !Array.isArray(assets) || !Array.isArray(assetsSkipped) || !(world === null || isRec(world))) return refusal(400, NOT_A_TABLE);
  if (assets.length > MAX_FILE_PICTURES) return refusal(422, `This file holds ${assets.length} pictures; a saved table holds at most ${MAX_FILE_PICTURES}.`);
  // The game's own size: measured from what it writes as JSON, once. Skipped when the rest of the file cannot be small enough to leave it room.
  const pictureChars = assets.reduce((n, a) => n + (typeof a?.data === "string" ? a.data.length : 0), 0);
  if (bytes.length - pictureChars > stateBytes + 8 * 1024 * 1024) return refusal(413, `The game in this file is larger than a saved table can be (${mb(stateBytes)}).`);
  let stateText;
  try { stateText = JSON.stringify(state); } catch { return refusal(400, NOT_A_TABLE); }
  const size = Buffer.byteLength(stateText);
  if (size > stateBytes) return refusal(413, `The game in this file is larger than a saved table can be (${mb(stateBytes)}).`);
  // The export's own note of the game, when it has one: told to the DM if it does not match, never a reason to refuse (a file may be edited on purpose).
  const note = top.integrity;
  const edited = isRec(note) && typeof note.state === "string" && /^[0-9a-f]{64}$/.test(note.state) && note.state !== sha256(stateText);
  // The model pack a saved table was played with: its name only (id, name, version, hash), never a file. A record that is not that shape is not kept; nothing here
  // changes the game (docs/specs/model-packs.md, Decision 2).
  const modelOf = isRec(modelPack) && typeof modelPack.id === "string" && typeof modelPack.name === "string" && Number.isInteger(modelPack.version) && /^[0-9a-f]{64}$/.test(String(modelPack.hash)) ? { id: cleanLabel(modelPack.id, 80, ""), name: cleanLabel(modelPack.name, 120, ""), version: modelPack.version, hash: modelPack.hash } : null;
  // The module pictures the game showed: an id and a hash each, anything else passed over.
  const shown = (isRec(note) && Array.isArray(note.shown) ? note.shown.slice(0, MAX_SHOWN) : [])
    .filter((p) => isRec(p) && typeof p.id === "string" && ID.test(p.id) && typeof p.sha256 === "string" && /^[0-9a-f]{64}$/.test(p.sha256)).map(({ id, sha256: sha }) => ({ id, sha256: sha }));
  // The table's Homebrew setting is in the file only when it is off (tables.js).
  // What heroes arrived with (the send-off): passed on only as a record; tables.js reads it entry by entry.
  return { ok: true, file: { state, packs, ...(isRec(top.came) && { came: top.came }), ...(top.homebrew === false && { homebrew: false }), world, assets, modelPack: modelOf, shown, skipped: assetsSkipped.length, exportedAt: typeof top.exportedAt === "string" ? top.exportedAt : null, savedOn: savedOn(top.exportedAt), edited, stateBytes: size } };
}

// ---------- step 3b: the game's weight, before anything of the rules runs on it ----------
// A game that is too heavy for the server cannot be found out by trying it: 4,000 creatures held every table for 15 s before the first view was made, and a map of
// 159,000 tiles was accepted and then slowed every action by up to a second. So what the game holds is COUNTED first, against numbers taken from the engine's own
// limits (tables.js passes them: the map linter's tiles and levels, the places' parked and node counts, the timeline cap) and from what a long campaign measured here
// holds with room to spare. Measured on this machine: 250 creatures answer a player's view in 40 ms and a step in 180 ms (1,000: 500 and 600 ms; 2,000: 2.3 s and 3.5 s);
// a map of 8,000 tiles and 150 creatures a step in 100 ms, a map of 20,000 tiles (the linter's most) and 40 creatures 250 to 300 ms. The numbers are the table's own sizes, not a promise to play: `carries` (tables.js) times each step of a real try.
export const WEIGHT = Object.freeze({
  entities: 250,        // creatures in one place (the party, a fight of at most 40 (CAMPAIGN_LIMITS.creatures), summons, a market crowd)
  allEntities: 500,     // in the place in play and every parked place together
  effects: 1000,        // lasting effects (spells, zones) in one place
  allEffects: 2000,
  tiles: 40000,         // tiles of every level of every map, together: two maps of the linter's most (a stock map has under 1,000)
  levels: 40,           // MAP_LIMITS.levels, of one map
  parked: 321,          // TRAVEL_LIMITS.parked + crossed + a world's nodes (WORLD_LIMITS.nodes): a held place keeps a map of its own
  nodes: 300,           // WORLD_LIMITS.nodes
  timeline: 10000,      // entries before the table's own cap trims them (the cap is 5,000 and a chronicle entry is exempt from it)
});
export const SIZE_NAMES = Object.freeze(["tiny", "small", "medium", "large", "huge", "gargantuan"]);
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const num = (v) => typeof v === "number" && Number.isFinite(v);
// What the engine reads of a creature without asking whether it is there: a place, six ability scores, hit points, a speed, a size it knows.
function creatureProblem(key, e, sizes) {
  if (!isRec(e)) return "is not a record";
  if (e.id !== key) return "has an id that is not its key";
  if (typeof e.kind !== "string" || typeof e.side !== "string") return "has no kind or side";
  // Every creature of `entities` stands somewhere (a familiar put away is in its master's pocket, not here): the engine's first step on a creature with no place throws.
  if (!(isRec(e.pos) && Number.isInteger(e.pos.q) && Number.isInteger(e.pos.r) && (e.pos.z === undefined || num(e.pos.z)))) return "stands nowhere on the map";
  if (!num(e.hp) || !num(e.maxHp) || !num(e.speed)) return "has no hit points or speed";
  if (!isRec(e.abil) || !ABILITIES.every((a) => num(e.abil[a]))) return "lacks one of the six ability scores";
  if (e.size !== undefined && !sizes.includes(e.size)) return "has a size the game does not know";
  if (!isRec(e.cond) || !isRec(e.death)) return "has no conditions or death saves";
  return null;
}
// The first thing wrong, as a sentence, or null. `state` is the file's game, not yet migrated: it may be of an older version, so only what every version has is asked.
export function weigh(state, caps = {}) {
  const c = { ...WEIGHT, sizes: SIZE_NAMES, ...caps };
  const heavy = (what, n, most) => `The game in this file holds ${n} ${what}; a saved table holds at most ${most}.`;
  let creatures = 0, effects = 0, tiles = 0;
  const place = (where, ent, fx, map) => {
    if (!isRec(ent)) return `${where} has no creatures record.`;
    const keys = Object.keys(ent);
    if (keys.length > c.entities) return heavy(`creatures in ${where}`, keys.length, c.entities);
    for (const k of keys) { const bad = creatureProblem(k, ent[k], c.sizes); if (bad) return `A creature of ${where} (${cleanLabel(k, 40, "?")}) ${bad}.`; }
    creatures += keys.length;
    if (creatures > c.allEntities) return heavy("creatures in all its places", creatures, c.allEntities);
    if (fx !== undefined) {
      if (!Array.isArray(fx)) return `${where} has lasting effects that are not a list.`;
      if (fx.length > c.effects) return heavy(`lasting effects in ${where}`, fx.length, c.effects);
      effects += fx.length;
      if (effects > c.allEffects) return heavy("lasting effects in all its places", effects, c.allEffects);
    }
    if (!isRec(map) || !Array.isArray(map.levels)) return `${where} has no map.`;
    if (map.levels.length > c.levels) return heavy(`levels in the map of ${where}`, map.levels.length, c.levels);
    for (const l of map.levels) {
      if (!isRec(l) || !isRec(l.tiles)) return `A level of the map of ${where} has no tiles.`;
      tiles += Object.keys(l.tiles).length;
      if (tiles > c.tiles) return heavy("tiles on its maps", `more than ${c.tiles}`, c.tiles);
    }
    return null;
  };
  const here = place("the place in play", state.entities, state.effects, state.map);
  if (here) return here;
  if (state.timeline !== undefined) {
    if (!Array.isArray(state.timeline)) return "The game in this file has a timeline that is not a list.";
    if (state.timeline.length > c.timeline) return heavy("timeline entries", state.timeline.length, c.timeline);
  }
  if (state.world !== undefined && state.world !== null) {
    if (!isRec(state.world) || !isRec(state.world.nodes)) return "The game in this file has a world that is not shaped as the game saves it.";
    const n = Object.keys(state.world.nodes).length;
    if (n > c.nodes) return heavy("places in its world", n, c.nodes);
    for (const [id, node] of Object.entries(state.world.nodes)) if (!isRec(node) || (node.id !== undefined && node.id !== id)) return `A place of its world (${cleanLabel(id, 40, "?")}) is not shaped as the game saves it.`;
  }
  // On a journey the party may be on the road, a place of the engine's own that is in no world (`road`, its id, which tables.js passes: rules places.js, ROAD); without a journey nobody is.
  if (state.journey !== undefined && state.journey !== null && !(isRec(state.journey) && isRec(state.world) && typeof state.journey.route === "string" && isRec(state.journey.to) && Array.isArray(state.journey.travellers) && ["total", "done", "today", "limit"].every((k) => Number.isFinite(state.journey[k])))) return "The journey in this file is not shaped as the game saves it.";
  if (typeof c.road === "string" && state.place === c.road ? !isRec(state.journey) : state.place !== undefined && state.place !== null && !(typeof state.place === "string" && isRec(state.world?.nodes) && Object.hasOwn(state.world.nodes, state.place))) return "The game in this file is in a place its world does not have.";
  if (state.parked !== undefined) {
    if (!isRec(state.parked)) return "The game in this file has parked places that are not a record.";
    const ids = Object.keys(state.parked);
    if (ids.length > c.parked) return heavy("parked places", ids.length, c.parked);
    for (const id of ids) {
      const r = state.parked[id];
      if (!isRec(r)) return `A parked place (${cleanLabel(id, 40, "?")}) is not shaped as the game saves it.`;
      const bad = place(`the parked place ${cleanLabel(id, 40, "?")}`, r.entities, r.effects, r.map);
      if (bad) return bad;
    }
  }
  return null;
}
// The picture ids a game names that are not among `have` (the ones this table stored): taken out where they stand, and returned. A handout loses its `asset`
// (its words stay), a level its background, a scene its picture, a person in a scene their portrait. Nothing outside the file's own pictures is ever named by a table.
export function dropDangling(state, have) {
  const dropped = new Set();
  const gone = (holder, field) => { const v = holder?.[field]; if (typeof v === "string" && !have.has(v)) { dropped.add(v); delete holder[field]; } };
  const scene = (sc) => { if (!isRec(sc)) return; gone(sc, "image"); if (Array.isArray(sc.present)) for (const p of sc.present) if (isRec(p)) gone(p, "portrait"); };
  const map = (m) => { if (isRec(m) && Array.isArray(m.levels)) for (const l of m.levels) if (isRec(l) && isRec(l.image) && typeof l.image.asset === "string" && !have.has(l.image.asset)) { dropped.add(l.image.asset); delete l.image; } };
  scene(state.scene); map(state.map);
  if (Array.isArray(state.handouts)) for (const h of state.handouts) if (isRec(h)) gone(h, "asset");
  if (isRec(state.parked)) for (const r of Object.values(state.parked)) if (isRec(r)) { scene(r.scene); map(r.map); }
  return [...dropped];
}

// ---------- a module's pictures, which a saved table does not carry ----------
// The entries of `known` (Map id -> sha256) whose id stands somewhere in `root`: [{ id, sha256 }]. Iterative.
export function picturesNamed(root, known) {
  const found = new Map(), stack = [root];
  while (stack.length && known.size) {
    const v = stack.pop();
    if (typeof v === "string") { if (known.has(v)) found.set(v, known.get(v)); }
    else if (v !== null && typeof v === "object") for (const x of Object.values(v)) stack.push(x);
  }
  return [...found].map(([id, sha]) => ({ id, sha256: sha }));
}
// What to call each place the game shows one of `ids`, for the DM.
export function waitingFor(state, ids) {
  const out = new Set(), of = (id, what, name) => { if (ids.has(id)) out.add(`${what}${name === undefined ? "" : ` “${cleanLabel(name, 60, "?")}”`}`); };
  const scene = (sc) => { if (!isRec(sc)) return; of(sc.image, "the scene", sc.title); for (const p of Array.isArray(sc.present) ? sc.present : []) of(p?.portrait, "the portrait of", p?.name); };
  const map = (m) => { for (const l of Array.isArray(m?.levels) ? m.levels : []) of(l?.image?.asset, "the floor of", m.name ?? l.name); };
  for (const h of Array.isArray(state.handouts) ? state.handouts : []) of(h?.asset, "the handout", h?.title);
  scene(state.scene); map(state.map);
  for (const r of Object.values(isRec(state.parked) ? state.parked : {})) { scene(r?.scene); map(r?.map); }
  for (const n of Object.values(isRec(state.world?.nodes) ? state.world.nodes : {})) of(n?.image, "the atlas picture of", n?.name);
  return [...out];
}
// A view without the names of the pictures in `waiting`, so that nobody is shown a broken one. Never changes `v`: what holds none is returned as it is.
const PICTURE_FIELDS = new Set(["asset", "image", "portrait"]);
export function withoutPictures(v, waiting) {
  if (v === null || typeof v !== "object") return v;
  let out = v;
  for (const k of Object.keys(v)) {
    const x = v[k], gone = PICTURE_FIELDS.has(k) && waiting.has(typeof x === "string" ? x : x?.asset);
    const y = gone ? undefined : withoutPictures(x, waiting);
    if (!gone && y === x) continue;
    if (out === v) out = Array.isArray(v) ? [...v] : { ...v };
    if (gone) delete out[k]; else out[k] = y;
  }
  return out;
}

// ---------- step 4: the pictures ----------
// The pictures of the file that this table may keep: { ok: true, keep: [{ id, data, name, bytes, sha256 }], left: [{ id, name, why }] }. `lim` is the table's limits
// (limits.config: assetBytes, tableAssetBytes, tableAssets). A record that is not shaped like the export's (an id of 22 letters, a data text), or a repeated id,
// refuses the file; a picture that is too large, beyond the count or the room, damaged or not a picture is left out and named. Never stores, never throws.
export function readPictures(list, lim) {
  const keep = [], left = [], seen = new Set(), shas = new Set();
  let total = 0;
  for (const a of list) {
    if (!isRec(a) || !isRec(a.record) || typeof a.record.id !== "string" || !ID.test(a.record.id) || typeof a.data !== "string") return { ok: false, error: "A picture in this file is not as the game saves them, so the file cannot be trusted." };
    const id = a.record.id, name = cleanLabel(a.record.name, 80, "a picture");
    if (seen.has(id)) return { ok: false, error: "Two pictures in this file have the same number, so the file cannot be trusted." };
    seen.add(id);
    const out = (why) => { left.push({ id, name, why }); };
    const tooBig = `it is larger than the ${mb(lim.assetBytes)} one picture may be`;
    if (a.data.length > Math.ceil(lim.assetBytes / 3) * 4 + 4) { out(tooBig); continue; }
    if (a.data.length % 4 !== 0 || !B64.test(a.data)) { out("it is damaged"); continue; }
    const bytes = Buffer.from(a.data, "base64");
    if (bytes.length === 0) { out("it is empty"); continue; }
    if (bytes.length > lim.assetBytes) { out(tooBig); continue; }
    if (sniff(bytes) === null) { out("it is not a PNG, JPEG or WebP picture"); continue; }
    const sha = sha256(bytes);
    if ((typeof a.record.sha256 === "string" && a.record.sha256 !== sha) || (typeof a.record.bytes === "number" && a.record.bytes !== bytes.length)) { out("it is damaged"); continue; }
    // Count and room are of the table's own files; a picture the table already holds by its bytes is kept once (the store does that), so it costs nothing more.
    if (!shas.has(sha)) {
      if (shas.size >= lim.tableAssets) { out(`a table keeps at most ${lim.tableAssets} files`); continue; }
      if (total + bytes.length > lim.tableAssetBytes) { out("the table has no room for it"); continue; }
      shas.add(sha); total += bytes.length;
    }
    keep.push({ id, data: a.data, name, bytes: bytes.length, sha256: sha });
  }
  return { ok: true, keep, left };
}

// ---------- the world, as a pack ----------
// A table keeps its world's pictures in its store, and the pack it keeps has their ids where the pack the DM sent had keys (worldpack.js `storedWorld`). To check it as
// `loadWorld` checks any pack, the keys go back in: `world.assets` says which id each key was, `files` (a Map by id) has the pictures this file holds, and a picture it
// does not hold is stood for by the placeholder (its id stays as it is, and it is among those left out). -> { pack, keys: { id: key }, missing: [key] } | { problem }
export function worldPack(world, files) {
  if (!isRec(world.data) || (world.assets !== undefined && !isRec(world.assets))) return { problem: "The world in this file is not as the game saves it." };
  const keyOf = new Map(), assets = {}, missing = [];
  for (const [key, a] of Object.entries(world.assets ?? {})) {
    if (!isRec(a) || typeof a.id !== "string") return { problem: "The world in this file names a picture the game cannot find." };
    keyOf.set(a.id, key);
    const f = files.get(a.id);
    if (!f) missing.push(key);
    const name = f ? cleanLabel(f.name, 60) : "";
    assets[key] = { kind: "image", data: f ? f.data : PLACEHOLDER_PNG, ...(name ? { name } : {}) };
  }
  const pack = structuredClone(world.data);
  const swap = (id) => (typeof id === "string" && keyOf.has(id) ? keyOf.get(id) : id);
  for (const n of Array.isArray(pack.nodes) ? pack.nodes : []) if (isRec(n) && typeof n.image === "string") n.image = swap(n.image);
  for (const m of Object.values(isRec(pack.maps) ? pack.maps : {})) for (const l of Array.isArray(m?.levels) ? m.levels : []) if (isRec(l?.image) && typeof l.image.asset === "string") l.image.asset = swap(l.image.asset);
  pack.assets = assets;
  return { pack, keys: Object.fromEntries(keyOf), missing };
}

// Every text in `root` that is a key of `map` becomes its value, in place; the number changed. Iterative. Texts only, never names of fields.
export function rewriteIds(root, map) {
  if (!map.size || root === null || typeof root !== "object") return 0;
  let n = 0;
  const stack = [root];
  while (stack.length) {
    const v = stack.pop();
    for (const k of Array.isArray(v) ? v.keys() : Object.keys(v)) {
      const x = v[k];
      if (typeof x === "string") { const to = map.get(x); if (to !== undefined) { v[k] = to; n++; } }
      else if (x !== null && typeof x === "object") stack.push(x);
    }
  }
  return n;
}

// ---------- the words ----------
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const some = (ids) => `${[...ids].slice(0, 3).map((id) => cleanLabel(id, 60)).join(", ")}${ids.size > 3 ? `, and ${ids.size - 3} more` : ""}`;
// What the DM is told once the table is open: the sentence, then what is not as it was. `left`: pictures left out; `modules`: titles of adventure modules whose files must be added again.
export function sentences({ from, savedOn: on, code, left = [], skipped = 0, modules = [], waiting = [], worldMissing = false, edited = false, gone = null }) {
  const notice = `Opened from ${from}${on ? `, saved on ${on}` : ""}. New code: ${code}`;
  const notes = [];
  if (left.length) {
    const shown = left.slice(0, 5).map((l) => `${l.name} (${l.why})`).join("; ");
    notes.push(`${plural(left.length, "picture was", "pictures were")} left out: ${shown}${left.length > 5 ? `; and ${left.length - 5} more` : ""}.`);
  }
  // Homebrew the game names and the file holds no pack for (deleted by the host, or removed): the evening opens without it.
  if (gone?.monsters?.size) notes.push(`Encounter tables name ${plural(gone.monsters.size, "homebrew monster")} this file holds no pack for (${some(gone.monsters)}): those rows cannot be played until the pack is added again.`);
  if (gone?.objects?.size) notes.push(`${plural(gone.objects.size, "kind of homebrew object", "kinds of homebrew object")} this file holds no pack for (${some(gone.objects)}) ${gone.objects.size === 1 ? "was" : "were"} left off the maps.`);
  if (skipped) notes.push(`${plural(skipped, "picture was", "pictures were")} not in the file when it was saved (over the size an export may hold), so ${skipped === 1 ? "it is" : "they are"} missing.`);
  if (modules.length) notes.push(`${modules.length === 1 ? "The adventure module" : "The adventure modules"} ${modules.slice(0, 3).join(", ")}${modules.length > 3 ? ` and ${modules.length - 3} more` : ""} ${modules.length === 1 ? "is" : "are"} marked missing: a saved table does not hold the module's own file. Add the zip again from the adventure panel.`);
  if (waiting.length) notes.push(`Pictures waiting for the module's zip: ${waiting.slice(0, 5).join(", ")}${waiting.length > 5 ? `, and ${waiting.length - 5} more` : ""}. Nobody sees them until you add it; then they show again.`);
  if (worldMissing) notes.push("The saved table's world pack was not in the file. Load it again from the travel panel.");
  if (edited) notes.push("This file was changed after it was saved (it no longer matches the game's own checksum). It was opened all the same.");
  return { notice, notes };
}

// ---------- the route ----------
const send = (res, status, body, headers = {}) => {
  const json = typeof body === "string" ? JSON.stringify({ error: body }) : JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }).end(json);
};
const TOO_SLOW = "The upload was too slow. Try again on a better connection.";
const decoded = (v) => { try { return decodeURIComponent(String(v ?? "")); } catch { return ""; } };
const settle = () => new Promise((r) => setImmediate(r));

// tables: createTables' result (`openSavedCheck`, `openSaved`). The route holds no secret of its own: the desk key, if any, is read from its header and handed to
// tables.js, and the token it answers with is the new DM's, made there.
export function handleImport(req, res, route, { tables, limits, addr }) {
  const refuse = (status, body) => send(res, status, body, { connection: "close" });
  if (req.method !== "POST") return send(res, 405, "Method not allowed.", { allow: "POST" });
  if (req.headers.origin !== undefined) {
    let from = null;
    try { from = new URL(req.headers.origin).host; } catch { /* "null" and the like */ }
    if (from === null || from !== req.headers.host) return refuse(403, "Forbidden");
  }
  if (route.bad) return refuse(404, "Not found");
  const c = limits.config, max = c.importBytes;
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return refuse(415, "Send the saved table as it was saved (a .json file).");
  const tooLarge = `This file is larger than a saved table can be (${mb(max)}). Pictures are the usual reason: save the table again, and the game leaves out what is over its own limit.`;
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) return refuse(413, tooLarge);
  const key = typeof req.headers[DESK_HEADER] === "string" ? req.headers[DESK_HEADER] : null;
  // Who may ask, before a byte of the body is taken: the room on the server and the desk key (a wrong one is counted as `host` counts it), then the hosting budget.
  const pre = tables.openSavedCheck({ key, addr });
  if (pre) return refuse(pre.status, pre.error);
  if (!limits.allowHost(addr)) return refuse(429, LIMIT_MESSAGE);
  const slot = limits.importSlot(addr);
  if (slot.refused) return refuse(429, LIMIT_MESSAGE);
  const parts = [];
  let size = 0, done = false;
  const started = Date.now();
  const pace = setInterval(() => {
    if (!limits.uploadPace(Date.now() - started, size, c.importBodyMs)) return;
    cut(() => { send(res, 408, TOO_SLOW, { connection: "close" }); req.pause(); setTimeout(() => req.destroy(), 1000).unref(); });
  }, Math.max(25, Math.min(1000, c.uploadGraceMs / 4, c.importBodyMs / 4)));
  pace.unref();
  // The body is cut off (too large, too slow, gone): the slot is given back now. Once the body has all come, the slot is held until the table is made or refused.
  const cut = (fn) => { if (done) return; done = true; clearInterval(pace); parts.length = 0; slot.release(); fn(); };
  req.on("data", (chunk) => {
    if (done) return;
    size += chunk.length;
    if (size > max) { cut(() => { send(res, 413, tooLarge, { connection: "close" }); req.pause(); setTimeout(() => req.destroy(), 1000).unref(); }); return; }
    parts.push(chunk);
  });
  req.on("end", () => {
    if (done) return;
    done = true; clearInterval(pace);
    const bytes = Buffer.concat(parts);
    parts.length = 0;
    (async () => {
      // Each stage is its own turn of the event loop, so other tables' messages are answered between them.
      const scan = await scanRaw(bytes);
      if (!scan.ok) return send(res, scan.status, { error: scan.error });
      const read = readSaved(bytes, { stateBytes: c.importStateBytes });
      if (!read.ok) return send(res, read.status, { error: read.error, ...(read.reason && { reason: read.reason }) });
      await settle();
      const r = tables.openSaved(read.file, { key, addr, name: decoded(req.headers[NAME_HEADER]), from: cleanLabel(decoded(req.headers[FILE_HEADER]), 80, "the saved file"), limits: c });
      send(res, r.status, r.body);
    })().catch((err) => { console.error(`Opening a saved table failed: ${err?.stack ?? err}`); if (!res.headersSent) send(res, 500, "The saved table could not be opened. Nothing was made."); else res.destroy(); })
      .finally(() => slot.release());
  });
  req.on("error", () => cut(() => res.destroy()));
  req.on("aborted", () => cut(() => {}));
  req.on("close", () => { if (!done) cut(() => {}); });
}
