// The DM's module panel (docs/specs/adventure-module.md, Decision 8, build row A6): a part of DM tools' "Scenes and handouts" screen, headed "Adventure", built from the DM's own copies of the campaign's
// modules, each shown as the module with the DM's edits over it (`itemOf`). It sends only actions that exist: `stage` (Begin, Stage, Go there), `prep` (an edit and
// Undo my edit), `retire`, and the ordinary `say`, `scene`, `sceneNpc`, `endScene`, `handout`, `showHandout` and `time`. A module never reaches the engine by any other way,
// and players are sent nothing of it: this panel is drawn for the DM alone and no frame of a module is ever sent to a player.
//
//   const AP = initAdventurePanel({ mount, state, isDM, act, busy, toast, transport, monsters, show });
//   AP.askCall(hex)  "Call for initiative" tapped there: true when the DM is asked first (a staged encounter would be left out); `aim()` arms the tap again (Back)
//   show(spot, id)   look at a place of the map in play (`spot` from `rowPlaces`), selecting creature `id` if given      AP.back()   the row Show on the map was tapped on, again
//   AP.sync(S)       after every update       AP.saidAloud()   the opening is being said by the host       AP.describe(ev)   a log line for the events of a module, or null       AP.feed(msg)   a {t:'modules'} or {t:'module'} frame
//
// Where the module's text comes from: solo, the device's own store (IndexedDB `hextable-modules`, read by the hash the campaign record names); at a table, the frames
// the server sends the DM ({t:"modules"} on sitting down, {t:"module"} on a change), which the transport hands on (`t.on.modules`, `t.on.module`) and app.js gives to `feed`.
//
// The helpers above `initAdventurePanel` are pure (adventurepanel.test.js).
import { byPlace, fileCode, itemOf, whereOf } from './shared/adventure.js';
import { untouchedStarters } from './shared/engine/dm.js';
import { derive } from './shared/derive.js';
import { standingOut } from './shared/engine/encounter.js';
import { ARENA_RADIUS } from './shared/engine/shared.js';
import { aloft } from './shared/engine/world.js';
import { gridOf } from './shared/grid.js';
import { nearLevel, under, regionAt, unseenCreature } from './shared/space.js';
import { esc } from './esc.js';

export const SAY_MAX = 500;
// What `prep` may change of an item (the engine's PREP_FIELDS, engine/dm.js; the test holds the two equal): a text of at most so many letters, or one of a few values.
export const EDITABLE = {
  scenes: { title: 80, notes: 2000, readAloud: 2000 },
  npcs: { name: 60, roleplay: 2000 },
  handouts: { title: 80, text: 2000 },
  notes: { title: 80, readAloud: 2000, dm: 2000 },
  encounters: { name: 60, tactics: 2000, stage: ['start', 'dm'] },
  shops: { name: 60 },
};
const FIELD_WORDS = { title: 'Title', name: 'Name', notes: 'Notes for you', readAloud: 'Read aloud', roleplay: 'Roleplay note', text: 'Text', dm: 'Note for you', tactics: 'Tactics', stage: 'Staged' };
const STAGE_WORDS = { start: 'when the party arrives', dm: 'when you stage it' };
const isRec = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);

// ---------- pure helpers ----------

// A text as the DM's lines (a line is at most 500 letters, `say`'s limit), split at the ends of sentences, then at a space, then anywhere.
export function aloudLines(text, max = SAY_MAX) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const out = [];
  let line = '';
  const push = (s) => { if (s) out.push(s); };
  for (const sentence of t.match(/[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g) ?? [t]) {
    const s = sentence.trim();
    if (!s) continue;
    if (line && `${line} ${s}`.length <= max) { line = `${line} ${s}`; continue; }
    push(line); line = '';
    if (s.length <= max) { line = s; continue; }
    let rest = s;                                                   // a sentence longer than a line: cut at a space
    while (rest.length > max) { const at = rest.lastIndexOf(' ', max); const cut = at > max / 2 ? at : max; push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim(); }
    line = rest;
  }
  push(line);
  return out;
}
export const sayActions = (text) => aloudLines(text).map((t) => ({ type: 'say', as: null, narration: true, text: t }));

// "The party is level 4; this module expects 1 to 2." or null.
export function levelNote(levels, expected) {
  const have = list(levels).filter(Number.isInteger);
  const lo = expected?.min ?? expected?.start, hi = expected?.max ?? expected?.start;
  if (!have.length || !Number.isInteger(lo)) return null;
  const top = Number.isInteger(hi) ? hi : lo;
  if (have.every((x) => x >= lo && x <= top)) return null;
  const a = Math.min(...have), b = Math.max(...have);
  return `The party is ${a === b ? `level ${a}` : `levels ${a} to ${b}`}; this module expects ${top === lo ? `level ${lo}` : `${lo} to ${top}`}.`;
}
export const partyLevels = (s) => Object.values(s?.entities ?? {}).filter((e) => e?.kind === 'pc' && e.side === 'party' && Number.isInteger(e.level)).map((e) => e.level);

// A module's status as the panel says it: missing (the table lacks its file), retired, begun, or only added.
export const statusOf = (rec) => (rec?.missing ? 'missing' : rec?.status === 'retired' ? 'retired' : rec?.begun !== null && rec?.begun !== undefined ? 'begun' : 'added');
// Begin with the module's own heroes (#1728): offered when the module brings some and the party is only the ready-made heroes nobody has touched (what the engine
// takes for `party: 'pregens'`, so a refusal is not for the DM to find); on by default when there is a starter party to replace. -> null, or { n, names, byDefault }.
export function heroesOffer(s, mod) {
  const heroes = list(mod?.data?.pregens).filter((h) => isRec(h) && isRec(h.sheet));
  if (!heroes.length || !s?.entities) return null;
  const starters = new Set(untouchedStarters(s));
  const others = Object.values(s.entities).filter((e) => e?.side === 'party' && !starters.has(e.id));
  if (others.length) return null;
  return { n: heroes.length, names: heroes.map((h) => String(h.sheet.name ?? h.id)), byDefault: starters.size > 0 };
}
// What Begin sends: `stage { begin }`, with `party: 'pregens'` when the DM plays the module's heroes (the table fills in the sheets from its own copy).
export const beginStep = (alias, withHeroes) => ({ type: 'stage', begin: alias, ...(withHeroes ? { party: 'pregens' } : {}) });
// The campaign's modules in the order added.
export function moduleRows(s) {
  const c = s?.campaign;
  return list(c?.order).filter((a) => isRec(c.modules?.[a])).map((alias) => {
    const rec = c.modules[alias];
    return { alias, rec, title: String(rec.title ?? alias), version: rec.version, status: statusOf(rec), current: c.current === alias, level: levelNote(partyLevels(s), rec.level) };
  });
}
// The DM's stable (A13; Decision 3): the ready-made heroes of every active module (not retired, its file at hand), in the order the modules were added and each module
// lists them. `inParty`: a hero of that name is up in the party, here or in a parked place (what the engine refuses a second of). -> [{ alias, id, key, name, what, title, inParty }]
export function stableOf(s, copies) {
  const up = new Set([s, ...Object.values(s?.parked ?? {})].flatMap((p) => Object.values(p?.entities ?? {})).filter((e) => e?.kind === 'pc' && e.side === 'party' && !e.dead).map((e) => e.name));
  const what = (sheet) => { try { const r = derive(sheet).record; return `level ${r.level}${r.cls ? ` ${r.cls}` : ''}`; } catch { return ''; } };
  return moduleRows(s).filter((x) => x.status !== 'retired' && x.status !== 'missing').flatMap(({ alias, title }) => list(copies.get(alias)?.data?.pregens)
    .filter((h) => isRec(h) && typeof h.id === 'string' && isRec(h.sheet)).map((h) => {
      const name = String(h.sheet.name ?? h.id);
      return { alias, id: h.id, key: `${alias}/${h.id}`, name, what: what(h.sheet), title, inParty: up.has(name) };
    }));
}
// What a tap sends: the hero added for anyone to take, or for one player. The table fills in the sheet from its own copy.
export const heroStep = (key, player) => ({ type: 'addCharacter', stable: key, ...(player ? { user: player.id, userName: player.name } : {}) });
// The module the panel shows: the one the DM picked, else the one in play, else the last added.
export function shownAlias(s, picked) {
  const c = s?.campaign, order = list(c?.order).filter((a) => isRec(c.modules?.[a]));
  return order.includes(picked) ? picked : order.includes(c?.current) ? c.current : order[order.length - 1] ?? null;
}

// Every item of one section as this table has it (the module's own with the DM's edits over it), with the fields the DM changed. An item the DM took out is left out.
export function itemsOf(mod, rec, section) {
  return list(mod?.data?.[section]).filter((x) => isRec(x) && typeof x.id === 'string').map((x) => {
    const it = itemOf(mod, rec, section, x.id);
    return it ? { ...it, edited: Object.keys(rec?.delta?.prep?.[`${section}/${x.id}`]?.set ?? {}) } : null;
  }).filter(Boolean);
}
export const baseOf = (mod, section, id) => list(mod?.data?.[section]).find((x) => x?.id === id) ?? null;

// An encounter's standing: not yet staged, staged (some still alive), or done (staged, and none of them left standing).
export function encounterState(s, alias, id) {
  const rec = s?.campaign?.modules?.[alias], key = `${alias}/${id}`;
  const times = Number.isInteger(rec?.staged?.[id]) ? rec.staged[id] : 0;
  const mine = Object.values(s?.entities ?? {}).filter((e) => e?.enc === key);
  const alive = mine.filter((e) => !e.dead && !(Number.isFinite(e.hp) && e.hp <= 0));
  return { times, alive: alive.length, ids: alive.map((e) => e.id), status: !times ? 'not yet' : alive.length ? 'staged' : 'done' };
}
// The XP of an encounter: each creature's XP (the pack's) times its count.
export const encounterXp = (enc, monsters) => list(enc?.creatures).reduce((sum, c) => sum + (Number.isFinite(monsters?.[c?.monster]?.xp) ? monsters[c.monster].xp : 0) * (Number.isInteger(c?.count) ? c.count : 1), 0);
export const creatureWords = (enc, monsters) => list(enc?.creatures).map((c) => `${Number.isInteger(c?.count) && c.count > 1 ? `${c.count} ` : ''}${monsters?.[c?.monster]?.name ?? c?.monster}${c?.hidden ? ' (hidden)' : ''}`).join(', ');

// The notes for where the party is: those of the map in play, the ones whose region holds someone of the party first; the rest of the module's notes apart.
export function hereNotes(s, alias, notes) {
  const inMap = (at) => typeof at?.map === 'string' && s?.map?.from === `${alias}/${at.map}`;
  const pcs = Object.values(s?.entities ?? {}).filter((e) => e?.kind === 'pc' && e.side === 'party' && e.pos);
  const stands = (at) => {
    const r = list(s?.map?.regions).find((x) => x?.id === at?.region);
    return !!r && pcs.some((e) => list(r.hexes).includes(`${e.pos.q},${e.pos.r}`));
  };
  const here = [], map = [], elsewhere = [];
  for (const n of notes) (inMap(n.at) ? (stands(n.at) ? here : map) : elsewhere).push(n);
  return { here, map, elsewhere };
}

// ---------- where an item is (docs/specs/adventure-places.md, Decision 4) ----------
// #2316: what a module made from a map calls a spot in no room ("A spot at 7,-1", adventure.js) and its foes there ("Elsewhere", adventureexport.js), in words a DM knows.
const placesIn = (mod, rec, opts) => byPlace(mod, rec, opts).map((p) => (p.kind === 'place' && p.region === null ? { ...p, name: 'A spot outside any room' } : p));
export const encounterName = (e) => (e.name === 'Elsewhere' ? 'The group outside any room' : String(e.name ?? e.id));
// The second line of a row. `place`: { name, levelName } | { scene: title } (a handout a scene hands over) | { gone: true } | null (none given). A handout's `found` words follow.
export function whereLine(place, item) {
  const words = !place ? 'No place given' : place.gone ? 'Its room is not on the map now' : place.scene !== undefined ? `In the scene: ${place.scene}` : `${place.name} \u00b7 ${place.levelName}`;
  return typeof item?.found === 'string' && item.found ? `${words} \u00b7 ${item.found}` : words;
}
// Every note, encounter, scene and handout of a module as this table has it -> Map 'section/id' -> { place (as `whereLine` takes it), spot }. `spot` is what the map is shown:
// { map, level, q, r, hexes: ['q,r'] } (the one cell, else the room's cells; a map not in play needs none to be shown), or null for an item with nowhere to show. The map in play is read as it stands now.
export function rowPlaces(s, alias, mod, rec) {
  const from = String(s?.map?.from ?? ''), here = from.startsWith(`${alias}/`) ? from.slice(alias.length + 1) : null;
  const opts = placeOpts(s, alias, rec), out = new Map();
  for (const p of placesIn(mod, rec, opts)) {
    for (const x of p.items) {
      const at = whereOf(mod, x.section, itemOf(mod, rec, x.section, x.id), opts);
      const scene = at?.scene !== undefined ? String(itemOf(mod, rec, 'scenes', at.scene)?.title ?? at.scene) : undefined;
      const place = x.why ? { gone: true } : scene !== undefined ? { scene } : p.kind === 'place' ? { name: p.name, levelName: p.levelName } : null;
      let spot = null;
      if (p.kind === 'place') {
        const cell = at?.cell ?? p.cell, doc = here === p.map ? s.map : mod.data.maps[p.map];
        const room = cell ? null : list(doc?.regions).find((r) => r?.id === p.region);
        spot = { map: p.map, level: p.level, q: (cell ?? p.anchor).q, r: (cell ?? p.anchor).r, hexes: cell ? [`${cell.q},${cell.r}`] : [...list(room?.hexes)] };
      }
      out.set(`${x.section}/${x.id}`, { place, spot });
    }
  }
  return out;
}

