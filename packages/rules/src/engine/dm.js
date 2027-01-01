// The DM's tools and the map (engine.js): claiming characters, starting and ending fights, spawning
// and placing creatures, regions, objects, map edits and loading, light, conditions and Hit Points,
// handouts and scenes, and table settings.
import { glyphFx, glyphsBroken, isGlyph } from './glyphs.js';
import { gridOf, col, parse } from '../grid.js';
import { CONTENT, MONSTERS, PREGEN_SHEETS, SPELLS, summonTemplate, TILES } from '../content/index.js';
import { effectsOf, endEffect, LEAVING, release, useUp } from '../durations.js';
import { FT, ground, landing, nearLevel, overlapAt, regionAt, SQUARE_RANGES, surfaces, under } from '../space.js';
import { AMBIENT, LIGHTS } from '../content/lights.js';
import { NIGHTS } from '../daylight.js';
import { copyPacks, packsProblem } from '../content/packs.js';
import { lintMap, mapDeltaShape, migrateMap } from '../map.js';
import { waterChange } from '../tides.js';
import { marchOrder, nodeOf, pinOf, setPin, isFolded, moduleOfId, PREPARED, unfold } from '../places.js';
import { JOURNEY_ON, loadNode, partyPlaces, placeIn, putCreature, spotsFor } from './travel.js';
import { pruneKnowing } from './knowing.js';
import { sweep } from './crossing.js';
import { endHold } from './grapples.js';
import { offEvent, unride } from './riding.js';
import { campaignRef, handoutActions } from '../handouts.js';
import { sceneActions } from '../scenes.js';
import { SIGHT_RULES, tileSent, unknown } from '../vision.js';
import { SQUARE_COVERS } from '../sight.js';
import { barriers, objectDef } from '../walls.js';
import { conditionDef, immuneTo } from '../modifiers.js';
import { able, ARENA_RADIUS, control, controllerOf, current, DICE_KINDS, ent, fail, inFight, living, mountOf, need, outsideRule, ownerOf, riderOf, Pause, payAction, pocketOf, RuleError, spot, up } from './shared.js';
import { airspace, AREA_FILLS, editMap, bringIn, DIAGONALS, driveObject, fitsOn, joinEncounter, lookAround, objectName, objectOf, leaveApart, placeCreature, reveal, revealRegion, setObject, summonCaster, takenWords, unfollow, unhide } from './world.js';
import { condition, GRANTS, grantOf, heal, letGo, resistFailure, savingThrow } from './rolls.js';
import { ABILITIES, DAMAGE_TYPES } from '../content/schema.js';
import { roll } from '../rng.js';
import { makeEntity } from './sheets.js';
import { standingOut } from './encounter.js';
import { handlers as characterHandlers, levelRange, unresolvedHomebrew } from './characters.js';
export { unresolvedHomebrew };
import { handlers as restHandlers } from './rests.js';
import { handlers as tradeHandlers, TRADE_LIMITS } from './trade.js';
import { noteRuns, settle } from '../todo.js';
import { questionOn } from '../reactions.js';
import { advanceTurn, AWAY, evades, awayTurn, checkEnd, damage, endEncounter, finishTurn, heldBack, moveToEnd, presentAfter, startEncounter, KIT } from './resolve.js';
import { entered, snapshot } from '../zones.js';

// While a question waits (#1591, DEBT T278 (1)) the waiting action is run again, when it is answered, as the person who sent it: a hero given up or given to another now
// would leave that person without the hero, and every answer would be refused as "isn't yours to control". So a player may not give up a hero the question is about,
// whether it sent the action or is asked. The DM may not take one away whose action a player sent either: the DM's answer would have to run a player's action with the DM's
// role, which skips the translation of a player's ids and takes every DM branch of every handler, so it could do more than the player could. The DM may give up one that is only
// asked: the DM answers for it. The words name no creature: that a question waits is told to everyone already (engine.js), and who it is about may not be known to this player.
// Who comes along when the map is changed with no place kept (`loadMap`): the party, and the other of a riding pair with one of them, whatever its side (a rider arrives mounted, #2432).
const arrives = (s, e) => e.side === 'party' || mountOf(s, e)?.side === 'party' || riderOf(s, e)?.side === 'party';
const WAITING = 'Answer the waiting question first, or undo.';
function keepWhileWaiting(s, e, ctx) {
  if (!s.pending) return;
  const { sent, asked } = questionOn(s, e);
  if (ctx.role !== 'dm' && (sent || asked)) fail(WAITING);
  if (sent && s.pending.ctx?.role !== 'dm') fail(WAITING);
}

// A name the DM types for a creature (#2138): one line, trimmed, at most NAME_MOST characters. Control and direction characters are taken for spaces, so a name cannot break a line of the log.
const NAME_MOST = 40;
const cleanName = (n) => [...String(n).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, NAME_MOST).join('').trim();
// The name for a creature being added: as typed, or with the first number that is free if a creature has it already ("The Ferryman", "The Ferryman 2").
function freeName(s, name) {
  const taken = new Set(Object.values(s.entities).map((o) => String(o.name).toLowerCase()));
  let out = name;
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${name} ${n}`;
  return out;
}

// `remove`, on the creature of the place in play (or of the parked place `removeAway` lends it).
function takeOut(s, e, a, ctx, ev) {
  !inFight(s, e.id) || fail(`${e.name} is in the fight. End the fight first.`);
  // A familiar in its pocket dimension (companions.md, stage C5c) would go with its master's record, unseen and untold.
  const held = pocketOf(e);
  !held.length || fail(`${e.name} has ${held.map((x) => x.name).join(', ')} in a pocket dimension. Recall ${held.length > 1 ? 'them' : 'it'} or dismiss ${held.length > 1 ? 'them' : 'it'} forever first (dismiss with forever: true).`);
  LEAVING.add(e.id);
  // An effect ends whole only when its caster leaves. One that had parts on the creature loses those parts (as a death does not end the spell), and ends whole only
  // when it was aimed at nobody else and nothing else keeps it (a zone, ground, a portal, a glyph, an outline, a line): an area spell with parts on nobody
  // goes on, as it does when nobody was caught, so that no player can tell what the area held (#1346).
  try {
    for (const fx of [...effectsOf(s)]) {
      if (fx.source === e.id) { endEffect(s, ev, fx, `${e.name} left`); continue; }
      if (!fx.parts.some((p) => p.target === e.id)) continue;
      const aimed = fx.aimed?.includes(e.id) && fx.aimed.every((id) => id === e.id || !s.entities[id]);
      release(s, ev, fx, e.id);
      if (aimed && !fx.parts.length && !fx.zone && !fx.terrain && !fx.portal && !fx.glyph && !fx.outlined && !fx.line && !fx.lamps) endEffect(s, ev, fx, `${e.name} left`);
    }
  } finally { LEAVING.delete(e.id); }
  // Its companions stay, freed: on their side, the DM's.
  for (const x of Object.values(s.entities)) if (x.bond?.to === e.id) { delete x.bond; ev.push({ type: 'unbonded', id: x.id, from: e.id }); }
  // Weapons it dropped and left on the ground (docs/specs/hands.md, Decision 5): they go with its record, so the DM is told (a card for the DM alone: `partial`).
  if (e.loose?.length) ev.push({ type: 'manual', actor: e.id, name: 'Dropped weapons', partial: true, text: `${e.name} left the game with ${e.loose.length === 1 ? 'a weapon' : `${e.loose.length} weapons`} lying where ${e.loose.length === 1 ? 'it' : 'they'} fell or ${e.loose.length === 1 ? 'was' : 'were'} dropped. They are gone with ${e.name}'s record: the DM puts ${e.loose.length === 1 ? 'it' : 'them'} on the map (a pile) if ${e.loose.length === 1 ? 'it' : 'they'} should be found.` });
  // Whether the party knew of it, for view.js, which can no longer look it up (as `vanished`; review of #313).
  ev.push({ type: 'removed', id: e.id, name: e.name, ...(!unknown(s, e) ? { seen: true } : {}), ...(e.side === 'party' ? { party: true } : {}) });
  // The DM's line in the log, and card (`partial`, which no player is sent); `sentHome` is what the DM's screen toasts.
  if (ctx.host === true && typeof a.sentTo === 'string') ev.push({ type: 'manual', actor: null, name: 'Gone home', partial: true, sentHome: e.id, text: `${a.sentTo} took ${e.name} home. Undo starts again from here.` });
  for (const x of Object.values(s.entities)) if (x.follow === e.id) unfollow(s, x, ev);
  delete s.entities[e.id];
}

// A hero taken out of a parked place (travel.md, Decision 5): `takeOut` with that place lent to the state as the one in play, so that its effects, companions, followers and pocket are
// handled by the one code. The settle phase never reaches a parked place, so what it would do about this removal is done here: the grapples the hero held, a ride on it or of it, and
// the circle of a portal it had open. No player is told anything of that place but what names a party creature (`hush`).
function removeAway(s, node, a, ctx, ev) {
  const rec = s.parked[node], e = rec.entities[a.actor], from = ev.length, tides = s.tides;
  const party = new Set(Object.values(rec.entities).filter((x) => x.side === 'party').map((x) => x.id)).add(e.id);
  for (const x of Object.values(s.entities)) if (x.side === 'party') party.add(x.id);
  // A parked map is never changed in place (engine.js `freeze`): an effect that ends here may change tiles or walls, so it gets a copy.
  const touched = (rec.effects ?? []).some((fx) => fx.source === e.id || fx.parts.some((p) => p.target === e.id));
  const here = { entities: s.entities, effects: s.effects, map: s.map, encounter: s.encounter, place: s.place }, parked = s.parked;
  s.parked = { ...parked, '@here': here };                  // what an ending effect takes back (Goodberry's berries) is looked for in the place in play too
  Object.assign(s, { entities: rec.entities, effects: rec.effects ?? [], map: touched ? structuredClone(rec.map) : rec.map, encounter: null, place: node });
  if (tides !== undefined) s.tides = [];                     // a tide is the map in play's
  try {
    takeOut(s, e, a, ctx, ev);
    for (const x of Object.values(s.entities)) {
      endHold(s, x, e.id, 'gone', ev);
      if (x.rider === e.id) delete x.rider;
      if (x.riding?.on === e.id) { ev.push(offEvent(x, e.id, 'gone')); unride(s, x, null); }
    }
    sweep(s);
    rec.effects = s.effects;
    rec.map = s.map;
  } finally {
    Object.assign(s, here);
    s.parked = parked;
    if (tides !== undefined) s.tides = tides;
  }
  setPin(s, e.id, null);
  if (rec.sinceOf) delete rec.sinceOf[e.id];
  // A navigation or scene node that holds nobody and no scene is let go, as `placeIn` does (engine/travel.js).
  if (rec.map.holding && !Object.keys(rec.entities).length && !rec.scene) {
    for (const fx of [...rec.effects]) endEffect(rec, ev, fx, 'the party moved on');
    delete s.parked[node];
  }
  for (const x of ev.slice(from)) if (![x.id, x.actor, x.target, x.source, x.by, ...(x.targets ?? [])].some((id) => party.has(id))) x.hush = true;
}

