// Movement actions (engine.js): move, dash, stand, disengage, and walking together (follow,
// marchingOrder, partyFollow). Walking itself: Opportunity Attacks, noticing, traps, engaging.
import { gridOf, col, key } from '../grid.js';
import { apart, apartAt, concealed, footprint, FT, ground, inWater, landing, measure, overlapAt, STEP_MAX, unseenCreature } from '../space.js';
import { areaCells, entered, holds, snapshot, stepped, zonesOf } from '../zones.js';
import { canSee, hiddenFrom } from '../sight.js';
import { seenName, sightRule, unknown } from '../vision.js';
import { barriers, objectDef } from '../walls.js';
import { afterOpportunity, canReact, grappleInstead, instruction, OPPORTUNITY, OWED_MOVE, OPPORTUNITY_GRAPPLE, opportunityAttack, opportunityAttacks, reactionsOf } from '../reactions.js';
import { freeSpeedOf, incapacitated, incapacitatedBy, leapOf, modifiers, speedOf, warded } from '../modifiers.js';
import { CONTENT, TILES } from '../content/index.js';
import { SIZES } from '../content/sizes.js';
import { SIZES as SIZE_LIST } from '../content/schema.js';
import { actTime, ARENA_RADIUS, ask, blocked, clear, control, current, ent, fail, fighters, fleetFree, fleetOf, hostile, inFight, less, living, mountOf, need, payAction, ownerOf, riderOf, spot, steering, turnBudget, unblocked, up, wallWords } from './shared.js';
import { toldName, inPit, climbingGear, lowFloorNote, circlesFor, windBinds, shellSeen, shellsFor, creatureType, airspace, aloft, flies, held, along, beyond, footingOf, dragBlocked, draggedBy, landingFits, pullFeet, riderLanding, below, carry, fitsOn, partnerOf, byMarch, KEEP_UP, peril, captureSlots, frameOf, presetSlots, SHAPES, slotPoint, slotsFor, validSlot, walkFace, feetLeft, findable, findBy, finding, findDC, firingPlan, inItsFight, joinEncounter, knownMap, sentLanding, barredWay, keepUpWhy, perilAlong, lookAround, flownWay, moveOptions, SHORTCUTS, columnCache, footingCeiling, standing, STRANDED, knownTo, roomAt, passedBy, NOTICE_FEET, objectName, objectZ, reveal, route, setObject, spent, springs, trailOf, unfollow, unhide, unknownTo, stopsPast, passes, overUnder } from './world.js';
import { abilityCheck, condition, passive } from './rolls.js';
import { difficultAt, inShell, shellsOf, staleCharges } from '../terrain.js';
import { effectsOf, endEffect, movedSave, standBar } from '../durations.js';
import { partRefusal } from './attacks.js';
import { goesOff } from './glyphs.js';
import { offTargets } from './objectsteps.js';
import { enterPortal } from './crossing.js';
import { checkEnd, confusedOnly, HOOKS, dismountOrder, engage, findFor, KIT, seesFor, sensesFor, unfind, mountAct, mountHadTurn, mountTurnBudget, objectEffects, resolveAttack, runAction, settleRide, startEncounter, strikeOption } from './resolve.js';

export const ENGAGE_RANGE = 2;
// The answer to an Opportunity Attack prompt that makes it against the rider of the mount that provoked it (stage C6b).
// Only an answer: the standing instruction is the Opportunity Attack's own (OPPORTUNITY).
export const OPPORTUNITY_RIDER = 'opportunity-attack-rider';       // walking this close to a hostile starts the fight

// A refusal for want of movement also says why `e` is slow, when what it carries is the reason (docs/specs/rules-expansion.md, R12). It goes only to
// who asked for the move: the DM or the creature's own controller.
const laden = (s, e) => (speedOf(s, e) < freeSpeedOf(s, e) ? ' What they carry slows them.' : '');
// Who could make an Opportunity Attack on `e` standing at `pos`: hostile, able to take a Reaction
// (reactions.js, canReact), armed for one, within reach and able to see it (SRD). Whether each
// one takes it is its standing instruction, read in walk().
// `sense`: count a party creature whose own senses find a hiding mover (resolve.js, sensesFor); the walk makes it
// known (findFor) before the Opportunity Attack is offered or made.
function threatsAt(s, e, pos, sense = false) {
  return fighters(s).filter((o) =>
    o.id !== e.id && up(o) && hostile(o, e) && canReact(o) &&
    !!opportunityAttack(o, s) && apartAt(s, o, o.pos, e, pos) <= 1 && clear(s, o.pos, pos) && (sense ? sensesFor : seesFor)(s, o, e)      // SRD: a creature it can see (and its side knows of)
    && !modifiers(s, o, 'opportunity').autoFail);                                                                       // Staggering Blow: it can't make them now
}
// A pit that left a creature too big for it on the rim told the DM so (resolve.js `intoPit`, which marks the note in `STRANDED` with the creature and the pit). What `trip` gives the DM for a step (docs/specs/maps-and-objects.md,
// "Build notes: pit leftovers"; DEBT T364 (3)): one note for each pit sprung that held the creature (the last, if a pit was sprung twice), and none if the creature fell in during the step (a wide pit laid as several hexes drops
// it when the last of them is dug; an earlier hex's "it stays where it is" would then be false). Which pits go off in this step is `trip`'s own reading of each object, so a pit that does not (one already under the creature's
// space, a lid in a state its trigger does not read) is never counted. Only the notes this step added (`from` on) are looked at. `z` is the height the creature began the step at.
function oneNote(ev, from, e, z) {
  const fell = (e.pos?.z ?? 0) < z || ev.slice(from).some((x) => x.type === 'fell' && x.id === e.id), seen = new Set();
  for (let i = ev.length - 1; i >= from; i--) {
    const m = STRANDED.get(ev[i]);
    if (m?.who !== e.id) continue;
    if (fell || seen.has(m.pit)) ev.splice(i, 1); else seen.add(m.pit);
  }
}
// A trigger whose save leads to a fall (`save`, then `onFail: [{ fall }]`: the Pit trap's lid, "must leap clear or fall in").
const leapable = (t) => t.on === 'enter' && !!t.effects?.some((x) => x.save && x.onFail?.some((y) => y.fall !== undefined));
const LEAPT = 'leapt';
// An open pit or hole at `p`: nowhere to leap to. A covered lid is not one (nothing of it shows).
const openPit = (s, G, p) => s.map.objects.some((x) => G.dist(p, x.at) === 0 && Math.abs(objectZ(s, x) - p.z) <= STEP_MAX && (x.sunk
  || (!objectDef(x).states[x.state]?.hidden && !!objectDef(x).triggers?.some((t) => t.from.includes(x.state) && t.effects?.some((y) => y.fall !== undefined)))));
