// Which name labels keep their name (#1845). With heroes and foes in one heap the names overlap ("GargoyleJed"), and a player reads a
// name to know which creature to tap. Where two names would be drawn over each other the more important one keeps its name; the other
// keeps its bar and its marks (the label draws its name in no colour: the words stay in the page for a screen reader) and gets the
// name back as soon as there is room. A place pill ("Sea cave (-140 ft)") gives way to any creature's name in the same way.
// The height tag ("up 10 ft") is a button and is never taken away: it is not handled here.
//
// Pure: no page, no clock. The renderer (render-three.js) measures a label's sizes when its words change, not every frame, and calls
// `keepNames` once a frame with the places they are drawn at. It imports nothing, so Node tests it as it is.

// Room, in pixels, a name that has lost its place must have around it before it comes back. A name that has it needs none: that is the
// hysteresis that keeps a label from flickering while the camera moves or a creature walks.
export const MARGIN = 6;
// A name that has its place beats another of the same importance unless the other is this much nearer the eye (a share of the distance).
export const STICK = 0.85;

// Importance, lowest first: the creature the keys marked, the one whose turn it is, the selected one, those an armed action lit,
// the others (by distance to the eye), the dead last.
export const TIER = { marked: 0, turn: 1, selected: 2, lit: 3, rest: 4, dead: 5 };
export function tierOf(id, hl = {}, dead = false) {
  const s = String(id), is = (x) => x !== null && x !== undefined && String(x) === s, has = (l) => Array.isArray(l) && l.some(is);
  if (is(hl.marked)) return TIER.marked;
  if (is(hl.turn)) return TIER.turn;
  if (is(hl.selected)) return TIER.selected;
  if (has(hl.targets) || has(hl.allies)) return TIER.lit;
  return dead ? TIER.dead : TIER.rest;
}

// Whether two rectangles { x, y, w, h } come within `pad` pixels of each other (pad 0: they share some area).
export const meets = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

// items: [{ id, tier, dist, name, pill, follow, parts, named, pilled, followed }] for the labels drawn now. `name`, `pill` and `follow` are rectangles in screen pixels
// (null: nothing to draw, or not measured yet); `parts` is a list of them: what else the label draws and never takes away (its bar, its breath bar, its height tag, its
// marks but "Following"). `named`, `pilled` and `followed` say whether the name, the pill and the "Following" mark were drawn last frame.
// Returns { names, pills, follows }: sets of the ids that keep the name, the pill, the mark. A label with no name rectangle always keeps its name.
// A name gives way to a name that is more important (tier, then nearer), and (#1851) to a bar, a mark or a tag of another creature, which cannot give way: but not
// when it is the turn's, the selected or an armed action's (tier lit or better): those win, as they do over names, and the renderer draws them on top.
export function keepNames(items, { margin = MARGIN, stick = STICK } = {}) {
  const eff = (it) => it.dist * (it.named ? stick : 1);
  const order = [...items].sort((a, b) => a.tier - b.tier || eff(a) - eff(b) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  const others = (it) => items.flatMap((o) => (o === it ? [] : o.parts ?? []));
  const names = new Set(), pills = new Set(), follows = new Set(), drawn = [];
  for (const it of order) {
    const pad = it.named ? 0 : margin;
    if (!it.name || (!drawn.some((r) => meets(it.name, r, pad)) && (it.tier <= TIER.lit || !others(it).some((r) => meets(it.name, r, pad))))) { names.add(it.id); if (it.name) drawn.push(it.name); }
  }
  // What gives way to a kept name, in turn: the level pill, then "Following", which also gives way to the parts of another creature.
  for (const it of items) {
    if (!it.pill || !drawn.some((r) => r !== it.name && meets(it.pill, r, it.pilled ? 0 : margin))) pills.add(it.id);
  }
  for (const it of items) {
    const pad = it.followed ? 0 : margin;
    if (!it.follow || (!drawn.some((r) => r !== it.name && meets(it.follow, r, pad)) && !others(it).some((r) => meets(it.follow, r, pad)))) follows.add(it.id);
  }
  return { names, pills, follows };
}
