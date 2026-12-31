// Glyph of Warding and Symbol (docs/specs/rules-expansion.md, "Build notes: manual spells C3, spell-laid glyphs"; #953, Engine 1; #957, Engine 2).
//
// The cast inscribes up to seven map objects of the `glyph` definition (one cell each, objects.js) and starts one lasting effect, `until dispelled`, that keeps what the
// cast chose: `fx.glyph = { kind: 'rune', steps, src, area }` and a part `{ target: caster, glyph: { map, ids } }`. Each object's own `glyph` field names the effect
// (`fx`) and says how it is set off: `on` ('enter', 'near' with `feet`, or 'use': opening the container it is `within`), `types` and `who` for whom, and `from`, the
// cast point the 10-foot rule is measured from. Layers: this module sits above resolve.js and below movement.js, casting.js, features.js and dm.js, which call it.
//
//  - `planGlyph` checks a cast whole before anything is spent (a refusal changes nothing); `inscribe` makes the objects and the effect after the spell's slot is spent.
//  - `goesOff` is what happens when something sets a glyph off: the other cells are spent, the effect ends ("triggered"), and one Explosive Rune goes off, found as a
//    Fireball finds its targets (world.js `aimArea`), by the glyph's own numbers (a dead caster's glyph still goes off).
//  - `openedWithin` is the container's opening; `glyphsBroken` is the DM's map edit moving a container or cell more than 10 feet from the cast point.
//  - Symbol is the same inscribing (`fx.glyph.kind` is 'symbol'). When it goes off its effect is not ended: it becomes a 60-foot Sphere zone for 10 minutes (`startSymbol`, zones.js) that
//    works at once on every creature in it and on each that enters it or ends a turn in it later, once a turn; what it puts on a creature is a child lasting effect of its own length.
// What players are sent is decided by view.js (an effect with a `glyph` part is withheld unless the party knows one of its objects) and the object's own state.
import { gridOf, col } from '../grid.js';
import { CONTENT } from '../content/index.js';
import { CREATURE_TYPES } from '../content/schema.js';
import { begin, sharedRolls } from '../effects.js';
import { startZone } from '../zones.js';
import { effectsOf, endEffect, ON, ROUND } from '../durations.js';
import { FT, footprint, measure, STEP_MAX, surfaces } from '../space.js';
import { objectDef, objectHexes } from '../walls.js';
import { DiceError } from '../rng.js';
import { fail, RuleError } from './shared.js';
import { aimArea, creatureType, nameFor, objectActor, objectName, objectOf, objectShown, objectZ, reveal, setObject } from './world.js';
import { resolve } from './resolve.js';

export const GLYPH_DEF = 'glyph';
export const GLYPH_CELLS = 7;                        // a cell and the six cells touching it: no larger than 10 feet across (squares: a 2 by 2 block)
export const GLYPH_BREAK = 10;                       // feet: a surface or container moved further than this from where the spell was cast breaks the glyph
export const NEAR_FEET = [5, 10, 15, 20, 25, 30];
const RUNE = { dice: 5, die: 8, area: { shape: 'sphere', size: 20 } };
const SYMBOL_AREA = { shape: 'sphere', size: 60 };
export const SYMBOL_MINUTES = 10;                    // the Sphere lasts this long from the moment the symbol goes off
// What each Symbol does to a creature in its Sphere: the save, and what a failure puts on it, with how long that lasts (a minute; Sleep, ten; the child effect has the length). The Dim Light, Fear's flight and Discord's talk are the DM's. A sleeper wakes on damage or a shake (#1617: `ends`, as the Sleep spell's Unconscious does).
const SYMBOL = {
  death: { steps: [{ save: 'con', half: true, onFail: [{ damage: '10d10', type: 'necrotic' }] }] },
  discord: { lasts: '1 minute', steps: [{ save: 'wis', onFail: [{ modifier: { on: 'attack.roll', op: 'disadvantage' } }, { modifier: { on: 'check', op: 'disadvantage' } },
    { manual: 'Symbol (Discord): the creature argues with the creatures around it, friend or foe, for 1 minute. The engine gives it Disadvantage on attack rolls and ability checks; the arguing is the DM\'s.' }] }] },
  fear: { lasts: '1 minute', steps: [{ save: 'wis', onFail: [{ condition: 'frightened' },
    { manual: 'Symbol (Fear): the creature must, on each of its turns for 1 minute, move at least 30 feet away from the symbol, if it can. The engine does not move it: the DM does.' }] }] },
  pain: { lasts: '1 minute', steps: [{ save: 'con', onFail: [{ condition: 'incapacitated' }] }] },
  sleep: { lasts: '10 minutes', steps: [{ save: 'wis', sleep: 'magic', onFail: [{ condition: 'unconscious', ends: { on: 'damaged', shake: true } }] }] },
  stunning: { lasts: '1 minute', steps: [{ save: 'wis', onFail: [{ condition: 'stunned' }] }] },
};
const isHex = (h) => !!h && typeof h === 'object' && Number.isInteger(h.q) && Number.isInteger(h.r);

