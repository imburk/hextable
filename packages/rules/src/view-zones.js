// Lasting effects and the zones among them as players are sent them (docs/specs: hidden-information.md). Part of view.js; it imports
// view-seen.js and view-map.js among the view modules.
import { boxOf, gridOf, col, parse, squareAround } from './grid.js';
import { conditionDef } from './modifiers.js';
import { barBy, glyphKnown } from './durations.js';
import { DAMAGE_TYPES } from './content/schema.js';
import { FT, footprint, sentUnder, surfaces } from './space.js';
import { sightRule } from './vision.js';
import { ZONE_AREA_FIELDS, ZONE_FIELDS } from './view-fields.js';
import { classify, hiddenIds, scrub } from './view-seen.js';
import { shownMap } from './view-map.js';

export { WHY_PLAIN, seenOn, viewEffects, viewZones, zoneAliases, zoneLevel };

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
  const out = [], hidden = hiddenIds(state), zones = viewZones(state), alias = zoneAliases(state);
  for (const fx of state.effects ?? []) {
    // A glyph's effect (Glyph of Warding) is told only when the party knows of one of its objects: otherwise it would say a glyph is there (docs/specs/rules-expansion.md, C3, decision 13b).
    if (fx.parts.some((p) => p.glyph) && !glyphKnown(state, fx)) continue;
    const src = classify(state, fx.source), zone = zones.get(fx.id);
    // An effect that is not theirs is sent only for its zone, if it has one they can see (below): as a zone and nothing else.
    if (src !== 'open' && !fx.parts.some((p) => classify(state, p.target) === 'open')) {
      if (zone) out.push({ id: zone.id, name: fx.name, spell: fx.spell, ...(src === 'hidden' ? { conc: false, lasts: null, until: null } : { source: fx.source, conc: fx.conc, lasts: fx.lasts, until: fx.until ? (({ turn, ...u }) => u)(fx.until) : null }), parts: [], zone: zone.zone });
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
    out.push({ id: alias.get(fx.id) ?? fx.id, name: fx.name, spell: fx.spell, ...(src === 'hidden' ? {} : { source: fx.source }), ...(alias.has(fx.id) ? { conc: false, lasts: null, until: null } : { conc: fx.conc, lasts: fx.lasts, until: fx.until ? (({ turn, ...u }) => u)(fx.until) : null }), parts, ...(zone ? { zone: zone.zone } : {}) });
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
// The spells that say their zone is camouflaged. Spike Growth is the only one in the SRD that says so ("camouflaged to look natural"); Zone of
// Truth says nothing of how it looks and is treated as the others.
const CAMOUFLAGED = new Set(['spike-growth']);

// The cells an Emanation round `c` covers now, as zones.js `holds` counts them: on hexes every cell within the size of the creature's place, on
// squares the table's `areaFill` round its footprint.
function emanationCells(state, c, size) {
  const G = gridOf(state.map), n = size / FT;
  return (G.kind === 'square' ? squareAround(boxOf(footprint(c, c.pos, G)), n, state.settings?.areaFill ?? 'round') : G.range(c.pos, n)).map(col);
}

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

// The level a zone is on (#1306): a fixed zone's origin has a height, the surface under it names the level it is on; a follower is where its creature is. Undefined where none can be read (no origin or
// height, or no tile players are sent under it): then its cells are judged by column, as `seenCols`.
// The surface is read on the tiles players are sent (#1441, DEBT T202; space.js `sentUnder`), as the engine reads the zone's floors (`areaCut`): a zone of the party's whose point is on a level they are not
// sent (a loft in a room not revealed) is drawn on the level under it that they are sent, as it is at a point in the air, and it holds a party creature there as it is drawn. A zone that is not the party's
// whose point stands on a tile not sent keeps that tile's level, as it keeps its floor. `fx` is the zone's effect; view-events.js names only the position (the record the state holds: the zone's origin, or
// the place of the creature it follows), and the effect is found by it (`zoneAt`).
function zoneLevel(state, pos, fx = zoneAt(state, pos)) {
  if (!pos || pos.z === undefined) return undefined;
  return sentUnder(state, pos, !!fx && state.entities[fx.source]?.side === 'party')?.level.id;
}
const zoneAt = (state, pos) => (pos ? (state.effects ?? []).find((x) => x.zone && (x.zone.origin === pos || (!!x.zone.follows && state.entities[x.zone.follows]?.pos === pos))) : undefined);

// The record a player is sent of a zone, or null where none is. Its cells are cut to those sent of the map on the zone's own level (`seenOn`). A zone that spans levels (a tall cylinder or sphere across a floor) keeps only the cells seen on the level of its origin (or creature): conservative, it may send less than the party sees of it, never more (DEBT T162).
function zoneRecord(state, fx) {
  const z = fx.zone;
  if (!z || !z.area) return null;
  if (CAMOUFLAGED.has(fx.spell) && state.entities[fx.source]?.side !== 'party') return null;
  // A Magic Circle of a caster the party does not know of is not enforced against their creatures (engine/world.js, `circlesFor`: a refusal would tell them something stands
  // there), so it is not drawn either: runes that bar nobody would be a lie. The DM holds it by hand (the cast told them so).
  if (z.ward && classify(state, fx.source) === 'hidden') return null;
  let cells, origin, level;
  if (z.follows) {
    const c = state.entities[z.follows];
    if (!c || c.dead || classify(state, z.follows) === 'hidden') return null;
    cells = emanationCells(state, c, z.area.size);
    origin = { q: c.pos.q, r: c.pos.r, z: c.pos.z ?? 0 };
    level = zoneLevel(state, origin, fx);
  } else { cells = z.hexes ?? []; origin = z.origin; level = zoneLevel(state, origin, fx); }
  const seen = { has: (k) => seenOn(state, level, parse(k)) };
  const hexes = cells.filter((k) => seen.has(k)), whole = hexes.length === cells.length;
  if (!hexes.length) return null;
  const rec = {};
  for (const k of Object.keys(ZONE_FIELDS)) {
    if (ZONE_FIELDS[k] === 'withheld' || k === 'follows') continue;
    // How big it is (`size`, `height`, `width`) only when every cell of it is sent: else two zones that differ only in a part nobody has seen would be told apart by them.
    if (k === 'area') rec.area = structuredClone(Object.fromEntries(ZONE_AREA_FIELDS.filter((f) => z.area[f] !== undefined && (whole || !['size', 'height', 'width'].includes(f))).map((f) => [f, z.area[f]])));
    else if (k === 'hexes') rec.hexes = hexes;
    else if (k === 'origin') {
      // The place where its cell is sent; else only a height, the lowest surface of a cell of it that is sent (the client draws from the cells), never the origin's own.
      if (origin) rec.origin = seenOn(state, level, origin) ? { q: origin.q, r: origin.r, z: origin.z ?? 0 } : { z: surfaces(state.map, parse(hexes[0]))[0]?.z ?? 0 };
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

// The cells that are sent of the map, which a zone's cells are cut to: under `rooms` the tiles of revealed regions, under los and light those in view now.
const seenCols = (state) => { const sm = shownMap(state); return sightRule(state) === 'rooms' ? sm.cols : sm.nowCols; };

// Is this cell sent on this level (#1302)? Under `rooms` a tile of a revealed region on that level, else a cell in view now on it. Without a level, as `seenCols`: any level's cell in the column.
const seenOn = (state, level, h) => {
  const sm = shownMap(state);
  if (level === undefined) return seenCols(state).has(col(h));
  return sightRule(state) === 'rooms' ? !!sm.doc.levels.find((l) => l.id === level)?.tiles[col(h)] : !!sm.nowAt.get(level)?.has(col(h));
};

// The reasons an effect ends that the engine words with no creature in them (durations.js, engine/travel.js, resolve.js): the only ones sent in an ending that involves a creature the party does not know of (#1208).
const WHY_PLAIN = new Set(['its time ran out', 'the fight ended', 'a fight began', 'the party moved on', 'time passed', 'it was dispelled', 'it ended',
  'a creature broke free', 'nothing is left of it', 'a creature it held took damage', 'it was used', 'triggered', 'landed', 'the wave has spent itself', 'it took no hold',
  'the weapon is no longer held', 'the DM ended it']);

// The effects of a zone of a caster the party does not know of, that a player is sent in any way (its zone, or a part on one of theirs), by an id of their own
// (`z1`, `z2`, in the order of the state): the effect's own number comes from the counter creatures share (T11). Map(effect id -> alias). The alias goes wherever
// players are told of the effect: its entry in `effects`, a condition's `effect`, and the events `effectStart`, `effectEnd` and `zoneMoved`.
function zoneAliases(state) {
  const out = new Map();
  let n = 0;
  for (const fx of state.effects ?? []) {
    if (!fx.zone || classify(state, fx.source) !== 'hidden') continue;
    if (zoneRecord(state, fx) || fx.parts.some((p) => classify(state, p.target) === 'open')) out.set(fx.id, `z${++n}`);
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
