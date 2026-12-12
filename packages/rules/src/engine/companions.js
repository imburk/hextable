// Companions (engine.js; docs/specs/companions.md, stage C1): a creature bound to another, its master.
// The bond is a field on the bonded creature, `bond: { to, kind, turn, orders, at0, ... }`; the bonded
// creature has no `owner` of its own, and whoever plays its master plays it (shared.js, ownerOf and
// control). How a bond ends is in resolve.js (vanish, settleBonds).
//
// Built here: the DM's `bond` action (pets, hirelings' mounts, a foe's familiar), `companion { auto }`, the
// master's before or after choice (`companionOrder`, A1) and `command` (stage C5a, amendment A2: who plays a
// commanded creature is in shared.js, ownerOf, control and the lock; the command is taken up at the start of the
// creature's turn, resolve.js), and a familiar's `dismiss` and `recall` with its pocket dimension (stage C5c; the pocket
// itself is in resolve.js, pocket and unpocket). Bonds made by spells (`fx`, `source`, `ends`, `leash`) come from the summon step;
// a turn of none (C10, the Unseen Servant) is made by a spell only: the DM's bond refuses it. A turn straight after the
// master's (stage C2) is kept in the fight order (world.js, initiativeSort and followMasters).
import { BOND_MAX, companionsOf, current, ent, control, fail, fillMove, ft, inFight, magicBar, need, pocketOf, roomForCompanions, RuleError, up } from './shared.js';
import { arrival, followMasters, lookAround, nearestFloorNote, placeCreature, sentFor, sentMap, unfollow } from './world.js';
import { unknown } from '../vision.js';
import { apart, footprint, FT, gap } from '../space.js';
import { effectsOf, endEffect, turnKey } from '../durations.js';
import { canSee, hiddenFrom } from '../sight.js';
import { gridOf, col } from '../grid.js';
import { KIT, pocket, unpocket, unpocketForever, vanish } from './resolve.js';
import { DOMINATED_STANDING, sharedText } from './companionsteps.js';
import { sentSpace, teleportSpot } from './casting.js';
import { SPELLS } from '../content/index.js';
import { incapacitatedBy } from '../modifiers.js';
import { canReact } from '../reactions.js';

// What a companion is (Decision 1). A DM's bond is a `pet` unless the DM says otherwise.
export const BOND_KINDS = ['familiar', 'steed', 'summon', 'undead', 'object', 'servant', 'pet'];
export const BOND_TURNS = ['own', 'after', 'none'];
export const BOND_ORDERS = ['free', 'command'];
export const BOND_AT0 = ['vanish', 'dies'];
// Whether a companion whose turn is on its master's count acts straight after the master (the default) or straight
// before it: the master's player's choice, per round (A1; owner's answer to question 3).
export const BOND_SIDES = ['after', 'before'];
// What 0 Hit Points does by default: the SRD's familiar, steed, spirits, servant and animated object
// disappear; undead and ordinary animals die (Decision 4). The DM may say otherwise (`at0`).
const AT0_BY_KIND = { familiar: 'vanish', steed: 'vanish', summon: 'vanish', servant: 'vanish', object: 'vanish', undead: 'dies', pet: 'dies' };
// The space a command's `to` names (`bond.teleport`): one creature, one that teleports, not on the turn it appeared, a space the master can see
// that `teleportSpot` accepts for it (within its feet of the creature, room, unoccupied by any creature known of). Fails before anything changes.
// A player's space is judged on what players are sent alone, as a caster's own teleport is (`teleportSpot` with `told`; DEBT W105, #1436): the surface a tap is read at, the room the creature needs and
// the master's sight of the space are asked of the map as players are sent it (`sentMap` with its walls). A floor or a wall players are not sent in or about the space named, or across the master's
// line to it, is no refusal: the creature arrives as named (one that does not fly, left in the air, drops to the ground players are sent: `drop`), and a sentence for the DM alone is put in `told`.
function commandSpot(s, m, list, to, ctx, told) {
  list.length === 1 || fail('A teleport moves one creature: name it alone.');
  const e = list[0], feet = e.bond.teleport, player = ctx.role !== 'dm';
  Number.isInteger(feet) || fail(`${e.name} does not teleport.`);
  !(e.bond.commanded?.first && e.bond.commanded.at === turnKey(s)) || fail(`${e.name} has only just appeared: it teleports on a later turn.`);
  const at = teleportSpot(s, e, { teleport: feet }, to, e.name, player, player ? told : null);
  const seen = player ? { ...s, map: sentMap(s, true) } : s, spot = { pos: { q: at.q, r: at.r, z: at.z }, size: e.size, cond: {}, side: e.side };
  canSee(seen, m, spot) !== 'no' || fail(`${m.name} can't see that space.`);
  if (seen !== s && canSee(s, m, spot) === 'no') told.push(`${e.name}: ${m.name} has no sight of the space it was sent to, for something the party has not made out (a wall, a floor or ground of another level) is in the way. The engine teleported it there as named so that the players learn nothing; the DM settles where it ends up.`);
  return at;
}
const FIELDS = ['kind', 'turn', 'orders', 'at0', 'noAttack'];