export const glyphStep = (def) => (def?.effects ?? []).find((st) => st && 'glyph' in st) ?? null;
// Is this map object one a glyph spell inscribed?
export const isGlyph = (o) => o?.def === GLYPH_DEF && !!o.glyph;
// The lasting effect of a glyph object, or null when its spell is gone.
export const glyphFx = (s, o) => effectsOf(s).find((x) => x.id === o?.glyph?.fx && x.glyph) ?? null;

// The Explosive Rune's steps at a slot: a Dexterity save (the spell's DC), 5d8 of the chosen type, half on a success, and the spell's own `higher.slot.damage` for each level above its own.
function runeSteps(def, slot, type) {
  const m = /^(\d+)d(\d+)$/.exec(def.higher?.slot?.damage ?? ''), more = m && slot > def.level ? (slot - def.level) * +m[1] : 0, die = m ? +m[2] : RUNE.die;
  return [{ save: 'dex', half: true, onFail: [{ damage: `${RUNE.dice + (die === RUNE.die ? more : 0)}d${RUNE.die}`, type }] }];
}

// ---------- the cast ----------
// Checks the cast's glyph fields and returns the plan, or null for a spell that inscribes none. Refuses (fail) before anything is spent. `slot` is the level the
// cast spends; `ctx.role` decides what a refusal may say of things a player does not know of (a container or a door the party has not been shown is "No such object.").
export function planGlyph(s, e, sp, a, ctx, slot, { item = null, via = null } = {}) {
  const step = glyphStep(sp.def);
  if (!step) return null;
  const G = gridOf(s.map), far = measure(s, G), player = ctx.role !== 'dm';
  s.map && !s.map.holding || fail(`${sp.name} needs a map to inscribe a glyph on.`);
  // Where: the cell, up to six cells touching it, or a container.
  const within = a.within;
  let cells, level, container = null;
  if (within !== undefined) {
    a.at === undefined && a.cells === undefined || fail(`Name the container (\`within\`) or the cell (\`at\`) for ${sp.name}, not both.`);
    typeof within === 'string' || fail(`Name the container for ${sp.name} by its id.`);
    container = objectOf(s, within, ctx);
    const open = objectDef(container).use?.find((u) => u.id === 'open'), unlock = objectDef(container).use?.find((u) => u.id === 'unlock');
    (open && (open.from.includes(container.state) || unlock?.from.includes(container.state))) || fail(`The ${nameFor(s, container, ctx).toLowerCase()} can't hold a glyph: ${sp.name} needs something that closes and can be opened, not one that stands open.`);
    const near = Math.min(...objectHexes(container, G).map((h) => Math.min(...footprint(e, e.pos, G).map((f) => far(f, h)))));
    near * FT <= 5 || fail(`The ${nameFor(s, container, ctx).toLowerCase()} is out of reach: ${sp.name} is cast within Touch (5 ft).`);
    Math.abs(objectZ(s, container) - e.pos.z) <= STEP_MAX || fail(`The ${nameFor(s, container, ctx).toLowerCase()} is out of reach: ${sp.name} is cast within Touch (5 ft).`);
    cells = [{ q: container.at.q, r: container.at.r }];
    level = container.level;
  } else {
    isHex(a.at) || fail(`Pick the cell ${sp.name} is inscribed on (\`at\`).`);
    const extra = a.cells === undefined ? [] : a.cells;
    (Array.isArray(extra) && extra.length <= GLYPH_CELLS - 1 && extra.every(isHex)) || fail(`\`cells\` lists up to ${GLYPH_CELLS - 1} more cells touching the first.`);
    cells = [{ q: a.at.q, r: a.at.r }, ...extra.map((h) => ({ q: h.q, r: h.r }))];
    new Set(cells.map(col)).size === cells.length || fail('A cell is named twice.');
    if (G.kind === 'square') {
      const qs = cells.map((c) => c.q), rs = cells.map((c) => c.r);
      (cells.length <= 4 && Math.max(...qs) - Math.min(...qs) <= 1 && Math.max(...rs) - Math.min(...rs) <= 1) || fail(`A glyph on a square map is up to four squares in a block of two by two.`);
    } else cells.slice(1).every((c) => G.dist(cells[0], c) === 1) || fail(`Every cell must touch the first: a glyph is no larger than 10 feet across.`);
    // The ground: the surface of the first cell nearest the caster's height; the others must have ground on that level.
    const sf = surfaces(s.map, cells[0]).sort((x, y) => Math.abs(x.z - e.pos.z) - Math.abs(y.z - e.pos.z))[0];
    sf || fail('There is no ground there.');
    level = sf.level.id;
    cells.every((c) => s.map.levels.find((l) => l.id === level).tiles[col(c)]) || fail('There is no ground there.');
    Math.abs(sf.z - e.pos.z) <= STEP_MAX || fail(`That is out of reach: ${sp.name} is cast within Touch (5 ft).`);
    Math.min(...cells.flatMap((c) => footprint(e, e.pos, G).map((f) => far(f, c)))) * FT <= 5 || fail(`That is out of reach: ${sp.name} is cast within Touch (5 ft).`);
    // A door stands on an edge of its cell and no glyph is inscribed on it. A player is refused only for one the party has been shown.
    for (const o of s.map.objects) if (objectDef(o).kind === 'door' && o.level === level && cells.some((c) => c.q === o.at.q && c.r === o.at.r) && (!player || objectShown(s.map, o))) fail(`A door stands there: ${sp.name} is inscribed on a surface, not on a door.`);
  }
  // When it goes off: stepping on it or touching it ('enter'), coming within `feet` ('near'), opening its container ('use').
  const on = a.on ?? (container ? 'use' : 'enter');
  ['enter', 'near', 'use'].includes(on) || fail('A glyph goes off when something steps on it ("enter"), comes near it ("near", with `feet`) or opens its container ("use").');
  on === 'use' ? container || fail('Only a glyph inscribed within a container goes off when it is opened (`within`).') : !container || fail('A glyph inscribed within a container goes off when it is opened ("use").');
  if (on === 'near') NEAR_FEET.includes(a.feet) || fail(`Say how near it goes off (\`feet\`: ${NEAR_FEET.join(', ')}).`);
  else a.feet === undefined || fail('`feet` is for a glyph that goes off when something comes near it ("near").');
  if (a.types !== undefined) (Array.isArray(a.types) && a.types.length >= 1 && new Set(a.types).size === a.types.length && a.types.every((t) => CREATURE_TYPES.includes(t))) || fail(`\`types\` lists creature types (${CREATURE_TYPES.join(', ')}).`);
  a.who === undefined || ['any', 'foes'].includes(a.who) || fail('`who` is "any" or "foes".');
  // A Spell Glyph: a prepared spell of level 3 or lower (and no higher than the slot) that targets a creature or an area, cast as part of making the glyph, so its slot is spent now.
  let stored = null;
  if (a.stored !== undefined || a.storedSlot !== undefined) {
    step.glyph === 'rune' || fail(`${sp.name} stores no spell.`);
    typeof a.stored === 'string' && Object.hasOwn(CONTENT.spells, a.stored) || fail('Name the spell to store by its id (`stored`).');
    !item && !via || fail('A Spell Glyph is stored by a cast from a spell slot.');
    const st = CONTENT.spells[a.stored];
    e.spells.includes(a.stored) || fail(`${e.name} doesn't know ${st.name}.`);
    (st.level >= 1 && st.level <= 3 && st.level <= slot) || fail(`${st.name} is level ${st.level}: a Spell Glyph holds a prepared spell of level 1 to 3, no higher than the slot ${sp.name} is cast with.`);
    !st.target.self && (st.target.creature || st.target.area) || fail(`${st.name} doesn't target a creature or an area, so it can't be stored.`);
    Number.isInteger(a.storedSlot) && a.storedSlot >= st.level && a.storedSlot <= 9 || fail(`Name the slot the stored spell is cast with (\`storedSlot\`, ${st.level} to 9).`);
    (e.slots[a.storedSlot] ?? 0) - (a.storedSlot === slot ? 1 : 0) > 0 || fail(`${e.name} has no level ${a.storedSlot} spell slot left for ${st.name}.`);
    stored = { spell: st.id, name: st.name, level: st.level, slot: a.storedSlot };
  }
  return { cells, level, container: container?.id ?? null, on, ...(on === 'near' ? { feet: a.feet } : {}), ...(a.types ? { types: [...a.types] } : {}), ...(a.who === 'foes' ? { who: 'foes' } : {}), stored };
}

