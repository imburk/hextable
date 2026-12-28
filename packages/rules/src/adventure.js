// Adventure modules, stage A1 (docs/specs/adventure-module.md, Decisions 2 to 5; build row A1): the format of a module,
// its limits, its budget, its migration, its strict linter, its canonical form and the JSON form tests and tools read.
//
//   ADVENTURE_LIMITS                      every cap, in one constant (the zip's own caps are the wrapper's, modulezip.js)
//   budget({ manifest, data }, limits)    sentences: what is over a limit, not plain data, or hides what it says (pass 2)
//   migrateAdventure({ manifest, data })  brings an older format up to date; a newer one is left for the linter to refuse
//   lintAdventure(unpacked, opts)         the budget, then the strict lint (pass 3): { ok, problems, more, unsupported, ... }
//   canonical({ manifest, data })         the string the module's hash is taken over (Decision 4); the caller hashes it
//   readAdventureJson(input, opts)        the JSON form (Decision 1): { ok, problems, unpacked } with the pictures checked (pass 4)
//   placeIn(map, region, bodies, taken)   where creatures set down in a region stand, with no dice (Decision 3)
//   refusal(result, n)                    the first ten problems and "and 14 more.", as the spec words a refusal
//   libraryProblems(unpacked)             what stops a module being shared in a library (Decision 9, A16): sentences, [] when nothing does
//   whereOf(module, section, item, opts)  where an item is: a place on a map, the scene it is handed over in, or null (docs/specs/adventure-places.md)
//   byPlace(module, record, opts)         a module's items by place, in the order the party meets them (the same spec, Decision 3)
//
// Pure: no I/O, no clock, no randomness, never a zip and never a picture's bytes except through the JSON form. Nothing
// here changes the engine; it reads the engine's own tables (SETTINGS, the sheet check, the map linter, the placing
// tests of `spawn`) and adds nothing to them. The module's world (the atlas, A11) is linted here with the world linter, and named in the
// report wherever the caller will not join it to an atlas (`opts.atlas`), never dropped quietly. The module's own homebrew packs (#1727) are
// checked as a DM's pack is (content/packs.js `vetCarried`) and lent, beside any installed, to the map and hero checks while the module is linted.
import { canonical as canonicalJson, hashOf, vetCarried } from './content/packs.js';
import { installedPacks, PackError, usingBeside } from './content/registry.js';
import { HOMEBREW_LIMITS } from './content/schema.js';
import { CONTENT } from './content/index.js';
import { AMBIENT } from './content/lights.js';
import { applyMapDelta, diffMap, holdingMap, lintMap, migrateMap } from './map.js';
import { apply, marketEnv, PILE_MAX, SETTINGS, TRADE_LIMITS } from './engine.js';
import { lintMarket, migrateMarket } from './market.js';
import { indexOf, lintRoute, lintWorld } from './worldpack.js';
import { emptyCampaign, unresolvedHomebrew } from './engine/dm.js';
import { VERSION } from './migrate.js';
import { partyProblems, seatParty } from './scenario.js';
import { validate } from './derive.js';
import { col, gridOf, parse } from './grid.js';
import { newPlacing, placeAt, placeInRegion, placeWith } from './engine/dm.js';

export const ADVENTURE_FORMAT = 'hextable-adventure';
export const ADVENTURE_V = 1;
export const ADVENTURE_JSON_FORMAT = 'hextable-adventure-json';

const MB = 1024 * 1024;
// The caps (Decision 5, "The caps"). The zip's caps (file, entries, ratio, time) are the wrapper's `ZIP_LIMITS`. Those below
// the table are this build's: ids 40 letters (the alias's cap, Decision 11), `by` and `attribution` 200 and 500 letters,
// `srd` 1,000, a string anywhere 8,000 letters (the licence text, the longest) and a key 200, nesting 16, 100 problems kept.
export const ADVENTURE_LIMITS = Object.freeze({
  manifestBytes: 128 * 1024, dataBytes: 4 * MB,
  maps: 60, mapBytes: MB,
  pictures: 300, pictureBytes: 5 * MB, picturesBytes: 90 * MB,
  encounters: 200, creatures: 40, creaturesTotal: 1000,
  npcs: 200, scenes: 100, handouts: 200, notes: 500, links: 20, pregens: 8,
  route: 500, sceneHandouts: 20,
  name: 60, title: 80, found: 120,
  text: 2000, blurb: 500, weather: 500, licenceText: 8000,
  id: 40, by: 200, attribution: 500, srd: 1000, present: 20,
  depth: 16, string: 8000, key: 200, problems: 100,
});

// The SRD's attribution sentence exactly as reference/srd52/README.md has it (Decision 9): a module that says it is SRD-only
// carries this in `licence.srd`.
export const SRD_ATTRIBUTION = 'This work includes material from the System Reference Document 5.2 ("SRD 5.2") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SHA = /^[0-9a-f]{64}$/;
const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
// A control character, or a line or paragraph separator, or a direction override (U+202A to U+202E, U+2066 to U+2069):
// no name may display reversed or break a line (Decision 5, pass 2). A line feed (only) is allowed in the long texts.
const HIDING = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
const TEXT_KEYS = new Set(['readAloud', 'notes', 'dm', 'roleplay', 'tactics', 'text', 'weather', 'blurb', 'attribution', 'srd']);
const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const SECTIONS = ['settings', 'start', 'links', 'maps', 'world', 'markets', 'shops', 'homebrew', 'encounters', 'npcs', 'scenes', 'handouts', 'notes', 'route', 'pregens'];
// The module's world (A11) is checked wherever a module is read, and joined to a table's atlas where the caller says it will be (`opts.atlas`: the table server). Where it is
// not (a solo game, until its transport joins it), the report names it: never dropped quietly.
const NO_ATLAS = 'world: a module\'s atlas joins the atlas of a table on a server; a solo game is not given it yet, and the module is added there without it.';
// Settings a module may preset that `SETTINGS` does not hold yet (docs/specs/portable-characters.md, Decision 5).
const MODULE_SETTINGS = { characters: ['new', 'own-trusted', 'own'], takeaway: ['everything', 'level-only', 'nothing'] };
const KEYS = {
  manifest: ['format', 'v', 'module', 'needs', 'data', 'pictures'],
  module: ['id', 'title', 'version', 'by', 'blurb', 'kind', 'level', 'party', 'length', 'content', 'licence', 'made'],
  needs: ['rules', 'grid', 'homebrew'],
  homebrew: ['id', 'version', 'hash'],
  licence: ['name', 'attribution', 'srd', 'text'],
  dataRef: ['file', 'bytes', 'sha256'],
  picture: ['file', 'mime', 'bytes', 'sha256'],
  data: SECTIONS,
  start: ['map', 'entry', 'node', 'clock', 'light', 'weather', 'scene', 'stage', 'objects'],
  link: ['to', 'text', 'from', 'node', 'entry', 'name', 'mode', 'miles', 'hours', 'minutes', 'mph', 'terrain', 'road', 'back'],
  encounter: ['id', 'name', 'map', 'region', 'creatures', 'budget', 'tactics', 'stage'],
  creature: ['monster', 'count', 'at', 'hidden', 'name'],
  budget: ['difficulty', 'level', 'size'],
  npc: ['id', 'name', 'monster', 'portrait', 'roleplay', 'scenes'],
  scene: ['id', 'title', 'image', 'present', 'notes', 'readAloud', 'at', 'handouts'],
  handout: ['id', 'title', 'text', 'asset', 'at', 'found'],
  note: ['id', 'at', 'title', 'readAloud', 'dm'],
  pregen: ['id', 'sheet'],
  shop: ['id', 'market', 'template', 'name', 'at'],
};

const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const plain = (x) => { const p = Object.getPrototypeOf(x); return p === Object.prototype || p === null; };
const own = (o, k) => isRec(o) && typeof k === 'string' && Object.hasOwn(o, k);
const letters = (s) => [...s].length;
const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const quote = (s) => (typeof s === 'string' ? `"${s.length > 60 ? `${s.slice(0, 60)}...` : s}"` : `<${s === null ? 'null' : Array.isArray(s) ? 'list' : typeof s}>`);
const idOk = (s) => typeof s === 'string' && ID.test(s) && s.length <= ADVENTURE_LIMITS.id;
const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// UTF-8 bytes of a string as JSON writes it.
function jsonBytes(s) {
  const j = JSON.stringify(s);
  let n = 0;
  for (let i = 0; i < j.length; i++) {
    const c = j.charCodeAt(i);
    if (c < 0x80) n += 1; else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < j.length && j.charCodeAt(i + 1) >= 0xdc00 && j.charCodeAt(i + 1) <= 0xdfff) { n += 4; i++; } else n += 3;
  }
  return n;
}

// ---------- pass 2: the budget ----------
// One walk with an explicit stack for each document, on the document as given (a copy of a nesting bomb would overflow the
// stack), never recursive and never building a path until it has something to say: depth 16, no key `__proto__`,
// `constructor` or `prototype`, no control character or direction override, nothing that is not plain data, no list with
// gaps, and at most `manifestBytes` / `dataBytes` of JSON (it stops counting past them). Counts of sections and lengths of
// fields are the linter's, which names them. Returns at most 20 sentences; [] when both documents are within the budget.
export function budget(unpacked, limits = ADVENTURE_LIMITS) {
  const L = { ...ADVENTURE_LIMITS, ...limits }, problems = [];
  const say = (m) => { if (problems.length < 20) problems.push(m); };
  if (!isRec(unpacked)) return ['module: It is not a module: it is a manifest and its data.'];
  for (const [name, doc, most] of [['manifest', unpacked.manifest, L.manifestBytes], ['data', unpacked.data, L.dataBytes]]) walk(name, doc, most);
  return problems;

  function walk(name, doc, most) {
    if (!isRec(doc) || !plain(doc)) { say(`${name}: It is not a JSON object.`); return; }
    const where = (node) => { const p = []; for (let n = node; n && n.key !== undefined; n = n.up) p.push(n.key); return p.length ? p.reverse().join('/') : name; };
    let bytes = 0;
    const stack = [[doc, 1, { key: undefined, up: null }]];
    while (stack.length) {
      const [v, depth, node] = stack.pop();
      if (v === undefined) { bytes += 4; continue; }
      if (v === null || typeof v === 'boolean') { bytes += v === false ? 5 : 4; continue; }
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) say(`${where(node)}: A number JSON cannot hold.`);
        bytes += String(v).length;
      } else if (typeof v === 'string') {
        bytes += jsonBytes(v);
        const n = v.length > 2 * L.string ? Infinity : letters(v);          // a letter is at most two units: no spreading a huge string
        if (n > L.string) say(`${where(node)}: The text is ${n === Infinity ? `over ${thousands(L.string)} letters long` : `${thousands(n)} letters long`}; the most is ${thousands(L.string)}.`);
        else if (HIDING.test(TEXT_KEYS.has(node.key) ? v.replace(/[\n\r\t]/g, '') : v)) say(`${where(node)}: The text has a control character or a direction override; text is plain text (a line break or tab only in a long text).`);
      } else if (typeof v !== 'object') {
        say(`${where(node)}: ${typeof v === 'function' ? 'A function' : `A ${typeof v}`} is not data; a module is data only.`);
      } else if (!Array.isArray(v) && !plain(v)) {
        say(`${where(node)}: Something here is not plain data (only objects, lists, text, numbers, true, false and null).`);
      } else if (depth > L.depth) {
        say(`${where(node)}: It nests deeper than ${L.depth} levels.`);
      } else if (Array.isArray(v)) {
        // Each element is at least two bytes of JSON, so a length the room cannot hold is refused before it is walked.
        if (bytes + 2 * v.length > most + 2) { bytes = most + 1; break; }
        if (Object.keys(v).length !== v.length) { say(`${where(node)}: A list has gaps in it; a list is a run of values.`); continue; }
        bytes += 2 + Math.max(0, v.length - 1);
        for (let i = v.length - 1; i >= 0; i--) stack.push([v[i], depth + 1, { key: i, up: node }]);
      } else {
        const keys = Object.keys(v).filter((k) => v[k] !== undefined);
        bytes += 2 + Math.max(0, keys.length - 1);
        for (let i = keys.length - 1; i >= 0; i--) {
          const k = keys[i];
          bytes += jsonBytes(k) + 1;
          if (BAD_KEYS.includes(k)) { say(`${where(node)}: It has a key "${k}", which no module may have.`); continue; }
          if (k.length > 2 * L.key || letters(k) > L.key) { say(`${where(node)}: A key is too long; the most is ${L.key} letters.`); continue; }
          if (HIDING.test(k)) { say(`${where(node)}: A key has a character that cannot be shown or that hides what it says.`); continue; }
          stack.push([v[k], depth + 1, { key: k, up: node }]);
        }
      }
      if (bytes > most) break;
    }
    if (bytes > most) say(`${name}: It is over ${thousands(most)} bytes as JSON; the most is ${thousands(most)}${name === 'manifest' ? '' : ' (the body of adventure.json)'}.`);
  }
}

// ---------- migration ----------
// Brings a module from an older format up to date. There is one format so far, so this brings each map document up
// to date (`migrateMap`, on a copy) and nothing else. Safe to run any number of times; a module of a newer `v` is left
// as it is, so the linter refuses it by its version ("This module is format 2; this game reads format 1. Update the game.").
export function migrateAdventure(unpacked) {
  if (!isRec(unpacked) || !isRec(unpacked.manifest) || !isRec(unpacked.data)) return unpacked;
  if (typeof unpacked.manifest.v === 'number' && unpacked.manifest.v > ADVENTURE_V) return unpacked;
  const maps = unpacked.data.maps;
  if (!isRec(maps)) return unpacked;
  // fromEntries defines each key as an own property, so a key `__proto__` can never reach a prototype.
  const out = Object.fromEntries(Object.keys(maps).map((k) => { try { return [k, isRec(maps[k]) ? migrateMap(structuredClone(maps[k])) : maps[k]]; } catch { return [k, maps[k]]; } }));
  return { ...unpacked, data: { ...unpacked.data, maps: out } };
}

// ---------- identity ----------
// The string a module's hash is taken over (Decision 4): the canonical JSON (keys sorted, no spaces) of { manifest, data }
// with the manifest's `data.sha256` and `data.bytes` left out, since those describe the data file's own bytes. The pictures'
// bytes are not in it (the manifest lists their hashes), so a full and a lean copy give one string; zip details are not in
// the unpacked form at all. Call it on a module that passed `lintAdventure` (it throws on what is not plain data).
export function canonical({ manifest, data }) {
  const m = isRec(manifest) && isRec(manifest.data) ? { ...manifest, data: Object.fromEntries(Object.entries(manifest.data).filter(([k]) => k !== 'sha256' && k !== 'bytes')) } : manifest;
  return canonicalJson({ manifest: m, data });
}

// ---------- placing creatures ----------
// Where creatures of a module stand is worked out by the engine's own placing (engine/dm.js), which `stage` uses: the linter
// places them the same way, so a module that lints places in play as it was checked.
export const placeIn = placeInRegion;

