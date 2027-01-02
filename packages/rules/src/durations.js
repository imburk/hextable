// Things that last: a spell's lasting effect, how long it runs, what ends it, and Concentration.
//
// A lasting effect is a record in state.effects:
//   { id, name, spell, source, conc, lasts, until, parts, level?, aimed? }
//   aimed: for a spell cast at creatures or at its caster, the ids it was aimed at and could affect (state version 31): where no part is on any of
//          them (the DM applies the spell), Dispel Magic takes the spell to be on each.
//   level: for a spell, the level it was cast at (the slot's, or the spell's own; 0 for a cantrip): what Dispel Magic reads (state version 31).
//          A spell's effect without one (a bound effect, one from before version 31 the migration could not read) counts at the spell's own level.
//   help: 'attack' | 'check' (the Help action, engine/features.js: a one-use part with `help: { side, quiet? }`; it ends at the start of its source's next turn)
//   until: null (only the DM ends it) | { clock } (world time, in minutes)
//          | { enc, round, turn? } (in a fight: the start of `turn`'s turn in that round, the creature whose turn it was when the effect began,
//            or the source's when there is no `turn`: an effect saved before #993; `turn` is not sent to players, view.js.
//            A cast that lands first and starts the fight (strikeFirst) is made before the fight exists: it is timed by { clock }, with no `turn`)
//   parts: what it put on creatures, so ending it takes exactly that off again:
//          { target, cond, ends?, dc?, born?, tally?: { ok, bad, done? } (a counted repeat save, `ends.tally`), stays? (put on by its failures, kept if the spell runs its whole time) }, { target, modifier, ends?, dc?, born?, against? }
//          { target, items: { item, name } } (a `grant` step: the items it handed out carry `from: <this effect's id>` and vanish when it ends, wherever they are, `vanishItems`),
//          { target, confuse: { had } } (a `confuse` step: Confusion; `had` is what its Reaction was before),
//          { target, turn: { steps, src }, whileCond? } (an `eachTurn` step: what the effect runs on the creature at the start of each of its turns, effects.js `turnSteps`; `whileCond` (#1566): held only while the creature has that condition, `endPart` and `letGo` end the part with it;
//          never sent to players), { target, banish: { home, full? } } (a `banish` step: Banishment; the creature's `melded` mark, with `banish: true`, names this effect; ending the effect brings it back, see `ON.banishEnd`; `home` lists the creature types that stay away when the effect ran its whole time, `full` is set when it did), { target, meld: true } (a `meld` step: Meld into Stone; the creature's `melded` mark names this effect, and ending the effect
//          brings it out of the stone: see `ON.meldEnd`), { target, light: true } (a light it gave to carry), { target, size: { was, now } } (a size it gave: Enlarge/Reduce), { target, wall: { map, ids, kept } } (walls a `wall` step raised: Wall of Stone; ending the effect takes the ones still standing off the map, `endWall`, and a spell held to its full time keeps them, `expire`), { target, water: { mode, map, level, cells: { key: { was, now } } } } (water a `water` step changed: Control Water; `target` is the caster, and
//          ending the effect puts the water back, tides.js `endWater`), { target, wall: { map, ids, kept } } (walls a `wall` step raised: Wall of Stone; ending the effect takes the ones still standing off the map, `endWall`, and a spell held to its full time keeps them, `expire`), { target, held: { q, r, z }, gentle? } (an `upfall` step: Reverse Gravity; a `levitate` step adds `gentle: true`: ending the part lowers the creature to the surface under it, `ON.levitateEnd`, with no fall; the creature hovers at that place while the part stands and it is still there, `held` in engine/world.js, and falls when the effect ends: nothing is undone here, the gravity pass drops it), or { target, temp: true }, or { target, summon: true }, or { target, bond: true } (stage C5b: what keeps a
//          raised creature under control). `born` names the turn it was made in (turnKey).
// A `summon` part is the creature a spell made (docs/specs/companions.md, Decision 4): its bond names the
// effect (`bond.fx`), and once the part has ended, or the effect has, the creature vanishes ('ended'). Ending
// the part takes nothing off here: the creature leaves the map in settleBonds (engine/resolve.js), after the
// action, as every bonded creature does. If the creature goes first (0 Hit Points), its part ends with it and
// an effect that held nothing else ends too (vanish).
// A part with `ends.on: 'damaged'` ends when its creature takes damage (damaged()).
// A part with its own turn boundary (`ends.on` turnStart or turnEnd) keeps to it: "until the end
// of your next turn" outlasts a spell's "1 round" (Guiding Bolt), and the effect stays until it
// ends. A spell with no duration of its own whose parts carry such an ending (Ray of Frost) gets
// an effect anyway, `bound`, that ends when its parts do.
//   { target, noCast: { save, dc, days, next } } (a `noCast` step: Befuddlement; the creature can't cast spells; `next` is the clock minute its save is next due, `tick`, `castBar`),
//   after: [{ target, steps }]  (an `afterEnd` step: Haste's lethargy) what is run on the creature when the effect ends, however it ends (`endEffect`, ON.after in engine/resolve.js); on the effect, not a part, so that
//          it is never sent to players (view.js sends an effect's parts).
// Ending an effect removes its parts. Design: docs/specs/rules-expansion.md.
import { has, incapacitated, maxHpHeld, sleepOfSpell } from './modifiers.js';
import { submerged } from './space.js';
import { leaveForm } from './forms.js';
import { homebrewBlock, srcOf } from './homebrew.js';
import { endWater } from './tides.js';

export const ROUND = 0.1;                 // one round is six seconds; the world clock counts minutes
const EPS = 1e-6;                         // rounds are added as 0.1, which does not sum exactly
const DURATION = /^(\d+) (round|minute|hour|day)s?$/;
const MINUTES = { round: ROUND, minute: 1, hour: 60, day: 1440 };

// "1 minute" -> 1, "10 rounds" -> 1, "instant" -> 0, "until dispelled" -> null (cannot be timed).
export function durationMinutes(text) {
  if (text === 'instant') return 0;
  const m = DURATION.exec(text);
  return m ? +m[1] * MINUTES[m[2]] : null;
}

// Is anyone under the surface of water now (space.js `submerged`)?
const anyUnder = (s) => Object.values(s.entities ?? {}).some((e) => !e.dead && submerged(s, e));
export const effectsOf = (s) => (s.effects ??= []);
// The field a `save` event gets for the creature whose Difficulty Class it is, when the effect (or zone) it belongs to carries its source's own: `by`. The source is named whether it is still in the game or gone (#1615: a gone creature's DC is withheld from players as a hidden one's is, `view-events.js` reads a creature not in the state as hidden), and none when a map
// object sets the save (a glyph's Symbol: `fx.byObject`, the object, on what it puts on a creature; `src.object` on a zone or a step's source): that DC is the object's, not a creature's, and is told as it is, whoever inscribed it.
// `view-events.js` leaves the DC out of what a player is sent when `by` is a creature the party does not know of (DEBT T332, T333, T334).
// A part that keeps whose its DC is (`p`, DEBT T344: `dcBy` on the part, engine/rolls.js `ending`) is read by that and nothing else: its creature, or none where the DC is no creature's (a number fixed in a spell's data, a map object's), so a
// repeated save is told as the first save was (T343 (2)).
// Such a save carries the part's mark (`dcBy: null`, #1637), so that `view-events.js` sends its DC to every player even where a homebrew caster names itself as its `src` (homebrew.js `srcOf`); the mark is never sent.
export const savedBy = (s, fx, src, p) => (p && Object.hasOwn(p, 'dcBy') ? (typeof p.dcBy === 'string' ? { by: p.dcBy } : { dcBy: null })
  : typeof fx?.source === 'string' && fx.byObject === undefined && src?.object === undefined ? { by: fx.source } : {});