// A familiar comes back from its pocket dimension within this many feet of its master (SRD Find Familiar).
export const RECALL_FEET = 30;
// A familiar the pocket dimension takes: a companion of kind `familiar` that a spell made (`bond.source`: Find Familiar,
// and the features that cast it). One the DM bonded (the Vampire Familiar, a pet) is not: no spell gives it a pocket.
const familiar = (e) => e?.bond?.kind === 'familiar' && typeof e.bond.source === 'string';
// Whether master `m` knows of creature `o` (as casting.js reads it for a summon's space): a creature it does not know of
// does not stop a space, so that refusing does not tell a player it is there.
const knownTo = (s, m, o) => !hiddenFrom(o, m) && !(m.side === 'party' && (o.hidden || unknown(s, o)));
// The companion `id` of master `m`, on the map or in its pocket dimension, checked as `companionOrder` and `command` check
// theirs: only the creatures' own ids; to a player a creature the party does not know of, or one in a pocket that is not
// this master's, is no creature at all (engine.js does not walk `id`), and any it knows of that is not this master's is
// "not its companion", so a foe's bond is never told. The DM is told which.
function companionNamed(s, m, id, ctx) {
  typeof id === 'string' || fail('Name the companion ({ id }).');
  if (!Object.hasOwn(s.entities, id)) {
    const p = m.pocket && typeof m.pocket === 'object' && !Array.isArray(m.pocket) && Object.hasOwn(m.pocket, id) ? m.pocket[id] : null;
    return p ?? fail('No such creature.');
  }
  const e = s.entities[id];
  ctx.role === 'dm' || !unknown(s, e) || fail('No such creature.');
  if (ctx.role !== 'dm' && e.bond?.to !== m.id) fail(`${e.name} is not ${m.name}'s companion.`);
  e.bond || fail(`${e.name} is no one's companion.`);
  e.bond.to === m.id || fail(`${e.name} is not ${m.name}'s companion.`);
  !e.dead || fail(`${e.name} is dead.`);
  return e;
}
// A familiar the party cannot see, in the middle of a fight, is not sent to the pocket dimension or brought back from it
// (review of #343, M1). Its going or coming would change the turns players are told of (an unseen creature's turn is a
// `{ turn, someone }` to them, and recalling it rolls its Initiative), so they would learn that something unseen stopped or
// started acting, and the engine cannot keep that from them: it refuses rather than pretend. Only the DM or the master's
// player can send it, and a party's familiar is never unseen, so a refusal tells no player anything. The DM does it outside
// the fight, or once the party can see it.
// Only a creature in the fight: one in its order, or, coming back (`joining`), one that will join it, in the arena.
function unseenInFight(s, e, what, joining = false) {
  if (!s.encounter || e.side === 'party' || !(joining ? !!s.encounter.arena[col(e.pos)] : inFight(s, e.id)) || !unknown(s, e)) return;
  fail(`${e.name} is out of the party's sight in this fight. The engine can't ${what} without the players noticing a turn more or fewer, so it does not: do it outside the fight, or once the party can see it.`);
}
// A Magic action (Decision 6: dismiss and recall). In a fight: the master's turn, with its action left, and not the extra
// action of Action Surge, which "can't be used for a Magic action" (features.js reads the same flags). Outside a fight it
// costs nothing, but the master must be up and able to act.
function magicAction(s, m) {
  magicBar(s, m);                                     // Befuddlement
  need(s, m, 'action');
  const enc = s.encounter;
  if (!enc) return;
  if (enc.flags[`surge:${m.id}`] && enc.flags[`magic:${m.id}`]) fail('The extra action from Action Surge can\'t be used for a Magic action.');
  enc.budget.action--;
  enc.flags[`magic:${m.id}`] = true;
}