// The map document's own fields (map.js: lintMap, its edit operations, migrateMap; the stock maps): a closed list at every level, so
// a map cannot carry what no map has (hostile case 11), and heights and points within a range a map can stand in.
const MAP_KEYS = {
  map: ['format', 'id', 'name', 'grid', 'cellFeet', 'levels', 'walls', 'objects', 'regions', 'starts', 'entries', 'areas', 'seen', 'holding', 'backdrop'],
  level: ['id', 'name', 'z', 'tiles', 'image', 'light', 'daylight'], tile: ['t', 'h', 'lift', 'depth'],
  wall: ['id', 'level', 'a', 'b', 'kind'],
  // `contents` is a pile's loot (a pile the DM placed); `by` and `left` are a pile's play record, which a module never holds.
  // `aim` (a trap's Cone, #1523), `fall` (a deep pit), `size` and a link's `fires` (#1530) and `uses` (#1585) are the author's, as lintMap checks them; `fired`, `hp`, `glyph`
  // and `outlined` are play record, which a module never holds (#1537).
  object: ['id', 'def', 'level', 'at', 'state', 'edge', 'seg', 'key', 'name', 'links', 'to', 'dc', 'contents', 'aim', 'fall', 'size'], link: ['object', 'when', 'sets', 'fires', 'uses'],
  region: ['id', 'name', 'level', 'hexes', 'revealed', 'light', 'daylight'], start: ['level', 'q', 'r', 'z', 'entry'],
  entry: ['id', 'name', 'kind', 'object'], area: ['id', 'name', 'level', 'hexes'],
};
const PILE_KEYS = ['id', 'name', 'item', 'base', 'type', 'spell', 'charges'];     // engine/world.js, what a pile holds
function mapShape(doc) {
  const bad = [], say = (m) => { if (bad.length < 20) bad.push(m); };
  const keys = (o, list, what) => { if (isRec(o)) for (const k of Object.keys(o)) if (!list.includes(k)) say(`${what} has "${k}", which a map does not have there.`); };
  const far = (n, what) => { if (typeof n === 'number' && Math.abs(n) > 100000) say(`${what} is out of range; heights and points are within 100,000 feet.`); };
  const each = (v) => (Array.isArray(v) ? v : []);
  keys(doc, MAP_KEYS.map, 'The map');
  for (const l of each(doc.levels)) {
    if (!isRec(l)) continue;
    keys(l, MAP_KEYS.level, `Level ${quote(l.id)}`); far(l.z, `Level ${quote(l.id)}'s height`);
    if (isRec(l.tiles)) for (const [k, t] of Object.entries(l.tiles)) { keys(t, MAP_KEYS.tile, `The tile at ${quote(k)}`); if (isRec(t)) { far(t.h, `The tile at ${quote(k)}'s height`); far(t.lift, `The tile at ${quote(k)}'s lift`); } }
  }
  for (const w of each(doc.walls)) if (isRec(w)) { keys(w, MAP_KEYS.wall, `Wall ${quote(w.id)}`); for (const p of [w.a, w.b]) each(p).forEach((n) => far(n, `Wall ${quote(w.id)}`)); }
  for (const o of each(doc.objects)) {
    if (!isRec(o)) continue;
    keys(o, MAP_KEYS.object, `Object ${quote(o.id)}`);
    if (isRec(o.seg)) { keys(o.seg, ['a', 'b'], `Object ${quote(o.id)}'s line`); for (const p of [o.seg.a, o.seg.b]) each(p).forEach((n) => far(n, `Object ${quote(o.id)}'s line`)); }
    for (const l of each(o.links)) keys(l, MAP_KEYS.link, `A link of object ${quote(o.id)}`);
    for (const p of [o.at, o.to]) if (isRec(p)) for (const k of ['q', 'r', 'z']) far(p[k], `Object ${quote(o.id)}'s place`);
    for (const p of [o.at, o.to]) keys(p, ['q', 'r', 'z'], `Object ${quote(o.id)}'s place`);
    if (o.contents !== undefined) {
      const what = `Object ${quote(o.id)}'s contents`;
      if (o.def !== 'pile') say(`${what}: only a pile holds things.`);
      else if (!Array.isArray(o.contents) || o.contents.length > PILE_MAX) say(`${what} are a list of at most ${PILE_MAX} things.`);
      else {
        const seen = new Set();
        o.contents.forEach((c, i) => {
          const at = `${what}, thing ${i + 1}`;
          if (!isRec(c)) { say(`${at} is not a record.`); return; }
          keys(c, PILE_KEYS, at);
          // As engine/world.js reads a pile (wellFormed): an id of 1 to 12 lower-case letters and digits, unique in the pile; a thing
          // of the DM's own naming has a `name` and no `item`; an item of the SRD has an `item` and no `name`.
          if (typeof c.id !== 'string' || !/^[a-z0-9]{1,12}$/.test(c.id)) say(`${at} needs an id of 1 to 12 lower-case letters and digits.`);
          else if (seen.has(c.id)) say(`${at} has an id that another thing in the pile has.`);
          else seen.add(c.id);
          if (c.item === undefined) { if (typeof c.name !== 'string' || !c.name.trim()) say(`${at} needs a name.`); }
          else if (c.name !== undefined) say(`${at} is an item and has no name of its own.`);
          if (c.name !== undefined && (typeof c.name !== 'string' || c.name.length > 2 * ADVENTURE_LIMITS.name || letters(c.name) > ADVENTURE_LIMITS.name)) say(`${at} has a name that is not text of at most ${ADVENTURE_LIMITS.name} letters.`);
          for (const k of ['item', 'base', 'type', 'spell']) if (c[k] !== undefined && (typeof c[k] !== 'string' || c[k].length > ADVENTURE_LIMITS.id)) say(`${at} has a "${k}" that is not text of at most ${ADVENTURE_LIMITS.id} letters.`);
          if (c.charges !== undefined && !whole(c.charges, 0, 100)) say(`${at} has charges that are not a whole number, 0 to 100.`);
        });
      }
    }
  }
  for (const r of each(doc.regions)) keys(r, MAP_KEYS.region, `Region ${quote(r?.id)}`);
  for (const st of each(doc.starts)) { keys(st, MAP_KEYS.start, 'A start'); if (isRec(st)) far(st.z, 'A start\'s height'); }
  for (const en of each(doc.entries)) keys(en, MAP_KEYS.entry, `Entry ${quote(en?.id)}`);
  for (const a of each(doc.areas)) keys(a, MAP_KEYS.area, `Shop area ${quote(a?.id)}`);
  if (isRec(doc.seen)) keys(doc.seen, ['tiles', 'objects', 'at'], 'What the party has seen');
  return bad;
}

// A link between two places as the route it becomes (A11): on foot unless it says otherwise, one way unless `back`. `from` and `to` are the two places' ids.
const LINK_ROUTE = ['entry', 'name', 'mode', 'miles', 'hours', 'minutes', 'mph', 'terrain', 'road', 'back'];
function linkRoute(k, from, to) {
  const r = { from, to: k.entry !== undefined ? { node: to, entry: k.entry } : to, mode: k.mode ?? 'foot' };
  for (const f of ['name', 'miles', 'hours', 'minutes', 'mph', 'terrain', 'road']) if (k[f] !== undefined) r[f] = k[f];
  if (k.back === true) r.back = { node: from };
  return r;
}

// ---------- the linter ----------
// What this build can say a module needs and a table has. `content.monster(id)` returns the pack's record for a monster
// the table has (default: the SRD's), `grids` the grids the table draws (default both), `found` the asset ids of the
// pictures the module came with (the wrapper's list; the JSON form's reader gives it too); a module without them in
// hand is a lean copy of it. Returns:
//   { ok, problems, more, unsupported: [{ section, sentence }], missing: [asset ids], unused: [asset ids],
//     encounters: { [id]: { xp, creatures, standIns } }, unplaced: [{ section, id }] }
// `unplaced` is advice for the author, never a problem: the handouts and scenes with no place and no scene that lists them.
// `ok` means nothing refuses the module. `problems` holds at most `limits.problems` sentences, `more` how many were left out.
export function lintAdventure(unpacked, opts = {}) {
  const out = { ok: false, problems: [], more: 0, unsupported: [], missing: [], unused: [], encounters: {}, packs: { carried: [], wanted: [] }, unplaced: [] };
  try {
    // The module's own packs are lent to every check that reads the rules (a map's `hb-` object kinds, a hero built on a homebrew subclass, a
    // monster of the pack) for the length of the lint, beside the packs a table or a page has installed. Packs that cannot be held together are
    // the only thing said: without them every name of theirs would read as unknown.
    const hb = carriedPacks(unpacked, opts.limits ?? {});
    const clash = hb.clash ?? besideProblem(hb);
    if (clash) { out.problems.push(...clash); return out; }
    return lend(hb, () => sayWanted(lintInner(unpacked, opts, out, hb)));
  } catch {
    // Whatever slipped past the checks (a value of a kind no field holds) is one refusal, never a throw.
    out.problems.push('module: Something in it is not what its field should hold, so it cannot be read as a module.');
    out.ok = false;
    return out;
  }
}
// The packs a module carries, vetted: { problems: [{ at, text }], records, overlay }. Only for a module whose own budget is met (the linter says what is over).
function carriedPacks(unpacked, limits) {
  const none = { problems: [], records: [], overlay: null }, hb = unpacked?.data?.homebrew;
  if (!Array.isArray(hb) || !hb.length || budget(unpacked, { ...ADVENTURE_LIMITS, ...limits }).length) return none;
  const { problems, records, overlay } = vetCarried(hb);
  // Every pack is good by itself and the set is refused: two of the module's own packs clash.
  const clash = !overlay && problems.length && records.length === hb.length ? problems.map((p) => `${p.at}: ${p.text}`) : null;
  return { problems, records, overlay, clash };
}
const lend = (hb, fn) => (hb.overlay ? usingBeside(hb.overlay, fn) : fn());
// What the DM is told of a pack the module names at another version than the one the table has (#2253): words only, the table's is used.
export function packVersionNotes(manifest, here = installedPacks()) {
  const out = [];
  for (const w of Array.isArray(manifest?.needs?.homebrew) ? manifest.needs.homebrew : []) {
    const has = here.find((p) => p.id === w?.id);
    if (!has || w.version === undefined || has.version === w.version) continue;
    out.push({ section: 'needs', sentence: `This module asks for version ${w.version} of the pack "${has.data?.pack?.name ?? w.id}"; this table has version ${has.version}, and that is the one it uses.` });
  }
  return out;
}
// A module that is refused while a pack it wants (names and does not carry) is not among those lent says that first: it is likely why (#2218).
function sayWanted(out) {
  const here = installedPacks();
  out.unsupported.push(...packVersionNotes({ needs: { homebrew: out.packs.wanted } }, here));
  const gone = out.packs.wanted.filter((w) => !here.some((p) => p.id === w.id));       // one of another version is a note (`packVersionNotes`), not a missing pack
  if (out.ok || !gone.length) return out;
  const one = gone.length === 1, names = gone.map((w) => `"${w.id}"${w.version === undefined ? '' : ` (version ${w.version})`}`).join(' and ');
  out.problems.unshift(`This module needs the homebrew ${one ? 'pack' : 'packs'} ${names}, which it does not carry and this table does not have. At your table, add ${one ? 'the pack (or switch it on)' : 'the packs (or switch them on)'} in Homebrew packs, then add the module again.`);
  return out;
}
// Why the module's packs cannot be lent beside those installed, as the one sentence to say, or null. The same id is the same pack or it is refused,
// as the table refuses it when the module is added (content/packs.js `addCarried`).
function besideProblem(hb) {
  if (!hb.overlay) return null;
  const here = installedPacks();
  for (const r of hb.records) {
    const mine = here.find((p) => p.id === r.id);
    if (mine && hashOf(mine.data) !== r.hash) return [`The module carries the pack "${r.id}" (version ${r.version}), and ${mine.version !== r.version ? `version ${mine.version} of it is loaded here` : `a pack of that id with other contents (version ${mine.version}) is loaded here`}. A pack is one thing at a table: remove the one loaded here, or update it, and add the module again.`];
  }
  try { usingBeside(hb.overlay, () => {}); }
  catch (err) {
    if (!(err instanceof PackError)) throw err;
    return [`The module's homebrew cannot be used beside the packs loaded here: ${err.problems[0].replace(/^pack: /, '')}.`];
  }
  return null;
}
// What the module's packs are, as `needs.homebrew` writes a pack: the hash with or without its "sha256:".
const bareHash = (h) => (typeof h === 'string' ? h.replace(/^sha256:/, '') : h);