// Whose own number a part's DC is (DEBT T344), where the part says: `dcBy` on a part (engine/rolls.js `ending`), `by` on a bar on casting (`noCast.by`, effects.js `noCast`; the effect is the barred creature's, so its
// `source` never says). A creature's id; null where the DC is no creature's (a number fixed in a spell's own data, or a map object set it off); `DC_UNKNOWN` for a bar laid before its owner was kept (migrate.js) or by
// no creature the frame names: no creature has that id, so it reads as one gone from the game, and its DC is not sent to players (view-zones.js, view-events.js). Undefined where the part does not say (the effect's rule).
export const DC_UNKNOWN = '?';
export const barBy = (fx, p) => (Object.hasOwn(p.noCast, 'by') ? p.noCast.by : fx.dcBy);      // `fx.dcBy`: a state not yet brought up to date (migrate.js moves it onto the part)
const inFight = (s, id) => !!s.encounter && s.encounter.order.some((o) => o.id === id);

// Whose turn it is, kept with a fight's time so that the effect ends at the start of THAT creature's turn (the one it began on), not its source's (#993). Nothing when no one is up (a legendary window between turns).
const turnOfFight = (enc) => { const id = enc.order[enc.turn]?.id; return id === undefined ? {} : { turn: id }; };

// `here`: timed by the fight in play, whoever made it (a Symbol's zone and what it puts on a creature run from the moment it goes off, whose caster may be far away or dead).
// `id`: given by a caller whose effect may sit on a creature the party does not know of (rolls.js `kidFx`): taking the next number of the shared counter would tell the players, by the ids that follow, that it was made.
export function startEffect(s, { name, spell, source, conc, duration, level, here = false, id }) {
  const minutes = durationMinutes(duration);
  const fx = {
    id: id ?? `fx${++s.seq}`, name, spell, source, conc: !!conc, lasts: duration, parts: [], ...(Number.isInteger(level) ? { level } : {}),
    until: minutes === null ? null
      : (inFight(s, source) || (here && s.encounter)) ? { enc: s.encounter.id, round: s.encounter.round + Math.round(minutes / ROUND), ...turnOfFight(s.encounter) }
      : { clock: s.clock + minutes },
  };
  // Made by a creature that carries a homebrew block: it is remembered, so that the effect's saves, and what is sent of it, stay told as the
  // creature's even when it has left the map or lost the block (view.js, homebrew.js). Who ran the creature (`by`; null: the DM) is put to
  // it at the end of the action (engine.js, stampHomebrew): the rules of who runs it are in engine/shared.js, which this module may not import.
  if (homebrewBlock(s.entities[source])) fx.hbSrc = { id: source };
  effectsOf(s).push(fx);
  return fx;
}

// Things this module cannot do itself because they need the engine's placing and zones (engine/resolve.js sets them when it loads): a creature merged
// with stone comes out of it (`meldEnd(s, ev, creature, melded)`), at the place it went in or the nearest one free; a creature sent to a demiplane (a `banish` step) comes back the same way
// (`banishEnd(s, ev, creature, melded, part.banish)`).
export const ON = { tallyFail: null, meldEnd: null, banishEnd: null, sizeEnd: null, breath: null, endGlyph: null, after: null, noCast: null, levitateEnd: null };
// The creature whose turn is just starting, while its turn-start endings are run (`boundary`): an effect that ends then has ended at the start of that turn (`afterEnd`: "until the end of its next turn" is this one).
let starting = null;
// Creatures that are leaving the game or the map while their effects are ended (DM `remove`, `settleSeen`): an `afterEnd` step is not run on one (it would start an effect on a creature about to be gone).
export const LEAVING = new Set();

// A Hit Point maximum goes down by `n`: never below 0, current Hit Points stay within it, and at 0 the creature dies (SRD, "Hit Point Maximum of 0. A creature dies if its Hit Point
// maximum reaches 0."), whatever kind it is and whatever wards it has: this is the rule, not an effect that kills. One path for the `maxHp` step (effects.js; `drained`: the loss is kept as
// `maxLost`, which a Long Rest gives back) and for a lasting effect that raised the maximum and ends (`endPart`: Aid ending on a creature a drain has since brought below Aid's own points).
//
// `drained`: a reduction an effect makes (the `maxHp` step). A creature a lasting effect holds up (`{ on: 'hp.max', op: 'immune' }`, Aura of Life: "can't have your Hit Point maximums reduced") loses nothing, and the log says why;
// what only gives back a maximum an effect raised (`endPart`) is not such a reduction and is not held.
export function lowerMaxHp(s, ev, t, n, drained = false) {
  const held = drained && n > 0 ? maxHpHeld(s, t) : null;
  if (held) return void ev.push({ type: 'note', id: t.id, text: `${held}: ${t.name}'s Hit Point maximum cannot be reduced, so it stays ${t.maxHp}` });
  const was = t.maxHp;
  t.maxHp = Math.max(0, t.maxHp - n);
  // `maxLostHits`: how many drains the pool is of (Greater Restoration ends the pool only when it is of one effect, engine/rolls.js `cure`). A count with no pool is a rest's leftover (rests.js clears `maxLost` only).
  if (drained && was > t.maxHp) { t.maxLostHits = (t.maxLost > 0 ? t.maxLostHits ?? 1 : 0) + 1; t.maxLost = (t.maxLost ?? 0) + (was - t.maxHp); }
  // An effect's own points that could not be taken (the maximum stopped at 0) were taken by a drain before: they come off `maxLost`, or a Long Rest after a revival would give back more than the sheet has.
  else if (!drained && t.maxLost && n > was - t.maxHp) { t.maxLost = Math.max(0, t.maxLost - (n - (was - t.maxHp))); if (!t.maxLost) { delete t.maxLost; delete t.maxLostHits; } }
  t.hp = Math.min(t.hp, t.maxHp);
  ev.push({ type: 'maxHp', id: t.id, maxHp: t.maxHp, hp: t.hp });
  if (t.maxHp > 0) return;
  t.dead = true; t.hp = 0;
  if (Number.isFinite(s.clock)) t.diedAt = s.clock; else delete t.diedAt;      // as engine/rolls.js `died` (which imports this file, so it is not called from here)
  ev.push({ type: 'died', id: t.id });
  concentrationLost(s, ev, t, `${t.name} died`);
}

// Another live effect (not `fx`) with a part for condition `c` on `t` (a part other than `p`): the next holder of the condition, or undefined.
export const nextHolder = (s, t, c, fx = null, p = null) => effectsOf(s).find((x) => x !== fx && x.parts.some((q) => q !== p && !q.ended && q.target === t.id && q.cond === c));
// `t.cond[c]` is held by `next` now (its `source`, its `effect`); what named the earlier holder (a grapple's tie, an ended effect) goes.
export function passOn(t, c, next, grapples = null) { t.cond[c] = { ...(next.source != null ? { source: next.source } : {}), effect: next.id, ...(grapples ? { grapples: [...grapples] } : {}) }; }
// The lasting effects whose live part holds `e` with a condition it still has and may escape (`escape` on the part, `breakFree`): [{ fx, p }]. Every one, not only the one `cond.effect` names (#1185).
export function escapeParts(s, e) {
  const out = [];
  for (const fx of effectsOf(s)) for (const p of fx.parts) if (p.escape && !p.ended && p.target === e.id && p.cond && e.cond[p.cond]) out.push({ fx, p });
  return out;
}

