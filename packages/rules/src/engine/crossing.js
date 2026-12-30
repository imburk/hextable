// Teleportation Circle (docs/specs/rules-expansion.md, "Build notes: manual spells C4, Teleportation Circle"; #961 Engine 1, #963 Engine 2).
//
// The cast opens a portal: up to seven map objects of the `portal` definition (a cell and the six touching it; squares: a 2 by 2 block), all naming one lasting effect, `fx.portal = { node, entry, src }`
// (the circle whose sigil the caster named, and the place the portal is in) with a part `{ target: caster, portal: { map, ids } }` that lists the objects. The portal is a gate out: nothing
// comes back through it. A creature that walks into one is not moved inside the walk (`arrive` replaces the map, the creatures and the effects the walking loop still holds): `trip` queues it
// (`s.crossing`, transient: empty between actions) and `crossOver`, which `engine.js` calls once after every action's handler, takes the queue through (`engine/travel.js`, `arrive` for the party,
// `placeIn` for anyone else, so the table follows the party and a monster crossing alone moves nothing of the table's).
//
//  - `planPortal` checks a cast whole before anything is spent (a refusal changes nothing). What it says depends only on what the caster knows: never on whether the far place has been visited,
//    is full, or has a creature near its circle the party does not know of. Those failures belong to the crossing, and are told to the DM alone.
//  - `layPortal` makes the objects and the effect's record, after the spell's slot is spent.
//  - `crossOver` closes portals (outside a fight: at the caster's next action that is not a move into it, or when the clock moves; a fight beginning closes them, resolve.js; time running out and
//    Dispel are the lasting effect's own), takes the queued creatures through, and takes the objects of an ended portal off the map.
// What players are sent is decided by view.js: the effect of a caster they do not know of is not sent, and no part of a portal names its place (the part is sent as `{ target }`).
import { gridOf, col } from '../grid.js';
import { effectsOf, endEffect } from '../durations.js';
import { FT, footprint, measure, STEP_MAX, surfaces } from '../space.js';
import { objectDef } from '../walls.js';
import { hasWorld, sigilsOf } from '../known.js';
import { isBattle, nodeOf, parkedOf, placeName } from '../places.js';
import { DiceError } from '../rng.js';
import { fail, RuleError } from './shared.js';
import { objectShown } from './world.js';
import { arrive, placeIn } from './travel.js';
import { GLYPH_CELLS } from './glyphs.js';
import { takeFar } from './teleports.js';

export const PORTAL_DEF = 'portal';
export const PORTAL_REACH = 10;                      // feet: the circle is drawn within 10 feet of the caster
const isHex = (h) => !!h && typeof h === 'object' && Number.isInteger(h.q) && Number.isInteger(h.r);
export const portalStep = (def) => (def?.effects ?? []).find((st) => st && 'portal' in st) ?? null;
const isPortalFx = (fx) => !!fx?.portal && typeof fx.portal === 'object';

// ---------- the cast ----------
// Checks the cast's portal fields and returns the plan, or null for a spell that opens none. Refuses (fail) before anything is spent. A refusal depends on the caster's own knowledge alone (what it
// knows of the place it stands in and of the circle it names) and on the ground it draws on, as the cells of a glyph do (a door the party has not been shown does not count).
export function planPortal(s, e, sp, a, ctx) {
  if (!portalStep(sp.def)) return null;
  hasWorld(s) || fail(`${sp.name} opens a portal to a circle of the world, and this table has no world.`);
  (typeof s.place === 'string' && nodeOf(s, s.place)) || fail(`${sp.name} opens a portal out of a place of the world, and the map in play is not one. Add it as a place first.`);
  (s.map && !s.map.holding) || fail(`${sp.name} needs ground to be drawn on.`);
  typeof a.node === 'string' && typeof a.entry === 'string' || fail(`Name the circle ${sp.name} opens a portal to (\`node\` and \`entry\`).`);
  sigilsOf(s, e.id).some((g) => g.node === a.node && g.entry === a.entry) || fail(`${e.name} does not know the sigil of that circle.`);
  a.node !== s.place || fail(`That circle is in this place: ${sp.name} opens a portal to a circle in another place.`);
  const G = gridOf(s.map), far = measure(s, G), player = ctx.role !== 'dm';
  isHex(a.at) || fail(`Pick the cell ${sp.name} is drawn on (\`at\`).`);
  const extra = a.cells === undefined ? [] : a.cells;
  (Array.isArray(extra) && extra.length <= GLYPH_CELLS - 1 && extra.every(isHex)) || fail(`\`cells\` lists up to ${GLYPH_CELLS - 1} more cells touching the first.`);
  const cells = [{ q: a.at.q, r: a.at.r }, ...extra.map((h) => ({ q: h.q, r: h.r }))];
  new Set(cells.map(col)).size === cells.length || fail('A cell is named twice.');
  if (G.kind === 'square') {
    const qs = cells.map((c) => c.q), rs = cells.map((c) => c.r);
    (cells.length <= 4 && Math.max(...qs) - Math.min(...qs) <= 1 && Math.max(...rs) - Math.min(...rs) <= 1) || fail(`A portal on a square map is up to four squares in a block of two by two.`);
  } else cells.slice(1).every((c) => G.dist(cells[0], c) === 1) || fail('Every cell must touch the first: the circle is 5 feet in radius.');
  const sf = surfaces(s.map, cells[0]).sort((x, y) => Math.abs(x.z - e.pos.z) - Math.abs(y.z - e.pos.z))[0];
  sf || fail('There is no ground there.');
  const level = sf.level.id;
  cells.every((c) => s.map.levels.find((l) => l.id === level).tiles[col(c)]) || fail('There is no ground there.');
  const reach = `That is out of reach: ${sp.name} is cast within ${PORTAL_REACH} feet.`;
  Math.abs(sf.z - e.pos.z) <= PORTAL_REACH || fail(reach);
  Math.min(...footprint(e, e.pos, G).map((f) => far(f, cells[0]))) * FT <= PORTAL_REACH || fail(reach);
  for (const o of s.map.objects) if (objectDef(o).kind === 'door' && o.level === level && cells.some((c) => c.q === o.at.q && c.r === o.at.r) && (!player || objectShown(s.map, o))) fail(`A door stands there: ${sp.name} is drawn on the ground, not on a door.`);
  return { cells, level, node: a.node, entry: a.entry };
}

