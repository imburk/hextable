// Views: what a given person at the table is allowed to know.
//
//   view(state, viewer)                -> a state safe to send to that viewer
//   viewEvents(events, state, viewer)  -> the events that viewer may see, redacted
//
// `viewer` is { role, userId }, the same shape apply() takes as ctx. The DM gets
// the state and events untouched. Everyone else gets a copy built field by field
// from allow lists, so anything not listed here is never sent: a field added to
// the game state later stays private until someone lists it.
//
// The engine never reads a view and never produces one. Design: docs/specs/hidden-information.md
import { HEX, boxOf, gridOf, col, parse, squareAround } from './grid.js';
import { conditionDef, visibleConditions } from './modifiers.js';
import { glyphKnown } from './durations.js';
import { DAMAGE_TYPES } from './content/schema.js';
import { FT, concealed, footprint, inArea, surfaces, under } from './space.js';
import { memoryOf, partyView, rememberedAs, seenName, sightRule, tileSent, withPartyView } from './vision.js';
import { lightAt, lightSources } from './sight.js';
import { shownTo } from './handouts.js';
import { playerShop } from './shopids.js';
import { playerConclusion } from './rewards.js';
import { barriers, clipWall, objectDef, objectHexes, objectSegment, reachOf, SQUARE_CLIP } from './walls.js';
import { hasWorld, knownOf, partyAt, playerEntry, playerNode, playerPin, playerRoute, sigilsOf, sigilText } from './known.js';
import { acNow, controllerOf, hbId, homebrewBlock, isPile, lineName, marketEnv, marketOfShop, openContents, ownerOf, pileOpen } from './engine.js';
import { buysOf, kindOf, listPrice } from './market.js';
import { isOwnName } from './todo.js';
import { SETTING_FIELDS, ZONE_AREA_FIELDS, ZONE_FIELDS, partyFields, sentFields } from './view-fields.js';

const isDM = (viewer) => viewer?.role === 'dm';

// How a viewer may know a creature: 'open' (full record), 'seen' (what you could
// tell by looking) or 'hidden' (not at all). A missing creature counts as hidden.
export function classify(state, id) {
  const e = Object.hasOwn(state.entities, id) ? state.entities[id] : undefined;
  if (!e) return 'hidden';
  if (e.side === 'party') return 'open';
  if (e.melded) return 'hidden';                             // merged with stone (Meld into Stone): known to nobody, as if it were not there
  if (concealed(state.map, e)) return 'hidden';             // hidden by the DM, hiding, or somewhere not yet seen
  // Under the los and light table rules, also any creature nobody in the party can see now.
  return sightRule(state) !== 'rooms' && !partyView(state).creatures.has(id) ? 'hidden' : 'seen';
}

export const healthOf = (e) =>
  e.dead ? 'dead' : e.hp <= 0 ? 'down' : e.hp <= e.maxHp / 2 ? 'bloodied' : 'healthy';
const seenHp = (e) => (!e.dead && e.hp > 0 ? 1 : 0);      // keeps up(e) true or false without the number


// A creature not of the party that has taken a form (Wild Shape) looks like the Beast and nothing
// else: its name, stat block and size are the Beast's, and neither its own name, its look, nor
// that it is in a form is sent. Players who saw it change were told so by the `form` event; the
// view does not remember for them. The party's own forms are in their open records.
const inForm = (e) => !!e.form && e.side !== 'party';
export { seenName };                              // vision.js: the Beast's name for such a creature

// Riding (docs/specs/companions.md, Decisions 8 and 10; stage C6a) is plain to see, so a creature players see shows
// what it rides and who rides it; but only where they know of the other one too. A ride's other fields (whether the
// rider controls the mount, the footprint it borrows) are the party's own, in their open records.
function rideSeen(state, e) {
  const out = {};
  if (typeof e.riding?.on === 'string' && classify(state, e.riding.on) !== 'hidden') out.riding = { on: e.riding.on };
  if (typeof e.rider === 'string' && classify(state, e.rider) !== 'hidden') out.rider = e.rider;
  return out;
}

// Grapples (docs/specs/grapple-shove.md, Decision 9): a creature in a player's view shows who holds it, `heldBy`, with a grappler
// the party does not know of as 'someone'. Only a hold has a grappler to name; a Grappled condition without holds shows as the
// condition alone.
function heldBy(state, e) {
  const holds = e.cond?.grappled?.holds;
  if (!Array.isArray(holds) || !holds.length) return {};
  return { heldBy: holds.map((h) => (classify(state, h.by) === 'hidden' ? 'someone' : h.by)) };
}
// A hold's escape DC is the party's own number only when its grappler is the party's: a monster's is a monster number, kept from
// players (hidden-information.md), as is its Disadvantage on escaping.
function holdsShown(state, rec) {
  for (const h of rec.cond?.grappled?.holds ?? []) {
    if (state.entities[h.by]?.side !== 'party') { delete h.escape; delete h.escapeDis; }
    if (classify(state, h.by) === 'hidden') { delete h.with; delete h.range; }       // a grappler the party does not know of is only "someone" (scrub renames `by`)
  }
}
// The Armor Class that applies now, where it is not the creature's own number (Mage Armor, Barkskin): `acNow`, and the names of what changed it, `acWhy`.
function acShown(state, e) {
  const { ac, why } = acNow(state, e);
  // A carried light is sent without the id of the lasting effect that keeps it (`fx`): that is the engine's bookkeeping.
  const light = e.light?.fx !== undefined ? { light: { bright: e.light.bright, dim: e.light.dim, ...(e.light.item ? { item: e.light.item } : {}) } } : {};
  return { ...(ac === e.ac ? {} : { acNow: ac, acWhy: why }), ...light };
}
// Its legendary uses left and the most it may spend, as engine/legendary.js reckons them (usesMax, usesLeft): the lair's number when it is marked in its lair.
const legendCount = (e) => { const max = (e.legend.lair && e.legendary.lair?.uses) || e.legendary.actions.uses; return { left: Math.max(0, max - (e.legend.acts ?? 0)), max }; };
function seenRecord(e, state) {
  const cond = {};
  for (const c of visibleConditions(e)) cond[c] = true;         // which conditions show is decided by their data
  const form = inForm(e);
  return {
    id: e.id, name: seenName(e), kind: form ? 'npc' : e.kind, side: e.side, tpl: form ? e.form.block : e.tpl, size: e.size,
    pos: { q: e.pos.q, r: e.pos.r, z: e.pos.z }, look: e.look && !form ? structuredClone(e.look) : undefined,
    dead: !!e.dead, hp: seenHp(e), health: healthOf(e), cond,
    ...(e.light ? { light: { bright: e.light.bright, dim: e.light.dim } } : {}),     // a carried light is plain to see
    ...(e.legend?.show === true && e.legendary?.actions?.uses ? { legend: legendCount(e) } : {}),     // the DM chose to show its legendary uses (docs/specs/legendary.md, Decision 9): the count, nothing else of `legend` or `legendary`
    ...(e.remains ? { remains: e.remains } : {}),                                    // a frozen statue or dust where it fell is plain to see
    ...(state ? rideSeen(state, e) : {}),
    ...(state ? heldBy(state, e) : {}),
  };
}

// ---------- a homebrew creature's block is its controller's alone (#457; docs/specs/homebrew.md) ----------
// The party sees as one, so every creature of the party is sent whole to every player. That is right for a creature of the standard
// rules, whose block every player may read. A homebrew monster's block is never sent to a player who does not run it. Of a summon or a
// familiar made from one, every other player is sent what a foe they can see is: `seenRecord`. Of a character in a homebrew Wild Shape
// form, they are sent the character itself as it is out of the form (its Hit Points, conditions and place are its own; SRD 5.2 keeps its
// Hit Points) and nothing the form gave it. What the events say of such a creature is settled by the stamp `hb` that `apply()` put on
// each event at the time (engine.js, `stampHomebrew`), never by the creature as it is now, when it may be gone or out of its form.
export { controllerOf, homebrewBlock };

// Is this creature the viewer's to run: the user `controllerOf` gives (its player, or its master's, up the bond).
export const controlledBy = (state, e, userId) => typeof userId === 'string' && userId !== '' && controllerOf(state, e) === userId;

// A character as it is out of its homebrew form, as the other players are sent it: the fields the form replaced are the character's own
// again (`form.kept`), and there is no `form`. Its size stays the form's: it is plain to see.
function unformed(e, rec) {
  const out = structuredClone(rec), { kept, absent } = e.form;
  for (const [k, v] of Object.entries(kept)) out[k] = structuredClone(v);
  for (const k of absent) delete out[k];
  delete out.form;
  out.size = rec.size;
  return out;
}

