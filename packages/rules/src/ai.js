// Monster brain. Returns the next action for a creature on its turn.
// This is the seam for smarter agents: anything that reads state and returns
// an action (a script, an LLM-driven DM, an AI character) plugs in the same way.
//
// It is called again after each action until it ends the turn. It is simple and deterministic:
// the same state always gives the same answer. Whoever calls it ends the turn if the engine
// refuses what it returns, so a refusal can never loop.
import { moveOptions as ways, aloft, holdsOf, current, up, hostile, inFight, unblocked, FT, fromPool, actionSpent, partRefusal, areaTargets, aimArea, castAbilOf, dying, mod, hideProblem, ownerOf, awayHow, commandedNow, steering, opportunityAttack, shelledReach, apply, blocked, bonusActsOf, teleportSpot, homebrewBlock } from './engine.js';
import { attackRefusal, spareStrike, steadiest } from './weapons.js';
import { opportunityAttacks } from './reactions.js';
import { CONTENT, SPELLS } from './content/index.js';
import { escapeParts, shakeParts } from './durations.js';
import { actionProfile, scaleSteps, stepKind, targetCount, walk } from './effects.js';
import { breathOf, flyby, immuneTo, incapacitatedBy, modifiers, speedOf, untrainedGear } from './modifiers.js';
import { inWater, submerged, waterAt } from './space.js';
import { apart, apartAt, ground } from './space.js';
import { canSee, hiddenFrom } from './sight.js';
import { makesRangedWeapon, rangedBarred, silentAt } from './terrain.js';
import { gridOf, key } from './grid.js';
import { creatureType, flownWay, route } from './engine/world.js';          // Flyby asked of the way it means to take (not through engine.js, which this lane may not touch)
import { unknown, withPartyView } from './vision.js';
import { materialsFor } from './materials.js';

// A foe's targets: the creatures in the fight, and a servant whose master is in it (not the Mage Hand, which is no creature; as `targetable` in engine/world.js).
const targetable = (k, o) => inFight(k, o.id) || (o.bond?.turn === 'none' && !o.bond.thing && !!k.encounter && inFight(k, o.bond.to));
// Does this creature know where that one is? Not if it is hiding from it, unless Tremorsense
// pinpoints it: both on the ground and within range (it is still unseen, so attacks at it have Disadvantage).
export function aware(s, e, o) {
  if (!hiddenFrom(o, e)) return true;
  const t = e.senses?.tremorsense ?? 0;
  return t > 0 && apart(s, e, o) * FT <= t && !!ground(s.map, e.pos) && !!ground(s.map, o.pos);
}

// ---------- what is not there for the brain (#1468, DEBT T219 and T234 (2); the lead's ruling, as #1456 for its moves) ----------
// For a creature the party knows of that is not the party's, the brain plans as if the creatures the party does not know of (vision.js `unknown`, the view's own test) were not there: it does
// not target them, count them as foes or as its own side, keep an area off them, or take one beside it for an enemy in close combat. What it then does is applied on the real state as any
// action is (an area it lays finds a creature the DM hid in it); only the choice is made without them, so that the choice players are sent is the one of the same table with nobody there.
// A party creature reads `knownTo`'s copy, which leaves them out already; a creature the party does not know of plans on the real state, as before.
// `there(o)` is the one test every read goes through. `planning` holds the party's view for the whole decision (`withPartyView`), so it is worked out at most once however many creatures and
// candidates are asked about (and the engine's own questions during the decision, `moveOptions` asking `unknownTo` each time it lays out ways, are answered from the same one); and it is not
// asked for at all where nothing needs it: a party creature is always there, so a foe that weighs only the party (the common case) costs nothing more than before.
let planned = null;       // the decision being made: { s, e, real }; `real`: it plans on the real state (true), or not (false), or that is not asked yet (undefined)
function there(o) {
  const p = planned;
  if (!p || p.real || o.side === 'party' || o.id === p.e.id) return true;
  p.real ??= unseenPlanner(p.s, p.e);       // a creature the party does not know of plans on the real state
  return p.real || !unknown(p.s, o);
}
// Does the planner plan on the real state: does the party not know of it, its own hiding aside (#1483, DEBT T249 (3))? A creature the party saw that took the Hide action is `unknown`, so it planned on the
// real state: a wyrmling that had hidden kept its fire off a goblin the DM hid, and players were sent where the cone went. What it does while hiding is sent once it shows itself (an attack roll or an area
// ends its hiding), so it is read as the party knows of it without `hiding` (as rolls.js `onceRolled` reads its roll): the party's view is asked of a copy whose planner does not hide, once for the decision.
// One that is unknown for another reason too (the DM hid it, it is where players have not seen, or out of everyone's sight under `los` or `light`) plans on the real state, as before.
function unseenPlanner(s, e) {
  if (!unknown(s, e)) return false;
  if (!e.hiding || !Object.hasOwn(s.entities, e.id)) return true;
  const { hiding, ...shown } = e;
  return unknown({ ...s, entities: { ...s.entities, [e.id]: shown } }, shown);
}
// The state the brain puts the engine's own questions to (#1474, DEBT T239): `hideProblem` aside (it counts creatures through modifiers.js `countsFor`, so the engine's Hide action reads as the
// brain does), what the brain asks the engine is asked of the state less the creatures that are not there for the planner: the holds of a creature's part (`partRefusal`, and through it the
// legendary trial, `bareTakes`) and the creatures it holds (`escaping`). A shallow copy with those creatures left out, made once for the decision and only where one is not there;
// else `s` itself. A party creature reads `knownTo`'s copy (`there` is always yes for it), so it is handed back as it came.
function asked(s) {
  const p = planned;
  if (!p || p.real) return s;
  p.asked ??= new Map();
  if (p.asked.has(s)) return p.asked.get(s);
  const gone = Object.values(s.entities).filter((o) => !there(o));
  const out = gone.length ? { ...s, entities: Object.fromEntries(Object.entries(s.entities).filter(([, o]) => !gone.includes(o))) } : s;
  p.asked.set(s, out);
  return out;
}
function planning(s, e, decide) {
  if (planned?.s === s && planned.e.id === e.id) return decide();
  return withPartyView(s, () => {
    const was = planned;
    planned = { s, e, real: e.side === 'party' ? true : undefined };
    try { return decide(); } finally { planned = was; }
  });
}

export function aiStep(s, id, opts) {
  const e = s.entities[id], end = { type: 'endTurn', actor: id };
  // While an action waits for a player's reaction (reactions.js) nothing else can happen: no move,
  // not even ending the turn. The answer, from the player or the DM, carries the table on.
  if (!e || current(s) !== id || s.pending) return null;
  // Merged with stone (Meld into Stone): it does nothing on its turn but let it pass (it leaves, if it does, by the DM's hand).
  if (e.melded) return end;
  // A companion (a creature with a `bond`) is played by the companion brain (below). Everything after this line is the
  // monster AI as it was before the brain, for every creature with no bond (companions-brain-replay.test.js).
  if (e.bond) return companionStep(s, id, opts);
  // Dropped to 0 in its own turn (an Opportunity Attack on its way): its turn ends, as the brain ends a companion's,
  // instead of waiting for the DM (DEBT W24). A character at 0 is its player's and is not played here.
  // A stand-in (a character set aside under `standIn`, ai-casting.md Decision 1) is played here, so for it too the turn ends.
  if (!up(e)) return e.kind === 'pc' && awayHow(s, e) !== 'standIn' ? null : end;
  // A mount its rider steers moves on its rider's turn and can only Dash, Disengage or Dodge (engine/shared.js,
  // control): on a turn of its own (its rider got back on after its place) it is offered nothing it would be refused,
  // and its turn ends (DEBT W24).
  if (steering(s, e)) return end;
  // Confusion (resolve.js `confusedOn`): on a 7 or 8 it makes one melee attack at the creature the dice chose, and nothing else (it does not move); on any other roll its movement and action were taken away.
  if (s.encounter?.flags?.[`confused:${id}`]) return confusedStep(s, e);
  // A party creature acts only on what the party knows (ai-casting.md, Decision 2): it reads the copy the companion brain reads,
  // with the creatures the party is not told of left out. A foe reads the true state, as it always has (`knownTo` returns `s`), but for where it moves:
  // the ways it is offered (engine `moveOptions`) are, for a foe the party knows of, laid out as if a creature the party does not know of were not there,
  // so its path and where it stops are those of the same table without that creature (#1456, DEBT T212). One the party does not know of plans on the real map.
  // What such a foe aims at, who it targets and who it counts beside it are read the same way (#1468): `there` leaves out the creatures the party does not know of.
  return planning(s, e, () => {
    const k = knownTo(s, e);
    // About to run out of breath under the surface: it comes up first.
    const air = surfacing(s, e, k);
    if (air) return air;
    // It does not act on creatures it has not found.
    const foes = Object.values(k.entities).filter((o) => up(o) && !o.melded && hostile(o, e) && targetable(k, o) && aware(k, e, o) && there(o));      // a creature merged with stone is never picked
    // One whose stat block has Stealth may open the fight by hiding, if it is somewhere it can.
    const hid = openHide(k, e, foes);
    if (hid) return hid;
    // A sleeping ally beside it (or that it can walk to) is shaken awake, if that is worth more than its own turn's attack (#1657, DEBT T354): before the foes are asked for, since a monster that has found none is still beside its ally.
    const wake = shakeStep(k, e, foes);
    if (wake) return wake;
    if (!foes.length) return end;
    return e.actions ? withActions(k, e, foes) : withAttacks(k, e, foes);
  });
}

// ---------- shaking an ally awake (#1657, DEBT T354; docs/specs/ai-casting.md, "Build notes: shaking an ally awake") ----------
// A creature's reach in cells for an Opportunity Attack, 0 if it cannot act (as the engine's own `opportunityAttacks` lists it).
const foeReach = (s, f) => (incapacitatedBy(f) ? 0 : Math.max(0, ...opportunityAttacks(f, s).map((a) => (a.target?.creature?.reach ?? a.reach ?? FT) / FT)));
// What one turn of a creature is worth: the most its actions do, by the casting AI's own scores (`worth`, HIT for an attack roll): the best entry of its Multiattack, each part at its best
// alternative, or its best single action; a creature with flat attack records, its best attack. Not a number the players are not sent: it reads the stat block only (no Armor Class, no Hit Points).
// `whole` (the lasting spells, #2131) counts the Multiattack: its profile has no `time`, so the filter below leaves it out, and the shake was built and is tested on that (DEBT T421).
function turnWorth(e, whole = false) {
  const val = (def) => { const v = worth(def.effects, () => HIT, 0); return Number.isFinite(v) ? v : 0; };
  if (!e.actions) return Math.max(0, ...(e.attacks ?? []).map((a) => { const v = avgOf(a.damage); return Number.isFinite(v) ? v * HIT : 0; }));
  const all = profiled(e.actions).filter((x) => x.p.harmful && (x.p.time === 'action' || (whole && x.p.aim === 'multi')));
  const one = (id) => Math.max(0, ...all.filter((x) => x.def.id === id && !x.def.multiattack).map((x) => val(x.def)));
  const multi = all.filter((x) => x.p.aim === 'multi').map((x) => Math.max(0, ...x.p.lists.map((l) => l.reduce((n, en) => n + en.times * Math.max(0, ...(Array.isArray(en.action) ? en.action : [en.action]).map(one)), 0))));
  return Math.max(0, ...multi, ...all.filter((x) => x.p.aim !== 'multi').map((x) => val(x.def)));
}
// What the spells of a creature are worth in one turn (#1661, DEBT T374 (1)): the most one damage spell does to one target, by the casting brain's own value (`castShape` for what it casts, `worth` of the spell's steps as
// scaled at the slot, as `castStep`'s `perTarget`): a built caster's spell at the best slot it still has for it (a cantrip needs none), a stat block's line at its level while it has a use left or is at will. 0 for a creature
// with none (healing and spells the casting brain does not cast do not count), or one that cannot cast now (in a form, or in gear it has no training for). Reads what the casting brain reads: no Armor Class or Hit Points.
function spellWorth(e) {
  if (e.form || untrainedGear(e).length) return 0;
  const val = (sp, slot) => { const v = worth(scaleSteps(sp.def, e.level, slot).steps, () => HIT, mod(e.abil?.[castAbilOf(e, sp.id)] ?? 10)); return Number.isFinite(v) ? v : 0; };
  const spellOf = (sid) => { const sp = Object.hasOwn(SPELLS, sid) ? SPELLS[sid] : null; return sp && castShape(sp)?.kind === 'damage' ? sp : null; };
  let best = 0;
  const hero = !!e.spells?.length && !e.actions;
  if (hero) {
    for (const sid of e.spells) {
      const sp = spellOf(sid);
      if (!sp) continue;
      if (sp.level === 0) { best = Math.max(best, val(sp, 0)); continue; }
      for (let l = sp.level; l <= 9; l++) if ((e.slots?.[l] ?? 0) > 0) best = Math.max(best, val(sp, l));
    }
  }
  for (const f of blockLines(e)) for (const sid of f.freeCast.spells) {
    const sp = hero && e.spells.includes(sid) ? null : spellOf(sid);
    if (sp) best = Math.max(best, val(sp, sp.level === 0 ? 0 : f.freeCast.level ?? sp.level));
  }
  return best;
}
// How far (feet) its attacks reach: the longest reach or range of an action or attack it could make.
function farthest(e) {
  if (!e.actions) return Math.max(0, ...(e.attacks ?? []).map((a) => (a.type === 'melee' ? a.reach ?? FT : a.range?.[1] ?? 0)));
  return Math.max(0, ...profiled(e.actions).filter((x) => x.p.harmful && x.p.time === 'action').map((x) => (x.p.aim === 'multi' ? 0 : x.p.far ?? 0)));
}
// The weights (flat guesses, as the factors of ai-casting.md Decision 4; the same state gives the same answer). Waking an ally is worth `SHAKE_TURNS` of the ally's turns (this round's and the next; a
// fight lasts a few rounds yet), against the monster's own turn: its attack, worth one turn of its own damage if some foe is in its reach now or after the walk, and `KILL_TURNS` of them if
// it would finish the foe (the foe's Hit Points no more than the damage it expects: a hero's are sent, so a monster reads them; a party creature does not read a monster's, and weighs no kill).
// So a lone sleeper with no foe in reach is always woken; an equal ally is woken before a plain attack, and an attack that drops a foe is made instead.
const SHAKE_TURNS = 2, KILL_TURNS = 3;
// The action that shakes one sleeping ally awake, or the move that brings it beside the ally first; null if it does not (the engine's own refusals are asked, on a copy: `apply` of the shake, and of the move before it).
// A companion run by `companionStep` (#1661, DEBT T374 (2)) passes `who`: `m` its master, `aims` the foes its own attack would go for (default: all it knows of). It shakes its master, or an ally on its master's side, when
// none of `aims` is within its reach (the walk included): its own attack keeps its priority. Its master is shaken however little the master's turn is worth (a master whose worth is in healing, say); another ally, as a monster's, only if it is worth something.
function shakeStep(s, e, foes, who = null) {
  const b = s.encounter?.budget;
  if (!b || b.action < 1 || b.attacks || !inFight(s, e.id) || !up(e) || incapacitatedBy(e) || e.melded) return null;
  const master = who ? who.m.id : null;
  const sleepers = Object.values(s.entities).filter((o) => o.id !== e.id && (o.id === master || (o.side === (who ? who.m.side : e.side) && !hostile(o, e))) && up(o) && !o.melded && inFight(s, o.id) && there(o) && shakeParts(s, o.id).length)
    .map((o) => ({ o, w: Math.max(turnWorth(o), spellWorth(o)) })).filter((x) => x.w > 0 || x.o.id === master)
    .sort((x, y) => (y.o.id === master) - (x.o.id === master) || y.w - x.w || apart(s, e, x.o) - apart(s, e, y.o) || idOrder(x.o, y.o));
  if (!sleepers.length) return null;
  const mine = turnWorth(e), far = farthest(e), feet = riderOn(s, e) ? 0 : moveLeft(s, e, b);       // a steed carrying a rider does not walk, so its reach is where it stands
  const near = (who?.aims ?? foes).filter((f) => apart(s, e, f) * FT <= far + feet);
  if (who && near.length) return null;
  const kills = e.side !== 'party' && near.some((f) => f.hp <= mine);
  const attack = near.length ? mine * (kills ? KILL_TURNS : 1) : 0;
  const shake = (o) => ({ type: 'use', actor: e.id, shake: o.id });
  // The shake is asked of a copy (the move first, if it walks): the engine's own answer, and that the sleeper is awake after it (nothing else holds it down).
  const works = (act, o, first) => {
    const c = structuredClone(s);
    if (first && !apply(c, first, LEGEND_DM).ok) return false;
    const r = apply(c, act, LEGEND_DM);
    return r.ok && !incapacitatedBy(c.entities[o.id]);
  };
  // Walking away from a foe beside it gives it an Opportunity Attack: it does not walk then.
  const engaged = foes.some((f) => foeReach(s, f) > 0 && apart(s, e, f) <= foeReach(s, f) && unblocked(s, f, e));
  for (const { o, w } of sleepers) {
    if (o.id !== master && SHAKE_TURNS * w <= attack) continue;
    if (apart(s, e, o) * FT <= FT) { if (works(shake(o), o)) return shake(o); continue; }
    if (engaged || feet < FT || riderOn(s, e)) continue;       // a steed carrying a rider stays where it is (`protect`)
    let best = null;
    for (const [k, v] of moveOptions(s, e)) {
      if (!v.canStop || apartAt(s, e, v.h, o, o.pos) * FT > FT) continue;
      if (who?.leash && apartAt(s, e, v.h, who.leash.m, who.leash.m.pos) * FT > who.leash.feet) continue;       // never past its leash
      if (!best || v.cost < best.cost || (v.cost === best.cost && k < best.k)) best = { k, cost: v.cost, h: v.h };
    }
    const mv = best && { type: 'move', actor: e.id, to: best.h };
    if (mv && works(shake(o), o, mv)) return mv;
  }
  return null;
}

