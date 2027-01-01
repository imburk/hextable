// Characters and their gear (engine.js): addCharacter, editCharacter, setSheet, levelUp, setSpeed,
// setSize, give, equip, attune; and items between creatures (E17): pass, drop, pickUp.
import { gridOf, col, parse } from '../grid.js';
import { CONTENT, HOMEBREW_LOOKUPS, SPELLS, TILES } from '../content/index.js';
import { lintRecord } from '../content/schema.js';
import { HOMEBREW_CARRY } from '../characterfile.js';
import { hbId } from '../homebrew.js';
import { apart, FT, ground, landing, overlapAt, STEP_MAX, under } from '../space.js';
import { LIGHTS } from '../content/lights.js';
import { incapacitatedBy } from '../modifiers.js';
import { partyView, sightRule, unknown } from '../vision.js';
import { SIZES } from '../content/sizes.js';
import { barriers } from '../walls.js';
import { attuneMax, attuneProblem, classesOf, copyCost, copyInto, copyProblem, derive, heldItems, itemBase, itemName, keepCopied, keepSpellLevels, levelOf, shieldEntry, spellChanges, spellDiff, spellUse, spellWindow, validate, withSpells } from '../derive.js';
import { splitCount } from '../gearnames.js';
import { able, control, current, ent, fail, hostile, hpOpts, inFight, living, need, ownerOf, payAction, extraLeft, RuleError, up, walled } from './shared.js';
import { contentName, fitsOn, isPile, joinEncounter, lookAround, nearObject, objectName, objectOf, objectShown, openContents, pileAt, pileContents, pileId, PILE_MAX, holdsGoods, packagesOn, pileOpen } from './world.js';
import { abilityCheck, cure, dropHeld } from './rolls.js';
import { carryPlay, donned, landItem, makeEntity, newProblems, noteSpeed, putAway, putSpeed, refreshOne, remake, resheet, tellMissing } from './sheets.js';
import { partyPlaces, timePasses } from './travel.js';
import { copiesOf, handHolds, handsHeld, handsUsed, inHand, looseName, looseOf, gearWeapon, movedWeapon, readiedRefusal, weaponChange, weaponName } from '../weapons.js';
import { rollScore, rollScores, mayReroll, tableRule, topThree } from '../scores.js';
import { cleanPurse, COINS, formatCoins, gearThing, pay as payCoins, purseCp, addCoins } from '../market.js';
import { settle as settleCard } from '../todo.js';
import { isRolled, levelsOwed, levelOfEntry, lowRule, rollLevel, rollsFor, sameRolls, trimRolls } from '../hitpoints.js';
import { mod } from '../derive.js';

const ATTACKS_MOST = 12;             // attacks a creature's record holds (content/schema.js `lintRecord`), the Unarmed Strike aside
const COIN_MOST = 10_000_000;        // coins of one kind a purse holds (docs/specs/shops.md, Decision 4)

// The homebrew ids a sheet names that this table's rules do not have (`hb-<pack>-<name>`, as a value anywhere in the sheet). `validate` lets a sheet name
// a homebrew subclass whose pack is not loaded (it plays without the features and the DM is told); a hero a module brings never does: never half-made.
const HB_ID = /^hb-[a-z0-9]+(?:-[a-z0-9]+)+$/;
export function unresolvedHomebrew(sheet) {
  const found = new Set(), stack = [sheet];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') { if (HB_ID.test(v)) found.add(v); }
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) stack.push(v[k]);
  }
  const kinds = Object.values(HOMEBREW_LOOKUPS).map((l) => l[0][0]);
  return [...found].filter((id) => !kinds.some((t) => Object.hasOwn(t, id)));
}

// A hero from the DM's stable (docs/specs/adventure-module.md, Decision 3; A13): a pregenerated hero of an active module of the campaign, added to the party, and given to a
// player where one is named (without one, any player may take it, as any free hero). { type: 'addCharacter', stable: 'alias/id', sheet, user?, userName? }: the table fills
// `sheet` from its own copy of the module (adventure.js, `fillStage`), so the engine reads none. A module that is retired, missing or gone has no stable. Made as `setSheet`
// makes a new character. A second of a hero still in play is refused.
function fromStable(s, a, ctx, ev) {
  const [alias, id, more] = typeof a.stable === 'string' ? a.stable.split('/') : [];
  const mods = s.campaign?.modules, rec = isRec(mods) && alias && Object.hasOwn(mods, alias) ? mods[alias] : null;
  (rec && id && more === undefined) || fail('No such module in this campaign.');
  rec.status !== 'retired' || fail(`${rec.title} is retired.`);
  !rec.missing || fail(`${rec.title} is not on this table; add it again.`);
  isRec(a.sheet) || fail(`The hero's sheet is not in the action: the table fills it from ${rec.title}.`);
  a.user === undefined || (typeof a.user === 'string' && a.user !== '') || fail('Name the player by their id.');
  const name = typeof a.sheet.name === 'string' && a.sheet.name.trim() ? a.sheet.name : id;
  const missing = unresolvedHomebrew(a.sheet);
  missing.length === 0 || fail(`${name} needs ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ' and more' : ''}, which this table's rules do not have. Add the module's homebrew pack first. No hero was made.`);
  // Still up anywhere: here, or left behind in a parked place.
  ![s, ...Object.values(s.parked ?? {})].some((p) => Object.values(p.entities ?? {}).some((e) => e.kind === 'pc' && e.side === 'party' && !e.dead && e.name === name)) || fail(`${name} is already in the party.`);
  handlers.setSheet(s, { type: 'setSheet', sheet: a.sheet }, ctx, ev);
  if (a.user !== undefined) seat(s.entities[ev.findLast((x) => x.type === 'spawned').id], a, ev);
}
// A character just made is given to the player named in the action (`admit`, and a hero from the stable), as `claim` gives one.
function seat(e, a, ev) {
  e.owner = a.user; e.ownerName = typeof a.userName === 'string' && a.userName ? a.userName.slice(0, 40) : null;
  ev.push({ type: 'claimed', id: e.id, userName: e.ownerName });
}

// A Shield needs a hand: one holding a creature in each (docs/specs/grapple-shove.md, Decision 4) has none, and at a table that holds attacks to the hands (the rule `weaponsInHand`)
// the weapons in hand count (docs/specs/hands.md, Decision 2, rule 5). With the rule off a Shield taken up beside two weapons puts the second away (engine/sheets.js, carryPlay), as R10a built it.
function freeHandForShield(s, e) {
  const held = handHolds(s, e), mine = handsHeld(s) ? inHand(e) ?? [] : [];
  if (held.length >= 2) fail(`${e.name} has no hand free for a Shield: it is holding ${held.map((t) => t.name).join(' and ')}. Let go first (letGo).`);
  if (held.length + mine.length >= 2) fail(`${e.name} has no hand free for a Shield: it is holding ${[...mine.map((k) => weaponName(e, k) ?? k), ...held.map((t) => t.name)].join(' and ')}. Stow a weapon first (wield).`);
}

// Who is rolling ability scores: a member by their user id, the DM by theirs (or 'dm' where there is none, as in a game on one device).
// `scoreRolls['#seq']` counts the roll events (a stable number, unlike a place in the capped timeline): a sheet's `at` names the event by it.
const SEQ = '#seq';
// Ids that are no one's: the counter's key and names that would reach the record's prototype.
const NOBODY = new Set([SEQ, '__proto__', 'constructor', 'prototype']);
const isRec = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
// A user's own record (never one inherited, never the counter).
const own = (s, who) => (isRec(s.scoreRolls) && !NOBODY.has(who) && Object.hasOwn(s.scoreRolls, who) ? s.scoreRolls[who] : undefined);
// The next event number. A counter that is missing or is not a whole number from 0 up (a save made by hand, or before it was kept) is rebuilt as the
// number of records kept, so the numbers go on from there; it is written only here, after every check has passed.
const nextSeq = (s) => {
  const r = s.scoreRolls, c = r[SEQ];
  r[SEQ] = (Number.isSafeInteger(c) && c >= 0 ? c : Object.keys(r).filter((k) => k !== SEQ).length) + 1;
  return r[SEQ];
};
// A recorded roll that has the shape the actions read (six sets of four dice, each die 1 to 6), else a plain refusal.
const dice4 = (d) => { if (!Array.isArray(d) || d.length !== 4) return false; for (let i = 0; i < 4; i++) if (!Number.isInteger(d[i]) || d[i] < 1 || d[i] > 6) return false; return true; };
const sound = (x) => {
  if (!isRec(x) || !Array.isArray(x.sets) || x.sets.length !== 6) return false;
  for (let i = 0; i < 6; i++) { const q = x.sets[i]; if (!isRec(q) || !dice4(q.dice) || (q.again !== undefined && !dice4(q.again))) return false; }
  return true;
};
const roller = (ctx) => ctx.role === 'dm' ? (typeof ctx.userId === 'string' && ctx.userId ? ctx.userId : 'dm') : (typeof ctx.userId === 'string' && ctx.userId ? ctx.userId : fail('Only someone at the table can roll ability scores.'));

// ---------- rolled Hit Points (hitpoints.js, #638) ----------
// The rolls on a sheet are written here and nowhere else. `rollInto` rolls the levels that `pick(classIndex, entryIndex, classLevel)` names and that have no roll
// yet, from the game's seed, onto `sheet.hpRolls`, and returns what was rolled for the log. It changes `sheet` and the rng only.
function rollInto(s, sheet, pick) {
  const ks = classesOf(sheet), rule = lowRule(s.settings), done = [], con = mod(derive(sheet).record.abil.con);
  ks.forEach((k, i) => {
    const n = levelsOwed(k.level, i === 0), list = rollsFor(sheet, k.c.id, n);
    for (let j = 0; j < n; j++) {
      if (list[j] !== null || !pick(i, j, levelOfEntry(j, i === 0))) continue;
      const r = rollLevel(s, k.c.hitDie, rule);
      list[j] = r.value;
      done.push({ class: k.c.id, className: k.c.name, level: levelOfEntry(j, i === 0), die: k.c.hitDie, dice: r.dice, value: r.value, hp: Math.max(1, r.value + con) });
    }
    if (list.some((v) => v !== null)) (sheet.hpRolls ??= {})[k.c.id] = list;
  });
  return { done, con };
}
// A sheet sent by a client keeps the rolls the character has, exactly: it may not add or change one. (A level the sheet no longer has loses its roll.)
// A sheet that sends none keeps them. Returns the sheet with the character's own rolls.
function keepRolls(e, sheet) {
  const ks = classesOf(sheet), held = e?.sheet;
  if (sheet.hpRolls !== undefined && !sameRolls(sheet, held ?? {}, ks)) fail('Hit Point rolls are made by the game at the table and cannot be changed by a sheet. Leave them as they are.');
  const out = structuredClone(sheet);
  delete out.hpRolls;
  ks.forEach((k, i) => { const n = levelsOwed(k.level, i === 0), list = rollsFor(held, k.c?.id, n); if (list.some((v) => v !== null)) (out.hpRolls ??= {})[k.c.id] = list; });
  return out;
}
// The sheet a client sent, with its rolls cut to the classes and levels it has (an edit that lowers a level or changes a class); values are never changed.
const trimmed = (sheet) => { try { return sheet && typeof sheet === 'object' && !Array.isArray(sheet) && sheet.hpRolls !== undefined ? trimRolls(sheet, classesOf(sheet)) : sheet; } catch { return sheet; } };
const hpEvent = (type, e, ctx, done, con, more = {}) => ({ type, id: e.id, name: e.name, by: ctx.userId ?? 'dm', con, levels: done, total: done.reduce((n, x) => n + x.hp, 0), ...more });