function lintInner(unpacked, opts, out, hb = { problems: [], records: [], overlay: null }) {
  const L = { ...ADVENTURE_LIMITS, ...(opts.limits ?? {}) };
  const say = (path, msg) => { if (out.problems.length < L.problems) out.problems.push(path ? `${path}: ${msg}` : msg); else out.more++; };
  const done = () => { out.ok = out.problems.length === 0; return out; };
  const fromBudget = budget(unpacked, L);
  if (fromBudget.length) { for (const p of fromBudget) say('', p); return done(); }
  const rawManifest = unpacked.manifest;
  if (typeof rawManifest.v === 'number' && rawManifest.v > ADVENTURE_V) { say('v', `This module is format ${rawManifest.v}; this game reads format ${ADVENTURE_V}. Update the game.`); return done(); }
  if (rawManifest.format !== ADVENTURE_FORMAT) { say('format', `It is not an adventure module: its format must be "${ADVENTURE_FORMAT}".`); return done(); }
  if (rawManifest.v !== ADVENTURE_V) { say('v', `The format version is ${JSON.stringify(rawManifest.v)}; this game reads ${ADVENTURE_V}.`); return done(); }
  const { manifest, data } = migrateAdventure(unpacked);
  const content = opts.content ?? { monster: (id) => (typeof id === 'string' && Object.hasOwn(CONTENT.monsters, id) ? CONTENT.monsters[id] : null) };
  const grids = opts.grids ?? ['hex', 'square'];
  const found = Array.isArray(opts.found) ? opts.found : Array.isArray(unpacked.found) ? unpacked.found : [];

  // Helpers over one value. Each says what is wrong and returns whether it was right.
  const closed = (o, keys, path) => { for (const k of Object.keys(o)) if (!keys.includes(k)) say(path, `"${k}" is not a field a module has here.`); };
  const str = (path, v, max, { required = true, label = 'text' } = {}) => {
    if (v === undefined && !required) return true;
    if (typeof v !== 'string' || (required && !v.trim())) { say(path, `needs ${label}.`); return false; }
    if (letters(v) > max) { say(path, `is ${thousands(letters(v))} letters long; the most is ${thousands(max)}.`); return false; }
    return true;
  };
  const list = (path, v, most, what) => {
    if (!Array.isArray(v)) { say(path, `must be a list.`); return null; }
    if (v.length > most) { say(path, `has ${thousands(v.length)} ${what}; the most is ${thousands(most)}.`); return null; }
    return v;
  };
  const idOf = (rec, i) => (isRec(rec) && idOk(rec.id) ? rec.id : String(i));

  // ---- the manifest
  closed(manifest, KEYS.manifest, '');
  const mod = manifest.module;
  if (!isRec(mod)) say('module', 'is missing: the module says what it is.');
  else {
    closed(mod, KEYS.module, 'module');
    if (!idOk(mod.id)) say('module/id', `must be lower-case letters and digits joined by single hyphens, at most ${L.id} letters.`);
    str('module/title', mod.title, L.title, { label: 'a title' });
    if (!whole(mod.version, 1, 1e6)) say('module/version', 'must be a whole number of 1 or more.');
    str('module/by', mod.by, L.by, { label: 'the author\'s words' });
    str('module/blurb', mod.blurb, L.blurb, { required: false });
    if (!['one-shot', 'campaign'].includes(mod.kind)) say('module/kind', 'must be "one-shot" or "campaign".');
    if (mod.level !== undefined) {
      const v = mod.level;
      if (!isRec(v)) say('module/level', 'must be { start, min, max }.');
      else {
        closed(v, ['start', 'min', 'max'], 'module/level');
        const ok = ['start', 'min', 'max'].every((k) => whole(v[k], 1, 20));
        if (!ok) say('module/level', 'start, min and max are character levels, 1 to 20.');
        else if (!(v.min <= v.start && v.start <= v.max)) say('module/level', 'must have min at most start, and start at most max.');
      }
    }
    if (mod.party !== undefined) {
      const v = mod.party;
      if (!isRec(v)) say('module/party', 'must be { min, max }.');
      else {
        closed(v, ['min', 'max'], 'module/party');
        if (!whole(v.min, 1, 12) || !whole(v.max, 1, 12) || v.min > v.max) say('module/party', 'min and max are party sizes, 1 to 12, with min at most max.');
      }
    }
    if (mod.length !== undefined) {
      const v = mod.length;
      if (!isRec(v)) say('module/length', 'must be { sessions, hours }.');
      else {
        closed(v, ['sessions', 'hours'], 'module/length');
        if (!whole(v.sessions, 1, 1000) || typeof v.hours !== 'number' || !(v.hours > 0 && v.hours <= 10000)) say('module/length', 'sessions is a whole number and hours a positive number.');
      }
    }
    if (!['srd-only', 'private'].includes(mod.content)) say('module/content', 'must be "srd-only" or "private".');
    if (typeof mod.made !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(mod.made) || Number.isNaN(Date.parse(`${mod.made}T00:00:00Z`)) || new Date(`${mod.made}T00:00:00Z`).toISOString().slice(0, 10) !== mod.made) say('module/made', 'must be a date written year-month-day.');
    const lic = mod.licence;
    if (!isRec(lic)) say('module/licence', 'is missing: a module declares its licence.');
    else {
      closed(lic, KEYS.licence, 'module/licence');
      if (typeof lic.name !== 'string' || !/^[A-Za-z0-9.+-]{1,40}$/.test(lic.name)) say('module/licence/name', 'must be an SPDX id such as CC-BY-4.0, or "all-rights-reserved", or "other".');
      str('module/licence/attribution', lic.attribution, L.attribution, { label: 'the credit the author asks for' });
      str('module/licence/srd', lic.srd, L.srd, { required: mod.content === 'srd-only', label: 'the SRD\'s attribution sentence' });
      if (mod.content === 'srd-only' && typeof lic.srd === 'string' && lic.srd !== SRD_ATTRIBUTION) say('module/licence/srd', 'is not the SRD\'s attribution sentence exactly as the game has it.');
      str('module/licence/text', lic.text, L.licenceText, { required: lic.name === 'other', label: 'the licence\'s text' });
    }
  }
  const needs = manifest.needs;
  if (!isRec(needs)) say('needs', 'is missing: the module says what a table must have.');
  else {
    closed(needs, KEYS.needs, 'needs');
    if (needs.rules !== 'srd-5.2.1') say('needs/rules', `must be "srd-5.2.1"; this game plays that.`);
    if (!['hex', 'square', 'both'].includes(needs.grid)) say('needs/grid', 'must be "hex", "square" or "both".');
    else if (!(needs.grid === 'both' ? grids.length > 0 && ['hex', 'square'].every((g) => grids.includes(g)) : grids.includes(needs.grid))) say('needs/grid', `this table does not draw ${needs.grid === 'both' ? 'both' : needs.grid} maps.`);
    const wanted = needs.homebrew;
    if (wanted !== undefined) {
      const l = list('needs/homebrew', wanted, HOMEBREW_LIMITS.packs, 'packs');
      if (l) {
        const seen = new Set();
        l.forEach((p, i) => {
          const at = `needs/homebrew/${i}`;
          if (!isRec(p)) { say(at, 'must be { id, version, hash }.'); return; }
          closed(p, KEYS.homebrew, at);
          if (typeof p.id !== 'string' || !ID.test(p.id) || p.id.length > HOMEBREW_LIMITS.name) say(at, 'its id is a pack\'s id: lower-case letters and digits joined by single hyphens.');
          else if (seen.has(p.id)) say(at, `the pack "${p.id}" is listed twice.`);
          else seen.add(p.id);
          if (p.version !== undefined && !whole(p.version, 1, 1e6)) say(at, 'its version is a whole number of 1 or more.');
          if (p.hash !== undefined && !(typeof p.hash === 'string' && SHA.test(bareHash(p.hash)))) say(at, 'its hash is 64 hex digits (lower case), as the table\'s list of packs gives it.');
          // A pack the module carries is the one it names: the same version and hash. One it only names is the table's to have (the dialog says so).
          const has = hb.records.find((r) => r.id === p.id);
          if (has) {
            if ((p.version !== undefined && p.version !== has.version) || (p.hash !== undefined && bareHash(p.hash) !== has.hash)) say(at, `the pack "${p.id}" the module carries is not the version and hash it names.`);
          } else if (typeof p.id === 'string') out.packs.wanted.push({ id: p.id, ...(p.version !== undefined ? { version: p.version } : {}), ...(p.hash !== undefined ? { hash: bareHash(p.hash) } : {}) });
        });
      }
    }
    if (mod?.content === 'srd-only' && isRec(data) && data.homebrew !== undefined) say('homebrew', 'a module that says it is SRD-only carries no homebrew pack.');
  }
  const ref = manifest.data;
  if (!isRec(ref)) say('data', 'is missing: the manifest names the data file.');
  else {
    closed(ref, KEYS.dataRef, 'data');
    if (ref.file !== 'adventure.json') say('data/file', 'must be "adventure.json".');
    if (!whole(ref.bytes, 0, L.dataBytes)) say('data/bytes', `must be a whole number of bytes, at most ${thousands(L.dataBytes)}.`);
    if (typeof ref.sha256 !== 'string' || !SHA.test(ref.sha256)) say('data/sha256', 'must be 64 hex digits (lower case).');
  }

  // ---- the picture list
  const pictures = isRec(manifest.pictures) ? manifest.pictures : null;
  const assets = new Set();
  if (!pictures) say('pictures', 'is missing: the manifest lists every picture ({} for none).');
  else {
    const ids = Object.keys(pictures);
    if (ids.length > L.pictures) say('pictures', `has ${thousands(ids.length)} pictures; the most is ${L.pictures}.`);
    else {
      let total = 0;
      const files = new Set();
      for (const id of ids) {
        const p = pictures[id], path = `pictures/${idOk(id) ? id : quote(id)}`;
        if (!idOk(id)) { say(path, `a picture's id is lower-case letters and digits joined by single hyphens, at most ${L.id} letters.`); continue; }
        if (!isRec(p)) { say(path, 'must be { file, mime, bytes, sha256 }.'); continue; }
        assets.add(id);
        closed(p, KEYS.picture, path);
        if (typeof p.file !== 'string' || !/^pictures\/[a-z0-9_-][a-z0-9_.-]*$/.test(p.file) || p.file.length > 100) say(path, `its file must be "pictures/" and a name of a-z, 0-9, "-", "_" and ".", at most 100 letters in all.`);
        else if (files.has(p.file)) say(path, `its file ${quote(p.file)} is the file of another picture.`);
        else files.add(p.file);
        if (!PICTURE_TYPES.includes(p.mime)) say(path, `its type must be ${PICTURE_TYPES.join(', ')}.`);
        if (!whole(p.bytes, 1, L.pictureBytes)) say(path, `its size must be a whole number of bytes, 1 to ${thousands(L.pictureBytes)}.`);
        else total += p.bytes;
        if (typeof p.sha256 !== 'string' || !SHA.test(p.sha256)) say(path, 'its fingerprint (sha256) must be 64 hex digits (lower case).');
      }
      if (total > L.picturesBytes) say('pictures', `take ${thousands(total)} bytes in all; the most is ${thousands(L.picturesBytes)}.`);
    }
  }
  for (const id of found) if (typeof id === 'string' && !assets.has(id)) say(`pictures/${idOk(id) ? id : quote(id)}`, 'the module holds a picture the picture list does not name.');
  out.missing = [...assets].filter((id) => !found.includes(id));
  const used = new Set();
  const picture = (path, v) => {
    if (v === undefined) return;
    if (typeof v !== 'string' || !assets.has(v)) say(path, `no picture ${quote(v)} in the picture list.`);
    else used.add(v);
  };

  // ---- the data
  if (!isRec(data)) { say('', 'The module has no data.'); return done(); }
  closed(data, KEYS.data, '');
  // The module's own packs (#1727): each as a DM's pack is checked, and the set as a table would hold it.
  if (data.homebrew !== undefined) {
    if (!Array.isArray(data.homebrew)) say('homebrew', 'must be a list of packs.');
    else {
      for (const p of hb.problems) say(p.at, p.text);
      out.packs.carried = hb.records.map((r) => ({ id: r.id, version: r.version, hash: r.hash }));
    }
  }

  // settings: SETTINGS keys and values, and the three a module may preset for admission.
  if (data.settings !== undefined) {
    if (!isRec(data.settings)) say('settings', 'must be an object of table settings.');
    else {
      for (const [k, v] of Object.entries(data.settings)) {
        const choices = Object.hasOwn(SETTINGS, k) ? SETTINGS[k] : Object.hasOwn(MODULE_SETTINGS, k) ? MODULE_SETTINGS[k] : null;
        if (k === 'level') {
          const ok = whole(v, 1, 20) || (isRec(v) && Object.keys(v).every((x) => x === 'min' || x === 'max') && whole(v.min, 1, 20) && whole(v.max, 1, 20) && v.min <= v.max);
          if (!ok) say('settings/level', 'must be a character level 1 to 20, or { min, max }.');
        } else if (!choices) say(`settings/${k}`, 'is not a table setting; a module cannot set it.');
        else if (!choices.includes(v)) say(`settings/${k}`, `can be ${choices.join(', ')}.`);
      }
    }
  }

  // maps: each a map document, linted by the map linter, on a grid the module says it needs.
  const maps = new Map();                          // id -> { doc, levels: Set, regions: Map, entries: Set }
  if (data.maps === undefined) say('maps', 'is missing: a module has at least one map.');
  else if (!isRec(data.maps)) say('maps', 'must be an object of map documents by id.');
  else {
    const ids = Object.keys(data.maps);
    if (ids.length > L.maps) say('maps', `has ${ids.length} maps; the most is ${L.maps}.`);
    else {
      if (!ids.length) say('maps', 'is empty: a module has at least one map.');
      for (const id of ids) {
        const path = `maps/${idOk(id) ? id : quote(id)}`, m = data.maps[id];
        if (!idOk(id)) { say(path, `a map's id is lower-case letters and digits joined by single hyphens, at most ${L.id} letters.`); continue; }
        if (!isRec(m)) { say(path, 'is not a map document.'); continue; }
        let size = 0;
        try { size = new TextEncoder().encode(JSON.stringify(m)).length; } catch { say(path, 'is not a map document.'); continue; }
        if (size > L.mapBytes) { say(path, `is ${thousands(size)} bytes as JSON; the most for a map is ${thousands(L.mapBytes)}.`); continue; }
        let doc;
        try { doc = migrateMap(structuredClone(m)); } catch { say(path, 'is not a map document.'); continue; }
        if (doc?.holding) say(path, 'is marked as a holding map, which is the engine\'s own.');
        // A level's background names a picture of the module (its asset id), which the table's store gives an id on import.
        for (const l of Array.isArray(doc?.levels) ? doc.levels : []) {
          if (!isRec(l) || l.image === undefined) continue;
          if (isRec(l.image) && typeof l.image.asset === 'string' && assets.has(l.image.asset)) { used.add(l.image.asset); l.image = { ...l.image, asset: 'module-picture' }; }
          else say(`${path}`, `level ${quote(l.id)} has a background that names no picture of the module.`);
        }
        let problems;
        try { problems = [...lintMap(doc), ...mapShape(doc)]; } catch { say(path, 'is not a map document.'); continue; }
        for (const p of problems.slice(0, 5)) say(path, p);
        if (problems.length > 5) say(path, `and ${problems.length - 5} more problems with this map.`);
        if (problems.length) continue;
        if (needs?.grid && needs.grid !== 'both' && ['hex', 'square'].includes(needs.grid) && doc.grid !== needs.grid) say(path, `is drawn on ${doc.grid === 'hex' ? 'hexes' : 'squares'}, and the module says it needs ${needs.grid === 'hex' ? 'hexes' : 'squares'}.`);
        maps.set(id, { doc, levels: new Set(doc.levels.map((l) => l.id)), regions: new Map(doc.regions.map((r) => [r.id, r])), entries: new Set((doc.entries ?? []).map((e) => e.id)) });
      }
    }
  }

  // world: travel.md's world pack, its battle maps and pictures the module's own (A11). The world linter reads it with the module's maps and picture list lent.
  const places = new Map();                        // the places of the module's world, by id (empty for a world that does not lint)
  if (data.world !== undefined) {
    if (!isRec(data.world)) say('world', 'must be an object.');
    else {
      const lent = { maps: Object.fromEntries(Object.keys(isRec(data.maps) ? data.maps : {}).map((id) => [id, maps.get(id)?.doc ?? null])), pictures: assets, used };
      let bad;
      try { bad = lintWorld(data.world, { monster: (id) => !!content.monster(id), module: lent }); } catch { bad = ['It could not be read as a world.']; }
      for (const b of bad) say('world', b);
      if (!bad.length) for (const n of data.world.nodes ?? []) places.set(n.id, n);
      if (!bad.length && opts.atlas !== true) out.unsupported.push({ section: 'world', sentence: NO_ATLAS });
    }
  }

  // A place on a map (docs/specs/adventure-places.md, Decision 1): a region, or one cell of one level. One check for notes, handouts and scenes.
  const place = (path, at) => {
    if (!isRec(at)) { say(path, 'must be { map, region } or { map, level, q, r }.'); return; }
    const cell = at.region === undefined && ['level', 'q', 'r'].some((k) => at[k] !== undefined);
    closed(at, cell ? ['map', 'level', 'q', 'r'] : ['map', 'region'], path);
    if (typeof at.map !== 'string' || !own(data.maps, at.map)) { say(path, `the map ${quote(at.map)} is not in this module.`); return; }
    const m = maps.get(at.map);
    if (!m) return;                                     // the map itself is refused above
    if (!cell) { if (typeof at.region !== 'string' || !m.regions.has(at.region)) say(path, `Region ${quote(at.region)} is not a region of this map.`); return; }
    if (typeof at.level !== 'string' || !m.levels.has(at.level)) say(path, `Level ${quote(at.level)} is not a level of this map.`);
    else if (!Number.isInteger(at.q) || !Number.isInteger(at.r)) say(path, 'a cell is { map, level, q, r }, with whole numbers for q and r.');
    else if (!Object.hasOwn(m.doc.levels.find((l) => l.id === at.level).tiles, col(at))) say(path, `there is no floor at ${at.q},${at.r} on level ${at.level}.`);
  };

  // npcs and scenes are checked together (each names the other); ids first.
  const npcs = data.npcs === undefined ? [] : list('npcs', data.npcs, L.npcs, 'NPCs') ?? [];
  const scenes = data.scenes === undefined ? [] : list('scenes', data.scenes, L.scenes, 'scenes') ?? [];
  const taken = (section, items) => {
    const seen = new Set();
    items.forEach((x, i) => {
      if (!isRec(x)) { say(`${section}/${i}`, 'is not a record.'); return; }
      if (!idOk(x.id)) say(`${section}/${i}`, `needs an id: lower-case letters and digits joined by single hyphens, at most ${L.id} letters.`);
      else if (seen.has(x.id)) say(`${section}/${x.id}`, 'its id is used twice.');
      else seen.add(x.id);
    });
    return seen;
  };
  const npcIds = taken('npcs', npcs), sceneIds = taken('scenes', scenes);
  const monsterOk = (path, id) => {
    if (typeof id !== 'string' || !content.monster(id)) { say(path, `no such monster ${quote(id)}.`); return false; }
    return true;
  };

  // encounters
  const encounters = data.encounters === undefined ? [] : list('encounters', data.encounters, L.encounters, 'encounters') ?? [];
  const encIds = taken('encounters', encounters);
  let creaturesTotal = 0;                         // placing stops once this is over the cap: no work past what a module may hold
  encounters.forEach((e, i) => {
    if (!isRec(e)) return;
    const path = `encounters/${idOf(e, i)}`;
    closed(e, KEYS.encounter, path);
    str(`${path}/name`, e.name, L.name, { label: 'a name' });
    str(`${path}/tactics`, e.tactics, L.text, { required: false });
    if (e.stage !== undefined && !['start', 'dm'].includes(e.stage)) say(`${path}/stage`, 'must be "start" or "dm".');
    const m = typeof e.map === 'string' && own(data.maps, e.map) ? maps.get(e.map) : null;
    if (typeof e.map !== 'string' || !own(data.maps, e.map)) say(`${path}/map`, `the map ${quote(e.map)} is not in this module.`);
    if (e.region !== undefined) {
      if (typeof e.region !== 'string') say(`${path}/region`, 'must be the id of a region.');
      else if (m && !m.regions.has(e.region)) say(`${path}/region`, `Region ${quote(e.region)} is not a region of this map.`);
    }
    if (e.budget !== undefined) {
      if (!isRec(e.budget)) say(`${path}/budget`, 'must be { difficulty, level, size }.');
      else {
        closed(e.budget, KEYS.budget, `${path}/budget`);
        if (!['low', 'moderate', 'high'].includes(e.budget.difficulty)) say(`${path}/budget`, 'difficulty must be low, moderate or high.');
        if (!whole(e.budget.level, 1, 20) || !whole(e.budget.size, 1, 12)) say(`${path}/budget`, 'level is a character level, 1 to 20, and size a party size, 1 to 12.');
      }
    }
    const cs = list(`${path}/creatures`, e.creatures, L.creatures, 'creatures');
    if (!cs) return;
    if (!cs.length) say(`${path}/creatures`, 'is empty: an encounter has creatures.');
    let count = 0, xp = 0, ok = true;
    const standIns = [], bodies = [];                // the bodies of this encounter, to place together
    cs.forEach((c, j) => {
      const cp = `${path}/creatures/${j}`;
      if (!isRec(c)) { say(cp, 'must be { monster, count, at }.'); ok = false; return; }
      closed(c, KEYS.creature, cp);
      const known = monsterOk(cp, c.monster);
      const n = c.count === undefined ? 1 : c.count;
      if (!whole(n, 1, L.creatures)) { say(cp, `its count is a whole number, 1 to ${L.creatures}.`); ok = false; return; }
      count += n;
      if (c.hidden !== undefined && typeof c.hidden !== 'boolean') say(cp, 'hidden must be true or false.');
      if (c.name !== undefined) { str(`${cp}/name`, c.name, L.name, { label: 'a name' }); if (known) standIns.push({ monster: c.monster, name: c.name }); }
      if (!known) ok = false;
      const rec = known ? content.monster(c.monster) : null;
      if (rec && typeof rec.xp === 'number') xp += rec.xp * n;
      // where they stand: a cell, or a region
      const at = c.at;
      if (!isRec(at)) { say(`${cp}/at`, 'must be a cell { level, q, r } or a region { region }.'); ok = false; return; }
      if (at.region !== undefined) {
        closed(at, ['region'], `${cp}/at`);
        if (typeof at.region !== 'string') { say(`${cp}/at`, 'region must be the id of a region.'); ok = false; return; }
        if (m && !m.regions.has(at.region)) { say(`${cp}/at`, `Region ${quote(at.region)} is not a region of this map.`); ok = false; return; }
        bodies.push({ cp, region: at.region, size: rec?.size ?? 'medium', n, known });
      } else {
        closed(at, ['level', 'q', 'r'], `${cp}/at`);
        if (!Number.isInteger(at.q) || !Number.isInteger(at.r) || (at.level !== undefined && typeof at.level !== 'string')) { say(`${cp}/at`, 'a cell is { level, q, r }, with whole numbers for q and r.'); ok = false; return; }
        if (n !== 1) { say(`${cp}/at`, 'a cell holds one creature; use a region for a group.'); ok = false; return; }
        if (m) {
          const levels = at.level === undefined ? m.doc.levels : m.doc.levels.filter((l) => l.id === at.level);
          if (at.level !== undefined && !levels.length) { say(`${cp}/at`, `Level ${quote(at.level)} is not a level of this map.`); ok = false; return; }
          const level = levels.find((l) => l.tiles[col(at)]);
          if (!level) { say(`${cp}/at`, `There is no ground at ${at.q},${at.r}.`); ok = false; return; }
          bodies.push({ cp, cell: at, level, size: rec?.size ?? 'medium', n: 1, known });
        }
      }
    });
    if (count > L.creatures) { say(`${path}/creatures`, `holds ${count} creatures; the most for an encounter is ${L.creatures}.`); return; }
    creaturesTotal += count;
    const over = creaturesTotal > L.creaturesTotal;
    out.encounters[idOf(e, i)] = { xp, creatures: count, standIns };
    // Placing them, as `stage` will: all or none, never moved quietly.
    if (!ok || !m || over) return;
    const set = [], P = (m.P ??= newPlacing(m.doc));
    for (const b of bodies) {
      if (!b.known) continue;
      const body = Array.from({ length: b.n }, () => ({ size: b.size }));
      const r = b.region !== undefined ? placeWith(P, m.doc, b.region, body, set) : placeAt(P, m.doc, b.level, b.cell, body[0], set);
      if (!r.ok) { say(`${b.cp}/at`, r.error); break; }
      r.at.forEach((pos) => set.push({ size: b.size, pos }));
    }
  });
  if (creaturesTotal > L.creaturesTotal) say('encounters', `hold ${thousands(creaturesTotal)} creatures in all; the most is ${thousands(L.creaturesTotal)}.`);

  // npcs
  npcs.forEach((n, i) => {
    if (!isRec(n)) return;
    const path = `npcs/${idOf(n, i)}`;
    closed(n, KEYS.npc, path);
    str(`${path}/name`, n.name, L.name, { label: 'a name' });
    str(`${path}/roleplay`, n.roleplay, L.text, { required: false });
    if (n.monster !== undefined) monsterOk(`${path}/monster`, n.monster);
    picture(`${path}/portrait`, n.portrait);
    if (n.scenes !== undefined) {
      const l = list(`${path}/scenes`, n.scenes, L.scenes, 'scenes');
      if (l) l.forEach((s, j) => { if (typeof s !== 'string' || !sceneIds.has(s)) say(`${path}/scenes/${j}`, `the scene ${quote(s)} is not in this module.`); });
    }
  });

  // scenes
  const handoutIds = new Set((Array.isArray(data.handouts) ? data.handouts : []).filter(isRec).map((h) => h.id));
  scenes.forEach((sc, i) => {
    if (!isRec(sc)) return;
    const path = `scenes/${idOf(sc, i)}`;
    closed(sc, KEYS.scene, path);
    str(`${path}/title`, sc.title, L.title, { label: 'a title' });
    str(`${path}/notes`, sc.notes, L.text, { required: false });
    str(`${path}/readAloud`, sc.readAloud, L.text, { required: false });
    picture(`${path}/image`, sc.image);
    if (sc.present !== undefined) {
      const l = list(`${path}/present`, sc.present, L.present, 'people');
      if (l) {
        const seen = new Set();
        l.forEach((p, j) => {
          if (typeof p !== 'string' || !npcIds.has(p)) say(`${path}/present/${j}`, `the person ${quote(p)} is not an NPC of this module.`);
          else if (seen.has(p)) say(`${path}/present/${j}`, `${quote(p)} is listed twice.`);
          else seen.add(p);
        });
      }
    }
    if (sc.at !== undefined) place(`${path}/at`, sc.at);
    if (sc.handouts !== undefined) {
      const l = list(`${path}/handouts`, sc.handouts, L.sceneHandouts, 'handouts');
      if (l) {
        const seen = new Set();
        l.forEach((h, j) => {
          if (typeof h !== 'string' || !handoutIds.has(h)) say(`${path}/handouts/${j}`, `the handout ${quote(h)} is not in this module.`);
          else if (seen.has(h)) say(`${path}/handouts/${j}`, `${quote(h)} is listed twice.`);
          else seen.add(h);
        });
      }
    }
  });

  // handouts
  const handouts = data.handouts === undefined ? [] : list('handouts', data.handouts, L.handouts, 'handouts') ?? [];
  taken('handouts', handouts);
  handouts.forEach((h, i) => {
    if (!isRec(h)) return;
    const path = `handouts/${idOf(h, i)}`;
    closed(h, KEYS.handout, path);
    str(`${path}/title`, h.title, L.title, { label: 'a title' });
    str(`${path}/text`, h.text, L.text, { required: false });
    picture(`${path}/asset`, h.asset);
    if (h.at !== undefined) place(`${path}/at`, h.at);
    str(`${path}/found`, h.found, L.found, { required: false });
    if (!(typeof h.text === 'string' && h.text.trim()) && h.asset === undefined) say(path, 'needs a picture or some text.');
  });

  // notes: DM-only, tied to a place on a map
  const notes = data.notes === undefined ? [] : list('notes', data.notes, L.notes, 'notes') ?? [];
  taken('notes', notes);
  notes.forEach((n, i) => {
    if (!isRec(n)) return;
    const path = `notes/${idOf(n, i)}`;
    closed(n, KEYS.note, path);
    str(`${path}/title`, n.title, L.title, { label: 'a title' });
    str(`${path}/readAloud`, n.readAloud, L.text, { required: false });
    str(`${path}/dm`, n.dm, L.text, { required: false });
    place(`${path}/at`, n.at);
  });

  // markets and stores (A10): each market is a market pack as the table imports one (market.js, `lintMarket`, with the module's own ids; the
  // table puts the alias before them), each entry of `shops` a store to open from one of its templates, shown to nobody.
  const markets = new Map();                       // id -> the market, migrated
  const marketIds = new Set();
  const packs = data.markets === undefined ? [] : list('markets', data.markets, TRADE_LIMITS.markets, 'markets') ?? [];
  packs.forEach((raw, i) => {
    const named = isRec(raw) && typeof raw.id === 'string' && ID.test(raw.id);
    const path = `markets/${named ? raw.id : i}`;
    if (named && marketIds.has(raw.id)) { say(path, 'its id is used twice.'); return; }
    if (named) marketIds.add(raw.id);
    if (isRec(raw) && raw.assets !== undefined) { say(path, 'a module\'s market carries no pictures of its own: take "assets" out and use "icon:<name>" for art.'); return; }
    const doc = migrateMarket(structuredClone(raw)), bad = lintMarket(doc, marketEnv());
    for (const p of bad.slice(0, 5)) say(path, p);
    if (bad.length > 5) say(path, `and ${bad.length - 5} more problems with this market.`);
    if (!bad.length) markets.set(doc.id, doc);
  });
  // A shop on the map in play is found by its area's id alone, so one id on two maps would put the store on both.
  const areas = new Map();                         // area id -> the module's maps that have it
  for (const [id, m] of maps) for (const a of m.doc.areas ?? []) areas.set(a.id, [...(areas.get(a.id) ?? []), id]);
  const shops = data.shops === undefined ? [] : list('shops', data.shops, TRADE_LIMITS.shops, 'stores') ?? [];
  taken('shops', shops);
  shops.forEach((sh, i) => {
    if (!isRec(sh)) return;
    const path = `shops/${idOf(sh, i)}`;
    closed(sh, KEYS.shop, path);
    str(`${path}/name`, sh.name, TRADE_LIMITS.name, { required: sh.name !== undefined, label: 'a name' });      // left out, or a name
    if (typeof sh.market !== 'string' || !marketIds.has(sh.market)) say(`${path}/market`, `the market ${quote(sh.market)} is not in this module.`);
    else if (markets.has(sh.market) && !markets.get(sh.market).stores.some((t) => t.id === sh.template)) say(`${path}/template`, `${quote(sh.template)} is not a store of the market ${quote(sh.market)}.`);
    const at = sh.at;
    if (at === undefined) return;
    if (!isRec(at)) { say(`${path}/at`, 'must be { map, area }.'); return; }
    closed(at, ['map', 'area'], `${path}/at`);
    if (typeof at.map !== 'string' || !own(data.maps, at.map)) say(`${path}/at`, `the map ${quote(at.map)} is not in this module.`);
    else if (maps.has(at.map)) {
      if (!maps.get(at.map).doc.areas?.some((a) => a.id === at.area)) say(`${path}/at`, `${quote(at.area)} is not a shop area of this map.`);
      else if (areas.get(at.area).length > 1) say(`${path}/at`, `the shop area ${quote(at.area)} is on more than one map of this module (${areas.get(at.area).join(', ')}); give each map's area an id of its own.`);
    }
  });

  // route: the order of the map's places, where the order of its regions is not the order the party walks them
  if (data.route !== undefined) {
    const l = list('route', data.route, L.route, 'places');
    const seen = new Set();
    if (l) l.forEach((p, i) => {
      const path = `route/${i}`;
      if (!isRec(p)) { say(path, 'must be { map, region }.'); return; }
      closed(p, ['map', 'region'], path);
      if (typeof p.map !== 'string' || !own(data.maps, p.map)) say(path, `the map ${quote(p.map)} is not in this module.`);
      else if (maps.has(p.map)) {
        const key = JSON.stringify([p.map, p.region]);
        if (typeof p.region !== 'string' || !maps.get(p.map).regions.has(p.region)) say(path, `Region ${quote(p.region)} is not a region of this map.`);
        else if (seen.has(key)) say(path, `the region ${quote(p.region)} of the map ${quote(p.map)} is listed twice.`);
        else seen.add(key);
      }
    });
  }

  // what the author may still want to place
  const inScene = new Set(scenes.filter(isRec).flatMap((sc) => (Array.isArray(sc.handouts) ? sc.handouts : [])));
  out.unplaced = [
    ...scenes.filter((sc) => isRec(sc) && idOk(sc.id) && sc.at === undefined).map((sc) => ({ section: 'scenes', id: sc.id })),
    ...handouts.filter((h) => isRec(h) && idOk(h.id) && h.at === undefined && !inScene.has(h.id)).map((h) => ({ section: 'handouts', id: h.id })),
  ];

  // pregens: sheets the engine's own check accepts
  const pregens = data.pregens === undefined ? [] : list('pregens', data.pregens, L.pregens, 'heroes') ?? [];
  taken('pregens', pregens);
  pregens.forEach((p, i) => {
    if (!isRec(p)) return;
    const path = `pregens/${idOf(p, i)}`;
    closed(p, KEYS.pregen, path);
    let bad;
    try { bad = validate(p.sheet); } catch { bad = ['It is not a sheet.']; }
    for (const b of bad.slice(0, 3)) say(`${path}/sheet`, b);
    // A hero built on a homebrew id that no pack of the module (or of the table) has would be made without it: refused here, as Begin refuses it.
    if (!bad.length) { const miss = unresolvedHomebrew(p.sheet); if (miss.length) say(`${path}/sheet`, `names ${miss.slice(0, 3).join(', ')}${miss.length > 3 ? ' and more' : ''}, which neither the module's packs nor this table's rules have.`); }
  });

  // links: the id of a module that may follow (it need not resolve: that module may never be added)
  if (data.links !== undefined) {
    const l = list('links', data.links, L.links, 'links');
    if (l) l.forEach((k, i) => {
      const path = `links/${i}`;
      if (!isRec(k)) { say(path, 'must be { to, text }.'); return; }
      closed(k, KEYS.link, path);
      // `from` and `node` make a link a route between two atlases (A11): from a place of this module's world to a place of the other module's, which is
      // looked up when both are in a campaign (`linkRoutes`). The rest is the route's own (travel.md, Decision 2): how it is travelled and how far it is.
      const routed = LINK_ROUTE.filter((f) => k[f] !== undefined);
      for (const f of ['from', 'node']) if (k[f] !== undefined && !idOk(k[f])) say(`${path}/${f}`, 'must be the id of a place: lower-case letters and digits joined by single hyphens.');
      if (k.from === undefined && k.node === undefined) { if (routed.length) say(path, `"${routed[0]}" is for a link between two places: give "from" (a place of this module's world) and "node" (a place of the other's).`); }
      else if (k.from === undefined || k.node === undefined) say(path, 'a link between places names both: "from" (a place of this module\'s world) and "node" (a place of the other module\'s).');
      else {
        if (k.entry !== undefined && !idOk(k.entry)) say(`${path}/entry`, 'must be the id of an entry of the place it goes to.');
        if (k.back !== undefined && typeof k.back !== 'boolean') say(`${path}/back`, 'is true (the way goes back too) or false.');
        if (!isRec(data.world)) say(`${path}/from`, 'the module has no world for the link to start in.');
        else if (idOk(k.from) && idOk(k.node) && places.size) {
          if (!places.has(k.from)) say(`${path}/from`, `the place ${quote(k.from)} is not in this module's world.`);
          else {
            // The far end cannot be read here: a stand-in of the same kind of id takes its place while the route's own numbers are checked.
            const C = { of: 'the module', node: (id) => (id === k.from ? places.get(id) : id === '@far' ? { id: '@far', kind: 'map' } : null), hasPin: () => false, hasEntry: () => null };
            lintRoute({ ...linkRoute(k, k.from, '@far'), id: 'link' }, C, (m) => say(path, m.replace(/^Route "link"/, 'the route')));
          }
        }
      }
      if (!idOk(k.to)) say(`${path}/to`, `must be the id of a module: lower-case letters and digits joined by single hyphens, at most ${L.id} letters (no "/").`);
      str(`${path}/text`, k.text, L.text, { label: 'the words for the hook' });
    });
  }

  // start: a map and where the party stands, with the clock and light, the first scene and the encounters placed at once
  const st = data.start;
  if (!isRec(st)) say('start', 'is missing: a module says where it starts.');
  else {
    closed(st, KEYS.start, 'start');
    const m = typeof st.map === 'string' && own(data.maps, st.map) ? maps.get(st.map) : null;
    if (typeof st.map !== 'string' || !own(data.maps, st.map)) say('start', `the map ${quote(st.map)} is not in this module.`);
    else if (m) {
      if (st.entry !== undefined && !m.entries.has(st.entry)) say('start', `the entry ${quote(st.entry)} is not an entry of the map ${quote(st.map)}.`);
      else if (st.entry === undefined && !m.doc.starts.length) say('start', `the map ${quote(st.map)} has no starts for the party to stand on.`);
    }
    // `node` is the place of the module's world the start map is (A11): a module's map in play is its place, so this says where in the atlas the party begins.
    if (st.node !== undefined) {
      const at = places.get(st.node);
      if (!isRec(data.world)) say('start/node', 'the module has no world for it to be a place of.');
      else if (!idOk(st.node)) say('start/node', 'must be the id of a place of the module\'s world.');
      else if (places.size && !at) say('start/node', `the place ${quote(st.node)} is not in this module's world.`);
      else if (at && !((at.kind === 'map' || at.kind === 'vessel') && at.map === st.map)) say('start/node', `the place ${quote(st.node)} does not show the start map ${quote(st.map)}: the module starts on the map of the place it starts at.`);
    }
    if (st.clock !== undefined && !whole(st.clock, 0, 1000000)) say('start/clock', 'must be a whole number of minutes, 0 to 1,000,000.');
    str('start/weather', st.weather, L.weather, { required: false });
    if (st.light !== undefined) {
      if (!isRec(st.light)) say('start/light', 'must be an object of light by level.');
      else for (const [lv, v] of Object.entries(st.light)) {
        if (m && !m.levels.has(lv)) say(`start/light/${lv}`, `the level ${quote(lv)} is not a level of the map ${quote(st.map)}.`);
        else if (!AMBIENT.includes(v)) say(`start/light/${lv}`, `can be ${AMBIENT.join(', ')}.`);
      }
    }
    // The states the map's objects start in (a portcullis raised): each object is one of the start map's, the state one its kind has (the map linter's own
    // test, on a copy with the states set), so a kind of a pack of the module is read with the module's packs lent.
    if (st.objects !== undefined) {
      if (!isRec(st.objects)) say('start/objects', 'must be an object of states by object id.');
      else if (m) {
        const doc = structuredClone(m.doc);
        let bad = false;
        for (const [id, v] of Object.entries(st.objects)) {
          const o = (doc.objects ?? []).find((x) => x.id === id);
          if (!o) { say(`start/objects/${idOk(id) ? id : quote(id)}`, `the object ${quote(id)} is not an object of the map ${quote(st.map)}.`); bad = true; }
          else if (typeof v !== 'string' || !v || v.length > L.id) { say(`start/objects/${id}`, 'its state is the name of one of its kind\'s states.'); bad = true; }
          else o.state = v;
        }
        if (!bad) for (const p of lintMap(doc).slice(0, 3)) say('start/objects', p);
      }
    }
    if (st.scene !== undefined && (typeof st.scene !== 'string' || !sceneIds.has(st.scene))) say('start/scene', `the scene ${quote(st.scene)} is not in this module.`);
    if (st.stage !== undefined) {
      const l = list('start/stage', st.stage, L.encounters, 'encounters');
      if (l) {
        const seen = new Set();
        l.forEach((x, i) => {
          if (typeof x !== 'string' || !encIds.has(x)) say(`start/stage/${i}`, `the encounter ${quote(x)} is not in this module.`);
          else if (seen.has(x)) say(`start/stage/${i}`, `${quote(x)} is listed twice.`);
          else seen.add(x);
        });
      }
    }
  }

  out.unused = [...assets].filter((id) => !used.has(id));
  return done();
}

