// Rules engine. Pure game logic: no rendering, no network, no clock but the in-world one.
//
//   apply(state, action, ctx) -> { ok, error?, events }
//
// Everything that happens in the game goes through apply(). The engine validates the
// action against the rules, mutates state, and returns events. Renderers turn events
// into numbers or animations; the server broadcasts them; the timeline records them;
// an AI DM or AI character is just another caller of apply().
import { SPELLS } from './content/index.js';
import { noteManual, tidy } from './todo.js';
import { FT } from './space.js';
import { fightEndsScene } from './scenes.js';
import { bandChange } from './daylight.js';
import { remember, sightRule, unknown } from './vision.js';
import { BETWEEN_OK, mayAsk, opportunityAttack, WHILE_WAITING } from './reactions.js';
import { DiceError } from './rng.js';
import { control, controllerOf, current, DICE_FROM, DICE_ROLLER, fail, FOUND, homebrewBlock, homebrewCreatures, homebrewSources, ownerOf, Pause, RuleError, RUN, setFound, setRun, steering } from './engine/shared.js';
import { lookAround, mayBeHeavy } from './engine/world.js';
import { checkEvents, startWork, stopWork, WorkLimit } from './effects.js';
import { settleLamps } from './engine/lamps.js';
import { checkEnd, comeDown, fall, NotBattleMap, settleBonds, settleHolds } from './engine/resolve.js';
import { NO_WALK, staleCheck } from './places.js';
import { learn, translate } from './known.js';
import { learnShops, translateShops } from './shopids.js';
import { watch } from './engine/features.js';
import { settleSwitches } from './engine/sheets.js';
import { crossOver } from './engine/crossing.js';
import { handlers as movement } from './engine/movement.js';
import { handlers as attacks } from './engine/attacks.js';
import { handlers as casting } from './engine/casting.js';
import { handlers as features } from './engine/features.js';
import { handlers as characters } from './engine/characters.js';
import { handlers as rests } from './engine/rests.js';
import { handlers as dm } from './engine/dm.js';
import { handlers as companions } from './engine/companions.js';
import { handlers as travel } from './engine/travel.js';
import { handlers as journeys } from './engine/journeys.js';
import { handlers as atlasedit } from './engine/atlasedit.js';
import { handlers as trade, settleShops } from './engine/trade.js';
import { handlers as legendary, BETWEEN_REFUSAL, settleWindow } from './engine/legendary.js';
// What the engine exports lives in engine/ by domain (see CLAUDE.md, Engine layout); importers
// keep importing it from here.
export { ARENA_RADIUS, blocked, bonusActsOf, castAbilOf, clear, commandedNow, current, dying, EXPLORE_BUDGET, fallen, featOf, controllerOf, FLY_CEILING, hbId, homebrewBlock, hostile, inFight, living, mod, ownerOf, spellStats, steering, unblocked, up } from './engine/shared.js';
export { BOND_KINDS, BOND_MAX } from './engine/companions.js';   // companions (docs/specs/companions.md, C1)
export { vanish } from './engine/resolve.js';
export { presetSlots, SHAPES, SLOT_MAX, slotsFor, validFormation, validSlot } from './engine/world.js';   // formations (#303)
export { aimArea, aloft, areaHexes, areaTargets, CATCH_UP, contentName, creatureType, holdsOf, isPile, moveOptions, nearObject, NOTICE_FEET, objectName, objectShown, openContents, PILE_MAX, pileContents, pileOpen, SEARCH_FEET, shelledReach, targetsFor } from './engine/world.js';
export { GEAR_MAX, HAND_FEET, interactionOf, passTargets, pickUpsFor, wieldCost } from './engine/characters.js';
export { acBaseOf, acNow, acOf, acShown, checkBonus, knownCover, passive, rollMode } from './engine/rolls.js';
export { makeEntity } from './engine/sheets.js';
export { ENGAGE_RANGE } from './engine/movement.js';
export { actionSpent, attacksLeft, fromPool, partRefusal } from './engine/attacks.js';
export { teleportSpot } from './engine/casting.js';
export { HIDE_DC, hideProblem, itemUsesFor, scrollStats, usesFor } from './engine/features.js';
export { SETTINGS, SETTING_TEXT } from './engine/dm.js';
export { DAWN, dawnsBetween } from './engine/rests.js';
export { fightChoices } from './engine/travel.js';        // the "Fight here" chooser's data (docs/specs/travel.md, Decision 7)
export { AWAY, awayHow, NOT_BATTLE } from './engine/resolve.js';
export { TRAVEL_LIMITS } from './places.js';             // places of a world (docs/specs/travel.md, W2)
export { lineName, marketEnv, marketOfShop, placeProblem, TRADE_LIMITS } from './engine/trade.js';     // purses and shops (docs/specs/shops.md, P3)

export { FT };                       // feet per hex
export { opportunityAttack };