// ---------- Bonus Actions it holds (#1123, DEBT T142): Nimble Escape's, Cunning Action's, and one a spell lends (`bonusActsOf`) ----------
// A Bonus Action of `kind` (dash, disengage, hide) the creature may take now, as the payload to add to the action, or null. Nothing is
// spent that the brain already uses the Bonus Action for: a creature with a harmful action that takes one keeps it (a caster's own bonus spells
// are tried first, by `casterStep`, so what it does not cast is free).
const keepsBonus = (e) => !!e.actions && profiled(e.actions).some((x) => x.p.harmful && x.p.time === 'bonus');
function bonusFor(s, e, kind) {
  const nimble = !!e.features?.nimbleEscape && kind !== 'dash';
  if (s.encounter?.budget.bonus < 1 || (!nimble && !bonusActsOf(s, e).includes(kind)) || keepsBonus(e) || blocked(s, e, 'bonus', kind)) return null;
  return { bonus: true };
}
// Round one: a creature whose stat block has Stealth opens by hiding (as a Bonus Action if it has one for it: Nimble Escape, Cunning Action, a spell).
// Not one already hidden, and not with its action where it has a foe to reach and attack this turn (#2096): the Gargoyles of a staged start, shown as they joined, tried to hide beside a lone hero and did nothing else.
function openHide(k, e, foes) {
  const b = k.encounter.budget;
  if (k.encounter.round !== 1 || e.hiding || e.hidden || e.skillBonus?.stealth === undefined) return null;
  const nimble = !!e.features?.nimbleEscape, lent = nimble ? null : bonusFor(k, e, 'hide');
  // One that holds Hide as a Bonus Action tries it that once: a failed check leaves it unhidden, and it does not try again with the action it needs to attack.
  const holds = nimble || bonusActsOf(k, e).includes('hide');
  if (!(nimble ? b.bonus > 0 : lent || (b.action > 0 && !holds)) || hideProblem(k, e)) return null;
  if (!nimble && !lent && strikesThisTurn(k, e, foes)) return null;
  return { type: 'hide', actor: e.id, ...(lent ?? {}) };
}
// Is there one of `foes` it can reach and attack this turn: from where it stands, or from a place its movement takes it (no Dash, which would cost the action)? Its attacks and saves aimed at one creature; areas are not asked.
// One that can't attack (`bond.noAttack`) has none. `ways`: the places it can reach, when the caller has them (asked only if nothing is in reach from here).
function strikesThisTurn(s, e, foes, ways = () => moveOptions(s, e)) {
  if (e.bond?.noAttack || !foes.length) return false;
  const fars = e.actions ? profiled(e.actions).filter((x) => x.p.harmful && x.p.time === 'action' && x.p.aim === 'creature' && !actionSpent(e, x.def)).map((x) => x.p.far)
    : (e.attacks ?? []).filter((a) => !spareStrike(e, a)).map((a) => (a.type === 'ranged' ? a.range?.[1] : a.reach ?? FT));
  if (!fars.length) return false;
  const far = Math.max(...fars), from = (h) => foes.some((f) => apartAt(s, e, h, f, f.pos) * FT <= far && unblocked(s, { ...e, pos: h }, f));
  return from(e.pos) || [...ways().values()].some((v) => v.canStop && from(v.h));
}
// A step that leaves a foe's reach provokes its Opportunity Attack: with a Bonus Action to Disengage it takes that first (the step follows on the next call).
// Judged from where it stands now, for the foes it knows of, as `guard` does; a step through another foe's reach is not looked for. The brain walks away from a foe
// only in a caster's steps (to Touch a downed friend, to a spell's reach) and in `guard`: a melee creature's approach never starts beside a foe (`approach` moves only to get nearer).
function disengaging(s, e, foes, mv) {
  if (mv?.type !== 'move' || e.cond?.disengaged) return mv;
  const leaves = foes.some((f) => apart(s, e, f) <= 1 && apartAt(s, e, mv.to, f, f.pos) > 1 && opportunityAttack(f, s) && !incapacitatedBy(f) && canSee(s, f, e) !== 'no' && unblocked(s, f, e));
  // Flyby (#1633, DEBT T271 (1)): a way through the air provokes nothing, so the move goes as it is and no Bonus Action is spent. Asked of this way: a creature with the trait that walks (or cannot take off) still disengages.
  if (!leaves || flightTo(s, e, mv.to)) return mv;
  const dis = bonusFor(s, e, 'disengage');
  return dis ? { type: 'disengage', actor: e.id, ...dis } : mv;
}
// Will a move to `to` be a flight for Flyby (#1521; world.js `flownWay`)? The way is the one `moveOptions` lays to that place, read as `walk` reads the move it makes (the same `flownWay`, with the turn's budget).
// A place it cannot reach is no flight. `reach`: the places already laid out, when the caller has them.
// A creature without the trait or a Speed to fly (`flyby` with `far`: the trait alone) is answered at once, before any way is laid out (review of #1633).
function flightTo(s, e, to, reach) {
  if (!flyby(s, e, [], true)) return false;
  reach ??= moveOptions(s, e);
  const k = key(to);
  return reach.has(k) && flownWay(s, e, route(reach, k), s.encounter?.budget);
}
// The Dash that gets it in reach when its movement is spent: a Bonus Action if it has one for it, so the action is still its own.
const dashing = (s, e) => ({ type: 'dash', actor: e.id, ...(bonusFor(s, e, 'dash') ?? {}) });

// One melee attack at the creature Confusion chose, from the action it has left (`confusedFoe:<id>:<foe>` in the fight's flags); otherwise its turn ends. A refusal ends the turn too, as it does for every step of the brain.
function confusedStep(s, e) {
  const id = e.id, b = s.encounter.budget, end = { type: 'endTurn', actor: id }, pre = `confusedFoe:${id}:`;
  const key = Object.keys(s.encounter.flags).find((k) => k.startsWith(pre)), t = key ? s.entities[key.slice(pre.length)] : null;
  if (!t || !up(t) || b.action < 1 || b.attacks) return end;
  const d = apart(s, e, t);
  if (e.actions) {
    const x = profiled(e.actions).find((x) => x.p.harmful && x.p.time === 'action' && x.p.aim === 'creature' && x.p.roll === 'melee' && !actionSpent(e, x.def) && d * FT <= x.p.far && !shelledReach(s, e, t, x.p.far));
    return x ? { type: 'act', actor: id, action: x.def.id, target: t.id } : end;
  }
  const w = steadiest(e, (e.attacks ?? []).filter((a) => a.type === 'melee' && !attackRefusal(s, e, a, fromPool(b, a.id)) && d * FT <= (a.reach ?? FT) && !shelledReach(s, e, t, a.reach)), s);
  return w ? { type: 'attack', actor: id, target: t.id, attack: w.id } : end;
}

// A creature held by someone, with nothing it can hit from where it stands and no one of its own held, takes the Escape action
// (docs/specs/grapple-shove.md, Decision 8; SRD "Grappling": the held creature uses its action for a Strength (Athletics) or Dexterity
// (Acrobatics) check against the escape DC). `canHit`: it has an attack or an area that reaches a foe now, so it fights as it does
// without a hold (its attacks on anyone but the grappler have Disadvantage by the Grappled condition, and it does not weigh that). A
// hold with no escape DC in the game (the DM's) cannot be escaped by the engine, so it is left to the DM and the creature fights on.
// With more than one hold it escapes the one with the lowest DC; `skill` is left out, so the engine takes the better of the two.
// It never releases a creature it holds: nothing here sends `letGo`.
// A hold by a creature that is not there for it (#1474, DEBT T239 (2)), or on one, is not weighed: the brain chooses as at the same table with nobody there, and never sends an escape that names such a creature.
function escaping(s, e, canHit) {
  if (canHit || holdsOf(asked(s), e).length || s.encounter?.budget.action < 1) return null;
  const holds = (e.cond.grappled?.holds ?? []).filter((h) => Number.isInteger(h.escape) && (!s.entities[h.by] || there(s.entities[h.by])));
  // Held by a spell as well (a lasting effect's part with `escape`: Entangle, Web, Ensnaring Strike; docs/specs/rules-expansion.md, "Build notes: escape from a spell's hold"): the same reasoning, with the spell save DC as cast.
  const spells = escapeParts(s, e).filter(({ fx }) => Number.isInteger(fx.escapeDc)).map(({ fx }) => ({ fx, dc: fx.escapeDc }));
  if (!holds.length && !spells.length) return null;
  const easiest = holds.length ? holds.reduce((a, h) => (h.escape < a.escape ? h : a)) : null, spell = spells.length ? spells.reduce((a, h) => (h.dc < a.dc ? h : a)) : null;
  if (spell && (!easiest || spell.dc < easiest.escape)) return { type: 'escape', actor: e.id, effect: spell.fx.id };
  return { type: 'escape', actor: e.id, from: easiest.by };
}

// Ties between foes at one distance break by the lower Hit Points for a monster, as ever. A party creature never reads a foe's
// Hit Points (players are not sent them: ai-casting.md, Decision 2): it breaks them by id.
const byHp = (e, x, y) => (e.side === 'party' ? 0 : x.hp - y.hp);

// Breath (stage E2, #840; engine/rolls.js `breathe`, modifiers.js `breathOf`). A creature that needs air and has two rounds of it or less left comes up: on its turn,
// before anything else, it moves to the nearest place it can reach that is not under the surface (and failing that, as far up as it can get), and it does not choose to end a turn
// under the surface until it is above that again (it has had a breath: surfacing resets the count). A creature the engine cannot judge (the DM's) or one that breathes water
// is never held to it. No dice, and nothing is read that a player is not sent: the brain reads the true state, as a foe always has.
const SURFACE_AT = 12;                                                    // seconds of breath left: two rounds
const wet = (s, h) => { const w = waterAt(s.map, h); return !!w && (h.z ?? 0) < w.z; };
function breathLeft(s, e) {
  const air = breathOf(s, e);
  return air.judged && !air.water ? air.hold - (submerged(s, e) ? e.breath?.held ?? 0 : 0) : Infinity;
}
function surfacing(s, e, k = s) {
  if (!e.pos || !submerged(s, e) || breathLeft(s, e) > SURFACE_AT) return null;
  const reach = [...ways(k, k.entities[e.id] ?? e).values()].filter((v) => v.canStop);
  const dry = reach.filter((v) => !wet(s, v.h)).sort((a, b) => a.cost - b.cost);
  if (dry.length) return { type: 'move', actor: e.id, to: dry[0].h };
  const best = reach.filter((v) => (v.h.z ?? 0) > (e.pos.z ?? 0)).sort((a, b) => (b.h.z ?? 0) - (a.h.z ?? 0) || a.cost - b.cost)[0];
  return best ? { type: 'move', actor: e.id, to: best.h } : null;
}

// The places the brain may choose to stop at: what the engine allows, less the water under its surface for a creature with no Swim Speed, and for one that is about to
// run out of breath (above). Swimming is in the engine (stage E1) and the brain may swim through water at the engine's costs, but it does not end a turn under the water without
// the Speed to swim: a creature that would be drowning there is not a place to send it. A creature already under the water is not held to it.
function moveOptions(s, e, opts) {
  const reach = ways(s, e, opts);
  if (speedOf(s, e, 'swim') > 0 && !(breathLeft(s, e) <= SURFACE_AT)) return reach;
  for (const v of reach.values()) if (v.canStop && wet(s, v.h)) v.canStop = false;
  return reach;
}

// The feet of movement a creature has left this turn, by the best way it has of moving now (#1480, DEBT T221 (2)). The turn's `move` is walking feet, and the engine works every
// other way out from it (world.js `moveOptions`): what a Speed above the walking one gives more, for the turn and each Dash. So a flyer that has flown past its walking Speed
// has `move` below 0 with flight to spare (the flying sword, Speed 5 ft and Fly 50 ft, that has flown 10 feet has -5 and 40 feet of flight), and is not out of movement.
// Flying while it is aloft (as `moveOptions` offers flight), swimming while it is in the water.
function moveLeft(s, e, b) {
  const walk = speedOf(s, e), times = 1 + (b.dashes | 0);
  let best = b.move;
  if (aloft(s, e)) best = Math.max(best, b.move + (speedOf(s, e, 'fly') - walk) * times);
  if (inWater(s, e)) best = Math.max(best, b.move + (speedOf(s, e, 'swim') - walk) * times);
  return best;
}

