// The engine's machinery for what actions do (engine.js): the attack roll, damage, falls, pushes
// and teleports, reactions that answer them, the kit lent to the effect runner (effects.js), and how
// a fight starts, passes from turn to turn and ends.
import { noteRuns } from '../todo.js';
import { gridOf, col, key, parse } from '../grid.js';
import { d20Faces, DiceError, roll } from '../rng.js';
import { CONTENT, SPELLS } from '../content/index.js';
import { DAMAGE_TYPES } from '../content/schema.js';
import { srcOf } from '../homebrew.js';
import { begin, byOf, chooseDamageType, CUBE_AIM_MAX, durationAt, run, scaleSteps, sharedRolls, stepKind, turnSteps, walk as walkSteps } from '../effects.js';
import { actBar, breakConcentration, concentrationCheck, confusedNow, concentrationLost, damaged, effectsOf, endActs, endEffect, endWards, holds, ON, ROUND, roundStarted, sourceDied, standBar, startEffect, turnEnded, turnKey, turnStarted, useUp } from '../durations.js';
import { apart, footprint, FT, ground, hasColumn, landing, overlapAt, paired, sentTile, sentUnder, shown, STEP_MAX, submerged, surfaces, under, unseenCreature, HEADROOM, WALL_HEIGHT } from '../space.js';
import { knownAs, objectKnown, seenName, sightRule, unknown, withPartyView } from '../vision.js';
import { silentAll } from '../terrain.js';
import { entered, flushZones, freeLeavers, snapshot, stepped, turnInZones } from '../zones.js';
import { canSee, COVER, coverOf, hiddenFrom } from '../sight.js';
import { distToSegment, objectDef, objectHexes, WALL_KINDS } from '../walls.js';
import { LIGHTS } from '../content/lights.js';
import { SIZES } from '../content/sizes.js';
import { canReact, instruction, reactionsOf } from '../reactions.js';
import { conditionName, incapacitated, judge, modifiers, speedOf, warded } from '../modifiers.js';
import { freeHitCasts, heroOfNobody, hitChoicesOf, hitInstruction, hitMoment, previewable, strikeAlone } from '../hitchoices.js';
import { ARENA_RADIUS, ask, asideHero, endRest, fillMove, castAbilOf, current, FOUND, ownerOf, fail, hostile, inFight, living, mod, mountOf, notAsked, Pause, riderOf, rollDice, rolledOf, rollFor, RuleError, RUN, setAside as absentFor, spellStats, steering, tagged, tellDM, together, up } from './shared.js';
import { bottomHolds, STRANDED, straddles, knownAt, plunge, circlesFor, cutWall, resize, sizeEnd, aloft, creatureType, carry, forcedStep, forcedStride, forcedSpaceNote, pushStopped, pullFeet, floorNote, underFloorNote, passedOver, catchUp, riderLanding, fightPlace, followMasters, initiativeSort, joinEncounter, joinLead, lookAround, lowFloorNote, nearestFloorNote, objectShown, sideOf, tieOf, nearestFree, knownTo, objectActor, objectName, objectStep, objectZ, sense, ownCount, reveal, rollInit, roomAt, showPlace, unfollow, unhide } from './world.js';
import { acOf, attackTypes, bestSave, boundEffect, condition, grip, cure, deathSave, heal, kill, modifier, eachTurn, endSpell, arm, ward, command, confuse, imbue, bestType, recharge, renew, rerollSave, rescue, resistFailure, rollMode, savingThrow, settle, freeReaction, slotsFor, spellOffer, tempHp, restedBySpell } from './rolls.js';
import { abilityDrop, closeNote, coverMoot, coverNote, d20, died, dropHeld, flankers, inspireReroll, dispel, knownCover, onceRolled, packNote, realMode, revive, shine, sneakNote, sneakOwedNote, stabilise } from './rolls.js';       // `stabilize`, `light` and `dispel` steps (KIT)
import { makeEntity, redrain, tryLand } from './sheets.js';
import { armed, baked, isWeapon, weaponKey } from '../imbue.js';
import { handsFull, heavyWeak, isUnarmed, spendLoad, steadiest } from '../weapons.js';
import { nextFight } from '../shopids.js';
import { stepTides } from '../tides.js';
import { trench } from '../map.js';
import { HOOKS, awayHow, checkEnd, commandsOn, confusedOn, endEncounter, findFor, moveToEnd, newRound, placesOf, presentAfter, seesFor, sensesFor, settleFound, settleOrder, takeCommand, takeUpOrders } from './encounter.js';
import { RIDE_DC, mountBudget, mountOwed, mountable, offEvent, rank, ridden, riderToCome, unride } from './riding.js';
import { afterHit, bondHolds, braceAgainst, dealtHit, duplicatesTake, lessenDamage, levitate, meldInto, settleWards, studied, wardFor, warded0, windMiss } from './defences.js';
import { objectsStep, objectsStruck, overgrowTiles } from './objectsteps.js';
import { damageRoll, endingsTakeSaveDc, hitParts, hitWays, leap, riderWays, spendExtras, struckKey, weaponRoll, weaponSaid } from './hitspells.js';
import { heldCondition, hold } from './grapples.js';
import { LEFT_IN_POCKET, corpseHandOver, invested, lapse, leaveGear, masterDc, outOfOrder, overRecord, raise, reform, settleSeen, summonHandOver, summonMade, summonSpot, vanishUnseen } from './companionsteps.js';
import { polymorph } from './polymorph.js';
export { beastWhy, formWhy, polymorph } from './polymorph.js';
export { CORPSE, oneOf, summonCount, summonMade, unpocket, unpocketForever } from './companionsteps.js';
export { endHold, settleHolds } from './grapples.js';
export { hitNamed, strikeWall } from './hitspells.js';
export { igniteTouched } from './objectsteps.js';
export { LEVITATE, levitateShift, levitateWhy, settleWards } from './defences.js';
export { MOUNT_ONCE_A_ROUND, RIDE_DC, dismountOrder, mountAct, mountBudget, mountHadTurn, mountTurnBudget } from './riding.js';
export { AWAY, HOOKS, awayHow, checkEnd, confusedFoe, confusedOnly, endEncounter, findFor, heldBack, moveToEnd, presentAfter, seesFor, sensesFor, settleOrder, strikeStart, strikesFirst, unfind } from './encounter.js';

// ---------- objects, falls, pushes and teleports (the effect steps that move things) ----------

// Run a list of effect steps that come from a thing on the map against some creatures.
export function objectEffects(s, o, steps, targets, ev) {
  if (!targets.length) return;
  begin(s, { steps, actor: null, targets: targets.map((t) => t.id), shared: targets.length > 1 ? sharedRolls(s, steps) : null,
    src: { name: objectName(o), object: o.id, dc: o.dc?.save ?? objectDef(o).dc?.save ?? 10, range: 1000, ...(objectDef(o).magic ? { magic: true } : {}) } });
  resolve(s, ev);
}
// Falling: 1d6 Bludgeoning for every 10 feet, 20d6 at most, and Prone on landing unless it took no damage.
// `feet` is a number, or "surface" (docs/specs/maps-and-objects.md: "the target drops a number of feet, or to the next
// surface"): it drops to the surface under it, as the gravity pass would put it, by the height between. Already standing
// on a surface it does not fall. A creature riding or ridden is the DM's: it would part the pair.
// `into`: the pit object that drops it (a placement's own depth, `fall` on the object, docs/specs/maps-and-objects.md
// "Amendment: deep pits"). When the pit is deeper than its own 10 feet and a floor lies within its depth in this column,
// the creature lands on the highest such floor and falls only the actual drop; with no object, or none such, nothing moves.
// The fall of a creature the party knows of is read on the floors players are sent (#1451, DEBT T211), as `overFor` reads a room: a level they are not sent (a loft in a room not revealed) neither stops it nor
// is the floor it lands on, so the distance of the `fell` event, the dice rolled and what the creature is sent after are the same whether that level is there or not. By the rules it lands on that level
// (the real map is the table's); the engine puts it on the floor players are sent instead, because a fall onto a level they are not sent tells of it (the creature, standing there, is sent no more, and the
// distance and the damage differ), and the DM alone is told (`fellOnSent`, `manual`, partial) and settles where it ends up. The note is pushed with no roll of its own, and the fall draws the dice it
// would draw with no such level. A creature the party does not know of falls on the real map: nothing of it is sent (but the dice of its fall are those of the floors players are sent: `rolledOnSent`, #1455).
// `sent`: the floors have been read already (a pit's own landing, a fall to the surface below).
function fellOnSent(s, t, real, at, ev, what) {
  ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} ${what} onto a level the party has not made out (a floor ${(real.z ?? 0) - (at.z ?? 0)} feet over the floor players are sent), where by the rules it lands. A fall there would tell the players of that level (the distance, the damage and the creature's absence), so the engine worked the fall out on the floor they are sent and put ${t.name} there. The DM settles where ${t.name} ends up and what the fall did (1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt).` });
}
// A creature the party does not know of comes to rest on the real map, and nothing of its fall is sent. But the dice are one stream (#1455, DEBT T215, the lead's ruling): a fall of 12 feet onto a loft in a
// room not revealed draws 1d6 where with no loft the same creature falls 20 feet and draws 2d6, and the next roll a player is sent then differs. So the fall of every creature is ROLLED on the floors
// players are sent: the distance from where it began (`from`) to the floor players are sent under it (`sentSf`), with everything that distance brings (the damage, Prone, Feather Fall), while the creature
// rests on the real surface (`real`), where its caller has put it or leaves it. The DM alone is told the real distance, in a note that draws no dice, and settles the damage and Prone: the mirror of
// `fellOnSent`. Only where the two distances draw different dice: a fall that rolls the same either way (18 feet over a loft 8 feet up: 1d6 both ways) is the real one, untouched, with no note.
// Returns the distance to roll. `rests`: it does not fall at all by the real map (it is level with that floor; `comeDown`).
const fallDice = (feet) => Math.min(20, Math.floor(feet / 10));
function rolledOnSent(s, t, from, real, sentSf, ev, rests = false) {
  const z = from.z ?? 0, fell = z - (real.z ?? 0);
  if (!sentSf || sentSf.z >= (real.z ?? 0)) return fell;
  const feet = z - sentSf.z, dice = fallDice(feet), by = fallDice(fell);
  if (dice === by) return fell;
  const over = (real.z ?? 0) - sentSf.z, rule = by ? `${by}d6 bludgeoning damage, and Prone if that hurt` : 'no damage, and it does not land Prone';
  ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${rests
    ? `${t.name} can no longer stay in the air, and it is on a level the party has not made out (a floor ${over} feet over the floor players are sent), where by the rules it comes to rest without a fall. It is still there.`
    : `${t.name} fell ${fell} feet onto a level the party has not made out (a floor ${over} feet over the floor players are sent), and is there.`} The party does not know of ${t.name}, but the dice are one stream: rolled by the real distance, its fall would draw other dice than with no such level, and the next roll a player is sent would tell of it. So the engine rolled the fall as far as the floor players are sent (${feet} feet: ${dice}d6, and Prone if that hurt) and dealt that to ${t.name}. By the rules ${rests ? 'there was no fall' : `the fall was ${fell} feet`} (${rests ? 'no damage, and it is not knocked Prone by it' : rule}): the DM settles the damage and Prone.` });
  return feet;
}
// A pit with no floor within its depth is a hole (docs/specs/maps-and-objects.md, "Build notes: a pit is a place"): the ground of its hex goes down by its depth, as a trench's does (map.js `trench`: the tile's own
// height, so everything that reads where a creature stands reads the pit: reach, cover, sight, areas, the way out), and the creature falls onto the bottom as any fall to the surface does. The object keeps `sunk`
// (the feet its ground went down) so that it is dug once: the next creature that falls in finds the hole made. A creature already at the bottom is not dropped again. What cannot be dug (water, a floor of another
// level within the depth) is the DM's: the creature takes the fall and stays where it is.
function intoPit(s, t, feet, ev, o) {
  const level = s.map.levels.find((l) => l.id === o.level), tile = level?.tiles[col(o.at)];
  if (!tile) return false;
  const top = level.z + (tile.h ?? 0);
  if (aloft(s, t)) { fall(s, t, 'surface', ev); return true; }                 // a flyer over the lid does not fall (the engine says so): the ground is not dug for it
  if (o.sunk) {
    if ((t.pos.z ?? 0) <= top) return true;                                           // already at the bottom: it is not dropped again
  } else {
    const dug = trench(s.map, { depths: { [col(o.at)]: feet }, lo: top - FT / 2, hi: top, sent: (id, k) => sentTile(s, id, parse(k)) });
    if (!dug.cut.length || dug.left.length) {
      ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} falls into a pit ${feet} feet deep, but the engine could not sink the ground there (${dug.left.some((x) => x.why === 'water') ? 'water, or ground the water has changed' : dug.left.some((x) => x.why === 'floor') ? 'a floor of another level lies within the depth under it' : 'it has no ground of its own at that height'}). It stays where it is, with the fall's damage. The DM puts ${t.name} at the bottom of the pit.` });
      return false;
    }
    s.map = dug.map;
    const own = s.map.objects.find((x) => x.id === o.id);
    own.sunk = feet;
  }
  // The bottom is a place with room for what is in it (docs/specs/maps-and-objects.md, "Build notes: room at the bottom of a pit"): a creature that falls onto it where another stands is put where the deep pit puts one, in the
  // nearest space of the bottom where it fits and nobody stands (`nearestFree`, as the fall below the deep pit does it), and is not set on the other. Only a creature its own side knows of stops it (as `arrival` reads it): one it
  // does not know of is shared with, and the DM alone is told. The 5-foot bottom of one pit has no other space but a neighbouring hole's: when none is free the DM is told, as for the deep pit, and the creature stays.
  const bed = s.map.levels.find((l) => l.id === o.level), bottom = { q: t.pos.q, r: t.pos.r, z: bed.z + (bed.tiles[col(o.at)].h ?? 0) };
  // A creature whose space covers more than one hex falls in only when its whole footprint has floor at the bottom (docs/specs/maps-and-objects.md, "Build notes: a Large creature and a pit"): the pit is the hex it was placed
  // on, dug and sprung as for anyone, and one too big for it stays where it is, and the DM is told. A wide pit laid as several hexes drops it when the last of them has been sprung; the DM is told once for each pit sprung that held it, and not at all for a step that dropped it in the end (`trip`, movement.js: `STRANDED` marks the notes).
  if (!bottomHolds(s, t, bottom)) {
    const note = { type: 'manual', actor: null, name: 'Falling', partial: true, text: `${objectName(o)} at ${col(o.at)} is sprung under ${t.name}, and its lid is open on a pit ${feet} feet deep, but the pit is one hex wide and ${t.name} (${t.size}) fills ${footprint(t, bottom, gridOf(s.map)).length} hexes, more than the bottom holds. The engine did not drop ${t.name}: it stays where it is, with no fall rolled. The SRD gives the pit no width and no rule for a creature that is too big for it, so the DM rules what the lid and the floor round it do under ${t.name}'s weight, and works out any fall: 1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt.` };
    STRANDED.set(note, { who: t.id, pit: o.id });                                      // `trip` (movement.js) keeps one of these for each pit sprung in a step, and none once the creature has fallen in during it
    ev.push(note);
    return true;
  }
  const at = nearestFree(s, t, bottom, (x) => x.id === t.id || !knownTo(s, t, x));
  if (!at) {
    // It cannot be left over the hole (the gravity pass that follows an action would bring it down onto the one already there): it is put on the nearest space of the rim, level with where it stood.
    const G = gridOf(s.map), rim = t.pos.z ?? 0, counts = (x) => x.id !== t.id && knownTo(s, t, x);
    let rest = null;
    for (let n = 1; n <= 2 && !rest; n++) for (const h of G.range(bottom, n).filter((x) => G.dist(x, bottom) === n)) {
      const p = landing(s.map, h, rim);
      if (p && Math.abs(p.z - rim) <= STEP_MAX && !roomAt(s, t, p) && !living(s).some((x) => counts(x) && overlapAt(x, x.pos, t, p, G))) { rest = p; break; }
    }
    if (rest) t.pos = rest;
    ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} falls into a pit ${feet} feet deep, but the bottom holds no room for it (another creature fills the space, and no other space at the bottom is free). The engine did not drop it: ${rest ? `it is on the nearest space at the rim` : 'it is where it was, over the hole'}, with no fall rolled. The DM places ${t.name} and works out the fall: 1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt.` });
    return true;
  }
  if (at.q !== bottom.q || at.r !== bottom.r) {
    t.pos = { q: at.q, r: at.r, z: t.pos.z ?? 0 };                                    // over the free space it comes down on: the fall below reads the ground there
    nearestFloorNote(s, t, at, ev, null, 'Falling');
  }
  const lurkers = living(s).filter((x) => x.id !== t.id && overlapAt(x, x.pos, t, at, gridOf(s.map)));
  if (lurkers.length) ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} fell to the bottom of a pit where ${lurkers.map((x) => x.name).join(' and ')} already ${lurkers.length === 1 ? 'is' : 'are'}, and the party does not know of ${lurkers.length === 1 ? 'it' : 'them'}, so the engine put ${t.name} in the same space as the party could not tell. The DM settles who ends up where.` });
  fall(s, t, 'surface', ev, null, null, false, o);
  return true;
}
// The `fell` event of a creature that fell through a map object (`via`: a pit, a trapdoor; #2010): the event names the object and the level it landed on when that is another level than the one it fell from, so that
// every screen that may know of it can say what happened (view-events.js sends the object only where the object is sent, and the level only where players are sent it). Any other fall carries neither.
function fellEvent(s, t, feet, from, via, more = {}) {
  const out = { type: 'fell', id: t.id, feet, ...more };
  if (!via) return out;
  const to = t.pos ? under(s.map, t.pos)?.level : null, top = from ? under(s.map, from)?.level : null;
  // `level` is the name that is said; `levelId` is what view-events.js reads to tell whether players are sent that level (it is not sent).
  return { ...out, object: via.id, name: objectName(via), ...(to && (!top || top.id !== to.id) ? { level: to.name, levelId: to.id } : {}) };
}
export function fall(s, t, feet, ev, into = null, from = null, sent = false, via = null) {
  // A pit's own depth is read in the pit's own column (not under a big creature's anchor, which may be another hex, or one an earlier pit of a wide pit has dug).
  if (into && feet === 10 && !t.dead && t.pos && (into.sunk || !surfaces(s.map, into.at).some((x) => x.z === objectZ(s, into) - 10)) && intoPit(s, t, feet, ev, into)) return;
  via ??= into;
  if (into && feet > 10 && Number.isInteger(feet)) {
    // A creature the party knows of is dropped to a floor of the pit's depth that players are sent; the real floor, if it is another, is the DM's to settle.
    const z = t.pos.z ?? 0, deep = surfaces(s.map, t.pos).filter((x) => x.z <= z - 10 && x.z >= z - feet), known = knownAt(s, t, t.pos);
    // A creature of the party with no floor players are sent within the depth lands on the real one, as before: where it lands it reveals the room (deep-pits twin of twin-worlds.test.js).
    const sentDeep = known ? deep.filter((x) => sentTile(s, x.level.id, t.pos)) : deep;
    const sf = (t.side === 'party' && !sentDeep.length ? deep : sentDeep).at(-1);
    if (known && !t.dead && sf && deep.at(-1) !== sf) ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} falls into a pit ${feet} feet deep, and a floor within that depth is a level the party has not made out (z ${deep.at(-1).z}). By the rules it lands there. The engine worked the fall out on the floors players are sent, so that they learn nothing of that level, and the DM settles where ${t.name} ends up.` });
    if (!sf && !t.dead) {
      ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} falls into a pit ${feet} feet deep, but there is no floor within that depth under the hex it stands on${known && deep.length ? ', on the floors players are sent (by the rules it lands on a level the party has not made out, z ' + deep.at(-1).z + ')' : ''} (a big creature's other hexes do not count). The DM places ${t.name} and works out the fall: 1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt.` });
      return;
    }
    if (sf && !t.dead) {
      if (t.riding || t.rider) {
        ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} falls into a pit deep enough to reach the floor below, but it is riding or being ridden, and the engine would part the pair. The DM moves ${t.name} down and works out the fall: 1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt.` });
        return;
      }
      const to = nearestFree(s, t, { q: t.pos.q, r: t.pos.r, z: sf.z });
      if (!to) {
        ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} falls into a pit deep enough to reach the floor below, but there is no room for it to land. The DM places ${t.name} and works out the fall: 1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt.` });
        return;
      }
      if (to.q !== t.pos.q || to.r !== t.pos.r) nearestFloorNote(s, t, to, ev, null, 'Falling');      // the landing space taken, `nearestFree` read the room over the nearest on what players are sent (DEBT W115, #1499)
      const drop = z - to.z, top = { ...t.pos };
      t.pos = { q: to.q, r: to.r, z: to.z };
      // One the party does not know of lands on the real floor, and its fall is rolled as far as the highest floor of the pit's depth that players are sent (`rolledOnSent`, #1455, DEBT T215).
      fall(s, t, known ? drop : rolledOnSent(s, t, top, to, deep.findLast((x) => sentTile(s, x.level.id, top)), ev), ev, null, top, true, via);
      return lookAround(s, ev, [t]);
    }
  }
  if (feet === 'surface') {
    const said = (text, manual) => ev.push(manual ? { type: 'manual', actor: null, name: 'Falling', partial: true, text } : { type: 'note', id: t.id, text });
    // A creature the party knows of stands, and falls, by the floors players are sent (#1451): where the real map differs the DM alone is told (`fellOnSent`).
    // One level with a floor players are not sent that has a floor they are sent under it (#1455, DEBT T214) is, as they are told, in the air there, when it can fly (space.js `unseenCreature`) or was told to
    // them as in the air when the action began and can no longer stay up (`inAirAsTold`, asked of the game as the action found it: knocked Prone by this very action it stands on that floor by the real map,
    // and as it is the party does not know of it). It is known, and the floor under it is the one players are sent (`through`), as for the gravity pass (`comeDown`).
    const on = ground(s.map, t.pos), level = on && t.side !== 'party' && !shown(s.map, on.level.id, t.pos) ? sentUnder(s, t.pos, true) : null, through = level && level.z < on.z ? level : null;
    const told = !!through && (knownAt(s, t, t.pos) || (!aloft(s, t) && inAirAsTold(FOUND, t)));
    const known = told || knownAt(s, t, t.pos), sentSf = told ? through : known ? sentUnder(s, t.pos) : null, realSf = on ?? under(s.map, t.pos);
    const standing = sentSf ? sentSf.z >= (t.pos.z ?? 0) : !!on;
    // A creature the party does not know of, level with such a floor, that was held up when the action began and no longer is: it rests there by the real map, and its fall is rolled on the floors players are sent (`rolledOnSent`, #1455, T215).
    if (through && !known && !t.dead && !aloft(s, t) && !t.riding && !t.rider && wasUp(FOUND, t)) {
      const top = { ...t.pos }, far = rolledOnSent(s, t, top, on, through, ev, true);
      if (far) { fall(s, t, far, ev, null, top, true); return lookAround(s, ev, [t]); }
    }
    if (known && realSf && sentSf && sentSf.z !== realSf.z && !t.dead) ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${t.name} is to fall to the surface below, and by the rules a level the party has not made out (a floor ${realSf.z - sentSf.z} feet over the floor players are sent) is where it comes to rest. The engine worked it out on the floors players are sent, so that they learn nothing of that level, and the DM settles where ${t.name} ends up.` });
    if (standing) return said(`${t.name} is standing on a surface, so it does not fall`);
    if (aloft(s, t) && !t.dead) return said(`${t.name} is flying or hovering by its own Speed, so by the SRD's Flying rule it does not fall: a flying creature falls only if it has the Incapacitated or Prone condition or its Fly Speed is reduced to 0, unless it can hover. The engine leaves ${t.name} where it is; if the effect should bring it down, the DM moves it down and works out the fall (1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt).`, true);
    if (t.riding || t.rider) return said(`${t.name} is to fall to the surface below, but it is riding or being ridden, and the engine would part the pair. The DM moves ${t.name} down and works out the fall: 1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt.`, true);
    const sf = known && sentSf ? sentSf : under(s.map, t.pos);
    if (!sf) return said(`${t.name} is to fall to the surface below, but the engine finds no surface under it. The DM places ${t.name} and works out the fall.`, true);
    feet = (t.pos.z ?? 0) - sf.z;
    const top = { ...t.pos };
    t.pos = { q: t.pos.q, r: t.pos.r, z: sf.z };
    if (t.dead) { ev.push(fellEvent(s, t, feet, top, via)); return lookAround(s, ev, [t]); }          // a body comes down with no damage, as the gravity pass puts it
    if (!known) feet = rolledOnSent(s, t, top, sf, sentUnder(s, top), ev);                             // one the party does not know of rests on the real floor, and its fall is rolled on the floors players are sent (#1455, T215)
    fall(s, t, feet, ev, null, top, true, via);
    return lookAround(s, ev, [t]);
  }
  // The gravity pass and a fall's callers have put the creature on the real floor below it. One the party knows of (as it was where it began to fall) lands on the floor players are sent under that place, if that is lower.
  if (!sent && from && Number.isInteger(feet) && t.pos && !t.dead && knownAt(s, t, from)) {
    const sf = sentUnder(s, from), real = t.pos;
    if (sf && sf.z < (real.z ?? 0)) {
      feet = (from.z ?? 0) - sf.z;
      t.pos = { q: real.q, r: real.r, z: sf.z };
      fellOnSent(s, t, real, sf, ev, `fell ${(from.z ?? 0) - (real.z ?? 0)} feet`);
    }
  }
  const dice = Math.min(20, Math.floor(feet / 10));
  // Where it has come to rest (every fall ends here: the pit's and the fall to the surface call back with `sent`): one the party sees that rests on a floor players are not sent is told to the DM alone (#1510, DEBT T264).
  const landed = () => { plunge(s, t, ev); floorNote(s, ev, t, 'fell'); };
  if (dice && !t.dead && featherFall(s, t, feet, ev, from, via)) return landed();
  ev.push(fellEvent(s, t, feet, from, via));
  if (!dice) return landed();
  const mark = ev.length;
  const r = roll(s, `${dice}d6`);
  damage(s, t, [{ amount: r.total, type: 'bludgeoning', dice: r.dice, bonus: r.bonus }], null, ev);
  if (ev.slice(mark).some((x) => x.type === 'damage' && x.amount > 0)) condition(s, t, 'prone', ev);
  landed();
}
// Feather Fall (docs/specs/rules-expansion.md, "Build notes: wave 4 part 5"; trigger `fall`): a creature that falls far enough to be hurt (10 feet
// or more) sets off the Reaction of a caster who is it or an ally (not hostile to it), with the spell's standing instruction not `never`, a
// slot, a Reaction, the faller within the spell's range and seen (`seesFor`: the party's casters never see a creature the party does not know
// of). The fall is instant in the engine, so the creature lands at once, with no damage and not Prone (a fall of more than 60 feet would take
// rounds at 60 feet per round; the spell's note tells the DM). The spell ends for it on landing. One cast covers up to five creatures that fall in
// the same action (a pit under a group): the caster's `cast` event of this action lists them. Returns true when the fall was slowed.
function featherFall(s, t, feet, ev, from, via = null) {
  // The spell's own `manual` step says the same on every cast (what the engine did, and that a long fall is the DM's to play out), so a card made of it asks the DM for nothing (#2027).
  // The engine has landed the creature, so a fall of 60 feet or less leaves the DM nothing and makes no card. A longer one leaves the drift, said to the DM alone (`partial`: the
  // faller may be one the party does not know of) in one line that starts with what the DM does, once for each faller. It names no condition and no number to roll.
  const land = (by) => {
    ev.push(fellEvent(s, t, feet, from, via, { slowed: true }));
    if (Number.isFinite(feet) && feet > 60) {
      const rounds = Math.ceil(feet / 60);
      ev.push({ type: 'manual', actor: by, name: 'Feather Fall', partial: true, text: `Play out ${t.name}'s drift if it matters: Feather Fall slows a fall to 60 feet per round, and this one of ${feet} feet is more than 60 feet, so it comes down over ${rounds} rounds. You say what it can do on the way. The engine has already landed it on its feet with no fall damage, so nothing is rolled or applied.` });
    }
    return true;
  };
  // Range and sight are worked out from where it began to fall (`from`: the creature has already been put on the floor below).
  const near = (r, sp) => {
    const at = t.pos;
    if (from) t.pos = from;
    try { return apart(s, r, t) * FT <= (typeof sp.range === 'number' ? sp.range : 0) && (r.id === t.id || seesFor(s, r, t)); } finally { t.pos = at; }
  };
  // Whether `r` sees the faller, as it began to fall (the creature stands on the floor below by now: `near` reads the same place).
  const seen = (r) => { const at = t.pos; if (from) t.pos = from; try { return seesFor(s, r, t); } finally { t.pos = at; } };
  // A caster reacts for another creature only when the party knows of both or of neither. A known caster saving an unknown faller would
  // tell the players of the faller (its reaction and cast); an unknown caster saving a known faller would tell them of the caster (the fall
  // seen to do no harm, where a bare cell would hurt). A creature saving itself tells nothing more than its own fall.
  const known = (x) => !(x.hidden || unknown(s, x));
  const tells = (r) => r.id !== t.id && known(t) !== known(r);
  for (const r of Object.values(s.entities)) {
    if (r.object || r.dead || (r.id !== t.id && hostile(r, t)) || tells(r)) continue;
    const covered = ev.findLast((x) => x.type === 'cast' && x.actor === r.id && x.spell === 'feather-fall' && x.reaction === true);
    if (covered && covered.targets.length < 5 && near(r, SPELLS['feather-fall'])) { covered.targets.push(t.id); return land(r.id); }
  }
  for (const r of Object.values(s.entities)) {
    if (!canReact(r) || r.object || (r.id !== t.id && hostile(r, t)) || tells(r)) continue;
    const rx = reactionsOf(r).find((x) => x.kind === 'spell' && x.on === 'fall');
    if (!rx) continue;
    const w = instruction(r, rx);
    if (w === 'never') continue;
    const sp = SPELLS[rx.id], slots = slotsFor(s, r, sp);
    if (!slots.length || !near(r, sp)) continue;
    let slot = slots[0];
    if (w === 'ask') {
      // How far (#1910): the asked is told the feet where it is the faller or sees it fall (`by`), and only where the floor it comes down on is one players are sent (the feet are then a distance between two floors they know:
      // the number the `fell` event gives every viewer a moment later, whatever is answered). A creature of the party that falls to a floor not yet made out (a room not revealed) is asked without, so that the question does not tell the depth
      // before the choice; nor is a caster that does not see the faller told, for the same reason as `by` is left out. The creature is already on the floor below (`from`: where it began).
      const sees = r.id !== t.id && seen(r), floor = ground(s.map, t.pos), told = (r.id === t.id || sees) && floor && sentTile(s, floor.level.id, t.pos);
      const a = ask(s, r, { trigger: 'fall', ...(sees ? { by: t.id } : {}), ...(told && Number.isInteger(feet) && feet > 0 ? { feet } : {}) }, [spellOffer(rx, slots)]);
      if (a === null) { tellDM(r, rx, `${t.name} falls ${feet} feet.`, ev); continue; }
      if (a.take !== rx.id) continue;
      slot = a.slot ?? slot;
    }
    const mark = ev.length;
    const src = castReaction(s, r, sp, slot, 'fall', r.id === t.id ? null : t.id, ev, [t.id]);
    // The spell's standing `manual` step is taken out of this cast's events: `land` says what is left for the DM, if anything.
    const said = new Set((sp.def?.effects ?? sp.effects ?? []).filter((x) => typeof x?.manual === 'string').map((x) => x.manual));
    for (let i = ev.length - 1; i >= mark; i--) if (ev[i].type === 'manual' && ev[i].actor === r.id && said.has(ev[i].text)) ev.splice(i, 1);
    const fx = src.fx && effectsOf(s).find((x) => x.id === src.fx);
    if (fx) endEffect(s, ev, fx, 'landed');
    return land(r.id);
  }
  return false;
}
// Forced movement: shove a creature so many feet straight away from a point, or toward it. It
// stops at a wall, a drop, or anything in the way (and then says what, #2210; water is not in the way). It provokes nothing and sets nothing off.
// On squares each step costs what the table's diagonal rule says (`diagonals`; no last square on
// what is left, as there is for a creature's own move), and every part of a big creature must
// cross no wall and pass no corner, as when it walks.
// A ridden pair (stage C6b): a push or pull of the mount is an effect moving it against its will, so its rider makes the
// DC 10 Dexterity save before the first step (SRD 5.2.1 "Falling Off", 2126-2131): on a success it is carried along, on a
// failure it falls off Prone beside where the mount stood and the mount goes on alone. The push is not changed by the
// fall: it is worked out with the rider out of the way, and the rider then lands within 5 ft of where the mount stood,
// in a space the mount did not go to (fix round 1 of #363, M2). A push of the rider itself the
// SRD gives no rule for (it is not the mount that is moved): the engine does not move it, and the DM is told.
// It returns what became of it, for a caller that has to say: 'mount' (a riding creature: the DM is told, nothing moves), 'aloft' (the
// creature stands on nothing, so no step is found), 'blocked' (a wall, a drop, a creature, or a boundary stops the first step),
// 'wind' (only a Wind Wall stops the first step: the creature is one the wall keeps out, and the event says so), 'moved'. The step it takes is `forcedStep` (world.js), which the drag of a held creature asks too, before its grappler moves.
function push(s, t, feet, dir, from, ev, blind) {
  if (mountOf(s, t)) {
    ev.push({ type: 'manual', actor: null, name: 'Mounted combat', partial: true,
      text: `${t.name} would be ${dir === 'toward' ? 'pulled' : 'pushed'} ${feet} ft while riding ${mountOf(s, t).name}. The SRD has no rule for a rider moved off its mount this way, so the engine leaves ${t.name} riding: the DM moves ${t.name} (dismount, then place) if it should go.` });
    return 'mount';
  }
  const G = gridOf(s.map), path = [], sign = dir === 'toward' ? -1 : 1;
  const r0 = riderOf(s, t), was = { ...t.pos };
  // What decides which creatures stand in its way is the creature that is moved, not who moves it (#1461, DEBT T223): one the party knows of (its own included) is moved as if the creatures the party does not know
  // of were not there, and the DM alone is told where it ends in the space of one; one the party does not know of is moved on the real state. Asked once, for the whole move.
  // The one exception is the pull of the party's own drag (#474): `dragCheck` asked the step on what the party knows, and it is taken on the real state (`movement.js` `pullAlong` hands `blind`: null for it; any other caller leaves it to `passedOver`). Asked once, for the whole move.
  // What `passedOver` is asked is the whole move (#1478, DEBT T227 (2)): a creature the party does not know of at the start that the move would bring into its view (pulled out of the dark into the light) is
  // moved as one it knows of, all the way, so that where it comes into view says nothing of a creature the party does not know of; one the party knows of at the start is moved so all the way too, into the
  // dark or a room not revealed.
  if (blind === undefined) blind = passedOver(s, t, { feet, from, sign });
  let rider = r0, asked = false, fallen = null;
  const square = G.kind === 'square';
  let left = feet, odd = false, why = 'blocked', wind = null, stop = null;
  for (let i = 0; square ? left > 0 : i < Math.floor(feet / FT); i++) {
    const best = forcedStep(s, t, from, sign, left, odd, blind);
    if (!best.h) { if (best.why === 'aloft') why = 'aloft'; else if (best.why === 'wind') { why = 'wind'; wind = best; } stop = best.stop; break; }
    // The save is made once a step is found (the effect is about to move it).
    if (rider && !asked) {
      asked = true;
      // A mount the party knows of that carries a rider it does not know of (#1487, DEBT T254): with no rider there nothing would be rolled, so the save to stay on is not rolled either, and the rider is carried along.
      // The DM alone is told that by the rules it saves or falls off (`hiddenRider`, `pushNote`). The other way about (a rider the party sees on a mount it does not know of) is left as it was: DEBT T255 (2).
      if (hiddenRider(s, rider, t)) pushNote(rider, t, feet, dir, ev);
      else if (!staysOn(s, rider, ev)) { fallen = rider; rider = null; }
    }
    if (square) { const d = G.beside(t.pos, best.h).length > 0; left -= forcedStride(s, t.pos, best.h, odd); if (d) odd = !odd; }
    const zonesBefore = snapshot(s);
    t.pos = best.h; path.push(best.h);
    if (rider) carry(s, t);
    entered(s, ev, KIT, zonesBefore);                                    // pushed into a zone: it goes off once this effect is done
    stepped(s, ev, KIT, t);                                              // and each 5 feet it is moved through ground that hurts (Spike Growth)
  }
  // Wind Wall (#1364): the push stopped in the last space before the wall, as at a solid wall. It is said in plain words that name the wall and the creature it held, never anyone who cast it (a creature the party cannot see is told nothing:
  // `view.js` leaves out every event that names one).
  const stopped = () => wind && ev.push({ type: 'note', id: t.id, text: `${wind.wall.name} stops ${t.name}: a ${wind.gas ? 'creature in gaseous form' : 'Small or smaller flyer'} cannot be ${dir === 'toward' ? 'pulled' : 'pushed'} through it.` });
  const short = () => stop && !t.dead && ev.push(pushStopped(t, dir, square ? feet - left : path.length * FT, feet, stop));      // #2210
  // #2231: a creature that was moved is named in the log, with how far. A push cut short says it in `short`'s line. A grappler's drag (one step, toward the creature that holds it: movement.js `pullAlong`) is part of the grappler's walk and has no line.
  const drag = dir === 'toward' && feet <= pullFeet(s) && (t.cond?.grappled?.holds ?? []).some((h) => s.entities[h.by]?.pos === from);
  const told = () => drag || (stop && !t.dead) || ev.push({ type: 'note', id: t.id, text: `${t.name} is ${dir === 'toward' ? 'pulled' : 'pushed'} ${Math.round(square ? feet - left : path.length * FT)} ft.` });
  if (!path.length) { stopped(); short(); return why; }
  ev.push({ type: 'moved', id: t.id, path, forced: true });
  if (rider) ev.push({ type: 'moved', id: rider.id, path: path.map((h) => ({ ...h })), forced: true });
  told();
  stopped();
  short();
  lookAround(s, ev, rider ? [t, rider] : [t]);
  if (blind) forcedSpaceNote(s, ev, t, dir, blind);
  floorNote(s, ev, t, dir === 'toward' ? 'was pulled' : 'was pushed');      // where it was left standing on a floor players are not sent (#1510, DEBT T264): the DM alone is told
  if (fallen && !putOff(s, fallen, t, dir === 'toward' ? 'pulled' : 'pushed', ev, true, was)) {
    carry(s, t);                                                         // nowhere to land: it stays on, carried along
    ev.push({ type: 'moved', id: fallen.id, path: path.map((h) => ({ ...h })), forced: true });
  }
  return 'moved';
}
// The `move` step with `reaction: true` (Dissonant Whispers: "must immediately use its Reaction, if available, to move as far away from you as it can, using the safest route"; docs/specs/rules-expansion.md,
// "Build notes: #1149"): in a fight, a creature that is up and can react spends its Reaction and the engine walks it away from the caster by its Speed, out of turn (`HOOKS.walk`, `react`). What it cannot do is told to the DM
// alone (a `manual`) and, for a party creature, to its player (a `note` that names neither the caster nor where it went).
function runFrom(s, t, step, f, ev, by) {
  const name = f.src.name, tell = (text, plain) => { ev.push({ type: 'manual', actor: by?.id ?? null, name, partial: true, text }); if (t.side === 'party') ev.push({ type: 'note', id: t.id, text: plain ?? text }); };
  if (t.object || !up(t)) return;                                      // dropped or killed by the damage before it could run
  if (!s.encounter || !inFight(s, t.id)) return tell(`${t.name} must use its Reaction to run as far from the caster as it can. There is no fight, so the engine counts no Reactions and does not walk it: the DM moves it, up to its Speed (it takes the run in 6 seconds).`);
  if (!canReact(t)) return tell(`${t.name} has no Reaction available, so it does not run from the caster.`, `${t.name} has no Reaction available, so it does not run.`);
  t.reactionUsed = true;
  ev.push({ type: 'reaction', id: t.id, reaction: f.src.spell ?? 'forced-move', name, trigger: 'spell' });
  const w = by && !by.dead && by.pos ? HOOKS.walk?.(s, t, { mode: 'away', from: by, react: true }, ev) : null;
  if (!w) return tell(`${t.name} must run as far from the caster as it can, using its Reaction (now spent). The engine could not walk it (it is ridden or riding, held aloft, has no Speed, or the caster is gone): the DM moves it, up to its Speed, by the safest route.`, `${t.name} runs from the caster; the DM moves it.`);
  const far = `${w.steps} step${w.steps === 1 ? '' : 's'} (${w.feet} ft)`;
  tell(w.steps ? `${t.name} used its Reaction to run ${far} away from the caster, as far as it could go${w.alive ? '' : ` and did not live to finish`}. The engine takes the farthest place it can reach by the cheapest way and does not weigh Opportunity Attacks, zones or ranged foes against distance.`
    : `${t.name} used its Reaction to run from the caster but could get no farther from it, so it did not move.`, w.steps ? `${t.name} runs from the caster.` : `${t.name} could get no farther from the caster.`);
}
// The effect step: `t` goes to `to` (from teleportSpot). Returns false if it could not go, which
// runs the step's `blocked` steps instead when it has them.
function teleport(s, t, step, to0, ev, own = true) {
  // `to0.drop` (a player's teleport into the air, casting.js `teleportSpot`, DEBT W103 (5), #1432): the height of the surface players are sent under the place named. The creature falls to it at once, as
  // `gravity` would drop it on what players are sent, so that a floor they are not sent at or under the height named neither holds it up nor stops its fall: it lands where it lands with no such floor.
  const drop = to0?.drop, to = drop === undefined ? to0 : { q: to0.q, r: to0.r, z: to0.z };
  // One of a riding pair teleports alone, so the ride ends (stage C6b; teleportApart).
  if (mountOf(s, t) || riderOf(s, t)) {
    const body = mountOf(s, t) ? { ...t, riding: undefined } : t, G = gridOf(s.map);
    if (step.blocked && living(s).some((o) => o.id !== t.id && !paired(o, t) && overlapAt(o, o.pos, body, to, G))) return false;
  }
  const parted = teleportApart(s, t, ev);
  if (parted) { const went = teleport(s, t, step, to0, ev, own); parted(); return went; }
  const G = gridOf(s.map), taken = (pos) => living(s).some((o) => o.id !== t.id && overlapAt(o, o.pos, t, pos, G));
  let at = to;
  if (taken(at)) {
    if (step.blocked) return false;                                     // Dimension Door's own rule (its `blocked` steps)
    // A creature the teleporter's side does not know of stands there (the casting already refused a space it knows is taken).
    // Moving the teleporter anywhere else, or not at all, would tell the players something is there, so it arrives as
    // intended and shares the space for now; the DM settles it (the SRD wants an unoccupied space). The note is the DM's alone.
    const there = living(s).filter((o) => o.id !== t.id && overlapAt(o, o.pos, t, at, G));
    // A creature moved by another's effect (`step.by`, Telekinesis): what the mover's side knows counts too, for a party caster's foe is moved where the
    // players can see it land (#911 review: a monster moved onto a hidden one went to the next space, which told the players something stood there).
    const by = step.by ? s.entities[step.by] : null;
    const unknownToIt = (o) => hiddenFrom(o, t) || (by && hiddenFrom(o, by)) || ((t.side === 'party' || by?.side === 'party') && (o.hidden || unknown(s, o)));
    if (there.every(unknownToIt)) {
      ev.push({ type: 'manual', actor: t.id, name: step.name ?? (step.familiarity !== undefined ? 'Teleport' : 'Teleportation'), partial: true,
        text: `${t.name} ${step.said ?? 'teleported into'} the space where ${there.map((o) => o.name).join(' and ')} stands, which its side did not know of. The engine put ${t.name} there so the players learn nothing; the DM decides where each of them ends up (the spell wants an unoccupied space).` });
    } else {
      // A creature it knew of (not refused at the cast, as when the space filled since): the nearest unoccupied space, the first found on each ring.
      at = null;
      for (let n = 1; n <= 6 && !at; n++) for (const h of G.range(to, n).filter((x) => G.dist(x, to) === n)) {
        const p = landing(s.map, h, to.z);
        if (p && Math.abs(p.z - to.z) <= STEP_MAX && !roomAt(s, t, p) && !taken(p)) { at = p; break; }
      }
      if (!at) { ev.push({ type: 'manual', actor: t.id, name: 'Teleport', text: `${t.name} cannot arrive where it meant to, and the engine found no unoccupied space near it. The DM places it.` }); return true; }
    }
  }
  // Magic Circle: "If the creature tries to use teleportation ... to [enter], it must first succeed on a Charisma saving throw" (reversed, to leave). On a failure the teleportation does not happen: the spell, its slot
  // and the action are spent as cast (the engine has no other failed-teleport rule, so the cost stands), and nothing else of the step runs (not its `blocked` steps, which are for a collision). Only a circle the party
  // can know of is judged for a creature of the party (`circlesFor`).
  // Only when the creature itself tries to teleport (its own spell or feature, `own`), not when another creature's effect moves it.
  for (const fx of own ? circlesFor(s, t) : []) {
    if (!warded(s, fx, t, t.pos, at)) continue;
    // Hallow's ward (`bar`) gives the teleporting creature no save: it cannot enter, so the teleportation does not happen (the cost stands, as below).
    if (fx.zone.ward.bar) { ev.push({ type: 'note', id: t.id, text: `${fx.name} stops ${t.name}'s teleportation: it stays where it is` }); return true; }
    const dc = fx.zone.src?.dc;
    if (dc === undefined) { ev.push({ type: 'manual', actor: t.id, name: fx.name, partial: true, text: `${fx.name} calls for a Charisma save from ${t.name} to teleport ${fx.zone.ward.reverse ? 'out of' : 'into'} the circle, and no DC is known. The DM applies it.` }); continue; }
    const { used, ...sv } = savingThrow(s, t, 'cha', dc, null, null, null, null, ev, null, true);      // a spell's circle
    const saved = { type: 'save', id: t.id, abil: 'cha', dc, ...sv, ...(s.entities[fx.source] ? { by: fx.source } : {}) };
    ev.push(saved);
    useUp(s, ev, used ?? []);
    resistFailure(s, t, sv, { matters: true }, ev, saved);                // Legendary Resistance (rolls.js): the teleportation would be stopped
    if (!sv.success) { ev.push({ type: 'note', id: t.id, text: `${fx.name} stops ${t.name}'s teleportation: it stays where it is` }); return true; }
  }
  const zonesBefore = snapshot(s);
  if (step.afresh === true && zonesBefore?.[t.id]) zonesBefore[t.id] = new Set();      // one that comes back from a place with no zones (the demiplane, `melded` was already taken off it) was in none: each zone it arrives in goes off on it
  t.pos = { ...at };
  if (at !== to) lowFloorNote(s, t, at, ev, 'Teleport');               // the nearest space for a party creature is judged on what players are sent (world.js `overFor`, DEBT W111)
  if (t.follow && !inFight(s, t.id)) unfollow(s, t, ev, 'teleported away');
  ev.push({ type: 'moved', id: t.id, path: [{ ...at }], teleport: true, ...(step.forced ? { forced: true } : {}) });
  entered(s, ev, KIT, zonesBefore);                                     // a zone it lands in works on it once this effect is done
  // A thing on the floor that goes off when stepped on (a pressure plate): the engine does not run
  // it from inside a spell, so the DM is told.
  for (const o of s.map.objects) {
    const def = objectDef(o);
    if (def.triggers?.some((x) => x.on === 'enter' && x.from.includes(o.state)) && Math.abs(objectZ(s, o) - at.z) <= STEP_MAX && footprint(t, at, G).some((f) => G.dist(f, o.at) === 0))
      ev.push({ type: 'manual', actor: t.id, name: objectName(o), partial: true, text: `${t.name} teleported onto ${objectName(o)}. Whether it goes off is the DM's call.` });
  }
  lookAround(s, ev, [t]);
  if (s.encounter?.arena[col(at)] && !inFight(s, t.id) && !t.dead && !step.noJoin) joinEncounter(s, t, ev);
  // The fall `gravity` gives one left in the air, taken here on what players are sent (`drop`): the same calls, so the same events, whatever they are not sent there. Only where the creature arrived as named.
  if (drop !== undefined && key(at) === key(to) && t.pos && key(t.pos) === key(to) && !t.dead && !aloft(s, t) && drop < to.z) {
    const from = { ...t.pos };
    t.pos = { q: to.q, r: to.r, z: drop };
    fall(s, t, from.z - drop, ev, null, from);
    lookAround(s, ev, [t]);
  }
  floorNote(s, ev, t, (step.said ?? 'teleported into').replace(/ into$/, ''));      // where it arrived standing on a floor players are not sent (#1510, DEBT T264): the DM alone is told, in the caller's words (`said`: "was carried into")
  return true;
}

