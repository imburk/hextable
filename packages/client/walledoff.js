// Who a wall or a shut door keeps out of an area being aimed (#2202): the creatures the area would catch with no wall on the map, less those it does catch. A cave map may wall a causeway off from
// the water beside it, and an area aimed at that water then catches nobody; the aim says why before the slot is spent. Pure, and read on the state this device was sent, so it tells nothing more.
export function walledOff(aim, S, e, name, area, range, at, toward, caught) {
  if (!at || !S.map.walls.length && !S.map.objects.length) return [];
  const bare = { ...S, map: { ...S.map, walls: [], objects: [] } };
  try {
    const got = new Set(caught.map((x) => x.id));
    return aim(bare, e, name, area, range, at, toward).targets.filter((x) => !got.has(x.id));
  } catch { return []; }      // a lay the engine refuses says so where the aim is judged
}
export function shelterWords(out) {
  if (!out.length) return '';
  return ` (a wall shelters ${out.length > 2 ? `${out.length} creatures` : out.map((x) => x.name).join(' and ')})`;
}