// The cap and companionsOf live in shared.js, used by the DM's `bond` here and by a cast's summon (casting.js).
export { BOND_MAX, companionsOf } from './shared.js';

// `command { actor, ids: [one], reaction: true }` (#1697): "You can command the target to take a Reaction but must take your own Reaction to do so." Of one creature a Dominate spell holds, in a fight it is in, while its master is conscious and has
// a Reaction and it has its own. The engine spends both Reactions (`reactionUsed`) and tells the DM, who plays the creature's Reaction: the reaction machinery (reactions.js) answers a trigger from a creature's own standing instructions, and
// a Reaction another creature commands has none to read it by, so the engine does not pretend to run it (docs/DEBT.md, T405). Nothing changes if any of it is refused.
// Whether the creature still has its Reaction is judged as the commander's side can know it (#1703, DEBT T405 (8)): a player is never sent whether a foe has spent its Reaction (`reactionUsed`
// is not in a seen record), so a player's command to a thrall that is not the party's is not refused for that. It is refused only for what the party can see (dead, down, or a visible condition that
// Incapacitates it); one whose Reaction is already spent takes the command, the caster's Reaction is spent, and the DM alone is told that the creature had none left to take. The DM is refused as before.
function reactionCommand(s, a, m, list, ctx, ev) {
  a.reaction === true || fail('Command a Reaction with { reaction: true }, or leave `reaction` out.');
  (a.order === undefined && a.to === undefined) || fail('A command to take a Reaction carries no order and no teleport.');
  const e = list[0];
  (list.length === 1 && e.bond.dominated === true) || fail('Only a creature a Dominate spell holds is commanded to take a Reaction, one at a time.');
  s.encounter && inFight(s, e.id) || fail(`A Reaction is taken in a fight, and ${e.name} is not in this one.`);
  up(m) && !m.cond?.unconscious || fail(`${m.name} is unconscious: ${e.name} hears no command.`);
  canReact(m) || fail(`${m.name} has no Reaction left to spend on the command.`);
  const blind = ctx.role !== 'dm' && e.side !== 'party';
  canReact(blind ? { ...e, reactionUsed: false } : e) || fail(`${e.name} has no Reaction left to take.`);
  const spent = !!e.reactionUsed;
  m.reactionUsed = true;
  e.reactionUsed = true;
  const name = SPELLS[e.bond.source]?.name ?? 'Dominate';
  ev.push({ type: 'commanded', by: m.id, ids: [e.id], reaction: true });
  ev.push({ type: 'manual', actor: m.id, name, partial: true, text: spent
    ? `${m.name} spends its Reaction to command ${e.name} to take a Reaction, but ${e.name} had already spent its Reaction, so it takes none. The engine took the command (${m.name}'s player is not told whether a foe has its Reaction): ${e.name} does nothing for it.`
    : `${m.name} spends its Reaction to command ${e.name} to take a Reaction, and ${e.name}'s Reaction is spent. The engine does not run it: the DM plays ${e.name}'s Reaction as ${m.name} commanded.` });
}