// ---------- changing spells (docs/specs/spells-on-the-sheet.md, Decisions 3, 5 and 6) ----------
// What a change did to the character's spells, for the log: { changes: [{ of, kind, in, out, freed? }], text }, or null when no spell changed. `kind` is 'class', 'feat' or 'species'.
const spellNames = (ids) => ids.map((id) => CONTENT.spells[id]?.name ?? id).join(', ');
function spellNews(before, after) {
  const list = spellDiff(before, after);
  if (!list.length) return null;
  return { changes: list.map((l) => ({ of: l.name, kind: l.kind, in: l.in, out: l.out, ...(l.freed.length ? { freed: l.freed } : {}) })),
    words: list.map((l) => [l.in.length ? `${spellNames(l.in)}${l.out.length ? ` in place of ${spellNames(l.out)}` : ''}` : l.out.length ? `without ${spellNames(l.out)}` : '', l.freed.length ? `${spellNames(l.freed)} now always prepared` : ''].filter(Boolean).join('; ')).join('; ') };
}

// ---------- copying a found spell into the spellbook (SRD "Expanding and Replacing a Spellbook"; docs/specs/spells-on-the-sheet.md, build notes SS5) ----------
// The name of the to-do card a request makes (client/spellpicks.js adds Allow and Refuse to it, by this name).
export const COPY_CARD = 'Copy a spell';
const dropCopyCards = (s, id) => { for (const c of [...(s.todo?.cards ?? [])]) if (c.kind === 'manual' && c.actor === id && c.name === COPY_CARD) settleCard(s, c.n); };
const hoursAndGold = (cost) => `${hours(cost.minutes / 60)} and ${cost.gp} GP`;
const hours = (n) => `${n} hour${n === 1 ? '' : 's'}`;
// The sheet of a character made again (a level-up, the DM's correction): a request that waited stays, unless the spell can no longer be copied.
function keepCopying(s, id, was, sheet) {
  if (sheet.copying === undefined && was?.copying !== undefined) sheet.copying = structuredClone(was.copying);
  if (sheet.copying !== undefined && copyProblem(sheet, sheet.copying.spell)) delete sheet.copying;
  if (was?.copying !== undefined && sheet.copying === undefined) dropCopyCards(s, id);
}
// `respell` with `copy`: { actor, copy: spellId | null, scroll?, allow?, unasked?, free?, noTime? }. A player asks (the request waits on the sheet and makes the DM's card) or takes it back
// (`copy: null`); the DM allows or refuses, and may waive the gold or the hours. An `allow` answers the request that waits and is
// refused when it is gone (a second tap would copy with no check); a copy nobody asked for is the DM's own act, said with `unasked: true`. Everything is checked before anything changes.
function copySpell(s, e, a, ctx, ev) {
  const dm = ctx.role === 'dm', told = (text, more = {}) => ev.push({ type: 'respell', id: e.id, name: e.name, after: 'copy', changes: [], text, ...more });
  (a.sheet === undefined && a.done === undefined && e.sheet) || fail(`${e.name} can't copy a spell: that takes a built Wizard and nothing else with it.`);
  for (const k of ['scroll', 'allow', 'unasked', 'free', 'noTime']) (a[k] === undefined || typeof a[k] === 'boolean') || fail(`Say yes or no for ${k}.`);
  dm || (a.allow === undefined && a.unasked === undefined && a.free === undefined && a.noTime === undefined) || fail('Only the DM allows a copy, or waives its cost or time.');
  const waiting = e.sheet.copying;
  if (a.copy === null) {
    waiting || fail(`${e.name} has not asked to copy a spell.`);
    delete e.sheet.copying;
    dropCopyCards(s, e.id);
    return told(`${e.name} no longer asks to copy ${CONTENT.spells[waiting.spell]?.name ?? waiting.spell}.`);
  }
  const id = a.copy;
  typeof id === 'string' || fail('Name the spell to copy.');
  if (a.allow === false) {
    waiting?.spell === id || fail(`${e.name} has not asked to copy that spell.`);
    delete e.sheet.copying;
    dropCopyCards(s, e.id);
    return told(`The DM refused: ${e.name} does not copy ${CONTENT.spells[id]?.name ?? id}.`);
  }
  a.allow === undefined || a.unasked || waiting?.spell === id || fail(`${e.name} is not asking to copy ${CONTENT.spells[id]?.name ?? id} now: that request was answered or taken back.`);
  !s.encounter || fail("A spell can't be copied in the middle of a fight.");
  const wrong = copyProblem(e.sheet, id);
  !wrong || fail(wrong);
  const name = CONTENT.spells[id].name, cost = copyCost(id), price = cost.gp * 100, dc = 10 + cost.level;
  const scroll = a.scroll ?? (waiting?.spell === id && waiting.scroll === true), short = `${e.name} has ${formatCoins(e.coins ?? {})}; copying ${name} costs ${cost.gp} GP.`;
  if (a.allow === undefined) {
    !dm || fail('The DM allows the copy or refuses it (allow).');
    purseCp(e.coins) >= price || fail(short);
    e.sheet.copying = { spell: id, ...(scroll ? { scroll: true } : {}) };
    dropCopyCards(s, e.id);
    told(`${e.name} asks to copy ${name} into the spellbook: ${hoursAndGold(cost)}.`);
    const held = !scroll && (e.sheet.items ?? []).some((x) => x.item === 'spell-scroll' && x.spell === id);
    ev.push({ type: 'manual', actor: e.id, name: COPY_CARD, partial: true, text: `${e.name} asks to copy ${name} into the spellbook: ${hoursAndGold(cost)}.${scroll ? ` From a Spell Scroll: the game rolls Arcana against ${dc} when you allow it, and the scroll is destroyed.` : ''}${held ? ` ${e.name}'s sheet holds a Spell Scroll of ${name}, not ticked: allowed as asked, no check is rolled and the scroll stays.` : ''} Allow or refuse. The table has one clock, so the hours pass for everyone: waive the time if the party played on.` });
    return;
  }
  up(e) || fail(`${e.name} is down.`);
  able(e);
  !e.form || fail(`${e.name} is in a form.`);
  const paid = a.free ? null : payCoins(e.coins ?? {}, price);
  !paid || paid.ok || fail(short);
  let sheet = copyInto(e.sheet, id);
  delete sheet.copying;
  if (waiting && waiting.spell !== id) sheet.copying = structuredClone(waiting);
  const still = newProblems(e.sheet, sheet);
  still.length === 0 || fail(`That sheet can't be played yet. ${still[0]}`);
  let copied = true, carried = null;
  if (scroll) {
    const r = abilityCheck(s, e, { skill: 'arcana' }, false, [], [], { ev, dc });
    copied = r.total >= dc;
    ev.push({ type: 'check', id: e.id, ability: 'int', skill: 'arcana', ...r, dc, success: copied, what: `Copying ${name}` });
    // The scroll is destroyed whether the check succeeds or not. One on the sheet goes now; any other is the DM's to take.
    carried = (e.sheet.items ?? []).find((x) => x.item === 'spell-scroll' && x.spell === id) ?? null;
    if (!copied) { sheet = structuredClone(e.sheet); if (sheet.copying?.spell === id) delete sheet.copying; }
    if (carried) sheet.items = sheet.items.filter((x) => x.id !== carried.id);
  }
  if (e.sheet.copying?.spell === id) dropCopyCards(s, e.id);
  remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev);
  const now = s.entities[e.id];
  if (carried) ev.push({ type: 'gear', id: e.id, item: itemName(CONTENT.items['spell-scroll'], carried), key: carried.id, pack: 'spell-scroll', why: 'used', taken: true });
  else if (scroll) ev.push({ type: 'manual', actor: e.id, name: 'Spell Scroll', partial: true, text: `Destroy the Spell Scroll of ${name}: ${e.name}'s sheet carries none, so the game took nothing.` });
  if (!copied) {
    ev.push({ type: 'manual', actor: e.id, name: 'Copying failed', partial: true, text: `${e.name} failed to copy ${name} and the scroll is gone. The SRD does not say whether a failed copy costs its hours and gold, so the game took neither: take them by hand if you rule so.` });
    return told(`${e.name} fails to copy ${name}; the scroll is destroyed.`);
  }
  if (paid) {
    if (Object.keys(paid.purse).length) now.coins = paid.purse; else delete now.coins;
    ev.push({ type: 'coins', id: e.id, coins: { ...(now.coins ?? {}) }, why: 'copy' });
  }
  if (now.respell) now.respell.copied = [...(now.respell.copied ?? []), id];      // a window already open does not offer it: it is prepared after the next rest
  told(`${e.name} copies ${name} into the spellbook: ${a.noTime ? 'no time' : hours(cost.minutes / 60)}, ${a.free ? 'no gold' : `${cost.gp} GP`}.`);
  if (!a.noTime) timePasses(s, ev, cost.minutes);
}

// ---------- offering a character to the table, and the DM's answer (docs/specs/portable-characters.md, A4, A5, Decision 5) ----------
// A player at a table offers a character sheet; it waits in `state.offers` (a list of `{ user, sheet }`, one for each player, the DM's alone: view-fields.js,
// STATE_FIELDS) until the DM admits it or declines it. Nothing is admitted by itself, whatever the table rule `characters` says: the rule says whether offers
// are taken at all (`new`: no) and whether the DM must tick a character whose history is not vouched for (`own-trusted`, the default). The engine can vouch for
// no history (signed blocks are the server's: P1, P3, not built), so every offered character counts as self-reported and `own-trusted` asks for the tick.
const OFFERS_MOST = 12;                                                  // offers held at once: one for each player, as many as characters a table holds
const NOTE_MOST = 80;                                                    // letters of the DM's note with a refusal (Decision 5, flow 5)
export const charactersRule = (s) => (isRec(s.settings) && ['new', 'own', 'own-trusted'].includes(s.settings.characters) ? s.settings.characters : 'own-trusted');
// The level range the DM set (`{ min, max }`, 1 to 20), or null while there is none. A single number counts as `min = max`.
export const levelRange = (v) => {
  const n = (x) => Number.isInteger(x) && x >= 1 && x <= 20;
  if (n(v)) return { min: v, max: v };
  return isRec(v) && Object.keys(v).length === 2 && n(v.min) && n(v.max) && v.min <= v.max ? { min: v.min, max: v.max } : null;
};
// The offers as a clean list (a list that is not one, or an entry that is not whole, is read as nothing; never thrown on).
const offersOf = (s) => (Array.isArray(s.offers) ? s.offers.filter((o) => isRec(o) && typeof o.user === 'string' && o.user && isRec(o.sheet)) : []);
// A dead hero is not one they have (#2367); one at 0 Hit Points who is not dead is, and so is one left in another place.
const hasCharacter = (s, user) => partyPlaces(s).some((p) => Object.values(p.entities).some((e) => e.kind === 'pc' && !e.dead && ownerOf(p, e) === user));
// Whether that player may have no other character brought for them: the table rule `moreHeroes` lifts it (#2342).
const barred = (s, user) => s.settings.moreHeroes !== 'on' && hasCharacter(s, user);

// SRD "Armor", "Donning and Doffing Armor": minutes to don and to doff a suit by its category. A Shield is one Utilize action either way, so it is not here and moves no clock.
const SUIT_MINUTES = { light: { on: 1, off: 1 }, medium: { on: 5, off: 1 }, heavy: { on: 10, off: 5 } };
// Push the `equip` event of a suit and, outside a fight, move the clock by the SRD time (`minutes` on the event, for the log). A suit whose category cannot be read is not guessed at: a `manual` event, no clock.
// A creature the party does not know of moves the clock as anyone does (as a long casting does): players are sent what `advanceTime` sends and nothing of the creature; the DM alone is told why.
function suitTime(s, e, ev, equipEv, category) {
  const t = SUIT_MINUTES[category]?.[equipEv.on ? 'on' : 'off'];
  if (t === undefined) {
    ev.push(equipEv);
    return ev.push({ type: 'manual', actor: e.id, name: equipEv.item, partial: true, text: `The engine cannot read what kind of armour ${equipEv.item} is, so ${e.name} ${equipEv.on ? 'puts it on' : 'takes it off'} and no time passes. The DM sets the clock by the SRD: 1 minute for Light armour, 5 to don and 1 to doff Medium, 10 to don and 5 to doff Heavy.` });
  }
  if (!Number.isFinite(s.clock) || s.encounter) return ev.push(equipEv);
  const quiet = unknown(s, e);
  ev.push({ ...equipEv, minutes: t });
  timePasses(s, ev, t);
  if (quiet) ev.push({ type: 'manual', actor: e.id, name: equipEv.item, partial: true, text: `${e.name} ${equipEv.on ? 'puts on' : 'takes off'} ${equipEv.item}, which takes ${t === 1 ? 'a minute' : `${t} minutes`}. The party does not know of ${e.name}, so the engine moved the clock as ${t === 1 ? 'a minute' : `${t} minutes`} of advanceTime would: players are told the time passed and nothing of ${e.name}.` });
}
// A weapon readied or put away (`moved`: weapons.js `movedWeapon`): the sheet with it, and the one write of it. `gear` is what the creature carries after (`carryPlay` would lay the sheet's list over it).
const weaponsSheet = (e, moved) => { const sheet = structuredClone(e.sheet); sheet.weapons = moved.weapons; if (moved.sheetGear !== undefined) sheet.gear = moved.sheetGear; return sheet; };
function writeWeapons(s, e, sheet, gear, ev) {
  resheet(s, e, sheet, ev);
  s.entities[e.id].gear = gear;
}

export const handlers = {
  // Roll the six ability scores from the game's seed (docs/specs/ability-scores.md): four d6 each, the lowest die set aside. { type: 'rollAbilityScores' }
  // A member rolls once; the DM may roll a fresh set. What was rolled is kept in `scoreRolls` for the table rule's rerolls, and the event is told to the
  // DM and the roller only (view.js). `at` is the event's number from a counter kept in `scoreRolls`, so a sheet can name it for good.
  // { type: 'rollAbilityScores', for? }: `for` is a member's user id and only the DM may give it: the DM rolls a fresh set for that member, in place of
  // whatever they have (how a record that is damaged, or a roll the member should not be held to, is put right). It is told to that member and the DM.
  rollAbilityScores(s, a, ctx, ev) {
    let who = roller(ctx);
    if (a.for !== undefined) {
      ctx.role === 'dm' || fail('Only the DM can roll ability scores for someone else.');
      (typeof a.for === 'string' && a.for && a.for.length <= 100) || fail('Whose scores? Give their user id.');
      who = a.for;
    }
    NOBODY.has(who) && fail('Only someone at the table can roll ability scores.');
    (ctx.role === 'dm' || own(s, who) === undefined) || fail('You have already rolled your ability scores at this table.');
    const { sets } = rollScores(s);
    if (!isRec(s.scoreRolls)) s.scoreRolls = {};
    const at = nextSeq(s);                                                    // before the record is written: a counter rebuilt counts the records already kept
    s.scoreRolls[who] = { sets: sets.map((x) => ({ dice: x.faces })) };
    ev.push({ type: 'scoresRolled', by: who, sets: sets.map((x) => ({ dice: x.dice, total: x.total })), at });
  },
  // Roll one of those scores again, once, if the table's rule allows it (settings `scoreReroll`, `scoreRerollBelow`, `scoreRerollResult`).
  // { type: 'rerollAbilityScore', index } with index 0 to 5, the score's place in the roll.
  rerollAbilityScore(s, a, ctx, ev) {
    const who = roller(ctx), mine = own(s, who);
    mine !== undefined || fail('Roll your ability scores first.');
    sound(mine) || fail('The roll kept for you is damaged; ask the DM to roll your scores for you.');
    (Number.isInteger(a.index) && a.index >= 0 && a.index < mine.sets.length) || fail('Which score? It is 0 to 5, in the order rolled.');
    const set = mine.sets[a.index], rule = tableRule(s.settings), first = topThree(set.dice);
    if (!mayReroll(set, rule)) {
      fail(set.again ? 'That score has been rolled again already.' : rule.reroll === 'none' ? 'This table does not allow a score to be rolled again.'
        : `This table allows a score below ${rule.below} to be rolled again; this one is ${first}.`);
    }
    const r = rollScore(s);
    set.again = r.faces;
    const old = rule.result === 'higher' && first > r.total;
    ev.push({ type: 'scoreRerolled', by: who, index: a.index, from: { dice: set.dice.map((value, i) => ({ sides: 6, value, ...(i === set.dice.indexOf(Math.min(...set.dice)) ? { drop: true } : {}) })), total: first },
      to: { dice: r.dice, total: r.total }, stands: old ? 'old' : 'new', total: old ? first : r.total, at: nextSeq(s) });
  },
  // Roll the Hit Points of a character's levels that have not been rolled (a table that began rolling after the character was made, an imported character).
  // { type: 'rollHp', actor }: the DM for any character, a player for a character they run; at a rolled table, out of a fight. One tap rolls every level still
  // to roll, with the game's seed; the event `hpRolled` is told to everyone, with each die.
  rollHp(s, a, ctx, ev) {
    const e = ent(s, a.actor);
    e.kind === 'pc' || fail(`${e.name} is not a character.`);
    control(s, e, ctx);
    isRolled(s.settings) || fail('This table uses the fixed Hit Point value. The DM can change that in the table settings.');
    e.sheet || fail(`${e.name} was typed in by hand: there is no sheet to keep rolls on.`);
    !inFight(s, e.id) || fail(`${e.name} can't roll Hit Points in the middle of a fight.`);
    !e.form || fail(`${e.name} is in the form of a ${e.form.name}. Leave the form first.`);
    const sheet = structuredClone(e.sheet), rng0 = structuredClone(s.rng);
    validate(sheet).length === 0 || fail(`${e.name}'s sheet can't be played as it is.`);
    try {
      const { done, con } = rollInto(s, sheet, () => true);
      done.length || fail(`${e.name} has no Hit Point levels left to roll.`);
      remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev);
      ev.push(hpEvent('hpRolled', e, ctx, done, con, { why: 'pending' }));
    } catch (err) { s.rng = rng0; throw err; }
  },
  // Roll one level's Hit Points again, as the DM's ruling. { type: 'rerollHp', actor, class, level } with the class id and the class level (2 or more in the
  // first class). It replaces that level's roll under the table's rule; the log says from what to what.
  rerollHp(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can have a Hit Point roll made again.');
    const e = ent(s, a.actor);
    e.kind === 'pc' || fail(`${e.name} is not a character.`);
    isRolled(s.settings) || fail('This table uses the fixed Hit Point value.');
    e.sheet || fail(`${e.name} was typed in by hand: there is no sheet to keep rolls on.`);
    !inFight(s, e.id) || fail(`${e.name} can't roll Hit Points in the middle of a fight.`);
    !e.form || fail(`${e.name} is in the form of a ${e.form.name}. Leave the form first.`);
    const sheet = structuredClone(e.sheet), ks = classesOf(sheet), i = ks.findIndex((k) => k.c?.id === a.class);
    i >= 0 || fail('Which class? Give its id.');
    const j = a.level - (i === 0 ? 2 : 1), n = levelsOwed(ks[i].level, i === 0);
    (Number.isInteger(a.level) && j >= 0 && j < n) || fail(`${ks[i].c.name} has levels ${i === 0 ? 2 : 1} to ${ks[i].level} that add Hit Points.`);
    const was = rollsFor(sheet, a.class, n)[j];
    was !== null || fail(`That level has not been rolled yet; roll it with rollHp.`);
    const rng0 = structuredClone(s.rng);
    try {
      sheet.hpRolls[a.class][j] = null;
      const { done, con } = rollInto(s, sheet, (x, y) => x === i && y === j);
      remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev);
      ev.push(hpEvent('hpRerolled', e, ctx, done, con, { from: was }));
    } catch (err) { s.rng = rng0; throw err; }
  },
  // Give a creature a way of moving, or take it away. { type: 'setSpeed', actor, mode, feet, hover? }
  setSpeed(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change how a creature moves.');
    const e = ent(s, a.actor);
    ['walk', 'climb', 'swim', 'fly', 'burrow'].includes(a.mode) || fail('Unknown way of moving.');
    (Number.isInteger(a.feet) && a.feet >= 0 && a.feet <= 300 && a.feet % FT === 0) || fail('A Speed is a multiple of 5 feet.');
    putSpeed(e, a.mode, a.feet, a.hover);
    if (!e.form) noteSpeed(e, a.mode, a.feet, a.hover);          // (in a form the new numbers end with the form, as the old ones do) what the DM set is recorded (`speedSet`), so a remake from the sheet keeps it
    ev.push({ type: 'speed', id: e.id, mode: a.mode, feet: a.feet });
  },
  // Add a character typed in by hand. { type: 'addCharacter', record, at? }
  // The record is a finished sheet (see lintRecord in content/schema.js). It joins the party
  // beside whoever is already there, or at `at`.
  addCharacter(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can add a character.');
    if (a.stable !== undefined) return fromStable(s, a, ctx, ev);
    const problems = lintRecord(a.record, { spells: SPELLS });
    problems.length === 0 || fail(`That character can't be added. ${problems[0]}`);
    Object.values(s.entities).filter((e) => e.kind === 'pc').length < 12 || fail('A table holds twelve characters at most.');
    const body = { size: a.record.size ?? 'medium' }, B = barriers(s.map);
    const near = a.at ?? Object.values(s.entities).find((e) => e.side === 'party' && !e.dead)?.pos ?? s.map.starts[0] ?? parse(Object.keys(s.map.levels[0].tiles)[0]);
    const centre = landing(s.map, near, near.z ?? 0) || fail("There's nowhere there to stand.");
    let spot = null;
    const G = gridOf(s.map);
    for (let n = 0; n < 8 && !spot; n++) for (const h of G.range(centre, n)) {
      const p = G.dist(h, centre) === n ? landing(s.map, h, centre.z) : null;
      if (!spot && p && Math.abs(p.z - centre.z) <= STEP_MAX && TILES[ground(s.map, p).tile.t].cost < Infinity && !B.solid(ground(s.map, p).level.id, p) &&
          fitsOn(s.map, body, p, B) && !living(s).some((o) => overlapAt(o, o.pos, body, p, gridOf(s.map)))) spot = p;
    }
    spot || fail('There is no room for another character there.');
    const id = `pc${++s.seq}`;
    s.entities[id] = makeEntity(a.record, { id, kind: 'pc', side: 'party', pos: spot });
    ev.push({ type: 'spawned', id });
    lookAround(s, ev, [s.entities[id]]);
    if (s.encounter?.arena[col(spot)]) joinEncounter(s, s.entities[id], ev);
  },
  // Replace a character's sheet with a corrected one, keeping who plays it, where it stands and
  // how hurt it is. { type: 'editCharacter', actor, record }
  editCharacter(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change a character.');
    const e = ent(s, a.actor);
    e.kind === 'pc' || fail(`${e.name} is not a character.`);
    const problems = lintRecord(a.record, { spells: SPELLS });
    problems.length === 0 || fail(`That change can't be made. ${problems[0]}`);
    // The creature itself at its new size (`...e`: its id and its ride), so the other half of a ridden pair is never in
    // its way (space.js, `paired`; DEBT W13).
    const body = { ...e, size: a.record.size ?? 'medium' };
    (!ground(s.map, e.pos) || fitsOn(s.map, body, e.pos, barriers(s.map))) || fail(`There isn't room for ${e.name} to be ${body.size} there.`);
    !living(s).some((o) => o.id !== e.id && overlapAt(o, o.pos, body, e.pos, gridOf(s.map))) || fail(`Someone is in the way of ${e.name} growing.`);
    const fresh = makeEntity(a.record, { id: e.id, kind: 'pc', side: e.side, pos: e.pos, owner: e.owner, ownerName: e.ownerName });
    // What play has done to it stays, by the one list `remake` keeps too (sheets.js, `carryPlay`; DEBT C17). A record typed in has no sheet.
    carryPlay(e, fresh, a.record);
    s.entities[e.id] = fresh;
    // The record the DM typed wins over old play state: a condition it is now immune to ends as a cure ends it (`condEnd`; the part
    // of a lasting effect that held it is ended too).
    cure(s, fresh, a.record.conditionImmune ?? [], ev, true);
    ev.push({ type: 'edited', id: e.id });
    donned(s, fresh, ev);
  },
  // A character built from class and level (derive.js). { type: 'setSheet', sheet, actor?, at? }
  // Without `actor` it joins the party as addCharacter does; with one, that character is made
  // again from the new sheet, keeping who plays it, where it stands, the damage it has taken, its
  // conditions, and what it has spent: uses of features, spell slots, Hit Point Dice. The sheet is
  // kept on the creature, so it can be made again. A hand-typed record has no sheet and is untouched.
  setSheet(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change a character.');
    const given = trimmed(a.sheet), problems = validate(given);
    problems.length === 0 || fail(`That sheet can't be played yet. ${problems[0]}`);
    if (a.actor === undefined) {
      // A new character: rolls that came with the sheet were not made at this table and are not kept. At a rolled table the game rolls every level after the first.
      const sheet = structuredClone(given);
      delete sheet.hpRolls;
      delete sheet.copying;
      const rng0 = structuredClone(s.rng);
      try {
        const rolled = isRolled(s.settings) ? rollInto(s, sheet, () => true) : { done: [], con: 0 };
        handlers.addCharacter(s, { record: derive(sheet, hpOpts(s)).record, ...(a.at ? { at: a.at } : {}) }, ctx, ev);
        const made = s.entities[ev.findLast((x) => x.type === 'spawned').id];
        made.sheet = sheet;
        made.hands ??= [];
        if (rolled.done.length) ev.push(hpEvent('hpRolled', made, ctx, rolled.done, rolled.con, { why: 'built' }));
        tellMissing(ev, made, sheet);
      } catch (err) { s.rng = rng0; throw err; }
      return;
    }
    // The DM's correction: bound by no moment, and the log says which spells it changed (`corrected`).
    const e = ent(s, a.actor), was = e.sheet, sheet = keepSpellLevels(was, keepRolls(e, given), 'correct'), still = validate(sheet);
    still.length === 0 || fail(`That sheet can't be played yet. ${still[0]}`);
    keepCopying(s, e.id, was, sheet);
    remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev);
    const news = was ? spellNews(was, sheet) : null;
    if (news) ev.push({ type: 'corrected', id: e.id, name: e.name, changes: news.changes, text: `The DM corrected ${e.name}'s spells: ${news.words}.` });
  },
  // Change spells in the window a rest opened (engine/rests.js; `e.respell`: { after: 'long' | 'short', used: { list: how many replaced } }).
  // { type: 'respell', actor, sheet?, done? }: the character's sheet with other spells and nothing else changed, checked by `spellChanges` for the rest the window
  // follows; `done: true` closes the window (alone, or with the change). A window with nothing left to give closes by itself. The player who has the character, or the DM.
  respell(s, a, ctx, ev) {
    const e = ent(s, a.actor);
    e.kind === 'pc' || fail(`${e.name} is not a character.`);
    control(s, e, ctx);
    !e.dead || fail(`${e.name} is dead.`);
    if (a.copy !== undefined) return copySpell(s, e, a, ctx, ev);
    const w = isRec(e.respell) && ['long', 'short'].includes(e.respell.after) ? e.respell : null;
    (w && !s.encounter && e.sheet) || fail(`${e.name} can't change spells now: that is done after a rest, by the rules of the class.`);
    (a.done === undefined || typeof a.done === 'boolean') || fail('Say whether the change is done.');
    (a.sheet !== undefined || a.done === true) || fail('Send the sheet with its new spells, or say it is done.');
    const { after } = w;
    let used = isRec(w.used) ? w.used : {}, news = null;
    if (a.sheet !== undefined) {
      const problems = validate(a.sheet);
      problems.length === 0 || fail(`That sheet can't be played yet. ${problems[0]}`);
      const was = e.sheet, sent = withSpells(was, a.sheet) ?? fail('After a rest only the spells change. The rest of the sheet stays as it is.');
      const wrong = spellChanges(was, sent, after, used);
      wrong.length === 0 || fail(wrong[0]);
      const late = spellDiff(was, sent).flatMap((l) => l.in).find((id) => w.copied?.includes(id));
      !late || fail(`${CONTENT.spells[late].name} was copied after this rest: it can be prepared after the next one.`);
      const sheet = keepSpellLevels(was, sent, after), still = validate(sheet);
      still.length === 0 || fail(`That sheet can't be played yet. ${still[0]}`);
      news = spellNews(was, sheet) ?? (a.done === true ? null : fail('No spell is changed.'));
      if (news) { used = spellUse(was, sheet, used); remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev); }
    }
    const now = s.entities[e.id], shut = a.done === true || !spellWindow(now.sheet, after, used);
    if (shut) delete now.respell; else now.respell = { after, used, ...(w.copied ? { copied: w.copied } : {}) };
    ev.push({ type: 'respell', id: e.id, name: e.name, after, changes: news?.changes ?? [], ...(shut ? { done: true } : {}), ...(news ? { text: `${e.name} changes spells after a ${after === 'long' ? 'Long' : 'Short'} Rest: ${news.words}.` } : {}) });
  },
  // Make a character again from its own stored sheet, so one saved before a content change picks up what the content
  // gained (Wild Companion, Unarmed Strike, the pact forms...). Play state stays, as `setSheet` keeps it (`remake`).
  // { type: 'refresh', actor? }. With `actor`, that character; refused, nothing changes, when it has no sheet (typed in
  // by hand), is in a form, or its sheet no longer validates. Without, every party character with a sheet; one that
  // can't be is skipped with a DM-only `manual` event, and each remake is all or nothing. In a fight or out of one.
  // With `actor` a monster is made again from its stat block, the pack's or the table's own homebrew (`refreshMonster`, sheets.js): refused,
  // nothing changes, when it has none, a spell made it, or it is in a form. Not part of "everyone": the party's characters only.
  refresh(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can refresh a creature.');
    if (a.actor !== undefined) {
      typeof a.actor === 'string' || fail('Name the character to refresh.');
      refreshOne(s, ent(s, a.actor), ev); return;
    }
    Object.values(s.entities).some((e) => e.kind === 'pc' && e.side === 'party' && e.sheet) || fail('No party character has a sheet to refresh from.');
    for (const e of Object.values(s.entities)) {
      if (e.kind !== 'pc' || e.side !== 'party' || !e.sheet) continue;
      const mark = ev.length;
      try { refreshOne(s, e, ev); } catch (err) {
        // No dice can be rolled inside `refreshOne` (derive reads the rolls a sheet keeps, `remake` and `donned` end effects but throw no die; the `afterEnd` steps they run come from checked content, which the linter limits to condition and modifier steps), so a RuleError here is only ever a sheet's problem, and taking it as "not refreshed" cannot take a dice refusal for one (#1418, DEBT T186 (1)).
        if (!(err instanceof RuleError)) throw err;
        ev.length = mark;
        ev.push({ type: 'manual', actor: e.id, name: e.name, partial: true, text: `Not refreshed from its sheet. ${err.message}` });      // `partial`: for the DM alone (view.js), a sheet's problem is not the table's
      }
    }
  },
  // Up one level, outside a fight: one more level in a class it has, or level 1 in a new class
  // (Multiclassing), whose prerequisites validate() checks. { type: 'levelUp', actor, sheet }
  levelUp(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can level a character up.');
    const e = ent(s, a.actor);
    e.sheet || fail(`${e.name} was typed in by hand. Build a sheet for them first.`);
    !inFight(s, e.id) || fail(`${e.name} can't level up in the middle of a fight.`);
    (a.sheet && typeof a.sheet === 'object' && !Array.isArray(a.sheet)) || fail('Send the new sheet.');
    const was = classesOf(e.sheet), now = Array.isArray(a.sheet.classes) ? classesOf(a.sheet) : null;
    if (!now) {
      (a.sheet.class === was[0].c?.id && was.length === 1) || fail(was.length > 1 ? `${e.name} has several classes; the new sheet lists them all.` : 'Levelling up keeps the class, or adds one: list both classes to take a level in a new one.');
      (a.sheet.level === e.sheet.level + 1) || fail(`${e.name} is level ${e.sheet.level}; the new sheet must be level ${e.sheet.level + 1}.`);
    } else {
      // The classes it had, in the same order, with one level more in one of them or a new class at level 1 at the end.
      const ids = (l) => l.map((k) => k.c?.id);
      const same = now.length >= was.length && now.length <= was.length + 1 && ids(was).every((id, i) => ids(now)[i] === id);
      same || fail(`Levelling up keeps ${e.name}'s classes in the order taken: ${ids(was).join(', ')}, and may add one at the end.`);
      const more = now.map((k, i) => k.level - (was[i]?.level ?? 0));
      (more.every((n) => n >= 0) && more.reduce((x, y) => x + y, 0) === 1 && (now.length === was.length || now[now.length - 1].level === 1))
        || fail(`${e.name} gains one level: one more in one class, or level 1 in a new one.`);
    }
    const given = trimmed(a.sheet), problems = validate(given);
    problems.length === 0 || fail(`That sheet can't be played yet. ${problems[0]}`);
    // The levels it has already keep their rolls; at a rolled table the game rolls the one it gains, with the table's seed.
    // Its spells change as the rules let them on gaining this level, and no further (`spellChanges`); the game records the level each new one was chosen at.
    const was0 = e.sheet, all = keepCopied(was0, given), wrong = spellChanges(was0, all, 'level');
    wrong.length === 0 || fail(wrong[0]);
    const sheet = keepSpellLevels(was0, keepRolls(e, all), 'level'), still = validate(sheet), rng0 = structuredClone(s.rng);
    still.length === 0 || fail(`That sheet can't be played yet. ${still[0]}`);
    try {
      const rolled = isRolled(s.settings) ? rollInto(s, sheet, (i, j) => (now ? (now[i].level - (was[i]?.level ?? 0)) === 1 && j === levelsOwed(now[i].level, i === 0) - 1 : j === levelsOwed(sheet.level, true) - 1)) : { done: [], con: 0 };
      keepCopying(s, e.id, was0, sheet);
      remake(s, e, derive(sheet, hpOpts(s)).record, sheet, ev);
      if (rolled.done.length) ev.push(hpEvent('hpRolled', e, ctx, rolled.done, rolled.con, { why: 'levelUp' }));
    } catch (err) { s.rng = rng0; throw err; }
    ev.push({ type: 'std', id: e.id, action: `reached level ${levelOf(sheet)}` });
    const news = spellNews(was0, sheet);              // told only when a spell gave way to another or got its place back; new picks are what a level brings
    if (news?.changes.some((c) => c.out.length || c.freed)) ev.push({ type: 'respell', id: e.id, name: e.name, after: 'level', changes: news.changes, text: `${e.name} changes spells at level ${levelOf(sheet)}: ${news.words}.` });
  },
  // Change how big a creature is. { type: 'setSize', actor, size }
  setSize(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change a creature\'s size.');
    const e = ent(s, a.actor);
    Object.hasOwn(SIZES, a.size) || fail('Unknown size.');
    // The creature itself at its new size (`...e`: its id and its ride), so the other half of a ridden pair is never in
    // its way (space.js, `paired`; DEBT W13).
    const body = { ...e, size: a.size };
    (!ground(s.map, e.pos) || fitsOn(s.map, body, e.pos, barriers(s.map))) || fail(`There isn't room for ${e.name} to be ${a.size} there.`);
    !living(s).some((o) => o.id !== e.id && overlapAt(o, o.pos, body, e.pos, gridOf(s.map))) || fail(`Someone is in the way of ${e.name} growing.`);
    e.size = a.size;
    ev.push({ type: 'size', id: e.id, size: a.size });
  },
  // Hand a creature an item, or take one away. { type: 'give', actor, item, take?, base?, damageType?, spell? }
  // `item` is a name (kept in `gear`, as before) or the id of a magic item of the pack. A pack item given to a
  // built character joins its sheet's `items` (carried, not worn), with `base`, `damageType` (the sheet's `type`) or `spell` where the item
  // asks for one; a character typed in by hand has no sheet, so it gets the item's name in `gear` only. To take a
  // magic item back, name its key on the sheet ("i1").
  // { type: 'give', actor, coins: { gp: 35 }, take? } hands coins over or takes them away (docs/specs/shops.md, Decision 4): `e.coins`, only
  // the kinds held, each kind at most 10,000,000; taking more than the purse holds of a kind is refused. Event `coins { why: 'dm' }`.
  give(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can hand out items.');
    if (a.coins !== undefined) {
      const e = ent(s, a.actor);
      a.item === undefined || fail('Give coins or an item, one at a time.');
      const want = cleanPurse(a.coins), had = cleanPurse(e.coins) ?? {};
      (want && isRec(a.coins) && Object.keys(want).length && COINS.every((k) => (want[k] ?? 0) <= COIN_MOST)) || fail(`Name the coins: up to ${COIN_MOST.toLocaleString('en')} of each of cp, sp, ep, gp and pp.`);
      const next = a.take ? { ...had } : addCoins(had, want) ?? fail(`A purse holds at most ${COIN_MOST.toLocaleString('en')} coins of a kind.`);
      if (a.take) for (const k of Object.keys(want)) {
        want[k] <= (had[k] ?? 0) || fail(`${e.name} has no ${want[k].toLocaleString('en')} ${k.toUpperCase()} to take.`); next[k] -= want[k]; if (!next[k]) delete next[k];
      }
      if (Object.keys(next).length) e.coins = next; else delete e.coins;
      return ev.push({ type: 'coins', id: e.id, coins: { ...next }, why: 'dm', ...(a.take ? { taken: want } : { given: want }) });
    }
    const e = ent(s, a.actor), item = String(a.item ?? '').trim();
    (item && item.length <= 80) || fail('Name the item.');
    const held = e.sheet && Array.isArray(e.sheet.items) ? e.sheet.items.find((x) => x?.id === item) : null;
    if (a.take && held) {
      const sheet = structuredClone(e.sheet);
      sheet.items = sheet.items.filter((x) => x.id !== item);
      if (sheet.attuning?.item === item) delete sheet.attuning;
      if (!sheet.items.length) delete sheet.items;
      resheet(s, e, sheet, ev);
      const def = CONTENT.items[held.item], name = itemName(def, held);
      return ev.push({ type: 'gear', id: e.id, item: name, key: held.id, pack: held.item, why: 'dm', taken: true, ...leftOnSheet(s.entities[e.id], def, name) });
    }
    if (!a.take && Object.hasOwn(CONTENT.items, item)) {
      const def = CONTENT.items[item], spec = { item, ...(a.base !== undefined ? { base: a.base } : {}), ...(a.damageType !== undefined ? { type: a.damageType } : {}), ...(a.spell !== undefined ? { spell: a.spell } : {}) };
      if (e.sheet) {
        const x = landItem(s, e, [spec], ev)[0];
        return ev.push({ type: 'gear', id: e.id, item: itemName(def, x), key: x.id, pack: item, why: 'dm' });
      }
      const name = itemName(def, spec);
      e.gear.push(name);
      return ev.push({ type: 'gear', id: e.id, item: name, pack: item, why: 'dm', nameOnly: true });
    }
    (a.base === undefined && a.damageType === undefined && a.spell === undefined) || fail(`"${item}" is not a magic item of the pack.`);
    if (a.take) {
      const i = e.gear.findIndex((g) => String(g).toLowerCase() === item.toLowerCase());
      i >= 0 || fail(`${e.name} has no ${item}.`);
      // The name that stands for a readied weapon (weapons.js `readiedRefusal`) is that weapon: the DM who takes it takes the attacks with it.
      if (readiedRefusal(e, e.gear[i])) {
        const moved = movedWeapon(e, gearWeapon(e.gear[i]).id, false);
        writeWeapons(s, e, weaponsSheet(e, moved), moved.gear.filter((_, j) => j !== i), ev);
      } else {
        // The last suit or Shield of its sheet goes from the sheet too, worn or not, as a readied weapon's attacks do.
        const kit = kitLeaving(e, i);
        e.gear.splice(i, 1);
        if (kit) kitGone(s, e, kit.id, ev);
      }
    } else e.gear.push(item);
    ev.push({ type: 'gear', id: e.id, item, why: 'dm', ...(a.take ? { taken: true, ...leftCount(s.entities[e.id].gear.filter((g) => String(g).toLowerCase() === item.toLowerCase()).length) } : {}) });
  },
  // Put on or take off a magic item, or a plain suit of armour of the sheet (`item`: its id; `armour` worn, `armourCarried` carried): armour donned, a Shield or weapon held, a ring worn, an Ioun Stone sent to
  // orbit. { type: 'equip', actor, item: key on the sheet, on?: true | false } By its controller or the DM, outside a
  // fight (donning and doffing take longer than a turn here). A weapon is drawn or stowed in a fight with `wield` (docs/specs/hands.md, Decision 3): the refusal says so for a magic weapon item.
  // A plain weapon (#2200; docs/specs/shops.md, "Build notes: #2200"): `item` a name in `gear` with `on: true` readies one of it (it joins `sheet.weapons`),
  // `item` a readied weapon's id with `on: false` puts one back into `gear`. It costs nothing by itself, in a fight or out: `wield` and the attack cost what they did.
  equip(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    e.sheet || fail(`${e.name} was typed in by hand. Build a sheet for them first.`);
    const isItem = (e.sheet.items ?? []).some((y) => y?.id === a.item) || a.item === e.sheet.armour || a.item === e.sheet.armourCarried;
    if (!isItem && (a.on === undefined || typeof a.on === 'boolean')) {
      const on = a.on ?? true, change = weaponChange(s, e, a.item, on);
      if (change) {
        change.why === '' || fail(change.why);
        const moved = movedWeapon(e, change.id, on), sheet = weaponsSheet(e, moved);
        derive(sheet, hpOpts(s)).record.attacks.filter((x) => x.id !== 'unarmed-strike').length <= ATTACKS_MOST || fail(`${change.name} can't be readied: a sheet holds ${ATTACKS_MOST} attacks at most (a throw or a two-handed use counts as one). Put a weapon away first.`);
        writeWeapons(s, e, sheet, moved.gear, ev);
        return ev.push({ type: 'equip', id: e.id, key: change.id, item: change.name, on });
      }
    }
    if (inFight(s, e.id)) {
      const it = (e.sheet.items ?? []).find((y) => y?.id === a.item), name = it ? weaponName(e, `item-${it.id}`) : null;
      fail(name !== null
        ? `${e.name} can't change what they wear in the middle of a fight. ${name} is a weapon: draw or stow it instead (wield).`
        : `${e.name} can't change what they wear in the middle of a fight.`);
    }
    const on = a.on ?? true;
    typeof on === 'boolean' || fail('On is true or false.');
    const sheet = structuredClone(e.sheet), x = (sheet.items ?? []).find((y) => y.id === a.item);
    if (!x && typeof a.item === 'string' && (a.item === sheet.armourCarried || a.item === sheet.armour)) {
      // A plain suit of the sheet (SRD armour, not a magic item): `armour` is worn, `armourCarried` is the same suit carried, not worn (no AC, no Stealth or Strength rule).
      const name = CONTENT.armour[a.item]?.name ?? a.item;
      if (on) {
        sheet.armourCarried === a.item || fail(`${name} is already worn.`);
        !sheet.armour || fail(`${e.name} already wears ${CONTENT.armour[sheet.armour]?.name ?? 'armour'}. Take it off first.`);
        !(sheet.items ?? []).some((y) => CONTENT.items[y?.item]?.wear === 'armour' && y.equipped === true) || fail(`${e.name} already wears a suit of armour. Take it off first.`);
        sheet.armour = sheet.armourCarried; delete sheet.armourCarried;
      } else {
        sheet.armour === a.item || fail(`${name} is already off.`);
        !sheet.armourCarried || fail(`${e.name} is already carrying ${CONTENT.armour[sheet.armourCarried]?.name ?? 'a suit'}.`);
        sheet.armourCarried = sheet.armour; delete sheet.armour;
      }
      resheet(s, e, sheet, ev);
      return suitTime(s, e, ev, { type: 'equip', id: e.id, key: a.item, item: name, on }, CONTENT.armour[a.item]?.category);
    }
    x || fail(`${e.name} has no such item.`);
    const def = CONTENT.items[x.item];
    def.wear !== 'carried' || fail(`${def.name} works from ${e.name}'s person; there is nothing to put on.`);
    (x.equipped === true) !== on || fail(`${itemName(def, x)} is already ${on ? 'worn' : 'off'}.`);
    if (on && def.wear === 'shield') freeHandForShield(s, e);
    if (on) x.equipped = true; else delete x.equipped;
    resheet(s, e, sheet, ev);
    const evq = { type: 'equip', id: e.id, key: x.id, item: itemName(def, x), on };
    if (def.wear === 'armour') suitTime(s, e, ev, evq, itemBase(def, x)?.category);
    else ev.push(evq);
  },
  // Put a Shield away or take it up (SRD "Armor": "Shield (Utilize Action to Don or Doff)"). { type: 'shield', actor, on: true | false,
  // item? } By its controller or the DM, for a built character. In a fight it takes the creature's action (Utilize) on its own turn;
  // outside one it is free. A Shield of the sheet (`shield: true` or a Shield id) put away is `shieldStowed: true` beside it: carried, not held,
  // no Armor Class from it and a hand free; a magic Shield item toggles its `equipped` (an Attunement stays). `item` names which
  // magic Shield to take up when the character carries more than one. The creature is made again from the sheet, as `equip` does.
  shield(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    e.sheet || fail(`${e.name} was typed in by hand. Build a sheet for them first.`);
    typeof a.on === 'boolean' || fail('On is true or false.');
    typeof e.sheet.shield !== 'string' || shieldEntry(e.sheet) || fail("That Shield's entry is not loaded at this table.");
    (a.item === undefined || typeof a.item === 'string') || fail('Item is the key of a magic Shield on the sheet.');
    const fight = !!s.encounter && inFight(s, e.id);
    if (fight) need(s, e, 'action', 'utilize');
    else { up(e) || fail(`${e.name} is down.`); able(e); }
    const sheet = structuredClone(e.sheet), on = a.on;
    const items = (sheet.items ?? []).filter((y) => CONTENT.items[y?.item]?.wear === 'shield');
    const plain = sheet.shield === true || typeof sheet.shield === 'string', held = items.find((y) => y.equipped === true) ?? (plain && sheet.shieldStowed !== true ? 'plain' : null);
    let name = 'Shield', key;
    if (!on) {
      held || fail(plain || items.length ? `${e.name} has no Shield in hand.` : `${e.name} has no Shield.`);
      if (held === 'plain') sheet.shieldStowed = true;
      else { delete held.equipped; name = itemName(CONTENT.items[held.item], held); key = held.id; }
    } else {
      !held || fail(`${e.name} already holds a Shield.`);
      freeHandForShield(s, e);
      plain || items.length || fail(`${e.name} has no Shield.`);
      if (a.item !== undefined) items.some((y) => y.id === a.item) || fail(`${e.name} has no such Shield.`);
      if (plain && sheet.shieldStowed === true && a.item === undefined) delete sheet.shieldStowed;
      else {
        const y = a.item !== undefined ? items.find((z) => z.id === a.item) : items[0];
        y || fail(`${e.name} has no Shield to take up.`);
        y.equipped = true; name = itemName(CONTENT.items[y.item], y); key = y.id;
      }
    }
    resheet(s, e, sheet, ev);
    if (fight) payAction(s, e, 'utilize');
    ev.push({ type: 'shield', id: e.id, on, ...(key !== undefined ? { key, item: name } : {}) });
  },
  // Draw a weapon into a hand, or stow one (docs/specs/hands.md, Decision 3; an attack needs its weapon in hand: weapons.js `handsFull`).
  // { type: 'wield', actor, draw: key } or { type: 'wield', actor, stow: key } By its controller or the DM, for a creature made from a sheet (`e.hands`); `key` is a weapon id of its
  // sheet, or `item-<id>` for a magic weapon item. Outside a fight it costs nothing; in one, on its turn, the change its last attack of the Attack action left unused (`budget.swap`, Decision 4),
  // then the turn's free object interaction, then the Utilize action (`wieldCost`). The DM may add `free: true`: no cost, whoever's turn it is. One weapon each action; refused, nothing changes.
  // A creature in a form (Wild Shape, Polymorph) is refused: its weapons are merged into the form (the DM's `free` still may, to apply what the engine does not).
  // A weapon that lies loose (a creature that fell Unconscious dropped it, Decision 5) is drawn as any other, "picking it up": it costs the same, and it must be within reach (`looseReach`), else it is
  // refused, "lies where it was dropped"; the DM's `free` takes it from where it lies. `{ type: 'wield', actor, drop: key }` is the DM's alone: it puts a weapon the creature holds on the ground
  // where it stands (Fear, Command, Heat Metal: what the engine does not apply), no cost, whoever's turn it is; the creature is not acting.
  wield(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    Array.isArray(e.hands) || fail(`${e.name} has no hands the engine keeps: only a character built from a sheet has.`);
    const how = ['draw', 'stow', 'drop'].filter((k) => a[k] !== undefined);
    how.length === 1 || fail(a.drop !== undefined ? 'Name one weapon to draw, stow or drop.' : 'Name one weapon to draw or stow.');
    const key = a[how[0]];
    (typeof key === 'string' && key.length > 0 && key.length <= 80) || fail('Name the weapon by its key.');
    (a.free === undefined || typeof a.free === 'boolean') || fail('Free is true or false.');
    !a.free || ctx.role === 'dm' || fail('Only the DM can change what a creature holds for nothing.');
    if (how[0] === 'drop') {
      ctx.role === 'dm' || fail('Only the DM can make a creature drop what it holds.');
      a.free === undefined || fail('A dropped weapon costs nothing already: leave Free out.');
      const named = weaponName(e, key) ?? looseName(e, key);
      named !== null || fail(`${e.name} has no such weapon.`);
      inHand(e).includes(key) || fail(`${e.name} is not holding ${named}.`);
      e.pos || fail(`${e.name} is not on the map.`);
      dropHeld(s, e, ev, 'dm', [key]);
      return;
    }
    const own = weaponName(e, key), name = own ?? looseName(e, key);
    name !== null || fail(`${e.name} has no such weapon.`);
    !e.form || a.free === true || fail(`${e.name} is in another form: its weapons are part of it until it turns back.`);
    const hands = inHand(e), had = hands.filter((k) => k === key).length;         // a key that names no weapon it carries holds nothing (weapons.js `inHand`), and is gone with this change
    let lift = null;                                                                  // the loose copy this draw picks up, when it is not on the person
    if (how[0] === 'draw') {
      if (had >= copiesOf(e, key)) {
        looseOf(e, key).length || fail(`${e.name} already holds ${name}.`);
        lift = looseOf(e, key).find((l) => a.free === true || looseReach(s, e, l.at) === true) ?? null;
        lift || fail(`${name} lies where it was dropped${looseFar(s, e, key)}.`);
      }
      handsUsed(s, e) < 2 || fail(`${e.name} has no hand free for ${name}.`);
    } else had > 0 || fail(`${e.name} is not holding ${name}.`);
    let time = null;
    if (a.free !== true) {
      const cost = wieldCost(s, e);
      !cost.why || fail(cost.why);
      time = cost.time;
      if (time === 'action') need(s, e, 'action', 'utilize');
    }
    if (lift) { const i = e.loose.indexOf(lift); if (i >= 0) e.loose.splice(i, 1); if (!e.loose.length) delete e.loose; }
    if (how[0] === 'draw') e.hands = [...hands, key];
    else e.hands = hands.filter((k, i) => i !== hands.indexOf(key));
    if (how[0] === 'stow') putAway(s, e, key, ev);
    if (a.free !== true) pay(s, e, time);
    ev.push({ type: 'hands', id: e.id, hands: [...e.hands], [how[0] === 'draw' ? 'drew' : 'stowed']: key, ...(lift ? { picked: true } : {}), by: a.free === true ? 'dm' : time === 'action' ? 'utilize' : time === 'attack' ? 'attack' : 'free' });
  },
  // Attune to a magic item, or end an Attunement, during the next Short Rest (SRD "Attunement": a Short Rest
  // focused on only that item). { type: 'attune', actor, item: key | null, end?: true } By its controller or the DM,
  // outside a fight; `item: null` changes its mind. It happens at the end of the next shortRest it takes.
  attune(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    e.sheet || fail(`${e.name} was typed in by hand. Build a sheet for them first.`);
    !inFight(s, e.id) || fail(`${e.name} can't attune to an item in the middle of a fight.`);
    const sheet = structuredClone(e.sheet);
    if (a.item === null) {
      sheet.attuning || fail(`${e.name} is not attuning to anything.`);
      delete sheet.attuning;
    } else {
      const x = (sheet.items ?? []).find((y) => y.id === a.item) || fail(`${e.name} has no such item.`), def = CONTENT.items[x.item];
      (a.end === undefined || typeof a.end === 'boolean') || fail('End is true or false.');
      if (a.end) x.attuned === true || fail(`${e.name} is not attuned to ${itemName(def, x)}.`);
      else {
        x.attuned !== true || fail(`${e.name} is already attuned to ${itemName(def, x)}.`);
        const why = attuneProblem(sheet, def); !why || fail(why);
        heldItems(sheet).filter((y) => y.x.attuned === true).length < attuneMax(sheet) || fail(`${e.name} is attuned to ${attuneMax(sheet)} items already: end one first.`);
        !heldItems(sheet).some((y) => y.x.attuned === true && y.x.item === x.item) || fail(`${e.name} is attuned to another ${def.name} already.`);
      }
      sheet.attuning = { item: x.id, ...(a.end ? { end: true } : {}) };
    }
    const problems = newProblems(e.sheet, sheet);
    problems.length === 0 || fail(problems[0]);
    e.sheet = sheet;
    ev.push({ type: 'attuning', id: e.id, ...(sheet.attuning ? { key: sheet.attuning.item, item: itemName(CONTENT.items[sheet.items.find((y) => y.id === sheet.attuning.item).item], sheet.items.find((y) => y.id === sheet.attuning.item)), ...(sheet.attuning.end ? { end: true } : {}) } : { cleared: true }) });
  },
  // A player offers a character: { type: 'offer', sheet }. The sheet must be one `setSheet` would play; it waits for the DM (`admit` or `decline`). Offering
  // again replaces the player's earlier offer. Refused at a table whose `characters` rule is `new`, for the DM (who has `setSheet`), and for a player who
  // already has a character, unless the table rule `moreHeroes` is on. Only the DM is told of it (view.js: `offered` is not a type a player is sent).
  offer(s, a, ctx, ev) {
    ctx.role === 'player' && typeof ctx.userId === 'string' && ctx.userId || fail(ctx.role === 'dm' ? 'The DM adds characters with setSheet.' : 'Join the table first.');
    charactersRule(s) !== 'new' || fail('This table does not take characters people bring. Ask the DM.');
    !barred(s, ctx.userId) || fail('You already have a character.');
    const sheet = trimmed(a.sheet);
    sheet?.trainedArmour === undefined || fail('Training in armour is the DM\'s to grant. Offer the character without it and ask the DM.');
    const problems = validate(sheet);
    problems.length === 0 || fail(`That character can't be offered. ${problems[0]}`);
    const list = offersOf(s), had = list.some((o) => o.user === ctx.userId);
    had || list.length < OFFERS_MOST || fail("The DM can't take an offer right now.");
    s.offers = [...list.filter((o) => o.user !== ctx.userId), { user: ctx.userId, sheet: structuredClone(sheet) }];
    const range = levelRange(s.settings.level);
    ev.push({ type: 'offered', user: ctx.userId, name: sheet.name, level: levelOf(sheet), replaced: had, ...(range ? {} : { held: 'Set a level range before admitting characters.' }) });
  },
  // The DM lets an offered character in: { type: 'admit', user, userName?, ack?, at? }, or, as the server composes it where it holds the offer itself,
  // { type: 'admit', sheet, user, ... }. It does what `setSheet` without an actor does, then gives the character to that player, who then has exactly one.
  // `coins` is what the DM let in at customs: it becomes the character's purse (shops.md, Decision 5). `standIns` is a list of sentences, what the playing copy
  // changes (compat.js, `playingCopy`): the DM is told of them by a `manual` note, so no stand-in is silent. Both come from the server's review or the DM.
  // `ack: true` is the DM's tick that this character's history is not vouched for: `own-trusted` needs it for every offered character at present. Every
  // check is made before anything changes. A level above the range is refused (a fork is the official server's, Decision 8); one below is let in and the DM told.
  admit(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can admit a character.');
    const rule = charactersRule(s);
    rule !== 'new' || fail('This table is set to new characters only. Change the setting `characters` first.');
    typeof a.user === 'string' && a.user && a.user.length <= 64 || fail('Admit it for a player.');
    const offer = offersOf(s).find((o) => o.user === a.user);
    if (offer && a.sheet !== undefined && JSON.stringify(a.sheet) !== JSON.stringify(offer.sheet)) fail('That is not the character that was offered.');
    const given = trimmed(offer ? offer.sheet : a.sheet);
    given !== undefined || fail('Nothing has been offered by that player.');
    !barred(s, a.user) || fail('That player already has a character.');
    const problems = validate(given);
    problems.length === 0 || fail(`That sheet can't be played yet. ${problems[0]}`);
    const range = levelRange(s.settings.level) || fail('Set a level range before admitting characters.');
    const level = levelOf(given);
    level <= range.max || fail(`${given.name} is level ${level}, above this adventure's levels ${range.min} to ${range.max}. Raise the range or ask for a lower-level sheet.`);
    rule === 'own' || a.ack === true || fail(`${given.name}'s history is not vouched for. Tick that you have looked at it to admit the character.`);
    Object.values(s.entities).filter((e) => e.kind === 'pc').length < 12 || fail('A table holds twelve characters at most.');
    const coins = cleanPurse(a.coins);
    (coins && COINS.every((k) => (coins[k] ?? 0) <= COIN_MOST)) || fail(`The coins are up to ${COIN_MOST.toLocaleString('en')} of each of cp, sp, ep, gp and pp.`);
    const changed = a.standIns ?? [];
    (Array.isArray(changed) && changed.length <= 60 && changed.every((x) => typeof x === 'string' && x.length <= 300)) || fail('The stand-ins are a short list of sentences.');
    const removed = a.removed ?? [];           // the names of the homebrew pieces the character was let in without
    (Array.isArray(removed) && removed.length <= HOMEBREW_CARRY.entries && removed.every((x) => typeof x === 'string' && x.length <= 80)) || fail('The pieces left out are a list of names.');
    const theirs = a.companions ?? [];         // the guest monsters this character came with (homebrew.md, Decision 4), as the server found them
    (Array.isArray(theirs) && theirs.length <= HOMEBREW_CARRY.entries && theirs.every((x) => typeof x === 'string' && hbId(x) && x.length <= 120)) || fail('The companions are a list of homebrew monster ids.');
    handlers.setSheet(s, { sheet: given, ...(a.at ? { at: a.at } : {}) }, ctx, ev);
    const id = ev.findLast((x) => x.type === 'spawned').id, e = s.entities[id];
    s.offers = offersOf(s).filter((o) => o.user !== a.user);
    seat(e, a, ev);
    if (theirs.length) (s.brought ??= {})[id] = [...new Set(theirs)];
    if (Object.keys(coins).length) e.coins = coins;
    ev.push({ type: 'admitted', user: a.user, id, level, ...(level < range.min ? { below: range.min } : {}) });
    if (changed.length) ev.push({ type: 'manual', actor: null, name: given.name, partial: true, text: `${given.name} was let in with changes${withoutWords(removed)}. Arrives rested: full hit points and spell slots. ${changed.join(' ')}` });
    if (level < range.min) ev.push({ type: 'manual', actor: null, name: given.name, partial: true, text: `${given.name} is level ${level}, below this adventure's levels ${range.min} to ${range.max}. It was let in as it is; raise it with levelUp if you want.` });
  },
  // The DM turns an offer down: { type: 'decline', user, note? }. The note (80 letters at most) is for that player.
  decline(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can decline a character.');
    typeof a.user === 'string' && a.user && offersOf(s).some((o) => o.user === a.user) || fail('Nothing has been offered by that player.');
    a.note === undefined || typeof a.note === 'string' || fail('The note is a few words.');
    const note = String(a.note ?? '').trim().slice(0, NOTE_MOST);
    s.offers = offersOf(s).filter((o) => o.user !== a.user);
    ev.push({ type: 'declined', user: a.user, ...(note ? { note } : {}) });
  },
};