// ---------- the places, in the order the party meets them (docs/specs/adventure-places.md, Decisions 3 and 4, P3) ----------
// What byPlace is asked with: the map in play read as it stands now (a room redrawn at the table is read as it is).
export const placeOpts = (s, alias, rec) => { const from = String(s?.map?.from ?? ''), here = from.startsWith(`${alias}/`) ? from.slice(alias.length + 1) : null; return { record: rec, maps: here === null ? {} : { [here]: s.map } }; };
const KIND_WORDS = { notes: ['note', 'notes'], encounters: ['fight', 'fights'], scenes: ['scene', 'scenes'], handouts: ['handout', 'handouts'] };
// Whether an item is used: a fight done, a handout shown to anyone, a scene opened. A note never is. `solo`: there is nobody to show a handout to, so a made one is used.
export function itemUsed(s, alias, rec, x, solo = false) {
  if (x.section === 'encounters') return encounterState(s, alias, x.id).status === 'done';
  if (x.section === 'handouts') { const h = list(s?.handouts).find((y) => y?.from === `${alias}/${x.id}`); return !!h && (solo || h.shown === 'all' || list(h.shown).length > 0); }
  if (x.section === 'scenes') return list(rec?.opened).includes(x.id);
  return false;
}
// The region each member of the party stands in, on the map in play.
const partyRooms = (s) => { const map = s?.map; if (!map || !Array.isArray(map.regions)) return []; return Object.values(s.entities ?? {}).filter((e) => e?.kind === 'pc' && e.side === 'party' && !e.dead && e.pos).map((e) => { const sf = under(map, e.pos); return { e, level: sf?.level.id ?? null, region: sf ? regionAt(map, sf.level.id, e.pos) : null }; }); };
// What the Places part lists: the places of `byPlace`, and every other room of the map in play that a hero stands in (it holds nothing, the party is there all the same), each where the route has it.
export function listedPlaces(s, alias, mod, rec) {
  const opts = placeOpts(s, alias, rec), [map] = Object.keys(opts.maps);
  const rooms = map === undefined ? [] : [...new Set(partyRooms(s).map((x) => x.region?.id).filter(Boolean))];
  const stood = rooms.map((region) => ({ id: `here:${region}`, at: { map, region } }));       // `byPlace` lists a room for what it holds: each gets a note, taken out again
  return placesIn({ ...mod, data: { ...mod?.data, notes: [...list(mod?.data?.notes), ...stood] } }, rec, opts).map((p) => ({ ...p, items: p.items.filter((x) => !String(x.id).startsWith('here:')) }));
}
// How a place of `byPlace` stands for this table: 'here' (someone of the party is in its room, or within 2 cells of a cell in no room), 'ahead' (its room is not shown to the players yet),
// 'behind' (shown, and nobody of the party is in it); null for the groups Before the map and No place given. A place of a map not in play is 'behind' once the party has been on that map, else
// 'ahead'; a cell in no room, not here, is 'behind' once all of it is used, else 'ahead'. `used`: how many of its fights, scenes and handouts are used, of `of`.
export function standing(s, alias, place, rec = s?.campaign?.modules?.[alias], solo = false) {
  const usable = place.items.filter((x) => x.section !== 'notes'), used = usable.filter((x) => itemUsed(s, alias, rec, x, solo)).length, out = (stand) => ({ stand, used, of: usable.length, done: usable.length > 0 && used === usable.length });
  if (place.kind !== 'place') return out(null);
  if (s?.map?.from !== `${alias}/${place.map}`) return out(list(rec?.entered).includes(place.map) ? 'behind' : 'ahead');
  const pcs = partyRooms(s);
  if (place.region) {
    const r = list(s.map.regions).find((x) => x?.id === place.region);
    if (pcs.some((x) => x.region?.id === place.region)) return out('here');
    return out(r?.revealed === true ? 'behind' : 'ahead');
  }
  const G = gridOf(s.map), c = place.cell ?? place.anchor;
  if (c && pcs.some((x) => x.level === place.level && G.dist(x.e.pos, c) <= 2)) return out('here');
  return out(usable.length > 0 && used === usable.length ? 'behind' : 'ahead');
}
// The headings of the Places part, in the order of `byPlace`: { key, kind, n, name, levelName, stand, done, next, count, line, items }. `n` counts the places of the map (not the groups before
// and after them); `next` is the first place that is ahead; `line` is the folded heading ("Grain loft · ahead · 1 note, 1 fight"). The box numbers no room: a number is the author's, in the name.
export function placeRows(places, s, alias, rec = s?.campaign?.modules?.[alias], solo = false) {
  let n = 0, next = false;
  return list(places).map((p) => {
    const st = standing(s, alias, p, rec, solo), num = p.kind === 'place' ? ++n : null;
    const isNext = !next && st.stand === 'ahead'; if (isNext) next = true;
    const by = {}; for (const x of p.items) by[x.section] = (by[x.section] ?? 0) + 1;
    const count = Object.keys(KIND_WORDS).filter((k) => by[k]).map((k) => `${by[k]} ${KIND_WORDS[k][by[k] === 1 ? 0 : 1]}`).join(', ');
    const line = [p.name, st.stand, count].filter(Boolean).join(' \u00b7 ');
    return { key: p.key, kind: p.kind, n: num, name: p.name, levelName: p.levelName, stand: st.stand, done: st.done, next: isNext, count, line, items: p.items };
  });
}
// The fights, scenes and handouts of the places the party has just walked into that are not used yet (Decision 4, "On arrival"): one entry for each place and module, keyed so `askStep` asks it once an entry.
// `mods` as `entering`. -> [{ key, alias, place, placeKey, found: [{ section, id, title }], who }]. A fight is `entering`'s; this names the rest.
export function arrivals(s, mods, solo = false) {
  const out = [], map = s?.map;
  if (!map || !Array.isArray(map.regions)) return out;
  const pcs = partyRooms(s).filter((x) => x.region);
  if (!pcs.length) return out;
  for (const { alias, mod, rec } of mods) {
    if (!String(map.from ?? '').startsWith(`${alias}/`)) continue;
    for (const p of placesIn(mod, rec, placeOpts(s, alias, rec))) {
      if (p.kind !== 'place' || !p.region || map.from !== `${alias}/${p.map}`) continue;
      const who = pcs.filter((x) => x.region.id === p.region).map((x) => x.e.id);
      if (!who.length) continue;
      const found = p.items.filter((x) => (x.section === 'handouts' || x.section === 'scenes') && !itemUsed(s, alias, rec, x, solo)).map((x) => ({ ...x, title: String(itemOf(mod, rec, x.section, x.id)?.title ?? x.id) }));
      if (found.length) out.push({ key: `${alias}/at/${p.region}`, alias, place: p.name, placeKey: `${alias}/${p.region}`, found, who });
    }
  }
  return out;
}

// ---------- the marks on the map (Decision 5, P4) ----------
const MARK_KIND = { notes: 'note', encounters: 'fight', scenes: 'scene', handouts: 'handout' };
const titleOf = (mod, rec, x) => { const it = itemOf(mod, rec, x.section, x.id); return String((x.section === 'encounters' || x.section === 'npcs' ? it?.name : it?.title) ?? x.id); };
const stateWords = (s, alias, rec, x, solo) => (x.section === 'notes' ? 'note' : x.section === 'encounters' ? encounterState(s, alias, x.id).status : x.section === 'scenes' ? (itemUsed(s, alias, rec, x) ? 'opened' : 'not opened') : solo ? (itemUsed(s, alias, rec, x, solo) ? 'made' : 'not made') : itemUsed(s, alias, rec, x) ? 'shown' : 'not shown');
// The levels in view are those the heroes stand on (the level nearest the ground when none stands on this map): the panel is not told whom the DM has selected. -> z => levels up (+) or down (-) from the
// nearest of them.
function levelSteps(s) {
  const levels = list(s.map.levels), zs = [...new Set(levels.map((l) => l.z))].sort((a, b) => a - b), near = (a, b) => (Math.abs(b) < Math.abs(a) ? b : a);
  const stood = partyRooms(s).map((x) => levels.find((l) => l.id === x.level)?.z).filter((z) => z !== undefined);
  const view = stood.length ? stood : [zs.reduce(near, zs[0])];
  return (z) => view.map((v) => zs.indexOf(z) - zs.indexOf(v)).reduce(near);
}
// One mark for each place of the map in play that holds an item: { key, level, q, r, symbols: [{ kind, n }], words, faint, lit, cell, found, far }. A mark one level up or down from the view begins its
// words "Level above (name). " or "Level below (name). " (adventurepanel.css draws the arrow from them); one further off is `far`, and the map is not given it (it would sit on ground that is not its own). `faint`: behind and all used; `lit`: the party is
// there. `cell`: the place is one cell (a thing in it names what is found there: `found`). None with `on` false, none of a retired module, none of a level over `ceiling` (feet: the floors lifted out of the way).
export function marksFor(places, s, { alias, mod, rec = s?.campaign?.modules?.[alias], on = true, ceiling = Infinity, solo = false } = {}) {
  if (!on || !s?.map || rec?.status === 'retired') return [];
  const out = [], stepTo = levelSteps(s);
  for (const p of list(places)) {
    if (p.kind !== 'place' || s.map.from !== `${alias}/${p.map}` || !Number.isInteger(p.anchor?.q) || !Number.isInteger(p.anchor?.r) || !p.items.length) continue;
    const lv = list(s.map.levels).find((l) => l.id === p.level);
    if (!lv || lv.z > ceiling) continue;
    const st = standing(s, alias, p, rec, solo), by = new Map();
    for (const x of p.items) by.set(MARK_KIND[x.section], (by.get(MARK_KIND[x.section]) ?? 0) + 1);
    const handouts = p.items.filter((x) => x.section === 'handouts').map((x) => titleOf(mod, rec, x));
    const step = stepTo(lv.z), off = step ? `Level ${step > 0 ? 'above' : 'below'} (${lv.name || lv.id}). ` : '';
    out.push({ key: p.key, level: p.level, q: p.anchor.q, r: p.anchor.r, symbols: ['note', 'fight', 'scene', 'handout'].filter((k) => by.has(k)).map((k) => ({ kind: k, n: by.get(k) })),
      words: `${off}${p.name}: ${p.items.map((x) => `${titleOf(mod, rec, x)} (${stateWords(s, alias, rec, x, solo)})`).join(', ')}`, faint: st.stand === 'behind' && st.done, lit: st.stand === 'here',
      cell: !p.region, found: handouts.length ? `${handouts.join(', ')} ${handouts.length === 1 ? 'is' : 'are'} found here` : null, far: Math.abs(step) > 1 });
  }
  return out;
}