// What a refusal says: the first `n` problems, then "and 14 more." (Decision 5, "Refusals").
export function refusal(result, n = 10) {
  const all = result.problems ?? [], more = all.length - Math.min(n, all.length) + (result.more ?? 0);
  return [...all.slice(0, n), ...(more > 0 ? [`and ${more} more.`] : [])];
}

// ---------- sharing (stage A16: Decision 9, "Sharing on the official server") ----------
// The licences a shared module may declare.
export const SHARED_LICENCES = Object.freeze(['CC-BY-4.0', 'CC0-1.0', 'CC-BY-SA-4.0']);
const HOMEBREW_ID = /^hb-[a-z0-9]+(?:-[a-z0-9]+)+$/;
// True when a string anywhere in the value is a homebrew pack's id (`hb-<pack>-<name>`).
function namesHomebrew(value) {
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') { if (HOMEBREW_ID.test(v)) return true; }
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) stack.push(v[k]);
  }
  return false;
}
// What stops a module being shared in a library, one sentence each; [] when it could be shared. Pure, never throws, and no packs
// of a table or a page are read, so the game and a library get the same verdict. It is not the linter: a library runs
// `lintAdventure` as well. Only what a program can check is checked. That the words and pictures are the author's own or openly
// licensed is the author's statement, made by `content: 'srd-only'`: it is asked for, never judged.
export function libraryProblems(unpacked) {
  const mod = isRec(unpacked?.manifest?.module) ? unpacked.manifest.module : {};
  const out = [];
  if (mod.content === 'private') out.push('It is marked private. A shared module is marked "srd-only".');
  else if (mod.content !== 'srd-only') out.push('It does not state that its words and pictures are your own or openly licensed (module/content "srd-only").');
  const lic = mod.licence, open = SHARED_LICENCES.join(', ');
  if (!isRec(lic)) out.push(`It declares no licence. A shared module's licence is one of ${open}.`);
  else {
    if (!SHARED_LICENCES.includes(lic.name)) out.push(`Its licence is ${quote(lic.name)}. A shared module's licence is one of ${open}.`);
    if (typeof lic.attribution !== 'string' || !lic.attribution.trim()) out.push('Its licence does not say how to credit the author.');
    if (lic.srd === undefined || lic.srd === '') out.push('Its licence lacks the SRD\'s attribution sentence.');
    else if (lic.srd !== SRD_ATTRIBUTION) out.push('Its SRD attribution sentence is not exactly as the game has it.');
  }
  const { homebrew, ...data } = isRec(unpacked?.data) ? unpacked.data : {};
  const wanted = unpacked?.manifest?.needs?.homebrew;
  if (homebrew !== undefined && !(Array.isArray(homebrew) && !homebrew.length)) out.push('It carries a homebrew pack. A shared module uses only SRD rules.');
  else if ((Array.isArray(wanted) && wanted.length) || namesHomebrew(data)) out.push('It uses homebrew rules. A shared module uses only SRD rules.');
  return out;
}