// The cast is under way (its slot spent, its lasting effect started): the glyph's objects go on the map and the effect keeps what the cast chose. A glyph a creature of the party
// inscribes is known to the party at once (`found`); the DM's or a monster's is `hidden` until it is found or goes off.
export function inscribe(s, e, sp, plan, fx, { slot, dc, type, took }, ev) {
  const level = s.map.levels.find((l) => l.id === plan.level), z = (c) => level.z + (level.tiles[col(c)]?.h ?? 0), ids = [];
  for (const c of plan.cells) {
    const id = `gl${++s.seq}`;
    ids.push(id);
    s.map.objects.push({ id, def: GLYPH_DEF, level: plan.level, at: { q: c.q, r: c.r }, state: e.side === 'party' ? 'found' : 'hidden', dc: { find: dc, save: dc },
      glyph: { fx: fx.id, on: plan.on, ...(plan.feet ? { feet: plan.feet } : {}), ...(plan.types ? { types: [...plan.types] } : {}), ...(plan.who ? { who: plan.who } : {}), ...(plan.container ? { within: plan.container } : {}),
        from: { q: plan.cells[0].q, r: plan.cells[0].r, z: z(plan.cells[0]) } } });
  }
  const symbol = glyphStep(sp.def).glyph === 'symbol';
  fx.glyph = { kind: symbol ? 'symbol' : 'rune', steps: symbol ? structuredClone(SYMBOL[type].steps) : runeSteps(sp.def, slot, type), src: { dc, name: sp.name, level: slot, caster: e.id, side: e.side }, area: { ...(symbol ? SYMBOL_AREA : RUNE.area) },
    ...(symbol ? { effect: type, ...(SYMBOL[type].lasts ? { lasts: SYMBOL[type].lasts } : {}) } : {}), ...(plan.stored ? { stored: plan.stored } : {}) };
  fx.parts.push({ target: e.id, glyph: { map: s.map.id, ids } });
  if (e.side !== 'party') for (const x of ev) if (x.type === 'effectStart' && x.fx === fx.id) x.hiddenGlyph = true;      // a hidden glyph's start is not told to players
  if (plan.stored) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name} holds ${plan.stored.name} (cast with a level ${plan.stored.slot} slot, spent now). When it goes off the DM casts it: it targets the creature that set the glyph off, or is centred on it.` });
  ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: `${sp.name} was inscribed ${plan.container ? 'within a container' : `on ${plan.cells.length} cell${plan.cells.length === 1 ? '' : 's'}`}; ${plan.on === 'use' ? 'it goes off when the container is opened' : plan.on === 'near' ? `it goes off when a creature comes within ${plan.feet} feet` : 'it goes off when a creature steps onto it'}${plan.types ? ` (only ${plan.types.join(', ')})` : ''}${plan.who === 'foes' ? ', sparing the caster\'s side' : ''}. ${took ? 'The powdered diamond was taken from the caster' : symbol ? 'The diamond (1,000 gp, consumed) is for the DM to take' : 'The diamond dust (200 gp, consumed) is for the DM to take'}. The engine does not make the glyph shed light, and seeing it, a password and what covers it are the DM's.` });
  return ids;
}

