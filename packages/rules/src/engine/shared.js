// The engine's basics, used by every other part of it (engine.js): constants, who a creature is
// and who controls it, refusing an action, rolling dice, and stopping an action to ask a player.
import { faceSum, negate, OUTSIDE, roll, RuleError, setTap } from '../rng.js';
import { FT } from '../space.js';
import { coverOf, inSight } from '../sight.js';
import { levelOfSide, memoryOf, objectKnown, partyView, sightRule, tileSent } from '../vision.js';
import { gridOf } from '../grid.js';
import { barredWords, objectHexes } from '../walls.js';
import { bounded, incapacitatedBy, modifiers, speedOf } from '../modifiers.js';
import { SUMMON_MOST } from '../content/schema.js';
import { actBar, castBar, effectsOf, turnKey } from '../durations.js';
import { hbId, homebrewBlock } from '../homebrew.js';

export const ARENA_RADIUS = 6;       // hexes locked around the start of a fight
export const EXPLORE_BUDGET = 300;   // feet per tap while free roaming
export const FLY_CEILING = 40;       // how far above the highest floor (or itself) the engine looks for a flyer's routes, in feet
export const mod = (score) => Math.floor((score - 10) / 2);

// Declared in rng.js (the dice refuse too, and sit below this file); the same class, so every `instanceof RuleError` holds (#1407).
export { RuleError };
export const fail = (msg) => { throw new RuleError(msg); };

export const up = (e) => !e.dead && e.hp > 0;
// Every way an open Short Rest ends goes through here (#1587): it drops `s.restOpen` and, only if one was open, says so with the `restClosed` that `closeRest` sends (a type of its
// own, not a second `rest`: history.js pins the last rest at every `rest` event, and the end of one must not move that pin, #1582). Call it before the event of whatever ended the rest.
export function endRest(s, ev) {
  if (!s.restOpen) return;
  delete s.restOpen;
  ev.push({ type: 'restClosed', short: true });
}
export const hostile = (a, b) => a.side !== b.side;
// The creatures that are here: not dead, and not merged with stone (Meld into Stone, `melded`): one that is fills no space, is not seen, aimed at,
// caught in an area or found, and sees nothing, so every place that asks "who is there" through this leaves it out. What must still reach it (its turn,
// its effects, ending the spell) goes by `s.entities`.
// A thing that is not a creature (`bond.thing`, the Mage Hand: docs/specs/companions.md, C10) is left out as well: nothing aims at it, catches it in an area, is blocked by it or provokes from it.
export const living = (s) => Object.values(s.entities).filter((e) => !e.dead && !e.melded && !e.bond?.thing);
// How far a command lets a creature with no turn go: its best Speed, in feet (the Unseen Servant's 15, the Mage Hand's 30).
export const speedFeet = (s, e) => Math.max(speedOf(s, e), ...Object.keys(e.speeds ?? {}).map((m) => speedOf(s, e, m)));
// A command has been given to a creature with no turn (`bond.commanded` is set): its movement. In a fight from the master's budget, by the creature's id (a
// second command in the turn is a fresh share); outside one from the command itself.
export function fillMove(s, e) {
  const feet = speedFeet(s, e);
  if (s.encounter?.budget) (s.encounter.budget.servant ??= {})[e.id] = { move: feet, dashes: 0 };
  else if (!s.encounter) e.bond.commanded.move = feet;
}
// Legendary Resistance (docs/specs/legendary.md, Decision 2): what a creature may spend in all, the lair's number when the DM has marked it in its lair, and what is left.
export const resistMax = (e) => (e.legend?.lair && e.legendary?.lair?.resistance) || e.legendary?.resistance?.day || 0;
export const resistLeft = (e) => Math.max(0, resistMax(e) - (e.legend?.resisted ?? 0));
export const inFight = (s, id) => !!s.encounter && s.encounter.order.some((o) => o.id === id);
export const current = (s) => (s.encounter ? s.encounter.order[s.encounter.turn]?.id ?? null : null);
// A spellcaster's spell attack bonus and save DC, with what modifiers change about them when the
// game state is given (`spell.attack`, `spell.dc`). With `spell`, the ability of the class that
// prepares it (a character with several classes: `spellAbil`).
export const castAbilOf = (e, spell) => e.spellAbil?.[spell] ?? e.castAbil;
export const spellStats = (e, s = null, spell = null) => {
  const m = e.prof + mod(e.abil[castAbilOf(e, spell)] ?? 10);
  if (!s) return { attack: m, dc: 8 + m };
  const a = modifiers(s, e, 'spell.attack', {}, ''), d = modifiers(s, e, 'spell.dc', {}, '');
  return { attack: bounded(a, m + a.add), dc: bounded(d, 8 + m + d.add) };
};
// A place on the map as an action names it: { q, r } whole numbers, and `z` (a height) only if it is a number. Anything else is
// refused with a sentence before a handler reads it (#691): `null.q` and `undefined.q` are crashes, not refusals.
export const spot = (h, what = 'a place on the map') => (h && typeof h === 'object' && !Array.isArray(h) && Number.isInteger(h.q) && Number.isInteger(h.r) && (h.z === undefined || Number.isFinite(h.z)) ? h : fail(`Name ${what}: a hex with whole-number q and r.`));
// The creature an id names. Only an own entry is one: `s.entities['__proto__']` is `Object.prototype` and `s.entities.constructor`
// is the `Object` function, and a handler that wrote to either would change every object in the process (#1378).
export const ent = (s, id) => (Object.hasOwn(s.entities, id) ? s.entities[id] : fail('No such creature.'));
// Who plays a creature: its own player, or for a companion (a creature with a `bond`; engine/companions.js,
// docs/specs/companions.md, Decision 1) its master's player. A bonded creature has no `owner` of its own, so
// a player still owns one creature, and a familiar goes to the DM and back with its master. null: the DM's.
//
// A companion that takes commands (`orders: 'command'`: Animate Dead, Create Undead, Animate Objects; Decision 6 and
// amendment A2) is its master's player's in a fight only on a turn its master commanded with a Bonus Action
// (`commanded`, stamped with that turn by resolve.js, beginTurn); on any other turn, and off its turns, it is the
// DM's, who plays it on its standing order or, with none, as the lock below allows. Outside a fight (or outside the
// fight going on) it is its master's player's, as any companion (Decision 6: it moves as any party member).
export const ownerOf = (s, e) => {
  if (!e) return null;
  if (e.owner) return e.owner;
  const to = e.bond?.to;
  const who = (typeof to === 'string' && Object.hasOwn(s?.entities ?? {}, to) && s.entities[to].owner) || null;
  if (who && e.bond.orders === 'command' && s?.encounter && inFight(s, e.id) && !commandedNow(s, e)) return null;
  return who;
};
// A party character (`kind: 'pc'`, on the party's side) that no player has claimed (#1527): the DM runs it, and is asked where its player would be. A foe built as a character is not one, nor is a
// companion (a monster, an NPC, a familiar). hitchoices.js re-exports it, and `ask` below reads it for every question put to a creature (#1635, DEBT T278 (2)).
export const heroOfNobody = (s, e) => !!e && e.kind === 'pc' && e.side === 'party' && !e.object && !ownerOf(s, e);
// Is `c` willing to be carried by a spell of `e` (Dimension Door's and Teleport's "willing creature")? The engine cannot ask a creature, so consent is read from who controls it. When a player casts, only a
// creature that same player controls (`ownerOf`: its own character, or a companion of it) is willing: another player's character, the DM's creature and a foe are not, whatever their side, since neither
// can be made to go by someone else's cast. When the DM casts, a creature on the caster's side is. (A creature that cannot act, `incapacitated`, cannot be willing: world.js `carryPlan` refuses it.)
export const willing = (s, e, c, player = false) => player ? ownerOf(s, e) !== null && ownerOf(s, c) === ownerOf(s, e) : c.side === e.side;
// ---------- homebrew creatures of the party (#457; docs/specs/homebrew.md, the build notes on #457) ----------
// A homebrew monster's block is sent only to the player who runs the creature made from it. These say which creatures those are and who
// runs them. Homebrew is told by the id, which the strict linter makes begin `hb-` for every entry of a pack; nothing here reads a pack.
export { hbId, homebrewBlock };
// The user who runs a creature: its player (`ownerOf`), or, for a companion, its master's, up the bond (not turn by turn: a commanded
// creature is the DM's on a turn its master did not command it, and what a player is sent must not change with the turn). null: the DM's.
export function controllerOf(s, e, depth = 0) {
  if (!e) return null;
  const who = ownerOf(s, e);
  if (who) return who;
  const to = e.bond?.to;
  return depth < 4 && typeof to === 'string' && Object.hasOwn(s?.entities ?? {}, to) ? controllerOf(s, s.entities[to], depth + 1) : null;
}
// The creatures that carry a homebrew block, of either side, on the map or in a master's pocket dimension, with who runs each:
// Map { id -> user id | null } (null: the DM's, which every foe is), or null when there is none (nearly always: this is read by every
// action). A foe is included because the DM may bond it to a party master later, and the record must not turn what it did as a foe into
// the party's own.
export function homebrewCreatures(s) {
  let out = null;
  for (const e of Object.values(s.entities)) {
    if (homebrewBlock(e)) (out ??= new Map()).set(e.id, controllerOf(s, e));
    if (e.pocket && typeof e.pocket === 'object') for (const [k, c] of Object.entries(e.pocket)) if (homebrewBlock(c)) (out ??= new Map()).set(k, controllerOf(s, c));
  }
  return out;
}

