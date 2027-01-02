// The events a viewer may see, redacted: the allow list of event types and their field order, and the waiting question (`viewPrompt`) that
// an event of a question quotes. Part of view.js; it imports the other view modules, never view.js.
import { CONTENT } from './content/index.js';
import { byHour } from './daylight.js';
import { col, parse } from './grid.js';
import { conditionDef, UNSEEN_HELP } from './modifiers.js';
import { regionAt, under, unseenCreature } from './space.js';
import { aloftIn, nameSent, seenName, sightRule, withPartyView } from './vision.js';
import { objectDef, plainName } from './walls.js';
import { playerShop } from './shopids.js';
import { playerConclusion } from './rewards.js';
import { playerNode, playerPin } from './known.js';
import { ownerOf, pileOpen } from './engine.js';
import { classify, foeName, healthOf, isDM, pick, sorted, tiedOpen, turnBeforeUnseen, unseenTurns } from './view-seen.js';
import { shownMap } from './view-map.js';
import { WHY_PLAIN, seenOn, viewZones, zoneLevel } from './view-zones.js';
import { nodeIn, offWatcher, partyParked } from './view-places.js';

// May a player be told the `weapon` and `use` of an attack by a creature whose record they do not hold? Only where the attack's name already says it: the name carries the rules' own name of that weapon
// ("Longsword +1", "Longsword (two hands)"), or is "Unarmed Strike". A magic item with a name of its own ("Sun Blade", a longsword underneath) and a homebrew weapon keep their id to themselves.
function weaponTold(ev) {
  const id = ev.weapon;
  if (typeof id !== 'string' || typeof ev.name !== 'string') return false;
  const known = id === 'unarmed-strike' ? 'Unarmed Strike' : !id.startsWith('hb-') && Object.hasOwn(CONTENT.weapons, id) ? CONTENT.weapons[id].name : null;
  return known !== null && new RegExp(`(^|[^a-z])${known}([^a-z]|$)`, 'i').test(ev.name);
}

// An action waiting for a reaction to be answered (reactions.js; engine.js, apply), as this viewer
// may know of it. The player who controls the creature being asked gets the question:
// { n, reactor, trigger, options: [{ reaction, name, slots?, ac?, counts?, modes? }], by?, attack?, total?, ac?,
// crit?, spell?, feet?, target?, hit? } (answer with { type: 'react', prompt: n, take, slot? }). `by` is left out where
// the party cannot see who set it off. Every other player gets { waiting: true, who? }: the table
// waits, but not for what, nor what action is waiting; `who` is the creature choosing where `named` allows; and only when the party can
// perceive what set it off (its creature and the waiting action's actor are known to the party),
// so that a hidden creature's attack does not show itself by making the table wait. When the party
// cannot, the asked player still gets the question and every other player null; so it is for a question marked `hush` (#1514: asked by a strike at a wall panel players are not sent, engine/hitspells.js `strikeWall`). Nothing waits:
// null. The DM has the whole record in the state (`pending`) and gets it here too.
export function viewPrompt(state, viewer) {
  const p = state.pending;
  if (!p) return null;
  if (isDM(viewer)) return { n: p.n, ...structuredClone(p.ask), action: structuredClone(p.action) };
  if (p.ask?.kind === 'dice') return viewDicePrompt(state, viewer, p);
  const t = state.entities[p.ask.reactor];
  if (!t || typeof viewer?.userId !== 'string' || ownerOf(state, t) !== viewer.userId) {
    if (offWatcher(state, viewer) || p.ask?.hush || !perceived(state, p)) return null;
    return { waiting: true, ...(t && named(state, p, t) ? { who: t.id } : {}) };
  }
  const q = p.ask, out = { n: p.n, reactor: t.id, trigger: q.trigger, options: q.options.map((o) => ({ ...pick(o, ['reaction', 'name', 'slots', 'ac', 'kind', 'ends', 'free', 'counts', 'modes']), ...(typeof o.against === 'string' && classify(state, o.against) !== 'hidden' ? { against: o.against } : {}) })) };
  if (typeof q.by === 'string' && classify(state, q.by) !== 'hidden') out.by = q.by;
  // A choice after the creature's own hit (docs/specs/on-hit.md, Decision 6): the target only where the party knows of it.
  if (typeof q.target === 'string' && classify(state, q.target) !== 'hidden') out.target = q.target;
  if (q.moment !== undefined) out.moment = q.moment;
  // Whom an attack roll is at and whether it hits as it stands (#2338; engine/resolve.js `aimed`): what the roll's own `attack` event would tell its roller, and only where the party knows of the target.
  if (q.trigger === 'reroll' && out.target !== undefined && typeof q.hit === 'boolean') out.hit = q.hit;
  // The weapon or spell of that attack roll (#2343), where its target is told: of the player's own creature, so it says nothing of anyone else.
  if (q.trigger === 'reroll' && out.target !== undefined && typeof q.attack === 'string') out.attack = q.attack;
  // How far a creature falls (#1910): said where the engine put it in the question (the faller itself or one that sees it fall, onto a floor players are sent), and not if the faller named is one the party does not know of.
  if (q.trigger === 'fall' && Number.isInteger(q.feet) && q.feet > 0 && !(typeof q.by === 'string' && out.by === undefined)) out.feet = q.feet;
  // `dtype`: the damage type its own creature is taking (Superior Hunter's Defense).
  for (const k of [...(q.trigger === 'reroll' ? [] : ['attack']), 'total', 'ac', 'crit', 'spell', 'dtype', 'more', 'left', ...(q.trigger === 'reroll' ? ['roll', 'rolled', 'failed'] : []), ...(q.trigger === 'rolled' ? ['roll'] : []), ...(q.trigger === 'save' ? ['dc'] : [])]) if (q[k] !== undefined) out[k] = q[k];      // (`rolled`, docs/specs/prompts.md, stage P5: which kind of roll another creature made; its `total` and `ac` are in the question only where the roll's own event sends them to this player)
  return structuredClone(out);
}

// A question for dice (docs/specs/outside-dice.md, Decisions 4 and 6), as this viewer may know of it. The DM has the whole question (above), which never holds the die the game set aside
// (the game went back to before the action, seed and all). The player it is put to gets `{ n, kind: 'dice', roller, rollKind, label, parts, bonus, keep, crit, against?, cont?, sent?, sofar }`:
// the roll is their own creature's, whose faces they are sent anyway, so the question tells them nothing new; `against` only where the party knows of that creature; `sofar`, what the
// action had done before the roll, through `viewEvents` as any events are (the events of creatures the party does not know of are dropped); `sent: true` once their dice wait for the DM's
// word (never the faces back, and never another's). Answer with { type: 'roll', prompt: n, faces, from } or { type: 'roll', prompt: n, game: true }. If a lapse handed the question to
// the DM they get `{ n, kind: 'dice', roller, label, dm: true }` ("The DM will decide this roll"). Every other player gets `{ waiting: true, on: roller }` where the party can perceive
// what the table waits on and the roll is a party creature's, which they will be sent; where the roll is not, `{ waiting: true }`; and nothing at all for a question put to the DM about a
// creature of the DM's (a hidden creature's roll makes no table wait that a player can see), or where the party cannot perceive the waiting action.
function viewDicePrompt(state, viewer, p) {
  const q = p.ask, t = Object.hasOwn(state.entities, q.roller) ? state.entities[q.roller] : null, owner = t ? ownerOf(state, t) : null;
  if (!t || !owner) return null;                                   // the DM's own creature, asked of the DM (`everyone`): nobody else is told anything
  if (typeof viewer?.userId !== 'string' || owner !== viewer.userId) {
    if (offWatcher(state, viewer) || !perceived(state, p)) return null;
    return classify(state, t.id) === 'open' ? { waiting: true, on: t.id } : { waiting: true };
  }
  if (q.to !== viewer.userId) return { n: p.n, kind: 'dice', roller: t.id, label: q.label, dm: true };
  const out = { n: p.n, ...pick(q, ['kind', 'roller', 'rollKind', 'label', 'bonus', 'keep', 'crit', 'cont']), parts: q.parts.map((x) => pick(x, ['n', 'sides', 'name', 'neg'])),
    ...(typeof q.against === 'string' && classify(state, q.against) !== 'hidden' ? { against: q.against } : {}), ...(q.answer ? { sent: true } : {}),
    sofar: viewEvents(Array.isArray(q.sofar) ? q.sofar : [], state, viewer) };
  return structuredClone(out);
}