// Every action's handler, from the domain modules in engine/ (CLAUDE.md, Engine layout). An action
// type is defined in one module only: if two defined it, the later spread would win silently.
const handlers = buildHandlers([movement, attacks, casting, features, characters, rests, dm, companions, travel, journeys, atlasedit, trade, legendary, {
  // { type: 'react', prompt, take: reactionId | null, slot?, n?, mode? }: the answer to the reaction an action
  // is waiting on (`pending`; reactions.js). Given by the reacting creature's controller or the DM
  // (the DM's answer overrides). `prompt` is the number it was asked under, so an answer to an
  // older question is refused. `take: null` declines. `slot` picks the spell slot, from those offered.
  // The waiting action then runs again from where it began, with this answer and those before it,
  // and its events are this action's (it may stop again to ask another).
  //   { type: 'react', prompt, lapse: true }   the host's clock ran out (`ctx.host`, as for `roll` below; docs/specs/prompts.md, "A player who is away"): taken as "Let it stand", nothing
  // is spent, and `reactionAnswered` says `by: 'clock'`. Only a question put to a player (`n > 0`, and a player still has the creature) has a clock.
  react(s, a, ctx, ev) {
    const p = s.pending || fail('No reaction is waiting for an answer.');
    // Refused before anything about the question is read, so it tells a sender nothing of it.
    a.lapse === undefined || (a.lapse === true && ctx.role === 'dm' && ctx.host === true) || fail('Only the table\'s clock lets a question lapse.');
    // A question for dice is no reaction: refused in the words used when nothing waits, so that a player learns nothing of a question put to the DM about a creature of the DM's.
    p.ask?.kind !== 'dice' || fail('No reaction is waiting for an answer.');
    a.prompt === p.n || fail('That question has already been answered.');
    const t = s.entities[p.ask.reactor] || fail('No such creature.');
    control(s, t, ctx);
    if (a.lapse) {
      (p.n > 0 && ownerOf(s, t)) || fail('That question is the DM\'s to answer.');
      (a.take === undefined && a.slot === undefined && a.n === undefined && a.mode === undefined) || fail('A lapse takes nothing.');
    }
    let answer = { reactor: t.id, take: null };
    if (a.take !== null && a.take !== undefined) {
      const o = p.ask.options.find((x) => x.reaction === a.take) || fail(`${t.name} can't answer with that.`);
      if (a.slot !== undefined) (o.slots?.includes(a.slot)) || fail(o.slots ? `${o.name} can be cast ${o.slots.includes(0) ? 'with its free use (slot 0)' + (o.slots.some((l) => l > 0) ? ' or ' : '') : ''}${o.slots.some((l) => l > 0) ? `with a level ${o.slots.filter((l) => l > 0).join(', ')} slot` : ''}.` : `${o.name} uses no spell slot.`);
      // `n` and `mode` (docs/specs/on-hit.md, Decision 6): how many times an item's price is paid at a hit (Staff of Striking's charges), from the option's `counts`, and which of a
      // feature's modes is taken (Open Hand Technique), from its `modes`. Each is refused for an option without it; a mode must be named where the option has them. Both go into the
      // recorded answer, so the re-run reads them.
      if (a.n !== undefined) (o.counts?.includes(a.n)) || fail(o.counts ? `${o.name} takes ${o.counts.join(', ')} at a time.` : `${o.name} is taken once: leave out n.`);
      if (o.modes) (typeof a.mode === 'string' && o.modes.some((m) => m.id === a.mode)) || fail(`Choose what ${o.name} does: ${o.modes.map((m) => m.id).join(', ')}.`);
      else a.mode === undefined || fail(`${o.name} has no modes to choose from.`);
      answer = { reactor: t.id, take: o.reaction, ...(a.slot !== undefined ? { slot: a.slot } : {}), ...(a.n !== undefined ? { n: a.n } : {}), ...(a.mode !== undefined ? { mode: a.mode } : {}) };
    } else if (a.slot !== undefined) fail('A slot is chosen only with a reaction to take.');
    else if (a.n !== undefined || a.mode !== undefined) fail('A count or a mode is chosen only with something to take.');
    delete s.pending;
    // `trigger` on a lapse (#2338): the line that says the time ran out says whether a roll was let stand, and the player asked may be told after the question has gone.
    ev.push({ type: 'reactionAnswered', id: t.id, n: p.n, take: answer.take, by: a.lapse ? 'clock' : ctx.role === 'dm' ? 'dm' : 'player', ...(a.lapse ? { trigger: p.ask.trigger } : {}) });
    resume(s, p, answer, ctx, ev);
  },
  // Outside dice (docs/specs/outside-dice.md, Decision 4): the answer to a dice question (`pending.ask.kind === 'dice'`), from the roller's controller or the DM.
  //   { type: 'roll', prompt, faces: [int, ...], from }   the faces rolled, in the order of the question's `parts`; `from` says how they were got (DICE_FROM, or `roller:<name>`)
  //   { type: 'roll', prompt, game: true }                use the game's dice for this roll: the die the seed gave there, which nobody has seen
  //   { type: 'roll', prompt, lapse: true }               the host's clock ran out (`ctx.host`, set by the table server and never read from a message): `outsideLapse` says what then
  // `rolls` (a whole number) may go with the first two: how often a connected die reported a roll before the answer. Nothing else is read: a total, a hit or an amount sent with
  // an answer is ignored, and the engine works the outcome out from the faces. Everything is checked before anything changes, so a refused answer leaves the question as it was.
  roll(s, a, ctx, ev) {
    const p = s.pending?.ask?.kind === 'dice' ? s.pending : fail('No roll is waiting for dice.');
    const q = p.ask, t = Object.hasOwn(s.entities, q.roller) ? s.entities[q.roller] : fail('No such creature.'), dm = ctx.role === 'dm', by = dm ? 'dm' : 'player';
    // To a player, a question put to the DM about a creature of the DM's is not there: the answer is the one given when nothing waits, whatever number was guessed, and names nobody.
    dm || ownerOf(s, t) || fail('No roll is waiting for dice.');
    a.prompt === p.n || fail('That question has already been answered.');
    if (a.lapse === true) {
      (dm && ctx.host === true) || fail('Only the table\'s clock lets a roll lapse.');
      (a.faces === undefined && a.game === undefined) || fail('A lapse carries no dice.');
      q.to !== 'dm' || fail('That roll is the DM\'s to decide now.');
      if ((s.settings.outsideLapse ?? 'game') === 'dm') {
        // Handed to the DM: the question stays, with the same number and the same die behind it, and no clock.
        q.to = 'dm'; delete q.answer;
        ev.push({ type: 'diceLapsed', n: p.n, id: t.id, how: 'dm' });
        return;
      }
      delete s.pending;
      ev.push({ type: 'diceLapsed', n: p.n, id: t.id, how: 'game' });
      return resume(s, p, diceAnswer(q, { lapsed: 'timeout' }), ctx, ev);
    }
    dm || (typeof ctx.userId === 'string' && q.to === ctx.userId && ownerOf(s, t) === ctx.userId) || fail(q.to === 'dm' && ownerOf(s, t) === ctx.userId ? 'The DM will decide this roll.' : `${t.name} isn't yours to control.`);
    dm || !q.answer || fail('Your dice are sent: the DM decides.');
    const count = q.parts.reduce((n, x) => n + x.n, 0), sides = q.parts.flatMap((x) => Array(x.n).fill(x.sides));
    if (a.rolls !== undefined) (Number.isInteger(a.rolls) && a.rolls >= 0 && a.rolls <= 999) || fail('The count of rolls a die reported is a whole number from 0 to 999.');
    const rolls = a.rolls !== undefined ? { rolls: a.rolls } : {};
    if (a.game !== undefined) {
      (a.game === true && a.faces === undefined) || fail('Send the faces rolled, or ask for the game\'s dice: not both.');
      delete s.pending;
      ev.push({ type: 'diceAnswered', n: p.n, id: t.id, took: by, by, ...rolls });
      return resume(s, p, diceAnswer(q, { took: by }), ctx, ev);
    }
    (Array.isArray(a.faces) && a.faces.length === count) || fail(`This roll needs ${count} ${count === 1 ? 'die' : 'dice'}: ${q.parts.map((x) => `${x.n}d${x.sides}`).join(' + ')}.`);
    a.faces.forEach((f, i) => (Number.isInteger(f) && f >= 1 && f <= sides[i]) || fail(`A d${sides[i]} shows 1 to ${sides[i]}.`));
    const from = a.from;
    (typeof from === 'string' && (DICE_FROM.includes(from) || DICE_ROLLER.test(from))) || fail(`Say where the dice came from: ${DICE_FROM.join(', ')} or roller:<name>.`);
    dm || from !== 'dm' || fail('Only the DM enters dice as the DM.');
    const answer = { faces: [...a.faces], from, by };
    ev.push({ type: 'diceAnswered', n: p.n, id: t.id, from, by, ...rolls, ...(!dm && (s.settings.outsideCheck ?? 'none') === 'dm' ? { held: true } : {}) });
    // `outsideCheck: 'dm'`: a player's answer waits on the question for the DM's word (`diceOk`); the DM's own answer needs nobody's.
    if (!dm && (s.settings.outsideCheck ?? 'none') === 'dm') { q.answer = answer; return; }
    delete s.pending;
    resume(s, p, diceAnswer(q, answer), ctx, ev);
  },
  // The DM's word on a player's dice at a table set to `outsideCheck: 'dm'` (Decision 4): { type: 'diceOk', prompt, take: 'accept' | 'game' | 'again' }. Accept uses the faces
  // sent; `game` uses the game's dice instead; `again` clears the answer and keeps the question, with the same number and the same die behind it, so the player rolls again.
  diceOk(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM accepts or refuses a roll.');
    const p = s.pending?.ask?.kind === 'dice' ? s.pending : fail('No roll is waiting for dice.');
    a.prompt === p.n || fail('That question has already been answered.');
    const q = p.ask, held = q.answer || fail('No dice have been sent for that roll yet.');
    ['accept', 'game', 'again'].includes(a.take) || fail('Say what to do with the roll: accept, game or again.');
    if (a.take === 'again') {
      delete q.answer;
      ev.push({ type: 'diceAsked', id: q.roller, n: p.n, to: q.to, ask: structuredClone(q), again: true });
      return;
    }
    delete s.pending;
    resume(s, p, diceAnswer(q, a.take === 'accept' ? held : { took: 'dm' }), ctx, ev);
  },
}], ['movement', 'attacks', 'casting', 'features', 'characters', 'rests', 'dm', 'companions', 'travel', 'trade', 'engine']);

