// What a viewer may know of a creature: how the party can know one (open, seen or hidden), the record of one it only sees, and the
// helpers that scrub a record sent whole. The base of the views: it imports from no other view module.
import { visibleConditions } from './modifiers.js';
import { concealedIn, partyView, seenName, sightRule } from './vision.js';
import { acNow, controllerOf } from './engine.js';

export { acShown, foeName, heldBy, hiddenIds, holdsShown, isDM, pick, scrub, seenRecord, sorted, tiedOpen, turnBeforeUnseen };
const isDM = (viewer) => viewer?.role === 'dm';

// How a viewer may know a creature: 'open' (full record), 'seen' (what you could
// tell by looking) or 'hidden' (not at all). A missing creature counts as hidden.
export function classify(state, id) {
  const e = Object.hasOwn(state.entities, id) ? state.entities[id] : undefined;
  if (!e) return 'hidden';
  if (e.side === 'party') return 'open';
  if (e.melded) return 'hidden';                             // merged with stone (Meld into Stone): known to nobody, as if it were not there
  if (concealedIn(state, e)) return 'hidden';              // hidden by the DM, hiding, or somewhere not yet seen (a flyer read from the state: the Fly spell, a mount that flies; #1513, DEBT T210)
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
  // A carried light is sent without the id of the lasting effect that keeps it (`fx`), or the item that sheds it (`of`): that is the engine's bookkeeping.
  const light = e.light?.fx !== undefined || e.light?.of !== undefined ? { light: { bright: e.light.bright, dim: e.light.dim, ...(e.light.item ? { item: e.light.item } : {}) } } : {};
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

// Is this creature the viewer's to run: the user `controllerOf` gives (its player, or its master's, up the bond).
export const controlledBy = (state, e, userId) => typeof userId === 'string' && userId !== '' && controllerOf(state, e) === userId;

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

// ---------- events ----------
const pick = (ev, keys) => {
  const out = {};
  for (const k of keys) if (ev[k] !== undefined) out[k] = ev[k];
  return out;
};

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