// A teleport that carries willing creatures (`bring`; docs/specs/rules-expansion.md, "Build notes: #1083"). `group` is [{ c, at }]: each traveller and the space the cast gave it (world.js `carryPlan`).
// Would any of them arrive in a space a creature that is not travelling stands in, which the caster's side knows of? A companion's space is the engine's pick (world.js `carryPlan`), not the caster's, and it avoids every
// creature the side knows of; so only one the side does not know of can be there, and it is not counted: the SRD collision would tell the players it stands there (#1085). The companion lands sharing the space and the DM alone
// is told (`teleport`, a step without `blocked`). The caster's own space is the caster's choice, and keeps the collision (`teleport`, `blocked`).
export function bringClash(s, t, group) {
  const G = gridOf(s.map), going = new Set([t.id, ...group.map((x) => x.c.id)]);
  const knows = (o) => !hiddenFrom(o, t) && !(t.side === 'party' && (o.hidden || unknown(s, o)));
  return group.some(({ c, at }) => living(s).some((o) => !going.has(o.id) && knows(o) && overlapAt(o, o.pos, c, at, G)));
}
// The travellers arrive, each as one teleported by another's effect (`own` false: a Magic Circle bars a creature that teleports itself, not one carried). Each one's arrival is the same as a caster's.
export function bringAlong(s, t, step, group, ev) {
  for (const { c, at } of group) teleport(s, c, { teleport: step.teleport, name: step.name ?? 'Teleport', said: 'was carried into' }, at, ev, false);
}

// ---------- Meld into Stone (docs/specs/rules-expansion.md, "Build notes: wave 4 part 10") ----------

// The `banish` step (Banishment; docs/specs/rules-expansion.md, "Build notes: #1078"): the target is sent to a harmless demiplane for as long as the spell's effect lasts. It is kept
// as meld keeps a creature: in `state.entities`, with the `melded` mark ({ fx, banish: true, at }: the effect that holds it, and the space it left), so every place that asks "who is
// there" through `living` already leaves it out (it fills no space, is not seen, targeted, caught in an area or found, and sees nothing: a creature of the party gives the party no sight).
// What it may do is refused in `control` (shared.js): only ending its turn. The effect's part (`banish: { home }`) brings it back when the effect ends, by whatever means (`ON.banishEnd`
// below), or sends it away for good (`melded.gone`, settled after the action by `settleBonds`). The note told as `banish` names the creature as `who`, not `id`: the record marks every event that names a creature the party cannot know of (engine.js, `record`),
// and this one is already melded when it is made; it carries whether the party knew of it just before (`seen`) and whether it is theirs (`party`), since view.js can no longer tell from the state. False when there is no effect to hang it on.
function banishFrom(s, t, step, f, ev) {
  if (step.forever === true) return sendHome(s, t, step, f, ev);
  const fx = f.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!fx || t.melded || t.dead) return false;
  const away = setAside(s, t, { fx: fx.id, banish: true }, 'is sent to a harmless demiplane', ev);
  fx.parts.push({ target: t.id, banish: { home: Array.isArray(step.home) ? [...step.home] : [] } });
  away();
  freeLeavers(s, ev);                                                    // a creature in no space is in no zone: what a zone held it with only while it was in it ends now (Web's Restrained, `whileIn`)
  return true;
}
// What both sends do to the creature: it leaves the ride and the follow it was in, its `melded` mark is made (`mark`, with the space it left and whether the party knew of it), and the note players are told is put
// in the record (the creature's own name for a party creature, the name the party knows it by for another). It returns the call that finishes the ride's ending, to be made once the rest is in place.
function setAside(s, t, mark, said, ev) {
  const seen = !unknown(s, t), party = t.side === 'party', name = party ? t.name : seenName(t);
  const parted = teleportApart(s, t, ev);                                // a rider and its mount part: the ride ends (the rider is set down where the mount stands)
  delete t.hiding;
  if (t.follow) unfollow(s, t, ev);
  for (const x of Object.values(s.entities)) if (x.follow === t.id) unfollow(s, x, ev);
  t.melded = { ...mark, known: seen, at: { q: t.pos.q, r: t.pos.r, z: t.pos.z } };
  ev.push({ type: 'note', who: t.id, text: `${name} ${said}`, banish: true, ...(seen ? { seen: true } : {}), ...(party ? { party: true } : {}) });
  return () => parted?.();
}
// `banish` with `forever` (Dismissal, Divine Word; docs/specs/rules-expansion.md, "Build notes: #1119, sent home for good"): a send that never returns and needs no lasting effect. A creature of one of the `home` types is
// marked as one that did not return from Banishment is (`melded.gone`) and `settleBonds` removes it after the action, so the way out of the game is the one Banishment's has: its ids, what players are told, a creature the
// party never knew of, bonds, and a fight that loses its last foe. A creature of another type is not affected; one whose type the engine cannot tell is the DM's call. Always true: there is nothing for the DM to take over
// unless the type is unknown, and that is told here.
function sendHome(s, t, step, f, ev) {
  if (t.dead || t.melded) return true;                 // a creature the Hit Point effect killed stays dead where it fell: nothing is sent, nothing is told
  const home = Array.isArray(step.home) ? step.home : [], ty = creatureType(t);
  if (ty === null) {
    ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name} sends only ${home.join(', ')} creatures home, and the engine cannot tell what kind of creature ${t.name} is. The DM decides whether it is one, and takes it off the map if it is.` });
    return true;
  }
  if (!home.includes(ty)) return true;
  setAside(s, t, { banish: true, gone: true }, 'is sent back to its home plane', ev)();
  ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${t.name} is sent back to its home plane by ${f.src.name}, and does not come back. The engine removes it from the game; the DM chooses the plane it went to and whether it may return (Divine Word: not for 24 hours, except by a Wish). If it should be met again, the DM adds it back where it was sent.` });
  return true;
}
// The `upfall` step (Reverse Gravity; docs/specs/rules-expansion.md, "Build notes: manual spells C1"): one creature of the cylinder falls upward. Something fixed within reach
// (a wall in its hex, or a map object in or beside it, within a wall's height of the floor) lets it save to grab it; otherwise, or on a failure, it rises in its own column to the
// top of the cylinder or the first ceiling above it, is hurt as in a fall if it struck a ceiling, and is held there by the lasting effect (a `held` part) until it ends.
function fixedNear(s, t) {
  const sf = under(s.map, t.pos);
  if (!sf || (t.pos.z ?? 0) - sf.z > WALL_HEIGHT) return false;
  const G = gridOf(s.map), own = footprint(t, t.pos, G), keys = new Set([...own, ...own.flatMap((h) => G.neighbors(h))].map(col));
  // A map object counts only if the party's sight rules show it (never a hidden one) and its state blocks movement: a standing statue or crate, a closed or locked door, a lowered portcullis; not a pile, an open pit, a trap, an open or broken door.
  const rooms = sightRule(s) === 'rooms';
  if ((s.map.objects ?? []).some((o) => o.level === sf.level.id && objectDef(o)?.states[o.state]?.blocks?.includes('move') && (rooms ? objectShown(s.map, o) : objectKnown(s, o)) && objectHexes(rooms ? o : knownAs(s, o), G).some((h) => keys.has(col(h))))) return true;
  return (s.map.walls ?? []).some((w) => w.level === sf.level.id && WALL_KINDS[w.kind]?.move && w.kind !== 'rail' && own.some((h) => distToSegment(G.center(h), [w.a, w.b]) <= G.cornerReach + 0.02));
}
function upfall(s, t, f, ev) {
  const fx = f.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, z = fx?.zone;
  const note = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text });
  if (!fx || !z?.origin || !s.map) return note(`${f.src.name} turns gravity upside down, which the engine cannot place on this map. The DM lifts the creatures and works out the falls.`);
  // A part left from a hold the creature has since lost (it was moved out of where the spell put it) ends now, so that it can be lifted again.
  for (const q of fx.parts) if (q.held && q.target === t.id && !q.ended && !(q.held.q === t.pos.q && q.held.r === t.pos.r && q.held.z === (t.pos.z ?? 0))) q.ended = true;
  if (t.dead || t.melded || fx.parts.some((q) => q.held && q.target === t.id && !q.ended)) return;
  if (t.riding || t.rider) return note(`${t.name} is riding or being ridden and would fall upward, and the engine would part the pair. The DM lifts ${t.name}, works out the fall if it strikes a ceiling (1d6 bludgeoning for each 10 feet, up to 20d6, and Prone if that hurt), and holds it there until ${f.src.name} ends.`);
  if (fixedNear(s, t)) {
    // The cover from the point is read as for a spell's save step (#1472, T242 (2)): the zone's caster is handed, so that where the party knows of neither it nor the target the real state holds (rolls.js `knownCover`).
    const by = s.entities[f.actor] ?? s.entities[fx.source] ?? null;
    const { used, ...sv } = savingThrow(s, t, 'dex', f.src.dc, null, f.src.origin ?? z.origin, null, null, ev, null, true, by);
    const saved = { type: 'save', id: t.id, abil: 'dex', dc: f.src.dc, ...sv, against: f.src.name, ...byOf(f), ...srcOf(s, f.actor, f.src?.fx) };
    ev.push(saved);
    useUp(s, ev, used ?? []);
    resistFailure(s, t, sv, { matters: true }, ev, saved);
    if (sv.success) return ev.push({ type: 'note', id: t.id, text: `${t.name} grabs hold of something fixed and stays where it is. If it lets go, the DM carries it up` });
  }
  const from = { ...t.pos }, z0 = from.z ?? 0, top = z.origin.z + (z.area.height ?? 100);
  const ceiling = surfaces(s.map, from).find((x) => x.z > z0 + HEADROOM - 1e-9), stop = ceiling ? Math.min(top, ceiling.z - HEADROOM) : top, struck = !!ceiling && ceiling.z - HEADROOM <= top;
  if (aloft(s, t)) note(`${t.name} is flying, and gravity has no hold on a flyer's own wings, but the engine carries it up with the rest. If it should hold its place, the DM undoes the cast for it or puts it back.`);
  const known = struck && !unknown(s, t);                                    // as the step found it, before it rises (for `underFloorNote`; no die is drawn)
  if (stop > z0 + 1e-9) {
    t.pos = { q: from.q, r: from.r, z: stop };
    ev.push({ type: 'moved', id: t.id, path: [from, { ...t.pos }], forced: true });
    if (struck) fall(s, t, stop - z0, ev);
  }
  if (struck) underFloorNote(s, ev, t, ceiling, from, known);                 // stopped under a floor players are not sent (#1516, DEBT T218 (3)): the DM alone is told; nothing moves differently
  if (!t.dead) fx.parts.push({ target: t.id, held: { q: t.pos.q, r: t.pos.r, z: t.pos.z ?? 0 } });
  lookAround(s, ev, [t]);
}
// A counted repeat save (`ends.tally`, durations.js `tallied`) reached its failures: the ending's `onFails` condition steps are run on the creature as part of the same lasting effect, by the spell's
// caster, so they end with it. `stays` marks what they put on it, to be kept if the spell runs its whole time under Concentration (durations.js `expire`).
ON.tallyFail = (s, ev, fx, p, t) => {
  if (t.dead) return;
  const steps = structuredClone(p.ends.onFails), floor = s.stack?.length ?? 0, had = fx.parts.length;
  const src = { name: fx.name, ...(fx.spell ? { spell: fx.spell, magic: true } : {}), ...(Number.isFinite(p.dc) ? { dc: p.dc } : {}), fx: fx.id };
  if (s.entities[fx.source]) {
    begin(s, { steps, actor: fx.source, targets: [t.id], src });
    run(s, ev, KIT, floor);
  } else {
    // The source is gone from the game (a creature the party did not know of that left, #1615): a frame runs no step without a creature to act (effects.js `exec`), and the target must not be made the source of what its own failure lays
    // (it would be told as the creature's own, and named in what players are sent). The steps are condition steps only (the linter holds it), so each is laid directly, still by the effect's own source (`f.actor`, a creature that is not there: nobody's giver).
    const f = { actor: typeof fx.source === 'string' ? fx.source : null, target: t.id, src };
    // (A step with `ends.on: "turnEnd"` is not made new where the creature has the condition already, as `exec` does for a later action of one lasting effect, effects.js: this runs once, at a failure, not as an action again; `condition` gives
    // the effect a second part for a condition the creature has, as it does for any holder.)
    for (const st of steps) condition(s, t, st.condition, ev, f, st);
  }
  if (p.ends.stays === true) for (const q of fx.parts.slice(had)) q.stays = true;
};
// Out of the stone, by any ending (time, Dispel Magic, leaving, expelled): back at the space it went in from, or the nearest unoccupied one, by the
// rules of any other arrival (`teleport`: a creature standing there that its side does not know of is shared with and left to the DM).
ON.meldEnd = (s, ev, t, m) => {
  ev.push({ type: 'note', id: t.id, text: `${t.name} comes out of the stone` });
  // One the party does not know of comes out unseen: joining the fight's order would reveal it (joinEncounter), so it does not, and the DM is told.
  const hush = t.side !== 'party' && (t.hidden || unknown(s, t));
  teleport(s, t, { said: 'came out of the stone into', name: 'Meld into Stone', noJoin: hush }, m.at, ev);
  if (hush && s.encounter && !inFight(s, t.id)) ev.push({ type: 'manual', actor: null, name: 'Meld into Stone', partial: true, text: `${t.name} came out of the stone unseen, and is not in the fight's order: joining it would tell the players it is there. The DM adds it (joinFight) when it shows itself.` });
};
// Out of the demiplane (a `banish` part, durations.js): at the space it left or the nearest unoccupied one, by the rules of any other arrival (as `meldEnd`). A creature whose type the step
// names in `home` (Aberration, Celestial, Elemental, Fey, Fiend) does not come back when the effect ran its whole time (`b.full`: it was held to its end, not broken or dispelled): it is marked
// `melded.gone`, still unseen and unreachable, and `settleBonds` removes it as any creature that vanishes is removed, after the action. The DM is told where the SRD sends it.
ON.banishEnd = (s, ev, t, m, b) => {
  if (b.full === true && (b.home ?? []).includes(creatureType(t))) {
    t.melded = { ...m, gone: true };
    ev.push({ type: 'manual', actor: null, name: 'Banishment', partial: true, text: `${t.name} is a creature of a type that does not return from the demiplane when the spell lasts its full time. The engine removes it from the game; the SRD sends it to a random location on a plane associated with its type, the DM's choice. If it should be met again, the DM adds it back where it was sent.` });
    return;
  }
  ev.push({ type: 'note', id: t.id, text: `${t.name} returns from the demiplane` });
  const hush = t.side !== 'party' && (t.hidden || unknown(s, t));
  teleport(s, t, { said: 'returned from the demiplane into', name: 'Banishment', noJoin: hush, afresh: true }, m.at, ev);
  if (hush && s.encounter && !inFight(s, t.id)) ev.push({ type: 'manual', actor: null, name: 'Banishment', partial: true, text: `${t.name} returned from the demiplane unseen, and is not in the fight's order: joining it would tell the players it is there. The DM adds it (joinFight) when it shows itself.` });
};
// A cut of the wall (Stone Shape's `cut` step; `cut` is the stretch taken out, `{ level, a, b }`): a creature merged with the stone within 2.5 feet of
// it is expelled: the spell ends, it comes out at the nearest unoccupied space, takes 6d6 Force damage and is Prone. Any other damage or destruction of
// the stone is the DM's (the spell's manual note says so).
export const MELD_NEAR = 2.5;
function expelMelded(s, cut, f, ev) {
  for (const t of Object.values(s.entities)) {
    const m = t.melded;
    if (!m || m.level !== cut.level || distToSegment([m.x, m.y], [cut.a, cut.b]) > MELD_NEAR + 1e-6) continue;
    const fx = effectsOf(s).find((x) => x.id === m.fx);
    ev.push({ type: 'note', id: t.id, text: `${t.name} is thrown out of the stone` });
    if (fx) endEffect(s, ev, fx, `${f.src.name} cut the stone around ${t.name}`);
    else { delete t.melded; ON.meldEnd(s, ev, t, m); }
    const r = roll(s, '6d6');
    ev.push({ type: 'note', id: t.id, text: `Expelled from the stone: 6d6 Force damage (${r.total})` });
    condition(s, t, 'prone', ev);                                      // first: one taken to 0 Hit Points by the damage is Prone as well
    damage(s, t, r.total, 'force', ev);
  }
}