// ---------- going off ----------
// Something has set glyph object `o` off: `e` stepped on it, came near it, or opened its container. Returns true if the glyph went off (the walk ends there); false if it did not
// (the creature is not one it is set to catch: nothing is told of it, bar the DM when the engine could not tell the creature's type). `before` is the walk's snapshot call, made once
// before the first event, as `trip` makes it for a trap.
export function goesOff(s, o, e, ev, before = () => {}) {
  const g = o.glyph, fx = glyphFx(s, o);
  if (!fx) {
    // Its spell is gone (a saved game without its effect, a glyph the DM put back): nothing to set off. The DM is told, the mark is spent.
    ev.push({ type: 'manual', actor: e.id, name: objectName(o), partial: true, text: `${e.name} set off a glyph whose spell is gone. Nothing happened; the glyph is marked spent.` });
    setObject(s, o, 'spent', ev);
    return false;
  }
  const src = fx.glyph.src;
  if (g.who === 'foes' && e.side === src.side) return false;
  if (g.types) {
    const type = creatureType(e);
    if (type === null) { ev.push({ type: 'manual', actor: e.id, name: src.name, partial: true, text: `${e.name} came to a glyph set for ${g.types.join(', ')} only, and the engine cannot tell what kind of creature it is. It was left alone; if it is one of them, the DM sets the glyph off.` }); return false; }
    if (!g.types.includes(type)) return false;
  }
  before();
  ev.push({ type: 'triggered', object: o.id, name: objectName(o), id: e.id });
  // It is spent: this cell and the others of the cast, and the effect ends, before the rune goes off (nothing can set it off twice).
  const rec = fx.parts.find((p) => p.glyph)?.glyph;
  for (const id of rec?.ids ?? [o.id]) {
    const x = s.map.objects.find((y) => y.id === id && y.glyph?.fx === fx.id);
    if (x && x.state !== 'spent') setObject(s, x, 'spent', ev);
  }
  const at = { q: o.at.q, r: o.at.r, z: objectZ(s, o) }, spec = fx.glyph;
  if (spec.kind === 'symbol') return startSymbol(s, o, fx, at, ev);
  endEffect(s, ev, fx, 'triggered');
  // The Explosive Rune: every creature in the Sphere centred on the glyph, found as a Fireball's targets are (height and total cover count).
  if (spec.kind === 'rune') {
    let caught = null;
    try { caught = aimArea(s, { ...objectActor(s, o.id), size: 'medium' }, src.name, spec.area, 1000, at).targets; } catch (err) { if (!(err instanceof RuleError) || err instanceof DiceError) throw err; }
    if (!caught) ev.push({ type: 'manual', actor: null, name: src.name, partial: true, text: `${src.name} went off, but the engine could not lay out its Sphere there. The DM works out who is caught: ${spec.steps[0].onFail[0].damage} ${spec.steps[0].onFail[0].type}, a Dexterity save against DC ${src.dc} for half.` });
    else {
      for (const t of caught) reveal(s, t, ev);
      const steps = structuredClone(spec.steps);
      if (caught.length) {
        begin(s, { steps, actor: s.entities[fx.source] ? fx.source : null, targets: caught.map((t) => t.id), shared: sharedRolls(s, steps), src: { name: src.name, object: o.id, dc: src.dc, range: 1000, magic: true } });
        resolve(s, ev);
      }
    }
  }
  if (spec.stored) ev.push({ type: 'manual', actor: null, name: src.name, partial: true, text: `The Spell Glyph went off for ${e.name}: ${spec.stored.name} (level ${spec.stored.slot}, the caster's save DC ${src.dc}) targets ${e.name} or is centred on it. The DM casts it.` });
  return true;
}