// The first sentence of the DM's card is all that shows unopened (client/todo.js), so it names what was left out (#2302).
const withoutWords = (names) => (names.length ? `: without ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}` : '');

// ---------- things kept by name, with a count (#1540; docs/specs/maps-and-objects.md, "Build notes: Study and item costs") ----------
// Gear is a list of names with no count, so a count is read out of the name: "Iron Spikes (10)", "10 Iron Spikes" and "Iron Spikes x10" are ten; a bare "Iron Spike" is one; a bare plural ("Iron Spikes") is
// the use's `bundle` when it names one (the SRD sells Iron Spikes in bundles of ten) and one otherwise. The kind is the name without its count and its plural s, in any case. A use with a `cost` needs one of its
// item and spends one: the last of a name takes the name out of the gear, any other puts the count down by one in the name, in the form it was written ("Iron Spikes" becomes "Iron Spikes (9)").
const countOf = (g, cost) => {
  const { base, form, n } = splitCount(g), kind = (x) => x.trim().toLowerCase().replace(/\s+/g, ' ').replace(/s$/, '');
  if (kind(base) !== kind(cost.item)) return null;
  return { base, form, n: form !== 'bare' ? n : /s$/i.test(base) && cost.bundle ? cost.bundle : 1 };
};
// The place in the gear that can pay the cost (the first name of that kind with one or more left), or -1.
export const stockOf = (e, cost) => (Array.isArray(e.gear) ? e.gear.findIndex((g) => (countOf(g, cost)?.n ?? 0) >= 1) : -1);
// #2095 (KT54): how many more of a thing a creature carries once one has gone, on that `gear` event (`left`; none left, no key), so "no longer has" is said only for the last one.
const leftCount = (n) => (n ? { left: n } : {});
export const leftOnSheet = (e, def, name) => leftCount((e.sheet?.items ?? []).filter((x) => x.item === def.id && itemName(def, x) === name).length);
export const leftInGear = (e, cost) => leftCount(e.gear.reduce((a, g) => a + (countOf(g, cost)?.n ?? 0), 0));
// Spend one. Call it only after `stockOf` found one: the gear is changed here.
export function spendOne(e, cost) {
  const i = stockOf(e, cost), c = countOf(e.gear[i], cost);
  if (c.n <= 1) e.gear.splice(i, 1);
  else e.gear[i] = c.form === 'lead' ? `${c.n - 1} ${c.base}` : c.form === 'times' ? `${c.base} x${c.n - 1}` : `${c.base} (${c.n - 1})`;
}