export function endPart(s, ev, fx, p) {
  if (p.ended) return;
  p.ended = true;
  const t = s.entities[p.target];
  if (p.cond && t?.cond[p.cond]?.effect === fx.id) {
    // Another live effect holds the same condition on the creature (`condition`, engine/rolls.js `alsoHeld`): it is held by that one now, and does not end (T158 (5)).
    const next = nextHolder(s, t, p.cond, fx, p), grapples = Array.isArray(t.cond[p.cond].grapples) && t.cond[p.cond].grapples.length ? t.cond[p.cond].grapples : null;
    if (next) passOn(t, p.cond, next, grapples);
    // A grapple's `whileHeld` hold was recorded beside the effect (`heldCondition`, #1192): with no other effect the grapple holds it alone, and it ends with the grapple.
    else if (grapples) t.cond[p.cond] = { source: grapples[0], grapples: [...grapples] };
    else { delete t.cond[p.cond]; ev.push({ type: 'condEnd', id: t.id, cond: p.cond }); }
    // What is held only while the creature has the condition (`whileCond`, #1557: Hypnotic Pattern's and Modify Memory's Incapacitated while Charmed) goes with it, a condition it holds taken off too; if another holder took the condition over it stays, unless it is this effect's own part for the condition that ended (below).
    if (!t.cond[p.cond]) for (const x of [...effectsOf(s)]) for (const q of x.parts) if (!q.ended && q.target === t.id && q.whileCond === p.cond) endPart(s, ev, x, q);
  }
  // What this effect holds only while the creature has the condition "by this spell" (#1571: Ensnaring Strike's 1d6 while Restrained, Hypnotic Pattern's Incapacitated while Charmed) ends with the effect's own part for it, whether or not another holder keeps the condition.
  if (p.cond && t) for (const q of [...fx.parts]) if (!q.ended && q.target === t.id && q.whileCond === p.cond) endPart(s, ev, fx, q);
  // A Hit Point maximum it raised comes down again; current Hit Points stay within it.
  // A maximum a drain has lowered since (`maxLost`) may reach 0 here, and then the creature dies (`lowerMaxHp`).
  if (p.hpMax && t && !t.dead) {
    if (p.hpMax > 0) lowerMaxHp(s, ev, t, p.hpMax);
    else { t.maxHp -= p.hpMax; t.hp = Math.min(t.hp, t.maxHp); ev.push({ type: 'maxHp', id: t.id, maxHp: t.maxHp, hp: t.hp }); }
  }
  // A form it held ends: what the form replaced is put back (forms.js).
  if (p.form && t?.form?.fx === fx.id) {
    // The size the form puts back (`form.kept.size`) already carries every change of size made under it or before it (engine/world.js `resize`); those changes are in the creature's own size from now on.
    const formSize = t.size;
    leaveForm(t);
    for (const x of effectsOf(s)) for (const q of x.parts) if (q.under === fx.id) delete q.under;
    ev.push({ type: 'form', id: t.id, form: null });
    if (t.size !== formSize) ev.push({ type: 'size', id: t.id, size: t.size });
  }
  // Confusion ends on it (a `confuse` step): its Reaction comes back as it was, unless another Confusion still holds it.
  if (p.confuse && t && !t.dead && !effectsOf(s).some((x) => x.parts.some((q) => q !== p && q.confuse && !q.ended && q.target === t.id))) t.reactionUsed = !!p.confuse.had;
  // The stone lets go of a creature merged with it (a `meld` step: Meld into Stone): its mark goes, and it comes out where it went in.
  if (p.meld && t?.melded?.fx === fx.id) { const m = t.melded; delete t.melded; if (!t.dead) ON.meldEnd?.(s, ev, t, m); }
  // The demiplane lets go of a banished creature (a `banish` step: Banishment): its mark goes, and it comes back where it left, or does not, for a type the step names when the spell ran its whole time.
  if (p.banish && t?.melded?.fx === fx.id) { const m = t.melded; delete t.melded; if (!t.dead) ON.banishEnd?.(s, ev, t, m, p.banish); }
  // A size it gave goes back (a `resize` step: Enlarge/Reduce): what it was, if the creature is still the size the effect left it; engine/world.js `sizeEnd` says whether there is room.
  if (p.size && t) ON.sizeEnd?.(s, ev, t, p.size.was, p.size.now, fx.name);
  // A creature a Levitate spell held up floats gently down (a `held` part with `gentle`): nothing falls, no damage (resolve.js `ON.levitateEnd`).
  if (p.held && p.gentle && t) ON.levitateEnd?.(s, ev, t, p);
  // Water it changed goes back (a `water` step: Control Water): a flood comes down, a trench fills in (tides.js).
  if (p.water) endWater(s, ev, fx, p.water);
  // The panels of a wall it raised come down (a `wall` step: Wall of Stone), or stay as ordinary walls if it ran its whole time.
  if (p.wall) endWall(s, ev, fx, p.wall);
  // The glyphs a spell inscribed come off the map, those not spent (Glyph of Warding).
  if (p.glyph) ON.endGlyph?.(s, ev, fx, p.glyph);
  // A light it gave goes out (a `light` step: Light).
  if (p.light && t?.light?.fx === fx.id) { delete t.light; ev.push({ type: 'light', id: t.id, bright: 0, dim: 0 }); }
  // An action a spell gave it goes (an `arm` step: Flame Blade).
  if (p.arm && t?.actions) { t.actions = t.actions.filter((x) => !(x.id === p.arm && x.armed === fx.id)); if (ev) ev.push({ type: 'note', id: t.id, text: `${fx.name}: ${t.name} no longer has it` }); }
  // Items it handed out go, wherever they are now (a `grant` step: Goodberry).
  if (p.items) vanishItems(s, ev, fx);
  // Temporary Hit Points that came from this effect vanish with it (those from elsewhere since stay).
  if (p.temp && t?.tempFx === fx.id) { const lost = t.tempHp ?? 0; t.tempHp = 0; delete t.tempFx; if (lost) ev.push({ type: 'tempHp', id: t.id, amount: -lost, tempHp: 0 }); }
}
// The walls a `wall` part made (Wall of Stone) are taken off the map: those still standing, by id and by the effect they name (one the DM took away is skipped, and a wall the DM drew over
// one's id is not touched, for it names no effect). `kept` (set by `expire`: the spell ran its whole time, held) leaves them, with no `from`: ordinary walls that still have their Hit Points.
function endWall(s, ev, fx, rec) {
  if (s.map?.id !== rec.map || !Array.isArray(s.map.walls)) {
    if (rec.ids.length) ev?.push({ type: 'manual', actor: fx.source, name: fx.name, text: `${fx.name} ended, but the map it raised walls on is not the one in play, so the engine left them. The DM takes them down.`, partial: true });
    return;
  }
  const mine = new Set(rec.ids), left = s.map.walls.filter((w) => mine.has(w.id) && w.from === fx.id);
  if (rec.kept) { for (const w of left) delete w.from; return; }
  if (!left.length) return;
  s.map.walls = s.map.walls.filter((w) => !left.includes(w));
}
// The marks an `objects: { outline }` step set (Faerie Fire) come off the objects, whenever the effect ends (Concentration broken, dismissed, time): each placed object this effect marked loses its id from `outlined.fx`, and the mark
// goes when no effect holds it (another Faerie Fire that still lasts keeps it). An object the DM took off the map is skipped. A map that is not the one in play (the party went elsewhere) is left to the DM, in a note only the DM is sent.
// Nothing is sent to players: they were never sent the mark.
function endOutline(s, ev, fx) {
  const rec = fx.outlined;
  if (s.map?.id !== rec.map || !Array.isArray(s.map.objects)) {
    if (rec.ids.length) ev?.push({ type: 'manual', actor: fx.source, name: fx.name, text: `${fx.name} ended, but the map it outlined objects on is not the one in play, so the engine left the marks. The DM takes the outlines off.`, partial: true });
    return;
  }
  const mine = new Set(rec.ids);
  for (const o of s.map.objects) {
    if (!mine.has(o.id) || !o.outlined) continue;
    o.outlined.fx = (o.outlined.fx ?? []).filter((x) => x !== fx.id);
    if (!o.outlined.fx.length) delete o.outlined;
  }
}
// What a `grant` step put in hands (Goodberry) vanishes with its effect, wherever it has gone: every item marked `from` this effect's id, on a character's sheet
// (a creature's `gear` holds names only, so it cannot be marked: the DM was told at the grant), or lying in a pile, in the place in play or a parked one.
// The holder of one of its own is told (a `gear` event, which a player is sent only for a creature of theirs); nothing is said of a creature or a pile the party does not know of.
function vanishItems(s, ev, fx) {
  const lost = (x) => x && typeof x === 'object' && x.from === fx.id, names = Object.fromEntries(fx.parts.filter((q) => q.items).map((q) => [q.items.item, q.items.name]));
  const worlds = [s, ...Object.values(s.parked ?? {}).filter((r) => r && typeof r === 'object')];
  for (const w of worlds) {
    for (const e of Object.values(w.entities ?? {})) {
      if (!Array.isArray(e?.sheet?.items) || !e.sheet.items.some(lost)) continue;
      const gone = e.sheet.items.filter(lost), pack = gone[0].item;
      e.sheet.items = e.sheet.items.filter((x) => !lost(x));
      if (e.sheet.attuning && !e.sheet.items.some((x) => x.id === e.sheet.attuning.item)) delete e.sheet.attuning;
      if (!e.sheet.items.length) delete e.sheet.items;
      if (ev) ev.push({ type: 'gear', id: e.id, item: `${gone.length > 1 ? `${gone.length} ` : ''}${names[gone[0].item] ?? gone[0].item}`, pack, why: 'ended', taken: true });
    }
    const objects = w.map?.objects;
    // A loot package holds what was moved into it from a pile (docs/specs/shops.md, P8 part 2): such a thing ends there too.
    if (w === s) for (const shop of s.shops ?? []) if (shop.lines?.some(lost)) shop.lines = shop.lines.filter((l) => !lost(l));
    if (!Array.isArray(objects)) continue;
    for (const o of [...objects]) {
      if (!Array.isArray(o.contents) || !o.contents.some(lost)) continue;
      o.contents = o.contents.filter((x) => !lost(x));
      if (!o.contents.length && !(w === s && (s.shops ?? []).some((x) => x.at?.object === o.id && x.lines?.length))) {
        objects.splice(objects.indexOf(o), 1);
        if (w.map.seen?.objects) { delete w.map.seen.objects[o.id]; if (w.map.seen.at) delete w.map.seen.at[o.id]; }
      }
    }
  }
}