// Move to the spot that brings it nearest to any foe, if that is nearer than where it stands. For a foe the party knows of, a space where only creatures the party
// does not know of stand is a spot like any other (`moveOptions`, #1456): it may end there, and the DM is told.
function approach(s, e, foes, reach = moveOptions(s, e)) {
  const near = (pos) => Math.min(...foes.map((f) => apartAt(s, e, pos, f, f.pos)));       // between the nearest parts of the two, whatever their size
  let best = null;
  for (const [k, v] of reach) {
    if (!v.canStop) continue;
    const nd = near(v.h);
    if (!best || nd < best.nd || (nd === best.nd && v.cost < best.cost)) best = { k, nd, cost: v.cost, h: v.h };
  }
  return best && best.nd < near(e.pos) ? { type: 'move', actor: e.id, to: best.h } : null;
}

// ---------- a way to an attack (#1898; docs/DESIGN.md, "A monster that cannot attack from where it stands") ----------
// A monster with no attack to make from where it stands (a wall or a shut door between it and the foe beside it) and feet left looks among the places it can reach for one from which it could
// attack (`canFrom(h)`: the test its turn makes from where it stands, so that once there it does attack and does not go on), the cheapest first, in the order the engine lists them. Where there is none (`how`
// 'walk', a melee monster): the same search with feet for a few turns of walking, and if a place to attack from lies within it, it goes as far along the cheapest way to it as the turn allows (or stays, if
// the turn's feet take it no further: never back to the wall, so a long wall is walked round and not paced). Only where there is no way at all does it come nearer as it did (`approach`, by the crow's
// flight; `how` 'near' too). No state is kept: every step asks the same of where the monster stands, and the cost of the cheapest way falls with every step. Only a monster of the DM's side and no
// companion (it has a `bond`) plays so; `moveOptions` keeps a creature of that side off the traps it knows of, as it does everything this reads (the foes it was given, the true walls, the ways offered).
const WALK_TURNS = 4;                                                       // the turns of walking the longer search reads
const lone = (e) => !e.bond && e.side !== 'party';
function closing(s, e, foes, canFrom, how) {
  const reach = moveOptions(s, e), here = key(e.pos);
  const goes = (cells, only) => { for (const [k, v] of cells) if (v.canStop && k !== here && v.cost > 0 && canFrom(v.h, only)) return { k, v }; return null; };
  const byCost = (m) => [...m].sort((x, y) => x[1].cost - y[1].cost);
  const to = goes(byCost(reach));
  if (to) return { type: 'move', actor: e.id, to: to.v.h };
  if (!how) return null;
  if (how === 'walk') {
    const b = s.encounter.budget, feet = Math.max(b.move, speedOf(s, e)) * WALK_TURNS;
    // Where the foe nearest by the crow's flight is behind something (total cover) it goes round (#1898); where a line is clear `approach` takes it nearer, as it did, and that never takes it from a way round.
    // Unless no place it can walk to (within the same feet) is one to attack that nearest foe from (a moat, a chasm, a ledge it cannot climb: #1904): then it turns to a foe it can reach, the cheapest way, and
    // does not come back to the edge the next turn (the same question is asked of every place it stands). One search for it, the one the cover case makes; only the foes it was given count.
    const gaps = foes.map((f) => apartAt(s, e, e.pos, f, f.pos)), closest = Math.min(...gaps);
    if (closest * FT <= feet + 3 * FT) {
      const covered = foes.every((f, i) => gaps[i] > closest || !unblocked(s, e, f));
      const wide = moveOptions({ ...s, encounter: { ...s.encounter, budget: { ...b, move: feet } } }, e), cells = byCost(wide);
      if (covered || !foes.some((f, i) => gaps[i] === closest && goes(cells, f))) {
        const far = goes(cells);
        if (far) {
          const step = route(wide, far.k).filter((x) => reach.get(key(x.h))?.canStop).at(-1);
          return step && key(step.h) !== here ? { type: 'move', actor: e.id, to: step.h } : null;
        }
      }
    }
  }
  return approach(s, e, foes, reach);
}

// A creature that plays from its actions (one made from a pack monster).
// `lim.noAttack`: a companion that can't attack (`bond.noAttack`, companions.md C1) is offered no action with an attack
// roll and no Multiattack (the engine would refuse them). Absent for a monster, so nothing changes for one.
// Each action with its profile, leaving out one the engine cannot profile (a creature target with neither reach nor range): it is
// skipped, never thrown, so the creature plays on with what it can do (#421).
function profiled(actions) {
  const out = [];
  for (const def of actions) { try { out.push({ def, p: actionProfile(def) }); } catch (err) { if (!(err instanceof TypeError)) throw err; } }
  return out;
}
// Storm of Vengeance: a monster's ranged weapon attack that the cloud forbids (terrain.js, `rangedBarred`): the brain picks something else.
const barredDef = (s, e, t, def) => { return !!(makesRangedWeapon(def) && rangedBarred(s, e, t, { name: def.name, type: 'ranged' })); };
function withActions(s, e, foes, lim = {}) {
  const id = e.id, end = { type: 'endTurn', actor: id }, b = s.encounter.budget;
  // A monster that flies with Flyby goes first for a foe with no ally beside it that it can reach this turn (#2096); for any other creature no foe is `prey`.
  const swoops = lone(e) && !lim.noAttack && flyby(s, e, [], true);
  let laid = null;
  const places = () => (laid ??= moveOptions(s, e));          // the places it can reach, laid out once for this step
  const prey = new Set(swoops ? foes.filter((f) => !foes.some((o) => o.id !== f.id && apart(s, f, o) <= 1) && strikesThisTurn(s, e, [f], places)) : []);
  // Prey first, then nearest, then the most hurt, then by id, so the order never depends on anything else.
  const order = [...foes].sort((x, y) => prey.has(y) - prey.has(x) || apart(s, e, x) - apart(s, e, y) || byHp(e, x, y) || (x.id < y.id ? -1 : 1));
  const all = profiled(e.actions).filter((x) => x.p.harmful && !actionSpent(e, x.def) && (x.p.time === 'action' || b.bonus > 0) && !(lim.noAttack && rolled(x.p)));
  const reaches = (x, t) => x.p.aim === 'creature' && apart(s, e, t) * FT <= x.p.far && unblocked(s, e, t) && !barredDef(s, e, t, x.def) && !partRefusal(asked(s), e, x.def, [t]) && !(x.def.target.creature?.reach !== undefined && shelledReach(s, e, t, x.def.target.creature.reach));      // Antilife Shell: no reaching through it
  const act = (x, extra) => ({ type: 'act', actor: id, action: x.def.id, ...extra });
  // The best attack it can make right now among `list`: at the nearest foe it can reach, melee
  // if that reaches, else ranged, else anything aimed at one creature.
  const strike = (list) => {
    for (const t of order) {
      const pick = list.find((x) => x.p.roll === 'melee' && reaches(x, t)) ?? list.find((x) => x.p.roll === 'ranged' && reaches(x, t)) ?? list.find((x) => reaches(x, t));
      if (pick) return act(pick, { target: t.id });
    }
    return null;
  };
  // Where to aim an area so that it catches the most foes and none of its own side (itself included). Who it would catch is read without the creatures that are not there for it (`there`, #1468).
  const aim = (x, st = s, who = e) => {
    let best = null;
    const spots = x.p.area.shape === 'emanation' ? [null] : order.map((t) => t.pos);
    const most = x.def.target.area.choose;
    for (const hex of spots) {
      let caught = areaTargets(st, who, x.def, hex)?.filter(there);
      if (!caught) continue;
      // An area that lets it choose (`choose`): it picks up to that many of the foes caught, the nearest first and then the most hurt (the
      // order it strikes in), and no ally is hurt however many stand in it. Without `choose` every one caught is hit, so it aims where none is an ally.
      if (most) caught = order.filter((t) => caught.includes(t) && up(t) && inFight(s, t.id)).slice(0, most);
      else if (caught.some((t) => !hostile(t, e))) continue;
      const n = caught.filter((t) => up(t) && inFight(s, t.id) && order.some((o) => o.id === t.id)).length;      // only the foes it knows of count: one hiding from it is not one (#1898)
      if (n && (!best || n > best.n)) best = { n, extra: { ...(hex ? { hex: { q: hex.q, r: hex.r, z: hex.z } } : {}), ...(most ? { targets: caught.map((t) => t.id) } : {}) } };
    }
    return best;
  };
  const areas = all.filter((x) => x.p.aim === 'area').map((x) => ({ x, at: aim(x) })).filter((z) => z.at).sort((p, q) => q.at.n - p.at.n);
  // What it attacks with: its weapon attacks, and the parts of its Multiattack.
  const main = (list) => list.filter((x) => x.p.time === 'action');
  const weapons = main(all).filter((x) => x.p.aim === 'creature' && (x.p.roll === 'melee' || x.p.roll === 'ranged'));
  const multi = lim.noAttack ? null : e.actions.find((def) => def.multiattack);
  const parts = multi ? main(all).filter((x) => actionProfile(multi).lists.some((l) => l.some((en) => (Array.isArray(en.action) ? en.action : [en.action]).includes(x.def.id)))) : null;
  // Keeping its distance (#1545, DEBT T295 (1); ai-casting.md, "Build notes: keeping distance"): a monster with a Bonus Action teleport it may cast, every part of whose
  // attacks can be made at range, and no worse so, does not walk in to melee: beside a foe it teleports out of reach first (`keepAway`, below), and once its Bonus Action
  // is spent it does not walk back (`closeIn`). One with no such teleport, or with a part that needs melee, plays as it always did.
  const value = (x) => { const v = worth(x.def.effects, () => HIT, 0); return Number.isFinite(v) ? v : 0; };
  const sides = (alts) => { const best = (roll) => Math.max(-1, ...alts.filter((x) => x.p.aim === 'creature' && x.p.roll === roll).map(value)); return { far: best('ranged'), near: best('melee') }; };
  // Each entry of the Multiattack (its alternatives), or the weapons as one entry: can it be made at range, for no less than at melee? The ranged parts it would use.
  const atRange = () => {
    const entries = multi ? actionProfile(multi).lists.flat().map((en) => main(all).filter((x) => (Array.isArray(en.action) ? en.action : [en.action]).includes(x.def.id))) : [weapons];
    const ok = entries.every((alts) => { const v = sides(alts); return v.far >= 0 && v.far >= v.near; });
    return ok && entries.length ? entries.flat().filter((x) => x.p.aim === 'creature' && x.p.roll === 'ranged') : null;
  };
  const stays = () => !lim.noAttack && b.bonus < 1 && teleportsOf(e, true).length > 0 && !!atRange();
  // Beside a foe (within its reach), with a Bonus Action teleport to cast and an attack that needs no melee: the cast, to the place out of every foe's reach, within the
  // teleport's range and as the engine would allow (`teleportSpot`, over what the party knows of and over the real state), from which a ranged part still reaches a foe it can see; of those the one
  // farthest from the foes' reach, then the first the grid lists. Teleporting provokes no Opportunity Attack (SRD); it does not walk away in its place. Only before it has moved or Dashed (one that walked in to melee because it was out of reach stays there, as it always did). Else null.
  const reachOf = (f) => foeReach(s, f);
  const keepAway = () => {
    if (lim.noAttack || b.bonus < 1 || b.action < 1 || b.attacks || b.dashes > 0 || b.move < speedOf(s, e) || e.form || untrainedGear(e).length || incapacitatedBy(e) || (s.effects ?? []).some((fx) => fx.source === id && fx.noSpells)) return null;
    const reach = new Map(foes.map((f) => [f.id, reachOf(f)]));
    if (!foes.some((f) => reach.get(f.id) > 0 && apart(s, e, f) <= reach.get(f.id) && unblocked(s, f, e) && canSee(s, f, e) !== 'no')) return null;
    const tps = teleportsOf(e, false).filter((x) => !(silentAt(s, e.pos) && x.sp.def.components?.includes('v')));
    if (!tps.length) return null;
    const rp = atRange();
    if (!rp) return null;
    const G = gridOf(s.map), seen = asked(s);
    let best = null;
    for (const { line, sp, tp } of tps) {
      for (const h of G.range(e.pos, Math.ceil(tp.feet / FT))) {
        let to;
        // What the party knows of, and also the real state: a place the engine would refuse (a creature the party does not know of stands there) is never named, so the cast is never refused.
        try { const step = { teleport: tp.feet, see: tp.see }, at = { q: h.q, r: h.r }; to = teleportSpot(seen, e, step, at, sp.name); if (seen !== s) teleportSpot(s, e, step, at, sp.name); } catch (err) { if (refusal(err)) continue; throw err; }
        const gap = Math.min(...foes.map((f) => apartAt(s, e, to, f, f.pos) - reach.get(f.id)));
        if (gap <= 0) continue;
        const from = { ...e, pos: to };
        if (!rp.some((x) => foes.some((t) => apartAt(s, e, to, t, t.pos) * FT <= x.p.far && unblocked(s, from, t) && canSee(s, from, t) !== 'no' && !barredDef(s, from, t, x.def) && !partRefusal(seen, from, x.def, [t])))) continue;
        if (!best || gap > best.gap) best = { gap, action: { type: 'cast', actor: id, spell: sp.id, via: line.id, hex: { q: h.q, r: h.r } } };
      }
    }
    return best?.action ?? null;
  };
  const meleeIn = (list) => list.some((x) => x.p.roll === 'melee');
  // A creature with a melee attack that reaches nobody yet walks in before it shoots.
  // #1898: with nothing at all to attack from where it stands (not by the list, not by an area), it first looks for a place to attack from (`closing`); a monster that has an attack here comes nearer as it did.
  const reachesFrom = (x, t, h, from) => x.p.aim === 'creature' && apartAt(s, e, h, t, t.pos) * FT <= x.p.far && unblocked(s, from, t) && !barredDef(s, from, t, x.def) && !partRefusal(asked(s), from, x.def, [t]) && !(x.def.target.creature?.reach !== undefined && shelledReach(s, from, t, x.def.target.creature.reach));
  // An area from another place counts only the foes it was given (a creature it does not know of, hiding, is not one: where it would stand says nothing of it) and none of its own side.
  const areaFrom = (x, h, from) => {
    const R = (x.p.range ?? 0) + (x.p.area.size ?? 0) + FT, most = x.def.target.area.choose;
    if (!order.some((t) => apartAt(s, e, h, t, t.pos) * FT <= R)) return false;
    const st = { ...s, entities: { ...s.entities, [id]: from } };
    for (const hex of x.p.area.shape === 'emanation' ? [null] : order.map((t) => t.pos)) {
      const caught = areaTargets(st, from, x.def, hex)?.filter(there);
      if (!caught || (!most && caught.some((t) => !hostile(t, e)))) continue;
      if (caught.some((t) => up(t) && inFight(s, t.id) && order.some((o) => o.id === t.id))) return true;
    }
    return false;
  };
  const attackFrom = (list) => (h, only) => { const from = { ...e, pos: h }; return (only ? [only] : order).some((t) => list.some((x) => reachesFrom(x, t, h, from))) || (!only && all.some((x) => x.p.aim === 'area' && x.p.time === 'action' && areaFrom(x, h, from))); };
  const nothingHere = () => !strike(main(all).filter((x) => x.p.aim === 'creature')) && !areas.some((z) => z.x.p.time === 'action');
  // To a place from which one of `list` makes a melee attack on `t` (any foe without it).
  const meleeFrom = (list, t) => (h) => { const from = { ...e, pos: h }; return (t ? [t] : order).some((o) => list.some((x) => x.p.roll === 'melee' && reachesFrom(x, o, h, from))); };
  // The cheapest such place on its prey that it gets to by a flight, so that nothing is provoked on the way in (Flyby). Null: none.
  const swoopTo = (list, t) => {
    const reach = places(), can = meleeFrom(list, t);
    const to = [...reach.values()].filter((v) => v.canStop && v.cost > 0 && can(v.h)).sort((x, y) => x.cost - y.cost).find((v) => flightTo(s, e, v.h, reach));
    return to ? { type: 'move', actor: id, to: to.h } : null;
  };
  const closeIn = (list) => {
    if (!meleeIn(list) || stays()) return null;
    // Flyby: before it attacks, it flies to its prey, though another foe is in reach from here. It does not fly off afterwards (playnotes-667.test.js, note 5).
    if (prey.has(order[0]) && b.action > 0 && !b.attacks && !list.some((x) => x.p.roll === 'melee' && reaches(x, order[0]))) { const mv = swoopTo(list, order[0]); if (mv) return mv; }
    if (moveLeft(s, e, b) < FT || order.some((t) => list.some((x) => x.p.roll === 'melee' && reaches(x, t)))) return null;
    if (!lone(e) || !nothingHere()) return approach(s, e, foes);
    return closing(s, e, foes, (h, only) => meleeFrom(list, only)(h), 'walk');
  };

  // In the middle of a Multiattack: make the next attack, moving first if nothing reaches.
  if (b.attacks) {
    const left = all.filter((x) => fromPool(b, x.def.id));
    const mv = closeIn(left);
    if (mv) return mv;
    const hit = strike(left.filter((x) => x.p.aim === 'creature'));
    if (hit) return hit;
    const area = areas.find((z) => left.includes(z.x));
    if (area) return act(area.x, area.at.extra);
    return end;                                      // whatever is left cannot reach anyone: it is lost
  }
  // A Bonus Action (a gaze, a nimbus) when it would catch two or more; then the turn goes on.
  const quick = areas.find((z) => z.x.p.time === 'bonus' && z.at.n >= 2);
  if (quick) return act(quick.x, quick.at.extra);
  if (b.action < 1) {
    // Haste's extra action: one more plain attack (not a Multiattack, not an action that recharges or has uses), or a Dash when nothing reaches.
    if (lim.noAttack) return end;
    const plain = all.filter((x) => x.p.time === 'action' && x.p.aim === 'creature' && (x.p.roll === 'melee' || x.p.roll === 'ranged') && !x.def.multiattack && !x.def.recharge && !x.def.uses);
    if (!blocked(s, e, 'action', 'attack')) {
      const mv = closeIn(plain);
      if (mv) return mv;
      const hit = strike(plain);
      if (hit) return hit;
    }
    if (!blocked(s, e, 'action', 'dash') && meleeIn(plain) && moveLeft(s, e, b) < FT && !order.some((t) => plain.some((x) => x.p.roll === 'melee' && reaches(x, t)))) return { type: 'dash', actor: id };
    // It Dashed this turn and has feet left (#1482, DEBT T251 (2)): it walks on toward its foes as it walks in before its action, and as `withAttacks` does, by the same test
    // (a melee attack of its own that reaches nobody). Its turn ends when no move brings it nearer. Only in a turn with a Dash: a monster that has attacked, or breathed
    // from where it stood, does not walk afterwards (playnotes-667.test.js, note 5).
    return (b.dashes > 0 && ((parts && closeIn(parts)) || closeIn(weapons))) || end;
  }
  // Held, and nothing to hit from here: it gets out (escaping).
  const freed = escaping(s, e, order.some((t) => main(all).some((x) => x.p.aim === 'creature' && reaches(x, t))) || areas.some((z) => z.x.p.time === 'action'));
  if (freed) return freed;

  // A breath weapon or the like, when it would catch two or more.
  const big = areas.find((z) => z.x.p.time === 'action') ?? null;
  if (big?.at.n >= 2) return act(big.x, big.at.extra);
  // A monster that casts from its stat block (DEBT M6, stage 3): a spell of its Spellcasting when it is worth more than its actions, by the casting AI's
  // rules (ai-casting.md, Decisions 3 to 5 and "Build notes: M6 stage 3"); otherwise it plays on as before. Nothing is asked of a monster with no such line.
  if (blockLines(e).length) { const c = casterStep(s, e, foes, lim); if (c) return c; }
  const away = keepAway();
  if (away) return away;
  if (multi) {
    const mv = closeIn(parts);
    if (mv) return mv;
    if (strike(parts.filter((x) => x.p.aim === 'creature'))) return { type: 'act', actor: id, action: multi.id };
  }
  const mv = closeIn(weapons);
  if (mv) return mv;
  const hit = strike(weapons);
  if (hit) return hit;
  // Nothing else reaches: an area that catches one, or a save aimed at one creature.
  if (big) return act(big.x, big.at.extra);
  const other = strike(main(all).filter((x) => x.p.aim === 'creature'));
  if (other) return other;
  if (meleeIn(weapons) && moveLeft(s, e, b) < FT) return dashing(s, e);
  // #1898: nothing it has reaches a foe from here (a ranged attack behind a wall, say): a place within its feet from which something does.
  if (lone(e) && !lim.noAttack && moveLeft(s, e, b) >= FT && !blocked(s, e, 'action', 'attack')) {
    const mv = closing(s, e, foes, attackFrom(main(all).filter((x) => x.p.aim === 'creature')), null);
    if (mv) return mv;
  }
  return end;
}