// ---------- items between creatures (E17; docs/specs/table-ui.md, T6g) ----------
// `pass` hands an item to a creature on the same side within 5 ft, `drop` lays it on the ground under the creature
// (a `pile`, world.js), `pickUp` takes from a pile in reach. `item` is what `give` takes: the key of a magic item on
// a built character's sheet ("i1"), or a name in its gear (any case). Each is one `gear` event per side, with `why`
// (`pass`, `drop`, `pickup`) and `with` (the other creature) or `object` (the pile). In a fight each is an object
// interaction on the creature's own turn: the first a turn is free, any more takes the Utilize action (SRD
// "Interacting with Things"). Everything is checked before anything changes.
export const GEAR_MAX = 60;          // names a creature carries (derive.js holds a sheet's gear list to 60 as well)
export const HAND_FEET = 5;          // pass: to a creature within 5 feet

// The suit and Shield of a creature's own sheet are tied to names in its gear (T544; trade.js `sheetAfter` keeps the same rule for a sale).
const armourNamed = (name) => Object.values(CONTENT.armour).find((a) => a.name.toLowerCase() === String(name).toLowerCase())?.id ?? null;
const suitOf = (name) => gearThing(String(name), null, null, { named: armourNamed }).thing.item;
const shieldOf = (sheet) => (sheet.shield === true ? 'shield' : sheet.shield);
// Would the name at `i` going leave it without the suit or Shield its sheet has? { id, worn }, else null (no such thing, or another name of it stays).
function kitLeaving(e, i) {
  const id = e.sheet ? suitOf(e.gear[i]) : null;
  if (!id || ![e.sheet.armour, e.sheet.armourCarried, shieldOf(e.sheet)].includes(id)) return null;
  if (e.gear.some((g, j) => j !== i && suitOf(g) === id)) return null;
  return { id, worn: e.sheet.armour === id || (shieldOf(e.sheet) === id && e.sheet.shieldStowed !== true) };
}
// The sheet without that suit or Shield.
function kitGone(s, e, id, ev) {
  const sheet = structuredClone(e.sheet);
  if (sheet.armour === id) delete sheet.armour;
  if (sheet.armourCarried === id) delete sheet.armourCarried;
  if (shieldOf(sheet) === id) { delete sheet.shield; delete sheet.shieldStowed; }
  resheet(s, e, sheet, ev);
}
// A suit or Shield that arrives by name joins the sheet as carried, not worn, where that place is free: so it can be put on again.
function kitArrives(s, e, name, ev) {
  const id = e.sheet && !e.form ? suitOf(name) : null;
  if (!id) return;
  const sheet = structuredClone(e.sheet);
  if (CONTENT.armour[id].category === 'shield') {
    if (sheet.shield !== undefined || (sheet.items ?? []).some((y) => CONTENT.items[y?.item]?.wear === 'shield')) return;
    sheet.shield = id === 'shield' ? true : id; sheet.shieldStowed = true;
  } else {
    if (sheet.armour === id || sheet.armourCarried) return;
    sheet.armourCarried = id;
  }
  resheet(s, e, sheet, ev);
}