export const npcStep = (n) => ({ type: 'sceneNpc', npc: { name: n.name, ...(typeof n.portrait === 'string' ? { portrait: n.portrait } : {}), ...(typeof n.roleplay === 'string' && n.roleplay.trim() ? { notes: n.roleplay } : {}) } });
const sceneRecord = (alias, sc, open) => ({ type: 'scene', scene: { title: sc.title, ...(typeof sc.image === 'string' ? { image: sc.image } : {}), open, from: `${alias}/${sc.id}` } });
const presentOf = (sc, npcs) => list(sc.present).map((id) => npcs.find((n) => n.id === id)).filter(Boolean);
// The actions that open a scene of the module and bring its NPCs into it. `now`: the table's scene ({ from, open }) or null. The scene going now is ended first.
export function sceneSteps(alias, sc, npcs, now) {
  if (now?.from === `${alias}/${sc.id}`) return now.open ? [] : [{ type: 'scene', scene: { open: true } }];
  return [...(now ? [{ type: 'endScene' }] : []), sceneRecord(alias, sc, true), ...presentOf(sc, npcs).map(npcStep)];
}
// The same, prepared for later: not open, so players are sent nothing of it.
export const prepareSteps = (alias, sc, npcs, now) => (now ? [] : [sceneRecord(alias, sc, false), ...presentOf(sc, npcs).map(npcStep)]);
// The handout of the module made (once) as the table's, and shown: `to` is 'all', a list of player ids, or null to only make it. `make` is null when the table has it already.
export function handoutSteps(alias, h, handouts, to) {
  const from = `${alias}/${h.id}`, had = list(handouts).find((x) => x?.from === from);
  const rec = { title: h.title, ...(typeof h.text === 'string' && h.text ? { text: h.text } : {}), ...(typeof h.asset === 'string' ? { asset: h.asset } : {}), from };
  const same = had && had.title === rec.title && (had.text ?? undefined) === (rec.text ?? undefined) && (had.asset ?? undefined) === (rec.asset ?? undefined);
  return { id: had?.id ?? null, make: same ? null : { type: 'handout', handout: { ...(had ? { id: had.id } : {}), ...rec } }, show: to ? { type: 'showHandout', to } : null };
}
// `prep` for the fields of an item the DM changed: a field back to the module's own is `null`. `values`: { field: text }. Null when nothing changes.
export function prepSet(mod, rec, section, id, values) {
  const base = baseOf(mod, section, id) ?? {}, now = itemOf(mod, rec, section, id) ?? {}, had = rec?.delta?.prep?.[`${section}/${id}`]?.set ?? {}, set = {};
  for (const [f, v] of Object.entries(values)) {
    if (!Object.hasOwn(EDITABLE[section] ?? {}, f)) continue;
    const text = String(v ?? '').trim();
    if (text === '' || text === (base[f] ?? '')) { if (Object.hasOwn(had, f)) set[f] = null; continue; }
    if (text !== (now[f] ?? '')) set[f] = text;
  }
  return Object.keys(set).length ? { type: 'prep', module: rec.alias, item: `${section}/${id}`, set } : null;
}
export const prepUndo = (rec, section, id) => { const f = Object.keys(rec?.delta?.prep?.[`${section}/${id}`]?.set ?? {}); return f.length ? { type: 'prep', module: rec.alias, item: `${section}/${id}`, set: Object.fromEntries(f.map((k) => [k, null])) } : null; };
// The module's links: "Go on" when the linked module is in the campaign (and not retired), else the author's words.
export function linkRows(s, mod) {
  const c = s?.campaign;
  return list(mod?.data?.links).filter(isRec).map((l) => {
    const alias = list(c?.order).find((a) => c.modules?.[a]?.id === l.to && c.modules[a].status !== 'retired' && !c.modules[a].missing) ?? null;
    return { to: l.to, text: String(l.text ?? ''), alias };
  });
}
// The module's start time as advice: the minutes to let pass to reach it (the next time the clock reads so), or null.
export function clockAdvice(s, mod) {
  const t = mod?.data?.start?.clock;
  if (!Number.isInteger(t) || !Number.isFinite(s?.clock)) return null;
  return { at: ((t % 1440) + 1440) % 1440, minutes: (((t - s.clock) % 1440) + 1440) % 1440 };
}
export const clockText = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// ---------- starting a staged fight (#1810) ----------
// The party members (alive, on the map) within so many cells of a staged creature are taken into the fight the Adventure box starts.
export const NEAR = 10;
const partyOf = (s) => Object.values(s?.entities ?? {}).filter((e) => e?.side === 'party' && !e.dead && !e.melded && e.pos);
// The centre and radius of `startEncounter` for an encounter staged at the table: the middle of the box that holds its living creatures and the party members near them (`include`: ids that are
// taken whatever their distance), the radius the farthest of them from it, at least the arena's own. -> { center, radius, party, foes } or null when there is nothing to fight, no party member
// near, the table is on a map nobody fights on, a fight is on, or the radius the engine takes (1 to 100) is passed.
// `levels` (KT53, #2078): for a staged encounter, the levels of its rooms and creatures (`stagedLevels`): a party member on another level (the cellar under the yard) is not taken, as the engine takes none
// (engine/dm.js `stagedFight`; the desk offers it after, #671), and one on them standing in a room of the encounter (`rooms`) is taken however far.
export function fightPlan(s, ids, include = [], { levels = null, rooms = [] } = {}) {
  if (!s?.map || s.map.holding || s.encounter) return null;
  const G = gridOf(s.map), foes = list(ids).map((id) => s.entities?.[id]).filter((e) => e && !e.dead && e.pos);
  if (!foes.length) return null;
  const lv = (e) => under(s.map, e.pos)?.level.id ?? null, on = (e) => !levels?.length || levels.includes(lv(e)) || nearLevel(s.map, e.pos, new Set(levels));      // a step from the fight's level, as the engine takes it (#2102, 2)
  const inRoom = (e) => { const l = lv(e); return !!l && rooms.includes(regionAt(s.map, l, e.pos)?.id); };
  const party = partyOf(s).filter((e) => on(e) && (include.includes(e.id) || inRoom(e) || foes.some((f) => G.dist(e.pos, f.pos) <= NEAR)));
  if (!party.length) return null;
  const all = [...foes, ...party], w = all.map((e) => G.toWorld(e.pos));
  const mid = (k) => (Math.min(...w.map((p) => p[k])) + Math.max(...w.map((p) => p[k]))) / 2;
  const c = G.fromWorld(mid('x'), mid('z')), center = { q: c.q, r: c.r };
  const radius = Math.max(ARENA_RADIUS, ...all.map((e) => G.dist(center, e.pos)));
  if (!Number.isInteger(radius) || radius > 100) return null;
  return { center, radius, party: party.map((e) => e.id), foes: foes.map((e) => e.id) };
}
// `staged` (#2078): the staged encounters the fight is started for ([{ key, rooms }], `rooms` from `encounterRooms`): the engine then takes only their own creatures and those of their rooms (engine/dm.js `stagedFight`),
// never the next room's.
export const fightStep = (plan, staged = null) => (plan ? { type: 'startEncounter', center: plan.center, radius: plan.radius, ...(staged?.length ? { encounters: staged.map((x) => x.key), rooms: [...new Set(staged.flatMap((x) => x.rooms))] } : {}) } : null);
// The levels a staged fight is on: those of its rooms and of its living creatures.
export function stagedLevels(s, rooms, ids) {
  const out = new Set(list(s?.map?.regions).filter((r) => rooms.includes(r?.id) && typeof r.level === 'string').map((r) => r.level));
  for (const id of list(ids)) { const e = s?.entities?.[id], sf = e?.pos ? under(s.map, e.pos) : null; if (sf) out.add(sf.level.id); }
  return [...out];
}
// What the card says before a staged fight with hidden creatures starts (#2078): starting shows them (every creature of a fight is shown: hidden-information.md section 5).
// With `rooms` (#2093): the names of the rooms the start will show as well (`roomsShown`), so a room is never shown without the card saying so.
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
export const askWords = (n, rooms = []) => `Starting shows ${andList([...(n ? [`the ${n === 1 ? 'hidden one' : `${n} hidden ones`}`] : []), ...(rooms.length ? [`the ${rooms.length === 1 ? 'room' : 'rooms'} ${andList(rooms)}`] : [])])} to the players.`;       // #2180: a room is called a room
// The rooms a staged start shows before it begins (KT54, #2093; engine dm.js `showOwnRooms`): those the encounter's own living creatures stand in, in the arena, that the party has not been shown. -> names.
export function roomsShown(s, ids, plan) {
  const map = s?.map, out = [];
  if (!map || !plan) return out;
  const G = gridOf(map);
  for (const id of list(ids)) {
    const e = s.entities?.[id];
    if (!e?.pos || e.dead || e.melded || G.dist(plan.center, e.pos) > plan.radius) continue;
    const sf = under(map, e.pos), r = sf ? regionAt(map, sf.level.id, e.pos) : null;
    if (r && !r.revealed && !out.includes(String(r.name || r.id))) out.push(String(r.name || r.id));
  }
  return out;
}
// What the card asks before a staged start, or '' when it shows nothing new (no hidden creature of its own, no room): the hidden ones and the rooms it shows (#2078, #2093).
// The count is of every creature the start will show (#2102, 2: the card said 2 where 6 were shown): the hidden ones, and the others that stand, in the arena, where the party has not been shown (in a room the start shows).
export function startAsk(s, fights) {
  const ids = fights.flatMap((f) => f.ids), plan = stagedFight(s, fights).plan, n = shownOf(s, ids, plan).length, rooms = roomsShown(s, ids, plan);
  return n || rooms.length ? askWords(n, rooms) : '';
}
// Every living creature among `ids` that a staged start will show the players: one the DM hid, or one in the arena where the party has not been shown. -> ids.
export function shownOf(s, ids, plan) {
  const map = s?.map, G = map ? gridOf(map) : null;
  return list(ids).filter((id) => {
    const e = s?.entities?.[id];
    if (!e || e.dead) return false;
    if (e.hidden) return true;
    return !!(plan && e.pos && !e.melded && G.dist(plan.center, e.pos) <= plan.radius && unseenCreature(map, e));
  });
}
// The hidden ones among a staged fight's living creatures: the card says that starting shows them, and asks first (#2078).
export const hiddenOf = (s, ids) => list(ids).filter((id) => s?.entities?.[id]?.hidden && !s.entities[id].dead);
// The plan and step of a staged fight, for one or more encounters ([{ key, rooms, ids, who? }]). -> { plan, step } (step null when there is no plan).
export function stagedFight(s, fights) {
  const rooms = [...new Set(fights.flatMap((f) => f.rooms))], ids = fights.flatMap((f) => f.ids);
  const plan = fightPlan(s, ids, fights.flatMap((f) => f.who ?? []), { levels: stagedLevels(s, rooms, ids), rooms });
  const step = plan ? fightStep(plan, fights) : null;
  return { plan, step };
}
// #2254: why an encounter staged on the map in play, with creatures standing, has no "Start the fight": no hero is near enough for `fightPlan`. '' when there is a plan, or nothing to fight, no hero on the map, or a fight is on.
export function noStartWords(s, fights) {
  if (!s?.map || s.map.holding || s.encounter || stagedFight(s, fights).plan) return '';
  if (!fights.flatMap((f) => f.ids).some((id) => { const e = s.entities?.[id]; return e && !e.dead && e.pos; }) || !partyOf(s).length) return '';
  return `Start the fight shows when a hero on the foes' level is within ${NEAR * 5} ft of a foe${fights.some((f) => f.rooms.length) ? ' or in their room' : ''}.`;
}
// ---------- Call for initiative beside a staged encounter (#2463) ----------
// The DM's own call (`startEncounter` on the tapped `spot`, no encounter named) leaves out a creature standing where the party has not been shown. This says what it would leave behind, so the DM is asked first:
// the encounters with a living foe within NEAR cells of the spot and one or more foes it would not take. `mods`: as `entering`. -> { fights, step, n, words }, or null where there is nothing to ask: nothing
// staged near would be left out, or the staged start is not to be had (`stagedFight`: no hero near enough, or on its level). `step` is the staged card's own start. A hidden creature where the party has been shown is taken by
// the call (engine/resolve.js `startEncounter`), and so is one not hidden by the DM when the call finds no foe the party can know of (#1749): neither is left out.
export function callAsk(s, mods, spot) {
  if (!s?.map || s.map.holding || s.encounter || !spot) return null;
  const G = gridOf(s.map), unseen = (c) => unseenCreature(s.map, c, (x) => aloft(s, x)), inArena = (c) => G.dist(spot, c.pos) <= ARENA_RADIUS;
  const known = Object.values(s.entities ?? {}).some((c) => c?.side === 'foe' && !c.dead && !c.melded && c.pos && inArena(c) && !unseen(c));
  const fights = [], names = [];
  let n = 0;
  for (const { alias, mod, rec } of mods) {
    if (rec?.status === 'retired') continue;
    for (const e of itemsOf(mod, rec, 'encounters')) {
      const ids = encounterState(s, alias, e.id).ids, foes = ids.map((id) => s.entities[id]).filter((c) => c.side === 'foe' && !c.melded && c.pos);
      if (!foes.some((c) => G.dist(spot, c.pos) <= NEAR)) continue;
      const left = foes.filter((c) => unseen(c) && (known || c.hidden || !inArena(c)));
      if (!left.length) continue;
      const f = { key: `${alias}/${e.id}`, rooms: encounterRooms(s, e), ids };
      if (!stagedFight(s, [f]).plan) continue;       // no hero near it or on its level (the cellar under the yard): not a fight from here
      n += left.length;
      names.push(encounterName(e));
      fights.push(f);
    }
  }
  const step = fights.length ? stagedFight(s, fights).step : null;
  if (!step) return null;
  return { fights, step, n, words: `${andList(names)}: ${n} ${n === 1 ? 'foe' : 'foes'} would be left out, where the players have not been shown. ${startAsk(s, fights).replace(/^Starting/, 'Starting that fight')}`.trim() };
}
// The rooms an encounter of a module is in, as the module says (its `region`, and the region each of its creatures is placed in), kept to the regions of the map in play.
export const encounterRooms = (s, e) => [...new Set([e?.region, ...list(e?.creatures).map((c) => c?.at?.region)].filter((x) => typeof x === 'string' && list(s?.map?.regions).some((r) => r?.id === x)))];