// An answer to a dice question as it is kept with the waiting action (`pending.answers`): who rolled, the sides asked for in order (so the re-run can tell that it still fits),
// the generation of the dice (engine/shared.js `tapDie`), whether the question followed up on the same roll, and either the faces with their source or why the game's dice stand.
const diceAnswer = (q, a) => ({ dice: { roller: q.roller, sides: q.parts.flatMap((x) => Array(x.n).fill(x.sides)), gen: q.gen ?? 0, ...(q.cont ? { cont: true } : {}), ...a } });

// The waiting action runs again from where it began, with this answer after those before it (`react`, `roll`, `diceOk`).
// The action is run again as the person who sent it, and stays theirs (`pending.ctx`). When the DM answers and that person no longer controls the creature the action
// is for (DEBT T330, #1600: a hero the server released after the answer is not given back by an undo of it, so nobody does, or another player now does), the re-run
// is still the player's, in role, user and translation of ids, so every branch that tells a player from the DM goes as it did; only `control` is told to let that one
// creature by (`standIn`, shared.js). Set here and nowhere else. A player's answer, an action the DM sent, and a sender who still has the creature run as before.
function resume(s, p, answer, ctx, ev) {
  const { action, ctx: was, answers } = p;
  const key = typeof action?.actor === 'string' ? action.actor : action?.id;
  const hero = ctx.role === 'dm' && was?.role !== 'dm' && typeof key === 'string' && Object.hasOwn(s.entities, key) ? s.entities[key] : null;
  const lost = hero && ownerOf(s, hero) !== was.userId && !(steering(s, hero) && ownerOf(s, steering(s, hero)) === was.userId);
  Object.assign(RUN, { action, ctx: was, answers: [...answers, answer], i: 0 });
  dispatch(s, action, lost ? { ...was, standIn: key } : was, ev);
}

// Builds the table of handlers, a Map keyed by action type: a lookup can then never find what every
// object has (`toString`, `constructor`, `__proto__`). Throws, naming both modules, if two modules
// define the same action type, so the later one cannot win silently.
export function buildHandlers(modules, names = modules.map((_, i) => `module ${i}`)) {
  const table = new Map(), from = new Map();
  modules.forEach((m, i) => {
    for (const [type, h] of Object.entries(m)) {
      if (table.has(type)) throw new Error(`Action "${type}" is defined in both ${from.get(type)} and ${names[i]}; an action type belongs to one module.`);
      table.set(type, h);
      from.set(type, names[i]);
    }
  });
  return table;
}

// Every action type the engine handles (history.js is tested to have a label for each).
export const ACTION_TYPES = [...handlers.keys()];

