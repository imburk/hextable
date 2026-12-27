// Rests, time and rewards (engine.js): rest, shortRest, advanceTime, chronicle, and the rewards of
// a fight (rewards.js).
import { roll } from '../rng.js';
import { CONTENT, SPELLS } from '../content/index.js';
import { lintRecord } from '../content/schema.js';
import { fadeOnRest, tick } from '../durations.js';
import { rewardActions } from '../rewards.js';
import { attuneProblem, derive, itemName, spellWindow } from '../derive.js';
import { control, endRest, ent, fail, featOf, hpOpts, mod, rollFor } from './shared.js';
import { needsText } from '../travelrules.js';
import { unknown } from '../vision.js';
import { deathSavesOver, heal } from './rolls.js';
import { newProblems, remake, tryLand } from './sheets.js';
import { vanish } from './resolve.js';

// ---------- dawn (DEBT C14, #284) ----------
// The world clock counts minutes from midnight of the first day (scenario.js starts it at 08:00); dawn is
// taken as 06:00 each day. Whenever a rest or advanceTime carries the clock past one or more dawns, every
// magic item on a built character's sheet with `charges.regain` regains that roll of charges for each dawn,
// up to its most (SRD item descriptions: "regains 1d6 + 1 expended charges daily at dawn"). An item with
// charges and no `regain` (the Chime of Opening's ten uses) gets none back. The clock moving in a fight
// (rounds) is not watched, and "once a dawn" uses are not tracked; the DM is told of those
// held (a `manual` for the DM alone).
// `who` is the creatures the dawns come to: by default everyone in play; a place unparked (docs/specs/travel.md,
// Decision 5, "Catching up") gives the dawns it missed to the creatures that were there (engine/travel.js).
const MAX_ADVANCE = 1000000;                                          // minutes in one advanceTime: the same bound as an adventure module's starting clock (adventure.js)
export const DAWN = 6 * 60;
export const dawnsBetween = (from, to) => Math.max(0, Math.floor((to - DAWN) / 1440) - Math.floor((from - DAWN) / 1440));
export function dawn(s, from, ev, who = Object.values(s.entities)) {
  const n = dawnsBetween(from, s.clock);
  if (!n) return;
  const daily = [];
  for (const e of who) {
    for (const x of Array.isArray(e.sheet?.items) ? e.sheet.items : []) {
      const def = CONTENT.items[x?.item];
      if (!def) continue;
      if (/once a dawn|until the next dawn/i.test(def.text) && !def.charges) daily.push(`${e.name}'s ${itemName(def, x)}`);
      const c = def.charges;
      if (!c?.regain || x.charges === undefined || x.charges >= c.max) continue;
      const was = x.charges, rolls = [];
      for (let i = 0; i < n && x.charges < c.max; i++) {
        const r = roll(s, c.regain);
        rolls.push(r);
        x.charges = Math.min(c.max, x.charges + r.total);
      }
      const now = x.charges;
      ev.push({ type: 'recharged', id: e.id, key: x.id, item: itemName(def, x), pack: def.id, gained: now - was, charges: now, max: c.max,
        dice: c.regain, rolls: rolls.map((r) => r.total) });
    }
  }
  if (daily.length) ev.push({ type: 'manual', actor: null, name: 'Dawn', partial: true,
    text: `Dawn${n > 1 ? ` (${n} of them)` : ''}: uses that come back once a dawn are the DM's to restore, as the engine does not track them: ${daily.join(', ')}.` });
}

// One Hit Point Die spent at a Short Rest (SRD): the largest left first (the one a player would spend), the die plus the Constitution
// modifier, at least 1. The DM's `spend` on `shortRest` and a player's `spendHitDie` both come here. The caller has checked the dice
// and the Hit Points.
// `size` (a die size the caller has checked with `dieSize`) says which; left out, the largest.
function spendDie(s, e, ev, size) {
  e.hd--;
  size ??= e.hdBy ? Math.max(...Object.keys(e.hdBy).filter((d) => e.hdBy[d] > 0).map(Number)) : e.hitDie;
  if (e.hdBy) e.hdBy[size]--;
  // Outside dice (docs/specs/outside-dice.md, Decision 5; stage O1a): a Hit Point Die a player spends is theirs to roll (kind `heal`). The DM's `spend` on a Short Rest is the DM's action, so the game rolls it.
  const [r, outside] = rollFor(s, e, 'heal', { label: `Hit Point Die (d${size})`, ev, bonus: mod(e.abil.con) }, () => roll(s, `1d${size}`));
  heal(s, e, Math.max(1, r.total + mod(e.abil.con)), ev, { dice: r.dice, bonus: mod(e.abil.con), by: e.id, ...outside });
}