// A shared player's view `base` (`playerView(state)`, the same for every player) made this viewer's: every creature of the party that
// carries a homebrew block and is not theirs is sent as said above; it is left out of its master's pocket dimension; and in the fight it
// shows no initiative, Dexterity, or turn budget (a budget's `move` is its Speed), and the effect that keeps a form (named for it) is not
// sent. The DM's is the state itself. Returns `base` itself when nothing changes, which is every game with no homebrew creature in the
// party. Pure; `base` is not changed.
export function forViewer(base, state, viewer) {
  return placesView(homebrewView(base, state, viewer), state, viewer);
}
function homebrewView(base, state, viewer) {
  if (isDM(viewer)) return base;
  const uid = viewer?.userId, seen = new Set(), formed = new Set();
  let replaced = null;
  const put = (id, rec) => { (replaced ??= { ...base.entities })[id] = rec; };
  for (const [id, e] of Object.entries(state.entities)) {
    if (e.side !== 'party' || !base.entities[id]) continue;
    if (homebrewBlock(e) && !controlledBy(state, e, uid)) {
      if (e.form && !hbId(e.tpl)) { formed.add(id); put(id, unformed(e, base.entities[id])); }
      else { seen.add(id); put(id, seenRecord(e, state)); }
    } else if (e.pocket && typeof e.pocket === 'object') {
      // A familiar in its master's pocket dimension is in the master's record: not a homebrew one, to a player it is not theirs.
      const keep = Object.entries(e.pocket).filter(([, c]) => !(homebrewBlock(c) && !controlledBy(state, c, uid)));
      if (keep.length !== Object.keys(e.pocket).length) {
        const rec = structuredClone(base.entities[id]);
        rec.pocket = Object.fromEntries(keep.map(([k]) => [k, rec.pocket[k]]));
        put(id, rec);
      }
    }
  }
  // A lasting effect whose source is a homebrew creature that is not the viewer's: every number it carries is of that creature's block (a
  // Difficulty Class, a modifier's value or dice, Hit Points it raises), and none is sent, on a target of the party or any other. What is
  // left is what an effect of a creature they can only see would show: its name and what it is on, the conditions and what ends them. On a
  // target that is itself a homebrew creature of another player's, only a condition they could see by looking.
  // By the creature as it is now if it still carries the block, else by what the effect remembered of it (`hbSrc`: who ran it then), which
  // holds when the creature has left the map or its form has ended.
  const theirFx = (fx) => {
    const raw = (state.effects ?? []).find((x) => x.id === fx.id), src = state.entities[raw?.source];
    return src && homebrewBlock(src) ? !controlledBy(state, src, uid) : !!raw?.hbSrc && raw.hbSrc.by !== uid;
  };
  const NUMBERS = new Set(['value', 'dice', 'dc', 'hpMax', 'amount', 'bonus', 'perLevel', 'min', 'max']);
  const bare = (x) => (Array.isArray(x) ? x.map(bare) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !NUMBERS.has(k)).map(([k, v]) => [k, bare(v)])) : x);
  const cleaned = (fx) => ({ ...fx, parts: fx.parts.flatMap((q) => (seen.has(q.target)
    ? (q.cond && conditionDef(q.cond)?.visible ? [{ target: q.target, cond: q.cond, ...(q.ended ? { ended: true } : {}) }] : [])
    : [bare(q)])) });
  const sentWhole = base.effects?.some(theirFx);
  if (!replaced && !sentWhole) return base;
  const out = { ...base, entities: replaced ?? base.entities }, enc = base.encounter, held = (id) => seen.has(id) || formed.has(id);
  const form = (fx) => fx.parts.some((q) => q.form && formed.has(q.target));
  if (formed.size && base.effects?.some(form)) out.effects = base.effects.filter((fx) => !form(fx));
  if (sentWhole) out.effects = (out.effects ?? base.effects).map((fx) => (theirFx(fx) ? cleaned(fx) : fx));
  if (enc && (seen.size || formed.size)) {
    const active = state.encounter?.order[state.encounter.turn]?.id;
    out.encounter = { ...enc, order: enc.order.map((o) => (seen.has(o.id) ? { id: o.id } : formed.has(o.id) ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'dex')) : o)),
      ...(held(active) ? { budget: { move: 0, action: 0, bonus: 0 } } : {}) };
  }
  return out;
}

// A creature the party cannot see takes its turn. Under the table rule `unseenTurns: 'say'` (the
// default) players are told what a DM would say at a table, "something moves where you cannot
// see": the order shows one slot `{ someone: true }` while such a turn is taken, placed after the
// last creature they can see that comes before it, and holding no id, no name, no number. A run of
// unseen turns one after another is one slot and one `turn` event, so how many there are is not
// told. Under `quiet` nothing is said: the order shows no one's turn (`turn: -1`).
export const unseenTurns = (state) => state.settings?.unseenTurns ?? 'say';

// An order entry's `after` or `before` (companions.md, Decision 3 and A1), kept only where its master is the party's too.
function tiedOpen(o, open) {
  const out = {};
  for (const k of ['after', 'before']) if (typeof o[k] === 'string' && open(o[k])) out[k] = o[k];
  return out;
}

function viewEncounter(state) {
  const enc = state.encounter;
  if (!enc) return null;
  const currentId = enc.order[enc.turn]?.id ?? null;
  const order = [];
  let slot = -1;                                    // where an unseen turn shows: after the last seen creature before it
  enc.order.forEach((o, i) => {
    const c = classify(state, o.id);
    // `after` (a companion's turn straight after its master's, companions.md Decision 3) and `before` (straight before
    // it, the master's player's choice, A1) only where both are the party's.
    if (c === 'open') order.push({ id: o.id, init: o.init, dex: o.dex, ...tiedOpen(o, (id) => classify(state, id) === 'open') });
    else if (c === 'seen') order.push({ id: o.id });
    if (i < enc.turn && c !== 'hidden') slot = order.length;
  });
  const activeHidden = currentId !== null && classify(state, currentId) === 'hidden';
  let turn = order.findIndex((o) => o.id === currentId);
  if (activeHidden && unseenTurns(state) === 'say') {
    // Before every seen creature, the run wraps round from the end of the order.
    const at = slot === -1 ? order.length : slot;
    order.splice(at, 0, { someone: true });
    turn = at;
  }
  const activeOpen = currentId !== null && classify(state, currentId) === 'open';
  return {
    id: enc.id, center: { q: enc.center.q, r: enc.center.r }, radius: enc.radius,
    arena: Object.fromEntries(Object.keys(enc.arena).filter((k) => shownMap(state).cols.has(k)).map((k) => [k, 1])), round: enc.round,
    turn,
    // What the active creature has left is its own business unless it is one of ours.
    // Zeros, not null, so the engine's helpers run on a view without special cases.
    // Attacks a Multiattack or Extra Attack left (`budget.attacks`) go with the rest, and only then.
    budget: activeOpen ? structuredClone(enc.budget) : { move: 0, action: 0, bonus: 0 },
    // What an unseen creature has done with its turn is not theirs to know either.
    // A flag that names a creature the party does not know of (`hit:<attacker>:<target>`, `attacked:<id>`) is left out.
    flags: activeHidden ? {} : Object.fromEntries(Object.entries(enc.flags).filter(([k]) => !k.split(':').some((x) => state.entities[x] && classify(state, x) === 'hidden'))),
    order,
    // The table waits between two turns for a legendary creature (engine/legendary.js): that it waits, never for whom or what is offered.
    ...(enc.between ? { between: true } : {}),
  };
}

// Whether the turn before this one (a `turn` event, live or from the record) was one players
// could not see when it was taken. Read from the record, where each entry keeps the creatures
// players did not know of then. The start of a fight, or nothing found, counts as seen.
function turnBeforeUnseen(state, ev) {
  const tl = state.timeline ?? [];
  let i = tl.lastIndexOf(ev);
  if (i < 0) for (i = tl.length - 1; i >= 0; i--) { const x = tl[i]; if (x.type === 'turn' && x.id === ev.id && x.round === ev.round) break; }
  for (let j = i - 1; j >= 0; j--) {
    const x = tl[j];
    if (x.type === 'encounterStart' || x.type === 'encounterEnd') return false;
    if (x.type === 'turn') return Array.isArray(x.unseen) && x.unseen.includes(x.id);
  }
  return false;
}

// A foe on a conclusion card as players are told of it: as they see it now, or, its record gone, the name they
// were shown when it vanished in their sight (`shown`, resolve.js, vanish).
const foeName = (state, f) => (state.entities[f.id] ? seenName(state.entities[f.id]) : f.shown ?? f.name);

export function view(state, viewer) {
  if (isDM(viewer)) return state;
  return withPartyView(state, () => ({ ...forViewer(playerView(state), state, viewer), ...viewOwn(state, viewer) }));
}
// The part of a player's view that is theirs alone, laid over the party's shared view: their handouts, the shops shown to them (none to a
// player who is off watching, `watching: 'off'`), their own creatures' standing instructions, a reaction question, and what they wait on.
// The table server lays it over the shared view it keeps (server tables.js, stateFor), so `view()` and the server send the same (#1379).
export function viewOwn(state, viewer) {
  return withPartyView(state, () => ({ handouts: viewHandouts(state, viewer), shops: offWatcher(state, viewer) ? [] : viewShops(state, viewer), reactions: viewReactions(state, viewer), prompt: viewPrompt(state, viewer), waiting: orNone(viewWaiting(state, viewer)) }));
}
// An empty list is not sent at all, so a player who waits on nothing is sent what they were sent before the tray (and no field named for waiting).
const orNone = (list) => (list.length ? list : undefined);