// Is a creature held by Confusion (a `confuse` part, not ended)? Its Reaction is then spent, as the fight begins or it joins one (resolve.js, world.js).
export const confusedNow = (s, e) => effectsOf(s).some((fx) => fx.parts.some((p) => p.confuse && !p.ended && p.target === e.id));
const targetsOf = (fx) => [...new Set(fx.parts.map((p) => p.target))];
// Does the lasting effect its bond names still keep this creature? (a `summon` part on it, not ended: on the map; or a
// `bond` part, Animate Dead's and Create Undead's 24 hours of control, Decision 7: under its master's control. What
// follows when it does not is settleBonds', engine/resolve.js: a summon vanishes, a creature held by a bond part stays
// and is freed, a foe; or a `dominate: 'bonded'` part, the Charmed condition of Dominate Beast, Person or Monster, #1697: the creature obeys the caster while the charm lasts, and is freed when it ends.)
export const holds = (s, e) => effectsOf(s).some((fx) => fx.id === e.bond?.fx && fx.parts.some((p) => (p.summon === true || p.bond === true || p.dominate === 'bonded') && p.target === e.id && !p.ended));

// A creature is let go (a `release` step, Conjure Elemental): every part of the effect on it ends (its condition and its `eachTurn`), and is forgotten, so that an effect left with nothing on anyone is not
// taken for spent (`spent`): the spell goes on, and a zone that `hold`s may hold another creature. Everything of other creatures stays.
export function release(s, ev, fx, id) {
  if (!effectsOf(s).includes(fx)) return;
  // A hold a map object laid (`fx.object`, a Falling Net's: engine/rolls.js `objectHold`) is for its creature alone and keeps no area: once its creature is out of the game it has nothing to hold, and is dropped as `letGo` drops an effect it leaves
  // with nothing (T309 (1)). Ended whole, parts and all, so that the event still names the creature it was on (view-events.js tells it only where the party knew of it).
  if (fx.object !== undefined && !fx.zone && !fx.terrain && fx.parts.every((p) => p.ended || p.target === id)) return endEffect(s, ev, fx, 'nothing is left of it');
  for (const p of fx.parts) if (p.target === id) endPart(s, ev, fx, p);
  fx.parts = fx.parts.filter((p) => p.target !== id);
}

// A creature breaks free of a spell's hold (an `escape` part, #1169; engine/features.js `escape`): on `ends: 'condition'` only its own part ends (its condition goes, the spell goes on for the others and keeps its
// ground and its time); on `ends: 'spell'` the whole effect ends.
export function breakFree(s, ev, fx, p) {
  if (!effectsOf(s).includes(fx) || p.ended) return;
  if (p.escape?.ends === 'spell') endEffect(s, ev, fx, 'a creature broke free');
  else endPart(s, ev, fx, p);
}

