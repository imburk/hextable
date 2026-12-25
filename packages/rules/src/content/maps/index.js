// The stock maps: ready-made places for the DM to start on: five on hexes and one on squares, all in `STOCK_MAPS`
// (the lobby, the DM panel and the editor list it). Each file beside this one is a
// plain map document (docs/specs/maps-and-objects.md) with no monsters on it. They are written by
// scripts/gen-maps.mjs; docs/maps.md says how to add one.
// `terrain`: keys of the Travel Terrain table (worldpack.js, TRAVEL_TERRAIN) the map suits, for the "Fight here" chooser (docs/specs/travel.md, Decision 7). `ends`: its `near` and `far`
// entries with their starts, where the party and its foes are set down in such a fight. They are not in `map`, so a stock map loaded or edited as a map is what it always was; `fightMap(id)` joins the two.
import tavern, { ends as tavernEnds } from './tavern.js';
import dungeon, { ends as dungeonEnds } from './dungeon.js';
import cave, { ends as caveEnds } from './cave.js';
import forestRoad, { ends as forestRoadEnds } from './forest-road.js';
import keep, { ends as keepEnds } from './keep.js';
import undercroft, { ends as undercroftEnds } from './undercroft.js';

export const STOCK_MAPS = [
  { id: 'tavern', terrain: ['urban'], name: 'The Copper Kettle (tavern, hexes)', text: 'A common room with a bar, a kitchen, and a cellar below. A locked pantry and wine store, and a secret door in the cellar.', map: tavern, ends: tavernEnds },
  { id: 'dungeon', terrain: ['underdark'], name: 'The Sunken Vault (dungeon, hexes)', text: 'Eight rooms joined by passages: a locked storeroom, a portcullis, a locked crypt and a secret vault. Mostly dim.', map: dungeon, ends: dungeonEnds },
  { id: 'cave', terrain: ['underdark', 'mountain'], name: 'Hollow Deep (cave, hexes)', text: 'A cave mouth, a one-hex passage, a cavern with a pool, a slope up to a ledge, and a crawlway to a grotto. Dark inside.', map: cave, ends: caveEnds },
  { id: 'forest-road', terrain: ['forest', 'grassland', 'hill'], name: 'The Old Road (forest ambush, hexes)', text: 'A road through the woods with clearings on both sides, boulders, a stream with a bridge, and a cart across the bend.', map: forestRoad, ends: forestRoadEnds },
  { id: 'keep', terrain: ['urban', 'hill'], name: 'Greywatch (small keep, hexes)', text: 'A gatehouse and courtyard around a keep of two floors joined by a stair, with a balcony over the yard.', map: keep, ends: keepEnds },
  { id: 'undercroft', terrain: ['underdark', 'urban'], name: 'Thornwick Undercroft (squares)', text: 'A map on squares: seven rooms joined by corridors 5 and 10 feet wide, with a portcullis, a locked vault door and a secret panel. Dim, with a dark shrine and vault.', map: undercroft, ends: undercroftEnds },
];

// Which grid each is on is `map.grid`; the names say it too.
export const SQUARE_STOCK_MAPS = STOCK_MAPS.filter((m) => m.map.grid === 'square');


// The document of a stock map as a fight on the way is fought on it, a copy with its two ends as entries; null for an id that is none of them.
export function fightMap(id) {
  const m = STOCK_MAPS.find((x) => x.id === id);
  if (!m) return null;
  const { starts, ...rest } = structuredClone(m.map), ends = structuredClone(m.ends);
  return { ...rest, entries: ends.entries, starts: [...starts, ...ends.starts] };
}