// What `item` names on this creature. Refused if it has none, or if the item is in use: worn or held (taken off first
// with `equip`, which is outside a fight). A magic item comes with what it is made of (`spec`: the sheet entry without
// its key, `equipped` or `attuned`) and whether the creature is attuned to it or about to attune to it.
function holding(e, item) {
  const named = typeof item === 'string' ? item.trim() : '';
  (named && named.length <= 80) || fail('Name the item.');
  const x = e.sheet && Array.isArray(e.sheet.items) ? e.sheet.items.find((y) => y?.id === named) : null;
  if (x && Object.hasOwn(CONTENT.items, x.item)) {
    const def = CONTENT.items[x.item], name = itemName(def, x);
    x.equipped !== true || fail(`${e.name} has ${name} on. Take it off first (that is done outside a fight).`);
    const { id: _key, equipped: _on, attuned: _att, active: _lit, ...spec } = x;
    return { key: x.id, name, pack: x.item, spec, attuned: x.attuned === true, attuning: e.sheet.attuning?.item === x.id };
  }
  const i = e.gear.findIndex((g) => String(g).toLowerCase() === named.toLowerCase());
  i >= 0 || fail(`${e.name} has no ${named}.`);
  const held = readiedRefusal(e, e.gear[i]);
  held === '' || fail(held);
  const kit = kitLeaving(e, i);
  !kit?.worn || fail(`${e.name} has ${e.gear[i]} on. Take it off first${kit.id === e.sheet.armour ? ' (that is done outside a fight)' : ''}.`);
  return { name: String(e.gear[i]), index: i, ...(kit ? { kit: kit.id } : {}) };
}
// Is this name in its gear the light it carries (setLight with a torch, a lamp), and the only one of that name? Then
// the light goes with it.
const LIGHT_NAME = (id) => LIGHTS[id]?.name.replace(/ \(.*\)$/, '').toLowerCase();
const carriesLit = (e, h) => h.index !== undefined && !!e.light?.item && LIGHT_NAME(e.light.item) === h.name.toLowerCase() &&
  e.gear.filter((g) => String(g).toLowerCase() === h.name.toLowerCase()).length === 1;