// Whether the others may be told who is choosing (#2338), where they are told the table waits at all: a player's creature of the party, which they are sent. Not one of the DM's (nor a hero nobody has
// claimed, whom the DM answers for; `open` is the party's alone, so a foe a player holds is not named), and not at a check or a secret save: the plain words then. What is being chosen is never told.
const named = (state, p, t) => !!ownerOf(state, t) && classify(state, t.id) === 'open' && p.ask.roll !== 'check' && p.action?.secret !== true;

// Whether the party can perceive what a waiting question was set off by: the creature that set it
// off and the creature whose action waits, where each is named, are not hidden from the party.
function perceived(state, p) {
  // A Legendary Resistance question (and a Heroic Inspiration reroll, #1312) is about the creature that rolled: a table that waits on a creature the party does not know of would tell of it.
  // `ask.of`: for a `harm` or `mend` of several (#2371), the one being dealt with when it was asked, in the place of `actor`. The others named say nothing of it.
  const who = [p.ask?.by, p.action?.actor ?? p.ask?.of, ...(p.ask?.trigger === 'save' || p.ask?.trigger === 'reroll' ? [p.ask.reactor] : []), ...(p.ask?.kind === 'dice' ? [p.ask.roller] : [])].filter((x) => typeof x === 'string');      // a question for dice is about its roller too (outside dice)
  return who.every((id) => classify(state, id) !== 'hidden');
}

// What a player is told of each trade event (docs/specs/shops.md, X5), when they are in its audience.
const TRADE_KEYS = {
  shopShown: ['type', 'shop', 'name'], shopHidden: ['type', 'shop'], shopChanged: ['type', 'shop'], shopClosed: ['type', 'shop', 'name'],
  goodsRevealed: ['type', 'shop', 'line', 'name', 'price', 'qty'],
  quoted: ['type', 'shop', 'for', 'line', 'item', 'name', 'price', 'was', 'sell', 'check', 'withdrawn'],
  bought: ['type', 'shop', 'id', 'line', 'name', 'qty', 'price', 'paid', 'change', 'joint', 'payers'],
  sold: ['type', 'shop', 'id', 'item', 'name', 'qty', 'price'],
  took: ['type', 'shop', 'id', 'line', 'name', 'qty', 'coins', 'split', 'each', 'left'],
  jointOpened: ['type', 'shop', 'joint', 'line', 'name', 'qty', 'price', 'buyer'],
  pledged: ['type', 'shop', 'joint', 'who', 'share'],
  jointEnded: ['type', 'shop', 'joint', 'why'],
};

// Event types a player receives unchanged. A type not named in this file is dropped.
const AS_IS = new Set(['hpRolled', 'hpRerolled', 'moved', 'stood', 'std', 'help', 'note', 'down', 'died', 'claimed', 'released',
  'rest', 'restClosed', 'time', 'encounterEnd', 'spawned', 'placed', 'deathSave', 'revealed', 'map', 'region', 'fell', 'speed', 'size', 'edited', 'follow', 'followAsked', 'marchingOrder', 'light', 'hid', 'remains',
  'xp', 'levelReady', 'conclusionSkipped']);   // XP and levels are only ever a party character's; a skip says nothing but that

export function viewEvents(events, state, viewer) {
  if (isDM(viewer)) return events;
  // A player whose characters are in another place, with the table rule `watching: 'off'`, is told the table's out-of-character talk and what is shown
  // to them, and nothing of the place in play.
  return withPartyView(state, () => viewEventsFor(events, state, viewer));
}

function viewEventsFor(events, state, viewer) {
  return inOrder(viewEventsOf(offWatcher(state, viewer) ? events.filter((ev) => (ev?.type === 'say' && (ev.as === null || (ev.far === true && Array.isArray(ev.to) && typeof viewer?.userId === 'string' && ev.to.includes(viewer.userId)))) || ev?.type === 'handoutShown') : events, state, viewer));
}

// A tide's step (tides.js `stepTides`: `{ type: 'water', tide, level, surface, by, keys, cells }`) as a player may be told of it (#1887): only that the water they can see moved, and by how much, signed
// in feet (up is positive): `{ type: 'water', by }`. Never which tide (its id counts the tides the party has not seen), which level, how many cells, which cells or where it stands. It is told if any
// of the cells the step changed (`keys`) is one the party is sent, on the level the event names, and what is told is what the step really moved (a short last step is a short `by`). The DM's setting or
// stopping of a tide and a plain change of the water carry no `keys` and are not told. Where the party is sent none of the changed cells, nothing is said, not even that something moved.
function tideStep(state, ev) {
  if (ev.stop || ev.set || !Number.isInteger(ev.by) || ev.by === 0 || !Array.isArray(ev.keys) || typeof ev.level !== 'string') return 0;
  return ev.keys.some((k) => {
    if (typeof k !== 'string' || !/^-?\d+,-?\d+$/.test(k)) return false;
    const [q, r] = k.split(',').map(Number);
    return seenOn(state, ev.level, { q, r });
  }) ? ev.by : 0;
}

// Is any place lit by the hour (daylight.js) one the players are sent, in view or remembered? `lightBand` is told only then: that a yard they have not found is outdoors is not theirs to know.
function sentOutdoors(state) {
  const map = state.map;
  return shownMap(state).doc.levels.some((l) => {
    const level = map.levels.find((x) => x.id === l.id), whole = byHour(level);
    if (!whole && !map.regions.some((r) => r.level === l.id && byHour(r))) return false;
    return Object.keys(l.tiles).some((k) => { const r = regionAt(map, l.id, parse(k)); return byHour(r) || (whole && r?.light === undefined); });
  });
}

const inOrder = (evs) => evs.map(sorted);

