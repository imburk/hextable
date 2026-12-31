// Brings a saved game up to date. Safe to run on any state, any number of times.
//
// It renames content ids, which moved from camelCase to kebab-case when content became packs,
// and brings an older state up to the current version.
const SPELL_IDS = { fireBolt: 'fire-bolt', sacredFlame: 'sacred-flame', magicMissile: 'magic-missile',
  burningHands: 'burning-hands', cureWounds: 'cure-wounds', healingWord: 'healing-word' };
const MONSTER_IDS = { goblin: 'goblin-warrior' };

import { migrateMap } from './map.js';
import { CONTENT, MONSTERS, MONSTER_ACTIONS, PREGENS, PREGEN_SHEETS, SPELLS } from './content/index.js';
import { validPending } from './reactions.js';
import { leaveForm, validForm } from './forms.js';
import { xpFor } from './rewards.js';
import { DC_UNKNOWN, restamp } from './durations.js';
import { validFormation } from './engine/world.js';
import { SIZES } from './content/sizes.js';
import { copyPacks, packsProblem } from './content/packs.js';
import { cleanPurse } from './market.js';
import { derive, switchUse } from './derive.js';
import { defaultHands, looseOf } from './weapons.js';
import { blockCasts, freshLegend } from './engine/sheets.js';

export const VERSION = 43;

