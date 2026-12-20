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
//
// The code is in view.js (the party record, the homebrew block, the fight and `view()`) and in the modules beside it, which `view.js` re-exports:
// view-seen.js, view-places.js, view-map.js, view-zones.js, view-shops.js, view-events.js.
import { conditionDef } from './modifiers.js';
import { SPELLS } from './content/index.js';
import { seenName, sightRule, withPartyView } from './vision.js';
import { shownTo } from './handouts.js';
import { playerConclusion } from './rewards.js';
import { clipWall, SQUARE_CLIP } from './walls.js';
import { commandedNow, controllerOf, hbId, homebrewBlock, ownerOf, spellStats } from './engine.js';
import { isOwnName } from './todo.js';
import { SETTING_FIELDS, THRALL_FEAT_KEYS, partyFields, sentFields } from './view-fields.js';
import { acShown, classify, controlledBy, foeName, heldBy, hiddenIds, holdsShown, isDM, scrub, seenRecord, tiedOpen, unseenTurns } from './view-seen.js';
import { viewPrompt } from './view-events.js';
import { viewShops } from './view-shops.js';
import { shownMap } from './view-map.js';
import { viewEffects, zoneAliases } from './view-zones.js';
import { atlasField, offWatcher, placesView } from './view-places.js';
export { classify, healthOf, controlledBy, unseenTurns } from './view-seen.js';
export { viewPrompt, viewEvents } from './view-events.js';
export { viewShops, viewShopArea } from './view-shops.js';
export { atlasView, offWatcher } from './view-places.js';

export { seenName };                              // vision.js: the Beast's name for such a creature

// ---------- a homebrew creature's block is its controller's alone (#457; docs/specs/homebrew.md) ----------
// The party sees as one, so every creature of the party is sent whole to every player. That is right for a creature of the standard
// rules, whose block every player may read. A homebrew monster's block is never sent to a player who does not run it. Of a summon or a
// familiar made from one, every other player is sent what a foe they can see is: `seenRecord`. Of a character in a homebrew Wild Shape
// form, they are sent the character itself as it is out of the form (its Hit Points, conditions and place are its own; SRD 5.2 keeps its
// Hit Points) and nothing the form gave it. What the events say of such a creature is settled by the stamp `hb` that `apply()` put on
// each event at the time (engine.js, `stampHomebrew`), never by the creature as it is now, when it may be gone or out of its form.
export { controllerOf, homebrewBlock };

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
  return thrallView(placesView(homebrewView(base, state, viewer), state, viewer), state, viewer);
}