// The cast is under way (its slot spent, its lasting effect started, the clock moved): the portal's objects go on the map and the effect keeps where it leads. A portal a creature of the party opens
// is known to the party at once; the DM's or a monster's is `hidden` until it is found (view.js sends only the objects the party may know of).
export function layPortal(s, e, plan, fx, dc) {
  const ids = [];
  for (const c of plan.cells) {
    const id = `po${++s.seq}`;
    ids.push(id);
    s.map.objects.push({ id, def: PORTAL_DEF, level: plan.level, at: { q: c.q, r: c.r }, state: e.side === 'party' ? 'open' : 'hidden', dc: { find: dc }, portal: { fx: fx.id } });
  }
  fx.portal = { node: plan.node, entry: plan.entry, src: s.place, clock: s.clock, fresh: true };
  fx.parts.push({ target: e.id, portal: { map: s.map.id, ids } });
  return ids;
}

// ---------- stepping in ----------
// `e` has stepped into portal object `o` (movement.js, `trip`): queued, to be taken through when the action is done. False when the portal has no effect to go through (the DM drew it, or its spell
// is gone): the DM's generic trap path then tells the DM.
export function enterPortal(s, e, o) {
  const fx = (s.effects ?? []).find((x) => x.id === o.portal?.fx && isPortalFx(x));
  if (!fx) return false;
  (s.crossing ??= []).push({ id: e.id, fx: fx.id });
  return true;
}

// ---------- after the action ----------
// Called once by engine.js after every action's handler, with the action and its context. `s.crossing` is the queue `trip` made; it is empty again when this returns.
export function crossOver(s, ev, action, ctx) {
  const queue = Array.isArray(s.crossing) ? s.crossing : [];
  delete s.crossing;
  if ((s.effects ?? []).some(isPortalFx)) close(s, ev, action, queue);
  closeParked(s, ev, action);
  if (queue.length) takeThrough(s, ev, queue, ctx);
  takeFar(s, ev, ctx);                                 // a Teleport or Word of Recall of this action (engine/teleports.js)
  sweep(s);
}

// Action types that name a creature in `actor` but are not that creature acting: the DM's tools (`engine/dm.js`) and the sheet edits (`engine/characters.js`) that carry `actor`, read from those handler
// tables (#995; `portal-close.test.js` checks the list against them, so a new one is a decision). Anything else with an `actor` is the creature doing something, whoever sends it (the DM runs
// monsters, a solo player runs everyone), so a master directing its familiar (`companionOrder`, `command`, `dismiss`, `recall`) acts too, while `bond`, `legendarySet` and the `companion` auto-play toggle are settings; so a new creature action closes the portal by default, the safe side.
export const NOT_ACTING = new Set([
  'place', 'remove', 'reveal', 'setLight', 'condition', 'setHp', 'harm', 'mend', 'setAc', 'inspire',
  'rollHp', 'rerollHp', 'setSpeed', 'editCharacter', 'setSheet', 'refresh', 'levelUp', 'setSize', 'give',
  'bond', 'legendarySet', 'companion', 'rename',
  'diceFrom',      // which dice a creature's controller rolls (outside dice, Decision 1): a choice about it, not the creature doing something
]);
const acts = (action, who) => typeof action?.actor === 'string' && action.actor === who && !NOT_ACTING.has(action.type);