// What a light of `content/lights.js` is called among a creature's gear ("Torch (PHB)", "10 Torches", "Lantern, Hooded"): the sheet carries the light when one of its gear names reads as that.
const LIGHT_GEAR = { candle: /^candles?$/, torch: /^torch(es)?$/, lamp: /^lamps?$/, 'hooded-lantern': /^(hooded lanterns?|lanterns?, hooded)$/ };
const HOODED = new Set(['hooded-lantern', 'hooded-lantern-lowered']);
const gearName = (g) => String(g).toLowerCase().replace(/\([^)]*\)/g, '').replace(/^\s*\d+\s*x?\s+/, '').replace(/\s+/g, ' ').trim();
// The packs of the SRD's Adventuring Gear that hold a light (Explorer's and Dungeoneer's: 10 Torches; Burglar's: 10 Candles and a Hooded Lantern; Priest's, Scholar's and Diplomat's: a Lamp). A pack is carried as one name.
const PACK_GEAR = [[/^(explorer|dungeoneer)['\u2019]?s pack$/, ['torch']], [/^burglar['\u2019]?s pack$/, ['candle', 'hooded-lantern']], [/^(priest|scholar|diplomat)['\u2019]?s pack$/, ['lamp']]];
export const carriesLight = (e, item) => {
  const key = HOODED.has(item) ? 'hooded-lantern' : item;
  return (e.gear ?? []).some((g) => { const n = gearName(g); return LIGHT_GEAR[key]?.test(n) || PACK_GEAR.some(([re, has]) => has.includes(key) && re.test(n)); });
};
// A light lit or put out by the creature's own player (`setLight` above). Everything is checked before anything changes; the cost is paid last.
function ownLight(s, e, a, ctx, ev) {
  (typeof ctx.userId === 'string' && controllerOf(s, e) === ctx.userId) || fail('Only the DM can hand out light.');
  control(s, e, ctx);
  a.light === undefined || fail('Only the DM sets a light by its radii. Name the light you carry.');
  const fight = !!s.encounter && inFight(s, e.id);
  up(e) || fail(`${e.name} is down.`);
  able(e);
  if (a.item === null) {
    e.light || fail(`${e.name} carries no light.`);
    e.light.item || fail(`${e.name}'s light is not one they carry. Ask the DM to put it out.`);
    // Putting out a Torch or a Candle has no price in the SRD. Burning Oil in a Lamp or a Lantern is put out as a Utilize action ("Fuel").
    const oil = e.light.item !== 'torch' && e.light.item !== 'candle';
    if (oil && fight) need(s, e, 'action', 'utilize');
    delete e.light;
    if (oil && fight) payAction(s, e, 'utilize');
    return ev.push({ type: 'light', id: e.id, bright: 0, dim: 0 });
  }
  const item = typeof a.item === 'string' && Object.hasOwn(LIGHTS, a.item) ? a.item : fail(typeof a.item === 'string' ? 'Unknown light.' : 'Name a light you carry.');
  carriesLight(e, item) || fail(`${e.name} carries no ${LIGHTS[item].name.replace(/ \(.*\)$/, '').toLowerCase()}.`);
  if (e.light) {
    // The hood of a lit Hooded Lantern: a Bonus Action to lower it or raise it. Any other light already carried is put out first.
    e.light.item !== item && HOODED.has(e.light.item) && HOODED.has(item) || fail(e.light.item === item ? `${e.name} already carries that light.` : `${e.name} already carries a light. Put it out first.`);
  }
  const l = LIGHTS[item];
  if (fight) { need(s, e, 'bonus'); s.encounter.budget.bonus--; }
  e.light = { bright: l.bright, dim: l.dim, item };
  ev.push({ type: 'light', id: e.id, bright: l.bright, dim: l.dim, item, name: l.name });
}
export const handlers = {

  // ----- table management -----
  claim(s, a, ctx, ev) {
    const e = ent(s, a.entity);
    if (ctx.role !== 'dm') {
      (e.kind === 'pc' && !e.owner) || fail(`${e.name} is already taken.`);
      a.user === ctx.userId || fail('You can only claim a character for yourself.');
      s.settings.moreHeroes === 'on' || !partyPlaces(s).some((p) => Object.values(p.entities).some((o) => o.owner === ctx.userId && !o.dead)) || fail('You already have a character.');       // the table rule `moreHeroes` (#2340); a dead hero bars nobody, one left in another place does (#2367)
    }
    // A companion has no player of its own: it goes with its master's (docs/specs/companions.md, Decision 1).
    !e.bond || fail(`${e.name} goes with ${s.entities[e.bond.to]?.name ?? 'its master'}'s player.`);
    if (ownerOf(s, e) && ownerOf(s, e) !== (a.user || null)) keepWhileWaiting(s, e, ctx);       // the DM giving an owned hero to another player, or to nobody, is a release (#1591)
    e.owner = a.user || null; e.ownerName = a.userName || null;
    ev.push({ type: 'claimed', id: e.id, userName: e.ownerName });
  },
  // Hand a character back so someone else can play it. Players can release their own; the DM, anyone's.
  release(s, a, ctx, ev) {
    const e = ent(s, a.entity);
    e.owner || fail(`Nobody is playing ${e.name}.`);
    ctx.role === 'dm' || e.owner === ctx.userId || fail(`${e.name} isn't yours to give up.`);
    // { gone: true }, the table server's, for the hero of a seat that left (DEBT T330, #1600): where the release would be refused because the action that waits is the
    // seat's own, the hero stays and the DM is handed a note instead (a `manual` event, so it reaches the to-do tray and the timeline; players are never sent one with `partial`).
    // Only the DM's release may say it; a player's is refused as before.
    if (a.gone === true && ctx.role === 'dm' && s.pending && questionOn(s, e).sent && s.pending.ctx?.role !== 'dm') {
      ev.push({ type: 'manual', actor: e.id, name: 'A seat that left', partial: true,
        text: `${e.ownerName ?? 'A player'} left the table, but ${e.name} is still theirs: ${e.name}'s own action waits for an answer. ${e.name} is released when it is answered or undone.` });
      return;
    }
    keepWhileWaiting(s, e, ctx);
    e.owner = null; e.ownerName = null;
    ev.push({ type: 'released', id: e.id });
  },

  // ----- stepping away (resolve.js, AWAY; docs/specs/table-ui.md, E20) -----
  // { type: 'stepAway', actor, how? }: set a creature aside in the turn order while its player is
  // away. Its player may (the "need a break" button), as the table rule `breaks` allows: at once
  // (`on`), as a request the DM then grants by sending this action (`ask`), or not at all (`off`).
  // The DM may set anyone aside, and choose `how` (one of AWAY); else the table rule `away` says.
  // Sent again by the DM it changes `how`. Nothing is done on a connection's state: only a person sends this.
  stepAway(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    const dm = ctx.role === 'dm', breaks = s.settings.breaks ?? 'on';
    if (!dm) {
      a.how === undefined || fail('Only the DM chooses what is done with the turns of someone set aside.');
      breaks !== 'off' || fail('At this table only the DM sets a character aside.');
    }
    !e.dead || fail(`${e.name} is dead.`);
    inFight(s, e.id) || fail(`${e.name} can be set aside only in a fight.`);
    const how = a.how ?? s.settings.away ?? AWAY[0];
    AWAY.includes(how) || fail(`That can be: ${AWAY.join(', ')}.`);
    if (!dm && breaks === 'ask') {
      !e.away || fail(e.away.asked ? `${e.name} has already asked to step away.` : `${e.name} is already set aside.`);
      e.away = { asked: true, by: 'player' };
      ev.push({ type: 'away', id: e.id, by: 'player', asked: true });
      return;
    }
    (!e.away || e.away.asked || (dm && a.how !== undefined && e.away.how !== how)) || fail(`${e.name} is already set aside.`);
    // A player's break stays theirs when the DM grants it or changes how, so they can come back by themselves.
    e.away = { how, by: e.away?.by === 'player' || !dm ? 'player' : 'dm' };
    ev.push({ type: 'away', id: e.id, how, by: e.away.by });
    // Set aside on its own turn: the rest of the turn goes as the rule says. A stand-in plays on.
    const enc = s.encounter;
    if (!enc || current(s) !== e.id || how === 'standIn') return;
    if ((how === 'end' || how === 'endKeep') && presentAfter(s, enc.turn)) {
      const i = enc.turn;
      moveToEnd(s, e.id, how === 'endKeep', { budget: enc.budget, flags: enc.flags }, ev);   // the turn goes on where it stopped, at the end
      enc.turn = i - 1;                                                  // the creature after it is next
      advanceTurn(s, ev);
      return;
    }
    if (how === 'hold' ? finishTurn(s, e, ev) : awayTurn(s, e, ev)) advanceTurn(s, ev, how === 'hold' ? null : e.id);   // a turn under way is not held: it ends; a held turn is not a turn taken (no legendary window)
  },
  // { type: 'stepBack', actor }: the creature is back (or its request to step away is taken back). By
  // the DM, or by its player when the player stepped it aside (a player does not undo the DM's).
  // A turn held this round is taken after the one going on.
  stepBack(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    e.away || fail(`${e.name} is not set aside.`);
    ctx.role === 'dm' || e.away.by === 'player' || fail(`The DM set ${e.name} aside; only the DM can bring them back.`);
    const was = e.away;
    delete e.away;
    ev.push({ type: 'back', id: e.id, ...(was.asked ? { asked: true } : {}) });
    if (!was.asked) heldBack(s, e, ev);
  },

  // ----- DM only -----
  startEncounter(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can call for initiative.');
    !s.encounter || fail('A fight is already under way.');
    spot(a.center, 'where the fight is centred');
    (a.radius === undefined || a.radius === null || (Number.isInteger(a.radius) && a.radius >= 1 && a.radius <= 100)) || fail('The fight\'s radius is a whole number of hexes, 1 to 100.');
    const { own, ...staged } = stagedFight(s, a);
    if (own && !s.map?.holding) showOwnRooms(s, a.center, a.radius || ARENA_RADIUS, own, ev);
    startEncounter(s, a.center, ev, a.radius || ARENA_RADIUS, null, { dm: true, ...staged });   // the DM's own call: foes left out for standing where the party has not been shown are named to the DM (#1719)
  },
  endEncounter(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can end the fight.');
    s.encounter || fail('There is no fight to end.');
    endEncounter(s, ev, 'ended');
  },
  // { type: 'spawn', monster, at, name?, hidden? }. `monster` may also name a summon block (content/srd52/summons.js),
  // baked for { slot, variant?, kind?, caster } as its spell would bake it, with `caster`'s numbers: an unbonded
  // creature (the DM may bond it), the same as a summoned one but for the bond (docs/specs/companions.md, C3).
  spawn(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can add creatures.');
    // Own entries only (#1378): `CONTENT.summons.constructor` is the `Object` function, not a summon block, and `MONSTERS['__proto__']` is no monster.
    const block = Object.hasOwn(CONTENT.summons, a.monster) ? CONTENT.summons[a.monster] : undefined;
    for (const k of ['slot', 'variant', 'kind', 'caster']) block || a[k] === undefined || fail(`"${k}" is for a summon block.`);
    let tpl = Object.hasOwn(MONSTERS, a.monster) ? MONSTERS[a.monster] : undefined, type;
    if (block) {
      (Number.isInteger(a.slot) && a.slot >= block.level && a.slot <= 9) || fail(`${block.id} is made by a spell of level ${block.level} to 9: give its \`slot\`.`);
      !block.variants || block.variants.includes(a.variant) || fail(`Choose one of: ${block.variants.join(', ')}.`);
      block.variants || a.variant === undefined || fail(`${block.id} has no variants.`);
      !block.types || block.types.includes(a.kind) || fail(`Choose its creature type (\`kind\`): ${block.types.join(', ')}.`);
      block.types || a.kind === undefined || fail(`${block.id} has no choice of creature type.`);
      const c = ent(s, a.caster);
      const spell = Object.values(SPELLS).find((sp) => sp.def.effects.some((st) => st.summon === block.id))?.id ?? null;
      const made = summonTemplate(block.id, { slot: a.slot, caster: summonCaster(s, c, spell), ...(a.variant !== undefined ? { variant: a.variant } : {}), ...(a.kind !== undefined ? { type: a.kind } : {}) });
      tpl = made.record; type = made.type;
    }
    tpl || fail('Unknown monster.');
    a.name === undefined || a.name === null || typeof a.name === 'string' || fail('A name is words.');
    const named = a.unique ? cleanName(a.name ?? '') : a.name;       // `unique`: the DM typed it (#2138): tidied, and numbered if taken. Without it a name is taken as given (modules, tools)
    const at = placeCreature(s, { size: tpl.size, name: tpl.name }, a.at);
    const n = Object.values(s.entities).filter((o) => o.tpl === a.monster && (!block || o.name?.startsWith(`${tpl.name} `))).length + 1;      // a block's variants are counted apart
    const e = putCreature(s, a.monster, tpl, at, { name: named ? (a.unique ? freeName(s, named) : named) : `${tpl.name} ${n}`, type, hidden: !!a.hidden }, ev);
    // On a navigation map it stands at the party's pin, where all of the party there stand at one (#2409); split, or at none, it has none.
    if (s.map.holding && !s.journey && nodeOf(s, s.place)?.kind === 'nav') {
      const pins = new Set(Object.values(s.entities).filter((o) => o.side === 'party' && o.id !== e.id).map((o) => pinOf(s, o.id)));
      if (pins.size === 1) setPin(s, e.id, [...pins][0]);
    }
    if (s.encounter?.arena[col(at)]) joinEncounter(s, e, ev);
  },
  // The DM gives a creature on the map another name. { type: 'rename', actor, name }. A player's character is not renamed here (its sheet has its name).
  // `renamed` is the DM's alone (view-events.js): players are sent the creature under its new name and are told nothing of a change, so neither the old name nor the kind it gave away is said.
  rename(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can rename a creature.');
    const e = ent(s, a.actor);
    e.kind !== 'pc' || fail(`${e.name} is a player's character: its name is on its sheet.`);
    typeof a.name === 'string' || fail('Type a name.');
    const name = cleanName(a.name) || fail('Type a name.'), was = e.name;
    name !== was || fail(`It is called ${was} already.`);
    e.name = name;
    for (const c of s.todo?.cards ?? []) if (c.kind === 'run' && c.actor === e.id) c.name = name;      // the DM's "You run ..." card
    ev.push({ type: 'renamed', id: e.id, was, name });
  },
  // { type: 'place', actor, to }: on the map in play. { type: 'place', who | actor, node, pin?, entry? }: anywhere in
  // the atlas (docs/specs/travel.md, Decision 4; engine/travel.js).
  place(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can place creatures.');
    if (a.node !== undefined) return placeIn(s, a, ctx, ev);
    const e = ent(s, a.actor);
    spot(a.to, 'where to place it');
    // On the nearest floor, or exactly where asked if a height is given and there is room there (in the air, say).
    const to = (a.to.z !== undefined && airspace(s.map, a.to) ? { q: a.to.q, r: a.to.r, z: a.to.z } : landing(s.map, a.to, e.pos.z)) || fail("There's nothing there to stand on.");
    !living(s).some((o) => o.id !== e.id && overlapAt(o, o.pos, e, to, gridOf(s.map))) || fail(takenWords(s, e, to, gridOf(s.map)));
    e.pos = to;
    ev.push({ type: 'placed', id: e.id, to });
    lookAround(s, ev, [e]);
    if (s.encounter?.arena[col(to)] && !inFight(s, e.id) && !e.dead) joinEncounter(s, e, ev);
  },
  // The party members outside a running fight walk in and roll Initiative. { type: 'joinFight', who?: [ids] } (all of them without `who`).
  // The DM, or in solo the player; a hero the fight has not reached by the rules (no way there within 60 ft of the party) stays out and is told so.
  joinFight(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can bring the others into the fight.');
    s.encounter || fail('There is no fight to join.');
    a.who === undefined || (Array.isArray(a.who) && a.who.every((id) => typeof id === 'string' && Object.hasOwn(s.entities, id) && s.entities[id].side === 'party')) || fail('Name party members to bring in.');
    // `foes` (#2024): foes of the arena kept out of the order (checkEnd's `standingOut`): what the desk's Show it does, in one action. Each one the DM hid is shown, its room is shown (the creatures waiting there come in with it), and
    // any still outside rolls Initiative. Named by id; one that is not such a foe is refused before anything changes.
    if (a.foes !== undefined) {
      Array.isArray(a.foes) && a.foes.length && a.foes.length <= 60 && a.foes.every((id) => typeof id === 'string') || fail('Name the foes to bring in.');
      const list = [...new Set(a.foes)].map((id) => ent(s, id));
      const out = new Set(standingOut(s, false, true).map((e) => e.id));        // with those a staged fight left out as another room's (#2078): the DM may add them
      for (const e of list) out.has(e.id) || fail(`${e.name} is not a foe left out of this fight.`);
      for (const e of list) reveal(s, e, ev);
      for (const e of list) {
        if (inFight(s, e.id)) continue;
        const sf = under(s.map, e.pos), r = sf && regionAt(s.map, sf.level.id, e.pos);
        if (r && !r.revealed) revealRegion(s, r, ev);
      }
      for (const e of list) if (!inFight(s, e.id)) joinEncounter(s, e, ev);
      if (a.who === undefined) return;
    }
    const { joined, refused } = bringIn(s, a.who, ev);
    joined.length || refused.length || fail('Everyone in the party is in the fight already.');
  },
  // Show a region to the players, or take it back. { type: 'revealRegion', region, revealed: true|false }
  revealRegion(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can reveal a place.');
    const r = s.map.regions.find((x) => x.id === a.region) || fail('No such region.');
    if (a.revealed === false) {
      r.revealed || fail(`${r.name} isn't revealed.`);
      !living(s).some((e) => e.side === 'party' && regionAt(s.map, under(s.map, e.pos)?.level.id, e.pos) === r) || fail(`Someone from the party is in ${r.name}.`);
      !s.encounter || fail("A place can't be hidden in the middle of a fight.");
      r.revealed = false;
      ev.push({ type: 'regionHidden', region: r.id });
    } else {
      !r.revealed || fail(`${r.name} is already revealed.`);
      revealRegion(s, r, ev);
    }
  },
  // Put an object into one of its states. { type: 'setObject', object, state }
  // Or move a vehicle and everyone on its deck (travel.md, Decision 8): no action cost, no collision damage. { type: 'setObject', object, to: { q, r } }
  setObject(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can set objects.');
    const o = objectOf(s, a.object);
    if (a.to !== undefined) {
      objectDef(o).carries || fail(`The ${objectName(o).toLowerCase()} carries nobody.`);
      a.state === undefined || fail('Set a state or move it, not both at once.');
      spot(a.to, 'where to move it');
      const zonesBefore = snapshot(s);
      const why = driveObject(s, o, a.to, ev);
      why === null || fail(why);
      // Carried into a lasting area, or an area carried onto others (Spirit Guardians on a passenger), goes off as after a dismount.
      if (entered(s, ev, KIT, zonesBefore).length) checkEnd(s, ev);
      return;
    }
    Object.hasOwn(objectDef(o).states, a.state) || fail(`The ${objectName(o).toLowerCase()} has no such state.`);
    o.state !== a.state || fail(`The ${objectName(o).toLowerCase()} is already ${objectDef(o).states[a.state].name}.`);
    setObject(s, o, a.state, ev);
    // Silencing a glyph (the DM's one tool for it) ends the spell that holds it.
    if (a.state === 'spent' && isGlyph(o)) { const fx = glyphFx(s, o); if (fx) endEffect(s, ev, fx, 'the DM spent the glyph'); }
  },
  // Change the map in play: tiles, levels, walls, objects. { type: 'mapEdit', ops: [{ op, ... }] }
  // The changes are made to a copy and the copy is checked whole, so a bad edit changes nothing.
  mapEdit(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change the map.');
    !s.map?.holding || fail('This is not a battle map: there is nothing to edit here.');
    (Array.isArray(a.ops) && a.ops.length > 0 && a.ops.length <= 2000) || fail('Nothing to change.');
    editMap(s, a.ops, ev);                              // the DM's map edit and Stone Shape's cut are one path (engine/world.js)
    glyphsBroken(s, ev);                                // a glyph whose surface or container moved more than 10 feet from the cast point is broken
  },
  // Change the water of some cells, now or as a tide that moves each round of a fight (tides.js; docs/specs/fly-swim-control.md, E3).
  // { type: 'water', level, cells | region, surface | by, bed?, rise?: { by, to } } or { type: 'water', tide, stop: true }
  water(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change the water.');
    const problem = waterChange(s, a, ev);
    problem === null || fail(problem);
  },
  // Take a creature out of the game. { type: 'remove', actor }. `sentTo`: the player a hero has gone home with (the send-off), from the table server alone (`ctx.host`).
  // A hero kept in a place that is not in play is found there and taken out there (#2353; `removeAway`).
  remove(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can remove a creature.');
    const node = Object.hasOwn(s.entities, a.actor) ? undefined : Object.keys(s.parked ?? {}).find((k) => Object.hasOwn(s.parked[k].entities, a.actor) && s.parked[k].entities[a.actor].kind === 'pc');
    if (node === undefined) takeOut(s, ent(s, a.actor), a, ctx, ev); else removeAway(s, node, a, ctx, ev);
    pruneKnowing(s);
  },
  // Hand a creature a light to carry, or take it away. { type: 'setLight', actor, item } with an item
  // from content/lights.js (a torch, a lamp), or { light: { bright, dim } } in feet; `item: null` puts it out.
  // The one who plays a creature may light and put out a light its sheet carries (#2010): `item` only, never radii, and only what its gear holds; priced by the SRD ("Tinderbox": lighting a Candle, Lamp, Lantern
  // or Torch takes a Bonus Action; "Hooded Lantern": a Bonus Action to lower the hood or raise it; "Fuel": a Utilize action to put out burning Oil). The DM keeps every power below, free of cost.
  setLight(s, a, ctx, ev) {
    const e = ent(s, a.actor);
    if (ctx.role !== 'dm') return ownLight(s, e, a, ctx, ev);
    if (a.item === null || a.light === null) {
      e.light || fail(`${e.name} carries no light.`);
      delete e.light;
      return ev.push({ type: 'light', id: e.id, bright: 0, dim: 0 });
    }
    const item = a.item === undefined ? null : (typeof a.item === 'string' && Object.hasOwn(LIGHTS, a.item) && a.item) || fail('Unknown light.');
    const l = item ? LIGHTS[item] : a.light ?? fail('Name a light or give its radii.');
    const feet = (n) => Number.isInteger(n) && n >= 0 && n <= 600 && n % FT === 0;
    (l && typeof l === 'object' && feet(l.bright) && feet(l.dim) && l.bright + l.dim > 0) || fail('A light is Bright and Dim radii in feet, multiples of 5.');
    e.light = { bright: l.bright, dim: l.dim, ...(item ? { item } : {}) };
    ev.push({ type: 'light', id: e.id, bright: l.bright, dim: l.dim, ...(item ? { item, name: LIGHTS[item].name } : {}) });
  },
  // Play on a different map, of either grid. The party is set down at its start; the creatures of
  // the old place stay behind with it, and so do areas laid on its cells (E8, below). A map of an
  // older format is brought up to date first, as every map that enters the game is.
  // { type: 'loadMap', map, entry? }: with `entry`, the party arrives at that entry's starts
  // (docs/specs/travel.md, Decision 3); without it, at the starts that belong to no entry.
  // { type: 'loadMap', node, entry?, who?, stale?, map? }: to a place of the world, keeping the one left (travel.md,
  // Decision 5; engine/travel.js). Without `node`, the old map is thrown away as it always was, world or not.
  loadMap(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change the map.');
    !s.encounter || fail("The map can't change in the middle of a fight.");
    if (a.node !== undefined) return loadNode(s, a, ctx, ev);
    !s.journey || fail(JOURNEY_ON);
    delete s.tides;                                     // a tide belongs to the map it was set on (tides.js)
    let map;
    try { map = migrateMap(structuredClone(a.map)); } catch { fail("That map can't be used. It is not a map document."); }
    const problems = lintMap(map);
    problems.length === 0 || fail(`That map can't be used. ${problems[0]}`);
    typeof a.entry === 'string' || a.entry === undefined || fail('Name an entry by its id.');
    // Arrivals come in marching order and at the entry's starts, or the starts of no entry (places.js, arrivalSpots).
    const all = Object.values(s.entities), party = marchOrder(all.filter((e) => arrives(s, e)), all);
    const spots = spotsFor(map, party, a.entry ?? null, []);      // a rider takes no cell of its own: it arrives mounted (#2432)
    const leaving = new Set(all.filter((e) => !arrives(s, e)).map((e) => e.id));
    for (const id of leaving) LEAVING.add(id);      // they are about to be deleted: no `afterEnd` runs on them
    try {
      for (const fx of [...effectsOf(s)]) if (leaving.has(fx.source) || fx.parts.some((p) => leaving.has(p.target))) endEffect(s, ev, fx, 'the party moved on');
    // E8 (docs/specs/square-grid.md, Decision 4): a lasting area laid on the old map's cells, a zone
    // (Moonbeam, Web) or changed ground (Grease, Fog Cloud), is left behind with them. A zone that
    // moves with a creature of the party (Spirit Guardians) goes with it.
    for (const fx of [...effectsOf(s)]) if (fx.terrain || fx.lamps || (fx.zone && !fx.zone.follows)) endEffect(s, ev, fx, 'the party moved on');
    } finally { for (const id of leaving) LEAVING.delete(id); }
    for (const id of leaving) delete s.entities[id];
    pruneKnowing(s);
    s.map = map;
    party.forEach((e, i) => { e.pos = spots[i]; setPin(s, e.id, null); });
    if (s.place) s.place = null;                       // the map in play is no longer a place of the world
    ev.push({ type: 'map', map: map.id, name: map.name });
    lookAround(s, ev);
  },
  // Hide a creature from the players, or show it to them. { type: 'reveal', actor, hidden: true|false }
  reveal(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can hide or reveal creatures.');
    const e = ent(s, a.actor);
    // What a companion that vanished unseen left (resolve.js, vanishUnseen) is not a creature to show: it is gone.
    !e.vanished || a.hidden || fail(`${e.name} has vanished; there is nothing of it to reveal. Remove it when nothing of it is needed.`);
    if (a.hidden) {
      e.side !== 'party' || fail("A party member can't be hidden from the party.");
      !e.hidden || fail(`${e.name} is already hidden.`);
      !inFight(s, e.id) || fail(`${e.name} is in the fight and can't be hidden.`);
      e.hidden = true;
      e.dmHid = true;                                                    // the DM's own from now on, whoever staged it: showing its room does not bring it in (world.js `revealRegion`, #2093); `reveal` takes the mark off
      ev.push({ type: 'concealed', id: e.id });
    } else {
      (e.hidden || e.hiding) || fail(`${e.name} isn't hidden.`);
      unhide(s, e, ev, 'noise');                                         // one that took the Hide action made itself heard
      reveal(s, e, ev);
      leaveApart(s, e);                                                  // one a staged fight left out as another room's is a foe left out now, which the desk offers (#2078)
    }
  },
  // Put a condition on a creature or take it off. { type: 'condition', actor, condition, on: true|false, level? }
  condition(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can set conditions.');
    const e = ent(s, a.actor), def = conditionDef(a.condition);
    (def && Object.hasOwn(CONTENT.conditions, a.condition)) || fail('Unknown condition.');
    if (a.on === false) {
      e.cond[a.condition] || fail(`${e.name} isn't ${def.name}.`);
      delete e.cond[a.condition];
      ev.push({ type: 'condEnd', id: e.id, cond: a.condition });
      letGo(s, ev, e, a.condition, `the DM removed ${def.name} from ${e.name}`, false);      // every effect's part for it is let go: a stale one cannot hold a later one
      return;
    }
    up(e) || fail(`${e.name} is down.`);
    !immuneTo(s, e, a.condition) || fail(`${e.name} is immune to ${def.name}.`);
    const level = def.levels ? Math.max(1, Math.min(def.levels, a.level | 0 || 1)) : undefined;
    if (e.cond[a.condition]) {
      (def.levels && e.cond[a.condition].level !== level) || fail(`${e.name} is already ${def.name}.`);
      e.cond[a.condition].level = level;
      ev.push({ type: 'cond', id: e.id, cond: a.condition, level });
      return;
    }
    condition(s, e, a.condition, ev, null, null, level);
  },
  setHp(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can set Hit Points.');
    const e = ent(s, a.actor), hp = Math.max(0, Math.min(e.maxHp, a.hp | 0));
    // The dead are walked over (they fill no space), so a body may lie where a creature now stands: a rider that died on
    // its mount lies under the mount (DEBT W18). Brought back there, the two would fill one space with no ride. Refused,
    // changing nothing: the DM moves one of them first. (The engine does not pick a place for the body to get up in.)
    if (e.dead && hp > 0) roomToRise(s, e);
    if (hp > e.hp) raise(s, e, hp, ev); else if (hp < e.hp) damage(s, e, e.hp - hp, 'untyped', ev, { raw: true });
    checkEnd(s, ev);
  },
  // The DM's damage and healing, by the rules: Resistance and the like, Temporary Hit Points first, Concentration, death saves.
  // One tap on several creatures is one action, and so one Undo (#2371): `who: [ids]` in place of `actor`, all checked before any is touched.
  // { type: 'harm', actor | who, amount, dtype? } and { type: 'mend', actor | who, amount, revive? }.
  harm(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can do damage this way.');
    const ts = hpTargets(s, a), n = a.amount;
    (Number.isInteger(n) && n > 0 && n <= 9999) || fail('Damage must be a whole number above 0.');
    for (const t of ts) !t.dead || fail(`${t.name} is dead.`);
    eachNamed(s, a, ts, (t) => damage(s, t, n, a.dtype ?? 'untyped', ev));
    checkEnd(s, ev);
  },
  // A called saving throw (docs/specs/prompts.md, "Call for a roll"):
  // { type: 'save', who: id | [id, ...], ability, dc, secret?: true, adv?: 'advantage' | 'disadvantage',
  //   damage?: { dice, type, half?: true }, condition?: id }.
  // Each creature rolls its own save with everything that bears on it (proficiency, Aura of Protection, conditions, items, Bless,
  // an automatic failure the rules give), and `adv` is one more source of Advantage or Disadvantage for all of them. The damage is rolled once
  // for all; a creature that fails takes it all, one that succeeds takes half (rounded down) if `half`. It goes through the damage path,
  // so Resistance, Temporary Hit Points and Concentration apply. A failure also puts `condition` on it, unless it is immune; it lasts until
  // the DM takes it off. `secret` keeps the DC and the outcome from the players (view.js): they see only the roll of their own creature.
  save(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM calls for a saving throw.');
    const ids = Array.isArray(a.who) ? a.who : [a.who];
    (ids.length > 0 && ids.length <= 40 && new Set(ids).size === ids.length) || fail('Name from 1 to 40 different creatures to save.');
    const ts = ids.map((id) => ent(s, id));
    for (const t of ts) { !t.dead || fail(`${t.name} is dead.`); (t.abil && t.saveProf) || fail(`${t.name} makes no saving throws.`); }
    const abil = (ABILITIES.includes(a.ability) && a.ability) || fail('Name an ability to save with.');
    (Number.isInteger(a.dc) && a.dc > 0 && a.dc <= 40) || fail('A DC is a whole number from 1 to 40.');
    (a.secret === undefined || typeof a.secret === 'boolean') || fail('`secret` is true or false.');
    const mode = grantOf(a, ctx);
    const dmg = a.damage;
    if (dmg !== undefined) {
      (dmg && typeof dmg === 'object' && !Array.isArray(dmg)) || fail('`damage` is { dice, type, half? }.');
      (typeof dmg.dice === 'string' && /^[1-9]\d?d(?:4|6|8|10|12|20|100)(?:[+-]\d{1,3})?$/.test(dmg.dice)) || fail('Damage dice are like 2d6 or 8d6+4.');
      DAMAGE_TYPES.includes(dmg.type) || fail(`Damage is one of ${DAMAGE_TYPES.join(', ')}.`);
      (dmg.half === undefined || typeof dmg.half === 'boolean') || fail('`half` is true or false.');
    }
    if (a.condition !== undefined) {
      const def = typeof a.condition === 'string' ? conditionDef(a.condition) : null;
      (def && Object.hasOwn(CONTENT.conditions, a.condition)) || fail('Unknown condition.');
    }
    (a.magic === undefined || typeof a.magic === 'boolean') || fail('`magic` is true or false: whether the effect is a spell or other magic (Magic Resistance).');
    const r = dmg ? roll(s, dmg.dice) : null;
    for (const t of ts) {
      const mark = ev.length;
      const { used, ...sv } = savingThrow(s, t, abil, a.dc, null, null, mode === 'disadvantage' ? GRANTS.disadvantage : null, mode === 'advantage' ? GRANTS.advantage : null, ev, null, a.magic === true || a.magic === false ? a.magic : undefined);
      const saved = { type: 'save', id: t.id, abil, dc: a.dc, called: true, ...(a.secret ? { secret: true } : {}), ...sv };
      ev.push(saved);
      useUp(s, ev, used ?? []);
      // Legendary Resistance (rolls.js): with the table setting on it is the creature's own instruction that decides, and what it cannot read (a call with neither damage nor a condition) is the DM's, told in a note;
      // with the setting off the note below stands as it always did.
      resistFailure(s, t, sv, { onFail: [...(dmg ? [{ damage: dmg.dice, type: dmg.type }] : []), ...(a.condition !== undefined ? [{ condition: a.condition }] : [])], half: !!dmg?.half, unread: !dmg && a.condition === undefined }, ev, saved);
      // A secret save keeps its outcome from the owner too: what was spent to turn it (a Bardic Inspiration die, Indomitable) is not told to players (view.js, `hush`).
      if (a.secret) for (let i = mark; i < ev.length; i++) if (ev[i].type !== 'save') ev[i].hush = true;
      // Evasion (as effects.js has it): a Dexterity save for half damage does none on a success and half on a failure.
      const evade = abil === 'dex' && dmg?.half && evades(t);
      if (evade) ev.push({ type: 'note', id: t.id, text: sv.success ? 'Evasion: no damage' : 'Evasion: half damage', ...(a.secret ? { hush: true } : {}) });      // a secret save's outcome is not told
      // Legendary Resistance is the DM's to spend: asked of the DM alone, never decided by the engine. A creature's block says it has it (`e.legendary.resistance`; with the setting on `resistFailure` speaks instead); a trait still as text (a homebrew pack's, no block) gets the note too.
      if (!sv.success && (t.legendary?.resistance ? s.settings?.legendaryResistance === false : CONTENT.monsters[t.tpl]?.traits?.some((x) => x.id === 'legendary-resistance'))) ev.push({ type: 'manual', actor: t.id, name: 'Legendary Resistance', partial: true, text: `${t.name} failed the saving throw and has Legendary Resistance. The DM decides whether it spends a use to succeed instead; the engine has applied the failure.` });
      if (dmg && (!sv.success || dmg.half) && !t.dead && !(evade && sv.success)) {
        const n = sv.success || evade ? Math.floor(r.total / 2) : r.total;
        if (n > 0) damage(s, t, [{ amount: n, type: dmg.type, dice: r.dice, bonus: r.bonus }], null, ev);
      }
      if (!sv.success && a.condition !== undefined && !t.dead) {
        if (immuneTo(s, t, a.condition)) ev.push({ type: 'note', id: t.id, text: `${t.name} is immune to ${conditionDef(a.condition).name}` });
        else if (!t.cond[a.condition]) condition(s, t, a.condition, ev);
        else ev.push({ type: 'note', id: t.id, text: `${t.name} is already ${conditionDef(a.condition).name}` });
      }
    }
    checkEnd(s, ev);
  },
  // The DM's Armor Class for a creature: the number it has now, as the sheet or stat block gives it (lasting effects and the like still
  // add to it). For what the engine hands over, as a base AC the engine could not work out. { type: 'setAc', actor, ac }.
  // A built character's `acBase` (what Mage Armor is measured against, rolls.js) moves by the same amount, so a better base still
  // gives its own number afterwards. In a form (Wild Shape) it is the form's number that is set: the character's own is kept with the
  // form and comes back when it ends, and `acBase` is not touched, since a form does not use it. A character made again from its
  // sheet (refresh, level up) has the sheet's number back. Told to the party's own only: a foe's exact number is the DM's.
  setAc(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can set Armor Class.');
    const e = ent(s, a.actor);
    (Number.isInteger(a.ac) && a.ac >= 0 && a.ac <= 40) || fail('Armor Class must be a whole number from 0 to 40.');
    a.ac !== e.ac || fail(`${e.name}'s Armor Class is already ${a.ac}.`);
    if (Number.isInteger(e.acBase) && !e.form) e.acBase += a.ac - e.ac;
    e.ac = a.ac;
    if (e.side === 'party') ev.push({ type: 'note', id: e.id, text: `${e.name}'s Armor Class is now ${a.ac}.` });
  },
  // Heroic Inspiration (SRD 5.2.1, "Heroic Inspiration"): the DM gives it or takes it off. { type: 'inspire', actor, on: true|false }. A creature has it or not,
  // never two (`e.inspired`, true while it has it; absent means no). Spending it is the DM's until part 2 (docs/DEBT.md): the table rerolls by hand and the DM takes it off.
  // Told to the party's own only (view.js).
  inspire(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can give or take Heroic Inspiration.');
    const e = ent(s, a.actor);
    typeof a.on === 'boolean' || fail('Say whether to give it or take it away ({ on: true } or { on: false }).');
    !e.dead || fail(`${e.name} is dead.`);
    if (a.on) { !e.inspired || fail(`${e.name} already has Heroic Inspiration: a creature has one at most.`); e.inspired = true; }
    else { e.inspired || fail(`${e.name} has no Heroic Inspiration.`); delete e.inspired; }
    ev.push({ type: 'inspired', id: e.id, on: a.on });
  },
  // Finish a card of the to-do tray (todo.js): { type: 'todoDone', n } or { type: 'todoDone', all: true }. Nothing is told to anyone.
  todoDone(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can settle the to-do list.');
    (a.all === true || Number.isInteger(a.n)) || fail('Name the card, or all of them.');
    settle(s, a.all === true ? 'all' : a.n) || fail('That card is already done.');
  },
  // Healing does not bring back the dead. `revive: true` (#2371) is the DM's ruling that the dead among them come back, with the amount as their Hit Points,
  // as `setHp` does: so a tap that heals the living and raises the dead is one action too.
  mend(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can heal this way.');
    const ts = hpTargets(s, a), n = a.amount;
    (Number.isInteger(n) && n > 0 && n <= 9999) || fail('Healing must be a whole number above 0.');
    (a.revive === undefined || typeof a.revive === 'boolean') || fail('`revive` is true or false.');
    const rising = [];
    for (const t of ts) if (t.dead) { a.revive === true || fail(`${t.name} is dead; healing does not bring back the dead.`); roomToRise(s, t, rising); rising.push(t); }
    const raised = new Set(rising.map((t) => t.id));
    eachNamed(s, a, ts, (t) => { if (raised.has(t.id)) raise(s, t, Math.min(t.maxHp, n), ev); else heal(s, t, n, ev, null, null, true); });
    if (raised.size) checkEnd(s, ev);
  },
  // Handouts and notes to one player: handout, showHandout, hideHandout, removeHandout, note (handouts.js).
  ...handoutActions(fail),
  // Scenes: scene, endScene, sceneNpc, say, askCheck, sceneChronicle (scenes.js).
  ...sceneActions(fail),
  // Point out a cell to everyone at the table. { type: 'ping', at: { q, r } }. It changes no state of its own and is not an undo step or a timeline
  // entry (engine.js `record`): the event is told once to everyone (view.js). A cell the sender is not sent (a region not revealed, a tile not yet made out under the light rule) is refused as a cell off the map.
  ping(s, a, ctx, ev) {
    const dm = ctx.role === 'dm';
    dm || (typeof ctx.userId === 'string' && ctx.userId) || fail('Join the table first.');
    const at = a.at, bad = () => fail('Pick a spot on the map.');
    if (!at || typeof at !== 'object' || !Number.isInteger(at.q) || !Number.isInteger(at.r) || !Array.isArray(s.map?.levels)) bad();
    // A player may name only a cell the view would send them (`tileSent`, the call view.js makes, under whatever sight rule is in force), and the height
    // comes only from such a surface: a hidden floor above or below is neither accepted nor measured. The DM's is any cell of the map.
    const want = Number.isInteger(at.z) ? at.z : 0;
    const here = surfaces(s.map, at).filter((sf) => dm || tileSent(s, sf.level.id, at));
    here.length || bad();
    const land = here.reduce((b, sf) => (Math.abs(sf.z - want) < Math.abs(b.z - want) ? sf : b));
    const name = String(a.userName ?? '').trim().slice(0, 40) || (dm ? 'DM' : 'A player');
    ev.push({ type: 'ping', from: dm ? 'dm' : ctx.userId, name, at: { q: at.q, r: at.r, z: land.z } });
  },
  setting(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can change table settings.');
    // The adventure's level range (docs/specs/portable-characters.md, Decision 5): a level, or { min, max }, kept as { min, max }.
    if (a.key === 'level') { s.settings.level = levelRange(a.value) || fail('The level range is a level from 1 to 20, or { min, max } with min no more than max.'); return; }
    Object.hasOwn(SETTINGS, a.key) || fail('Unknown setting.');
    SETTINGS[a.key].includes(a.value) || fail(`That setting can be: ${SETTINGS[a.key].join(', ')}.`);
    const was = a.key === 'hpMethod' ? (s.settings.hpMethod ?? 'fixed') : null;
    s.settings[a.key] = a.value;
    // Hit Points are counted when a character is built or rebuilt, so a switch changes nobody on the spot: the DM is told (and only the DM).
    if (was !== null && was !== a.value) ev.push({ type: 'manual', actor: null, name: 'Hit Points', partial: true, text: `Hit Points are now ${a.value === 'rolled' ? 'rolled' : 'fixed'}. Existing characters change the next time they are rebuilt (level up, edit, refresh); rolls already made are kept and count again if you switch back.` });
  },
  // Outside dice (docs/specs/outside-dice.md, Decision 1): { type: 'diceFrom', actor, kinds: [...] | null }, from the creature's controller or the DM: the kinds of roll its
  // controller rolls with their own dice (DICE_KINDS, a closed list). An empty list or null goes back to the game's dice. Refused while the table's rule is `off`, and for a
  // creature of the DM's unless the rule is `everyone`. Turning the rule off later does not clear the choice: it sleeps, and comes back with the rule. The choice is public
  // (`dice` is sent with the creature): the table knows whose numbers are claims. It is not sent while a question waits (reactions.js `WHILE_WAITING`).
  diceFrom(s, a, ctx, ev) {
    const e = ent(s, a.actor); control(s, e, ctx);
    !e.object || fail(`${e.name} rolls no dice.`);
    const rule = outsideRule(s);
    rule !== 'off' || fail('This table uses the game\'s dice.');
    ownerOf(s, e) || rule === 'everyone' || fail('This table lets players roll their own dice, not the DM\'s creatures.');
    const kinds = a.kinds === null || a.kinds === undefined ? [] : a.kinds;
    (Array.isArray(kinds) && kinds.length <= DICE_KINDS.length && kinds.every((k) => typeof k === 'string' && DICE_KINDS.includes(k)) && new Set(kinds).size === kinds.length) || fail(`Name the kinds of roll, each once: ${DICE_KINDS.join(', ')}.`);
    if (kinds.length) e.dice = { kinds: DICE_KINDS.filter((k) => kinds.includes(k)) }; else delete e.dice;
    ev.push({ type: 'diceFrom', id: e.id, kinds: e.dice ? [...e.dice.kinds] : [] });
  },
  // Which homebrew packs the game needs: `{ packs: [{ id, version, hash }] }`, replacing the list (docs/specs/homebrew.md,
  // Decision 3, row H5). Ids, versions and hashes only: the server holds the pack data, checks it, and then sends this.
  setPacks(s, a, ctx) {
    ctx.role === 'dm' || fail('Only the DM can change the table\'s packs.');
    const problem = packsProblem(a.packs);
    if (problem) fail(problem);
    s.packs = copyPacks(a.packs);
  },
};

// The creatures `harm` and `mend` are for: `actor`, or `who`, a list (#2371).
const MOST_AT_ONCE = 200;
function hpTargets(s, a) {
  if (a.who === undefined || a.who === null) return [ent(s, a.actor)];
  ((a.actor === undefined || a.actor === null) && Array.isArray(a.who) && a.who.length > 0 && a.who.length <= MOST_AT_ONCE && new Set(a.who).size === a.who.length)
    || fail(`Name from 1 to ${MOST_AT_ONCE} different creatures in \`who\`, without \`actor\`.`);
  return a.who.map((id) => ent(s, id));
}
// `f` for each of them in the order named. One that left the map with an earlier one's hit (a summon whose caster lost Concentration) is passed over.
// A question asked on the way (dice, a reaction) puts the game back and waits; the answer runs the whole action again. With a list, the question says which creature was being dealt
// with (`ask.of`, never sent to a player): what others are told of a waiting question goes by that creature, as with a single `actor` (view-events.js, `perceived`).
function eachNamed(s, a, ts, f) {
  for (const { id } of ts) {
    if (!Object.hasOwn(s.entities, id)) continue;
    try { f(s.entities[id]); } catch (err) { if (err instanceof Pause && a.who) err.ask.of = id; throw err; }
  }
}
// A dead creature fills no space, so another may stand where its body lies; it is not brought back there (DEBT W18). `rising`: those the same action brings back before it.
function roomToRise(s, e, rising = []) {
  const G = gridOf(s.map), over = [...living(s), ...rising].find((o) => o.id !== e.id && overlapAt(o, o.pos, e, e.pos, G));
  !over || fail(`${over.name} stands where ${e.name}'s body lies: move one of them before bringing ${e.name} back.`);
}
// Hit Points set higher by the DM: a dead creature is alive again.
function raise(s, e, hp, ev) {
  if (hp <= e.hp) return;
  e.dead = false; delete e.remains; delete e.diedAt;
  heal(s, e, hp - e.hp, ev, null, null, true);
}

// The table rules the content declares (content/srd52/table-rules.js; R12): each is a setting like the others, its default first (absent means the first value).
const DECLARED = Object.values(CONTENT.tableRules);
// Table rules the DM can switch, and what each may be set to.
export const SETTINGS = { sight: SIGHT_RULES,
  ...Object.fromEntries(DECLARED.map((r) => [r.id, [r.default, ...r.choices.map((c) => c.id).filter((id) => id !== r.default)]])),
  // Outdoors (docs/specs/travel.md, Decision 14; daylight.js): how light the night is on a level or room with `daylight`. Absent means the first. Words in SETTING_TEXT.
  night: NIGHTS,
  // Square maps only (docs/specs/square-grid.md): how a diagonal step is counted, how reach and
  // range are measured, and which squares a Sphere, Cylinder or Emanation covers. Absent means the
  // first value. What each means is SETTING_TEXT, below.
  diagonals: DIAGONALS, squareRange: SQUARE_RANGES, areaFill: AREA_FILLS, autoEngage: [true, false], passiveFind: ['off', 'traps', 'all'], vertical: ['max', 'sum', 'true'], climbing: ['on', 'off'], cover: ['on', 'off'], creatureCover: ['on', 'off'], engageRange: [10, 30, 60], unseenTurns: ['say', 'quiet'], foeHealth: ['rough', 'hidden'], diceThrow: ['auto', 'throw'], pace: ['wait', 'flow', 'instant'],
  // Who reviews the rewards of a fight (rewards.js): the DM first, nobody (published at once), or none are made.
  conclusion: ['dm', 'auto', 'off'], xpShare: ['split', 'full'],
  // What a character a player brought or played leaves the table with (docs/specs/portable-characters.md, Decision 5): the send-off's ticks as they start. Words in SETTING_TEXT.
  takeaway: ['everything', 'level-only', 'nothing'],
  // Travel (docs/specs/travel.md, Decision 5, W4): whether a player whose characters are in a place that is not in play watches the place that is, live (the
  // first value, and the default when absent), or is sent the band and the table's talk only.
  watching: ['live', 'off'],
  // Travel (Decision 4, W5): who moves on a navigation map in play: players their own characters (the first value, and the default when absent) or the DM alone. Words in SETTING_TEXT.
  atlasMoves: ['players', 'dm'],
  // Strike first (resolve.js, strikesFirst; docs/specs/table-ui.md, E23 as amended by #585): what lands before the fight
  // it starts. 'off' (the SRD's way), 'casts' (the DM's hostile cast at the party, while `autoEngage` is on: the rule as
  // #372 built it), 'all' (casts, attacks and a monster's actions, by anyone, at another side). Absent means the first; a
  // table saved before state version 27 has 'casts' where `autoEngage` was on (migrate.js). Words in SETTING_TEXT.
  strikeFirst: ['off', 'casts', 'all'],
  // Square maps only: how cover is judged (sight.js); absent means the first. Words in SETTING_TEXT.
  squareCover: SQUARE_COVERS,
  // Stepping away (resolve.js, AWAY): what becomes of the turns of a creature set aside, and what a
  // player's "need a break" does. Absent means the first. Words in SETTING_TEXT.
  away: AWAY, breaks: ['on', 'ask', 'off'],
  // Rolled ability scores (docs/specs/ability-scores.md, scores.js): whether a score may be rolled again (once), which, and which result stands. Absent means the first.
  scoreReroll: ['none', 'below', 'each'], scoreRerollBelow: [10, 8, 9, 11, 12, 13, 14], scoreRerollResult: ['new', 'higher'],
  // Hit Points (hitpoints.js, #638): fixed (the first, the SRD's default) or rolled at each level after the first; what a low roll does at a rolled table.
  hpMethod: ['fixed', 'rolled'], hpRollLow: ['keep', 'reroll1', 'fixedMin'],
  // Characters people bring (docs/specs/portable-characters.md, Decision 5; engine/characters.js, offer and admit): 'own-trusted' (the default, so first), where the
  // DM ticks each offered character whose history is not vouched for; 'own', any offer admitted on the DM's say; 'new', no offers. The adventure's level range
  // is the setting `level`, which the `setting` action takes as a level or { min, max } (above). Words in SETTING_TEXT.
  characters: ['own-trusted', 'own', 'new'],
  // Legendary actions (engine/legendary.js, docs/specs/legendary.md, Decision 3): whether the table stops after a turn for a legendary creature that could act.
  // On (the first, and the default when absent, old saves too: only an explicit `false` turns it off; stage L4b).
  legendaryWindows: [true, false],
  // Legendary Resistance (engine/rolls.js, resistFailure; docs/specs/legendary.md, Decision 6): whether a legendary creature spends its uses at a failed save by its standing
  // instruction. On (the first, and the default when absent, old saves too: only an explicit `false` turns it off; stage L4b).
  legendaryResistance: [true, false],
  // Hands (weapons.js `handsHeld`; docs/specs/hands.md, Decision 2 and the build notes of #1993): whether an attack needs its weapon in hand, and a new grapple or a Shield a hand that holds no weapon.
  // Off (the first, and the default when absent): what a character holds is kept, drawn, stowed and thrown from, and refuses nothing. Words in SETTING_TEXT.
  weaponsInHand: ['off', 'on'],
  // House rule (weapons.js `loadsBesideShield`; docs/specs/hands.md, build notes of #2002): may a one-handed Ammunition weapon (Sling, Blowgun, Hand Crossbow, Pistol) be loaded beside a Shield?
  // Off (the first, and the default when absent): no, the SRD's refusal. On: one shot, then Reload as the Action (#2089; weapons.js `oneShot`). Matters only where `weaponsInHand` is on. Words in SETTING_TEXT.
  loadBesideShield: ['off', 'on'],
  // Outside dice (docs/specs/outside-dice.md, Decision 1): whether players (or everyone, the DM for the DM's creatures) may roll their own dice and enter the faces; how many seconds a
  // question for dice waits before the host lets it lapse (0: never); what a lapse does (the game's dice there, or the DM decides); whether the DM accepts each entered roll before the
  // action goes on. Absent means the first value: off, so every die is the game's, as before. Words in SETTING_TEXT.
  outsideDice: ['off', 'players', 'everyone'], outsideWait: [60, 30, 120, 0], outsideLapse: ['game', 'dm'], outsideCheck: ['none', 'dm'],
  // The clock for a question put to a player (docs/specs/prompts.md, Q5; stage P3): how many seconds a reaction or a choice after a roll waits at a table on a server before it lapses (0: never).
  // The rules have no clock: the table server reads this and sends `react` with `lapse`. A question for dice has its own wait (`outsideWait`).
  askWait: [60, 30, 120, 0],
  // May a player claim a hero nobody plays while they have one (#2340)? Off (the first, and the default when absent): one hero each by their own claim. The DM's `claim` is held to neither. Words in SETTING_TEXT.
  moreHeroes: ['off', 'on'] };
// What the square-map settings and the stepping-away rules mean, in words a DM reads beside the choice.
export const SETTING_TEXT = {
  ...Object.fromEntries(DECLARED.map((r) => [r.id, Object.fromEntries(r.choices.map((c) => [c.id, c.text]))])),
  // The words of Decision 8 (docs/specs/outside-dice.md): what the DM accepts by allowing outside dice, said beside the choice.
  outsideDice: {
    off: 'Every die is the game\'s (the default).',
    players: 'Players may roll their own dice and enter the faces. The game cannot check a die it did not roll: a player can enter any face, roll again until they like it, take the game\'s dice when they see a bad roll, or let a roll lapse. Every such roll is marked in the log as rolled outside, with who entered it and how, or as "took the game\'s dice". You can see every question, use the game\'s dice instead, or ask again.',
    everyone: 'As for players, and you may roll your own creatures\' dice too: a creature of yours that you set to roll outside asks you for its dice, and no player is told of the question.',
  },
  outsideWait: {
    60: 'A question for dice waits 60 seconds at a table on a server, then lapses (the default). Solo play has no time limit.',
    30: 'A question for dice waits 30 seconds, then lapses.',
    120: 'A question for dice waits 120 seconds, then lapses.',
    0: 'A question for dice never lapses: you answer for a player who does not.',
  },
  moreHeroes: {
    off: 'A player who has a hero cannot take another; you can still give them one (the default).',
    on: 'A player may take another hero nobody plays, from the menu. A hero someone plays stays theirs.',
  },
  askWait: {
    60: 'A question to a player (a reaction, a choice after a roll) waits 60 seconds at a table on a server; then nothing is used and the roll stands (the default). Solo play has no time limit.',
    30: 'A question to a player waits 30 seconds, then nothing is used and the roll stands.',
    120: 'A question to a player waits 120 seconds, then nothing is used and the roll stands.',
    0: 'A question to a player never lapses: you answer for a player who does not.',
  },
  outsideLapse: {
    game: 'A roll that lapses takes the game\'s dice: the die the game had set aside for it, which nobody has seen (the default).',
    dm: 'A roll that lapses is handed to you: you enter the dice or use the game\'s.',
  },
  outsideCheck: {
    none: 'An entered roll is used at once; you see it in the log and can undo it (the default).',
    dm: 'Every roll a player enters waits for you to accept it, use the game\'s dice instead, or ask again.',
  },
  night: {
    dark: 'Outdoors, on a map marked as following the hour, the night from 20:00 to 04:30 is Darkness: a party with no torch and no Darkvision sees nothing (the default). The SRD gives no hours of light; the hours are the table\'s.',
    moon: 'Outdoors, on a map marked as following the hour, the night from 20:00 to 04:30 is Dim Light, by the moon. A table rule.',
  },
  weaponsInHand: {
    off: 'A character may attack with any weapon it carries, whatever it holds (the default). What is in each hand is still kept: drawing, stowing and throwing change it, and it refuses nothing.',
    on: 'A character made from a sheet needs a weapon in hand to attack with it: both hands for a Two-Handed weapon, a hand free to throw one not in hand or to load a Sling or Hand Crossbow, and a hand that holds no weapon to grapple or take up a Shield. Drawing or stowing is free with each attack of the Attack action, then once a turn, then the Utilize action. Monsters are not held to it. The SRD\'s rule.',
  },
  loadBesideShield: {
    off: 'A Sling, Blowgun, Hand Crossbow or other one-handed Ammunition weapon needs a hand free of a Shield to load it: the SRD\'s rule (the default). Matters only while attacks need their weapon in hand.',
    on: 'A one-handed Ammunition weapon may be loaded with a Shield on the other arm, but gives one shot: loading it again is Reload, which takes the creature\'s Action on its turn, and it shoots from the next. A fight starts with it loaded; outside a fight it reloads freely. A second weapon or a held creature still takes the hand. A house rule; it is not in the SRD. Matters only while attacks need their weapon in hand.',
  },
  takeaway: {
    everything: 'A player who leaves takes the character as it stands: its level, its coins and what it gained here. You can change the ticks when they go (the default).',
    'level-only': 'A player who leaves takes the levels earned here. The items and coins gained here stay at this table, unless you tick them.',
    nothing: 'A player who leaves takes the character as it arrived, unless you tick what else goes.',
  },
  characters: {
    'own-trusted': 'Players may offer a character from their own device. You review each one, and tick that you have looked at its history before it is let in (the default).',
    own: 'Players may offer a character from their own device. You review each one; no tick is asked for.',
    new: 'Players do not offer characters: you make them or give them out. An offer is refused.',
  },
  hpMethod: {
    fixed: 'Each level after the first adds the class\'s fixed Hit Point value: half the Hit Die, plus 1, plus Constitution (the default).',
    rolled: 'Each level after the first adds a roll of the class\'s Hit Die, plus Constitution, at least 1. Level 1 stays the highest number of the die. The game rolls it, in the log for everyone, when a character levels up or is added above level 1. Existing characters change the next time they are rebuilt; rolls already made are kept and count again if you switch back.',
  },
  hpRollLow: {
    keep: 'A Hit Point roll stands as rolled (the default).',
    reroll1: 'A Hit Point roll of 1 is rolled again, once; the new roll stands, even if it is a 1.',
    fixedMin: 'If a Hit Point roll is lower than the fixed value, the fixed value is taken instead.',
  },
  watching: {
    live: 'A player whose characters are in another place watches the group in play live: its map, creatures and talk, under a band that says their characters are not there. The default.',
    off: 'A player whose characters are in another place is sent the band and the table\'s out-of-character talk only, not the scene in play. Use it when watching would spoil the scene.',
  },
  atlasMoves: {
    players: 'On a map with pins (a continent, a city plan), outside a fight, players move their own characters from pin to pin, and in and out of places when nobody of the party is left behind; the time it takes passes for everyone. Anything over 8 hours is yours to start. The default.',
    dm: 'Only you move anyone on a map with pins, and in and out of places.',
  },
  strikeFirst: {
    off: 'An attack, a hostile spell or a monster\'s action outside a fight starts the fight and is not made yet: everyone rolls Initiative, and the creature makes it on its turn. The SRD\'s rule, the default.',
    casts: 'Only while "Start a fight when the party comes near enemies" is on: your hostile spell at a party member, outside a fight, lands first (its rolls, saves, damage and the reactions it allows), then the fight starts. With that off, nothing lands first. Attacks, monsters\' actions and the players\' spells start the fight and are not made yet. A table rule; it is not in the SRD.',
    all: 'An attack, a hostile spell or a monster\'s action at a creature of another side, outside a fight, by you or a player, lands first (its rolls, saves, damage and the reactions it allows), then the fight starts and everyone rolls Initiative. The creature\'s first turn is still a whole turn. A table rule; it is not in the SRD.',
  },

  scoreReroll: {
    none: 'Rolled ability scores stand as rolled: no score may be rolled again (the SRD\'s rule, the default).',
    below: 'A rolled score below the number set under it may be rolled again, once. "Below" is judged on the score first rolled.',
    each: 'Every rolled score may be rolled again, once.',
  },
  scoreRerollResult: {
    new: 'The new roll of a score rolled again stands, even if it is lower (the default).',
    higher: 'Of a score and its roll again, the higher stands.',
  },
  away: {
    dodge: 'A creature set aside takes the Dodge action on its turn and stays where it is (the default). Set aside on its own turn, it takes the Dodge action if it still has its action, and its turn ends. A table rule; the SRD has no rule for a player who steps away.',
    end: 'A creature set aside has its turn moved to the end of the round, and gets its place back next round. Back by then, it plays that turn; still away, it takes the Dodge action and stays where it is. Set aside part-way through its own turn, the rest of that turn waits at the end of the round. A table rule; the SRD has no rule for delaying a turn.',
    endKeep: 'As moving to the end of the round, but the creature keeps its new place at the end in the rounds after. A table rule.',
    hold: 'A creature set aside has its turns passed over, untaken. Back within the round, it takes that round\'s turn after the turn going on; a turn passed in an earlier round is gone. Set aside on its own turn, that turn ends. A turn passed over is not a turn: nothing that ends at the start or end of its turn ends. A table rule.',
    standIn: 'A stand-in plays a creature set aside: its turns start as usual and the DM\'s screen plays them with the monster AI, as it plays monsters, which may move it into harm. A table rule.',
  },
  breaks: {
    on: 'A player may step their own character aside ("need a break") at once, under the rule above; the table is told, and the DM may change what is done with its turns.',
    ask: 'A player\'s "need a break" asks the DM, who steps the character aside; the table is told it was asked.',
    off: 'Only the DM sets a character aside.',
  },
  diagonals: {
    real: 'Diagonals are measured for real (the default): a step to a side costs 5 ft, a diagonal step about 7 ft (5 x 1.41), doubled by Difficult Terrain as any step is. A creature with any movement left may still enter one more square on the flat (not up or down: climbing, stairs, a ladder or flying up is paid in full); that step uses up the rest. Forced movement counts diagonals the same way, with no extra square. A table rule, not the SRD count.',
    srd: 'Every diagonal costs 5 ft, the same as a step to a side, as the SRD counts squares.',
    alternate: 'Every second diagonal in a turn costs 10 ft (5, 10, 5, 10...); forced movement counts its own diagonals the same way. A table rule; it is not in the SRD.',
  },
  squareRange: {
    real: 'Reach and range are measured centre to centre for real and rounded down to a whole 5 ft (the default): the 8 squares around a creature are within 5 ft, three squares diagonally are 20 ft. A table rule, not the SRD count.',
    srd: 'Reach and range count squares as the SRD does: a diagonal counts as one square, like a side.',
  },
  areaFill: {
    round: 'A square is in a Sphere, Cylinder or Emanation when its centre is inside the real shape (the default): a 20-ft Sphere covers 49 squares. Cones, Lines and Cubes always go by centres inside the shape. A table rule; the SRD does not say which squares an area covers.',
    grid: 'A Sphere, Cylinder or Emanation covers every square within its size counted as the SRD counts range, a diagonal like a side: a 20-ft Sphere covers 81 squares (a 9 by 9 block). Cones, Lines and Cubes still go by centres inside the shape. A table rule.',
  },
  squareCover: {
    obstacle: 'Cover by what is in the way (the default): the line to the middle of the target and the lines to its corners. All clear: no cover. The middle clear but a corner hidden, or a creature on the line: Half. The middle behind something solid but part of the target showing round it: Three-Quarters. All of it behind a window, a rail or a lowered grille: Three-Quarters. All of it behind a wall or a shut door: Total. A chest, a crate or a statue gives Half at most. A curtain is no cover; what is behind it cannot be seen. A table rule; the SRD does not say how to judge cover on a grid.',
    corners: 'Cover by the corners of the target\'s square in view: all four, none; two or three, Half; one, Three-Quarters; none and the middle hidden, Total. Walls and shut doors count, a rail gives Half, windows and things in a square do not count. A table rule.',
  },
};

// ---------- placing a module's creatures (docs/specs/adventure-module.md, Decision 3) ----------
// `stage` places an encounter with these, and adventure.js's linter checks a module with the same ones (it imports them
// from here: this module may not import adventure.js, which imports engine.js).
const quote = (s) => (typeof s === 'string' ? `"${s.length > 60 ? `${s.slice(0, 60)}...` : s}"` : `<${s === null ? 'null' : Array.isArray(s) ? 'list' : typeof s}>`);
// What is worked out about one map while creatures are placed on it: its barriers, and for each region and size which of
// the region's cells a creature can stand on (found lazily, cell by cell, and kept). It lives for one `lintAdventure` call
// or one `placeIn` call and no longer, so an edited map is never read through a stale copy.
export const newPlacing = (map) => ({ B: barriers(map), stand: new Map() });
// Where a creature of this body could stand with its anchor on this cell (a level's cell): the floor in that column
// nearest the level's own surface, standable and with room for its whole footprint, as `spawn` checks it
// (engine/world.js, placeCreature; the tests here are the same ones). Null if it cannot. It does not look at who stands there.
function standAt(map, B, body, level, h) {
  const tile = level.tiles[col(h)];
  if (!tile) return null;
  const to = landing(map, { q: h.q, r: h.r, z: level.z + (tile.h ?? 0) });
  const g = to && ground(map, to);
  if (!g || TILES[g.tile.t].cost === Infinity) return null;
  return fitsOn(map, body, to, B) ? to : null;
}
export function placeWith(P, map, region, bodies, taken) {
  const r = (Array.isArray(map?.regions) ? map.regions : []).find((x) => x && x.id === region);
  if (!r) return { ok: false, error: `Region ${quote(region)} is not a region of this map.`, placed: 0 };
  const level = map.levels.find((l) => l.id === r.level), G = gridOf(map);
  // Every body has an id: `overlapAt` treats two creatures with none as a riding pair sharing a space.
  const there = taken.map((t, i) => ({ id: `t${i}`, size: t.size, pos: t.pos })), at = [];
  const next = new Map();                         // size -> where to go on looking: what failed for a size still fails for it
  for (const body of bodies) {
    const ck = `${region}|${body.size}`;
    let memo = P.stand.get(ck);
    if (!memo) P.stand.set(ck, memo = []);
    const mine = { id: 'new', size: body.size };
    let i = next.get(body.size) ?? 0, found = null;
    for (; i < r.hexes.length; i++) {
      if (memo[i] === undefined) memo[i] = standAt(map, P.B, body, level, parse(r.hexes[i]));
      if (memo[i] && !there.some((o) => overlapAt(o, o.pos, mine, memo[i], G))) { found = memo[i]; break; }
    }
    if (!found) return { ok: false, error: `The region ${quote(region)} has room for ${at.length} of the ${bodies.length} creatures; the rest would not fit.`, placed: at.length };
    next.set(body.size, i + 1);
    at.push(found);
    there.push({ id: `p${there.length}`, size: body.size, pos: found });
  }
  return { ok: true, at };
}
// Sets down `bodies` (each `{ size }`) on the cells of a region, in the order of the region's cell list, each at the first
// cell where it can stand and nobody (of `taken`, `{ size, pos }`, or set down before it) is in its way: no dice, so the
// same module places the same way every time. Returns { ok: true, at: [position...] } or { ok: false, error, placed }:
// too few cells is a problem to report, never a quiet move. Works out everything afresh from the map as given.
export function placeInRegion(map, region, bodies, taken = []) {
  return placeWith(newPlacing(map), map, region, bodies, taken);
}
// One creature on one cell of a level.
export function placeAt(P, map, level, h, body, taken) {
  const to = standAt(map, P.B, body, level, h), G = gridOf(map);
  if (!to) return { ok: false, error: `Nothing of that size can stand at ${h.q},${h.r} on level ${quote(level.id)}.` };
  if (taken.some((o, i) => overlapAt({ id: `t${i}`, ...o }, o.pos, { id: 'new', ...body }, to, G))) return { ok: false, error: `The cell ${h.q},${h.r} is taken by another creature.` };
  return { ok: true, at: [to] };
}

// A fight the DM starts from a staged encounter's card (#2078): `{ type: 'startEncounter', center, radius?, encounters: ['alias/id', ...], rooms?: [region id, ...] }`.
// The creatures that may join are those the encounters staged (`enc`) and those standing in their rooms: `rooms` (what the module says of where each encounter is, filled by the table from its own copy: the engine
// never reads a module) and the regions the encounters' own living creatures stand in. The party joins from the arena on those rooms' levels (and its own creatures'); anyone else there is left as it was (resolve.js
// `startEncounter`, `opts.only`).
// Its hidden creatures are shown as every call shows them (hidden-information.md section 5; the card says so before it sends this). Checked whole before anything changes.
function stagedFight(s, a) {
  if (a.encounters === undefined) {
    a.rooms === undefined || fail('`rooms` go with `encounters`: the staged encounters the fight is started for.');
    return {};
  }
  (Array.isArray(a.encounters) && a.encounters.length >= 1 && a.encounters.length <= 20) || fail('Name 1 to 20 staged encounters to start the fight for.');
  for (const k of a.encounters) {
    const ref = campaignRef(s, k) ?? fail('No such encounter in this campaign.');
    isRec(ref.rec.staged) && Object.hasOwn(ref.rec.staged, ref.id) || fail(`The encounter "${ref.id}" has not been staged.`);
  }
  a.rooms === undefined || (Array.isArray(a.rooms) && a.rooms.length <= 40 && a.rooms.every((id) => typeof id === 'string' && (s.map?.regions ?? []).some((r) => r?.id === id))) || fail('`rooms` names regions of the map in play, at most 40.');
  const keys = new Set(a.encounters), surf = (e) => (e.pos ? under(s.map, e.pos) : null), roomOf = (e) => { const sf = surf(e); return sf ? regionAt(s.map, sf.level.id, e.pos)?.id ?? null : null; };
  const rooms = new Set(a.rooms ?? []), levels = new Set();
  // What the fight is called by (world.js `fightPlace`): the encounter's own room as the module says it (the client lists it first: adventurepanel.js `encounterRooms`), else where its creatures stand.
  const place = [...rooms];
  for (const e of Object.values(s.entities)) if (keys.has(e.enc) && !e.dead && e.pos) { const sf = surf(e), r = roomOf(e); if (r) { rooms.add(r); place.push(r); } if (sf) levels.add(sf.level.id); }
  for (const r of s.map?.regions ?? []) if (rooms.has(r?.id) && typeof r.level === 'string') levels.add(r.level);
  // KT53 (finding 4): the party members of the fight are those in the arena on a level of its rooms (or of its own creatures); one on another level (the cellar under the yard) is not pulled in: the desk offers
  // the party members outside a fight to the DM (`joinFight`, #671), and `joinFight` takes only those the fight can reach by the rules.
  // A party member a step from a floor of those levels (the head of a stair from the cellar beside the yard: space.js `nearLevel`, #2102, 2) is at the fight's level and is taken as one on it.
  const partyIn = (e) => !levels.size || levels.has(surf(e)?.level.id) || nearLevel(s.map, e.pos, levels);
  // A hidden creature in its rooms that is not the encounter's own is the DM's (#2093, review): the card counts only the encounter's own hidden ones, so the start leaves it hidden and out (in `apart`, so it is
  // neither named nor counted; the DM's Reveal makes it a foe left out the desk offers, as for another room's).
  return { only: (e) => (e.side === 'party' ? partyIn(e) : keys.has(e.enc) || (rooms.has(roomOf(e)) && !e.hidden)), own: (e) => keys.has(e.enc), place };
}
// KT54 (#2093): a staged start is the DM saying, past the card's "Starting shows the hidden ones", that the encounter's own creatures fight now. So the rooms they stand in that the party has not been shown are shown
// first (in the arena, on whatever level they are), and the start then takes them as it takes any creature standing where the party has been shown, revealing the hidden ones ("nobody fights unseen"). Without this a
// party at the hall's doors started a fight with nobody in it. The creatures of those rooms that are not the encounter's own come in by the room, as they would with the room already shown, but
// one hidden stays the DM's (`only` above). Nothing else is shown: a room
// of the module's list with none of the encounter's own in it stays as it is. Done before the start's own checks; a refused start puts it back (apply()).
function showOwnRooms(s, center, radius, own, ev) {
  const G = gridOf(s.map);
  for (const e of living(s)) {
    if (e.side === 'party' || e.melded || !e.pos || !own(e) || G.dist(center, e.pos) > radius) continue;
    const sf = under(s.map, e.pos), r = sf ? regionAt(s.map, sf.level.id, e.pos) : null;
    if (r && !r.revealed) revealRegion(s, r, ev);
  }
}

// ---------- the campaign: adventure modules added to a game (docs/specs/adventure-module.md, Decisions 3, 7, 8 and 11; stage A2) ----------
// `s.campaign = { order: [alias...], current: alias | null, modules: { [alias]: record } }`. A record is a few hundred bytes: what the
// module is (id, edition, hash, title, credit, level range), how it stands (added, begun, retired; missing when the table lacks its file),
// the table's progress in it (`staged`, `entered`, `opened`) and the table's changes relative to it (`delta`: `maps`, how each of its maps
// was left; `prep`, the DM's edits to its prepared items). Never a module's text, maps or pictures: the table keeps those beside the game.
// Everything here is DM-only; a player is sent the credits alone (view.js). The engine never reads a module: what it places, opens or
// loads comes in the action, filled by the table from its own copy (adventure.js, `fillStage`).
export const CAMPAIGN_LIMITS = Object.freeze({ modules: 20, alias: 40, prep: 1000, mapDeltaBytes: 8 * 1024 * 1024, creatures: 40, encounters: 200, title: 80, name: 60, by: 200, attribution: 500, srd: 1000, text: 2000 });
export const emptyCampaign = () => ({ order: [], current: null, modules: {} });
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const kebab = (v, max = CAMPAIGN_LIMITS.alias) => typeof v === 'string' && v.length <= max && KEBAB.test(v);
const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const HASH = /^sha256:[0-9a-f]{64}$/;
// Text the DM or a module gives: plain, with no control character (a line break and a tab only in a long text) and no direction override.
const HIDES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const words = (v, max, long = false) => typeof v === 'string' && v.trim().length > 0 && [...v].length <= max && !HIDES.test(long ? v : v.replace(/[\n\r\t]/g, '\u0000'));
const campaignOf = (s) => (isRec(s.campaign) && Array.isArray(s.campaign.order) && isRec(s.campaign.modules) ? s.campaign : (s.campaign = emptyCampaign()));
const moduleOf = (s, alias) => (kebab(alias) && isRec(s.campaign?.modules) && Object.hasOwn(s.campaign.modules, alias) ? s.campaign.modules[alias] : null);
// Whether a module may be staged into or edited: not retired, and (for what needs its file) not missing.
function usable(rec, file) {
  rec.status !== 'retired' || fail(`${rec.title} is retired.`);
  !(file && rec.missing) || fail(`${rec.title} is not on this table; add it again.`);
}
// The size of every module's map deltas together.
const deltaTotal = (c) => Object.values(c.modules).reduce((n, r) => n + JSON.stringify(r.delta?.maps ?? {}).length, 0);
// What a module record says of itself, checked: from the server's `campaign { add }` and `{ update }`.
function identity(x) {
  isRec(x) || fail('A module record is { alias, id, version, hash, title, by, licence, level? }.');
  kebab(x.id) || fail('A module\'s id is lower-case letters and digits joined by single hyphens, at most 40 letters.');
  (Number.isInteger(x.version) && x.version >= 1 && x.version <= 1e6) || fail('A module\'s edition is a whole number of 1 or more.');
  (typeof x.hash === 'string' && HASH.test(x.hash)) || fail('A module\'s hash is "sha256:" and 64 hex digits.');
  words(x.title, CAMPAIGN_LIMITS.title) || fail(`A module's title is text of at most ${CAMPAIGN_LIMITS.title} letters.`);
  words(x.by, CAMPAIGN_LIMITS.by) || fail(`A module's author line is text of at most ${CAMPAIGN_LIMITS.by} letters.`);
  const l = x.licence;
  (isRec(l) && typeof l.name === 'string' && /^[A-Za-z0-9.+-]{1,40}$/.test(l.name) && words(l.attribution, CAMPAIGN_LIMITS.attribution, true) && (l.srd === undefined || words(l.srd, CAMPAIGN_LIMITS.srd, true))) || fail('A module\'s licence is { name, attribution, srd? }.');
  const v = x.level;
  (v === undefined || (isRec(v) && ['start', 'min', 'max'].every((k) => Number.isInteger(v[k]) && v[k] >= 1 && v[k] <= 20) && v.min <= v.start && v.start <= v.max)) || fail('A module\'s level range is { start, min, max }, levels 1 to 20.');
  return { id: x.id, version: x.version, hash: x.hash, title: x.title, by: x.by, licence: { name: l.name, attribution: l.attribution, ...(l.srd !== undefined ? { srd: l.srd } : {}) }, ...(v ? { level: { start: v.start, min: v.min, max: v.max } } : {}) };
}
// A delta as a record holds it, checked: `{ maps: { [map id]: { edition, ops } }, prep: { 'section/id': { set?, removed? } } }`.
const PREP_SECTIONS = ['scenes', 'npcs', 'handouts', 'notes', 'encounters', 'shops'];
// What `prep` may change of an item, and how: a text of at most so many letters, or one of a few values. The rest of an item (its
// picture, who is in a scene, an encounter's creatures and places) is not edited by `prep` in this build (DEBT).
export const PREP_FIELDS = {
  scenes: { title: 80, notes: 2000, readAloud: 2000 },
  npcs: { name: 60, roleplay: 2000 },
  handouts: { title: 80, text: 2000 },
  notes: { title: 80, readAloud: 2000, dm: 2000 },
  encounters: { name: 60, tactics: 2000, stage: ['start', 'dm'] },
  shops: { name: 60 },
};
const LONG = new Set(['notes', 'readAloud', 'roleplay', 'text', 'dm', 'tactics']);
function prepValueOk(section, field, v) {
  const rule = PREP_FIELDS[section]?.[field];
  if (rule === undefined || !Object.hasOwn(PREP_FIELDS[section], field)) return false;
  return Array.isArray(rule) ? rule.includes(v) : words(v, rule, LONG.has(field));
}
export function deltaProblem(d) {
  if (!isRec(d) || Object.keys(d).some((k) => k !== 'maps' && k !== 'prep') || !isRec(d.maps) || !isRec(d.prep)) return 'A module\'s delta is { maps, prep }.';
  for (const [id, m] of Object.entries(d.maps)) {
    if (!kebab(id) || !isRec(m) || Object.keys(m).sort().join() !== 'edition,ops' || !(Number.isInteger(m.edition) && m.edition >= 1)) return `The delta of the map "${String(id).slice(0, 40)}" is not { edition, ops }.`;
    const p = mapDeltaShape(m);
    if (p) return p;
  }
  const items = Object.entries(d.prep);
  if (items.length > CAMPAIGN_LIMITS.prep) return `A module holds at most ${CAMPAIGN_LIMITS.prep} edits.`;
  for (const [item, e] of items) {
    const [section, id, more] = item.split('/');
    if (more !== undefined || !PREP_SECTIONS.includes(section) || !kebab(id)) return `"${item.slice(0, 60)}" is not an item of a module.`;
    if (!isRec(e) || Object.keys(e).some((k) => k !== 'set' && k !== 'removed') || (e.removed !== undefined && e.removed !== true) || (e.set !== undefined && !isRec(e.set))) return `The edit of ${item} is not { set, removed }.`;
    for (const [f, v] of Object.entries(e.set ?? {})) if (!prepValueOk(section, f, v)) return `The edit of ${item} changes "${String(f).slice(0, 40)}" to what it cannot hold.`;
  }
  return null;
}
const freshRecord = (alias, who, s) => ({ alias, ...who, status: 'added', added: s.clock ?? 0, begun: null, retired: null, missing: false, staged: {}, entered: [], opened: [], delta: { maps: {}, prep: {} } });
// A module's markets and stores (A10): each market under `<alias>/<id>` (checked with the module's own id, then prefixed: a market's id has no
// "/", so two modules' never meet and none meets the DM's own), and each store of `shops` not opened before, opened shown to nobody as `<alias>/<store>`
// with that in `from.module` (what history.js keeps across an Undo). The record's `stores` names those opened, so an edition update opens only new ones.
function bringGoods(s, rec, { markets = [], shops = [] }, ctx, ev) {
  (Array.isArray(markets) && Array.isArray(shops)) || fail('A module\'s markets and shops are lists.');
  const mine = (id) => `${rec.alias}/${id}`;
  for (const doc of markets) {
    const tmp = {};
    tradeHandlers.market(tmp, { type: 'market', add: doc }, ctx, []);
    const m = { ...tmp.markets[0], id: mine(tmp.markets[0].id) }, have = s.markets ?? [];
    s.markets = have.some((x) => x.id === m.id) ? have.map((x) => (x.id === m.id ? m : x)) : [...have, m];       // a new list: never changed in place
  }
  !markets.length || s.markets.length <= TRADE_LIMITS.markets || fail(`A table holds ${TRADE_LIMITS.markets} markets at most.`);
  for (const x of shops) {
    (isRec(x) && kebab(x.id)) || fail('A module\'s store is { id, market, template, name?, at? }.');
    const edit = rec.delta.prep[`shops/${x.id}`];
    // (a rewind can put back a record from before an update opened a store that is still here)
    if (rec.stores?.includes(x.id) || s.shops?.some((o) => o.id === mine(x.id)) || edit?.removed) continue;
    const name = edit?.set?.name ?? x.name;
    tradeHandlers.openShop(s, { type: 'openShop', kind: 'store', module: mine(x.id), market: mine(x.market), template: x.template ?? fail('A module\'s store names a store template.'),
      ...(name !== undefined ? { name } : {}), ...(x.at !== undefined ? { at: { area: x.at?.area } } : {}) }, ctx, ev);
    (rec.stores ??= []).push(x.id);
  }
}
const nameOrId = (v, id) => (words(v, CAMPAIGN_LIMITS.name) ? v : id);

// Stage one encounter of a module: every creature placed, or none (the first that cannot stand is the refusal). Checked as `spawn` checks a
// creature, each marked with the encounter's campaign id (`enc`, DM-only), at most 40. `a`: { encounter, creatures, name?, map?, again? }.
function stageEncounter(s, a, ev, begun = null) {
  const ref = campaignRef(s, a.encounter) ?? fail('No such encounter in this campaign.');
  begun === null || ref.alias === begun || fail('An encounter staged as the party goes to a module is one of that module.');
  usable(ref.rec, true);
  !s.map?.holding || fail('This is not a battle map: there is nowhere to place them.');
  a.map === undefined || a.map === null || (a.map === s.map?.from) || fail(`That encounter is on a map of ${ref.rec.title} that is not in play.`);
  const name = nameOrId(a.name, ref.id);
  a.name === undefined || words(a.name, CAMPAIGN_LIMITS.name) || fail(`An encounter's name is text of at most ${CAMPAIGN_LIMITS.name} letters.`);
  (a.again === undefined || typeof a.again === 'boolean') || fail('`again` is true or false.');
  !Object.hasOwn(ref.rec.staged, ref.id) || a.again === true || fail(`${name} was staged already. Stage it again with again: true.`);
  const cs = a.creatures;
  (Array.isArray(cs) && cs.length >= 1 && cs.length <= CAMPAIGN_LIMITS.creatures) || fail(`An encounter has 1 to ${CAMPAIGN_LIMITS.creatures} creatures.`);
  let total = 0;
  const groups = cs.map((c) => {
    isRec(c) || fail('A creature is { monster, at, count?, hidden?, name? }.');
    const tpl = (typeof c.monster === 'string' && Object.hasOwn(MONSTERS, c.monster) && MONSTERS[c.monster]) || fail(`No such monster "${String(c.monster).slice(0, 40)}".`);
    const n = c.count === undefined ? 1 : c.count;
    (Number.isInteger(n) && n >= 1 && n <= CAMPAIGN_LIMITS.creatures) || fail(`A count is a whole number, 1 to ${CAMPAIGN_LIMITS.creatures}.`);
    total += n;
    (c.hidden === undefined || typeof c.hidden === 'boolean') || fail('`hidden` is true or false.');
    c.name === undefined || words(c.name, CAMPAIGN_LIMITS.name) || fail(`A creature's name is text of at most ${CAMPAIGN_LIMITS.name} letters.`);
    isRec(c.at) || fail('Say where they stand: a cell { level?, q, r } or a region { region }.');
    if (c.at.region === undefined) { (Number.isInteger(c.at.q) && Number.isInteger(c.at.r) && (c.at.level === undefined || typeof c.at.level === 'string')) || fail('A cell is { level?, q, r }.'); n === 1 || fail('A cell holds one creature; use a region for a group.'); }
    else typeof c.at.region === 'string' || fail('A region is named by its id.');
    return { c, tpl, n };
  });
  total <= CAMPAIGN_LIMITS.creatures || fail(`An encounter has at most ${CAMPAIGN_LIMITS.creatures} creatures; this one has ${total}.`);
  // Where each stands: worked out for all before anything is placed. Every creature on the map is in the way, as for `spawn`.
  const P = newPlacing(s.map), set = living(s).map((e) => ({ size: e.size ?? 'medium', pos: e.pos })), at = [];
  for (const { c, tpl, n } of groups) {
    const body = Array.from({ length: n }, () => ({ size: tpl.size ?? 'medium' }));
    let r;
    if (c.at.region !== undefined) r = placeWith(P, s.map, c.at.region, body, set);
    else {
      const level = s.map.levels.find((l) => (c.at.level === undefined || l.id === c.at.level) && l.tiles[col(c.at)]);
      r = level ? placeAt(P, s.map, level, { q: c.at.q, r: c.at.r }, body[0], set) : { ok: false, error: `There is no ground at ${c.at.q},${c.at.r}.` };
    }
    r.ok || fail(`${name} cannot be placed: ${r.error} Nothing was placed.`);
    r.at.forEach((pos) => { set.push({ size: body[0].size, pos }); at.push({ c, tpl, pos }); });
  }
  const ids = [];
  for (const { c, tpl, pos } of at) {
    const id = `m${++s.seq}`, k = Object.values(s.entities).filter((o) => o.tpl === c.monster).length + 1;
    s.entities[id] = makeEntity(tpl, { id, tpl: c.monster, name: c.name || `${tpl.name} ${k}`, pos: { q: pos.q, r: pos.r, z: pos.z }, ...(c.hidden ? { hidden: true } : {}), enc: a.encounter });
    ids.push(id);
    ev.push({ type: 'spawned', id });
    noteRuns(s, s.entities[id], 'added');
    if (s.encounter?.arena[col(pos)]) joinEncounter(s, s.entities[id], ev);
  }
  ref.rec.staged[ref.id] = (ref.rec.staged[ref.id] ?? 0) + 1;
  ev.push({ type: 'staged', encounter: a.encounter, name, ids });
}

// The ready-made heroes of the starter valley that nobody has touched: still on the table with their own sheet, undamaged, run by no player, out of a
// fight (#1229). Their ids, in the table's order; [] when there is none. The client's `untouchedStarters` (importfg.js) is the same test.
export function untouchedStarters(state) {
  const inFight = new Set((state?.encounter?.order ?? []).map((o) => o.id));
  return Object.keys(PREGEN_SHEETS).filter((id) => {
    const e = state?.entities?.[id];
    return e && e.kind === 'pc' && e.side === 'party' && !ownerOf(state, e) && !e.dead && e.hp === e.maxHp && !inFight.has(id) && JSON.stringify(e.sheet) === JSON.stringify(PREGEN_SHEETS[id]);
  });
}

// The starter valley's own foes, in the order it places them (scenario.js, which this module may not import: it imports the engine; a test keeps the two equal).
export const STARTER_FOES = ['Goblin Warrior 1', 'Goblin Warrior 2', 'Goblin Warrior 3', 'Wolf 1', 'Skeleton 1', 'Skeleton 2'];
// Is the map left the starter valley as a new table has it: not a module's, and on it exactly its own six foes, none hurt and none under a condition?
const untouchedValley = (s, behind) => (s.map?.id === 'valley' || s.map?.id === 'valley-squares') && typeof s.map.from !== 'string' && behind.length === STARTER_FOES.length &&
  behind.every((e, i) => e.name === STARTER_FOES[i] && e.hp === e.maxHp && !Object.keys(e.cond ?? {}).length);

// The module's heroes for a Begin that asks for them: the party must be the untouched ready-made heroes and no one else (a table whose party is the
// DM's own is not given another), and every sheet must be one this table can make whole. Returns the list, or refuses with a sentence.
function pregensOf(s, a, rec) {
  a.party === 'pregens' || fail('The party can begin with the module\'s heroes: party is "pregens".');
  const list = a.pregens;
  (Array.isArray(list) && list.length >= 1 && list.length <= 8) || fail(`${rec.title} brings no heroes of its own to begin with (a module brings 1 to 8).`);
  const starters = new Set(untouchedStarters(s));
  const others = Object.values(s.entities).filter((e) => e.side === 'party' && !starters.has(e.id));
  others.length === 0 || fail(`The party is not only the ready-made heroes nobody has touched (${others.slice(0, 3).map((e) => e.name).join(', ')}${others.length > 3 ? ', and more' : ''}), so ${rec.title}'s heroes are not added: begin without them, or take the others out first.`);
  Object.values(s.entities).filter((e) => e.kind === 'pc').length - starters.size + list.length <= 12 || fail('A table holds twelve characters at most.');
  const seen = new Set();
  for (const h of list) {
    (isRec(h) && kebab(h.id) && isRec(h.sheet)) || fail('A hero of a module is { id, sheet }.');
    !seen.has(h.id) || fail(`The hero "${h.id}" is listed twice.`);
    seen.add(h.id);
    const name = typeof h.sheet.name === 'string' && h.sheet.name.trim() ? h.sheet.name : h.id;
    const missing = unresolvedHomebrew(h.sheet);
    missing.length === 0 || fail(`${name} needs ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ' and more' : ''}, which this table's rules do not have. Add the module's homebrew pack, then begin again. No hero was made.`);
  }
  return list;
}

// `stage { begin: alias, map, doc, entry?, light?, scene?, encounters?, left?, clock?, party?, pregens? }`: the party goes to a module's map (Decision 11). The
// table fills it from its copy of the module (adventure.js, `fillStage`): `map` the module's map id, `doc` the map document (the module's
// map with the table's delta for it applied), `light` the start light (on first entry only), `scene` the start scene to open, `encounters`
// the start encounters not yet staged, `left` how the map in play is left when it came from a module ({ map: campaign id, edition, ops }).
// `clock` is the minute the module starts at, sent only when it is later than the table's own (#1727: the clock moves forward as `advanceTime` moves it, and never back);
// `party: 'pregens'` with `pregens: [{ id, sheet }]` replaces the untouched ready-made heroes with the module's own, DM-owned, as `setSheet` makes them.
function begin(s, a, ctx, ev) {
  const c = campaignOf(s), rec = moduleOf(s, a.begin) ?? fail('No such module in this campaign.'), alias = a.begin;
  usable(rec, true);
  !s.encounter || fail('The party cannot go to another module in the middle of a fight.');
  !s.journey || fail(JOURNEY_ON);
  kebab(a.map) || fail('Name the map of the module to go to.');
  isRec(a.doc) || fail(`The map of ${rec.title} is not in the action: the table fills it from the module.`);
  const target = `${alias}/${a.map}`;
  s.map?.from !== target || fail('The party is on that map already.');
  a.entry === undefined || typeof a.entry === 'string' || fail('Name an entry by its id.');
  a.light === undefined || (isRec(a.light) && Object.entries(a.light).every(([k, v]) => typeof k === 'string' && AMBIENT.includes(v))) || fail(`Light is given by level: ${AMBIENT.join(', ')}.`);
  const enc = a.encounters ?? [];
  (Array.isArray(enc) && enc.length <= CAMPAIGN_LIMITS.encounters) || fail('The encounters to stage are a list.');
  const sc = a.scene;
  sc === undefined || (isRec(sc) && kebab(sc.id) && (sc.present === undefined || (Array.isArray(sc.present) && sc.present.every(isRec)))) || fail('A scene to open is { id, title, image?, present? }.');
  // The map left: kept as a delta when it came from a module, replaced as `loadMap` replaces it when it did not.
  const from = typeof s.map?.from === 'string' ? campaignRef(s, s.map.from) : null;
  let leftOps = null;
  if (from) {
    const l = a.left;
    (isRec(l) && l.map === s.map.from) || fail(`The map in play is one of ${from.rec.title}; how the party left it goes with the step (the table fills it).`);
    l.edition === from.rec.version || fail(`How the party left the map was taken on another edition of ${from.rec.title}.`);
    const bad = mapDeltaShape(l);
    bad === null || fail(bad);
    leftOps = structuredClone(l.ops);
  } else a.left === undefined || a.left === null || fail('The map in play is not a module\'s: there is nothing of it to keep.');
  (a.clock === undefined || (Number.isInteger(a.clock) && a.clock >= 0 && a.clock <= 1000000)) || fail('The module\'s clock is a whole number of minutes.');
  const heroes = a.party === undefined ? null : pregensOf(s, a, rec);
  const doc = structuredClone(a.doc);
  for (const [lv, v] of Object.entries(a.light ?? {})) {
    const level = Array.isArray(doc.levels) ? doc.levels.find((x) => isRec(x) && x.id === lv) : null;
    level || fail(`The map has no level "${lv.slice(0, 40)}" to light.`);
    level.light = v;
    delete level.daylight;                 // the module's own light for the scene, in place of the hour's
  }
  doc.from = target;
  // Creatures that are not the party stay on the map left, and the engine keeps no map of creatures (until travel's parking): the DM is told
  // who is not kept, never left to find out.
  const behind = Object.values(s.entities).filter((e) => !arrives(s, e) && !e.dead);
  const unplayed = untouchedValley(s, behind);                 // nothing of the DM's is lost with a new table's own valley: no note (#2200)
  if (from) {
    delete from.rec.delta.maps[from.id];       // the map left last goes to the end of the order, so the first kept is the oldest left
    from.rec.delta.maps[from.id] = { edition: a.left.edition, ops: leftOps };
    if (deltaTotal(c) > CAMPAIGN_LIMITS.mapDeltaBytes) {
      const old = c.order.flatMap((al) => Object.keys(c.modules[al]?.delta?.maps ?? {}).map((id) => `${al}/${id}`)).find((k) => k !== s.map.from);
      fail(`What is kept of the maps the party has left would pass ${CAMPAIGN_LIMITS.mapDeltaBytes / (1024 * 1024)} MB in this campaign. ${old ? `Forget how an older map was left first: the oldest is "${old}" (stage { forget: "${old}" }).` : 'Forget how an older map was left first.'}`);
    }
  }
  const oldName = s.map?.name ?? 'the map';
  // The module's own hour, forward only: time passes as the DM's `advanceTime` has it pass (a dawn, the lasting effects), and a table already past it is left.
  if (a.clock !== undefined && a.clock > s.clock) restHandlers.advanceTime(s, { type: 'advanceTime', minutes: a.clock - s.clock }, ctx, ev);
  // The ready-made heroes go and the module's come, before the party is set down on the map's starts.
  if (heroes) {
    for (const id of untouchedStarters(s)) handlers.remove(s, { type: 'remove', actor: id }, ctx, ev);
    for (const h of heroes) {
      try { characterHandlers.setSheet(s, { type: 'setSheet', sheet: h.sheet }, ctx, ev); }
      catch (err) { if (err instanceof RuleError) fail(`${h.sheet?.name ?? h.id}: ${err.message}`); throw err; }
    }
  }
  handlers.loadMap(s, { type: 'loadMap', map: doc, ...(a.entry !== undefined ? { entry: a.entry } : {}) }, ctx, ev);
  if (behind.length && !unplayed) ev.push({ type: 'manual', actor: null, name: 'Left behind', partial: true, text: `${behind.length === 1 ? 'One creature was' : `${behind.length} creatures were`} left on ${oldName} and ${behind.length === 1 ? 'is' : 'are'} not kept: ${behind.map((e) => e.name).join(', ')}. ${from ? `The map itself is kept as the party left it, in ${from.rec.title}.` : 'The map is not kept either.'} Stage or add them again if the party goes back.` });
  for (const e of enc) { isRec(e) || fail('An encounter to stage is { encounter, creatures, name? }.'); stageEncounter(s, { ...e, map: target, again: false }, ev, alias); }
  if (sc) {
    if (s.scene) handlers.endScene(s, { type: 'endScene' }, ctx, ev);
    handlers.scene(s, { type: 'scene', scene: { title: sc.title, ...(sc.image !== undefined ? { image: sc.image } : {}), open: true, from: `${alias}/${sc.id}` } }, ctx, ev);
    for (const p of sc.present ?? []) handlers.sceneNpc(s, { type: 'sceneNpc', npc: { name: p.name, ...(p.portrait !== undefined ? { portrait: p.portrait } : {}), ...(p.notes !== undefined ? { notes: p.notes } : {}) } }, ctx, ev);
  }
  c.current = alias;
  if (rec.status === 'added') rec.status = 'begun';
  rec.begun ??= s.clock ?? 0;
  if (!rec.entered.includes(a.map)) rec.entered.push(a.map);
  ev.push({ type: 'begun', module: alias, title: rec.title, map: a.map });
}

// `stage { forget: 'alias/map' }`: the DM lets go of how a map of a module was left (Decision 11, "Deltas"), so the next `begin` of it starts from the
// module's own copy. Only a map that is not in play; the module may be retired. The delta is the table's own, so nothing of a module goes with it.
function forget(s, a, ev) {
  const ref = campaignRef(s, a.forget) ?? fail('No such map in this campaign.');
  Object.hasOwn(ref.rec.delta.maps, ref.id) || fail(`Nothing is kept of how ${ref.rec.title} left the map "${ref.id}".`);
  s.map?.from !== a.forget || fail('The party is on that map: it is not left, and what is kept of it is taken when it is.');
  delete ref.rec.delta.maps[ref.id];
  ev.push({ type: 'forgot', module: ref.alias, map: ref.id });
}

const campaignHandlers = {
  // { type: 'campaign', add: record } | { update: { alias, ...record, delta } } | { remove: alias } | { missing: alias, value }. The table's own
  // (the server, or the solo game's transport) after it has kept or let go of the module's files: `ctx.server` is set by them and by nothing a
  // client sends. Outside the undo set (history.js): adding a module cannot be undone; it can be retired.
  campaign(s, a, ctx, ev) {
    (ctx.server === true && ctx.role === 'dm') || fail('Modules are added, updated and removed by the table, with the module\'s file.');
    const c = campaignOf(s);
    const forms = ['add', 'update', 'remove', 'missing'].filter((k) => a[k] !== undefined);
    forms.length === 1 || fail('Say what to do: add, update, remove or missing.');
    if (a.add !== undefined) {
      const alias = a.add?.alias;
      kebab(alias) || fail('An alias is lower-case letters and digits joined by single hyphens, at most 40 letters.');
      !Object.hasOwn(c.modules, alias) || fail(`The alias "${alias}" is used in this campaign.`);
      c.order.length < CAMPAIGN_LIMITS.modules || fail(`A campaign holds at most ${CAMPAIGN_LIMITS.modules} modules.`);
      const who = identity(a.add);
      const same = Object.values(c.modules).find((r) => r.id === who.id && r.hash === who.hash);
      !same || fail(`${same.title}, edition ${same.version}, is already in this campaign.`);
      c.modules[alias] = freshRecord(alias, who, s);
      c.order.push(alias);
      ev.push({ type: 'campaign', change: 'added', module: alias, title: who.title, text: `${who.title} was added to the campaign. Adding a module cannot be undone; you can retire it.` });
      bringGoods(s, c.modules[alias], a.add, ctx, ev);
      return;
    }
    if (a.update !== undefined) {
      const u = a.update, rec = moduleOf(s, u?.alias) ?? fail('No such module in this campaign.');
      const who = identity(u);
      who.id === rec.id || fail('An update is a new edition of the same module.');
      who.version >= rec.version || fail(`This campaign holds edition ${rec.version} of ${rec.title}; an older edition cannot replace it.`);
      who.version !== rec.version || who.hash === rec.hash || fail('This is not the edition this campaign holds.');
      who.version !== rec.version || fail(`${rec.title}, edition ${rec.version}, is already in this campaign.`);
      const d = u.delta === undefined ? rec.delta : u.delta, bad = deltaProblem(d);
      bad === null || fail(bad);
      // A place parked as changes to this edition's map (A11) is made whole before the edition goes: only this edition's maps can read them.
      const folded = Object.values(s.parked ?? {}).filter((p) => isFolded(p.map) && moduleOfId(p.map.from) === rec.alias);
      const whole = folded.map((p) => unfold(p.map, ctx.nodeMap?.(PREPARED + p.map.from)) ?? fail(`${p.map.name} is kept as changes to edition ${rec.version} of ${rec.title}, whose file this table has lost: add that edition again first, then this one.`));
      folded.forEach((p, i) => { p.map = whole[i]; });
      Object.assign(rec, who, { delta: structuredClone(d), missing: false });
      if (!who.level) delete rec.level;
      bringGoods(s, rec, u, ctx, ev);
      ev.push({ type: 'campaign', change: 'updated', module: rec.alias, title: rec.title, text: `${rec.title} is now edition ${rec.version} in this campaign.` });
      return;
    }
    if (a.remove !== undefined) {
      const rec = moduleOf(s, a.remove) ?? fail('No such module in this campaign.'), alias = rec.alias, mine = (v) => typeof v === 'string' && v.startsWith(`${alias}/`);
      const used = rec.status !== 'added' || Object.keys(rec.staged).length || rec.entered.length || rec.opened.length || Object.keys(rec.delta.maps).length || Object.keys(rec.delta.prep).length || c.current === alias
        || (s.handouts ?? []).some((h) => mine(h.from))
        // A module's store that was shown or traded at, or a store of the DM's own made from its market, is use too.
        || (s.shops ?? []).some((x) => (mine(x.from?.module) ? x.shown !== 'none' || s.shopAlias?.includes(x.id) || Object.keys(x.overrides).length || x.quotes.length || x.joint.length : mine(x.from?.market)))
        || mine(s.scene?.from) || mine(s.map?.from) || Object.values(s.entities).some((e) => mine(e.enc));
      !used || fail(`${rec.title} has been used at this table: retire it instead.`);
      delete c.modules[alias];
      c.order = c.order.filter((x) => x !== alias);
      if (s.shops?.some((x) => mine(x.from?.module))) s.shops = s.shops.filter((x) => !mine(x.from?.module));
      if (s.markets?.some((x) => mine(x.id))) s.markets = s.markets.filter((x) => !mine(x.id));
      ev.push({ type: 'campaign', change: 'removed', module: alias, title: rec.title, text: `${rec.title} was removed from the campaign.` });
      return;
    }
    const rec = moduleOf(s, a.missing) ?? fail('No such module in this campaign.');
    typeof a.value === 'boolean' || fail('`value` is true or false.');
    rec.missing !== a.value || fail(a.value ? `${rec.title} is already marked missing.` : `${rec.title} is not marked missing.`);
    rec.missing = a.value;
    ev.push({ type: 'campaign', change: a.value ? 'missing' : 'found', module: rec.alias, title: rec.title, text: a.value ? `${rec.title} is not on this table; add it again.` : `${rec.title} is on this table again.` });
  },
  // { type: 'stage', encounter: 'alias/id', creatures, name?, map?, again? } places an encounter of a module (Decision 3);
  // { type: 'stage', begin: alias, ... } takes the party to a module (Decision 11; `begin`, above);
  // { type: 'stage', forget: 'alias/map' } lets go of how a left map was kept (`forget`, above). The DM's; one undo step.
  stage(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can stage a module\'s encounters.');
    if (a.forget !== undefined) { (a.begin === undefined && a.encounter === undefined) || fail('Say one thing to stage: an encounter, begin, or forget.'); return forget(s, a, ev); }
    if (a.begin !== undefined) return begin(s, a, ctx, ev);
    stageEncounter(s, a, ev);
  },
  // { type: 'prep', module: alias, item: 'section/id', set?: { field: value | null }, removed?: true | false }: the DM's edit, in play, of an item a
  // module prepared (Decision 11, "Deltas"), kept in the module's `delta.prep`. A field set to null goes back to the module's; `removed: false`
  // brings back an item taken out. Only what PREP_FIELDS lists may be changed. The engine does not hold the module, so it does not know
  // whether the item is in it: the table checks that against its copy, and an edition update rebases what is kept (adventure.js).
  prep(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can edit a module.');
    const rec = moduleOf(s, a.module) ?? fail('No such module in this campaign.');
    usable(rec, false);
    const [section, id, more] = typeof a.item === 'string' ? a.item.split('/') : [];
    (more === undefined && Object.hasOwn(PREP_FIELDS, section ?? '') && kebab(id)) || fail(`Name the item as section/id, the section one of ${Object.keys(PREP_FIELDS).join(', ')}.`);
    (a.set !== undefined || a.removed !== undefined) || fail('Say what to change: set, or removed.');
    a.set === undefined || isRec(a.set) || fail('`set` is { field: value }.');
    a.removed === undefined || typeof a.removed === 'boolean' || fail('`removed` is true or false.');
    const had = rec.delta.prep[a.item], next = { set: { ...(had?.set ?? {}) }, ...(had?.removed ? { removed: true } : {}) };
    for (const [f, v] of Object.entries(a.set ?? {})) {
      Object.hasOwn(PREP_FIELDS[section], f) || fail(`The ${f} of ${section} is not something the panel edits in this build.`);
      if (v === null) { delete next.set[f]; continue; }
      prepValueOk(section, f, v) || fail(Array.isArray(PREP_FIELDS[section][f]) ? `${f} can be ${PREP_FIELDS[section][f].join(' or ')}.` : `${f} is text of at most ${PREP_FIELDS[section][f]} letters.`);
      next.set[f] = v;
    }
    if (a.removed === true) next.removed = true; else if (a.removed === false) delete next.removed;
    if (!Object.keys(next.set).length) delete next.set;
    const empty = !next.set && !next.removed;
    JSON.stringify(had ?? null) !== JSON.stringify(empty ? null : next) || fail('That changes nothing.');
    empty || had || Object.keys(rec.delta.prep).length < CAMPAIGN_LIMITS.prep || fail(`A module holds at most ${CAMPAIGN_LIMITS.prep} edits.`);
    if (empty) delete rec.delta.prep[a.item]; else rec.delta.prep[a.item] = next;
    ev.push({ type: 'prepped', module: rec.alias, item: a.item });
  },
  // { type: 'retire', module: alias, back?: true }: a module leaves the campaign without anything of it going (Decision 11): its creatures,
  // handouts, scenes, the map in play, its deltas and its files stay; `stage` and `prep` on it are refused. `back: true` makes it active again.
  retire(s, a, ctx, ev) {
    ctx.role === 'dm' || fail('Only the DM can retire a module.');
    const rec = moduleOf(s, a.module) ?? fail('No such module in this campaign.');
    a.back === undefined || typeof a.back === 'boolean' || fail('`back` is true or false.');
    if (a.back === true) {
      rec.status === 'retired' || fail(`${rec.title} is not retired.`);
      rec.status = rec.begun === null ? 'added' : 'begun';
      rec.retired = null;
    } else {
      rec.status !== 'retired' || fail(`${rec.title} is retired already.`);
      rec.status = 'retired';
      rec.retired = s.clock ?? 0;
    }
    ev.push({ type: 'retired', module: rec.alias, title: rec.title, back: a.back === true });
  },
};
Object.assign(handlers, campaignHandlers);