// An action waiting for a reaction to be answered (reactions.js; engine.js, apply), as this viewer
// may know of it. The player who controls the creature being asked gets the question:
// { n, reactor, trigger, options: [{ reaction, name, slots?, ac? }], by?, attack?, total?, ac?,
// crit?, spell? } (answer with { type: 'react', prompt: n, take, slot? }). `by` is left out where
// the party cannot see who set it off. Every other player gets only { waiting: true }: the table
// waits, but not on whom or for what, nor what action is waiting; and only when the party can
// perceive what set it off (its creature and the waiting action's actor are known to the party),
// so that a hidden creature's attack does not show itself by making the table wait. When the party
// cannot, the asked player still gets the question and every other player null. Nothing waits:
// null. The DM has the whole record in the state (`pending`) and gets it here too.
export function viewPrompt(state, viewer) {
  const p = state.pending;
  if (!p) return null;
  if (isDM(viewer)) return { n: p.n, ...structuredClone(p.ask), action: structuredClone(p.action) };
  const t = state.entities[p.ask.reactor];
  if (!t || typeof viewer?.userId !== 'string' || ownerOf(state, t) !== viewer.userId) return !offWatcher(state, viewer) && perceived(state, p) ? { waiting: true } : null;
  const q = p.ask, out = { n: p.n, reactor: t.id, trigger: q.trigger, options: q.options.map((o) => ({ ...pick(o, ['reaction', 'name', 'slots', 'ac', 'kind', 'ends', 'free']), ...(typeof o.against === 'string' && classify(state, o.against) !== 'hidden' ? { against: o.against } : {}) })) };
  if (typeof q.by === 'string' && classify(state, q.by) !== 'hidden') out.by = q.by;
  // A choice after the creature's own hit (docs/specs/on-hit.md, Decision 6): the target only where the party knows of it.
  if (typeof q.target === 'string' && classify(state, q.target) !== 'hidden') out.target = q.target;
  if (q.moment !== undefined) out.moment = q.moment;
  // `dtype`: the damage type its own creature is taking (Superior Hunter's Defense).
  for (const k of ['attack', 'total', 'ac', 'crit', 'spell', 'dtype', 'left', ...(q.trigger === 'reroll' ? ['roll', 'rolled'] : []), ...(q.trigger === 'save' ? ['dc'] : [])]) if (q[k] !== undefined) out[k] = q[k];
  return structuredClone(out);
}

// Whether the party can perceive what a waiting question was set off by: the creature that set it
// off and the creature whose action waits, where each is named, are not hidden from the party.
function perceived(state, p) {
  // A Legendary Resistance question (and a Heroic Inspiration reroll, #1312) is about the creature that rolled: a table that waits on a creature the party does not know of would tell of it.
  const who = [p.ask?.by, p.action?.actor, ...(p.ask?.trigger === 'save' || p.ask?.trigger === 'reroll' ? [p.ask.reactor] : [])].filter((x) => typeof x === 'string');
  return who.every((id) => classify(state, id) !== 'hidden');
}

// The standing instructions for reactions (reactions.js) of the creatures this viewer controls,
// and of nobody else's: { [creature id]: { [reaction id]: when } }. Only what was set is kept;
// anything absent is the default. Like handouts, the one part of a player's view that is theirs alone.
export function viewReactions(state, viewer) {
  const out = {};
  if (typeof viewer?.userId !== 'string') return out;
  // The standing instructions for choices after a hit (hitchoices.js) go with them: the ids cannot meet, a spell cast after a hit being a Bonus Action.
  for (const [id, e] of Object.entries(state.entities)) if ((e.reactions || e.hitChoices) && ownerOf(state, e) === viewer.userId) out[id] = structuredClone({ ...e.reactions, ...e.hitChoices });
  return out;
}

// What a player's own creatures wait on the DM for: [{ id, name }], one for each spell or feature of theirs that the engine
// handed to the DM and the DM has not yet settled (todo.js). Only the name of what they used, which they know, and never
// the DM's words or a note about anything else; no card number, so the count of the DM's cards is not told. The DM has the
// cards themselves in the state, and so gets nothing here.
export function viewWaiting(state, viewer) {
  const out = [];
  if (isDM(viewer) || typeof viewer?.userId !== 'string') return out;
  for (const c of Array.isArray(state.todo?.cards) ? state.todo.cards : []) {
    if (c.kind !== 'manual' || typeof c.actor !== 'string' || c.waits !== true) continue;
    const e = state.entities[c.actor];
    if (!e || e.side !== 'party' || ownerOf(state, e) !== viewer.userId || !isOwnName(e, c.name)) continue;
    if (!out.some((x) => x.id === e.id && x.name === c.name)) out.push({ id: e.id, name: c.name });
  }
  return out;
}

// The scene going on, as players are told of it: its title and picture and who is in it, with
// names and portraits. Never the DM's notes on anyone, nor anything of a scene that is not open
// (one being prepared, or set aside): to a player that is no scene at all. The transcript is the `say` events.
export function viewScene(state) {
  const sc = state.scene;
  if (!sc?.open) return null;
  return { id: sc.id, title: sc.title, ...(sc.image !== undefined && { image: sc.image }),
    present: sc.present.map((p) => ({ id: p.id, name: p.name, ...(p.portrait !== undefined && { portrait: p.portrait }) })), open: true };
}
// What every player is sent, but for the handouts shown to each: the party sees as one, so a table
// server builds this once per change and gives it to all its players (packages/server/src/tables.js).
// Inside a record sent whole (a party creature's), every mention of a creature the party does not know
// of: a value that is its id becomes 'someone', a key that is its id is dropped (a condition's `source`,
// a mark kept by id). The record says that something did it, never who (review of #306).
function scrub(x, hidden) {
  if (!hidden.size || !x || typeof x !== 'object') return x;
  for (const k of Object.keys(x)) {
    if (!Array.isArray(x) && hidden.has(k)) { delete x[k]; continue; }
    const v = x[k];
    if (typeof v === 'string' && hidden.has(v)) x[k] = 'someone';
    else if (v && typeof v === 'object') scrub(v, hidden);
  }
  return x;
}
const hiddenIds = (state) => new Set(Object.keys(state.entities).filter((id) => classify(state, id) === 'hidden'));

// An open Short Rest: only the creatures of it that the party knows of (#1238).
const restField = (state) => (Array.isArray(state.restOpen?.ids) ? { restOpen: { ids: state.restOpen.ids.filter((id) => typeof id === 'string' && Object.hasOwn(state.entities, id) && classify(state, id) === 'open') } } : {});

export const playerView = (state) => withPartyView(state, () => playerViewOf(state));
function playerViewOf(state) {
  const entities = {}, hidden = hiddenIds(state), alias = zoneAliases(state);
  for (const [id, e] of Object.entries(state.entities)) {
    const c = classify(state, id);
    if (c === 'open') {
      entities[id] = partyFields(e);                     // an allow-list: view-fields.js names every field of a creature and says if it is sent
      if (e.follow && classify(state, e.follow) !== 'open') delete entities[id].follow;     // only ever a party member, but never point at what they cannot see
      // A formation's places are party members' (#303); one for anyone else (a creature since gone, or no longer of the party) is not sent.
      const slots = entities[id].formation?.slots;
      if (slots) for (const k of Object.keys(slots)) if (classify(state, k) !== 'open') delete slots[k];
      // A ride whose other half the party does not know of is not sent at all (not as 'someone'): riding is shown
      // only where both are known (stage C6a).
      if (e.riding && !(typeof e.riding.on === 'string' && classify(state, e.riding.on) !== 'hidden')) delete entities[id].riding;
      if (e.rider !== undefined && !(typeof e.rider === 'string' && classify(state, e.rider) !== 'hidden')) delete entities[id].rider;
      holdsShown(state, entities[id]);
      Object.assign(entities[id], acShown(state, e));
      Object.assign(entities[id], heldBy(state, e));
      scrub(entities[id], hidden);
      // A giver gone from the game is known to the party as little as a hidden one (`classify` says 'hidden'): `hiddenIds` lists only creatures still there, so name it here, the same word (#1182).
      for (const k of Object.values(entities[id].cond ?? {})) if (typeof k?.source === 'string' && !state.entities[k.source]) k.source = 'someone';
      for (const k of Object.values(entities[id].cond ?? {})) if (Array.isArray(k?.grapples)) k.grapples = k.grapples.map((g) => (typeof g === 'string' && !state.entities[g] ? 'someone' : g));      // a grappler gone from the game, as `source` (#1192)
      for (const k of Object.values(entities[id].cond ?? {})) for (const h of Array.isArray(k?.holds) ? k.holds : []) if (typeof h?.by === 'string' && !state.entities[h.by]) h.by = 'someone';
      for (const k of Object.values(entities[id].cond ?? {})) if (alias.has(k?.effect)) k.effect = alias.get(k.effect);      // the effect of a zone they do not know the caster of, by its id for them
    }
    else if (c === 'seen') entities[id] = seenRecord(e, state);
  }
  return {
    // No `seq`: it counts creatures as they are added, so it would tick when the DM adds a hidden one.
    version: state.version, clock: state.clock,
    settings: sentFields(state.settings ?? {}, SETTING_FIELDS),
    ...restField(state),
    map: structuredClone(shownMap(state).doc),
    entities,
    encounter: viewEncounter(state),
    // The rewards of the last fight: that they are waiting, or what the DM published (rewards.js).
    conclusion: playerConclusion(state.conclusion, (f) => foeName(state, f)),
    effects: viewEffects(state),
    scene: viewScene(state),
    ...(sightRule(state) !== 'rooms' ? { sight: structuredClone(shownMap(state).sight) } : {}),
    ...atlasField(state),
    ...creditsField(state),
  };
}