// A Symbol has gone off (its objects are spent; `o` is the one that was set off): its lasting effect is not ended but becomes a 60-foot Sphere zone for 10 minutes from now, centred on
// the glyph, that works at once on every creature in it (found as a Fireball's are) and on each that enters it or ends a turn in it, once a turn (zones.js `startZone` with `atCast`).
// What a failed save puts on a creature is a child lasting effect of its own length (rolls.js `kid`, `src.child`). The caster may be dead or gone: `src` holds the numbers, `fx.source` the id.
function startSymbol(s, o, fx, at, ev) {
  // What the symbol does is read from `SYMBOL` by its kind, not from the copy `inscribe` made when it was cast (#1620, DEBT T361): a Symbol inscribed before the table was changed (Sleep's ending, #1617) goes off as the table says now.
  const spec = { ...fx.glyph, ...(SYMBOL[fx.glyph.effect] ? { steps: structuredClone(SYMBOL[fx.glyph.effect].steps), lasts: SYMBOL[fx.glyph.effect].lasts } : {}) }, src = spec.src;
  fx.lasts = `${SYMBOL_MINUTES} minutes`;
  fx.until = s.encounter ? { enc: s.encounter.id, round: s.encounter.round + Math.round(SYMBOL_MINUTES / ROUND) } : { clock: s.clock + SYMBOL_MINUTES };
  let lay = null;
  try { lay = aimArea(s, { ...objectActor(s, o.id), size: 'medium' }, src.name, spec.area, 1000, at); } catch (err) { if (!(err instanceof RuleError) || err instanceof DiceError) throw err; }
  if (!lay) {
    ev.push({ type: 'manual', actor: null, name: src.name, partial: true, text: `${src.name} went off, but the engine could not lay out its Sphere there. The DM runs it: a ${spec.effect} symbol, DC ${src.dc}, in a 60-foot-radius Sphere for ${SYMBOL_MINUTES} minutes.` });
    endEffect(s, ev, fx, 'triggered');
    return true;
  }
  const zsrc = { name: src.name, object: o.id, dc: src.dc, range: 1000, ...(spec.lasts ? { child: { lasts: spec.lasts, level: src.level, spell: fx.spell, source: fx.source } } : {}) };
  const caught = startZone(s, fx, { def: { on: ['enter', 'turnEnd'], once: 'turn', atCast: true }, area: spec.area, holder: { id: null, pos: at }, hexes: lay.hexes, origin: lay.origin ?? at, spare: [], steps: spec.steps, src: zsrc }, lay.targets);
  ev.push({ type: 'manual', actor: null, name: src.name, partial: true, text: `${src.name} (${spec.effect}) went off: for ${SYMBOL_MINUTES} minutes its 60-foot-radius Sphere works on each creature in it and each that enters it or ends a turn there (once a turn), a ${spec.steps[0].save.toUpperCase()} save against DC ${src.dc}. The Sphere is Dim Light, which the engine does not shed: the DM sets the light.` });
  // A creature the party does not know of, in the Sphere, is not revealed: the zone works on it as it does on one that walks in later, and the players are sent nothing of it (view.js).
  if (caught.length) {
    const steps = structuredClone(spec.steps);      // the roll is always shared, as an area spell's is: a creature the party does not know of, caught or not, must not change the dice players see
    begin(s, { steps, actor: s.entities[fx.source] ? fx.source : null, targets: caught.map((t) => t.id), shared: sharedRolls(s, steps), src: { ...structuredClone(zsrc), fx: fx.id, magic: true } });
    resolve(s, ev);
  }
  return true;
}