// A creature with flat attack records only (a monster from a game saved without its template, a built character).
// A built spellcaster casts first (casterStep, below); what it does not cast, it plays as any creature with attacks does.
// `lim.noAttack`: a companion that can't attack casts only spells with no attack roll and otherwise ends its turn.
function withAttacks(s, e, foes, lim = {}) {
  const id = e.id, end = { type: 'endTurn', actor: id }, b = s.encounter.budget;
  const cast = casterStep(s, e, foes, lim);
  if (cast) return cast;
  if (lim.noAttack) return end;
  const open = (t) => unblocked(s, e, t);                    // no wall or shut door in the way
  const target = foes.reduce((a, f) => (apart(s, e, f) < apart(s, e, a) || (apart(s, e, f) === apart(s, e, a) && (e.side === 'party' ? f.id < a.id : f.hp < a.hp)) ? f : a));
  // Only an attack the engine would allow now (weapons.js: Two-Handed beside a Shield, a Loading weapon already fired this action).
  const allowed = (a) => !attackRefusal(s, e, a, fromPool(b, a.id));
  // The Unarmed Strike every built character has (derive.js) is only a last resort (weapons.js, spareStrike).
  const spare = (a) => spareStrike(e, a);
  // Among its allowed attacks of a kind, not a Heavy weapon it swings with Disadvantage if another will do (weapons.js, steadiest).
  let melee = steadiest(e, e.attacks.filter((a) => a.type === 'melee' && !spare(a) && allowed(a)), s), ranged = steadiest(e, e.attacks.filter((a) => a.type === 'ranged' && allowed(a) && !rangedBarred(s, e, target, a)), s);
  const d = apart(s, e, target);
  // With none, it punches a foe beside it (and does not walk in to punch: that is the Dodge it took before).
  if (!melee && !ranged && d <= 1 && open(target)) melee = e.attacks.find((a) => spare(a) && allowed(a));
  // Haste's extra action (engine/shared.js `extraLeft`): one more attack, or a Dash when it cannot reach. `blocked` says whether the engine would allow it.
  const xAttack = !blocked(s, e, 'action', 'attack'), xDash = !blocked(s, e, 'action', 'dash');
  const can = b.action > 0 || !!b.attacks || xAttack;
  // A party spellcaster that has cast this turn does not walk toward foes afterwards: it keeps the range it cast from (ai-casting.md, amendment 2).
  const flags = s.encounter.flags ?? {}, cast1 = e.side === 'party' && !!e.spells?.length && !!(flags.slot || flags[`magic:${id}`]);
  // Held, with nothing to hit from here: it gets out (escaping).
  if (b.action > 0 && !b.attacks) {
    const freed = escaping(s, e, !!(melee && d <= 1 && open(target)) || !!(ranged && d * FT <= ranged.range[1] && open(target)));
    if (freed) return freed;
  }
  // Attacks it has but may not make now (a Shield and nothing but a Two-Handed weapon): it takes the Dodge action rather than lose the turn.
  if (b.action > 0 && !b.attacks && !melee && !ranged && e.attacks.some((a) => !spare(a)) && !e.cond?.dodging) return { type: 'dodge', actor: id };
  if (can && melee && d <= 1 && open(target) && !shelledReach(s, e, target, melee.reach)) return { type: 'attack', actor: id, target: target.id, attack: melee.id };
  // #1898: what it would do from another place: against the foe nearest from there, as it chooses its target here.
  const attackFrom = (h, only) => {
    const from = { ...e, pos: h }, dh = (f) => apartAt(s, e, h, f, f.pos), t = only ?? foes.reduce((a, f) => (dh(f) < dh(a) || (dh(f) === dh(a) && (e.side === 'party' ? f.id < a.id : f.hp < a.hp)) ? f : a));
    return (!!melee && dh(t) <= 1 && unblocked(s, from, t) && !shelledReach(s, from, t, melee.reach)) || (!!ranged && dh(t) * FT <= ranged.range[1] && unblocked(s, from, t) && !rangedBarred(s, from, t, ranged));
  };
  const free = lone(e) && can && !cast1 && moveLeft(s, e, b) >= FT;
  const hereOk = () => (melee && d <= 1 && open(target) && !shelledReach(s, e, target, melee.reach)) || (ranged && d * FT <= ranged.range[1] && open(target));
  if (melee && d > 1 && moveLeft(s, e, b) >= FT && !cast1) { const mv = free && !hereOk() ? closing(s, e, foes, attackFrom, 'walk') : approach(s, e, foes); if (mv) return mv; }
  if (can && ranged && d * FT <= ranged.range[1] && open(target)) return { type: 'attack', actor: id, target: target.id, attack: ranged.id };
  if (free && (melee || ranged) && !(melee && d > 1) && !hereOk()) { const mv = closing(s, e, foes, attackFrom, melee ? 'walk' : null); if (mv) return mv; }
  if ((b.action > 0 || xDash) && melee && d > 1 && moveLeft(s, e, b) < FT && !cast1) return dashing(s, e);
  return end;
}