// The creatures whose lasting effects remember them (`hbSrc`, durations.js startEffect), with who ran each then: Map { id -> user id | null },
// or null when there is none. The saves of such an effect name their creature (`src`) and are stamped from this, whether it is still on the
// map or still carries the block, or not.
export function homebrewSources(s) {
  let out = null;
  for (const fx of s.effects ?? []) if (fx.hbSrc && typeof fx.hbSrc.id === 'string') (out ??= new Map()).set(fx.hbSrc.id, fx.hbSrc.by ?? null);
  return out;
}

// Is this its turn, and did its master command it for this turn? (A2.) `commanded.turn` is the turn the command was
// taken up for, set at the start of the creature's first turn after the command (resolve.js, takeCommand).
export const commandedNow = (s, e) => {
  const c = e?.bond?.orders === 'command' ? e.bond.commanded : null;
  return !!c && typeof c === 'object' && !!s?.encounter && current(s) === e.id && typeof c.turn === 'string' && c.turn === turnKey(s);
};
// The lock (Decision 6): a commanded creature with no order standing and no command for this turn "takes the Dodge
// action and moves only to avoid harm". Whoever plays it (the DM, or the companion brain for the DM) may send only
// these for it; the rest are what a creature's player or the DM set about it, or answer, not things it does. Whether
// a move avoids harm is the DM's; `follow` (and stopping) is moving, as for any party member outside a fight (Decision 6).
// Outside the fight going on, a command given there (`at: null`) lifts it too. Only the acting creature (`actor`) is
// locked: a locked creature named as the leader of a `partyFollow` or `formation` is not doing anything itself.
const UNLOCKED = new Set(['move', 'dodge', 'endTurn', 'stand', 'follow', 'reactions', 'companion', 'react', 'stepAway', 'stepBack']);
// What a creature merged with stone (Meld into Stone) may still send: a spell (aimed at itself: casting.js), leaving, ending its turn, the
// checks it makes and its standing instructions. Everything else is refused in `control`, with one message.
// Banished to a demiplane (Banishment, `melded.banish`): it is Incapacitated and out of reach, and ends its turn when it comes; the table's standing instructions may still be set.
const BANISHED_MAY = new Set(['endTurn', 'reactions', 'react']);
const MELDED_MAY = new Set(['cast', 'unmeld', 'endTurn', 'check', 'reactions', 'react', 'companion']);
// What a thing that is no creature (the Mage Hand) may be sent: its moves and an object handled. It makes no checks, searches, hides or casts.
const THING_MAY = new Set(['move', 'use']);
export function commandLock(s, e) {
  const b = e?.bond;
  if (b?.turn === 'none') return !(b.commanded && typeof b.commanded === 'object');     // no turn at all: it does what its master's command lets it (`use` checks the command is fresh)
  if (b?.orders !== 'command' || (typeof b.standing === 'string' && b.standing)) return false;
  if (s?.encounter && inFight(s, e.id)) return !commandedNow(s, e);
  return !(b.commanded && typeof b.commanded === 'object' && b.commanded.at === null);
}
export const control = (s, e, ctx) => {
  const type = RUN?.action?.type, acting = typeof type === 'string' && RUN.action.actor === e.id;
  if (ctx.role !== 'dm') {
    const who = ownerOf(s, e), r = steering(s, e);
    // A controlled mount "moves on your turn as you direct it": its rider's player sends its moves, Dash and Disengage.
    // `standIn` is set only by `react` (engine.js), for the one creature whose sender no longer controls it when the DM answers its question (DEBT T330, #1600): the
    // action runs again as that player, in every other way, and only this check is let by. It is never read from a message: the table server builds a ctx of role and user only.
    (!!who && who === ctx.userId) || (acting && DIRECTED.has(type) && !!r && ownerOf(s, r) === ctx.userId) || (typeof ctx.standIn === 'string' && ctx.standIn === e.id) || fail(`${e.name} isn't yours to control.`);
  }
  if (acting && e.bond?.thing && !THING_MAY.has(type)) fail(`${e.name} is not a creature: it moves and handles an object when it is commanded, and does nothing else.`);
  if (acting && e.melded?.banish && !BANISHED_MAY.has(type)) fail(`${e.name} is in a demiplane and can do nothing there but wait.`);
  if (acting && e.melded && !MELDED_MAY.has(type)) fail(`${e.name} is merged with the stone and can do nothing but cast a spell on itself or leave the stone (unmeld).`);
  if (acting && !UNLOCKED.has(type) && commandLock(s, e)) fail(`${e.name} has no command to follow, so it only takes the Dodge action and moves to avoid harm.`);
  if (acting && steering(s, e)) {
    RIDDEN.has(type) || fail('A controlled mount can only Dash, Disengage or Dodge.');
  }
  return true;
};