// The adventure modules of the campaign as players are told of them (docs/specs/adventure-module.md, Decision 8): for each module in it, in
// the order added, its title and its credit (the author's line and the licence's name, attribution and SRD sentence), for About. Nothing
// else of a module, ever: not its alias, id, edition, hash, status, progress or delta, nor anything it holds (DM-only until the DM shows it
// through an action). A game with no modules has no field at all, so it is sent what it always was.
function creditsField(state) {
  const c = state.campaign;
  if (!c || typeof c !== 'object' || !Array.isArray(c.order) || !c.modules || typeof c.modules !== 'object') return {};
  const out = [];
  for (const k of c.order) {
    const r = typeof k === 'string' && Object.hasOwn(c.modules, k) ? c.modules[k] : null;
    if (!r || typeof r.title !== 'string') continue;
    const l = r.licence ?? {};
    out.push({ title: r.title, by: r.by, licence: { name: l.name, attribution: l.attribution, ...(typeof l.srd === 'string' ? { srd: l.srd } : {}) } });
  }
  return out.length ? { campaign: out } : {};
}

// Handouts shown to this viewer, without the list of who else has them.
export function viewHandouts(state, viewer) {
  return (state.handouts ?? []).filter((h) => shownTo(h, viewer?.userId))
    .map((h) => ({ id: h.id, title: h.title, ...(h.text !== undefined && { text: h.text }), ...(h.asset !== undefined && { asset: h.asset }) }));
}

// ---------- shops ----------
// The shops shown to this viewer (docs/specs/shops.md, Decision 3), shaped from an allow list: for each, its id, kind, name, blurb and art;
// the lines on its shelf (lines of its lists not taken off, its own lines not hidden) with the price after markup and overrides and how
// many are left of a limited one; a loot package's coins; what a store pays when the party sells; the standing offers and the purchases
// being paid together that concern the party; the cells of its shop area that this player is sent (`viewShopArea`) and which of the party
// stand in it now. Never a shop not shown to them, a hidden line (its id, name, price or how many there are), `haggle`, `notes`, `from`,
// `waits`, `keeper`, `at`, a quote's steps or roleplaying bonus, or anything of `state.markets`. The DM is sent the state itself.
// A part of `view()`, and of the view the table server builds for each player itself (packages/server/src/tables.js, stateFor).
export function viewShops(state, viewer) {
  if (isDM(viewer)) return structuredClone(Array.isArray(state.shops) ? state.shops : []);
  const env = marketEnv(), open = (id) => typeof id === 'string' && classify(state, id) === 'open', out = [];
  for (const shop of Array.isArray(state.shops) ? state.shops : []) {
    const alias = playerShop(state, shop.id);       // the id a player is given (shopids.js), never the shop's own; a shop with none was shown to nobody
    if (!shownTo(shop, viewer?.userId) || alias === null) continue;
    const market = marketOfShop(state, shop), store = shop.kind === 'store', ids = new Set(), lines = [];
    const all = [...(shop.lines ?? []), ...(shop.lists ?? []).flatMap((lid) => (market?.lists ?? []).find((x) => x?.id === lid)?.lines ?? [])];
    for (const l of all) {
      if (!l || ids.has(l.id) || l.hidden === true || shop.overrides?.[l.id]?.gone) continue;
      ids.add(l.id);
      const price = store ? listPrice(l, shop, market, env) : null;
      if (store && price === null) continue;
      const left = shop.overrides?.[l.id]?.qty !== undefined ? shop.overrides[l.id].qty : l.qty;
      if (!store && left !== undefined && left <= 0) continue;                    // a loot line with none left is gone (Decision 7)
      lines.push({ id: l.id, name: lineName(l), ...(l.item !== undefined ? { item: l.item } : {}), ...(l.base !== undefined ? { base: l.base } : {}), ...(l.spell !== undefined ? { spell: l.spell } : {}),
        kind: kindOf(l, env), ...(l.art !== undefined ? { art: l.art } : {}), ...(l.note !== undefined ? { note: l.note } : {}), ...(price !== null ? { price } : {}), ...(left !== undefined ? { qty: left } : {}) });
    }
    const rec = { id: alias, kind: shop.kind, name: shop.name, ...(shop.blurb !== undefined ? { blurb: shop.blurb } : {}), ...(shop.art !== undefined ? { art: shop.art } : {}), lines };
    if (!store) { rec.coins = { ...(shop.coins ?? {}) }; out.push(rec); continue; }
    rec.buys = buysOf(shop.buys);
    rec.quotes = (shop.quotes ?? []).filter((q) => open(q.for) && (q.line === undefined || ids.has(q.line)))
      .map((q) => ({ id: q.id, ...(q.line !== undefined ? { line: q.line } : {}), ...(q.item !== undefined ? { item: q.item } : {}), for: q.for, price: q.price, ...(q.sell ? { sell: true } : {}) }));
    rec.joint = (shop.joint ?? []).filter((j) => open(j.buyer) && ids.has(j.line)).map((j) => ({ id: j.id, line: j.line, name: lineName(lines.find((l) => l.id === j.line)),
      qty: j.qty, price: j.price, buyer: j.buyer, pledges: Object.fromEntries(Object.entries(j.pledges ?? {}).filter(([k]) => open(k))) }));
    const area = viewShopArea(state, shop, viewer);
    if (area) {
      rec.area = area;
      const a = (state.map.areas ?? []).find((x) => x?.id === shop.at.area);
      if (!state.scene?.open) rec.here = Object.values(state.entities).filter((e) => e.side === 'party' && !e.dead && open(e.id) && inArea(state.map, a, e)).map((e) => e.id);
    }
    out.push(rec);
  }
  return out;
}

// ---------- shop areas ----------
// What a player is sent of a store's shop area (docs/specs/shops.md, Decision 3 and Decision 4; review point 9):
// nothing unless the shop is a store shown to this viewer and points at an area on the map in play, and then only
// `{ level, hexes }`, the area's cells that lie in tiles this player is sent; none of them sent, nothing. Never the
// area's id or name (the outline carries the store's). The map document sent to players never carries `areas`
// (shownMap builds it from an allow list), so this is the only way an area reaches a player; P3's `viewShops` puts
// its answer in the shop's `area`. Until shops exist (P3) nothing calls it and players are sent no areas at all.
export function viewShopArea(state, shop, viewer) {
  if (!shop || shop.kind !== 'store' || !shownTo(shop, viewer?.userId)) return undefined;
  const id = shop.at?.area, area = typeof id === 'string' ? (state.map?.areas ?? []).find((a) => a?.id === id) : undefined;
  if (!area || state.map.holding) return undefined;
  const tiles = shownMap(state).doc.levels.find((l) => l.id === area.level)?.tiles;
  const hexes = tiles ? area.hexes.filter((k) => Object.hasOwn(tiles, k)) : [];
  return hexes.length ? { level: area.level, hexes } : undefined;
}

