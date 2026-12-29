// The effect steps that work on map objects and tiles: ignite, damage, push, disintegrate, outline, overgrow, and a light cast on an object.
import { gridOf, col } from '../grid.js';
import { SPELLS } from '../content/index.js';
import { OBJECT_SIZES } from '../content/schema.js';
import { walk as walkSteps } from '../effects.js';
import { effectsOf, endEffect } from '../durations.js';
import { FT, measure, STEP_MAX } from '../space.js';
import { memoryOf, objectKnown, partyView, sightRule, unknown } from '../vision.js';
import { objectDef, objectSegment } from '../walls.js';
import { overgrow } from '../map.js';
import { living } from './shared.js';
import { aimArea, lookAround, objectShown, objectName, toldName, objectZ, isPile, areaObjects, setObject, objectPlan, planBlocker, moveObject, objectBlocker, objectSharing, litFollow } from './world.js';

// The `objects` step (`{ ignite: true }`: Burning Hands, Fireball), once for the cast: every map object in the area that has a `lit` state is put in it (`setObject`: its light follows, and what a lit object is linked to).
// The area is the one the cast event names (its cells) with the heights the spell's shape reaches (world.js `areaObjects`). Objects carry no mark for what is flammable, so only a `lit` state counts; the others the
// area reaches (a door, a chest) are named to the DM in one note, who judges them. Before anything changes, each object's whole plan (itself and what its links would change) is checked (world.js `planBlocker`):
// one that is not found yet, or would shut a creature in or block a way, is left to the DM with all of its plan, and nothing is half done. The guard for the players: an object whose state is `hidden` is left as it
// is (a lit object would show itself, its light and its line in the log); the DM alone is told. A spell that reaches no object says nothing.
function igniteObjects(s, ev, f, handOver) {
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell), caster = s.entities[f.actor], area = SPELLS[f.src.spell]?.area;
  if (!cast?.hexes || !caster || !area || !s.map || s.map.holding) return handOver(`${f.src.name} sets flammable objects in its area alight, which the engine cannot find on this map. The DM puts them in their burning state.`);
  igniteList(s, ev, f.actor, f.src.name, areaObjects(s, caster, { hexes: cast.hexes, origin: f.src.origin ?? null, area }));
}
// The core of both: put each of `objs` that can burn in its `lit` state, and tell the DM what was left (see above). An object marked `held` ("not being worn or carried") is left in both; `held: true` (a zone's touch) also gives it a note to the DM, the cast's step (the engine can tell from the mark) says nothing.
function igniteList(s, ev, actor, name, objs, { held: heldToo = false } = {}) {
  const lit = [], left = [], other = [], worn = [];
  for (const o of objs) {
    const d = objectDef(o);
    if (d.states[o.state]?.hidden) { if (Object.hasOwn(d.states, 'lit')) left.push(o); continue; }
    if (o.held) { if (heldToo) worn.push(o); continue; }       // worn or carried: the cast's step is told so by the mark and leaves it silently; a zone's touch names it to the DM
    if (!Object.hasOwn(d.states, 'lit')) { other.push(o); continue; }
    if (o.state === 'lit') continue;
    const plan = objectPlan(s, o, 'lit');
    if (planBlocker(s, plan)) left.push(o);
    else lit.push(o);
  }
  for (const o of lit) if (o.state !== 'lit') setObject(s, o, 'lit', ev);       // an earlier one's links may have lit it already
  const names = (xs) => xs.map(objectName).join(', ');
  if (left.length) ev.push({ type: 'manual', actor, name, partial: true, text: `${name}: ${names(left)} could burn but the engine left ${left.length === 1 ? 'it' : 'them'} as ${left.length === 1 ? 'it was' : 'they were'} (not found yet, or linked to something that is, or setting ${left.length === 1 ? 'it' : 'them'} alight would change a way through or shut a creature in). The DM sets ${left.length === 1 ? 'it' : 'them'} alight if the fire would reach.` });
  if (worn.length) ev.push({ type: 'manual', actor, name, partial: true, text: `${name}: ${names(worn)} ${worn.length === 1 ? 'is' : 'are'} worn or carried, so the engine did not set ${worn.length === 1 ? 'it' : 'them'} alight. The DM says whether the fire reaches ${worn.length === 1 ? 'it' : 'them'}.` });
  if (other.length) ev.push({ type: 'manual', actor, name, partial: true, text: `${name}: ${names(other)} in the area ${other.length === 1 ? 'has' : 'have'} no burning state. The DM says whether ${other.length === 1 ? 'it is' : 'they are'} flammable and starts ${other.length === 1 ? 'it' : 'them'} burning.` });
}
// A zone that touches objects (`zone.touch`, Flaming Sphere): `places` are the spots the zone has been over since last time, each { hexes, origin } as the zone was laid out there (its cells now, and each step of a roll). The objects
// each reaches (world.js `areaObjects`, the zone's own shape from `origin`) are put alight once between them, by the same rule as a cast's `ignite` (`igniteList`: hidden or unfound ones are left silently to the players and named to the DM alone).
export function igniteTouched(s, ev, fx, places) {
  const caster = s.entities[fx.source], area = fx.zone?.area;
  if (!caster || !area || !s.map || s.map.holding) return;
  const seen = new Set(), objs = [];
  // "Touched" is the sphere's own cell (#1287), not the cells round it that its area lays out for damage: the cells are cut to the one `origin` stands on.
  for (const { origin } of places) for (const o of areaObjects(s, caster, { hexes: [origin], origin, area })) if (!seen.has(o)) { seen.add(o); objs.push(o); }
  igniteList(s, ev, fx.source, fx.name, objs, { held: true });
}
// The `objects` step's other op, `{ damage: true }` (Shatter: "a nonmagical object that isn't being worn or carried also takes the damage if it's in the spell's area"), once for the cast: the spell's damage
// total (the shared roll of its first damage step, the same for every creature and every object), with no save, comes off the Hit Points of each map object the area reaches (`areaObjects`). Hit Points are the
// placed object's `hp`, else its definition's (the first blow writes both `hp` and `maxHp`). At 0 the object goes to the state its definition `breaks` into (`setObject`, so its links follow). Left alone: an object
// worn or carried (`held`), a magical one, one already broken, and one the party has not found (a state that is `hidden`: breaking it would show it); Poison and Psychic damage, which objects are immune to,
// does nothing. The DM alone is told (`partial` notes) what the engine cannot do: an object with no Hit Points, one with no state to break into, one whose breaking would shut a creature in or block a way
// (left whole), and the objects left because they are not found. Players are sent an `object` event (verb `damaged` or `broke`) only for what they can see, and never a number.
// The things on the map that `damageObjects` will take Hit Points from for this frame, of those the party knows of (vision.js `objectKnown`): what a shared roll put to an outside roller
// goes by (effects.js `putShared`: the roll is asked for before a thing takes its number, where it will land on one the party knows of: `objectShown` under the rooms rule, `objectKnown` under los and light). The same choice as below, read and nothing changed.
export function objectsStruck(s, ev, f) {
  if (!f.steps?.some((st) => st.objects?.damage === true)) return [];
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell), caster = s.entities[f.actor], area = SPELLS[f.src.spell]?.area;
  let dmg = null;
  walkSteps(f.steps, (st, at, inAttack) => { if (!dmg && 'damage' in st && !inAttack) dmg = { st, at }; });
  if (!cast?.hexes || !caster || !area || !s.map || s.map.holding || !dmg || ['poison', 'psychic'].includes(dmg.st.type)) return [];
  return areaObjects(s, caster, { hexes: cast.hexes, origin: f.src.origin ?? null, area }).filter((o) => {
    const d = objectDef(o);
    return !o.held && !o.magical && !(d.breaks !== undefined && o.state === d.breaks) && !d.states[o.state]?.hidden && Number.isInteger(o.hp ?? d.hp) && (sightRule(s) === 'rooms' ? objectShown(s.map, o) : objectKnown(s, o));
  });
}
function damageObjects(s, ev, f, handOver) {
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell), caster = s.entities[f.actor], area = SPELLS[f.src.spell]?.area;
  let dmg = null;
  walkSteps(f.steps, (st, at, inAttack) => { if (!dmg && 'damage' in st && !inAttack) dmg = { st, at }; });
  const r0 = dmg && f.shared?.[dmg.at], total = typeof r0 === 'number' ? r0 : r0?.total;
  if (!cast?.hexes || !caster || !area || !s.map || s.map.holding || !Number.isInteger(total)) return handOver(`${f.src.name} damages the objects in its area, which the engine cannot find on this map. The DM damages the unworn, uncarried nonmagical objects there.`);
  if (['poison', 'psychic'].includes(dmg.st.type) || total <= 0) return;
  const noHp = [], noBreak = [], left = [], stuck = [];
  for (const o of areaObjects(s, caster, { hexes: cast.hexes, origin: f.src.origin ?? null, area })) {
    const d = objectDef(o);
    if (o.held || o.magical || (d.breaks !== undefined && o.state === d.breaks)) continue;
    if (d.states[o.state]?.hidden) { left.push(o); continue; }
    const had = o.hp ?? d.hp;
    if (!Number.isInteger(had)) { noHp.push(o); continue; }
    const to = had - total <= 0 ? d.breaks : null;
    if (to !== null && to !== undefined) {
      // The whole plan is checked first: nothing is half done. A state that newly blocks a way, or a creature in its place, or a linked object not found yet, leaves it whole.
      const plan = objectPlan(s, o, to);
      if (plan.some(([x, st]) => { const xd = objectDef(x); return xd.states[x.state]?.hidden || !Object.hasOwn(xd.states, st) || (xd.states[st].blocks.includes('move') && (!xd.states[x.state].blocks.includes('move') || living(s).some((c) => col(c.pos) === col(x.at) && c.pos.z === objectZ(s, x))) && !objectSegment(x, gridOf(s.map))); })) { stuck.push(o); continue; }
    }
    o.maxHp ??= had;
    o.hp = Math.max(0, had - total);
    if (o.hp > 0) ev.push({ type: 'object', object: o.id, name: objectName(o), state: o.state, stateName: d.states[o.state].name, verb: 'damaged' });
    else if (to === null || to === undefined) { ev.push({ type: 'object', object: o.id, name: objectName(o), state: o.state, stateName: d.states[o.state].name, verb: 'damaged' }); noBreak.push(o); }
    else setObject(s, o, to, ev, null, 'broke');
  }
  const names = (xs) => xs.map(objectName).join(', '), is = (xs) => (xs.length === 1 ? 'is' : 'are'), it = (xs) => (xs.length === 1 ? 'it' : 'them');
  const tell = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name}: ${text}` });
  if (left.length) tell(`${names(left)} ${is(left)} in the area but not found yet, so the engine left ${it(left)} as ${it(left)} ${is(left) === 'is' ? 'was' : 'were'}. The DM applies ${total} damage if the blast would reach ${it(left)}.`);
  if (stuck.length) tell(`${names(stuck)} would break (${total} damage), but breaking ${it(stuck)} would change a way through, shut a creature in or change something not found yet, so the engine left ${it(stuck)} whole. The DM breaks ${it(stuck)}.`);
  if (noBreak.length) tell(`${names(noBreak)} ${is(noBreak)} at 0 Hit Points and has nothing to break into. The DM says what is left of ${it(noBreak)}.`);
  if (noHp.length) tell(`${names(noHp)} in the area ${noHp.length === 1 ? 'has' : 'have'} no Hit Points. The DM applies ${total} damage to ${it(noHp)} if ${noHp.length === 1 ? 'it is' : 'they are'} not worn, carried or magical.`);
}
// The `objects` step's third op, `{ push: <feet> }` (Thunderwave: "unsecured objects that are completely within the Cube are automatically pushed 10 feet away from you"), once for the cast. Each map object the area
// holds entirely (`areaObjects` with `whole`: a one-cell object in a cell of the area, its 5 feet inside the shape's height) that is `loose` (its own mark, else its definition's; not loose by default) and not `held`
// goes `push / 5` cells straight away from where the area starts (the caster), one object at a time, the far ones first so that a near one is not stopped by a far one it would have followed. It stops short at the
// last good cell (world.js `objectBlocker`: the map's edge, water or a rise, a wall, a thing that fills the cell, a creature the party knows of) and the DM is told how far it went. The DM alone is told of the rest:
// objects not marked loose, an object the party has not found (left as it is: moving it would show it), one under the caster, an object that landed with something the party has not found, and a plate it landed on.
// Players are sent an `object` event (verb `moved`, from and to) for the ends they can see (view.js).
function pushObjects(s, ev, f, handOver, feet) {
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell), caster = s.entities[f.actor], area = SPELLS[f.src.spell]?.area;
  if (!cast?.hexes || !caster || !area || !s.map || s.map.holding) return handOver(`${f.src.name} pushes the unsecured objects in its area ${feet} feet away from the caster, which the engine cannot find on this map. The DM moves them.`);
  const G = gridOf(s.map), from = f.src.origin ?? caster.pos, cells = feet / FT;
  const found = areaObjects(s, caster, { hexes: cast.hexes, origin: f.src.origin ?? null, area, whole: true }).map((o) => ({ o, d: G.dist(from, o.at) })).sort((a, b) => b.d - a.d).map((x) => x.o);
  const fixed = [], left = [], under = [], short = [], sharing = [];
  for (const o of found) {
    const d = objectDef(o);
    if (o.held) continue;
    if (d.states[o.state]?.hidden) { left.push(o); continue; }
    if (!(o.loose ?? d.loose ?? false)) { fixed.push(o); continue; }
    const d0 = G.dist(from, o.at);
    if (d0 === 0) { under.push(o); continue; }
    let cur = { q: o.at.q, r: o.at.r }, why = null, steps = 0;
    for (; steps < cells; steps++) {
      const w = G.toWorld(cur), c = G.toWorld(from), dc = G.dist(from, cur);
      const next = G.neighbors(cur).filter((n) => G.dist(from, n) === dc + 1).map((n) => { const nw = G.toWorld(n); return { n, straight: (nw.x - w.x) * (w.x - c.x) + (nw.z - w.z) * (w.z - c.z) }; }).sort((a, b) => b.straight - a.straight);
      const step = next[0]?.n;                                                    // the straightest cell only: it does not slide round what is in the way
      why = step ? objectBlocker(s, o, cur, step) : 'edge';
      if (why) break;
      cur = { q: step.q, r: step.r };
    }
    if (cur.q === o.at.q && cur.r === o.at.r) { short.push({ o, why, did: 0 }); continue; }
    const share = objectSharing(s, o, cur);
    if (moveObject(s, o, cur, ev)) { short.push({ o, why: 'blocked', did: 0 }); continue; }
    if (steps < cells) short.push({ o, why, did: steps });
    if (share.length) sharing.push({ o, share });
  }
  lookAround(s, ev);
  const names = (xs) => xs.map(objectName).join(', '), is = (xs) => (xs.length === 1 ? 'is' : 'are'), it = (xs) => (xs.length === 1 ? 'it' : 'them');
  const tell = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name}: ${text}` });
  const because = { edge: 'the edge of the map', ground: 'ground it cannot cross (water or a rise)', wall: 'a wall', blocked: 'something that fills the cell', creature: 'a creature' };
  for (const { o, why, did } of short) tell(`${objectName(o)} ${did ? `was pushed only ${did * FT} of ${feet} feet` : 'did not move'}: ${because[why] ?? 'something'} stopped it. The DM moves it if it should go farther.`);
  if (left.length) tell(`${names(left)} ${is(left)} in the area but not found yet, so the engine left ${it(left)} as ${it(left)} ${is(left) === 'is' ? 'was' : 'were'}. The DM pushes ${it(left)} ${feet} feet if the blast would reach ${it(left)}.`);
  if (fixed.length) tell(`${names(fixed)} ${is(fixed)} in the area but not marked loose, so the engine left ${it(fixed)}. The DM says whether ${it(fixed)} ${is(fixed) === 'is' ? 'is' : 'are'} unsecured and pushes ${it(fixed)} ${feet} feet if so.`);
  if (under.length) tell(`${names(under)} ${is(under)} in the caster's own cell, which has no direction away from the caster, so the engine left ${it(under)}. The DM moves ${it(under)} if the blast would.`);
  for (const { o, share } of sharing) tell(`${objectName(o)} landed in the same cell as ${share.join(', ')}, which the party has not found. The DM places ${objectName(o)} if that cannot be.`);
}
// The `objects` step's fourth op, `{ disintegrate: true }` (Disintegrate: "the target can also be a nonmagical object or a creation of magical force ... A Large or smaller object or creation of force is automatically disintegrated;
// a Huge or larger one has a 10-foot Cube portion disintegrated"). The cast names the object (`f.src.object`, checked at the cast by world.js `aimObject`: a player cannot name one the party has not found, and is told "No such
// object." as for a place with none). An object with no `size` of its own is one cell, Medium. The engine removes an object that is nonmagical (no `magical` mark, no `glyph`), not `held`, Large or smaller, not a pile, with no `links`
// of its own to others (what a removed object would unset is not a thing the engine can work out: it is left whole), not in a state that is `hidden` (only the DM can name one: it is left as it is, as every op leaves it) and, under los
// and light, not one the party remembers but cannot see now (its going would be sent where they cannot look). Everything else is left as it is and the DM alone is told, in one `partial` note: a magical or held object (not a valid
// target), a Huge or larger one (the DM takes the 10-foot cube), a pile or a linked object, and the rest. A creation of force (a spell's wall) is the DM's too. Players are sent an `object` event (verb `disintegrated`, `gone`)
// only if they could see the object (`seen`, as for a pile taken to nothing).
function disintegrateObject(s, ev, f, handOver) {
  const o = f.src.object !== undefined ? s.map?.objects.find((x) => x.id === f.src.object) : null;
  if (!o) return handOver(`${f.src.name} disintegrates the object it was aimed at, which the engine cannot find on this map. The DM removes it if it is nonmagical, not worn or carried, and Large or smaller.`);
  const d = objectDef(o), tell = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name}: ${text}` });
  const name = objectName(o), size = o.size ?? d.size ?? 'medium', rooms = sightRule(s) === 'rooms';
  const links = (o.links ?? []).some((l) => s.map.objects.some((y) => y.id === l.object));
  if (d.states[o.state]?.hidden) return tell(`${name} is not found yet, so the engine left it as it was. The DM disintegrates it if it is a valid target.`);
  if (o.magical || o.glyph || o.held) return tell(`${name} is ${o.held ? 'worn or carried' : 'magical'}, which ${f.src.name} does not disintegrate, so nothing happens to it. The DM judges it if the mark is wrong.`);
  if (OBJECT_SIZES.indexOf(size) > OBJECT_SIZES.indexOf('large')) return tell(`${name} is ${size}, so a 10-foot cube of it is disintegrated, not all of it. The DM takes that portion from the object.`);
  if (isPile(o) || links) return tell(`${name} is ${isPile(o) ? 'a pile of things' : 'linked to other objects'}, so the engine left it whole: removing it would change what it holds or sets. The DM disintegrates it and what follows.`);
  if (!rooms && memoryOf(s.map).objects[o.id] !== undefined && !partyView(s).objects.has(o.id)) return tell(`${name} is one the party remembers but cannot see now, so the engine left it where it was (its going would be sent where they cannot look). The DM disintegrates it.`);
  const seen = rooms ? objectShown(s.map, o) : objectKnown(s, o);
  s.map.objects.splice(s.map.objects.indexOf(o), 1);
  if (s.map.seen?.objects) { delete s.map.seen.objects[o.id]; if (s.map.seen.at) delete s.map.seen.at[o.id]; }
  ev.push({ type: 'object', object: o.id, name, state: o.state, stateName: d.states[o.state].name, actor: f.actor, verb: 'disintegrated', gone: true, ...(seen ? { seen: true } : {}) });
  litFollow(s, ev);                                     // a Light cast on it has nothing left to light: the spell ends
  lookAround(s, ev);                                    // what it hid or shut off is in view now
  // Another object's link that led to it (a lever that opens this gate) now leads nowhere: nothing else is changed; the DM alone is told.
  const leading = s.map.objects.filter((x) => (x.links ?? []).some((l) => l.object === o.id));
  if (leading.length) tell(`${leading.map(objectName).join(', ')} ${leading.length === 1 ? 'has a link' : 'have links'} to ${name}, which is gone, so ${leading.length === 1 ? 'it now leads' : 'they now lead'} nowhere. The DM decides what ${leading.length === 1 ? 'it' : 'they'} should do now.`);
}
// The `objects` step's fifth op, `{ outline: { dim: <feet> } }` (Faerie Fire: "Objects in a 20-foot Cube within range are outlined in blue, green, or violet light ... objects and affected creatures shed Dim Light in a
// 10-foot radius"), once for the cast, for as long as the spell lasts (Concentration). Each map object the area reaches (`areaObjects`) that the party knows of and is not `held` (worn or carried) gets `outlined: { colour, dim,
// fx: [the spell's effect] }` on its placed record: the caster's own colour (`look.color`, else blue), the Dim Light it sheds, and the lasting effects that hold it (a second Faerie Fire adds its own: the mark stays while any
// is up). The spell's effect keeps `outlined: { map, ids }` (a field of the effect that view.js does not name, so it is never sent) and durations.js `endOutline` takes the marks off when it ends, however it ends. Left alone:
// an object in a state that is `hidden` (marking it would, through its light, show what the party has not found: it is skipped, and the DM alone is told) and one worn or carried (the DM alone is told). A mark is on the
// placed record and is not in what players are sent of an object (view.js lists the fields it sends). A spell that reaches no object says nothing. Advantage on attacks against an outlined object is the spell's manual line:
// no action attacks an object.
function outlineObjects(s, ev, f, handOver, dim) {
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell), caster = s.entities[f.actor], area = SPELLS[f.src.spell]?.area;
  const fx = f.src.fx !== undefined ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!cast?.hexes || !caster || !area || !s.map || s.map.holding || !fx) return handOver(`${f.src.name} outlines the objects in its area, which the engine cannot find on this map. The DM says which objects are outlined and ends it when the spell ends.`);
  const colour = caster.look?.color ?? 'blue', marked = [], held = [], left = [];
  for (const o of areaObjects(s, caster, { hexes: cast.hexes, origin: f.src.origin ?? null, area })) {
    if (objectDef(o).states[o.state]?.hidden) { left.push(o); continue; }
    if (o.held) { held.push(o); continue; }
    const had = o.outlined?.fx ?? [];
    o.outlined = { colour, dim: Math.max(dim, o.outlined?.dim ?? 0), fx: had.includes(fx.id) ? had : [...had, fx.id] };
    marked.push(o.id);
  }
  if (marked.length) fx.outlined = { map: s.map.id, ids: [...new Set([...(fx.outlined?.ids ?? []), ...marked])] };
  const names = (xs) => xs.map(objectName).join(', '), is = (xs) => (xs.length === 1 ? 'is' : 'are'), it = (xs) => (xs.length === 1 ? 'it' : 'them');
  const tell = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name}: ${text}` });
  if (left.length) tell(`${names(left)} ${is(left)} in the area but not found yet, so the engine left ${it(left)} as ${it(left)} ${is(left) === 'is' ? 'was' : 'were'} (an outlined object sheds light). The DM outlines ${it(left)} if the spell would reach ${it(left)}.`);
  if (held.length) tell(`${names(held)} ${is(held)} worn or carried, so the engine did not outline ${it(held)}. The DM says whether ${it(held)} ${is(held) === 'is' ? 'is' : 'are'} outlined with the creature that has ${it(held)}.`);
}
// A `light` step whose cast named a map object (`object: true` on the step, `f.src.object`; Light, #1536: "You touch one Large or smaller object that isn't being worn or carried by someone else. Until the spell ends, the
// object sheds Bright Light in a 20-foot radius and Dim Light for an additional 20 feet"). The cast checked that the caster sees the object within the spell's reach (world.js `aimObject`: a player cannot name one the party has
// not found). The light is kept by the spell's lasting effect as a lit sphere round the object's place, `fx.terrain = { area: { shape: 'sphere', size: bright }, light: dim, origin, hexes: [its cell], object, map }`: sight.js
// `lightSources` reads it as it reads Daylight's (Bright Light to `area.size`, Dim Light `light` feet beyond), so it goes out with the effect however that ends, and it is left out of what the party sees while its caster is a
// creature the DM keeps hidden (#1273: a light with no visible cause would tell the table someone is there). It has no part on any creature, and `terrain` is never sent. The point follows the object (world.js `litFollow`).
// The target is judged first, before anything changes. Not lit, the DM alone told: an object marked `held` (worn or carried: the mark does not say by whom), a Huge or larger one, a pile, a glyph or a portal (objects the engine
// removes by other paths), and one in a state that is `hidden` (only the DM can name one: its light would show it). Such a cast changes nothing: this casting's effect ends at once, and the caster's earlier Light, if it has one,
// shines on (the engine does not put a light out for a cast that lit nothing). Only a cast that lights its object ends the earlier one (`replaces`: "The spell ends if you cast it again").
// The table is told the object sheds light only if the party knows of the object once it has looked again by the new light (in its view now or remembered: `partyView`, `objectKnown`, the memory itself being written after the action; under `rooms`, `objectShown`): of one in a place it has not explored the DM alone is
// told, since the words would name a thing the players have not found. The colour of the light and covering the object are the spell's own text, for the DM.
function lightObject(s, ev, f, handOver, step) {
  const o = f.src.object !== undefined ? s.map?.objects.find((x) => x.id === f.src.object) : null, fx = f.src.fx !== undefined ? effectsOf(s).find((x) => x.id === f.src.fx) : null;
  if (!o || !fx || fx.bound || s.map.holding) return handOver(`${f.src.name} lights the object it was cast on, which the engine cannot find on this map or has no lasting effect to keep the light with. The DM says what is lit and puts it out when the spell ends.`);
  const d = objectDef(o), name = objectName(o), size = o.size ?? d.size ?? 'medium', l = step.light;
  const tell = (text) => ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: `${f.src.name}: ${text}` });
  const why = d.states[o.state]?.hidden ? `${name} is not found yet, so the engine left it dark (its light would show it). The DM lights it if it is a valid target.`
    : o.held && step.anyObject ? `${name} is worn or carried, and the engine cannot keep a light with its bearer, so it was left dark. The DM gives the bearer the light (setLight).`
    : o.held ? `${name} is worn or carried, and ${f.src.name} lights an object only if nobody but the caster wears or carries it, so the engine left it dark. If the caster is the one who has it, the DM gives the caster the light (setLight).`
    : !step.anyObject && OBJECT_SIZES.indexOf(size) > OBJECT_SIZES.indexOf('large') ? `${name} is ${size}, and ${f.src.name} lights a Large or smaller object, so nothing happens to it. The DM judges it if the size is wrong.`
    : isPile(o) || o.glyph || o.portal ? `${name} is ${isPile(o) ? 'a pile of things' : o.glyph ? 'a glyph' : 'a portal'}, which the engine does not light (it comes and goes with what it holds or with its own spell). The DM says which thing is lit and tracks the light.` : null;
  if (why) {
    const old = step.replaces && effectsOf(s).some((x) => x !== fx && x.spell === fx.spell && x.source === fx.source);
    tell(`${why} This casting changed nothing${old ? `, and the caster's earlier ${f.src.name} still shines` : ''}.`);
    return endEffect(s, ev, fx, 'it took no hold');
  }
  if (step.replaces) for (const old of [...effectsOf(s)]) if (old !== fx && old.spell === fx.spell && old.source === fx.source) endEffect(s, ev, old, `${f.src.name} was cast again`);
  fx.terrain = { area: { shape: 'sphere', size: l.bright }, hexes: [col(o.at)], origin: { q: o.at.q, r: o.at.r, z: objectZ(s, o) }, ...(l.dim > 0 ? { light: l.dim } : { bright: true }), object: o.id, map: s.map.id };
  lookAround(s, ev);                                    // the party looks again by the new light
  if (sightRule(s) === 'rooms' ? objectShown(s.map, o) : partyView(s).objects.has(o.id) || objectKnown(s, o)) ev.push({ type: 'note', id: f.actor, text: `${f.src.name}: the ${toldName(s, o).toLowerCase()} sheds light` });      // a line for the whole table: by the name players are told (#1749)
  else tell(`${name} sheds light now. The party has not found it, so the table was not told which thing was lit.`);
}
export function objectsStep(s, ev, f, handOver, step) {
  const op = step?.objects;
  if (step?.light !== undefined) return lightObject(s, ev, f, handOver, step);
  if (op?.outline !== undefined) return outlineObjects(s, ev, f, handOver, op.outline.dim);
  if (op?.disintegrate === true) return f.src.object === undefined ? undefined : disintegrateObject(s, ev, f, handOver);      // a cast at a creature has nothing for this step to do
  return op?.damage === true ? damageObjects(s, ev, f, handOver) : Number.isInteger(op?.push) ? pushObjects(s, ev, f, handOver, op.push) : igniteObjects(s, ev, f, handOver);
}
// The `overgrow` step (Plant Growth), once for the cast: the grass and forest tiles of the sphere the cast event names become overgrown (map.js `overgrow`), but for the cells the cast spared
// (`f.src.except`, checked at the cast). A change of the map, as a tide is: no lasting effect holds it, so nothing undoes it but the DM's map edit. Every table is told the same words whatever the
// ground held (a tile out of sight must not be given away by a count); the DM alone is told how many tiles changed.
export function overgrowTiles(s, ev, f, handOver) {
  const cast = ev.findLast((x) => x.type === 'cast' && x.actor === f.actor && x.spell === f.src.spell), origin = f.src.origin;
  if (!cast?.hexes || !origin || !s.map || s.map.holding) return handOver(`${f.src.name} makes the plants of its area overgrown, which the engine cannot find on this map. The DM paints the tiles overgrown in the map editor.`);
  const r = overgrow(s.map, { hexes: cast.hexes, origin, except: f.src.except ?? [] });
  s.map = r.map;
  ev.push({ type: 'note', id: f.actor, text: `${f.src.name}: the plants in the area become thick and overgrown` });
  ev.push({ type: 'manual', actor: f.actor, name: f.src.name, partial: true, text: r.cells ? `${f.src.name} made ${r.cells} tile${r.cells === 1 ? '' : 's'} overgrown (4 feet of movement for every 1 foot on foot).` : `${f.src.name} found no plants in its area that were not overgrown already.` });
}

// ---------- what a trap does when it goes off: rolled counts and a Cone from the object (#1523, docs/specs/maps-and-objects.md, "Build notes: traps for Cliff Keep") ----------

// Who the steps of trigger `t` of `o` reach when it goes off for `e` (#1523): the creature alone, everyone within its `area`, or the creature and whoever is in its `cone`. `linked`: a link (or the use of a lock) fired the object, so
// `e` stands elsewhere. A Cone's notes for the DM alone are pushed on `ev`. (#1577 took the roll of a dice `times` to each creature's own damage, in effects.js `rollDamage`, so the steps run as the definition has them.)
export function offTargets(s, o, t, e, ev, linked) {
  const far = measure(s, gridOf(s.map));
  let targets = [e];
  if (t.area) targets = living(s).filter((c) => far(c.pos, o.at) * FT <= t.area && Math.abs(c.pos.z - objectZ(s, o)) <= STEP_MAX);
  else if (t.cone) { const cone = coneTargets(s, o, t.cone, e, linked); targets = cone.targets; for (const text of cone.notes) ev.push({ type: 'manual', actor: null, name: objectName(o), partial: true, text }); }
  return targets;
}

// Who a trap's effect reaches when its trigger has a `cone` (the Fire-Casting Statue: "a nearby statue exhales a 15-foot Cone of magical flame"). The Cone starts at the object and points at the hex the placed object
// faces (`aim` on the object, set by the DM on the map). The creature that set it off stands on the object's hex, so it is always caught (a Cone leaves its own origin out). With no `aim` the engine has no direction to
// lay the Cone in: it reaches that creature alone and the DM is told to add the rest. A creature the party does not know of is left out (and the DM told), as a player's area leaves one out (W104): catching it would
// roll its save and tell the table of it. Returns { targets, notes }, `notes` being what the DM alone is told.
// `linked` (#1530): a link fired the object, so the creature that set it off stands on another object (the plate), not here. The SRD's statue is "nearby" and "each creature in the Cone" saves: that creature is
// caught only if it is in the Cone, by the same rule as anyone else (one the party does not know of is left out, the DM told), and with no `aim` the Cone reaches nobody and the DM applies it.
export function coneTargets(s, o, cone, e, linked = false) {
  const notes = [], name = objectName(o), G = gridOf(s.map), here = (c) => c.id === e.id;
  if (!o.aim || !Number.isInteger(o.aim.q) || !Number.isInteger(o.aim.r) || G.dist(o.aim, o.at) < 1) {
    if (linked) notes.push(`${name} breathes a ${cone}-foot Cone, but the map gives it no direction (\`aim\`, the hex it faces), and ${e.name} set it off from elsewhere, so the engine applied it to nobody. The DM applies it to every creature in the Cone, each making the same save.`);
    else notes.push(`${name} breathes a ${cone}-foot Cone, but the map gives it no direction (\`aim\`, the hex it faces), so the engine applied it to ${e.name} alone. The DM adds every other creature in the Cone, each making the same save.`);
    return { targets: linked ? [] : [e], notes };
  }
  const stand = { id: `${o.id}:cone`, name, side: 'dm', size: 'medium', pos: { q: o.at.q, r: o.at.r, z: objectZ(s, o) }, cond: {} };
  const caught = aimArea(s, stand, name, { shape: 'cone', size: cone }, 0, { q: o.aim.q, r: o.aim.r, z: stand.pos.z }).targets.filter((c) => linked || !here(c));
  const left = caught.filter((c) => unknown(s, c)), hit = caught.filter((c) => !unknown(s, c));
  if (left.length) notes.push(`${name}'s Cone catches ${left.map((c) => c.name).join(', ')}, which the party does not know of: the engine left ${left.length === 1 ? 'it' : 'them'} out, since rolling ${left.length === 1 ? 'its' : 'their'} save would tell the table something is there. The DM decides whether ${left.length === 1 ? 'it is' : 'they are'} hurt and applies it by hand.`);
  return { targets: linked ? hit : [e, ...hit], notes };
}