// ---------- the commanded turn of a foe a party caster holds (#1703; docs/specs/companions.md, the Dominate amendment) ----------
// On the turn its caster commanded, a foe a Dominate spell holds is the caster's player's to play (`ownerOf`). That player alone, and on that turn
// alone, is sent what playing it needs, laid over the record of a foe they see: its own actions (`actions`, `attacks`) and what is spent of them
// (`spent` recharges and `charges` uses, of those actions only), its Speeds (`speed`, `speeds`: what its move is measured by, which the turn's
// `move` shows anyway), its spells and features to use (#1712, `thrallCasting`), the mark `commanded: true` (the client's `mine()` reads it: a foe's bond is never sent), and the turn's budget. Nothing
// else of it: no Hit Points, Armor Class, ability scores, saves, senses, traits, conditions beyond those seen, bond or order. A foe the party does
// not know of is not in the view and gets nothing. Every other player, and this one at any other moment, is sent what they always were.
const THRALL_BUDGET = ['move', 'action', 'bonus', 'dashes', 'attacks', 'bonusAttacks', 'extraUsed'];      // what the turn bar and the action rows read (actionpanel.js statusHtml, attackRows; engine blocked, extraLeft, fromPool)
// Its spells and features (#1712), cut to what the turn can use and laid out as the engine reads a monster's: the features it can use (`feats`: each line of its Spellcasting is one, with its
// `freeCast` spells and its `uses` a day; THRALL_FEAT_KEYS), what is left of those uses and of the pools they draw on (`uses`), the spells and slots a sheet gives it, and the save DC and spell attack
// bonus its casts use (`castStats`, as `spellStats` reckons them: its ability score is never sent). A trait that only changes a roll is no feature to use and is not sent.
function thrallCasting(state, e, rec) {
  // A line whose spells are all Reactions (Counterspell, Shield) is not one to use on its turn: a Reaction is set by standing instruction, which no player is sent, so it is left out and its uses with it.
  const onTurn = (f) => !Array.isArray(f.freeCast?.spells) || f.freeCast.spells.some((id) => SPELLS[id]?.time !== 'reaction');
  const feats = (Array.isArray(e.feats) ? e.feats : []).filter((f) => f && typeof f === 'object' && typeof f.id === 'string' && (f.freeCast !== undefined || f.action !== undefined) && onTurn(f));
  if (feats.length) {
    rec.feats = feats.map((f) => Object.fromEntries(THRALL_FEAT_KEYS.filter((k) => f[k] !== undefined).map((k) => [k, structuredClone(k === 'freeCast' && Array.isArray(f.freeCast.spells) ? { ...f.freeCast, spells: f.freeCast.spells.filter((id) => SPELLS[id]?.time !== 'reaction') } : f[k])])));
    const pools = new Set(feats.flatMap((f) => [f.id, ...(typeof f.action?.cost?.resource === 'string' ? [f.action.cost.resource] : [])]));
    const used = e.uses && typeof e.uses === 'object' ? Object.entries(e.uses).filter(([k, n]) => pools.has(k) && Number.isFinite(n)) : [];
    if (used.length) rec.uses = Object.fromEntries(used);
  }
  const known = Array.isArray(e.spells) ? e.spells.filter((id) => SPELLS[id]?.time !== 'reaction') : [];      // a Reaction spell is left out here as it is from the lines
  if (known.length) rec.spells = structuredClone(known);
  for (const k of ['slots', 'slotsMax']) if (e[k] && typeof e[k] === 'object' && Object.keys(e[k]).length) rec[k] = structuredClone(e[k]);
  if (e.pact !== undefined && rec.slotsMax) rec.pact = structuredClone(e.pact);
  if (e.castAbil && e.abil && Number.isFinite(e.prof) && (feats.length || rec.spells)) { const { dc, attack } = spellStats(e, state); rec.castStats = { dc, attack }; }
}
function thrallView(base, state, viewer) {
  if (isDM(viewer) || typeof viewer?.userId !== 'string' || !state.encounter) return base;
  const id = state.encounter.order[state.encounter.turn]?.id, e = typeof id === 'string' && Object.hasOwn(state.entities, id) ? state.entities[id] : null;
  if (!e || e.side === 'party' || e.bond?.dominated !== true || !commandedNow(state, e) || ownerOf(state, e) !== viewer.userId) return base;
  if (!base.entities?.[id] || classify(state, id) !== 'seen') return base;
  const rec = { ...base.entities[id], commanded: true };
  for (const k of ['speed', 'speeds']) if (e[k] !== undefined) rec[k] = structuredClone(e[k]);
  const own = new Set();
  for (const k of ['actions', 'attacks']) if (Array.isArray(e[k])) { rec[k] = structuredClone(e[k]); for (const a of e[k]) if (typeof a?.id === 'string') own.add(a.id); }
  for (const k of ['spent', 'charges']) {
    const kept = e[k] && typeof e[k] === 'object' ? Object.fromEntries(Object.entries(e[k]).filter(([a]) => own.has(a))) : {};
    if (Object.keys(kept).length) rec[k] = structuredClone(kept);
  }
  if (!homebrewBlock(e)) thrallCasting(state, e, rec);      // a homebrew foe's block is sent only to whoever runs the creature, and a foe is the DM's: its spells and features stay the DM's to cast (#1712)
  // The turn's own fields only, never the whole budget: `servant` (an Unseen Servant's moves, keyed by its id) and a mount's `mount` name other creatures. `attacks` names the creature's own actions.
  const b = state.encounter.budget ?? {}, budget = Object.fromEntries(THRALL_BUDGET.filter((k) => b[k] !== undefined).map((k) => [k, structuredClone(b[k])]));
  return { ...base, entities: { ...base.entities, [id]: rec }, ...(base.encounter ? { encounter: { ...base.encounter, budget } } : {}) };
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
  const sentCols = shownMap(state).cols;      // read once: it is asked for each hex of the arena below, and building its signature is the cost
  return {
    id: enc.id, center: { q: enc.center.q, r: enc.center.r }, radius: enc.radius,
    arena: Object.fromEntries(Object.keys(enc.arena).filter((k) => sentCols.has(k)).map((k) => [k, 1])), round: enc.round,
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

// `modules` (optional): the table's copies of its modules, { [alias]: { manifest, data } }, for the guided game's cue (`viewGuide`): the
// DM's view and a player's own part then carry `guide` while there is a cue for them, and `guideVideos` (`viewGuideVideos`) while a guide runs. Without it, a view is what it always was.
export function view(state, viewer, modules) {
  const cue = modules ? viewGuide(state, viewer, modules) : undefined, videos = modules ? viewGuideVideos(state, viewer, modules) : undefined;
  const guide = { ...(cue ? { guide: cue } : {}), ...(videos ? { guideVideos: videos } : {}) };
  if (isDM(viewer)) return cue || videos ? { ...state, ...guide } : state;
  return withPartyView(state, () => ({ ...forViewer(playerView(state), state, viewer), ...viewOwn(state, viewer), ...guide }));
}
// The part of a player's view that is theirs alone, laid over the party's shared view: their handouts, the shops shown to them (none to a
// player who is off watching, `watching: 'off'`), their own creatures' standing instructions, a reaction question, and what they wait on.
// The table server lays it over the shared view it keeps (server tables.js, stateFor), so `view()` and the server send the same (#1379).
export function viewOwn(state, viewer) {
  return withPartyView(state, () => ({ handouts: viewHandouts(state, viewer), shops: offWatcher(state, viewer) ? [] : viewShops(state, viewer), reactions: viewReactions(state, viewer), prompt: viewPrompt(state, viewer), waiting: orNone(viewWaiting(state, viewer)) }));
}
// An empty list is not sent at all, so a player who waits on nothing is sent what they were sent before the tray (and no field named for waiting).
const orNone = (list) => (list.length ? list : undefined);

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
  const shown = shownMap(state);      // once for the map and the sight below
  return {
    // No `seq`: it counts creatures as they are added, so it would tick when the DM adds a hidden one.
    version: state.version, clock: state.clock,
    settings: sentFields(state.settings ?? {}, SETTING_FIELDS),
    ...restField(state),
    map: structuredClone(shown.doc),
    entities,
    encounter: viewEncounter(state),
    // The rewards of the last fight: that they are waiting, or what the DM published (rewards.js).
    conclusion: playerConclusion(state.conclusion, (f) => foeName(state, f)),
    effects: viewEffects(state),
    scene: viewScene(state),
    ...(sightRule(state) !== 'rooms' ? { sight: structuredClone(shown.sight) } : {}),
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

// clipWall, reachOf and SQUARE_CLIP live in walls.js (engine/world.js `aimWall` judges what a player is sent by the same clip).
export { clipWall, SQUARE_CLIP };

// ---------- the guided first game's cue (docs/specs/guided-scenario.md, Decision 3; G3) ----------
// What the guide says to this viewer now, worked out from the table's copy of the module (`modules`: { [alias]: { manifest, data } }), the
// round and whose turn it is; nothing of it is stored in the game. There is a cue only while the DM runs a module's guided version
// (`campaign.guide`, engine/dm.js), in the fight it runs in, on a turn (not between turns), and only:
//   - to the player who owns the hero whose turn it is, when the guide has that hero's turn for this round, unless that player turned the guide
//     off (`campaign.guideOff`): { kind: 'turn', round, turn, do, sees?, why?, rule?, control?, expect?, video? }; and
//   - to the DM, on every scripted turn, the player's own cue (with `off: true` when its player turned the guide off), or a DM cue on the turn of a
//     creature of the encounter it names: { kind: 'dm', round, turn, encounter, cue, expect? }.
// From round `scripted + 1` it is the hints whose `from` the round has reached, { kind: 'hints', round, hints: [text] }, to the same people.
// Nobody else is sent anything, so the other players cannot tell whether a cue went out (packages/server/test/twin-worlds.test.js).
// A guide's hero is a pregen id: it names the party's one character whose sheet bears that pregen's name (a hero renamed, or two of one
// name, gets no cue). `expect` is filled in as the table would send it: `actor` is the creature whose turn it is (a DM cue's own `creature`,
// its place in the encounter, becomes that creature's id), and `{ hero }` and `{ encounter, creature }` aims become ids. A player's `expect` is
// left out whole when it aims at a creature the party does not know of, so a cue never names one. Pure.
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const said = (v) => (typeof v === 'string' && v.length ? v : undefined);
// The guide that runs: { c, run, mod, g } (the campaign, `campaign.guide`, the table's copy of the module and its `guide`), or null.
function guideRunning(state, modules) {
  const c = state?.campaign, run = c?.guide;
  if (!isObj(run) || typeof run.module !== 'string' || !isObj(c.modules) || !Object.hasOwn(c.modules, run.module)) return null;
  if (c.modules[run.module]?.status === 'retired') return null;
  const mod = isObj(modules) && Object.hasOwn(modules, run.module) ? modules[run.module] : null, g = mod?.data?.guide;
  return isObj(g) && Number.isInteger(g.scripted) ? { c, run, mod, g } : null;
}
// A video of the guide as a viewer is sent it.
const videoOf = (v) => ({ id: v.id, title: v.title, link: v.link ?? null, ...(Number.isInteger(v.seconds) ? { seconds: v.seconds } : {}), ...(typeof v.picture === 'string' ? { picture: v.picture } : {}) });
export function viewGuide(state, viewer, modules) {
  const found = guideRunning(state, modules);
  if (!found) return undefined;
  const { c, run, mod, g } = found;
  const enc = state.encounter;
  if (!enc || enc.id !== run.fight || enc.between || !Number.isInteger(enc.round)) return undefined;
  const id = enc.order?.[enc.turn]?.id, e = typeof id === 'string' && Object.hasOwn(state.entities, id) ? state.entities[id] : null;
  if (!e) return undefined;
  const dm = isDM(viewer), uid = viewer?.userId, alias = run.module, round = enc.round;
  const off = (u) => Array.isArray(c.guideOff) && c.guideOff.includes(u);
  // A player is sent a cue only on the turn of a hero they own, and not once they have turned the guide off.
  const theirs = !dm && typeof uid === 'string' && e.side === 'party' && ownerOf(state, e) === uid && !off(uid);
  if (!dm && !theirs) return undefined;
  if (round > g.scripted) {
    const hints = (Array.isArray(g.hints) ? g.hints : []).filter((h) => isObj(h) && Number.isInteger(h.from) && h.from <= round && said(h.text)).map((h) => h.text);
    return hints.length && (dm || e.side === 'party') ? { kind: 'hints', round, hints } : undefined;
  }
  const turns = (Array.isArray(g.turns) ? g.turns : []).filter((t) => isObj(t) && t.round === round);
  const heroes = guideHeroes(state, mod.data.pregens);
  const creatures = (name) => Object.values(state.entities).filter((x) => x.enc === `${alias}/${name}`)
    .sort((a, b) => Number(String(a.id).replace(/^\D+/, '')) - Number(String(b.id).replace(/^\D+/, ''))).map((x) => x.id);
  // An aim as the table sends it: an id, or null when it names nobody (or, for a player, a creature the party does not know of).
  const aim = (v) => {
    if (!isObj(v)) return null;
    const to = v.hero !== undefined ? heroes.get(v.hero) : v.encounter !== undefined && Number.isInteger(v.creature) ? creatures(v.encounter)[v.creature - 1] : undefined;
    if (typeof to !== 'string') return null;
    return dm || classify(state, to) !== 'hidden' ? to : null;
  };
  const filled = (list, actorOf) => {
    if (!Array.isArray(list) || !list.length) return undefined;
    const out = [];
    for (const a of list) {
      if (!isObj(a)) return undefined;
      const { creature, ...act } = structuredClone(a);
      act.actor = actorOf(creature);
      if (typeof act.actor !== 'string') return undefined;
      if (act.target !== undefined) { act.target = aim(a.target); if (act.target === null) return undefined; }
      if (Array.isArray(act.targets)) { act.targets = a.targets.map(aim); if (act.targets.includes(null)) return undefined; }
      out.push(act);
    }
    return out;
  };
  const pid = [...heroes].find(([, x]) => x === e.id)?.[0];
  const mine = pid === undefined ? null : turns.find((t) => !t.dm && t.actor === pid);
  if (mine) {
    const v = typeof mine.video === 'string' && Array.isArray(g.videos) ? g.videos.find((x) => isObj(x) && x.id === mine.video) : null;
    const expect = filled(mine.expect, () => e.id);
    return {
      kind: 'turn', round, turn: mine.id,
      ...(said(mine.sees) ? { sees: mine.sees } : {}), do: mine.do, ...(said(mine.why) ? { why: mine.why } : {}), ...(said(mine.rule) ? { rule: mine.rule } : {}),
      ...(isObj(mine.control) ? { control: { action: mine.control.action, ...(mine.control.pick !== undefined ? { pick: mine.control.pick } : {}) } } : {}),
      ...(expect ? { expect } : {}),
      ...(v ? { video: videoOf(v) } : {}),
      ...(dm && e.side === 'party' && off(ownerOf(state, e)) ? { off: true } : {}),
    };
  }
  if (!dm) return undefined;
  // A DM cue: its actions name their creature by its place in the encounter; the ones for the creature whose turn it is are filled in.
  const cue = turns.find((t) => t.dm === true && typeof t.encounter === 'string' && e.enc === `${alias}/${t.encounter}`);
  if (!cue) return undefined;
  const list = creatures(cue.encounter), now = (Array.isArray(cue.expect) ? cue.expect : []).filter((a) => isObj(a) && (a.creature === undefined || list[a.creature - 1] === e.id));
  const expect = filled(now, (n) => (n === undefined ? e.id : list[n - 1]));
  return { kind: 'dm', round, turn: cue.id, encounter: cue.encounter, cue: cue.cue, ...(expect ? { expect } : {}) };
}
// The module's heroes at this table: pregen id -> the id of the party's one character whose sheet bears that pregen's name.
function guideHeroes(state, pregens) {
  const out = new Map(), pcs = Object.values(state.entities).filter((x) => x.side === 'party' && x.kind === 'pc');
  for (const p of Array.isArray(pregens) ? pregens : []) {
    const name = isObj(p) && typeof p.id === 'string' ? said(p.sheet?.name) : undefined;
    if (!name) continue;
    const match = pcs.filter((x) => (x.sheet?.name ?? x.name) === name);
    if (match.length === 1) out.set(p.id, match[0].id);
  }
  return out;
}

// The guide's videos for the Videos row of a hero's sheet (docs/specs/guided-scenario.md, Decision 5): while the DM runs a module's guided
// version, { [creature id]: [{ id, title, link, seconds?, picture? }] } for each hero of the module, the videos of the guide's turns that name
// it and those whose `sheet` names it, in the order the guide lists them. A player is sent their own heroes' lists only (the heroes they
// own), the DM every hero's; a hero with no video has no entry, and a viewer with none is sent nothing (undefined). Turning the guide off
// stops the cues, not the sheet's videos. Pure.
export function viewGuideVideos(state, viewer, modules) {
  const found = guideRunning(state, modules);
  if (!found) return undefined;
  const { mod, g } = found, dm = isDM(viewer), uid = viewer?.userId;
  if (!dm && typeof uid !== 'string') return undefined;
  const videos = Array.isArray(g.videos) ? g.videos.filter((v) => isObj(v) && typeof v.id === 'string') : [];
  if (!videos.length) return undefined;
  const turns = Array.isArray(g.turns) ? g.turns.filter(isObj) : [];
  const out = {};
  for (const [pid, id] of guideHeroes(state, mod.data.pregens)) {
    const e = state.entities[id];
    if (!dm && ownerOf(state, e) !== uid) continue;
    const named = new Set(turns.filter((t) => !t.dm && t.actor === pid && typeof t.video === 'string').map((t) => t.video));
    const list = videos.filter((v) => named.has(v.id) || v.sheet === pid).map(videoOf);
    if (list.length) out[id] = list;
  }
  return Object.keys(out).length ? out : undefined;
}