// Whatever has nothing under it and no way to stay up, falls. Run after every action, so that a
// flyer knocked Prone, a floor that gives way and a creature set down in mid-air all come out the same.
// `before`: the game as the action found it (the copy `apply` keeps to put back), for what `comeDown` asks of it.
function gravity(s, ev, before) {
  let any = false, mended = false;
  for (const x of Object.values(s.entities)) {
    // After a fall was taken back (below) a creature that fall had replaced is the copy's object, not the one listed when the pass began.
    const e = mended && Object.hasOwn(s.entities, x.id) ? s.entities[x.id] : x;
    // Where it comes down is resolve.js `comeDown`'s to say (#1452, DEBT T213): a creature the party knows of comes down on the floors players are sent, a body as well as one that falls, and a level they are
    // not sent does not hold up a creature they were told of as in the air; the DM alone is told, before the fall is rolled, so the note stays if the dice refuse. Others come down on the real map.
    const down = comeDown(s, e, ev, before);             // null: it stands, or stays up, or nothing at all is below it (the DM's to sort out)
    if (!down || e.dead) continue;
    const { feet, from } = down;
    // A fall whose dice `roll` refuses (a record that skipped the checker: a modifier on the damage the faller takes, say) is not the fault of the
    // action being settled, which may be anyone's and about anything, and refusing that action tells its player that some creature is there
    // (DEBT T189, #1422). So the fall is left to the DM: the game goes back to this moment (the creature on the surface under it, no dice thrown,
    // no damage, no event of the fall), a `manual` event for the DM alone (`partial`, view.js) says whose fall it was and gives the dice's own
    // words, and the action stands. This holds for every creature, not only the ones players are not sent: see the build note in
    // docs/specs/rules-expansion.md ("Build note: a fall the dice refuse"). The copy is taken only for a creature that does fall.
    const id = e.id, name = e.name, mark = ev.length, here = freeze(s, false);
    let who = e;
    try {
      fall(s, e, feet, ev, null, from, true);            // range and sight (Feather Fall) from where the fall began (DEBT W58(5), #819); the floors are read (`comeDown`)
      any = true;
    } catch (err) {
      if (!(err instanceof DiceError)) throw err;
      mend(s, here);
      mended = true;
      who = s.entities[id];
      ev.length = mark;
      // The note says where the creature is (#1516, DEBT T218 (1)). `comeDown` put it on the surface it comes down to before the copy was taken, so that is where the copy has it: `fell` feet down, which is
      // the distance rolled but for a creature the party does not know of over a floor players are not sent (its fall is rolled as far as the floor they are sent: `rolledOnSent`), and none at all for one
      // level with such a floor (DEBT T217: it stays where it is, and by the rules there was no fall). `comeDown`'s own note, kept before this one, says the rest.
      const fell = (from.z ?? 0) - (who.pos?.z ?? 0), far = fell === feet ? `${feet} feet` : `${fell} feet (rolled as a fall of ${feet} feet, as the note before this one says)`;
      const text = fell > 0
        ? `${name} fell ${far}, but the engine could not roll the fall: ${err.message} The engine has put ${name} on the surface below and dealt no damage. The DM works out the fall (1d6 bludgeoning damage for each 10 feet, up to 20d6, and Prone if that hurt) and mends the record that holds those dice.`
        : `The engine was to roll a fall of ${feet} feet for ${name}, which stays where it is (the note before this one says why), but the engine could not roll the fall: ${err.message} The engine has left ${name} where it is and dealt no damage, and by the rules there was no fall to work out. The DM mends the record that holds those dice.`;
      ev.push({ type: 'manual', actor: null, name: 'Falling', partial: true, text });
    }
    lookAround(s, ev, [who]);
  }
  if (any) checkEnd(s, ev);
}

// A fight, however it began, closes the window to change spells that a rest opened (docs/specs/spells-on-the-sheet.md, Decision 3).
function closeWindows(s) {
  if (s.encounter) for (const e of Object.values(s.entities)) if (e.respell !== undefined) delete e.respell;
}

// The clock moved into another band of the day while a place lit by the hour is in play: the table is told (daylight.js; docs/specs/travel.md, Decision 14).
function nightfall(s, ev, from) {
  const told = bandChange(s, from);
  if (told) ev.push(told);
}

// After every action under the los and light rules: whatever region the party now has in sight is
// revealed, and what it makes out is remembered (vision.js).
function look(s, ev) {
  if (sightRule(s) === 'rooms') return;
  lookAround(s, ev);
  remember(s);
}

// The fields of an action that name creatures, one id or a list of them. (`follow`'s `leader` is
// not one: its handler gives one answer for a creature that is not there and one not in the party. `deliver` is a cast's
// familiar, stage C5c; `dismiss` and `recall` look at their `id` in companions.js, as `companionOrder` does.)
const CREATURE_FIELDS = ['actor', 'target', 'entity', 'targets', 'spare', 'ids', 'order', 'deliver', 'who'];

// Run one action's handler. Also how a waiting action is run again when its reaction is answered.
function dispatch(s, action, ctx, ev) {
  // To anyone but the DM a hidden creature does not exist. Answering "it's 40 ft away" or
  // "it isn't yours" to a guessed id would confirm that it does.
  // So every creature id a player sends, in any field that names creatures, must be one the party
  // knows of, and one that is not gets the very answer an id that is nothing gets, before anything
  // else is looked at (issue #136). tests/hidden-ids.test.js walks every field every handler reads.
  // The DM's ids are checked too (#1378), though not against what the party knows: each is a string, and none is a name every object
  // answers to. `s.entities['__proto__']` is `Object.prototype` and `s.entities.constructor` is the `Object` function, both truthy,
  // and a DM tool that wrote to one (`reveal`, `claim`, `setAc`, `mend`) changed every object in the server process, on every table.
  // An id of the DM's that names nothing at all is left to the handler, which answers as it always did (an open cast does not read
  // its aim; Glyph of Warding's `who` is a word; `sigil` and `place` name creatures of parked places). tests/proto-ids.test.js plays
  // every action type with those names in each field.
  const dm = ctx.role === 'dm';
  for (const k of CREATURE_FIELDS) {
    if (k === 'order' && (action?.type === 'companionOrder' || action?.type === 'command')) continue;    // there `order` is 'before' or 'after', or a command's words, not creatures; companionOrder's `id` is looked at in companions.js
    const v = action?.[k];
    // A field that names creatures is an id or a flat list of ids, or it is not there (undefined or null). Anything else (a number, an object, a list inside a list,
    // a list with a non-id in it) is refused as an id that is nothing, before a handler can coerce it: `s.entities[['m15']]` is `s.entities.m15` (review of #532, H1).
    if (v === undefined || v === null) continue;
    const ids = Array.isArray(v) ? v : [v];
    if (!ids.every((id) => typeof id === 'string')) fail('No such creature.');
    for (const id of ids) {
      const e = Object.hasOwn(s.entities, id) ? s.entities[id] : null;
      if (dm ? !e && id in s.entities : !e || unknown(s, e)) fail('No such creature.');
    }
  }
  // Only a string type that is in the table is an action; anything else (no action, no type, a type
  // that is not a string, `toString`) is refused as unknown.
  // The places, pins and entries a player names are the ids they were given (known.js); each is turned into the world's own
  // here, and one that is nothing to them is refused as a place that does not exist, before the handler looks at anything.
  // The same for a shop: a player names it by the number it was given (shopids.js); any other id is refused as "No such shop.".
  // A `use` that names a place is a spell cast from an item (Teleport from a scroll, #2207): its place is read as a cast's.
  if (ctx.role !== 'dm') action = translateShops(s, action?.type === 'use' && action.node !== undefined ? { ...translate(s, { ...action, type: 'cast' }, fail), type: 'use' } : translate(s, action, fail), fail, ctx);
  const type = action?.type;
  const h = (typeof type === 'string' && handlers.get(type)) || fail(`Unknown action: ${typeof type === 'object' && type !== null ? 'not a name' : typeof type === 'symbol' ? type.toString() : String(type)}`);
  // Nobody walks on a holding map (docs/specs/travel.md, Decision 1): on a navigation or scene node a group stands at a pin,
  // and moves between pins and places, never by cells. Refused for everyone alike, before anything is looked at, so the
  // answer never depends on what is near: a walk that would have met a foe the party cannot see is refused in the same
  // words as any other (review of #580, M1).
  if (type === 'move' && s.map?.holding) fail(NO_WALK);
  // While an action waits for a reaction, nothing that could change how it comes out may happen.
  // A question for dice (outside dice, Decision 4) says so only where it is put to a player's creature: one put to the DM about a creature of the DM's is refused in the words of any waiting question.
  if (s.pending?.ask?.kind === 'dice' && !WHILE_WAITING.has(action.type) && ownerOf(s, s.entities[s.pending.ask.roller])) fail('The table is waiting for dice to be rolled.');
  if (s.pending && !WHILE_WAITING.has(action.type)) fail('The table is waiting for a reaction to be answered.');
  // Between turns, while a legendary creature may act (engine/legendary.js): nobody has a turn, and only BETWEEN_OK may be done.
  if (s.encounter?.between && !BETWEEN_OK.has(action.type)) fail(BETWEEN_REFUSAL);
  h(s, action, ctx, ev);
}