// ---------- a built spellcaster's spells (docs/specs/ai-casting.md, stage AC1) ----------
// A built character the AI plays (a creature with `spells` and no `actions`) casts its damage and healing spells before it
// attacks with a weapon. Everything here is the AI's choice, not an SRD rule, so it is a rule of the spec: see the spec's
// Decisions 3 to 7. It reads the state it is given (for a party creature, the copy of `knownTo`) and never writes to it. It
// uses no die, no clock and no number the players are not sent (no monster Armor Class, save bonus or Hit Points): every
// attack roll lands 0.65 of the time, a save fails 0.5 of the time, whoever the target is, so the same state gives the same
// answer and a choice says nothing a player could not have known.
const SHAPE = new WeakMap();
const HIT = 0.65, DISADV = HIT * HIT;                           // an attack roll lands; the same with Disadvantage (ai-casting.md, Decision 4)
const FAIL = 0.5, FAIL_HALF = 0.75;                             // a save that does nothing on a success; one that still halves the damage
// What a buff on allies or a condition on a foe is worth against damage now (ai-casting.md, Decision 8 as amended by #2131, which gives the reason for each number and says which are guesses).
const LASTING = Object.freeze({ rounds: 3, again: FAIL, fragile: 1, lost: 1, dulled: 1 - HIT, opened: 1 - HIT, pay: 2, nearly: 0.5 });
const HELPLESS = new Set(['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious']), DULLED = new Set(['blinded', 'frightened', 'poisoned', 'restrained']);
const SLEEPLESS = /(construct|ooze|undead)$/;      // the creature types a party caster takes not to sleep (Decision 8: it is not sent a monster's immunities); a swarm's type ends with its creatures'
const OPEN = new Set(['blinded', 'paralyzed', 'petrified', 'restrained', 'stunned', 'unconscious']);      // attack rolls against it have Advantage
const refusal = (err) => err?.constructor?.name === 'RuleError';  // what aimArea throws for an area it cannot lay out
const idOrder = (x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
// The average of "NdM+k" (or "k"): NaN for anything else.
function avgOf(dice) {
  if (typeof dice !== 'string') return NaN;
  const m = /^(?:(\d+)d(\d+))?([+-]?\d+)?$/.exec(dice);
  if (!m || (m[1] === undefined && m[3] === undefined)) return NaN;
  return (m[1] ? (+m[1] * (+m[2] + 1)) / 2 : 0) + (m[3] ? +m[3] : 0);
}
// What one creature is worth to a spell's steps: the expected damage, or for healing the expected Hit Points regained
// (before they are capped at what the target is missing). `hit` is the chance of an attack roll landing (it depends on
// the attack's kind), `heal` what the caster's spellcasting modifier adds to a healing roll.
// A step under a save's failure that runs only for a margin (`failedBy` / `failedByLess`, #1605; effects.js `exec`) is worth its share of the failures, not all of them (#1610, DEBT T345 (3)): the AI reads no save bonus,
// so it takes a failed save to miss its DC by a margin spread evenly over 1 to 10 (`MARGIN_SPAN`): `failedBy: 5` is run by 0.6 of the failures, `failedByLess: 5` by 0.4, both together by the width of the band.
// Deterministic like the flat factors above: no save bonus, no roll.
const MARGIN_SPAN = 10;
function share(st) {
  if (st.failedBy === undefined && st.failedByLess === undefined) return 1;
  const from = st.failedBy ?? 1, to = st.failedByLess ?? MARGIN_SPAN + 1;
  return Math.min(1, Math.max(0, (Math.min(to, MARGIN_SPAN + 1) - Math.max(from, 1)) / MARGIN_SPAN));
}
export function worth(steps, hit, heal) {
  let t = 0;
  for (const st of steps ?? []) {
    let v = 0;
    if ('damage' in st) v = avgOf(st.damage) * (st.times ?? 1);
    else if ('heal' in st) v = avgOf(st.heal) + (st.addMod ? heal : 0);
    else if ('attack' in st) { const p = hit(st.attack); v = p * worth(st.onHit, hit, heal) + (1 - p) * worth(st.onMiss, hit, heal); }
    else if ('save' in st) {
      // A save for half damage runs its failure steps at half on a success, but no guarded step runs then (#1605, 2d): the guarded steps are weighed at the failure share (`FAIL`) alone, the rest at `FAIL_HALF` (#1639, DEBT T351).
      const fail = st.onFail ?? [], guarded = (x) => x.failedBy !== undefined || x.failedByLess !== undefined;
      const f = st.half ? FAIL_HALF : FAIL;
      v = f * worth(fail.filter((x) => !guarded(x)), hit, heal) + FAIL * worth(fail.filter(guarded), hit, heal) + (1 - FAIL) * worth(st.onSuccess, hit, heal);
    }
    t += share(st) * v;
  }
  return t;
}
// What a spell is to the casting AI: { kind: 'damage' | 'heal', attack } or null if the AI does not cast it
// (Decision 3). Worked out from the spell's data, so a homebrew spell of the same shape joins.
function castShape(sp) {
  if (SHAPE.has(sp)) return SHAPE.get(sp);
  let out = null;
  const d = sp.def;
  if (d && !d.hit && !sp.types && sp.turn && sp.time !== 'reaction' && (sp.aim === 'creature' || (sp.aim === 'area' && !(sp.area.count > 1))) && !d.choice && !d.zone && !d.terrain && !sp.summon && !sp.teleport && !d.concentration) {
    let plain = true, dmg = false, heal = false, attack = false;
    walk(d.effects, (st) => {
      const kind = stepKind(st);
      if (kind === 'dispel' && st.zones !== undefined) return;       // Sunburst's dispelling of Darkness (#1091) runs on its own and changes nothing the AI scores
      // `remains` (Cone of Cold's frozen statue, on a kill: #1534) says what is left of a creature the spell killed; it changes nothing the AI scores.
      if (!['attack', 'save', 'damage', 'heal', 'modifier', 'condition', 'move', 'objects', 'remains'].includes(kind)) plain = false;
      if (kind === 'save' && st.around !== undefined && (sp.aim !== 'creature' || sp.repeat || targetCount(d, 20, 9) > 1)) plain = false;   // a burst around the target (Ice Knife, #1131) is scored by `damaging`, for a spell aimed at a creature (ai-casting.md, Decision 9)
      if (kind === 'damage') dmg = true;
      if (kind === 'heal') heal = true;
      if (kind === 'attack') attack = true;
    });
    if (plain && dmg !== heal && (dmg ? sp.harmful : !sp.harmful) && Number.isFinite(worth(d.effects, () => HIT, 0))) out = { kind: dmg ? 'damage' : 'heal', attack };
  }
  SHAPE.set(sp, out);
  return out;
}
// What a buff or a control spell does that the casting AI has a number for (Decision 8, #2131), or null: for allies { atk, ac }, the average added to attack rolls and to Armor Class; for a foe that fails its save { parts },
// the turns each part takes from it and the turns attacks against it have Advantage, counted over `LASTING.rounds`, with the save asked. Read from the data, as `castShape` is. `choice`: what the cast names.
const LASTS = new WeakMap();
function lastingShape(sp) {
  if (!LASTS.has(sp)) LASTS.set(sp, readLasting(sp));
  return LASTS.get(sp);
}
function readLasting(sp) {
  const d = sp.def, of = d?.choice?.of;
  if (!d || d.hit || d.again || !sp.turn || !(sp.aim === 'creature' || (sp.aim === 'area' && !(sp.area.count > 1))) || sp.repeat || sp.dead || sp.noArmour || sp.orObject || d.zone || d.terrain || sp.summon || sp.teleport) return null;
  const choice = of === 'command' ? 'halt' : of === 'condition' && d.choice.from?.includes('blinded') ? 'blinded' : null;
  if (d.choice && !choice) return null;
  const top = d.effects.filter((st) => !(of === 'command' && stepKind(st) === 'manual'));       // Command's note to the DM goes with every cast of it
  const plus = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? (v.startsWith('-') ? -avgOf(v.slice(1)) : avgOf(v)) : NaN);
  const whole = (m) => m.scope === undefined && m.when === undefined && m.against === undefined;
  if (!sp.harmful) {
    if (sp.aim !== 'creature' || sp.types || !top.every((st) => stepKind(st) === 'modifier' && st.to === undefined && st.when === undefined && whole(st.modifier))) return null;
    const sum = (on) => top.reduce((n, st) => n + (st.modifier.on === on && st.modifier.op === 'add' ? plus(st.modifier.value) : 0), 0);
    const out = { atk: sum('attack.roll'), ac: sum('ac') };
    return out.atk >= 0 && out.ac >= 0 && out.atk + out.ac > 0 ? { kind: 'buff', choice, ...out } : null;
  }
  if (top.length !== 1 || stepKind(top[0]) !== 'save' || top[0].advantageIf || top[0].around !== undefined || !top[0].onFail?.length) return null;
  const parts = top[0].onFail.filter((st) => st.ifChoice === undefined || st.ifChoice.includes(choice));
  // One that damage ends as a `whole` (Modify Memory) is for talking to somebody, not for a fight.
  if (!parts.every((st) => ['condition', 'modifier', 'command'].includes(stepKind(st)) && !(st.ends?.whole && st.ends.on === 'damaged'))) return null;
  const saved = parts.find((st) => st.ends?.whole && st.ends.on === 'save');      // one repeated save that ends every part (#2295)
  const never = Object.entries(top[0].types ?? {}).filter(([, how]) => how === 'succeed').map(([k]) => k);      // Flesh to Stone: a Construct makes the save
  const long = Array.from({ length: LASTING.rounds }, (_, i) => LASTING.again ** i).reduce((a, c) => a + c, 0);
  // How many of its turns a part holds for: as long as the condition it hangs on (`whileCond`), else by how it ends.
  const turnsOf = (st) => {
    const hung = st.whileCond && parts.find((x) => x.condition === st.whileCond && x !== st);
    if (hung) return turnsOf(hung);
    const x = st.ends;
    if (!x && saved) return turnsOf(saved);
    if (d.duration === 'instant' && !x) return 1;
    if (!x) return LASTING.rounds;
    if (x.on === 'damaged' || x.orDamaged || x.shake) return LASTING.fragile;
    return x.on === 'save' ? long : ['turnEnd', 'turnStart'].includes(x.on) ? 1 : LASTING.rounds;
  };
  // Each part: the turns it takes from its target, the turns attacks against it have Advantage, and the conditions a target must take for it to hold (its own, and the one it hangs on).
  const out = parts.map((st) => {
    const n = turnsOf(st), needs = [st.condition, st.whileCond].filter((c) => c !== undefined);
    if ('command' in st) return { turns: LASTING.lost, open: 0, needs };
    if ('condition' in st) return { turns: n * (HELPLESS.has(st.condition) ? LASTING.lost : DULLED.has(st.condition) ? LASTING.dulled : 0), open: OPEN.has(st.condition) ? n : 0, needs };
    const m = st.modifier, share = m.on !== 'attack.roll' || !whole(m) ? 0 : m.op === 'disadvantage' ? LASTING.dulled : m.op === 'add' ? Math.max(0, -plus(m.value)) / 20 / HIT : 0;
    return { turns: n * share, open: 0, needs };
  }).filter((x) => x.turns > 0);
  return out.length ? { kind: 'control', choice, parts: out, never, save: top[0].save, sleep: top[0].sleep ?? null } : null;
}
// The lines of a pack monster's Spellcasting (and Misty Step and the like) the casting AI may cast through (DEBT M6, stage 3; ai-casting.md, "Build notes: M6 stage 3"):
// the features `makeEntity` makes of its stat block (engine/sheets.js `blockCasts`), at will or with a use left. Only for a creature made from a pack monster, as the engine's
// own `blockVia` (engine/casting.js); a line cast on itself only (`self`) is left to the DM, and a hero's kinds of line (a cost, a list, a casting time, darkness) are not a stat block's.
function blockFeats(e) {
  if (e.kind === 'pc' || typeof e.tpl !== 'string' || !Object.hasOwn(CONTENT.monsters, e.tpl)) return [];
  return (e.feats ?? []).filter((f) => { const c = f.freeCast; return Array.isArray(c?.spells) && !c.cost && !c.list && !c.time && !c.dark && !c.self; });
}
const blockLines = (e) => blockFeats(e).filter((f) => f.freeCast.atWill || (e.uses?.[f.id] ?? 0) > 0);
// The Bonus Action teleports of those lines (Misty Step), each as { line, sp, tp }: with a use left (or at will), or with `spent` any line at all. A teleport that carries others (`bring`) is not one.
function teleportsOf(e, spent) {
  const out = [];
  for (const line of spent ? blockFeats(e) : blockLines(e)) {
    for (const sid of line.freeCast.spells) {
      const sp = Object.hasOwn(SPELLS, sid) ? SPELLS[sid] : null, step = sp?.teleport;
      if (sp && step && !step.bring && sp.time === 'bonus' && sp.def?.effects?.some((x) => 'teleport' in x)) out.push({ line, sp, tp: step });
    }
  }
  return out;
}
// Does the casting AI cast this spell, and as damage or healing? ('damage', 'heal', 'buff', 'control' or null; the tests print the list from the pack.)
export const aiCastable = (sp) => (castShape(sp) ?? lastingShape(sp))?.kind ?? null;

