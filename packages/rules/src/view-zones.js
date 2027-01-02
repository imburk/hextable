// Lasting effects and the zones among them as players are sent them (docs/specs: hidden-information.md). Part of view.js; it imports
// view-seen.js among the view modules. Which zones are sent, and which of their cells, is vision.js `zoneSent` (#1653): the engine's Detect Magic asks the same.
import { ownerOf } from './engine.js';
import { parse } from './grid.js';
import { conditionDef } from './modifiers.js';
import { barBy, glyphKnown } from './durations.js';
import { DAMAGE_TYPES } from './content/schema.js';
import { surfaces, under } from './space.js';
import { seenOn, terrainSent, zoneLevel, zoneSent } from './vision.js';
import { TERRAIN_FIELDS, ZONE_AREA_FIELDS, ZONE_FIELDS } from './view-fields.js';
import { classify, hiddenIds, scrub } from './view-seen.js';

export { WHY_PLAIN, seenOn, viewEffects, viewTerrains, viewZones, zoneAliases, zoneLevel };

// The Difficulty Class a part carries as its own: `dc` (a repeated save's), `cdc` (a cure's), `noCast.dc`, `ward.dc`, `ends.dc` and any other `dc` or `cdc` inside it (DEBT T342).
const dropDc = (o) => {
  if (!o || typeof o !== 'object') return;
  for (const k of Object.keys(o)) { if (k === 'dc' || k === 'cdc') delete o[k]; else dropDc(o[k]); }
};
// Whose number a part's DC is. Where the part says (DEBT T344; durations.js `barBy`): a bar on casting's `noCast.by` (the effect is the barred creature's), and `dcBy` on another part (engine/rolls.js `ending`), null for a
// number fixed in a spell's data or a map object's. Else the spell save DC of the creature that laid the effect (`source`); nobody's where a map object set it off (a glyph's effect, `byObject`) or no creature is named.
// A DC that is nobody's is sent; one of an owner the bar does not know (`DC_UNKNOWN`) reads as a creature gone, and is not.
const dcOwner = (fx, p) => (p.noCast ? barBy(fx, p) : Object.hasOwn(p, 'dcBy') ? p.dcBy : fx.byObject !== undefined || fx.object !== undefined || fx.parts.some((x) => x.glyph) ? undefined : fx.source);
// A lasting effect is sent to players if it comes from, or sits on, one of their own. Of what
// it does they see everything on their own characters and, on other creatures, only the
// conditions they could see by looking.
function viewEffects(state) {
  const out = [], hidden = hiddenIds(state), zones = viewZones(state), terrains = viewTerrains(state), alias = zoneAliases(state), hung = viewLamps(state);
  for (const fx of state.effects ?? []) {
    // A glyph's effect (Glyph of Warding) is told only when the party knows of one of its objects: otherwise it would say a glyph is there (docs/specs/rules-expansion.md, C3, decision 13b).
    if (fx.parts.some((p) => p.glyph) && !glyphKnown(state, fx)) continue;
    const src = classify(state, fx.source);
    // A Help by a creature the party does not know of would tell of it, wherever it sits.
    if (fx.help && src === 'hidden') continue;
    const zone = zones.get(fx.id), terrain = terrains.get(fx.id), lamps = hung.get(fx.id);
    // An effect that is not theirs is sent only for its zone and its ground, if it has them in view (below): as a zone and nothing else.
    if (src !== 'open' && !fx.parts.some((p) => classify(state, p.target) === 'open')) {
      if (zone || terrain || lamps) out.push({ id: (zone ?? terrain ?? lamps).id, name: fx.name, spell: fx.spell, ...(src === 'hidden' ? { conc: false, lasts: null, until: null } : { source: fx.source, conc: fx.conc, lasts: fx.lasts, until: fx.until ? (({ turn, ...u }) => u)(fx.until) : null }), parts: [], ...(zone ? { zone: zone.zone } : {}), ...(terrain ? { terrain: terrain.terrain } : {}), ...(lamps ? { lamps: lamps.lamps } : {}) });
      continue;
    }
    const parts = [];
    for (const p of fx.parts) {
      const c = classify(state, p.target);
      // `ends.who` (the creature whose turn the part ends with) is left out when that creature is hidden from the party.
      if (c === 'open') {
        const q = structuredClone(p);
        // `born` names the turn it was made in, by whose turn it was (durations.js, turnKey): never sent.
        delete q.born;
        // `turn` is what the part runs at the start of its creature's turns, with its caster's numbers (effects.js, turnSteps): never sent.
        delete q.turn;
        // `sleep` is the key of the save that laid the part, kept for the engine's repeat of it (rules/src/engine/rolls.js `ending`; #1628): never sent, as a hidden creature's action must not tell that its save is against sleep magic.
        delete q.sleep;
        if (q.help) delete q.help.quiet;
        // `dcBy` and a bar's `noCast.by` name whose number the part's DC is (DEBT T344): the DM's record, never sent (a creature the party does not know of would be named by it; `dcOwner` below reads them).
        delete q.dcBy;
        if (q.noCast && typeof q.noCast === 'object') delete q.noCast.by;
        // `water` is what Control Water changed (every cell's tile before and after, `dry` tiles and depths, cells of places not yet seen): the DM's record, never sent (tides.js).
        delete q.water;
        // `wall` names the walls a spell raised (Wall of Stone: their ids, whether they stay): the DM's record. Players are sent the walls as ordinary ones and nothing of what made them.
        delete q.wall;
        // `glyph` names the objects a spell inscribed: the DM's record. Players are sent the objects the party knows of as ordinary ones.
        delete q.glyph;
        // `portal` names the objects a Teleportation Circle opened, and the place they are on: the DM's record, never sent.
        delete q.portal;
        if (q.ends?.who !== undefined && classify(state, q.ends.who) === 'hidden') delete q.ends.who;
        // A DC that is the own number of a creature the party does not know of (the effect's caster): two such casters, one the better, would be told apart by it (DEBT T342). The DM's view is the state itself.
        const owner = dcOwner(fx, p);
        if (typeof owner === 'string' && classify(state, owner) === 'hidden') dropDc(q);
        // A modifier that holds against, or not for, a creature they do not know of: that it does, never who.
        for (const k of ['against', 'except']) if (typeof q[k] === 'string' && classify(state, q[k]) === 'hidden') q[k] = 'someone';
        parts.push(scrub(q, hidden));
      }
      else if (c === 'seen' && p.cond && conditionDef(p.cond)?.visible) parts.push({ target: p.target, cond: p.cond, ...(p.ended ? { ended: true } : {}) });
    }
    // What a Symbol's Sphere put on a creature (engine/rolls.js `kid`) is told only where the party knows of the creature: with no part of it to send, the effect is not.
    if (fx.kid && !parts.length) continue;
    // A zone of a caster they do not know of is told as such whatever it holds of theirs: no concentration, no end, an id of its own.
    out.push({ id: alias.get(fx.id) ?? fx.id, name: fx.name, spell: fx.spell, ...(src === 'hidden' ? {} : { source: fx.source }), ...(alias.has(fx.id) ? { conc: false, lasts: null, until: null } : { conc: fx.conc, lasts: fx.lasts, until: fx.until ? (({ turn, ...u }) => u)(fx.until) : null }), parts, ...(zone ? { zone: zone.zone } : {}), ...(terrain ? { terrain: terrain.terrain } : {}), ...(lamps ? { lamps: lamps.lamps } : {}) });
  }
  return out;
}