// Does the party know of a glyph effect (Glyph of Warding)? Some object of it is not `hidden`. An effect with no glyph part is not asked.
export const glyphKnown = (s, fx) => (s.map?.objects ?? []).some((o) => o.glyph?.fx === fx.id && o.state !== 'hidden');
export function endEffect(s, ev, fx, why) {
  if (!effectsOf(s).includes(fx)) return;
  const secret = fx.glyph && !glyphKnown(s, fx);          // asked before the glyph's objects come off the map: the players are not told a hidden glyph's effect ended
  s.effects = s.effects.filter((x) => x !== fx);
  for (const p of fx.parts) endPart(s, ev, fx, p);
  if (fx.outlined) endOutline(s, ev, fx);
  ev.push({ type: 'effectEnd', fx: fx.id, name: fx.name, source: fx.source, targets: targetsOf(fx), why, ...(secret ? { hiddenGlyph: true } : {}), ...(fx.kid ? { kid: true } : {}), ...(fx.help ? { help: true } : {}) });
  // What the spell does when it ends, to the creatures it marked (an `afterEnd` step: Haste's lethargy), once the effect is gone: however it ended.
  for (const m of fx.after ?? []) ON.after?.(s, ev, fx, m, starting === m.target);
}
// A creature finished a Long Rest: each modifier it carries from a lasting effect with `fades: 'longRest'` (Raise Dead's -4 on D20 Tests) moves 1 toward 0, and
// its part ends at 0 (docs/specs/rules-expansion.md, "Build notes: manual spells B1"). `rested` is the set of creature ids that finished the rest.
export function fadeOnRest(s, ev, rested) {
  for (const fx of [...effectsOf(s)]) {
    for (const p of fx.parts) {
      if (p.ended || p.modifier?.fades !== 'longRest' || !rested.has(p.target) || !Number.isInteger(p.modifier.value)) continue;
      p.modifier.value += p.modifier.value < 0 ? 1 : -1;
      const t = s.entities[p.target];
      ev.push({ type: 'note', id: p.target, text: `${fx.name}: ${t?.name ?? 'it'} ${p.modifier.value === 0 ? 'is free of it' : `now has ${p.modifier.value > 0 ? '+' : ''}${p.modifier.value} on D20 Tests`}` });
      if (p.modifier.value === 0) endPart(s, ev, fx, p);
    }
    if (spent(fx)) endEffect(s, ev, fx, 'nothing is left of it');
  }
}
// The ward a creature has from a spell (the `ward` step: Sanctuary) ends when it makes an attack roll, casts a spell or deals damage.
export function endWards(s, ev, id, why) {
  for (const fx of [...effectsOf(s)]) if (fx.parts.some((p) => !p.ended && p.ward && p.target === id)) endEffect(s, ev, fx, why);
}
// A part with `ends: { on: 'acts' }` (Invisibility: "ends early for a target immediately after it makes an attack roll, deals damage, or casts a spell") ends when its creature does one of the three, from the places a Sanctuary ward ends, but AFTER the roll for an attack (the attack that ends it still has the Advantage Invisible gives, #1206). Only that creature's part ends, not the other targets' parts of an upcast spell; the effect ends when nothing is left of it. Greater Invisibility has no such ending.
// The `acts` parts a creature has now (a cast takes them before the spell is made, and ends only those afterwards: the Invisibility the cast itself gives stays).
export const actsParts = (s, id) => new Set(effectsOf(s).flatMap((fx) => fx.parts.filter((p) => !p.ended && p.ends?.on === 'acts' && p.target === id)));
export function endActs(s, ev, id, why, only = null) {
  for (const fx of [...effectsOf(s)]) {
    const mine = fx.parts.filter((p) => !p.ended && p.ends?.on === 'acts' && p.target === id && (only === null || only.has(p)));
    if (!mine.length) continue;
    for (const p of mine) endPart(s, ev, fx, p);
    if (spent(fx)) endEffect(s, ev, fx, why);
  }
}
// An effect whose every part has ended has nothing left to do.
// `ends.keeps` (Heat Metal): a part that ended with it leaves the spell standing, though nothing is left on any creature.
const spent = (fx) => fx.parts.length > 0 && fx.parts.every((p) => p.ended && !p.ends?.keeps);

// The turn now being taken, as a part records it: a part made in a creature's turn does not end
// at the end of that same turn ("until the end of its next turn"). Named by the fight, the round and
// whose turn it is, not by its place in the order: a creature has one turn a round, and its place can
// move while the turn goes on (stepping away, a creature joining the fight; engine/resolve.js).
// Before the first turn of a fight (`turn: -1`) it is the place.
export const turnKey = (s) => (s.encounter ? `${s.encounter.id}:${s.encounter.round}:${s.encounter.order[s.encounter.turn]?.id ?? s.encounter.turn}` : null);
// Is this stamp the turn now being taken? Before state version 22 a stamp named the place in the order
// (`fight:round:index`); migrate.js rewrites those, and one that comes back unmigrated (an undo step or
// a copy kept from before) is still read as the turn at that place. No creature's id is only digits.
const OLD = /^-?\d+$/;
export function thisTurn(s, key) {
  if (typeof key !== 'string' || !s.encounter) return false;
  if (key === turnKey(s)) return true;
  const last = key.slice(key.lastIndexOf(':') + 1);
  return OLD.test(last) && !s.entities[last] && key === `${s.encounter.id}:${s.encounter.round}:${s.encounter.turn}`;
}
// A stamp of the fight going on in the old form, named by creature as now: the creature at that place
// in the order as it stands (migrate.js). Anything else is returned as it is.
export function restamp(enc, key) {
  if (!enc || typeof key !== 'string') return key;
  const m = /^(-?\d+):(-?\d+):(-?\d+)$/.exec(key);
  if (!m || Number(m[1]) !== enc.id) return key;
  const id = enc.order?.[Number(m[3])]?.id;
  return id ? `${m[1]}:${m[2]}:${id}` : key;
}
// A part with `ends.second` (Sleep, Sleep Breath) is not one: it waits for its creature's turn end only while the spell runs. If the spell's time runs out first it ends with it, and no second save is made (the spell is over: it has nothing to put on the creature).
export const ownTiming = (p) => !p.ended && (p.ends?.on === 'turnStart' || p.ends?.on === 'turnEnd') && p.ends.second !== true;

// The DM changes how long a lasting effect has left (`effectTime`, docs/specs/rules-expansion.md, "Build notes: T2 effect edit"). `a` is the action: `rounds` for an effect timed by a fight, `minutes` for one timed by the clock,
// counted from now. Gives `{ until }`, the effect's new end (its `turn` kept), or `{ refuse }`, the words for a DM who cannot have it. It changes nothing: the caller sets `fx.until` once it has been given one.
export const MOST_MINUTES = 1000000;            // the bound `advanceTime` has
export function retimed(s, fx, a) {
  const u = fx.until;
  if (!u) return { refuse: `${fx.name} has no time to change: it lasts until the DM ends it.` };
  const live = fx.parts.filter((p) => !p.ended);
  if (live.length && live.every(ownTiming)) return { refuse: `${fx.name} ends on turn boundaries of its own: a new time would change none of them.` };
  const rounded = u.enc !== undefined;
  if (rounded && s.encounter?.id !== u.enc) return { refuse: `${fx.name} is timed by a fight that is not on.` };
  const key = rounded ? 'rounds' : 'minutes', other = rounded ? 'minutes' : 'rounds';
  if (a[other] !== undefined || a[key] === undefined) return { refuse: `${fx.name} is timed in ${key}${rounded ? ' of the fight' : ' of the world clock'}: give ${key}, and not ${other}.` };
  const n = a[key];
  if (rounded) {
    if (!Number.isInteger(n) || n < 1) return { refuse: `${fx.name} needs a whole number of rounds, at least 1.` };
    if (n > MOST_MINUTES / ROUND) return { refuse: `${fx.name} cannot last more than ${MOST_MINUTES / ROUND} more rounds.` };
    return { until: { ...u, round: s.encounter.round + n } };
  }
  if (typeof n !== 'number' || !Number.isFinite(n) || n < ROUND - EPS) return { refuse: `${fx.name} needs at least 1 round (${ROUND} minute) more.` };
  if (n > MOST_MINUTES) return { refuse: `${fx.name} cannot last more than ${MOST_MINUTES} more minutes.` };
  return { until: { ...u, clock: s.clock + n } };
}