// One action of a built spellcaster's turn, or null if it has none to cast (then `withAttacks` plays on: a weapon, a move, the end
// of its turn). The order is Decision 5: (1) a creature of its side at 0 Hit Points; (2) one badly hurt, in a hard fight; (3) the best
// damage, paying for a slot only where the spec says.
export const casterStep = (s, e, foes, lim = {}) => planning(s, e, () => castStep(s, e, foes, lim));
function castStep(s, e, foes, lim) {
  const enc = s.encounter, b = enc?.budget, id = e.id;
  // Not in a fight, in the middle of an Attack action, or nothing left to cast with.
  if (!enc || !b || b.attacks || (b.action < 1 && b.bonus < 1)) return null;
  // A built caster (spells and no actions, Decision 1), or a pack monster with lines of a Spellcasting trait it may cast through (M6 stage 3).
  const hero = !!e.spells?.length && !e.actions, lines = blockLines(e);
  if ((!hero && !lines.length) || e.form || untrainedGear(e).length || incapacitatedBy(e) || (s.effects ?? []).some((fx) => fx.source === id && fx.noSpells)) return null;
  const flags = enc.flags ?? {};
  const known = [];
  const hushed = silentAt(s, e.pos);        // standing in a Sphere of Silence (Silence): no spell with a Verbal component can be cast, so it is not tried
  const holding = (s.effects ?? []).some((fx) => fx.conc && fx.source === id);
  const take = (sid, i, line) => {
    const sp = Object.hasOwn(SPELLS, sid) ? SPELLS[sid] : null, sh = sp && (castShape(sp) ?? lastingShape(sp));
    if (sh && hushed && sp.def.components?.includes('v')) return;
    if (sh && !materialsFor(s, e, sp, { via: line }).ok) return;       // the table rule for spell materials: a spell a hero has nothing for is not tried
    // A line's spell: cast through it (`via`), at the line's level (`freeCast.level`, else the spell's own); free when the line is at will.
    const by = line ? { via: line.id, at: line.freeCast.level ?? sp.level, atWill: !!line.freeCast.atWill } : {};
    if (sh && sp.def.concentration && holding) return;       // never a second Concentration spell (Decision 6)
    if (sh && !(lim.noAttack && sh.attack)) known.push({ sp, i, kind: sh.kind, ...by });
  };
  if (hero) e.spells.forEach((sid, i) => take(sid, i, null));
  let n = hero ? e.spells.length : 0;
  for (const f of lines) for (const sid of f.freeCast.spells) if (!(hero && e.spells.includes(sid))) take(sid, n++, f);
  if (!known.length) return null;

  // What it reads of its own side: Hit Points are in every party creature's open record.
  const mine = Object.values(s.entities).filter((o) => !o.dead && !o.melded && !hostile(o, e) && inFight(s, o.id) && there(o));
  const upMine = mine.filter(up), downMine = mine.filter((o) => !up(o) && o.id !== id);
  const missing = (o) => o.maxHp - o.hp, badly = (o) => up(o) && o.hp * 4 <= o.maxHp;
  // A hard fight (amendment 1 to Decision 5): the foes able to act outnumber the creatures of its side able to act, or one of its side is
  // at 0 Hit Points or at a quarter or less.
  const able = (o) => !incapacitatedBy(o);
  const hard = foes.filter(able).length > upMine.filter(able).length || downMine.length > 0 || upMine.some(badly);
  const near = (x, y) => apart(s, e, x) - apart(s, e, y) || idOrder(x, y);
  const order = [...foes].sort(near);
  const rank = new Map(order.map((t, i) => [t.id, i]));
  // A ranged spell attack made while an enemy that sees the caster and is not Incapacitated is within 5 feet has Disadvantage (SRD, 2059-2066).
  // For a party creature, what the party can know: the foe's senses are a stat block it is not sent, so it assumes a foe beside it sees
  // (unless it is Blinded, which the party sees). A foe's creature reads the engine's own test.
  const sees = (o) => (e.side === 'party' ? !o.cond?.blinded : canSee(s, o, e) !== 'no');
  // An enemy the party does not know of beside a caster it knows of is not there for the choice (`there`, #1468), as it is not for the roll (engine/rolls.js `closeFoes`, #1464).
  const close = Object.values(s.entities).some((o) => up(o) && !o.melded && hostile(o, e) && !incapacitatedBy(o) && apart(s, o, e) <= 1 && sees(o) && there(o));
  const hit = (kind) => (kind === 'ranged' && close ? DISADV : HIT);

  // Slots. One slot a turn (the engine's rule), the lowest that can cast the spell, and one kept back for a downed ally by a caster that
  // knows a healing spell: `keep` is true for every cast but the first step's.
  const left = (l) => e.slots?.[l] ?? 0;
  const mends = known.filter((x) => x.kind === 'heal' && x.sp.level > 0 && !x.via).map((x) => x.sp.level);
  const keepFrom = mends.length ? Math.min(...mends) : null;
  const pool = () => { let n = 0; for (let l = keepFrom; l <= 9; l++) n += left(l); return n; };
  // A line's uses are its cost, saved as slots are (M6 stage 3): the same rule of twice the best free option spends them (step 3), and a line that
  // also casts a healing spell keeps its last use for step 1. A line at will costs nothing. The level a line's spell is cast at stands in for the slot.
  const mendLines = new Set(known.filter((x) => x.via && x.kind === 'heal' && !x.atWill && x.sp.level > 0).map((x) => x.via));
  const free = (x, slot) => (x.via ? x.sp.level === 0 || x.atWill : slot === 0);
  const slotFor = (x, keep) => {
    const sp = x.sp;
    if (x.via) {
      if (sp.level === 0) return 0;
      if (x.atWill) return x.at;
      const n = e.uses?.[x.via] ?? 0;
      return n < 1 || (keep && mendLines.has(x.via) && n < 2) ? null : x.at;
    }
    if (sp.level === 0) return 0;
    if (flags.slot) return null;
    for (let l = sp.level; l <= 9; l++) if (left(l) > 0) return keep && keepFrom !== null && l >= keepFrom && pool() < 2 ? null : l;
    return null;
  };
  const usable = (x) => (x.sp.time === 'action' ? b.action > 0 && !(flags[`surge:${id}`] && flags[`magic:${id}`]) : b.bonus > 0);
  const cast = (x, slot, fields) => ({ type: 'cast', actor: id, spell: x.sp.id, ...(x.via ? { via: x.via } : slot > x.sp.level ? { slot } : {}), ...fields });
  // Can the spell, cast from `from`, reach this creature: in range, nothing solid between, and seen.
  const reaches = (sp, t, from = e, harmful = true) => !t.dead && inFight(s, t.id) && (t.id === from.id ? !harmful : apart(s, from, t) * FT <= sp.range && unblocked(s, from, t) && canSee(s, from, t) !== 'no');
  const caught = (sp, hex) => { try { return aimArea(s, e, sp.name, sp.area, sp.range, hex).targets.filter(there); } catch (err) { if (refusal(err)) return null; throw err; } };
  const perTarget = (sp, slot) => worth(scaleSteps(sp.def, e.level, sp.level > 0 ? slot : 0).steps, hit, mod(e.abil?.[castAbilOf(e, sp.id)] ?? 10));
  const hex = (t) => ({ q: t.pos.q, r: t.pos.r, z: t.pos.z });
  const targeting = (ids) => (ids.length === 1 ? { target: ids[0] } : { targets: ids });

  // A damage spell as the caster would cast it at `slot`: its best aim and what that is worth, or null if nothing can be aimed at.
  const damaging = (x, slot, from = e) => {
    const sp = x.sp, most = targetCount(sp.def, e.level, Math.max(slot, sp.level)), p = perTarget(sp, slot);
    const pick = (hits, first, fields, several) => ({ x, slot, score: hits * p, hits, several, first, action: cast(x, slot, fields) });
    if (sp.aim === 'creature') {
      const ins = order.filter((t) => reaches(sp, t, from));
      if (!ins.length) return null;
      // Rays, darts and beams all go at the first foe in order (Decision 4).
      if (sp.repeat) return { ...pick(1, rank.get(ins[0].id), targeting(Array(most).fill(ins[0].id)), false), score: most * p };
      // A burst around the target (Ice Knife; Decision 9): each foe it also catches adds the save's worth; a burst that would catch the caster
      // or a creature not hostile to it is not cast at that target. Who is caught is the engine's own test (effects.js), over the state the AI reads.
      const sv = [];
      walk(scaleSteps(sp.def, e.level, sp.level > 0 ? slot : 0).steps, (st) => { if (stepKind(st) === 'save' && st.around !== undefined) sv.push(st); });
      if (sv.length && most === 1) {
        const burst = worth([sv[0]], hit, 0), reach = sv[0].around / FT;
        let top = null;
        for (const t of ins) {
          if (t.id !== from.id && apart(s, t, from) <= reach) continue;   // the caster, where it would cast from (`from` may be a moved copy)
          const near1 = Object.values(s.entities).filter((c) => c.id !== t.id && c.id !== e.id && !c.dead && !c.melded && !c.bond?.thing && c.pos && apart(s, t, c) <= reach && there(c));
          if (near1.some((c) => !hostile(c, e))) continue;
          const extra = near1.filter((c) => rank.has(c.id)).length, score = p + extra * burst;
          if (!top || score > top.score) top = { t, score, hits: 1 + extra };
        }
        return top && { ...pick(top.hits, rank.get(top.t.id), { target: top.t.id }, top.hits > 1), score: top.score };
      }
      if (most === 1) return pick(1, rank.get(ins[0].id), { target: ins[0].id }, false);
      let best = null;
      for (const first of ins) {
        const list = [first, ...ins.filter((t) => t !== first && (!sp.within || apart(s, first, t) * FT <= sp.within))].slice(0, most);
        if (!best || list.length > best.length) best = list;
      }
      return pick(best.length, rank.get(best[0].id), targeting(best.map((t) => t.id)), true);
    }
    // An area: the spot that catches the most foes and none of its own side, a spell with `choose` picking foes only.
    let best = null;
    for (const t0 of sp.area.shape === 'emanation' ? [null] : order) {
      const at = t0 ? hex(t0) : undefined, got = caught(sp, at);
      if (!got) continue;
      if (!sp.area.choose && got.some((t) => !hostile(t, e))) continue;
      const foesIn = (sp.area.choose ? order.filter((t) => got.includes(t)) : got).filter((t) => up(t) && inFight(s, t.id));
      const picked = sp.area.choose ? foesIn.slice(0, most) : foesIn;
      if (picked.length && (!best || picked.length > best.hits)) best = { hits: picked.length, first: t0 ? rank.get(t0.id) : 0, fields: { ...(at ? { hex: at } : {}), ...(sp.area.choose ? { targets: picked.map((t) => t.id) } : {}) } };
    }
    return best && pick(best.hits, best.first, best.fields, true);
  };

  // A healing spell cast at `slot`, one that includes `anchor` (a creature that must be healed) if given: what it is worth, capped
  // at what each creature is missing.
  const healing = (x, slot, anchor = null) => {
    const sp = x.sp, most = targetCount(sp.def, e.level, Math.max(slot, sp.level)), p = perTarget(sp, slot);
    const value = (t) => Math.min(p, missing(t));
    const best = (list) => [...list].sort((a, c) => value(c) - value(a) || idOrder(a, c));
    const done = (list, fields) => ({ x, slot, score: list.reduce((n, t) => n + value(t), 0), first: 0, action: cast(x, slot, fields) });
    if (sp.aim === 'creature') {
      const able = mine.filter((t) => missing(t) > 0 && reaches(sp, t, e, false));
      if (anchor && !able.includes(anchor)) return null;
      const first = anchor ?? best(able)[0];
      if (!first) return null;
      const list = [first, ...best(able.filter((t) => t !== first && (!sp.within || apart(s, first, t) * FT <= sp.within)))].slice(0, most);
      return done(list, targeting(list.map((t) => t.id)));
    }
    let top = null;
    for (const t of [...mine].filter((o) => missing(o) > 0).sort(near)) {
      if (anchor && t !== anchor) continue;
      const got = caught(sp, sp.area.shape === 'emanation' ? undefined : hex(t));
      if (!got || !got.includes(t) || (!sp.area.choose && got.some((o) => hostile(o, e)))) continue;
      const list = best(got.filter((o) => !hostile(o, e) && missing(o) > 0 && inFight(s, o.id)));
      const chosen = sp.area.choose ? [t, ...list.filter((o) => o !== t)].slice(0, most) : list;
      const o = done(chosen, { ...(sp.area.shape === 'emanation' ? {} : { hex: hex(t) }), ...(sp.area.choose ? { targets: chosen.map((c) => c.id) } : {}) });
      if (!top || o.score > top.score) top = o;
    }
    return top;
  };
  // A buff or a condition (Decision 8 as amended, #2131), at its best aim, and what that is worth in Hit Points of damage, or null.
  // What a foe's turn is worth: a monster reads the hero's attacks and spells; a party creature is not sent a monster's, and takes the foes that can act to be together a match for its own side.
  // A mount its rider steers makes no attack of its own (SRD, Controlling a Mount: Dash, Disengage or Dodge), nor does a companion that can't attack.
  const seen = asked(s), noStrike = (o) => !!o.bond?.noAttack || !!steering(seen, o);
  // Each creature is weighed once for the decision, however many spells and sorts ask.
  const once = (fn) => { const had = new Map(); return (o) => { if (!had.has(o.id)) had.set(o.id, fn(o)); return had.get(o.id); }; };
  const turnOf = once((o) => (noStrike(o) ? 0 : turnWorth(o, true)) * (o.actions ? 1 : 1 + (o.features?.extraAttack ?? 0)));
  const ableFoes = foes.filter(able), ableMine = upMine.filter(able);
  let match = null;
  const heroTurn = once((t) => Math.max(turnOf(t), spellWorth(t)));
  const foeTurn = (t) => (e.side === 'party' ? (match ??= ableMine.reduce((n, o) => n + turnOf(o), 0) / Math.max(1, ableFoes.length)) : heroTurn(t));
  // The type it takes a creature for: what players are sent of a foe (its stat block, or its form's; nothing of a homebrew one) for a party creature. Null: it does not know.
  const typeKnown = (t) => (e.side !== 'party' || t.side === 'party' ? creatureType(t) : homebrewBlock(t) ? null : CONTENT.monsters[t.form ? t.form.block : t.tpl]?.type ?? null);
  const under = (sp, t) => (s.effects ?? []).some((fx) => fx.spell === sp.id && fx.parts?.some((p) => !p.ended && p.target === t.id));
  // One foe left that can act, and it is Bloodied: the one thing of its Hit Points players are told (unless the table hides it).
  const nearlyOver = ableFoes.length <= 1 && !(e.side === 'party' && s.settings?.foeHealth === 'hidden') && ableFoes.every((t) => t.hp <= t.maxHp * LASTING.nearly);
  // What the caster's action is worth on an ordinary turn, with a foe in reach: a slot on a buff or a condition is weighed against that too, so that a caster with nobody in reach yet, or with its action already spent, does not throw a slot at a small gain.
  const usual = () => Math.max(lim.noAttack ? 0 : turnOf(e), ...known.filter((x) => x.kind === 'damage' && free(x, x.sp.level === 0 ? 0 : 1)).map((x) => perTarget(x.sp, x.at ?? 0)));
  const lasting = (x, slot) => {
    const sp = x.sp, sh = lastingShape(sp), most = targetCount(sp.def, e.level, Math.max(slot, sp.level));
    const done = (list, value, fields) => { const score = list.reduce((n, t) => n + value(t), 0); return score > 0 ? { x, slot, score, hits: list.length, several: list.length > 1, lasting: true, first: rank.get(list[0].id) ?? 0, action: cast(x, slot, { ...fields, ...(sh.choice ? { choice: sh.choice } : {}) }) } : null; };
    if (sh.kind === 'buff') {
      const crowd = Math.min(1, ableFoes.length / Math.max(1, ableMine.length)), worst = Math.max(0, ...ableFoes.map(foeTurn));
      const value = (t) => LASTING.rounds * (turnOf(t) * sh.atk + worst * crowd * sh.ac) / 20 / HIT;
      const list = ableMine.filter((t) => !under(sp, t) && value(t) > 0 && reaches(sp, t, e, false)).sort((a, c) => value(c) - value(a) || near(a, c)).slice(0, most);
      return list.length ? done(list, value, targeting(list.map((t) => t.id))) : null;
    }
    const allies = ableMine.filter((o) => o.id !== id).reduce((n, o) => n + turnOf(o), 0);
    // Who the save cannot touch, and which conditions a creature cannot be given. A monster reads the true state, by the engine's own tests: an automatic success (the Elf's Trance, and Immunity to Exhaustion, against Sleep) and
    // condition immunity (its own, an aura's, a spell's). A party creature is not sent a monster's immunities: it goes by the type it takes the creature for.
    const reads = e.side !== 'party';
    const safe = (t) => sh.never.includes(typeKnown(t)) || (reads ? ['save', `save.${sh.save}`].some((hook) => modifiers(seen, t, hook, { target: t, ability: sh.save, magic: true, ...(sh.sleep ? { sleep: sh.sleep } : {}) }, '').autoSucceed) : !!sh.sleep && SLEEPLESS.test(typeKnown(t) ?? ''));
    const takes = (t) => (x) => !(x.needs.length && x.needs.every((c) => t.cond?.[c])) && !(reads && x.needs.some((c) => immuneTo(seen, t, c, e, true)));
    const value = once((t) => {
      if (!able(t) || under(sp, t)) return 0;
      const hold = sh.parts.filter(takes(t)), top = (k) => Math.max(0, ...hold.map((x) => x[k]));
      return hold.length ? FAIL * (top('turns') * foeTurn(t) + LASTING.opened * top('open') * allies) : 0;
    });
    const fits = (t) => (!sp.types || sp.types.includes(typeKnown(t))) && value(t) > 0 && !safe(t);
    if (sp.aim === 'creature') {
      const list = order.filter((t) => fits(t) && reaches(sp, t)).sort((a, c) => value(c) - value(a) || near(a, c)).slice(0, most);
      return list.length ? done(list, value, targeting(list.map((t) => t.id))) : null;
    }
    let best = null;
    for (const t0 of sp.area.shape === 'emanation' ? [null] : order) {
      const at = t0 ? hex(t0) : undefined, got = caught(sp, at);
      if (!got || (!sp.area.choose && got.some((t) => !hostile(t, e)))) continue;
      const list = order.filter((t) => got.includes(t) && inFight(s, t.id) && fits(t)).slice(0, sp.area.choose ? most : undefined);
      const o = list.length ? done(list, value, { ...(at ? { hex: at } : {}), ...(sp.area.choose ? { targets: list.map((t) => t.id) } : {}) }) : null;
      if (o && (!best || o.score > best.score)) best = o;
    }
    return best;
  };
  // The cheapest way: the lowest slot, then the spell's place in `spells`.
  const cheaper = (a, c) => a.slot - c.slot || a.x.i - c.x.i;
  const heal = (time, keep, anchor) => {
    const out = [];
    for (const x of known) {
      if (x.kind !== 'heal' || x.sp.time !== time || !usable(x)) continue;
      const slot = slotFor(x, keep), o = slot === null ? null : healing(x, slot, anchor);
      if (o) out.push(o);
    }
    return out.sort(cheaper)[0] ?? null;
  };

  // 1. A creature of its side at 0 Hit Points, dying first, then Stable, the nearest first: a Bonus Action spell that reaches it, else an
  // action spell that reaches it, else a step to within Touch for an action spell that needs it. This may spend the slot kept back.
  const downed = downMine.sort((x, y) => (dying(x) ? 0 : 1) - (dying(y) ? 0 : 1) || near(x, y));
  for (const t of downed) { const o = heal('bonus', false, t) ?? heal('action', false, t); if (o) return o.action; }
  if (b.action > 0 && moveLeft(s, e, b) >= FT && downed.length) {
    for (const t of downed) {
      const touch = known.filter((x) => x.kind === 'heal' && x.sp.time === 'action' && x.sp.aim === 'creature' && usable(x) && x.sp.range <= FT && slotFor(x, false) !== null).sort((a, c) => a.sp.level - c.sp.level || a.i - c.i)[0];
      if (!touch) break;
      let go = null;
      for (const [, v] of moveOptions(s, e)) {
        if (!v.canStop || (v.h.q === e.pos.q && v.h.r === e.pos.r && (v.h.z ?? 0) === (e.pos.z ?? 0))) continue;
        const there = { ...e, pos: v.h };
        if (apartAt(s, e, v.h, t, t.pos) * FT <= touch.sp.range && unblocked(s, there, t) && canSee(s, there, t) !== 'no' && (!go || v.cost < go.cost)) go = { cost: v.cost, h: v.h };
      }
      if (go) return disengaging(s, e, foes, { type: 'move', actor: id, to: go.h });
    }
  }

  // The best damage for the action, as step 3 would choose it: { pick (a cast or a move, or null for the weapon or nothing), score, unreached }.
  // `unreached`: a cantrip it could cast but with no foe in its reach from where it stands.
  let chosen = null, stops = null;
  const plan = () => {
    if (chosen) return chosen;
    const frees = [], paid = [], unreached = [];
    for (const x of known) {
      if (x.kind === 'heal' || !usable(x)) continue;
      const slot = slotFor(x, true);
      if (slot === null) continue;
      if (x.kind !== 'damage') { const o = free(x, slot) || !nearlyOver ? lasting(x, slot) : null; if (o) (free(x, slot) ? frees : paid).push(o); continue; }
      const o = damaging(x, slot);
      if (!o) { if (free(x, slot) && x.sp.aim === 'creature') unreached.push({ x, slot }); continue; }
      (free(x, slot) ? frees : paid).push(o);
    }
    // Nothing it could choose whatever its weapon is worth (a lasting spell under its bar already): the weapon is not weighed, which on a crowded map means laying out every way it could step.
    const bar = paid.some((o) => o.lasting) ? LASTING.pay * usual() : 0;
    if (!frees.length && !unreached.length && paid.every((o) => o.lasting && o.score < bar) && !known.some((x) => x.kind === 'heal')) return (chosen = { pick: null, score: 0, unreached });
    const weapon = weaponScore();
    // A cantrip out of reach of every foe is cast from the nearest place it reaches from, not by walking up to them (amendment 2): the
    // place in reach this turn that keeps the most distance from the foes, then the cheapest. No such place, and it does not walk in.
    if (unreached.length && moveLeft(s, e, b) >= FT) {
      stops ??= [...moveOptions(s, e)].filter(([, v]) => v.canStop && !(v.h.q === e.pos.q && v.h.r === e.pos.r && (v.h.z ?? 0) === (e.pos.z ?? 0)));
      for (const { x, slot } of unreached) {
        let go = null;
        for (const [, v] of stops) {
          const o = damaging(x, slot, { ...e, pos: v.h });
          if (!o) continue;
          const far = Math.min(...order.map((f) => apartAt(s, e, v.h, f, f.pos)));
          if (!go || far > go.far || (far === go.far && v.cost < go.cost)) go = { o, far, cost: v.cost, h: v.h };
        }
        if (go) frees.push({ ...go.o, action: disengaging(s, e, foes, { type: 'move', actor: id, to: go.h }) });
      }
    }
    const bestFree = Math.max(weapon, ...frees.map((o) => o.score));
    const order3 = (a, c) => c.score - a.score || a.slot - c.slot || (a.x.sp.time === 'bonus' ? 0 : 1) - (c.x.sp.time === 'bonus' ? 0 : 1) || a.x.i - c.x.i || a.first - c.first;
    // A slot is spent only on what is worth twice the best free option, and in a fight that is not hard only on an area or several targets
    // that catch two foes or more (Decision 5 as amended), or on a buff or a condition while the fight is not nearly over (Decision 8 as amended): of those, the lowest slot level whose score is within a quarter of the best.
    const worthy = paid.filter((o) => o.score >= LASTING.pay * (o.lasting ? Math.max(bestFree, usual()) : bestFree) && (o.lasting || hard || (o.several && o.hits >= 2))).sort(order3);
    const top = worthy.length ? worthy.filter((o) => o.score >= 0.75 * worthy[0].score).sort((a, c) => a.slot - c.slot || order3(a, c))[0] : [...frees].sort(order3)[0];
    chosen = top && top.score > weapon ? { pick: top, score: top.score, unreached } : { pick: null, score: weapon, unreached };
    return chosen;
  };
  // What the best weapon attack `withAttacks` would make now is worth: 0.65 of its average damage, for each attack the Attack action
  // gives (the same with Disadvantage for a ranged one with an enemy within 5 feet). A melee one counts if a foe is beside it or a
  // step would put it there. Spare Unarmed Strike is only a last resort, so it counts for nothing.
  function weaponScore() {
    if (b.action < 1 || lim.noAttack) return 0;
    if (e.actions) return actionsScore();
    const allowed = (a) => !attackRefusal(s, e, a, fromPool(b, a.id)), atks = e.attacks ?? [], times = 1 + (e.features?.extraAttack ?? 0);
    const melee = steadiest(e, atks.filter((a) => a.type === 'melee' && !spareStrike(e, a) && allowed(a)), s);
    const ranged = steadiest(e, atks.filter((a) => a.type === 'ranged' && allowed(a)), s);
    let w = 0;
    const value = (a, p) => { const v = p * avgOf(a.damage) * times; return Number.isFinite(v) ? v : 0; };
    if (melee && (order.some((t) => apart(s, e, t) <= 1 && unblocked(s, e, t) && !shelledReach(s, e, t, melee.reach)) || closeIn())) w = value(melee, HIT);
    if (ranged && order.some((t) => apart(s, e, t) * FT <= (ranged.range?.[1] ?? 0) && unblocked(s, e, t) && !rangedBarred(s, e, t, ranged))) w = Math.max(w, value(ranged, hit('ranged')));
    return w;
  }
  // What a monster's actions are worth to compare a spell with (M6 stage 3), as `withActions` would use them after the areas that catch two or more
  // (those it takes before it is asked to cast): its Multiattack, else its best single attack, each part at what it is worth to one creature
  // (`worth`, the flat factors of Decision 4: no Armor Class or save bonus is read). A part counts where it reaches a foe now, or, for a melee one,
  // where a step would put it beside one. An area on one creature is what it does only when nothing else reaches, so it is not counted.
  function actionsScore() {
    const all = profiled(e.actions).filter((x) => x.p.harmful && x.p.time === 'action' && !actionSpent(e, x.def) && x.p.aim === 'creature');
    const reaching = (x) => order.some((t) => apart(s, e, t) * FT <= x.p.far && unblocked(s, e, t) && !barredDef(s, e, t, x.def)) || (x.p.roll === 'melee' && closeIn());
    const value = new Map(all.filter(reaching).map((x) => { const v = worth(x.def.effects, (k) => (k === 'ranged' ? hit('ranged') : HIT), 0); return [x.def.id, Number.isFinite(v) ? v : 0]; }));
    let w = Math.max(0, ...value.values());
    const multi = e.actions.find((def) => def.multiattack);
    if (multi) for (const l of actionProfile(multi).lists) w = Math.max(w, l.reduce((n, en) => n + (en.times ?? 1) * Math.max(0, ...(Array.isArray(en.action) ? en.action : [en.action]).map((a) => value.get(a) ?? 0)), 0));
    return w;
  }
  // Asked for each melee part it has, and its ways are the dear thing to lay out on a crowded map: answered once for the decision.
  let stepsIn = null;
  const closeIn = () => (stepsIn ??= moveLeft(s, e, b) >= FT && [...moveOptions(s, e).values()].some((v) => v.canStop && order.some((t) => apartAt(s, e, v.h, t, t.pos) <= 1)));

  // 2. A creature of its side badly hurt, in a hard fight: a Bonus Action spell, else an action spell if it heals more than the best damage is worth.
  if (hard) {
    const sick = upMine.filter(badly).sort((x, y) => x.hp * y.maxHp - y.hp * x.maxHp || near(x, y));
    for (const t of sick) { const o = heal('bonus', true, t); if (o) return o.action; }
    for (const t of sick) { const o = heal('action', true, t); if (o && o.score > plan().score) return o.action; }
  }

  // 3. The action.
  const p = plan();
  if (p.pick) return p.pick.action;
  if (p.score > 0) return null;                                     // the weapon is the best: withAttacks makes it
  // A cantrip it could cast with no foe in its reach, and no place in reach this turn to cast it from: it ends its turn rather than walk into melee.
  // A monster plays on from its actions instead (`withActions`), as it would with no spells.
  if (p.unreached.length && b.action > 0 && !e.actions) return { type: 'endTurn', actor: id };
  return null;
}