// Is a weapon that lies at `at` (`e.loose`: { q, r, z, level }) within the reach `pickUp` uses (5 ft, not through a wall; world.js `nearObject`), measured as a thing on the map at that place? A weapon that
// fell where no level is known is read by distance alone. Returns true or false; null for a place the map no longer has.
export function looseReach(s, e, at) {
  if (!at || !Number.isFinite(at.q) || !Number.isFinite(at.r)) return null;
  if (at.level !== undefined && s.map.levels.some((l) => l.id === at.level)) return nearObject(s, e, { level: at.level, at: { q: at.q, r: at.r } });
  return gridOf(s.map).dist(e.pos, at) <= 1;
}
// " (N ft away)" for the nearest copy of `key` that lies loose, or '' when it cannot be told.
export function looseFar(s, e, key) {
  const G = gridOf(s.map), ds = looseOf(e, key).map((l) => G.dist(e.pos, l.at)).filter(Number.isFinite);
  return ds.length ? `, ${Math.round(Math.min(...ds) * FT)} ft from ${e.name}` : '';
}
// Why this creature can't handle an object right now ('' if it can), and what it would cost: null outside a fight
// (or for a creature not in it), 'free' for the first object interaction of its turn, 'action' (Utilize) after.
export function interactionOf(s, e) {
  if (!up(e)) return { why: `${e.name} is down.`, time: null };
  const by = incapacitatedBy(e);
  if (by) return { why: `${e.name} is ${by} and can't act.`, time: null };
  if (!s.encounter || !inFight(s, e.id)) return { why: '', time: null };
  if (current(s) !== e.id) return { why: `It isn't ${e.name}'s turn.`, time: null };
  if (!s.encounter.flags.interact) return { why: '', time: 'free' };
  return { why: s.encounter.budget.action < 1 && !extraLeft(s, e, 'utilize') ? `${e.name} has already handled one thing this turn and used an action.` : '', time: 'action' };
}
function interaction(s, e) {
  const { why, time } = interactionOf(s, e);
  if (why) fail(why);
  if (time === 'action') need(s, e, 'action', 'utilize');
  return time;
}
const pay = (s, e, time) => { if (time === 'free') s.encounter.flags.interact = true; else if (time === 'action') payAction(s, e, 'utilize'); else if (time === 'attack') delete s.encounter.budget.swap; };
// What drawing or stowing a weapon would cost `e` now (docs/specs/hands.md, Decision 3): `time` null (nothing: outside a fight), 'attack' (nothing: the change its last attack of the Attack action left
// unused, `budget.swap`, Decision 4; attacks.js sets it), 'free' (the turn's one object interaction) or 'action' (the Utilize action), with `why` when it can't be done now. The first that applies, as `interactionOf` answers for
// any object; `time` is 'free' or 'action' only on the creature's own turn in a fight, so the budget read here is its own.
export function wieldCost(s, e) {
  const cost = interactionOf(s, e);
  return cost.time !== null && s.encounter.budget.swap === true ? { why: '', time: 'attack' } : cost;
}