export const handlers = {
  // { type: 'bond', actor, to, kind?, turn?, orders?, at0?, noAttack? }: the DM binds a creature to a
  // master, which then plays it (through its player, if it has one). It takes its master's side.
  // { type: 'bond', actor, to: null } frees it: it stays where it is, on the side it is on, the DM's.
  bond(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can bind a creature to another.');
    const e = ent(s, a.actor);
    if (a.to === null) {
      e.bond || fail(`${e.name} is no one's companion.`);
      FIELDS.every((k) => a[k] === undefined) || fail('A companion is freed with { to: null } and nothing else.');
      const from = e.bond.to;
      delete e.bond;
      ev.push({ type: 'unbonded', id: e.id, from });
      followMasters(s, true);                        // in a fight it keeps its place and its count (it does not roll again)
      return;
    }
    typeof a.to === 'string' || fail('Name its master ({ to: id }), or free it ({ to: null }).');
    const m = ent(s, a.to);
    m.id !== e.id || fail(`${e.name} can't be its own companion.`);
    e.kind !== 'pc' || fail(`${e.name} is a player's character and can't be a companion.`);
    !e.owner || fail(`${e.name} has a player of its own. Give it up first.`);
    !e.dead || fail(`${e.name} is dead.`);
    !m.dead || fail(`${m.name} is dead.`);
    !e.bond || fail(`${e.name} is already ${s.entities[e.bond.to]?.name ?? 'someone'}'s companion. Free it first ({ to: null }).`);
    !m.bond || fail(`${m.name} is a companion itself and can't have companions.`);
    (!companionsOf(s, e.id).length && !pocketOf(e).length) || fail(`${e.name} has companions of its own.`);
    roomForCompanions(s, m);
    const kind = a.kind ?? 'pet';
    BOND_KINDS.includes(kind) || fail(`A companion's kind can be: ${BOND_KINDS.join(', ')}.`);
    const turn = a.turn ?? 'own';
    BOND_TURNS.includes(turn) || fail(`A companion's turn can be: ${BOND_TURNS.join(', ')}.`);
    // A turn of none (C10) is a spell's: the servant's block gives it the Speed its commands move it by and the leash that ends it. A DM's
    // pet has neither, so the DM's bond refuses it. A turn after its master's is built (C2), and commands (C5a): a DM's
    // bond has no command range (`range` comes from a spell's step), so its master commands it at any distance.
    turn !== 'none' || fail('A companion can have a turn of its own or one straight after its master\'s: no turn at all is made by the Unseen Servant spell, and a DM\'s bond for it is not built yet.');
    const orders = a.orders ?? 'free';
    BOND_ORDERS.includes(orders) || fail(`A companion's orders can be: ${BOND_ORDERS.join(', ')}.`);
    const at0 = a.at0 ?? AT0_BY_KIND[kind];
    BOND_AT0.includes(at0) || fail('At 0 Hit Points a companion can: vanish, dies.');
    (a.noAttack === undefined || typeof a.noAttack === 'boolean') || fail('Say whether it can attack: { noAttack: true } or leave it out.');
    // "A companion fights on its master's side": it takes that side, but not in the middle of a fight it is in.
    const turned = e.side !== m.side;
    !turned || !inFight(s, e.id) || fail('A companion fights on its master\'s side, and a creature in the fight can\'t change sides.');
    // A party member is never hidden from the party (hidden-information.md, section 5).
    !turned || m.side !== 'party' || !e.hidden || fail(`${e.name} is hidden from the party. Reveal it first: a party member can't be hidden.`);
    if (turned) {
      if (e.follow) unfollow(s, e, ev);
      for (const x of Object.values(s.entities)) if (x.follow === e.id) unfollow(s, x, ev);
      e.side = m.side;
    }
    e.bond = { to: m.id, kind, fx: null, turn, orders, at0, ends: [], ...(a.noAttack ? { noAttack: true } : {}), commanded: null, auto: false };
    ev.push({ type: 'bonded', id: e.id, to: m.id, kind, ...(turned ? { side: e.side } : {}) });
    followMasters(s, true);                          // in a fight, a turn after its master's: behind it now if that is safe, else from the next round
    if (turned && e.side === 'party') lookAround(s, ev, [e]);      // what a party member sees, the party sees
  },

  // { type: 'companionOrder', actor, id, order }: the master's player (or the DM) chooses whether the companion `id`
  // acts straight after its master `actor` or straight before it (A1; Find Steed "shares your Initiative count").
  // In a fight the choice waits in `bond.orderNext` and takes effect at the start of the next round (resolve.js,
  // takeUpOrders), never in the middle of one; outside a fight it is `bond.order` at once. A ridden steed (C6) has no
  // place of its own, so its choice waits until it has one. A companion that rolls its own Initiative has no master's
  // count to act beside, and is refused rather than keep a choice the engine would not play.
  companionOrder(s, a, ctx, ev) {
    const m = ent(s, a.actor); control(s, m, ctx);
    typeof a.id === 'string' || fail('Name the companion ({ id }).');
    // Only the creatures' own ids: a name such as `constructor` is no creature (and is not looked up on the prototype).
    const e = Object.hasOwn(s.entities, a.id) ? s.entities[a.id] : fail('No such creature.');
    // To a player a creature the party does not know of is no creature at all (as engine.js does for `actor`): `id`
    // is not one of the fields it walks, since other actions use it for other things.
    ctx.role === 'dm' || !unknown(s, e) || fail('No such creature.');
    // A player is told only that it is not this master's companion, whether it has no bond or another's: a foe's bond
    // is never told to players (Decision 10; review of #335, M1). The DM is told which.
    if (ctx.role !== 'dm' && e.bond?.to !== m.id) fail(`${e.name} is not ${m.name}'s companion.`);
    e.bond || fail(`${e.name} is no one's companion.`);
    e.bond.to === m.id || fail(`${e.name} is not ${m.name}'s companion.`);
    BOND_SIDES.includes(a.order) || fail(`A companion acts straight after its master or straight before it: { order: 'after' } or { order: 'before' }.`);
    e.bond.turn !== 'own' || fail(`${e.name} rolls its own Initiative, so it has no place beside ${m.name}'s.`);
    const now = e.bond.order ?? 'after', fight = !!s.encounter;
    if (!fight) { e.bond.order = a.order; delete e.bond.orderNext; }
    else if (a.order === now) delete e.bond.orderNext;                 // back to what this round has: nothing waits
    else e.bond.orderNext = a.order;
    ev.push({ type: 'companionOrder', id: e.id, by: m.id, order: a.order, ...(fight ? { next: true } : {}) });
  },

  // { type: 'command', actor: masterId, ids: [companion ids], order?: text up to 80 characters | null }: the master
  // commands any number of its companions that take commands (`orders: 'command'`), as one Bonus Action in a fight
  // and for nothing outside one (Decision 6; SRD Animate Dead, Create Undead, Animate Objects). By the master's
  // controller or the DM. Each must be within its source's command range (`bond.range`, feet) of the master.
  // Each gets `bond.commanded = { order, at }` (`at` the master's turn, null outside the fight): its next turn in
  // this fight is its master's player's (A2; resolve.js takes it up at that turn's start). `order` given is the
  // order that stands after it (`bond.standing`), which the DM plays it on when it is not commanded; `null` clears
  // it, so it Dodges again; left out, the standing order is unchanged and the command is for the one turn.
  command(s, a, ctx, ev) {
    const m = ent(s, a.actor); control(s, m, ctx);
    (Array.isArray(a.ids) && a.ids.length > 0 && a.ids.length <= BOND_MAX && a.ids.every((x) => typeof x === 'string') && new Set(a.ids).size === a.ids.length)
      || fail('Name the creatures to command, each once ({ ids: [...] }).');
    const order = a.order;
    // Words: trimmed, then 1 to 80 characters, with no control characters (no newlines): they are stored and shown to the party.
    (order === undefined || order === null || (typeof order === 'string' && order.trim() && order.trim().length <= 80 && !/[\u0000-\u001f\u007f-\u009f]/.test(order.trim())))
      || fail('An order is words of up to 80 characters on one line ({ order: \'guard the door\' }), or null to clear the one that stands.');
    const list = a.ids.map((id) => {
      // Only the creatures' own ids. To a player a creature the party does not know of is no creature at all (engine.js
      // also checks `ids`), and any it knows of that is not this master's is "not its companion", so a foe's bond is never told.
      const e = Object.hasOwn(s.entities, id) ? s.entities[id] : fail('No such creature.');
      ctx.role === 'dm' || !unknown(s, e) || fail('No such creature.');
      if (ctx.role !== 'dm' && e.bond?.to !== m.id) fail(`${e.name} is not ${m.name}'s companion.`);
      e.bond || fail(`${e.name} is no one's companion.`);
      e.bond.to === m.id || fail(`${e.name} is not ${m.name}'s companion.`);
      e.bond.orders === 'command' || fail(`${e.name} takes no commands: it is played freely.`);
      !e.dead || fail(`${e.name} is dead.`);
      // A range is a number of feet; none (a DM's bond) is any distance. Anything else is refused, never taken as no range.
      const range = e.bond.range, d = apart(s, m, e);
      (range === undefined || range === null || (typeof range === 'number' && Number.isFinite(range) && range >= 0)) || fail(`${e.name}'s command range is not a number of feet.`);
      (typeof range !== 'number' || d * FT <= range) || fail(`${e.name} is ${ft(d)} from ${m.name}. A command reaches ${range} ft.`);
      return e;
    });
    // `to`: a teleport as part of the command (`bond.teleport`; docs/specs/companions.md, the Conjure Fey amendment). Checked now, before anything is spent.
    const unsentAt = [];      // a player's teleport to a space where something players are not sent would have refused it: told to the DM alone (DEBT W105, #1436)
    const tpTo = a.to === undefined ? null : commandSpot(s, m, list, a.to, ctx, unsentAt);
    // A creature a Dominate spell holds (`bond.dominated`, #1697; docs/specs/companions.md, "Amendment: Dominate ..."): "On your turn, you can use this link to issue commands to the target (no action required)", while its caster is conscious.
    // It costs nothing, but in a fight it is given on the master's own turn, as the spell says. A command to take a Reaction (`reaction: true`) is the master's Reaction and is judged on its own, below.
    const thralls = list.filter((e) => e.bond.dominated === true);
    if (a.reaction !== undefined) return reactionCommand(s, a, m, list, ctx, ev);
    if (thralls.length) {
      up(m) && !m.cond?.unconscious || fail(`${m.name} is unconscious: ${thralls[0].name} hears no command.`);
      !s.encounter || current(s) === m.id || fail(`${m.name} commands ${thralls[0].name} on its own turn, through the spell's telepathic link.`);
    }
    // A Bonus Action in a fight: on the master's turn, with one left. Outside a fight it costs nothing, but the master
    // must be up and able to act.
    // `cost: 'magic'` (the Mage Hand): a Magic action; a creature a Dominate spell holds, nothing; any other, a Bonus Action. A command for both costs both.
    const magic = list.some((e) => e.bond.cost === 'magic'), bonus = list.some((e) => e.bond.cost !== 'magic' && e.bond.cost !== 'free');
    if (bonus) need(s, m, 'bonus');
    if (magic) magicAction(s, m);
    if (bonus && s.encounter) s.encounter.budget.bonus--;
    const at = s.encounter ? turnKey(s) : null, text = typeof order === 'string' ? order.trim() : order;
    if (tpTo) {
      const spell = SPELLS[list[0].bond.source]?.name ?? 'Teleport';
      KIT.teleport(s, list[0], { name: spell, said: 'was teleported into' }, tpTo, ev, false);
      for (const text of unsentAt) ev.push({ type: 'manual', actor: null, name: spell, partial: true, text });
    }
    // A command without `to` replaces `bond.commanded` and drops `first`; a second command on the turn the creature appeared needs a second Bonus Action, which no one has.
    for (const e of list) {
      e.bond.commanded = { order: text ?? null, at };
      if (order !== undefined) e.bond.standing = text ?? (e.bond.dominated === true ? DOMINATED_STANDING : null);      // a dominated creature with no order stands on its own ways, never on the Dodge
      // A creature with no turn of its own (C10) moves by the command alone, and handles one object (`use`) once.
      if (e.bond.turn === 'none') fillMove(s, e);
    }
    ev.push({ type: 'commanded', by: m.id, ids: list.map((e) => e.id), ...(order !== undefined ? { order: text } : {}) });
  },

  // { type: 'dismiss', actor: masterId, id, forever?: true } (Decision 6; stage C5c). A familiar (a companion of kind
  // `familiar` made by a spell: Find Familiar) is dismissed as a Magic action, temporarily to a pocket dimension (out of the
  // map, the sight and the fight, kept on its master: resolve.js, pocket) or, with `forever`, for good (it vanishes,
  // `dismissed`); one already in the pocket may be dismissed forever from there. Any other companion is dismissed only
  // where its spell lets its caster end it: one kept by a lasting effect of the master's that needs Concentration, which
  // the master may end at any time and with no action (SRD Concentration), so that effect ends (as `endEffect`) and the
  // creature with it. Anything else is refused: the SRD gives Find Steed or Animate Dead no way to send it away (the DM's
  // `bond { to: null }` frees one). By the master's controller or the DM.
  dismiss(s, a, ctx, ev) {
    const m = ent(s, a.actor); control(s, m, ctx);
    const e = companionNamed(s, m, a.id, ctx), held = !Object.hasOwn(s.entities, e.id);
    (a.forever === undefined || a.forever === true) || fail('Dismiss it for good with { forever: true }, or leave `forever` out.');
    if (!familiar(e)) {
      a.forever === undefined || fail(`Only a familiar is dismissed forever or to a pocket dimension; ${e.name} goes when its spell ends.`);
      // A spell with a duration that its caster may end (SRD Spells, Duration): Concentration, ended at any time with no
      // action; or a time span, dismissed with no action required by a caster who is not Incapacitated. An Instantaneous
      // spell (Find Steed, Animate Dead: its 24 hours of control are the engine's effect, not the spell's duration) is not.
      const fx = e.bond.fx ? effectsOf(s).find((x) => x.id === e.bond.fx) ?? null : null, sp = SPELLS[fx?.spell ?? e.bond.source];
      // Each reason it can't be, in its own words.
      if (!fx && typeof e.bond.source !== 'string') fail(`${e.name} was bonded by the DM, and no spell keeps it, so there is nothing to dismiss. The DM frees it with bond { to: null }.`);
      if (!fx && sp?.def.duration === 'instant') fail(`${e.name} can't be dismissed: ${sp.name} is instantaneous, so it does not end when ${m.name} wishes.`);
      fx || fail(`${e.name} can't be dismissed: nothing that lasts keeps it now. The DM frees it with bond { to: null }.`);
      fx.source === m.id || fail(`${e.name} is kept by ${fx.name}, which is not ${m.name}'s to dismiss.`);
      (fx.conc || (!!sp && sp.def.duration !== 'instant' && !fx.bound)) || fail(`${e.name} can't be dismissed: ${sp?.name ?? fx.name} is instantaneous, so it does not end when ${m.name} wishes.`);
      if (!fx.conc) { const by = incapacitatedBy(m); !by || fail(`${m.name} is ${by}, and a spell is dismissed only by a caster who isn't Incapacitated.`); }
      // Ending the effect ends every creature it keeps: none of them may be one the party can't see in the fight (M1).
      for (const pt of fx.parts) if (pt.summon && !pt.ended && Object.hasOwn(s.entities, pt.target)) unseenInFight(s, s.entities[pt.target], 'end it');
      endEffect(s, ev, fx, `${m.name} dismissed ${e.name}`);
      return;                                        // settleBonds vanishes it (`ended`) after the action
    }
    if (held && a.forever !== true) fail(`${e.name} is already in a pocket dimension.`);
    // On the map, in a fight, out of the party's sight: refused (review of #343, M1; see unseenInFight).
    if (!held) unseenInFight(s, e, 'send it away');
    // The DM may release a familiar from the pocket of a master who can't act (dead, at 0 Hit Points, Incapacitated): with
    // no one to recall it, it is otherwise stuck there, and the DM's `remove` of the master is refused while it is
    // (review of #343, M-1). It costs the master nothing. A player still can't: that is the master's Magic action.
    const release = ctx.role === 'dm' && held && a.forever === true && (!up(m) || !!incapacitatedBy(m));
    if (!release) magicAction(s, m);
    if (held) unpocketForever(s, m, e.id, ev);
    else if (a.forever === true) vanish(s, e, 'dismissed', ev);
    else pocket(s, m, e, ev);
  },

  // { type: 'recall', actor: masterId, id, at: { q, r, z? } } (Decision 6; stage C5c): a Magic action, the familiar `id` back
  // from its master's pocket dimension into an unoccupied space within 30 ft of the master (SRD Find Familiar), with the
  // same id and Hit Points (resolve.js, unpocket). The space is checked as a summon's is (casting.js, summonFor): a player
  // names a place the party has seen; the familiar fits there; nothing the master knows of stands there (a creature it
  // does not know of does not stop it: the familiar comes back into that space, sharing it, and the DM alone is told);
  // in a fight, inside the arena. No sight is needed: the SRD says only "within 30 feet of you".
  recall(s, a, ctx, ev) {
    const m = ent(s, a.actor); control(s, m, ctx);
    typeof a.id === 'string' || fail('Name the familiar ({ id }).');
    const p = m.pocket && typeof m.pocket === 'object' && !Array.isArray(m.pocket) && Object.hasOwn(m.pocket, a.id) ? m.pocket[a.id] : null;
    // Its id is no one else's in the meantime (ids come from `seq`, so it never is; checked all the same).
    if (p && Object.hasOwn(s.entities, a.id)) fail(`${s.entities[a.id].name} already has that id: ${p.name} can't come back. The DM's to sort out.`);
    if (!p) {
      // Not in this master's pocket: answered as `dismiss` answers a creature that is not its companion, so a foe's bond
      // or pocket is never told to a player.
      const e = companionNamed(s, m, a.id, ctx);
      fail(familiar(e) ? `${e.name} is not in a pocket dimension.` : `${e.name} is not a familiar in a pocket dimension.`);
    }
    const G = gridOf(s.map), player = ctx.role !== 'dm', want = a.at;
    (want && typeof want === 'object' && Number.isInteger(want.q) && Number.isInteger(want.r) && (want.z === undefined || Number.isFinite(want.z))) || fail(`Pick a space for ${p.name} within ${RECALL_FEET} ft.`);
    const flies = (p.speeds?.fly ?? 0) > 0, body = { size: p.size };
    // A place players are sent (casting.js `sentSpace`, as a summon's: DEBT T188, #1416), asked before anything there is judged: under the light rule a tile never made out is no place to name.
    // A player's space is judged on the tiles players are sent alone, as a summon's is since #1432 (`sentMap` with its walls; DEBT W105, #1436): where the familiar is put and the room it needs. A floor
    // players are not sent in the space named, over ground they are sent, is no refusal: it comes back as named, and where the real map would have refused it or put it elsewhere the DM alone is told.
    const seen = player ? { ...s, map: sentMap(s, true) } : s, opts = { air: flies, ignore: (o) => !knownTo(s, m, o) };
    if (player && !sentSpace(seen, body, want, flies)) fail(`Pick a place the party has seen for ${p.name}.`);
    let to = placeCreature(seen, body, want, opts);
    if (player && !sentFor(seen, body, to)) fail(`Pick a place the party has seen for ${p.name}.`);
    const d = gap(s, m.pos, to);
    d * FT <= RECALL_FEET || fail(`That is ${ft(d)} away. ${p.name} comes back within ${RECALL_FEET} ft of ${m.name}.`);
    if (inFight(s, m.id)) footprint(body, to, G).every((f) => s.encounter.arena[col(f)]) || fail('The arena is locked until the fight ends.');
    let unsent = false;
    if (seen !== s) {
      let real = null;
      try { real = placeCreature(s, body, want, opts); } catch (err) { if (!(err instanceof RuleError)) throw err; }      // a probe of the fit: geometry only, no die is rolled
      unsent = !real || real.q !== to.q || real.r !== to.r || real.z !== to.z || !sentFor(s, body, to);
    }
    // A creature the master did not know of stands there: the familiar shares its space, as a summon does and a teleport (`arrival`, DEBT W108, #1444), and the DM alone is told. Only one it
    // knows of (none can be: `placeCreature` refused it above) would send it to the nearest space where none it knows of stands.
    const { at: free, lurkers } = arrival(s, body, to, (o) => knownTo(s, m, o));
    // In a fight, where it would come back out of the party's sight: refused (review of #343, M1; see unseenInFight). Worked
    // out on a copy of the creatures with it in that space, so nothing changes.
    if (s.encounter && p.side !== 'party') {
      const probe = { ...s, entities: { ...s.entities, [p.id]: { ...p, pos: { ...(free ?? to), z: (free ?? to).z ?? 0 } } } };
      unseenInFight(probe, probe.entities[p.id], 'bring it back', true);
    }
    magicAction(s, m);
    if (!free) {
      ev.push({ type: 'manual', actor: m.id, name: p.name, partial: true, text: `The space named for ${p.name} is taken by a creature ${m.name} knows of, and the engine found no unoccupied space near it, so ${p.name} stays in the pocket dimension. The DM places it.` });
      return;
    }
    if (free !== to) ev.push({ type: 'manual', actor: m.id, name: p.name, partial: true, text: `A creature ${m.name} knows of stands in the space named for ${p.name}, so it appeared in the nearest unoccupied space.` });
    if (free !== to) nearestFloorNote(s, p, free, ev);                     // `nearestFree` read the room over the nearest space on what players are sent (DEBT W115, #1499)
    to = free;
    unpocket(s, m, a.id, to, ev);
    if (lurkers.length) ev.push({ type: 'manual', actor: m.id, name: p.name, partial: true, text: sharedText(`${p.name} came back`, lurkers, m) });
    if (unsent) ev.push({ type: 'manual', actor: null, name: p.name, partial: true, text: `${p.name} came back to the space named, where something the party has not made out (a floor or ground of another level) is in or about it. The engine put it there as named so that the players learn nothing; the DM settles where it ends up.` });
  },

  // { type: 'companion', actor, auto }: whether the engine's companion brain may play this companion's
  // turns (Decision 9; the brain is stage C7). By its controller or the DM.
  companion(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    e.bond || fail(`${e.name} is no one's companion.`);
    typeof a.auto === 'boolean' || fail('Say whether the engine plays it: { auto: true } or { auto: false }.');
    e.bond.auto = a.auto;
    ev.push({ type: 'companion', id: e.id, auto: a.auto });
  },
};