// An effect's time ran out: it ends, except parts that keep their own turn boundary.
function expire(s, ev, fx) {
  // A wall that was held to the end of its time stays for good (Wall of Stone: "If you maintain your Concentration on this spell for its full duration, the wall becomes permanent").
  if (fx.conc) for (const p of fx.parts) if (p.wall && !p.ended) p.wall.kept = true;
  // A creature banished for the spell's whole time (a `banish` part) is one that "doesn't return" if its type is among those the step names (the effect's time ran out, not Concentration broken or a dispel).
  for (const p of fx.parts) if (p.banish && !p.ended) p.banish.full = true;
  // What a counted save's failures put on a creature stays if the spell ran its whole time under Concentration (Flesh to Stone: "the target is Petrified until ... Greater Restoration"):
  // the condition is let go of the effect, which then ends without taking it away.
  if (fx.conc) for (const p of fx.parts) if (p.stays && !p.ended) { const t = s.entities[p.target], c = t?.cond[p.cond]; if (c?.effect !== undefined) { delete c.effect; ev.push({ type: 'note', id: t.id, text: `${t.name} stays ${p.cond} until a spell like Greater Restoration frees it` }); } p.ended = true; }
  if (!fx.parts.some(ownTiming)) return endEffect(s, ev, fx, 'its time ran out');
  for (const p of fx.parts) if (!ownTiming(p)) endPart(s, ev, fx, p);
  fx.until = null; fx.bound = true;
}

// A creature that is barred from casting spells (a `noCast` part, effects.js: Befuddlement): the lasting effect that bars it, or undefined. Engine/casting.js refuses a cast beside Rage's `noSpells`.
// The effect, if any, whose part bars the creature's action and Bonus Action (`noActions`, #2295: Stinking Cloud's Poisoned).
export const actBar = (s, e) => effectsOf(s).find((fx) => fx.parts.some((p) => p.noActions && !p.ended && p.target === e.id));
// The effect, if any, that keeps the creature from ending its own Prone condition (`noStand`, #2295: Hideous Laughter's "it can't end the Prone condition on itself"). Every place a creature gets up by itself asks this.
export const standBar = (s, e) => effectsOf(s).find((fx) => fx.parts.some((p) => p.noStand && !p.ended && p.target === e.id));
export const castBar = (s, e) => effectsOf(s).find((fx) => fx.parts.some((p) => p.noCast && !p.ended && p.target === e.id));
// A bar on casting ends (the repeated save passed, or a spell freed the creature); the effect goes with it when nothing else of it is left.
export function endNoCast(s, ev, fx, p, why) {
  endPart(s, ev, fx, p);
  if (spent(fx)) endEffect(s, ev, fx, why);
}
// The days a `noCast` part waits are on the world's clock. For each live bar whose save is due, the roll is the engine's (`ON.noCast`, set in engine/casting.js, answers whether the creature passed);
// a pass ends the bar, a failure puts the next save a period on. A clock that jumped over several periods owes one save for each, until one passes. A dead creature is not rolled for.
function recheckBars(s, ev) {
  for (const fx of [...effectsOf(s)]) {
    for (const p of [...fx.parts]) {
      for (let n = 0; n < 100 && p.noCast && !p.ended && p.noCast.next <= s.clock + EPS; n++) {
        const t = s.entities[p.target];
        if (!t || t.dead || !ON.noCast) break;
        const ok = ON.noCast(s, ev, fx, p, t);
        if (ok) { endNoCast(s, ev, fx, p, `${t.name} can cast spells again`); break; }
        p.noCast.next += p.noCast.days * 1440;
      }
    }
  }
}

// The world clock moved: end whatever has run out.
export function tick(s, ev) {
  // Everyone under water holds its breath through the time that passed since the clock was last looked at (engine/rolls.js `breathe`). `breathAt` is that moment, kept
  // from one look to the next. It is written only once a game has had a creature under water (a table that never swims has no new field: its state is what it was), and it is
  // optional (no state version): a game with none works the first advance out from the `time` or `rest` event it just made, and from nothing else (that one is counted from now).
  if (Number.isFinite(s.clock) && (Number.isFinite(s.breathAt) || anyUnder(s))) {
    const told = ev.findLast?.((x) => x?.type === 'time' || x?.type === 'rest');
    const from = Number.isFinite(s.breathAt) ? s.breathAt : told?.type === 'time' ? s.clock - told.minutes : told?.short === true ? s.clock - 60 : told ? s.clock - 480 : s.clock;
    const dt = s.clock - from;
    s.breathAt = s.clock;
    if (dt > EPS) ON.breath?.(s, ev, null, Math.round(dt * 60), false);
  }
  // A whole form (Polymorph) ends on the creature when it has no Temporary Hit Points left, however they went (a rest clears them; damage ends it as it soaks).
  for (const e of Object.values(s.entities)) {
    const fx = e.form?.whole === true && !(e.tempHp > 0) ? effectsOf(s).find((x) => x.id === e.form.fx) : null;
    if (fx) endEffect(s, ev, fx, `${e.name} has no Temporary Hit Points left`);
  }
  for (const fx of [...effectsOf(s)]) if (fx.until?.clock !== undefined && fx.until.clock <= s.clock + EPS) expire(s, ev, fx);
  recheckBars(s, ev);
}

// A counted repeat save (`ends.tally`: Flesh to Stone, Contagion): the part keeps `tally: { ok, bad }`, the successes and the failures, which need not be consecutive. The save that brings
// successes to the tally ends the part (and the spell, if nothing else of it is left); the save that brings failures to it stops the saves (`done`) and runs the ending's `onFails` on the creature.
// Players are sent the tally only of a creature of their own (view.js sends a seen creature's condition alone, and nothing of an unknown one).
function tallied(s, ev, fx, p, t, success) {
  const n = p.ends.tally, c = (p.tally ??= { ok: 0, bad: 0 });
  c[success ? 'ok' : 'bad']++;
  // "The spell ends on the target": everything the effect put on this creature ends (its condition, a modifier with it), the spell goes on for any other creature; the effect ends when nothing is left (`spent`).
  if (c.ok >= n) { for (const q of fx.parts) if (q.target === t.id) endPart(s, ev, fx, q); return; }
  if (c.bad < n) return;
  c.done = true;
  if (p.ends.onFails) ON.tallyFail?.(s, ev, fx, p, t);
}

// The Help action ends when its helper's next turn would start, whether or not a turn is taken there (down, dead, held), and whatever clock it has. Asked by `advanceTurn` (engine/resolve.js) as each place comes round.
export function helperPlace(s, ev, id) {
  for (const fx of [...effectsOf(s)]) if (fx.help && fx.source === id) endEffect(s, ev, fx, 'its time ran out');
}

// A new round began. Effects timed in rounds normally end on their source's turn; this catches
// those whose source no longer takes turns.
export function roundStarted(s, ev) {
  const enc = s.encounter;
  for (const fx of [...effectsOf(s)]) if (fx.until?.enc === enc.id && enc.round > fx.until.round) expire(s, ev, fx);
  tick(s, ev);
}

// `who`: the creature whose turn it was when the part was made ("until the end of the current turn":
// Multiattack Defense, Superior Hunter's Defense).
// `of: 'caster'` (Conjure Fey: "until the start of your next turn" for a creature the spirit hits): the one that made the source, its master (`bond.to`); a source with no master is its own caster.
const whose = (s, fx, p) => (p.ends.of === 'current' ? p.ends.who ?? p.target : p.ends.of === 'source' ? fx.source : p.ends.of === 'caster' ? s.entities[fx.source]?.bond?.to ?? fx.source : p.ends.who ?? p.target);