export function migrate(state) {
  if (!state || typeof state !== 'object' || !state.entities) return state;
  // The places parked in a world (version 26; docs/specs/travel.md, Decision 5) hold creatures, lasting effects and a map
  // of their own: every step below that brings creatures, effects or a map up to date is run on each of them as on the
  // place in play, from the same version (review of #580, M3). A record that is not whole is dropped, and the DM told in
  // the record (a `manual` for the DM alone): nothing of a place goes without the DM hearing of it.
  if (state.parked !== undefined) {
    const lost = [];
    if (!isRec(state.parked)) { if (state.parked !== null) lost.push('(the list of parked places)'); state.parked = {}; }
    for (const [k, r] of Object.entries(state.parked)) {
      if (!(isRec(r) && isRec(r.map) && isRec(r.entities) && Object.values(r.entities).every(isRec) && (r.effects === undefined || Array.isArray(r.effects)) && Number.isFinite(r.since))) { delete state.parked[k]; lost.push(k); continue; }
      // A module's map kept as its changes (version 40) is no map document: it is left as it is, and the module's map is brought up to date as it is read (places.js, `unfold`).
      const folded = r.map.folded === true;
      const place = { version: state.version, entities: r.entities, effects: r.effects ?? [], encounter: null, ...(folded ? {} : { map: r.map }) };
      migrate(place);
      Object.assign(r, { ...(folded ? {} : { map: place.map }), entities: place.entities, effects: place.effects });
    }
    if (lost.length && Array.isArray(state.timeline)) {
      state.timeline.push({ t: Number.isFinite(state.clock) ? state.clock : 0, type: 'manual', actor: null, name: 'Places', partial: true,
        text: `A saved place could not be read and was let go when this table was loaded: ${lost.join(', ')}. What was there (its map, creatures and lasting effects) is gone; the place is built again from the world pack next time.` });
    }
  }
  // Version 2: a condition is a record ({ source, level, ... }), no longer just `true`.
  for (const e of Object.values(state.entities)) {
    for (const [id, v] of Object.entries(e.cond ?? {})) { if (v === true) e.cond[id] = {}; else if (!v) delete e.cond[id]; }
  }
  // Version 3: the map is a document with levels, and every position carries a height.
  if (state.map) state.map = migrateMap(state.map);
  for (const e of Object.values(state.entities)) if (e.pos && e.pos.z === undefined) e.pos.z = 0;
  // Version 4: creatures have skills and tools, and there is a table rule for noticing things in passing.
  for (const e of Object.values(state.entities)) {
    const from = e.skills === undefined && e.kind === 'pc' ? PREGENS[e.id] : null;      // a pregenerated character gets the skills it was given
    e.skills ??= [...(from?.skills ?? [])]; e.expertise ??= [...(from?.expertise ?? [])]; e.tools ??= [...(from?.tools ?? [])]; e.skillBonus ??= {};
  }
  if (state.settings) state.settings.passiveFind ??= 'off';
  // Version 5: ways of moving other than walking, and table rules for height.
  for (const e of Object.values(state.entities)) e.speeds ??= {};
  if (state.settings) { state.settings.vertical ??= 'max'; state.settings.climbing ??= 'on'; }
  // Version 7: table rules for cover.
  if (state.settings) { state.settings.cover ??= 'on'; state.settings.creatureCover ??= 'on'; }
  // Version 6: creatures have a size.
  for (const e of Object.values(state.entities)) e.size ??= MONSTERS[e.tpl]?.size ?? 'medium';
  // Version 8: creatures have senses (darkvision and the like), taken from their template if they have one.
  for (const e of Object.values(state.entities)) e.senses ??= structuredClone(MONSTERS[e.tpl]?.senses ?? {});
  // Version 9: a table rule for how close the party comes to an enemy before a fight starts.
  if (state.settings) state.settings.engageRange ??= 10;
  // The table rule for what players are sent by sight (no version of its own: 'rooms' is how it always was).
  if (state.settings) state.settings.sight ??= 'rooms';
  // And for what players are told when a creature they cannot see takes its turn (view.js).
  if (state.settings) state.settings.unseenTurns ??= 'say';
  // Version 12: the table rule for who throws the dice (docs/specs/dice.md).
  if (state.settings) state.settings.diceThrow ??= 'auto';
  // The table rule for how the picture is paced (docs/specs/renderer.md, Decision 3). Presentation
  // only, read by clients; no version of its own: a table saved before it waits for the picture.
  if (state.settings) state.settings.pace ??= 'wait';
  // Handouts (no version of their own: a state without them simply has none yet).
  if (!Array.isArray(state.handouts)) state.handouts = [];
  // Version 13: scenes (scenes.js). A table saved before them has none, open or prepared.
  if (state.scene === undefined) state.scene = null;
  // Version 14: standing instructions for reactions (reactions.js), `reactions` on a creature,
  // { [reaction id]: when }. A table saved before them has none, which means every default; one
  // that is not a record of words is dropped.
  for (const e of Object.values(state.entities)) {
    if (e.reactions === undefined) continue;
    if (!e.reactions || typeof e.reactions !== 'object' || Array.isArray(e.reactions) || !Object.values(e.reactions).every((w) => typeof w === 'string')) delete e.reactions;
  }
  // Version 15: an action may wait for a player's answer about a reaction (`pending`, with the
  // count of questions asked so far, `asked`). A table saved before then has none. One that is not
  // whole is dropped, and the table simply is not waiting: the action it held never happened.
  if (state.pending !== undefined && !validPending(state.pending)) delete state.pending;
  if (state.asked !== undefined && !(Number.isInteger(state.asked) && state.asked >= 0)) delete state.asked;
  if (state.askedDM !== undefined && !(Number.isInteger(state.askedDM) && state.askedDM >= 0)) delete state.askedDM;      // the DM's own count (#878), kept the same way
  // Version 16: `rng` may be a keyed generator, { key, n } (rng.js). An integer seed is kept as it
  // is and rolls as it always did, so the game replays exactly; the rules cannot make a key, so the
  // table server gives a table a new one when it loads it (packages/server/src/tables.js).
  // Version 17: a creature may be in a form (Wild Shape; forms.js), `form` on it, held by a lasting
  // effect. A table saved before then has none. One that is not whole, or whose effect is gone,
  // is put back as far as it can be and dropped.
  for (const e of Object.values(state.entities)) {
    if (e.form === undefined) continue;
    if (!validForm(e.form)) { delete e.form; continue; }
    if (!(state.effects ?? []).some((fx) => fx.id === e.form.fx)) leaveForm(e);
  }
  // Version 18: a character may have several classes (derive.js, `classes` on its sheet and record),
  // with Hit Dice of several sizes (`hitDice` on the record, `hdBy` left of each). A table saved
  // before then has none; a creature with `hitDice` and no `hdBy` (or a broken one) gets one that
  // agrees with its `hd`, the largest dice counted as spent first.
  for (const e of Object.values(state.entities)) {
    if (!e.hitDice || typeof e.hitDice !== 'object') { delete e.hdBy; continue; }
    const sizes = Object.keys(e.hitDice).map(Number).sort((a, b) => b - a);
    const whole = e.hdBy && typeof e.hdBy === 'object' && sizes.every((d) => Number.isInteger(e.hdBy[d]) && e.hdBy[d] >= 0 && e.hdBy[d] <= e.hitDice[d]);
    if (whole && Object.values(e.hdBy).reduce((a, b) => a + b, 0) === e.hd) continue;
    let spent = Math.max(0, (e.level ?? 0) - (e.hd ?? e.level ?? 0));
    e.hdBy = {};
    for (const d of sizes) { const n = Math.min(spent, e.hitDice[d]); e.hdBy[d] = e.hitDice[d] - n; spent -= n; }
    e.hd = Object.values(e.hdBy).reduce((a, b) => a + b, 0);
  }
  // Version 19: Experience Points and the rewards of a fight (rewards.js). Each party character
  // without XP gets the total its level starts at; a table saved before then has no conclusion, and
  // one that is not whole is dropped. Two table rules: who reviews rewards, and how XP is shared.
  for (const e of Object.values(state.entities)) if (e.kind === 'pc' && !(Number.isInteger(e.xp) && e.xp >= 0)) e.xp = xpFor(e.level ?? 1);
  if (state.conclusion === undefined || !validConclusion(state.conclusion)) state.conclusion = null;
  if (state.settings) { state.settings.conclusion ??= 'dm'; state.settings.xpShare ??= 'split'; }
  // Version 20: a built character's sheet may hold magic items (`items`) and the one it will attune to at its next
  // Short Rest (`attuning`; derive.js). A table saved before then has none, so its characters play as they did. An
  // `attuning` that names no item on the sheet is dropped.
  for (const e of Object.values(state.entities)) {
    const sh = e.sheet;
    if (!sh || typeof sh !== 'object' || sh.attuning === undefined) continue;
    if (!(Array.isArray(sh.items) && sh.items.some((x) => x?.id === sh.attuning?.item))) delete sh.attuning;
  }
  // Version 21: map format 2 (docs/specs/square-grid.md, Decisions 3 and 4). The map says its grid:
  // `migrateMap` above (run on every load since version 3) gives a format 1 map `grid: 'hex'` and
  // renames `hexFeet` to `cellFeet`. Nothing else changes: every position, key, region, arena and
  // area is a hex one already, and plays as it did.
  // Version 22: a turn is named by its fight, its round and whose turn it is, no longer by its place in the
  // order (durations.js, turnKey; stepping away, #300). The stamps of the fight going on (when a lasting
  // effect's part was made, when a zone last worked on each creature) are named by the creature at that
  // place in the order as it stands. Stamps of other fights are never compared again and are left.
  for (const fx of Array.isArray(state.effects) ? state.effects : []) {
    for (const p of Array.isArray(fx?.parts) ? fx.parts : []) if (p && p.born !== undefined) p.born = restamp(state.encounter, p.born);
    if (fx?.zone?.last && typeof fx.zone.last === 'object') for (const k of Object.keys(fx.zone.last)) fx.zone.last[k] = restamp(state.encounter, fx.zone.last[k]);
  }
  // A leader's formation (#303), `formation` on a party member: no version of its own, as a table
  // saved before then has none, and a leader without one walks its followers as the column, as
  // they always walked. One that is not whole is dropped, which is the column again.
  for (const e of Object.values(state.entities)) if (e.formation !== undefined && !validFormation(e.formation)) delete e.formation;
  // Version 35 (#1890): `trail` on a party creature that others follow, the last cells its walks took (the map and place they were walked on, then keys with height, 16 at most, the last the place it stood when they ended), so that a column whose leader walks in several
  // moves keeps to where it walked. A table saved before has none, and a column keeps to the leader's walk of the move alone, as it did; one that is not whole is dropped, which is the same.
  for (const e of Object.values(state.entities)) if (e.trail !== undefined && !(Array.isArray(e.trail) && e.trail.length > 1 && e.trail.length <= 17 && typeof e.trail[0] === 'string' && e.trail[0].startsWith('@') && e.trail.slice(1).every((k) => typeof k === 'string' && /^-?\d+,-?\d+(,-?\d+)?$/.test(k)))) delete e.trail;
  // Version 23: companions (docs/specs/companions.md, stage C1). A creature may carry `bond` (its master and
  // how it is kept); none before. Nothing changes: the version is raised so that an older server refuses a
  // table with companions rather than load it and drop what it does not know.
  // Riding (docs/specs/companions.md, Decision 8; stage C6a): `riding` on a rider, `rider` on its mount, a fight's
  // `budget.mount` and `rode`. No version of its own (all optional; absent means none, so a table saved before plays
  // as it did): see the C6a build notes for why the version is not raised. A pair that is not whole (one half
  // missing, or not naming the other, or riding in a ring) is dropped, both halves, so nothing reads half a ride.
  {
    const ents = state.entities, has = (id) => typeof id === 'string' && Object.hasOwn(ents, id);
    for (const e of Object.values(ents)) {
      const r = e.riding;
      const whole = r && typeof r === 'object' && !Array.isArray(r) && has(r.on) && r.on !== e.id && ents[r.on].rider === e.id && !ents[r.on].riding && e.rider === undefined && typeof r.controlled === 'boolean';
      if (r !== undefined && !whole) delete e.riding;
      else if (whole && (typeof r.size !== 'string' || !SIZES[r.size])) r.size = SIZES[ents[r.on].size] ? ents[r.on].size : 'medium';
    }
    for (const m of Object.values(ents)) if (m.rider !== undefined && !(has(m.rider) && ents[m.rider].riding?.on === m.id)) delete m.rider;
    const enc = state.encounter;
    if (enc && typeof enc === 'object') {
      const b = enc.budget?.mount;
      if (b !== undefined && !(b && typeof b === 'object' && Number.isFinite(b.move) && Number.isInteger(b.action))) delete enc.budget.mount;
      if (enc.rode !== undefined && !(enc.rode && typeof enc.rode === 'object' && !Array.isArray(enc.rode))) delete enc.rode;
    }
  }
  // Version 24: which homebrew packs the game needs (docs/specs/homebrew.md, Decision 3; `state.packs` is
  // `[{ id, version, hash }]`, never pack data). A table saved before then needs none. One that is not whole is
  // dropped, which is none, so nothing reads half a list; the server holds the packs and sets this list again.
  // A state already at version 24 with no `packs` at all (one made by `newGame`, which does not set it) is left as it is: reading code
  // takes an absent list as none, and a state that is migrated again stays byte for byte the same.
  if (!(state.version >= 24) || Object.hasOwn(state, 'packs')) state.packs = Array.isArray(state.packs) && packsProblem(state.packs) === null ? copyPacks(state.packs) : [];
  // Version 25: the ability scores a member has rolled, `{ [userId]: { sets: [{ dice, again? }] } }` (docs/specs/ability-scores.md); a table saved before has none.
  if (!(state.version >= 25) || state.scoreRolls === undefined) state.scoreRolls = state.scoreRolls && typeof state.scoreRolls === 'object' && !Array.isArray(state.scoreRolls) ? state.scoreRolls : {};
  // Version 26: places of a world (docs/specs/travel.md, Decisions 2, 5 and 11; row W2). `world` (the index of the world the
  // DM imported, or null), `place` (the node in play, or null), `parked` (the places left as they were) and `journey`
  // (W6). A table saved before then has none: `world: null, place: null, parked: {}, journey: null`, and plays as it did.
  // A state already at version 26 without them (one made by `newGame`, which does not set them) is left as it is, as for
  // `packs`: reading code takes an absent field as empty. One that is not whole is put back to empty, so nothing reads half
  // a place: a world that is not a record, a place that names no node of it, a parked record without its map and creatures.
  if (!(state.version >= 26)) Object.assign(state, { world: state.world ?? null, place: state.place ?? null, parked: state.parked ?? {}, journey: state.journey ?? null });
  if (state.world !== undefined && !(state.world === null || (isRec(state.world) && isRec(state.world.nodes)))) state.world = null;
  if (state.place !== undefined && !(state.place === null || (typeof state.place === 'string' && isRec(state.world?.nodes) && Object.hasOwn(state.world.nodes, state.place)))) state.place = null;
  // Version 27: the table rule `strikeFirst` (docs/specs/table-ui.md, E23 as amended by #585): 'off' (the SRD's way;
  // absent means off), 'casts' or 'all'. A table saved before then had a DM's hostile cast at the party land first while
  // `autoEngage` was on, and nothing else: it gets 'casts' (which still asks for `autoEngage` on, as before), or 'off'
  // where `autoEngage` was off, so it plays exactly as it did. An unset `autoEngage` counts as on, as the table's rules
  // are shown (settings.js). A state already at version 27 (one made by `newGame`, which does not set it) is left as it is.
  if (!(state.version >= 27) && state.settings && typeof state.settings === 'object') state.settings.strikeFirst = state.settings.autoEngage !== false ? 'casts' : 'off';
  // Version 28: purses and shops (docs/specs/shops.md, X3; task P3). `markets` (the market packs the DM imported) and `shops` (the
  // stores and loot packages of this game); a table saved before has none of either. A state already at 28 without them (one made by
  // `newGame`) is left as it is: reading code takes an absent list as empty. A list that is not a list is put back to empty, and a shop
  // that is not whole (no id, kind or name) is let go; one missing a part the actions read gets it empty. A creature's purse (`coins`)
  // keeps only whole numbers of the five coins; one that is not a purse, or holds nothing, is taken away.
  if (!(state.version >= 28)) Object.assign(state, { markets: Array.isArray(state.markets) ? state.markets : [], shops: Array.isArray(state.shops) ? state.shops : [] });
  if (state.markets !== undefined && !Array.isArray(state.markets)) state.markets = [];
  if (state.shops !== undefined) {
    if (!Array.isArray(state.shops)) state.shops = [];
    state.shops = state.shops.filter((x) => isRec(x) && typeof x.id === 'string' && ['store', 'loot'].includes(x.kind) && typeof x.name === 'string');
    for (const x of state.shops) {
      for (const k of ['lines', 'quotes', 'joint']) if (!Array.isArray(x[k])) x[k] = [];
      for (const k of ['overrides', 'waits']) if (!isRec(x[k])) x[k] = {};
      if (!(x.shown === 'none' || x.shown === 'all' || (Array.isArray(x.shown) && x.shown.every((u) => typeof u === 'string')))) x.shown = 'none';
    }
  }
  for (const e of Object.values(state.entities)) {
    if (e.coins === undefined) continue;
    const p = cleanPurse(e.coins);
    if (p && Object.keys(p).length) e.coins = p; else delete e.coins;
  }
  // Version 29: players are not told how many shops or hidden creatures there are (issue #630; shopids.js). `fightSeq` is the number of
  // the last fight, counted apart from `seq` (which counts every creature and lasting effect, hidden ones too); a table saved before
  // has the highest number any fight in its state or record was given, so a fight begun now is numbered after it. `shopAlias` is the
  // list of the shops shown to anyone, in the order they were first shown, from which a player's ids for shops are numbered: a table
  // saved before gets those shops in the order of the list. A state already at 29 has neither until a fight or a showing makes it, and
  // reading code takes an absent one as none; one that is not whole is put right.
  if (!(state.version >= 29)) {
    const nums = [state.encounter?.id, state.conclusion?.fight, state.conclusion?.id, ...(Array.isArray(state.timeline) ? state.timeline.map((x) => x?.fight) : [])].filter((n) => Number.isSafeInteger(n) && n > 0);
    if (nums.length) state.fightSeq = Math.max(...nums);
    const shown = (Array.isArray(state.shops) ? state.shops : []).filter((x) => x.shown === 'all' || (Array.isArray(x.shown) && x.shown.length)).map((x) => x.id);
    if (shown.length) state.shopAlias = [...new Set(shown)];
  }
  if (state.fightSeq !== undefined && !(Number.isSafeInteger(state.fightSeq) && state.fightSeq >= 0)) delete state.fightSeq;
  if (state.shopAlias !== undefined && !(Array.isArray(state.shopAlias) && state.shopAlias.every((x) => typeof x === 'string'))) delete state.shopAlias;
  if (Array.isArray(state.shopAlias) && new Set(state.shopAlias).size !== state.shopAlias.length) state.shopAlias = [...new Set(state.shopAlias)];
  // Version 30: Paladin's Smite's free cast (docs/specs/on-hit.md, Q8 as amended by #701). A paladin of level 2 or more built before #700 has the
  // feature with no `freeCast` and no use of it, so it would smite with slots only and tell no one. Each such character that has a sheet gets
  // what a new one gets: the feature's `freeCast` and `uses` as the sheet derives them now, and the one use unspent (it could not have been
  // spent). Nothing else of the character is touched (a full remake would carry in every other change of the rules since). A multiclass paladin
  // is read the same way. One with no sheet (typed in by hand) or a sheet that cannot be read is left as it was; the DM's own record stands.
  if (!(state.version >= 30)) {
    for (const e of Object.values(state.entities)) {
      const mine = Array.isArray(e.feats) ? e.feats.filter((f) => isRec(f) && /(^|-)paladins-smite$/.test(f.id) && f.freeCast === undefined) : [];
      if (!mine.length || !isRec(e.sheet)) continue;
      let fresh;
      try { fresh = derive(structuredClone(e.sheet)).record.feats ?? []; } catch { continue; }
      for (const f of mine) {
        const g = fresh.find((x) => x.id === f.id && x.freeCast && x.uses);
        if (!g) continue;
        f.freeCast = structuredClone(g.freeCast);
        f.uses = structuredClone(g.uses);
        if (!isRec(e.uses)) e.uses = {};
        e.uses[f.id] = g.uses.max;
      }
    }
  }
  // Version 37: an item that is switched on and off (derive.js `switchUse`: Sun Blade) says which it is (`active` on the sheet's item). One that was equipped and attuned
  // worked all the time before, so it is on: nobody loses a weapon in the middle of a campaign (one lying where it was dropped is off). Its record gains what the item now
  // grants (the feature `item-<id>`: the damage against Undead, in a form too, which keeps its features) and its light; its attacks are made again as the item is now
  // (Finesse, a proficiency through Shortswords, `off`). Nothing else of the creature is made again.
  if (!(state.version >= 37)) {
    for (const e of Object.values(state.entities)) {
      const items = Array.isArray(e?.sheet?.items) ? e.sheet.items.filter((x) => isRec(x) && Object.hasOwn(CONTENT.items, x.item) && switchUse(CONTENT.items[x.item])) : [];
      for (const x of items) {
        const def = CONTENT.items[x.item], key = `item-${x.id}`;
        if (x.equipped === true && (!def.attune || x.attuned === true) && !looseOf(e, key).length) x.active = true;
        let fresh;
        try { fresh = derive(structuredClone(e.sheet), { lost: e.abilLost }).record; } catch { continue; }
        const rec = e.form?.kept?.attacks ? e.form.kept : e;
        if (Array.isArray(rec.attacks)) rec.attacks = rec.attacks.map((a) => (isRec(a) && (a.id === key || String(a.id).startsWith(`${key}-`)) && (fresh.attacks ?? []).find((y) => y.id === a.id)) || a);
        const feat = (fresh.feats ?? []).find((f) => f.id === key);
        if (feat && !(e.feats ?? []).some((f) => f.id === key)) e.feats = [...(e.feats ?? []), feat];
        const light = switchUse(def).switch.light;
        if (x.active && light && !e.light) e.light = { bright: light.bright, dim: light.dim, of: x.id };
      }
    }
  }
  // Boon of Fate is run by the game (#2363; no version of its own: the saved shape is the same, and this changes nothing twice). A character that has the feat and a sheet gets what a new one gets: the feature's reaction and its one use, unspent.
  {
    for (const e of Object.values(state.entities)) {
      const f = Array.isArray(e?.feats) ? e.feats.find((x) => isRec(x) && /(^|-)boon-of-fate$/.test(x.id) && x.reaction === undefined) : null;
      if (!f || !isRec(e.sheet)) continue;
      let g;
      try { g = derive(structuredClone(e.sheet), { lost: e.abilLost }).record.feats?.find((x) => x.id === f.id && x.reaction); } catch { continue; }
      if (!g) continue;
      Object.assign(f, structuredClone({ text: g.text, reaction: g.reaction, uses: g.uses }));
      if (!isRec(e.uses)) e.uses = {};
      e.uses[f.id] = g.uses.max;
    }
  }
  // Version 38 (#2207): how well each of the party knows the places of the world (`world.familiar`, engine/travel.js) is counted from their arrivals. Those before it are not known but for one: where each of them is now, seen once.
  if (!(state.version >= 38) && isRec(state.world) && isRec(state.world.nodes)) {
    const seen = (id, entities) => {
      if (typeof id !== 'string' || !Object.hasOwn(state.world.nodes, id) || state.world.nodes[id]?.site || !isRec(entities)) return;
      for (const e of Object.values(entities)) if (isRec(e) && e.side === 'party' && typeof e.id === 'string') { const f = ((state.world.familiar ??= {})[e.id] ??= {}); f[id] ??= 'once'; }
    };
    seen(state.place, state.entities);
    for (const [id, rec] of Object.entries(isRec(state.parked) ? state.parked : {})) seen(id, rec?.entities);
  }
  // Version 31: a spell's lasting effect keeps the level it was cast at (`level`; durations.js), which Dispel Magic reads (#726 job 5). The slot an
  // effect from before was cast with is not known, so it gets the spell's own level; one whose spell the pack does not have (a table's homebrew)
  // is left without, and is read at its spell's own level when it is asked (engine/rolls.js, dispel). Parked places are covered by the walk above.
  if (!(state.version >= 31)) {
    for (const fx of Array.isArray(state.effects) ? state.effects : []) {
      if (isRec(fx) && typeof fx.spell === 'string' && fx.level === undefined && Object.hasOwn(SPELLS, fx.spell) && Number.isInteger(SPELLS[fx.spell].level)) fx.level = SPELLS[fx.spell].level;
    }
  }
  // Version 33: the party remembers where it last saw a thing as well as how (`map.seen.at`; vision.js, #1291), so that a loose object pushed out of view is sent where it was. A thing
  // remembered from before takes the place it has now (a push never went out of view before this, so that is where it was seen). Parked places are covered by the walk above.
  if (!(state.version >= 33) && isRec(state.map) && isRec(state.map.seen) && isRec(state.map.seen.objects) && Array.isArray(state.map.objects)) {
    const at = isRec(state.map.seen.at) ? state.map.seen.at : (state.map.seen.at = {});
    for (const o of state.map.objects) if (isRec(o) && Object.hasOwn(state.map.seen.objects, o.id) && at[o.id] === undefined && isRec(o.at)) at[o.id] = { q: o.at.q, r: o.at.r };
  }
  // Version 34: the campaign (docs/specs/adventure-module.md, Decision 11; stage A2): the adventure modules added to the game, with the table's
  // progress and changes in each. A game saved before has none: `{ order: [], current: null, modules: {} }`, and nothing else changes. One that
  // is not whole is put right: a record that is not a record is dropped, the order keeps only the modules there are (each once), and `current`
  // names one of them or is null. (A parked place walked above gets one too, which nothing reads: only its map, creatures and effects are kept.)
  {
    const c = state.campaign;
    if (!isRec(c) || !isRec(c.modules)) state.campaign = { order: [], current: null, modules: {} };
    else {
      for (const [k, r] of Object.entries(c.modules)) if (!isRec(r) || r.alias !== k || !isRec(r.delta) || !isRec(r.staged) || !Array.isArray(r.entered) || !Array.isArray(r.opened)) delete c.modules[k];
      c.order = [...new Set(Array.isArray(c.order) ? c.order.filter((k) => typeof k === 'string' && Object.hasOwn(c.modules, k)) : [])];
      for (const k of Object.keys(c.modules)) if (!c.order.includes(k)) c.order.push(k);
      if (!(typeof c.current === 'string' && Object.hasOwn(c.modules, c.current))) c.current = null;
    }
  }
  // A bar on casting keeps whose DC its save is on its part (`noCast.by`, DEBT T344 (2); effects.js `noCast`), not on the effect (`dcBy`, #1602): the effect's caster is moved onto each bar of it. A bar with no caster on record
  // (laid before #1602, or since by a map object or a creature gone) gets `DC_UNKNOWN` (durations.js): no creature has that id, so its DC is read as a gone creature's and is not sent to players, whoever laid it, even the
  // party's own creature (its owner cannot be known: withholding is the side that tells nothing). No version of its own: every bar laid now carries `by`, so running it again finds nothing to do. Parked places are covered by the walk above.
  for (const fx of Array.isArray(state.effects) ? state.effects : []) {
    if (!isRec(fx) || !Array.isArray(fx.parts)) continue;
    for (const p of fx.parts) if (isRec(p) && isRec(p.noCast) && !Object.hasOwn(p.noCast, 'by')) p.noCast.by = typeof fx.dcBy === 'string' ? fx.dcBy : DC_UNKNOWN;
    delete fx.dcBy;
  }
  // Map format 3 (docs/specs/fly-swim-control.md, stage E1, #836) needs no new state version: a water tile's `depth` is added by `migrateMap`, which runs on
  // every load (above) on the table's map and on each parked place's, whatever version the save was. Every water tile of an older map gets 10 feet and nothing
  // else changes; a creature on a water tile (placed there by the DM) is at its surface, which is in the water.
  // Version 36: a sheet may say when each spell was chosen (`spellsAt`) and hold a Wizard's spellbook (`book`; docs/specs/spells-on-the-sheet.md, Decision 6), and a
  // character may have a window open to change spells after a rest (`respell`). Nothing is rewritten: a spell with no level was chosen before levels were kept, and a Wizard
  // with no book is read as one whose book holds the prepared spells. The version goes up so that an older server refuses a table whose sheets carry the fields.
  // Version 39: outside dice (docs/specs/outside-dice.md, X8). A table may carry the four rules (`outsideDice`, `outsideWait`, `outsideLapse`, `outsideCheck`; absent means the first value),
  // a creature `dice: { kinds }`, and `pending` a question of `kind: 'dice'` with dice answers. Nothing is rewritten in a saved state: a question with no `kind` is a reaction, as every
  // older one is. The version goes up so that an older server refuses a table that waits for dice it cannot ask for.
  // Version 41: a lasting effect may hang lights in the air (`fx.lamps`, engine/lamps.js). Nothing is rewritten: no older save has one.
  // Version 42: a loot line of unsettled rewards may be kept as plain words (`words: true`) and hold what the DM typed when the game's name for it differs (`typed`;
  // rewards.js, #2305). Nothing is rewritten: an older line has neither and is read by its name when the rewards are shown. The version goes up so that an older server
  // refuses a table where it would read a kept line as the coins or the item it names.
  // Version 43: a creature Prayer of Healing has worked on since its last Long Rest carries `prayed` (#2295). Nothing is rewritten: no older save has it. The version goes up so
  // that an older server refuses a table whose next Long Rest it would not clear it at.
  // Version 40: a module's parked map may be kept as its changes against the module's map (`map.folded`; places.js, DEBT T465 (1)). Nothing is rewritten: a parked map saved whole is
  // read as it is, and is folded when the party next travels. The version goes up so that an older server refuses a table it could not read the places of.
  if (!(state.version >= VERSION)) state.version = VERSION;
  for (const e of Object.values(state.entities)) {
    if (Array.isArray(e.spells)) e.spells = e.spells.map((id) => SPELL_IDS[id] ?? id);
    if (MONSTER_IDS[e.tpl]) e.tpl = MONSTER_IDS[e.tpl];
  }
  for (const entry of state.timeline ?? []) if (SPELL_IDS[entry.spell]) entry.spell = SPELL_IDS[entry.spell];
  // The four starter heroes are built from sheets now (#672), so they level up. A game saved before has them as hand-typed records:
  // each one that is still exactly what the pack typed (the same name, class, level, scores, Hit Points and Armor Class) is given its sheet and
  // nothing else, so no number changes today; the sheet is what Level up and Refresh from sheet then work from. One the DM changed by hand
  // (a corrected score, a different level) is left typed, as it was. No version of its own: running it again finds nothing to do.
  for (const e of Object.values(state.entities)) {
    if (e.kind === 'pc' && !e.sheet && Object.hasOwn(PREGENS, e.id) && isPackStarter(e, PREGENS[e.id])) e.sheet = structuredClone(PREGEN_SHEETS[e.id]);
  }
  // Version 10: a creature made from a pack monster plays from its actions (Multiattack, breath
  // weapons, saves), carried on the creature. One saved before then takes them from its template.
  for (const e of Object.values(state.entities)) if (!e.actions && MONSTER_ACTIONS[e.tpl]) e.actions = structuredClone(MONSTER_ACTIONS[e.tpl]);
  // A pack monster's spellcasting (DEBT M6, stage 1): a creature made from a monster whose block casts spells, saved before it did, gets the features
  // and the ability a new one is made with (engine/sheets.js, `blockCasts`), every use unspent. No version of its own, as above: a creature that has
  // features, or is a character or in a form, is left as it is, so running it again finds nothing to do.
  for (const e of Object.values(state.entities)) {
    if (!isRec(e) || e.feats !== undefined || e.kind === 'pc' || e.form || typeof e.tpl !== 'string' || !Object.hasOwn(CONTENT.monsters, e.tpl)) continue;
    const casts = blockCasts(CONTENT.monsters[e.tpl]);
    if (!casts) continue;
    e.feats = casts.feats;
    e.castAbil ??= casts.castAbil;
    if (!isRec(e.uses)) e.uses = {};
    for (const f of casts.feats) if (f.uses && e.uses[f.id] === undefined) e.uses[f.id] = f.uses.max;
  }
  // Also version 10: condition immunities, from the template.
  for (const e of Object.values(state.entities)) if (!e.conditionImmune && MONSTERS[e.tpl]?.conditionImmune) e.conditionImmune = [...MONSTERS[e.tpl].conditionImmune];
  // Version 11: a monster's saving throw bonuses, from the template.
  for (const e of Object.values(state.entities)) e.saveBonus ??= structuredClone(MONSTERS[e.tpl]?.saveBonus ?? {});
  // Also version 11: a monster's Initiative modifier, from the template (only where the SRD gives one).
  for (const e of Object.values(state.entities)) if (e.initBonus === undefined && MONSTERS[e.tpl]?.initBonus !== undefined) e.initBonus = MONSTERS[e.tpl].initBonus;
  // Hands (docs/specs/hands.md, Decision 1; stage R10a; the state version stays 35 and this step is idempotent, so it runs on every load; docs/specs/hands.md, Saved games): a party character made from a sheet holds the weapons `defaultHands` names, so a saved fight goes on with its first weapon in hand.
  // It is given them only where it has weapons to hold and no whole list: `makeEntity` leaves the field out of a creature whose record names no weapon (an old save's hand-typed attacks name none), so a save and a load give the same creature and an old save with none loads as it was.
  // A creature of another kind and one with no sheet (a monster, a character typed in by hand) are left as they are. A list that is not whole (more than two, or not weapon keys) is made again as a new creature's is; one that is whole is left as it is, so running this again finds nothing to do.
  // Parked places are covered by the walk above.
  for (const e of Object.values(state.entities)) {
    if (!isRec(e) || e.kind !== 'pc' || !isRec(e.sheet) || (Array.isArray(e.hands) && e.hands.length <= 2 && e.hands.every((k) => typeof k === 'string'))) continue;
    const d = defaultHands(e);
    if (d.length || e.hands !== undefined) e.hands = d;
  }
  // Version 32 (docs/specs/legendary.md, Decision 2): a creature made from an SRD monster that has a legendary block carries it, with its counters at nothing
  // spent. The data is the SRD's, so it is safe to give it from the template. A creature without a `tpl`, or made from a homebrew monster, keeps what it had:
  // the DM adds it again from the pack to get the block. A creature that has the block already keeps its own copy (it was made after the version).
  for (const e of Object.values(state.entities)) {
    const block = typeof e.tpl === 'string' && Object.hasOwn(MONSTERS, e.tpl) ? MONSTERS[e.tpl].legendary : undefined;
    if (!block) continue;
    if (e.legendary === undefined) e.legendary = structuredClone(block);
    e.legend ??= freshLegend();
  }
  return state;
}

