// Light on an object (issue #1541, DEBT T300 (1); engine: docs/specs/rules-expansion.md, "Build notes: Light on an object and Mage Armor on a monster"). Pure: plain data in, plain data out; it decides no rule.
// A `light` step with `object: true` lets the cast name a map object (`cast { spell, object }`); with none named the light is on the caster, as before. The engine's `aimObject` and `lightObject` are the ones
// that refuse or hand over. This only says what to offer, in the pattern of objectaim.js: the objects in the player's OWN view (`S.map.objects` is what the table sent) within the spell's reach in a clear line
// that the engine would light: a placed object (not worn or carried, not a pile, a glyph or a portal), Large or smaller.
import { objectsWhere } from './objectaim.js';
import { objectDef } from './shared/walls.js';
import { OBJECT_SIZES } from './shared/content/schema.js';
import { rangeAt } from './shared/effects.js';

export const SELF = 'self';        // the choice's value for "on yourself": no `object` is sent
const lightStep = (sp) => (sp?.def?.effects ?? []).find((st) => st && st.light !== undefined && st.object === true) ?? null;
export const isLightAim = (sp) => !!lightStep(sp);

// Would the engine light this object (`objectsteps.js` lightObject)? A hidden one is never in the player's view, and the engine leaves it dark for the DM anyway.
export function lightable(o, step = null) {
  const d = objectDef(o);
  if (!d || o.held || o.glyph || o.portal || d.kind === 'pile' || d.states?.[o.state]?.hidden) return false;
  return !!step?.anyObject || OBJECT_SIZES.indexOf(o.size ?? d.size ?? 'medium') <= OBJECT_SIZES.indexOf('large');      // Continual Flame: any size
}

// The objects `e` could put `sp`'s light on: [{ id, name, state, feet, near, hexes }], nearest first (objectaim.js `objectsFor`'s shape).
export const lightObjects = (S, e, sp) => (isLightAim(sp) && e?.pos ? objectsWhere(S, e, rangeAt(sp.def, e.level), (o) => lightable(o, lightStep(sp))) : []);

// Darkness and Daylight (`terrain.onObject`, #2295): cast at a point as before, or on a loose object of any size, which the area then goes with. POINT: no `object` is sent.
export const POINT = 'point';
export const spotObjects = (S, e, sp) => (sp?.def?.terrain?.onObject === true && e?.pos ? objectsWhere(S, e, rangeAt(sp.def, e.level), (o) => lightable(o, { anyObject: true })) : []);
export const spotOptions = (offers, chosen) => {
  const on = offers.some((o) => o.id === chosen) ? chosen : POINT;
  return [{ value: POINT, label: 'At a point on the map', sub: 'Tap the place', on: on === POINT, why: '' }, ...offers.map((o) => ({ value: o.id, label: `On the ${o.name.toLowerCase()}`, sub: `${o.state}, ${o.feet} ft`, on: o.id === on, why: '' }))];
};

// The tap on the map or the list: an object that is offered, else yourself.
export const lightPick = (offers, chosen) => (offers.some((o) => o.id === chosen) ? chosen : SELF);

// The choices for the sheet's list (confirm.js option shape): "On yourself" first, then each object. `chosen`: an object id or SELF/null.
export function lightOptions(offers, chosen) {
  const pick = lightPick(offers, chosen);
  return [{ value: SELF, label: 'On yourself, carried', sub: 'As a torch in hand', on: pick === SELF, why: '' },
    ...offers.map((o) => ({ value: o.id, label: o.name, sub: `${o.state}, ${o.feet} ft`, on: o.id === pick, why: '' }))];
}

// The argument the cast carries: the object, or nothing for the caster.
export const lightArg = (offers, chosen) => { const p = lightPick(offers, chosen); return p === SELF ? {} : { object: p }; };

export const lightWords = (name, offers, chosen) => {
  const c = offers.find((o) => o.id === chosen);
  if (c) return `${name}: on the ${c.name.toLowerCase()} (${c.state}, ${c.feet} ft). Tap it again for yourself, then the die`;
  return `${name}: on yourself. Tap ${offers.length === 1 ? 'the lit object' : 'a lit object'} to light it instead, then the die`;
};

// A spell read from an item is sent as `use`, where `object` is a map object's own use and is refused beside `item`: the object the spell is cast on goes as `cast: { object }` (#1560, DEBT T308).
export const itemAim = ({ object, ...aim }) => (object === undefined ? aim : { ...aim, cast: { object } });