// A copy of the game to put back if the action stops to ask (or a resumed one is refused). The
// timeline is left out: nothing is added to it until the action is done.
//
// The terrain (`map.levels`: every tile, and `map.walls`) is the bulk of a big map, and play never changes it in place: only the DM's
// `mapEdit` and `loadMap` change it, and they work on a copy and put it in whole (engine/dm.js). So for every other action it is held by
// reference, not copied, and a restore puts the very same object back; the copy then costs what the creatures and the rest of the map
// cost, not the size of the map. What play does change in the map (`objects`, `regions`, `seen`, `starts`) is copied as ever.
// TERRAIN_ACTIONS is the list of the actions that may change the terrain; `apply-restore.test.js` shows that no other action type does
// (it plays every type with the terrain frozen). A new action that edits tiles or walls in place MUST be added here.
// The maps of parked places (docs/specs/travel.md, Decision 5) are never changed in place by any action (a reset puts a
// new map in whole), so their terrain is held by reference for every action, as the map in play's is.
export const TERRAIN_ACTIONS = new Set(['mapEdit', 'loadMap', 'enter', 'leave', 'goTo', 'journey', 'journeyStep', 'journeyEnd', 'journeyFight', 'journeyResume', 'nodeAdd']);      // from `enter` on they put another place's map in play (engine/travel.js, engine/journeys.js)
const BY_REFERENCE = ['levels', 'walls'];
const isMap = (m) => !!m && typeof m === 'object' && !Array.isArray(m);
const lighten = (m) => { const rest = {}; for (const k of Object.keys(m)) if (!BY_REFERENCE.includes(k)) rest[k] = m[k]; return rest; };
const refill = (m, copy) => { const map = {}; for (const k of Object.keys(m)) map[k] = BY_REFERENCE.includes(k) ? m[k] : copy[k]; return map; };      // the same keys in the same order
function freeze(s, terrain = true) {
  const m = s.map;
  const parked = isMap(s.parked) ? Object.entries(s.parked).filter(([, r]) => isMap(r) && isMap(r.map)) : [];
  const light = parked.length ? Object.fromEntries(Object.entries(s.parked).map(([k, r]) => [k, isMap(r) && isMap(r.map) ? { ...r, map: lighten(r.map) } : r])) : null;
  // The imported market packs (`markets`, up to 20 of 128 KB; docs/specs/shops.md) are never changed in place either: `market` puts a new
  // list in whole (engine/trade.js). So they too are held by reference, in their place among the keys.
  const keepMarkets = Object.hasOwn(s, 'markets') && s.markets !== null && typeof s.markets === 'object';
  const top = { ...s, timeline: null, ...(light ? { parked: light } : {}), ...(keepMarkets ? { markets: null } : {}) };
  const whole = terrain || !isMap(m);
  const copy = structuredClone(whole ? top : { ...top, map: lighten(m) });
  if (keepMarkets) copy.markets = s.markets;
  if (!whole) copy.map = refill(m, copy.map);
  for (const [k, r] of parked) copy.parked[k].map = refill(r.map, copy.parked[k].map);
  return copy;
}
// The copy for this action: whole where the action may change the terrain (a `react` re-plays the action it answers).
// A cast that may stop to ask where it leaps (Chromatic Orb's `leap`, #2295; engine/hitspells.js `leap`): read from the action, so no copy of the game is taken for any other.
const mayAskLeap = (a) => a?.type === 'cast' && typeof a.spell === 'string' && Object.hasOwn(SPELLS, a.spell) && !!SPELLS[a.spell].def.effects?.some((x) => x.leap !== undefined);
const ANSWERS = new Set(['react', 'roll', 'diceOk']);      // they run the waiting action again
const copyFor = (s, action) => freeze(s, TERRAIN_ACTIONS.has(action?.type) || (ANSWERS.has(action?.type) && TERRAIN_ACTIONS.has(s.pending?.action?.type)));
function thaw(s, snap) {
  const tl = s.timeline;
  for (const k of Object.keys(s)) delete s[k];
  for (const k of Object.keys(snap)) s[k] = k === 'timeline' ? tl : snap[k];
}
// A refusal (a RuleError out of the handler) puts the game back by mending it IN PLACE: whatever the refused action left changed is set back to
// what the copy holds, and every object that was not changed stays the very same object. A refusal is the commonest way an action ends, and what
// holds a creature or a list (a test, a view) keeps holding it, as it did while a refusal changed nothing. This keeps identity only for objects
// the handler did not replace: one it swapped for another (or added, or removed) comes back as the copy's object. `thaw`, which swaps whole
// objects, is still what a throw that is not a refusal, a question, the work ceiling (`overWork`) and `NotBattleMap` use.
// Same key order as the copy, so the game's JSON is identical. Terrain held by reference in the copy is the same object and is skipped.
// Aliasing: a handler may leave one live object at two paths (`a.pos = b.pos`) and then refuse. Mending it in place at the first path would
// write one creature's values into the other's, so an object already mended once (`seen`) is replaced by the copy's own object at its second path.
const plain = (x) => x !== null && typeof x === 'object' && (Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype);
// A write only where it differs (unchanged terrain may be frozen, apply-terrain.test.js); an own `__proto__` key is defined, never assigned.
const put = (o, k, v) => {
  if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  else if (o[k] !== v) o[k] = v;
};
function back(t, c, seen) {
  if (t === c) return t;
  if (!plain(t) || !plain(c) || Array.isArray(t) !== Array.isArray(c) || seen.has(t)) return c;
  seen.add(t);
  if (Array.isArray(c)) { if (t.length !== c.length) t.length = c.length; for (let i = 0; i < c.length; i++) put(t, i, back(t[i], c[i], seen)); return t; }
  const tk = Object.keys(t), ck = Object.keys(c);
  if (tk.length === ck.length && tk.every((k, i) => k === ck[i])) { for (const k of ck) put(t, k, back(t[k], c[k], seen)); return t; }
  const old = new Map(tk.map((k) => [k, t[k]]));          // the keys differ: take them all off and put them back in the copy's order
  for (const k of tk) delete t[k];
  for (const k of ck) { const v = back(old.get(k), c[k], seen); if (k === '__proto__') put(t, k, v); else t[k] = v; }
  return t;
}
// The copy has no timeline (apply() does not restore it), so the game's own is kept; a game with no `timeline` key gets none.
export function mend(s, snap) {      // exported for refusal-mend.test.js only
  const c = { ...snap };
  if (Object.hasOwn(s, 'timeline')) c.timeline = s.timeline; else delete c.timeline;
  back(s, c, new WeakSet());
}