// ---------- pass 4: the JSON form, and the pictures as they are read ----------
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
const B64_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
// The bytes of base64 text (pure: no atob, no Buffer), or null for text that is not base64.
function bytesOf(text) {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !B64.test(text)) return null;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const d = (k) => Math.max(0, B64_DIGITS.indexOf(text[i + k]));
    const n = (d(0) << 18) | (d(1) << 12) | (d(2) << 6) | d(3);
    for (const b of [(n >> 16) & 255, (n >> 8) & 255, n & 255]) if (o < out.length) out[o++] = b;
  }
  return out;
}
// What the first bytes of a picture say it is (PNG, JPEG or WebP, the three the asset stores keep: `sniff` in
// packages/server/src/assets.js), or null. An SVG or an HTML page is none of them.
export function pictureType(b) {
  if (!(b instanceof Uint8Array) || b.length < 16) return null;
  const s = (x, y) => String.fromCharCode(...b.subarray(x, y));
  if (b[0] === 0x89 && s(1, 4) === 'PNG' && s(4, 8) === '\r\n\x1a\n' && s(12, 16) === 'IHDR') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[3] >= 0xc0) return 'image/jpeg';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP' && /^VP8[ LX]$/.test(s(12, 16))) return 'image/webp';
  return null;
}
// Reads the JSON form, `{ format: 'hextable-adventure-json', v: 1, manifest, data, pictures?: { [assetId]: base64 } }`,
// given as text or as a parsed value. Pictures present are checked against the manifest: the declared size, the type
// their bytes show, and (when `opts.sha256(bytes)` is given, the caller's hash, hex) the fingerprint. One that is not the
// file the manifest names is refused with its id. Returns { ok, problems, unpacked: { manifest, data, found, pictures } };
// the module itself is then linted (`lintAdventure`). Pictures left out make a lean copy.
export function readAdventureJson(input, opts = {}) {
  const bad = [];
  let doc = input;
  if (typeof input === 'string') { try { doc = JSON.parse(input); } catch { return { ok: false, problems: ['It is not JSON.'], unpacked: null }; } }
  if (!isRec(doc)) return { ok: false, problems: ['It is not an adventure module in JSON form: it is a JSON object.'], unpacked: null };
  if (doc.format !== ADVENTURE_JSON_FORMAT) return { ok: false, problems: [`format: It is not an adventure module in JSON form: its format must be "${ADVENTURE_JSON_FORMAT}".`], unpacked: null };
  if (typeof doc.v === 'number' && doc.v > ADVENTURE_V) return { ok: false, problems: [`v: This module is format ${doc.v}; this game reads format ${ADVENTURE_V}. Update the game.`], unpacked: null };
  if (doc.v !== ADVENTURE_V) return { ok: false, problems: [`v: The format version is ${JSON.stringify(doc.v)}; this game reads ${ADVENTURE_V}.`], unpacked: null };
  for (const k of Object.keys(doc)) if (!['format', 'v', 'manifest', 'data', 'pictures'].includes(k)) bad.push(`${k}: "${k}" is not a field the JSON form has.`);
  if (!isRec(doc.manifest) || !isRec(doc.data)) bad.push('manifest: The JSON form holds a manifest and the data, both objects.');
  if (doc.pictures !== undefined && !isRec(doc.pictures)) bad.push('pictures: must be an object of base64 pictures by asset id.');
  if (bad.length) return { ok: false, problems: bad, unpacked: null };
  const listed = isRec(doc.manifest.pictures) ? doc.manifest.pictures : {};
  const pictures = {}, found = [], notices = [];
  let more = 0;
  const say = (m) => { if (bad.length < ADVENTURE_LIMITS.problems) bad.push(m); else more++; };
  for (const id of Object.keys(doc.pictures ?? {})) {
    const path = `pictures/${idOk(id) ? id : quote(id)}`, entry = own(listed, id) ? listed[id] : null;
    if (!entry || !isRec(entry)) { say(`${path}: the module holds a picture the picture list does not name.`); continue; }
    const text = doc.pictures[id];
    if (typeof text !== 'string' || text.length % 4 !== 0 || !B64.test(text)) { say(`${path}: the picture is not base64.`); continue; }
    // The size is checked on the text before anything is decoded: a picture is at most as long as its manifest line says.
    if (!whole(entry.bytes, 1, ADVENTURE_LIMITS.pictureBytes) || text.length !== Math.ceil(entry.bytes / 3) * 4) { say(`${path}: the picture is not the file the module names (its size differs).`); continue; }
    const b = bytesOf(text);
    if (!b || b.length !== entry.bytes) { say(`${path}: the picture is not the file the module names (its size differs).`); continue; }
    const type = pictureType(b);
    if (!type) { say(`${path}: the picture is not a PNG, JPEG or WebP picture.`); continue; }
    if (type !== entry.mime) { say(`${path}: the picture is ${type}, not the ${entry.mime} the module names.`); continue; }
    if (typeof opts.sha256 === 'function' && opts.sha256(b) !== entry.sha256) { say(`${path}: the picture is not the file the module names (its fingerprint differs).`); continue; }
    pictures[id] = b;
    found.push(id);
  }
  if (found.length && typeof opts.sha256 !== 'function') notices.push('pictures: no hash was given, so the pictures\' fingerprints were not checked.');
  if (more) bad.push(`and ${more} more.`);
  return { ok: bad.length === 0, problems: bad, notices, unpacked: { manifest: doc.manifest, data: doc.data, found, pictures } };
}