// ---------- encounters (joining one, rollInit and fightPlace are in world.js) ----------

// `opts` (E23, a hostile cast that lands first; casting.js): `keep`, the creatures whose Reaction, taken during that cast,
// stays spent until their first turn; `owed`, what a caster's first turn goes without ({ [id]: { time, slot, spell } }).
// A fight happens only on a battle map (docs/specs/travel.md, Decision 7): while the table is on a navigation or scene
// node, the map in play is its holding map (map.js, holdingMap), which is no battlefield. Every way a fight starts comes
// through startEncounter (the DM's call, `autoEngage` on a walk, an attack or hostile cast outside a fight, `engage`), so
// it is refused here. Not a RuleError: some callers take a refusal of the fight as "no fight" and carry on (a hostile cast
// that lands first, casting.js); this must refuse the whole action instead, and apply() puts the game back as it was
// before the action and answers with the sentence (engine.js).
export class NotBattleMap extends Error {}
export const NOT_BATTLE = 'This is not a battle map. Choose one to fight on.';
export function startEncounter(s, center, ev, radius = ARENA_RADIUS, walked = null, opts = null) {
  if (s.map?.holding) throw new NotBattleMap(NOT_BATTLE);
  const arena = {}, G = gridOf(s.map);
  for (const h of G.range(center, radius)) if (hasColumn(s.map, h)) arena[col(h)] = 1;    // a fight locks whole columns, every level
  catchUp(s, arena, walked, ev);                         // those walking with the party are with it
  // A cast that starts a fight holds what it caught, however far (`opts.caught`, castFight; #2057): the arena is widened to them. Beyond its usual reach only they and the party are in the
  // fight: whatever else stands in the widened part (a creature the DM hid, say) is left as it was, so that the players are sent nothing of it.
  const usual = radius, caught = opts?.caught ?? [];
  radius = caught.reduce((r, t) => Math.max(r, G.dist(center, t.pos)), radius);
  if (radius > usual) for (const h of G.range(center, radius)) if (hasColumn(s.map, h)) arena[col(h)] = 1;
  // A fight started from a staged encounter (`opts.only`, dm.js; #2078) is with that encounter's creatures and those of its room, and the party members it takes (those on its rooms' levels): whatever else stands in
  // the arena (the creatures of the next room, another encounter) is left as it was, out of the fight and out of every note, and `apart` on the fight says who (`standingOut`, encounter.js: a won fight is not held open for them, nor are they named).
  const only = opts?.only ?? null;
  const reaches = (e) => !!arena[col(e.pos)] && (radius === usual || e.side === 'party' || G.dist(center, e.pos) <= usual || caught.includes(e));
  const holds = (e) => reaches(e) && (!only || only(e));
  // Whatever is somewhere the party has not seen stays out of it until that place is revealed. The creature is asked, not its position (`unseenCreature`, as `concealed` asks: #1449, DEBT T209): a foe in
  // the air over a loft not revealed is over the ground players are sent under it and fights, as with no loft; one standing on the loft stays out. Whether it flies is read from the state (`aloft`, #1513, DEBT T210): one under the Fly spell or on a mount that flies is in the air there too.
  const who = Object.values(s.entities).filter((e) => !e.dead && (e.side === 'party' || !e.melded)).filter((e) => holds(e) && (e.side === 'party' || !unseenCreature(s.map, e, (c) => aloft(s, c))));
  if (!who.length) fail('Nobody is close enough to fight here.');
  if (!who.some((e) => e.side === 'party')) fail('No party creature is in range of the fight.');   // foes alone would end it at once as a defeat (#771)
  // The DM's own call (`opts.dm`, dm.js) is the DM saying that a fight begins here. The creatures of the arena that stand where the party has not been shown, and that the DM has not hidden (one hidden is
  // the DM's own), are `out`. Nothing is shown to the players either way, and the rule above stands for every other way a fight starts.
  //  - With a foe among those the party can know of, the fight is with them: `out` stay out and join when their place is revealed (`revealRegion`), and the DM alone is told who and where (#1719).
  //  - With none (#1749, playtest E1: the Warden on a ledge not shown), the foes the DM called the fight for are all in `out`. By the rules every participant of a combat rolls Initiative, whether or
  //    not the others can see it, so they are in the order, unseen: the fight used to start with the heroes alone and end as won at the first turn's end. To the players they are what any creature
  //    the party does not know of in a fight is (view.js `viewEncounter`, view-events.js): no entry in the order, no roll, no name; "someone" acts under the table's `unseenTurns`, or nothing is said.
  // Both notes are for the DM alone (partial). Each opens with a short sentence that stands whole in the to-do card's first line (todo.js `splitWords` cuts a first sentence longer than 160
  // characters), and the names follow.
  if (opts?.dm) {
    // A foe a module staged (`enc`) is hidden until its room is shown; it is a foe of the fight at hand, so it is named too (#2024) though it is not put in the order unseen (the DM's own hidden creature is not named,
    // nor a staged one he hid again himself, `dmHid`, #2093: showing its room does not bring it in).
    const out = Object.values(s.entities).filter((e) => !e.dead && !e.melded && e.side !== 'party' && !e.hidden && arena[col(e.pos)] && (!only || only(e)) && !who.includes(e));
    const named = [...out, ...Object.values(s.entities).filter((e) => !e.dead && !e.melded && e.side === 'foe' && e.hidden && e.enc && !e.dmHid && arena[col(e.pos)] && (!only || only(e)) && !who.includes(e))];
    const words = (list) => { const rooms = placesOf(s, list), many = list.length > 1; return { many, names: list.map((e) => e.name).join(', '), where: rooms.length ? ` (${rooms.join(', ')})` : '', show: rooms.length > 1 ? 'those places' : rooms.length ? rooms[0] : 'the place' }; };
    if (!who.some((e) => e.side === 'foe') && out.some((e) => e.side === 'foe')) {
      const { many, names, where, show } = words(out);
      who.push(...out);
      ev.push({ type: 'manual', actor: null, name: 'Initiative', partial: true, text: `Every foe of this fight stands where the party has not been shown. ${many ? 'They are' : 'It is'} in the initiative order unseen: ${names}${where}. The players are told only that someone they cannot see acts, or nothing (the table's setting for unseen turns), never who or how many. Show ${show} (Map, sight and light) when the party sees ${many ? 'them' : 'it'}.` });
    } else if (named.length) {
      const { many, names, where, show } = words(named);
      ev.push({ type: 'manual', actor: null, name: 'Initiative', partial: true, text: `${many ? `${named.length} creatures stay` : 'One creature stays'} out of this fight, where the party has not been shown. ${many ? 'They are' : 'It is'}: ${names}${where}. Show ${show} (Map, sight and light) and ${many ? 'they join' : 'it joins'} the fight at once.` });
    }
  }
  for (const e of who) { if (!opts?.keep?.has(e.id)) e.reactionUsed = confusedNow(s, e); reveal(s, e, ev); }   // nobody fights unseen
  // A fight beginning closes every portal (Teleportation Circle, engine/crossing.js), in the place in play and in a parked one (a caster that crossed left its portal there). Those in play
  // lose their objects after the action (crossing.js `sweep`); a parked place's are taken off its map here.
  for (const w of [s, ...Object.values(s.parked ?? {})]) {
    for (const fx of [...(w?.effects ?? [])]) {
      if (!fx.portal) continue;
      endEffect(w, ev, fx, 'a fight began');
      if (w !== s && Array.isArray(w.map?.objects)) w.map.objects = w.map.objects.filter((o) => o.portal?.fx !== fx.id);
    }
  }
  endRest(s, ev);                                        // a fight ends an open Short Rest (#1238), and the log says so (#1587)
  s.encounter = {
    id: nextFight(s), center, radius, arena, round: 1, turn: -1, budget: null, flags: {},
    knew: Object.values(s.entities).filter((e) => e.side === 'foe' && !e.hidden && holds(e) && !unseenCreature(s.map, e, (c) => aloft(s, c))).map((e) => e.id),      // the foes the party knew of at the call (#2024): the only ones a won fight is held open for
    order: null, where: fightPlace(s, center, who, opts?.place), ...(opts?.owed ? { owed: structuredClone(opts.owed) } : {}),
  };
  if (only) { const apart = Object.values(s.entities).filter((e) => !e.dead && e.side !== 'party' && reaches(e) && !only(e)).map((e) => e.id); if (apart.length) s.encounter.apart = apart; }
  // Each rolls, in the order the creatures are kept, but a companion whose turn is its master's and whose master
  // is in the fight: it takes the master's count, straight after it (Decision 3). One whose master is not here rolls.
  // Only where the party knows of both: else it rolls as an unbonded creature would (world.js, joinLead).
  // Straight after it, or straight before it where its master's player chose that (`bond.order`, A1): the start of
  // a fight is a round's start, so a choice waiting in `orderNext` is taken up first.
  takeUpOrders(s);
  // A creature with no turn of its own (`bond.turn: 'none'`, the Unseen Servant; docs/specs/companions.md, C10) is in the arena but has no Initiative entry.
  const seats = who.filter((e) => e.bond?.turn !== 'none');
  const faces = {}, ids = new Set(seats.map((e) => e.id)), m0 = seats.filter((e) => !e.bond).map((e) => ({ id: e.id }));
  const behind = (e) => (ids.has(e.bond?.to) && !s.entities[e.bond.to].bond ? joinLead(s, m0, e)?.id ?? null : null);
  const slots = seats.map((e) => (behind(e) ? { id: e.id, init: null, dex: e.abil.dex, [sideOf(e)]: behind(e) } : rollInit(s, e, faces, ev)));
  for (const o of slots) if (tieOf(o)) o.init = slots.find((x) => x.id === tieOf(o)).init;
  s.encounter.order = initiativeSort(slots);
  ev.push({ type: 'encounterStart', fight: s.encounter.id, where: s.encounter.where, center, radius, order: s.encounter.order.map((o) => ({ ...o, ...faces[o.id] })) });
  for (const e of seats) if (!behind(e)) ownCount(s, e, m0, ev);
  advanceTurn(s, ev);
}

// Start a fight big enough to hold both the attacker and a distant target.
export function engage(s, e, t, ev, walked = null, opts = null) {
  const at = between(s, e, t);
  startEncounter(s, at.center, ev, at.radius, walked, opts);
}
function between(s, e, t) {
  const G = gridOf(s.map), a = G.toWorld(e.pos), b = G.toWorld(t.pos), d = apart(s, e, t);
  return { center: G.fromWorld((a.x + b.x) / 2, (a.z + b.z) / 2), radius: Math.max(ARENA_RADIUS, Math.ceil(d / 2) + 1) };
}
// The fight a cast or an act starts (#2057): round the actor, or between it and `target`, as any fight it starts, and holding every creature of `caught` as well, however far (startEncounter,
// `opts.caught`). The caller names only creatures the fight may be placed by: what the actor's side knows of, or what the act has caught.
export function castFight(s, e, caught, ev, { target = null, opts = null } = {}) {
  const at = target ? between(s, e, target) : { center: e.pos, radius: ARENA_RADIUS };
  startEncounter(s, at.center, ev, at.radius, null, { ...opts, caught });
}

// ---------- Strike first (the table rule `strikeFirst`; docs/specs/table-ui.md, E23 as amended by #585) ----------
// The act has run (its rolls, saves, damage, conditions, the reactions it allowed, a Counterspell that undid it): now the
// fight starts. Initiative is rolled as for any fight.
//   - What the party did not know of when the act began (until it is told of it during the act: found by a party
//     creature's senses, or revealed by being caught in it), or still does not know of at its end, stays unknown in its
//     events (`unseen`, which view.js reads and apply()'s record keeps): a hidden or hiding creature's attack or spell is
//     told as any unseen creature's is, and the fight's start then reveals it, as every fight does ("nobody fights
//     unseen", hidden-information.md section 5).
//   - A Reaction taken during the act stays spent until that creature's first turn in the fight (SRD "Reactions": "When
//     you take a Reaction, you can't take another one until the start of your next turn"), where a fight starting would
//     otherwise give it back.
//   - The fight is placed as the act would have placed it: round the actor for an area (`area`), else round the actor and
//     `target` (the first creature it was aimed at), where they stand now. If nobody is left to fight there, no fight
//     starts (startEncounter refuses before it changes anything, and that refusal is caught).
//   - `owed` (casting.js, CAST_TAKES_FIRST_ACTION): what the actor's first turn goes without.
export function thenFight(s, e, ev, lands, { area = false, target = null, owed = null, caught = [] } = {}) {
  // Unknown when the act began, until the party is told of it during the act (found by a party creature's senses, or
  // revealed by being caught in it); a creature that gives itself away by its own attack roll or spell is not told of
  // until the fight starts. Or still unknown at the end, as E23 had it. The actor is never "caught" by its own act (a
  // hidden caster in its own area stays unseen until the fight's start reveals it): only others are. A party creature's
  // senses finding the actor during the act do tell the party of it (the Hellish Rebuke a Blindsight finding allows).
  const still = new Set(lands.unknown ?? []);
  const hid = (id) => typeof id === 'string' && Object.hasOwn(s.entities, id) && (still.has(id) || unknown(s, s.entities[id]));
  for (const x of ev.slice(lands.from)) {
    if (((x.type === 'revealed' && x.id !== e.id) || (x.type === 'unhidden' && x.why === 'found')) && typeof x.id === 'string') still.delete(x.id);
    const ids = [...(hid(e.id) ? [e.id] : []), ...[x.id, x.actor, x.target, x.by, x.against, x.source, ...(Array.isArray(x.targets) ? x.targets : [])].filter(hid)];
    if (ids.length) x.unseen = [...new Set([...(Array.isArray(x.unseen) ? x.unseen : []), ...ids])];
  }
  const keep = new Set(living(s).filter((o) => o.reactionUsed && !lands.used.has(o.id)).map((o) => o.id));
  const opts = { keep, ...(owed ? { owed } : {}) };
  try {
    castFight(s, e, caught, ev, { target: area ? null : target, opts });
  } catch (err) {
    // "Nobody is close enough to fight here." is refused before anything changed, and is taken as "no fight". Dice `roll` will not throw are refused part way (a turn-start
    // step of the first creature's turn, after the fight has begun), so that refusal goes on up and `apply` puts the whole action back (#1407, review).
    if (!(err instanceof RuleError) || err instanceof DiceError) throw err;
  }
}

// `taken` is the creature whose turn has just been taken (ended by `endTurn`, played for it as set aside, or a death save rolled): the table may then
// stop for a legendary creature (HOOKS.window, which sets `enc.between` and says so), and goes on from where it stopped when the DM closes the window
// (legendary.js calls this again, with nothing taken). A fight with no legendary creature that could act goes by exactly as it did.
export function advanceTurn(s, ev, taken = null) {
  const enc = s.encounter;
  delete enc.between;                                                    // a turn begins: a window still open (a creature that left the order) goes with it
  if (taken !== null && HOOKS.window?.(s, ev, taken)) return;
  settleOrder(s);
  // `idle` counts turns nobody can take (the dead, the down); two laps of them end the fight in a
  // stalemate. `auto` counts turns the engine settles for creatures set aside (stepping away, below):
  // after a whole lap of them nobody is present, so the next turn starts as any turn does and waits for the DM.
  let auto = 0;
  for (let idle = 0; idle < enc.order.length * 2 + 2;) {
    enc.turn++;
    if (enc.turn >= enc.order.length) { enc.turn = 0; enc.round++; s.clock += ROUND; newRound(s); stepTides(s, ev); roundStarted(s, ev); }
    const e = s.entities[enc.order[enc.turn].id];
    if (e && !e.dead && e.riding) mountOwed(s, e);
    if (!e || e.dead) { idle++; continue; }
    // A controlled mount has no turn of its own while it is ridden: it moves and acts on its rider's (stage C6a). Its
    // place is passed by when it has had its turn's worth this round, or when the rider steering it is still to come.
    if (enc.rode?.[e.id] === enc.round || riderToCome(s, e)) { idle++; continue; }
    // What its lasting effects do at the start of its turn comes first, for a creature that is down as for one that is up (Regenerate's Hit Point wakes it before its Death Saving Throw).
    let stepped = false;
    if (e.hp <= 0) {
      turnSteps(s, ev, KIT, e); stepped = true;
      const rolled = e.hp <= 0 && !e.cond.stable;
      if (rolled) { deathSave(s, e, ev); checkEnd(s, ev); if (!s.encounter) return; }   // the last of the party may have died or become Stable
      if (e.hp <= 0) { idle++; if (rolled && HOOKS.window?.(s, ev, e.id)) return; continue; }   // a death save is a turn taken
    }
    const how = auto < enc.order.length ? awayHow(s, e) : null, late = enc.moved?.[e.id];
    if (late?.turn && late.round === enc.round) {                       // a turn set aside part-way through goes on where it stopped
      enc.budget = late.turn.budget; enc.flags = late.turn.flags;
      delete late.turn;
      ev.push({ type: 'turn', id: e.id, round: enc.round });
      ev.push({ type: 'awayTurn', id: e.id, how: 'resumed', round: enc.round });
    } else if (how === 'hold') {                                         // its turn passes untaken; it may take it later this round
      auto++;
      enc.held = { ...(enc.held ?? {}), [e.id]: enc.round };
      ev.push({ type: 'awayTurn', id: e.id, how, round: enc.round });
      continue;
    } else if ((how === 'end' || how === 'endKeep') && late?.round !== enc.round && presentAfter(s, enc.turn)) {
      auto++;
      const i = enc.turn;
      moveToEnd(s, e.id, how === 'endKeep', null, ev);
      enc.turn = i - 1;                                                  // the next creature is now where it stood
      continue;
    } else beginTurn(s, e, ev, stepped);
    if (!how) return;
    if (how === 'standIn') { ev.push({ type: 'awayTurn', id: e.id, how, round: enc.round }); return; }
    // Set aside under `dodge`, or under `end`/`endKeep` with nowhere later to go: it takes the Dodge
    // action and stays where it is, and its turn ends.
    auto++;
    if (!awayTurn(s, e, ev)) return;
    if (HOOKS.window?.(s, ev, e.id)) return;                             // a turn played for it is a turn taken
  }
  endEncounter(s, ev, 'stalemate');
}

// The start of a creature's turn: what ends then ends, its budget, its Reaction back, a recharge,
// standing up from Prone.
function beginTurn(s, e, ev, stepped = false) {
  const enc = s.encounter;
  enc.flags = {};
  const prompt = takeCommand(s, e);                                    // a commanded creature's turn is its master's player's (A2)
  turnStarted(s, ev, e, KIT);                                          // what ends "at the start of its turn" ends before it acts
  HOOKS.drift?.(s, ev, e, 'start');                                    // a cloud of its own drifts (Cloudkill), or is marked due (Incendiary Cloud)
  turnInZones(s, ev, KIT, e, 'turnStart');                            // a zone it starts its turn in (Web)
  if (!stepped) turnSteps(s, ev, KIT, e);                              // what its lasting effects do each turn (Heroism, Regenerate); already done if it was down
  const speed = speedOf(s, e), can = incapacitated(e) ? 0 : 1;        // an incapacitated creature gets its turn but cannot act
  enc.budget = { move: speed, action: can, bonus: can, dashes: 0 };     // `move` is walking feet left; other ways of moving are worked out from it
  if (actBar(s, e)) Object.assign(enc.budget, { action: 0, bonus: 0, extraUsed: true });      // Stinking Cloud (#2295): a zone it starts its turn in has just barred both
  e.reactionUsed = false;
  delete e.cond.dodging;
  if (!e.inspired && e.feats?.some((f) => f.id === 'heroic-warrior')) { e.inspired = true; ev.push({ type: 'inspired', id: e.id, on: true, why: 'Heroic Warrior' }); }   // Champion 10: Heroic Inspiration at the start of its turn in a fight, when it has none
  if (e.legend) { e.legend.acts = 0; e.legend.again = {}; }              // legendary actions are regained as its turn starts (docs/specs/legendary.md, Decision 2)
  ev.push({ type: 'turn', id: e.id, round: enc.round });
  noteRuns(s, e, 'turn');                                              // abilities the DM runs for this creature (todo.js)
  // E23 with CAST_TAKES_FIRST_ACTION (casting.js): the hostile cast that started the fight was this turn's action (or
  // Bonus Action) and its one spell slot.
  const owed = enc.owed?.[e.id];
  if (owed) {
    delete enc.owed[e.id];
    if (!Object.keys(enc.owed).length) delete enc.owed;
    if (enc.budget[owed.time] > 0) enc.budget[owed.time]--;
    if (owed.time === 'action') enc.flags[`magic:${e.id}`] = true;
    if (owed.slot) enc.flags.slot = true;
    ev.push({ type: 'note', id: e.id, text: `${e.name} cast ${owed.spell} as the fight began: that was this turn's ${owed.time === 'bonus' ? 'Bonus Action' : 'action'}.` });
  }
  if (prompt) ev.push(prompt);
  recharge(s, e, ev);
  mountTurnStarts(s, e, ev);
  // A ridden mount on its own turn: its turn's worth for the round (M1). So too one that could be a controlled mount (a
  // trained animal, a steed) and is ridden by no one now: mounted later this round and then put off its rider, it is
  // seated again (dismountOrder) and must not take a second turn (stage C6b).
  if (riderOf(s, e) || mountable(e)) (enc.rode ??= {})[e.id] = enc.round;
  if (e.cond.prone && speed > 0 && !standBar(s, e)) {                 // with a Speed of 0 it stays down
    delete e.cond.prone;
    enc.budget.move -= Math.floor(speed / 2 / FT) * FT;
    ev.push({ type: 'stood', id: e.id });
  }
  commandsOn(s, e, ev);                                                // Command: what it was told to do on this turn
  if (!s.encounter) return;                                            // a forced walk may have ended the fight
  confusedOn(s, e, ev);                                                // Confusion: no Bonus Action, no Reaction, and a d10 for what it does
}