// ---------- foes left out of the fight (#1814) ----------
// `startEncounter` leaves out a creature standing where the party has not been shown, and for one the DM hid (every staged foe is) it says nothing. After a fight begins, the living creatures of
// the module's encounters that are not in its order and stand in the arena in a place not shown (one outside the arena is not in the fight whatever is shown). `mods`: as `entering`. -> [{ key, alias, id, name, region, place, ids, hidden }], one for each encounter and
// region: `ids` all who wait there, `hidden` those of them the DM hid (revealing the region does not bring one of those in: `revealRegion` leaves a hidden creature where it is).
export function waitingOut(s, mods) {
  const out = [], map = s?.map;
  if (!s?.encounter || !map || !Array.isArray(map.regions)) return out;
  const order = new Set(list(s.encounter.order).map((o) => o?.id)), flies = (c) => aloft(s, c);
  for (const { alias, mod, rec } of mods) {
    for (const e of itemsOf(mod, rec, 'encounters')) {
      const key = `${alias}/${e.id}`, by = new Map();
      for (const c of Object.values(s.entities ?? {})) {
        if (c?.enc !== key || c.dmHid || c.dead || (Number.isFinite(c.hp) && c.hp <= 0) || !c.pos || order.has(c.id) || !s.encounter.arena?.[`${c.pos.q},${c.pos.r}`] || !unseenCreature(map, c, flies)) continue;
        const sf = under(map, c.pos), r = sf ? regionAt(map, sf.level.id, c.pos) : null;
        if (!r) continue;
        if (!by.has(r.id)) by.set(r.id, { key, alias, id: e.id, name: encounterName(e), region: r.id, place: String(r.name || r.id), ids: [], hidden: [] });
        const g = by.get(r.id);
        g.ids.push(c.id);
        if (c.hidden) g.hidden.push(c.id);
      }
      out.push(...by.values());
    }
  }
  return out;
}
// The one line for the DM: "6 wait unseen in 2. Barracks. They join when you show that room".
export function waitLine(groups) {
  const n = groups.reduce((sum, g) => sum + g.ids.length, 0);
  if (!n) return '';
  const where = groups.map((g, i) => `${i ? `${g.ids.length} in ` : ''}${g.place}`).join(', ');
  return `${n} ${n === 1 ? 'waits' : 'wait'} unseen in ${where}. ${n === 1 ? 'It joins' : 'They join'} when you show ${groups.length > 1 ? 'those rooms' : 'that room'}`;
}
// What Show it sends for one group: the creatures the DM hid are shown first (one the DM hid himself stays out of the fight when its room is shown; one a module staged comes in with its room, #2093), then the room, and the engine brings them in.
export const showSteps = (g) => [...g.hidden.map((id) => ({ type: 'reveal', actor: id, hidden: false })), { type: 'revealRegion', region: g.region, revealed: true }];
// ---------- every foe a fight is held open for (#2024) ----------
// What the engine would hold a won fight open for (`standingOut`, engine/encounter.js: the foes of the arena that are up and outside the order, those the DM hid himself excepted), whether or not a module staged them, grouped by the
// place they stand in. -> [{ key, region, place, shown, ids, hidden }], `shown` whether that place has been shown to the party, `ids` all who stand there, `hidden` those the DM hid. Show it for one group is a single
// `joinFight` with `foes` (engine/dm.js): the hidden are shown, the place is shown, and they roll Initiative. The card is drawn for the DM alone.
export function foesOut(s) {
  const out = [], map = s?.map;
  if (!s?.encounter || !map || !Array.isArray(map.regions)) return out;
  const by = new Map();
  for (const c of standingOut(s)) {
    const sf = c.pos ? under(map, c.pos) : null, r = sf ? regionAt(map, sf.level.id, c.pos) : null, region = r?.id ?? '';
    if (!by.has(region)) by.set(region, { key: `out/${region}`, region, place: String(r?.name || r?.id || 'the arena'), shown: r ? !!r.revealed : true, ids: [], hidden: [] });
    const g = by.get(region);
    g.ids.push(c.id);
    if (c.hidden) g.hidden.push(c.id);
  }
  out.push(...by.values());
  return out;
}
// The one line for the DM. Where every group stands in a place not shown it is #1814's, which the adventure smoke pass reads: "6 wait unseen in 2. Barracks. They join when you show that room". Otherwise (a place already shown,
// and the creatures just outside the order in it) it says where they stand: "2 foes stand outside the fight: 1 in the Yard, 1 in Barracks (not shown)".
export function outLine(groups) {
  const n = groups.reduce((sum, g) => sum + g.ids.length, 0);
  if (!n) return '';
  if (groups.every((g) => !g.shown)) return waitLine(groups);
  const where = groups.map((g) => `${g.ids.length} in ${g.place}${g.shown ? '' : ' (not shown)'}`).join(', ');
  return `${n} ${n === 1 ? 'foe stands' : 'foes stand'} outside the fight: ${where}`;
}
export const bringSteps = (g) => [{ type: 'joinFight', foes: [...g.ids] }];
// The button that brings a shown group in (KT54, #2093): it names what it brings, so it is never taken for the heroes' card under it (app.js, "Bring Sanator and Jed in").
export const bringWords = (g) => (g.ids.length === 1 ? 'Bring the foe in' : `Bring the ${g.ids.length} foes in`);

// ---------- a closed fight's note of unseen foes left out (#2024 follow-up) ----------
// The DM's "Fight won" note (engine/encounter.js `checkEnd`) names the foes the party did not know of that were still standing when the fight closed, and nothing is held open. This reads the foes it names back out of
// the state (still up, still unseen: hidden, or in a place not shown) and gives what the desk's own tools would send by hand: show each one the DM hid, show their rooms, then call for initiative round them and the party.
// -> { ids, names, steps } or null (not that note, a fight is on, none of the named foes is still unseen, or the party is not near them: the fight cannot be called from here). Existing actions only.
export function bringNote(s, card) {
  if (!s?.map || s.encounter || card?.kind !== 'manual' || card.name !== 'Fight won') return null;
  const m = /Outside the initiative order: (.+?)(?: \(not shown to the party:[^)]*\))?\.(?: |$)/.exec(String(card.text ?? ''));
  if (!m) return null;
  const named = new Set(m[1].split(', ')), map = s.map, flies = (c) => aloft(s, c);
  const foes = Object.values(s.entities ?? {}).filter((e) => e?.side === 'foe' && named.has(e.name) && e.pos && !e.dead && e.hp > 0 && !e.cond?.unconscious && !e.melded && !e.object && (e.hidden || unseenCreature(map, e, flies)));
  if (!foes.length) return null;
  const plan = fightPlan(s, foes.map((e) => e.id));
  if (!plan) return null;
  const rooms = new Set();
  for (const e of foes) { const sf = under(map, e.pos), r = sf ? regionAt(map, sf.level.id, e.pos) : null; if (r && !r.revealed) rooms.add(r.id); }
  const steps = [...foes.filter((e) => e.hidden).map((e) => ({ type: 'reveal', actor: e.id, hidden: false })), ...[...rooms].map((region) => ({ type: 'revealRegion', region, revealed: true })), fightStep(plan)];
  return { ids: foes.map((e) => e.id), names: foes.map((e) => e.name), steps };
}

// ---------- the parts of a module's page (#1814) ----------
// The page shows one part at a time (Places, Encounters, Scenes ...), chosen from a row that stays in view. `avail`: the ids of the parts the module has, in order.
// #2022 (adventure-places.md, P3): Places, every item by where it is in the order the party meets it, takes the place of Here.
export const PART_ORDER = ['places', 'encounters', 'scenes', 'handouts', 'npcs', 'maps', 'next'];
// The part that is open: the DM's pick when the module still has it, else Places when the party is on a map of the module, else Encounters.
export const partOpen = (avail, picked, inPlay) => (avail.includes(picked) ? picked : inPlay && avail.includes('places') ? 'places' : avail.includes('encounters') ? 'encounters' : avail[0] ?? null);
// A tap on a part's tab. The one open is never folded away by it: it only scrolls to it. -> { part, redraw, scroll }
export const tapPart = (open, tapped) => ({ part: tapped, redraw: tapped !== open, scroll: true });

// The staged encounters of the map in play that a party member stands in the region of (the encounter's `region`, or one its creatures stand in).
// `mods`: [{ alias, mod, rec }] (the module's own copy and the table's record). -> [{ key, alias, id, name, place, ids, who }], `place` the name of the region stood in.
export function entering(s, mods) {
  const out = [], map = s?.map;
  if (!map || !Array.isArray(map.regions)) return out;
  const pcs = partyOf(s).map((e) => { const sf = under(map, e.pos); return { id: e.id, region: sf ? regionAt(map, sf.level.id, e.pos) : null }; }).filter((x) => x.region);
  for (const { alias, mod, rec } of mods) {
    for (const e of itemsOf(mod, rec, 'encounters')) {
      if (map.from !== `${alias}/${e.map}`) continue;
      const st = encounterState(s, alias, e.id);
      if (st.status !== 'staged') continue;
      const rooms = encounterRooms(s, e), regions = new Set(rooms);
      const here = pcs.filter((x) => regions.has(x.region.id));
      if (here.length) out.push({ key: `${alias}/${e.id}`, alias, id: e.id, name: encounterName(e), place: String(here[0].region.name || here[0].region.id), placeKey: `${alias}/${here[0].region.id}`, ids: st.ids, who: here.map((x) => x.id), rooms });
    }
  }
  return out;
}
// What a step of the watch does. `asked`: the keys already put to the DM for the entry they are in (a key whose party left is forgotten, so the next entry asks again). `silent`: take
// the entries as asked without showing them (a fight is on; the page has just been opened with the party already there). -> { asked, show }.
export function askStep(asked, here, { silent = false, fight = false } = {}) {
  const now = new Set(here.map((x) => x.key)), next = new Set([...asked].filter((k) => now.has(k)));
  const show = here.filter((x) => !next.has(x.key));
  for (const x of show) next.add(x.key);
  return { asked: next, show: silent || fight ? [] : show };
}

// ---------- the module's first step, on the DM's opening screen (#2449) ----------
// What begins the story, while the party is still where it started and no fight or scene is on: the module's start scene; else the one scene with a read-aloud placed where the party starts; else the one such note.
// Nothing where there is not exactly one. Worked out from the state and the module: no state of its own. -> { section, id, title } | null
export function openingOf(s, alias, mod, rec = s?.campaign?.modules?.[alias]) {
  const start = mod?.data?.start;
  if (!isRec(start) || !rec || (rec.begun ?? null) === null || s.encounter || s.scene || s.map?.from !== `${alias}/${start.map}`) return null;
  const every = list(mod.data.maps?.[start.map]?.starts), named = every.filter((x) => x?.entry === start.entry), spots = start.entry !== undefined && named.length ? named : every;
  if (!spots.length) return null;
  const G = gridOf(s.map), regionOf = (id) => list(s.map.regions).find((r) => r?.id === id);
  const within = (r, level, cell) => r?.level === level && list(r.hexes).includes(`${cell.q},${cell.r}`);
  const atStart = (at) => {
    if (at?.map !== start.map) return false;
    if (at.region !== undefined) return spots.some((c) => within(regionOf(at.region), c.level, c));
    return spots.some((c) => c.level === at.level && G.dist(c, at) <= 2);
  };
  // The party has moved on once no hero is near where it started (6 cells, or still in the start's room).
  const heroes = Object.values(s.entities ?? {}).filter((e) => e?.kind === 'pc' && e.side === 'party' && !e.dead && e.pos);
  const near = (e) => { const level = under(s.map, e.pos)?.level.id; return spots.some((c) => c.level === level && G.dist(e.pos, c) <= 6) || list(s.map.regions).some((r) => within(r, level, e.pos) && spots.some((c) => within(r, c.level, c))); };
  if (heroes.length && !heroes.some(near)) return null;
  const offer = (section, it) => (it && !(section === 'scenes' && list(rec.opened).includes(it.id)) ? { section, id: it.id, title: it.title ?? it.id } : null);
  if (start.scene !== undefined) return offer('scenes', itemOf(mod, rec, 'scenes', start.scene));
  const first = (section) => itemsOf(mod, rec, section).filter((x) => String(x.readAloud ?? '').trim() && atStart(x.at));
  const scenes = first('scenes');
  if (scenes.length) return scenes.length === 1 ? offer('scenes', scenes[0]) : null;
  const notes = first('notes');
  return notes.length === 1 ? offer('notes', notes[0]) : null;
}

// The arrival cards without the scene the Begin card offers, so that it is not offered twice. `begins`: Set of 'alias/scene'.
export const notTwice = (found, begins) => found.map((a) => ({ ...a, found: a.found.filter((f) => f.section !== 'scenes' || !begins.has(`${a.alias}/${f.id}`)) })).filter((a) => a.found.length);

// ---------- the panel ----------
// The editor and section state is kept per module: two modules may share an item id.
export const stateKey = (alias, k) => `${alias}/${k}`;

// The DM's copy of one module of the game, for Save as module (adventureexport.js), which fills its form from it.
let heldCopies = null;
export const moduleCopy = (alias) => heldCopies?.get(alias) ?? null;