// Run `fn`; if it is refused part way (a sheet that can't take the item), these creatures and the events are put
// back as they were, so a refused action changes nothing.
function together(s, ev, ids, fn) {
  const was = ids.map((id) => [id, structuredClone(s.entities[id])]), n = ev.length;
  try { return fn(); } catch (err) {
    if (err instanceof RuleError) { for (const [id, e] of was) s.entities[id] = e; ev.length = n; }
    throw err;
  }
}
// Take the item off the creature: a name out of its gear, a magic item off its sheet (its Attunement and an attuning
// that named it end with it, as the sheet no longer holds it), the character made again from the sheet.
function takeOut(s, id, h, ev) {
  const e = s.entities[id];
  if (h.key === undefined) {
    e.gear.splice(h.index, 1);
    if (h.kit) kitGone(s, e, h.kit, ev);
    return;
  }
  const sheet = structuredClone(e.sheet);
  sheet.items = sheet.items.filter((y) => y.id !== h.key);
  if (sheet.attuning?.item === h.key) delete sheet.attuning;
  if (!sheet.items.length) delete sheet.items;
  resheet(s, e, sheet, ev);
}
// Put things on a creature: magic items onto a built character's sheet (carried, each with a new key), anything else,
// and magic items for a creature with no sheet, as names in its gear. Returns, for each, { key? } or { nameOnly? }.
function putIn(s, id, things, ev) {
  const e = s.entities[id], toSheet = things.filter((x) => x.spec && e.sheet);
  const keys = toSheet.length ? landItem(s, e, toSheet.map((x) => x.spec), ev).map((x) => x.id) : [];
  const now = s.entities[id];
  return things.map((x) => {
    if (x.spec && now.sheet) return { key: keys.shift() };
    s.entities[id].gear.push(x.name);
    if (!x.spec) kitArrives(s, s.entities[id], x.name, ev);
    if (x.spec?.from) ev.push({ type: 'manual', actor: id, name: x.name, partial: true, text: `${now.name} has no character sheet, so ${x.name} is kept by name only and the engine can no longer tell it from the others: when the spell that made it ends, the DM takes it away.` });
    return x.spec ? { nameOnly: true } : {};
  });
}
const roomFor = (e, things) => {
  const names = things.filter((x) => !(x.spec && e.sheet)).length;
  e.gear.length + names <= GEAR_MAX || fail(`${e.name} carries ${GEAR_MAX} things by name already.`);
};
// Does the party see this pile now, and something on it it may know of? Recorded on its events as `seen`, so that they
// still reach players once the pile has gone from the map (view.js).
export const seesHeap = (s, o) => pileOpen(o) && objectShown(s.map, o) && (sightRule(s) === 'rooms' || partyView(s).objects.has(o.id));
export const seesPile = (s, o) => seesHeap(s, o) && openContents(o).length > 0;
const gearEv = (id, h, why, more) => ({ type: 'gear', id, item: h.name, ...(h.pack ? { pack: h.pack } : {}), why, ...more });
// An attuning (the next Short Rest's) that named the item ends with it: said as `attune` with `item: null` says it.
function leaves(s, e, h, ev) {
  if (h.attuning) ev.push({ type: 'attuning', id: e.id, cleared: true });
}