// The end of the current creature's turn, after what its player chose (endTurn, attacks.js, or a
// turn played for a creature set aside). `pick`: the condition its Self-Restoration ends, if it was
// given. False if the fight ended.
export function finishTurn(s, e, ev, pick = undefined) {
  const sc = (e.feats ?? []).find((f) => f.selfCure), can = sc ? sc.selfCure.conditions.filter((c) => e.cond[c]) : [];
  delete e.cond.disengaged;
  // Stealth Attack: still hidden after its attack only if it ends the turn behind Three-Quarters or
  // Total Cover from every enemy that is up.
  if (s.encounter.flags[`stealth:${e.id}`] && e.hiding) stealthEnds(s, e, ev);
  if (can.length) {
    const c = pick ?? (can.length === 1 ? can[0] : null);
    if (c) { ev.push({ type: 'std', id: e.id, action: sc.name }); cure(s, e, [c], ev); }
    else ev.push({ type: 'manual', actor: e.id, name: sc.name, text: `${e.name} is ${can.map(conditionName).join(' and ')}. ${sc.name} ends one of them at the end of its turn, its player's choice; none was sent, so the DM removes the one the player picks.` });
  }
  HOOKS.drift?.(s, ev, e, 'end');                                      // a cloud it was to move and did not (Incendiary Cloud) moves now
  turnInZones(s, ev, KIT, e, 'turnEnd');                              // a zone it ends its turn in (Moonbeam, Spirit Guardians)
  // A controlled mount's turn is its rider's (stage C6a): its Disengage ends, and what ends at the end of its turn ends.
  const m = ridden(s, e);
  if (m) { delete m.cond.disengaged; turnInZones(s, ev, KIT, m, 'turnEnd'); }
  checkEnd(s, ev);
  if (!s.encounter) return false;
  turnEnded(s, ev, e, KIT);
  if (m && s.encounter && Object.hasOwn(s.entities, m.id)) turnEnded(s, ev, m, KIT);
  return !!s.encounter;
}

// Stealth Attack's test at the end of the turn (#1486, DEBT T253 (2)). For a creature the party knows of but for its hiding (rolls.js `onceRolled`; the party's own included), an enemy the party does not
// know of is left out, as with nobody there: players are sent its hiding ended only where a creature they know of ends it. Where only such creatures would end it by the rules, the DM alone is told (`manual`,
// partial, no dice). A creature the party does not know of even without its hiding is read on the real state, as before.
function stealthEnds(s, e, ev) {
  const open = living(s).filter((o) => up(o) && hostile(o, e) && !['threeQuarters', 'total'].includes(coverOf(s, o, e)));
  if (!open.length) return;
  const lurk = withPartyView(s, () => (onceRolled(s, e) ? [] : open.filter((o) => unknown(s, o))));
  if (lurk.length < open.length) { unhide(s, e, ev, 'attack'); return; }
  const one = lurk.length === 1, names = lurk.map((o) => o.name).join(' and ');
  ev.push({ type: 'manual', actor: e.id, name: 'Stealth Attack', partial: true,
    text: `${e.name} ends its turn without Three-Quarters or Total Cover from ${names}, which the party does not know of: by the rules its Stealth Attack ends its hiding. The engine left ${e.name} hidden as if ${one ? 'that creature were' : 'they were'} not there, so the players learn nothing; the DM ends the hiding if it should end.` });
}

// ---------- riding (docs/specs/companions.md, Decision 8; stage C6a) ----------

// The rider's turn begins: so does its controlled mount's, which "moves on your turn". What ends at the start of the
// mount's turn ends, a zone it starts in works on it, its Reaction comes back, a recharge, and its budget.
function mountTurnStarts(s, r, ev) {
  const m = ridden(s, r);
  if (!m) return;
  turnStarted(s, ev, m, KIT);
  turnInZones(s, ev, KIT, m, 'turnStart');
  turnSteps(s, ev, KIT, m);
  if (!s.encounter || !Object.hasOwn(s.entities, m.id) || steering(s, m) !== r) return;
  const enc = s.encounter;
  if (enc.rode?.[m.id] === enc.round) { enc.budget.mount = { move: 0, action: 0, dashes: 0 }; return; }   // it had its turn this round (M1)
  m.reactionUsed = false;
  delete m.cond.dodging;
  recharge(s, m, ev);
  (enc.rode ??= {})[m.id] = enc.round;
  enc.budget.mount = mountBudget(s, m);
  // Standing up from Prone costs half its Speed, as at the start of any creature's turn (fix round 1, L4). Whether its
  // rider falls off is C6b's (the DM is told, settleRiders).
  const speed = speedOf(s, m);
  if (m.cond.prone && speed > 0 && !standBar(s, m)) {
    delete m.cond.prone;
    enc.budget.mount.move -= Math.floor(speed / 2 / FT) * FT;
    ev.push({ type: 'stood', id: m.id });
  }
}
// ---------- falling off, and the pair moved (stage C6b; SRD 5.2.1 "Falling Off", 2126-2133) ----------
// A creature left with nothing under it falls now, as the gravity pass after every action would make it (engine.js):
// a rider whose flying mount vanished, teleported away or was moved off from under it.
// Where it comes down is `comeDown`'s to say, as for the gravity pass (#1452, DEBT T213): on the floors players are sent, for a creature the party knows of.
function drop(s, e, ev) {
  const down = comeDown(s, e, ev, FOUND);                              // the game as the action found it (engine/shared.js; #1455, DEBT T214): what the gravity pass is handed
  if (!down || e.dead) return;                                         // a body comes down with it, as the gravity pass puts it (no damage)
  fall(s, e, down.feet, ev, null, down.from, true);
  lookAround(s, ev, [e]);
  checkEnd(s, ev);
}
// A creature with nothing to hold it up is put on the surface it comes down to: the gravity pass (engine.js `gravity`) and `drop` both ask here, and then call `fall` (with `sent`: the floors are read) for one
// that is not dead. Returns null for a creature that stays where it is (it stands, or stays up by itself, or nothing at all is below it: the DM's to sort out), else { feet, from }: the distance and where it began.
// #1452 (DEBT T213), by the ruling of #1451 that `fall` keeps: a creature the party knows of comes down on the floors players are sent (`sentUnder`), and a level they are not sent (a loft in a room not
// revealed) neither holds it up nor is where it comes to rest, so that what players are sent of it is the same whether that level is there or not. The DM alone is told (`manual`, partial, pushed with no
// roll, so the dice after it are the same either way) and settles where it ends up. A creature the party does not know of comes down on the real map, as before. Two things the real map said before `fall`
// was asked, and now do not:
//  - A body: a creature that dies in the air over such a level was put on it (no `fall` is called for the dead) and was sent no more, where with no such level its body comes down to the ground. It is known
//    as `fall` asks (`knownAt`, where it is as it begins to fall: in the air, it is judged by the floor players are sent under it).
//  - A creature level with such a level: one that can fly there is, as players are told, in the air (space.js `unseenCreature`), though by the real map it stands on that level. When it can no longer stay
//    up (Prone, Incapacitated, its Speed 0, dead) it stood there, did not fall, and, standing there, was sent no more, where with no such level it falls. What it is now cannot say whether the party knew of
//    it: knocked Prone on that level a moment ago, and lying there unknown since the map was made, are one and the same state. So this is asked of the game as the action found it (`before`, the copy
//    `apply` keeps; the gravity pass hands it over): `inAirAsTold`, the party knew of it and nothing players are sent held it up. Then it falls from where it is to the floor players are sent under it.
//    A creature that was not known, or stood on a floor players are sent (the DM has since put it on that level: that is the DM settling it), or was not there, stands on that level as before. `drop`
//    hands over the same copy (#1455, DEBT T214: it is kept for the length of one `apply`, engine/shared.js `FOUND`), and so does the fall to the surface (`fall`).
// Only regions are read for the second (`shown`, as `unseenCreature` reads them): under `light` a tile of a revealed room that the party has not made out still holds a creature up.
// #1455 (DEBT T215): a creature the party does not know of still comes to rest on the real map, but its fall is rolled on the floors players are sent (`rolledOnSent`), so that the dice drawn are the same
// whatever level is hidden; where that draws other dice than the real distance the DM alone is told. That holds for one in the air over such a level, and for one level with it that was held up as the
// action found it (`wasUp`) and no longer is: with no such level it falls, so the dice of that fall are drawn though it stays where it is. One that stood, lay or walked there is not asked (it was not up).
const asFound = (before, e) => (before?.entities && Object.hasOwn(before.entities, e.id) ? before.entities[e.id] : null);
function inAirAsTold(before, e) {
  const was = asFound(before, e);
  if (!was?.pos || !before.map || unknown(before, was)) return false;
  const stood = ground(before.map, was.pos);
  return !stood || !shown(before.map, stood.level.id, was.pos);
}
// Was the creature held up as the action found it: it was there, and it stood on nothing or could stay in the air (`aloft`, asked of the copy)? For a creature the party does not know of that is level
// with a floor players are not sent (#1455, DEBT T215): one that flew there and has now lost its flight would fall with no such floor, and one that has lain or walked there would not be there at all.
function wasUp(before, e) {
  const was = asFound(before, e);
  return !!was?.pos && !!before.map && (!ground(before.map, was.pos) || aloft(before, was));
}
export function comeDown(s, e, ev, before = null) {
  if (straddles(s, e)) return null;                                      // a big creature over the edge of a dug pit, held up by the floor under its other hexes
  const on = ground(s.map, e.pos);
  if (on && (e.side === 'party' || shown(s.map, on.level.id, e.pos))) return null;      // it stands on a floor players are sent: the common case, kept cheap
  // On a floor players are not sent: the floor they are sent under it, if there is one (a creature in a room not revealed with nothing sent below it stands there, and no more is asked).
  const through = on ? sentUnder(s, e.pos, true) : null;
  if (on && !(through && through.z < on.z)) return null;
  if (aloft(s, e)) return null;
  if (on && !inAirAsTold(before, e)) {
    // Not told to the players as in the air: it stands on that floor, as before. But one that was held up as the action found it and no longer is would fall with no such floor, and the dice of that fall are
    // drawn here too (#1455, DEBT T215; `rolledOnSent`): it stays where it is, the fall is rolled as far as the floor players are sent, and the DM alone is told. A body draws no dice and lies there.
    if (e.dead || !wasUp(before, e)) return null;
    const from = { ...e.pos }, feet = rolledOnSent(s, e, from, on, through, ev, true);
    return feet ? { feet, from } : null;
  }
  const real = on ?? under(s.map, e.pos);
  if (!real) return null;
  const told = !!through || knownAt(s, e, e.pos), under0 = through ?? sentUnder(s, e.pos);
  const known = told ? under0 : null;
  const sf = known && known.z < real.z ? known : real, from = { ...e.pos }, feet = (e.pos.z ?? 0) - sf.z;
  e.pos = { q: e.pos.q, r: e.pos.r, z: sf.z };
  // A creature the party does not know of rests on the real map; its fall is rolled on the floors players are sent (`rolledOnSent`). A body draws no dice.
  if (sf === real) return { feet: told || e.dead ? feet : rolledOnSent(s, e, from, real, under0, ev), from };
  const over = real.z - sf.z, who = e.dead ? `${e.name}'s body` : e.name;
  if (through) ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${who} can no longer stay in the air, and it is level with a floor the party has not made out (${over} feet over the floor players are sent), where by the rules it comes to rest without a fall. The players were told of ${e.name} as a creature in the air, and its resting there would tell them of that level (it would not fall, and would be sent no more), so the engine worked its fall out on the floor they are sent and put ${who} there. The DM settles where ${who} ends up${e.dead ? '' : ' and what the fall did (1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt)'}.` });
  else if (e.dead) ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${who} fell ${(from.z ?? 0) - real.z} feet onto a level the party has not made out (a floor ${over} feet over the floor players are sent), where by the rules it lies. A body lying there would tell the players of that level (it would be sent no more), so the engine put the body on the floor they are sent. The DM settles where it lies.` });
  else fellOnSent(s, e, real, sf, ev, `fell ${(from.z ?? 0) - real.z} feet`);
  return { feet, from };
}
// The rider's DC 10 Dexterity save against falling off. True if it stays on.
function staysOn(s, r, ev) {
  const { used, ...sv } = savingThrow(s, r, 'dex', RIDE_DC, null, null, null, null, ev, null, false);
  const saved = { type: 'save', id: r.id, abil: 'dex', dc: RIDE_DC, ...sv, against: 'Falling Off' };
  ev.push(saved);
  useUp(s, ev, used ?? []);
  resistFailure(s, r, sv, { matters: true }, ev, saved);                // Legendary Resistance (rolls.js): it would fall off
  return sv.success;
}
// The rider comes off: into the unoccupied space within 5 ft of its mount nearest it, chosen by what its side knows
// (world.js, riderLanding). A space held by a creature the party did not know of: the rider finds it, as a move onto
// it would (revealed, unhidden), and the next space is chosen with it known. `prone`: it lands Prone (falling off);
// otherwise it is set down on its feet (it no longer fits on its mount). False, with the DM told, if there is no space:
// it stays on.
// A rider the party knew of that is set down on a floor players are not sent (#1517, DEBT T268; the lead's ruling, V082, as T252's): where it is set down stays the real map's (it cannot fall through a
// floor), and standing there it is unseen to the players as any creature on such a floor is; the DM alone is told (`floorNote`, `known`), naming it and where. Nothing moves differently, no die is drawn.
function putOff(s, r, m, why, ev, prone, from = null) {
  const known = r.side !== 'party' && !unknown(s, r);                    // as the party knew of it before it came off (no die is drawn)
  let spot = riderLanding(s, r, m, null, from);
  for (let n = 0; spot?.lurker && n < 50; n++) { reveal(s, spot.lurker, ev); unhide(s, spot.lurker, ev, 'found', r); spot = riderLanding(s, r, m, null, from); }
  // In the air (a flying mount) there is nothing within 5 ft to land on: it comes off where it is and falls, as from a
  // flying mount that vanishes (fix round 1 of #363, M3): the fall's damage, and Prone, by the gravity pass's own rules.
  if (!spot && prone && !ground(s.map, m.pos)) {
    unride(s, r, m);
    ev.push(offEvent(r, m.id, why, { fell: true }));
    if (up(r)) condition(s, r, 'prone', ev); else r.cond.prone = {};
    drop(s, r, ev);
    return true;
  }
  if (!spot) {
    ev.push({ type: 'manual', actor: null, name: 'Mounted combat', partial: true,
      text: `${r.name} ${prone ? 'falls off' : 'can no longer ride'} ${m.name}, but there is no unoccupied space within 5 ft of ${m.name} for ${r.name} to land in, so ${r.name} stays on. The DM places ${r.name}${prone ? ' (Prone)' : ''} if room is made.` });
    return false;
  }
  const zonesBefore = snapshot(s);
  unride(s, r, m);
  r.pos = { ...spot.p };
  ev.push(offEvent(r, m.id, why, prone ? { fell: true } : {}));
  lowFloorNote(s, r, r.pos, ev, 'Mounted combat');                       // a party rider's space is judged on what players are sent (world.js `overFor`, DEBT W111)
  if (prone) { if (up(r)) condition(s, r, 'prone', ev); else r.cond.prone = {}; }
  entered(s, ev, KIT, zonesBefore);
  lookAround(s, ev, [r]);
  floorNote(s, ev, r, prone ? `fell off ${m.name} and was set down, Prone,` : `could no longer ride ${m.name} and was set down`, known);
  return true;
}
// One creature of a pair teleports (SRD 5.2.1 "Teleportation", 34458-34461: "If you're touching another creature when
// you teleport, that creature doesn't teleport with you unless the teleportation effect says otherwise."), so the ride
// ends. Called before it goes; `after` is run once it has, and says where the rider is.
export function teleportApart(s, t, ev) {
  const m = mountOf(s, t), r = m ? t : riderOf(s, t);
  if (!r) return null;
  const mount = m ?? t;
  unride(s, r, mount);
  return () => { ev.push(offEvent(r, mount.id, 'teleport')); if (r !== t) drop(s, r, ev); };
}
// After every action (from settleBonds): the pairs are kept whole, and what the SRD says about falling off is done.
// - A mount gone (vanished, dismissed, removed) or dead: its rider is down from it where it stands (`gone`), and falls
//   if that is in the air (a flying mount's rider).
// - The two not on one anchor (the DM set one down elsewhere): the ride ends (`apart`) and the DM is told; a rider left
//   in the air falls.
// - A rider or mount knocked Prone ("While mounted, you must make the same save if you're knocked Prone or the mount
//   is"): the DC 10 Dexterity save once (`riding.told` until neither is Prone); on a failure the rider falls off, Prone
//   (`fell`, why `prone`). A rider at 0 Hit Points is Unconscious and Prone, so it fails the save and falls.
// - A rider no longer smaller than its mount (one grew or shrank): it can't be carried any more (SRD 2101-2103: "at
//   least one size larger"), so it is set down beside it, on its feet (why `size`).
// The rider's footprint follows the mount's size.
export function settleRiders(s, ev) {
  for (const e of Object.values(s.entities)) if (e.riding) settleRide(s, e, ev);
  for (const m of Object.values(s.entities)) if (m.rider !== undefined && !(typeof m.rider === 'string' && s.entities[m.rider]?.riding?.on === m.id)) delete m.rider;
}
export function settleRide(s, e, ev) {
  if (!e.riding) return;
  const id = e.riding.on, m = typeof id === 'string' && Object.hasOwn(s.entities, id) ? s.entities[id] : null;
  const whole = !!m && m.rider === e.id && !m.vanished && !m.dead && !e.dead && !e.vanished;
  const split = whole && (m.pos.q !== e.pos.q || m.pos.r !== e.pos.r || (m.pos.z ?? 0) !== (e.pos.z ?? 0));
  if (!whole || split) {
    unride(s, e, m);
    ev.push(offEvent(e, id, split ? 'apart' : 'gone'));
    if (split) ev.push({ type: 'manual', actor: null, name: 'Mounted combat', partial: true,
      text: `${e.name} and ${m.name} were set down apart, so ${e.name} is no longer riding. If ${e.name} should have stayed on, the DM mounts ${e.name} again.` });
    drop(s, e, ev);
    return;
  }
  if (e.riding.size !== m.size && SIZES[m.size]) e.riding.size = m.size;
  // Bonded to take commands while ridden: no longer a controlled mount (fix round 1, M3), so the ride says so.
  if (e.riding.controlled && m.bond?.orders === 'command') {
    e.riding.controlled = false;
    if (s.encounter?.budget?.mount && current(s) === e.id) delete s.encounter.budget.mount;
  }
  if (rank(m) < rank(e) + 1) { if (!e.riding.cramped) { if (!putOff(s, e, m, 'size', ev, false)) e.riding.cramped = true; } return; }
  if (e.riding.cramped) delete e.riding.cramped;
  // `told` says which knock-downs have been saved against: 'r' the rider's, 'm' the mount's (true, from C6a saves: both).
  // A new one, of the other, is saved against again (fix round 1 of #363, L2).
  const now = `${e.cond?.prone ? 'r' : ''}${m.cond?.prone ? 'm' : ''}`, had = e.riding.told === true ? 'rm' : typeof e.riding.told === 'string' ? e.riding.told : '';
  if ([...now].some((c) => !had.includes(c))) {
    e.riding.told = now;
    if (hiddenMount(s, e, m)) rideNote(e, m, now, ev);
    else if (hiddenRider(s, e, m)) riderNote(e, m, now, ev);                         // the other way about (#1489, DEBT T255 (1))
    else if (!staysOn(s, e, ev)) putOff(s, e, m, 'prone', ev, true);
  } else if (!now && e.riding.told !== undefined) delete e.riding.told;
  else if (now && e.riding.told !== true && now !== had) e.riding.told = now;
}

// A rider the party knows of on a mount it does not know of (#1486, DEBT T253 (1)): with no mount there nothing would be rolled, so the save to stay on is not rolled either, and the rider stays on.
// The DM alone is told that by the rules it saves or falls off (`manual`, partial, no dice); players are sent neither the `save` nor the fall.
const hiddenMount = (s, e, m) => withPartyView(s, () => !unknown(s, e) && unknown(s, m));
// The mount the party knows of and a rider on it that it does not (#1487, DEBT T254): the forced move of the mount (`push`) rolls the rider's save to stay on for a creature players cannot see, which moves the table's dice
// and, on a failure, puts the rider off beside the mount. Nothing is rolled instead and the rider is carried along; the DM alone is told (`manual`, partial, no dice).
const hiddenRider = (s, r, m) => withPartyView(s, () => unknown(s, r) && !unknown(s, m));
function pushNote(r, m, feet, dir, ev) {
  ev.push({ type: 'manual', actor: r.id, name: 'Mounted combat', partial: true,
    text: `${m.name} is ${dir === 'toward' ? 'pulled' : 'pushed'} ${feet} ft while ${r.name} rides it, which the party does not know of: by the rules ${r.name} makes a DC 10 Dexterity saving throw first, and on a failure falls off, landing Prone in an unoccupied space within 5 feet of where ${m.name} stood. The engine rolled nothing and carried ${r.name} along, as if ${r.name} were not there, so the players learn nothing; the DM rolls the save and moves ${r.name} off if it fails.` });
}
function rideNote(e, m, now, ev) {
  const who = now === 'm' ? m.name : now === 'r' ? e.name : `${e.name} and ${m.name}`;
  ev.push({ type: 'manual', actor: e.id, name: 'Mounted combat', partial: true,
    text: `${who} ${now === 'rm' ? 'are' : 'is'} knocked Prone while ${e.name} rides ${m.name}, which the party does not know of: by the rules ${e.name} makes a DC 10 Dexterity saving throw or falls off, landing Prone in an unoccupied space within 5 feet of ${m.name}. The engine rolled nothing and left ${e.name} on, as if ${m.name} were not there, so the players learn nothing; the DM rolls the save and moves ${e.name} off if it fails.` });
}
// A mount the party knows of, knocked Prone (or its rider knocked Prone), carrying a rider the party does not know of (#1489, DEBT T255 (1); `hiddenRider`, as `push` reads it): with no rider there nothing would be
// rolled, so the save to stay on is not rolled either, and the rider stays on; a fall would also find a creature the party does not know of in the space it lands in. The DM alone is told (`manual`, partial, no dice).
function riderNote(e, m, now, ev) {
  const who = now === 'm' ? m.name : now === 'r' ? e.name : `${e.name} and ${m.name}`;
  ev.push({ type: 'manual', actor: e.id, name: 'Mounted combat', partial: true,
    text: `${who} ${now === 'rm' ? 'are' : 'is'} knocked Prone while ${e.name} rides ${m.name}, and the party does not know of ${e.name}: by the rules ${e.name} makes a DC 10 Dexterity saving throw or falls off, landing Prone in an unoccupied space within 5 feet of ${m.name}. The engine rolled nothing and left ${e.name} on, as if ${e.name} were not there, so the players learn nothing; the DM rolls the save and moves ${e.name} off if it fails.` });
}

// ---------- stepping away (docs/specs/table-ui.md, "E20: stepping away") ----------

// The turn of a creature set aside, played for it: the Dodge action if it can still take an action,
// and it stays where it is. Ends the turn. False if the fight ended.
export function awayTurn(s, e, ev) {
  const b = s.encounter.budget;
  if (b.action > 0 && !incapacitated(e)) {
    b.action--; e.cond.dodging = {};
    ev.push({ type: 'std', id: e.id, action: 'Dodge' });
  }
  ev.push({ type: 'awayTurn', id: e.id, how: 'dodge', round: s.encounter.round });
  return finishTurn(s, e, ev);
}

// ---------- damage and attacks ----------

// `amount` is a number of `dtype` damage, or a list of { amount, type } parts that land together
// (one hit that does slashing and fire): each part is resisted on its own and logged on its own,
// but the creature takes them as one instance of damage, so a dying creature fails one death
// save for it (two on a critical hit), and Concentration is tested once, against the total.
// Temporary Hit Points are lost first (SRD); `raw` (the DM setting Hit Points) leaves them alone.
// `cut` is a reaction that cuts this damage (Uncanny Dodge: { half }, Deflect Attacks: { less }),
// taken with the other adjustments, before Resistance (SRD "Order of Application").
// `pierce`: the damage ignores Resistance and Immunity (Overchannel's Necrotic damage to its caster).
// `source`: what dealt it, where the engine knows: `{ weapon, magical }`, the attack was made with a weapon and was magical (a spell, or a magic weapon). A `damage.taken` modifier whose
// `when` asks `attack.weapon` or `attack.nonmagical` (Blade Ward, Investiture of Stone) applies only to damage whose source says so; damage with no source is judged by neither.
// `chain`: the creatures a Warding Bond's share has been dealt through (`share`), so that a share is not dealt back round to one of them.
export function damage(s, t, amount, dtype, ev, o = {}) {
  if (t.dead) return;
  if (!o.raw) bondHolds(s, ev, t);                         // a Warding Bond whose caster is down or too far away ends before it gives Resistance
  const landed = [];
  const r = hurt(s, t, amount, dtype, ev, o, landed);
  // A foe hurt in a fight whose order it is not in (it stands beyond the arena, say) is still a foe of that fight: it holds a won fight open while it stands (#2057; encounter.js `standingOut`).
  if (!o.raw && s.encounter && t.side === 'foe' && landed.some((p) => p.amount > 0) && !inFight(s, t.id) && !s.encounter.hurt?.includes(t.id)) (s.encounter.hurt ??= []).push(t.id);
  if (!o.raw && landed.length) share(s, t, landed, ev, o.chain);
  return r;
}

// Each damage part that landed on the warded creature `t` is dealt to the caster of its bond, of the same type, as one instance; the caster's own defences apply. Magical, from no attack, no save and no creature (`by`), so no Reaction is
// asked and no rider or ward is touched. Nothing is dealt to a caster already in the chain, so a ring of bonds does not run round. A caster the share brings to 0 Hit Points ends the bond.
function share(s, t, landed, ev, chain) {
  const parts = landed.filter((p) => p.amount > 0).map((p) => ({ amount: p.amount, type: p.type }));
  if (!parts.length) return;
  const { mirror: list } = modifiers(s, t, 'damage.taken', { target: t });
  for (const b of list) {
    const c = s.entities[b.by], seen = chain ?? [t.id];
    if (!c || c.dead || seen.includes(c.id)) continue;
    const fx = effectsOf(s).find((x) => x.id === b.fx);
    if (!fx) continue;
    if (c.hp <= 0) { endEffect(s, ev, fx, `${c.name} is at 0 Hit Points`); continue; }
    if (!c.pos || !t.pos) { ev.push({ type: 'manual', actor: c.id, name: b.name, partial: true, text: `${t.name} took damage and ${c.name} takes the same: ${parts.map((p) => `${p.amount} ${p.type}`).join(' and ')}. The engine cannot measure ${b.within} feet with no place on the map, so the DM applies it.` }); continue; }
    if (apart(s, c, t) * FT > b.within) { endEffect(s, ev, fx, `${c.name} and ${t.name} are more than ${b.within} feet apart`); continue; }
    ev.push({ type: 'note', id: c.id, actor: t.id, text: `${b.name}: ${c.name} takes the same damage as ${t.name}` });
    damage(s, c, parts, null, ev, { source: { weapon: false, magical: true }, chain: [...seen, c.id] });
    if (c.hp <= 0 && effectsOf(s).includes(fx)) endEffect(s, ev, fx, `${c.name} is at 0 Hit Points`);
  }
}

