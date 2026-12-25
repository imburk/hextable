// Travel's numbers (docs/specs/travel.md, "What the SRD says", Decisions 1 and 6; build row W5): how far a group goes in a
// time, how fast a terrain and a vessel let it, and how long the way between two pins of a navigation map takes. Pure: it
// reads what it is handed and changes nothing; `jump` (engine/travel.js) uses it, and journeys (W6) are to.
//
// Travel Pace: feet a minute, miles an hour and miles a day.
export const PACES = {
  fast: { feet: 400, mph: 4, day: 30 },
  normal: { feet: 300, mph: 3, day: 24 },
  slow: { feet: 200, mph: 2, day: 18 },
};
const STEPS = ['slow', 'normal', 'fast'];
// Travel Terrain: the fastest pace of each (`waterborne` has none: a vessel goes at its own speed). The keys are the pack's (worldpack.js, TRAVEL_TERRAIN).
export const TERRAIN_PACE = {
  arctic: 'fast', coastal: 'normal', desert: 'normal', forest: 'normal', grassland: 'fast', hill: 'normal', mountain: 'slow', swamp: 'slow', underdark: 'normal', urban: 'normal',
};
// Airborne and Waterborne Vehicles: miles an hour.
export const VESSEL_MPH = { airship: 8, galley: 4, keelboat: 1, longship: 3, rowboat: 1.5, 'sailing-ship': 2, warship: 2.5 };
// "More than 8 hours per day" is extended travel, with its saves.
export const DAY_MINUTES = 8 * 60;
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);

// The fastest pace a terrain allows, a good road one step more.
export function maxPace(terrain, road = false) {
  const most = has(TERRAIN_PACE, terrain) ? TERRAIN_PACE[terrain] : 'fast';
  return road ? STEPS[Math.min(STEPS.length - 1, STEPS.indexOf(most) + 1)] : most;
}
// Normal pace, or the terrain's when that is slower.
const paceOn = (route) => (maxPace(route.terrain, route.road === true) === 'slow' ? 'slow' : 'normal');

// A time as the clock is moved by it: whole minutes, and at least one for any way at all.
const whole = (m) => Math.max(1, Math.round(m));
const isNum = (x) => typeof x === 'number' && Number.isFinite(x) && x > 0;

// The straight way between two pins on a node's picture, in miles, by its scale (`miles` or `feet` for each 100 pixels); null with no scale.
function straight(node, a, b) {
  if (!Array.isArray(a?.at) || !Array.isArray(b?.at) || !(isNum(node?.miles) || isNum(node?.feet))) return null;
  const hundreds = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) / 100;
  return isNum(node.miles) ? { miles: hundreds * node.miles } : { feet: hundreds * node.feet };
}
const asMiles = (d) => (d === null ? null : d.miles ?? d.feet / 5280);

// Minutes from pin to pin by the scale alone, at Normal pace: a map in feet by the feet a minute, one in miles by the miles an hour. 0 for two pins at one spot; null with no scale.
export function scaleMinutes(node, a, b) {
  const d = straight(node, a, b);
  if (d === null) return null;
  const m = d.miles !== undefined ? (d.miles / PACES.normal.mph) * 60 : d.feet / PACES.normal.feet;
  return m > 0 ? whole(m) : 0;
}
// Minutes a route between two pins of `node` takes: its own `minutes` or `hours`; else its miles (or, given none, the straight way by the scale) at the speed of its mode. `vessel` is the
// kind of the vessel it is taken aboard. `back`: from its `to` to its `from`. Null where these numbers do not say (a boat of no known kind, one against a current, a flight, whose speed is
// the slowest traveller's): the DM gives the minutes.
export function routeMinutes(route, node, a, b, { vessel = null, back = false } = {}) {
  if (isNum(route.minutes)) return whole(route.minutes);
  if (isNum(route.hours)) return whole(route.hours * 60);
  const miles = isNum(route.miles) ? route.miles : asMiles(straight(node, a, b));
  if (miles === null) return null;
  let mph = null;
  if (['foot', 'mount', 'wagon'].includes(route.mode)) mph = PACES[paceOn(route)].mph;
  else if (route.mode === 'custom') mph = isNum(route.mph) ? route.mph : null;
  else if (route.mode === 'boat' && has(VESSEL_MPH, vessel) && !(back && isNum(route.current))) mph = VESSEL_MPH[vessel] + (isNum(route.current) ? route.current : 0);
  return mph === null ? null : whole((miles / mph) * 60);
}

// The routes that join two pins of the node `id`, either way (a route between pins goes both ways), in the pack's order.
export function routesBetween(routes, id, a, b) {
  const pin = (r, e) => (r.node === id ? (typeof e === 'string' ? e : null) : e?.node === id && typeof e.pin === 'string' ? e.pin : null);
  const out = [];
  for (const r of Array.isArray(routes) ? routes : []) {
    if (!r || typeof r !== 'object') continue;
    const from = pin(r, r.from), to = pin(r, r.to);
    if (from === a && to === b) out.push({ route: r, back: false });
    else if (from === b && to === a && (r.node === id || r.back !== undefined)) out.push({ route: r, back: true });
  }
  return out;
}