// A creature that made that save leaps clear (KT50): back to the hex it stepped onto the lid `o` from; that hex taken, to the nearest free hex beside the pit that is no open pit or hole and has no wall
// between; with none it stays, and the DM is told. A creature its side does not know of takes no hex from it (the DM is told it is shared). Returns true if it left the lid.
function leapClear(s, e, o, prev, ev) {
  const G = gridOf(s.map), lid = e.pos, rider = riderOf(s, e), B = barriers(s.map);
  const others = (p) => living(s).filter((x) => x.id !== e.id && x !== rider && overlapAt(x, x.pos, e, p, G));
  const filled = (f) => B.solid(ground(s.map, f)?.level.id, f);                    // a statue, a chest: `roomAt` does not ask, a walk does
  const free = (p) => !roomAt(s, e, p) && (!!ground(s.map, p) || aloft(s, e)) && !footprint(e, p, G).some((f) => filled({ ...f, z: p.z }) || openPit(s, G, { ...f, z: p.z })) && !others(p).some((x) => knownTo(s, e, x));
  const beside = () => G.range(o.at, 1).filter((h) => G.dist(h, o.at) === 1).map((h) => landing(s.map, h, lid.z))
    .filter((p) => p && Math.abs(p.z - lid.z) <= STEP_MAX && TILES[ground(s.map, p)?.tile.t]?.cost !== Infinity && !B.blocked(ground(s.map, p)?.level.id, o.at, p) && free(p))
    .sort((a, b) => G.dist(a, prev) - G.dist(b, prev))[0];
  const to = free(prev) ? prev : beside();
  if (!to) {
    ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${e.name} saved against ${objectName(o)} and leaps clear, but there is no free hex for it beside the pit. The engine left it where it is, over the open pit, with no fall. The DM places ${e.name}.` });
    return false;
  }
  const zonesBefore = snapshot(s);
  e.pos = { ...to };
  carry(s, e);
  ev.push({ type: 'note', id: e.id, why: 'leaptClear', text: `${seenName(e)} leaps clear of the pit.` });
  for (const x of rider ? [e, rider] : [e]) ev.push({ type: 'moved', id: x.id, path: [{ ...to }] });
  if (others(to).length) ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text: `${e.name} leapt clear into the space of ${others(to).map((x) => x.name).join(' and ')}, which the party does not know of, so the engine put it there as the party could not tell. The DM settles who ends up where.` });
  lookAround(s, ev, rider ? [e, rider] : [e]);
  // The walk ends here, so what a lasting area does to a creature forced a step is done now (as a push does it).
  stepped(s, ev, KIT, e);
  entered(s, ev, KIT, zonesBefore);
  return true;
}
// A creature has just stepped from `prev` to where it stands now: whatever that sets off, goes
// off. Returns true if something did, which ends the creature's movement there; `LEAPT` if it also leapt clear of a pit, so that it is no longer on the hex it stepped to.
function trip(s, e, prev, ev, before) {
  let fired = false;
  const G = gridOf(s.map), far = measure(s, G);                       // how far a trigger reaches: as range is measured
  if (!standing(s, e) || e.bond?.thing) return false;            // nothing on the floor notices what is not on it, nor a thing that is no creature (the Mage Hand: C10)
  const from = ev.length, z0 = e.pos.z ?? 0;
  let cleared = null;                                            // the lid it saved against
  for (const o of [...s.map.objects]) {
    if (!s.map.objects.includes(o)) continue;                      // a glyph that went off took its other cells off the map
    const def = objectDef(o);
    if (!def.triggers?.length || Math.abs(objectZ(s, o) - e.pos.z) > STEP_MAX) continue;
    const nearest = (pos) => Math.min(...footprint(e, pos, G).map((f) => far(f, o.at)));      // any part of a big creature sets a thing off
    const was = nearest(prev), now = nearest(e.pos);
    // With no fight on there is no next turn to reset a trap that went off in one: a plate left in the state its `reset` names is live again as a creature steps onto or off it (#1523), unless it has gone off its `times`.
    if (!s.encounter && def.reset && o.state === def.reset.from && !spent(o) && (now === 0 || was === 0)) { before(); setObject(s, o, def.reset.to, ev); }
    // A glyph a spell inscribed (engine/glyphs.js): its own trigger, from the instance (`on`, `feet`), and the spell's effect in place of the definition's.
    if (o.glyph) {
      const g = o.glyph, hit = (o.state === 'hidden' || o.state === 'found') && (g.on === 'enter' ? now === 0 && was > 0 : g.on === 'near' && now * FT <= g.feet && was * FT > g.feet);
      if (hit && goesOff(s, o, e, ev, before)) fired = true;
      continue;
    }
    // A portal a spell opened (engine/crossing.js): stepping in queues the crossing, which engine.js takes through when the action is done. The walk ends there.
    if (o.portal) {
      if ((o.state === 'open' || o.state === 'hidden') && now === 0 && was > 0 && enterPortal(s, e, o)) fired = true;
      continue;
    }
    if (o.sunk && (e.pos.z ?? 0) <= objectZ(s, o) && (prev.z ?? 0) - (e.pos.z ?? 0) <= STEP_MAX) continue;      // already in the pit (it moves from one hole to the next at the bottom): not dropped again
    const t = def.triggers.find((x) => x.from.includes(o.state) && (x.who !== 'party' || e.side === 'party') && x.on !== 'turn' && !(x.calm && (s.encounter || spent(o))) &&
      (x.on === 'enter' ? now === 0 && was > 0 : x.on === 'leave' ? was === 0 && now > 0 : now * FT <= x.feet && was * FT > x.feet));
    if (!t) continue;
    // Stepping down into a pit that is already dug (a climb down its wall, the only way a foot gets to its bottom): the creature goes over the edge and falls in, as it does onto a closed lid, rather than arriving unhurt.
    if (o.sunk && t.effects && (prev.z ?? 0) - (e.pos.z ?? 0) > STEP_MAX) e.pos = { q: e.pos.q, r: e.pos.r, z: prev.z };
    const at = ev.length;
    if (goOff(s, o, t, e, ev, before)) fired = true;
    if (leapable(t) && ev.slice(at).some((x) => x.type === 'save' && x.id === e.id && x.success)) cleared ??= o;
  }
  oneNote(ev, from, e, z0);
  // Nothing else on the step dropped it: it leaps once everything on that hex has gone off.
  if (cleared && up(e) && (e.pos.z ?? 0) >= z0 && !ev.slice(from).some((x) => x.type === 'fell' && x.id === e.id) && leapClear(s, e, cleared, prev, ev)) return LEAPT;
  return fired;
}
// A trigger of a trap goes off for `e` (#1523): the table is told, the object goes to the state the trigger names, and its steps run from the object on the creature, on everyone within its `area`, or on the creature and
// whoever is in its `cone` (objectsteps.js `coneTargets`). The count of times it has gone off (`fired`, kept for an object that `reset`s only `times` times) rises with each. A count of dice (`times: "1d3"`) is rolled first.
// A link of the object that fires (#1530, world.js `setObject` with the creature) sets the linked object off for the same creature: its steps run after the object's own, from the linked object, on the creature
// (or its `area`, or whoever is in its `cone`: the creature too only if it is in it). Returns true if anything went off, which ends a walk there.
function goOff(s, o, t, e, ev, before = () => {}) {
  const def = objectDef(o), moves = !!t.to && t.to !== o.state;
  if (t.effects || (moves && firingPlan(s, o, t.to, e).plan.some((p) => p[2]))) before();      // the plan as it will be carried out: one that was cut back fires nothing, and the step is told as over a bare plate
  if (t.effects && def.reset?.times !== undefined) o.fired = (o.fired ?? 0) + 1;
  // #2095 (KT54): a step into a pit that stands open already (the trigger changes no state) sets nothing off: `open`, and the log says the creature jumps down.
  const open = !moves && t.on === 'enter' && !def.states[o.state]?.hidden && t.effects?.some((x) => typeof x.fall === 'number');
  const own = t.effects ? { type: 'triggered', object: o.id, name: objectName(o), id: e.id, ...(open ? { open: true } : {}) } : null;
  if (own) ev.push(own);
  const went = moves ? setObject(s, o, t.to, ev, null, null, e) : [];
  if (own) runOff(s, o, t, e, ev, false);
  for (const w of went) runOff(s, w.object, w.trigger, e, ev, true);
  return !!own || went.length > 0;
}
// The steps of trigger `t` of `o`, which went off for `e` (`linked`: a link fired it, so `e` stands elsewhere).
function runOff(s, o, t, e, ev, linked) {
  objectEffects(s, o, t.effects, offTargets(s, o, t, e, ev, linked), ev);
}
// The start of `e`'s turn in a fight (encounter.js `commandsOn`, `HOOKS.plates`): first every object in the state a `reset` names goes back to the state it names, unless it has gone off its `times` (a trap "resets at the
// start of the next turn"), then each trigger `on: 'turn'` of an object whose hex `e` stands in goes off for it ("or starts its turn there"). The turn of a creature that is down does not start here (no turn is begun for it).
export function plates(s, e, ev) {
  if (!s.map || !e.pos || !standing(s, e) || e.bond?.thing) return;
  const G = gridOf(s.map);
  for (const o of [...s.map.objects]) {
    const def = objectDef(o), r = def.reset;
    if (r && o.state === r.from && !spent(o)) setObject(s, o, r.to, ev);
  }
  for (const o of [...s.map.objects]) {
    if (!s.map.objects.includes(o) || o.glyph || o.portal) continue;
    const def = objectDef(o);
    if (!def.triggers?.some((x) => x.on === 'turn') || Math.abs(objectZ(s, o) - e.pos.z) > STEP_MAX) continue;
    if (!footprint(e, e.pos, G).some((f) => G.dist(f, o.at) === 0)) continue;
    const t = def.triggers.find((x) => x.on === 'turn' && x.from.includes(o.state) && (x.who !== 'party' || e.side === 'party'));
    if (t) goOff(s, o, t, e, ev);
  }
}
// A party member walked into, or tried to step onto, a creature it did not know was there.
function bumped(s, o, by, ev) { reveal(s, o, ev); unhide(s, o, ev, 'found', by); }
// The table rule for noticing things in passing: a party member's passive Perception against
// what is hidden within 10 feet. Returns true if anything was noticed.
function notice(s, e, ev, before) {
  const rule = s.settings.passiveFind;
  if (!rule || rule === 'off' || e.side !== 'party' || !up(e) || e.bond?.thing) return false;
  const score = passive(s, e, 'perception');
  const found = s.map.objects.filter((o) => { const b = findBy(o); return b.action === 'search' && (rule === 'all' || objectDef(o).triggers?.some((t) => springs(s, o, t, e))) && findable(s, e, o, Math.min(b.feet, NOTICE_FEET)) && findDC(o) <= score; });      // what only a Study finds is not noticed in passing (#1540)      // a trap: steps of its own, or a link that would fire something now (#1530, world.js `springs`)
  if (!found.length) return false;
  before();
  for (const o of found) { ev.push({ type: 'noticed', id: e.id, object: o.id, name: objectName(o) }); finding(s, o, ev); }
  return true;
}

// ---------- walking ----------

// ---------- dragging (docs/specs/grapple-shove.md, Decision 6) ----------
// A grappler that walks pulls what it holds along: after each step, a held creature now beyond its hold's range is pulled toward it,
// the forced move `push` already is (it provokes no Opportunity Attack, being moved without its own movement, 2088-2090; a zone it is
// pulled into goes off). The cost is in `moveOptions`. Before a step has any effect (an Opportunity Attack, a zone, a reveal) the whole
// step is asked, the grappler's move and every pull in turn (`dragBlocked`, world.js): if a held creature could not follow, the step is
// not taken, and nothing of it happens.
const cantDrag = (s, e, t) => `${e.name} can't drag ${t.name} any further.`;
// The game as the party knows it: creatures it does not know of (`lurkers`) left out, but not the ones the mover holds (it knows those).
const without = (s, e, lurkers) => { const mine = new Set(draggedBy(s, e).map((x) => x.t.id)); return { ...s, entities: Object.fromEntries(Object.entries(s.entities).filter(([, o]) => !lurkers.includes(o) || mine.has(o.id))) }; };
// Could the step be taken, dragging what `e` holds? A party mover asks it as the party knows the place (`unseen`: the creatures it does
// not know of left out), so a refusal or a stop never says that something stands where nothing seems to. Returns the held creature that
// could not follow (the step is refused or the walk stopped, naming it), or null; or 'found': only a creature the party did not know of
// is in the way, and it has been found (as walking into it would), so the step is not taken.
function dragCheck(s, e, step, unseen, ev) {
  if (!draggedBy(s, e).length) return null;
  const lurk = unseen ? living(s).filter((o) => o.id !== e.id && unseen(o)) : [];
  const t = dragBlocked(lurk.length ? without(s, e, lurk) : s, e, step);
  if (t || !lurk.length || !dragBlocked(s, e, step)) return t;
  const alone = lurk.filter((o) => !dragBlocked(without(s, e, [o]), e, step)), held = draggedBy(s, e);
  for (const o of alone.length ? alone : lurk.filter((o) => held.some((x) => apart(s, o, x.t) <= 1))) bumped(s, o, e, ev);
  return 'found';
}
// The first step of a move: refused outright if what `e` holds could not follow it (before anything changed: a refused action changes
// nothing). Returns true if it only found a creature in the way: the move is then over.
function dragFirst(s, e, steps, unseen, ev) {
  const t = steps.length ? dragCheck(s, e, steps[0].h, unseen, ev) : null;
  if (t === 'found') return true;
  if (t) fail(`${e.name} can't drag ${t.name} that way.`);
  return false;
}
// `e` has stepped: pull each creature it holds that is now out of reach. The step was asked beforehand, so each pull is expected to
// go; if one does not (something changed between: an Opportunity Attack), the DM is told, and the hold ends by distance after the action.
// A pulled creature sets nothing off but a zone: like a teleport onto a thing that goes off when stepped on, that is handed to the DM.
function pullAlong(s, e, flush, ev) {
  const owed = draggedBy(s, e).filter((x) => beyond(s, x.g, x.t, x.hold));
  if (!owed.length) return [];
  const pev = [], G = gridOf(s.map);
  for (const x of owed) {
    for (let i = 0; i < 4 && beyond(s, x.g, x.t, x.hold); i++) {
      if (KIT.push(s, x.t, pullFeet(s), 'toward', x.g.pos, pev, x.g.side === 'party' ? null : undefined) !== 'moved') {
        pev.push({ type: 'manual', actor: e.id, name: 'Grapple', partial: true, text: `${e.name} could not drag ${x.t.name} along: something changed on the way. The hold ends if they are now more than ${x.hold.range} ft apart; the DM places ${x.t.name} if it should have come.` });
        break;
      }
    }
  }
  flush();                                               // the grappler's step is told before the creatures it pulled
  ev.push(...pev);
  for (const { t } of owed) {
    const cells = pev.filter((x) => x.type === 'moved' && x.id === t.id).flatMap((x) => x.path);
    for (const o of s.map.objects) {
      const def = objectDef(o);
      if (def.triggers?.some((x) => x.on === 'enter' && x.from.includes(o.state)) && cells.some((c) => Math.abs(objectZ(s, o) - c.z) <= STEP_MAX && footprint(t, c, G).some((f) => G.dist(f, o.at) === 0)))
        ev.push({ type: 'manual', actor: t.id, name: objectName(o), partial: true, text: `${t.name} was dragged onto ${objectName(o)}. Whether it goes off is the DM's call.` });
    }
  }
  return owed.map((x) => x.t);
}
// The walk stops where it is: said to the party if the mover is the party's, else to the DM alone.
const stopsDragging = (s, e, t, ev) => ev.push(e.side === 'party' ? { type: 'note', id: e.id, text: cantDrag(s, e, t) } : { type: 'manual', actor: e.id, name: 'Grapple', partial: true, text: cantDrag(s, e, t) });

// Addition H (docs/specs/homebrew-subclasses.md, `triggers.opportunityHit`): `o`'s Opportunity Attack has hit, and it may move up to half its Speed, provoking nothing.
// The engine runs the mover's whole move before anything else, so `o` cannot be asked where to go in the middle of it: the feet are kept on the turn's flags
// (`rmove:<o>`) and `o` spends them with a `move` of its own, once the mover is done and before the turn ends (the next turn clears the flags). It is for
// moving and nothing else: only `move` reads it. A rider or a mount is moved by the DM, so the DM is told and nothing is kept.
function opportunityRider(s, o, ev) {
  const f = afterOpportunity(o);
  if (!f || !s.encounter || !up(o) || current(s) === o.id) return;
  const feet = Math.floor(speedOf(s, o) / 2 / FT) * FT;
  if (feet <= 0) return;
  const tell = (text) => ev.push(o.side === 'party' ? { type: 'note', id: o.id, text } : { type: 'manual', actor: o.id, name: f.name, partial: true, text });
  if (mountOf(s, o) || riderOf(s, o)) return void ev.push({ type: 'manual', actor: o.id, name: f.name, partial: true, text: `${o.name}'s Opportunity Attack hit. ${f.name} lets it move up to ${feet} ft without provoking Opportunity Attacks; the engine does not move a creature that rides or is ridden this way, so the DM does.` });
  const flags = s.encounter.flags, k = `${OWED_MOVE}:${o.id}`;
  flags[k] = Math.max(Number.isFinite(flags[k]) ? flags[k] : 0, feet);
  tell(`${f.name}: ${o.name} may move up to ${feet} ft without provoking Opportunity Attacks. The engine finishes the other creature's move first, so ${o.name} moves afterwards, before this turn ends.`);
}
// The feet of such movement `e` has now, or 0.
const owedFeet = (s, e) => { const n = s.encounter?.flags?.[`${OWED_MOVE}:${e.id}`]; return Number.isFinite(n) && n > 0 ? n : 0; };
// What `moveOptions` should see for such a move: the game as it would stand if it were `e`'s turn with only that movement. Read only (nothing of it is kept).
// No Dash is counted (`dashes: -1`), so that every way of moving (climbing, flying: `moveOptions` adds what its Speed has over walking) is held to the feet given.
const asItsTurn = (s, e, bud) => (bud?.free || bud?.out ? { ...s, encounter: { ...s.encounter, turn: s.encounter.order.findIndex((o) => o.id === e.id), budget: { ...bud, dashes: -1 } } } : s);
// Which diagonal of a square map comes next ('alternate' diagonals), kept with the feet (`rdiag:<creature>`) so that a move in steps counts as one.
const DIAG = 'rdiag';
const owedDiag = (s, e) => (s.encounter?.flags?.[`${DIAG}:${e.id}`] ? 1 : 0);

// Walk a creature to `tk` along the way `reach` found for it. Every step can set something off,
// catch an eye, or (outside a fight) start one. Returns the positions it stood on, from where it
// set off, or null if it noticed something before taking a step and so did not go at all.
// A mount walks with its rider on it (stage C6a): the rider is carried step by step, and is told of as moving too.
// `bud`: the budget the walk is spent from (a controlled mount's is `budget.mount`, its rider's turn's).
// `opts` (outside a fight, for the party walking in lockstep): `tick(walked)` is called after each step that was fully checked, while the route goes on, and may return 'stop' to end the walk
// there; `max` ends the walk after that many steps (a follower's one cell); `tag` is put on its `moved` events as `tick` (the leader's cell it is taken with). The walked list comes back with
// `halted` set when something ended the walk before its end or caught the eye (a trap, a zone, a notice, a creature found, a fight, a fall), which is how the column learns to stop.
function walk(s, e, reach, tk, ev, fighting, bud = s.encounter?.budget, unseen = null, opts = {}) {
  let seg = [], prev = e.pos;
  const walked = [e.pos], found = [];
  let rider = riderOf(s, e);
  const cell = () => (opts.tag ?? (opts.tick ? walked.length - 1 : undefined)), tagged = () => (cell() === undefined ? {} : { tick: cell() });
  const flush = () => { if (seg.length) { ev.push({ type: 'moved', id: e.id, path: seg, ...tagged() }); if (rider) ev.push({ type: 'moved', id: rider.id, path: seg.map((h) => ({ ...h })), ...tagged() }); } seg = []; };
  if (notice(s, e, ev, flush)) return null;
  // #2098: out of a fight a Prone creature that walks stands up first (no movement is counted to pay for it); in a fight it stands by `stand` or at the start of its turn.
  if (!fighting && e.cond.prone && up(e) && !standBar(s, e) && route(reach, tk).length) { delete e.cond.prone; ev.push({ type: 'stood', id: e.id, free: true }); }      // `free`: no movement was counted, so the log does not say half their Speed (#2105)
  const range = Math.max(ENGAGE_RANGE, Math.floor((s.settings.engageRange ?? 10) / FT));
  // Movement is spent as the route goes. On squares it is what was left at the start less the
  // route's cost so far, one subtraction, so fractions of a foot never pile up; on hexes, step by
  // step as it always was (the same numbers: there every cost is whole or half feet).
  const square = gridOf(s.map).kind === 'square', base = bud?.move;
  let spent = 0, rooted = false, ok = true, revealed = false, taken = 0;
  const way = route(reach, tk);
  // Flyby (#1521, DEBT W42; modifiers.js `flyby`, world.js `flownWay`): a move that is a flight provokes no Opportunity Attack; the same creature walking does. Read once, before the first step, for the whole way.
  const flown = fighting && flownWay(s, e, way, bud);
  for (const [at, { h: step, cost, p }] of way.entries()) {
    ok = false;
    // A creature it holds must be able to follow this step (`move` has already refused a first step none can follow): if one cannot,
    // the walk stops here, before an Opportunity Attack is provoked by a step that is not taken.
    const stuck = dragCheck(s, e, step, unseen, ev);
    if (stuck === 'found') break;
    if (stuck) { stopsDragging(s, e, stuck, ev); break; }
    // A creature it holds that this step pulls along stays within its reach: the grappler leaves no reach it does not take with it.
    const comes = new Set(draggedBy(s, e).filter(({ g, t, hold }) => (!!g && !t.dead && apartAt(s, g, step, t, t.pos) * FT > hold.range)).map((x) => x.t.id));
    if (fighting && s.encounter && !e.cond.disengaged && !bud?.free && !flown && !e.bond?.thing) {         // `bud.free`: movement an Opportunity Attack's rider gave (below): it provokes nothing; Flyby: nor does a creature with that trait when it flies (`flown`)
      for (const o of threatsAt(s, e, prev, true)) {
        if (apartAt(s, o, o.pos, e, step) <= 1 || comes.has(o.id)) continue;
        // Its standing instruction for the Opportunity Attack (reactions.js). `never`: nothing
        // happens and nothing is said. `ask`: its player is asked, and the walk waits; for one of
        // the DM's creatures the DM alone is told and decides by hand.
        // A mount that provokes carries its rider out of reach too: the attacker may make its one attack against either
        // (stage C6b, Decision 8). The rider is offered only where the attacker could attack it (riderTarget).
        const w = instruction(o, reactionsOf(o).find((r) => r.id === OPPORTUNITY)), alt = riderTarget(s, o, rider, prev);
        if (w === 'never') continue;
        // A part that holds as many creatures as it may can't be used on another (SRD "Grappling"): a monster makes its Opportunity Attack
        // with a melee action whose part is free, and with none it makes none (docs/specs/grapple-shove.md, G6; DEBT T74).
        if (o.actions && !opportunityAttacks(o).some((a) => !partRefusal(s, o, a, [e]))) {
          ev.push({ type: 'manual', actor: o.id, name: 'Opportunity Attack', partial: true, text: `${o.name} holds a creature with the part that makes its Opportunity Attack, so it can't make one on ${e.name} leaving its reach until it lets go.` });
          continue;
        }
        let t = e, grab = null;
        if (w === 'ask') {
          // Grapple instead of the damage (stage G6): a third answer, only when it asks, from a creature with an Unarmed Strike and a hand
          // free, against the mover itself (grappleInstead). It is offered after the others, so what asked before still asks the same.
          const named = seesFor(s, o, e), gr = grappleInstead(s, o, e, named);
          // A mover the party is not told of is not named in the question (fix round 1 of #378, L3).
          const answer = ask(s, o, { trigger: 'leave', ...(named ? { by: e.id } : {}) }, [{ reaction: OPPORTUNITY, name: 'Opportunity Attack' },
            ...(alt ? [{ reaction: OPPORTUNITY_RIDER, name: `Opportunity Attack on ${alt.name}`, against: alt.id }] : []),
            ...(gr ? [{ reaction: OPPORTUNITY_GRAPPLE, name: `Grapple ${named ? seenName(e) : 'it'} instead (it stops)` }] : [])]);
          if (answer === null) {
            ev.push({ type: 'manual', actor: o.id, name: 'Opportunity Attack', partial: true,
              text: `${e.name} leaves ${o.name}'s reach${alt ? `, carrying ${alt.name}` : ''}. ${o.name}'s instruction is to ask the DM: if it takes the Opportunity Attack${alt ? ` (against ${e.name} or ${alt.name})` : ''}, the DM makes it and marks its Reaction used.` });
            continue;
          }
          if (answer.take === OPPORTUNITY_GRAPPLE && gr) grab = gr;
          else if (answer.take === OPPORTUNITY_RIDER && alt) t = alt;
          else if (answer.take !== OPPORTUNITY) continue;
        }
        flush();
        // Taken against a mover its own senses found: the mover is found first (resolve.js, findFor; #374, B1).
        if (t === e && !seesFor(s, o, e)) found.push(findFor(s, o, e, ev));
        o.reactionUsed = true;
        ev.push({ type: 'reaction', id: o.id, reaction: OPPORTUNITY, name: 'Opportunity Attack', trigger: 'leave', against: t.id });
        const struck = ev.length;
        const oa = o.actions ? opportunityAttacks(o).find((a) => !partRefusal(s, o, a, [t])) ?? opportunityAttack(o, s) : opportunityAttack(o, s);
        if (grab && SIZE_LIST.indexOf(e.size ?? 'medium') > SIZE_LIST.indexOf(o.size ?? 'medium') + 1) {
          const text = `${o.name} can't grapple it: too big to grapple. The Reaction is spent.`;
          ev.push(o.side === 'party' ? { type: 'note', id: o.id, text } : { type: 'manual', actor: o.id, name: 'Grapple', partial: true, text });
        }
        else if (grab) strikeOption(s, o, e, grab, 'grapple', undefined, ev);
        else if (o.actions) runAction(s, o, oa, [t], null, null, ev, { opportunity: true });
        else resolveAttack(s, o, t, oa, ev, { opportunity: true });
        // Addition H (homebrew-subclasses.md): an Opportunity Attack that hit lets a holder of `triggers.opportunityHit` move afterwards.
        if (!grab && ev.slice(struck).some((x) => x.type === 'attack' && x.actor === o.id && x.hit === true)) opportunityRider(s, o, ev);
        // A rider knocked down or Prone by it may fall off here, before the mount goes on (settleRide).
        if (t === rider) { settleRide(s, rider, ev); rider = riderOf(s, e); }
        if (!up(e)) break;
        // Left with no Speed by it (a Grapple: Grappled has Speed 0; a monster's attack that grapples likewise), the mover goes no further:
        // the step it was taking is not taken (docs/specs/grapple-shove.md, Decision 10; DEBT T74). The rest of the foes' Opportunity
        // Attacks were for that step, so none is made.
        if (speedOf(s, e) <= 0 && !flies(s, e) && !(speedOf(s, e, 'swim') > 0 && inWater(s, e))) { rooted = true; break; }
      }
      if (!up(e)) break;
      if (rooted) {
        flush();
        const text = `${e.name} can't go on: its Speed is 0.`;
        ev.push(e.side === 'party' ? { type: 'note', id: e.id, text } : { type: 'manual', actor: e.id, name: 'Grapple', partial: true, text });
        break;
      }
    }
    const k = key(step);
    // Water Walk: the Bonus Action for passing between the surface and the liquid is spent as the step is taken (`move` checked it); a walk that no longer has one stops here.
    const passing = fighting && s.encounter && !bud?.free && passes(s, e, prev, step);
    if (passing && (bud !== s.encounter.budget || current(s) !== e.id || s.encounter.budget.bonus < 1 || blocked(s, e, 'bonus'))) { flush(); ev.push({ type: 'note', id: e.id, text: `${e.name} has no Bonus Action to pass between the surface and the liquid (Water Walk) and stops` }); break; }
    if (passing) s.encounter.budget.bonus--;
    const was = e.pos, zonesBefore = snapshot(s);
    e.pos = step; seg.push(step); prev = step; walked.push(step);
    carry(s, e);
    // What it holds comes along (the step was asked above, so each can).
    const pulled = pullAlong(s, e, flush, ev);
    if (pulled.length && zonesBefore) { const now = snapshot(s); for (const t of pulled) zonesBefore[t.id] = now[t.id]; }       // a zone it was pulled into has gone off already
    if (fighting && s.encounter && bud) {
      const b = bud;
      if (square) b.move = base - cost; else b.move -= cost - spent;
      if (p !== undefined) b.diagonals = p;                              // 'alternate': is the next diagonal a second one?
    }
    spent = cost;
    for (const fx of staleCharges(s, e, step)) if (!ev.some((x) => x.type === 'manual' && x.name === fx.name && x.actor === e.id)) ev.push({ type: 'manual', actor: e.id, name: fx.name, partial: true, text: `${fx.name}: ${e.name}'s step was charged on the Line as the players were last shown it, not the Line from its hiding caster now. The DM judges the cost by hand.` });
    shellCatch(s, ev, e, was, flush);
    lookAround(s, ev, rider ? [e, rider] : [e], flush, passedBy(reach));
    const sprung = trip(s, e, was, ev, flush);
    // One that leapt clear did not end its walk on the lid: the cells walked end where it is now, and `lid` keeps the one it had reached.
    if (sprung === LEAPT) { walked.lid = walked.pop(); if (key(walked.at(-1)) !== key(e.pos)) walked.push(e.pos); }
    if (sprung || !up(e)) break;                                         // a trap ends the walk where it was sprung
    // Each 5 feet walked within a zone that works on steps (Spike Growth) costs what it says; a creature that is off the ground touches none (a walker with a Fly Speed does: zones.js `stepped`).
    stepped(s, ev, KIT, e, flush);
    // So does a zone it walks into (Web, Moonbeam), for it or its rider; one that moves with it may catch others.
    if (entered(s, ev, KIT, zonesBefore, flush).some((id) => id === e.id || id === rider?.id) || !up(e)) { checkEnd(s, ev); break; }
    if (notice(s, e, ev, flush)) break;                                  // and so does spotting something
    if (fighting) { ok = true; continue; }
    // Anything lying in wait this close is spotted, whether or not a fight follows.
    for (const o of living(s)) if (o.hidden && hostile(o, e) && apart(s, o, e) <= ENGAGE_RANGE && unblocked(s, o, e)) { flush(); reveal(s, o, ev); revealed = true; }
    const free = !living(s).some((o) => o.id !== e.id && o !== rider && key(o.pos) === k);
    // A walker that steps into the arena of a fight going on joins it there and stops, on a cell where nobody else stands. For one the party knows of that is not the party's, a creature the party
    // does not know of is not there (#1458, as its ways are laid out since #1456: world.js `unknownTo`): it joins on the cell where it would with that creature gone, and the DM is told of the
    // shared space (`lookAround`, above). Asked only where somebody stands on the cell. One the party does not know of joins only where nobody stands: its stop is the real map's (#1501, `stopsPast`).
    const joins = !!s.encounter && s.encounter.arena[col(step)] && (free || (() => { const blind = stopsPast(unknownTo(s, e)); return !!blind && !living(s).some((o) => o.id !== e.id && o !== rider && key(o.pos) === k && !blind.has(o.id)); })());
    if (joins) { flush(); joinEncounter(s, e, ev); if (rider && !inFight(s, rider.id)) joinEncounter(s, rider, ev); break; }
    // The table's engage distance: the walker stops this far from the first enemy it has a clear line to. An enemy somewhere not seen stops nobody: the creature is asked (`unseenCreature`, #1449), so one
    // flying over a loft not revealed stops the walker as it does over bare ground; whether it flies is read from the state (`aloft`: the Fly spell, a mount that flies; #1513, DEBT T210).
    const foe = !s.encounter && s.settings.autoEngage && free &&
      living(s).find((o) => up(o) && hostile(o, e) && apart(s, o, e) <= range && unblocked(s, o, e) && !unseenCreature(s.map, o, (c) => aloft(s, c)) && !o.hiding && !e.hiding && !(e.side === 'party' && sightRule(s) !== 'rooms' && unknown(s, o)));
    if (foe) {
      flush();
      const trail = { id: e.id, path: walked.slice().reverse() };
      if (range <= ENGAGE_RANGE) startEncounter(s, e.pos, ev, ARENA_RADIUS, trail); else engage(s, e, foe, ev, trail);
      break;
    }
    ok = true;
    if (opts.max && ++taken >= opts.max) break;
    if (opts.tick && at < way.length - 1) {
      flush();
      if (opts.tick(walked) === 'stop') break;
    }
  }
  flush();
  walked.halted = !ok || revealed;
  // A mover found on the way that the end of the walk would have found anyway: what came before is told as then (unfind).
  for (const f of found) unfind(s, f);
  return walked;
}
// Antilife Shell: "If you move so that an affected creature is forced to pass through the barrier, the spell ends." The caster has just taken a step from `was`: a creature the
// aura binds (not a Construct or Undead; Huge or smaller) that stands in it now and did not before is one the aura has moved over, so the spell ends. A creature it already held
// is not pushed, and a Gargantuan one is not "forced" (the SRD says Huge or smaller). One the caster does not know of (hidden) does not end it: that would tell the player it was there; the DM judges it. The DM is told in the spell's ending (`effectEnd`), which names no creature.
function shellCatch(s, ev, e, was, flush) {
  for (const fx of shellsOf(s)) {
    if (fx.terrain.follows !== e.id || !shellSeen(s, e)) continue;
    const over = (t) => t.id !== e.id && !['construct', 'undead'].includes(creatureType(t)) && SIZE_LIST.indexOf(t.size ?? 'medium') <= SIZE_LIST.indexOf('huge') && !inShell(s, fx, t, t.pos, was) && inShell(s, fx, t);
    if (living(s).some((t) => shellSeen(s, t) && over(t))) { flush(); endEffect(s, ev, fx, 'the caster moved so that a creature the aura holds back was forced through it'); }
    else for (const t of living(s)) if (over(t)) ev.push({ type: 'manual', actor: e.id, name: fx.name, partial: true, text: `${fx.name}: the aura has moved over ${t.name}, which the party does not know of. The DM judges whether it is forced through the barrier, which ends the spell.` });
  }
}
// The rider a mount carries out of a foe's reach, if the foe may make its Opportunity Attack against it instead (stage
// C6b; Decision 8: "a foe still has one Reaction and chooses which"): hostile to it, within its reach where the pair
// stood, a clear line, and a rider it can see (and, for a party attacker, one the party knows of, so a prompt never
// names a hidden creature). The rider itself does not provoke: it is moved without using its own movement (SRD 5.2.1
// 2088-2090).
function riderTarget(s, o, r, prev) {
  if (!r || !hostile(o, r) || r.dead) return null;
  if (o.side === 'party' && unknown(s, r)) return null;
  return apartAt(s, o, o.pos, r, prev) <= 1 && clear(s, o.pos, prev) && canSee(s, o, r) !== 'no' ? r : null;
}
// Outside a fight the party walks in lockstep: after each cell the leader (or the rider's mount) takes, those who follow it take theirs, in marching order, and the column
// stops where something happens to any of them (docs/specs/travel.md). `opts` for `walk` / `walkKnown`; none for anyone else, and none in a fight.
const lockstep = (s, e, ev, fighting) => (fighting || e.side !== 'party' ? {} : {
  tick(w) {
    const had = !!s.encounter;
    let stop = march(s, e, w, ev, { cap: 1 }) === 'stop';
    const r = riderOf(s, e);
    if (r && !stop && !(s.encounter && !had)) stop = march(s, r, w, ev, { cap: 1 }) === 'stop';
    return stop || (s.encounter && !had) ? 'stop' : undefined;
  },
});
// Why a follower stops where nothing went wrong (#2180): every `follow` stop says why, and players are sent the words as they stand (view-events.js), so they name nobody and nothing.
const OWN_WAY = 'moved on its own';
// What a `follow { leader: null, why }` may give: the Party walk's reasons for leaving someone where they are (client groupmove.js `stayPut`) and for the one who takes the lead. Without a `why` it was asked for.
const STOP_WHY = { there: 'already there', level: 'on another level', way: 'no way through', lead: 'takes the lead' };
const TRAIL_KEEP = 16;                           // cells of the leader's walks kept on it (`trail`)
const nextMarch = (s) => Math.max(-1, ...Object.values(s.entities).map((x) => x.march ?? -1)) + 1;

// The leader has walked `walked` (from where it set off). Everyone following it, and everyone
// following them, walks after it: those with a slot in its formation to their slots, if every one
// of them has room there; the rest, and everyone when there is no room, in marching order along the
// leader's trail (the column).
// A creature that holds another does not follow a leader or keep a marching place (docs/specs/grapple-shove.md, Decision 6): it stays
// where it is when the column walks, with its hold, and a note says so.
// `cap` (the lockstep: one cell of the way for each follower, and none for one that is already kept up; formations wait for the end of the walk): returns 'stop' when
// a follower's own step tripped, noticed, found something, or began a fight, so that the column halts there.
function march(s, leader, walked, ev, { cap = 0 } = {}) {
  if (leader.side !== 'party') return;
  if (cap && !living(s).some((x) => x.follow)) return;
  const G = gridOf(s.map), trail = trailOf(walked.slice().reverse(), null, G);
  const moved = new Set([leader.id]);
  let front = leader;
  const pending = living(s).filter((x) => x.follow && x.id !== leader.id && !draggedBy(s, x).length).sort(byMarch);
  // The holders the column leaves behind: those whose leader walks (is the leader, or follows one who does).
  const walking = new Set([leader.id]);
  for (let grew = true; grew;) { grew = false; for (const x of pending) if (!walking.has(x.id) && walking.has(x.follow)) { walking.add(x.id); grew = true; } }
  // The cells the column has stood on (#1890): where the leader walked, the last of its walks before this one (`leader.trail`: the cells of its earlier moves, kept while its last is where this one starts, so that a column
  // whose leader walks in several moves still keeps to what the leader walked), where each one of the chain that follows it stands, and the cells each follower walks as it comes. A party member who does not follow it,
  // or is dragged, has not walked the leader's way and does not count.
  // The first of `trail` names the map and the place it was walked on (`@id|place`): a walk on another map, or in another place of a world, starts a trail of its own, whatever way the leader came there.
  const tag = `@${s.map.id}|${s.place ?? ''}`;
  const was = Array.isArray(leader.trail) && walked.length && leader.trail[0] === tag && leader.trail.at(-1) === key(walked[0]) ? leader.trail.slice(1) : [];
  const safe = new Set([...was, ...walked.map(key), ...pending.filter((x) => walking.has(x.id)).map((x) => key(x.pos))]);
  // The end of a walk keeps what it walked on the leader, the last TRAIL_KEEP cells; nobody who follows it means none kept. Never sent to players (view-fields.js).
  if (!cap) { const t = [...was, ...walked.map(key)].filter((k, i, all) => i === 0 || k !== all[i - 1]).slice(-TRAIL_KEEP); if (walking.size > 1 && walked.length > 1) leader.trail = [tag, ...t]; else delete leader.trail; }
  for (const x of living(s)) {
    if (!x.follow || x.id === leader.id || !walking.has(x.follow) || !draggedBy(s, x).length || (s.encounter && inFight(s, x.id))) continue;
    const text = `${x.name} is holding ${draggedBy(s, x).map((d) => d.t.name).join(' and ')}, so it stays where it is while the party walks on.`;
    ev.push(x.side === 'party' ? { type: 'note', id: x.id, text } : { type: 'manual', actor: x.id, name: 'Grapple', partial: true, text });
  }
  // The footing of the one in front, worked out once for each front and each set of creatures the follower does not know of (nearly
  // always none, so once a front: #736 item 2), on the game as the follower knows it (`without`): a creature it does not know of
  // bars no way, so where the follower stops never tells of one (#736 item 1; formation's places are judged the same way).
  // The shortcuts (#1894, `SHORTCUTS`, world.js; the same walk without them gives the same events and state): the footing is asked only of places within KEEP_UP of the one in front (`near`, below), so it is searched only as far as
  // they can be on it, and the columns of surfaces are read once for all the searches of this walk (`columns`; a map that changes under it starts it over).
  const columns = SHORTCUTS.on ? columnCache() : null;
  const searched = (o) => (columns ? { ...o, columns } : o);
  const footings = new Map();
  const dropped = (x) => fellDown(s, ev, leader, walked, x, columns);
  const footingFor = (front, lurkers) => {
    const k = `${front.id}|${lurkers.map((o) => o.id).join(',')}`;
    if (!footings.has(k)) footings.set(k, footingOf(lurkers.length ? without(s, front, lurkers) : s, front, columns ? { columns, ceiling: footingCeiling(s, front) } : {}));
    return footings.get(k);
  };
  // A follower that fell 10 feet or more (the falls that roll damage; a shorter drop, or a slowed one, is judged by feet alone) out of the column stops following (#1283, DEBT W95): the fall is not stored, so once it has stood nothing would
  // tell it fell, and it would climb back to the leader. The SRD says nothing of following; it follows again only when told to. The
  // ones behind it still key on its place this walk (`moved`), and the event tells the DM and its controller.
  const lost = (f) => {
    if (f.follow && ev.some((e) => e.type === 'fell' && e.id === f.id && e.feet >= 10)) unfollow(s, f, ev, 'fell');
    else if (f.follow && ev.some((e) => e.type === 'note' && e.why === 'leaptClear' && e.id === f.id)) unfollow(s, f, ev, 'it leapt clear of a pit');      // its move stops there (KT50)
  };
  const fell = cap ? [] : formation(s, leader, walked, pending, ev);
  if (fell === 'fight') return;                          // it walked into a fight: the rest were brought up when it started
  for (const f of fell) { pending.splice(pending.indexOf(f), 1); moved.add(f.id); front = f; lost(f); }
  for (;;) {
    const f = pending.find((x) => moved.has(x.follow));
    if (!f) return;
    pending.splice(pending.indexOf(f), 1);
    if (s.encounter && inFight(s, f.id)) continue;
    // A creature the party does not know of near the way is not there for the column either: the follower's place and
    // way are laid out without it, and a way that runs into it stops before it and finds it (#372; walkKnown).
    const lurkers = living(s).filter((o) => o.id !== f.id && unseenBy(s, o, f) && hostile(o, f));
    const crowded = living(s).some((o) => o.id !== f.id && !unseenBy(s, o, f) && overlapAt(o, o.pos, f, f.pos, gridOf(s.map)));   // it stands where the one in front now does: it must move off
    const withFront = footingFor(front, lurkers);
    // In lockstep one that is kept up stays where it is, even in the very cell the one in front passes through (the end of the walk sorts out who must make room): it takes a cell only once the one in front is further than that (what it does then is judged as at the end of a walk).
    if (cap && up(f) && apartAt(s, front, front.pos, f, f.pos) <= KEEP_UP && withFront(f.pos)) { moved.add(f.id); front = f; continue; }
    const reach = lurkers.length ? knownWays(s, f, lurkers, searched(dropped(f))) : moveOptions(s, f, searched(dropped(f)));
    const frontI = along(trail, front.pos, G, s).i;
    // The places it could stop, and where it stands now (staying put costs nothing).
    const spots = [...(crowded ? [] : [{ k: key(f.pos), h: f.pos, cost: 0 }]), ...[...reach].filter(([, v]) => v.canStop).map(([k, v]) => ({ k, h: v.h, cost: v.cost }))];
    // Kept up: close to the one in front and on its footing (#728; `footingOf`, world.js). The foot of a ledge the one in front has climbed,
    // or of its ladder, is close on the map and is not with it: from there the follower goes on up, as far along the trail as it gets.
    // Never a stop on a trap the party knows of, or in a lasting zone it knows of (`peril`, world.js; #1749, playtest E1): the leader's way keeps off a spotted trap (`moveOptions` runs no way across
    // one, though a walker may be sent onto one on purpose), and so does a follower's way, but the place a follower chose to stop at was picked from every place it could stop, the trap's own cell
    // among them, and a follower walked onto the pit its leader had gone round. Where it stands already is no choice (it is there). The best place is asked, not every place: `peril` reads every
    // object of the map.
    // The best place among `list`, and its rank. Never one `peril` names (the barred are asked again without them).
    const pick = (list) => {
      let best = null, bestKey = null;
      for (const barred = new Set(); ;) {
        best = null; bestKey = null;
        for (const sp of list) {
          if (barred.has(sp.k)) continue;
          const near = apartAt(s, front, front.pos, f, sp.h), at = along(trail, sp.h, G, s);
          // Not straight above or below the one it follows (or the head of the column) when another place keeps it up: a diver must be able to surface (#2180).
          const stacked = overUnder(s, f, sp.h, s.entities[f.follow]) || overUnder(s, f, sp.h, leader);
          const rank = [near <= KEEP_UP && withFront(sp.h) ? 0 : 1, stacked ? 1 : 0, at.i > frontI ? 0 : 1, at.d, at.i, near, sp.cost];
          if (!best || less(rank, bestKey)) { best = sp; bestKey = rank; }
        }
        if (!best || best.k === key(f.pos) || !peril(s, f, best.h)) break;
        barred.add(best.k);
      }
      return { best, rank: bestKey };
    };
    let { best, rank: bestKey } = pick(spots);
    // The way it walks (#1890): the leader's own trail. `reach` is the shortest way, which may cross a plate nobody has found that the leader went round, and a place picked on the line the trail
    // is carried on along (`trailOf`) is a cell nobody stood on. If the shortest way to the place runs over cells the column has stood on, it is the way. If not, the way is laid out over those cells
    // alone (`only`, world.js `moveOptions`): the place if it can be reached that way, else the best place that can, if it keeps the follower as close to the one in front. Else it goes as before.
    let ways = reach;
    if (best && best.k !== key(f.pos) && !route(reach, best.k).every((st) => safe.has(key(st.h)))) {
      const own = searched({ ...dropped(f), only: new Set([...safe]) });
      const on = lurkers.length ? knownWays(s, f, lurkers, own) : moveOptions(s, f, own);
      if (on.get(best.k)?.canStop) ways = on;
      else {
        const there = pick(spots.filter((sp) => sp.k === key(f.pos) || (on.get(sp.k)?.canStop && safe.has(sp.k))));
        if (there.best && there.best.k !== best.k && there.rank[0] <= bestKey[0]) { best = there.best; bestKey = there.rank; ways = on; }
      }
    }
    // It can get through if some way it could walk comes up beside the one in front (others in the party do not bar the way).
    const through = [...reach.values()].some((v) => apartAt(s, front, front.pos, f, v.h) <= 1);
    if (cap && (!up(f) || !best || !through)) continue;    // in lockstep one that cannot step is left for the end of the walk, which refuses or unfollows it as ever
    if (crowded && (!up(f) || !best || !through)) fail(`${f.name} cannot make room.`);   // the move is refused whole (apply restores the game): nobody shares a place
    if (!up(f) || !best || !through) { const k = keepUpWhy(f, reach, up(f) ? perilAlong(s, f, trail, frontI, G, reach) : null); unfollow(s, f, ev, k.why, k.extra); continue; }   // each cause its own words (#1766): not able to move, a known hazard on the way between it and the one in front, else too far
    if (best.k !== key(f.pos)) {
      const had = !!s.encounter;
      // One cell, but never a stop on a cell another creature stands on (an ally is passed through, not stood on): it goes on to the first place it can stop.
      const stop = cap ? route(ways, best.k).findIndex((st) => ways.get(key(st.h))?.canStop) + 1 : 0;
      const one = cap ? { max: Math.max(cap, stop || Infinity), tag: walked.length - 1 } : {};
      const w = lurkers.length ? walkKnown(s, f, best.k, ev, false, null, (o) => unseenBy(s, o, f) && hostile(o, f), ways, lurkers, true, one)
        : walk(s, f, ways, best.k, ev, false, undefined, null, one);
      for (const h of w ?? []) safe.add(key(h));
      lost(f);
      if (!had && s.encounter) return cap ? 'stop' : undefined;   // it walked into a fight: the rest were brought up when it started
      if (cap && (!w || w.halted)) return 'stop';       // its own step tripped, noticed or found something: the column halts here
    }
    moved.add(f.id);
    front = f;
  }
}

// A creature the party does not know is there: one the DM hid, one hiding from this follower, and
// under the los and light rules one nobody in the party can see. A formation is laid out as if it
// were not there, so the shape the party takes never gives it away; a follower whose place it holds
// stops beside it and finds it, as a move onto it does.
const unseenBy = (s, o, f) => o.side !== 'party' && !o.dead && (o.hidden || hiddenFrom(o, f) || (sightRule(s) !== 'rooms' && unknown(s, o)));
const SNAP = 0.75;                   // cells: how far from the point of its slot a follower's place may be
const ORIGIN = { q: 0, r: 0 };

// The leader's formation, after it walked: lay out a place for each follower with a slot, and walk
// them there. Every one must have room: a place within SNAP of its slot, standable, free, not more
// than beside the leader (never ahead of it), and joined to it (the leader could walk there not much
// further than it is: nobody is put behind a wall). If any has none (a corridor, a door, a crowd)
// nobody is laid out: the column takes them all, and the formation comes back where there is room.
// Returns those who walked, or 'fight'.
function formation(s, leader, walked, pending, ev) {
  const G = gridOf(s.map), B = barriers(s.map);
  const members = pending.filter((x) => x.follow === leader.id && x.side === 'party' && !(s.encounter && inFight(s, x.id)));
  pruneSlots(s, leader);
  const slots = slotsFor(leader, members);
  if (!slots) return [];
  const face = walkFace(G, walked) ?? leader.formation.face ?? 0;
  if (leader.formation.face !== face) leader.formation.face = face;
  const F = frameOf(G, leader.pos, face), uu = F.u.x ** 2 + F.u.z ** 2;
  const o0 = G.toWorld(ORIGIN), cell = Math.min(...G.neighbors(ORIGIN).map((n) => Math.hypot(G.toWorld(n).x - o0.x, G.toWorld(n).z - o0.z)));
  const walls = (a, b) => { const lv = ground(s.map, a)?.level; return !!lv && B.blocked(lv.id, a, b); };
  // The places creatures the party does not know of stand on, which no way is found through: each
  // is taken as reached from a free neighbour with no wall between, one step further.
  const lurkers = living(s).filter((o) => unseenBy(s, o, leader));
  const lurkCells = lurkers.flatMap((o) => footprint(o, o.pos, G));
  const besideLurk = (reach) => {
    const out = [];
    for (const h of lurkCells) {
      if (reach.has(key(h))) continue;
      let cost = Infinity;
      for (const n of G.neighbors(h)) { const v = reach.get(key({ ...n, z: h.z })); if (v && v.cost + FT < cost && !walls(v.h, h)) cost = v.cost + FT; }
      if (cost < Infinity) out.push({ h, cost, canStop: false });
    }
    return out;
  };
  // Its places share the leader's footing (#728; `footingOf`, world.js). A place at the foot of the ledge the leader stands on, or under its
  // balcony, is beside it on the map and not with it: the followers would stop below, the party split and nothing said. With no such
  // place for one of them the column takes them all, up the leader's own trail. Beside a creature the party does not know of counts as
  // reached, one step further (besideLurk), so the shape gives nothing away; and the footing itself is worked out on the game as the
  // party knows it (`without`), so a creature it does not know of on the only way between the leader and a place bars nothing (#736).
  const footing = footingOf(lurkers.length ? without(s, leader, lurkers) : s, leader), lurkCost = new Map(besideLurk(footing.reach).map((v) => [key(v.h), v.cost]));
  const joined = (h) => footing(h, lurkCost.get(key(h)));
  const ahead = (h) => { const w = G.toWorld(h); return ((w.x - F.x) * F.u.x + (w.z - F.z) * F.u.z) / uu; };
  const water = (h) => ground(s.map, h)?.tile.t === 'water';
  // One who is down, cannot move or cannot get up beside the leader is left to the column after the
  // others (whose rules drop it as not keeping up); the rest keep their places.
  // Each one's ways are laid out on the game as it knows it (`waysOf`): a creature it does not know of bars none, so who is in a slot, and so
  // whether the party is laid out at all, never tells of one (#741; the column does the same, in march).
  const lurkersOf = (x) => living(s).filter((o) => o.id !== x.id && unseenBy(s, o, x) && hostile(o, x));
  const dropped = (x) => fellDown(s, ev, leader, walked, x);
  const waysOf = (x) => { const lk = lurkersOf(x); return lk.length ? knownWays(s, x, lk, dropped(x)) : moveOptions(s, x, dropped(x)); };
  const reaches = new Map(members.map((x) => [x.id, waysOf(x)]));
  const walks = (x) => up(x) && [...reaches.get(x.id).values()].some((v) => apartAt(s, leader, leader.pos, x, v.h) <= 1);
  const inSlot = members.filter((x) => slots[x.id] && walks(x));
  const movers = new Set(pending.map((x) => x.id));
  // The best place for `f` among those `test` allows, nearest its slot.
  const placeFor = (f, spots, test) => {
    const T = slotPoint(F, slots[f.id]);
    let best = null, bestKey = null;
    for (const sp of spots) {
      const w = G.toWorld(sp.h), d = Math.hypot(w.x - T.x, w.z - T.z) / cell, fwd = ahead(sp.h);
      if (fwd > 0.5 + 1e-9 || !joined(sp.h) || (!sp.here && peril(s, f, sp.h)) || !test(sp, d)) continue;
      const rank = [overUnder(s, f, sp.h, leader) ? 1 : 0, d, fwd, Math.abs(sp.h.z - f.pos.z), sp.cost];
      if (!best || less(rank, bestKey)) { best = sp; bestKey = rank; }
    }
    return best;
  };
  const spotsOf = (f, reach) => [{ h: f.pos, cost: 0, here: true }, ...[...reach.values()].filter((v) => key(v.h) !== key(f.pos)), ...besideLurk(reach)];
  const plan = [], claimed = [];
  for (const f of inSlot) {
    const reach = reaches.get(f.id);
    // What stands still while they walk: everyone but those still to walk and those the party does not know of.
    const still = living(s).filter((o) => o.id !== f.id && !movers.has(o.id) && !unseenBy(s, o, f));
    const free = (h) => !still.some((o) => overlapAt(o, o.pos, f, h, G)) && !claimed.some(([c, ch]) => overlapAt(c, ch, f, h, G));
    // Where it may stop: as moveOptions says, or where only someone still to walk, or unknown, stands now.
    const standable = (sp) => sp.here || sp.canStop || (!water(sp.h) && living(s).some((o) => o.id !== f.id && overlapAt(o, o.pos, f, sp.h, G)));
    const best = placeFor(f, spotsOf(f, reach), (sp, d) => d <= SNAP && standable(sp) && free(sp.h));
    if (!best) return [];
    plan.push({ f, h: best.h });
    claimed.push([f, best.h]);
  }
  // Walk them, each when its place is clear; one whose place is still held by another of them
  // (they would swap) takes the best place free now.
  const done = [];
  const holders = (f, h) => living(s).filter((o) => o.id !== f.id && overlapAt(o, o.pos, f, h, G));
  while (plan.length) {
    const i = plan.findIndex((p) => holders(p.f, p.h).every((o) => unseenBy(s, o, p.f)));
    const { f, h } = plan.splice(Math.max(0, i), 1)[0];
    movers.delete(f.id);
    // Places the others still to walk are going to are left for them.
    const theirsToGo = (h) => plan.some((p) => overlapAt(p.f, p.h, f, h, G));
    const lk = lurkersOf(f), reach = lk.length ? knownWays(s, f, lk, dropped(f)) : moveOptions(s, f, dropped(f)), now = (sp) => sp.here || (sp.canStop && !theirsToGo(sp.h));
    let to = i < 0 ? placeFor(f, spotsOf(f, reach), now)?.h ?? f.pos : h;
    const lurker = holders(f, to).find((o) => unseenBy(s, o, f) && hostile(o, f));
    if (lurker) {
      const beside = [...reach.values()].filter((v) => v.canStop && !theirsToGo(v.h) && G.dist(v.h, to) === 1 && Math.abs(v.h.z - to.z) <= STEP_MAX && !walls(v.h, to)).sort((x, y) => x.cost - y.cost)[0];
      to = beside ? beside.h : f.pos;
    } else if (key(to) !== key(f.pos) && !reach.get(key(to))?.canStop) to = placeFor(f, spotsOf(f, reach), now)?.h ?? f.pos;   // someone it did not know of, not hostile
    if (key(to) !== key(f.pos)) {
      const had = !!s.encounter;
      // Its way there laid out on what the party knows, as the column's and the leader's are (#372; walkKnown).
      if (lk.length && reach.get(key(to))?.canStop) walkKnown(s, f, key(to), ev, false, null, (o) => unseenBy(s, o, f) && hostile(o, f), reach, lk, true);
      else walk(s, f, lk.length ? moveOptions(s, f) : reach, key(to), ev, false);   // a place the known ways do not reach is walked on the true ways, as before (#741)
      if (!had && s.encounter) return 'fight';
    }
    if (lurker && !lurker.dead && apart(s, f, lurker) <= 1 && unseenBy(s, lurker, f)) bumped(s, lurker, f, ev);
    done.push(f);
  }
  return done;
}
// A held or custom formation forgets the places of those no longer following its leader, or gone.
function pruneSlots(s, leader) {
  const sl = leader.formation?.slots;
  if (sl) for (const id of Object.keys(sl)) { const x = Object.hasOwn(s.entities, id) ? s.entities[id] : null; if (!x || x.dead || x.follow !== leader.id) delete sl[id]; }
}

// The slots of `followers` as they stand around `leader`, the shape the party is in. Facing as the
// leader's formation last faced, or (a new one) away from the middle of those following.
function capture(s, leader, followers, fresh) {
  const G = gridOf(s.map), had = fresh ? null : leader.formation;
  const { face, slots } = captureSlots(G, leader, followers, had?.face ?? null);
  leader.formation = { shape: had?.shape ?? 'held', slots: { ...(had?.slots ?? {}), ...slots }, face };
}

// The ways a party mover has, laid out as if the creatures it does not know of (`lurkers`) were not there.
// What a grappler holds is known to it, however hidden: its drag (cost, ground only, what can follow) is worked out from what is true.
const knownWays = (s, e, lurkers, opts = {}) => moveOptions(without(s, e, lurkers), e, opts);
// A leader on a level below its follower that the follower did not walk or fall to (#1217, #1231): nobody walking after it climbs down to
// where it is. A follower's ways are on foot only (`footing`: no face climbed, no ladder) when the leader fell during this action, or when its
// walk began lower than the follower and off the follower's footing (judged on the game as the follower knows it). So a leader who fell
// earlier (pushed, a floor giving way, a spell, placed by the DM) and then walks is not followed down and up again; a follower with no way
// to its level stops and stops following, as when a way is gone. A leader above its followers (a ledge, a ladder, stairs) is followed as before.
const fellDown = (s, ev, leader, walked, x, columns = null) => {
  // Anyone in the formation who fell during this action (the leader, or a follower the one ahead of this one keys its place on) leaves the
  // level below to those who did not fall; and one who is Prone (a follower who fell on an earlier move, #1251) does not climb back up.
  // Known limits (DEBT W95): a follower that fell stops following (`lost`, in march), so a Stood one never climbs back; a Prone follower stops following where only a ladder, climb or swim reaches the leader (intended).
  if (ev.some((e) => e.type === 'fell' && (e.id === leader.id || s.entities[e.id]?.follow || ev.some((o) => o.type === 'follow' && o.id === e.id && o.why === 'fell'))) || x.cond?.prone) return { footing: true };
  // Only a leader who began below the follower is held back (one on a ledge above is followed up as before); judged on the game as the follower
  // knows it, so a creature it does not know of never decides who keeps following.
  const from = walked[0];
  if (!from || from.z === undefined || !(from.z < x.pos.z) || !ground(s.map, x.pos) || !ground(s.map, from)) return {};
  const lk = living(s).filter((o) => o.id !== x.id && unseenBy(s, o, x) && hostile(o, x));
  return footingOf(lk.length ? without(s, x, lk) : s, x, columns ? { columns } : {})(from) ? {} : { footing: true };
};
// A party mover's move laid out on what the party knows (stage C7, review of #368, M2; the re-review, N1 to N3): the route
// is the one the party can see, as if a creature it does not know of were not there. Refusing the move ("Too far"), or
// bending the route round it, would tell the players something stands there without saying what. Where that route runs
// into one, the mover stops on the last place before it where it can stop, and the creature is found (hidden-information.md
// section 5, as for a move onto its place). Where it can stop nowhere on the route short of it (allies stand on every
// cell between), it stops on the nearest place beside it that it can reach without going through a creature it does not
// know of (section 5: "The move stops on the nearest hex beside it"); already beside it, it does not move (section 5);
// with nowhere at all to stand near it, it stays where it is and the creature is found, as before (N2). It is found only
// when the mover gets there: a walk cut short on the way (a trap, something noticed, a fight) finds nothing. A creature
// found on the way by a rule of its own (spotted within ENGAGE_RANGE, or seen under los) is known from then on, so the
// rest of the way is laid out again from where the mover stands, as main's walk went round it (N3). Whoever follows the
// mover comes after it, whichever way the move ends (N1). A creature the DM plays walks by what is true, as before.
// `follower`: a follower's walk after its leader (march): it keeps following, and whoever follows it is marched by
// march itself; the walked path is returned.
function walkKnown(s, e, tk, ev, fighting, bud, unseen, known, lurkers, follower = false, opts = {}) {
  const G = gridOf(s.map), had = !!s.encounter, path = [e.pos];
  let halted = false;
  let left = follower;
  const go = (k) => {
    if (!left && !fighting && e.follow) unfollow(s, e, ev, OWN_WAY);
    left = true;
    const w = walk(s, e, known, k, ev, fighting, bud ?? undefined, unseen, opts);
    if (w) path.push(...w.slice(1));
    if (!w || w.halted) halted = true;
    return w;
  };
  for (let legs = 0, most = lurkers.length; legs <= most; legs++) {
    const steps = route(known, tk);
    const at = steps.findIndex(({ h }) => lurkers.some((o) => overlapAt(o, o.pos, e, h, G)));
    if (at === -1) { go(tk); break; }
    const o = lurkers.find((x) => overlapAt(x, x.pos, e, steps[at].h, G));
    let stop = at - 1;
    while (stop >= 0 && !(known.get(key(steps[stop].h))?.canStop)) stop--;
    let to = stop >= 0 ? steps[stop].h : null;
    if (!to && apart(s, e, o) > 1) to = besideIt(s, e, o, known, lurkers, G);
    if (to) {
      const fightBefore = !!s.encounter;
      if (!go(key(to))) break;                                        // something caught the eye before a step was taken
      const there = key(e.pos) === key(to);
      if (!there || !up(e) || !!s.encounter !== fightBefore) break;    // cut short on the way: nothing found
      if (!o.dead && !unseen(o)) {                                     // found in passing: the rest of the way, on what is known now
        if (key(e.pos) === tk) break;
        lurkers = living(s).filter((x) => x.id !== e.id && unseen(x));
        known = lurkers.length ? knownWays(asItsTurn(s, e, bud), e, lurkers) : moveOptions(asItsTurn(s, e, bud), e);
        if (!known.get(tk)?.canStop) break;
        continue;
      }
    }
    if (!o.dead && unseen(o)) bumped(s, o, e, ev);
    break;
  }
  if (follower) return Object.assign(path, { halted });
  if (!fighting && (had || !s.encounter) && path.length > 1) { march(s, e, path, ev); const r = riderOf(s, e); if (r) march(s, r, path, ev); }
  checkEnd(s, ev);
}
// N2: the nearest place beside `o` the mover can stop on and reach by a way that goes through no creature it does not
// know of; null if there is none.
function besideIt(s, e, o, known, lurkers, G) {
  let best = null;
  for (const [k, v] of known) {
    if (!v.canStop || (best && v.cost >= best.cost) || Math.abs(v.h.z - o.pos.z) > STEP_MAX || apartAt(s, e, v.h, o, o.pos) > 1) continue;
    if (lurkers.some((x) => overlapAt(x, x.pos, e, v.h, G)) || !clear(s, v.h, o.pos)) continue;
    if (route(known, k).some(({ h }) => lurkers.some((x) => overlapAt(x, x.pos, e, h, G)))) continue;
    best = v;
  }
  return best?.h ?? null;
}

// What a command has left for a creature with no turn, outside a fight (C10): feet on `bond.commanded.move`, or 0.
const servantFeet = (e) => { const n = e.bond?.commanded?.move; return Number.isFinite(n) && n > 0 ? n : 0; };
const steerName = (s, e) => s.entities[e.bond?.to]?.name ?? 'its master';
// #1820: why a walk outside a fight is refused when no wall or door is the reason (the words follow " Can't get there."), or '' when nothing the asker is sent says. Judged on `asked`, the map the asker is sent (the DM's: the map as it is),
// in `s` with the creatures the mover does not know of left out, as `barredWay` is: a place that map says is in reach is refused plain (something not shown is in the way), and a place whose ground is not among what a player is
// sent is no place they can be told of. Three reasons are left: a creature it knows of stands in the place, the place is on another level with no way up or down (nothing within a step of the mover, and no wall or door to blame), or its ground is one nobody can stand on (rock, or a thing that fills the hex). Water is left to the plain words: it can be swum, and a tide's wall of water is the DM's to explain (tides.js).
function noWayWords(s, e, to, tk, asked, dm) {
  const view = { ...s, map: asked };
  if (moveOptions(view, e, { dive: true, through: true }).get(tk)?.canStop) return '';
  if (!dm && sentLanding(s, to, to.z)?.z !== to.z) return '';
  // A creature the mover knows of in the place (`s` has the ones it does not know of left out; a friend that is passed through is no refusal at all). Unnamed: a name is no part of the answer.
  const G = gridOf(asked);
  if (living(s).some((o) => o.id !== e.id && overlapAt(o, o.pos, e, to, G))) return ' A creature is in that space.';
  const sf = ground(asked, to);
  if (!sf || sf.z !== to.z || TILES[sf.tile.t]?.swim) return '';
  if (TILES[sf.tile.t]?.cost === Infinity || barriers(asked).solid(sf.level.id, to)) return ' Nobody can stand there.';
  const dz = to.z - (e.pos.z ?? 0);
  return Math.abs(dz) > STEP_MAX ? ` There is no way ${dz > 0 ? 'up' : 'down'} to that level.` : '';
}
// #2217: `move` with `climb` (the id of a ladder or stair) in place of `to`: the engine finds the end the creature is at (on it or beside it) and goes to the other, so a player need not be told where that is.
// A player may name only an object they are sent. Where they are not sent the far floor (`veiled`), every refusal that turns on that place is one line: nothing says how far down it is, what is there or why.
function climbEnd(s, e, id, ctx) {
  const dm = !ctx || ctx.role === 'dm', G = gridOf(s.map);
  const o = (dm || knownMap(s).objects.some((x) => x.id === id)) ? s.map.objects.find((x) => x.id === id) : null;
  const far = o?.to && objectDef(o).connects ? landing(s.map, o.to, o.to.z ?? 0) : null;
  const here = far && { q: o.at.q, r: o.at.r, z: objectZ(s, o) };
  const gap = (end) => { const d = G.dist(e.pos, end); return d <= 1 && Math.abs((e.pos.z ?? 0) - end.z) <= STEP_MAX ? d : Infinity; };
  const da = far ? gap(here) : Infinity, db = far ? gap(far) : Infinity;
  (da !== Infinity || db !== Infinity) || fail(`There's nothing there for ${e.name} to climb.`);
  const goal = da <= db ? far : here;
  const veiled = !dm && sentLanding(s, goal, goal.z)?.z !== goal.z
    ? `${e.name} can't climb ${toldName(s, o)} from here now: it takes more movement than ${e.name} has left, or something is in the way.` : null;
  return { goal, veiled };
}
// `move`, below. `own` is told what it spends when it is the movement an Opportunity Attack's rider gave (`own.bud`), so the caller can keep what is left.
function moveOn(s, a, ctx, ev, own) {
    const actor = ent(s, a.actor); control(s, actor, ctx);
    if (a.climb === undefined) spot(a.to, 'where to move');
    else (typeof a.climb === 'string' && a.to === undefined) || fail('Name a place to move to, or a thing to climb.');
    // A rider moves by moving its mount (stage C6a): a controlled one as it directs, from the mount's movement on the
    // rider's turn (its own movement is left for dismounting); an independent one moves as it likes, on its own turn.
    const steed = mountOf(s, actor);
    if (steed && steering(s, steed) !== actor) fail(actor.riding.controlled && steed.bond?.orders !== 'command'
      ? `${actor.name} can't direct ${steed.name} now.` : `${steed.name} lets ${actor.name} ride but goes where it likes: ${actor.name} dismounts to move on foot.`);
    const e = steed ?? actor;
    up(actor) || fail(`${actor.name} can't move.`);
    up(e) || fail(`${e.name} can't move.`);
    held(s, e) && fail(`${e.name} is held aloft by ${(s.effects ?? []).find((fx) => fx.parts.some((p) => p.held && p.target === e.id && !p.ended))?.name ?? 'a spell'} and cannot move by its own power until the spell ends.`);
    (speedOf(s, e) > 0 || flies(s, e) || (speedOf(s, e, 'swim') > 0 && inWater(s, e))) || fail(`${e.name} can't move: its Speed is 0.`);
    // A creature with no turn of its own (the Unseen Servant, C10) moves only by its master's command: in the fight from `budget.servant`, outside it from
    // what the command left on its bond (`commanded.move`, feet).
    const noTurn = e.bond?.turn === 'none', fighting = inItsFight(s, e);
    let bud = fighting ? turnBudget(s, e) : null;
    const given = noTurn && !fighting ? servantFeet(e) : null;
    if (noTurn) {
      if (fighting) bud || fail(`${e.name} has no command to follow: ${steerName(s, e)} commands it on their own turn, and that is when it moves.`);
      else given > 0 || fail(`${e.name} has no command to follow: ${steerName(s, e)} commands it, and it moves up to what the command gave it.`);
    }
    // Out of its turn, only the movement an Opportunity Attack's rider gave (`triggers.opportunityHit`, kept as `rmove:<creature>`) lets it move, from that alone and
    // provoking nothing (`free`). It is a move and nothing more: no other action reads it, and a creature that rides or is ridden never has any (opportunityRider).
    if (own.give && fighting && !steed) bud = own.give;               // a legendary action's move: a budget of its own (legendaryMove, below)
    else if (fighting && !bud && !steering(s, e) && !steed && current(s) !== e.id && owedFeet(s, e) > 0) bud = own.bud = { move: owedFeet(s, e), dashes: 0, diagonals: owedDiag(s, e), free: true };
    if (fighting && !bud) fail(steering(s, e) ? `${e.name} moves on ${steering(s, e).name}'s turn.` : `It isn't ${e.name}'s turn.`);
    const reach = moveOptions(asItsTurn(s, e, bud), e, { dive: true, through: true });
    // A tap names a hex; if it gives no height, the nearest surface this creature can stop on. A party mover chooses among the places the party
    // knows of (a creature it does not know of is not there): a column of water has many places to stop at, and a hidden creature in the one
    // nearest would otherwise send the mover to another, which tells the players something is there (stage E1). Likewise a place asked for by its height: with a
    // creature it does not know of standing in it, the place is still the one asked for (the creature is then found, below), never the surface above it.
    const unseen = (o) => ((!fighting && o.hidden) || hiddenFrom(o, e) || (e.side === 'party' && sightRule(s) !== 'rooms' && unknown(s, o))) && hostile(o, e);
    const hidden0 = e.side === 'party' && living(s).some((o) => o.id !== e.id && unseen(o));
    const choose = hidden0 ? moveOptions(without(asItsTurn(s, e, bud), e, living(s).filter((o) => o.id !== e.id && unseen(o))), e, { dive: true, through: true }) : reach;
    const { goal, veiled } = a.climb === undefined ? { goal: a.to, veiled: null } : climbEnd(s, e, a.climb, ctx);
    const column = [...choose.values()].filter((n) => col(n.h) === col(goal) && (goal.z === undefined || n.h.z === goal.z))
      .sort((x, y) => (y.canStop - x.canStop) || Math.abs(x.h.z - e.pos.z) - Math.abs(y.h.z - e.pos.z))[0];
    let to = column?.h ?? (goal.z !== undefined && airspace(s.map, goal) ? { q: goal.q, r: goal.r, z: goal.z } : landing(s.map, goal, e.pos.z));
    // A climb whose far end a creature the mover may know of holds (the one who climbed first, #1705): the nearest place around it to stop, least cost first, with no wall between. Picked from `choose`, the ways as
    // the mover's side knows them: a creature it does not know of on that place is then found (`lurker`, below), and changes neither the pick nor what the player is told.
    if (a.climb !== undefined && !choose.get(key(to))?.canStop && living(s).some((o) => o.id !== e.id && !unseen(o) && overlapAt(o, o.pos, e, to, gridOf(s.map)))) {
      const lv = ground(s.map, to)?.level, B = barriers(s.map);
      const near = [...choose.values()].filter((n) => n.canStop && gridOf(s.map).dist(n.h, to) === 1 && Math.abs(n.h.z - to.z) <= STEP_MAX && !(lv && B.blocked(lv.id, to, n.h))).sort((x, y) => x.cost - y.cost)[0];
      if (near) to = near.h;
    }
    to || fail("There's nothing there to stand on.");
    // Magic Circle: a place the circle bars the mover from is refused as that, whatever else is true of it: before a creature the mover does not know of is looked for there (a lurker inside a circle would
    // otherwise turn the refusal into a stop beside it, or into "Can't get there", and tell the players something is hidden there), and before the distance is judged. It depends on the place alone.
    const barred = circlesFor(s, e).find((fx) => warded(s, fx, e, e.pos, to));
    if (barred) fail(veiled ?? (barred.zone.ward.reverse ? `${barred.name} keeps ${e.name} from leaving it.` : `${barred.name} keeps ${e.name} from passing into it.`));
    let tk = key(to), node = reach.get(tk), refusing = asItsTurn(s, e, bud);     // `refusing`: the game the refusals below are judged in
    // Walking onto a hex where something unseen is standing: stop beside it and find out what it
    // is. Refusing the move would tell the player something is there without saying what.
    // That is a creature the DM hid (never in a fight) or one hiding from it.
    // Under the los and light rules, for a party member, also one the party cannot see.
    const lurker = living(s).find((o) => unseen(o) && key(o.pos) === tk);
    // On the way there (stage C7, review of #368, M2): a party mover's route is the one the party can see, laid out as if
    // a creature it does not know of were not there. Where that route runs into one, the move stops on the last place
    // before it and the creature is found, as when the move ends on it. Refusing the move ("Too far"), or bending the route
    // round it, would tell the players something stands there without saying what. (A creature the DM plays walks by
    // what is true, as before.)
    if (!lurker && e.side === 'party') {
      const lurkers = living(s).filter((o) => o.id !== e.id && unseen(o));
      if (lurkers.length) {
        const known = knownWays(asItsTurn(s, e, bud), e, lurkers);
        if (known.get(tk)?.canStop) { if (dragFirst(s, e, route(known, tk), unseen, ev)) return; return walkKnown(s, e, tk, ev, fighting, bud, unseen, known, lurkers, false, lockstep(s, e, ev, fighting)); }
      }
    }
    if (lurker) {
      if (apart(s, e, lurker) <= 1) return bumped(s, lurker, e, ev);   // already beside it: no move, but it is found
      const beside = [...reach.keys()].filter((k) => reach.get(k).canStop && gridOf(s.map).dist(reach.get(k).h, to) === 1 && Math.abs(reach.get(k).h.z - to.z) <= STEP_MAX)
        .sort((x, y) => reach.get(x).cost - reach.get(y).cost)[0];
      // No place beside it to stand on at its height (a ledge a climb reaches from below, with nothing else up there): the last free place of the route to it. The route is
      // the mover's own, so the stop is the same with the creature there or not (#847): the foot of the climb, or where the mover already stands, and it is found from there.
      let stop = beside;
      if (!stop) {
        const bare = without(asItsTurn(s, e, bud), e, living(s).filter((o) => o.id !== e.id && unseen(o)));
        const known = moveOptions(bare, e, { dive: true, through: true });
        refusing = bare;                                                     // with no stop, every refusal is the plain world's: judged as if the creature were not there
        if (known.get(tk)) {
          const way = route(known, tk).slice(0, -1).reverse().find((st) => reach.get(key(st.h))?.canStop);
          if (!way) return bumped(s, lurker, e, ev);
          stop = key(way.h);
        }
      }
      // With no stop at all it is refused as the plain world refuses it (below, judged in `refusing`: the locked arena, "occupied", a drag, "Too far"), never in words only a creature there would give.
      if (stop) { tk = stop; node = reach.get(tk); refusing = asItsTurn(s, e, bud); } else node = moveOptions(refusing, e, { dive: true, through: true }).get(tk);
    }
    if (!node || !node.canStop) {
      if (veiled) fail(veiled);
      if (fighting && !s.encounter.arena[col(to)]) fail("The arena is locked until the fight ends.");
      if (node) fail(`That ${gridOf(s.map).word.one} is occupied.`);
      // A mover that drags goes along the ground only (Decision 6, question Q6): a place only flying or climbing reaches is refused as such.
      const dragging = draggedBy(s, e);
      if (dragging.length) {
        const names = dragging.map((d) => d.t.name).join(' and ');
        if (moveOptions(refusing, e, { unchecked: true }).get(tk)?.canStop) fail(`${e.name} can't drag ${names} that way.`);
        if (moveOptions(refusing, e, { aerial: true, unchecked: true }).get(tk)?.canStop) fail(`The engine drags along the ground only. Release ${names} first, or the DM moves both.`);
      }
      // Wind Wall: a place only a wall stands in the way of is refused as that, for a Small or smaller flyer or a creature in gaseous form (world.js `windBinds`). The words name the mover and the wall that bars the place
      // (found by binding each wall alone), the wall's spell name and nothing else: never its caster, who may be hidden.
      const winded = windBinds(s, e);
      if (winded && moveOptions(refusing, e, { dive: true, through: true, unwinded: true }).get(tk)?.canStop) {
        const bar = winded.walls.find((g) => !moveOptions(refusing, e, { dive: true, through: true, windOnly: g }).get(tk)?.canStop) ?? winded.walls[0];
        fail(`${bar.fx.name} keeps ${e.name} from passing through it${winded.gas ? ' in gaseous form' : ': it is a Small or smaller flyer'}.`);
      }
      // Antilife Shell: a place only the aura stands in the way of is refused as that (a hidden caster's shell is not in `moveOptions`: it would tell the player something is there).
      // Magic Circle likewise, for a circle the party can know of (`circlesFor`): the refusal names the creature that moves and the circle, never anything inside it.
      if ((shellsFor(s, e).length || circlesFor(s, e).length) && moveOptions(refusing, e, { dive: true, through: true, unshelled: true }).get(tk)?.canStop) {
        const circles = circlesFor(s, e), bar = circles.find((fx) => warded(s, fx, e, e.pos, to));
        if (bar) fail(bar.zone.ward.reverse ? `${bar.name} keeps ${e.name} from leaving it.` : `${bar.name} keeps ${e.name} from passing into it.`);
        if (shellsFor(s, e).length) fail(`Antilife Shell keeps ${e.name} from passing into it.`);
        fail(`${circles[0].name} bars the way.`);
      }
      // The smooth walls of a pit (world.js `moveOptions`): a place that only a climb out of the pit reaches is refused as that, whether the creature has no Climb Speed or no gear. The Climbing setting does not change it:
      // off, a Climber's Kit still climbs out of a pit (DEBT T315, docs/specs/maps-and-objects.md, "Build notes: a pit is a place").
      if (inPit(refusing, e) && !climbingGear(e) && moveOptions(refusing, e, { dive: true, through: true, unpitted: true, unbarred: true }).get(tk)?.canStop) fail(`${e.name} is at the bottom of a pit whose smooth walls it cannot walk up: it needs a Climb Speed, climbing gear or magic (Spider Climb, flying) to get out.`);
      // The table's Climbing setting off: no climbing with no means of one's own. A place only a climbed face reaches is refused as that, for a creature with no Climb Speed (a Climber's Kit climbs out of a pit, to its rim, and no other face).
      if (refusing.settings.climbing === 'off' && moveOptions(refusing, e, { dive: true, through: true, unbarred: true }).get(tk)?.canStop) fail(`${e.name} has no Climb Speed, and this table does not allow climbing faces too high to step up.`);
      // #1742 (playtest PK1): a place a wall or a door alone puts out of reach is refused as that, with the length of the way round. A player is answered on the map players are sent, the creatures the
      // mover does not know of left out (`knownMap`, `barredWay`): a door not yet found is the wall it passes for, and a wall, a door or ground they are not sent changes no word of it. Where what they
      // are sent says the place is in reach, something they do not know of is in the way, and the refusal is the plain one, as before. The DM is answered on the map as it is.
      // The door is named as its asker may be told it (#1749): to a player, by its own name only once the rooms on both sides of it are shown (`toldName`).
      // #1820: outside a fight the same words are given (a wall or a door in the way, no way up or down to that level, ground nobody can stand on), on the same map and under the same rule; with none of them the plain "Can't get there." stands.
      const dm = ctx?.role === 'dm', plain = dm ? refusing : without(refusing, e, living(s).filter((o) => o.id !== e.id && unseen(o))), asked = dm ? refusing.map : knownMap(refusing);
      const bar = barredWay(plain, e, tk, asked);
      const why = !bar ? '' : ` ${bar.door ? `The ${(dm ? objectName(bar.door) : toldName(s, bar.door)).toLowerCase()}` : { door: 'A door', wall: 'A wall', both: 'A wall and a door' }[bar.what]} ${bar.what === 'both' ? 'are' : 'is'} in the way${bar.feet === null ? '.' : `: the way round ${bar.what === 'both' ? 'them' : 'it'} is ${bar.feet} ft.`}`;
      if (!fighting) fail(`Can't get there.${why || noWayWords(plain, e, to, tk, asked, dm)}`);
      fail(`Too far. ${e.name} has ${feetLeft(s, bud.move)} ft of movement left.${why}${laden(s, e)}`);
    }
    // Water Walk: each step between the surface of the water and the liquid takes a Bonus Action (docs/specs/fly-swim-control.md, "Build notes (Water Walk)"); refused before anything moves. Outside a fight none is counted.
    if (fighting && !bud?.free) {
      const way = route(reach, tk), owed = way.filter((st, i) => passes(s, e, i ? way[i - 1].h : e.pos, st.h)).length;
      // Only on its own turn, from its own budget: a legendary action's move, a steed's or a move owed to it out of turn has no Bonus Action of its own to spend.
      if (owed > 0 && veiled && (bud !== s.encounter.budget || current(s) !== e.id || s.encounter.budget.bonus < owed || blocked(s, e, 'bonus'))) fail(veiled);
      if (owed > 0 && (bud !== s.encounter.budget || current(s) !== e.id)) fail(`${e.name} can pass between the surface of the water and the liquid (Water Walk) only on its own turn, with its Bonus Action.`);
      if (owed > 0) { if (s.encounter.budget.bonus < owed || blocked(s, e, 'bonus')) fail(`${e.name} needs ${owed === 1 ? 'a Bonus Action' : `${owed} Bonus Actions`} to pass between the surface of the water and the liquid (Water Walk): it has ${s.encounter.budget.bonus < 1 ? 'none' : 'too few'} left this turn.`); }
    }
    if (dragFirst(s, e, route(reach, tk), e.side === 'party' ? unseen : null, ev)) return;
    // Moved on its own, it walks on its own: it no longer follows anyone.
    if (!fighting && e.follow) unfollow(s, e, ev, OWN_WAY);
    // Outside a fight a command's distance is a cap, as the budget is in one.
    if (given !== null && (node.cost > given)) fail(veiled ?? `Too far. ${e.name} has ${given} ft of movement left from its command.`);
    const had = !!s.encounter, walked = walk(s, e, reach, tk, ev, fighting, bud ?? undefined, e.side === 'party' ? unseen : null, lockstep(s, e, ev, fighting));
    if (!walked) return;                                 // something caught the eye before a step was taken: the walk waits
    if (given !== null) e.bond.commanded.move = Math.max(0, given - (reach.get(key(walked.lid ?? walked[walked.length - 1]))?.cost ?? node.cost));
    if (lurker) bumped(s, lurker, e, ev);
    // Whoever follows it comes after, unless a fight broke out on the way: then they were brought up when it did.
    // Those following its rider too: the rider walked the same way.
    if (!fighting && (had || !s.encounter) && walked.length > 1) { march(s, e, walked, ev); const r = riderOf(s, e); if (r) march(s, r, walked, ev); }
    checkEnd(s, ev);
}

// ---------- leaping (SRD "Long Jump"; the Jump spell lends `leap`) ----------
// The hexes a leap passes over, from the one after `from` to `to`, on the straight line between their centres.
function lineOver(G, from, to) {
  const n = G.dist(from, to), a = G.center(from), b = G.center(to), out = [];
  for (let i = 1; i <= n; i++) out.push(G.cell(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n));
  return out;
}
// What a leap of `feet` costs `e` and how it is made, or null if it can't be made. `ord`: the Long Jump's distance (Strength, or half of it
// standing, in whole 5 ft); `spell`: what a lasting effect lends for 10 feet of movement (0 if none, or already used this turn). Of the legal ways
// the cheaper is taken (a tie goes to the ordinary leap, which leaves the spell's once-a-turn use); `wantSpell` insists on the spell's.
function leapWay(feet, ord, spell, wantSpell) {
  const ways = [];
  if (!wantSpell && feet <= ord) ways.push({ cost: feet, spell: false });
  if (spell > 0 && feet <= spell) ways.push({ cost: Math.min(feet, 10), spell: true });
  return ways.sort((x, y) => x.cost - y.cost || (x.spell ? 1 : 0) - (y.spell ? 1 : 0))[0] ?? null;
}
const LEAP_RUN = 10;                     // feet walked immediately before a Long Jump for a running start
// Feet of movement this creature has used this turn (what its Speed and Dashes gave, less what is left): a running start is walking since the last leap.
const usedFeet = (s, e, bud) => speedOf(s, e) * (1 + (bud.dashes | 0)) - bud.move;

function leapOn(s, a, ctx, ev) {
  const e = ent(s, a.actor); control(s, e, ctx);
  spot(a.to, 'where to leap');
  if (a.spell !== undefined && typeof a.spell !== 'boolean') fail('`spell` is true or left out.');
  if (mountOf(s, e) || riderOf(s, e)) fail(`${e.name} can't leap while it rides or is ridden.`);
  e.bond?.turn !== 'none' || fail(`${e.name} only moves as its master commands: it does not leap.`);
  up(e) || fail(`${e.name} can't move.`);
  (speedOf(s, e) > 0) || fail(`${e.name} can't move: its Speed is 0.`);
  flies(s, e) && fail(`${e.name} is flying: it moves, it does not leap.`);
  e.cond.prone && fail(`${e.name} is Prone: stand up first.`);
  draggedBy(s, e).length && fail(`${e.name} can't leap while it holds a creature.`);
  const str = e.abil?.str;
  Number.isInteger(str) || fail(`${e.name} has no Strength score, so the engine can't work out its leap.`);
  const fighting = inFight(s, e.id), bud = fighting ? turnBudget(s, e) : null;
  if (fighting && !bud) fail(`It isn't ${e.name}'s turn.`);
  const G = gridOf(s.map), B = barriers(s.map), flags = s.encounter?.flags;
  const here = standing(s, e);                                       // a big creature at a hole's edge leaps from the floor under its other hexes (world.js `holdFloor`)
  here || fail(`${e.name} has nothing under it to leap from.`);
  const to = landing(s.map, a.to, e.pos.z);
  to || fail("There's nothing there to stand on.");
  // Magic Circle: a leap is a willing, nonmagical move like a walk (the refusal depends on the place alone, as in `moveOn`).
  const barred = circlesFor(s, e).find((fx) => warded(s, fx, e, e.pos, to));
  if (barred) fail(barred.zone.ward.reverse ? `${barred.name} keeps ${e.name} from leaving it.` : `${barred.name} keeps ${e.name} from passing into it.`);
  const land = ground(s.map, to);
  if (!land || land.level !== here.level || Math.abs(to.z - e.pos.z) > STEP_MAX) fail('A leap stays on one level: a climb or a drop is not a leap.');
  if (fighting && !s.encounter.arena[col(to)]) fail('The arena is locked until the fight ends.');
  const feet = G.dist(e.pos, to) * FT;
  feet > 0 || fail(`${e.name} is already there.`);
  // The distance: Strength with a running start (10 feet walked since its last leap, in a fight; always outside one), half standing, in whole 5 feet.
  const mark = fighting ? flags[`leapm:${e.id}`] ?? 0 : 0;
  const running = !fighting || usedFeet(s, e, bud) - mark >= LEAP_RUN;
  const ord = Math.floor((running ? str : Math.floor(str / 2)) / FT) * FT;
  const lent = leapOf(s, e), spellFree = lent > 0 && !(fighting && flags[`leaps:${e.id}`]);
  if (a.spell === true && !lent) fail(`${e.name} has no spell that lends it a leap.`);
  if (a.spell === true && !spellFree) fail(`${e.name} has already made its spell's leap this turn.`);
  // Outside a fight no movement is spent and the spell's use is not counted: the limit is all there is.
  const way = leapWay(feet, ord, spellFree ? lent : 0, a.spell === true);
  way || fail(`Too far: ${e.name} can leap ${a.spell === true ? lent : Math.max(ord, spellFree ? lent : 0)} ft${a.spell === true || running ? '' : ' from a standing start'}.${a.spell === true || running || !fighting ? '' : ` With a running start (walk ${LEAP_RUN} ft first) it can leap ${Math.floor(str / FT) * FT} ft.`}`);
  if (fighting && way.cost > bud.move) fail(`Too far. ${e.name} has ${feetLeft(s, bud.move)} ft of movement left.${laden(s, e)}`);
  // A wall or a shut door across the line stops it (as walking is stopped); what is only passed over does not.
  B.blocked(here.level.id, e.pos, to) && fail('A wall or a shut door is in the way.');
  if (B.solid(land.level.id, to) || TILES[land.tile.t].cost === Infinity || !fitsOn(s.map, e, to, B)) fail("Can't get there.");
  // Where it comes down: a creature it knows of there refuses the leap; one it does not know of is found, and the leap stops short of it.
  const unseen = (o) => ((!fighting && o.hidden) || hiddenFrom(o, e) || (e.side === 'party' && sightRule(s) !== 'rooms' && unknown(s, o))) && hostile(o, e);
  const at = (h) => living(s).filter((o) => o.id !== e.id && overlapAt(o, o.pos, e, h, G));
  const holders = at(to);
  if (holders.some((o) => !unseen(o))) fail(`That ${G.word.one} is occupied.`);
  let lurker = holders[0] ?? null, stop = to, short = feet, cost = way, spent = way.cost;
  if (lurker) {
    const over = lineOver(G, e.pos, to).slice(0, -1);
    let i = over.length - 1;
    for (; i >= 0; i--) {
      const sf = landing(s.map, over[i], e.pos.z), g = sf && ground(s.map, sf);
      if (!(g && g.level === here.level && Math.abs(sf.z - e.pos.z) <= STEP_MAX && !B.solid(g.level.id, sf) && TILES[g.tile.t].cost !== Infinity && fitsOn(s.map, e, sf, B))) continue;
      // Judged on what the leaper's side knows (as walk's known routes are): a hex a known creature holds is passed by; one an unseen creature
      // holds is where it comes down short of instead, and that creature is the one it finds (a reveal by bumping, never a stop that betrays it).
      const there = at(sf);
      if (there.some((o) => !unseen(o))) continue;
      if (there.length) { lurker = there[0]; continue; }
      stop = sf; break;
    }
    if (i < 0) return void bumped(s, lurker, e, ev);                 // nowhere to come down short of it: it does not leap, and finds it
    short = G.dist(e.pos, stop) * FT;
    cost = leapWay(short, ord, spellFree ? lent : 0, a.spell === true) ?? way;
    spent = cost.cost;
  }
  if (!fighting && e.follow) unfollow(s, e, ev, OWN_WAY);
  // The leap is one step of a walk to the landing: Opportunity Attacks for leaving a reach, what is on the landing hex, noticing, the fight beginning;
  // the hexes between are not entered. Its cost is what the leap costs.
  const reach = new Map([[key(e.pos), { cost: 0, prev: null, h: e.pos, canStop: false }], [key(stop), { cost: spent, prev: key(e.pos), h: stop, canStop: true }]]);
  const had = !!s.encounter;
  const walked = walk(s, e, reach, key(stop), ev, fighting, bud ?? undefined, e.side === 'party' ? unseen : null);
  if (!walked) return;                                                // something caught the eye before it set off
  const landed = key(e.pos) === key(stop);
  if ((landed || (walked.lid && key(walked.lid) === key(stop))) && fighting && bud) {      // one that leapt clear of a pit on landing leapt all the same
    flags[`leapm:${e.id}`] = usedFeet(s, e, bud);                      // the walking before the next leap counts from here
    if (cost.spell) flags[`leaps:${e.id}`] = true;
  }
  if (landed && up(e)) {
    const text = `${e.name} leaps ${short} ft${cost.spell ? ' (Jump)' : ''}.`;
    ev.push(e.side === 'party' ? { type: 'note', id: e.id, text } : { type: 'manual', actor: e.id, name: 'Leap', partial: true, text });
    // SRD "Long Jump": landing in Difficult Terrain takes a DC 10 Dexterity (Acrobatics) check, or the creature is Prone.
    const hard = modifiers(s, e, 'terrain').immune !== true && (TILES[land.tile.t].cost > 1 || difficultAt(s, e.pos, e, shellSeen));
    if (hard) {
      const r = abilityCheck(s, e, { skill: 'acrobatics' }, false, [], [], { ev, dc: 10 }), good = r.total >= 10;
      ev.push({ type: 'check', id: e.id, ability: 'dex', skill: 'acrobatics', ...r, dc: 10, success: good, what: 'Landing in Difficult Terrain' });
      if (!good) condition(s, e, 'prone', ev);
    }
  }
  if (landed && lurker && !lurker.dead) bumped(s, lurker, e, ev);
  if (!fighting && (had || !s.encounter) && walked.length > 1) { march(s, e, walked, ev); }
  checkEnd(s, ev);
}

// A legendary action's move (engine/legendary.js, docs/specs/legendary.md, Decision 4): the creature walks off its turn by the engine's own walk, from a budget of its own,
// `bud` = { move: feet, dashes: 0, out: true } (`free: true` as well for "without provoking Opportunity Attacks"). What the walk spends is spent from `bud`, which is the caller's.
export function legendaryMove(s, a, ctx, ev, bud) {
  moveOn(s, a, ctx, ev, { give: bud });
}
// Where would `to` end a move from a budget of its own: the place the walk would stop on in that column, or null if the creature cannot get there.
export function legendaryStop(s, e, bud, to) {
  const reach = moveOptions(asItsTurn(s, e, bud), e, { through: true });
  const column = [...reach.values()].filter((n) => n.canStop && col(n.h) === col(to) && (to.z === undefined || n.h.z === to.z))
    .sort((x, y) => Math.abs(x.h.z - e.pos.z) - Math.abs(y.h.z - e.pos.z))[0];
  return column ? column.h : null;
}


// ---------- forced walks (#1117) ----------
// A walk the engine takes for a creature at the start of its turn: Command's Approach and Flee, and Confusion's 1 (resolve.js, `HOOKS.walk`: resolve.js sits below this module, so it is lent the walk here).
// It is the ordinary walk: the reach `moveOptions` lays out from the turn's budget, then `walk` (difficult terrain, occupied spaces, Opportunity Attacks, falls, traps, zones, noticing). A party creature's
// route is laid out on what the party knows, as `move` does (`walkKnown`), so a walk never tells the players of a creature they do not know of; what players are sent of the walk is the `moved` events the
// ordinary walk gives. `how`: { mode: 'toward', of: creature } | { mode: 'away', from: creature } | { mode: 'compass', way }. Returns { steps, feet, near } (`near`: it ended within 5 feet of the creature
// it was walking toward), or null where the engine does not walk it (a rider, a creature held aloft or a Speed of 0): the caller then leaves the walk to the DM.
function forcedWalk(s, e, how, ev) {
  // `how.react` (Dissonant Whispers, #1149): out of turn, on a Reaction, from a budget of its own (its best Speed, no Dash), as a legendary action's move is (`asItsTurn`: moveOptions is shown the game as it would stand on its turn).
  const enc = s.encounter, own = how.react === true, bud = own ? { move: Math.max(speedOf(s, e), flies(s, e) ? speedOf(s, e, 'fly') : 0, inWater(s, e) ? speedOf(s, e, 'swim') : 0), dashes: 0, diagonals: 0, out: true } : enc?.budget;
  if (!enc || !bud || !up(e) || (!own && current(s) !== e.id) || riderOf(s, e) || mountOf(s, e) || held(s, e)) return null;
  if (!(speedOf(s, e) > 0 || flies(s, e) || (speedOf(s, e, 'swim') > 0 && inWater(s, e)))) return null;
  const G = gridOf(s.map), party = e.side === 'party', start = ev.length;
  let feet0 = bud.move;
  const view = own ? asItsTurn(s, e, bud) : s;
  const unseen = (o) => (hiddenFrom(o, e) || (party && sightRule(s) !== 'rooms' && unknown(s, o))) && hostile(o, e);
  const lurkers = () => (party ? living(s).filter((o) => o.id !== e.id && unseen(o)) : []);
  const options = (lk) => (lk.length ? knownWays(view, e, lk) : moveOptions(view, e, { through: true }));
  // One walk to the place `tk` of `reach`; false if nothing was walked or the fight or the creature is gone.
  const go = (reach, tk, lk) => {
    if (lk.length) walkKnown(s, e, tk, ev, true, bud, unseen, reach, lk); else walk(s, e, reach, tk, ev, true, bud, null);
    return !!s.encounter && up(e);
  };
  if (how.mode === 'compass') {
    for (let i = 0; i < 400; i++) {                                    // a bound: a step costs at least some movement, so it is never reached
      const d = G.compass(how.way, i);
      if (!d || !(bud.move > 0)) break;
      const lk = lurkers(), reach = options(lk), want = { q: e.pos.q + d[0], r: e.pos.r + d[1] };
      const node = [...reach.values()].filter((n) => col(n.h) === col(want) && n.canStop && route(reach, key(n.h)).length === 1)
        .sort((x, y) => Math.abs(x.h.z - e.pos.z) - Math.abs(y.h.z - e.pos.z))[0];
      if (!node) break;
      if (lk.some((o) => overlapAt(o, o.pos, e, node.h, G))) { bumped(s, lk.find((o) => overlapAt(o, o.pos, e, node.h, G)), e, ev); break; }   // a creature it does not know of stops it, and is found
      if (!go(reach, key(node.h), lk) || key(e.pos) !== key(node.h)) break;      // something stopped the step (a trap, an Opportunity Attack, a notice): the walk ends
    }
  } else if (how.mode === 'bearing') {
    // Compulsion (#1685): "as much of its movement as possible to move in that direction ... taking the safest route". The direction is `{ dq, dr }`, the way from the caster to the space it named; the walk goes to the place it can stop at that gains the most
    // along that way (measured on the plane, in feet, from where it stands), the one nearest the straight line among equals, the cheapest way among those, a tie by key. A place that gains nothing is no place to walk to. The safest route is the one that keeps to ground it may
    // stand on and round the traps it knows of (as every forced walk does) and, where it can, out of an area that would harm it (`harmful`): a place whose way crosses one is taken only if no other gains anything. Weighing foes' reach is not done (DEBT T154).
    const lk = lurkers(), reach = options(lk), at0 = G.center(e.pos), zero = G.center({ q: 0, r: 0 }), to = G.center({ q: how.dq, r: how.dr }), vx = to[0] - zero[0], vy = to[1] - zero[1], len = Math.hypot(vx, vy);
    if (len > 0) {
      const ux = vx / len, uy = vy / len, six = (x) => Math.round(x * 1e6) / 1e6, rel = (n) => { const c = G.center(n.h); return [c[0] - at0[0], c[1] - at0[1]]; };
      const gain = (n) => { const [x, y] = rel(n); return six(x * ux + y * uy); }, off = (n) => { const [x, y] = rel(n); return Math.abs(six(x * uy - y * ux)); };
      const bad = harmfulCells(s, e, party);
      const pick = (r) => [...r.entries()].filter(([k, n]) => n.canStop && k !== key(e.pos) && gain(n) > 0 && !lk.some((o) => overlapAt(o, o.pos, e, n.h, G)))
        .sort(([ka, a], [kb, b]) => gain(b) - gain(a) || off(a) - off(b) || a.cost - b.cost || (ka < kb ? -1 : 1));
      const clear = (r, k) => !route(r, k).some((x) => bad.has(col(x.h)));
      let cand = pick(reach), best = cand[0];
      if (best && bad.size && !clear(reach, best[0])) {
        // The cheapest way to the farthest place crosses a harmful area. The ways are laid out again over a copy of the map with that ground taken out (the game itself is not touched), so that the cheapest way to each place keeps clear of it.
        const copy = { ...view, map: { ...view.map, levels: view.map.levels.map((lv) => ({ ...lv, tiles: Object.fromEntries(Object.entries(lv.tiles).filter(([k]) => !bad.has(k))) })) } };
        const safer = lk.length ? knownWays(copy, e, lk) : moveOptions(copy, e, { through: true });
        const near = pick(safer).find(([k]) => clear(safer, k));
        if (near) { go(safer, near[0], lk); best = null; }
        else best = cand.find(([k]) => clear(reach, k)) ?? best;
      }
      if (best) go(reach, best[0], lk);
    }
  } else {
    const other = how.mode === 'toward' ? how.of : how.from;
    if (how.mode === 'away' && !own) {                                  // it Dashes (the Dash action's own effect), then walks, flies or swims by the best way its movement has
      bud.move += speedOf(s, e); feet0 = bud.move; bud.dashes = (bud.dashes | 0) + 1;
      ev.push({ type: 'std', id: e.id, action: 'Dash' });
    }
    if (other && !other.dead && other.pos) {
      const lk = lurkers(), reach = options(lk), here = apart(s, e, other);
      const at = (n) => apartAt(s, e, n.h, other, other.pos, G);
      // Toward: the nearest place it can stop at, the cheapest way among equals (within 5 feet of it if it can get there). Away: the farthest, the cheapest way among equals. A tie in both is broken by key.
      const sign = how.mode === 'toward' ? 1 : -1;
      const best = [...reach.entries()].filter(([k, n]) => n.canStop && k !== key(e.pos) && sign * (at(n) - here) < 0 && !lk.some((o) => overlapAt(o, o.pos, e, n.h, G)))
        .sort(([ka, a], [kb, b]) => sign * (at(a) - at(b)) || a.cost - b.cost || (ka < kb ? -1 : 1))[0];
      if (best) go(reach, best[0], lk);
    }
  }
  // One `moved` event for what was one walk (a step at a time in a compass walk): the path joins up from event to event.
  for (let i = start; i < ev.length - 1;) {
    if (ev[i].type === 'moved' && ev[i + 1].type === 'moved' && ev[i].id === ev[i + 1].id && !ev[i].rider) { ev[i] = { ...ev[i], path: [...ev[i].path, ...ev[i + 1].path] }; ev.splice(i + 1, 1); } else i++;
  }
  const moved = ev.slice(start).filter((x) => x.type === 'moved' && x.id === e.id).reduce((n, x) => n + x.path.length, 0);
  checkEnd(s, ev);
  const alive = !!s.encounter && up(e);
  const other = how.mode === 'toward' ? how.of : null;
  return { steps: moved, feet: Math.max(0, feet0 - bud.move), alive, near: !!other && alive && !other.dead && apart(s, e, other) <= 1 };
}
// The columns of the lasting areas that would harm `e` if it walked into them, which a walk keeps out of where it can (Compulsion's "safest route", #1685): a zone that goes off on a creature that enters it or starts or ends its turn there (it is not a ward),
// made by a creature hostile to `e`, and that does not hold `e` where it stands (it is in it already). A party creature is not told of, so does not keep out of, a zone of a creature the party does not know of (`party`).
function harmfulCells(s, e, party) {
  const out = new Set(), here = col(e.pos);
  for (const fx of zonesOf(s)) {
    const src = s.entities[fx.source];
    if (!src || src.dead || !Array.isArray(fx.zone.on) || !fx.zone.on.length || fx.zone.ward !== undefined || !hostile(src, e) || (party && unknown(s, src))) continue;
    const cells = areaCells(s, fx);
    if (cells && !cells.has(here)) for (const k of cells) out.add(k);
  }
  return out;
}
HOOKS.walk = forcedWalk;
// Compulsion (#1685): at the start of the turn of a creature the spell holds, the direction its caster has named since its last turn (`fx.order`, engine/casting.js `againDirect`) is walked as far as its movement goes (`forcedWalk`, mode 'bearing'),
// and if it moved it repeats its save against the spell (durations.js `movedSave`): a success ends the spell on it alone. No direction, no walk and no save. What the engine could not walk (a rider or a mount, held aloft, no Speed) is the DM's, told.
// All told to the DM alone (`partial` manual): the steps the players see are the `moved` events of the walk and the save.
function compelled(s, e, ev) {
  for (const fx of [...effectsOf(s)]) {
    const o = fx.order;
    if (!s.encounter || !o || !Array.isArray(o.owed) || !o.owed.includes(e.id)) continue;
    if (o.fight !== s.encounter.id) { delete fx.order; continue; }      // named in another fight, and not taken before it ended: a direction is for the next turns of the fight it was given in
    o.owed = o.owed.filter((id) => id !== e.id);
    if (!o.owed.length) delete fx.order;
    const p = fx.parts.find((q) => !q.ended && q.target === e.id && q.ends?.at === 'moved');
    if (!p) continue;
    const by = s.entities[fx.source]?.name ?? 'the caster', say = (text) => ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text });
    const w = forcedWalk(s, e, { mode: 'bearing', dq: o.dq, dr: o.dr }, ev);
    if (!w) { say(`${e.name} must use as much of its movement as it can to move the way ${by} directed, by the safest route. The engine could not walk it (it is ridden or riding, held aloft, or has no Speed): the DM moves it, and if it moved, rolls its ${String(p.ends.save).toUpperCase()} save against the spell (DC ${p.dc}), which ends the spell on it on a success.`); continue; }
    if (!w.alive) { say(`${e.name} did not live to finish the walk ${by} directed.`); continue; }
    if (!w.steps) { say(`${e.name} could not move the way ${by} directed (nothing that way it could reach with the movement it has), so it makes no save.`); continue; }
    say(`${e.name} walked ${w.steps} step${w.steps === 1 ? '' : 's'} (${w.feet} ft) the way ${by} directed, by the safest route the engine found, and now repeats its save against ${fx.name}.`);
    movedSave(s, ev, fx, p, e, KIT);
  }
}
HOOKS.compel = compelled;
HOOKS.plates = plates;                      // encounter.js `commandsOn`: a trap resets, and goes off on a creature that starts its turn on it (#1523)