// ---------- riding (docs/specs/companions.md, Decision 8; stage C6a) ----------
// A rider carries `riding: { on: mountId, controlled, size }` and its mount `rider: riderId`; one rider per mount.
// `size` is the mount's, so that space.js can give the rider the mount's footprint without the game state.
// The rider of this mount, if the pair is whole (both records there, each naming the other), else null.
export const riderOf = (s, m) => {
  const id = m?.rider, r = typeof id === 'string' && Object.hasOwn(s?.entities ?? {}, id) ? s.entities[id] : null;
  return r && r.riding?.on === m.id ? r : null;
};
// The mount this creature rides, if the pair is whole, else null.
export const mountOf = (s, r) => {
  const id = r?.riding?.on, m = typeof id === 'string' && Object.hasOwn(s?.entities ?? {}, id) ? s.entities[id] : null;
  return m && m.rider === r.id ? m : null;
};
// The rider steering this mount: a rider that controls it (SRD "Controlling a Mount": it moves on its rider's turn
// as the rider directs and has only Dash, Disengage and Dodge), or null for a mount nobody rides or an independent one.
// A controlled mount whose rider can't direct it now (at 0 Hit Points or Incapacitated) is steered by no one and acts
// as an independent mount, on its own turn, until its rider can again (fix round 1, M2 and L1). A creature that takes
// commands (`orders: 'command'`, Decision 6) obeys its master's commands, never a rider's, so it is always independent
// (fix round 1, M3): riding it can't move it round its lock.
// A rider whose player has stepped away (E20) and whose turn is set aside (not played by a stand-in) can't direct its
// mount either: the mount acts on its own turn, as for a rider who can't (stage C6b, DEBT W14), so its turns are not
// taken away with its rider's.
export const steering = (s, m) => {
  const r = riderOf(s, m);
  const away = !!r?.away && typeof r.away === 'object' && !r.away.asked && r.away.how !== 'standIn';
  return r?.riding.controlled === true && up(r) && !incapacitatedBy(r) && m.bond?.orders !== 'command' && !away ? r : null;
};
// What a controlled mount may be sent, by its rider's player (DIRECTED) or by anyone who may play it (RIDDEN): its moves,
// Dash, Disengage and Dodge, and, by whoever plays it, what is set about it or answered for it.
const DIRECTED = new Set(['move', 'dash', 'disengage', 'dodge', 'stand', 'endTurn']);
const RIDDEN = new Set(['move', 'dash', 'disengage', 'dodge', 'stand', 'endTurn', 'reactions', 'companion', 'react', 'stepAway', 'stepBack']);
// Whose turn a creature moves on, and from which budget, in the fight going on: its own turn and `budget`, or, for a
// controlled mount, its rider's turn and `budget.mount`; for a creature with no turn (C10), its master's turn and `budget.servant`. Null when it is not its turn to move (or there is no fight).
export function turnBudget(s, e) {
  const enc = s?.encounter;
  if (!enc || !enc.budget) return null;
  // A creature with no turn of its own (`bond.turn: 'none'`, the Unseen Servant; docs/specs/companions.md, C10) moves on its master's turn, from what the
  // master's command gave it (`budget.servant`, by its id).
  if (e.bond?.turn === 'none') {
    const mine = current(s) === e.bond.to && enc.budget.servant && typeof enc.budget.servant === 'object' ? enc.budget.servant[e.id] : null;
    return mine && typeof mine === 'object' ? mine : null;
  }
  if (current(s) === e.id) return enc.budget;                          // its own turn (a mount whose rider's turn went by)
  const r = steering(s, e);
  if (r) return current(s) === r.id && enc.budget.mount && typeof enc.budget.mount === 'object' ? enc.budget.mount : null;
  return current(s) === e.id ? enc.budget : null;
}
export const fighters = (s) => (s.encounter ? s.encounter.order.map((o) => s.entities[o.id]).filter(Boolean) : []);
export const ft = (hexes) => `${hexes * FT} ft`;
export const featOf = (e, id) => (e.feats ?? []).find((f) => f.id === id) ?? null;