// ---------- the map ----------
// Players are sent the hexes of revealed regions and of no region, the stretches of wall beside
// those hexes, the objects that touch them, and the regions already revealed. Nothing else: an
// unrevealed room is simply absent. Built once and kept until the map or what is revealed changes.
// clipWall, reachOf and SQUARE_CLIP live in walls.js (engine/world.js `aimWall` judges what a player is sent by the same clip).
export { clipWall, SQUARE_CLIP };
const stateDef = (o, st) => objectDef(o)?.states[st];
const mapCache = new WeakMap();
// Under the los and light rules (vision.js) a thing is sent as it is while the party sees it, and
// as it was when last seen otherwise; one never seen is not sent (a door: once a tile beside it is).
// Tiles under the light rule are only those the party has made out (map.seen). `live` is the things
// in view now, for events; `sight` is what the party sees now, for the renderer.
// The colour of an outline as a player is sent it (#1285): the caster's own only when every effect that holds the outline was cast by one of the party (the colour is the caster's `look.color`, which would tell
// a hidden caster apart); any other caster's is the default blue. The DM keeps the real colour on the record.
const outlineColour = (state, o) => (o.outlined.fx ?? []).every((id) => { const fx = (state.effects ?? []).find((x) => x.id === id); return fx && state.entities[fx.source]?.side === 'party'; }) ? o.outlined.colour : 'blue';
function shownMap(state) {
  const map = state.map, rule = sightRule(state), pv = partyView(state), mem = rule === 'rooms' ? null : memoryOf(map);
  const sig = `${rule}|${pv.n}|${barriers(map).sig}|${map.regions.map((r) => `${r.id}:${r.revealed ? 1 : 0}:${r.hexes.length}`).join()}|${map.levels.map((l) => `${Object.keys(l.tiles).length}:${l.name}:${l.z}:${l.image ? JSON.stringify(l.image) : ''}`).join()}` +
    (mem ? `|${[...mem.tiles.values()].reduce((a, x) => a + x.size, 0)}|${JSON.stringify(mem.objects)}|${JSON.stringify(mem.at)}` : '') +
    `|${map.objects.filter(isPile).map((o) => `${o.id}:${JSON.stringify(o.contents ?? null)}`).join()}` +      // what lies on a pile (E17)
    `|${map.objects.filter((o) => o.outlined).map((o) => `${o.id}:${outlineColour(state, o)}`).join()}`;      // an outline (Faerie Fire) comes and goes without the party's sight changing
  const had = mapCache.get(map);
  if (had?.sig === sig) return had;
  const stateOf = (o) => (rule === 'rooms' || pv.objects.has(o.id) ? o.state : mem.objects[o.id]);       // undefined: not known
  const shownAs = (o) => (rule === 'rooms' || pv.objects.has(o.id) ? o : rememberedAs(map, o));                // where it is sent: as it is in view, else where it was last seen (#1291)
  const G = gridOf(map), cols = new Set(), levels = [], centres = new Map();
  for (const l of map.levels) {
    const tiles = {}, cs = [];
    for (const k in l.tiles) { const h = parse(k); if (tileSent(state, l.id, h, rule)) { { const { dry, ...shown } = l.tiles[k]; tiles[k] = shown; } cols.add(k); cs.push(G.center(h)); } }
    // A level with nothing shown is not mentioned, and neither is its background picture.
    if (cs.length) { levels.push({ id: l.id, name: l.name, z: l.z, tiles, ...(l.image && { image: { asset: l.image.asset, feet: [...l.image.feet], origin: [...l.image.origin] } }) }); centres.set(l.id, cs); }
  }
  const has = (levelId, h) => !!levels.find((l) => l.id === levelId)?.tiles[col(h)];
  const hiddenNow = (o) => { const st = stateOf(o) ?? o.state; return !!stateDef(o, st)?.hidden && ['move', 'sight'].every((w) => stateDef(o, st).blocks.includes(w)); };
  const doc = {
    format: map.format, id: map.id, name: map.name, grid: map.grid, cellFeet: map.cellFeet, levels,
    // An undiscovered door is sent as the wall it passes for. Walls are sorted and renumbered so
    // that nothing about a wall's name or place in the list says which one is not a wall.
    walls: [...map.walls, ...map.objects.filter((o) => objectSegment(o, G) && hiddenNow(o))
      .map((o) => ({ id: o.id, level: o.level, kind: 'wall', a: objectSegment(o, G)[0], b: objectSegment(o, G)[1] }))]
      .flatMap((w) => (centres.has(w.level) ? clipWall(w, centres.get(w.level), reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0) : []))
      // Every piece runs from its lower end to its higher one (x, then y), so its direction says
      // nothing of how it was drawn: a secret door's piece is the grid's, a wall's its drawer's
      // (review of #262, M2).
      .map((w) => (w.a[0] > w.b[0] || (w.a[0] === w.b[0] && w.a[1] > w.b[1]) ? { ...w, a: w.b, b: w.a } : w))
      .sort((p, q) => p.a[0] - q.a[0] || p.a[1] - q.a[1] || p.b[0] - q.b[0] || p.b[1] - q.b[1] || (p.kind < q.kind ? -1 : p.kind > q.kind ? 1 : 0))
      .map((w, i) => ({ ...w, id: `w${i}` })),
    // Objects in a hidden state are not sent at all. Of the rest, only the fields named here (an
    // allow list, so a field added later is not sent until someone decides it may be): never a DC,
    // never what an object is wired to, and where a ladder or stairs lead only once that place is.
    // A pile with nothing on it but what was dropped by a creature the party does not know of is not sent (E17,
    // review of #291): it would show where that creature is and what it carried.
    objects: map.objects.filter((o) => { const st = stateOf(o); return st !== undefined && !stateDef(o, st)?.hidden && objectHexes(shownAs(o), G).some((h) => has(o.level, h)) && pileOpen(o); })
      .map((o) => {
        const out = { id: o.id, def: o.def, level: o.level, at: structuredClone(shownAs(o).at), state: stateOf(o) };
        for (const k of ['edge', 'seg', 'name', 'key']) if (o[k] !== undefined) out[k] = structuredClone(o[k]);
        if (o.to && levels.some((l) => l.tiles[col(o.to)] && (o.to.z === undefined || l.z === o.to.z))) out.to = structuredClone(o.to);
        // An outline (Faerie Fire) is light everyone can see, so its colour is sent, only while the party is sent this object in view now (a remembered one may have lost it unseen), never `dim` or the spell (#1285).
        if (o.outlined && (rule === 'rooms' || pv.objects.has(o.id))) out.outlined = { colour: outlineColour(state, o) };
        // What lies on a pile (E17), only while it is in view: what each thing is, never its charges, and never
        // what was dropped unseen. A pile remembered (under los and light) is sent without it, since what is
        // there may have changed unseen.
        if (isPile(o) && (rule === 'rooms' || pv.objects.has(o.id))) out.contents = openContents(o).map((x) => pick(x, ['id', 'name', 'item', 'base', 'type', 'spell']));
        return out;
      }),
    regions: map.regions.filter((r) => r.revealed).map((r) => ({ id: r.id, name: r.name, level: r.level, hexes: rule === 'light' ? r.hexes.filter((k) => has(r.level, parse(k))) : [...r.hexes], revealed: true })),
    starts: [],
  };
  // What the party sees now: under los the tiles in someone's line of sight, under light those made
  // out, with the light of each that is not bright. Only tiles that are sent.
  let sight;
  if (rule !== 'rooms') {
    const now = {}, light = {}, sources = rule === 'light' ? lightSources(state, { party: true }) : null;
    for (const t of pv.seen.values()) {
      if (!has(t.level, t)) continue;
      (now[t.level] ??= []).push(col(t));
      if (sources) { const l = lightAt(state, t, sources); if (l !== 'bright') (light[t.level] ??= {})[col(t)] = l; }
    }
    for (const l of Object.values(now)) l.sort();
    sight = { rule, now, ...(sources ? { light } : {}) };
  }
  const nowCols = new Set(rule === 'rooms' ? [] : [...pv.seen.values()].filter((t) => has(t.level, t)).map((t) => col(t)));
  // The same cells keyed by level (#1302): `has` of a cell on its own level, which a column alone cannot say where levels stack.
  const nowAt = new Map();
  if (rule !== 'rooms') for (const t of pv.seen.values()) if (has(t.level, t)) { if (!nowAt.has(t.level)) nowAt.set(t.level, new Set()); nowAt.get(t.level).add(col(t)); }
  const out = { sig, doc, cols, live: rule === 'rooms' ? null : pv.objects, sight, nowCols, nowAt };
  mapCache.set(map, out);
  return out;
}

// A lasting effect is sent to players if it comes from, or sits on, one of their own. Of what
// it does they see everything on their own characters and, on other creatures, only the
// conditions they could see by looking.
function viewEffects(state) {
  const out = [], hidden = hiddenIds(state), zones = viewZones(state), alias = zoneAliases(state);
  for (const fx of state.effects ?? []) {
    // A glyph's effect (Glyph of Warding) is told only when the party knows of one of its objects: otherwise it would say a glyph is there (docs/specs/rules-expansion.md, C3, decision 13b).
    if (fx.parts.some((p) => p.glyph) && !glyphKnown(state, fx)) continue;
    const src = classify(state, fx.source), zone = zones.get(fx.id);
    // An effect that is not theirs is sent only for its zone, if it has one they can see (below): as a zone and nothing else.
    if (src !== 'open' && !fx.parts.some((p) => classify(state, p.target) === 'open')) {
      if (zone) out.push({ id: zone.id, name: fx.name, spell: fx.spell, ...(src === 'hidden' ? { conc: false, lasts: null, until: null } : { source: fx.source, conc: fx.conc, lasts: fx.lasts, until: fx.until ? (({ turn, ...u }) => u)(fx.until) : null }), parts: [], zone: zone.zone });
      continue;
    }
    const parts = [];
    for (const p of fx.parts) {
      const c = classify(state, p.target);
      // `ends.who` (the creature whose turn the part ends with) is left out when that creature is hidden from the party.
      if (c === 'open') {
        const q = structuredClone(p);
        // `born` names the turn it was made in, by whose turn it was (durations.js, turnKey): never sent.
        delete q.born;
        // `turn` is what the part runs at the start of its creature's turns, with its caster's numbers (effects.js, turnSteps): never sent.
        delete q.turn;
        // `water` is what Control Water changed (every cell's tile before and after, `dry` tiles and depths, cells of places not yet seen): the DM's record, never sent (tides.js).
        delete q.water;
        // `wall` names the walls a spell raised (Wall of Stone: their ids, whether they stay): the DM's record. Players are sent the walls as ordinary ones and nothing of what made them.
        delete q.wall;
        // `glyph` names the objects a spell inscribed: the DM's record. Players are sent the objects the party knows of as ordinary ones.
        delete q.glyph;
        // `portal` names the objects a Teleportation Circle opened, and the place they are on: the DM's record, never sent.
        delete q.portal;
        if (q.ends?.who !== undefined && classify(state, q.ends.who) === 'hidden') delete q.ends.who;
        // A modifier that holds against, or not for, a creature they do not know of: that it does, never who.
        for (const k of ['against', 'except']) if (typeof q[k] === 'string' && classify(state, q[k]) === 'hidden') q[k] = 'someone';
        parts.push(scrub(q, hidden));
      }
      else if (c === 'seen' && p.cond && conditionDef(p.cond)?.visible) parts.push({ target: p.target, cond: p.cond, ...(p.ended ? { ended: true } : {}) });
    }
    // What a Symbol's Sphere put on a creature (engine/rolls.js `kid`) is told only where the party knows of the creature: with no part of it to send, the effect is not.
    if (fx.kid && !parts.length) continue;
    // A zone of a caster they do not know of is told as such whatever it holds of theirs: no concentration, no end, an id of its own.
    out.push({ id: alias.get(fx.id) ?? fx.id, name: fx.name, spell: fx.spell, ...(src === 'hidden' ? {} : { source: fx.source }), ...(alias.has(fx.id) ? { conc: false, lasts: null, until: null } : { conc: fx.conc, lasts: fx.lasts, until: fx.until ? (({ turn, ...u }) => u)(fx.until) : null }), parts, ...(zone ? { zone: zone.zone } : {}) });
  }
  return out;
}