// ---------- lasting zones (#842) ----------
// A zone is a thing on the ground that anyone looking at it sees: Moonbeam's beam, Spirit Guardians' spirits, a Flaming Sphere, the runes of
// a Magic Circle. A player is sent its shape (view-fields.js, ZONE_FIELDS, says field by field) and not how it works. Which zones, and where:
//  - only the cells of it that are sent of the map: a zone in a region not yet revealed is not sent until it is (the rule of an object there, and
//    of the cells an event names); under los and light only the cells the party sees now, so one that appears or goes out of sight tells nothing;
//  - one whose spell says it looks natural (`CAMOUFLAGED`: Spike Growth) only to the caster's side, the party; a Magic Circle (`ward`) only where its caster is one they know of;
//  - a zone of a caster the party does not know of without `source`, `conc`, `lasts` and `until`, and with an id of its own (`z1`, `z2`...) in
//    place of the effect's, which comes from the counter creatures share (DEBT T11);
//  - an Emanation as the cells it covers now, never `follows`, and not at all while the creature it surrounds is one they do not know of: its
//    cells would move as the creature does.
// The rules of which zones and which cells (the camouflaged spells, a Magic Circle, an Emanation, the cells sent on the zone's level) are vision.js `zoneSent`, which the engine's Detect Magic
// reads too (#1653, DEBT T322 (1)): the two never differ.