// Is there nothing solid between two positions? A wall or a shut door stops attacks, spells and
// notice. This is the straight line between hex centres; cover and light come with the sight spec.
export function clear(s, a, b) { return inSight(s.map, a, b); }
// Between two creatures: is any part of one in the clear from any part of the other?
export function unblocked(s, a, b) { return coverOf(s, a, b) !== 'total'; }
// #2355: what is named between them is a door the party knows of, in the state the party knows it (a refusal for how it really stands would tell what it has not seen), else a wall.
// A player's own view (no `rng`: view-fields.js withholds it), which the page tries an action on first, holds only the doors its party knows of, each in the state the party knows: being there is being known.
const knownState = (s) => (o) => {
  if (s.rng === undefined) return o.state;
  if (sightRule(s) === 'rooms') return objectHexes(o, gridOf(s.map)).some((h) => { const id = levelOfSide(s.map, o, h); return !!id && tileSent(s, id, h); }) ? o.state : undefined;
  return objectKnown(s, o) ? (partyView(s).objects.has(o.id) ? o.state : memoryOf(s.map).objects[o.id]) : undefined;
};
// The DM (`ctx`, where the refusal's caller has it) is told of any door, as the action panel tells it; a refusal goes to its sender alone.
export const wallWords = (s, e, t, name = t.name, ctx = null) => barredWords(s.map, e, t, e.name, name, ctx?.role === 'dm' ? undefined : knownState(s));
export const walled = (s, e, t, ctx = null) => unblocked(s, e, t) || fail(wallWords(s, e, t, t.name, ctx));

// Dying: at 0 Hit Points, not dead and not Stable, so still rolling Death Saving Throws.
export const dying = (e) => !e.dead && e.hp <= 0 && !e.cond?.stable;
// The party's characters (not companions or summons on its side); a fight with none of them counts its whole side.
export const partyOf = (list) => { const pcs = list.filter((e) => e.side === 'party' && e.kind === 'pc'); return pcs.length ? pcs : list.filter((e) => e.side === 'party'); };
// The party has fallen (docs/specs/table-ui.md, Decision 1). In a fight: no party character is up and none is
// dying. Outside one, where nobody rolls Death Saving Throws: no party character is up. A table with no
// party characters has not fallen.
export function fallen(s) {
  const pcs = Object.values(s.entities).filter((e) => e.side === 'party' && e.kind === 'pc');
  if (!pcs.length) return false;
  return s.encounter ? !partyOf(fighters(s)).some((e) => up(e) || dying(e)) : !pcs.some(up);
}

// ---------- dice ----------

// Roll the dice that modifiers add to a roll (Bless's 1d4, Bane's -1d4). Returns the total and,
// for the roll's event, what was rolled for what: [{ name, dice, roll }].
export function rollDice(s, list) {
  let total = 0;
  const extra = [], dice = [];
  for (const d of list) {
    // In a roll put to an outside roller these are dice of the kind `extra`, named and marked as taken off (outside dice, Decision 5); elsewhere `tagged` only calls.
    const neg = d.dice.startsWith('-'), rr = tagged({ kind: 'extra', name: d.name, ...(neg ? { neg: true } : {}) }, () => roll(s, d.dice.replace(/^[+-]/, ''))), r = rr.total * (neg ? -1 : 1);
    total += r;
    extra.push({ name: d.name, dice: d.dice, roll: r });
    dice.push(...(neg ? negate(rr.dice) : rr.dice));
  }
  return { total, extra, dice };
}

// The faces of a roll for its event (docs/specs/dice.md): `dice` and `bonus`, `rolled` where the
// number they add up to is not the event's amount (halved, resisted, clamped), and `by`, who rolled.
export function rolledOf(r, amount) {
  if (!r?.dice) return {};
  const rolled = faceSum(r.dice) + (r.bonus ?? 0);
  return { dice: r.dice, bonus: r.bonus ?? 0, ...(rolled !== amount ? { rolled } : {}), ...(r.by !== undefined ? { by: r.by } : {}), ...(r.outside ? { outside: r.outside } : {}) };      // `outside`: the faces were entered, or the game's dice taken or lapsed to (outside dice, Decision 2)
}
// Several rolls that add up to one number, as one: { total, dice, bonus }.
export function together(...rs) {
  return { total: rs.reduce((a, r) => a + r.total, 0), dice: rs.flatMap((r) => r.dice ?? []), bonus: rs.reduce((a, r) => a + (r.bonus ?? 0), 0) };
}

// ---------- reactions (reactions.js; docs/specs/rules-expansion.md, Decision 4) ----------

// Asking a player in the moment (stage B). An action that comes to a reaction whose instruction is
// `ask`, of a creature a player controls, stops: apply() puts the state back as it was before the
// action, keeps the action in `pending` with the answers given so far, and tells that player.
// Their answer (the `react` action) runs the same action again from the same state, so the same
// dice fall the same way; at each point where it asked before, the answer is read instead. Nothing
// waits inside a JavaScript call, so a waiting table can be saved, sent, undone and replayed.
export class Pause { constructor(ask) { this.ask = ask; } }
export let RUN = null;     // while apply() runs: { action, ctx, answers, i, canPause }
export const setRun = (run) => { RUN = run; };
// The game as the action found it, for the length of one `apply` (#1455, DEBT T214): the copy `apply` keeps to put a refused action back (engine.js `net`), set once it is taken and cleared when `apply`
// returns. It is here, where the run's context lives, so that what must be asked of the game before the action (was a creature told to the players as in the air? was it held up? resolve.js `comeDown`,
// `fall`) need not be threaded through every effect step. Read only: it is the copy a refusal puts back. Null outside `apply`, and for an action no handler exists for.
export let FOUND = null;
export const setFound = (copy) => { FOUND = copy; };

// ---------- outside dice (docs/specs/outside-dice.md; stage O1a, the mechanism) ----------

// The kinds of roll a creature's controller may roll outside (`e.dice.kinds`, the `diceFrom` action; Decision 1), and the words an answer may give for where its faces came from
// (Decision 10; `roller:<name>` besides, DICE_ROLLER). Closed lists: anything else is refused, never rewritten.
export const DICE_KINDS = ['attack', 'damage', 'save', 'death', 'check', 'initiative', 'heal', 'extra'];
export const DICE_FROM = ['typed', 'camera', 'bluetooth', 'pixels', 'dm'];
export const DICE_ROLLER = /^roller:[a-z0-9][a-z0-9-]{0,31}$/;
export const outsideRule = (s) => (s?.settings?.outsideDice === 'players' || s?.settings?.outsideDice === 'everyone' ? s.settings.outsideDice : 'off');
// Whom this creature's dice are asked of: its player's user id, 'dm' for a creature of the DM's at a table set to `everyone`, or null where the game rolls for it: the table's
// rule is `off`, it chose no kinds, or a stand-in plays it (the DM's auto-play never waits on itself, as `ask` below).
export function diceAskedOf(s, e) {
  const rule = outsideRule(s);
  if (rule === 'off' || !e || e.object || !Array.isArray(e.dice?.kinds) || !e.dice.kinds.length) return null;
  if (e.away && !e.away.asked && e.away.how === 'standIn') return null;
  return ownerOf(s, e) || (rule === 'everyone' ? 'dm' : null);
}
// Stage O1a asks only for a roll in the roller's own action: the action that is running names it as its `actor` (or, for a Hit Point Die, as its `id`). A roll a creature makes
// inside someone else's action (a save, a Concentration save, a Death Saving Throw, an Opportunity Attack, a reaction's own dice, Initiative) stays on the game's dice until
// stages O1b and O1c.
const OWN_BY_ID = new Set(['spendHitDie']);
const ownAction = (e) => { const a = RUN?.action; return !!a && (a.actor === e.id || (a.actor === undefined && a.id === e.id && OWN_BY_ID.has(a.type))); };