// The work count is switched off however the action ends, a throw included.
//
// A caller must not hold a reference into the state (`s.entities`, `s.map`, one creature ...) across an `apply()`: when an action throws
// something that is not a rule refusal, or stops to ask, or meets the work ceiling, the game is put back by replacing the top-level
// values of `s` with the copy, so those are new objects afterwards (as they already were for `act`, `cast` and the actions that might ask).
// Hold `s` itself and read through it each time. (The solo transport keeps only `state`; the server only `table.state`: neither holds more.)
// The homebrew creatures as the action found them, for `record`: one that leaves the state during the action (a summon that
// goes down, a form that ends) is named by events of the same action, and is no longer there to be asked afterwards.
let BEFORE = null, BEFORE_SRC = null;
export function apply(s, action, ctx = { role: 'dm' }) {
  if (ctx && Object.hasOwn(ctx, 'standIn')) { const { standIn, ...rest } = ctx; ctx = rest; }      // only `react` sets it (shared.js, control)
  const outer = BEFORE, outerSrc = BEFORE_SRC, outerFound = FOUND;
  BEFORE = homebrewCreatures(s); BEFORE_SRC = homebrewSources(s);
  try { return applyInner(s, action, ctx); } finally { BEFORE = outer; BEFORE_SRC = outerSrc; setFound(outerFound); stopWork(); }      // the copy of the game as the action found it is cleared however the action ends (#1455)
}
function applyInner(s, action, ctx) {
  let ev = [];
  const was = current(s), hour = s.clock;
  // A copy is taken only when the action could stop to ask a player (reactions.js, mayAsk), or
  // when it answers one: the rest of the time nothing can pause and this costs nothing.
  // It is also taken for one that could meet the work ceiling (effects.js, WORK), so that it can be refused cleanly.
  const asks = !!s.pending || ANSWERS.has(action?.type) || mayAsk(s) || mayAskLeap(action);
  const heavy = mayBeHeavy(s, action ?? {});            // true: a cast or action that may meet the ceiling; 'copy': a use whose work is not read from here
  const snap = asks || heavy ? copyFor(s, action) : null;
  // Any handler may throw something that is not a rule refusal (a TypeError, a bad dice expression met in content, a state a bug or an
  // old save left wrong) after it has changed things; the game is then put back as it was (below, and for the settle phase after it) and the
  // error goes on up (#421 for `act` and `cast`, #425 for every action). So a copy is kept for every action a handler exists for (an
  // unknown action changes nothing). `freeze` costs about 1.4 ms at 70 creatures (docs/DEBT.md, T55).
  const net = snap ?? (handlers.has(action?.type) ? copyFor(s, action) : null);
  setFound(net);                                         // the game as the action found it, for the falls of this action (engine/shared.js `FOUND`; #1455, DEBT T214); `apply` clears it
  const tlLen = s.timeline?.length;
  // `record` (inside `overWork` and the pause too) writes the timeline: a plain throw from it takes the game back as well (#425, review Low 4).
  const safe = (fn) => { try { return fn(); } catch (err) { throw err instanceof RuleError ? err : restoreAfter(s, net, tlLen, err); } };
  setRun({ action, ctx: { role: ctx.role, ...(typeof ctx.userId === 'string' ? { userId: ctx.userId } : {}) }, answers: [], i: 0, canPause: !!snap, s });      // `s`: the game the action runs on, for a list that needs it and is handed none (reactions.js `reactionsOf`: a Bardic die held)
  startWork();
  try {
    dispatch(s, action, ctx, ev);
    settleWindow(s, ev);                             // an open legendary window whose creatures are all gone closes (engine/legendary.js)
    checkEvents(ev);
  } catch (err) {
    stopWork();
    delete s.stack;                                  // never leave half an effect behind
    if (err instanceof WorkLimit) return safe(() => overWork(s, snap, err, ev, action, was));
    // A fight called while the table is on a navigation or scene node (engine/resolve.js, NotBattleMap): refused, and
    // the game put back as it was before the action, whatever the action had done on the way (docs/specs/travel.md, Decision 7).
    if (err instanceof NotBattleMap) {
      if (net) thaw(s, net);
      setRun(null);
      return { ok: false, error: err.message, events: [] };
    }
    if (err instanceof Pause) {
      // Stop and ask: the game goes back to how it was before the action (the dice seed too), and
      // keeps the action, the answers given so far and the question. Only the player asked and
      // the DM are told (view.js).
      thaw(s, snap);
      // A clock's answer that led straight to the next question, of either kind, is still said (#2338): the game went back, but the time did run out.
      const ranOut = ev.filter((x) => x.type === 'reactionAnswered' && x.by === 'clock');
      if (err.ask.kind === 'dice') { ev = [...ranOut, ...askDice(s, err)]; setRun(null); return safe(() => record(s, ev)); }
      const t = s.entities[err.ask.reactor];
      // Two counters (#878): `asked` numbers only the questions put to a player, the only ones a player is ever sent a number of, so a question
      // put to the DM alone (Legendary Resistance, or any creature with no player controller) cannot be counted by one. Those take
      // their number from `askedDM`, negative, so the two never meet and the answer check in `react` (`a.prompt === pending.n`) is unchanged.
      const to = ownerOf(s, t);
      let n;
      if (to) n = s.asked = (s.asked ?? 0) + 1;
      else n = -(s.askedDM = (s.askedDM ?? 0) + 1);
      s.pending = { n, action: structuredClone(RUN.action), ctx: { ...RUN.ctx }, answers: structuredClone(RUN.answers), ask: structuredClone(err.ask) };
      ev = [...ranOut, { type: 'reactionAsked', id: t.id, n, to, ask: structuredClone(err.ask) }];
      setRun(null);
      return safe(() => record(s, ev));
    }
    // Every way an action can fail puts the game back from the copy taken above, a rule refusal too: a refused action changes nothing,
    // however the handler got there (review R3, #617; engine/casting.js once set a flag before it refused). A refusal of an answer to a
    // reaction question restores the copy taken for it, so the question is left waiting, as it was. A non-refusal throw goes on up: a bug is not hidden.
    // `net` is only null for an action no handler exists for, which changes nothing.
    if (net) { if (err instanceof RuleError) mend(s, net); else thaw(s, net); }
    setRun(null);
    if (err instanceof RuleError) return { ok: false, error: err.message, events: [] };
    throw err;
  }
  setRun(null);
  // A companion that has dropped to 0, lost its master or strayed past its leash leaves the map (resolve.js, settleBonds);
  // a grapple whose grappler is gone, Incapacitated or out of range ends (settleHolds).
  // A joint purchase that can no longer be paid ends (engine/trade.js, settleShops: a fight, a buyer out of the shop area, stock gone).
  try { crossOver(s, ev, action, ctx); gravity(s, ev, net); settleLamps(s, ev); settleBonds(s, ev); settleHolds(s, ev); settleSwitches(s, ev); watch(s, ev); nightfall(s, ev, hour); look(s, ev); staleCheck(s, ev); settleShops(s, ev); learn(s); learnShops(s); closeWindows(s); checkEvents(ev); } catch (err) {
    if (err instanceof NotBattleMap) { stopWork(); delete s.stack; if (net) thaw(s, net); return { ok: false, error: err.message, events: [] }; }
    if (err instanceof WorkLimit) { stopWork(); delete s.stack; return safe(() => overWork(s, snap, err, ev, action, was)); }
    // A refusal here is not a refusal of the action: the handler is done and has changed the game. Letting it pass would leave that half-applied
    // and tell nobody, so the game goes back as it was and it is thrown as a crash (the server answers "couldn't make sense"; review R3, L4).
    stopWork(); delete s.stack;
    // A dice refusal is the exception to that crash: `roll` refused the dice of a record (a modifier a creature carries), which is a sentence
    // the DM can act on, not a bug. The game goes back as it was all the same. The settle phase covers every creature, hidden ones too, so the dice's own words (they quote the
    // record) go to the DM alone; anyone else is told one sentence that says nothing of whose dice or what (#1418, T186 (2), review).
    // A fall `gravity` deals no longer comes here: it leaves a fall the dice refuse to the DM and the action stands (#1422, T189). This is for a refusal met
    // anywhere else in the settle phase (a crossing, bonds, holds, what comes into sight after a fall).
    if (err instanceof DiceError) {
      restoreAfter(s, net, tlLen, err);
      return { ok: false, error: ctx.role === 'dm' ? err.message : 'That could not be done: the table could not settle it, and nothing was changed. Ask the DM.', events: [] };
    }
    throw restoreAfter(s, net, tlLen, err instanceof RuleError ? new Error(`The settle phase refused an action that had been applied: ${err.message}`) : err);
  }
  stopWork();
  try {
    fightEndsScene(s, ev);                         // a fight, however it began, ends a scene
    return record(s, ev);
  } catch (err) { throw err instanceof RuleError ? err : restoreAfter(s, net, tlLen, err); }
}