// Is this creature still the starter the pack typed, in everything the pack says (its numbers, attacks, skills, spells, saves, features), with nothing built
// onto it? Gear is play state (loot, purchases; `levelUp` keeps it), and so is everything else a creature picks up in play (hiding, light, reactions, following,
// riding, a bond, a Speed the DM set...), none of which is compared. Only the keys that a built character alone has count against it. The sheet derives the compared
// fields again at the next Level up or Refresh, so a starter the DM edited in any of them is left typed: those edits would be lost.
const BUILT_ONLY = ['feats', 'hitDie', 'armour', 'shield', 'untrained', 'critOn', 'bonusActs', 'pact', 'conditionImmune', 'classes', 'sheet'];
const DERIVED_EMPTY = ['speeds', 'senses', 'saveBonus', 'skillBonus', 'resist', 'vuln', 'immune'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function isPackStarter(e, t) {
  if (e.tpl !== undefined || e.maxHp !== t.hp || !same(e.slotsMax ?? {}, t.slots ?? {}) || (e.size ?? 'medium') !== 'medium') return false;
  if (BUILT_ONLY.some((k) => e[k] !== undefined)) return false;
  for (const k of Object.keys(t)) if (!['hp', 'slots', 'gear'].includes(k) && !same(e[k], t[k])) return false;
  for (const k of ['skills', 'expertise', 'tools', 'spells']) if (t[k] === undefined && !same(e[k] ?? [], [])) return false;
  if (t.features === undefined && !same(e.features ?? {}, {})) return false;
  // A record field the pack never gives this hero, set on it all the same, is an edit too (schema.js RECORD_FIELDS).
  for (const k of ['acBase', 'hover', 'hitDice', 'spellAbil', 'type', 'castAbil']) if (t[k] === undefined && e[k] !== undefined) return false;
  for (const k of DERIVED_EMPTY) if (!same(e[k] ?? (['resist', 'vuln', 'immune'].includes(k) ? [] : {}), ['resist', 'vuln', 'immune'].includes(k) ? [] : {})) return false;
  return true;
}

const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// A conclusion as rewards.js makes it, in every part a later action or view reads.
function validConclusion(c) {
  if (c === null) return true;
  const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  return obj(c) && Number.isInteger(c.fight) && typeof c.published === 'boolean' && Array.isArray(c.foes) && c.foes.every((f) => obj(f) && typeof f.id === 'string' && Number.isInteger(f.xp) && typeof f.counts === 'boolean')
    && Array.isArray(c.party) && c.party.every((id) => typeof id === 'string') && obj(c.xp) && Array.isArray(c.xp.bonus) && obj(c.xp.per) && Array.isArray(c.xp.fixed)
    && Array.isArray(c.loot) && c.loot.every((l) => obj(l) && typeof l.id === 'string' && typeof l.name === 'string' && Number.isInteger(l.qty)) && Number.isInteger(c.next);
}
