// Aiming Dispel Magic at a place (issue #1097, DEBT T139 (5)): the cast's `hex` (#1092). Pure: plain data in, plain data out; it decides no rule.
// The engine is the one that refuses (range, a place the party has not seen, no clear line, Blinded): the aim asks it on a copy of the state (`dry` in app.js) and shows its words.
// What this adds is the lit area: the lasting spells in the player's OWN view (`S.effects` is what the table sent) whose zone or changed ground covers the tapped place.
import { col as cellCol } from './shared/grid.js';
import { areaCells } from './shared/zones.js';

// The spell can be aimed at a creature, a glyph, or a place (Dispel Magic: `orObject` on its profile).
export const isPlaceSpell = (sp) => sp?.aim === 'creature' && sp.orObject === true;

// The lasting spells the view holds whose area covers `hex`: [{ id, name, cells }], in the order of the state. `cells` are all the columns of the area (keys), for the light.
// A glyph's effect and an effect that keeps no area are left out, as the engine's `dispelArea` leaves them.
export function coveringAt(S, hex) {
  if (!S?.map || !hex) return [];
  const here = cellCol({ q: hex.q, r: hex.r }), out = [];
  for (const fx of S.effects ?? []) {
    if (!fx || typeof fx.spell !== 'string' || (fx.parts ?? []).some((p) => p?.glyph)) continue;
    let area = null;
    try { area = areaCells(S, fx); } catch { area = null; }
    if (area?.has(here)) out.push({ id: fx.id, name: String(fx.name ?? fx.spell), cells: [...area] });
  }
  return out;
}
// Every cell the covering spells light, once each.
export const litCells = (cover) => [...new Set(cover.flatMap((c) => c.cells))];

const names = (cover) => [...new Set(cover.map((c) => c.name))].join(', ');
// The words of the aim bar once a place is tapped (the die waits): what lasting spell lies there, as far as this player's view says.
export function placeWords(name, cover = []) {
  return cover.length
    ? `${name}: that hex, where ${names(cover)} ${cover.length === 1 ? 'reaches' : 'reach'} (lit). Tap another to change it, or tap the die`
    : `${name}: that hex, with no lasting spell you can see on it. Tap another to change it, or tap the die`;
}