// An action stopped to ask a creature's controller for dice (docs/specs/outside-dice.md, Decision 4; engine/shared.js `rollFor`). The game is already back as it was before the
// action, the dice seed too, so the die the game drew for this roll is kept nowhere: the run that follows the answer draws it again (Decision 3: nobody is shown it). The question
// is kept as a reaction's is, numbered from the same two counters (#878): one put to a player from `asked`, one put to the DM alone (`to: 'dm'`) from `askedDM`, negative.
// `sofar` is what the action had done before the roll, stamped as the record stamps events (the creatures the party did not know of, homebrew), for `viewPrompt` to show the
// asked player through `viewEvents`; it is read against the game as it was put back, which can only make it say less (Decision 6).
function askDice(s, err) {
  const q = structuredClone(err.ask), t = s.entities[q.roller], owner = ownerOf(s, t), to = owner || 'dm';
  const n = owner ? (s.asked = (s.asked ?? 0) + 1) : -(s.askedDM = (s.askedDM ?? 0) + 1);
  const sofar = structuredClone(err.sofar ?? []);
  stampHomebrew(s, sofar);
  for (const e of sofar) { const all = [...new Set([...(Array.isArray(e.unseen) ? e.unseen : []), ...unseenIn(s, e)])]; if (all.length) e.unseen = all; }
  s.pending = { n, action: structuredClone(RUN.action), ctx: { ...RUN.ctx }, answers: structuredClone(RUN.answers), ask: { ...q, to, sofar } };
  return [{ type: 'diceAsked', id: t.id, n, to, ask: structuredClone(s.pending.ask) }];
}

// A throw that is not a rule refusal, after the handler is done: the game goes back to the copy taken before the action, and
// whatever `record` had already put on the timeline is taken off. Gives the error back, to be thrown again.
function restoreAfter(s, net, tlLen, err) {
  if (net) { thaw(s, net); if (Array.isArray(s.timeline) && tlLen !== undefined) s.timeline.length = tlLen; }
  return err;
}

// An action ran into the work ceiling (effects.js, WORK). With the copy taken before it, the game goes back to how it
// was and the action is refused with a sentence: nothing changed, as with any refused action. Without one (the action
// was not seen to be heavy) the engine cannot undo what it did, and does not pretend: what was done stays done, and
// a `manual` event says what was not applied, for the DM.
const words = (id) => String(id).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const nameOf = (s, id) => (typeof id === 'string' && Object.hasOwn(s.entities, id) ? s.entities[id].name : null);
function overWork(s, snap, err, ev, action, was) {
  setRun(null);
  if (snap && ANSWERS.has(action?.type)) {
    // The answer to a reaction question re-ran the action and it met the ceiling. No answer could ever succeed, so the
    // question goes with the action: the game is as it was before the action began (the question's number aside), and the DM is told.
    thaw(s, snap);
    const orig = s.pending?.action ?? {};
    delete s.pending;
    const what = typeof orig.spell === 'string' ? words(orig.spell) : typeof orig.action === 'string' ? words(orig.action) : err.what ?? 'The action';
    const who = nameOf(s, orig.actor);
    const actor = typeof orig.actor === 'string' && Object.hasOwn(s.entities, orig.actor) ? orig.actor : null;
    return record(s, [{ type: 'manual', actor, name: what, text: `${what}${who ? `, cast by ${who},` : ''} would ${err.limit} in one action, which is more than the engine allows. It was not applied at all, and the question it was waiting on is closed: nothing changed, and the table can go on.` }]);
  }
  const name = err.what ?? (typeof action?.spell === 'string' ? words(action.spell) : typeof action?.action === 'string' ? words(action.action) : 'An action');
  if (snap) { thaw(s, snap); return { ok: false, error: `${name} would ${err.limit} in one action, which is more than the engine allows. Nothing was done.`, events: [] }; }
  const actor = typeof action?.actor === 'string' && Object.hasOwn(s.entities, action.actor) ? action.actor : null;
  const type = action?.type, round = s.encounter?.round ?? null, now = current(s);
  // What happened, said as it was: where the turn stands now, and whose part was left out.
  const on = nameOf(s, err.who);
  const left = type === 'endTurn' ? (now !== was ? ` The turn passed to ${nameOf(s, now) ?? 'the next creature'}.` : ' The turn did not end: the DM ends it again when the rest is applied.')
    : type === 'move' || type === 'dash' ? ' The move was not finished: the creature stands where it stopped.' : '';
  const part = on ? `its effect on ${on} was not applied` : 'the rest of it was not applied';
  const first = !s.timeline.slice(-400).some((x) => x.type === 'manual' && x.stop && x.stop.name === name && x.stop.round === round);
  const text = `${name} would ${err.limit} in one action, which is more than the engine allows. The engine stopped it there. What it had done by then (${ev.length} events, listed above) stays done; ${part}, and the DM applies it.${left}${first && round !== null && type === 'endTurn' ? ` Until this round ends it stops the same way for each creature it reaches, and this is the only such note for ${name} this round; the creature each time is the one whose turn it was.` : ''}`;
  const note = { type: 'manual', actor, name, text, stop: { name, round } };
  return record(s, first || type !== 'endTurn' ? [...ev, note] : [...ev]);
}