// The roll being made for an outside roller, while `rollFor` runs its dice: null the rest of the time, when `die` (rng.js) is the plain draw.
let SCOPE = null;
// Every die drawn inside `rollFor`. The game's die was drawn first (rng.js `die`: Decision 3, the shadow die), and is what comes back unless this die was answered from outside.
// A die is named by its generation and its place among the asked dice of that generation: generation 0 is the dice the roll always throws; a die that exists only because of
// what an earlier die showed (`contingent`: Luck's second d20, an exploding die) is one generation later, so it is asked only once the dice before it are answered, and a
// shadow die that happened to call for one never puts it in a question.
function tapDie(sides, value) {
  const sc = SCOPE, tag = sc.tag;
  if (tag.kept || !sc.kinds.has(tag.kind ?? sc.kind)) return value;
  if (RUN.trial) throw new Pause({ trial: true });                 // a trial run on a copy (resolve.js `previewStrike`) cannot know dice nobody has rolled yet: it gives up, and reads no answer
  if (!sc.begun) takeAnswers(sc);
  const gen = sc.gen;
  sc.last = gen;
  if (sc.game) return value;
  const key = `${gen}:${(sc.count[gen] = (sc.count[gen] ?? 0) + 1)}`, a = sc.plan.get(key);
  if (!a) { sc.open.push({ gen, sides, value, ...(tag.name ? { name: tag.name } : {}), ...(tag.neg ? { neg: true } : {}) }); return value; }      // `value` is read by the tests' `watchShadow` alone: it goes into no question
  sc.plan.delete(key);
  if (a.sides !== sides) { sc.misfit = true; return value; }
  return a.face ?? value;                                            // no face: the game's dice were taken for it, or the wait lapsed
}
// The answers this roll was given, read at its first asked die and not before: a roll that turns out to throw no asked die was never asked about, and must leave the next answer
// to whoever it is for. One answer, and after it every answer to a question that followed up on the same roll (`cont`). An answer that is not this roll's (the same state asks
// the same, so it never should be) is used up and the whole roll is the game's dice: nobody was asked for these dice, so no entered face is used for them (Risks).
function takeAnswers(sc) {
  sc.begun = true;
  if (!answersLeft()) return;
  const first = RUN.answers[RUN.i].dice;
  if (!first || first.roller !== sc.roller.id || first.cont) { RUN.i++; sc.game = sc.misfit = true; return; }
  const at = {};
  while (RUN.i < RUN.answers.length) {
    const d = RUN.answers[RUN.i].dice;
    if (!d || d.roller !== sc.roller.id || (sc.answers.length > 0) !== !!d.cont) break;
    RUN.i++;
    sc.answers.push(d);
    d.sides.forEach((sides, j) => sc.plan.set(`${d.gen}:${(at[d.gen] = (at[d.gen] ?? 0) + 1)}`, { sides, face: d.faces ? d.faces[j] : null }));
  }
}
// Dice of another kind, or with a name, inside a roll (Bless's d4 is `extra` and named; Sneak Attack is named); `kept: true` for a die that is never asked for (Search's second
// d20 for Dim Light: asking would tell the player the light counts against them, Decision 5 rule 4). Outside `rollFor` it only calls `fn`.
export function tagged(tag, fn) {
  if (!SCOPE) return fn();
  const was = SCOPE.tag;
  SCOPE.tag = { ...was, ...tag };
  try { return fn(); } finally { if (SCOPE) SCOPE.tag = was; }
}
// Dice that are thrown only because of what the dice before them showed (see `tapDie`). Outside `rollFor` it only calls `fn`.
export function contingent(fn) {
  if (!SCOPE) return fn();
  const was = SCOPE.gen;
  SCOPE.gen = SCOPE.last + 1;
  try { return fn(); } finally { if (SCOPE) SCOPE.gen = was; }
}
// For the tests alone (docs/specs/outside-dice.md, Decision 3, "Cost": the twin run needs the die the game set aside): `watchShadow(fn)` has `fn` called with the game's faces for each
// question as it is asked, in the order of its `parts`; `watchShadow(null)` stops it. Nothing in the engine, the server or the client calls this, and what it hands over is in no
// state, event, view or message: the faces live only inside the one `rollFor` call that asks.
let SHADOW_WATCH = null;
export const watchShadow = (fn) => { SHADOW_WATCH = fn; };
const NO_MARK = Object.freeze({});
// Rolls `fn`'s dice for `roller`, a roll of `kind` (DICE_KINDS): returns [what `fn` returned, the mark for the roll's event], the mark being `{}` or
// `{ outside: { from, by } | { took } | { lapsed } }` (Decision 2). `fn` draws the dice and nothing else: it asks no one, and what it changes besides is lost when the roll is
// put to its roller (the game goes back to before the action, engine.js). Where the roller rolls this kind outside (`diceFrom`, the table's rule, its own action) and the dice
// are not answered yet, the action stops with a dice question (`Pause`, Decision 4) built from the dice `fn` threw: `parts` in the order thrown, which is the order `faces`
// answer them in. `opts`: `label` (what the roll is for), `ev` (the action's events: those before the roll are the question's `sofar`), `keep` ('high' | 'low' of two d20s),
// `crit`, `bonus` (a number, or a function of what `fn` returned: the engine adds it, the player only rolls), `against` (the target, where the party knows of it).
export function rollFor(s, roller, kind, opts, fn) {
  if (SCOPE || !roller || !RUN?.canPause || outsideRule(s) === 'off' || !ownAction(roller)) return [fn(), NO_MARK];
  answersLeft();                                                    // marks the answer just given before this roll can stop the action again
  // Dice already entered for this creature are used whoever it is now: the DM may give up a hero whose own action (one the DM sent) waits for dice (`release`), and the answer was given
  // to the question as it was asked. From its next roll on such a creature is asked nothing, being nobody's.
  const answered = RUN.i < RUN.answers.length && RUN.answers[RUN.i].dice?.roller === roller.id && !RUN.trial;
  if (!answered && !diceAskedOf(s, roller)) return [fn(), NO_MARK];
  const sc = SCOPE = { roller, kind, kinds: new Set(Array.isArray(roller.dice?.kinds) ? roller.dice.kinds : DICE_KINDS), tag: {}, gen: 0, last: 0, count: {}, plan: new Map(), open: [], answers: [], begun: false, game: false, misfit: false };
  const mark = opts.ev ? opts.ev.length : 0;
  let out;
  setTap(tapDie);
  try { out = fn(); } finally { SCOPE = null; setTap(null); }
  if (sc.misfit || sc.plan.size) {
    // The answer did not fit the dice this roll came to throw. The game's dice stand wherever a face did not fit, and the DM is told (Risks: "a question that does not match its answer").
    opts.ev?.push({ type: 'manual', actor: roller.id, name: opts.label, partial: true, text: `The dice entered for ${roller.name}'s ${opts.label} did not fit the dice the game came to roll for it, so the game's dice were used where they did not. Nothing else changed; the DM may put the result right by hand.` });
    if (sc.game) return [out, NO_MARK];
  }
  if (sc.open.length && !sc.game) {
    const gen = Math.min(...sc.open.map((d) => d.gen)), parts = [];
    SHADOW_WATCH?.(sc.open.filter((d) => d.gen === gen).map((d) => d.value));
    for (const d of sc.open) {
      if (d.gen !== gen) continue;
      const p = parts[parts.length - 1];
      if (p && p.sides === d.sides && p.name === d.name && !!p.neg === !!d.neg) p.n++; else parts.push({ n: 1, sides: d.sides, ...(d.name ? { name: d.name } : {}), ...(d.neg ? { neg: true } : {}) });
    }
    const bonus = typeof opts.bonus === 'function' ? opts.bonus(out) : opts.bonus;
    const q = new Pause({ kind: 'dice', roller: roller.id, rollKind: kind, label: opts.label, parts, bonus: Number.isFinite(bonus) ? bonus : 0, keep: gen === 0 ? opts.keep ?? null : null, crit: !!opts.crit,
      ...(typeof opts.against === 'string' ? { against: opts.against } : {}), gen, ...(sc.answers.length ? { cont: true } : {}) });
    q.sofar = opts.ev ? opts.ev.slice(0, mark) : [];
    throw q;
  }
  const a = sc.answers.find((d) => d.faces) ?? sc.answers[0];
  return [out, !a ? NO_MARK : { outside: a.faces ? { from: a.from, by: a.by } : a.lapsed ? { lapsed: a.lapsed } : { took: a.took } }];
}