// What this creature could hand over, and to whom: [{ id, name, why }] for each creature on its side within 5 ft,
// with why not ('' if it can), and the time the next object interaction takes (interactionOf).
export function passTargets(s, e) {
  if (!e) return [];
  const { why, time } = interactionOf(s, e);
  return living(s).filter((t) => t.id !== e.id && !hostile(e, t) && apart(s, e, t) * FT <= HAND_FEET).map((t) => {
    const no = why || (!up(t) || incapacitatedBy(t) ? `${t.name} is ${incapacitatedBy(t) ?? 'down'} and can't take it.` : '');
    let wall = '';
    if (!no) try { walled(s, e, t); } catch (err) { if (!(err instanceof RuleError)) throw err; wall = err.message; }
    return { id: t.id, name: t.name, why: no || wall, time };
  });
}
// The piles in reach with something in them, as `usesFor` finds objects (a player's client passes its own view, which
// holds only the piles it may know of): [{ object, name, items: [{ id, name, pack? }], why, time }].
// With `dm: true` (the DM's screen, on the whole state) every pile in reach, those players are not shown and those
// dropped unseen (`unseen: true`) too.
export function pickUpsFor(s, e, { dm = false } = {}) {
  if (!e) return [];
  const { why, time } = interactionOf(s, e);
  const list = (o) => (dm ? pileContents(o) : openContents(o));
  return s.map.objects.filter((o) => isPile(o) && (dm || objectShown(s.map, o)) && nearObject(s, e, o) && list(o).length).map((o) => ({
    object: o.id, name: objectName(o), items: list(o).map((x) => ({ id: x.id, name: contentName(x), ...(x.item !== undefined ? { pack: x.item } : {}) })), why, time,
    ...(o.by !== undefined ? { unseen: true } : {}),
  }));
}

Object.assign(handlers, {
  // Hand an item to a creature on the same side within 5 ft (a party member, for a player's character).
  // { type: 'pass', actor, item, to } By the actor's controller or the DM. The one taking it must be up and able to.
  pass(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    // A creature the party does not know of is, to a player, a creature that is not there (as in dispatch).
    typeof a.to === 'string' || fail('Name who to hand it to.');
    const t = Object.hasOwn(s.entities, a.to) ? s.entities[a.to] : null;
    (t && (ctx.role === 'dm' || !unknown(s, t))) || fail('No such creature.');
    t.id !== e.id || fail(`${e.name} already holds it.`);
    up(e) || fail(`${e.name} is down.`);
    able(e);
    const h = holding(e, a.item);
    !hostile(e, t) || fail(`${t.name} is not on ${e.name}'s side.`);
    !t.dead || fail(`${t.name} is dead.`);
    (up(t) && !incapacitatedBy(t)) || fail(`${t.name} is ${incapacitatedBy(t) ?? 'down'} and can't take it.`);
    apart(s, e, t) * FT <= HAND_FEET || fail(`${t.name} is more than ${HAND_FEET} feet away.`);
    walled(s, e, t, ctx);
    const lit = carriesLit(e, h);
    !lit || !t.light || fail(`${t.name} already carries a light.`);
    const thing = { name: h.name, ...(h.spec ? { spec: h.spec } : {}) };
    roomFor(t, [thing]);
    const time = interaction(s, e);
    const [got] = together(s, ev, [e.id, t.id], () => { takeOut(s, e.id, h, ev); return putIn(s, t.id, [thing], ev); });
    pay(s, e, time);
    ev.push(gearEv(e.id, h, 'pass', { ...(h.key ? { key: h.key } : {}), with: t.id, taken: true, ...(h.attuned ? { unattuned: true } : {}) }));
    leaves(s, e, h, ev);
    ev.push(gearEv(t.id, h, 'pass', { ...got, with: e.id }));
    if (lit) {
      const giver = s.entities[e.id], taker = s.entities[t.id];
      taker.light = giver.light; delete giver.light;
      ev.push({ type: 'light', id: giver.id, bright: 0, dim: 0 });
      ev.push({ type: 'light', id: taker.id, bright: taker.light.bright, dim: taker.light.dim, item: taker.light.item, name: LIGHTS[taker.light.item].name });
    }
  },
  // Put an item down where the creature is: onto the pile in its cell, or a new pile there (on the surface under it,
  // if it is in the air). { type: 'drop', actor, item }
  drop(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    up(e) || fail(`${e.name} is down.`);
    able(e);
    const h = holding(e, a.item);
    const sf = under(s.map, e.pos) || fail(`There is nothing under ${e.name} for it to land on.`);
    // Dropped by a creature the party does not know of: onto a pile of its own, which players are not told of until
    // they know who (seePiles); a drop the party may know of never meets it, so nothing about it shows.
    const unseen = unknown(s, e), by = unseen ? e.id : null;
    const there = pileAt(s, sf.level.id, e.pos, by);
    !there || (Array.isArray(there.contents) ? there.contents.length : 0) < PILE_MAX || fail(`${PILE_MAX} things lie there already.`);
    const lit = carriesLit(e, h);
    const time = interaction(s, e);
    together(s, ev, [e.id], () => takeOut(s, e.id, h, ev));
    pay(s, e, time);
    let o = there;
    if (!o) {
      o = { id: pileId(s, sf.level.id, e.pos, by), def: 'pile', level: sf.level.id, at: { q: e.pos.q, r: e.pos.r }, state: CONTENT.objects.pile.initial, contents: [], ...(by ? { by } : {}) };
      s.map.objects.push(o);
    }
    if (!Array.isArray(o.contents)) o.contents = [];
    let n = 1;
    while (o.contents.some((x) => x?.id === `c${n}`)) n++;
    o.contents.push({ id: `c${n}`, ...(h.spec ? h.spec : { name: h.name }) });
    const seen = !unseen && seesPile(s, o);
    ev.push(gearEv(e.id, h, 'drop', { ...(h.key ? { key: h.key } : {}), object: o.id, taken: true, ...(h.attuned ? { unattuned: true } : {}), ...(seen ? { seen: true } : {}) }));
    leaves(s, e, h, ev);
    ev.push({ type: 'object', object: o.id, name: objectName(o), state: o.state, stateName: CONTENT.objects.pile.states[o.state]?.name, actor: e.id, verb: 'drop', ...(there ? {} : { placed: true }), ...(seen ? { seen: true } : {}) });
    if (lit) {
      const now = s.entities[e.id];
      delete now.light;
      ev.push({ type: 'light', id: now.id, bright: 0, dim: 0 });
      ev.push({ type: 'manual', actor: now.id, name: h.name, partial: true,
        text: `${now.name} dropped a lit ${h.name}. It burns on where it fell, but a pile gives no light in the engine: the DM decides what it lights (a campfire or brazier object, or setLight on a creature).` });
    }
  },
  // Take from a pile in reach. { type: 'pickUp', actor, object, item? } `item` is the id of one thing in the pile
  // (`contents[].id`); without it, everything there, which in a fight is allowed only for a pile of one thing (each
  // is an object interaction). A pile left empty goes from the map.
  pickUp(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    up(e) || fail(`${e.name} is down.`);
    able(e);
    const o = objectOf(s, a.object, ctx), name = objectName(o).toLowerCase();
    isPile(o) || fail(`The ${name} is not something to pick up.`);
    nearObject(s, e, o) || fail(`${e.name} is too far from the ${name}.`);
    const list = pileContents(o);
    list.length || fail('There is nothing there to pick up.');
    let take;
    if (a.item === undefined) {
      (list.length === 1 || !(s.encounter && inFight(s, e.id))) || fail('Name one thing to pick up: in a fight each thing is an object interaction.');
      take = list;
    } else take = [list.find((x) => x.id === a.item) || fail('That is not there.')];
    const things = take.map((x) => { const { id: _id, ...spec } = x; return { id: x.id, name: contentName(x), ...(x.item !== undefined ? { spec, pack: x.item } : {}) }; });
    roomFor(e, things);
    const time = interaction(s, e);
    const got = together(s, ev, [e.id], () => putIn(s, e.id, things, ev));
    pay(s, e, time);
    // Could the party see the pile before this? Then they are told of it even if it is gone after (view.js reads
    // `seen`, since the pile is no longer on the map to look at).
    const seen = seesPile(s, o);
    const gone = new Set(take.map((x) => x.id));
    o.contents = o.contents.filter((x) => !(x && gone.has(x.id)));
    // A pile a loot package with things still in it lies at stays: the package is what is left there (docs/specs/shops.md, P8 part 2).
    const empty = !pileContents(o).length && !packagesOn(s, o.id).some(holdsGoods);
    things.forEach((x, i) => ev.push(gearEv(e.id, x, 'pickup', { ...got[i], object: o.id, ...(empty && seen ? { seen: true } : {}) })));
    ev.push({ type: 'object', object: o.id, name: objectName(o), state: o.state, stateName: CONTENT.objects.pile.states[o.state]?.name, actor: e.id, verb: 'pickup', ...(empty ? { gone: true, ...(seen ? { seen: true } : {}) } : {}) });
    if (empty) {
      s.map.objects.splice(s.map.objects.indexOf(o), 1);
      if (s.map.seen?.objects) { delete s.map.seen.objects[o.id]; if (s.map.seen.at) delete s.map.seen.at[o.id]; }
    }
  },
});