function hurt(s, t, amount, dtype, ev, { crit = false, raw = false, cut = null, pierce = false, source = null } = {}, landed = []) {
  if (t.dead) return;                                      // a dart or ray that lands after an earlier one killed it (Magic Missile's darts strike together): nothing left to hurt
  const parts = Array.isArray(amount) ? amount : [{ amount, type: dtype }];
  // The mark of a rider on a hit (`dhit:<attacker>:<target>`, set where the attack is rolled) is taken here whatever comes of the damage; `riding` says it was there.
  const hitBy = parts.find((p) => typeof p.by === 'string' && p.hit === true)?.by, markKey = hitBy ? `dhit:${hitBy}:${t.id}` : null;
  const riding = !!(markKey && s.encounter?.flags[markKey]);
  if (markKey && s.encounter) delete s.encounter.flags[markKey];
  // A Reaction spell cast for damage of some types taken (Absorb Elements): its Resistance is in force before the damage is worked out.
  if (!pierce && !raw) absorbAgainst(s, t, parts, ev);
  const m = modifiers(s, t, 'damage.taken', { target: t, ...(source ?? {}) });
  // A Reaction that gives Resistance to the damage being taken (Superior Hunter's Defense): the type it resists now.
  const braced = pierce || raw ? null : braceAgainst(s, t, parts, m, ev);     // not a DM setting Hit Points (`raw`)
  // A familiar's master's Reaction that gives it Resistance to this damage (Investment of the Chain Master; C9c).
  const warded = pierce || raw ? false : wardFor(s, t, parts, m, ev);
  // A Reaction that reduces any damage being taken (Stone's Endurance; docs/specs/species.md, S10), where no reaction to the hit has cut it already.
  if (!cut && !pierce && !raw) cut = lessenDamage(s, t, parts, ev);
  const dying = t.hp <= 0, before = t.hp;
  // Amounts added to or taken off the damage (the Resistance cantrip's 1d4) come first, then
  // Resistance and Vulnerability (SRD "Order of Application"). Each applies once to the
  // instance, on its first part of a type it names; one marked `once` at most once a turn.
  const adjust = parts.map(() => 0), noted = parts.map(() => []);
  for (const x of m.taken) {
    const i = parts.findIndex((p) => p.amount > 0 && (!x.types || x.types.includes(p.type)));
    if (i < 0) continue;
    const flag = `once:${x.key}`;
    if (x.once && s.encounter?.flags[flag]) continue;
    if (x.once && s.encounter) s.encounter.flags[flag] = true;
    const r = typeof x.value === 'string' ? rollDice(s, [{ dice: x.value, name: x.name }]).total : x.value;
    adjust[i] += r; noted[i].push({ name: x.name, ...(typeof x.value === 'string' ? { dice: x.value } : {}), roll: r });
  }
  const base = parts.map((p, i) => Math.max(0, p.amount + adjust[i]));
  if (cut) {
    const all = base.reduce((a, n) => a + n, 0);
    let less = cut.half ? all - Math.floor(all / 2) : Math.min(all, cut.less);
    for (let i = 0; i < base.length && less > 0; i++) { const n = Math.min(base[i], less); base[i] -= n; less -= n; if (n) noted[i].push({ name: cut.name, roll: -n }); }
  }
  let total = 0, lost = 0;
  const firstEvent = ev.length;
  for (const [pi, p] of parts.entries()) {
    const applies = (fromModifiers, own) => fromModifiers === true || fromModifiers.includes(p.type) || own.includes(p.type);
    // SRD order: Resistance (halved, rounded down), then Vulnerability (doubled); each counts once.
    const resisted = !pierce && (applies(m.resist, t.resist) || p.type === braced || (warded && DAMAGE_TYPES.includes(p.type)) || (p.type === 'fire' && submerged(s, t))), vulnerable = applies(m.vulnerable, t.vuln);
    let n = base[pi];
    if (!pierce && (applies(m.immune, t.immune) || (p.type === 'thunder' && silentAll(s, t)))) n = 0;       // Silence: entirely inside the sphere
    else { if (resisted) n = Math.floor(n / 2); if (vulnerable) n *= 2; }
    const ref = cut ? base[pi] : p.amount;                 // after a reaction's cut, Resistance is judged against what was left
    const note = n === 0 && ref > 0 ? 'immune' : resisted && vulnerable && ref > 0 ? 'resisted and vulnerable' : n < ref ? 'resisted' : n > ref ? 'vulnerable' : undefined;
    total += n;
    landed.push({ amount: n, type: p.type });
    const soak = raw ? 0 : Math.min(t.tempHp ?? 0, n);
    if (soak) t.tempHp -= soak;
    lost += n - soak;
    if (!dying) t.hp = Math.max(0, t.hp - (n - soak));
    ev.push({ type: 'damage', target: t.id, amount: n, dtype: p.type, ...(p.spell ? { from: p.from } : {}), hp: dying ? 0 : t.hp, note, ...(noted[pi].length ? { adjusted: noted[pi] } : {}), ...(soak ? { temp: soak, tempHp: t.tempHp } : {}), ...rolledOf(p, n) });
  }
  // A whole form (Polymorph) ends on the creature when its Temporary Hit Points are gone, whoever gave them last: what is left of the damage has gone on to its real Hit Points above, as the rule for Temporary Hit Points says.
  const poly = t.form?.whole === true && !(t.tempHp > 0) ? effectsOf(s).find((x) => x.id === t.form.fx) : null;
  if (poly) endEffect(s, ev, poly, `${t.name} has no Temporary Hit Points left`);
  if (t.tempFx && !(t.tempHp > 0)) delete t.tempFx;
  const dealtBy = parts.find((p) => typeof p.by === 'string')?.by ?? null;
  if (total > 0 && dealtBy !== null) { endWards(s, ev, dealtBy, `${s.entities[dealtBy]?.name ?? 'The warded creature'} dealt damage`); endActs(s, ev, dealtBy, `${s.entities[dealtBy]?.name ?? 'The creature'} dealt damage`); }        // Sanctuary: the warded creature deals damage
  if (total > 0) damaged(s, ev, t, dealtBy, KIT);      // "until it takes any damage" (Turn Undead); a save on damage (Dominate Monster)
  // Death Ward (a modifier on `hp.zero`): the creature would drop to 0 Hit Points and drops to 1 instead, however much the damage was, and the
  // use ends the ward. Not when the DM sets its Hit Points (`raw`). It comes before Relentless Rage: the creature never reaches 0.
  // Every damage event of this hit says `hp: 0` (several damage parts in one hit each put the target at 0), so each is patched to the 1 it was left at.
  if (!dying && !raw && before > 0 && t.hp <= 0 && warded0(s, t, ev)) for (let i = firstEvent; i < ev.length; i++) if (ev[i].type === 'damage' && ev[i].target === t.id && ev[i].hp === 0) ev[i].hp = t.hp;
  // Relentless Rage: dropping to 0 Hit Points without dying outright while raging, a Constitution save keeps it up.
  if (!dying && t.hp <= 0 && lost - before < t.maxHp) relentless(s, t, ev);
  if (dying) {                                            // already dying
    if (total > 0) { t.death.f += crit ? 2 : 1; delete t.cond.stable; if (t.death.f >= 3 || total >= t.maxHp) { t.dead = true; died(s, t); } }   // as much as the maximum kills outright
    if (t.dead) { ev.push({ type: 'died', id: t.id }); sourceDied(s, ev, t); }
    return;
  }
  if (t.hp > 0) {
    if (!(total > 0)) return undefined;
    const kept = concentrationCheck(s, ev, t, total, KIT);
    // Taking damage from a creature it can see may set off a reaction (Hellish Rebuke).
    const by = parts.find((p) => typeof p.by === 'string')?.by;
    // A rider on the hit that dealt this damage (species.md, S9), before anything else answers it.
    if (by && parts.some((p) => p.hit === true)) { if (riding) hitRiders(s, s.entities[by], t, ev, crit); }
    if (by && t.hp > 0 && !t.dead && !strikeSource(s, t, s.entities[by], ev)) reactAgainst(s, t, s.entities[by], 'damaged', ev, `${t.name} takes damage from ${s.entities[by]?.name ?? 'someone'}.`);
    return kept;
  }
  if (t.kind === 'pc' && lost - before < t.maxHp) {       // otherwise: instant death from massive damage
    t.cond.unconscious = {}; t.cond.prone = {}; t.death = { s: 0, f: 0 };
    ev.push({ type: 'down', id: t.id });
    dropHeld(s, t, ev);                                   // unconscious: it drops what it holds (docs/specs/hands.md, Decision 5)
  } else { t.dead = true; died(s, t); ev.push({ type: 'died', id: t.id }); }
  concentrationLost(s, ev, t, `${t.name} went down`);
}

// A Reaction spell with `reaction: { on: 'damaged', of: [types] }` (#1048, Absorb Elements): its creature is about to take damage of one of those types, from any source it need not see, and may
// cast the spell on itself for a slot first. Its instruction decides, or its player when it says `ask`; the type taken is the spell's chosen damage type, so its Resistance (and the die it adds to the
// next melee hit) are of that type. Damage of more than one of its types at once is the player's pick: the DM is told and nothing is cast. A creature with no free Reaction, no slot, or that
// is Incapacitated casts nothing. Returns true when it was cast.
function absorbAgainst(s, t, parts, ev) {
  if (t.object || t.dead || !canReact(t) || !parts.some((p) => p.amount > 0)) return false;
  for (const r of reactionsOf(t)) {
    if (r.kind !== 'spell' || r.on !== 'damaged' || !r.of) continue;
    const types = [...new Set(parts.filter((p) => p.amount > 0 && r.of.includes(p.type)).map((p) => p.type))];
    if (!types.length) continue;
    const w = instruction(t, r);
    if (w === 'never') continue;
    const sp = SPELLS[r.id], slots = slotsFor(s, t, sp);
    if (!slots.length) continue;
    if (types.length > 1) { ev.push({ type: 'manual', actor: t.id, name: r.name, partial: true, text: `${t.name} takes ${types.join(' and ')} damage at once. ${r.name} takes one type, which the player picks; if cast, the DM applies it and spends the Reaction and the slot.` }); continue; }
    let slot = slots[0];
    if (w === 'ask') {
      const a = ask(s, t, { trigger: 'damaged', dtype: types[0] }, [spellOffer(r, slots)]);
      if (a === null) { tellDM(t, r, `${t.name} takes ${types[0]} damage.`, ev); continue; }
      if (a.take !== r.id) continue;
      slot = a.slot ?? slot;
    }
    castReaction(s, t, sp, slot, 'damaged', null, ev, [t.id], types[0]);
    return true;
  }
  return false;
}

// A feature reaction `{ on: 'damaged', within, effects }` (species.md, S10: Storm's Thunder): `t` took damage from `e`, a creature within `within` feet, and may take
// its Reaction and spend a use of the feature to run the steps on `e`. Its instruction decides. A party creature never answers a creature the party does not know of
// (`unknown`: one the DM has hidden, one in a place not yet revealed), as for every reaction; nothing else is asked of sight or of sides: the rule says "a creature".
// Returns true if it was taken.
function strikeSource(s, t, e, ev) {
  if (!canReact(t) || t.object || !e || e.object || e.dead || e.id === t.id) return false;
  if (t.side === 'party' && unknown(s, e)) return false;
  for (const r of reactionsOf(t)) {
    if (r.kind !== 'feature' || r.on !== 'damaged' || !Array.isArray(r.reaction.effects) || !((t.uses?.[r.id] ?? 0) > 0)) continue;
    if (!(Number.isInteger(r.reaction.within) && apart(s, t, e) * FT <= r.reaction.within)) continue;
    const w = instruction(t, r);
    if (w === 'never') continue;
    if (w === 'ask') {
      const a = ask(s, t, { trigger: 'damaged', by: e.id }, [{ reaction: r.id, name: r.name }]);
      if (a === null) { tellDM(t, r, `${t.name} takes damage from ${e.name}.`, ev); continue; }
      if (a.take !== r.id) return false;
    }
    t.reactionUsed = true;
    t.uses[r.id]--;
    ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'damaged', against: e.id });
    runOn(s, t, e, r.name, r.reaction.effects, ev);
    return true;
  }
  return false;
}
// The steps of a feature run on one creature, from inside whatever is going on (a hit's damage): a bound effect holds what lasts (a Speed lowered until a turn starts).
// `crit`: the hit they ride on was a critical hit, so their damage dice are rolled twice, as the attack's own are (the frame says so, as a step under an attack's hit does).
function runOn(s, actor, target, name, effects, ev, crit = false) {
  const steps = structuredClone(effects), depth = s.stack?.length ?? 0, fx = boundEffect(s, name, actor.id, steps);
  const st = actor.castAbil ? spellStats(actor, s) : null, src = { name, ...(st ? { dc: st.dc, attack: st.attack } : {}), ...(fx ? { fx: fx.id } : {}) };
  if (crit) (s.stack ??= []).push({ kind: 'seq', steps, path: '', i: 0, actor: actor.id, n: 0, target: target.id, src, shared: null, told: {}, crit: true });
  else begin(s, { steps, actor: actor.id, targets: [target.id], src });
  run(s, ev, KIT, depth);
  if (fx?.bound) settle(s, ev, fx, [target]);
}

// A rider on a hit (species.md, S9; `action.after: 'damagingHit'`: Fire's Burn, Frost's Chill, Hill's Tumble): `e` hit `t` with an attack roll and dealt damage to it.
// Each such feature of `e` whose standing instruction is `always` (reactions.js; `never` until set) and that has a use left spends one, and its steps run on `t`, once
// for the hit (the mark `dhit:` is put where the attack is rolled and taken here), in a fight, as often as uses allow. A creature larger than the action's `largest`
// is not one it works on: nothing is spent. Nothing runs on a creature the hit put down.
function hitRiders(s, e, t, ev, crit = false) {
  // (The mark is taken at the top of `damage`, on every path, so it never outlives the hit's damage.)
  const enc = s.encounter;
  if (!enc || !e || e.object) return;
  if (e.dead || !(e.hp > 0) || incapacitated(e) || t.dead || !(t.hp > 0)) return;
  for (const r of reactionsOf(e)) {
    if (r.on !== 'damagingHit' || instruction(e, r) !== 'always') continue;
    const f = (e.feats ?? []).find((x) => x.id === r.id), a = f?.action;
    if (!a || !Array.isArray(a.effects) || !a.effects.length) continue;
    const pool = a.cost?.resource ?? f.id, n = a.cost?.n ?? 1;
    if (!((e.uses?.[pool] ?? 0) >= n)) continue;
    const most = a.largest;
    if (most !== undefined && rank(t) > rank({ size: most })) continue;
    e.uses[pool] -= n;
    ev.push({ type: 'std', id: e.id, action: f.name });
    runOn(s, e, t, f.name, a.effects, ev, crit);
    if (f.tier !== 'auto') ev.push({ type: 'manual', actor: e.id, name: f.name, text: f.text, partial: true });
    if (t.dead || !(t.hp > 0)) return;
  }
}

// A creature with `relentless` (Relentless Rage) has dropped to 0 Hit Points while the feature it
// names has its effect going: a Constitution save, DC `dc` plus `step` for each use since its last
// rest (counted in its `uses` under the feature's id; rests.js clears it), and on a success its Hit
// Points become `hp`.
// Then, if it is still at 0, a feature with `endure` (docs/specs/species.md, S7: Relentless Endurance) and a use left spends one: no effect need be going
// and no save is made, and its Hit Points become `hp`. It is a rule, not a choice asked: dropping to 1 Hit Point is never worse than 0. With no use left it does nothing.
function relentless(s, t, ev) {
  relentlessSave(s, t, ev);
  if (t.hp > 0) return;
  const g = (t.feats ?? []).find((x) => x.endure && x.uses && (t.uses?.[x.id] ?? 0) > 0);
  if (!g || !Number.isInteger(g.endure.hp) || g.endure.hp < 1) return;
  t.uses[g.id]--;
  t.hp = Math.min(t.maxHp, g.endure.hp);
  ev.push({ type: 'std', id: t.id, action: g.name });
  ev.push({ type: 'heal', target: t.id, amount: t.hp, hp: t.hp });
}
function relentlessSave(s, t, ev) {
  const f = (t.feats ?? []).find((x) => x.relentless);
  if (!f || !effectsOf(s).some((fx) => fx.source === t.id && fx.feature === f.relentless.while)) return;
  const r = f.relentless, n = t.uses?.[f.id] ?? 0, dc = r.dc + r.step * n;
  (t.uses ??= {})[f.id] = n + 1;
  const { used, ...sv } = savingThrow(s, t, 'con', dc, null, null, null, null, ev, null, false);
  const saved = { type: 'save', id: t.id, abil: 'con', dc, ...sv, against: f.name, ...srcOf(s, t.id) };
  ev.push(saved);
  useUp(s, ev, used ?? []);
  resistFailure(s, t, sv, { matters: true }, ev, saved);                // Legendary Resistance (rolls.js): it would go down
  if (!sv.success) return;
  t.hp = Math.min(t.maxHp, r.hp);
  ev.push({ type: 'std', id: t.id, action: f.name });
  ev.push({ type: 'heal', target: t.id, amount: t.hp, hp: t.hp });
}

// Heavy lives in weapons.js (the AI asks it too); re-exported here for the importers that had it from this module.
export { heavyWeak };

// ---------- the roll of an attacker the party does not know of (#1483, DEBT T249 (1)) ----------
// Where the party knows of the attacker, a creature it does not know of is not counted for the roll (rolls.js: `closeFoes`, the test lent to modifiers.js, `knownCover`). An attacker the party does not know of
// for another reason than the Hide action (out of everyone's sight under `los` or `light`: in the dark, behind a wall) rolled on the real state, also against a target the party knows of: players are not sent
// its `attack` event, but a second such creature changed how many d20s were drawn (an archer in the dark shooting the party's wizard, with a creature beside the archer: one die for two; a wolf out of sight
// biting a creature the party sees, with a second wolf beside it: two for one), so every roll after it, and whether the target was hit. Now such a roll is read from the state with the other creatures the
// party does not know of left out (`lurkersFor` says which; the attacker, the target, a familiar that delivers the touch and what rides or carries either stay): the roll, its dice and its `attack` event are
// those of the same table with none of them there. What they give by the rules is worked out beside it, on the real state, and the DM alone is told where it could have changed the roll, with the notes a
// known attacker's roll gets (`closeNote`, `packNote`: `close` and `hidden` are handed back as `rollMode` hands them); where the creatures take a reason away instead (`odd`), with a note of its own.
// Where the party does not know of the target either, the real state as before; an attacker unknown only because it took the Hide action is rolls.js `onceRolled`'s. No die is drawn here, and the state is
// not changed: the copies are shallow, and are made only where such a creature is on the table.
const MODE_WORDS = { adv: 'Advantage', dis: 'Disadvantage', normal: 'a normal roll' };
const CLOSE = 'enemy within 5 ft';
const beyond = (all, own) => { const left = [...own]; return all.filter((r) => { const i = left.indexOf(r); if (i >= 0) { left.splice(i, 1); return false; } return true; }); };
function lurkersFor(s, e, t, v) {
  if (e.object || t.object || e.side === 'party' || !s.map || !e.id || !Object.hasOwn(s.entities, e.id)) return null;
  return withPartyView(s, () => {
    if (!unknown(s, e) || unknown(s, t)) return null;
    const tied = new Set([e.id, t.id, v?.id, e.riding?.on, e.rider, t.riding?.on, t.rider]);
    const out = Object.values(s.entities).filter((o) => !o.object && !tied.has(o.id) && unknown(s, o));
    if (!out.length) return null;
    if (e.hiding) { const { hiding, ...shown_ } = e; if (!unknown({ ...s, entities: { ...s.entities, [e.id]: shown_ } }, shown_)) return null; }      // hiding, and known but for that: `onceRolled` (rolls.js) reads its roll
    return out;
  });
}
// Sneak Attack's ally beside the target, for such a roll: the creatures left out of it are not counted (rolls.js `flankers` counts every creature for an attacker the party does not know of), and where one
// of them would have given Sneak Attack it is handed back as `lost`, as for a known attacker, for the DM's note (`sneakNote`).
function flankAlone(s, e, t, lurk) {
  const known = flankers(s, e, t, living(s).filter((o) => !lurk.includes(o)));
  if (known.flank) return known;
  const lost = lurk.filter((o) => flankers(s, e, t, living(s).filter((x) => x === o)).flank);
  return { flank: false, lost: lost.length ? lost : null };
}
function rollAlone(s, lurk, from, t, atk) {
  const gone = new Set(lurk), without = (keep) => ({ ...s, entities: Object.fromEntries(Object.entries(s.entities).filter(([, o]) => o === keep || !gone.has(o))) });
  const m = rollMode(without(null), from, t, atk), all = rollMode(s, from, t, atk);
  const more = (r) => ({ adv: beyond(r.adv, m.adv), dis: beyond(r.dis, m.dis) }), d = more(all);
  if (beyond(m.adv, all.adv).length || beyond(m.dis, all.dis).length) return { ...m, odd: { adv: all.adv, dis: all.dis, own: { adv: m.adv, dis: m.dis }, by: lurk.filter((o) => !o.dead || o.light) } };      // they take a reason away (a light one of them carries)
  if (!d.adv.length && !d.dis.length) return m;
  // Who gave it: each one that gives something of it put back alone; where it takes several together, all of them.
  const by = [], near = [];
  for (const o of lurk) {
    const x = more(rollMode(without(o), from, t, atk));
    if (x.dis.includes(CLOSE)) near.push(o);
    if (x.adv.length || x.dis.some((r) => r !== CLOSE)) by.push(o);
  }
  const close = d.dis.includes(CLOSE) ? (near.length ? near : lurk) : null;
  if (close) d.dis.splice(d.dis.indexOf(CLOSE), 1);
  return { ...m, close, hidden: d.adv.length || d.dis.length ? { ...d, by: by.length ? by : lurk } : null };
}

// A choice asked at a creature's attack roll (#2338) also says whom the roll is at and whether it hits as it stands, so the card can (view-events.js sends both only where the party knows of the target).
// `hits(d20)` is the attack's own test of the d20 the question names; what answers a hit (Shield, Mirror Image) comes after. `attack` is the weapon or spell rolled with, by its name (#2343).
function aimed(t, hits, run, attack) {
  try { return run(); } catch (err) {
    if (err instanceof Pause && err.ask.trigger === 'reroll' && Number.isInteger(err.ask.rolled) && !t.object) Object.assign(err.ask, { target: t.id, hit: hits(err.ask.rolled), attack });
    throw err;
  }
}
// The d20 part of an attack: roll, compare with Armor Class, record it. Returns { hit, crit, mode }.
// `forgo`: the attacker gives up any Advantage on this roll (Brutal Strike).
// `keepHidden`: the attack does not end its hiding yet (Stealth Attack; resolveAttack decides).
// `atk.via`: a touch spell its caster's familiar delivers (casting.js, `deliver`; stage C5c). The caster makes the
// attack roll, with its own bonus, conditions and senses, but the touch is made from the familiar's space: distance,
// cover and what can be seen are worked out as if the caster stood there with the familiar's size.
function rollToHit(s, e, t, atk, ev, extra = {}, { forgo = false, keepHidden = false } = {}) {
  // An attack with no bonus the engine can read (a spell attack in a creature's action has none: #421) is not rolled: a total that is not a
  // number would be neither a hit nor a miss. The DM is told, and nothing is spent or changed but the attack itself.
  if (!Number.isFinite(atk.bonus)) {
    ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: `${atk.name} has no attack bonus the engine can use, so the roll was not made. The DM rolls it and says whether it hits ${t.name}.` });
    return { hit: false, crit: false, mode: 'normal' };
  }
  const v = typeof atk.via === 'string' && Object.hasOwn(s.entities, atk.via) ? s.entities[atk.via] : null;
  const from = v ? { ...e, pos: v.pos, size: v.size } : e;
  // An attacker the party does not know of, against a target it knows of, rolls as if the other creatures the party does not know of were not there (#1483, DEBT T249 (1); `lurkersFor`, `rollAlone` below).
  const asRolled = extra.opportunity ? { ...atk, opportunity: true } : atk, lurk = lurkersFor(s, e, t, v);
  let { mode, adv, dis, miss, add, dice, crit: sureCrit, used, close, hidden, odd = null } = lurk ? rollAlone(s, lurk, from, t, asRolled) : rollMode(s, from, t, asRolled);
  // SRD "Weapon Mastery": a weapon the wielder lacks proficiency with gives no mastery property. The engine applies no mastery property to any
  // weapon (DEBT T60), so there is nothing to withhold; a holder of the feature is told once a fight, so the DM does not apply it by hand.
  if (atk.untrained && e.feats?.some((f) => f.id === 'weapon-mastery') && CONTENT.weapons[atk.weapon]?.mastery && s.encounter && !s.encounter.flags[`nomastery:${e.id}:${atk.weapon}`]) {
    s.encounter.flags[`nomastery:${e.id}:${atk.weapon}`] = true;
    ev.push({ type: 'manual', actor: e.id, name: 'Weapon Mastery', partial: true, text: `${e.name} is not proficient with the ${CONTENT.weapons[atk.weapon].name}, so it has no Weapon Mastery property (${CONTENT.weapons[atk.weapon].mastery}) and the attack adds no Proficiency Bonus. The DM applies no mastery effect for it.` });
  }
  // Wind Wall (zone.wind): an ordinary projectile whose line crosses the wall below its top is deflected upward and misses automatically, as one under water beyond its normal range does: no roll can hit it, a natural 20 included.
  if (!miss) miss = windMiss(s, from, t, atk, ev);
  const heavy = heavyWeak(from, atk);
  if (heavy) { dis = [...dis, heavy]; mode = adv.length && !dis.length ? 'adv' : dis.length && !adv.length ? 'dis' : 'normal'; }
  // `advantageIf` (a creature's attack step: "with Advantage if the target is Grappled by it"): Advantage when every tag holds; a tag the
  // engine cannot judge leaves the roll without it and tells the DM.
  if (atk.advantageIf?.length) {
    const held = atk.advantageIf.map((tag) => judge(tag, { attacker: from, target: t }, s));
    if (held.includes(null)) ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: `${atk.name} has Advantage on the attack roll against ${t.name} if "${atk.advantageIf.join('", "')}", which the engine cannot judge. The DM decides.` });
    else if (held.every(Boolean)) { adv = [...adv, atk.advantageIf.length === 1 && atk.advantageIf[0] === 'target.grappledBySelf' ? `${t.name} is Grappled by ${e.name}` : `${atk.name}'s own Advantage`]; mode = dis.length ? 'normal' : 'adv'; }
  }
  const had = adv;                                                                       // the Advantage the roll had before any was forgone
  if (forgo && mode === 'adv') { mode = 'normal'; adv = []; }
  // What the mode is by the rules, with the creatures the party does not know of counted (rolls.js `packNote`): the same dice are drawn either way. Forgoing Advantage forgoes it whichever creatures gave it.
  // Where such a creature gives the roll a Disadvantage, by the rules Brutal Strike cannot be used on it (attacks.js `brutalFor` tells the DM), so no Advantage is forgone and the two cancel: the mode by the
  // rules is read from the Advantage the roll had (`had`), and is the normal roll the engine made (#1476, T241, T248; before, the note said Disadvantage and had the DM roll a second d20).
  let real = realMode(had, dis, hidden);
  if (forgo && real === 'adv') real = 'normal';
  // The mode Sneak Attack is read from (#1472, T243): by the rules, with the close-combat Disadvantage creatures the party does not know of would have given (`close`) counted too.
  let owed = realMode(had, dis, hidden, close);
  if (forgo && owed === 'adv') owed = 'normal';
  if (!keepHidden) unhide(s, e, ev, 'attack');                                           // an attack roll gives away where it is, hit or miss
  // Luck (docs/specs/species.md, S11; rolls.js `d20`): a 1 on a d20 of the attack roll of a creature that has it is rolled again, and the new roll is used.
  // Outside dice (docs/specs/outside-dice.md, Decision 5; stage O1a): the d20s and the dice a modifier adds (Bless, Bane: kind `extra`) are one question to an attacker who rolls its own, in
  // its own action. What follows the roll (Heroic Inspiration's new d20, a die that turns a miss: `rescue`) stays on the game's dice until stage O1b and the prompts spec.
  const luck = [];
  let r1, r2, more;
  // Never against a target the party does not know of (a hero the DM sends at one): the question would tell its player that something is there.
  const [, outside] = rollFor(s, unknown(s, t) ? null : e, 'attack', { label: `${atk.name} attack`, ev, keep: mode === 'adv' ? 'high' : mode === 'dis' ? 'low' : null, bonus: atk.bonus + add, against: t.id }, () => {
    r1 = d20(s, e, luck); r2 = mode === 'normal' ? null : d20(s, e, luck);
    more = rollDice(s, dice);
  });
  const pick = () => (mode === 'adv' ? Math.max(r1, r2) : mode === 'dis' ? Math.min(r1, r2) : r1);
  let nat = pick();
  const bonus = atk.bonus + add + more.total;
  // Cover adds to Armor Class: 2 for half, 5 for three-quarters. A creature the party does not know of gives none where the party knows of the attacker or the target (#1462, rolls.js `knownCover`); the DM is told after the roll.
  const { cover, lost } = e.object ? { cover: 'none', lost: null } : knownCover(s, from, t, v ? living(s).filter((o) => o !== v && o !== e) : living(s), e), ac = acOf(s, t) + (COVER[cover] ?? 0);
  // Improved Critical: a weapon attack scores a Critical Hit, and so hits, on a lower roll (`critOn`).
  let critRoll = nat === 20 || (!atk.spell && e.critOn && nat >= e.critOn);
  let hit = !miss && nat !== 1 && (critRoll || nat + bonus >= ac), ac2 = ac, cut = null;         // `miss`: under water, beyond the weapon's normal range: no roll can hit
  let rerolled = false, warded = false, wards = [], turned = null;                                              // for the DM's notes on what was left out of the roll (rolls.js `coverMoot`)
  // Heroic Inspiration (#1312): any attack roll may be rolled again, at once, before a die is added (Bardic Inspiration) and before the target reacts. The new d20 stands.
  if (!miss) {      // (Heroic Inspiration, Stroke of Luck, Seeking Spell: rolls.js says which of them the creature has)
    const passes = (n) => n !== 1 && (n === 20 || (!atk.spell && !!e.critOn && n >= e.critOn) || n + bonus >= ac);
    const h = aimed(t, passes, () => inspireReroll(s, e, ev, { kind: 'attack', r: [r1, r2], mode, total: nat + bonus, fails: !hit, luck, spell: !!atk.spell, passes }), atk.name);
    if (h) {
      [r1, r2] = h.r; nat = pick(); rerolled = true;
      critRoll = nat === 20 || (!atk.spell && e.critOn && nat >= e.critOn);
      hit = nat !== 1 && (critRoll || nat + bonus >= ac);
    }
  }
  // A die that may turn a miss into a hit (Bardic Inspiration, Peerless Skill); never a natural 1.
  const lift = !hit && !miss && nat !== 1 ? aimed(t, () => false, () => rescue(s, e, 'attack.roll', ac - (nat + bonus), ev, undefined, { rolled: nat, total: nat + bonus }), atk.name) : null;      // (the roll's own numbers, for the question a die set to `ask` puts: docs/specs/prompts.md, stage P1)
  if (lift?.success) hit = true;
  // Another creature's answer to this roll (docs/specs/prompts.md, stage P5: Cutting Words): asked after the roller's own choices and before the target reacts to a hit. What is
  // taken off goes into every total below, so the hit is worked out again before any damage. A Critical Hit hits whatever is taken off, so nobody is asked about one.
  const less = hit && !critRoll && !e.object && !t.object ? reactToRolled(s, e, { roll: 'attack', target: t, total: nat + bonus + (lift?.add ?? 0), ac, name: atk.name }, ev) : 0;
  if (less) hit = nat + bonus + (lift?.add ?? 0) - less >= ac;
  const lifted = (lift?.add ?? 0) - less;
  // Mirror Image (#1336): a hit on a creature with duplicates may land on one of them instead. It is settled before the target reacts: Shield answers a hit on the creature, and this is not one.
  const landed = hit, aside = hit ? duplicatesTake(s, e, t) : null;
  if (aside) hit = false;
  // The target may react to being hit (reactions.js): Shield raises its Armor Class against this
  // very attack, so the roll is compared again; Uncanny Dodge and Deflect Attacks cut the damage.
  if (hit) {
    // What each reaction to a hit the target could take adds to its Armor Class (a spell's that does not say: any amount), read only where cover was left out of the roll.
    if (lost && !t.object && canReact(t)) wards = reactionsOf(t).filter((x) => x.on === 'hit' && (x.ac || x.kind === 'spell') && instruction(t, x) !== 'never').map((x) => x.ac ?? Infinity);
    const r = reactToHit(s, t, e, atk, { total: nat + bonus + lifted, ac, critRoll }, ev);
    warded = !!(r?.ac || r?.acAdd);
    if (r?.ac) { ac2 = acOf(s, t) + (COVER[cover] ?? 0); hit = critRoll || nat + bonus + lifted >= ac2; }
    if (r?.acAdd) { ac2 = ac + r.acAdd; hit = critRoll || nat + bonus + lifted >= ac2; }
    if (r?.cut) cut = r.cut;
    if (!hit && (r?.ac || r?.acAdd) && r.name) turned = r.name;       // #1910: the reaction's name, so that the log can say what turned the hit (it is taken only for a roll that hit, and the one it sent was sent as a reaction)
  }
  const crit = hit && (critRoll || sureCrit);
  ev.push({ type: 'attack', actor: e.id, target: t.id, name: atk.name, ...weaponSaid(e, atk), rolls: r2 ? [r1, r2] : [r1], nat, ...(luck.length ? { luck } : {}),
    total: nat + bonus + lifted, ac: ac2, mode, why: miss ? [miss] : mode === 'adv' ? adv : mode === 'dis' ? dis : [], hit, crit, ...(lift ? { rescued: { name: lift.name, dice: lift.dice, add: lift.add } } : {}), ...(cover !== 'none' ? { cover } : {}), ...(more.extra.length ? { extra: more.extra } : {}),
    dice: [...d20Faces(r1, r2, nat), ...more.dice], bonus: atk.bonus + add, ...(aside ? { turned: aside.name } : {}), ...(turned ? { ward: turned } : {}), ...outside, ...extra });
  // The DM is told of what a creature the party does not know of was not counted for, only where it could have changed the roll (#1470, T231 (2); rolls.js `coverMoot` says what `open` is).
  const open = { cannot: !!miss, spent: rerolled || !!lift, landed, crit: !!critRoll, reads: !!(e.features?.sneak || atk.bonusOnAdv) };
  // One note, with the mode by the rules counting both, where the roll lost an Advantage or Disadvantage and the close-combat Disadvantage (#1475, T245); one each where it lost only one.
  const noted = { mode, rolls: r2 ? [r1, r2] : [r1], total: nat + bonus + lifted, against: `Armor Class ${ac2}`, open };
  if (hidden && close?.length) packNote(ev, e, t, atk, hidden, owed, { ...noted, close });
  else {
    if (close) closeNote(ev, e, atk, close, { ...noted, adv: forgo ? had : adv });      // with Brutal Strike, the Advantage it had: by the rules none is forgone, and it cancels the Disadvantage
    if (hidden) packNote(ev, e, t, atk, hidden, real, noted);
  }
  if (odd) {
    // The mode by the rules: what the real state gives, with what this roll added to its own after `rollMode` (a Heavy weapon's Disadvantage, the attack's own Advantage); Brutal Strike forgoes an Advantage either way.
    const ra = [...odd.adv, ...beyond(had, odd.own.adv)], rd = [...odd.dis, ...beyond(dis, odd.own.dis)], by = ra.length && !rd.length ? (forgo ? 'normal' : 'adv') : rd.length && !ra.length ? 'dis' : 'normal', why = by === 'adv' ? ra : by === 'dis' ? rd : [];
    if (by !== mode) ev.push({ type: 'manual', actor: e.id, name: atk.name, partial: true, text: `${e.name}'s ${atk.name} against ${t.name} is ${MODE_WORDS[by]} by the rules${why.length ? ` (${why.join(', ')})` : ''}, with ${odd.by.map((o) => o.name).join(' and ')} counted, which the party does not know of. The engine rolled ${noted.rolls.length === 2 ? `two d20s (${noted.rolls.join(' and ')})` : 'one d20'} for ${MODE_WORDS[mode]}, as if ${odd.by.length === 1 ? 'that creature were' : 'they were'} not there, and the total was ${noted.total} against ${noted.against}, so the players learn nothing; the DM settles what the roll did.` });
  }
  if (lost && !coverMoot(open, { total: nat + bonus + lifted, ac, ac2, hit, aside: !!aside, warded, wards })) coverNote(ev, e.id, t, lost, `It adds 2 to Armor Class against ${e.name}'s ${atk.name}: the roll was ${nat + bonus + lifted} against ${ac2}, and with the cover it is against ${ac2 + COVER.half}.`);
  // `id` is the creature the duplicates are of and `actor` the attacker, so a player's view keeps the note only where it keeps both creatures' own events.
  if (aside) ev.push({ type: 'note', id: t.id, actor: e.id, text: `${aside.name}: ${aside.rolls.join(', ')} rolled; a duplicate is hit instead of ${t.name} and destroyed (${aside.left} left)`, rolls: aside.rolls, left: aside.left });
  if (aside?.fx) endEffect(s, ev, aside.fx, 'none of its duplicates are left');
  useUp(s, ev, used);
  if (!hit) studied(s, e, t, ev);
  else afterHit(s, e, t, ev);
  if (s.encounter) s.encounter.flags[`attacked:${e.id}`] = true;           // Reckless Attack is decided before the first attack roll of a turn
  if (hit && s.encounter && !e.object) s.encounter.flags[`hit:${e.id}:${t.id}`] = true;     // a feature that follows a hit this turn (Hurl Through Hell)
  // A rider on this hit, if it deals damage (`after: 'damagingHit'`; species.md, S9): the mark `dhit:<attacker>:<target>` names the creature hit in its key (a view leaves out a key with a creature the party does not know of), and is taken when the hit's damage lands (`hitRiders`).
  // (Only for a creature that has such a rider: a fight without one keeps no mark, so its state is what it always was.)
  if (s.encounter && !e.object && (e.feats ?? []).some((f) => f.action?.after === 'damagingHit')) { const k = `dhit:${e.id}:${t.id}`; if (hit) s.encounter.flags[k] = true; else delete s.encounter.flags[k]; }
  // A feature that follows a hit with a weapon (`after: 'weaponHit'`, addition F of docs/specs/homebrew-subclasses.md): a spell attack and an Unarmed Strike are not one (`weapon` of `resolveAttack`, below).
  if (hit && s.encounter && !e.object && !atk.spell && !isUnarmed(atk)) s.encounter.flags[`whit:${e.id}:${t.id}`] = true;
  renew(s, e, t);
  if (hit) retort(s, e, from, t, atk, ev);
  return { hit, crit, mode, real: owed ?? mode, ...(cut ? { cut } : {}), ...(lurk ? { lurk } : {}) };
}