function viewEventsOf(events, state, viewer) {
  // The faces of a damage, healing or Temporary Hit Points roll (docs/specs/dice.md) go with the
  // event only where the player has the number they add up to: always if one of theirs rolled
  // them (with `rolled`, what the dice made before halving or Resistance); otherwise only if the
  // faces and bonus make exactly the amount they are told. `by` is never sent.
  const facesFor = (ev) => {
    if (!ev.dice) return {};
    const ours = ev.by !== undefined && ev.by !== null && cls(ev.by) === 'open';
    // `outside` (docs/specs/outside-dice.md, Decision 6): that the faces were entered, how and by whom, or that the game's dice were taken or lapsed to; with the faces of a party creature's roll, and never for another's.
    if (ours) return { dice: structuredClone(ev.dice), bonus: ev.bonus, ...(ev.rolled !== undefined ? { rolled: ev.rolled } : {}), ...(ev.outside ? { outside: structuredClone(ev.outside) } : {}) };
    return ev.rolled === undefined ? { dice: structuredClone(ev.dice), bonus: ev.bonus } : {};
  };
  // A record entry names the creatures the party did not know of when it happened (`unseen`, from
  // apply()): they stay unknown in it, whatever is known of them now. `unseen` itself is never sent.
  let was = null;
  // A companion that vanished in these events is gone from the state, but what happened to it on the way (the
  // damage, its death, what it left) is told as it would have been had it stayed: the party's own as Open, one
  // the party could see as Seen (the engine marks `vanished` with `party` and `seen` just before it goes), any
  // other not at all (review of #313, M2).
  const gone = new Map();
  // A familiar that went to its master's pocket dimension (stage C5c) is gone from the map in the same way.
  const GONE = ['vanished', 'removed', 'pocketed'];
  for (const e of events) if (GONE.includes(e?.type) && e.seen === true && !Object.hasOwn(state.entities, e.id)) gone.set(e.id, e.party === true ? 'open' : 'seen');
  // One of the party that went to a place that is not in play while the table stayed (a Teleport out of a fight that goes on, engine/teleports.js) is not in the state's creatures either: what it did as it went is told as its own.
  for (const e of events) if (e?.type === 'arrived' && Array.isArray(e.ids)) for (const id of e.ids) if (typeof id === 'string' && !Object.hasOwn(state.entities, id) && partyParked(state, id)) gone.set(id, 'open');
  // The names a creature goes by, to tell whether words name it: from the state, or from the event that took it away.
  const namesOf = (id) => {
    const x = Object.hasOwn(state.entities, id) ? state.entities[id] : null;
    if (x) return [x.name, seenName(x)];
    const g = events.find((e) => GONE.includes(e?.type) && e.id === id);
    return g?.name ? [g.name] : [];
  };
  // An event that names a homebrew creature of the party carries a stamp (`hb`, engine.js): who ran each such creature when it happened.
  // A creature the viewer did not run is told as a foe they can see, whatever it is now (gone, or out of its form): no dice, DC, check or
  // hand-applied action text of it. The stamp is read from the event being told, and is never sent.
  const theirs = (id) => { const hb = out.ev?.hb; return !!hb && Object.hasOwn(hb, id) && !(typeof viewer?.userId === 'string' && hb[id] === viewer.userId); };
  const runs = (id) => { const hb = out.ev?.hb; return !!hb && typeof viewer?.userId === 'string' && hb[id] === viewer.userId; };      // the stamp says the viewer ran it
  const cls = (id) => {
    if (was?.includes(id)) return 'hidden';
    const c = gone.get(id) ?? classify(state, id);
    return theirs(id) && c !== 'hidden' ? 'seen' : c;      // no more told than a foe they can see; one they could not see stays unseen
  };
  // A copy of an order entry or a `joined` of one of theirs, with `after` only where its master is theirs too.
  const afterOpen = (o) => { const { after, before, ...rest } = o; return { ...rest, ...tiedOpen({ after, before }, (id) => cls(id) === 'open') }; };
  const sm = shownMap(state), byRule = sightRule(state) !== 'rooms';
  // The name a line gives a thing on the map, as players are told it (#1749, vision.js `nameSent`): a door's own name only once the rooms on both sides of it are shown, else its kind's, as on the map they are sent.
  // An event stamped `unnamed` (engine/world.js `unnamedNow`, #2102, 5) keeps the kind's name it was told by when it happened, so a door has one name in all the lines of a try, whatever the try revealed. A bracketed
  // note to the DM in a name is never told (walls.js `plainName`).
  const told = (o, name) => (o && name === o.name ? (out.ev?.unnamed || !nameSent(state.map, o) ? objectDef(o).name : plainName(o, name)) : name);
  // Cells named by an area, only where they are sent, under every rule (under `rooms` too, DEBT
  // P26: an area reaching into a region not yet revealed does not show its cells there).
  const hexesOf = (hs) => (!hs ? hs : hs.filter((h) => sm.cols.has(col(h))).map((h) => ({ q: h.q, r: h.r })));
  let zonesMemo = null;
  const zonesNow = () => (zonesMemo ??= viewZones(state));
  const kept = [];
  // Timeline entries are events with the in-world time `t` added; the time survives redaction.
  const out = { push(e) { delete e.unseen; delete e.hb; delete e.unnamed; if (Array.isArray(e.why) && e.why.includes(UNSEEN_HELP)) e.why = e.why.filter((w) => w !== UNSEEN_HELP); if (this.ev.t !== undefined) e.t = this.ev.t; kept.push(e); }, ev: null };
  let lastTurnHidden = null;               // whether the last turn in this list was unseen (null: none yet)
  let casterOpen = false;                  // whether the one who cast the spell (or used the action) that the following saves answer is theirs
  for (const ev of events) {
    out.ev = ev;
    // The DM's alone (`hush`): what was spent to turn a secret save (engine/dm.js `save`), and what the attack roll of a strike at a wall panel players are not sent ended (#1495; engine/hitspells.js `wallHush`:
    // Sanctuary's `effectEnd` names no actor and says "made an attack roll"). The state is not hushed: an effect of theirs that ended so is gone from `effects` (view-zones.js), with no event.
    if (ev.hush) continue;
    was = Array.isArray(ev.unseen) ? ev.unseen : null;
    if (ev.type === 'cast' || ev.type === 'act' || ev.type === 'attack' || ev.type === 'strikeOption') casterOpen = cls(ev.actor) === 'open';      // a save on a hit or a Shove answers the attacker: told the DC if the attacker is theirs, as said at the event that began it (a stamp is read there)
    if (ev.type === 'turn') {
      const hidden = cls(ev.id) === 'hidden', before = lastTurnHidden ?? turnBeforeUnseen(state, ev);
      lastTurnHidden = hidden;
      if (!hidden) { out.push(pick(ev, ['type', 'id', 'round'])); continue; }
      // Something moves where they cannot see: once for a run of such turns, and never who.
      if (unseenTurns(state) === 'say' && !before) out.push({ type: 'turn', round: ev.round, someone: true });
      continue;
    }
    // The DM skipped a player's turn (engine/attacks.js `endTurn`, #1770): told as its `turn` is, by the name the party knows it by; a creature the party does not know of is not named, and nothing is said.
    if (ev.type === 'skipped') { if (cls(ev.id) !== 'hidden') out.push(pick(ev, ['type', 'id', 'round'])); continue; }
    if (ev.type === 'encounterStart' || ev.type === 'encounterEnd') lastTurnHidden = false;
    // A companion left the map (docs/specs/companions.md, Decision 4). It is gone from the state, so the engine
    // said on the event whether the party knew of it then (`seen`) and whether it was theirs (`party`): told as
    // any creature that disappears, and why and what it was called only for one of theirs.
    if (ev.type === 'vanished') {
      if (ev.seen === true && !was?.includes(ev.id)) out.push({ type: 'vanished', id: ev.id, ...(ev.party === true ? pick(ev, ['name', 'why']) : {}) });
      continue;
    }
    // The `banish` note (Banishment): that a creature the party knew of just before went to a demiplane, in the words the engine gave it (the name it is known by, not its own), and not whom it is
    // (`who`, which is why the note is not caught by the creatures the party cannot know of: the creature is out of the state's reach now). It says nothing of one the party did not know. Its other events
    // (the save, the condition) are those of a creature now unknown, and are left out as any such creature's are.
    if (ev.type === 'note' && ev.banish === true) {
      if (ev.seen === true) out.push(pick(ev, ['type', 'text']));
      continue;
    }
    // A familiar dismissed to its master's pocket dimension (Decision 10; stage C5c), also gone from the state: to players
    // who know of the master, where it went; to those who only saw it, that it disappeared, as any creature that vanishes.
    if (ev.type === 'pocketed') {
      if (ev.seen === true && !was?.includes(ev.id)) out.push(ev.party === true && cls(ev.by) === 'open' ? pick(ev, ['type', 'id', 'by', 'name']) : { type: 'vanished', id: ev.id });
      continue;
    }
    // A familiar takes a new form (Find Familiar cast again, `one: 'reform'`): the party's own only. One in the pocket
    // dimension is not in the state, but the party's pocket is in their master's record.
    if (ev.type === 'reformed') {
      if (cls(ev.by) === 'open' && !theirs(ev.id) && (ev.pocket === true || cls(ev.id) === 'open')) out.push(pick(ev, ['type', 'id', 'by', 'form', 'name', 'pocket']));
      continue;
    }
    if ([ev.id, ev.actor, ev.target].some((id) => id !== undefined && id !== null && cls(id) === 'hidden')) continue;      // a null actor is a thing on the map, not a creature

    switch (ev.type) {
      case 'renamed':                                  // the DM's alone (#2138): it holds the creature's old name, which may be its kind. Players are sent the new name with the creature, and nothing says it changed
        break;
      case 'attack': {
        const targetOpen = cls(ev.target) === 'open';
        if (cls(ev.actor) === 'open') {
          const e = structuredClone(ev);
          if (!targetOpen) delete e.ac;
          out.push(e);
        } else {
          out.push(pick(ev, ['type', 'actor', 'target', 'name', ...(weaponTold(ev) ? ['weapon', 'use'] : []), 'hit', 'crit', 'mode', 'why', 'opportunity', 'cover', 'ward', ...(targetOpen ? ['ac'] : [])]));      // `ward`: the reaction that turned a hit (#1910), sent with the `reaction` event the same creature's is told as; the attack is not sent where either creature is hidden
        }
        break;
      }
      // A character's spells changed after a rest or at a level, or put right by the DM (engine/characters.js): the party's own only, whose sheet every player is sent.
      case 'respell':
      case 'corrected':
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'name', 'after', 'changes', 'done', 'text']));
        break;
      case 'strikeOption':                             // a Grapple or Shove option of an Unarmed Strike: seen as the attack between the same two would be
        out.push(pick(ev, ['type', 'actor', 'target', 'option', 'shove']));
        break;
      case 'damage':
      case 'heal': {
        const e = { ...pick(ev, ['type', 'target', 'amount', 'dtype', 'from', 'note', 'hp']), ...facesFor(ev) };
        if (cls(ev.target) === 'seen') {
          const t = state.entities[ev.target];
          e.hp = ev.hp > 0 ? 1 : 0;
          // One that has since vanished: only that it went down, never how near it was to half its Hit Points.
          if (t) e.health = healthOf(t); else if (!(ev.hp > 0)) e.health = events.some((x) => x?.type === 'died' && x.id === ev.target) ? 'dead' : 'down';
        }
        out.push(e);
        break;
      }
      case 'save': {
        // A save the DM called for (`called`): told in full of a creature of theirs, with the DC and the outcome only if it is not `secret`;
        // of any other, only the outcome and the DC, and not at all if secret. Never a monster's modifiers.
        if (ev.called) {
          if (cls(ev.id) === 'open') {
            const e = structuredClone(ev);
            delete e.resisted;                           // Legendary Resistance spent on it (engine/rolls.js): sent as the success it is, never as that (docs/specs/legendary.md, Decision 9)
            if (e.secret) { delete e.dc; delete e.success; delete e.reroll; delete e.rescued; }
            out.push(e);
          } else if (cls(ev.id) !== 'hidden' && !ev.secret) out.push(pick(ev, ['type', 'id', 'abil', 'dc', 'success', 'called']));
          break;
        }
        // A save names the creature whose DC it is (`src`, only a homebrew one: the DC is a number of its block): told to the player who runs
        // it and to no other, whoever the target is. Any other save: the target's own, or the caster of the step it follows, as ever.
        const told = ev.src !== undefined ? runs(ev.src) : null;
        if (cls(ev.id) === 'open') {
          const e = structuredClone(ev);
          delete e.resisted;                             // as above
          const fixed = e.dcBy === null;      // the DC is no creature's (DEBT T366: a number its spell's data fixes, effects.js `saveBy`; a part marked so, durations.js `savedBy`): sent whoever the caster is, below
          if (e.by !== undefined && cls(e.by) === 'hidden') { delete e.by; if (told !== true && !fixed) delete e.dc; }      // the DC is the hidden creature's own number: two such creatures would be told apart by it (DEBT T332). A creature gone from the game is named by `by` too (#1615: durations.js `savedBy`) and reads as hidden, but the player who runs it (a homebrew creature's `src`) is still told its DC
          // ... unless the DC is no creature's (`dcBy: null`): that is sent, and to every player, not only to the one who runs a homebrew caster (`src`): a fixed DC is not a number of its block, and withholding it
          // would tell a homebrew caster from an SRD one (review of #1637). The mark is the DM's, never sent: a player is told the same of a caster known, hidden or gone.
          delete e.dcBy;
          if (told === false && !fixed) delete e.dc;
          if (e.src !== undefined && cls(e.src) === 'hidden') delete e.src;
          out.push(e);
        } else out.push(pick(ev, ['type', 'id', 'abil', 'success', ...((told ?? (casterOpen && !(ev.by !== undefined && cls(ev.by) === 'hidden'))) ? ['dc'] : [])]));
        break;
      }
      case 'reaction':                                 // a creature took a Reaction: who, what, and against whom, as anyone watching would see
        // A familiar's Reaction attack and its master's Resistance for it (companions.md, C9c) say that a creature has a familiar and
        // what it gives it: for a creature not of the party they are told as a Reaction taken, and no more (review of #467, 3).
        if ((ev.trigger === 'familiarDamaged' || ev.trigger === 'forgo') && state.entities[ev.id]?.side !== 'party') { out.push(pick(ev, ['type', 'id'])); break; }
        out.push({ ...pick(ev, ['type', 'id', 'reaction', 'name', 'trigger']),
          ...(ev.against !== undefined && cls(ev.against) !== 'hidden' ? { against: ev.against } : {}),
          ...(ev.amount !== undefined && cls(ev.id) === 'open' ? { amount: ev.amount, ...facesFor(ev) } : {}) });
        break;
      // A zone rolled to a new place (Flaming Sphere, a Conjure Animals pack), where the zone is one they are sent: from and to, as far as they are cells
      // that are sent; who moved it only where they know of them; the creature it rolled into only where they know of it. A zone they are not sent
      // is not told of. Its own id, as `effects` names it.
      case 'zoneMoved': {
        const zone = zonesNow().get(ev.fx);
        if (!zone) break;
        // Both ends are judged on the zone's level as it is now (#1306): the event carries no height. Where that cannot be read, by column.
        const fx = (state.effects ?? []).find((x) => x.id === ev.fx), lvl = fx?.zone ? zoneLevel(state, fx.zone.follows ? state.entities[fx.zone.follows]?.pos : fx.zone.origin) : undefined;
        const at = (h) => h && typeof h.q === 'number' && typeof h.r === 'number' && seenOn(state, lvl, h) ? { q: h.q, r: h.r } : undefined;
        const from = at(ev.from), to = at(ev.to);
        if (!from && !to) break;
        out.push({ type: ev.type, fx: zone.id, name: ev.name, ...(from ? { from } : {}), ...(to ? { to } : {}),
          ...(ev.by !== undefined && cls(ev.by) !== 'hidden' ? { by: ev.by } : {}), ...(ev.met !== undefined && cls(ev.met) !== 'hidden' ? { met: ev.met } : {}) });
        break;
      }
      case 'cast':
        out.push({ ...pick(ev, ['type', 'actor', 'spell', 'name', 'slot', 'reaction', 'item']),
          hexes: hexesOf(ev.hexes),
          targets: (ev.targets || []).filter((id) => cls(id) !== 'hidden') });
        break;
      case 'act':                                      // a creature used one of its actions: its name and where, never its numbers
        out.push({ ...pick(ev, ['type', 'actor', 'name']),
          hexes: ev.hexes ? hexesOf(ev.hexes) : null,
          targets: (ev.targets || []).filter((id) => cls(id) !== 'hidden') });
        break;
      case 'legendary':                                // a legendary creature took an option (engine/legendary.js): who and the option's name, as `act`; never `after` (whose turn it followed)
        out.push(pick(ev, ['type', 'actor', 'name']));
        break;
      case 'encounterStart':
        out.push({ type: ev.type, ...(ev.fight !== undefined && { fight: ev.fight, where: ev.where }), center: ev.center, radius: ev.radius,
          order: ev.order.filter((o) => cls(o.id) !== 'hidden').map((o) => (cls(o.id) === 'open' ? afterOpen(o) : { id: o.id })) });
        break;
      case 'formation':                                // how the party walks: only ever party members' places, and only theirs are sent
        out.push({ ...pick(ev, ['type', 'id', 'shape']), ...(ev.slots ? { slots: Object.fromEntries(Object.entries(ev.slots).filter(([id]) => cls(id) === 'open').map(([id, v]) => [id, { ...v }])) } : {}) });
        break;
      // A creature summoned (docs/specs/companions.md, Decision 10; stage C3): to players who do not know of its
      // master, exactly what a creature the DM adds gives them (`spawned { id }`), so nothing says it has a master;
      // to those who do, who summoned it and what kind of companion it is, and the lasting effect that keeps it
      // only for one of their own (a foe's effect is not theirs to see).
      case 'summoned': {
        const by = typeof ev.by === 'string' ? cls(ev.by) : 'hidden';
        // `t` first, where a record entry has it, as an entry passed on whole has it (the keys' order is the same too).
        out.push(by === 'hidden' ? { ...(ev.t !== undefined ? { t: ev.t } : {}), type: 'spawned', id: ev.id }
          : { type: 'summoned', id: ev.id, by: ev.by, kind: ev.kind, ...(by === 'open' && ev.fx !== undefined ? { fx: ev.fx } : {}) });
        break;
      }
      // A master's undead kept under its control for another 24 hours (Animate Dead, Create Undead; stage C5b): the
      // party's own only, as a bond is; a foe's control is mental and never told.
      case 'reasserted':
        if (cls(ev.id) === 'open' && cls(ev.by) === 'open') out.push(pick(ev, ['type', 'id', 'by', 'fx']));
        break;
      case 'joined':
        out.push(cls(ev.id) === 'open' ? afterOpen(ev) : { type: ev.type, id: ev.id });
        break;
      // A familiar back from the pocket dimension (stage C5c): to players who do not know of its master, exactly what a
      // creature the DM adds gives them (`spawned { id }`, as `summoned` is); to the party, who brought it back and where.
      case 'recalled': {
        const by = typeof ev.by === 'string' ? cls(ev.by) : 'hidden';
        out.push(by === 'open' ? structuredClone(pick(ev, ['type', 'id', 'by', 'at'])) : { ...(ev.t !== undefined ? { t: ev.t } : {}), type: 'spawned', id: ev.id });
        break;
      }
      // A touch spell delivered by the caster's familiar with its Reaction (stage C5c): the party's own only, as a bond is.
      case 'delivered':
        if (cls(ev.id) === 'open' && cls(ev.by) === 'open') out.push(pick(ev, ['type', 'id', 'by', 'spell']));
        break;
      case 'cond':
      case 'condEnd':                                  // gaining or losing a condition, if it is one you could see
        // A grapple's: who held it (`by`) only where they know of the grappler (docs/specs/grapple-shove.md, Decision 9).
        if (cls(ev.id) === 'open' || conditionDef(ev.cond)?.visible) { const e = pick(ev, ['type', 'id', 'cond', 'level', 'by', 'why']); if (e.by !== undefined && cls(e.by) === 'hidden') delete e.by; out.push(e); }
        break;
      case 'hold':
      case 'holdEnd':                                  // another grappler takes hold of a creature already Grappled, or one of two lets go: as the condition is seen
        if (conditionDef('grappled')?.visible || cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', ...(cls(ev.by) === 'hidden' ? [] : ['by']), 'why']));
        break;
      case 'effectStart':
      case 'effectEnd': {                              // a lasting effect that involves one of ours
        if (ev.help && typeof ev.source === 'string' && cls(ev.source) === 'hidden') break;      // the Help action of a creature they do not know of: nothing of it
        if (ev.hiddenGlyph) break;                     // a glyph the party does not know of (Glyph of Warding): nothing of its spell is told
        const targets = (ev.targets || []).filter((id) => cls(id) !== 'hidden');
        if (ev.kid && !targets.length) break;            // what a Symbol's Sphere put on a creature (engine/rolls.js `kid`): told only where the party knows of the creature, whoever cast it
        // Whose it was and why it ended (`why` names its caster: "Imp went down") only where they know of its caster.
        // Whose it was only where they know of its caster; why it ended, unless the words name a caster they do not
        // know of ("Imp went down"): then only that it ended (rounds 2 and 3 of the review of #313).
        // The same for a creature it was on that they do not know of ("Zorblax left"; review of #313, round 4, L1).
        const unknownCaster = typeof ev.source === 'string' && cls(ev.source) === 'hidden';
        const unknownIds = [...(unknownCaster ? [ev.source] : []), ...(ev.targets || []).filter((id) => typeof id === 'string' && cls(id) === 'hidden')];
        if (cls(ev.source) === 'open' || targets.some((id) => cls(id) === 'open')) {
          const e = { ...pick(ev, ['type', 'fx', 'name', 'conc', 'lasts', ...(unknownCaster ? [] : ['source']), ...(unknownIds.length ? [] : ['why'])]), targets };
          if (unknownCaster) delete e.fx;      // its number comes from the counter creatures share, and a zone's own id for them is not kept once it has ended
          // Judged from the words alone, never from whether the unknown creature is in `entities` (alive, dead or gone), which the words would tell (#1208):
          // only a reason the engine words without any creature (WHY_PLAIN) is kept; anything else is "it ended".
          // The caster's own ending ("<caster> ended it", `endEffect`) names only a caster the party knows of (#1345): it reads the same with a hidden target as with none.
          const casterEnded = !unknownCaster && typeof ev.source === 'string' && state.entities[ev.source]?.name !== undefined && ev.why === `${state.entities[ev.source].name} ended it`;
          if (unknownIds.length && ev.why !== undefined) e.why = WHY_PLAIN.has(ev.why) || casterEnded ? ev.why : 'it ended';
          // Keys in the event's own order whatever was withheld, so the bytes are not a tell (#748).
          const ordered = {};
          for (const k of [...Object.keys(ev), ...Object.keys(e)]) if (k in e && !(k in ordered)) ordered[k] = e[k];
          out.push(ordered);
        }
        break;
      }
      case 'form':                                     // a creature takes a shape or leaves it (Wild Shape): told where the creature is known
        if (cls(ev.id) !== 'hidden' && !theirs(ev.id)) out.push(pick(ev, ['type', 'id', 'form', 'name']));      // not for a creature in or out of a homebrew form that is not theirs
        break;
      // Bonds (docs/specs/companions.md, Decision 10): the party's own only, so players never learn that a
      // creature not of theirs belongs to another.
      case 'bonded':
        if (cls(ev.id) === 'open' && cls(ev.to) === 'open') out.push(pick(ev, ['type', 'id', 'to', 'kind', 'side']));
        break;
      case 'unbonded':
        if (cls(ev.id) === 'open') out.push({ ...pick(ev, ['type', 'id']), ...(ev.from !== undefined && cls(ev.from) === 'open' ? { from: ev.from } : {}) });
        break;
      case 'companion':
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'auto']));
        break;
      // Riding (stage C6a): plain to see, so told where players know of both the rider and its mount.
      case 'mounted':
        if (cls(ev.mount) !== 'hidden') out.push({ ...pick(ev, ['type', 'id', 'mount']), ...(cls(ev.id) === 'open' ? pick(ev, ['controlled']) : {}) });
        break;
      case 'dismounted':
        if (typeof ev.mount === 'string' && cls(ev.mount) !== 'hidden') out.push(structuredClone(pick(ev, ['type', 'id', 'mount', 'at', 'why', 'fell'])));
        break;
      case 'companionOrder':                           // a before or after choice (A1): the party's own only, as a bond is
        if (cls(ev.id) === 'open' && cls(ev.by) === 'open') out.push(pick(ev, ['type', 'id', 'by', 'order', 'next']));
        break;
      // A command (C5a): the party's own only. A foe's commands are mental and never told, nor that it gave one.
      case 'commanded':
        if (cls(ev.by) === 'open' && Array.isArray(ev.ids) && ev.ids.every((id) => cls(id) === 'open')) out.push(structuredClone(pick(ev, ['type', 'by', 'ids', 'order'])));
        break;
      // The prompt that a commanded creature's turn is its player's (A2): to that player alone. Also of a foe a party caster holds by a Dominate spell (#1703, DEBT T405 (3), (7); docs/specs/companions.md,
      // the Dominate amendment), where the party knows of it (one it does not know of was dropped above): the turn is the caster's player's by `ownerOf`, and the prompt says only what that player
      // brought about (the creature, its caster, the order the caster gave). Of a foe its words are made again from the name the party knows it by (`seenName`: a creature in a form is the Beast),
      // never the engine's, which use its own name. Nothing of it goes to any other player.
      case 'commandedTurn': {
        if (!(typeof viewer?.userId === 'string' && ev.to === viewer.userId && cls(ev.by) === 'open')) break;
        const c = cls(ev.id);
        if (c === 'open') out.push(pick(ev, ['type', 'id', 'by', 'order', 'text']));
        else if (c === 'seen' && Object.hasOwn(state.entities, ev.id) && Object.hasOwn(state.entities, ev.by)) out.push({ ...pick(ev, ['type', 'id', 'by', 'order']), text: `${seenName(state.entities[ev.id])} is yours this turn: ${state.entities[ev.by].name} commands it.` });
        break;
      }
      case 'concentration':
        if (cls(ev.id) === 'open') { const e = structuredClone(ev); delete e.resisted; out.push(e); }
        break;
      case 'tempHp':                                   // Temporary Hit Points gained or lost: hit points of a creature not theirs are private
        if (cls(ev.id) === 'open') {
          const e = structuredClone(ev);
          delete e.dice; delete e.bonus; delete e.rolled; delete e.by; delete e.outside;
          out.push({ ...e, ...facesFor(ev) });
        }
        break;
      case 'reactionAnswered':                         // (#2338) only that a player's time ran out, and only to that player, who was sent the question; any other answer is the DM's to be told
        if (ev.by === 'clock' && typeof viewer?.userId === 'string' && Object.hasOwn(state.entities, ev.id) && ownerOf(state, state.entities[ev.id]) === viewer.userId) out.push(pick(ev, ['type', 'id', 'by', 'trigger']));
        break;
      case 'reactionAsked':                            // a question about a reaction: to the player asked, never anyone else
        if (typeof viewer?.userId === 'string' && ev.to === viewer.userId) {
          const v = viewPrompt({ ...state, pending: { n: ev.n, ask: ev.ask } }, viewer);
          if (v && !v.waiting) out.push({ type: ev.type, id: ev.id, n: ev.n, ask: v });
        }
        break;
      // Outside dice (docs/specs/outside-dice.md, "Events"). The question: to the player it is put to, never anyone else, through `viewPrompt` as a reaction's is.
      case 'diceAsked':
        if (typeof viewer?.userId === 'string' && ev.to === viewer.userId) {
          const v = viewPrompt({ ...state, pending: { n: ev.n, ask: ev.ask } }, viewer);
          if (v && !v.waiting && !v.dm) out.push({ type: ev.type, id: ev.id, n: ev.n, ask: v, ...(ev.again ? { again: true } : {}) });
        }
        break;
      // That a roll was answered (how and by whom, never the faces: those come with the roll's own event) or lapsed, and which kinds a creature rolls outside: a party creature's only,
      // whose rolls the party is sent. A creature of the DM's that the DM rolls for by hand is told to nobody.
      case 'diceAnswered':
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'n', 'from', 'by', 'took', 'held']));
        break;
      case 'diceLapsed':
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'n', 'how']));
        break;
      case 'diceFrom':
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'kinds']));
        break;
      case 'countered':                                // a spell failed to Counterspell: whose, and by whom where known; which spell only if it was theirs
        out.push({ ...pick(ev, ['type', 'id']), ...(cls(ev.id) === 'open' ? pick(ev, ['spell', 'name']) : {}),
          ...(ev.by !== undefined && cls(ev.by) !== 'hidden' ? { by: ev.by } : {}) });
        break;
      case 'water': {                                  // a tide moved at the start of a round: told as a change of the water they can see, never its tide, level or place (tideStep)
        const by = tideStep(state, ev);
        if (by) out.push({ type: ev.type, by });
        break;
      }
      case 'lightBand':                                // dusk, night, dawn or day came where a place is lit by the hour
        if (sentOutdoors(state)) out.push(pick(ev, ['type', 'band']));
        break;
      case 'manual':                                   // what the DM must apply by hand
        // Everyone sees what a spell does when the engine cannot apply it. Notes about what
        // the engine left out of a spell it did apply are for the DM alone.
        // What a creature that is not one of theirs does by hand is the DM's to tell: a monster's
        // action text carries its numbers. A thing on the map (actor null) is not a creature.
        if (!ev.partial && (ev.actor === null || ev.actor === undefined || cls(ev.actor) === 'open')) out.push(pick(ev, ['type', 'actor', 'name', 'text']));
        break;
      case 'check':                                    // a check by one of ours: the roll, never the DC; the outcome only where it will show anyway
        if (cls(ev.id) === 'open') {
          const e = structuredClone(ev);
          // An escape from a grapple (Decision 9): the DC only when the grappler is the party's own; whose grapple, where they know of it.
          if (!(e.escape !== undefined && state.entities[e.escape]?.side === 'party')) delete e.dc;
          if (e.escape !== undefined && cls(e.escape) === 'hidden') e.escape = 'someone';
          if (e.secret) delete e.success;
          // A check made at a thing on the map (a lock picked, a door forced) says which in `what`: by the name players are told it (`told`). Which object it was is the DM's field.
          if (e.object !== undefined) { const o = state.map.objects.find((x) => x.id === e.object); if (o && typeof e.what === 'string' && typeof o.name === 'string' && e.what.endsWith(`: ${o.name}`)) e.what = `${e.what.slice(0, -o.name.length)}${told(o, o.name)}`; delete e.object; }
          out.push(e);
        } else if (ev.escape !== undefined) out.push({ ...pick(ev, ['type', 'id', 'skill', 'success']), escape: cls(ev.escape) === 'hidden' ? 'someone' : ev.escape });   // one they see tries to break free
        break;
      case 'noticed':
      case 'triggered':
      case 'object':                                   // something on the map changed state or went off, if they can see it
        // A push (`verb: 'moved'`, Thunderwave): only the ends of the move they see, as a creature's path is clipped. Seen start, unseen end: it is gone from view; the other way: it appears; neither: nothing.
        // The engine leaves an object in a hidden state where it is (engine/resolve.js `pushObjects`), so one is never sent here; a pile holding only what a creature they do not know of dropped is not.
        if (ev.verb === 'moved' && ev.from && ev.to) {
          const o = state.map.objects.find((x) => x.id === ev.object), a = seenOn(state, o?.level, ev.from), b = seenOn(state, o?.level, ev.to);   // the object's own level: it stays on it when pushed (engine/world.js `moveObject`)
          if (!o || !pileOpen(o) || (!a && !b)) break;
          const e = structuredClone(ev); delete e.seen;
          if (!a) delete e.from;
          if (!b) delete e.to;
          out.push(e);
          break;
        }
        // Under the los and light rules only while it is in view: one remembered is shown as it was.
        // A pile picked up to nothing is gone from the map; `seen` (the engine's) says the party could see it then,
        // so its lines still reach them, live or read from the record.
        if (sm.live ? sm.live.has(ev.object) : sm.doc.objects.some((o) => o.id === ev.object)) { const e = structuredClone(ev); delete e.seen; if (typeof e.name === 'string') e.name = told(state.map.objects.find((o) => o.id === ev.object), e.name); out.push(e); }
        else if (ev.type === 'object' && ev.seen && !state.map.objects.some((o) => o.id === ev.object)) { const e = structuredClone(ev); delete e.seen; out.push(e); }
        break;
      case 'fell': {                                   // a fall; through a map object (#2010) it names the object only where the object is sent (as `triggered` does) and the level only where players are sent that level
        const e = structuredClone(ev);
        const o = e.object === undefined ? null : state.map.objects.find((x) => x.id === e.object);
        const sent = !!o && (sm.live ? sm.live.has(e.object) : sm.doc.objects.some((x) => x.id === e.object));
        if (sent) e.name = told(o, e.name); else { delete e.object; delete e.name; }
        if (e.levelId !== undefined) { const lv = sm.doc.levels.find((l) => l.id === e.levelId); if (lv) e.level = lv.name; else delete e.level; delete e.levelId; }
        out.push(e);
        break;
      }
      case 'moved': {                                  // a creature not theirs is seen only where players may know of it: under los and light where it is in view, under the regions rule where it is not in a room not revealed
        // A step's level is read from its height (`under`: the surface it stands on, or the nearest below if it is in the air, as in a fall), so a path that changes level is cut step by step (#1304). A step with no height is judged by its column.
        if (byRule && cls(ev.id) !== 'open') {
          const e = structuredClone(ev);
          e.path = e.path.filter((h) => seenOn(state, h.z === undefined ? undefined : under(state.map, h)?.level.id, h));
          if (e.path.length) out.push(e);
        // Under the regions rule (#1506, DEBT T261 (1)): a creature not of the party that walks, or is pushed or pulled, out of a room not revealed is told of from where it comes out of it, so its
        // path says nothing of that room's floor. A step is judged as the creature itself is where it stands (space.js `unseenCreature`, with the step as its place): one on a surface players are not
        // sent is cut, and so is one in the air with no level they are sent under it; a flyer over, or level with, a loft not revealed is over the ground they are sent, as with no loft (a step cut
        // there would tell of the loft, packages/server/test/twin-brain-moves.test.js). A creature gone from the state is read as one that cannot fly. A step with no height is judged by its column
        // (`seenOn`). A creature of the party's side keeps its whole path, whoever runs it (its place is sent wherever it stands). A path with no step left is not told of, as under los and light;
        // one that was empty already goes out as it did.
        // Whether it can stay up is read from the state (vision.js `aloftIn`, as the engine's `aloft`: the Fly spell, a hold, a mount that flies; #1513, DEBT T210), once, as it is now: the view is
        // built from the state after the action, and what the creature had at each step of the path is not kept, so its flight at the time of the event is taken to be what it is now.
        } else if (!byRule && Array.isArray(ev.path) && (gone.get(ev.id) ?? classify(state, ev.id)) !== 'open') {
          const e = structuredClone(ev), all = e.path.length, who = Object.hasOwn(state.entities, ev.id) ? state.entities[ev.id] : null, flies = !!who && aloftIn(state, who);
          e.path = e.path.filter((h) => (h.z === undefined ? seenOn(state, undefined, h) : !unseenCreature(state.map, { ...(who ?? {}), pos: h }, flies)));
          if (e.path.length || !all) out.push(e);
        } else out.push(structuredClone(ev));
        break;
      }
      case 'unhidden': {                               // a creature stopped hiding; who found it, only if they know of the finder
        const e = pick(ev, ['type', 'id', 'why']);
        if (ev.by !== undefined && cls(ev.by) !== 'hidden') e.by = ev.by;
        out.push(e);
        break;
      }
      case 'chronicle':
        if (ev.public === true) out.push(structuredClone(pick(ev, ['type', 'title', 'text', 'tags', 'scene', 'fight', 'public'])));
        break;
      case 'conclusion': {                             // the published rewards, shaped as the player's card (rewards.js)
        const { id, ...shaped } = playerConclusion({ ...ev, id: ev.fight, published: true }, (f) => foeName(state, f));
        void id;
        out.push({ type: 'conclusion', ...shaped });
        break;
      }
      case 'gear':                                     // an item came or went, for a creature of theirs; who with, if they know of them
        // (E17: `pass`, `drop`, `pickup`); the pile, if they are sent it; whether an Attunement ended with it; how many it still carries (`left`, #2105: on the sheet they are sent).
        if (cls(ev.id) === 'open') out.push({ ...pick(ev, ['type', 'id', 'item', 'taken', 'why', 'key', 'pack', 'nameOnly', 'unattuned', 'left']), ...(ev.with !== undefined && cls(ev.with) !== 'hidden' ? { with: ev.with } : {}),
          ...(ev.object !== undefined && (ev.seen || sm.doc.objects.some((o) => o.id === ev.object)) ? { object: ev.object } : {}) });
        break;
      case 'item':                                     // a magic item used (E18): all of it for one of theirs; for another they see, what it used, never its charges
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'key', 'item', 'pack', 'use', 'level', 'target', 'charges', 'max', 'consumed']));
        else out.push(pick(ev, ['type', 'id', 'item', 'use', 'level', 'target', 'consumed']));
        break;
      case 'recharged':                                // an item's charges back at dawn (#284): a party creature's only
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'key', 'item', 'pack', 'gained', 'charges', 'max', 'dice', 'rolls']));
        break;
      case 'equip':                                    // a magic item put on or taken off, attuning chosen, an Attunement made or ended:
      case 'attuning':                                 // a party creature's, whose sheet the party is sent; never another's
      case 'attuned':
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'key', 'item', 'on', 'end', 'cleared', 'failed']));
        break;
      case 'shield':                                   // a Shield put away or taken up is seen by whoever sees the creature (a hidden one's event
        out.push(pick(ev, ev.id !== undefined && cls(ev.id) === 'open' ? ['type', 'id', 'on', 'key', 'item'] : ['type', 'id', 'on']));    // is dropped above); which item only for one of theirs
        break;
      case 'hands':                                    // a weapon drawn or stowed (docs/specs/hands.md, Decision 10): whoever sees the creature is told it did; what it holds, which weapon and what it cost only for one of theirs
        out.push(cls(ev.id) === 'open' ? pick(ev, ['type', 'id', 'hands', 'drew', 'stowed', 'dropped', 'picked', 'by', 'cause']) : { type: 'hands', id: ev.id, ...(ev.drew !== undefined ? { drew: true } : ev.stowed !== undefined ? { stowed: true } : ev.dropped !== undefined ? { dropped: true } : {}) });      // a fall drops what it held, and whoever sees it is told so, not which
        break;
      // Stepping away (E20): a party creature's only, as the table is told of its own. Of another creature
      // set aside by the DM nothing is said: players see its place in the order and what it does, as for any creature.
      case 'away':
      case 'back':
      case 'awayTurn':
      case 'turnMoved':
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'how', 'by', 'asked', 'to', 'keep', 'round', 'why']));
        break;
      case 'privateNote':                              // a note is between the two people it names, and the DM
        if (typeof viewer?.userId === 'string' && (ev.from === viewer.userId || ev.to === viewer.userId)) out.push(pick(ev, ['type', 'from', 'to', 'text']));
        break;
      case 'declined':                                 // the DM turned an offered character down (engine/characters.js, decline): the offering player is told, with the note; nobody else
        if (typeof viewer?.userId === 'string' && ev.user === viewer.userId) out.push(pick(ev, ['type', 'user', 'note']));
        break;
      case 'scoresRolled':                             // ability scores rolled (scores.js): the numbers are the roller's and the DM's; the others are told only that it happened
      case 'scoreRerolled':
        if (typeof viewer?.userId === 'string' && ev.by === viewer.userId) out.push(structuredClone(pick(ev, ev.type === 'scoresRolled' ? ['type', 'by', 'sets', 'at'] : ['type', 'by', 'index', 'from', 'to', 'stands', 'total', 'at'])));
        else out.push({ type: ev.type });
        break;
      case 'sceneStart':
      case 'sceneEdit':
      case 'sceneEnd':                                 // a scene began, was renamed or ended: its title, as everyone sees it
        if (ev.prep !== true) out.push(pick(ev, ['type', 'scene', 'title', 'why']));    // never one not open (scenes.js)
        break;
      case 'sceneNpc':                                 // someone came or left, or a name or face changed; not a change to the DM's notes
        if (ev.prep !== true && (ev.change !== 'edited' || ev.changed?.some((k) => k !== 'notes'))) out.push(pick(ev, ['type', 'scene', 'npc', 'name', 'change']));
        break;
      // A group came to a place of the world (docs/specs/travel.md; issue #650): told only where the place is one the players know (the id
      // they were given and the name the atlas gives it) and only of the creatures of the party they may know of; the pack's own id, the entry
      // and pin it arrived by and where it came from are never sent. A group none of whom they may know of, or a place they were not given, is no event.
      case 'arrived': {
        const at = typeof ev.node === 'string' ? playerNode(state, ev.node) : null;
        const ids = (Array.isArray(ev.ids) ? ev.ids : []).filter((id) => typeof id === 'string' && (cls(id) === 'open' || (!was?.includes(id) && partyParked(state, id))));
        // The pin's name, where the event was named by it (the end of a journey) and they were told of that pin; else the place's.
        const told = typeof ev.pin === 'string' && playerPin(state, ev.node, ev.pin) !== null && (nodeIn(state, ev.node)?.pins ?? []).some((p) => p?.id === ev.pin && p.name === ev.name);
        if (at && ids.length) out.push({ type: 'arrived', node: at, name: told ? ev.name : typeof nodeIn(state, ev.node)?.name === 'string' ? nodeIn(state, ev.node).name : 'A place', ids });
        break;
      }
      // A group went from pin to pin of a navigation map (W5): who of the party, to which pin, by the ids and name they were given, and the minutes, which the clock tells them anyway.
      // How the time was counted, the route and the pin it set out from are never sent.
      case 'jumped': {
        const node = typeof ev.node === 'string' ? playerNode(state, ev.node) : null, pin = node && typeof ev.pin === 'string' ? playerPin(state, ev.node, ev.pin) : null;
        const ids = (Array.isArray(ev.ids) ? ev.ids : []).filter((id) => typeof id === 'string' && (cls(id) === 'open' || (!was?.includes(id) && partyParked(state, id))));
        const its = pin ? (nodeIn(state, ev.node)?.pins ?? []).find((p) => p?.id === ev.pin)?.name : null;
        if (pin && ids.length) out.push({ type: 'jumped', node, pin, name: typeof its === 'string' ? its : 'A place', ids, minutes: ev.minutes });
        break;
      }
      // On a journey (W6): that the party set out, that time went by on the way and that the DM stopped them. The route, where it goes, how far, the pace's reasons and the DM's own notes are never in an event: a player reads
      // how far they are in the view's `journey`, where they know the route (view-places.js). An arrival is `arrived`.
      case 'journeyBegan': {
        const ids = (Array.isArray(ev.ids) ? ev.ids : []).filter((id) => typeof id === 'string' && (cls(id) === 'open' || (!was?.includes(id) && partyParked(state, id))));
        if (ids.length) out.push({ type: 'journeyBegan', ids, pace: ev.pace });
        break;
      }
      case 'journeyPace':
        out.push({ type: 'journeyPace', pace: ev.pace });
        break;
      case 'journeyed':
        out.push({ type: 'journeyed', minutes: ev.minutes });
        break;
      case 'encounterCheck':                           // a check of the route's table (W7): to the players only where the pack says it is rolled in the open, the roll and the row's words; never the table, its foes or that it stops them
        if (ev.open === true) out.push(pick(ev, ['type', 'roll', 'dice', 'text']));
        break;
      case 'journeyEnded':
        if (ev.how === 'stopped') out.push({ type: 'journeyEnded', how: 'stopped' });
        break;
      case 'ping':                                     // a spot pointed out: a cell the sender chose and their name, nothing of the game
        out.push(pick(ev, ['type', 'from', 'name', 'at']));
        break;
      case 'say': {                                    // what is said at the table, everyone hears
        // But a line said in character by a group in a place that is not in play is heard only by the players there (`to`, who they were).
        if (ev.far === true && !(typeof viewer?.userId === 'string' && Array.isArray(ev.to) && ev.to.includes(viewer.userId))) break;
        const at = ev.node !== undefined ? playerNode(state, ev.node) : null;      // where, as the id they were given; a place they were not given is not named
        out.push({ ...pick(ev, ['type', 'from', 'as', 'name', 'text', 'narration', 'scene', 'line']), ...(at ? { node: at } : {}) });
        break;
      }
      case 'checkAsked':                               // a request for a check is between the player who asked and the DM
        if (typeof viewer?.userId === 'string' && ev.by === viewer.userId) {
          const e = structuredClone(pick(ev, ['type', 'actor', 'skill', 'by', 'about']));
          if (e.about) { const alias = playerShop(state, e.about.shop); if (alias === null) break; e.about.shop = alias; }      // a shop as the id the player was given
          out.push(e);
        }
        break;
      // Shops (docs/specs/shops.md, Decision 3 and X5): each trade event carries the shop's audience when it happened (`to`, `except`;
      // engine/trade.js) and goes to a player in it alone, live or from the record, shaped from an allow list; the audience is never sent,
      // nor a haggle's DC, steps or roleplaying bonus, nor how a price was reached (a hand-set price is just the price).
      case 'shopShown': case 'shopHidden': case 'shopChanged': case 'shopClosed': case 'goodsRevealed': case 'quoted': case 'bought': case 'sold':
      case 'took': case 'jointOpened': case 'pledged': case 'jointEnded': {
        const u = viewer?.userId;
        const hears = (ev.to === 'all' || (Array.isArray(ev.to) && typeof u === 'string' && ev.to.includes(u))) && !(Array.isArray(ev.except) && typeof u === 'string' && ev.except.includes(u));
        const named = [ev.for, ev.buyer, ev.who, ...(Array.isArray(ev.split) ? ev.split : []), ...(Array.isArray(ev.payers) ? ev.payers.map((p) => p?.id) : [])].filter((x) => x !== undefined);
        if (!hears || named.some((id) => cls(id) === 'hidden')) break;
        const alias = playerShop(state, ev.shop);      // a shop is named by the id the player was given (shopids.js); one never given is not named
        if (alias === null) break;
        const e = structuredClone(pick(ev, TRADE_KEYS[ev.type]));
        e.shop = alias;
        // A joint purchase ended because its buyer's player is no longer shown the store says, to the others, only that it ended: who
        // is shown a store is the DM's business (review of #598, M2).
        if (e.type === 'jointEnded' && e.why === 'hidden') e.why = 'ended';
        out.push(e);
        break;
      }
      case 'burden':                                   // how heavily a hero is laden (R12): a party creature's, whose gear and purse the party is sent; never of another's homebrew hero
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'band', 'pounds', 'carry']));
        break;
      case 'inspired':                                 // Heroic Inspiration given or spent: a party creature's, which the party sees; a foe's is never told
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'on', 'why']));
        break;
      case 'coins':                                    // a purse changed: a party creature's, whose record the party is sent; never which shop
        if (cls(ev.id) === 'open') out.push(structuredClone(pick(ev, ['type', 'id', 'coins', 'why', 'given', 'taken', 'spell'])));
        break;
      case 'handoutShown':                             // that a handout was shown, to those it was shown to; never who else
        if (ev.to === 'all' || (Array.isArray(ev.to) && typeof viewer?.userId === 'string' && ev.to.includes(viewer.userId))) out.push(pick(ev, ['type', 'handout', 'title']));
        break;
      // A number about a creature (its Speed, a death save's roll) is not told of a homebrew creature that is not the viewer's.
      case 'speed':
      case 'deathSave':
        if (!theirs(ev.id)) out.push(structuredClone(pick(ev, ev.type === 'speed' ? ['type', 'id', 'mode', 'feet'] : ['type', 'id', 'roll', 'total', 'luck', 'rolls', 'mode', 'extra', 'dice', 'bonus', 's', 'f', 'dead', 'stable', 'hp'])));
        break;
      default:
        if (AS_IS.has(ev.type)) out.push(structuredClone(ev));
    }
  }
  // A creature is introduced before anything is said about it.
  was = null; out.ev = null;
  const intro = (e) => e.type === 'revealed' || (e.type === 'unhidden' && cls(e.id) !== 'open');       // one of theirs needs no introduction
  return [...kept.filter(intro), ...kept.filter((e) => !intro(e))];
}