// ---------- a module in a game (stage A2: docs/specs/adventure-module.md, Decisions 7 and 11) ----------
//   moduleRecord(alias, unpacked, hash)       what `campaign { add }` carries: the module's id, edition, hash, title, credit and level range, and
//                                             its `markets` and `shops` for the table to bring in (engine/dm.js, `bringGoods`)
//   rewriteAssets(data, ids)                  the data with the module's picture ids turned into the table's (`ids`: module id -> table id)
//   itemOf(module, record, section, id)       one prepared item as the table has it: the module's, with the DM's `prep` edits over it
//   fillStage(state, modules, action)         a `stage` action filled from the table's copies of its modules, as the server fills it
//   startAdventure(unpacked, seed, opts)      a new game from a module: an empty game, the module added, the party taken to its start
// All pure. The table (the server, or the solo game) keeps the modules; the state keeps only their records (engine/dm.js).
const MAP_ASSET = /^[A-Za-z0-9_-]{8,64}$/;            // map.js ASSET_ID: an id the table's store gave a file

export function moduleRecord(alias, unpacked, hash) {
  const m = unpacked?.manifest?.module ?? {};
  const h = typeof hash === 'string' && SHA.test(hash) ? `sha256:${hash}` : hash;
  const l = m.licence ?? {};
  return { alias, id: m.id, version: m.version, hash: h, title: m.title, by: m.by,
    licence: { name: l.name, attribution: l.attribution, ...(l.srd !== undefined ? { srd: l.srd } : {}) }, ...(isRec(m.level) ? { level: { start: m.level.start, min: m.level.min, max: m.level.max } } : {}),
    ...Object.fromEntries(['markets', 'shops'].filter((k) => unpacked?.data?.[k]?.length).map((k) => [k, structuredClone(unpacked.data[k])])) };
}

// A module's file as a DM is told of it: the first eight letters of its hash, enough to tell one zip of an edition from another.
export const fileCode = (hash) => String(hash ?? '').replace(/^sha256:/, '').slice(0, 8);

// The module's sections name pictures by the module's own ids (`a-gate`); the table keeps each picture in its store under an id of its
// own. Returns { data, dropped }: a copy of the data with every reference turned into the table's id, and the ids of the pictures the
// table does not have (a lean copy's), whose references are taken out (a level's background, a scene's picture, a portrait, a handout's
// picture; a handout left with neither text nor picture is left out of `data.handouts`). Nothing is dropped quietly: `dropped` says what.
export function rewriteAssets(data, ids = {}) {
  const out = structuredClone(data), dropped = new Set();
  const to = (v) => { if (typeof v !== 'string') return undefined; if (Object.hasOwn(ids, v) && MAP_ASSET.test(ids[v])) return ids[v]; dropped.add(v); return undefined; };
  for (const m of Object.values(isRec(out.maps) ? out.maps : {})) for (const l of Array.isArray(m?.levels) ? m.levels : []) if (isRec(l?.image)) { const a = to(l.image.asset); if (a) l.image.asset = a; else delete l.image; }
  for (const sc of Array.isArray(out.scenes) ? out.scenes : []) if (sc?.image !== undefined) { const a = to(sc.image); if (a) sc.image = a; else delete sc.image; }
  for (const n of Array.isArray(out.world?.nodes) ? out.world.nodes : []) if (n?.image !== undefined) { const a = to(n.image); if (a) n.image = a; else delete n.image; }
  for (const n of Array.isArray(out.npcs) ? out.npcs : []) if (n?.portrait !== undefined) { const a = to(n.portrait); if (a) n.portrait = a; else delete n.portrait; }
  if (Array.isArray(out.handouts)) {
    for (const h of out.handouts) if (h?.asset !== undefined) { const a = to(h.asset); if (a) h.asset = a; else delete h.asset; }
    const had = out.handouts;
    out.handouts = had.filter((h) => (typeof h?.text === 'string' && h.text.trim()) || h?.asset !== undefined);
    // A scene never lists a handout that was just left out, so the data the table keeps still lints.
    const lost = new Set(had.filter((h) => !out.handouts.includes(h)).map((h) => h?.id));
    if (lost.size) for (const sc of Array.isArray(out.scenes) ? out.scenes : []) if (Array.isArray(sc?.handouts)) sc.handouts = sc.handouts.filter((id) => !lost.has(id));
  }
  return { data: out, dropped: [...dropped] };
}

// One item of a module as this table has it: the module's record with the DM's edits (`delta.prep`) over it, or null when the module
// has no such item or the DM took it out.
export function itemOf(module, record, section, id) {
  const list = Array.isArray(module?.data?.[section]) ? module.data[section] : [];
  const base = list.find((x) => isRec(x) && x.id === id);
  if (!base) return null;
  const edit = record?.delta?.prep?.[`${section}/${id}`];
  if (edit?.removed) return null;
  return { ...structuredClone(base), ...structuredClone(edit?.set ?? {}) };
}

// ---------- places on a module's maps (docs/specs/adventure-places.md, stage P1) ----------
// Worked out from the DM's copy of the module and nothing else: no state, no action, nothing a player is sent.
const ROOM_GONE = 'its room is not on the map now';
const PLACED_KINDS = ['notes', 'encounters', 'scenes', 'handouts'];         // the order within one place
const records = (v) => (Array.isArray(v) ? v.filter(isRec) : []);

// The map a place is read on: the one the caller holds live (`opts.maps`), else the module's own.
function mapOf(module, id, opts) {
  if (!own(module?.data?.maps, id)) return null;
  const doc = (own(opts.maps, id) ? opts.maps[id] : null) ?? module.data.maps[id];
  if (!isRec(doc)) return null;
  return Array.isArray(doc.levels) ? doc : migrateMap(structuredClone(doc));      // only a map of before the levels needs migrating
}

// `at` on the map `mapId`, as { map, level, region, cell }. `level` null: the map no longer has the room (or the level) it names.
function spotOf(module, mapId, at, opts) {
  const doc = mapOf(module, mapId, opts);
  if (!doc || !isRec(at)) return null;
  const regions = records(doc.regions), levels = records(doc.levels);
  if (typeof at.region === 'string') {
    const r = regions.find((x) => x.id === at.region);
    return { map: mapId, level: r?.hexes?.length ? r.level : null, region: at.region, cell: null };
  }
  if (!Number.isInteger(at.q) || !Number.isInteger(at.r)) return null;
  // A creature's cell may leave the level out: the first level with ground there, as the linter and `stage` read it.
  const level = at.level === undefined ? levels.find((l) => own(l.tiles, col(at))) : levels.find((l) => l.id === at.level);
  const region = level ? regions.find((r) => r.level === level.id && r.hexes?.includes(col(at))) : undefined;
  return { map: mapId, level: level?.id ?? null, region: region?.id ?? null, cell: { q: at.q, r: at.r } };
}

// Where one item is: { map, level, region | null, cell | null }, or { scene } for a handout with no place that a scene hands over (the first
// scene in the file that lists it), or null. An encounter is at its `region`, else where its first creature stands. `level` is null when
// the map no longer has that room. `opts.maps`: { [map id]: map document } held live; `opts.record`: the table's record, for the DM's edits.
export function whereOf(module, section, item, opts = {}) {
  if (!isRec(item) || !PLACED_KINDS.includes(section)) return null;
  if (section === 'encounters') return spotOf(module, item.map, typeof item.region === 'string' ? { region: item.region } : item.creatures?.[0]?.at, opts);
  if (item.at !== undefined) return spotOf(module, item.at?.map, item.at, opts);
  if (section !== 'handouts') return null;
  // A scene's `handouts` is not a field the DM edits, so only a scene that lists it is read (and left out when the DM took it out).
  const scene = records(module?.data?.scenes).find((x) => Array.isArray(x.handouts) && x.handouts.includes(item.id) && itemOf(module, opts.record, 'scenes', x.id));
  return scene ? { scene: scene.id } : null;
}

// The cell of a region nearest the middle of its cells (of two as near, the lower q, then r): where a mark stands.
function middleCell(grid, keys) {
  const cells = keys.map((k) => { const c = parse(k); return { q: c.q, r: c.r, p: grid.center(c) }; });
  const mid = [0, 1].map((i) => cells.reduce((sum, c) => sum + c.p[i], 0) / cells.length);
  const off = (c) => Math.round(((c.p[0] - mid[0]) ** 2 + (c.p[1] - mid[1]) ** 2) * 1000);
  const best = cells.reduce((a, c) => ((off(c) - off(a) || c.q - a.q || c.r - a.r) < 0 ? c : a));
  return { q: best.q, r: best.r };
}

// The module's notes, encounters, scenes and handouts by place, in the order the party meets them: first what comes before the map (the start
// scene when it has no place, and the handouts it lists), then the places of the start map and of each other map, then what has no place.
// Within a map the regions named in `data.route` come first, in that order, then the rest as the map lists them; a cell in no region is a
// place of its own after the last region of its level. An item the DM took out is left out. Returns
// [{ key, kind: 'before' | 'place' | 'none', map?, level?, region?, cell?, name, levelName, anchor, items: [{ section, id, why? }] }].
export function byPlace(module, record, opts = {}) {
  const data = isRec(module?.data) ? module.data : {};
  const o = { ...opts, record };
  const live = Object.fromEntries(PLACED_KINDS.map((s) => [s, records(data[s]).map((x) => itemOf(module, record, s, x.id)).filter(Boolean)]));
  const opening = live.scenes.find((x) => x.id === data.start?.scene && x.at === undefined)?.id;
  const before = [], none = [], spots = new Map();
  for (const section of PLACED_KINDS) {
    for (const item of live[section]) {
      const entry = { section, id: item.id };
      let at = whereOf(module, section, item, o), scene = section === 'scenes' ? item.id : undefined;
      if (at?.scene !== undefined) { scene = at.scene; at = whereOf(module, 'scenes', live.scenes.find((x) => x.id === scene), o); }
      if (!at && opening !== undefined && scene === opening) before.push(entry);
      else if (!at) none.push(entry);
      else if (at.level === null) none.push({ ...entry, why: ROOM_GONE });
      else {
        const key = at.region !== null ? `${at.map}/${at.region}` : `${at.map}/${at.level}:${at.cell.q},${at.cell.r}`;
        if (!spots.has(key)) spots.set(key, { ...at, cell: at.region !== null ? null : at.cell, items: [] });
        spots.get(key).items.push(entry);
      }
    }
  }
  const out = [];
  const group = (kind, name, items) => { if (items.length) out.push({ key: kind, kind, name, levelName: null, anchor: null, items }); };
  group('before', 'Before the map', before);
  const ids = isRec(data.maps) ? Object.keys(data.maps) : [], first = data.start?.map;
  for (const mapId of ids.includes(first) ? [first, ...ids.filter((id) => id !== first)] : ids) {
    const doc = mapOf(module, mapId, opts);
    if (!doc) continue;
    const levels = records(doc.levels), regions = records(doc.regions), grid = gridOf(doc);
    const byId = new Map(regions.map((r) => [r.id, r]));
    const route = records(data.route).filter((x) => x.map === mapId && byId.has(x.region)).map((x) => byId.get(x.region));
    const rooms = [...new Set([...route, ...regions])];
    const last = new Map(rooms.map((r, i) => [r.level, i]));
    const put = (key, spot, name, cell) => {
      const levelName = levels.find((l) => l.id === spot.level)?.name || spot.level;
      out.push({ key, kind: 'place', map: mapId, level: spot.level, region: spot.region, cell: spot.cell, name, levelName, anchor: { level: spot.level, ...cell }, items: spot.items });
    };
    const loose = (level) => [...spots].filter(([, p]) => p.map === mapId && p.region === null && p.level === level)
      .sort(([, a], [, b]) => a.cell.q - b.cell.q || a.cell.r - b.cell.r)
      .forEach(([key, p]) => put(key, p, `A spot at ${p.cell.q},${p.cell.r}`, p.cell));
    rooms.forEach((r, i) => {
      const key = `${mapId}/${r.id}`, spot = spots.get(key);
      if (spot) put(key, spot, r.name || r.id, middleCell(grid, r.hexes));
      if (last.get(r.level) === i) loose(r.level);
    });
    for (const l of levels) if (!last.has(l.id)) loose(l.id);
  }
  group('none', 'No place given', none);
  return out;
}

const fillError = (m) => { throw new Error(m); };
// The hash of a pack a module carries, as the table's list of packs has it; kept for the pack object, since Begin asks for it each time.
const HASHES = new WeakMap();
const hashOfCarried = (pk) => { if (!isRec(pk)) return null; if (!HASHES.has(pk)) { try { HASHES.set(pk, hashOf(pk)); } catch { return null; } } return HASHES.get(pk); };
// The creatures of an encounter as `stage` takes them, from the module's encounter record.
const creaturesOf = (e) => (Array.isArray(e.creatures) ? e.creatures : []).map((c) => ({ monster: c.monster, at: structuredClone(c.at), ...(c.count !== undefined ? { count: c.count } : {}), ...(c.hidden !== undefined ? { hidden: c.hidden } : {}), ...(c.name !== undefined ? { name: c.name } : {}) }));
// The map of a module as it was prepared, migrated.
const preparedMap = (module, id) => (isRec(module?.data?.maps?.[id]) ? migrateMap(structuredClone(module.data.maps[id])) : null);