// The first kind of damage the zone's steps deal: the tint a client draws it in.
function zoneLook(steps) {
  const walk = (v) => {
    if (Array.isArray(v)) { for (const x of v) { const t = walk(x); if (t) return t; } return null; }
    if (v && typeof v === 'object') {
      if ('damage' in v && typeof v.type === 'string' && DAMAGE_TYPES.includes(v.type)) return v.type;
      for (const x of Object.values(v)) { const t = walk(x); if (t) return t; }
    }
    return null;
  };
  return walk(steps);
}

// The level a zone is on (#1306) is vision.js `zoneLevel`, re-exported for view-events.js.

// The shape of an area as players are sent it (view-fields.js, ZONE_AREA_FIELDS): how big it is (`size`, `height`, `width`) only when every cell of it is sent, else two areas that differ only in a part nobody has seen would be told apart by them.
const areaOf = (area, whole) => structuredClone(Object.fromEntries(ZONE_AREA_FIELDS.filter((f) => area[f] !== undefined && (whole || !['size', 'height', 'width'].includes(f))).map((f) => [f, area[f]])));
// Its point: the place where its cell is sent; else only a height, the lowest surface of a cell of it that is sent (the client draws from the cells), never the origin's own.
const originOf = (state, { origin, level, hexes }) => (origin ? (seenOn(state, level, origin) ? { q: origin.q, r: origin.r, z: origin.z ?? 0 } : { z: surfaces(state.map, parse(hexes[0]))[0]?.z ?? 0 }) : null);

// The record a player is sent of a zone, or null where none is. Its cells are cut to those sent of the map on the zone's own level (`seenOn`). A zone that spans levels (a tall cylinder or sphere across a floor) keeps only the cells seen on the level of its origin (or creature): conservative, it may send less than the party sees of it, never more (DEBT T162).
function zoneRecord(state, fx) {
  // A Magic Circle of a caster the party does not know of is not enforced against their creatures (engine/world.js, `circlesFor`: a refusal would tell them something stands
  // there), so it is not drawn either (vision.js `zoneSent`): runes that bar nobody would be a lie. The DM holds it by hand (the cast told them so).
  const sent = zoneSent(state, fx);
  if (!sent) return null;
  const z = fx.zone, { cells, level, hexes } = sent, whole = hexes.length === cells.length;
  const seen = { has: (k) => seenOn(state, level, parse(k)) };
  const rec = {};
  for (const k of Object.keys(ZONE_FIELDS)) {
    if (ZONE_FIELDS[k] === 'withheld' || k === 'follows') continue;
    // How big it is (`size`, `height`, `width`) only when every cell of it is sent: else two zones that differ only in a part nobody has seen would be told apart by them.
    if (k === 'area') rec.area = areaOf(z.area, whole);
    else if (k === 'hexes') rec.hexes = hexes;
    else if (k === 'origin') {
      const o = originOf(state, sent);
      if (o) rec.origin = o;
    }
    else if (k === 'body') { if (z.body) rec.body = z.body.filter((x) => seenOn(state, level, parse(x))); }
    // Wall of Fire's burning side (#1360): the band's cells kept in the area (`area.band`), cut as `hexes` are, on the zone's level. Only here, where the zone itself is sent (a wall
    // none of whose cells is sent has returned above, so no band of it is sent either), and not at all when none of its cells is sent. The side's word (`area.side`) is not sent.
    else if (k === 'band') { const band = Array.isArray(z.area.band) ? z.area.band.filter((x) => seen.has(x)) : []; if (band.length) rec.band = band; }
    // A drift (Cloudkill, Incendiary Cloud) only for a zone of the party's own creature, known to them: its player chooses the way (#1103). Of anyone else's it would say whose turn moves it.
    else if (k === 'drift' || k === 'due') { if (z[k] !== undefined && state.entities[fx.source]?.side === 'party' && classify(state, fx.source) !== 'hidden') rec[k] = structuredClone(z[k]); }
    else if (z[k] !== undefined) rec[k] = structuredClone(z[k]);
  }
  rec.look = zoneLook(z.steps) ?? 'neutral';
  return rec;
}

// Is this cell sent on this level (#1302)? vision.js `seenOn`, re-exported for view-events.js: under `rooms` a tile of a revealed region on that level, else a cell in view now on it; without a level,
// any level's cell in the column.

// The reasons an effect ends that the engine words with no creature in them (durations.js, engine/travel.js, resolve.js): the only ones sent in an ending that involves a creature the party does not know of (#1208).
const WHY_PLAIN = new Set(['its time ran out', 'the fight ended', 'a fight began', 'the party moved on', 'time passed', 'it was dispelled', 'it ended',
  'a creature broke free', 'nothing is left of it', 'a creature it held took damage', 'it was used', 'triggered', 'landed', 'the wave has spent itself', 'it took no hold',
  'the weapon is no longer held', 'the DM ended it']);