// A shield that answers a hit (`retort` on attack.received, Fire Shield; docs/specs/rules-expansion.md, "Build notes: #1132"): once an attack roll against `t` is a hit,
// the attacker takes the dice of each such modifier `t` has, as damage of the type it names. `from` is the attacker as the attack is made from (a familiar's space for a
// touch it delivers). No Reaction, no save, no attack roll, no critical hit; the damage is a spell's. Nothing is done for a thing on the map or a creature that is not up.
function retort(s, e, from, t, atk, ev) {
  if (e.object || e.dead || e.melded || t.dead) return;
  const { retort: list } = modifiers(s, t, 'attack.received', { attacker: from, target: t, ranged: atk.type === 'ranged', hit: true }, 'target');
  for (const r of list) {
    if (e.dead) return;                                                 // an earlier shield killed it: nothing more is dealt to it
    const x = roll(s, r.dice);
    ev.push({ type: 'note', id: t.id, actor: e.id, text: `${r.name} erupts` });      // `actor` is the attacker: a player's view keeps the note only where it keeps that creature's own events (a creature the party cannot see says nothing)      // `actor` is the attacker: a player's view keeps the note only where it keeps that creature's own events (a creature the party cannot see says nothing)
    damage(s, e, [{ amount: x.total, type: r.type, dice: x.dice, bonus: x.bonus, by: t.id }], null, ev, { source: { weapon: false, magical: true } });
  }
}

// ---------- reactions (asking a player is ask() in shared.js) ----------

// `e` is casting `sp`. Anyone who would counter it (Counterspell) gets the chance, in the order
// the table lists them, until one does. Returns the id of the creature that countered it, or null.
// Only a spell with Verbal, Somatic or Material components can be seen being cast (SRD).
// `comps` is the components this casting has: a spell's own, or fewer from an item (castSpell, below).
export function counterWindow(s, e, sp, ev, comps = sp.def.components ?? []) {
  if (!comps.some((c) => ['v', 's', 'm'].includes(c))) return null;
  for (const o of living(s)) {
    const src = reactAgainst(s, o, e, 'cast', ev, `${e.name} is casting a spell.`, sp);
    if (src?.countered) return o.id;
  }
  return null;
}

// Cast a spell as a Reaction: the Reaction and a slot are spent (the lowest it can use, unless
// its player chose), and its steps run at once on `targets` (the caster, or the creature that set
// it off), inside whatever action set it off (on the effect stack, above the frames already there,
// which carry on afterwards). Returns the source its steps ran with: a Counterspell that worked
// marks it `countered`.
export function castReaction(s, e, sp, slot, trigger, against, ev, targets = [e.id], dtype = null) {
  e.reactionUsed = true;
  // A leveled spell cast with `slot` 0 is a feature's free use (rolls.js, freeReaction): one of its uses and no slot, at `freeCast.level` or the spell's own.
  const via = sp.level > 0 && slot === 0 ? freeReaction(e, sp) : null;
  if (via) {
    if (!via.freeCast.atWill) e.uses[via.id]--;
    slot = via.freeCast.level ?? sp.level;
  } else if (slot > 0) {
    e.slots[slot]--;
    if (s.encounter) { if (current(s) === e.id) s.encounter.flags.slot = true; else s.encounter.flags[`slot:${e.id}`] = true; }
  }
  ev.push({ type: 'reaction', id: e.id, reaction: sp.id, name: sp.name, trigger, ...(against ? { against } : {}) });
  if (sp.def.components?.includes('v')) unhide(s, e, ev, 'spell');
  ev.push({ type: 'cast', actor: e.id, spell: sp.id, name: sp.name, hexes: null, targets: [...targets], reaction: true, ...(slot > sp.level ? { slot } : {}) });
  const { steps, unscaled } = scaleSteps(sp.def, e.level, slot || sp.level);
  if (dtype) chooseDamageType(steps, dtype);                // a Reaction to damage of a type (`reaction.of`): "chosen" is the type taken
  let fx = null;
  if (sp.def.duration !== 'instant') {
    fx = startEffect(s, { name: sp.name, spell: sp.id, source: e.id, conc: sp.def.concentration, duration: durationAt(sp.def, slot || sp.level), level: Math.max(slot || 0, sp.level) });
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: e.id, conc: fx.conc, lasts: fx.lasts, targets: [...targets] });
  }
  const st = spellStats(e, s, sp.id), depth = s.stack?.length ?? 0;
  const src = { name: sp.name, dc: st.dc, attack: st.attack, range: sp.range, healMod: mod(e.abil[castAbilOf(e, sp.id)] ?? 10), magic: true, ...(fx ? { fx: fx.id } : {}), ...(trigger === 'cast' ? { counters: true } : {}) };
  begin(s, { steps, actor: e.id, targets: [...targets], src });
  const mark = ev.length;
  run(s, ev, KIT, depth);
  // A save the Reaction spell made someone roll (Counterspell's Constitution save, Hellish Rebuke's Dexterity save) names the creature whose DC it is, as a Shove's does (`strikeOption`): the `save` step does, in `byOf` (effects.js),
  // and `view-events.js` leaves a hidden creature's DC out of what a player is sent (DEBT T332). Nothing is stamped here: a save the run makes that no step of the spell rolled is a target's own (Relentless Rage's, a Concentration
  // check, a fall) and keeps its own DC (DEBT T335 (1)).
  if (sp.def.tier !== 'auto' && !ev.slice(mark).some((x) => x.type === 'manual' && x.name === sp.name)) ev.push({ type: 'manual', actor: e.id, name: sp.name, text: sp.def.text, partial: true });
  if (unscaled) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `Cast with a level ${slot} slot. The engine could not add ${unscaled}; the DM does.` });
  return src;
}

// ---------- another creature's roll (docs/specs/prompts.md, "Another creature's roll"; stage P5, #2347) ----------
// `e` made a roll that stands as a success (`o`: { roll: 'attack', target, total, ac, name }). Each other creature with a `rolled` reaction that answers it is asked, one at a time,
// in turn order starting after the roller (outside a fight, by id). Returns what was taken off the roll.
//   - Only a foe's roll is asked about (Q7); used on an ally's roll it is the DM's by hand, and nothing is said.
//   - Whether a question is asked never hangs on anything hidden: a roller its party does not know of asks nobody (`seesFor`, `knownTo`), and so does a target it does
//     not know of (`knownTo`); for a reaction with no sight rule the DM alone is told with a `manual` event.
//   - Once an attack roll no longer hits, nobody else is asked.
//   - The question tells its player nothing the roll's own event would not: the total and the Armor Class only where the attack is at a creature of that player's.
//   - The die is rolled after the choice; the Reaction and the use are spent in the run that reads the answer, so a declined or lapsed question spends nothing.
const ROLLED_WORDS = { attack: 'attack roll', check: 'ability check', save: 'saving throw', damage: 'damage roll' };
const rolledDie = (t, x) => (typeof x.dice === 'string' ? x.dice : t.feats?.find((f) => f.id === x.dice?.die)?.action?.effects?.find((st) => typeof st.modifier?.value === 'string')?.modifier.value ?? null);
function askOrder(s, e) {
  const all = living(s).filter((t) => t !== e && !t.object), ord = inFight(s) ? s.encounter.order.map((o) => o.id) : [];
  const at = ord.indexOf(e.id), turn = (t) => { const i = ord.indexOf(t.id); return i < 0 ? ord.length : (i - at - 1 + ord.length) % ord.length; };
  return all.sort((a, b) => turn(a) - turn(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
export function reactToRolled(s, e, o, ev) {
  let off = 0;
  for (const t of askOrder(s, e)) {
    for (const r of reactionsOf(t, s)) {
      if (r.on !== 'rolled') continue;
      const x = r.reaction, w = instruction(t, r, s);
      if (w === 'never' || !x.of.includes(o.roll) || (o.roll === 'damage' && w !== 'askDamage')) continue;
      if (x.when !== 'success') continue;                                             // `either` (Boon of Fate) is not built: its feat states no reaction yet
      if (!hostile(t, e) || t.dead || !(t.hp > 0) || incapacitated(t)) continue;      // a foe's roll (Q7)
      if (!x.free && !canReact(t)) continue;
      if (x.cost && !((t.uses?.[x.cost] ?? 0) > 0)) continue;
      const die = rolledDie(t, x);
      if (!die || !t.pos || !e.pos || apart(s, t, e) * FT > x.within) continue;
      const unseen = x.sees ? !seesFor(s, t, e) : !knownTo(s, t, e), blind = t.side === 'party' && !!o.target && !knownTo(s, t, o.target);
      if (unseen || blind) {
        if (!x.sees) ev.push({ type: 'manual', actor: t.id, name: r.name, partial: true, text: `${e.name}${unseen ? `, which ${t.name}'s party does not know of,` : ''} made ${o.roll === 'attack' ? 'an' : 'a'} ${ROLLED_WORDS[o.roll]}${blind ? ` against ${o.target.name}, which the party does not know of,` : ''} within ${x.within} feet of ${t.name}, who has ${r.name}. Nobody was asked, so the players learn nothing; the DM decides whether it is used.` });
        continue;
      }
      const cost = `${x.free ? '' : 'your Reaction'}${x.cost ? `${x.free ? '' : ' and '}1 of ${t.uses[x.cost]} uses` : ''}`;
      const mine = o.target && !!ownerOf(s, t) && ownerOf(s, o.target) === ownerOf(s, t);
      const q = { trigger: 'rolled', by: e.id, roll: o.roll, ...(o.target ? { target: o.target.id } : {}), ...(o.name && o.roll === 'attack' ? { attack: o.name } : {}), ...(mine ? { total: o.total - off, ac: o.ac } : {}) };
      const a = notAsked(s, t, 'rolled') ? null : ask(s, t, q, [{ reaction: r.id, name: `Take ${die} off the roll with ${r.name}${cost ? `: spends ${cost}` : ''}` }]);
      if (a === null) { tellDM(t, r, `${e.name} made ${o.roll === 'attack' ? 'an' : 'a'} ${ROLLED_WORDS[o.roll]} that ${r.name} could answer.`, ev); continue; }
      if (a.take !== r.id) continue;
      if (!x.free) t.reactionUsed = true;
      if (x.cost) t.uses[x.cost]--;
      const rr = roll(s, die), less = Math.max(0, rr.total);
      off += less;
      ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'rolled', against: e.id, amount: less, dice: rr.dice, bonus: rr.bonus, by: t.id });
      if (o.roll === 'attack' && o.total - off < o.ac) return off;                     // it misses now: nothing left to answer (a Critical Hit is never asked about)
    }
  }
  return off;
}

// `t` was hit by `e`'s attack roll. Its reactions for a hit that its instructions let fire and it
// can take now are gathered. If any says `ask`, a player is asked which (if any) to take, with
// the roll and its Armor Class; otherwise the first is taken, as in part 1. Returns { ac: true }
// if its Armor Class may have changed (Shield), { acAdd } to add to it against this attack only
// (Parry), { cut } to cut the attack's damage, or null.
function reactToHit(s, t, e, atk, roll_, ev) {
  if (!canReact(t) || t.object) return null;
  const offers = [];
  for (const r of reactionsOf(t)) {
    if (r.on !== 'hit') continue;
    const w = instruction(t, r);
    if (w === 'never') continue;
    let o, slots = null;
    if (r.kind === 'spell') {
      slots = slotsFor(s, t, SPELLS[r.id]);
      if (!slots.length) continue;
      o = spellOffer(r, slots, r.ac ? { ac: r.ac } : {});
    } else if (r.kind === 'trait') {
      if (r.attack && atk.type !== r.attack) continue;                                  // Parry: "a melee attack roll"
      o = { reaction: r.id, name: r.name, ac: r.ac };
    } else if (r.kind === 'feature') {
      const x = r.reaction;
      if (x.seen && !sensesFor(s, t, e)) continue;                                      // "an attacker that you can see"
      if (x.types && !attackTypes(atk).some((d) => x.types.includes(d))) continue;      // Deflect Attacks: Bludgeoning, Piercing or Slashing
      o = { reaction: r.id, name: r.name };
    } else continue;
    if (w === 'miss' && (roll_.critRoll || roll_.total >= roll_.ac + (r.ac ?? 0))) continue;     // it would hit anyway
    offers.push({ r, w, o, slots });
  }
  let chosen = offers.find((x) => x.w !== 'ask') ?? null, slot;
  if (offers.some((x) => x.w === 'ask')) {
    const seen = seesFor(s, t, e);
    // An attacker the party does not know of is not named, nor is its weapon (#374, B2; the re-review of #373, L2): the
    // total and the Armor Class are what the answer turns on.
    const a = ask(s, t, { trigger: 'hit', ...(seen ? { by: e.id, attack: atk.name } : {}), total: roll_.total, ac: roll_.ac, ...(roll_.critRoll ? { crit: true } : {}) }, offers.map((x) => x.o));
    if (a === null) for (const x of offers) { if (x.w === 'ask') tellHit(s, t, e, atk, roll_, x, ev); }
    else { chosen = offers.find((x) => x.r.id === a.take) ?? null; slot = a.slot; }
  }
  if (!chosen) return null;
  if (chosen.r.kind === 'feature' && chosen.r.reaction.seen) settleFound(s, findFor(s, t, e, ev));    // taken against a foe its senses found: the party is told first
  const { r } = chosen, against = e.object ? {} : { against: e.id };
  if (r.kind === 'spell') {
    castReaction(s, t, SPELLS[r.id], slot ?? chosen.slots[0], 'hit', e.object ? null : e.id, ev);
    return { ac: true, name: SPELLS[r.id].name };
  }
  t.reactionUsed = true;
  if (r.kind === 'trait') {
    ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'hit', ...against });
    if (r.manual) ev.push({ type: 'manual', actor: t.id, name: r.name, text: r.manual, partial: true });
    return { acAdd: r.ac, name: r.name };
  }
  const x = r.reaction;
  let cut;
  if (x.cut === 'half') cut = { half: true, name: r.name };
  else { const rr = roll(s, x.cut.dice); cut = { less: Math.max(0, rr.total), name: r.name, dice: rr.dice, bonus: rr.bonus }; }
  ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'hit', ...against, ...(cut.less !== undefined ? { amount: cut.less, dice: cut.dice, bonus: cut.bonus, by: t.id } : {}) });
  if (r.tier !== 'auto') ev.push({ type: 'manual', actor: t.id, name: r.name, text: r.text, partial: true });
  return { cut: cut.half ? { half: true, name: r.name } : { less: cut.less, name: r.name } };
}

// The DM's note for a reaction to a hit that nobody was asked about (`x`: the offer). For a hero who is set aside (#2271) it says what the reaction would have done to this hit where the engine
// knows: one that adds to Armor Class and would not have turned it is not noted at all.
function tellHit(s, t, e, atk, roll_, x, ev) {
  const { r } = x;
  if (!asideHero(s, t)) return tellDM(t, r, `${t.name} is hit by ${e.object ? 'a trap' : e.name}'s attack.`, ev);
  const what = `${t.name} is hit by ${e.object ? 'a trap' : `${e.name}'s ${atk.name}`} (${roll_.total} against Armor Class ${roll_.ac}).`;
  let hit = { slot: x.slots?.[0] };
  if (r.ac) {
    if (roll_.critRoll || roll_.total >= roll_.ac + r.ac) return;
    hit = { ...hit, would: ` ${r.name} would turn it: ${roll_.total} misses Armor Class ${roll_.ac + r.ac} (${roll_.ac} + ${r.ac}).`, undo: 'take back this hit (its damage and whatever came with it)',
      ...(r.kind === 'spell' ? { after: ` ${r.name}'s +${r.ac} then lasts until the start of ${t.name}'s next turn.` } : {}) };
  } else if (r.reaction?.cut) {
    const half = r.reaction.cut === 'half';
    hit = { ...hit, would: ` ${r.name} would ${half ? 'halve the damage' : `take ${r.reaction.cut.dice} off the damage`}.`, undo: half ? 'give back half the damage' : `roll ${r.reaction.cut.dice} and give that much damage back` };
  }
  tellDM(t, r, what, ev, hit);
}

// A reaction spell whose trigger is another creature (`cast`: Counterspell; `damaged`: Hellish
// Rebuke) that `t` would take now against `e`: hostile, within the spell's range, seen, and with a
// slot to cast it with. Its instruction decides, or its player when it says `ask`. Casts it and
// returns its source (see castReaction), or returns null.
// `cast`: the spell being cast, for a reaction to a cast. An instruction of `leveled` is taken only against one of level 1 or higher (its own level, not the slot it is cast with);
// with no spell named it is not taken.
export function reactAgainst(s, t, e, on, ev, why, cast = null) {
  if (!canReact(t) || t.object || !e || e.object || e.id === t.id || !hostile(t, e) || !up(e)) return null;
  for (const r of reactionsOf(t)) {
    if (r.on !== on) continue;
    if (r.kind === 'feature' && r.reaction.attack) { if (strikeBack(s, t, e, r, ev, why)) return {}; continue; }
    if (r.kind !== 'spell' || r.of) continue;                                      // (`of`: set off by the damage itself, absorbAgainst)
    const w = instruction(t, r);
    if (w === 'never' || (w === 'leveled' && !(cast?.level >= 1))) continue;
    const sp = SPELLS[r.id], slots = slotsFor(s, t, sp);
    if (!slots.length || apart(s, t, e) * FT > (typeof sp.range === 'number' ? sp.range : 0) || !sensesFor(s, t, e)) continue;
    let slot = slots[0];
    if (w === 'ask') {
      // A creature the party is not told of is not named in the question (fix round 1 of #378, L3).
      const a = ask(s, t, { trigger: on, ...(seesFor(s, t, e) ? { by: e.id } : {}) }, [spellOffer(r, slots)]);
      if (a === null) { tellDM(t, r, why, ev); continue; }
      if (a.take !== r.id) return null;
      slot = a.slot ?? slot;
    }
    settleFound(s, findFor(s, t, e, ev));                                               // taken against a foe its senses found: the party is told first
    return castReaction(s, t, sp, slot, on, e.id, ev, [e.id]);
  }
  return null;
}

// A feature reaction that answers damage with a melee attack (Retaliation: `{ on: 'damaged', attack:
// 'melee', within }`): `t` took damage from `e`, within `within` feet. Its instruction decides, or its
// player when it says `ask`. It attacks with its first melee attack, as an Opportunity Attack is made (weapons.js, steadiest: not a Heavy one it is weak with, if another will do).
// Returns true if it was taken.
function strikeBack(s, t, e, r, ev, why) {
  const x = r.reaction, atk = steadiest(t, (t.attacks ?? []).filter((a) => a.type === 'melee' && !handsFull(s, t, a)), s);       // one it may make (weapons.js)
  if (!atk || t.actions || apart(s, t, e) * FT > x.within) return false;
  if (atk.reach !== undefined && apart(s, t, e) * FT > atk.reach) return false;
  const w = instruction(t, r);
  if (w === 'never') return false;
  if (w === 'ask') {
    const a = ask(s, t, { trigger: 'damaged', by: e.id }, [{ reaction: r.id, name: r.name }]);
    if (a === null) { tellDM(t, r, why, ev); return false; }
    if (a.take !== r.id) return false;
  }
  t.reactionUsed = true;
  ev.push({ type: 'reaction', id: t.id, reaction: r.id, name: r.name, trigger: 'damaged', against: e.id });
  resolveAttack(s, t, e, atk, ev, { reaction: r.id });
  return true;
}

// ---------- choices after a hit (hitchoices.js; docs/specs/on-hit.md, Decisions 1 to 3 and 5) ----------

// Pay for and cast hit spell `sp` on `t`, `e`'s attack having hit: the Bonus Action, and a slot of level `slot` or a use of the feature `via`. A foe who sees it
// may Counterspell it: that wastes the Bonus Action, keeps the slot (as `castSpell` does) and leaves the attack's own damage. Otherwise returns what the cast
// adds: its scaled `steps`, to be rolled with the damage (`withHit`) or run after it. A lasting spell starts its effect (Concentration replaces the old).
export function castOnHit(s, e, t, sp, way, ev) {
  const slotFlag = s.encounter.flags.slot, slot = way.via ? 0 : way.slot;
  s.encounter.budget.bonus--;
  if (way.via) e.uses[way.via.id]--;
  else { e.slots[slot]--; s.encounter.flags.slot = true; }
  ev.push({ type: 'cast', actor: e.id, spell: sp.id, name: sp.name, hexes: null, targets: [t.id], hit: true, ...(slot > sp.level ? { slot } : {}), ...(way.via ? { via: way.via.name } : {}) });
  if (sp.def.components?.includes('v')) unhide(s, e, ev, 'spell');
  const by = counterWindow(s, e, sp, ev);
  if (by) {
    if (!way.via) { e.slots[slot]++; if (slotFlag) s.encounter.flags.slot = slotFlag; else delete s.encounter.flags.slot; }
    ev.push({ type: 'countered', id: e.id, spell: sp.id, name: sp.name, by });
    return null;
  }
  const { steps, unscaled } = scaleSteps(sp.def, e.level, slot || sp.level);
  let fx = null;
  if (sp.def.duration !== 'instant') {
    if (sp.def.concentration) breakConcentration(s, ev, e.id, `${e.name} began concentrating on ${sp.name}`);
    fx = startEffect(s, { name: sp.name, spell: sp.id, source: e.id, conc: sp.def.concentration, duration: durationAt(sp.def, slot || sp.level), level: Math.max(slot || 0, sp.level) });
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: e.id, conc: fx.conc, lasts: fx.lasts, targets: [t.id] });
  } else fx = boundEffect(s, sp.name, e.id, steps, sp.id);      // an instant spell's timed parts (T118): a bound effect holds them, and `hitAfter` settles it
  return { sp, slot: slot || sp.level, steps, unscaled, fx };
}