// The sentence for a `stage` that uses a pack the game does not have on: removed or switched off after the module was added (#2253), or null.
// `uses` is what is to be placed; a pack nothing in it names stops nothing. An id is the pack's of the longest pack id it starts with (`hb-foes-two-x`
// is "foes-two"'s, not "foes"'s). `held`: the table's packs, switched off ones too. `asked`: the pack ids this refusal speaks for.
const carriedOf = (mod) => (Array.isArray(mod.data.homebrew) ? mod.data.homebrew : []);
const needsOf = (mod) => (Array.isArray(mod.manifest?.needs?.homebrew) ? mod.manifest.needs.homebrew : []).map((p) => p?.id);
function packOff(mod, state, uses, held, then, asked) {
  const carried = carriedOf(mod), games = Array.isArray(state?.packs) ? state.packs : [];
  const known = [...new Set([...needsOf(mod), ...carried.map((p) => p?.pack?.id), ...(Array.isArray(held) ? held : []).map((p) => p?.id), ...games.map((p) => p?.id)])]
    .filter((id) => typeof id === 'string').sort((a, b) => b.length - a.length);
  const have = new Set(games.map((p) => p?.id));
  for (const [, ref] of JSON.stringify(uses).matchAll(/"hb-([a-z0-9-]+)"/g)) {
    const id = known.find((k) => ref.startsWith(`${k}-`));
    if (id === undefined || have.has(id) || !asked(id)) continue;
    const name = (Array.isArray(held) ? held.find((p) => p?.id === id)?.data?.pack?.name : undefined) ?? carried.find((p) => p?.pack?.id === id)?.pack.name ?? id;
    return `This module needs the pack "${String(name).slice(0, 60)}" and the table does not have it on. Add it or switch it on in Homebrew packs, then ${then}.`;
  }
  return null;
}

// Whether an action is one the table fills from its copies of the modules before the engine sees it: `stage`, and `addCharacter` of a hero from the stable.
export const tableFills = (action) => isRec(action) && (action.type === 'stage' || (action.type === 'addCharacter' && action.stable !== undefined));

// A `stage` action as the table sends it to the engine (Decision 11, "Taking the party to a module"; Decision 3, "In play"): what the
// client put in the fields the table fills is replaced, never trusted. `modules` is { [alias]: { manifest, data } }, the table's copies
// (their picture ids already the table's). Throws an Error with a sentence when the table cannot fill it (a module it does not hold).
//   { stage, encounter: 'alias/id', again? }  gets the encounter's `creatures`, `name` and `map` (its campaign id), with the DM's edits.
//   { stage, begin: alias, map?, entry? }     gets `map` (the start map if none), `doc` (the module's map with the table's delta for it),
//     `light` and the start scene (the start map, the first time only), the encounters to place there (the start's own list on the start
//     map the first time, and every `stage: 'start'` encounter of the map not yet staged), and `left` when the map in play is a module's.
// `packs` (the table's own records, switched off ones too) only names a pack in the refusal of one that is not on.
export function fillStage(state, modules, action, packs) {
  if (!tableFills(action)) return action;
  const c = state?.campaign, mods = isRec(modules) ? modules : {};
  const recOf = (alias) => (isRec(c?.modules) && typeof alias === 'string' && Object.hasOwn(c.modules, alias) ? c.modules[alias] : null);
  const modOf = (alias) => (Object.hasOwn(mods, alias) && isRec(mods[alias]?.data) ? mods[alias] : null);
  if (action.type === 'addCharacter') {
    // A hero from the stable (A13): the sheet is the table's copy's, whatever the client put there.
    const [alias, id] = typeof action.stable === 'string' ? action.stable.split('/') : [];
    const out = { type: 'addCharacter', stable: action.stable, ...(action.user !== undefined ? { user: action.user, userName: action.userName } : {}) };
    const rec = recOf(alias);
    if (!rec) return out;                                                 // the engine refuses it in its own words
    const mod = modOf(alias) ?? fillError(`${rec.title} is not on this table; add it again.`);
    const hero = (Array.isArray(mod.data.pregens) ? mod.data.pregens : []).find((h) => h?.id === id) ?? fillError(`${rec.title} has no hero "${String(id).slice(0, 40)}".`);
    const off = packOff(mod, state, [hero.sheet], packs, 'add the hero', () => true);
    if (off) fillError(off);
    out.sheet = structuredClone(hero.sheet);
    return out;
  }
  if (action.begin === undefined) {
    const [alias, id] = typeof action.encounter === 'string' ? action.encounter.split('/') : [];
    const rec = recOf(alias), mod = modOf(alias);
    if (!rec) return action;                                               // the engine refuses it in its own words
    if (!mod) fillError(`${rec.title} is not on this table; add it again.`);
    const e = itemOf(mod, rec, 'encounters', id) ?? fillError(`${rec.title} has no encounter "${String(id).slice(0, 40)}".`);
    const off = packOff(mod, state, creaturesOf(e), packs, 'stage it', () => true);
    if (off) fillError(off);
    return { type: 'stage', encounter: action.encounter, name: e.name, map: `${alias}/${e.map}`, creatures: creaturesOf(e), ...(action.again !== undefined ? { again: action.again } : {}) };
  }
  const alias = action.begin, rec = recOf(alias);
  if (!rec) return { type: 'stage', begin: alias };
  const mod = modOf(alias) ?? fillError(`${rec.title} is not on this table; add it again.`);
  const start = isRec(mod.data.start) ? mod.data.start : {};
  const mapId = typeof action.map === 'string' ? action.map : start.map;
  const prepared = preparedMap(mod, mapId) ?? fillError(`${rec.title} has no map "${String(mapId).slice(0, 40)}".`);
  // A map the atlas keeps as a place the party left (A11) is as it was left there, with who was left on it: the way back is the atlas's, and a Begin would bring a
  // second copy of the map into play beside the one kept.
  const place = Object.values(isRec(state?.world?.nodes) ? state.world.nodes : {}).find((n) => n?.map === `${alias}/${mapId}` && typeof n.id === 'string' && n.id.startsWith(`${alias}/`));
  if (place && own(state.parked, place.id)) fillError(`${place.name ?? prepared.name ?? rec.title} is kept in the atlas as the party left it. Go there from the atlas (Go to), or let the place go first; Begin would start it again beside the one kept.`);
  const kept = rec.delta?.maps?.[mapId];
  const doc = kept ? applyMapDelta(prepared, kept) : prepared;
  const first = !(Array.isArray(rec.entered) && rec.entered.includes(mapId)), startMap = mapId === start.map;
  // A pack the module carries is asked of the whole module; one it holds at the table but has switched off is named here, one it holds no longer has its own words below.
  const { homebrew: _own, ...whole } = mod.data, theirs = new Set(carriedOf(mod).map((p) => p?.pack?.id));
  const off = packOff(mod, state, whole, packs, 'Begin', (id) => theirs.has(id) && !!packs?.some((p) => p?.id === id));
  if (off) fillError(off);
  // The packs the module carries must be the table's (the server adds them with the module): a hero or an object of one would be made without it.
  for (const pk of Array.isArray(mod.data.homebrew) ? mod.data.homebrew : []) {
    const id = pk?.pack?.id, have = Array.isArray(state?.packs) ? state.packs.find((x) => x?.id === id) : null;
    if (!have || have.hash !== hashOfCarried(pk)) fillError(`${rec.title} carries the homebrew pack "${String(id).slice(0, 60)}", which this table does not have${have ? ' with those contents' : ''}. Add the module again, or add the pack, before beginning.`);
  }
  const out = { type: 'stage', begin: alias, map: mapId, doc };
  const entry = action.entry !== undefined ? action.entry : startMap ? start.entry : undefined;
  if (entry !== undefined) out.entry = entry;
  if (startMap && first && isRec(start.light) && Object.keys(start.light).length) out.light = structuredClone(start.light);
  // The start's own state (#1727): the objects' states are set in the map the engine loads (so a linter checks them there), and the clock moves
  // forward to the module's hour on the first Begin of the start map, never back (a campaign's time runs on).
  if (startMap && first && isRec(start.objects)) for (const [oid, v] of Object.entries(start.objects)) { const o = Array.isArray(doc.objects) ? doc.objects.find((x) => x?.id === oid) : null; if (o) o.state = v; }
  if (startMap && first && Number.isInteger(start.clock) && start.clock > (state?.clock ?? 0)) out.clock = start.clock;
  if (action.party !== undefined) {
    const heroes = Array.isArray(mod.data.pregens) ? mod.data.pregens : [];
    if (action.party !== 'pregens') fillError('The party can begin with the module\'s heroes: party is "pregens".');
    if (!heroes.length) fillError(`${rec.title} brings no heroes of its own.`);
    out.party = 'pregens';
    out.pregens = heroes.map((h) => ({ id: h.id, sheet: structuredClone(h.sheet) }));
  }
  if (startMap && first && typeof start.scene === 'string') {
    const sc = itemOf(mod, rec, 'scenes', start.scene);
    if (sc) {
      const present = (Array.isArray(sc.present) ? sc.present : []).map((id) => itemOf(mod, rec, 'npcs', id)).filter(Boolean)
        .map((n) => ({ name: n.name, ...(n.portrait !== undefined ? { portrait: n.portrait } : {}), ...(typeof n.roleplay === 'string' && n.roleplay.trim() ? { notes: n.roleplay } : {}) }));
      out.scene = { title: sc.title, id: sc.id, ...(sc.image !== undefined ? { image: sc.image } : {}), ...(present.length ? { present } : {}) };
    }
  }
  const staged = isRec(rec.staged) ? rec.staged : {};
  const want = [...(startMap && first && Array.isArray(start.stage) ? start.stage : []),
    ...(Array.isArray(mod.data.encounters) ? mod.data.encounters : []).filter((e) => isRec(e) && e.stage === 'start').map((e) => e.id)];
  const encounters = [];
  for (const id of [...new Set(want)]) {
    if (Object.hasOwn(staged, id)) continue;
    const e = itemOf(mod, rec, 'encounters', id);
    if (!e || e.map !== mapId) continue;
    encounters.push({ encounter: `${alias}/${id}`, name: e.name, creatures: creaturesOf(e) });
  }
  if (encounters.length) out.encounters = encounters;
  // The map in play, if it is a module's: how it was left, relative to the map as that module prepared it.
  const from = typeof state.map?.from === 'string' ? state.map.from.split('/') : null;
  if (from) {
    const [fa, fm] = from, frec = recOf(fa);
    if (frec) {
      const fmod = modOf(fa) ?? fillError(`The map in play is one of ${frec.title}, which is not on this table: add it again before the party leaves it.`);
      const was = preparedMap(fmod, fm) ?? fillError(`${frec.title} has no map "${String(fm).slice(0, 40)}".`);
      out.left = { map: state.map.from, edition: frec.version, ...diffMap(was, state.map) };
    }
  }
  // A pack the module does not carry is asked only of what this Begin fills: a later encounter's, or a start already staged, stops nothing.
  const needed = packOff(mod, state, [out.doc, out.encounters, out.pregens], packs, 'Begin', (id) => !theirs.has(id));
  if (needed) fillError(needed);
  return out;
}

// A new game from a module (Decision 7): an empty game, the module added, then the party taken to its start, in one pure step. `opts`:
// `hash` (64 hex digits, or "sha256:" and them: the caller hashes `canonical`), `party` (as `newGame` takes it; the four starters without
// it; or the string `'pregens'`: the module's own heroes, #1727), `alias` (the module's id without it), `assets` (the module's picture ids -> the table's; pictures not in it are left out). The
// module's settings are the game's (`takeaway` is not in this game yet and is left out); its clock is the game's. Throws an Error with the
// first refusal sentence when the module is refused, as `newGame` throws on a bad party. Replaying the game's history starts from here.
export function startAdventure(unpacked, seed = 7, opts = {}) {
  const r = lintAdventure(unpacked, { ...(opts.lint ?? {}), ...(opts.atlas === true ? { atlas: true } : {}) });
  if (!r.ok) throw new Error(refusal(r, 1)[0]);
  const { manifest, data: raw } = migrateAdventure(unpacked);
  const hb = carriedPacks(unpacked, opts.lint?.limits ?? {});
  // The module's own packs are the new game's (state.packs names them; `modulePacks` gives the packs themselves to the table that keeps them) and are lent
  // to everything below, the heroes the module brings included.
  const build = () => {
    const mine = opts.party === 'pregens';
    if (mine && !(Array.isArray(raw.pregens) && raw.pregens.length)) throw new Error(`${manifest.module.title} brings no heroes of its own.`);
    const party = mine ? raw.pregens.map((p) => ({ sheet: structuredClone(p.sheet) })) : opts.party;
    if (party !== undefined) { const bad = partyProblems(party); if (bad.length) throw new Error(bad[0]); }
    if (mine) for (const p of raw.pregens) { const miss = unresolvedHomebrew(p.sheet); if (miss.length) throw new Error(`${p.sheet.name ?? p.id} names ${miss[0]}, which no pack of the module has.`); }
    const { data } = rewriteAssets(raw, opts.assets ?? {});
    const alias = opts.alias ?? manifest.module.id;
    const n = party?.length ?? 4, spots = [];
    for (let q = 0; spots.length < n; q++) spots.push({ q, r: 0, z: 0 });
    const s = {
      version: VERSION, rng: seed | 0, seq: 0, clock: Number.isInteger(data.start.clock) ? data.start.clock : 8 * 60,
      map: holdingMap(n), entities: {}, scoreRolls: {}, encounter: null, conclusion: null, scene: null, effects: [], handouts: [], packs: [], campaign: emptyCampaign(), timeline: [],
      settings: { sight: 'rooms', autoEngage: true, passiveFind: 'off', vertical: 'max', climbing: 'on', cover: 'on', creatureCover: 'on', engageRange: 10, unseenTurns: 'say', diceThrow: 'auto', pace: 'wait', conclusion: 'dm', xpShare: 'split' },
    };
    seatParty(s, party, spots);
    const DM = { role: 'dm' }, must = (res) => { if (!res.ok) throw new Error(res.error); };
    if (hb.records.length) must(apply(s, { type: 'setPacks', packs: hb.records.map(({ id, version, hash }) => ({ id, version, hash })) }, DM));
    for (const [k, v] of Object.entries(isRec(data.settings) ? data.settings : {})) if (k === 'level' || Object.hasOwn(SETTINGS, k)) must(apply(s, { type: 'setting', key: k, value: v }, DM));
    must(apply(s, { type: 'campaign', add: moduleRecord(alias, { manifest, data }, opts.hash) }, { role: 'dm', server: true }));
    // `atlas: true`: the caller keeps the module and fills its places' maps into the actions that enter them (`atlasFor`), so its world joins the game's atlas (A11).
    if (opts.atlas === true && worldOf({ data })) must(apply(s, atlasJoin(alias, { [alias]: { manifest, data } }, s.campaign), { role: 'dm', server: true }));
    must(apply(s, fillStage(s, { [alias]: { manifest, data } }, { type: 'stage', begin: alias }), DM));
    return s;
  };
  return lend(hb, build);
}