// A die the game threw before the roll was put to anyone (a roll shared by every target, effects.js `amount`), shown inside `rollFor` as if it were thrown now: it is asked for as any
// die of the roll is, with the face the game threw as the one set aside. Outside `rollFor` the face is given back.
export const redraw = (sides, value) => (SCOPE ? tapDie(sides, value) : value);
// Would a roll of this kind be put to this creature's controller now (or has it been answered already)? What `rollFor` goes by, asked before the dice are thrown (effects.js `putShared`).
export const asksFor = (s, roller, kind) => !!roller && !SCOPE && !!RUN?.canPause && !RUN.trial && outsideRule(s) !== 'off' && ownAction(roller)
  && ((RUN.i < RUN.answers.length && RUN.answers[RUN.i].dice?.roller === roller.id) || (diceAskedOf(s, roller) !== null && roller.dice.kinds.includes(kind)));
Object.assign(OUTSIDE, { rollFor, contingent, tagged, redraw, asks: asksFor });      // lent to effects.js through rng.js (see there)

// The creature whose being set aside in the turn order (dm.js, `stepAway`; a break only asked for is not that) means `e` is not asked: `e` itself, or, for a companion
// that the same player runs (`ownerOf`), its master, since the question would go to the player who is away. Else null.
export const setAside = (s, e) => {
  if (e?.away && !e.away.asked) return e;
  const to = e?.bond?.to, m = typeof to === 'string' && Object.hasOwn(s?.entities ?? {}, to) ? s.entities[to] : null;
  return m?.away && !m.away.asked && ownerOf(s, e) === ownerOf(s, m) ? m : null;
};

// ---------- which recorded answer is a question's ----------
// A run again reads `RUN.answers` in order, and each question must meet the answer it was given (#2269, DEBT T493). So the creature is judged first, as the first run
// judged it: a call that cannot be asked takes none. But who can be asked may change while the table waits (`claim`, `release`), so each answer is marked with the
// trigger of its question (`trigger`; 'dice' for dice): the answer just given belongs to the question the game was waiting on, which the copy `apply` kept still has (FOUND).
// It is marked at the first look, before the action can stop again and save the list. Returns whether any answer is still to be read.
function answersLeft() {
  if (!RUN || RUN.i >= RUN.answers.length) return false;
  const last = RUN.answers[RUN.answers.length - 1], waited = FOUND?.pending?.ask;
  if (last.trigger === undefined && waited) last.trigger = waited.kind === 'dice' ? 'dice' : waited.trigger;
  return true;
}
// Where the answer to `t`'s question of `trigger` is among those not yet read, or -1. An unmarked answer is from a game saved by the code before #2269, which gave the
// next answer to whatever call came: such a game is finished the way it was begun, since its answers were recorded in that order.
function answerFor(t, trigger) {
  if (RUN.answers.some((a) => a.trigger === undefined)) return RUN.i;
  return RUN.answers.findIndex((a, j) => j >= RUN.i && a.reactor === t.id && a.trigger === trigger);
}
// Takes and returns the recorded answer for this call. null: answers are still to be read and none is this call's now, so the call did not stop the action when the
// action was first run, and returns as it did then. undefined: every answer has been read. `can`: whether `t` could be asked now; one that could not reads only the
// answer next in line (it was asked, and was released or set aside since).
function recorded(t, trigger, can) {
  if (!answersLeft()) return undefined;
  const j = answerFor(t, trigger);
  if (j < 0 || (j > RUN.i && !can)) return null;      // (past `i`: answers between are of questions this run no longer comes to)
  RUN.i = j + 1;
  return RUN.answers[j];
}
// A creature set aside is never asked (docs/specs/prompts.md, Q6): an instruction of `ask` reads as `never`, and the DM is told what could have been used. An answer already
// recorded for it here is still read (a game saved with its question waiting, from before this rule), so that no answer is lost.
export const notAsked = (s, t, trigger) => {
  if (!setAside(s, t)) return false;
  const j = answersLeft() ? answerFor(t, trigger) : -1;
  return !(j >= 0 && RUN.answers[j].reactor === t.id);
};