// The unspent Hit Point Dice by size ({ 10: 1, 8: 2 }); a creature with no `hdBy` has `hd` of its one size.
const diceLeft = (e) => e.hdBy ?? (e.hitDie ? { [e.hitDie]: e.hd ?? 0 } : {});
// A die size asked for (SRD: the player chooses which to spend): a whole positive number the creature has an unspent die of.
function dieSize(e, size) {
  (Number.isInteger(size) && size > 0) || fail('Name a die size as a whole number, such as 8 for a d8.');
  (diceLeft(e)[size] ?? 0) > 0 || fail(`${e.name} has no d${size} Hit Point Die left.`);
  return size;
}

// A Long Rest says who got nothing from it, and why (#1386). SRD "Long Rest": "To start a Long Rest, you must have at least 1 Hit Point"; "Stabilizing a Character": "A Stable
// creature that isn't healed regains 1 Hit Point after 1d4 hours." So a creature that began the rest at 0 Hit Points ends it on 1 (Stable all the while, or made Stable or woken
// by the Death Saving Throws it rolled as the hours passed) with nothing else back. The 1d4 hours are rolled for each Stable creature on the table's dice (`rest`, #1624) and said:
// "after 3 hours". The rule is kept; it is said.
// One `manual` note for the party's own, which every player is sent and the client writes in the log, and which makes the card in the DM's to-do tray (todo.js `noteManual`): it
// names no creature as its actor, since nothing of theirs waits for the DM. A creature that is not the party's (the DM's rest of `ids`) is said to the DM alone (`partial`): the
// party may not know of it. The dead are not named (their deaths were told). A creature still dying at the end (one the engine rolled no saves for: not the party's) is in the
// same note, which has one shape for all three: who, what each got, what the DM may do (#1624, DEBT T277 (4)).
// What the rules leave to the DM is said in words and not done: the Stable creature's own Long Rest, begun when it woke, would finish N hours after the others', but the one clock
// moves a whole eight hours for a rest the DM calls (`rest` with `ids`), and a Long Rest is never moved for the others.
const listed = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const hours = (n) => `${n} hour${n === 1 ? '' : 's'}`;
function unrested(missed, ev) {
  for (const party of [true, false]) {
    const mine = missed.filter((m) => (m.e.side === 'party') === party);
    if (!mine.length) continue;
    const stable = mine.filter((m) => m.how === 'stable'), woke = mine.filter((m) => m.how === 'woke'), dying = mine.filter((m) => m.how === 'dying');
    const names = (l) => listed(l.map((m) => m.e.name)), it = (l) => (l.length === 1 ? 'it' : 'them'), has = (l) => (l.length === 1 ? 'has' : 'have');
    const up = [...stable, ...woke];
    const got = [
      ...(stable.length ? [`${listed(stable.map((m) => `${m.e.name} was Stable and regained 1 Hit Point after ${hours(m.hours)}`))} (a Stable creature that isn't healed does after 1d4 hours, rolled for each)`] : []),
      ...(woke.length ? [`${names(woke)} came round on a Death Saving Throw of 20, with 1 Hit Point`] : []),
      ...(dying.length ? [`${names(dying)} ${dying.length === 1 ? 'is' : 'are'} still dying at 0 Hit Points: no Death Saving Throws were rolled for ${it(dying)} through the eight hours`] : []),
    ];
    const may = [
      ...(up.length ? [`${up.length === 1 ? 'It has' : 'They have'} no other Hit Points, spell slots, features or Hit Point Dice back.`] : []),
      ...(up.length ? [`The DM may call another Long Rest for ${it(up)} now that ${it(up) === 'it' ? 'it has' : 'they have'} a Hit Point.`] : []),
      ...(stable.length ? [`A Long Rest begun when ${stable.length === 1 ? 'it' : 'each'} woke would finish after the others': ${listed(stable.map((m) => `${m.e.name}'s ${hours(m.hours)} after`))}. The engine's one clock moves a whole 8 hours for a Long Rest the DM calls, so the DM keeps that difference by hand.`] : []),
      ...(dying.length ? [`The DM settles ${dying.length === 1 ? 'its' : 'their'} Death Saving Throws; a Long Rest can be called for ${it(dying)} once ${it(dying) === 'it' ? 'it has' : 'they have'} a Hit Point.`] : []),
    ];
    ev.push({ type: 'manual', actor: null, name: 'Long Rest', ...(party ? {} : { partial: true }),
      text: `${names(mine)} began this Long Rest at 0 Hit Points and got none of its benefits: a creature needs at least 1 Hit Point to start a Long Rest. ${got.join('; ')}. ${may.join(' ')}` });
  }
}

// The window to change spells that a rest opens (docs/specs/spells-on-the-sheet.md, Decision 3): each character that finished the rest, and whose classes or species let a spell change
// after it, may send `respell` (engine/characters.js) until it is done, a fight starts (engine.js, `closeWindows`) or its next rest, which closes the one before for everyone who rests.
function openWindows(s, who, finished, after) {
  for (const { id } of who) {
    const e = Object.hasOwn(s.entities, id) ? s.entities[id] : null;
    if (!e) continue;
    delete e.respell;
    if (finished.has(id) && e.kind === 'pc' && e.sheet && spellWindow(e.sheet, after)) e.respell = { after, used: {} };
  }
}

// A rest on the way (docs/specs/travel.md, Decision 6): any rest lets the mounts gallop again; a Long Rest that a traveller finished ends the travel day (its food and water are told, if they were not at
// the eight hours) and starts the count of hours afresh, and lets go of the hours kept from an earlier journey. A vessel that sails around the clock goes on while its passengers rest.
// `who` is all who rested; a rest of only some of the travellers (the DM's `ids`) is not the group's.
function restOnTheWay(s, minutes, who, rested, ev) {
  const j = s.journey;
  if (rested && s.world?.walked) { for (const id of rested) delete s.world.walked[id]; if (!Object.keys(s.world.walked).length) delete s.world.walked; }
  const slept = new Set(who.map((e) => e.id)), all = !Object.values(s.entities).some((e) => e.side === 'party' && !e.dead && !slept.has(e.id));
  // The mounts that galloped (`s.world.galloped`, engine/journeys.js) rest with the group, or with their own riders when only some of it rests.
  if (s.world?.galloped) {
    for (const id of Object.keys(s.world.galloped)) if (slept.has(id) || (Object.hasOwn(s.entities, id) && (all || slept.has(s.entities[id].rider)))) delete s.world.galloped[id];
    if (!Object.keys(s.world.galloped).length) delete s.world.galloped;
  }
  if (!j || !all) return;
  if (j.limit >= 1440) j.done = Math.min(j.total, j.done + minutes);
  if (!rested?.size) return;
  if (j.today > 0) dayOver(s, ev);
  j.today = 0; j.told = false;
}
// The end of a travel day: the DM is told, once, what each traveller needs and what going short does.
export function dayOver(s, ev) {
  const j = s.journey;
  if (j.told) return;
  j.told = true;
  const eats = j.travellers.map((id) => (Object.hasOwn(s.entities, id) ? s.entities[id] : null)).filter((e) => e && !e.dead);
  if (eats.length) ev.push({ type: 'manual', actor: null, name: 'Food and water', partial: true, text: needsText(eats) });
}

export const handlers = {
  rest(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can call a rest.');
    !s.encounter || fail("You can't rest in the middle of a fight.");
    // SRD Long Rest: all Hit Points back, Exhaustion down one level, features recharge. The dead stay
    // dead, other conditions stay, and a creature at 0 Hit Points can't start one. Temporary Hit
    // Points end. The party rests; `ids` names who rests instead (the DM resting monsters too),
    // and a monster's uses per day and spent recharges come back.
    let who = Object.values(s.entities).filter((x) => x.side === 'party' && !x.dead);
    if (a.ids !== undefined) {
      (Array.isArray(a.ids) && a.ids.length > 0 && a.ids.length <= 500) || fail('Name who rests.');
      who = [...new Set(a.ids)].map((id) => ent(s, id)).filter((x) => !x.dead);
    }
    const wasUp = new Set(who.filter((x) => x.hp > 0).map((x) => x.id));  // a Long Rest needs 1 Hit Point at its start: only these get its benefits
    deathSavesOver(s, 480, ev);                                          // the dying roll their saves through the eight hours (a 20 wakes one; the dead are out)
    who = who.filter((x) => !x.dead);
    const rested = new Set();                                            // who finished the Long Rest
    const missed = [];                                                   // who began it at 0 Hit Points and lives: [{ e, how }], said after the rest (`unrested`, #1386)
    for (const e of who) {
      if (!wasUp.has(e.id)) {                                              // it began the rest at 0 Hit Points: the saves are all it got
        if (e.hp > 0) { missed.push({ e, how: 'woke' }); continue; }       // woke on a 20 (1 Hit Point) during them: not rested
        if (e.cond.stable) { heal(s, e, 1, ev); missed.push({ e, how: 'stable' }); }   // a Stable creature regains 1 HP after 1d4 hours (rolled below, after the loop); at most 4 of the 8
        else missed.push({ e, how: 'dying' });
        continue;
      }
      rested.add(e.id);
      if (featOf(e, 'species-resourceful') && !e.inspired) { e.inspired = true; ev.push({ type: 'inspired', id: e.id, on: true, why: 'Resourceful' }); }   // Human: Heroic Inspiration at the end of a Long Rest
      if (e.maxLost) { e.maxHp += e.maxLost; delete e.maxLost; delete e.maxLostHits; ev.push({ type: 'maxHp', id: e.id, maxHp: e.maxHp, hp: e.hp }); }   // "If your Hit Point maximum was reduced, it returns to normal."
      Object.assign(e, { hp: e.maxHp, death: { s: 0, f: 0 }, slots: { ...e.slotsMax } });
      e.uses.secondWind = e.features.secondWind || 0;
      for (const f of e.feats ?? []) if (f.uses) e.uses[f.id] = f.uses.max;   // every feature with uses
      delete e.usesAway;                                                       // the spent uses of a subclass whose pack is away would have recharged too
      for (const f of e.feats ?? []) if (f.relentless) delete e.uses[f.id];   // Relentless Rage's DC is 10 again
      for (const f of e.feats ?? []) if (f.overchannel) delete e.uses[f.id];  // Overchannel is free again
      if (e.hitDie) e.hd = e.level;                                        // and all spent Hit Point Dice
      if (e.hitDice) e.hdBy = { ...e.hitDice };
      if (e.tempHp) { e.tempHp = 0; delete e.tempFx; }
      delete e.charges; delete e.spent;                                    // a monster's daily uses and spent recharges
      if (e.legend) e.legend.resisted = 0;                                 // Legendary Resistance comes back only for a creature the Long Rest names (docs/specs/legendary.md, Decision 2; not the party's rest)
      const ex = e.cond.exhaustion;
      if (ex && (ex.level ?? 1) > 1) { ex.level = (ex.level ?? 1) - 1; ev.push({ type: 'cond', id: e.id, cond: 'exhaustion', level: ex.level }); }
      else if (ex) { delete e.cond.exhaustion; ev.push({ type: 'condEnd', id: e.id, cond: 'exhaustion' }); }
    }
    fadeOnRest(s, ev, rested);                                           // a penalty that fades at each Long Rest (Raise Dead)
    endRest(s, ev);                                                      // a Long Rest ends an open Short Rest, and says so before it is told itself
    const from = s.clock;
    s.clock += 480;
    ev.push({ type: 'rest' });
    restOnTheWay(s, 480, who, rested, ev);
    // The 1d4 hours, on the table's dice: the party's Stable creatures roll first, then the rest, so a creature the party does not know of that the DM lists before a hero does not change the hero's hours (#1624 review; the later stream still shifts, T365 (3)).
    for (const m of [...missed.filter((m) => m.e.side === 'party'), ...missed.filter((m) => m.e.side !== 'party')]) if (m.how === 'stable') m.hours = roll(s, '1d4').total;
    unrested(missed, ev);
    dawn(s, from, ev);
    tick(s, ev);
    // A companion whose bond ends at its master's Long Rest (Wild Companion: "disappears when you finish a Long
    // Rest") vanishes once its master has finished one (companions.md, Decision 4). In the order kept, so it replays.
    for (const x of Object.values(s.entities)) {
      if (Object.hasOwn(s.entities, x.id) && !x.vanished && rested.has(x.bond?.to) && Array.isArray(x.bond.ends) && x.bond.ends.includes('longRest')) vanish(s, x, 'rest', ev);
    }
    // One in its master's pocket dimension (a familiar sent there, Find Familiar) is bound the same way: the Long Rest is
    // finished whether or not it is on the map, so it goes from the pocket (C9; the pocket keeps no other life of its own).
    // Told as a familiar dismissed from the pocket is (resolve.js, unpocketForever), with its own reason; players hear of
    // the party's own only.
    for (const m of Object.values(s.entities)) {
      if (!m.pocket || typeof m.pocket !== 'object' || !rested.has(m.id)) continue;
      for (const [id, x] of Object.entries(m.pocket)) {
        if (!(x?.bond?.to === m.id && Array.isArray(x.bond.ends) && x.bond.ends.includes('longRest'))) continue;
        delete m.pocket[id];
        ev.push({ type: 'vanished', id, name: x.name, why: 'rest', ...(x.side === 'party' ? { seen: true, party: true } : {}), pocket: true });
      }
      if (!Object.keys(m.pocket).length) delete m.pocket;
    }
    openWindows(s, who, rested, 'long');
  },
  // SRD Short Rest: an hour. { type: 'shortRest', ids?, spend?: { id: n }, recover?: { id: [slot levels] } }
  // Each who rests (the party when `ids` is not given) can spend Hit Point Dice (`spend`): each rolls
  // the die + Constitution modifier, at least 1. Features that come back on a Short Rest do; those
  // that come back on a Long Rest with some back on a Short Rest regain those; Pact Magic slots come
  // back; and a feature that recovers spell slots on a Short Rest (Arcane Recovery) takes `recover`.
  shortRest(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can call a rest.');
    !s.encounter || fail("You can't rest in the middle of a fight.");
    let who = Object.values(s.entities).filter((x) => x.side === 'party' && !x.dead);
    if (a.ids !== undefined) {
      (Array.isArray(a.ids) && a.ids.length > 0 && a.ids.length <= 500) || fail('Name who rests.');
      who = [...new Set(a.ids)].map((id) => ent(s, id)).filter((x) => !x.dead);
    }
    (a.open === undefined || typeof a.open === 'boolean') || fail('Say whether the rest stays open.');
    const spend = a.spend ?? {}, recover = a.recover ?? {};
    (spend && typeof spend === 'object' && recover && typeof recover === 'object') || fail('Say how many Hit Point Dice each spends.');
    // Everything is checked before anything changes.
    for (const [id, n] of Object.entries(spend)) {
      const e = ent(s, id);
      who.includes(e) || fail(`${e.name} isn't resting.`);
      if (n && typeof n === 'object' && !Array.isArray(n)) {                // counts by size: { 10: 1, 8: 2 }
        const left = diceLeft(e);
        for (const [d, c] of Object.entries(n)) {
          (Number.isInteger(c) && c >= 0) || fail('Spend a whole number of Hit Point Dice.');
          c <= (left[Number(d)] ?? 0) || (Number.isInteger(Number(d)) && Number(d) > 0 ? fail(`${e.name} has ${left[Number(d)] ?? 0} d${d} Hit Point Dice left.`) : fail('Name a die size as a whole number, such as 8 for a d8.'));
        }
      } else {
        (Number.isInteger(n) && n >= 0) || fail('Spend a whole number of Hit Point Dice.');
        n <= (e.hd ?? 0) || fail(`${e.name} has ${e.hd ?? 0} Hit Point Dice left.`);
      }
      e.hp > 0 || fail(`${e.name} is at 0 Hit Points and can't take a Short Rest.`);
    }
    // `restore`: those who use a feature that gives points back on a Short Rest (Sorcerous Restoration:
    // `restore: { of, max }`), regaining what was spent up to its most, for one of its uses.
    const restore = a.restore ?? [];
    Array.isArray(restore) || fail('Name who restores points.');
    new Set(restore).size === restore.length || fail('Name each creature that restores points once.');
    const refills = restore.map((id) => {
      const e = ent(s, id), f = (e.feats ?? []).find((x) => x.restore && (e.uses[x.id] ?? 0) > 0);
      who.includes(e) || fail(`${e.name} isn't resting.`);
      f || fail(`${e.name} has nothing that restores points now.`);
      return { e, f };
    });
    const plans = [];
    for (const [id, levels] of Object.entries(recover)) {
      const e = ent(s, id), f = (e.feats ?? []).find((x) => x.recover && (e.uses[x.id] ?? 0) > 0);
      who.includes(e) || fail(`${e.name} isn't resting.`);
      f || fail(`${e.name} has nothing that recovers spell slots now.`);
      (Array.isArray(levels) && levels.length > 0 && levels.every((l) => Number.isInteger(l) && l >= 1 && l <= f.recover.max)) || fail(`${f.name} recovers slots of level 1 to ${f.recover.max}.`);
      const most = Math.ceil(e.level / 2), total = levels.reduce((t, l) => t + l, 0);
      total <= most || fail(`${f.name} recovers ${most} levels of slots at most; that is ${total}.`);
      for (const l of new Set(levels)) levels.filter((x) => x === l).length <= (e.slotsMax?.[l] ?? 0) - (e.slots?.[l] ?? 0) || fail(`${e.name} hasn't spent that many level ${l} slots.`);
      plans.push({ e, f, levels });
    }
    deathSavesOver(s, 60, ev);                                           // the dying roll their saves through the hour (a 20 wakes one, still too late for this rest's dice)
    who = who.filter((x) => !x.dead);
    const up = [];                                                         // who finished the rest above 0 Hit Points
    for (const e of who) {
      if (e.hp <= 0) { ev.push({ type: 'manual', actor: e.id, name: 'Short Rest', text: `${e.name} is at 0 Hit Points and can't take a Short Rest.` }); continue; }
      const sp = spend[e.id] ?? 0;
      if (typeof sp === 'object') { for (const [d, c] of Object.entries(sp).sort((x, y) => y[0] - x[0])) for (let i = 0; i < c; i++) spendDie(s, e, ev, Number(d)); }
      else for (let i = 0; i < sp; i++) spendDie(s, e, ev);
      up.push(e.id);
      for (const f of e.feats ?? []) {
        if (f.relentless) delete e.uses[f.id];                              // Relentless Rage's DC is 10 again
        if (!f.uses) continue;
        if (f.uses.recharge === 'short') e.uses[f.id] = f.uses.max;
        else if (f.uses.short) e.uses[f.id] = Math.min(f.uses.max, (e.uses[f.id] ?? 0) + f.uses.short);
      }
      if (e.features?.secondWind && !e.feats) e.uses.secondWind = Math.min(e.features.secondWind, (e.uses.secondWind ?? 0) + 1);   // SRD: one use back
      if (e.pact) e.slots = { ...e.slotsMax };
      // Tireless: Exhaustion, if any, decreases by 1.
      const ex = e.cond.exhaustion;
      if (ex && (e.feats ?? []).some((f) => f.restExhaustion === 'short')) {
        if ((ex.level ?? 1) > 1) { ex.level = (ex.level ?? 1) - 1; ev.push({ type: 'cond', id: e.id, cond: 'exhaustion', level: ex.level }); }
        else { delete e.cond.exhaustion; ev.push({ type: 'condEnd', id: e.id, cond: 'exhaustion' }); }
      }
    }
    for (const { e, f, levels } of plans) {
      e.uses[f.id]--;
      for (const l of levels) e.slots[l]++;
      ev.push({ type: 'std', id: e.id, action: `${f.name} (${levels.map((l) => `level ${l}`).join(', ')})` });
    }
    for (const { e, f } of refills) {
      const pool = featOf(e, f.restore.of), gain = pool ? Math.min(f.restore.max, pool.uses.max - (e.uses[pool.id] ?? 0)) : 0;
      e.uses[f.id]--;
      if (pool) e.uses[pool.id] = (e.uses[pool.id] ?? 0) + gain;
      ev.push({ type: 'std', id: e.id, action: `${f.name} (${gain} point${gain === 1 ? '' : 's'})` });
    }
    // Attunement (SRD): each resting character with an item it chose to attune to (or end its Attunement to) at
    // this rest. Worked out on a copy first; one that cannot be made (a fourth item, a second copy, a prerequisite
    // not met, at 0 Hit Points, in a form) fails with the reason and changes nothing.
    for (const e of who) {
      const at = e.sheet?.attuning;
      if (!at) continue;
      const sheet = structuredClone(e.sheet), x = (sheet.items ?? []).find((y) => y.id === at.item);
      delete sheet.attuning;
      if (!x) { e.sheet = sheet; continue; }
      const def = CONTENT.items[x.item], name = itemName(def, x);
      if (at.end) delete x.attuned; else x.attuned = true;
      const why = e.hp <= 0 ? `${e.name} is at 0 Hit Points.` : e.form ? `${e.name} is in a form.` : (at.end ? null : attuneProblem(sheet, def))
        ?? newProblems(e.sheet, sheet)[0] ?? lintRecord(derive(sheet, hpOpts(s)).record, { spells: SPELLS })[0] ?? null;
      if (why) { delete e.sheet.attuning; ev.push({ type: 'attuned', id: e.id, key: x.id, item: name, ...(at.end ? { end: true } : {}), failed: why }); continue; }
      remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev);
      ev.push({ type: 'attuned', id: e.id, key: x.id, item: name, ...(at.end ? { end: true } : {}) });
    }
    const from = s.clock;
    s.clock += 60;
    // Another Short Rest ends the one before; an `open` one stays open for Hit Point Dice (`spendHitDie`) until it is closed (docs/specs/rules-expansion.md).
    // `open: true` says this one stays open, so the log can say it begins; `closeRest` says when it is over (#1582).
    endRest(s, ev);                                                      // the one before finishes before this one begins (#1587)
    ev.push({ type: 'rest', short: true, ...(a.open ? { open: true } : {}) });
    restOnTheWay(s, 60, who, null, ev);
    dawn(s, from, ev);
    tick(s, ev);
    if (a.open) s.restOpen = { ids: up };
    openWindows(s, who, new Set(up), 'short');
  },
  // While a Short Rest is open a creature that rested spends its Hit Point Dice one at a time (SRD: it decides after each roll). { type: 'spendHitDie', id, size? }
  // `size` (8 for a d8) picks which die; left out, the largest left.
  // The DM, or the player of that creature. `id` is not one of the fields `dispatch` scrubs for players, so a creature the party does not know of is
  // refused here in the words an id that is nothing gets.
  spendHitDie(s, a, ctx, ev) {
    const e = typeof a.id === 'string' && Object.hasOwn(s.entities, a.id) ? s.entities[a.id] : null;
    (e && (ctx.role === 'dm' || !unknown(s, e))) || fail('No such creature.');
    control(s, e, ctx);
    Array.isArray(s.restOpen?.ids) || fail('No rest is open.');
    s.restOpen.ids.includes(e.id) || fail(`${e.name} isn't resting.`);
    e.hp > 0 || fail(`${e.name} is at 0 Hit Points and can't spend Hit Point Dice.`);
    (e.hd ?? 0) > 0 || fail(`${e.name} has 0 Hit Point Dice left.`);
    spendDie(s, e, ev, a.size === undefined ? undefined : dieSize(e, a.size));
  },
  // The DM closes the open Short Rest.
  closeRest(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can close a rest.');
    s.restOpen || fail('No rest is open.');
    endRest(s, ev);                                      // sends `restClosed`: its own event type, so history.js's pin on the last `rest` does not move (#1582)
  },
  advanceTime(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can advance time.');
    !s.encounter || fail('Time moves in rounds during a fight.');
    // A number, not a string ("30" passed `> 0`) and not Infinity or NaN; fractions stay (a round is 0.1 minute: breath and death saves are told in them). The cap is the longest a module's clock may start at (adventure.js).
    (typeof a.minutes === 'number' && Number.isFinite(a.minutes) && a.minutes > 0) || fail(a.minutes === undefined || (typeof a.minutes === 'number' && a.minutes <= 0) ? 'Time only moves forward.' : 'Give the minutes as a number above 0.');
    a.minutes <= MAX_ADVANCE || fail(`Time moves at most ${MAX_ADVANCE.toLocaleString('en-US')} minutes in one step.`);
    endRest(s, ev);
    const from = s.clock;
    deathSavesOver(s, a.minutes, ev);                                    // each creature dying in the party rolls a save per 6 seconds that pass, told before the time is
    s.clock += a.minutes;
    ev.push({ type: 'time', minutes: a.minutes });
    dawn(s, from, ev);
    tick(s, ev);
  },
  chronicle(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can write to the chronicle.');
    String(a.title || '').trim() || fail('Give the event a title.');
    ev.push({ type: 'chronicle', title: String(a.title).trim(), text: a.text || '', tags: a.tags || [] });
  },
  // Rewards at the end of a fight: conclusion { edit | publish | skip } (rewards.js).
  ...rewardActions(fail, tryLand),
};