// Pay for and take a feature's or an item's choice at a hit (Decision 4; `c` from hitchoices.js `hitChoicesOf`, `pick` is { n?, mode? }): the feature's uses or pool, the
// item's charges `n` times over, and the mark of the turn for one that is `once: 'turn'`. It shows as `feature` and `use` show theirs (a `std`, an `item`). Returns what
// it adds: { id, name, kind, n, steps }, the `withHit` steps to be rolled with the damage and the rest run on the creature hit.
function useOnHit(s, e, c, pick, ev) {
  const def = c.kind === 'item' ? c.u : c.f.action, n = pick.n ?? 1;
  if (def.hit.once === 'turn') s.encounter.flags[struckKey(c, e)] = true;
  if (c.kind === 'item') {
    const x = e.sheet.items.find((y) => y.id === c.item), cost = (def.cost ?? 0) * n, max = c.def.charges?.max;
    let left;
    if (cost) x.charges = left = (x.charges ?? max) - cost;
    ev.push({ type: 'item', id: e.id, key: x.id, item: c.name, pack: c.def.id, use: `${def.name ?? 'Use'}${def.upTo ? ` (${n} charge${n === 1 ? '' : 's'})` : ''}`, ...(left !== undefined ? { charges: left, max } : {}) });
    // The last charge (features.js says the same of a use by hand): what spending it does is in the item's description, often a d20 that can end its magic, and the DM settles it.
    if (left === 0) ev.push({ type: 'manual', actor: e.id, name: c.name, partial: true, text: `${c.name} has no charges left. What spending the last one does, if anything, is in its description (often a d20 roll that can destroy it): the DM settles it.` });
    return { id: c.id, name: c.name, kind: 'item', n, steps: structuredClone(def.effects) };
  }
  const res = def.cost?.resource ?? (c.f.uses ? c.f.id : null), mode = def.modes ? def.modes.find((m) => m.id === pick.mode) : null;
  if (res) e.uses[res] -= def.cost?.n ?? 1;
  ev.push({ type: 'std', id: e.id, action: mode ? `${c.name}: ${mode.name}` : c.name });
  return { id: c.id, name: c.name, kind: 'feature', n, steps: structuredClone(mode ? mode.effects : def.effects) };
}
// The steps of a feature's or an item's choice at a hit that are not `withHit`, run on the creature hit as a feature's steps are (engine/features.js): a save with a DC of its own
// uses it, any other the creature's spell save DC; a condition with an ending hangs on a bound effect.
function riderRun(s, e, t, k, ev) {
  const steps = k.steps.filter((st) => !('damage' in st && st.withHit));
  if (!steps.length || t.dead) return;
  let own;
  walkSteps(steps, (x) => { if (own === undefined && 'save' in x && typeof x.dc === 'number') own = x.dc; });
  const st = e.castAbil ? spellStats(e, s) : null, fx = boundEffect(s, k.name, e.id, steps), depth = s.stack?.length ?? 0;
  begin(s, { steps, actor: e.id, targets: [t.id], src: { name: k.name, ...(st ? { dc: st.dc, attack: st.attack } : {}), ...(own !== undefined ? { dc: own } : {}), healMod: 0, ...(k.kind === 'feature' ? { feature: k.id } : {}), ...(fx ? { fx: fx.id } : {}) } });
  if (depth) run(s, ev, KIT, depth); else resolve(s, ev);
  if (fx?.bound) settle(s, ev, fx, [t]);
}

// A `nextHit` step (docs/specs/on-hit.md, Decision 7), run by an item's use with a duration: a part on the use's lasting effect, naming the item (`src.item`, its key on the sheet) and the
// steps to run on the creature its next hit lands on. False where there is no such effect or item, and the step is handed to the DM.
export function nextHitArm(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, n = step.nextHit;
  if (!fx || typeof f.src.item !== 'string' || !Array.isArray(n?.effects)) return false;
  fx.parts.push({ target: t.id, nextHit: { item: f.src.item, name: f.src.name, effects: structuredClone(n.effects) } });
  void ev;
  return true;
}
// A hit with an item that has a rider armed on it: each armed part of the attacker's whose item made this attack ends (and with it the effect, when nothing else is left of it) and
// runs its steps on the creature hit, whether or not that creature is still up (Decision 7: Dagger of Venom). Nothing is asked: it is not a choice.
function nextHits(s, e, t, atk, ev) {
  const key = String(atk.id ?? '').replace(/-(two-handed|thrown)$/, '');
  for (const fx of [...effectsOf(s)]) for (const p of fx.parts) {
    if (!p.nextHit || p.ended || p.target !== e.id || key !== `item-${p.nextHit.item}`) continue;
    useUp(s, ev, [p]);
    riderRun(s, e, t, { id: `item:${p.nextHit.item}`, name: p.nextHit.name, kind: 'item', steps: structuredClone(p.nextHit.effects) }, ev);
  }
}

// The choices at a hit (docs/specs/on-hit.md, Decisions 1 and 4), at one of its two moments: `hit`, before any damage is rolled (a smite spell; a feature or an item whose damage
// joins the hit's: Staff of Striking), and `damaged`, after the damage is dealt and only while the creature hit is up (a feature or an item with no such damage: Stunning Strike,
// Open Hand Technique). They are named ahead (`plan.named`, from `hitNamed`), or taken by the creature's instructions, asking its player where one says `ask`. Returns what was
// taken: casts [{ sp, steps, ... }] and uses [{ name, steps, ... }]; at the second moment each use's steps have already run. A player's `ask` stops the action (shared.js, ask), and
// so does that of a party character nobody has claimed, whose question is the DM's (#1527); for any other creature no player controls the DM is told and nothing waits; while a
// stand-in plays a character, `ask` is read as `never` (Decision 10) and the DM is told in a `manual` (DEBT T367 (1)). A spell is a Bonus Action, so it is its caster's own turn's
// alone (`offTurn`: an Opportunity Attack or a Reaction's attack); a feature or an item is free and goes with any hit of its creature's in a fight. `done`: the features and items
// already taken on this hit (each once a hit).
function hitStage(s, e, t, atk, crit, ev, plan, moment, preview = null, offTurn = false, done = new Set()) {
  const out = [];
  if (!s.encounter || e.object || e.actions) return out;
  const later = moment === 'damaged', gone = () => later && (!!t.object || !!t.dead || !(t.hp > 0));
  if (gone()) return out;
  const spells = !later && !offTurn && current(s) === e.id, about = { flurry: plan.flurry === true };
  const mine = hitChoicesOf(e).filter((c) => hitMoment(c) === moment && (c.kind !== 'spell' || spells));
  if (!mine.length) return out;
  const take = (c, pick) => {
    if (c.kind === 'spell') {
      const sp = SPELLS[c.spell], free = pick.via ? freeHitCasts(e).find((x) => x.feat.id === pick.via && x.spell.id === sp.id)?.feat : null;
      const k = castOnHit(s, e, t, sp, free ? { via: free } : { slot: pick.slot }, ev);
      if (k) out.push(k);
      return;
    }
    done.add(c.id);
    const k = useOnHit(s, e, c, pick, ev);
    out.push(k);
    if (later) riderRun(s, e, t, k, ev);
  };
  if (plan.named) {
    for (const p of plan.named) {
      if (p.moment !== moment || (p.on === 'crit' && !crit) || gone()) continue;
      const c = mine.find((x) => x.id === (p.spell ?? p.id));
      if (!c) continue;
      if (c.kind === 'spell') take(c, p);
      else if (riderWays(s, e, c, atk, about)) take(c, p);      // checked again: it is not paid for where it no longer can be (a second moment the creature hit did not reach standing)
    }
    return out;
  }
  for (let guard = 0; guard < 8 && !gone(); guard++) {
    const cands = [];
    for (const c of mine) {
      if (done.has(c.id)) continue;
      const w = hitInstruction(s, e, c);
      if (w === 'never') continue;
      if (c.kind === 'spell') {
        const sp = SPELLS[c.spell], ways = hitWays(s, e, sp, atk);
        if (ways.slots.length || ways.free.length) cands.push({ c, sp, name: sp.name, ways, w });
      } else {
        const ways = riderWays(s, e, c, atk, about);
        if (ways) cands.push({ c, name: c.name, ways, w });
      }
    }
    // Taken without asking: a feature's free cast first, as it costs no slot, then the lowest slot; a feature or an item once, at its price paid once.
    const sure = cands.find((x) => x.w === 'always' || (x.w === 'crit' && crit));
    if (sure) { take(sure.c, !sure.sp ? {} : sure.ways.free.length ? { via: sure.ways.free[0].id } : { slot: sure.ways.slots[0] }); continue; }
    const asks = cands.filter((x) => x.w === 'ask');
    if (!asks.length) break;
    const how = (x) => (x.sp ? 'casts' : 'uses'), owed = (x) => (x.sp ? 'its Bonus Action and slot' : 'what it costs');
    // A creature set aside is never asked (shared.js `notAsked`; under `standIn` the DM's auto-play plays it, and must not wait on itself): its `ask` is read as `never` (Decision 10), and the DM is told which choice it did not make (DEBT T367 (1)), as a Reaction question is told in a note (shared.js `ask`).
    // Said once for each hero and choice in a fight, at the first hit (DEBT T370 (4)): the mark is `enc.told` (the DM's alone: `view.js` sends an encounter's named fields, and this is none; it goes with the fight, and a hit that asks is always in one, as `hitStage` returns out of any other).
    if (notAsked(s, e, 'ownHit')) {
      const aside = absentFor(s, e), played = awayHow(s, aside) === 'standIn';
      const told = (s.encounter.told ??= {});
      for (const x of asks) {
        const k = `${e.id}:${x.c.id}`;
        if (told[k]) continue;
        told[k] = true;
        ev.push({ type: 'manual', actor: e.id, name: x.name, partial: true, text: `${e.name} hit ${t.name} while ${aside === e ? '' : `${aside.name}, its master, is `}set aside${played ? ', played by the engine' : ''}. Its instruction for ${x.name} is to ask, which the engine does not do for a creature ${played ? 'it plays' : 'set aside'}, so it was not ${x.sp ? 'cast' : 'used'}, and it will not be offered again this fight (the DM is not told at each hit). If ${e.name} ${how(x)} it now, the DM applies it and marks ${owed(x)} used.` });
      }
      break;
    }
    // Nobody's: the DM is asked for a party character no player has claimed (#1527; hitchoices.js `heroOfNobody`), with the question a claimed hero's player gets; for any other
    // creature of the DM's, and where the action cannot stop (no copy of the game was taken), the DM is only told.
    const dm = !ownerOf(s, e);
    const told = () => { for (const x of asks) ev.push({ type: 'manual', actor: e.id, name: x.name, partial: true, text: `${e.name} hit ${t.name}. Its instruction for ${x.name} is to ask the DM: if it ${how(x)} it now, the DM applies it and marks ${owed(x)} used.` }); };
    if (dm && !heroOfNobody(s, e)) { told(); break; }
    // What the hit alone does, on a foe the party knows of (hitchoices.js `previewable`): where it puts the foe down a smite changes nothing and nothing is asked; otherwise the question says what the hit
    // has dealt so far. A creature the party does not know of is asked as before, with no word of the damage. Only the first round of questions (a second one follows a smite that is already in the damage).
    const pv = !later && !out.length && previewable(s, t) ? preview?.() ?? null : null;
    if (pv?.down) break;
    const concentrating = effectsOf(s).find((fx) => fx.source === e.id && fx.conc);
    const options = [];
    for (const x of asks) {
      if (!x.sp) { options.push({ reaction: x.c.id, name: x.name, kind: x.c.kind, ...(x.ways.counts ? { counts: x.ways.counts } : {}), ...(x.ways.modes ? { modes: x.ways.modes } : {}) }); continue; }
      const ends = x.sp.def.concentration && concentrating ? { ends: concentrating.name } : {};
      if (x.ways.slots.length) options.push({ reaction: x.sp.id, name: x.sp.name, kind: 'spell', slots: x.ways.slots, ...ends });
      for (const f of x.ways.free) options.push({ reaction: `${x.sp.id}@${f.id}`, name: `${x.sp.name} (${f.name}, no slot)`, kind: 'spell', free: true, ...ends });
    }
    // The DM's question at a hit on a creature the party does not know of is the DM's alone (`hush`: view-events.js `viewPrompt` then tells no player that the table waits). The DM is the only one
    // asked, so a table that waits would tell every player that the hero hit something they are sent nothing of (#1527, its review). A claimed hero's question is left as it was.
    const hush = dm && t.side !== 'party' && (!!t.hidden || unknown(s, t));
    const a = ask(s, e, { trigger: 'ownHit', moment, target: t.id, attack: atk.name, ...(crit ? { crit: true } : {}), ...(hush ? { hush: true } : {}), ...(pv && (pv.total > 0 || pv.more?.length) ? { total: pv.total, dtype: pv.dtype, ...(pv.more?.length ? { more: pv.more } : {}) } : {}) }, options, dm);
    if (dm && a === null) told();
    if (!a?.take) break;
    const rider = asks.find((y) => !y.sp && y.c.id === a.take);
    if (rider) {
      // `n` and `mode` are the answer's (engine.js `react` checks them against the question); one that does not fit what is asked here takes the least, or declines.
      const n = rider.ways.counts?.includes(a.n) ? a.n : 1, mode = rider.ways.modes ? rider.ways.modes.find((m) => m.id === a.mode)?.id : undefined;
      if (rider.ways.modes && mode === undefined) break;
      take(rider.c, { n, ...(mode !== undefined ? { mode } : {}) });
      continue;
    }
    const [id, via] = a.take.split('@'), x = asks.find((y) => y.sp?.id === id);
    if (!x) break;
    take(x.c, via ? { via } : { slot: a.slot ?? x.ways.slots[0] });
  }
  return out;
}

// The rest of what a choice at a hit does, after the damage: the steps that are not `withHit`, run on the creature hit, and the notes for what the engine did not do.
function hitAfter(s, e, t, casts, ev) {
  for (const k of casts) {
    if (!k.sp) { riderRun(s, e, t, k, ev); continue; }
    const rest = k.steps.filter((st) => !('damage' in st && st.withHit));
    if (rest.length && !t.dead) {
      const depth = s.stack?.length ?? 0, st = spellStats(e, s, k.sp.id);
      begin(s, { steps: rest, actor: e.id, targets: [t.id], src: { name: k.sp.name, dc: st.dc, attack: st.attack, range: k.sp.range, healMod: mod(e.abil[castAbilOf(e, k.sp.id)] ?? 10), ...(k.fx ? { fx: k.fx.id } : {}), spell: k.sp.id, slot: k.slot } });
      run(s, ev, KIT, depth);
    }
    if (k.fx?.bound) settle(s, ev, k.fx, [t]);
    if (k.sp.def.tier !== 'auto') ev.push({ type: 'manual', actor: e.id, name: k.sp.name, text: k.sp.def.text, partial: true });
    if (k.unscaled) ev.push({ type: 'manual', actor: e.id, name: k.sp.name, partial: true, text: `Cast with a level ${k.slot} slot. The engine could not add ${k.unscaled}; the DM does.` });
  }
}

// A weapon attack by a creature whose attacks are still flat records (monsters and
// hand-entered characters). Spells resolve through effect steps instead.
// `brutal`: a Brutal Strike option chosen for this attack ({ id, name, dice, effects, unique? },
// attacks.js, brutalFor): Advantage is given up, and a hit deals `dice` more and then runs the option.
// `cunning`: Cunning Strike options chosen for this attack (attacks.js, cunningFor): their cost in Sneak
// Attack dice is taken off before the dice are rolled, and their steps run after the damage, only if
// Sneak Attack is dealt. One that keeps its creature hidden (Stealth Attack) holds off the attack's
// unhiding to the end of the turn (attacks.js, endTurn); if it is not paid for, the attack unhides it.
// A creature targets another with an attack roll or a damaging spell, and that one is warded (the `ward` step: Sanctuary): it makes the saving throw first, against the ward's DC, and on a failure the attack or the
// spell is lost. The SRD lets it choose a new target instead; the engine takes the other way out, loses it, and tells the DM, who may let it choose again. True when it is lost. Area effects never come here.
export function wardCheck(s, e, t, ev, what = 'attack') {
  if (!e || !t || e.id === t.id || e.object !== undefined || !e.abil) return false;           // a trap or other thing on the map does not choose a target
  for (const fx of effectsOf(s)) for (const p of fx.parts) {
    if (p.ended || p.target !== t.id || !p.ward) continue;
    const { used, ...sv } = savingThrow(s, e, p.ward.save, p.ward.dc, null, null, null, null, ev, null, fx.spell ? true : undefined);
    const saved = { type: 'save', id: e.id, abil: p.ward.save, dc: p.ward.dc, ...sv, against: fx.name, ...(s.entities[fx.source] ? { by: fx.source } : {}), ...srcOf(s, fx.source, fx.id) };
    ev.push(saved);
    useUp(s, ev, used ?? []);
    resistFailure(s, e, sv, { matters: true }, ev, saved);              // Legendary Resistance (rolls.js): its attack or spell would be lost
    if (sv.success) return false;
    ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${e.name} failed its ${p.ward.save.toUpperCase()} save against ${fx.name}, so its ${what} against ${t.name} is lost. The rules let it choose a new target instead: the DM may allow that.` });
    return true;
  }
  return false;
}

// What a hit deals, from the weapon's dice to the one `damage()` that lands it (the part of `resolveAttack` after the hit stage): the weapon, its extras, Brutal Strike, Sneak Attack and every `withHit` part
// of the casts, all with `{ crit }`. `previewStrike` runs it on a copy of the game to see what the hit alone would do before a question is asked. Returns what the rest of the attack reads: the Cunning
// Strike options paid for, and the Sneak Attack notes the DM is owed.
function strikeDamage(s, e, t, atk, h, casts, ev) {
  const { crit, mode, real, cut, lurk, boost, brutal, cunning, keepHidden } = h;
  // Outside dice (docs/specs/outside-dice.md, Decision 5; stage O1a): everything the hit rolls is one question to an attacker who rolls its own damage, in its own action: the weapon's dice,
  // every extra part and what its features add (`dealtHit`), the dice already doubled on a Critical Hit. `strikeDice` throws them and asks no one; the damage lands after it.
  const unarmed = isUnarmed(atk);
  const [d, outside] = rollFor(s, unknown(s, t) ? null : e, 'damage', { label: `${atk.name} damage`, ev, crit, bonus: (x) => x.parts.reduce((n, p) => n + (p.bonus ?? 0), 0), against: t.id }, () => strikeDice(s, e, t, atk, h, casts, ev, unarmed));      // as the attack roll: not against a target the party does not know of
  if (outside.outside) for (const p of d.parts) if (p.dice?.length) p.outside = outside.outside;
  damage(s, t, d.parts, null, ev, { crit, ...(cut ? { cut } : {}), source: { weapon: !atk.spell && !unarmed, magical: !!atk.spell || atk.magic === true || !!atk.imbued?.length } });
  return { paid: d.paid, sneakLost: d.sneakLost, sneakOwed: d.sneakOwed };
}
function strikeDice(s, e, t, atk, h, casts, ev, unarmed) {
  const { crit, mode, real, lurk, boost, brutal, cunning, keepHidden } = h;
  const notes = [];
  const rs = [weaponRoll(s, e, atk, crit, notes)];
  const extras = boost.used.map((x) => { const r = tagged({ name: x.name }, () => roll(s, x.dice, { crit })); notes.push(`${x.name}: +${x.dice} ${x.type}${x.uses !== undefined ? ` (${Math.max(0, boost.left(x))} left)` : ''}`); return { amount: r.total, type: x.type, dice: r.dice, bonus: r.bonus, by: e.id }; });
  if (brutal) { rs.push(tagged({ name: 'Brutal Strike' }, () => roll(s, brutal.dice, { crit }))); notes.push(`Brutal Strike: ${brutal.name}`); }
  // `critDie` (the 2014 Half-Orc's Savage Attacks): on a Critical Hit with a weapon, more of the weapon's own damage die, rolled once each (not doubled), added to the extra damage.
  if (crit && !atk.spell) {
    const more = modifiers(s, e, 'damage.dealt', { attacker: e, target: t, hit: true, weapon: !isUnarmed(atk), unarmed: isUnarmed(atk), ranged: atk.type === 'ranged', ...(atk.abil ? { str: atk.abil === 'str' } : {}) }, 'attacker'), die_ = /(\d+)d(\d+)/.exec(atk.damage ?? '');
    if (more.critDie > 0 && die_) { rs.push(roll(s, `${more.critDie}d${die_[2]}`)); notes.push('extra weapon die on a Critical Hit'); }
  }
  if (atk.bonusOnAdv && mode === 'adv') rs.push(roll(s, atk.bonusOnAdv, { crit }));
  const sneakKey = `sneak:${e.id}`;
  let paid = null, sneakLost = null, sneakOwed = null;
  if (e.features.sneak && !atk.spell && (atk.finesse || atk.type === 'ranged') && !s.encounter?.flags[sneakKey] && (mode !== 'dis' || real !== 'dis')) {
    // An ally who is not Incapacitated: one the party does not know of is not counted where it knows of the attacker (T233; rolls.js `flankers`), and where it would have given Sneak Attack the DM is told after the damage.
    // For an attacker the party does not know of either, against a target it knows of, the creatures left out of its roll (`lurk`, rollToHit) are not counted here either (#1483; `flankAlone`).
    const { flank, lost } = lurk ? flankAlone(s, e, t, lurk) : flankers(s, e, t, living(s));
    if (mode !== 'dis' && (mode === 'adv' || flank)) {
      // Cunning Strike: the dice its effects cost are taken off before the roll.
      const cost = (cunning ?? []).reduce((a, o) => a + o.cost, 0), m = /^(\d+)d(\d+)$/.exec(e.features.sneak);
      const sneak = cost && m ? `${+m[1] - cost}d${m[2]}` : e.features.sneak, sr = tagged({ name: 'Sneak Attack' }, () => damageRoll(s, sneak, crit, 'Sneak Attack'));   // cunningFor leaves at least one die
      rs.push(sr);
      if (s.encounter) s.encounter.flags[sneakKey] = true;
      notes.push('Sneak Attack', ...(cunning ?? []).map((o) => `Cunning Strike: ${o.name}`));
      paid = cunning;
      // Dealt as at the same table with nobody there; where by the rules it is not owed (a Disadvantage, or no Advantage and no ally beside, with the creatures the party does not know of counted), the DM is told after the damage.
      if (real === 'dis' || (real !== 'adv' && !flank && !lost)) sneakOwed = { dice: sneak, total: sr.total, crit, how: real === 'dis' ? 'dis' : 'normal', cunning };
    } else if (real !== 'dis' && (real === 'adv' || flank || lost)) sneakLost = { lost, how: lost ? 'flank' : real };
  }
  if (cunning && !paid) notes.push('No Sneak Attack, so no Cunning Strike');
  if (keepHidden) { if (paid && s.encounter) s.encounter.flags[`stealth:${e.id}`] = true; else unhide(s, e, ev, 'attack'); }
  if (notes.length) ev.push({ type: 'note', id: e.id, text: notes.join(', ') });
  const r = together(...rs);
  // An Unarmed Strike is a melee attack made with the body, not "an attack with a weapon" (SRD, Unarmed Strike): `weapon` is false for it, and
  // `unarmed` says so, so a rider the SRD gives to "a weapon or an Unarmed Strike" can still tell it from a spell (`attack.weaponOrUnarmed`).
  const parts = dealtHit(s, e, t, [{ amount: r.total, type: atk.dtype, dice: r.dice, bonus: r.bonus, by: e.id }, ...extras, ...hitParts(s, e, t, casts, crit)], { hit: true, weapon: !atk.spell && !unarmed, unarmed, ranged: atk.type === 'ranged', ...(isWeapon(atk) ? { item: weaponKey(atk) } : {}), ...(atk.abil ? { str: atk.abil === 'str' } : {}), ...(atk.strike ? { cantrip: true, spellId: atk.strike.spell } : {}) }, crit);
  return { parts, paid, sneakLost, sneakOwed };
}

// What the hit alone would do to `t`, found by dealing it on a copy of the game (`strikeDamage` with no cast, the dice the real run will roll: nothing is rolled between the question and the
// damage). Read by `hitStage` before it asks, and never changes the game. null where the copy cannot tell (a reaction it would have to ask, the work ceiling): the question is then asked as
// it always was.
function previewStrike(s, e, t, atk, h) {
  // With outside dice the damage is not known until its roller has rolled it, which is after this question: the trial gives up at the first die it would have to ask for (`RUN.trial`,
  // shared.js `tapDie`), reads none of the answers, and the question is asked as it always was (docs/specs/outside-dice.md, Build notes: O1a).
  const run = RUN, was = run?.trial;
  try {
    if (run) run.trial = true;
    const c = structuredClone({ ...s, timeline: null }), ev = [];
    strikeDamage(c, c.entities[e.id], c.entities[t.id], atk, h, [], ev);
    return strikeAlone(ev, c.entities[t.id], atk.dtype ?? null);
  } catch { return null; } finally { if (run) { if (was === undefined) delete run.trial; else run.trial = was; } }
}

export function resolveAttack(s, e, t, atk0, ev, extra = {}, { brutal = null, cunning = null, onHit = null } = {}) {
  if (wardCheck(s, e, t, ev, 'attack')) return;
  endWards(s, ev, e.id, `${e.name} made an attack roll`);
  // A weapon changed by a spell or a feature (imbue.js): every attack with it reads the record through `armed`; the type that hurts the target most is taken.
  // A weapon attack a spell makes (`weaponAttack`, below; True Strike) may deal the spell's own type instead (`strike.types`): added to what a spell that changed the weapon allows.
  const atk0b = armed(s, e, atk0), alts = [...new Set([...(atk0b.alt ?? []), ...(atk0.strike?.types ?? [])])].filter((x) => x !== atk0b.dtype), atk = alts.length ? { ...atk0b, alt: alts, dtype: bestType(s, t, [atk0b.dtype, ...alts]) } : atk0b;
  const keepHidden = !!e.hiding && !!cunning?.some((o) => o.keepHidden);
  const { hit, crit, mode, real, cut, lurk = null } = rollToHit(s, e, t, atk, ev, extra, { forgo: !!brutal, keepHidden });
  endActs(s, ev, e.id, `${e.name} made an attack roll`);      // Invisibility ends after the roll that ends it: the roll had its Advantage (#1206)
  const boost = spendExtras(s, e, atk0, hit, ev);
  if (hit && atk0.strike?.extra) boost.used.push({ ...atk0.strike.extra });           // the dice a spell's weapon attack adds to its hit (True Strike), rolled and doubled on a Critical Hit with the rest
  if (!hit) { if (keepHidden) unhide(s, e, ev, 'attack'); useUp(s, ev, boost.spent); return; }
  // What its creature may do now that the hit is settled, before any damage is rolled: a smite (docs/specs/on-hit.md, Decision 3, step 3).
  const h = { crit, mode, real, cut, lurk, boost, brutal, cunning, keepHidden };
  // `onHit` is the plan `hitNamed` made where the attack was paid for ({ named, flurry }); an attack with none (an Opportunity Attack, Retaliation, a strike before the fight) names nothing.
  const plan = onHit && !Array.isArray(onHit) ? onHit : { named: onHit, flurry: false }, offTurn = !!(extra.opportunity || extra.reaction), taken = new Set();
  const casts = hitStage(s, e, t, atk, crit, ev, plan, 'hit', () => previewStrike(s, e, t, atk, h), offTurn, taken);
  const { paid, sneakLost, sneakOwed } = strikeDamage(s, e, t, atk, h, casts, ev);
  useUp(s, ev, boost.spent);                                      // the last use of an imbue's extra dice is spent with this hit (imbue.js)
  if (atk.onHit === 'prone') condition(s, t, 'prone', ev);
  if (brutal && !t.dead) strikeEffect(s, e, t, brutal, ev);
  for (const o of paid ?? []) if (o.effects && !t.dead) strikeEffect(s, e, t, o, ev);
  if (sneakLost) sneakNote(ev, e, t, atk, sneakLost.lost, e.features.sneak, crit, sneakLost.how, cunning);      // the players are told nothing: the DM settles it
  if (sneakOwed) sneakOwedNote(ev, e, t, atk, sneakOwed);                                          // the same, the other way: dealt and not owed
  hitAfter(s, e, t, casts, ev);
  // The second moment (Decision 1): the choices with no damage of the hit's, offered now the damage is dealt, and only while the creature hit is up (Stunning Strike, Open Hand Technique).
  hitStage(s, e, t, atk, crit, ev, plan, 'damaged', null, offTurn, taken);
  nextHits(s, e, t, atk, ev);                                      // a rider armed for the next hit with this item (Decision 7), after every choice
}

// A weapon attack record's damage with `d` more (or less) added to the flat number its dice carry: "1d8+3" and 1 is "1d8+4"; a weapon that deals a fixed number ("+1") is the number.
const shifted = (damage, d) => {
  if (!d) return damage;
  const sign = (n) => (n >= 0 ? `+${n}` : `${n}`);
  if (/^[+-]?\d+$/.test(damage)) return sign(Number(damage) + d);
  const m = /^(.*?)([+-]\d+)?$/.exec(damage), flat = (m[2] ? Number(m[2]) : 0) + d;
  return flat ? `${m[1]}${sign(flat)}` : m[1];
};

// `weaponAttack` (docs/specs/on-hit.md, Decision 8; stage O5, True Strike; the effect step runs it, effects.js): one attack with the caster's weapon attack record the cast named (`f.src.weapon`), made by `resolveAttack` as the `attack`
// action makes one and so with all of it: Advantage and Disadvantage, cover, Sneak Attack, the choices after a hit (a smite) and the damage by type. It is not the Attack action, so Extra Attack and what only that action gives are
// not in it, and it is not a spell attack. The spellcasting ability takes the place of Strength or Dexterity in the attack and damage rolls (the record's numbers move by the difference of the two modifiers); `step.types` are the
// damage types it may deal instead of the weapon's own (the one that hurts the target most is taken, as Divine Strike's is); `step.extra` ({ type, dice }, worked out for the caster's level by effects.js `scaleSteps`)
// is rolled with a hit as more damage of its own type. A record made before the engine could change one (no `die`), one the caster is not trained with, or one the caster no longer has returns null: the cast was checked
// before it was paid for (engine/casting.js `strikeFor`), so this is only a weapon put away between, and the DM makes the attack. Returns { hit, crit, mode } for the branches that follow.
export function weaponAttack(s, e, t, step, f, ev) {
  const rec = (e.attacks ?? []).find((a) => a.id === f.src.weapon);
  if (!rec || !isWeapon(rec) || !baked(rec) || rec.untrained || !e.abil) return null;
  const abil = castAbilOf(e, f.src.spell), d = mod(e.abil[abil] ?? 10) - mod(e.abil[rec.abil] ?? 10);
  const strike = { spell: f.src.spell, ...(step.types?.length ? { types: [...step.types] } : {}), ...(step.extra?.dice && step.extra.type ? { extra: { name: f.src.name, dice: step.extra.dice, type: step.extra.type } } : {}) };
  const from = ev.length;
  spendLoad(s, e, rec);                              // a shot like any other: a Sling beside a Shield is then unloaded (weapons.js `oneShot`, #2089)
  resolveAttack(s, e, t, { ...rec, abil, bonus: rec.bonus + d, damage: shifted(rec.damage, d), strike }, ev);
  const last = ev.slice(from).findLast((x) => x.type === 'attack' && x.actor === e.id && x.target === t.id);
  return { hit: !!last?.hit, crit: !!last?.crit, mode: last?.mode };
}

// The Shove option of an Unarmed Strike (SRD "Unarmed Strike", Shove; docs/specs/grapple-shove.md, Decision 1): no attack roll, so
// nothing that waits for a hit or a miss happens. The target saves with Strength or Dexterity (the engine takes the better, `bestSave`)
// against 8 + the attacker's Strength modifier + Proficiency Bonus (the Unarmed Strike's `dc`, or worked out here for a record made
// before it had one, with the ability the attack uses). On a failure it is pushed 5 feet away (`push`: stops at a wall, a drop or a
// creature, provokes nothing, asks a rider) or made Prone (`condition`: immunity is told, the attack is spent). `a.shove` is
// 'push' or 'prone', chosen when the Shove is declared (attacks.js).
// The Grapple option (stage G2): the same save; on a failure the target has the Grappled condition, held by `e`'s hand with the
// save's DC as its escape DC and a range of 5 feet (`grip`). `option` is 'grapple' or 'shove' (then `shove` says which).
export const strikeDC = (e, atk) => (Number.isInteger(atk.dc) ? atk.dc : 8 + mod(e.abil[atk.abil ?? 'str']) + e.prof);
export function strikeOption(s, e, t, atk, option, shove, ev) {
  const dc = strikeDC(e, atk);
  ev.push({ type: 'strikeOption', actor: e.id, target: t.id, option, ...(option === 'shove' ? { shove } : {}) });
  renew(s, e, t);                                                       // making an enemy save keeps a Rage going
  const about = option === 'grapple' ? ['grappled'] : shove === 'prone' ? ['prone'] : null, abil = bestSave(s, t, ['str', 'dex'], e, about, ev);
  const { used, ...sv } = savingThrow(s, t, abil, dc, null, e, null, null, ev, about, false);      // a Shove or Grapple is no magic
  const saved = { type: 'save', id: t.id, abil, dc, by: e.id, ...sv, ...srcOf(s, e.id) };
  ev.push(saved);
  useUp(s, ev, used ?? []);
  resistFailure(s, t, sv, { onFail: [option === 'grapple' ? { condition: 'grappled' } : shove === 'prone' ? { condition: 'prone' } : { move: 5 }] }, ev, saved);      // Legendary Resistance (rolls.js)
  if (sv.success) return;
  if (option === 'grapple') { grip(s, t, { by: e.id, with: 'hand', escape: dc, range: 5 }, ev); return; }
  if (shove === 'prone') {
    if (t.cond.prone) ev.push({ type: 'note', id: t.id, text: `${t.name} is already Prone` });      // allowed: the attack is spent, nothing changes
    else condition(s, t, 'prone', ev);
    return;
  }
  const mark = ev.length, went = push(s, t, 5, 'away', e.pos, ev);
  if (went === 'blocked' && !ev.slice(mark).some((x) => x.type === 'note' && x.id === t.id)) ev.push({ type: 'note', id: t.id, text: `${t.name} is not pushed: something is in the way` });
  // A creature off the ground has no step the engine can take it along (a flyer, a creature in the air), and the SRD lets it be pushed.
  else if (went === 'aloft') ev.push({ type: 'manual', actor: e.id, name: 'Shove', partial: true,
    text: `${t.name} failed the save against ${e.name}'s Shove and is not standing on anything, so the engine cannot push it. The DM moves ${t.name} 5 ft away from ${e.name}.` });
}

// What a choice made for a hit does to its target after the damage (a Brutal Strike option): its
// steps, on a lasting effect bound to its parts when they have an ending. `unique`: an earlier one
// of the same option on that target, from anyone, ends first ("only the most recent one").
// With `duration` (a Cunning Strike's Poison), its steps hang on a lasting effect of that length, dropped
// if they put nothing on the target. The DC of a save that ends what it did is its own save's.
export function strikeEffect(s, e, t, o, ev) {
  if (o.unique) for (const fx of [...effectsOf(s)]) if (fx.option === o.id && fx.parts.some((p) => p.target === t.id && !p.ended)) endEffect(s, ev, fx, `a new ${o.name}`);
  const steps = structuredClone(o.effects);
  let fx = null, dc;
  walkSteps(steps, (x) => { if (dc === undefined && 'save' in x && typeof x.dc === 'number') dc = x.dc; });
  if (o.duration) {
    fx = startEffect(s, { name: o.name, spell: null, source: e.id, conc: false, duration: o.duration });
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: e.id, conc: false, lasts: fx.lasts, targets: [t.id] });
  } else fx = boundEffect(s, o.name, e.id, steps);
  if (fx) fx.option = o.id;
  const depth = s.stack?.length ?? 0;
  begin(s, { steps, actor: e.id, targets: [t.id], src: { name: o.name, ...(dc !== undefined ? { dc } : {}), ...(fx ? { fx: fx.id } : {}) } });
  if (depth) run(s, ev, KIT, depth); else resolve(s, ev);
  if (fx?.bound) settle(s, ev, fx, [t]);
  else if (fx && !fx.parts.length) endEffect(s, ev, fx, 'it took no hold');
}

