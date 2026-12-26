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

// ---------- #2084 (#2029 item 3, the 20 Dec rehearsal): placing a creature across levels ----------
// The DM placing Zaarth from the cellars saw down a level and not back up (the floors above the selected creature are lifted out of the drawing), and could not tell which floor a tap would put him on.
// `levels` are the map's levels ({ id, name, z } in feet); `ceil` the height the drawing is cut at (app.js: the selected creature's height + 9, or the floor a look chose + 9). Answers the floor a tap lands on
// now (the highest level at or under the cut) and the floors either side of it, or null for a map with no levels.
export function placeFloor(levels, ceil) {
  // Levels at one height are one floor (Cliff Keep has two at +20): the arrows step between heights, and the floor is named by every level at its height.
  const zs = [...new Set((levels ?? []).map((l) => l.z))].sort((a, b) => a - b);
  if (!zs.length) return null;
  const floor = (z) => { const at = (levels ?? []).filter((l) => l.z === z); return { z, name: at.map((l) => l.name).join(' / '), ids: at.map((l) => l.id) }; };
  let at = 0;
  for (let i = 0; i < zs.length; i++) if (zs[i] <= ceil - 9) at = i;
  return { level: floor(zs[at]), up: at + 1 < zs.length ? floor(zs[at + 1]) : null, down: at > 0 ? floor(zs[at - 1]) : null, many: zs.length > 1 };
}
// #2198: the height the drawing is cut at while placing on the floor `f` (as `placeFloor` answers it): 9 ft over it, as over a creature, but under the next floor where that is nearer (a floor 5 ft up is not drawn over the one named).
export const placeCut = (f) => Math.min(f.level.z + 9, f.up ? f.up.z - 1 : Infinity);
// #2202: what Move... starts looking at. `shown` is the floor last shown on the map ({ z, map, from }); it is taken while the same map is in play, whoever has been selected since.
export const startLook = (shown, map, sel) => (shown && sel && map && shown.map === map.id && shown.from === map.from ? { z: shown.z, sel, from: map.from } : null);
// The floor's name as the aim bar says it: "Cellars (-30 ft)", "Ground"; a name that already says its height ("Cellars (-30 ft)") is not given it twice.
export const floorName = (lv) => (lv ? `${lv.name}${lv.z && !/\d\s*ft\b/.test(lv.name) ? ` (${lv.z > 0 ? '+' : ''}${lv.z} ft)` : ''}` : '');
// The aim bar while placing: who, and the floor the tap puts them on (a hex with no ground on that floor takes the floor under it); with more than one floor, that the arrows change it.
export const placeFloorWords = (who, f) => (f ? `Tap a hex to place ${who} on ${floorName(f.level)}${f.many && f.down ? ' (where it has no ground: the floor under it)' : ''}${f.many ? '. \u25B2 \u25BC change the floor' : ''}` : `Tap a hex to place ${who}`);

// #2157: what the DM is told after adding or placing a creature: the tap lands on whatever is drawn on top (a roof), so off the ground it says the level and height.
// `level` is the map's level it stands on ({ name }), if any; `z` its height in feet; `verb` 'added' or 'placed'.
export function placedWords(who, level, z, verb) {
  const ft = z ? `${z > 0 ? '+' : ''}${z} ft` : '';
  if (!ft && !level?.z) return `${who} ${verb}.`;
  const name = level?.name ?? '';
  return `${who} ${verb}${name ? ` on ${name}` : ' at'}${!ft || /\d\s*ft\b/.test(name) ? '' : name ? ` (${ft})` : ` ${ft}`}.`;
}