// ---------- the companion brain (docs/specs/companions.md, Decision 9; stage C7) ----------
// What a companion does when nobody steers it. It reads the state and returns an ordinary action, sent by whoever calls
// it (the DM's auto-play) through apply() like any other: it never changes the state. It is deterministic: the same
// state gives the same answer (no dice; ties broken by distance, cost, then the order moveOptions lists places in).
//
// SRD 5.2.1 (reference/srd52/srd52-flow.txt):
//   Animate Dead (24057-24062), Create Undead (25686-25690): "If you issue no commands, the creature takes the Dodge
//     action and moves only to avoid harm. Once given an order, the creature continues to follow it until its task is
//     complete." Animate Objects (24101-24103): "If you issue no commands, the creature takes the Dodge action and moves
//     only to avoid harm."
//   Summon Dragon (31262-31266), Giant Insect (27436-27440): "It obeys your verbal commands (no action required by you).
//     If you don't issue any, it takes the Dodge action and uses its movement to avoid danger."
//   Find Familiar (26789-26790): "Your familiar acts independently of you, but it obeys your commands."
//   Find Steed (26844-26846): "If you have the Incapacitated condition, the steed takes its turn immediately after yours
//     and acts independently, focusing on protecting you."
//   Mounted Combat (2122-2124): "an independent mount ... retains its place in the Initiative order and moves and acts
//     as it likes."
//   Incapacitated (33653-33656): "You can't take any action, Bonus Action, or Reaction. ... Speechless. You can't speak."
//
// Who plays a companion's turn, `brainMode(s, e, opts)`:
//   'player'  its player does (the master's player, there and able to command it): the brain waits (null);
//   'dm'      the DM does, by hand: a standing order (the brain does not guess what "guard the door" means), or a turn
//             the DM's own master commanded, or a commanded turn whose player is not there to play it;
//   'guard'   it takes the Dodge action and moves only to avoid harm: a creature under `orders: 'command'` with no
//             command and no standing order (the lock), or a summon or animated object whose master can't speak;
//   'protect' Find Steed whose master is Incapacitated (or down) and who is not steering it;
//   'free'    played as the monster AI plays a creature, against its foes only, never with an attack for `noAttack`
//             (with nothing else to do, such a one guards): `bond.auto`, a companion nobody plays (the master is the
//             DM's, or its player left), one whose master's player is offline (`opts.offline(userId)`, the client's
//             lobby) or has stepped away (E20), and a familiar or pet whose master is Incapacitated.
// A foe's companion never takes its master into account where the party does not know of the master: it plays as an
// unbonded creature would (no 'protect', no 'guard' for a master who can't speak, no leash), so that what the party
// sees it do says nothing of a hidden master.
const QUIET = new Set(['summon', 'object']);                           // "If you don't issue any [commands], it takes the Dodge action"
const masterOf = (s, e) => (typeof e.bond?.to === 'string' && Object.hasOwn(s.entities, e.bond.to) ? s.entities[e.bond.to] : null);
const riderOn = (s, e) => { const r = typeof e.rider === 'string' && Object.hasOwn(s.entities, e.rider) ? s.entities[e.rider] : null; return r?.riding?.on === e.id ? r : null; };
// Is nobody there to play this creature's player's part: its player offline (`opts.offline`, the client's lobby) or
// stepped away (E20, as the table rule says of `x`)?
const absent = (s, who, x, opts) => !!who && ((typeof opts.offline === 'function' && opts.offline(who) === true) || (!!x && !!awayHow(s, x)));
export function brainMode(s, e, opts = {}) {
  const b = e?.bond;
  if (!b) return null;
  const m = masterOf(s, e), who = ownerOf(s, e);
  const knowsMaster = !!m && (e.side === 'party' || !unknown(s, m));
  const cant = knowsMaster && (!up(m) || !!incapacitatedBy(m));                     // it can give no commands: down, dead, or Incapacitated (Speechless)
  const gone = absent(s, who, m, opts);
  let mode;
  if (b.orders === 'command') {
    if (commandedNow(s, e)) mode = who && !gone ? 'player' : 'dm';
    else if (typeof b.standing === 'string' && b.standing) mode = 'dm';
    else mode = 'guard';
  } else if (b.source === 'find-steed' && cant && !steering(s, e)) mode = 'protect';
  else if (b.auto !== true && who && !gone && !cant) mode = 'player';
  // SRD Summon Dragon, Giant Insect ("If you don't issue any, it takes the Dodge action and uses its movement to avoid
  // danger") and Animate Objects ("If you issue no commands, the creature takes the Dodge action and moves only to avoid
  // harm"): with nobody to give a command (its master can't speak, or its player is not there) it Dodges. Played by the
  // DM (no player) or let go to the brain (`auto`), the commands are the DM's or the brain's: it fights.
  else mode = (cant || gone) && QUIET.has(b.kind) ? 'guard' : 'free';
  if (mode === 'player' || mode === 'dm') return mode;
  // A controlled mount its rider can steer (on its own turn: the rider recovered after the mount's place) moves and acts
  // only as its rider directs (SRD Mounted Combat: "It moves on your turn as you direct it, and it has only three action
  // options"): the brain leaves it where it stands and takes the Dodge action (review of #368, M1).
  if (steering(s, e)) return 'hold';
  // A creature carrying a rider who is away, offline or helpless (down or Incapacitated) does not carry it into danger:
  // it takes the Dodge action and stays where it is, as the table rule for a stepped-away creature has it (E20 `dodge`:
  // "it takes the Dodge action on its turn and stays where it is"), for the one it carries (review of #368, M3). Find
  // Steed's 'protect' already stays under a rider.
  const r = riderOn(s, e);
  if (r && mode !== 'protect' && (!up(r) || !!incapacitatedBy(r) || !!awayHow(s, r) || absent(s, ownerOf(s, r), null, opts))) return 'hold';
  return mode;
}
// Does the DM's auto-play play this creature's turn? Every monster with no bond, as before; a companion when the brain
// plays it (not when it waits for its player or for the DM's hand); a character (`kind: 'pc'`) only while it is set aside
// under `standIn` (ai-casting.md, Decision 1; DEBT T20 (1)): one not set aside is its player's or the DM's by hand, one set
// aside under another `how` is passed over by the engine, and a player who is merely offline is not a reason (E20: a lost
// link "must never act by itself"). The client asks this and nothing else (app.js, idled()).
export function autoPlays(s, id, opts) {
  const e = s?.entities?.[id];
  if (!e) return false;
  if (e.kind === 'pc') return awayHow(s, e) === 'standIn';
  if (!e.bond) return true;
  const m = brainMode(s, e, opts);
  return m === 'guard' || m === 'protect' || m === 'free' || m === 'hold';
}
// What it knows: a party companion acts only on what the party knows (hidden-information.md): creatures the players are
// not told of are not in the state it reads, so it neither steps away from one nor is kept off its space (a move onto
// it is stopped and reveals it, by the engine's own rule). A foe's companion knows what the monster AI knows.
function knownTo(s, e) {
  if (e.side !== 'party') return s;
  // What it holds is known to it, whoever else knows of that (its drag is worked out from what is true).
  const mine = new Set(holdsOf(s, e).map((x) => x.t.id));
  return { ...s, entities: Object.fromEntries(Object.entries(s.entities).filter(([, o]) => !unknown(s, o) || mine.has(o.id))) };
}
export function companionStep(s, id, opts = {}) {
  const e = s.entities[id];
  if (!e || !e.bond || current(s) !== id || s.pending) return null;
  const mode = brainMode(s, e, opts);
  if (mode !== 'guard' && mode !== 'protect' && mode !== 'free' && mode !== 'hold') return null;
  // Dropped in its own turn (an Opportunity Attack as it stepped away): its turn is over (review of #368, L3).
  if (!up(e) || e.melded) return { type: 'endTurn', actor: id };
  if (mode === 'hold') return s.encounter.budget.action > 0 && !e.cond?.dodging && !incapacitatedBy(e) ? { type: 'dodge', actor: id } : { type: 'endTurn', actor: id };
  return planning(s, e, () => companionPlan(s, e, mode));
}
function companionPlan(s, e, mode) {
  const id = e.id, k = knownTo(s, e), m = masterOf(s, e);
  const foes = Object.values(k.entities).filter((o) => up(o) && !o.melded && hostile(o, e) && targetable(k, o) && aware(k, e, o) && there(o));      // a creature merged with stone is never picked; nor one that is not there for it (#1468)
  const leash = typeof e.bond.leash === 'number' && m && (e.side === 'party' || !unknown(s, m)) ? { m, feet: e.bond.leash } : null;
  // A creature it holds goes where it goes (docs/specs/grapple-shove.md, Decision 6): stepping away from it is no escape, so it is
  // not a foe to step away from. Read from the true state: it knows what it holds. It still walks, paying the cost, for any other.
  const held = new Set(holdsOf(s, e).map((x) => x.t.id)), others = foes.filter((f) => !held.has(f.id));
  if (mode === 'guard') return guard(k, e, others, leash, true);              // a creature with no command takes only the Dodge action and moves (engine/shared.js, `UNLOCKED`): no Disengage
  // A shake of its sleeping master, or of an ally on its master's side, when no foe its attack would go for is in its reach (#1661, DEBT T374 (2)); a creature with no command takes only the Dodge action (`guard`) and is refused the rest.
  // A foe's companion plays as an unbonded one where the party does not know of its master (as its leash, above): the same for a master that is hidden and one that is gone.
  const km = m && (e.side === 'party' || !unknown(s, m)) && Object.hasOwn(k.entities, m.id) ? k.entities[m.id] : null;
  if (mode === 'protect') {
    const wake = km && shakeStep(k, e, foes, { m: km, aims: foes.filter((f) => apart(k, km, f) <= 1), leash });
    return wake || protect(k, e, m, foes);
  }
  // 'free': as a monster plays, but never an attack for one that can't attack.
  const end = { type: 'endTurn', actor: id }, b = k.encounter.budget, noAttack = e.bond.noAttack === true;
  const hid = openHide(k, e, foes);
  if (hid) return hid;
  const wake = km && shakeStep(k, e, foes, { m: km, aims: noAttack ? [] : foes, leash });
  if (wake) return wake;
  if (!foes.length) return end;
  const a = e.actions ? withActions(k, e, foes, { noAttack }) : withAttacks(k, e, foes, { noAttack });
  return noAttack && a.type === 'endTurn' ? guard(k, e, others, leash) : a;
}
const rolled = (p) => p.roll === 'melee' || p.roll === 'ranged' || p.aim === 'multi';