// Run an action's effect steps against its targets. Costs are the caller's. `tag` marks the
// attack event (an Opportunity Attack).
export function runAction(s, e, def, targets, hexes, origin, ev, tag = null) {
  showPlace(s, e, ev);
  for (const t of targets ?? []) if (t.id !== e.id) { if (def.target.creature) showPlace(s, t, ev); else reveal(s, t, ev); }
  const c = def.target.creature;
  // An attack roll says what it is in its own event; anything else (a breath, a gaze) is announced.
  if (!('attack' in def.effects[0])) ev.push({ type: 'act', actor: e.id, action: def.id, name: def.name, hexes, targets: (targets ?? []).map((t) => t.id) });
  const steps = structuredClone(def.effects), fx = boundEffect(s, def.name, e.id, steps);
  masterDc(s, e, steps);
  endingsTakeSaveDc(steps);
  begin(s, {
    steps, actor: e.id, targets: targets === null ? null : targets.map((t) => t.id),
    src: { name: def.name, action: def.id, ...(c ? { reach: c.reach, rangeBand: c.range, range: c.range?.[1] ?? c.reach } : {}), ...(origin ? { origin } : {}), ...(tag ? { tag } : {}), ...(fx ? { fx: fx.id } : {}) },
    shared: def.target.area && targets ? sharedRolls(s, def.effects) : null,
  });
  resolve(s, ev);
  if (fx) settle(s, ev, fx, targets ?? []);
}

// ---------- grapples (docs/specs/grapple-shove.md, Decisions 2 and 3) ----------
// A bonded creature leaves the map: `why` is 'hp0' (it dropped to 0 Hit Points and its bond says it
// vanishes), 'ended' (the lasting effect that kept it ended), 'master' (its master died), 'rest' (its master
// finished a Long Rest, rests.js), 'leash' (it ended too far from its master), 'dismissed', and in a later
// stage 'replaced'. What it was concentrating on and its own lasting effects
// end; a part of another's effect that was on it ends (the effect too, if nothing else was left of it);
// it leaves the fight order (its own turn, if it is going on, passes); what it carried stays behind; the
// record goes. `vanished { id, name, why }` carries `seen` when the party knew of it just before and
// `party` when it was the party's, since view.js can no longer look it up (hidden-information.md).
// `knew` false: the party did not know of it when it was last in play (a creature banished unseen), so it goes as an unseen one goes whatever it could be seen as now.
export function vanish(s, e, why, ev, knew = true) {
  const seen = knew && !unknown(s, e), party = e.side === 'party', name = e.name;
  if (!seen) return vanishUnseen(s, e, why, ev);
  const shown = seenName(e);                          // what players were shown of it, for the fight's rewards (A3)
  settleSeen(s, e, ev);
  for (const x of Object.values(s.entities)) if (x.follow === e.id) unfollow(s, x, ev);
  if (e.follow) unfollow(s, e, ev);
  leaveGear(s, e, ev, false);
  const enc = s.encounter;
  let theirs = false;
  if (enc) {
    const i = enc.order.findIndex((o) => o.id === e.id);
    if (i >= 0) {
      theirs = i === enc.turn;
      enc.order.splice(i, 1);
      if (i <= enc.turn) enc.turn--;                  // its own turn: the one before stands, and the turn passes below
      if (enc.moved) { delete enc.moved[e.id]; if (!Object.keys(enc.moved).length) delete enc.moved; }
      if (enc.held) delete enc.held[e.id];
      // A foe that took part counts toward the fight's XP as any foe does (companions.md, amendment A3): its record
      // goes, so the fight keeps what the conclusion needs of it (rewards.js, concludeFight). Only a creature the
      // party saw vanish comes here; one it could not see stays as a husk in the order (vanishUnseen) and counts there.
      if (e.side === 'foe') (enc.gone ??= []).push({ id: e.id, name, shown, tpl: e.tpl ?? null });
    }
    // Flags that name it (`hit:<id>:<target>`, `attacked:<id>`) go with it: once it is gone nothing can tell
    // whether players may know of it (view.js filters flags by the creatures there are; review of #313, L2).
    for (const k of Object.keys(enc.flags ?? {})) if (k.split(':').includes(e.id)) delete enc.flags[k];
  }
  // The last foe of a fight to fall vanishes after the fight's conclusion is made (settleBonds runs after the
  // action): marked there, so the card names it as it names a corpse (review of #330, M1).
  const due = !enc && s.conclusion && !s.conclusion.published ? s.conclusion.foes.find((f) => f.id === e.id && !f.gone) : null;
  if (due) Object.assign(due, { gone: true, shown });
  delete s.entities[e.id];
  ev.push({ type: 'vanished', id: e.id, name, why, seen: true, ...(party ? { party: true } : {}) });
  if (why === 'hp0' && e.bond?.kind === 'object')
    ev.push({ type: 'manual', actor: null, name, partial: true, text: `${name} reverts to the object it was. The damage that took it past 0 carries over to that object: the DM's to apply.` });
  if (!s.encounter) return;
  checkEnd(s, ev);
  if (s.encounter && theirs) advanceTurn(s, ev);
}

// A weapon changed for a while (imbue.js) that its creature no longer has a record for (put away, a remake without it, the creature gone) is not changed any more
// ("The spell ends early if ... you let go of the weapon"; Sacred Weapon: "if you aren't carrying the weapon"). Run with the settle pass after every action.
export function settleImbue(s, ev) {
  for (const fx of [...effectsOf(s)]) {
    let ended = false;
    for (const p of fx.parts) {
      if (!p.imbue || p.ended) continue;
      const h = Object.hasOwn(s.entities, p.target) ? s.entities[p.target] : null;
      if (h?.form && !h.dead) continue;                                  // in a form (Wild Shape) its gear is still its own, held or not
      if (h && !h.dead && (h.attacks ?? []).some((a) => a.weapon && weaponKey(a) === p.imbue.weapon)) continue;
      p.ended = true; ended = true;
    }
    if (ended && fx.parts.every((p) => p.ended)) endEffect(s, ev, fx, 'the weapon is no longer held');
  }
}

// After every action (engine.js, apply): a companion at 0 Hit Points whose bond says it vanishes, one
// kept by a lasting effect that no longer holds it (its `summon` part ended, or the effect did: durations.js,
// holds), one whose bond ends when its master dies and whose master is dead, and one farther than its leash
// from its master, leave the map (vanish). In the order the creatures are kept, so it replays exactly.
export function settleBonds(s, ev) {
  settleWards(s, ev);                                                  // a Warding Bond whose caster is down or too far away (`bondHolds`)
  settleImbue(s, ev);                                                  // a weapon no longer held is no longer imbued (imbue.js)
  settleRiders(s, ev);
  // A creature banished for good (ON.banishEnd): out of the demiplane's reach and out of the game, as any creature that vanishes goes.
  for (const e of Object.values(s.entities).filter((x) => x.melded?.gone === true)) { const knew = e.melded.known !== false; delete e.melded; vanish(s, e, 'banished', ev, knew); }
  const n = ev.length;
  for (const e of Object.values(s.entities).filter((x) => x.bond)) {
    if (!Object.hasOwn(s.entities, e.id) || e.vanished) continue;      // gone already (vanishUnseen)
    const b = e.bond, m = typeof b.to === 'string' && Object.hasOwn(s.entities, b.to) ? s.entities[b.to] : null;
    if ((e.dead || e.hp <= 0) && b.at0 === 'vanish') vanish(s, e, 'hp0', ev);
    else if (b.fx && !holds(s, e)) { if (b.lapse === 'foe') lapse(s, e, m, ev); else vanish(s, e, 'ended', ev); }
    else if (m?.dead && Array.isArray(b.ends) && b.ends.includes('masterDies')) vanish(s, e, 'master', ev);
    else if (m && !e.dead && Number.isFinite(b.leash) && apart(s, e, m) * FT > b.leash) vanish(s, e, 'leash', ev);
  }
  // A mount that vanished just now (a Find Steed whose master died with someone else on it) leaves its rider down where
  // it stands in this same action, not at the next one (found by the C7 stress loop: the ride was half a pair between).
  if (ev.slice(n).some((x) => x.type === 'vanished')) settleRiders(s, ev);
  // A companion whose place behind its master can now be taken (its master joined, or came to be known to the
  // party) takes it, if that is safe in the middle of the round (world.js, followMasters).
  followMasters(s, true);
}

// ---------- the summon step (docs/specs/companions.md, Decision 2; stage C3) ----------

// Make the creatures `src.summon` names (checked when the spell was cast, engine/casting.js): each an ordinary
// creature from the baked block or the pack monster, on its master's side, with a bond to it. One made by a
// spell that lasts is a part of that spell's lasting effect (`{ target, summon: true }`), so ending the effect
// ends it (settleBonds). A foe's is named as the DM's `spawn` names a creature ("Giant Wasp 2"), so its name
// says nothing of its master; the party's is "Ven's Giant Wasp". It joins a fight going on if it stands in the
// arena, as a spawned creature does, straight after a master the party knows of (world.js, joinEncounter).
// `summoned { id, by, kind, fx? }`: players get it as `spawned` unless they know of its master (view.js).
function summon(s, m, step, src, ev) {
  const pick = src.summon;
  if (!pick) return ev.push({ type: 'manual', actor: m.id, name: src.name, text: `${src.name} names no spaces for the engine to summon into. The DM adds the creature.` });
  if (step.on === 'corpse') return pick.ids ? raise(s, m, step, src, ev) : corpseHandOver(m, step, src, ev);
  if (pick.reform) return reform(s, m, step, src, ev);
  if (!pick.at) return summonHandOver(s, m, step, src, ev);
  const made = summonMade(step, pick, pick.slot, pick.caster), record = overRecord(made.record, step.over);
  const fx = src.fx ? effectsOf(s).find((x) => x.id === src.fx) ?? null : null;
  const b = step.bond;
  // One per master (`one: 'replace'`, Find Steed): the one the master had goes first, so its space is free for the new one.
  for (const id of pick.replace ?? []) if (Object.hasOwn(s.entities, id)) vanish(s, s.entities[id], 'replaced', ev);
  for (const want of pick.at) {
    const at = summonSpot(s, m, src, { size: record.size }, want, ev);      // shared with creatures the master did not know of (companionsteps.js, DEBT W108)
    if (!at) continue;
    const id = `m${++s.seq}`;
    const n = Object.values(s.entities).filter((o) => o.tpl === made.tplId && (!CONTENT.summons[made.tplId] || o.name?.startsWith(`${made.name} `))).length + 1;
    const bond = { to: m.id, kind: b.kind, source: src.spell ?? null, fx: fx ? fx.id : null, turn: b.turn, orders: b.orders ?? 'free', at0: b.at0, ends: [...(b.ends ?? [])],
      ...(b.range !== undefined ? { range: b.range } : {}), ...(b.leash ? { leash: b.leash } : {}), ...(b.noAttack ? { noAttack: true } : {}), ...(b.cost ? { cost: b.cost } : {}), ...(b.thing ? { thing: true } : {}), ...(b.mount ? { mount: b.mount } : {}), ...(b.teleport ? { teleport: b.teleport } : {}), slot: pick.slot, commanded: b.first === 'commanded' && (s.encounter || b.turn === 'none') ? { order: null, at: s.encounter ? turnKey(s) : null, ...(b.teleport && s.encounter ? { first: true } : {}) } : null, auto: false };
    const e = makeEntity(record, { id, tpl: made.tplId, name: m.side === 'party' ? `${m.name}'s ${made.name}` : `${made.name} ${n}`, pos: at, side: m.side, ...(made.type ? { type: made.type } : {}), bond });
    invested(m, e, pick, ev);
    s.entities[id] = e;
    if (e.bond.turn === 'none' && e.bond.commanded) fillMove(s, e);          // the cast gave its first command (`first: 'commanded'`)
    if (fx) fx.parts.push({ target: id, summon: true });
    ev.push({ type: 'summoned', id, by: m.id, kind: b.kind, ...(fx ? { fx: fx.id } : {}) });
    if (e.side === 'party') lookAround(s, ev, [e]);                 // what a party member sees, the party sees
    if (s.encounter?.arena[col(at)]) joinEncounter(s, e, ev);
  }
}

// ---------- one per master, and the pocket dimension (Decisions 2 and 6; stage C5c) ----------

// A familiar dismissed to its master's pocket dimension (companions.js, `dismiss`; Decision 6): it leaves the map. What it
// wore or carried stays in its space (SRD: "Whenever the familiar ... disappears into the pocket dimension, it leaves behind
// in its space anything it was wearing or carrying"; leaveGear). What it did that lasts ends, and what was on it, as for a
// creature that vanished (settleSeen); those following it stop; it leaves the fight's order. Its record, with its Hit Points,
// goes to `m.pocket[id]`, out of `state.entities`, so nothing on the map, in sight or in the fight sees it. `pocketed { id, by,
// name, seen?, party? }`: `seen` when the party knew of it just before, as `vanished` says it (view.js).
export function pocket(s, m, e, ev) {
  const seen = !unknown(s, e), party = e.side === 'party', name = e.name;
  settleSeen(s, e, ev, 'went to a pocket dimension');
  for (const x of Object.values(s.entities)) if (x.follow === e.id) unfollow(s, x, ev);
  if (e.follow) unfollow(s, e, ev);
  const lit = e.light?.item && LIGHTS[e.light.item] ? LIGHTS[e.light.item].name : null;
  if (lit) e.gear = [...(Array.isArray(e.gear) ? e.gear : []), lit];
  else if (e.light) ev.push({ type: 'manual', actor: null, name, partial: true, text: `${name} carried a light (${e.light.bright} ft bright, ${e.light.dim} ft dim) that is no named item. It went to a pocket dimension without it: the DM sets the light down in its space if it should go on shining.` });
  leaveGear(s, e, ev, !seen, 'went to a pocket dimension');
  e.gear = [];
  if (Array.isArray(e.sheet?.items)) { e.sheet.items = []; delete e.sheet.attuning; }
  for (const c of LEFT_IN_POCKET) if (e.cond) delete e.cond[c];
  delete e.hiding; delete e.away;
  // A light it carried is one of the things it carried: it stays too (leaveGear puts a torch or lamp by name on the pile).
  delete e.light;
  const fought = inFight(s, e.id), theirs = outOfOrder(s, e);
  // A foe the party saw leave a fight counts toward its XP as one that vanished does (A3); back in the fight's order before
  // the end, it is counted there and not twice (rewards.js, concludeFight).
  if (fought && seen && e.side === 'foe' && !(s.encounter.gone ?? []).some((g) => g.id === e.id)) (s.encounter.gone ??= []).push({ id: e.id, name, shown: seenName(e), tpl: e.tpl ?? null });
  delete s.entities[e.id];
  if (!m.pocket || typeof m.pocket !== 'object' || Array.isArray(m.pocket)) m.pocket = {};
  m.pocket[e.id] = e;
  ev.push({ type: 'pocketed', id: e.id, by: m.id, name, ...(seen ? { seen: true } : {}), ...(party ? { party: true } : {}) });
  if (!s.encounter) return;
  checkEnd(s, ev);
  if (s.encounter && theirs) advanceTurn(s, ev);
}

// ---------- actions ----------

// Run the effect stack to the end, then whatever zones went off while it ran (zones.js).
export function resolve(s, ev) { run(s, ev, KIT); flushZones(s, ev, KIT); }

// The engine's machinery, lent to the effect runner (effects.js) so it need not know our internals.
// Evasion (a built character's `evasion`): only while it is not Incapacitated.
export const evades = (t) => !t.object && !incapacitated(t) && (t.feats ?? []).some((f) => f.evasion);

// Why a spell's area was handed to the DM, where it is one the engine will not place: a cube of more than 1,000 feet (effects.js, aimable).
function whyNobody(src) {
  const area = typeof src.spell === 'string' && Object.hasOwn(SPELLS, src.spell) ? SPELLS[src.spell].def.target?.area : null;
  return area?.shape === 'cube' && area.size > CUBE_AIM_MAX ? 'Its area is a cube of more than 1,000 feet, which the engine does not place. The DM places the area, picks the creatures it catches and applies the effect. ' : '';
}
ON.sizeEnd = sizeEnd;

// ---------- Polymorph (a `polymorph` step; docs/specs/rules-expansion.md, "Build notes: wave 5 part 4") ----------
// "A creature you can see" (Conjure Animals, zones.js `seen`): `c` sees `t` by the sight rules (sight.js), and `t` is not hiding from it; for a caster of the party, not a creature the DM hid or one the party does not
// know of either (what the players could not be shown is not forced to save). Judged on what the caster's side knows, never on who is there.
const seenBy = (s, c, t) => canSee(s, c, t) !== 'no' && !hiddenFrom(t, c) && !(c.side === 'party' && (t.hidden || unknown(s, t)));
// The two KIT steps that change an ability score also work out again what was made from it (sheets.js `redrain`, #1187): rolls.js is below sheets.js and cannot.
const drainK = (s, t, step, ev) => { const was = JSON.stringify(t.abilLost); abilityDrop(s, t, step, ev); if (JSON.stringify(t.abilLost) !== was) redrain(s, t, ev); };
const cureK = (s, t, list, ev) => { const was = JSON.stringify(t.abilLost); const r = cure(s, t, list, ev); if (list.includes('abilityScore') && JSON.stringify(t.abilLost) !== was) redrain(s, t, ev); return r; };
// A `grant` step (Goodberry): `count` of a pack item put among the carried gear of the creature the step works on, each marked `from` the lasting
// effect it is part of (durations.js `vanishItems` takes them all when the effect ends); the effect gets a part that says so. Returns false where the
// engine cannot: no lasting effect to hang it on, no such item at this table, a creature with no sheet (its gear is names, which carry no mark: the
// DM hands the items out and takes them back), or a sheet that cannot hold them.
export function grantItems(s, t, step, f, ev) {
  const fx = f?.src.fx ? effectsOf(s).find((x) => x.id === f.src.fx) : null, { item, count } = step.grant;
  if (!fx || fx.bound || !t.sheet || !Object.hasOwn(CONTENT.items, item)) return false;
  const made = tryLand(s, t, Array.from({ length: count }, () => ({ item, from: fx.id })), ev);
  if (!made) return false;
  fx.parts.push({ target: t.id, items: { item, name: CONTENT.items[item].name } });
  ev.push({ type: 'gear', id: t.id, item: `${count > 1 ? `${count} ` : ''}${CONTENT.items[item].name}`, pack: item, why: 'granted' });
  return true;
}
// The `fall` step of an object's trigger, run for a creature: the pit that is running it is the object the frame names (`src.object`), whether or not the placement gives its own depth (effects.js passes the object only
// when it does), so that a pit with the definition's 10 feet is a hole too. Any other fall (a spell's step) is as it was.
// What a pit does after the fall is at its bottom (the Spiked Pit's 2d8 Piercing). A creature that is not at the bottom of this pit afterwards (a pit that could not be dug, a flyer over the lid, a bottom with no room, a
// creature too big for it, one that fell back onto the rim) is not there, so the steps still to run that act on it are not run, and the DM is told which (docs/specs/maps-and-objects.md, "Build notes: room at the bottom of a
// pit" and "Build notes: pit leftovers"). The steps that do not act on the creature (`stays`) still run.
const stays = (st) => { const k = stepKind(st); return k === 'set' || k === 'manual' || k === 'objects' || (k === 'reveal' && st.reveal !== 'target'); };
const saidOf = (st) => { const k = stepKind(st); return k === 'damage' ? `${st.damage} ${st.type ?? ''} damage`.replace('  ', ' ') : k; };
// Is `t` at the bottom of pit `o`: one of its hexes is the pit's own, and it is as low as the pit's floor (the pit's own dug floor, or, for a pit with a floor within a deeper fall, 10 feet or more under the lid)?
function atBottom(s, t, o) {
  if (!t.pos || !s.map.levels.some((l) => l.id === o.level)) return false;
  const bottom = o.sunk ? objectZ(s, o) : objectZ(s, o) - 10;
  return (t.pos.z ?? 0) <= bottom && footprint(t, t.pos, gridOf(s.map)).some((f) => col(f) === col(o.at));
}
function stepFall(s, t, feet, ev, into = null, from = null, sent = false) {
  const named = into ?? (feet === 10 ? s.map.objects.find((x) => x.id === s.stack?.at(-1)?.src?.object) ?? null : null);
  const frame = named ? s.stack?.at(-1) : null;
  const out = fall(s, t, feet, ev, named, from, sent);
  if (frame && s.stack?.at(-1) === frame && frame.src?.object === named.id && t.pos && frame.i < frame.steps.length && !atBottom(s, t, named)) {
    const kept = frame.steps.map((st, k) => [st, k]).filter(([st, k]) => k < frame.i || stays(st)), skipped = frame.steps.slice(frame.i).filter((st) => !stays(st));
    if (skipped.length) {
      // The frame gets a list of its own (the steps may be the definition's, or the one every creature of an area shares), and the rolls shared by an area follow their steps to their new places.
      const path = frame.path ?? '', now = {};
      for (const [key, v] of Object.entries(frame.shared ?? {})) {
        const m = key.startsWith(path) ? /^(\d+)(.*)$/.exec(key.slice(path.length)) : null, n = m ? kept.findIndex(([, k]) => k === Number(m[1])) : -1;
        if (n >= 0) now[`${path}${n}${m[2]}`] = v;
      }
      frame.steps = kept.map(([st]) => st);
      if (frame.shared) frame.shared = now;
      ev.push({ type: 'manual', actor: null, name: objectName(named), partial: true, text: `${t.name} is not at the bottom of ${objectName(named)}, and what it does there (${skipped.map(saidOf).join(', ')}) is not done to it. If ${t.name} ends up at the bottom, the DM deals the rest of it.` });
    }
  }
  return out;
}
export const KIT = { leap, unknown, objectsStruck, nextHit: nextHitArm, endActs, seen: seenBy, resize, polymorph, meldInto, banishFrom, expelMelded, confuse, wardCheck, endWards, stabilise, shine, dispel, revive, hold, heldCondition, creatureType, whyNobody, evades, rollToHit, savingThrow, rerollSave, resistFailure, damage, dealt: dealtHit, heal, restedBySpell, tempHp, condition, modifier, eachTurn, endSpell, arm, ward, command, imbue, weaponAttack, grant: grantItems, judge, objectActor, objectStep, cutWall, sense, fall: stepFall, push, runFrom, reveal, renew, teleport, bringAlong, bringClash, cure: cureK, abilityDrop: drainK, kill, breakConcentration, summon, overgrow: overgrowTiles, objects: objectsStep, upfall, levitate };