// ---------- the atlas of a module (docs/specs/adventure-module.md, stage A11; travel.md, "Adventure modules") ----------
// A module's `world` joins the atlas of the table it is added to, beside the table's own world pack and every other module's. Everything it brings is named
// `<alias>/<id>` there (places, pins, routes, encounter tables, and its battle maps by their campaign id), so nothing of two modules can meet. All pure: the
// table (the server; a solo game when its transport does the same) keeps the modules and sends the engine what these give.
//   moduleWorld(alias, module)                       the module's world with every id under the alias, or null for a module with none
//   linkRoutes(modules, campaign)                    the routes between modules: each link that names a place at both ends, where both modules are here
//   atlasJoin(alias, modules, campaign)              the `worldIndex { module }` action that joins (or takes away) one module's world, with the links worked out again
//   atlasFor(world, modules, campaign, { prepared }) the table's world pack and its modules' worlds as one, for the fill (worldpack.js, `fillMap` and `nodeMapOf`)
const worldOf = (mod) => (isRec(mod?.data?.world) && isRec(mod.data.world.world) && Array.isArray(mod.data.world.nodes) ? mod.data.world : null);
const bareHash64 = (h) => String(h ?? '').replace(/^sha256:/, '');
export function moduleWorld(alias, mod) {
  const w = worldOf(mod);
  if (!w) return null;
  const mine = (id) => `${alias}/${id}`, maps = isRec(mod.data.maps) ? mod.data.maps : {};
  const mapId = (id) => (own(maps, id) ? mine(id) : id);                  // a wayside map may be a stock map, which keeps its name
  const end = (e) => (typeof e === 'string' ? mine(e) : isRec(e) ? { ...e, node: mine(e.node), ...(e.pin !== undefined ? { pin: mine(e.pin) } : {}) } : e);
  const nodes = w.nodes.map((n) => ({ ...structuredClone(n), id: mine(n.id), ...(n.parent !== undefined ? { parent: mine(n.parent) } : {}), ...(n.map !== undefined ? { map: mine(n.map) } : {}),
    ...(Array.isArray(n.battle) ? { battle: n.battle.map(mapId) } : {}),
    ...(Array.isArray(n.pins) ? { pins: n.pins.map((p) => ({ ...structuredClone(p), id: mine(p.id), ...(p.to !== undefined ? { to: mine(p.to) } : {}), ...(Array.isArray(p.battle) ? { battle: p.battle.map(mapId) } : {}) })) } : {}) }));
  const routes = (Array.isArray(w.routes) ? w.routes : []).map((r) => ({ ...structuredClone(r), id: mine(r.id),
    ...(r.node !== undefined ? { node: mine(r.node), from: mine(r.from), to: mine(r.to) } : { from: end(r.from), to: end(r.to), ...(r.back !== undefined ? { back: end(r.back) } : {}) }),
    ...(r.aboard !== undefined ? { aboard: mine(r.aboard) } : {}), ...(isRec(r.encounters) ? { encounters: { ...r.encounters, table: mine(r.encounters.table) } } : {}),
    ...(Array.isArray(r.wayside) ? { wayside: r.wayside.map(mapId) } : {}) }));
  const tables = (Array.isArray(w.tables) ? w.tables : []).map((t) => ({ ...structuredClone(t), id: mine(t.id) }));
  return { world: { ...w.world, root: mine(w.world.root) }, nodes, routes, tables };
}
// A module's maps by their campaign ids, each made when it is read: the module's own map, with how the table left it (`record.delta.maps`, a Begin's; not when
// `prepared`: a place put back as prepared) and, on the start map the party has not entered, the start's own light and object states, as a first Begin gives them.
function moduleMaps(alias, mod, record, { prepared = false } = {}) {
  const out = {}, start = isRec(mod.data.start) ? mod.data.start : {};
  for (const id of Object.keys(isRec(mod.data.maps) ? mod.data.maps : {})) {
    Object.defineProperty(out, `${alias}/${id}`, { enumerable: true, configurable: true, get() {
      const own1 = preparedMap(mod, id), kept = prepared ? null : record?.delta?.maps?.[id];
      const doc = kept ? applyMapDelta(own1, kept) : own1;
      if (id === start.map && !(Array.isArray(record?.entered) && record.entered.includes(id))) {
        for (const [lv, v] of Object.entries(isRec(start.light) ? start.light : {})) { const level = doc.levels.find((l) => l.id === lv); if (level) { level.light = v; delete level.daylight; } }
        for (const [oid, v] of Object.entries(isRec(start.objects) ? start.objects : {})) { const o = (doc.objects ?? []).find((x) => x?.id === oid); if (o) o.state = v; }
      }
      return doc;
    } });
  }
  return out;
}
export function linkRoutes(modules, campaign) {
  const out = [], order = Array.isArray(campaign?.order) ? campaign.order : [], recs = isRec(campaign?.modules) ? campaign.modules : {};
  const placeIn = (alias, id) => worldOf(own(modules, alias) ? modules[alias] : null)?.nodes.find((n) => n?.id === id) ?? null;
  for (const alias of order) {
    const mod = own(modules, alias) ? modules[alias] : null;
    if (!own(recs, alias) || !worldOf(mod)) continue;
    (Array.isArray(mod.data.links) ? mod.data.links : []).forEach((k, i) => {
      if (!isRec(k) || typeof k.from !== 'string' || typeof k.node !== 'string' || !placeIn(alias, k.from)) return;
      // The module the link names: the first of that id in the campaign whose world has the place.
      const to = order.find((b) => b !== alias && own(recs, b) && recs[b].id === k.to && placeIn(b, k.node));
      if (!to) return;
      // An entry the far place's map does not have is left out: they arrive at its default, as a pin's entry does when its map lost it.
      const far = placeIn(to, k.node), entries = isRec(modules[to].data.maps?.[far.map]) ? modules[to].data.maps[far.map].entries : null;
      const entry = k.entry !== undefined && (far.kind === 'map' || far.kind === 'vessel') && Array.isArray(entries) && entries.some((en) => en?.id === k.entry);
      const { entry: _entry, ...rest } = k;
      out.push({ id: `${alias}/link-${i + 1}`, ...linkRoute(entry ? k : rest, `${alias}/${k.from}`, `${to}/${k.node}`), link: true });
    });
  }
  return out;
}
export function atlasJoin(alias, modules, campaign) {
  const mod = own(modules, alias) ? modules[alias] : null, w = mod ? moduleWorld(alias, mod) : null;
  const index = w ? indexOf({ ...w, maps: moduleMaps(alias, mod, null, { prepared: true }) }, bareHash64(campaign?.modules?.[alias]?.hash)) : null;
  return { type: 'worldIndex', module: alias, index, links: linkRoutes(modules, campaign) };
}
export function atlasFor(world, modules, campaign, opts = {}) {
  const parts = Object.keys(isRec(modules) ? modules : {}).filter((a) => worldOf(modules[a]) && own(campaign?.modules, a));
  if (!parts.length) return world ?? null;
  const out = { ...(isRec(world) ? world : {}), nodes: [...(Array.isArray(world?.nodes) ? world.nodes : [])], maps: { ...(isRec(world?.maps) ? world.maps : {}) }, prepared: {} };
  for (const a of parts) {
    for (const n of modules[a].data.world.nodes) if (isRec(n)) out.nodes.push({ id: `${a}/${n.id}`, kind: n.kind, ...(n.map !== undefined ? { map: `${a}/${n.map}` } : {}) });
    Object.defineProperties(out.maps, Object.getOwnPropertyDescriptors(moduleMaps(a, modules[a], campaign.modules[a], opts)));
    // Each map as the module prepared it, untouched by the table: what a parked place's changes are taken against (places.js `foldParked`).
    for (const id of Object.keys(isRec(modules[a].data.maps) ? modules[a].data.maps : {})) Object.defineProperty(out.prepared, `${a}/${id}`, { enumerable: true, get: () => preparedMap(modules[a], id) });
  }
  return out;
}

// The packs a module carries, as a table keeps them: `[{ id, version, hash, data }]`, empty for a module with none. For the table that holds the game a
// module started (`startAdventure` names them in `state.packs`; it does not hold them). Throws the first refusal sentence for a module that does not lint.
export function modulePacks(unpacked, opts = {}) {
  const r = lintAdventure(unpacked, opts.lint ?? {});
  if (!r.ok) throw new Error(refusal(r, 1)[0]);
  return carriedPacks(unpacked, opts.lint?.limits ?? {}).records.map((x) => structuredClone(x));
}

// ---------- an edition update: the table's delta rebased (Decision 11, "A newer edition of a module in the campaign") ----------
//   rebase(oldModule, newModule, delta, progress?)   three ways: what the table changed, measured against what the author changed
//   rebaseOnto(newModule, delta, progress?)          two ways, without the edition the delta was made on (restoring an export, A14)
// Each returns { delta, conflicts, gone }: the delta to keep (its map deltas made on the new edition), every entry that cannot be kept as
// `{ path, sentence }` (nothing is merged by guessing: the DM is shown them and accepts or cancels), and `gone`, sentences naming progress
// (encounters staged, maps entered, scenes opened) whose item the new edition no longer has: kept as history, never deleted. `progress` is the
// module's record (`staged`, `entered`, `opened`). Pure; nothing given is changed.
const jsonOf = (v) => JSON.stringify(v ?? null);
// The element an op changes: the path up to its first element named by id (and a tile, by its cell, inside a level), or for a list's own
// ops the element added or taken away, or the whole field for a path with no element in it.
function targetOf(op) {
  const p = op.path, out = [];
  if (op.op === 'put' || op.op === 'drop') return [...p, { id: op.op === 'put' ? op.value.id : op.id }];
  if (op.op === 'order') return p;
  for (let i = 0; i < p.length; i++) {
    out.push(p[i]);
    if (typeof p[i] !== 'string') { if (p[i + 1] === 'tiles' && typeof p[i + 2] === 'string') out.push(p[i + 1], p[i + 2]); return out; }
  }
  return p.slice(0, 1);
}
function at(doc, path) {
  let o = doc;
  for (const k of path) {
    if (typeof k === 'string') o = isRec(o) && Object.hasOwn(o, k) ? o[k] : undefined;
    else o = Array.isArray(o) ? o.find((x) => isRec(x) && x.id === k.id) : undefined;
    if (o === undefined) return undefined;
  }
  return o;
}
const pathWords = (path) => path.map((k) => (typeof k === 'string' ? k : k.id)).join('/');
// The ops of a map delta that apply to `doc`, in order, and those that do not (each tried in turn: one that fails is set aside).
function applicable(doc, ops) {
  let kept = [...ops];
  const dropped = [];
  for (let tries = 0; tries <= ops.length; tries++) {
    try { applyMapDelta(doc, { ops: kept }); return { kept, dropped }; } catch (err) {
      const m = /^Change (\d+) /.exec(err.message);
      if (!m) return { kept: [], dropped: [...dropped, ...kept] };
      dropped.push(kept[+m[1] - 1]);
      kept = kept.filter((_, i) => i !== +m[1] - 1);
    }
  }
  return { kept, dropped };
}
const titleOf = (m) => m?.manifest?.module?.title ?? 'the module';
const editionOf = (m) => m?.manifest?.module?.version;

function rebaseWith(oldMod, newMod, delta, progress) {
  const out = { delta: { maps: {}, prep: {} }, conflicts: [], gone: [] }, v = editionOf(newMod);
  const say = (path, sentence) => out.conflicts.push({ path, sentence });
  for (const [mapId, md] of Object.entries(isRec(delta?.maps) ? delta.maps : {})) {
    const fresh = preparedMap(newMod, mapId), ops = Array.isArray(md?.ops) ? md.ops : [];
    if (!fresh) { say(`maps/${mapId}`, `maps/${mapId}: the map is not in edition ${v}; how the party left it (${ops.length} changes) cannot be kept.`); continue; }
    let keep = ops;
    if (oldMod) {
      const was = preparedMap(oldMod, mapId), changed = new Map();
      keep = [];
      for (const op of ops) {
        const t = targetOf(op), key = jsonOf(t);
        if (was && jsonOf(at(was, t)) === jsonOf(at(fresh, t))) { keep.push(op); continue; }
        changed.set(key, [...(changed.get(key) ?? []), op]);
      }
      for (const [key, list] of changed) {
        const t = JSON.parse(key);
        say(`maps/${mapId}/${pathWords(t)}`, `maps/${mapId}: ${pathWords(t)} was ${at(fresh, t) === undefined ? 'taken out' : 'changed'} in edition ${v}; ${list.length === 1 ? 'the change' : `${list.length} changes`} the table made to it cannot be kept.`);
      }
    }
    const { kept, dropped } = applicable(fresh, keep);
    if (dropped.length) say(`maps/${mapId}`, `maps/${mapId}: ${dropped.length === 1 ? 'a change' : `${dropped.length} changes`} the table made ${dropped.length === 1 ? 'names' : 'name'} what edition ${v} does not have, and cannot be kept.`);
    if (kept.length) out.delta.maps[mapId] = { edition: v, ops: structuredClone(kept) };
  }
  for (const [item, e] of Object.entries(isRec(delta?.prep) ? delta.prep : {})) {
    const [section, id] = item.split('/');
    const list = (m) => (Array.isArray(m?.data?.[section]) ? m.data[section] : []);
    const now = list(newMod).find((x) => isRec(x) && x.id === id), was = oldMod ? list(oldMod).find((x) => isRec(x) && x.id === id) : undefined;
    if (!now) { say(`prep/${item}`, `prep/${item}: it is not in edition ${v}; the table's edit of it cannot be kept.`); continue; }
    const next = {};
    if (e?.removed) {
      if (oldMod && jsonOf(was) !== jsonOf(now)) say(`prep/${item}`, `prep/${item}: it was changed in edition ${v}; the table took it out, and that cannot be kept.`);
      else next.removed = true;
    }
    for (const [f, val] of Object.entries(isRec(e?.set) ? e.set : {})) {
      if (oldMod && jsonOf(was?.[f]) !== jsonOf(now[f])) { say(`prep/${item}/${f}`, `prep/${item}: its ${f} was changed in edition ${v}; the table's edit of it cannot be kept.`); continue; }
      (next.set ??= {})[f] = structuredClone(val);
    }
    if (next.set || next.removed) out.delta.prep[item] = next;
  }
  // Progress whose item the new edition no longer has: kept as history, and named.
  const has = (section, id) => (section === 'maps' ? isRec(newMod?.data?.maps) && Object.hasOwn(newMod.data.maps, id) : (Array.isArray(newMod?.data?.[section]) ? newMod.data[section] : []).some((x) => isRec(x) && x.id === id));
  for (const id of Object.keys(isRec(progress?.staged) ? progress.staged : {})) if (!has('encounters', id)) out.gone.push(`The encounter "${id}" was staged at this table and is not in edition ${v} of ${titleOf(newMod)}; it stays in the record.`);
  for (const id of Array.isArray(progress?.entered) ? progress.entered : []) if (!has('maps', id)) out.gone.push(`The map "${id}" was entered at this table and is not in edition ${v} of ${titleOf(newMod)}; it stays in the record.`);
  for (const id of Array.isArray(progress?.opened) ? progress.opened : []) if (!has('scenes', id)) out.gone.push(`The scene "${id}" was opened at this table and is not in edition ${v} of ${titleOf(newMod)}; it stays in the record.`);
  return out;
}
export const rebase = (oldModule, newModule, delta, progress = {}) => rebaseWith(oldModule, newModule, delta, progress);
export const rebaseOnto = (newModule, delta, progress = {}) => rebaseWith(null, newModule, delta, progress);