// The answer at this point of the action, { reactor, take, slot? } (`take` null: declined), or
// null where nobody can be asked (the caller tells the DM, or falls back, and nothing waits): a creature no player controls, one set aside (`setAside`), or an action that cannot stop (no copy of the game was taken).
// Otherwise stops the action to ask. `q` is what the asked player is told; `options` what they may take.
// `dm` (#1527): the question is put to the DM where no player controls the creature, instead of returning null: a party character nobody has claimed is asked at its own
// hit so (hitchoices.js `heroOfNobody`; resolve.js `hitStage`). `apply` numbers such a question from `askedDM` and sends it to no player (engine.js), and the DM answers with
// `react`, whose `control` lets nobody else.
// `instructed` (#1635): the question comes of a standing instruction set to `ask` (every caller but one). A party character nobody has claimed is asked only then; where nobody set
// `ask` (the caster's light of Conjure Celestial, zones.js `lightFor`) it is null for such a hero as it is for any creature no player controls, so nothing waits that `mayAsk` did not expect.
export function ask(s, t, q, options, dm = false, instructed = true) {
  // A question nobody set `ask` for reads nothing where nobody controls the creature, unless the answer next in line is its own (released while the table waited).
  if (!instructed && !dm && !ownerOf(s, t) && !(answersLeft() && RUN.answers[RUN.i].reactor === t.id)) return null;
  // A party character nobody has claimed is asked at every question a claimed hero's player is (#1635, DEBT T278 (2)): its Reaction spells and Opportunity Attack as at its hit. The DM
  // answers.
  const can = !!RUN?.canPause && !setAside(s, t) && (dm || !!ownerOf(s, t) || (instructed && heroOfNobody(s, t)));
  const a = recorded(t, q.trigger, can);
  if (a) {
    // An answer that does not fit what is asked here (the same state asks the same, so it never
    // should) declines rather than taking something nobody chose.
    const o = a.reactor === t.id && options.find((x) => x.reaction === a.take);
    return o && (a.slot === undefined || o.slots?.includes(a.slot)) ? a : { reactor: t.id, take: null };
  }
  if (a === null || !can) return null;
  throw new Pause({ reactor: t.id, ...q, options });
}
// Legendary Resistance (docs/specs/legendary.md, Decision 6): the one question that is asked of the DM for the DM's own creature, because the brief asks
// for a choice and not a note. As `ask`, but there need be no player who owns the creature: its controller answers (`react`: control), which for a monster
// is the DM. null where the action cannot stop (no copy was taken); the caller then falls back to its note (Decision 7).
export function askDM(s, t, q, options) {
  const a = recorded(t, q.trigger, !!RUN?.canPause);
  if (a) {
    const o = a.reactor === t.id && options.find((x) => x.reaction === a.take);
    return o ? a : { reactor: t.id, take: null };
  }
  if (a === null || !RUN?.canPause) return null;
  throw new Pause({ reactor: t.id, ...q, options });
}
// A creature whose instruction is to ask, where nothing can be asked: the DM alone is told, and decides by hand. A hero, or a hero's companion, not asked because someone is set aside is
// told as the DM needs it (#2271): who was not asked and why, and what to do by hand. `hit` (resolve.js `reactToHit`): what it would have done to this hit (`would`), what to take back
// (`undo`), the slot it would have been cast with (`slot`, 0 a free use) and what lasts after (`after`).
export function tellDM(t, r, what, ev, hit = null) {
  const aside = asideHero(FOUND, t);      // (the game as the action found it, for a companion's master: nothing an action does sets anyone aside before it asks)
  let text = `${what} ${t.name}'s instruction for ${r.name} is to ask the DM: if you want it taken, apply it by hand and mark ${t.name}'s Reaction used.`;
  if (aside) {
    const why = aside.id === t.id ? `${t.name} is set aside` : `${aside.name}, ${t.name}'s master, is set aside`;
    const spends = r.kind === 'spell' ? (hit?.slot === 0 ? `a free use of ${r.name}` : hit?.slot ? `a level ${hit.slot} spell slot` : 'a spell slot')
      : r.on === 'damaged' && (r.reaction?.cut !== undefined || r.reaction?.effects !== undefined) ? `a use of ${r.name}` : null;
    text = `${what} Nobody was asked about ${r.name}: ${why}.${hit?.would ?? ''} To use it by hand, ${hit?.undo ?? 'apply what it does'}, and count ${spends ? `${spends} and ` : ''}${t.name}'s Reaction as spent.${hit?.after ?? ''}`;
  }
  ev.push({ type: 'manual', actor: t.id, name: r.name, partial: true, text });
}
// The hero whose being set aside means `t` is not asked (`setAside`): `t`, or its master; a creature a player runs, or a party character nobody has claimed. Else null (the DM's own).
export const asideHero = (s, t) => { const a = setAside(s, t); return a && (ownerOf(s, a) || heroOfNobody(s, a)) ? a : null; };

// ---------- whether a creature can act ----------