// The record a player is sent of an effect's ground and air (#1946), or null where none is: the cells that are sent of the map (vision.js `terrainSent`, the rule of a zone's), its shape and point as a zone's, what anyone looking would see of it, and nothing of how it works.
function terrainRecord(state, fx) {
  const sent = terrainSent(state, fx);
  if (!sent) return null;
  const t = fx.terrain, { cells, hexes } = sent, whole = hexes.length === cells.length, rec = {};
  for (const k of Object.keys(TERRAIN_FIELDS)) {
    if (TERRAIN_FIELDS[k] === 'withheld' || k === 'follows') continue;
    if (k === 'area') rec.area = areaOf(t.area, whole);
    else if (k === 'hexes') rec.hexes = hexes;
    else if (k === 'origin') { const o = originOf(state, sent); if (o) rec.origin = o; }
    else if (k === 'difficult') { if (t.difficult) rec.difficult = true; }
    else if (k === 'silence') { if (t.silence && state.entities[fx.source]?.side === 'party') rec.silence = true; }
    else if (t[k] !== undefined) rec[k] = structuredClone(t[k]);
  }
  return rec;
}

// The effects of a zone of a caster the party does not know of, that a player is sent in any way (its zone, or a part on one of theirs), by an id of their own
// (`z1`, `z2`, in the order of the state): the effect's own number comes from the counter creatures share (T11). Map(effect id -> alias). The alias goes wherever
// players are told of the effect: its entry in `effects`, a condition's `effect`, and the events `effectStart`, `effectEnd` and `zoneMoved`.
function zoneAliases(state) {
  const out = new Map();
  let n = 0;
  for (const fx of state.effects ?? []) {
    if (!(fx.zone || fx.terrain || fx.lamps) || classify(state, fx.source) !== 'hidden') continue;
    if (zoneRecord(state, fx) || terrainRecord(state, fx) || lampRecord(state, fx) || fx.parts.some((p) => classify(state, p.target) === 'open')) out.set(fx.id, `z${++n}`);
  }
  return out;
}

// The lights a spell hung (Dancing Lights, `fx.lamps`; engine/lamps.js) as players are sent them: { list: [{ n, q, r, z }], dim, form? }, `n` the light's number (counted among those sent, where no player can move them), or null where none is sent. A light is a glowing thing
// anyone looking sees: of a caster not of the party (or one they do not know of) only those whose place is one that is sent; the party's own all, as its player put them there.
function lampRecord(state, fx) {
  const L = fx.lamps;
  if (!L) return null;
  const ours = state.entities[fx.source]?.side === 'party' && classify(state, fx.source) !== 'hidden';
  const sent = L.list.flatMap((p, i) => (ours || seenOn(state, under(state.map, p)?.level.id, p) ? [{ n: i + 1, q: p.q, r: p.r, z: p.z }] : []));
  // A player who moves them (a held foe's) names them by the engine's numbers; else a gap in the numbers would tell of a light not sent.
  const e = state.entities[fx.source], list = ours || (e && ownerOf(state, e)) ? sent : sent.map((p, i) => ({ ...p, n: i + 1 }));
  return list.length ? { list, dim: L.dim, ...(L.form ? { form: true } : {}) } : null;
}
function viewLamps(state) {
  const out = new Map(), alias = zoneAliases(state);
  for (const fx of state.effects ?? []) {
    const lamps = lampRecord(state, fx);
    if (lamps) out.set(fx.id, { id: alias.get(fx.id) ?? fx.id, lamps });
  }
  return out;
}

// Every zone a player is sent: Map(effect id -> { id, zone }), `id` as `effects` names the effect.
function viewZones(state) {
  const out = new Map(), alias = zoneAliases(state);
  for (const fx of state.effects ?? []) {
    if (!fx.zone) continue;
    const zone = zoneRecord(state, fx);
    if (zone) out.set(fx.id, { id: alias.get(fx.id) ?? fx.id, zone });
  }
  return out;
}

// Every effect's ground and air a player is sent: Map(effect id -> { id, terrain }), `id` as `effects` names the effect.
function viewTerrains(state) {
  const out = new Map(), alias = zoneAliases(state);
  for (const fx of state.effects ?? []) {
    if (!fx.terrain) continue;
    const terrain = terrainRecord(state, fx);
    if (terrain) out.set(fx.id, { id: alias.get(fx.id) ?? fx.id, terrain });
  }
  return out;
}