// ---------- lasting zones (#842) ----------
// A zone is a thing on the ground that anyone looking at it sees: Moonbeam's beam, Spirit Guardians' spirits, a Flaming Sphere, the runes of
// a Magic Circle. A player is sent its shape (view-fields.js, ZONE_FIELDS, says field by field) and not how it works. Which zones, and where:
//  - only the cells of it that are sent of the map: a zone in a region not yet revealed is not sent until it is (the rule of an object there, and
//    of the cells an event names); under los and light only the cells the party sees now, so one that appears or goes out of sight tells nothing;
//  - one whose spell says it looks natural (`CAMOUFLAGED`: Spike Growth) only to the caster's side, the party; a Magic Circle (`ward`) only where its caster is one they know of;
//  - a zone of a caster the party does not know of without `source`, `conc`, `lasts` and `until`, and with an id of its own (`z1`, `z2`...) in
//    place of the effect's, which comes from the counter creatures share (DEBT T11);
//  - an Emanation as the cells it covers now, never `follows`, and not at all while the creature it surrounds is one they do not know of: its
//    cells would move as the creature does.
// The spells that say their zone is camouflaged. Spike Growth is the only one in the SRD that says so ("camouflaged to look natural"); Zone of
// Truth says nothing of how it looks and is treated as the others.
const CAMOUFLAGED = new Set(['spike-growth']);

// The cells an Emanation round `c` covers now, as zones.js `holds` counts them: on hexes every cell within the size of the creature's place, on
// squares the table's `areaFill` round its footprint.
function emanationCells(state, c, size) {
  const G = gridOf(state.map), n = size / FT;
  return (G.kind === 'square' ? squareAround(boxOf(footprint(c, c.pos, G)), n, state.settings?.areaFill ?? 'round') : G.range(c.pos, n)).map(col);
}
// The first kind of damage the zone's steps deal: the tint a client draws it in.
function zoneLook(steps) {
  const walk = (v) => {
    if (Array.isArray(v)) { for (const x of v) { const t = walk(x); if (t) return t; } return null; }
    if (v && typeof v === 'object') {
      if ('damage' in v && typeof v.type === 'string' && DAMAGE_TYPES.includes(v.type)) return v.type;
      for (const x of Object.values(v)) { const t = walk(x); if (t) return t; }
    }
    return null;
  };
  return walk(steps);
}
// The level a zone is on (#1306): a fixed zone's origin has a height, `under` names the level it is on; a follower is where its creature is. Undefined where none can be read (no origin or height): then its cells are judged by column, as `seenCols`.
function zoneLevel(state, pos) {
  if (!pos || pos.z === undefined) return undefined;
  return under(state.map, pos)?.level.id;
}
// The record a player is sent of a zone, or null where none is. Its cells are cut to those sent of the map on the zone's own level (`seenOn`). A zone that spans levels (a tall cylinder or sphere across a floor) keeps only the cells seen on the level of its origin (or creature): conservative, it may send less than the party sees of it, never more (DEBT T162).
function zoneRecord(state, fx) {
  const z = fx.zone;
  if (!z || !z.area) return null;
  if (CAMOUFLAGED.has(fx.spell) && state.entities[fx.source]?.side !== 'party') return null;
  // A Magic Circle of a caster the party does not know of is not enforced against their creatures (engine/world.js, `circlesFor`: a refusal would tell them something stands
  // there), so it is not drawn either: runes that bar nobody would be a lie. The DM holds it by hand (the cast told them so).
  if (z.ward && classify(state, fx.source) === 'hidden') return null;
  let cells, origin, level;
  if (z.follows) {
    const c = state.entities[z.follows];
    if (!c || c.dead || classify(state, z.follows) === 'hidden') return null;
    cells = emanationCells(state, c, z.area.size);
    origin = { q: c.pos.q, r: c.pos.r, z: c.pos.z ?? 0 };
    level = zoneLevel(state, origin);
  } else { cells = z.hexes ?? []; origin = z.origin; level = zoneLevel(state, origin); }
  const seen = { has: (k) => seenOn(state, level, parse(k)) };
  const hexes = cells.filter((k) => seen.has(k)), whole = hexes.length === cells.length;
  if (!hexes.length) return null;
  const rec = {};
  for (const k of Object.keys(ZONE_FIELDS)) {
    if (ZONE_FIELDS[k] === 'withheld' || k === 'follows') continue;
    // How big it is (`size`, `height`, `width`) only when every cell of it is sent: else two zones that differ only in a part nobody has seen would be told apart by them.
    if (k === 'area') rec.area = structuredClone(Object.fromEntries(ZONE_AREA_FIELDS.filter((f) => z.area[f] !== undefined && (whole || !['size', 'height', 'width'].includes(f))).map((f) => [f, z.area[f]])));
    else if (k === 'hexes') rec.hexes = hexes;
    else if (k === 'origin') {
      // The place where its cell is sent; else only a height, the lowest surface of a cell of it that is sent (the client draws from the cells), never the origin's own.
      if (origin) rec.origin = seenOn(state, level, origin) ? { q: origin.q, r: origin.r, z: origin.z ?? 0 } : { z: surfaces(state.map, parse(hexes[0]))[0]?.z ?? 0 };
    }
    else if (k === 'body') { if (z.body) rec.body = z.body.filter((x) => seenOn(state, level, parse(x))); }
    // Wall of Fire's burning side (#1360): the band's cells kept in the area (`area.band`), cut as `hexes` are, on the zone's level. Only here, where the zone itself is sent (a wall
    // none of whose cells is sent has returned above, so no band of it is sent either), and not at all when none of its cells is sent. The side's word (`area.side`) is not sent.
    else if (k === 'band') { const band = Array.isArray(z.area.band) ? z.area.band.filter((x) => seen.has(x)) : []; if (band.length) rec.band = band; }
    // A drift (Cloudkill, Incendiary Cloud) only for a zone of the party's own creature, known to them: its player chooses the way (#1103). Of anyone else's it would say whose turn moves it.
    else if (k === 'drift' || k === 'due') { if (z[k] !== undefined && state.entities[fx.source]?.side === 'party' && classify(state, fx.source) !== 'hidden') rec[k] = structuredClone(z[k]); }
    else if (z[k] !== undefined) rec[k] = structuredClone(z[k]);
  }
  rec.look = zoneLook(z.steps) ?? 'neutral';
  return rec;
}
// The cells that are sent of the map, which a zone's cells are cut to: under `rooms` the tiles of revealed regions, under los and light those in view now.
const seenCols = (state) => { const sm = shownMap(state); return sightRule(state) === 'rooms' ? sm.cols : sm.nowCols; };
// Is this cell sent on this level (#1302)? Under `rooms` a tile of a revealed region on that level, else a cell in view now on it. Without a level, as `seenCols`: any level's cell in the column.
const seenOn = (state, level, h) => {
  const sm = shownMap(state);
  if (level === undefined) return seenCols(state).has(col(h));
  return sightRule(state) === 'rooms' ? !!sm.doc.levels.find((l) => l.id === level)?.tiles[col(h)] : !!sm.nowAt.get(level)?.has(col(h));
};
// The reasons an effect ends that the engine words with no creature in them (durations.js, engine/travel.js, resolve.js): the only ones sent in an ending that involves a creature the party does not know of (#1208).
const WHY_PLAIN = new Set(['its time ran out', 'the fight ended', 'a fight began', 'the party moved on', 'time passed', 'it was dispelled', 'it ended',
  'a creature broke free', 'nothing is left of it', 'a creature it held took damage', 'it was used', 'triggered', 'landed', 'the wave has spent itself', 'it took no hold',
  'the weapon is no longer held', 'the DM ended it']);
// The effects of a zone of a caster the party does not know of, that a player is sent in any way (its zone, or a part on one of theirs), by an id of their own
// (`z1`, `z2`, in the order of the state): the effect's own number comes from the counter creatures share (T11). Map(effect id -> alias). The alias goes wherever
// players are told of the effect: its entry in `effects`, a condition's `effect`, and the events `effectStart`, `effectEnd` and `zoneMoved`.
function zoneAliases(state) {
  const out = new Map();
  let n = 0;
  for (const fx of state.effects ?? []) {
    if (!fx.zone || classify(state, fx.source) !== 'hidden') continue;
    if (zoneRecord(state, fx) || fx.parts.some((p) => classify(state, p.target) === 'open')) out.set(fx.id, `z${++n}`);
  }
  return out;
}
// Every zone a player is sent: Map(effect id -> { id, zone }), `id` as `effects` names the effect.
function viewZones(state) {
  const out = new Map(), alias = zoneAliases(state);
  for (const fx of state.effects ?? []) {
    if (!fx.zone) continue;
    const zone = zoneRecord(state, fx);
    if (zone) out.set(fx.id, { id: alias.get(fx.id) ?? fx.id, zone });
  }
  return out;
}