// An event that names a creature that carries a homebrew block (in any field, at any depth) is stamped `hb: { [id]: the user who ran it | null }`,
// as the action left the game (as it found it, for one that is gone by then). What a player is told of that event is settled by the stamp,
// never by the creature as it is later, when it may be gone or out of its form (view.js, viewEvents; #457). An event with no stamp names
// no such creature: a game could not have one before #457. The stamp is never sent to a player.
function stampHomebrew(s, ev) {
  // An effect made in this action by a creature with a homebrew block is told who runs it now (`hbSrc.by`; null: the DM's).
  for (const fx of s.effects ?? []) if (fx.hbSrc && fx.hbSrc.by === undefined) fx.hbSrc.by = Object.hasOwn(s.entities, fx.hbSrc.id) ? controllerOf(s, s.entities[fx.hbSrc.id]) : (BEFORE?.get(fx.hbSrc.id) ?? null);
  const now = homebrewCreatures(s), fromFx = homebrewSources(s);
  if (!now && !BEFORE && !fromFx && !BEFORE_SRC) return;
  const who = new Map([...(BEFORE ?? []), ...(now ?? [])]);
  // The source of a lasting effect, as found before the action or after it (the effect may have ended in it).
  const sources = new Map([...(BEFORE_SRC ?? []), ...(fromFx ?? [])]);
  for (const e of ev) {
    const hb = {}, stack = [e];
    let n = 0;
    for (; stack.length && n < 2000; n++) {
      const x = stack.pop();
      if (typeof x === 'string') { if (who.has(x)) hb[x] = who.get(x); continue; }
      if (x === null || typeof x !== 'object') continue;
      for (const [k, v] of Object.entries(x)) if (k !== 'hb') { if (who.has(k)) hb[k] = who.get(k); stack.push(v); }
    }
    // An event too large to be read through (a start of fight with hundreds in the order) is stamped with every such creature there is:
    // the safe side, since a stamp only ever makes an event less told.
    if (stack.length) for (const [id, who1] of who) hb[id] = who1;
    // A save of such an effect names its source (`src`), which may be on the map and no longer carry the block, or gone: stamped for that
    // event alone, as the one who ran it then, so that the rest of what names a creature that lost the block stays as it was told.
    if (e.type === 'save' && typeof e.src === 'string' && hb[e.src] === undefined && sources.has(e.src)) hb[e.src] = sources.get(e.src);
    if (Object.keys(hb).length) e.hb = hb;
  }
}

// The creatures an event names that the party does not know of now.
// Only a creature's own key is a creature: an event's id may be a name every object has (a world's id `constructor`),
// and `s.entities.constructor` is the Object function (#1411, DEBT T183).
function unseenIn(s, e) {
  const unseen = (x) => typeof x === 'string' && Object.hasOwn(s.entities, x) && unknown(s, s.entities[x]);
  return [e.id, e.actor, e.target, e.by, e.src, e.against, ...(Array.isArray(e.targets) ? e.targets : []), ...(e.type === 'arrived' && Array.isArray(e.ids) ? e.ids : []), ...(Array.isArray(e.order) ? e.order.map((o) => o.id) : [])].filter(unseen);
}

// The record keeps, with each entry, the creatures the party did not know of when it happened,
// so that reading the record later never tells players about what they could not see then.
function record(s, ev) {
  stampHomebrew(s, ev);
  for (const e of ev) {
    if (e.type === 'moved' || e.type === 'ping') continue;       // a ping is seen once by those at the table and kept nowhere (docs/specs/table-ui.md, Ping)
    const ids = unseenIn(s, e);
    // A copy all through: an event may hold an object of the state itself (`placed` its creature's `pos`), and
    // an entry sharing it would change with it; undo and redo, which put the state back field by field, then
    // could not give the record back as it was (#320).
    // An event may carry its own `unseen` already (E23: the creatures the party did not know of while a spell was cast,
    // before the fight's start revealed them; casting.js): both are kept (fix round 1 of #373, L1).
    const all = [...new Set([...(Array.isArray(e.unseen) ? e.unseen : []), ...ids])];
    s.timeline.push(structuredClone({ t: s.clock, ...e, ...(all.length ? { unseen: all } : {}) }));
    if (e.type === 'manual') noteManual(s, e);       // the DM's to-do tray (todo.js): a card, kept in the state
  }
  tidy(s);
  return { ok: true, events: ev };
}

// ---------- the timeline: what an AI DM or AI character reads ----------

export function clockText(minutes) {
  const day = Math.floor(minutes / 1440) + 1, m = Math.floor(minutes % 1440);
  return `Day ${day}, ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// recall(state, {since, until, types, about, tags, limit}) -> matching timeline entries, oldest first.
export function recall(s, { since = -Infinity, until = Infinity, types, about, tags, limit = 200 } = {}) {
  return s.timeline.filter((e) =>
    e.t >= since && e.t <= until &&
    (!types || types.includes(e.type)) &&
    (!about || [e.id, e.actor, e.target].includes(about)) &&
    (!tags || (e.tags || []).some((t) => tags.includes(t)))).slice(-limit);
}