// Why this creature can't take an action/bonus action right now ('' if it can).
// The extra action a lasting effect gives (Haste: `extraAction`, a part `{ target, extra: [kinds] }`; docs/specs/rules-expansion.md, build notes #1066). It is worked out when asked, not added to
// `budget.action`: one is left on the creature's own turn while it has such a part and `budget.extraUsed` is not set (the budget is made afresh each turn, so an unused one is lost; one given by a
// cast in the creature's own turn is there at once, and ends with the effect). Only the kinds the part names may use it: the Attack action (one attack), Dash, Disengage, Hide, Utilize.
export function extraLeft(s, e, kind) {
  const b = s.encounter?.budget;
  if (!b || b.extraUsed || !kind || !up(e) || current(s) !== e.id) return false;
  return effectsOf(s).some((fx) => fx.parts.some((p) => !p.ended && p.target === e.id && Array.isArray(p.extra) && p.extra.includes(kind)));
}
// Spend the action for `kind`: Dash, Disengage, Hide and Utilize use the extra action first (it can be used for nothing else); the Attack action uses the main action first, since the extra one
// has no Extra Attack (the extra Attack action makes one attack only). True if it was the extra action.
export function payAction(s, e, kind) {
  const b = s.encounter.budget;
  if (kind === 'attack' ? b.action < 1 : extraLeft(s, e, kind)) { b.extraUsed = true; return true; }
  b.action--;
  return false;
}
export function blocked(s, e, time = 'action', kind = null) {
  if (!up(e)) return `${e.name} is down.`;
  const stopped = incapacitatedBy(e);
  if (stopped) return `${e.name} is ${stopped} and can't act.`;
  if (!s.encounter) return '';
  if (!inFight(s, e.id)) return `${e.name} is outside the battle. Move into the arena to join.`;
  if (current(s) !== e.id) return `It isn't ${e.name}'s turn.`;
  const bar = (time === 'action' || time === 'bonus') && actBar(s, e);
  if (bar) return `${e.name} can't take an action or a Bonus Action: ${bar.name}.`;
  if (time && s.encounter.budget[time] < 1 && !(time === 'action' && extraLeft(s, e, kind))) return `${e.name} has already used ${time === 'bonus' ? 'a Bonus Action' : 'an action'} this turn.`;
  return '';
}
// Befuddlement ("can't cast spells or take the Magic action"): refuses a Magic action that is not a cast, before anything is spent. Only `castBar`; Rage's `noSpells` does not bar it (docs/specs/rules-expansion.md, T156(1)).
export function magicBar(s, e, spell = false) {
  const fx = castBar(s, e);
  if (fx) fail(spell ? `${e.name} can't cast spells: ${fx.name}.` : `${e.name} can't take the Magic action: ${fx.name}.`);
}
export const need = (s, e, time, kind = null) => { const why = blocked(s, e, time, kind); if (why) fail(why); };
// Refuse if a condition stops this creature acting at all, in or out of a fight.
export const able = (e) => { const by = incapacitatedBy(e); if (by) fail(`${e.name} is ${by} and can't act.`); };

// The Bonus Actions this creature may take Dash, Disengage or Hide as: its own (`bonusActs`, Cunning Action) and every kind a live lasting effect lends it (`bonusAct`, a part `{ target, bonusActs: [kinds] }`;
// Conjure Woodland Beings; docs/specs/rules-expansion.md, build notes #1099). Worked out when asked, never stored on the creature, so it ends with the effect however that ends. `s` may be null.
export function bonusActsOf(s, e) {
  const own = e.bonusActs ?? [];
  if (!s?.effects) return own;
  const lent = effectsOf(s).flatMap((fx) => fx.parts.filter((p) => !p.ended && p.target === e.id && Array.isArray(p.bonusActs)).flatMap((p) => p.bonusActs));
  return lent.length ? [...new Set([...own, ...lent])] : own;
}
// Which part of a turn Dash, Disengage or Hide takes: a Bonus Action when asked for (`a.bonus`) by a
// creature that may (Cunning Action, `bonusActs`); Nimble Escape makes Disengage and Hide one always.
export function actTime(e, kind, a, s = null) {
  const nimble = !!e.features?.nimbleEscape && kind !== 'dash';
  if (a.bonus) { (nimble || bonusActsOf(s, e).includes(kind)) || fail(`${e.name} can't take that as a Bonus Action.`); return 'bonus'; }
  return nimble ? 'bonus' : 'action';
}
// Fleet Step (`fleet: { of }`): the feature it names (Step of the Wind) taken without a Bonus Action,
// on the creature's turn in a fight, once a turn, after a Bonus Action that was not that feature.
// `used:<feature>:<id>` marks that feature taken with a Bonus Action this turn.
export const fleetOf = (e) => { const f = (e.feats ?? []).find((x) => x.fleet); return f && featOf(e, f.fleet.of) ? f.fleet.of : null; };
export function fleetFree(s, e, id) {
  const enc = s.encounter;
  if (!enc || current(s) !== e.id || enc.budget.bonus > 0 || fleetOf(e) !== id) return false;
  return !enc.flags[`used:${id}:${e.id}`] && !enc.flags[`fleet:${e.id}`];
}
export const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

// ---------- companions (docs/specs/companions.md) ----------

// At most this many creatures bonded to one master, however they were bonded: the DM's `bond` and a spell's
// `summon` (companions.js, casting.js) alike (owner's question 7; amendment A4). It is the number the content linter lets one
// summon step make (schema.js, SUMMON_MOST), so no step makes more than a master may have.
export const BOND_MAX = SUMMON_MOST;
// A husk left by an unseen vanish (resolve.js, vanishUnseen) has no bond; one kept from before stage C2 is passed by too.
export const companionsOf = (s, id) => Object.values(s.entities).filter((x) => x.bond?.to === id && !x.vanished);
// Refused, with the one text for it, unless master `m` has room for `n` more companions. A dead companion does not count
// (any kind: a Zombie or a pet that dies keeps its bond, `at0: 'dies'`, so the DM can bring it back with `setHp`; review
// of #341). Only the cap skips them: they are still `m`'s companions everywhere else.
// A familiar in its master's pocket dimension (stage C5c) still counts: it is still the master's, only not on the map.
export function roomForCompanions(s, m, n = 1) {
  companionsOf(s, m.id).filter((x) => !x.dead).length + pocketOf(m).length + n <= BOND_MAX || fail(`${m.name} can have at most ${BOND_MAX} companions.`);
}
// The familiars a master has dismissed to a pocket dimension (Decision 6; stage C5c): out of `state.entities`, kept
// on the master as `pocket = { [id]: record }`, so nothing on the map, in sight or in the fight sees them. Only the
// master's own keys, in the order they were put there.
export const pocketOf = (m) => (m?.pocket && typeof m.pocket === 'object' && !Array.isArray(m.pocket) ? Object.keys(m.pocket).map((k) => m.pocket[k]) : []);

// What derive() needs to know of the table to count Hit Points: a rolled table counts the rolls kept on a sheet (hitpoints.js), a fixed one ignores them.
export const hpOpts = (s) => ({ hp: s?.settings?.hpMethod === 'rolled' ? 'rolled' : 'fixed' });