// When a lasting effect held only by its parts ends, for the log (#2200: in place of "until its parts end"), read from the endings of the parts still on. `name(id)`: how the
// reader's screen names a creature. '' when it cannot be told (the effect is gone, or whose turn it waits for is not known to the reader).
export function partsEndWords(s, fx, name) {
  const said = new Set();
  for (const p of fx?.parts ?? []) {
    if (p.ended) continue;
    if (p.noCast || p.ends?.on === 'save') said.add('until a saving throw ends it');
    else if (p.ends?.on === 'turnStart' || p.ends?.on === 'turnEnd') {
      const id = whose(s, fx, p);
      if (!s.entities?.[id]) return '';
      said.add(p.ends.of === 'current' ? 'until the end of the current turn' : `until the ${p.ends.on === 'turnStart' ? 'start' : 'end'} of ${name(id)}'s next turn`);
    } else if (p.ends?.on === 'damaged') said.add(`until ${s.entities?.[p.target] ? name(p.target) : 'the creature'} takes damage`);
  }
  if (!fx?.parts?.some((p) => !p.ended)) return '';
  return said.size === 0 ? 'until something ends it' : said.size <= 2 ? [...said].join(' and ') : 'each part for its own time';
}

// The repeated save of an ending (`ends.on: 'save'` at a turn boundary, and the one `ends.second` makes once): rolled with the part's own DC, a spell's as magical (another source's is not known), with Legendary Resistance's last word. Returns whether it succeeded.
// A save repeated for magic that puts a creature to sleep is a save against that magic, as the first was (#1620, review of #1617): it carries the `sleep` key of the save that laid it, so that a creature that has come to be immune to
// Exhaustion, or an elf's Trance, succeeds on the repeat as on the first. The key is on the part (#1628, DEBT T362: rolls.js `ending` keeps the first save's `sleep` on the part that repeats a save), so a homebrew spell's and a creature's
// action's repeat carries it as a spell of the SRD does. A part saved before that has none: for a spell it is read from the spell's entry (modifiers.js `sleepOfSpell`), as it was. Null for the rest.
const sleepOf = (fx, p) => (typeof p.sleep === 'string' ? p.sleep : fx.spell ? sleepOfSpell(fx.spell) : null);
function repeatSave(s, ev, fx, p, e, kit) {
  const { used, ...sv } = kit.savingThrow(s, e, p.ends.save, p.dc, null, null, null, null, ev, p.cond ? [p.cond] : null, fx.spell ? true : undefined, null, sleepOf(fx, p));
  const saved = { type: 'save', id: e.id, abil: p.ends.save, dc: p.dc, ...sv, against: fx.name, ...savedBy(s, fx, undefined, p), ...srcOf(s, fx.source, fx.id) };
  ev.push(saved);
  useUp(s, ev, used ?? []);
  kit.resistFailure?.(s, e, sv, { matters: true }, ev, saved);
  return sv.success === true;
}

// Compulsion (#1685, `ends: { on: 'save', save, at: 'moved' }`): "After moving in this way, a target repeats the save, ending the spell on itself on a success." Made by the engine's walk of a directed creature
// (engine/movement.js `compelled`) once it has moved; a success ends the part (the spell on that creature alone) and the effect when nothing is left of it. Returns whether the save succeeded, or null if the part is not one.
export function movedSave(s, ev, fx, p, e, kit) {
  if (p.ended || p.target !== e.id || e.dead || !(p.ends?.on === 'save' && p.ends.at === 'moved') || !Number.isFinite(p.dc)) return null;
  const success = repeatSave(s, ev, fx, p, e, kit);
  if (success) { endPart(s, ev, fx, p); if (spent(fx)) endEffect(s, ev, fx, 'nothing is left of it'); }
  return success;
}

function boundary(s, ev, e, kit, when) {
  const was = starting;
  starting = when === 'turnStart' ? e.id : null;
  try { boundaryRun(s, ev, e, kit, when); } finally { starting = was; }
}
function boundaryRun(s, ev, e, kit, when) {
  const enc = s.encounter, now = turnKey(s);
  for (const fx of [...effectsOf(s)]) {
    if (when === 'turnStart' && fx.until?.enc === enc?.id && e.id === (fx.until.turn ?? fx.source) && enc.round >= fx.until.round) { expire(s, ev, fx); if (!effectsOf(s).includes(fx)) continue; }
    for (const p of fx.parts) {
      if (p.ended || !p.ends) continue;
      if (p.ends.on === when && whose(s, fx, p) === e.id && !(when === 'turnEnd' && thisTurn(s, p.born))) {
        // `ends.second` (#1615, Sleep: "until the end of its next turn, at which point it must repeat the save"): the condition ends at this turn's end whatever the save says (it is why the save is made); on a failure the ending's
        // `onFails` is laid on the creature, as part of the same lasting effect, after the condition has ended (the same steps a counted save's failures run: engine/resolve.js `ON.tallyFail`). No DC, no save (engine/rolls.js `ending` told the DM).
        const failed = p.ends.second === true && !e.dead && typeof p.ends.save === 'string' && Number.isFinite(p.dc) ? !repeatSave(s, ev, fx, p, e, kit) : false;
        endPart(s, ev, fx, p);
        if (failed) ON.tallyFail?.(s, ev, fx, p, e);
      }
      else if (p.ends.on === 'save' && p.ends.at === when && p.target === e.id && !p.tally?.done) {
        const success = repeatSave(s, ev, fx, p, e, kit);      // a spell's repeated save is magical; another's source is not known
        if (p.ends.tally === undefined) {
          // `whole` (#2295): "ending the spell on a success", for a spell that put more than the part on: the one save ends everything on that creature. Another target's parts stand
          // (an upcast Hideous Laughter), and the effect ends when nothing is left (`spent`), as with a tally.
          if (success) for (const q of p.ends.whole === true ? fx.parts.filter((x) => x.target === p.target) : [p]) endPart(s, ev, fx, q);
        }
        else tallied(s, ev, fx, p, e, success);
      }
    }
    if (effectsOf(s).includes(fx) && spent(fx)) endEffect(s, ev, fx, 'nothing is left of it');
  }
}
// A turn boundary is also where a swimmer's breath is looked at (`secs` 0: surfacing is noticed here), and where a game with no `breathAt` yet takes the clock as it is, so that
// the first round of a fight counts.
const watch = (s, ev, e, turnEnd) => { if (!Number.isFinite(s.breathAt) && Number.isFinite(s.clock) && anyUnder(s)) s.breathAt = s.clock; ON.breath?.(s, ev, e, 0, turnEnd); };
export const turnStarted = (s, ev, e, kit) => { boundary(s, ev, e, kit, 'turnStart'); watch(s, ev, e, false); };
export const turnEnded = (s, ev, e, kit) => { boundary(s, ev, e, kit, 'turnEnd'); watch(s, ev, e, true); };

// The fight is ending (call before the encounter is cleared). Whatever was counted in rounds
// carries on by the clock, and whatever was waiting for a turn boundary ends now.
export function fightOver(s, ev) {
  const enc = s.encounter;
  for (const fx of [...effectsOf(s)]) {
    if (fx.help === 'attack') { endEffect(s, ev, fx, 'the fight ended'); continue; }      // a distraction is a fight's
    if (fx.until?.enc === enc.id) fx.until = { clock: s.clock + Math.max(0, fx.until.round - enc.round) * ROUND };
    for (const p of fx.parts) if (!p.ended && (p.ends?.on === 'turnStart' || p.ends?.on === 'turnEnd')) {
      // A second save (`ends.second`) that was still to come: there is no turn to make it at. The condition ends as any waiting for a turn does, and the DM is told what is left to it (the DM alone: `partial`, no actor).
      const t = s.entities[p.target];
      if (p.ends.second === true && t && !t.dead) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${t.name}'s ${String(p.ends.save).toUpperCase()} save at the end of its next turn${Number.isFinite(p.dc) ? ` (DC ${p.dc})` : ''} was still to come when the fight ended, so the engine did not roll it. The DM rolls it when that turn would have ended, and on a failure puts ${(p.ends.onFails ?? []).map((x) => x?.condition).filter(Boolean).join(' and ') || 'what the entry says'} on it.` });
      endPart(s, ev, fx, p);
    }
    if (spent(fx)) endEffect(s, ev, fx, 'the fight ended');
  }
  tick(s, ev);
}