// The Dodge action, then away from any foe within 5 feet, then the end of its turn. "Moves only to avoid harm" (Animate
// Dead, 24057-24059; Animate Objects, 24101-24103; Create Undead, 25688-25690) and "uses its movement to avoid danger"
// (Summon Dragon, 31264-31266; Giant Insect, 27438-27440): it moves only while a foe it knows of stands within 5 feet of
// it, and only where the move itself is no harm. Leaving a foe's reach is: "If you move heedlessly past your foes, you put
// yourself in danger by provoking an Opportunity Attack" (Opportunity Attacks, 2085). So it steps away only where no foe
// it would leave, or pass, could make one: a foe with no melee attack to make it with, one Incapacitated, or one that
// can't see it (2094: "a creature that you can see"). Whether a foe's Reaction is spent is not read: the party is not
// told that of a creature not its own (table-ui.md, Decision 3, the tracker), so a party companion may not act on it
// (re-review of #368, N4). Where a step is no harm it goes to the cheapest place out of 5 feet of every foe it knows of
// (then the farthest from them, then the order moveOptions lists places in); where none is, it stays and Dodges. It
// never goes past its leash (it would vanish).
function guard(s, e, foes, leash, locked = false) {
  const id = e.id, b = s.encounter.budget, end = { type: 'endTurn', actor: id };
  if (b.action > 0 && !e.cond?.dodging && !incapacitatedBy(e)) return { type: 'dodge', actor: id };
  if (!foes.some((f) => apart(s, e, f) <= 1)) return end;
  // Disengaged already: no foe's reach is a danger to leave. Otherwise a foe that could strike as it goes is one to keep clear of, as above; but not for a way that is a flight by a creature with Flyby (#1633, DEBT T271 (1)):
  // that way provokes nothing, and `flightTo` asks it of the way itself (a creature with the trait that walks, or cannot take off, is as careful as any).
  const threats = e.cond?.disengaged ? [] : foes.filter((f) => opportunityAttack(f, s) && !incapacitatedBy(f) && canSee(s, f, e) !== 'no');
  const near = (pos) => Math.min(...foes.map((f) => apartAt(s, e, pos, f, f.pos)));
  const reach = moveOptions(s, e);
  const search = (list, winged = false) => {
    const safe = (pos) => !list.some((f) => apartAt(s, e, pos, f, f.pos) <= 1);
    const start = safe(e.pos);                                        // not safe: any step away from it on foot would provoke
    const wayIsSafe = (v) => { for (let x = v; x; x = x.prev !== undefined && x.prev !== null ? reach.get(x.prev) : null) if (!safe(x.h)) return false; return true; };
    let best = null;
    for (const [, v] of reach) {
      if (!v.canStop || (leash && apartAt(s, e, v.h, leash.m, leash.m.pos) * FT > leash.feet)) continue;
      const d = near(v.h);
      if (d > 1 && (!best || v.cost < best.cost || (v.cost === best.cost && d > best.d)) && ((start && wayIsSafe(v)) || (winged && flightTo(s, e, v.h, reach)))) best = { d, cost: v.cost, h: v.h };
    }
    return best;
  };
  const best = search(threats, threats.length > 0);
  if (best) return { type: 'move', actor: id, to: best.h };
  // Nowhere it could go unhurt: a Disengage it holds (a Bonus Action a spell lends, Nimble Escape's, or Haste's extra action; #1123) opens the way, and the step follows.
  // Not for `locked`: a creature with no command to follow takes only the Dodge action and moves, and the engine refuses it anything else.
  if (!locked && threats.length && search([])) {
    const dis = bonusFor(s, e, 'disengage');
    if (dis) return { type: 'disengage', actor: id, ...dis };
    if (b.action < 1 && !blocked(s, e, 'action', 'disengage')) return { type: 'disengage', actor: id };
  }
  return end;
}

// Find Steed with its master Incapacitated: to its master's side if it is not there, placed to reach a foe beside her if
// it can; then an attack on a foe within 5 feet of its master (the nearest to it, then the most hurt, then by id); with
// none, the Dodge action. A steed carrying anyone (its master, or another rider) does not move: it would only carry
// them about.
function protect(s, e, m, foes) {
  const id = e.id, b = s.encounter.budget, end = { type: 'endTurn', actor: id };
  const close = foes.filter((f) => apart(s, m, f) <= 1).sort((x, y) => apart(s, e, x) - apart(s, e, y) || byHp(e, x, y) || (x.id < y.id ? -1 : 1));
  // With its action spent, Haste's extra action (#1123, DEBT T131) is one more plain attack: not a Multiattack, not one that recharges or has uses.
  const extra = b.action < 1 && !b.attacks && !blocked(s, e, 'action', 'attack');
  const moves = profiled(e.actions ?? []).filter((x) => x.p.harmful && x.p.time === 'action' && x.p.aim === 'creature' && !actionSpent(e, x.def) && (!extra || (!x.def.multiattack && !x.def.recharge && !x.def.uses)));
  const reach = Math.max(FT, ...moves.filter((x) => x.p.roll === 'melee').map((x) => x.p.far));
  if (b.action > 0 || extra) {
    for (const t of close) {
      const x = moves.find((x) => x.p.roll === 'melee' && apart(s, e, t) * FT <= x.p.far && unblocked(s, e, t) && !shelledReach(s, e, t, x.p.far)) ?? moves.find((x) => x.p.roll !== 'melee' && apart(s, e, t) * FT <= x.p.far && unblocked(s, e, t) && !barredDef(s, e, t, x.def));
      if (x) return { type: 'act', actor: id, action: x.def.id, target: t.id };
      const w = !e.actions && steadiest(e, (e.attacks ?? []).filter((a) => !attackRefusal(s, e, a, fromPool(b, a.id)) && (a.type === 'melee' ? apart(s, e, t) <= 1 && !shelledReach(s, e, t, a.reach) : apart(s, e, t) * FT <= (a.range?.[1] ?? 0) && !rangedBarred(s, e, t, a)) && unblocked(s, e, t)), s);
      if (w) return { type: 'attack', actor: id, target: t.id, attack: w.id };
    }
  }
  if (!riderOn(s, e) && moveLeft(s, e, b) >= FT) {
    const score = (pos) => [apartAt(s, e, pos, m, m.pos) <= 1 ? 0 : 1, close.some((f) => apartAt(s, e, pos, f, f.pos) * FT <= reach) ? 0 : 1, apartAt(s, e, pos, m, m.pos)];
    const less = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    const here = score(e.pos);
    let best = null;
    for (const [, v] of moveOptions(s, e)) {
      if (!v.canStop) continue;
      const sc = score(v.h);
      if (less(sc, here) < 0 && (!best || less(sc, best.sc) < 0 || (less(sc, best.sc) === 0 && v.cost < best.cost))) best = { sc, cost: v.cost, h: v.h };
    }
    if (best) return { type: 'move', actor: id, to: best.h };
  }
  if (b.action > 0 && !e.cond?.dodging) return { type: 'dodge', actor: id };
  return end;
}

// ---------- legendary actions (docs/specs/legendary.md, Decision 8; stage L3a) ----------
// The option a legendary creature would take now in the window that is open, or null (skip). Pure: it reads the state, rolls nothing and keeps no clock; the same state
// gives the same pick. It prefers, as the SRD's "as quickly and as often as possible" asks: an option that can be taken only so often (`again`, or a `use` action that
// recharges or has a limited number of uses), then an area that catches two or more foes, then an attack at the foe the brain would attack on its turn (after the move part,
// if the option moves). It never picks for a creature at 0 Hit Points or one the window does not offer, and never a `manual` option (the DM's: shown, never sent by the AI).
// Every pick was tried through `apply()` on a copy of the state and was accepted, so it can be sent as it stands, but for one the real state refuses for a creature the party does not know of
// (#1474): that one is still the pick, as at the same table with nobody there, marked `dm: true`, and its `why` says the DM decides. `why` is one plain line for the card.
const LEGEND_DM = Object.freeze({ role: 'dm', userId: 'dm' });
const MOVE_TRIES = 6;                                              // places beside a foe it tries to move to, at most, for one option and one foe
export function legendaryPick(s, id) {
  const w = s?.encounter?.between, e = s?.entities?.[id];
  if (!w || !e || !w.offered.includes(id) || w.done.includes(id)) return null;
  const lg = e.legendary?.actions;
  if (!lg || !up(e) || e.hp <= 0 || e.away || e.melded || incapacitatedBy(e)) return null;
  const max = (e.legend?.lair && e.legendary.lair?.uses) || lg.uses || 0, left = Math.max(0, max - (e.legend?.acts ?? 0));
  if (left < 1) return null;
  return planning(s, e, () => legendaryPlan(s, e, id, lg, left));
}
function legendaryPlan(s, e, id, lg, left) {
  const k = knownTo(s, e);
  const foes = Object.values(k.entities).filter((o) => up(o) && !o.melded && hostile(o, e) && targetable(k, o) && aware(k, e, o) && there(o));      // nor one that is not there for it (#1468)
  if (!foes.length) return null;
  const order = [...foes].sort((x, y) => apart(s, e, x) - apart(s, e, y) || byHp(e, x, y) || idOrder(x, y));
  const tries = [];                                                 // every candidate: { cls, n, i, action, why }
  (lg.options ?? []).forEach((opt, i) => {
    if (opt.manual || (opt.cost ?? 1) > left || e.legend?.again?.[opt.id]) return;
    // What it runs: each of the creature's own actions the option names (`pick` where it names two), or the option's own steps as an action.
    const defs = [];
    if (opt.use?.length) { for (const aid of opt.use) { const def = (e.actions ?? []).find((x) => x.id === aid && !x.multiattack); if (def && !actionSpent(e, def)) defs.push({ def, pick: opt.use.length > 1 ? def.id : undefined }); } }
    else if (opt.effects) defs.push({ def: { id: opt.id, name: opt.name, target: opt.target ?? { self: true }, effects: opt.effects }, pick: undefined });
    for (const { def, pick } of defs) {
      let p; try { p = actionProfile(def); } catch (err) { if (err instanceof TypeError) continue; throw err; }
      if (!p.harmful) continue;
      const limited = !!(opt.again || def.recharge || def.uses), cls = limited ? 1 : 3;
      const base = { type: 'legendary', actor: id, option: opt.id, ...(pick !== undefined ? { pick } : {}) };
      const from = (pos, t) => apartAt(s, e, pos, t, t.pos) * FT <= p.far;
      if (p.aim === 'creature') {
        const mv = opt.move;
        for (const t of order) {
          const ok = (pos) => from(pos, t) && unblocked(s, e, t) && !partRefusal(asked(s), e, def, [t]);
          if (ok(e.pos)) { tries.push({ cls, n: 1, i, action: { ...base, target: t.id }, why: `${opt.name} at ${t.name}${limited ? ', which it can take only so often' : ''}.` }); break; }
          if (!mv || mv.after) continue;
          // It moves first: the places beside this foe it could stop at, nearest to where it stands first.
          const G = gridOf(s.map), reach = Math.max(1, Math.ceil(p.far / FT)), cands = G.range(t.pos, Math.min(reach, 6))
            .filter((h) => (h.q !== e.pos.q || h.r !== e.pos.r) && from(h, t) && apartAt(s, e, h, t, t.pos) < apart(s, e, t))
            .sort((x, y) => G.dist(x, e.pos) - G.dist(y, e.pos) || x.q - y.q || x.r - y.r).slice(0, MOVE_TRIES);
          for (const h of cands) tries.push({ cls, n: 1, i, action: { ...base, to: { q: h.q, r: h.r }, target: t.id }, why: `${opt.name}: moves up on ${t.name} first.` });
          if (cands.length) break;
        }
      } else if (p.aim === 'area') {
        const spots = p.area.shape === 'emanation' ? [null] : order.map((t) => t.pos), most = def.target.area.choose;
        let best = null;
        for (const hex of spots) {
          let caught = areaTargets(s, e, def, hex)?.filter(there);
          if (!caught) continue;
          if (most) caught = order.filter((t) => caught.includes(t) && up(t) && inFight(s, t.id)).slice(0, most);
          else if (caught.some((t) => !hostile(t, e))) continue;
          const n = caught.filter((t) => order.some((o) => o.id === t.id) && up(t) && inFight(s, t.id)).length;      // only the foes it knows of count: never one hidden from it
          if (n && (!best || n > best.n)) best = { n, extra: { ...(hex ? { hex: { q: hex.q, r: hex.r, z: hex.z } } : {}), ...(most ? { targets: caught.map((t) => t.id) } : {}) } };
        }
        if (best) tries.push({ cls: limited ? 1 : best.n >= 2 ? 2 : 3, n: best.n, i, action: { ...base, ...best.extra }, why: `${opt.name}, which catches ${best.n === 1 ? 'one foe' : `${best.n} foes`}.` });
      }
    }
  });
  tries.sort((x, y) => x.cls - y.cls || y.n - x.n || x.i - y.i);
  for (const t of tries) {
    const r = apply(structuredClone(s), t.action, LEGEND_DM);
    if (r.ok) return { ...t.action, why: t.why };
    // Refused by the real state, and taken by the same table with nobody there (#1474, DEBT T239 (3)): refused for a creature the party does not know of (a hold on one fills the part).
    // It does not fall through to the next candidate, which players would be sent in its place: it is the pick, and its refusal, when it is sent, goes to the DM alone, who decides.
    // `dm: true` marks it: the browser does not play it by itself (client legendary.js `selfPlay`), the bar shows it to the DM. The engine reads no such field.
    if (bareTakes(s, t.action)) return { ...t.action, why: `${t.why} The engine refuses it for a creature the players do not know of: the DM decides.`, dm: true };
  }
  return null;
}
// Would the same table with nobody there (the state less the creatures that are not there for the planner, `asked`) take `action`? Only asked where some creature is not there.
function bareTakes(s, action) {
  const bare = asked(s);
  if (bare === s) return false;
  // A TypeError is taken as a refusal: the copy lacks creatures the real state has (the engine may reach for one by an id it still holds, an order entry or a hold), and a copy that cannot be
  // run says nothing about the table with nobody there; the candidate then falls through as one the real state refuses, as before #1474. Nothing is changed or logged: the copy is thrown away.
  try { return apply(structuredClone(bare), action, LEGEND_DM).ok; } catch (err) { if (err instanceof TypeError) return false; throw err; }
}