// #2322: a phone's browser hands a finger that lands beside a button to that button (touch adjustment), so a mark below a creature took the tap meant for the creature.
// Where the finger itself (the pointerdown's own point) was outside the mark's box and on a creature, the tap is given to the map and the mark hears nothing. `map`: the renderer.
export function strayTaps(win, map) {
  let stray = null;
  win.addEventListener('pointerdown', (ev) => {
    const el = ev.pointerType === 'mouse' ? null : ev.target.closest?.('.place-mark'), r = el?.getBoundingClientRect(), x = ev.clientX, y = ev.clientY;
    stray = r && (x < r.left || x > r.right || y < r.top || y > r.bottom) && map.hitAt(x, y, ev.pointerType)?.id ? { el, x, y, pointer: ev.pointerType, at: ev.timeStamp } : null;
  }, true);
  win.addEventListener('click', (ev) => {
    const s = stray; stray = null;
    if (!s || !s.el.contains(ev.target)) return;
    ev.stopPropagation();
    if (ev.timeStamp - s.at < 600) map.tapAt(s.x, s.y, s.pointer);       // a long press is no tap on the map either
  }, true);
}
export function initAdventurePanel({ mount, state, isDM, act, busy = () => false, toast = () => {}, transport = () => null, monsters = () => ({}), show = () => {}, prefs = null, onMarks = () => {}, quiet = () => false, stable: stableMount = null, map = null, openBox = () => {}, aim = () => {} }) {
  if (map) strayTaps(window, map);
  const copies = new Map();            // alias -> { hash, manifest, data }
  heldCopies = copies;
  const ui = { asking: null, picked: null, editing: new Set(), part: new Map(), armed: null, left: null, placeOpen: new Map(), finger: false, scroll: false, hereSig: null };       // placeOpen: alias/place -> the DM's own fold of a heading; finger: the DM's finger or button is on the list; scroll: the place the party is in is to be scrolled to       // part: alias -> the part of its page that is open; armed: the Go there first that waits for its second tap; left: the row Show on the map was tapped on
  let where = new Map();               // `rowPlaces` of the module shown, as last drawn
  let placesShown = null;              // the module the Places part was last drawn for, and the places the party is in
  let marksNow = [];                   // the marks of the map in play (`marksFor`), worked out on each update
  // #2022 (P4): "Marks on the map", kept on this device, on at first.
  const marksOn = () => { try { return prefs?.get('hextable.placeMarks') !== false; } catch { return true; } };
  const loading = new Set();
  let last = '', queue = [], pump = null, S = null, dirty = false, pendingShow = null;
  const watch = { asking: null, asked: new Set(), asks: [], based: null, fight: null, waits: [], waived: new Set(), called: null };       // called (#2463): the spot of a call for initiative that waits on the DM's answer. The entry prompt (#1810): what was asked, what waits on the DM, whether the page's first look is taken; the foes a fight began without (#1814): the fight seen, the groups, the ones the DM let go
  const T = () => transport();
  const solo = () => !!T()?.solo;

  // ---- the module copies ----
  const key = (h) => (String(h).startsWith('sha256:') ? String(h) : `sha256:${h}`);
  function readStore(hash) {
    return new Promise((resolve) => {
      let rq;
      try { rq = indexedDB.open('hextable-modules', 1); } catch { return resolve(null); }       // #2022: the store transport.js keeps solo modules in (it opened a database named by an unset `alias`: the solo box never had its copy)
      rq.onerror = () => resolve(null);
      rq.onupgradeneeded = () => { try { rq.result.createObjectStore('modules'); } catch { /* exists */ } };
      rq.onsuccess = () => {
        const d = rq.result;
        try {
          if (!d.objectStoreNames.contains('modules')) { d.close(); return resolve(null); }
          const g = d.transaction('modules').objectStore('modules').get(key(hash));
          g.onsuccess = () => { d.close(); resolve(isRec(g.result?.manifest) && isRec(g.result?.data) ? g.result : null); };
          g.onerror = () => { d.close(); resolve(null); };
        } catch { d.close(); resolve(null); }
      };
    });
  }
  function load(s) {
    if (!T()?.solo) return;
    for (const [alias, rec] of Object.entries(s.campaign?.modules ?? {})) {
      const have = copies.get(alias), k = `${alias}|${rec?.hash}`;
      if (!rec?.hash || (have && key(have.hash) === key(rec.hash)) || loading.has(k)) continue;
      loading.add(k);
      readStore(rec.hash).then((r) => {
        loading.delete(k);
        if (r && state()?.campaign?.modules?.[alias]?.hash === rec.hash) { copies.set(alias, { hash: rec.hash, manifest: r.manifest, data: r.data }); render(true); look(); marksNow = marks(); onMarks(); }
      });
    }
  }
  function feed(msg) {
    if (!isDM()) return;
    if (msg?.t === 'modules' && Array.isArray(msg.modules)) {
      copies.clear();
      for (const m of msg.modules) if (typeof m?.alias === 'string' && isRec(m.data)) copies.set(m.alias, { hash: m.hash, manifest: m.manifest, data: m.data });
    } else if (msg?.t === 'module' && typeof msg.alias === 'string' && isRec(msg.module?.data)) copies.set(msg.alias, { hash: msg.module.hash, manifest: msg.module.manifest, data: msg.module.data });
    else return;
    render(true);
    look();
    if (S) atBegin();
    marksNow = marks(); onMarks();
  }
  // ---- sending: one action at a time, each after the beats of the one before have played ----
  function go(actions) {
    const todo = actions.filter(Boolean);
    if (!todo.length) return false;
    if (queue.length || busy()) { toast('One moment, the last step is still playing.', true); return false; }   // the tap is not lost silently
    queue = todo;
    next();
    return true;
  }
  function next() {
    clearTimeout(pump);
    if (!queue.length) return;
    if (busy()) { pump = setTimeout(next, 60); return; }
    act(queue.shift());
    if (queue.length) pump = setTimeout(next, 80);
  }

  // ---- drawing ----
  const rec = (alias) => S?.campaign?.modules?.[alias];
  const chip = (text, cls = '') => `<span class="ap-chip ${cls}">${esc(text)}</span>`;
  const btn = (label, attrs, cls = '') => `<button type="button" class="${cls}" ${attrs}>${esc(label)}</button>`;
  const open = (alias, k, title, inner, count) => ({ k, title, count, html: `<section class="ap-part" id="ap-part" role="region" aria-label="${esc(title)}" data-k="${esc(k)}" data-alias="${esc(alias)}">${inner}</section>` });

  // Show to… (at a table) or Make handout (solo): the control a module's handout has, in its row and on the arrival card.
  const showTo = (h, players) => (T()?.solo ? btn('Make handout', 'data-do="handout"') : `<select class="ap-to" aria-label="Show ${esc(h.title)} to"><option value="">Show to…</option><option value="all">Everyone</option>${players.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>`);
  function editor(alias, sec, it) {
    const k = `${sec}/${it.id}`;
    const rows = Object.entries(EDITABLE[sec]).map(([f, rule]) => {
      const v = it[f] ?? '', id = `ap-f-${sec}-${it.id}-${f}`, label = `<label for="${esc(id)}">${esc(FIELD_WORDS[f] ?? f)}</label>`;
      if (Array.isArray(rule)) return `<div class="ap-field">${label}<select id="${esc(id)}" data-f="${f}">${rule.map((o) => `<option value="${o}" ${v === o ? 'selected' : ''}>${esc(STAGE_WORDS[o] ?? o)}</option>`).join('')}</select></div>`;
      return `<div class="ap-field">${label}${rule > 120 ? `<textarea id="${esc(id)}" data-f="${f}" rows="3" maxlength="${rule}">${esc(v)}</textarea>` : `<input id="${esc(id)}" data-f="${f}" maxlength="${rule}" value="${esc(v)}">`}</div>`;
    }).join('');
    return `<form class="ap-edit" data-k="${esc(k)}" data-alias="${esc(alias)}">${rows}<div class="row">${btn('Save my edit', 'data-do="save"')}${btn('Cancel', 'data-do="cancel"', 'quiet')}</div></form>`;
  }
  // Show on the map, or for a place on a map that is not in play Go there first, which asks by a second tap: it moves the party.
  const placeButton = (alias, k, spot) => {
    if (!spot) return '';
    if (S.map?.from === `${alias}/${spot.map}`) return btn('Show on the map', 'data-do="show"', 'quiet');
    const armed = ui.armed === stateKey(alias, k);
    return btn(armed ? 'Tap again: the party goes there' : 'Go there first', 'data-do="gofirst"', armed ? '' : 'quiet');
  };
  const item = (alias, sec, it, { title, meta = '', inner = '', buttons = '' }) => {
    const k = `${sec}/${it.id}`, editing = ui.editing.has(stateKey(alias, k)), w = where.get(k);       // no line for a person: `where` holds none
    return `<li class="ap-item" data-k="${esc(k)}" data-alias="${esc(alias)}"><div class="ap-head"><b>${esc(title)}</b>${it.edited.length ? chip('edited', 'ap-edited') : ''} ${meta}</div>${w ? `<p class="note ap-where">${esc(whereLine(w.place, it))}</p>` : ''}${inner}
      <div class="row ap-btns">${buttons}${placeButton(alias, k, w?.spot)}${btn(editing ? 'Close editor' : 'Edit', `data-do="${editing ? 'cancel' : 'edit'}"`, 'quiet')}${it.edited.length ? btn('Undo my edit', 'data-do="undo"', 'quiet') : ''}</div>${editing ? editor(alias, sec, it) : ''}</li>`;
  };
  // Start the fight on an encounter's row; with hidden creatures among its living ones, the row says first that starting shows them (#2078): Start the fight, or Not yet.
  const rowFight = (alias, e, st) => ({ key: `${alias}/${e.id}`, rooms: encounterRooms(S, e), ids: st.ids });
  const fightButtons = (alias, e, st) => {
    const words = ui.asking === stateKey(alias, `encounters/${e.id}`) ? startAsk(S, [rowFight(alias, e, st)]) : '';
    if (!words) return btn('Start the fight', 'data-do="fight"', 'quiet');
    return `<span class="note ap-askhidden">${esc(words)}</span>${btn('Start the fight', 'data-do="fight-go"')}${btn('Not yet', 'data-do="fight-cancel"', 'quiet')}`;
  };
  const noStart = (alias, e, st) => ((w) => (w ? `<span class="note ap-nostart">${esc(w)}</span>` : ''))(noStartWords(S, [rowFight(alias, e, st)]));
  const aloudBox = (t) => (t ? `<p class="ap-aloud"><small>Read aloud</small> ${esc(t)}</p>` : '');
  const dmNote = (t) => (t ? `<p class="note">${esc(t)}</p>` : '');
  const none = '<li class="note">None.</li>';

  function body(alias) {
    const r = rec(alias), m = copies.get(alias);
    if (!r) return '';
    if (r.missing || !m) return `<p class="note">${esc(r.title)} is not on this ${T()?.solo ? 'device' : 'table'}${r.missing ? '; add it again' : ' yet; it is being read'}. Its notes, scenes and encounters come back with it.</p>`;
    const d = m.data, scenes = itemsOf(m, r, 'scenes'), npcs = itemsOf(m, r, 'npcs'), handouts = itemsOf(m, r, 'handouts'), notes = itemsOf(m, r, 'notes'), encs = itemsOf(m, r, 'encounters');
    const inPlay = S.map?.from?.split('/')[0] === alias, parts = [];
    where = rowPlaces(S, alias, m, r);
    const mod = m.manifest?.module ?? {}, start = d.start ?? {}, adv = clockAdvice(S, m), head = [];
    head.push(`<div class="ap-start">${mod.blurb ? `<p>${esc(mod.blurb)}</p>` : ''}${start.weather ? `<p class="note">Weather: ${esc(start.weather)}</p>` : ''}${adv && adv.minutes ? `<p class="note">It starts at ${clockText(adv.at)}. ${btn(`Set the clock to ${clockText(adv.at)}`, `data-do="clock" data-minutes="${adv.minutes}"`, 'quiet')}</p>` : ''}</div>`);
    const noteLi = (n) => item(alias, 'notes', n, { title: n.title ?? n.id, inner: `${aloudBox(n.readAloud)}${dmNote(n.dm)}`, buttons: n.readAloud ? `${btn('Read aloud', `data-do="aloud"`)}${btn('Show as handout', `data-do="notehandout"`, 'quiet')}` : '' });
    const encLi = (e) => {
      const st = encounterState(S, alias, e.id), xp = encounterXp(e, monsters());
      const due = st.times ? '' : ` · staged ${esc(STAGE_WORDS[e.stage] ?? 'when you stage it')}`;       // when it will be staged, until it has been: the chip says how it stands after
      return item(alias, 'encounters', e, { title: encounterName(e), meta: chip(st.status, `ap-${st.status.replace(' ', '-')}`), inner: `<p class="note">${esc(creatureWords(e, monsters()))}${xp ? ` · ${xp} XP` : ''}${due}</p>${dmNote(e.tactics)}`,
        buttons: `${btn(st.times ? 'Stage again' : 'Stage', `data-do="stage" data-again="${st.times ? 1 : 0}"`)}${!st.alive ? '' : stagedFight(S, [rowFight(alias, e, st)]).plan ? fightButtons(alias, e, st) : noStart(alias, e, st)}` });
    };
    const sceneLi = (sc) => {
      const here = S.scene?.from === `${alias}/${sc.id}`, on = here && S.scene.open;
      return item(alias, 'scenes', sc, { title: sc.title ?? sc.id, meta: here ? chip(on ? 'open' : 'prepared') : '', inner: `${aloudBox(sc.readAloud)}${dmNote(sc.notes)}<p class="note">${presentOf(sc, npcs).map((n) => esc(n.name)).join(', ')}</p>`,
        buttons: `${on ? '' : btn('Open', 'data-do="sceneopen"')}${here || S.scene ? '' : btn('Prepare', 'data-do="sceneprep"', 'quiet')}${sc.readAloud ? btn('Read aloud', 'data-do="aloud"', 'quiet') : ''}` });
    };
    const players = (T()?.lobby?.members ?? []).filter((x) => x.role === 'player' && x.approved !== false);
    const handoutLi = (h) => {
      const made = list(S.handouts).find((x) => x?.from === `${alias}/${h.id}`);
      const done = solo() && made && !handoutSteps(alias, h, S.handouts, null).make;      // solo, made and as the module has it now: the button would do nothing
      return item(alias, 'handouts', h, { title: h.title ?? h.id, meta: made ? chip(made.shown === 'all' ? 'shown to everyone' : made.shown?.length ? `shown to ${made.shown.length}` : solo() ? 'made' : 'made, not shown') : '', inner: `${h.text ? `<p>${esc(h.text)}</p>` : ''}${h.asset ? '<p class="note">With a picture.</p>' : ''}`, buttons: done ? '' : showTo(h, players) });
    };
    // Places (P3): a heading for each place in the order the party meets it, the place the party is in open, the rest folded to one line; under an open heading the place's items with their buttons.
    const rows = placeRows(listedPlaces(S, alias, m, r), S, alias, r, solo()), lis = { notes: [notes, noteLi], encounters: [encs, encLi], scenes: [scenes, sceneLi], handouts: [handouts, handoutLi] };
    const opened = (row) => ui.placeOpen.get(stateKey(alias, row.key)) ?? (row.stand === 'here' || rows.length === 1);
    placesShown = { alias, here: rows.filter((x) => x.stand === 'here').map((x) => x.key) };
    parts.push(open(alias, 'places', 'Places', `${inPlay ? '' : `<p class="note">The party is not on a map of ${esc(r.title)}.</p>`}<ol class="ap-places">${rows.map((row) => {
      const on = opened(row), cls = `ap-place${row.stand ? ` ap-${row.stand}` : ''}${row.done ? ' ap-done' : ''}${row.next ? ' ap-next' : ''}`;
      const head = `<button type="button" class="ap-ph" data-do="place" aria-expanded="${on}"><span class="ap-pl">${esc(row.line)}</span>${row.stand === 'here' ? chip('The party is here', 'ap-play') : row.next ? chip('Next', 'ap-nextchip') : ''}${row.done ? '<span class="ap-tick" aria-label="all used">\u2713</span>' : ''}</button>`;
      const inner = on ? `<ol class="ap-list">${row.items.map((x) => { const [all, li] = lis[x.section] ?? []; const it = all?.find((y) => y.id === x.id); return it ? li(it) : ''; }).join('') || '<li class="note">Nothing of the module is here.</li>'}</ol>` : '';
      return `<li class="${cls}" data-place="${esc(row.key)}" data-alias="${esc(alias)}">${head}${inner}</li>`;
    }).join('') || none}</ol>`, rows.filter((x) => x.stand === 'here').length || undefined));
    const heroes = stableOf(S, copies).filter((h) => h.alias === alias);
    if (heroes.length) parts.push(open(alias, 'heroes', 'Heroes', `<ol class="ap-list">${heroes.map((h) => heroRow(h, false)).join('')}</ol>`, heroes.length));
    parts.push(open(alias, 'encounters', 'Encounters', `<ol class="ap-list">${encs.map(encLi).join('') || none}</ol>`, encs.length));
    parts.push(open(alias, 'scenes', 'Scenes', `<ol class="ap-list">${scenes.map(sceneLi).join('') || none}</ol>${S.scene && !String(S.scene.from ?? '').startsWith(`${alias}/`) ? '<p class="note">Opening one of these ends the scene going now.</p>' : ''}`, scenes.length));
    parts.push(open(alias, 'handouts', 'Handouts', `<ol class="ap-list">${handouts.map(handoutLi).join('') || none}</ol>`, handouts.length));
    parts.push(open(alias, 'npcs', 'People', `<ol class="ap-list">${npcs.map((n) => item(alias, 'npcs', n, { title: n.name ?? n.id, inner: dmNote(n.roleplay), buttons: S.scene ? btn('Add to scene', 'data-do="npc"') : '' })).join('') || none}</ol>`, npcs.length));
    const maps = Object.keys(d.maps ?? {});
    if (maps.length > 1 || (maps.length === 1 && !inPlay)) parts.push(open(alias, 'maps', 'Maps', `<ol class="ap-list">${maps.map((id) => `<li class="ap-item"><div class="ap-head"><b>${esc(id)}</b></div><div class="row">${S.map?.from === `${alias}/${id}` ? chip('the party is here') : btn('Go there', `data-do="goto-map" data-alias="${esc(alias)}" data-map="${esc(id)}"`)}</div></li>`).join('')}</ol>`, maps.length));
    const links = linkRows(S, m);
    if (links.length) parts.push(open(alias, 'next', 'Next', `<ol class="ap-list">${links.map((l) => `<li class="ap-item"><p>${esc(l.text)}</p>${l.alias ? `<div class="row">${btn(`Go on to ${rec(l.alias).title}`, `data-do="begin" data-alias="${esc(l.alias)}"`)}</div>` : `<p class="note">${esc(l.to)} is not in this campaign.</p>`}</li>`).join('')}</ol>`, links.length));
    // One part open at a time, picked from a row that stays in view (#1814).
    const at = partOpen(parts.map((x) => x.k), ui.part.get(alias), inPlay), tabs = parts.map((x) => `<button type="button" class="ap-tab" data-do="part" data-part="${esc(x.k)}" aria-pressed="${x.k === at}">${esc(x.title)}${x.count === undefined ? '' : ` <small>${x.count}</small>`}</button>`).join('');
    return `${head.join('')}<div class="ap-parts" role="group" aria-label="Parts of ${esc(r.title)}">${tabs}</div>${parts.find((x) => x.k === at)?.html ?? ''}`;
  }

  // Begin, and for a module that brings heroes while the party is only the untouched starters, a second way to begin: "Play with the module's N heroes" and "Begin with this party",
  // the one the default first (so a DM who only taps the first button has the module's heroes when the party is the four starters, and the party kept otherwise).
  const beginButtons = (x) => {
    if (x.status === 'begun') return btn('Go to its start', 'data-do="begin"');
    const o = x.offer;
    if (!o) return btn('Begin', 'data-do="begin"');
    const heroes = (cls) => btn(`Play with the module's ${o.n === 1 ? 'hero' : `${o.n} heroes`}`, 'data-do="begin" data-heroes="1"', cls);
    return o.byDefault ? `${heroes('')}${btn('Begin with this party', 'data-do="begin"', 'quiet')}` : `${btn('Begin', 'data-do="begin"')}${heroes('quiet')}`;
  };

  // The open part fills the height the panel has (#1814): the page's own scroll box is read, and a part is that high less the row of tabs, so tapping a tab can bring it to the top. Where the page is
  // not pinned (all the DM's tools on one page) nothing is asked of it.
  let watchSize = null;
  function fit() {
    const sc = mount.closest('.acc-body'), pinned = !!sc && /auto|scroll/.test(getComputedStyle(sc).overflowY);
    mount.style.setProperty('--ap-view', pinned ? `${sc.clientHeight}px` : '0px');
    mount.style.setProperty('--ap-row', `${mount.querySelector('.ap-parts')?.offsetHeight ?? 0}px`);
    if (sc && !watchSize && typeof ResizeObserver === 'function') { watchSize = new ResizeObserver(() => fit()); watchSize.observe(sc); }
  }
  // ---- the stable (A13): the same rows in the box's Heroes part and under Creatures, Characters, where the DM adds a character ----
  const seated = () => (solo() ? [] : (T()?.lobby?.members ?? []).filter((x) => x.role === 'player' && x.approved !== false));
  function heroRow(h, named) {
    const players = seated();
    const give = players.length ? `<select class="ap-give" aria-label="Give ${esc(h.name)} to a player"><option value="">Give to…</option>${players.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>` : '';
    return `<li class="ap-item ap-hero" data-hero="${esc(h.key)}"><div class="ap-head"><b>${esc(h.name)}</b> <small>${esc(h.what)}${named ? ` · ${esc(h.title)}` : ''}</small>${h.inParty ? chip('in the party', 'ap-play') : ''}</div>${h.inParty ? '' : `<div class="row ap-btns">${btn(solo() ? 'Add to the party' : 'Offer to players', 'data-do="hero"')}${give}</div>`}</li>`;
  }
  let stable = null, stableSig = '';
  if (stableMount) {
    stable = document.createElement('div');
    stable.id = 'dm-stable'; stable.className = 'ap'; stable.hidden = true;
    stableMount.appendChild(stable);
    stable.addEventListener('click', (ev) => { const b = ev.target.closest('button[data-do="hero"]'); if (b && isDM() && S) go([heroStep(b.closest('[data-hero]').dataset.hero)]); });
    stable.addEventListener('change', (ev) => giveHero(ev.target));
  }
  function giveHero(sel) {
    if (!sel.matches?.('select.ap-give') || !sel.value || !isDM() || !S) return false;
    const player = seated().find((p) => p.id === sel.value);
    sel.value = '';
    if (player) go([heroStep(sel.closest('[data-hero]').dataset.hero, player)]);
    return true;
  }
  function renderStable() {
    if (!stable) return;
    const heroes = S && isDM() ? stableOf(S, copies) : [], sig = JSON.stringify([heroes, seated().map((p) => [p.id, p.name]), solo()]);
    if (sig === stableSig) return;
    stableSig = sig;
    stable.hidden = !heroes.length;
    stable.innerHTML = heroes.length ? `<h4>Module heroes</h4><ol class="ap-list">${heroes.map((h) => heroRow(h, true)).join('')}</ol>` : '';
  }
  function render(force = false) {
    renderStable();
    if (!S || !isDM()) return;
    const rows = moduleRows(S).map((x) => ({ ...x, offer: x.status === 'added' ? heroesOffer(S, copies.get(x.alias)) : null }));
    mount.hidden = !rows.length;
    if (!rows.length) { if (mount.innerHTML) mount.innerHTML = ''; last = ''; return; }
    const shown = shownAlias(S, ui.picked);
    const sig = JSON.stringify([S.campaign, S.scene, S.handouts, S.map?.from, S.map?.regions, S.map?.levels?.map((l) => l.name), ui.armed, S.clock, Object.values(S.entities).filter((e) => e.enc).map((e) => [e.id, e.enc, e.dead, e.hp]), [...ui.editing], [...ui.part], [...ui.placeOpen], marksOn(), shown, [...copies].map(([a, c]) => [a, c.hash]), (T()?.lobby?.members ?? []).map((x) => [x.id, x.name, x.role]), Object.values(S.entities).filter((e) => e.kind === 'pc').map((e) => [e.level, e.pos, e.name, e.dead]), rows.map((x) => x.offer), !!S.encounter, !!S.map?.holding]);
    if (!force && sig === last) return;
    const held = mount.contains(document.activeElement) ? document.activeElement : null;
    if (held && /^(INPUT|TEXTAREA|SELECT)$/.test(held.tagName) && held.type !== 'checkbox') { dirty = true; return; }     // never take the text from under a typing hand (a switch holds no text: "Marks on the map" keeps the focus after a tap)
    last = sig; dirty = false;
    const mods = rows.map((x) => `<li class="ap-mod${x.alias === shown ? ' shown' : ''}" data-alias="${esc(x.alias)}">
      <div class="ap-head"><b>${esc(x.title)}</b> <small>edition ${esc(x.version)}</small> ${chip(x.status, `ap-${x.status}`)}${x.current ? chip('in play', 'ap-play') : ''}</div>
      ${x.level ? `<p class="note ap-warn">${esc(x.level)}</p>` : ''}
      ${x.status === 'added' && x.offer ? `<p class="note ap-heroes">The module's ${x.offer.n === 1 ? 'hero' : 'heroes'}: ${esc(x.offer.names.join(', '))}.</p>` : ''}
      ${x.status === 'missing' ? `<p class="note ap-needs">The game plays on without its file. To get its notes, scenes and encounters back, add its zip: edition ${esc(x.version)}, file ${esc(fileCode(x.rec.hash))}.</p>` : ''}
      <div class="row ap-btns">${x.status === 'missing' ? btn('Add its zip…', 'data-do="add"') : x.status === 'retired' ? btn('Bring back', 'data-do="back"') : `${beginButtons(x)}${btn('Retire', 'data-do="retire"', 'quiet')}`}${x.alias === shown ? '' : btn('Show this one', 'data-do="pick"', 'quiet')}</div></li>`).join('');
    mount.innerHTML = `<h3>Adventure</h3><p class="note">What the modules of this game prepared. Players are sent none of it until you show it.</p><label class="ap-switch"><input type="checkbox" id="ap-marks" ${marksOn() ? 'checked' : ''}> Marks on the map</label>
      <ol class="ap-mods" id="ap-mods">${mods}</ol><div class="row">${btn('Add a module…', 'data-do="add"', 'quiet')}</div>
      <div id="ap-shown" data-alias="${esc(shown ?? '')}"><h4>${esc(rec(shown)?.title ?? '')}</h4>${body(shown)}</div>`;
    if (held?.id === 'ap-marks') mount.querySelector('#ap-marks')?.focus({ preventScroll: true });       // a keyboard stays on the switch
    fit();
    scrollHere();
  }
  // The place the party is in, brought to the top of the box when the box opens and when the party changes place; never while the DM's finger is on the list.
  function scrollHere() {
    const h = placesShown, sig = h ? `${h.alias}|${h.here.join(',')}` : null;
    if (sig !== ui.hereSig) { if (h && ui.hereSig !== null) for (const k of [...ui.placeOpen.keys()]) if (k.startsWith(`${h.alias}/`)) ui.placeOpen.delete(k); ui.hereSig = sig; ui.scroll = true; }
    if (!ui.scroll || ui.finger || !h?.here.length || !mount.getClientRects().length) return;
    const el = mount.querySelector(`.ap-place[data-alias="${CSS.escape(h.alias)}"][data-place="${CSS.escape(h.here[0])}"]`);
    if (!el) return;
    ui.scroll = false;
    el.scrollIntoView({ block: 'start' });
  }
  for (const [ev, on] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false]]) mount.addEventListener(ev, () => { ui.finger = on; }, { passive: true });
  if (typeof ResizeObserver === 'function') { let seen = false; new ResizeObserver(() => { const now = mount.getClientRects().length > 0 && mount.offsetHeight > 0; if (now && !seen) { ui.scroll = true; scrollHere(); } seen = now; }).observe(mount); }       // the box opened (DM tools shown)
  // The Places part open at one place (a tap on its mark), the heading open and in view.
  function openPlace(key) {
    const from = String(S?.map?.from ?? ''), alias = from.split('/')[0];
    if (!S || !isDM() || !rec(alias)) return;
    if (shownAlias(S, ui.picked) !== alias) ui.picked = alias;
    ui.part.set(alias, 'places'); ui.placeOpen.set(stateKey(alias, key), true);
    render(true);
    mount.querySelector(`.ap-place[data-alias="${CSS.escape(alias)}"][data-place="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'start' });
    mount.querySelector(`.ap-place[data-place="${CSS.escape(key)}"] .ap-ph`)?.focus({ preventScroll: true });
  }
  // The marks of the map in play (P4), as `marksFor` gives them: worked out on each update and when the switch is turned.
  function marks() {
    const from = String(S?.map?.from ?? ''), alias = from.split('/')[0], m = copies.get(alias), r = rec(alias);
    if (!S || !isDM() || !m || !r || r.missing || !marksOn() || quiet()) return [];
    try { return marksFor(placesIn(m, r, placeOpts(S, alias, r)), S, { alias, mod: m, rec: r, solo: solo() }); } catch { return []; }
  }

  // ---- the prompt when the party walks into a staged encounter's room (#1810): a card for the DM alone, kept out of the panel and clear of the middle of the map ----
  const card = document.createElement('div');
  card.id = 'ap-ask'; card.className = 'ap-ask'; card.hidden = true; card.setAttribute('role', 'group'); card.setAttribute('aria-label', 'A staged fight');
  (mount.ownerDocument?.body ?? document.body).appendChild(card);
  // #2449: the offer of the module's first step. One that was shown and is no longer due (taken, a fight, the party gone on) is over: remembered for this page, and at a table for this device too.
  let offered = null;
  const over = new Set(), overKey = (alias) => `hextable.begun1.${T()?.you?.code ?? ''}.${alias}`;
  const isOver = (alias) => { try { return over.has(alias) || (!solo() && prefs?.get(overKey(alias)) === true); } catch { return over.has(alias); } };
  const endOffer = (alias) => { over.add(alias); if (!solo()) { try { prefs?.set(overKey(alias), true); } catch { /* kept for this page only */ } } };
  function openingNow() {
    const alias = String(S?.map?.from ?? '').split('/')[0], m = copies.get(alias);
    const o = isDM() && !quiet() && m && !isOver(alias) ? openingOf(S, alias, m, rec(alias)) : null;
    if (offered && S && !o) { endOffer(offered); offered = null; }
    if (!o) return null;
    offered = alias;
    return { ...o, alias };
  }
  // The modules this table's copies are in for, as `entering` reads them.
  const modsHeld = () => Object.entries(S?.campaign?.modules ?? {}).flatMap(([alias, r]) => (isRec(r) && !r.missing && copies.get(alias) ? [{ alias, mod: copies.get(alias), rec: r }] : []));
  // #2463: what the question of `watch.called` is about now, or null: it goes with the fight, the map, or what it was about.
  function calledNow() {
    const c = watch.called, out = c && isDM() && S?.map?.from === c.from ? callAsk(S, modsHeld(), c.spot) : null;
    if (!out) watch.called = null;
    return out;
  }
  // "Call for initiative" tapped on `spot`: true when the DM is asked first (and nothing is to be sent), false when the call goes as it is.
  function askCall(spot) {
    watch.called = S && spot ? { spot, from: S.map?.from } : null;
    const asked = !!calledNow();
    drawAsk();
    return asked;
  }
  function drawAsk() {
    const called = calledNow();
    if (called) {
      const key = `call|${called.words}`;
      if (card.dataset.key !== key || card.hidden) { card.innerHTML = `<p>${esc(called.words)}</p><div class="row">${btn('Start that fight', 'data-do="call-go"')}${btn('Start without them', 'data-do="call-without"', 'quiet')}${btn('Back', 'data-do="call-back"', 'quiet')}</div>`; card.dataset.key = key; }
      card.setAttribute('aria-label', 'Call for initiative');
      card.hidden = false;
      return;
    }
    const f = followNow(), first = S ? openingNow() : null;
    if (f) {
      // #2248: the next step after Open, where the DM is looking. The card is the DM's alone, so the players hear the text only when it is read.
      const key = `scene|${f.from}|${f.read}|${f.ending}`;
      const html = `<p>Scene open: ${esc(S.scene.title)}</p><div class="row">${f.read ? '' : btn('Read aloud', 'data-do="after-aloud"')}${btn(f.ending ? 'Tap again to end it' : 'End the scene', 'data-do="after-end"', 'quiet')}${btn(f.read ? 'Keep it open' : 'Not now', 'data-do="after-no"', 'quiet')}</div>`;
      if (card.dataset.key !== key || card.hidden) { card.innerHTML = html; card.dataset.key = key; }
      card.setAttribute('aria-label', 'The open scene');
      card.hidden = false;
      return;
    }
    card.setAttribute('aria-label', 'A staged fight');
    const a = isDM() && !quiet() ? watch.asks[0] : null, w = isDM() && !a ? watch.waits : [];
    if (!a && !w.length && first) {
      const key = `first|${first.alias}|${first.id}`;
      if (card.dataset.key !== key || card.hidden) { card.innerHTML = `<div class="row">${btn(`Begin: ${first.title}`, 'data-do="first"')}${btn('Not now', 'data-do="first-no"', 'quiet')}</div>`; card.dataset.key = key; }
      card.setAttribute('aria-label', 'Where the module begins');
      card.hidden = false;
      return;
    }
    if (!a && !w.length) { if (!card.hidden) { card.hidden = true; card.innerHTML = ''; delete card.dataset.key; } return; }
    // #2022 (P3): one card for a place: the fight staged there, and what else there is not used yet ("Found here: …" with Show to…, "A scene here: …" with Open).
    const group = a ? watch.asks.filter((x) => x.placeKey === a.placeKey) : [], fights = group.filter((x) => !x.found), found = group.flatMap((x) => (x.found ?? []).map((f) => ({ ...f, alias: x.alias })));
    const asking = a && fights.length && watch.asking === a.placeKey ? startAsk(S, fights.map((f) => ({ key: f.key, rooms: f.rooms ?? [], ids: encounterState(S, f.alias, f.id).ids, who: f.who }))) : '';
    const players = (T()?.lobby?.members ?? []).filter((x) => x.role === 'player' && x.approved !== false);
    const foundRow = (f) => `<div class="ap-found" data-k="${esc(`${f.section}/${f.id}`)}" data-alias="${esc(f.alias)}"><p>${f.section === 'handouts' ? 'Found here' : 'A scene here'}: ${esc(f.title)}</p><div class="row">${f.section === 'handouts' ? showTo(f, players) : btn('Open', 'data-do="ask-open"')}</div></div>`;
    const key = a ? `${a.placeKey}|${asking}|${group.map((x) => x.key).join(',')}|${found.map((f) => f.id).join(',')}|${players.map((p) => p.id).join(',')}` : `wait|${w.map((g) => `${g.key}:${g.ids.join(',')}:${g.shown}`).join('|')}`;
    const html = a && asking ? `<p>${esc(asking)}</p><div class="row">${btn('Start the fight', 'data-do="ask-go"')}${btn('Not yet', 'data-do="ask-back"', 'quiet')}</div>`
      : a ? `<p>The party is in ${esc(a.place)}.${fights.length ? ` ${esc(fights.map((x) => x.name).join(' and '))} ${fights.length === 1 ? 'is' : 'are'} staged here.` : ''}</p>${found.map(foundRow).join('')}<div class="row">${fights.length ? btn('Start the fight', 'data-do="ask-fight"') : ''}${btn('Not yet', 'data-do="ask-no"', 'quiet')}</div>`
      : `<p class="ap-wait">${esc(outLine(w))}.</p><p class="note">Show it brings them into the fight now.</p><div class="row">${w.map((g, i) => btn(w.length > 1 ? `Show ${g.place}` : g.shown ? bringWords(g) : 'Show it', `data-do="wait-show" data-i="${i}"`)).join('')}${btn('End the fight', 'data-do="wait-end"', 'quiet')}${btn('Not now', 'data-do="wait-no"', 'quiet')}</div>`;
    if (card.dataset.key !== key || card.hidden) { card.innerHTML = html; card.dataset.key = key; }
    card.hidden = false;
  }
  // #2248: a scene of a module the DM has just opened, when it has text to read: `from` names it, `seen` says it has been on (the steps of Open take a moment to land, at a table longer).
  let follow = null;
  function opened(alias, sc) {
    follow = String(sc?.readAloud ?? '').trim() ? { alias, id: sc.id, from: `${alias}/${sc.id}`, seen: false, read: false, ending: false } : null;
    drawAsk();
  }
  // Read aloud, on the card or on the scene's row: the scene's own text, as the narrator.
  function readScene(alias, sc) {
    if (!go(sayActions(sc?.readAloud))) return;
    if (follow?.from === `${alias}/${sc.id}`) { follow.read = true; drawAsk(); }
  }
  // #2253: the scene a module's first Begin opens gets the same card. `begunSeen`: the modules seen begun (null until the first state), so a page opened on a game already under way asks nothing.
  let begunSeen = null, said = false;
  const begunIn = (s) => Object.entries(s?.campaign?.modules ?? {}).filter(([, r]) => isRec(r) && (r.begun ?? null) !== null).map(([a]) => a);
  // Another table or another game in the same page (app.js, its first state): what was begun there is as it is, and nothing is asked of it.
  function fresh(s) { S = s; begunSeen = new Set(begunIn(s)); follow = null; said = false; over.clear(); offered = null; watch.called = null; }
  function atBegin() {
    const now = begunIn(S);
    if (begunSeen === null) { begunSeen = new Set(now); return; }
    for (const a of begunSeen) if (!now.includes(a)) begunSeen.delete(a);
    for (const alias of now) {
      const m = copies.get(alias), from = String(S.scene?.from ?? '');
      if (begunSeen.has(alias) || !m) continue;       // without its file yet: asked again when it is in (`feed`)
      begunSeen.add(alias);
      if (!S.scene?.open || (S.scene.said > 0 && !said) || !from.startsWith(`${alias}/`) || quiet()) continue;       // lines said already: a game taken up again, not a Begin
      opened(alias, itemOf(m, rec(alias), 'scenes', from.slice(alias.length + 1)));
      if (follow && said) { follow.read = true; drawAsk(); }
      said = false;
    }
  }
  // The table's host says the opening itself as the module opens (millstart.js): its card does not offer to read it again.
  function saidAloud() { if (follow) { follow.read = true; drawAsk(); } else said = true; }
  function followNow() {
    if (!follow || !S || !isDM() || quiet()) return null;
    if (S.scene?.from === follow.from && S.scene.open) { follow.seen = true; return follow; }
    if (follow.seen) follow = null;                 // ended, set aside or changed for another
    return null;
  }
  card.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-do]'), a = watch.asks[0];
    if (b && isDM() && S && b.dataset.do.startsWith('call-')) {       // #2463: the card goes when the fight is on, so a step that was refused leaves it standing
      const c = calledNow();
      if (c && b.dataset.do === 'call-go') return void go([c.step]);
      if (c && b.dataset.do === 'call-without') return void go([{ type: 'startEncounter', center: watch.called.spot }]);
      watch.called = null;
      drawAsk();
      return void (c && aim());
    }
    if (b && isDM() && S && b.dataset.do.startsWith('first')) {
      const o = openingNow();
      if (o && b.dataset.do === 'first') {
        const { it, m } = find(o.alias, `${o.section}/${o.id}`);
        if (o.section === 'notes') { ui.left = { alias: o.alias, part: 'places', k: `notes/${o.id}` }; openBox(); }
        else if (!go(sceneSteps(o.alias, it, itemsOf(m, rec(o.alias), 'npcs'), S.scene))) return;
        else opened(o.alias, it);
      }
      if (o) { endOffer(o.alias); offered = null; }
      return drawAsk();
    }
    if (b && isDM() && S && b.dataset.do.startsWith('after-')) {
      const f = followNow();
      if (!f) return drawAsk();
      if (b.dataset.do === 'after-aloud') return readScene(f.alias, find(f.alias, `scenes/${f.id}`).it);
      if (b.dataset.do === 'after-no') follow = null;
      else if (!f.ending) f.ending = true;                 // ending takes a second tap, as on the scene's own screen
      else if (go([{ type: 'endScene' }])) follow = null;
      return drawAsk();
    }
    if (b && isDM() && S && !a && watch.waits.length) {              // the foes a fight began without (#1814)
      if (b.dataset.do === 'wait-no') { for (const g of watch.waits) watch.waived.add(g.key); watch.waits = []; return drawAsk(); }
      if (b.dataset.do === 'wait-end') return go([{ type: 'endEncounter' }]);
      const g = watch.waits[Number(b.dataset.i)];
      if (b.dataset.do === 'wait-show' && g) go(bringSteps(g));            // the card goes when they have joined (`look`), so a step that was refused leaves it standing
      return;
    }
    if (!b || !a || !isDM() || !S) return;
    if (b.dataset.do === 'ask-no') { watch.asks = watch.asks.filter((x) => x.placeKey !== a.placeKey); return drawAsk(); }
    if (b.dataset.do === 'ask-back') { watch.asking = null; return drawAsk(); }
    if (b.dataset.do === 'ask-open' || b.dataset.do === 'handout') {
      const row = b.closest('[data-k]'), { sec, it, m } = find(row.dataset.alias, row.dataset.k);
      if (!it) return;
      if (sec === 'scenes') { if (go(sceneSteps(row.dataset.alias, it, itemsOf(m, rec(row.dataset.alias), 'npcs'), S.scene))) opened(row.dataset.alias, it); return; }
      return go([handoutSteps(row.dataset.alias, it, S.handouts, null).make]);
    }
    const fights = watch.asks.filter((x) => x.placeKey === a.placeKey && !x.found);       // one fight of all that is staged in the place
    if (!['ask-fight', 'ask-go'].includes(b.dataset.do) || !fights.length) return;
    const staged = fights.map((f) => ({ key: f.key, rooms: f.rooms ?? [], ids: encounterState(S, f.alias, f.id).ids, who: f.who }));
    if (b.dataset.do === 'ask-fight' && startAsk(S, staged)) { watch.asking = a.placeKey; return drawAsk(); }       // #2078: say first that starting shows the hidden ones
    const { step } = stagedFight(S, staged);
    if (!step) return void toast('The fight is too spread out to start from here. Use Call for initiative.', true);
    watch.asking = null;
    go([step]);                    // the card goes when the fight is on (`look`), so a tap that was refused leaves it standing
  });
  card.addEventListener('change', (ev) => {
    const sel = ev.target.closest('select.ap-to'), row = sel?.closest('[data-k]');
    if (!sel || !sel.value || !row || !isDM() || !S) return;
    showHandout(row.dataset.alias, find(row.dataset.alias, row.dataset.k).it, sel.value);
    sel.value = '';
  });
  // The modules as `entering` reads them. Until the copies of every module of a table that was already running are in, nothing is asked: the party standing in a room when the page opens is not walking in.
  function look() {
    if (!S || !isDM()) return drawAsk();
    // The foes of the fight's arena outside its order (#2024; #1814 asked of a module's own only, and not for a fight found already on): the groups, less those the DM said "Not now" to for this fight. A reload or a restart finds the question as it was.
    const fight = S.encounter?.id ?? null;
    if (fight !== watch.fight) watch.waived.clear();
    watch.fight = fight;
    watch.waits = foesOut(S).filter((g) => !watch.waived.has(g.key));
    const mods = [], rows = Object.entries(S.campaign?.modules ?? {}).filter(([, r]) => isRec(r) && !r.missing);
    for (const [alias, rec] of rows) { const m = copies.get(alias); if (m) mods.push({ alias, mod: m, rec }); }
    if (watch.based === null) watch.based = rows.length ? false : true;
    const loaded = mods.length === rows.length;
    if (!watch.based && !loaded) return drawAsk();
    const begins = new Set(quiet() ? [] : mods.map(({ alias, mod, rec: r }) => { const o = openingOf(S, alias, mod, r); return o?.section === 'scenes' ? `${alias}/${o.id}` : ''; }));       // #2449
    const here = [...entering(S, mods), ...notTwice(arrivals(S, mods, solo()), begins)], step = askStep(watch.asked, here, { silent: !watch.based, fight: !!S.encounter });
    watch.asked = step.asked; watch.based = true;
    const keep = watch.asks.filter((a) => !S.encounter && here.some((x) => x.key === a.key)).map((a) => here.find((x) => x.key === a.key));       // a found line that is used goes from the card
    watch.asks = [...keep, ...step.show.filter((x) => !keep.some((a) => a.key === x.key))];
    if (step.show.length) follow = null;       // #2248: the party walked into something new: its card is not hidden behind an open scene's
    if (!watch.asks.some((x) => x.placeKey === watch.asking)) watch.asking = null;       // the question goes with its card
    drawAsk();
  }

  // ---- doing ----
  const openParts = (alias) => [...mount.querySelectorAll(`#ap-shown[data-alias="${CSS.escape(alias)}"] .ap-tab`)].map((x) => x.dataset.part);
  const find = (alias, k) => {
    const [sec, id] = String(k).split('/'), m = copies.get(alias);
    return { sec, id, m, it: m ? itemsOf(m, rec(alias), sec).find((x) => x.id === id) : undefined };
  };
  mount.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-do]');
    if (!b || !isDM() || !S) return;
    const alias = b.dataset.alias ?? b.closest('[data-alias]')?.dataset.alias ?? shownAlias(S, ui.picked), k = b.closest('[data-k]')?.dataset.k;
    const { sec, id, m, it } = k ? find(alias, k) : {};
    const r = rec(alias);
    if (b.dataset.do !== 'gofirst') ui.armed = null;
    switch (b.dataset.do) {
      case 'show': case 'gofirst': {
        const spot = m ? rowPlaces(S, alias, m, r).get(k)?.spot : null;
        if (!spot) return;
        if (busy()) return void toast('One moment, the last step is still playing.', true);
        if (b.dataset.do === 'gofirst') {
          if (ui.armed === stateKey(alias, k)) { ui.armed = null; go([{ type: 'stage', begin: alias, map: spot.map }]); return render(true); }
          ui.armed = stateKey(alias, k); render(true);
          return void mount.querySelector(`.ap-item[data-alias="${CSS.escape(alias)}"][data-k="${CSS.escape(k)}"] [data-do="gofirst"]`)?.focus({ preventScroll: true });
        }
        ui.left = { alias, k, part: partOpen(openParts(alias), ui.part.get(alias), true) };
        const st = sec === 'encounters' ? encounterState(S, alias, id) : null;
        return show(spot, st?.alive ? st.ids[0] : null);
      }
      case 'place': {
        const p = b.closest('[data-place]')?.dataset.place, sk = stateKey(alias, p);
        ui.placeOpen.set(sk, b.getAttribute('aria-expanded') !== 'true');
        render(true);
        return void mount.querySelector(`.ap-place[data-alias="${CSS.escape(alias)}"][data-place="${CSS.escape(p)}"] .ap-ph`)?.focus({ preventScroll: true });
      }
      case 'hero': return go([heroStep(b.closest('[data-hero]').dataset.hero)]);
      case 'begin': return go([beginStep(alias, b.dataset.heroes === '1')]);
      case 'goto-map': return go([{ type: 'stage', begin: alias, map: b.dataset.map }]);
      case 'retire': return go([{ type: 'retire', module: alias }]);
      case 'back': return go([{ type: 'retire', module: alias, back: true }]);
      case 'pick': ui.picked = alias; return render(true);
      case 'add': return void document.getElementById(T()?.solo ? 'dm-add-module' : 'dm-table-module')?.click();
      case 'clock': return go([{ type: 'time', minutes: Number(b.dataset.minutes) }]);
      case 'stage': return go([{ type: 'stage', encounter: `${alias}/${id}`, ...(b.dataset.again === '1' ? { again: true } : {}) }]);
      case 'part': {
        const t = tapPart(partOpen(openParts(alias), ui.part.get(alias), S.map?.from?.split('/')[0] === alias), b.dataset.part);
        if (t.redraw) { ui.part.set(alias, t.part); render(true); }
        mount.querySelector(`.ap-tab[data-part="${CSS.escape(t.part)}"]`)?.focus({ preventScroll: true });
        return void mount.querySelector('#ap-part')?.scrollIntoView({ block: 'start' });          // the open part is scrolled to, never folded away by its own tap
      }
      case 'fight': case 'fight-go': {
        if (!it) return;
        const f = rowFight(alias, it, encounterState(S, alias, id));
        if (b.dataset.do === 'fight' && startAsk(S, [f])) {       // #2078: the row says first that starting shows the hidden ones
          ui.asking = stateKey(alias, k); render(true);
          return void mount.querySelector('.ap-askhidden')?.closest('.ap-btns')?.scrollIntoView?.({ block: 'center' });       // #2180: it opened cut off at the box's foot
        }
        ui.asking = null;
        const { step } = stagedFight(S, [f]);
        return step ? go([step]) : void toast('The fight is too spread out to start from here. Use Call for initiative.', true);
      }
      case 'fight-cancel': ui.asking = null; return render(true);
      case 'aloud': return sec === 'scenes' ? readScene(alias, it) : go(sayActions(it?.readAloud));
      case 'notehandout': return go([{ type: 'handout', handout: { title: String(it?.title ?? 'A note').slice(0, 80), text: String(it?.readAloud ?? '').slice(0, 2000) } }]);
      case 'sceneopen': return go(sceneSteps(alias, it, itemsOf(m, r, 'npcs'), S.scene));       // the row has its own Read aloud: no card
      case 'sceneprep': return go(prepareSteps(alias, it, itemsOf(m, r, 'npcs'), S.scene));
      case 'npc': return go([npcStep(it)]);
      case 'handout': return go([handoutSteps(alias, it, S.handouts, null).make]);
      case 'edit': ui.editing.add(stateKey(alias, k)); return render(true);
      case 'cancel': ui.editing.delete(stateKey(alias, k)); return render(true);
      case 'undo': return go([prepUndo(r, sec, id)]);
      case 'save': {
        const values = {};
        for (const f of b.closest('form').querySelectorAll('[data-f]')) values[f.dataset.f] = f.value;
        const a = prepSet(m, r, sec, id, values);
        ui.editing.delete(stateKey(alias, k));
        render(true);
        if (!a) return toast('That changes nothing.', true);
        return go([a]);
      }
    }
  });
  mount.addEventListener('change', (ev) => {
    if (ev.target.id === 'ap-marks') { try { prefs?.set('hextable.placeMarks', ev.target.checked); } catch { /* kept for this page only */ } marksNow = marks(); return void onMarks(); }
    if (giveHero(ev.target)) return;
    const sel = ev.target.closest('select.ap-to');
    if (!sel || !sel.value || !isDM() || !S) return;
    const alias = shownAlias(S, ui.picked), { it } = find(alias, sel.closest('[data-k]').dataset.k);
    showHandout(alias, it, sel.value);
    sel.value = '';
  });
  function showHandout(alias, it, to) {
    if (!it) return;
    const st = handoutSteps(alias, it, S.handouts, to === 'all' ? 'all' : [to]);
    if (st.id) return go([st.make, { ...st.show, handout: st.id }]);
    pendingShow = { from: `${alias}/${it.id}`, show: st.show };       // the table's id for it is known once the first is made
    go([st.make]);
  }
  mount.addEventListener('focusout', () => setTimeout(() => { if (dirty && !mount.contains(document.activeElement)) render(true); }, 0));

  function sync(s) {
    S = s;
    if (!s || !isDM()) { renderStable(); return void drawAsk(); }
    if (pendingShow) {
      const h = list(s.handouts).find((x) => x?.from === pendingShow.from);
      if (h) { const a = { ...pendingShow.show, handout: h.id }; pendingShow = null; setTimeout(() => go([a]), 0); }
    }
    load(s);
    render();
    look();
    atBegin();       // after `look`: what the party walked into at the start waits behind the scene's card
    const mk = marks();
    if (JSON.stringify(mk) !== JSON.stringify(marksNow)) { marksNow = mk; onMarks(); }
  }
  // The log's lines for what a module did (only the DM is ever sent these).
  function describe(ev) {
    const n = list(ev?.ids).length;
    switch (ev?.type) {
      case 'staged': return [`${ev.name ?? 'An encounter'} is staged: ${n} ${n === 1 ? 'creature' : 'creatures'}.`];
      case 'begun': return [`The party goes on to ${ev.title ?? ev.module}.`, 'head'];
      case 'prepped': return [`You edited ${String(ev.item ?? '').replace('/', ' ')} of ${ev.module}.`];
      case 'retired': return [`${ev.title ?? ev.module} is ${ev.back ? 'back in the campaign' : 'retired'}.`];
      case 'forgot': return [`How ${ev.map} was left is forgotten.`];
      case 'campaign': return ev.text ? [String(ev.text)] : null;
      default: return null;
    }
  }
  // The box at the row Show on the map was tapped on (the chip "Back to Adventure"): its part open, the row in view.
  function back() {
    const l = ui.left;
    if (!l || !S || !isDM()) return;
    if (shownAlias(S, ui.picked) !== l.alias) ui.picked = l.alias;       // not pinned when it is the one shown anyway: the box goes on following the module in play
    if (l.part) ui.part.set(l.alias, l.part);
    render(true);
    const row = mount.querySelector(`.ap-item[data-alias="${CSS.escape(l.alias)}"][data-k="${CSS.escape(l.k)}"]`);
    if (!row) return;
    const more = row.closest('details');
    if (more) more.open = true;
    row.scrollIntoView({ block: 'center' });
    row.querySelector('[data-do="show"]')?.focus({ preventScroll: true });
  }
  // The words a map object adds for the DM where a cell place is its cell (Decision 5): "A torn ledger page is found here", or null.
  const foundAt = (level, q, r) => marksNow.find((x) => x.cell && x.level === level && x.q === q && x.r === r)?.found ?? null;
  return { sync, describe, feed, fresh, saidAloud, askCall, back, copies, openPlace, marks: () => marksNow.filter((x) => !x.far), foundAt };       // `foundAt` reads every level's: a thing may be seen further off than a mark is drawn
}