// A creature took damage, from `by` (a creature's id, or null): what was to end when it did ends
// (`ends.on: 'damaged'`: Turn Undead's and Abjure Foes' Frightened, "until it takes any damage";
// with `by: 'source'`, only damage from the effect's source or its allies: Charm Monster;
// with `whole: true`, the whole lasting effect ends, every part on every target: Animal Friendship), and a
// save repeated whenever it takes damage is made (`ends: { on: 'save', at: 'damaged' }`: Dominate Monster).
export function damaged(s, ev, t, by = null, kit = null) {
  const side = (id) => s.entities[id]?.side;
  for (const fx of [...effectsOf(s)]) {
    for (const p of fx.parts) {
      if (p.ended || p.target !== t.id || !p.ends) continue;
      if ((p.ends.on === 'damaged' || p.ends.orDamaged) && (p.ends.by !== 'source' || (by !== null && side(by) !== undefined && side(by) === side(fx.source)))) { if (p.ends.whole === true) { endEffect(s, ev, fx, 'a creature it held took damage'); break; } endPart(s, ev, fx, p); }
      else if (p.ends.on === 'save' && (p.ends.at === 'damaged' || p.ends.damaged === 'advantage') && kit && !t.dead) {
        // `damaged: 'advantage'` (#2295, Hideous Laughter): the save of a turn boundary is made again each time the creature takes damage, with Advantage.
        const { used, ...sv } = kit.savingThrow(s, t, p.ends.save, p.dc, null, null, null, p.ends.damaged === 'advantage' ? 'it took damage' : null, ev, p.cond ? [p.cond] : null, fx.spell ? true : undefined, null, sleepOf(fx, p));
        const saved = { type: 'save', id: t.id, abil: p.ends.save, dc: p.dc, ...sv, against: fx.name, ...savedBy(s, fx, undefined, p), ...srcOf(s, fx.source, fx.id) };
        ev.push(saved);
        useUp(s, ev, used ?? []);
        kit.resistFailure?.(s, t, sv, { matters: true }, ev, saved);
        if (sv.success) for (const q of p.ends.whole === true ? fx.parts.filter((x) => x.target === p.target) : [p]) endPart(s, ev, fx, q);
      }
    }
    if (spent(fx)) endEffect(s, ev, fx, 'a creature it held took damage');
  }
}

// What a shake would end on a creature (`ends: { shake: true }`, #1612): its live parts that say they end when another creature takes an action to shake it awake (Sleep, Hypnotic Pattern, Eyebite's Asleep, the
// Pseudodragon's Unconscious). Each is { fx, p }. The engine's `use` asks it before it spends anything.
export function shakeParts(s, id) {
  const out = [];
  for (const fx of effectsOf(s)) for (const p of fx.parts) if (!p.ended && p.target === id && p.ends?.shake === true) out.push({ fx, p });
  return out;
}
// The shake is done: every such part on the creature ends as it would on damage (`damaged` above: its own part, the parts held only while it, `whole` the whole effect, `keeps` the spell goes on after it), and
// an effect left with nothing ends. Returns the names of what was ended, once each.
export function shaken(s, ev, t) {
  const names = [];
  for (const { fx, p } of shakeParts(s, t.id)) {
    if (p.ended || !effectsOf(s).includes(fx)) continue;
    if (!names.includes(fx.name)) names.push(fx.name);
    if (p.ends.whole === true) { endEffect(s, ev, fx, 'a creature was shaken awake'); continue; }
    endPart(s, ev, fx, p);
    if (spent(fx)) endEffect(s, ev, fx, 'a creature was shaken awake');
  }
  return names;
}

// Parts used up (a modifier with `uses: 1` that has just applied: Guiding Bolt's Advantage).
export function useUp(s, ev, parts) {
  for (const p of parts) {
    const fx = effectsOf(s).find((x) => x.parts.includes(p));
    if (!fx || p.ended) continue;
    endPart(s, ev, fx, p);
    if (spent(fx)) endEffect(s, ev, fx, 'it was used');
  }
}

// ---------- Concentration ----------

export const concentrating = (s, id) => effectsOf(s).filter((fx) => fx.conc && fx.source === id);
export function breakConcentration(s, ev, id, why) {
  for (const fx of concentrating(s, id)) endEffect(s, ev, fx, why);
}
// Damage to someone concentrating: a Constitution save, DC 10 or half the damage if higher, at most 30.
export function concentrationCheck(s, ev, t, amount, kit) {
  // Relentless Hunter (`steadfast: { spell }`): damage can't break Concentration on that spell.
  const held = concentrating(s, t.id).filter((fx) => !(t.feats ?? []).some((f) => f.steadfast && f.steadfast.spell === fx.spell));
  if (!held.length || amount <= 0) return;
  const dc = Math.min(30, Math.max(10, Math.floor(amount / 2)));
  const { used, ...sv } = kit.savingThrow(s, t, 'con', dc, 'concentration', null, null, null, ev, null, false);      // from damage, not from magic (SRD)
  const saved = { type: 'concentration', id: t.id, dc, ...sv, name: held.map((fx) => fx.name).join(', ') };
  ev.push(saved);
  useUp(s, ev, used ?? []);
  kit.resistFailure?.(s, t, sv, { matters: true }, ev, saved);          // Legendary Resistance: a resisted save keeps the Concentration
  if (!sv.success) breakConcentration(s, ev, t.id, `${t.name} lost Concentration`);
}
// A part that ends at its source's own turn boundary ("until the end of your next turn": Starry Wisp's light and its denial of Invisible, Guiding Bolt, Ray of Frost) has no boundary left once its source is dead:
// it ends with it, and so does the effect once nothing is left of it (#1688; lead ruling, DEBT T398). Called wherever a creature dies: `concentrationLost` (a kill, massive damage), a third failed Death Saving
// Throw (engine/rolls.js `deathSave`) and damage to a creature already dying (engine/resolve.js `damage`). A creature taken off the map (`remove`) ends what it made whole there; one at 0 Hit Points still takes its turns.
export function sourceDied(s, ev, t) {
  for (const fx of [...effectsOf(s)]) {
    if (fx.source !== t.id) continue;
    for (const p of fx.parts) if (!p.ended && p.ends?.of === 'source' && p.ends.second !== true && (p.ends.on === 'turnStart' || p.ends.on === 'turnEnd')) endPart(s, ev, fx, p);
    if (effectsOf(s).includes(fx) && spent(fx)) endEffect(s, ev, fx, `${t.name} died`);
  }
}
// Anything that stops a creature acting also ends what it was concentrating on.
export function concentrationLost(s, ev, t, why) {
  if (!(t.dead || t.hp <= 0 || incapacitated(t))) return;
  breakConcentration(s, ev, t.id, why);
  if (t.dead) sourceDied(s, ev, t);
  // Rage ends on being Incapacitated; `fragile: 'unconscious'` only on being Unconscious (Persistent Rage), or down or dead.
  const ends = (fx) => fx.fragile === true || t.dead || t.hp <= 0 || has(t, fx.fragile);
  for (const fx of effectsOf(s).filter((x) => x.fragile && x.source === t.id && ends(x))) endEffect(s, ev, fx, why);
}