// ---------- events ----------

const pick = (ev, keys) => {
  const out = {};
  for (const k of keys) if (ev[k] !== undefined) out[k] = ev[k];
  return out;
};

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
const AS_IS = new Set(['hpRolled', 'hpRerolled', 'moved', 'stood', 'std', 'note', 'down', 'died', 'claimed', 'released',
  'rest', 'time', 'encounterEnd', 'spawned', 'placed', 'deathSave', 'revealed', 'map', 'region', 'fell', 'speed', 'size', 'edited', 'follow', 'marchingOrder', 'light', 'hid', 'remains',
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
// Every event a player is sent has its fields in one fixed order (#779): keys sorted, recursively, in plain string order;
// arrays keep their order. What was withheld, scrubbed or rebuilt on the way then cannot show in the order of the fields
// (#748). One copy per object, none for a primitive. (An integer-like key is always written first, ascending, by JavaScript itself.)
function sorted(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(sorted);
  const o = {};
  for (const k of Object.keys(v).sort()) Object.defineProperty(o, k, { value: sorted(v[k]), enumerable: true, writable: true, configurable: true });      // a key named __proto__ stays a key
  return o;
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
    if (ours) return { dice: structuredClone(ev.dice), bonus: ev.bonus, ...(ev.rolled !== undefined ? { rolled: ev.rolled } : {}) };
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
  // Cells named by an area, only where they are sent, under every rule (under `rooms` too, DEBT
  // P26: an area reaching into a region not yet revealed does not show its cells there).
  const hexesOf = (hs) => (!hs ? hs : hs.filter((h) => sm.cols.has(col(h))).map((h) => ({ q: h.q, r: h.r })));
  let zonesMemo = null;
  const zonesNow = () => (zonesMemo ??= viewZones(state));
  const kept = [];
  // Timeline entries are events with the in-world time `t` added; the time survives redaction.
  const out = { push(e) { delete e.unseen; delete e.hb; if (this.ev.t !== undefined) e.t = this.ev.t; kept.push(e); }, ev: null };
  let lastTurnHidden = null;               // whether the last turn in this list was unseen (null: none yet)
  let casterOpen = false;                  // whether the one who cast the spell (or used the action) that the following saves answer is theirs
  for (const ev of events) {
    out.ev = ev;
    if (ev.hush) continue;                 // spent to turn a secret save: the DM's (engine/dm.js `save`)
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
      case 'attack': {
        const targetOpen = cls(ev.target) === 'open';
        if (cls(ev.actor) === 'open') {
          const e = structuredClone(ev);
          if (!targetOpen) delete e.ac;
          out.push(e);
        } else {
          out.push(pick(ev, ['type', 'actor', 'target', 'name', 'hit', 'crit', 'mode', 'why', 'opportunity', 'cover', ...(targetOpen ? ['ac'] : [])]));
        }
        break;
      }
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
          if (e.by !== undefined && cls(e.by) === 'hidden') delete e.by;
          if (told === false) delete e.dc;
          if (e.src !== undefined && cls(e.src) === 'hidden') delete e.src;
          out.push(e);
        } else out.push(pick(ev, ['type', 'id', 'abil', 'success', ...((told ?? casterOpen) ? ['dc'] : [])]));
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
      // The prompt that a commanded creature's turn is its player's (A2): to that player alone.
      case 'commandedTurn':
        if (typeof viewer?.userId === 'string' && ev.to === viewer.userId && cls(ev.id) === 'open' && cls(ev.by) === 'open') out.push(pick(ev, ['type', 'id', 'by', 'order', 'text']));
        break;
      case 'concentration':
        if (cls(ev.id) === 'open') { const e = structuredClone(ev); delete e.resisted; out.push(e); }
        break;
      case 'tempHp':                                   // Temporary Hit Points gained or lost: hit points of a creature not theirs are private
        if (cls(ev.id) === 'open') {
          const e = structuredClone(ev);
          delete e.dice; delete e.bonus; delete e.rolled; delete e.by;
          out.push({ ...e, ...facesFor(ev) });
        }
        break;
      case 'reactionAsked':                            // a question about a reaction: to the player asked, never anyone else
        if (typeof viewer?.userId === 'string' && ev.to === viewer.userId) {
          const v = viewPrompt({ ...state, pending: { n: ev.n, ask: ev.ask } }, viewer);
          if (v && !v.waiting) out.push({ type: ev.type, id: ev.id, n: ev.n, ask: v });
        }
        break;
      case 'countered':                                // a spell failed to Counterspell: whose, and by whom where known; which spell only if it was theirs
        out.push({ ...pick(ev, ['type', 'id']), ...(cls(ev.id) === 'open' ? pick(ev, ['spell', 'name']) : {}),
          ...(ev.by !== undefined && cls(ev.by) !== 'hidden' ? { by: ev.by } : {}) });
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
        if (sm.live ? sm.live.has(ev.object) : sm.doc.objects.some((o) => o.id === ev.object)) { const e = structuredClone(ev); delete e.seen; out.push(e); }
        else if (ev.type === 'object' && ev.seen && !state.map.objects.some((o) => o.id === ev.object)) { const e = structuredClone(ev); delete e.seen; out.push(e); }
        break;
      case 'moved':                                    // under los and light, a creature not theirs is seen only where it is in view
        if (byRule && cls(ev.id) !== 'open') {
          // A step's level is read from its height (`under`: the surface it stands on, or the nearest below if it is in the air, as in a fall), so a path that changes level is cut step by step (#1304). A step with no height is judged by its column.
          const path = ev.path.filter((h) => seenOn(state, h.z === undefined ? undefined : under(state.map, h)?.level.id, h));
          if (path.length) out.push({ ...structuredClone(ev), path });
        } else out.push(structuredClone(ev));
        break;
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
        // (E17: `pass`, `drop`, `pickup`); the pile, if they are sent it; whether an Attunement ended with it.
        if (cls(ev.id) === 'open') out.push({ ...pick(ev, ['type', 'id', 'item', 'taken', 'why', 'key', 'pack', 'nameOnly', 'unattuned']), ...(ev.with !== undefined && cls(ev.with) !== 'hidden' ? { with: ev.with } : {}),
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
        if (at && ids.length) out.push({ type: 'arrived', node: at, name: typeof nodeIn(state, ev.node)?.name === 'string' ? nodeIn(state, ev.node).name : 'A place', ids });
        break;
      }
      case 'ping':                                     // a spot pointed out: a cell the sender chose and their name, nothing of the game
        out.push(pick(ev, ['type', 'from', 'name', 'at']));
        break;
      case 'say': {                                    // what is said at the table, everyone hears
        // But a line said in character by a group in a place that is not in play is heard only by the players there (`to`, who they were).
        if (ev.far === true && !(typeof viewer?.userId === 'string' && Array.isArray(ev.to) && ev.to.includes(viewer.userId))) break;
        const at = ev.node !== undefined ? playerNode(state, ev.node) : null;      // where, as the id they were given; a place they were not given is not named
        out.push({ ...pick(ev, ['type', 'from', 'as', 'name', 'text', 'scene', 'line']), ...(at ? { node: at } : {}) });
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
      case 'inspired':                                 // Heroic Inspiration given or spent: a party creature's, which the party sees; a foe's is never told
        if (cls(ev.id) === 'open') out.push(pick(ev, ['type', 'id', 'on', 'why']));
        break;
      case 'coins':                                    // a purse changed: a party creature's, whose record the party is sent; never which shop
        if (cls(ev.id) === 'open') out.push(structuredClone(pick(ev, ['type', 'id', 'coins', 'why', 'given', 'taken'])));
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


// ---------- the places of a world (docs/specs/travel.md, Decisions 4, 5 and 12; build row W4) ----------
// What players are sent of an atlas, by allow list. With no world none of this adds a key: the view is the view it always was.
// Whether `id` is a creature of the party that is kept in a place that is not in play (so not in `state.entities`).
const partyParked = (state, id) => Object.values(state.parked ?? {}).some((rec) => Object.hasOwn(rec?.entities ?? {}, id) && rec.entities[id]?.side === 'party');
const nodeIn = (state, id) => (Object.hasOwn(state.world?.nodes ?? {}, id) ? state.world.nodes[id] : null);

// The shared part, `atlas`, the same for every player: the places they know, by the ids they were given, the routes they know, where
// the table is (`here`: the place in play) and the markers, a group of the party for each place and pin it is at. Nothing of a
// place they do not know, and nothing of a parked place but who of the party is there.
export function atlasView(state) {
  const k = knownOf(state);
  if (!k || !k.nodes.length) return null;
  const nodes = {};
  for (const id of k.nodes) {
    const n = nodeIn(state, id);
    if (!n) continue;
    const o = { id: playerNode(state, id), name: typeof n.name === 'string' ? n.name : 'A place', kind: n.kind, ...(n.scale !== undefined ? { scale: n.scale } : {}) };
    const up = typeof n.parent === 'string' ? playerNode(state, n.parent) : null;
    if (up) o.parent = up;
    if (n.kind === 'nav') {
      if (typeof n.image === 'string') o.image = n.image;                    // the picture's file, which the server lets them fetch with the node
      o.pins = (k.pins[id] ?? []).flatMap((pid) => {
        const p = (Array.isArray(n.pins) ? n.pins : []).find((x) => x?.id === pid);
        if (!p) return [];
        const to = typeof p.to === 'string' ? playerNode(state, p.to) : null;
        const entry = to && typeof p.entry === 'string' ? playerEntry(state, p.to, p.entry) : null;
        return [{ id: playerPin(state, id, pid), ...(typeof p.name === 'string' ? { name: p.name } : {}), ...(Array.isArray(p.at) ? { at: [...p.at] } : {}), ...(to ? { to } : {}), ...(entry ? { entry } : {}) }];
      });
    } else if (n.kind === 'map' || n.kind === 'vessel') {
      o.entries = (k.entries[id] ?? []).flatMap((eid) => {
        const en = (Array.isArray(n.entries) ? n.entries : []).find((x) => x?.id === eid);
        return en ? [{ id: playerEntry(state, id, eid), name: en.name, kind: en.kind }] : [];
      });
    }
    nodes[o.id] = o;
  }
  const end = (e) => {
    const node = typeof e === 'string' ? e : e?.node, pn = typeof node === 'string' ? playerNode(state, node) : null;
    if (!pn) return null;
    const pin = typeof e?.pin === 'string' ? playerPin(state, node, e.pin) : null, entry = typeof e?.entry === 'string' ? playerEntry(state, node, e.entry) : null;
    return { node: pn, ...(pin ? { pin } : {}), ...(entry ? { entry } : {}) };
  };
  const routes = [];
  for (const rid of k.routes) {
    const r = (state.world.routes ?? []).find((x) => x?.id === rid);
    if (!r) continue;
    let ends;
    if (typeof r.node === 'string') {      // between two pins of one place
      const n = playerNode(state, r.node), a = playerPin(state, r.node, r.from), b = playerPin(state, r.node, r.to);
      ends = n && a && b ? { node: n, from: { pin: a }, to: { pin: b } } : null;
    } else {
      const a = end(r.from), b = end(r.to);
      ends = a && b ? { from: a, to: b } : null;
    }
    if (!ends) continue;
    routes.push({ id: playerRoute(state, rid), ...(typeof r.name === 'string' ? { name: r.name } : {}), ...ends, mode: r.mode, ...['miles', 'hours', 'minutes'].filter((f) => r[f] !== undefined).reduce((a, f) => ({ ...a, [f]: r[f] }), {}) });
  }
  const groups = new Map();
  for (const [e, where] of partyAt(state)) {
    if (where === null) continue;
    const pin = typeof state.world.at?.[e.id] === 'string' && nodeIn(state, where)?.kind === 'nav' ? state.world.at[e.id] : null;
    const key = `${where}\n${pin ?? ''}`;
    if (!groups.has(key)) groups.set(key, { where, pin, ids: [] });
    groups.get(key).ids.push(e.id);
  }
  const markers = [];
  for (const g of groups.values()) {
    const node = playerNode(state, g.where), pin = g.pin ? playerPin(state, g.where, g.pin) : null;
    if (node) markers.push({ node, ...(pin ? { pin } : {}), ids: g.ids });
  }
  const here = typeof state.place === 'string' ? playerNode(state, state.place) : null;
  // The permanent circles the party's creatures know the sigil of (docs/specs/rules-expansion.md, C4, answer 4): the party shares what it
  // knows, so every party player is sent the list of every party creature, in the ids they were given and only for places and circles
  // they know. A creature that is not of the party's has none sent, and a circle of a place the party does not know is not named.
  const sigils = {};
  for (const [e] of partyAt(state)) {
    const list = sigilsOf(state, e.id).flatMap((g) => {
      const node = playerNode(state, g.node), entry = playerEntry(state, g.node, g.entry);
      return node && entry ? [{ node, entry, sigil: sigilText(state, g) }] : [];
    });
    if (list.length) sigils[e.id] = list;
  }
  return { name: state.world.name, here, nodes, routes, markers, ...(Object.keys(sigils).length ? { sigils } : {}) };
}
const atlasField = (state) => { const a = hasWorld(state) ? atlasView(state) : null; return a ? { atlas: a } : {}; };

// Where this player's characters are: in the place in play, and in which parked places (the real ids). A creature is theirs by
// `controllerOf`, as the homebrew rules read it, in the place it is kept in.
function whereMine(state, viewer) {
  const uid = viewer?.userId, out = { inPlay: false, parked: new Set() };
  if (typeof uid !== 'string' || uid === '') return out;
  const here = typeof state.place === 'string' ? state.place : null;
  for (const e of Object.values(state.entities ?? {})) if (e.side === 'party' && controllerOf(state, e) === uid) out.inPlay = true;
  for (const [id, rec] of Object.entries(state.parked ?? {})) {
    if (id === here) continue;
    for (const e of Object.values(rec?.entities ?? {})) if (e.side === 'party' && controllerOf({ entities: rec.entities }, e) === uid) out.parked.add(id);
  }
  return out;
}
// A player whose characters are all in places that are not in play: they watch the one that is.
const watcher = (state, viewer) => {
  if (isDM(viewer) || !hasWorld(state)) return null;
  const w = whereMine(state, viewer);
  return !w.inPlay && w.parked.size > 0 ? w : null;
};
export const offWatcher = (state, viewer) => state?.settings?.watching === 'off' && !!watcher(state, viewer);

// A creature of the party kept in a parked place, as every player is sent it: its whole record (the party is open to the party), with
// every mention of a creature that is not of the party scrubbed, as a record in the place in play is (`playerView`). One that carries a
// homebrew block that is not the viewer's is sent as a foe they can see is.
function awayRecord(rec, e, viewer) {
  const pseudo = { entities: rec.entities }, party = new Set(Object.values(rec.entities).filter((x) => x.side === 'party').map((x) => x.id));
  const others = new Set(Object.keys(rec.entities).filter((id) => !party.has(id)));
  if (homebrewBlock(e) && !controlledBy(pseudo, e, viewer?.userId)) return seenRecord(e, null);
  const out = partyFields(e);
  Object.assign(out, acShown({ entities: rec.entities, effects: rec.effects ?? [] }, e));
  if (out.follow && !party.has(out.follow)) delete out.follow;
  const slots = out.formation?.slots;
  if (slots) for (const k of Object.keys(slots)) if (!party.has(k)) delete slots[k];
  if (out.riding && !(typeof out.riding.on === 'string' && party.has(out.riding.on))) delete out.riding;
  if (out.rider !== undefined && !(typeof out.rider === 'string' && party.has(out.rider))) delete out.rider;
  const holds = out.cond?.grappled?.holds;
  if (Array.isArray(holds) && holds.length) {
    for (const h of holds) if (!party.has(h.by)) { delete h.escape; delete h.escapeDis; delete h.with; delete h.range; }
    out.heldBy = holds.map((h) => (party.has(h.by) ? h.by : 'someone'));
  }
  if (out.pocket && typeof out.pocket === 'object') {
    for (const [k, c] of Object.entries(out.pocket)) if (homebrewBlock(c) && !controlledBy(pseudo, c, viewer?.userId)) delete out.pocket[k];
  }
  return scrub(out, others);
}

// The parts of a player's view that are theirs by where their characters are: `away`, the party members kept in places that are not in play
// (read-only sheets, to every player), and, for one whose characters are all in such places, `watching` ({ mode, at }: the places they are
// at, as the ids they were given), and under the table rule `watching: 'off'` the band alone, with no map, no creatures and no fight.
// With no world, `out` itself.
function placesView(out, state, viewer) {
  if (isDM(viewer) || !hasWorld(state)) return out;
  const away = {};
  for (const [id, rec] of Object.entries(state.parked ?? {})) {
    if (id === state.place) continue;
    const node = playerNode(state, id);
    for (const e of Object.values(rec?.entities ?? {})) if (e.side === 'party' && node) away[e.id] = { node, record: awayRecord(rec, e, viewer) };
  }
  const w = watcher(state, viewer);
  const extra = { ...(Object.keys(away).length ? { away } : {}), ...(w ? { watching: { mode: state.settings?.watching === 'off' ? 'off' : 'live', at: [...w.parked].map((id) => playerNode(state, id)).filter(Boolean) } } : {}) };
  if (!Object.keys(extra).length) return out;
  if (w && state.settings?.watching === 'off') {
    const m = out.map ?? {};
    return { version: out.version, clock: out.clock, settings: out.settings, map: { format: m.format, id: '', name: '', grid: m.grid, cellFeet: m.cellFeet, levels: [], walls: [], objects: [], regions: [], starts: [] },
      entities: {}, encounter: null, conclusion: null, effects: [], scene: null, ...(out.atlas ? { atlas: out.atlas } : {}), ...extra };
  }
  return { ...out, ...extra };
}