// Outside a fight a portal closes at the caster's next action that is not a move into it, and when the clock moves. (The cast itself, which made it, is neither.)
function close(s, ev, action, queue) {
  for (const fx of [...s.effects]) {
    if (!isPortalFx(fx)) continue;
    if (fx.portal.fresh) { delete fx.portal.fresh; continue; }
    const entering = queue.some((q) => q.fx === fx.id && q.id === fx.source);
    if (fx.portal.clock !== s.clock) endEffect(s, ev, fx, 'time passed');
    else if (acts(action, fx.source) && !entering) endEffect(s, ev, fx, 'the caster did something else');
  }
}

// A caster that crossed and then acts where it is closes the portal it left behind in a parked place, as it would have in the place it was laid.
function closeParked(s, ev, action) {
  const who = action?.actor;
  if (typeof who !== 'string' || !Object.hasOwn(s.entities, who) || !acts(action, who)) return;
  for (const rec of Object.values(s.parked ?? {})) {
    for (const fx of [...(rec?.effects ?? [])]) {
      if (!isPortalFx(fx) || fx.source !== who) continue;
      endEffect(rec, ev, fx, 'the caster did something else');
      if (Array.isArray(rec.map?.objects)) {
        for (const o of rec.map.objects) if (o.portal?.fx === fx.id && rec.map.seen?.objects) { delete rec.map.seen.objects[o.id]; if (rec.map.seen.at) delete rec.map.seen.at[o.id]; }
        rec.map.objects = rec.map.objects.filter((o) => o.portal?.fx !== fx.id);
      }
    }
  }
}

// Each portal's group goes through: the party's creatures by `arrive` (the table goes with them; those who stay are parked where they were), anyone else by `placeIn` (the table stays). A
// crossing that cannot be made (the place was never visited and no map comes with it, sixteen places are parked, nobody has room) is told to the DM alone: the creatures stay where they stepped, and
// what the players are sent never depends on it.
function takeThrough(s, ev, queue, ctx) {
  const groups = new Map();
  for (const q of queue) {
    if (typeof q?.id !== 'string' || !Object.hasOwn(s.entities, q.id) || s.entities[q.id].dead) continue;
    const list = groups.get(q.fx) ?? groups.set(q.fx, []).get(q.fx);
    if (!list.includes(q.id)) list.push(q.id);
  }
  for (const [fxId, ids] of groups) {
    const fx = (s.effects ?? []).find((x) => x.id === fxId && isPortalFx(x));
    if (!fx) continue;
    for (const party of [false, true]) {
      const going = ids.filter((id) => Object.hasOwn(s.entities, id) && (s.entities[id].side === 'party') === party);
      if (going.length) through(s, ev, fx, going, party, ctx);
    }
  }
}
function through(s, ev, fx, ids, party, ctx) {
  const to = fx.portal.node, names = ids.map((id) => s.entities[id].name);
  try {
    if (party) {
      const need = isBattle(nodeOf(s, to)) && !parkedOf(s, to), map = need && typeof ctx?.nodeMap === 'function' ? ctx.nodeMap(to) : undefined;
      arrive(s, map === undefined ? {} : { map }, ev, { to, ids, entry: fx.portal.entry, portal: true, ctx });
    } else {
      const need = isBattle(nodeOf(s, to)) && !parkedOf(s, to) && to !== s.place, map = need && typeof ctx?.nodeMap === 'function' ? ctx.nodeMap(to) : undefined;
      placeIn(s, { who: ids, node: to, entry: fx.portal.entry }, ctx, ev, map === undefined ? {} : { map });
    }
  } catch (err) {
    // A place that will not take them is told to the DM. Dice `roll` will not throw are not that: they are refused part way through the arrival, so the refusal goes on
    // up and the game is put back (engine.js, the settle phase), never left half-arrived (#1407, review).
    if (!(err instanceof RuleError) || err instanceof DiceError) throw err;
    ev.push({ type: 'manual', actor: ids[0], name: fx.name, partial: true, text: `${names.join(' and ')} stepped into the portal to ${placeName(s, to)}, but could not be taken through: ${err.message} ${ids.length > 1 ? 'They stay' : `${names[0]} stays`} where ${ids.length > 1 ? 'they' : 'it'} stood. If the portal should have taken ${ids.length > 1 ? 'them' : 'it'}, send ${ids.length > 1 ? 'them' : 'it'} with \`place\`.` });
  }
}

// The objects of a portal whose effect is gone (ended by time, a fight, the DM, Dispel Magic, the caster's next action) come off the map.
export function sweep(s) {
  const objs = s.map?.objects;
  if (!Array.isArray(objs) || !objs.some((o) => o.portal)) return;
  const live = new Set((s.effects ?? []).filter(isPortalFx).map((x) => x.id)), gone = objs.filter((o) => o.portal && !live.has(o.portal.fx));
  if (!gone.length) return;
  s.map.objects = objs.filter((o) => !gone.includes(o));
  for (const o of gone) if (s.map.seen?.objects) { delete s.map.seen.objects[o.id]; if (s.map.seen.at) delete s.map.seen.at[o.id]; }
}
