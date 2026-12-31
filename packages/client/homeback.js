// The way back to your hero (#2358): a viewer who has dragged the map until none of their heroes is on the screen gets one button, "To Brenna".
// Pure: no page, no clock. app.js measures the figures, the labels and what lies over the map, and asks.

// Whose hero the button goes to: the selected one if it is the viewer's, else the first of theirs; a dead one only when they have no other. null: the viewer has none here.
export function homeHero(entities, mine, selId) {
  const own = Object.values(entities ?? {}).filter((e) => e.kind === 'pc' && !e.bond && e.pos && !e.hidden && mine(e)), live = own.filter((e) => !e.dead), of = live.length ? live : own;      // #2367: a living hero before a corpse
  return of.find((e) => e.id === selId) ?? of[0] ?? null;
}
// Whether any part of a box { left, top, right, bottom } is on a screen of that size.
export const onScreen = (b, vw, vh) => !!b && b.right > 0 && b.left < vw && b.bottom > 0 && b.top < vh;
const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
// Where the button goes: the first of `spots` (boxes, best first) that lies on nothing in `taken` (figures, names, bars); if each lies on something, the one that lies on the fewest.
export function freeSpot(spots, taken) {
  let best = null, least = Infinity;
  for (const s of spots) {
    const n = taken.filter((t) => meets(s, t)).length;
    if (!n) return s;
    if (n < least) { least = n; best = s; }
  }
  return best;
}