export const handlers = {
  leap(s, a, ctx, ev) { leapOn(s, a, ctx, ev); },

  move(s, a, ctx, ev) {
    const own = {};
    // The creature that moves (a rider moves its mount). A flyer's way is found by the room players are sent over the ground for a party creature (world.js `moveOptions`, `overFor`), so one that
    // ends a move on ground where the real map has a floor lower than it there is the DM's alone to settle (`lowFloorNote`, DEBT W112). The engine keeps no note of how the last step was taken, so
    // a flyer that walked in is told of as well: the floor is over it either way.
    const mover = () => { const x = typeof a.actor === 'string' && Object.hasOwn(s.entities, a.actor) ? s.entities[a.actor] : null; return x ? mountOf(s, x) ?? x : null; };
    const was = mover()?.pos ? key(mover().pos) : null;
    moveOn(s, a, ctx, ev, own);
    const m = mover();
    if (m?.pos && key(m.pos) !== was && flies(s, m)) lowFloorNote(s, m, m.pos, ev);
    // What is left of the movement an Opportunity Attack's rider gave is kept for another step; none left, the flag goes.
    if (own.bud && s.encounter) {
      const k = `${OWED_MOVE}:${a.actor}`, d = `${DIAG}:${a.actor}`;
      if (own.bud.move > 0) { s.encounter.flags[k] = own.bud.move; if ((own.bud.diagonals | 0) & 1) s.encounter.flags[d] = true; else delete s.encounter.flags[d]; }
      else { delete s.encounter.flags[k]; delete s.encounter.flags[d]; }
    }
  },

  // Gives up the movement an Opportunity Attack's rider gave (`triggers.opportunityHit`): the creature's player says it is done with it, so whoever waits to end the turn
  // (a client playing the foes) need not wait out the rest. Only the creature's own controller or the DM; refused, and nothing changed, when there is none to give up.
  forgoMove(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    const feet = owedFeet(s, e);
    feet > 0 || fail(`${e.name} has no movement from an Opportunity Attack to give up.`);
    delete s.encounter.flags[`${OWED_MOVE}:${e.id}`]; delete s.encounter.flags[`${DIAG}:${e.id}`];
    const text = `${e.name} gives up the ${feet} ft of movement the Opportunity Attack gave.`;
    ev.push(e.side === 'party' ? { type: 'note', id: e.id, text } : { type: 'manual', actor: e.id, name: afterOpportunity(e)?.name ?? 'Opportunity Attack', partial: true, text });   // the DM's creature's is the DM's, as the allowance's was
  },

  dash(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    s.encounter || fail('Dash only matters in a fight. Just move.');
    confusedOnly(s, e, 'Dash');
    if (steering(s, e)) return mountAct(s, e, a, 'Dash', ev);
    const time = actTime(e, 'dash', a, s);
    // A monk's Dash as a Bonus Action is Step of the Wind; with Fleet Step it may follow another Bonus Action.
    const sotw = time === 'bonus' ? fleetOf(e) : null, free = !!sotw && fleetFree(s, e, sotw);
    need(s, e, free ? null : time, 'dash');
    if (free) s.encounter.flags[`fleet:${e.id}`] = true; else if (time === 'action') payAction(s, e, 'dash'); else s.encounter.budget[time]--;
    if (sotw) s.encounter.flags[`used:${sotw}:${e.id}`] = true;
    s.encounter.budget.move += speedOf(s, e); s.encounter.budget.dashes = (s.encounter.budget.dashes | 0) + 1;
    ev.push({ type: 'std', id: e.id, action: 'Dash' });
  },
  // Stand up from Prone (E14). In a fight, on its own turn, for half its Speed (the SRD lets it be done
  // during a move); outside one, at no cost. A creature with a Speed of 0 cannot.
  stand(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    up(e) || fail(`${e.name} is down.`);
    e.cond.prone || fail(`${e.name} is not Prone.`);
    const held = standBar(s, e);
    held && fail(`${e.name} can't stand up while ${held.name} lasts.`);
    // A controlled mount knocked Prone (or mounted Prone) in its rider's turn stands from its own movement (fix round 2).
    if (s.encounter && inFight(s, e.id) && steering(s, e) && current(s) !== e.id) {
      const bud = turnBudget(s, e) || fail(`${e.name} acts on ${steering(s, e).name}'s turn.`);
      const speed = speedOf(s, e), cost = Math.floor(speed / 2 / FT) * FT;
      speed > 0 || fail(`${e.name} has a Speed of 0 and cannot stand up.`);
      !below(bud.move, cost) || fail(`Standing up takes ${cost} ft of movement; ${e.name} has ${feetLeft(s, bud.move)} ft left.`);
      bud.move -= cost;
      delete e.cond.prone;
      return ev.push({ type: 'stood', id: e.id });
    }
    const paid = !!s.encounter && inFight(s, e.id);
    if (paid) {
      current(s) === e.id || fail(`It isn't ${e.name}'s turn.`);
      const speed = speedOf(s, e), cost = Math.floor(speed / 2 / FT) * FT;
      speed > 0 || fail(`${e.name} has a Speed of 0 and cannot stand up.`);
      !below(s.encounter.budget.move, cost) || fail(`Standing up takes ${cost} ft of movement; ${e.name} has ${feetLeft(s, s.encounter.budget.move)} ft left.`);
      s.encounter.budget.move -= cost;
    }
    delete e.cond.prone;
    ev.push({ type: 'stood', id: e.id, ...(paid ? {} : { free: true }) });
  },
  disengage(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    s.encounter || fail('Disengage only matters in a fight.');
    confusedOnly(s, e, 'Disengage');
    if (steering(s, e)) return mountAct(s, e, a, 'Disengage', ev);
    const time = actTime(e, 'disengage', a, s);
    need(s, e, time, 'disengage');
    if (time === 'action') payAction(s, e, 'disengage'); else s.encounter.budget[time]--;
    e.cond.disengaged = {};
    ev.push({ type: 'std', id: e.id, action: 'Disengage' });
  },

  // ---------- riding (docs/specs/companions.md, Decision 8; stage C6a) ----------
  // { type: 'mount', actor, mount }: SRD "Mounting and Dismounting": during its move a creature can mount a willing
  // creature at least one size larger within 5 feet, for half its Speed (round down). In a fight only on its own
  // turn, and mounting once a turn and dismounting once a turn ("During your move, you can mount ... or dismount"), so
// a mount's movement and action ("it can move and act even on the turn that you mount it") come once a turn. Willing: on its
  // side and trained to accept a rider (a pack animal with `mount: 'trained'`) or its steed (a bond with `mount:
  // 'controlled'); any other pair only by the DM, who judges willingness and anatomy. Controlled (it moves on the
  // rider's turn as the rider directs, SRD "Controlling a Mount") when trained or its steed and on the rider's side;
  // otherwise independent (it keeps its own turn and goes where it likes).
  mount(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    // `mount` names a creature, and engine.js walks only its own list of such fields: a player naming one the party
    // does not know of is told what an id that is nothing is told, before anything else is looked at.
    const m = typeof a.mount === 'string' && Object.hasOwn(s.entities, a.mount) ? s.entities[a.mount] : null;
    if (!m || (ctx.role !== 'dm' && unknown(s, m))) fail('No such creature.');
    m.id !== e.id || fail(`${e.name} can't ride itself.`);
    !e.riding || fail(`${e.name} is already riding.`);
    !e.rider || fail(`${e.name} is carrying a rider and can't mount another creature.`);
    !m.riding || fail(`${m.name} is itself riding and can't carry a rider.`);
    !m.rider || fail(`${m.name} already carries a rider.`);
    up(e) || fail(`${e.name} can't move.`);
    !m.dead && up(m) || fail(`${m.name} can't carry a rider now.`);
    !e.cond.prone || fail(`${e.name} is Prone: it stands up first.`);
    !inFight(s, e.id) || current(s) === e.id || fail(`It isn't ${e.name}'s turn.`);
    const speed = speedOf(s, e), cost = Math.floor(speed / 2 / FT) * FT;
    speed > 0 || fail(`${e.name} has a Speed of 0 and can't mount.`);
    const rank = (x) => Object.keys(SIZES).indexOf(SIZES[x.size] ? x.size : 'medium');
    if (rank(m) < rank(e) + 1) {
      // The one refused is named only where its side has someone large enough to name instead: a sheet's "Mount..." takes its reason from the first tried, often a smaller creature. Only creatures the party knows of are counted.
      const other = Object.values(s.entities).some((x) => x.id !== e.id && x.side === e.side && x.kind !== 'pc' && !x.dead && !x.hidden && !unknown(s, x) && rank(x) >= rank(e) + 1);
      fail(other ? `${m.name} must be at least one size larger than ${e.name} to carry it.` : `Nothing here is large enough to carry ${e.name}.`);
    }
    // Riding is plain to see: a pair is known to the party together or not at all (Decision 10). The DM is told why.
    unknown(s, e) === unknown(s, m) || fail(`The party knows of only one of ${e.name} and ${m.name}: reveal or hide both before one rides the other.`);
    const trained = CONTENT.monsters[m.tpl]?.mount === 'trained' && !m.form;
    const steed = m.bond?.to === e.id && m.bond.mount === 'controlled';
    if (ctx.role !== 'dm') {
      m.side === e.side || fail(`${m.name} isn't willing to carry ${e.name}.`);
      trained || steed || fail(`${m.name} isn't trained to accept a rider: the DM may let ${e.name} ride it.`);
    }
    apart(s, e, m) <= 1 || fail(`${m.name} must be within 5 ft of ${e.name}.`);
    unblocked(s, e, m) || fail(wallWords(s, e, m, m.name, ctx));
    const fighting = inFight(s, e.id);
    fighting === inFight(s, m.id) || fail(fighting ? `${m.name} is outside the battle.` : `${m.name} is in the battle and ${e.name} is not.`);
    if (fighting) {
      current(s) === e.id || fail(`It isn't ${e.name}'s turn.`);
      !s.encounter.flags[`mounted:${e.id}`] || fail(`${e.name} has already mounted this turn.`);
      !below(s.encounter.budget.move, cost) || fail(`Mounting takes ${cost} ft of movement; ${e.name} has ${feetLeft(s, s.encounter.budget.move)} ft left.`);
    }
    const controlled = m.side === e.side && (trained || steed) && m.bond?.orders !== 'command';
    if (fighting) { s.encounter.budget.move -= cost; s.encounter.flags[`mounted:${e.id}`] = true; }
    // A rider and its mount walk as one: neither follows the other, and the rider follows no one (its mount may).
    if (e.follow) unfollow(s, e, ev, 'mounted');
    if (m.follow === e.id) unfollow(s, m, ev, 'now carries the one it followed');
    const prev = e.pos, zonesBefore = snapshot(s);
    e.pos = { q: m.pos.q, r: m.pos.r, z: m.pos.z ?? 0 };
    e.riding = { on: m.id, controlled, size: SIZES[m.size] ? m.size : 'medium' };
    m.rider = e.id;
    // Getting onto a mount that is Prone already is not being knocked Prone while mounted: no save for that Prone (C6b).
    if (m.cond.prone) e.riding.told = 'm';
    ev.push({ type: 'mounted', id: e.id, mount: m.id, controlled });
    // A controlled mount "can move and act even on the turn that you mount it": its movement and one action start now.
    if (fighting && controlled) {
      const had = mountHadTurn(s, m);
      s.encounter.budget.mount = mountTurnBudget(s, m);
      const text = `${m.name} has had its turn this round: it carries ${e.name}, and moves and acts again on ${e.name}'s next turn.`;
      if (had) ev.push(e.side === 'party' ? { type: 'note', id: e.id, text } : { type: 'manual', actor: e.id, name: 'Mounted combat', partial: true, text });
    }
    lookAround(s, ev, [e]);
    trip(s, e, prev, ev, () => {});
    entered(s, ev, KIT, zonesBefore);
    checkEnd(s, ev);
  },
  // { type: 'dismount', actor, to? }: for half its Speed, to an unoccupied space within 5 ft of its mount (`to`, or the
  // nearest one). In a fight only on its own turn, once a turn. A controlled mount gets its own place in
  // the order back at its rider's count, and having moved on its rider's turn it takes no other turn this round.
  dismount(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    const m = mountOf(s, e) || fail(`${e.name} isn't riding.`);
    // A rider that can't get down by itself (at 0 Hit Points, Incapacitated, or with a Speed of 0) is taken down by the
    // DM: at no cost and on no one's turn in particular, so a downed rider never leaves the pair stuck (fix round 1, M2).
    const speed = speedOf(s, e), cost = Math.floor(speed / 2 / FT) * FT;
    const helpless = !up(e) || !!incapacitated(e) || speed <= 0, lifted = helpless && ctx.role === 'dm';
    if (!lifted) {
      up(e) || fail(`${e.name} can't move: the DM can take ${e.name} down from ${m.name}.`);
      !incapacitated(e) || fail(`${e.name} is ${incapacitatedBy(e) ?? 'Incapacitated'} and can't dismount: the DM can take ${e.name} down from ${m.name}.`);
      speed > 0 || fail(`${e.name} has a Speed of 0 and can't dismount: the DM can take ${e.name} down from ${m.name}.`);
    }
    const fighting = inFight(s, e.id);
    if (fighting && !lifted) {
      current(s) === e.id || fail(`It isn't ${e.name}'s turn.`);
      !s.encounter.flags[`dismounted:${e.id}`] || fail(`${e.name} has already dismounted this turn.`);
      !below(s.encounter.budget.move, cost) || fail(`Dismounting takes ${cost} ft of movement; ${e.name} has ${feetLeft(s, s.encounter.budget.move)} ft left.`);
    }
    const { p: to, lurker } = dismountSpot(s, e, m, a.to);
    // Getting down onto a creature it did not know was there: it stays on and finds it, as a move does (section 5).
    if (lurker) return bumped(s, lurker, e, ev);
    const prev = e.pos, near = fighting && !lifted && !e.cond.disengaged ? threatsAt(s, e, prev) : [];
    if (fighting && !lifted) { s.encounter.budget.move -= cost; s.encounter.flags[`dismounted:${e.id}`] = true; }
    const controlled = e.riding.controlled === true;
    delete e.riding; delete m.rider;
    const zonesBefore = snapshot(s);
    e.pos = to;
    if (fighting) { if (controlled) dismountOrder(s, m, e); if (current(s) === e.id) delete s.encounter.budget.mount; }
    ev.push({ type: 'dismounted', id: e.id, mount: m.id, at: { ...to }, ...(lifted ? { why: 'dm' } : {}) });
    lowFloorNote(s, e, to, ev, 'Dismount');                                // a party rider's space is judged on what players are sent (world.js `overFor`, DEBT W111)
    for (const o of near) if (apartAt(s, o, o.pos, e, to) > 1) ev.push({ type: 'manual', actor: o.id, name: 'Opportunity Attack', partial: true,
      text: `${e.name} dismounts out of ${o.name}'s reach. Opportunity Attacks for a rider are not in the engine yet: if ${o.name} takes one, the DM makes it and marks its Reaction used.` });
    lookAround(s, ev, [e]);
    trip(s, e, prev, ev, () => {});
    entered(s, ev, KIT, zonesBefore);
    checkEnd(s, ev);
  },

  // Walk behind another party member, or stop. { type: 'follow', actor, leader: id | null, why? } (`why` with a stop only: STOP_WHY)
  follow(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    if (a.leader === null || a.leader === undefined) {
      e.follow || fail(`${e.name} isn't following anyone.`);
      a.why === undefined || Object.hasOwn(STOP_WHY, a.why) || fail('No such reason to stop following.');
      return unfollow(s, e, ev, a.why === undefined ? null : STOP_WHY[a.why]);
    }
    // One message for a creature that is not there and one that is not in the party, so nothing is given away.
    const l = typeof a.leader === 'string' && Object.hasOwn(s.entities, a.leader) ? s.entities[a.leader] : null;      // an own entry only: `__proto__` is no creature (#1378)
    (l && l.side === 'party' && !l.dead) || fail('Only a member of the party can be followed.');
    !e.riding || fail(`${e.name} is riding: it goes where its mount goes.`);
    riderOf(s, e) !== l || fail(`${e.name} carries ${l.name}: it can't follow its own rider.`);
    e.side === 'party' || fail(`${e.name} isn't in the party.`);
    up(e) || fail(`${e.name} can't follow anyone just now.`);
    l.id !== e.id || fail(`${e.name} can't follow themselves.`);
    !inFight(s, e.id) && !inFight(s, l.id) || fail('Nobody falls into line in the middle of a fight.');
    e.follow !== l.id || fail(`${e.name} is already following ${l.name}.`);
    for (let x = l, n = 0; x && n < 100; x = s.entities[x.follow], n++) x.id !== e.id || fail(`${l.name} is following ${e.name}.`);
    e.follow = l.id; e.march = nextMarch(s);
    // Someone starting to lead keeps the shape the party stands in; a held or set-by-hand shape
    // takes in a newcomer where it stands. A preset or the column deals it a place as it walks.
    const fm = l.formation;
    if (!fm) capture(s, l, living(s).filter((x) => x.follow === l.id && x.side === 'party'), true);
    else if ((fm.shape === 'held' || fm.shape === 'custom') && !fm.slots[e.id]) capture(s, l, [e], false);
    ev.push({ type: 'follow', id: e.id, leader: l.id });
  },
  // The order the party walks in, first to last. { type: 'marchingOrder', order: [ids] }
  marchingOrder(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can set the marching order.');
    const order = Array.isArray(a.order) ? a.order : fail('Give the marching order as a list.');
    new Set(order).size === order.length || fail('Someone is in the marching order twice.');
    for (const id of order) (typeof id === 'string' && Object.hasOwn(s.entities, id) && s.entities[id].side === 'party') || fail('Only party members have a place in the marching order.');
    // Those not named keep their order, after those who are.
    const rest = Object.values(s.entities).filter((x) => x.side === 'party' && !order.includes(x.id)).sort(byMarch).map((x) => x.id);
    [...order, ...rest].forEach((id, i) => { s.entities[id].march = i; });
    ev.push({ type: 'marchingOrder', order: [...order, ...rest] });
  },
  // Everyone else in the party falls in behind one of them, in marching order, in a formation.
  // { type: 'partyFollow', leader, shape? }: the DM, or whoever controls the leader. `shape` is a
  // preset (SHAPES) or 'held' (as they stand now); without it the leader keeps the formation it has,
  // and one leading for the first time keeps the shape the party stands in.
  // A player leads only those who agreed (#1811): the creatures that player controls, and those already following this leader.
  // The rest are left as they are and named in one `followAsked` event; their own player (or the DM) answers with `follow`.
  partyFollow(s, a, ctx, ev) {
    const l = typeof a.leader === 'string' && Object.hasOwn(s.entities, a.leader) ? s.entities[a.leader] : null;      // an own entry only: `__proto__` is no creature (#1378)
    (l && l.side === 'party' && !l.dead) || fail('Only a member of the party can lead.');
    control(s, l, ctx);
    !s.encounter || fail('Nobody falls into line in the middle of a fight.');
    a.shape === undefined || [...SHAPES, 'held'].includes(a.shape) || fail(`No such formation: the choices are ${[...SHAPES, 'held'].join(', ')}.`);
    const rest = living(s).filter((x) => x.side === 'party' && x.id !== l.id && up(x) && !x.riding && partnerOf(s, x) !== l).sort(byMarch);     // a rider goes with its mount, and carries the leader's
    rest.length || fail(`There is nobody to follow ${l.name}.`);
    const asking = ctx.role !== 'dm';
    // A mount of the player's own that carries somebody else's hero stays: its rider would be taken along unasked.
    const carries = (x) => { const r = riderOf(s, x); return !!r && ownerOf(s, r) !== ctx.userId; };
    const falls = asking ? rest.filter((x) => x.follow === l.id || (!!ownerOf(s, x) && ownerOf(s, x) === ctx.userId && !carries(x))) : rest;
    const asked = asking ? rest.filter((x) => !falls.includes(x)) : [];
    if (l.follow) unfollow(s, l, ev, STOP_WHY.lead);
    let n = nextMarch(s);
    for (const x of falls) {
      x.march = n++;
      if (x.follow === l.id) continue;
      x.follow = l.id;
      ev.push({ type: 'follow', id: x.id, leader: l.id });
    }
    if (asked.length) ev.push({ type: 'followAsked', leader: l.id, ids: asked.map((x) => x.id) });
    if (falls.length) setFormation(s, l, a.shape ?? (l.formation ? null : 'held'), falls, ev);
  },
  // How the party walks behind its leader. { type: 'formation', leader, shape } (a preset or 'held'),
  // or { type: 'formation', leader, slots: { [follower id]: { back, side } } } to place some by hand
  // (the rest keep theirs). The DM, or the leader's controller while it leads.
  formation(s, a, ctx, ev) {
    const l = typeof a.leader === 'string' && Object.hasOwn(s.entities, a.leader) ? s.entities[a.leader] : null;      // an own entry only: `__proto__` is no creature (#1378)
    (l && l.side === 'party' && !l.dead) || fail('Only a member of the party can lead.');
    control(s, l, ctx);
    !s.encounter || fail('Nobody falls into line in the middle of a fight.');
    const followers = living(s).filter((x) => x.follow === l.id && x.side === 'party').sort(byMarch);
    ctx.role === 'dm' || followers.length || fail(`${l.name} isn't leading anyone.`);
    (a.shape === undefined) !== (a.slots === undefined) || fail('Give a formation, or places in it, but not both.');
    if (a.shape !== undefined) {
      [...SHAPES, 'held'].includes(a.shape) || fail(`No such formation: the choices are ${[...SHAPES, 'held'].join(', ')}.`);
      return setFormation(s, l, a.shape, followers, ev);
    }
    (a.slots && typeof a.slots === 'object' && !Array.isArray(a.slots) && Object.keys(a.slots).length) || fail('Give the places as { id: { back, side } }.');
    const ids = Object.keys(a.slots);
    // One answer for a creature that is not there, one not in the party and one not following, so nothing is given away.
    for (const id of ids) followers.some((x) => x.id === id) || fail(`Only those following ${l.name} can be given a place behind them.`);
    for (const id of ids) validSlot(a.slots[id]) || fail(`A place is steps back (0 to 12) and to the side (-12 to 12, right is more), in half steps.`);
    const fm = l.formation;
    const base = !fm || fm.shape === 'column' ? {} : SHAPES.includes(fm.shape) ? presetSlots(fm.shape, followers.map((x) => x.id)) : fm.slots;
    const slots = structuredClone(base);
    for (const id of ids) slots[id] = { back: a.slots[id].back || 0, side: a.slots[id].side || 0 };
    l.formation = { shape: 'custom', slots, ...(fm?.face !== undefined ? { face: fm.face } : {}) };
    ev.push({ type: 'formation', id: l.id, shape: 'custom', slots: structuredClone(slots) });
  },
};

// Where a rider gets down: `to` if given, else the nearest (world.js, riderLanding, shared with falling off, C6b).
function dismountSpot(s, e, m, want) {
  const G = gridOf(s.map), spot = riderLanding(s, e, m, want);
  if (spot) return spot;
  if (want === undefined || want === null) fail(`There is no free space within 5 ft of ${m.name} for ${e.name} to get down.`);
  (want && Number.isInteger(want.q) && Number.isInteger(want.r)) || fail('Pick a place to get down.');
  const p = landing(s.map, want, want.z ?? m.pos.z);
  (p && landingFits(s, e, m, p)) || fail(`${e.name} can get down only in a space within 5 ft of ${m.name}.`);
  return fail(`That ${G.word.one} is occupied.`);
}

// Set a leader's formation to a preset, to the shape `followers` stand in ('held'), or (null) leave it.
function setFormation(s, l, shape, followers, ev) {
  if (shape === null) return;
  if (shape === 'held') capture(s, l, followers, true);
  else l.formation = { shape, ...(l.formation?.face !== undefined ? { face: l.formation.face } : {}) };
  ev.push({ type: 'formation', id: l.id, shape, ...(l.formation.slots ? { slots: structuredClone(l.formation.slots) } : {}) });
}