// The container `box` has just been opened by `e` (the `open` use): a glyph within it goes off. The first one that does ends the spell.
export function openedWithin(s, box, e, ev) {
  for (const o of [...s.map.objects]) if (isGlyph(o) && o.glyph.within === box.id && o.glyph.on === 'use' && (o.state === 'hidden' || o.state === 'found') && goesOff(s, o, e, ev)) return true;
  return false;
}

// ---------- breaking ----------
// The DM's map edit has moved things: a glyph whose cell or container is now more than 10 feet from where the spell was cast, or that is gone, is broken, and its spell ends
// without going off (the DM is told). Called after `mapEdit`.
export function glyphsBroken(s, ev) {
  const G = gridOf(s.map), far = measure(s, G);
  for (const fx of [...effectsOf(s)]) {
    const rec = fx.parts.find((p) => p.glyph && !p.ended)?.glyph;
    if (!rec || rec.map !== s.map?.id) continue;
    const broken = rec.ids.some((id) => {
      const o = s.map.objects.find((x) => x.id === id);
      if (!o || o.glyph?.fx !== fx.id) return true;
      if (o.state === 'spent') return false;
      const from = o.glyph.from, box = o.glyph.within ? s.map.objects.find((x) => x.id === o.glyph.within) : null;
      if (o.glyph.within && !box) return true;
      return [o, box].filter(Boolean).some((x) => x.level !== o.level || far(x.at, from) * FT > GLYPH_BREAK);
    });
    if (!broken) continue;
    ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${fx.name}: the surface or container was moved more than ${GLYPH_BREAK} feet from where the spell was cast (or taken away), so the glyph is broken and the spell ends without being triggered.` });
    endEffect(s, ev, fx, 'the glyph was broken');
  }
}

// The glyph objects of an ended effect come off the map, those still standing (a spent mark stays, as a trap's spent state does). `rec.map` is the map the cast was on.
export function endGlyph(s, ev, fx, rec) {
  if (s.map?.id !== rec.map || !Array.isArray(s.map.objects)) {
    if (rec.ids.length) ev?.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${fx.name} ended, but the map it was inscribed on is not the one in play, so the engine left the glyph there. The DM takes it off.` });
    return;
  }
  const mine = new Set(rec.ids);
  s.map.objects = s.map.objects.filter((o) => !(mine.has(o.id) && o.glyph?.fx === fx.id && o.state !== 'spent'));
}
ON.endGlyph = endGlyph;
