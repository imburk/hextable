// Zones: an area that stays for a lasting effect's duration and works on a creature that enters
// it, or starts or ends its turn there (Moonbeam, Spirit Guardians, Web).
//
// A zone is `fx.zone` on a lasting effect (durations.js), made when the spell is cast, or when a subclass feature's action that carries one is used:
//   { area, on: ['enter' | 'step' | 'turnStart' | 'turnEnd'], once: 'turn' | 'enter'?, follows: id?, near?,
//     hexes: [col keys]?, origin, spare: [ids], steps, src, last: { id: turnKey },
//     seen?, foes?, body?: [col keys], move?, drift?: { feet, choose? }, due?: true, with?, beside?, ward?: { types, reverse } }
// `seen` and `foes` (Conjure Animals): it goes off only on a creature its caster can see, and not on one on the caster's side. `body` (a zone laid out from a space,
// `area.space`): the cells of the pack's own space, the `hexes` being every cell within the area's size of them. `ward` (Magic Circle): the zone is a barrier, not a
// thing that goes off (`on` is empty): see `wardsFor` in modifiers.js and engine/world.js.
// `area.side` and `area.band` (Wall of Fire, `zone.side`): the side of a wall its caster chose and the cells within so many feet of that side (`bandOf`), where a creature that ends its turn takes the zone's steps
// as one in the wall's own cells does. They are kept in the zone's `area`, of which a player is sent the shape alone (view-fields.js `ZONE_AREA_FIELDS`), so neither is sent.
// `follows` names the creature an Emanation moves with (Spirit Guardians); otherwise the zone
// keeps the hexes it was laid out on. `steps` are the spell's own effect steps, scaled and with
// the caster's choices made, run against one creature at a time with `src` (the caster's DC and
// the like, as they were when it was cast). The zone ends when its effect does, and whatever its
// steps put on a creature is a part of that effect, so it ends then too.
//
// A zone that goes off while another effect is half resolved (a creature pushed into it by a
// Thunderwave) waits in `s.zoneQueue` until that one is done, so the effect stack is never run
// from inside itself. Design: docs/specs/rules-expansion.md, build notes.
import { gridOf, col, parse, boxOf, squareAround, clipToCell, ENTERS } from './grid.js';
import { begin, run, walk, withoutCaster } from './effects.js';
import { effectsOf, endEffect, endPart, thisTurn, turnKey } from './durations.js';
import { unknown } from './vision.js';
import { FT, STEP_MAX, allSent, areaCut, cutOff, floorBetween, footprint, gap, ground, hasColumn, landing, rise, sentCounts, sentTile, settled, sizeOf, surfaces } from './space.js';
import { dispersesGas, gasTerrain, gasWalls, terrainsOf, windCell, windGauges } from './terrain.js';
import { ask, ownerOf, setAside } from './engine/shared.js';

export const zonesOf = (s) => effectsOf(s).filter((fx) => fx.zone);

// ---------- Earthquake's fissures (docs/specs/rules-expansion.md, "Build notes: #1403, Earthquake's fissures") ----------
// SRD 5.2.1, Earthquake: "A total of 1d6 fissures open in the spell's area at the end of the turn you cast it. You choose the fissures' locations ... Each fissure is 1d10 x 10 feet deep and 10 feet wide,
// and it extends from one edge of the spell's area to another edge. A creature in the same space as a fissure must succeed on a Dexterity saving throw or fall in." A zone whose data says
// `fissures: true` (content/schema.js) is one whose caster may name fissures as it casts (a cast's `fissures`: up to `most` of { from, to }, each a cell on the edge of the circle); these are the
// SRD's numbers for them. `depth` is rolled for each fissure and multiplied by `feet`.
export const FISSURES = Object.freeze({ count: '1d6', most: 6, depth: '1d10', feet: 10, width: 10, save: 'dex' });
// Is this cell on the edge of an area (`cells`, a Set of "q,r" keys: the area as it lies on the map)? It is one of the area's cells with a neighbour that is not: where the circle runs off
// the map, the map's last cell is the area's edge.
export const onEdge = (G, cells, h) => cells.has(col(h)) && G.neighbors(h).some((n) => !cells.has(col(n)));
// The cells of a fissure from `from` to `to`: a band `FISSURES.width` feet wide between the two, laid out as a Line of that width is (the grid's `band`: a cell is in it by its centre, and a
// centre exactly on the band's side counts on one side only), and only the cells of the area. In order along the band is not promised.
export function fissureBand(G, cells, from, to) {
  const length = G.along(from, to, to);
  return G.band(from, to, -FT / 2, length + FT / 2, FISSURES.width / 2).filter((h) => cells.has(col(h)));
}
// The fissures a cast names, checked: a list of 0 to `most` of { from: { q, r }, to: { q, r } }, both ends on the edge of the area and not the same cell. Returns { list } (plain copies, in the
// caster's order) or { problem } in words. It reads the area's cells and nothing of who stands where. For a player `cells` is the area's cells on ground the party has explored and `explored(c)`
// says whether a cell is such ground: every end must be, and one that is not is refused in one set of words, before any end's place on the edge is looked at, whatever is or is not there. So
// what a player is refused or allowed hangs on nothing of ground the players are not sent: to a player the area ends where explored ground does.
export function namedFissures(G, cells, named, name, explored = null) {
  const cell = (c) => c && typeof c === 'object' && Number.isInteger(c.q) && Number.isInteger(c.r);
  if (!Array.isArray(named) || named.length > FISSURES.most || !named.every((f) => f && typeof f === 'object' && !Array.isArray(f) && cell(f.from) && cell(f.to))) return { problem: `Name ${name}'s fissures as a list of up to ${FISSURES.most} of { from: { q, r }, to: { q, r } }.` };
  if (explored && !named.every((f) => explored(f.from) && explored(f.to))) return { problem: `Pick places the party has explored for the ends of ${name}'s fissures.` };
  const list = [];
  for (const [i, f] of named.entries()) {
    const from = { q: f.from.q, r: f.from.r }, to = { q: f.to.q, r: f.to.r };
    if (!onEdge(G, cells, from) || !onEdge(G, cells, to)) return { problem: `Fissure ${i + 1} of ${name} must run from one edge of its area to another: both ends are ${G.word.many} on the edge of the circle.` };
    if (from.q === to.q && from.r === to.r) return { problem: `Fissure ${i + 1} of ${name} must run from one edge of its area to another: its two ends are the same ${G.word.one}.` };
    list.push({ from, to });
  }
  return { list };
}

// ---------- the caster's choice of light (Conjure Celestial; docs/specs/rules-expansion.md, "Build notes: Conjure Celestial's lights (#1395)") ----------
// "For each creature you can see in the Cylinder, choose which of these lights shines on it ... you can bathe it in one of the lights." A zone whose data says `lights: true` (content/schema.js)
// is one whose caster picks, creature by creature, which part of its steps runs: the part for its own side (Healing Light), the part for another (Searing Light), or neither. The cast keeps the
// flag with what the zone's steps run with (`src.lights`, engine/casting.js): `src` is withheld from players whole (view-fields.js), and the choice is a way of running the steps.
// `LIGHTS` are the words of the choice (a cast's `lights` field, a question's answers) and the side each stands for; `lightOf` is the word for a side.
export const LIGHTS = { healing: 'ally', searing: 'enemy' };
export const LIGHT_NAMES = { healing: 'Healing Light', searing: 'Searing Light' };
export const lightOf = (side) => Object.keys(LIGHTS).find((k) => LIGHTS[k] === side);
export const picks = (fx) => fx?.zone?.src?.lights === true;
// Could a zone stop an action to ask its caster's player which light? Read by `mayAsk` (reactions.js), so the engine keeps a copy of the game before an action only while such a zone is up.
export const mayAskLight = (s) => effectsOf(s).some((fx) => picks(fx) && !!ownerOf(s, s.entities[fx.source]));
// The caster's choice for creature `t` as the zone goes off on it later (it enters, ends its turn there, the Cylinder moves onto it): { side: 'ally' | 'enemy' | 'none', by: 'caster' }, or
// { side: the side `t` is on, by: 'side' } where nobody can be asked: a caster no player controls (the DM's, a monster's, a hero nobody has claimed: no instruction asked, #1635), or a moment the action cannot stop at (engine/shared.js `ask`).
// The question names `t`, which the caster sees (`seen` was judged before this is reached): view.js sends `target` only where the party knows of the creature.
function lightFor(s, fx, t) {
  const c = s.entities[fx.source];
  const a = ask(s, c, { trigger: 'light', target: t.id, ...(fx.spell ? { spell: fx.spell } : {}) }, Object.keys(LIGHTS).map((k) => ({ reaction: k, name: LIGHT_NAMES[k] })), false, false);
  if (a === null) return { side: c.side === t.side ? 'ally' : 'enemy', by: 'side' };
  return { side: a.take === null || a.take === undefined ? 'none' : LIGHTS[a.take], by: 'caster' };
}
// Does this zone roll along the ground (Flaming Sphere)? A zone that can move (`zone.move`, feet) and does not move with its caster (`with`, a pack or a Cylinder that
// goes where it does) rolls: the schema allows `move` without `with` only on a sphere, the key `touch` already reads it so, and no other key is needed to say it.
// Its roll (engine/casting.js `moveZone`) follows the ground, over a step or barrier up to 5 feet tall and across a gap up to 10 feet wide (space.js `rollOnto`).
export const rolls = (fx) => !!fx?.zone && fx.zone.move !== undefined && fx.zone.with === undefined;

// An area laid out from a space (`area.space`, Conjure Animals' pack: "every space within 10 feet of the pack"): the space is the footprint of a creature of that size
// anchored at `origin`, and the area is its own cells and every cell within `area.size` feet of any of them. On hexes a cell is within so many hexes of one of the space's
// cells; on squares it is the table rule `areaFill`'s Emanation round the space's box, as an Emanation round a creature is laid out (world.js), with the space's own squares in it.
// Nothing is stretched from a sphere: the shape is the space's, not a point's. Returns { body, hexes } (cells with a column on the map).
export function spaceOf(s, area, origin) {
  const G = gridOf(s.map), n = area.size / FT, body = footprint({ size: area.space }, origin, G);
  const cells = G.kind === 'square' ? [...body, ...squareAround(boxOf(body), n, s.settings?.areaFill ?? 'round')] : body.flatMap((b) => G.range(b, n));
  const seen = new Set(), keep = (list) => list.filter((h) => !seen.has(col(h)) && seen.add(col(h)) && hasColumn(s.map, h)).map(({ q, r }) => ({ q, r }));
  return { body: body.filter((b) => hasColumn(s.map, b)).map(({ q, r }) => ({ q, r })), hexes: keep(cells) };
}

// The band of a wall's chosen side (`zone.side`, Wall of Fire: "each creature that ends its turn within 10 feet of that side"; docs/specs/rules-expansion.md, "Build notes: Wall of Fire's hot side"): every cell with a
// column within `feet` of one of the wall's cells (`G.range`, so by the grid's own distance on hexes and on squares), that is not a cell of the wall and lies on the side named. `side` is 'left' or 'right' of a
// straight wall, looking along it the way `line.dir` points ([x, y] in feet, x east and y south, as `G.center` gives them) from `line.at`, the space it was aimed at; or 'inside' or 'outside' of a ring round
// `line.at`. A cell on the wall's own line past its ends is on neither side. Returns `col` keys, in the order found.
export function bandOf(s, wall, feet, side, line) {
  const G = gridOf(s.map), n = feet / FT, own = new Set(wall.map(col)), seen = new Set(), out = [];
  let keep;
  if (side === 'inside' || side === 'outside') {
    const r = Math.max(...wall.map((c) => G.dist(line.at, c)));
    keep = (c) => (side === 'inside' ? G.dist(line.at, c) < r : G.dist(line.at, c) > r);
  } else {
    const [ax, ay] = G.center(line.at), len = Math.hypot(...line.dir), [dx, dy] = len ? line.dir.map((v) => v / len) : [1, 0];
    // How far the cell lies to the right of the line, in feet (y runs south, so a positive cross product is the right hand).
    keep = (c) => { const [x, y] = G.center(c), off = dx * (y - ay) - dy * (x - ax); return side === 'right' ? off > 0.1 : off < -0.1; };
  }
  for (const w of wall) for (const c of G.range(w, n)) {
    const k = col(c);
    if (own.has(k) || seen.has(k)) continue;
    seen.add(k);
    if (hasColumn(s.map, c) && keep(c)) out.push(k);
  }
  return out;
}
// The way a straight wall runs, for `bandOf`: from the space aimed at toward the cell it was laid toward. That cell is the one named (`toward`), or with none the cell engine/world.js `across` lays it toward:
// on squares the square a quarter turn to the right of the caster's line, on hexes the cell nearest the point 12 units to the right of it, which is seldom square to that line. The side is judged against the
// line the wall was laid on, so the same cell is worked out here, by the same sum; test/wall-of-fire-side.test.js holds the two together (the band against the cells the engine lays).
export function wallWay(s, from, at, toward) {
  const G = gridOf(s.map), [ax, ay] = G.center(at);
  let to = toward;
  if (!to) {
    const dq = at.q - from.q, dr = at.r - from.r;
    if (G.kind === 'square') to = dq || dr ? { q: at.q - dr, r: at.r + dq } : { q: at.q + 1, r: at.r };
    else {
      const a = G.toWorld(from), b = G.toWorld(at), dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      to = len ? G.fromWorld(b.x - dz / len * 12, b.z + dx / len * 12) : { q: at.q + 1, r: at.r };
    }
  }
  const [tx, ty] = G.center(to);
  return [tx - ax, ty - ay];
}
// ---------- Wind Wall (`zone.wind`; docs/specs/rules-expansion.md, "Build notes: Wind Wall's barrier") ----------
// A wall of wind binds ALL its cells, always: whoever cast it, whether the caster is hiding or in sight or gone, and whatever the party has seen of the map. Binding that followed what the party can see would switch the wall off
// without a word when its caster hid or walked out of sight, and the engine would pretend. A creature that runs into the wind, or an arrow it deflects, is something the character meets, so the words and events name the wall
// (its spell's name) and never the caster. A caster that is gone leaves the wall to the effect's own end.
// `windGauges` (terrain.js, where the obscured read can ask it) reads each wall once into a gauge ({ fx, keys: a Set of its columns, tall: its height, base(cell): the ground it stands on there, kept as asked }), which a caller reuses for every step and every cell
// it judges; building one is the only per-wall work, so a search of many steps (`moveOptions`) or a shot pays for it once.
export { windGauges };
// Does creature `e`, standing at `pos`, have any of its space in the wall `w` (a gauge): a cell of it, from the ground there up to the wall's height? Each wall binds on its own height only.
export function windHolds(s, w, e, pos, G = gridOf(s.map)) {
  const high = sizeOf(e).height, z = pos.z ?? 0;
  return footprint(e, pos, G).some((f) => windCell(w, f, z, high));
}
// Gases kept at bay (`terrain.gas`, docs/specs/rules-expansion.md, "Build notes: gases kept at bay (#1364)"): can a gas cloud that covers the columns `keys` reach creature `t` standing at `pos`? Only by a cell of its space that is one of those
// columns and is not in a space of a wind wall (`walls`: the gauges, read once by the caller). A creature wholly in the wall's spaces is not in the cloud.
export function gasReaches(s, t, keys, walls, pos = t.pos, G = gridOf(s.map)) {
  const high = sizeOf(t).height, z = pos.z ?? 0;
  return footprint(t, pos, G).some((f) => keys.has(col(f)) && !(walls?.length && walls.some((w) => windCell(w, f, z, high))));
}
// The line rule for an ordinary projectile: the straight line from the middle of the shooter's space to the middle of the target's (on the map, `G.center`; for a creature of more than one cell the
// mean of its cells' centres), with its height running in a straight line from the shooter's feet to the target's. It enters a cell of the wall when the stretch of the line inside that cell's own shape
// (hex or square: grid.js `clipToCell`) is longer than a few inches; a cell the shooter stands in is not counted (an arrow loosed from inside the wall leaves it), the target's is. It passes below the top when,
// over that stretch, the line is lower than the wall's height above the ground of that cell, and not below the ground itself. Returns the first wall (in the order the effects were made) the line crosses, or null.
export function windShot(s, e, t) {
  if (!e?.pos || !t?.pos) return null;
  const walls = windGauges(s);
  if (!walls.length) return null;
  const G = gridOf(s.map), mid = (c) => { const cs = footprint(c, c.pos, G).map((f) => G.center(f)); return [cs.reduce((n, p) => n + p[0], 0) / cs.length, cs.reduce((n, p) => n + p[1], 0) / cs.length]; };
  const a = mid(e), b = mid(t), za = e.pos.z ?? 0, zb = t.pos.z ?? 0, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!len) return null;
  const own = new Set(footprint(e, e.pos, G).map(col));
  for (const w of walls) {
    for (const k of w.keys) {
      if (own.has(k)) continue;
      const cell = parse(k), span = clipToCell(G, a, b, cell);
      if (!span || (span[1] - span[0]) * len <= ENTERS) continue;
      const base = w.base(cell), z0 = za + (zb - za) * span[0], z1 = za + (zb - za) * span[1];
      if (Math.min(z0, z1) < base + w.tall && Math.max(z0, z1) >= base) return w.fx;
    }
  }
  return null;
}

// Is creature `t` in the band of the zone's chosen side now? Judged as `holds` judges a wall: by any cell of its space, from the surface the wall stands on up to the wall's height, and with no floor between it and
// the wall's origin (#1438, DEBT T198: the test `holds` makes).
function beside(s, fx, t) {
  const z = fx.zone, band = z.area.band;
  if (!band || !t || t.dead || t.melded || z.spare.includes(t.id)) return false;
  const keys = new Set(band), o = z.origin;
  return footprint(t, t.pos, gridOf(s.map)).some((f) => keys.has(col(f))) && t.pos.z < o.z + (z.area.height ?? FT) && t.pos.z + sizeOf(t).height > o.z && !areaCut(s, t.pos, o, ours(s, fx), t);      // the band stops at a floor as the wall does (#1438), read as `holds` reads it (#1440)
}

// Make the zone of a lasting effect just started: by a spell (engine/casting.js builds the same record inline) or by a feature's action
// (engine/features.js, addition D of docs/specs/homebrew-subclasses.md). `def` is the `zone` of the spell or the action (`on`, `once`,
// `atCast`); `area` its area as laid out; `holder` the creature that cast or used it; `hexes` and `origin` where it was laid out (an
// Emanation keeps none: it follows `holder`); `steps` the steps as they are to run, scaled and with the choices made; `src` what they
// run with (the DC, the attack, the name). `caught` are the creatures the area caught as it appeared. Returns those it goes off on now:
// everyone caught that is not spared, if `atCast`, else nobody. A creature it goes off on now has had its turn's one go.
export function startZone(s, fx, { def, area, holder, hexes, origin, spare = [], steps, src }, caught) {
  fx.zone = { area: { ...area }, on: [...def.on], ...(def.once ? { once: def.once } : {}),
    ...(area.shape === 'emanation' ? { follows: holder.id } : { hexes: hexes.map(col), origin: { ...(origin ?? holder.pos) } }),
    spare, steps: structuredClone(steps), src, last: {} };
  const hit = def.atCast ? caught.filter((t) => !spare.includes(t.id)) : [];
  const now = turnKey(s);
  if (now !== null) for (const t of hit) fx.zone.last[t.id] = now;     // "only once per turn": appearing counts
  return hit;
}

// A floor between two positions of a lasting area (#1433, DEBT T191): space.js `floorBetween`, the test a spell's line of effect makes, with both heights settled (space.js `settled`: a height below the lowest
// surface of its column by no more than a step is on that surface), as a cloud at the foot of a rise and a Line along the top of it have always met. A creature is judged by `areaCut`, which settles the origin only.
// `counts` (#1440): the surfaces read, when not all of them (space.js `sentCounts`: the tiles players are sent).
const floored = (map, a, b, counts) => floorBetween(map, settled(map, a, counts), settled(map, b, counts), counts);
// The point an area extends from: the zone's `origin`, or where the creature an Emanation follows stands now.
const originOf = (s, a) => (a.follows ? s.entities[a.follows]?.pos : a.origin);
// Is the area the party's: laid by a creature of the party (its caster, `fx.source`)? Players know where such an area's point is, so its floors are read as they are sent the ground (space.js `areaCut`).
const ours = (s, fx) => s.entities[fx.source]?.side === 'party';

// Is creature `t` inside this zone now? Spared creatures and the dead never are. A creature in the area's cells and heights is in it only if no floor lies between it and the area's point of origin (#1433, DEBT T191;
// docs/specs/rules-expansion.md, "Build note: a lasting area stops at a floor"): SRD 5.2.1, "Areas of Effect": an area's effect "extends from its point of origin" and is blocked by total cover, which a floor over the
// lower one's head is (the line of effect of sight.js `fromPoint`). The origin is the zone's (`origin`), or the creature an Emanation follows.
// The floor is read as players are sent the ground (#1440, DEBT T200; space.js `areaCut`, "Build note: a level not sent is no floor to what players are sent"): a level they are not sent is no floor to a party
// creature, nor to any creature on ground they are sent, so who is made to save never tells them such a level is there. Where the real map says the creature is cut off, the DM alone is told when the zone goes off on it (`fire`).
export function holds(s, fx, t) {
  return reaches(s, fx, t) && !areaCut(s, t.pos, originOf(s, fx.zone), ours(s, fx), t);      // only the origin is settled: a creature is where it is (a flyer under a balcony is under it)
}
// Is the creature in the zone (or beside its wall, or in its body) only because a floor of a level players are not sent was not read: the real map has a floor between it and the point of origin?
const throughUnsent = (s, fx, t) => !allSent(s) && !!t.pos && cutOff(s.map, t.pos, originOf(s, fx.zone)) && !areaCut(s, t.pos, originOf(s, fx.zone), ours(s, fx), t);
// The levels players are not sent that floor part of this effect's area on the real map and that the engine does not read as floors for what players are sent (space.js `areaCut`): their names, for the DM's
// note when the area is laid out or moved (engine/casting.js, `shiftZone`). A tile counts when players are not sent it, it lies in the area's columns within the heights the area spans (`areaSpan`; any
// height where the engine keeps none), and something of the area can lie under it: it is not the lowest surface of its column, or it is more than a step over the area's lowest height. None for an area
// that follows a creature (it keeps no columns; `fire` tells the DM of each creature), except an Antilife Shell's, read from where its caster stands, and none where the real map is kept (an area not the party's whose point stands on a tile players are not sent).
export function unsentFloors(s, fx) {
  if (allSent(s)) return [];
  const out = [];
  for (const a of [fx.zone, fx.terrain]) {
    // An Antilife Shell goes with its caster and keeps no columns (#1445, DEBT T201): the cells round the caster now are read, so that the DM is told at the cast, as for a Globe. Where the caster goes after, DEBT T206.
    const shell = !!a?.shell && !!a.follows, caster = shell ? s.entities[a.follows] : null;
    if (!a?.area || (a.follows && !(shell && caster?.pos)) || (!shell && (!Array.isArray(a.hexes) || !a.hexes.length || !a.origin))) continue;
    const origin = shell ? caster.pos : a.origin;
    if (!ours(s, fx)) { const at = ground(s.map, origin); if (at && !sentTile(s, at.level.id, origin)) continue; }
    const span = areaSpan(s, { [a === fx.zone ? 'zone' : 'terrain']: a }) ?? [-Infinity, Infinity];
    const G = gridOf(s.map), n = a.area.size / FT;
    for (const k of shell ? (G.kind === 'square' ? squareAround(boxOf(footprint(caster, caster.pos, G)), n, s.settings?.areaFill ?? 'round') : G.range(caster.pos, n)).map(col) : a.hexes) {
      const h = parse(k), column = surfaces(s.map, h);
      column.forEach((sf, i) => { if (sf.z > span[0] && sf.z <= span[1] && (i > 0 || sf.z - span[0] > STEP_MAX) && !sentTile(s, sf.level.id, h) && !out.includes(sf.level.name ?? sf.level.id)) out.push(sf.level.name ?? sf.level.id); });
    }
  }
  return out;
}
export const unsentFloorsText = (name, levels) => `${name}: part of its area lies under or over ground the party has not made out (${levels.join(', ')}). By the rules a lasting area stops at a floor. So that the players learn nothing of that ground, the engine reads the area as they see the place, with no such floor, for the party's creatures and for every creature and place on ground the players are sent (who is in it and saves, what it darkens, silences or makes difficult); a creature in a room not revealed is judged on the real map. Where that floor should have kept the area out, the DM settles it by hand.`;
function reaches(s, fx, t) {
  const z = fx.zone;
  if (!t || t.dead || t.melded || z.spare.includes(t.id)) return false;      // merged with stone (Meld into Stone): in no zone
  const n = z.area.size / FT, G = gridOf(s.map);
  // A gas cloud (`terrain.gas`, on the same effect) is kept at bay by a wind wall: a space of the wall is none of its cells, so a creature is in it only by a cell of its own that stands outside every wall (gasReaches).
  const walls = gasTerrain(fx) ? gasWalls(s) : null, reach = (keys) => gasReaches(s, t, keys, walls, t.pos, G);
  // On squares (docs/specs/square-grid.md, S7): an Emanation is laid out afresh round its creature's
  // whole space by the table rule `areaFill`, as engine/world.js lays it out when it is cast, and a
  // creature is in a zone by any of its squares; heights as on hexes, from the zone's origin.
  if (G.kind === 'square') {
    if (z.follows) {
      const c = s.entities[z.follows];
      if (!c || c.dead || c.id === t.id) return false;
      const keys = new Set(squareAround(boxOf(footprint(c, c.pos, G)), n, s.settings?.areaFill ?? 'round').map(col));
      return footprint(t, t.pos, G).some((f) => keys.has(col(f))) && rise(t.pos.z - c.pos.z) <= n;
    }
    if (z.area.shape === 'sphere') {
      return reach(new Set(z.hexes)) && rise(t.pos.z - z.origin.z) <= n;
    }
  }
  if (z.follows) {
    const c = s.entities[z.follows];
    if (!c || c.dead || c.id === t.id) return false;
    return footprint(t, t.pos, gridOf(s.map)).some((f) => gridOf(s.map).dist(f, c.pos) <= n) && gap(s, c.pos, t.pos) <= n;
  }
  if (!reach(new Set(z.hexes))) return false;
  const o = z.origin, shape = z.area.shape, tall = z.area.height ?? z.area.size;
  if (shape === 'cylinder') return t.pos.z > o.z - FT / 2 && t.pos.z <= o.z + tall;
  if (shape === 'cube') return t.pos.z < o.z + z.area.size && t.pos.z + sizeOf(t).height > o.z;
  if (shape === 'sphere') return z.area.space ? rise(t.pos.z - o.z) <= n : gap(s, o, t.pos) <= n;      // from a space (the pack): the cells say how far across, the height is judged from where it stands
  if (shape === 'line' && z.area.placed) return t.pos.z < o.z + (z.area.height ?? FT) && t.pos.z + sizeOf(t).height > o.z;      // a wall stands from the surface up `height` feet
  return true;
}

// The columns a lasting effect covers now, as a Set of `col` keys, or null when it keeps no area (a spell whose steps the DM applies: Darkness has none). A zone or changed
// ground (`fx.terrain`) that stays where it was laid out is its `hexes`; one that follows a creature (an Emanation: Spirit Guardians, an aura, a Shell) is the cells round that
// creature now, as `holds` counts them (a creature that is gone, or dead, leaves it none). Heights are not judged: the columns are what Dispel Magic at a place and a spell's
// "overlaps" read (docs/specs/rules-expansion.md, "Build notes: Dispel Magic at a place").
// `from` (#1438, DEBT T198): the point the caller asks from (Dispel Magic's point, the origin of the area that overlaps). An area with a floor between that point and its own origin (both settled: two points
// of origin, `floored`) stops at the floor, as `holds` says: it covers only the columns that both reach with no floor between (#1445, DEBT T201: past the floor's edge or through a hole in it, at the height of
// the area's origin or of the point). The area is still kept (a Set, not null), so the DM is not told it keeps none. `map` is the map the
// floor is read on: the real one, or for a player's dispel the ground players are sent (engine/rolls.js `dispelArea`).
export function areaCells(s, fx, from = null, map = s.map) {
  const out = new Set();
  let any = false;
  for (const a of [fx.zone, fx.terrain]) {
    if (!a?.area) continue;
    const follows = a.follows, own = Array.isArray(a.hexes) && a.hexes.length ? a.hexes : null, o = originOf(s, a);
    let cells;
    if (follows) {
      const c = s.entities[follows];
      if (!c || c.dead || !c.pos) { any = true; continue; }
      const G = gridOf(s.map), n = a.area.size / FT;
      cells = (G.kind === 'square' ? squareAround(boxOf(footprint(c, c.pos, G)), n, s.settings?.areaFill ?? 'round') : G.range(c.pos, n)).map(col);
    } else if (own) cells = own;
    else continue;
    any = true;
    // A floor between the point and the area's own origin (both settled: two points of origin, `floored`) cuts the area off from the point, but only where it is cut: a column the area spreads to past the floor's edge
    // (or through an opening in it) is one the point reaches too (#1445, DEBT T201), so two areas whose origins a floor parts still meet there.
    if (from && o && floored(map, from, o)) { const zs = reachHeights(s, fx, a, from, o); for (const k of cells) if (zs.some((z) => { const x = { ...parse(k), z }; return !floored(map, from, x) && !floored(map, o, x); })) out.add(k); }
    else for (const k of cells) out.add(k);
  }
  return any ? out : null;
}
// The heights at which a column is looked at, to see whether both the point asked from and the area's own origin reach it with no floor between: the area's origin height, and the point's, taken within the heights the
// area spans (`areaParts`; any where the engine gives it none), so that a place is never found at a height the area does not reach.
function reachHeights(s, fx, a, from, o) {
  const parts = areaParts(s, { [a === fx.zone ? 'zone' : 'terrain']: a });
  return [...new Set([o.z ?? 0, parts ? Math.min(Math.max(from.z ?? 0, parts[0].span[0]), parts[0].span[1]) : from.z ?? 0])];
}

const where = (t) => `${t.pos.q},${t.pos.r},${t.pos.z}`;
// Which zones hold each living creature now: { id: Set(fx ids) }. Taken before something moves,
// to compare with after.
export function snapshot(s) {
  const zones = zonesOf(s);
  if (!zones.length) return null;
  const out = {};
  // `fxN/body`: it is in the spirit's own cells (a hold zone: only entering those goes off on entering).
  for (const t of Object.values(s.entities)) if (!t.dead && !t.bond?.thing) {
    const was = new Set(zones.flatMap((fx) => [...(holds(s, fx, t) ? [fx.id] : []), ...(bodyRule(fx) && inBody(s, fx, t) ? [`${fx.id}/body`] : [])]));
    was.at = where(t);                                 // where it stood: a `still` zone counts only a creature that has moved since
    out[t.id] = was;
  }
  return out;
}

// After a move: every creature now in a zone it was not in before has entered it (whether it
// moved, or the zone moved onto it). Returns the ids of the creatures a zone went off on.
export function entered(s, ev, kit, before, pre = () => {}) {
  if (!before) return [];
  const hit = [];
  for (const fx of zonesOf(s)) {
    if (!fx.zone.on.includes('enter')) continue;
    for (const t of Object.values(s.entities)) {
      if (t.dead || t.bond?.thing || !holds(s, fx, t)) continue;      // the Mage Hand is no creature: no zone goes off on it (C10)
      // A hold zone with the spirit's own cells: entering the spirit's own space is what goes off, not entering its reach.
      if (bodyRule(fx) ? before[t.id]?.has(`${fx.id}/body`) || !inBody(s, fx, t) : before[t.id]?.has(fx.id)) continue;
      // `still` (Investiture of Flame): a creature that stands where it stood, which the area has come to hold, has not moved into it.
      if (fx.zone.still && before[t.id]?.at === where(t)) continue;
      if (trigger(s, ev, kit, fx, t, 'enter', pre)) hit.push(t.id);
    }
  }
  return hit;
}

// A creature has just taken one 5-foot step on the ground, walking or forced: every `step` zone it now stands in goes off on it (Spike Growth: "2d4 Piercing damage for
// every 5 feet it travels", into or within the area). A creature that is off the ground (its height is on no surface of its column: it is flying) touches nothing; one that has a Fly Speed but stands on the ground is hurt like anyone. Returns whether any went off.
export function stepped(s, ev, kit, t, pre = () => {}) {
  let hit = false;
  if (!ground(s.map, t.pos)) return false;
  for (const fx of zonesOf(s)) if (fx.zone.on.includes('step') && holds(s, fx, t) && trigger(s, ev, kit, fx, t, 'step', pre)) hit = true;
  return hit;
}

// A creature's turn starts or ends: the zones it is in that work then go off.
export function turnInZones(s, ev, kit, e, when) {
  // The chosen side of a wall (`area.band`): a creature that ends its turn beside it, and not in the wall itself, takes the same steps, once.
  for (const fx of zonesOf(s)) if (fx.zone.on.includes(when) && (holds(s, fx, e) || (when === 'turnEnd' && beside(s, fx, e)))) trigger(s, ev, kit, fx, e, when);
}

// A condition the area keeps only while a creature is in it (`whileIn` on the step, #1194; Web: "while in the webs"): every such part whose creature is no longer in its zone ends, and the creature
// is freed of the condition unless another effect holds it (`endPart`). Called wherever a creature may have changed place (`lookAround`, engine/world.js) and where a zone is moved. A dead creature
// keeps the condition as it keeps any other (nothing ends it at death), but where the body lies is judged all the same (`holds` says no to the dead, so it is asked as of a living body): a body moved out of the webs
// is freed, so a creature revived there is not left Restrained by webs it is not in. A creature set aside (Banishment: `melded`) is in no zone, so it is freed when it goes. A creature caught afresh (the zone going off on it) gets a new part.
// A strong wind's dispersal of gas is not judged here: `layLine` and `lookAround` (engine/world.js), where a Line is laid out again, call `disperse` (below) by name (#1420, DEBT T181 (4)).
export function freeLeavers(s, ev) {
  for (const fx of zonesOf(s)) for (const p of fx.parts) {
    if (!p.whileIn || p.ended) continue;
    const t = s.entities[p.target];
    if (t && !holds(s, fx, t.dead ? { ...t, dead: false } : t)) endPart(s, ev, fx, p);
  }
}

// ---------- a strong wind disperses gas (`terrain.disperses: "gas"`, Gust of Wind; docs/specs/rules-expansion.md, "Build notes: Gust of Wind disperses gas clouds (#1398)") ----------
// SRD 5.2.1, Gust of Wind: "The gust disperses gas or vapor"; Fog Cloud, Stinking Cloud, Cloudkill and Incendiary Cloud each last "until a strong wind (such as the one created by Gust of Wind) disperses it".
// Every gas cloud (`terrain.gas`, terrain.js `gasTerrain`) whose area shares a column with the area of a wind that says it disperses gas (`terrain.disperses`, `dispersesGas`) ends, whole ("disperses it"), through
// `endEffect`: the path a duration that ran out or Concentration that ended takes, so its caster concentrates on nothing and its obscurement, its zone and what its steps put on creatures go with it. One `effectEnd` for
// each cloud, whose `why` names the wind's spell. The columns are compared (`areaCells`, as for Dispel Magic at a place), and then the heights (#1420, DEBT T181 (1)): a Line that keeps a band (`fx.line.band`, below)
// reaches a cloud only where that band overlaps the cloud's own heights (`areaSpan`) and, since #1422 (DEBT T190), no floor or ceiling lies between the two in a column they share (`bandReaches`). It is asked wherever the two can come to overlap: a cast (engine/casting.js, after the spell has resolved: the Gust's own, or a cloud
// laid onto a standing Line), a Line laid out again (turned, or following its caster: engine/world.js `layLine` and `lookAround` call it by name), and a zone moved (`shiftZone`: Cloudkill drifting, Incendiary Cloud moved).
// A wall of wind (`zone.wind`, Wind Wall) keeps gas at bay and disperses nothing: it does not say `disperses`.
// The band of a Line that goes with its caster (`fx.line.band = { base, height }`, kept from the cast, engine/casting.js; docs/specs/rules-expansion.md, "Build notes: a Gust of Wind's Line has a height (#1420)"): the
// engine has no height for a Line, so the Line of strong wind is taken to be as high as it is wide (Gust of Wind: 10 feet), from `base`, the height of its caster's feet when it was last laid out (the surface it stands on,
// or its own height when it is flying); `layLine` sets `base` afresh each time it lays the Line out, and a Line left where the players were last shown it (`stale`) keeps the band it was shown with. A Line with no
// band (one cast before #1420) is judged by its columns alone, as before.
export const windBand = (fx) => { const b = fx.line?.band; return b && Number.isFinite(b.base) && Number.isFinite(b.height) ? [b.base, b.base + b.height] : null; };
// The heights a lasting effect's area spans, [low, high] in feet, as `holds` measures a creature's height in it: a Sphere or an Emanation `size` feet above and below its centre (the origin, or the creature it
// surrounds), and half a cell more, as `holds` rounds a height to whole cells (space.js `rise`: a creature 22.5 feet above the centre of a 20-foot Sphere is in it); a Cylinder from half a cell below its origin
// (as `holds`) to its `height` (else its `size`) up; a Cube its `size` up; a placed Line (a wall) its `height` (else 5 feet) up from the surface it stands on. Null when the engine gives the
// area no height (`holds` takes any height in its cells: a Cone, a Line from its caster) or keeps none (zone and ground both gone). Of a zone and its ground (`fx.zone`, `fx.terrain`), the lowest and the highest.
export function areaSpan(s, fx) {
  const parts = areaParts(s, fx);
  return parts ? [Math.min(...parts.map((p) => p.span[0])), Math.max(...parts.map((p) => p.span[1]))] : null;
}
// Each area the effect keeps (its zone, its ground) with the heights it spans and the height it is laid out from (`z`: a Sphere's or an Emanation's centre, the base of the rest), or null as `areaSpan` says.
function areaParts(s, fx) {
  const out = [];
  for (const a of [fx.zone, fx.terrain]) {
    if (!a?.area) continue;
    const ar = a.area, c = a.follows ? s.entities[a.follows] : null, o = a.follows ? c?.pos : a.origin;
    if (!o) continue;
    const z = o.z ?? 0, shape = a.follows ? 'emanation' : ar.shape;
    let span = null;
    if (shape === 'sphere' || shape === 'emanation') span = [z - ar.size - FT / 2, z + ar.size + FT / 2];
    else if (shape === 'cylinder') span = [z - FT / 2, z + (ar.height ?? ar.size)];
    else if (shape === 'cube') span = [z, z + ar.size];
    else if (shape === 'line' && ar.placed) span = [z, z + (ar.height ?? FT)];
    if (!span) return null;
    out.push({ span, z });
  }
  return out.length ? out : null;
}
// Does the wind's band reach the cloud's heights? A band that touches the cloud's span reaches it (ruling, review of #1420): so a cloud that holds the Line's caster is dispersed by the Line (the caster's feet are the band's
// base and lie in the cloud's span). True when either has no height in the engine. And (#1422, DEBT T190) it reaches the cloud only in a column they share (`shared`) where no floor or ceiling lies between the band's base
// (its caster's feet) and the height the cloud is laid out from, so a cloud centred on a loft is not dispersed by a Line on the ground under that loft, though its Sphere reaches down past the floor; where the cloud
// spreads past the loft's edge or over an opening in it, into a column of the Line with no floor between, it is reached there and ends whole. Since #1433 (DEBT T191) `holds` judges floors too, so the exception #1422 kept
// (a cloud whose columns hold the place the Line is laid out from is reached whatever floor is between) is gone: a caster on a loft over a cloud's centre is not in the cloud, and the Line does not reach it.
// `counts` (#1440, DEBT T200): the surfaces read as floors when not all of them: the tiles players are sent (`bandFloors`).
const bandReaches = (s, wind, cloud, shared, counts) => {
  const b = windBand(wind), c = b && areaSpan(s, cloud);
  if (!b || !c) return true;
  if (!(b[0] <= c[1] && c[0] <= b[1])) return false;
  return areaParts(s, cloud).some((p) => shared.some((k) => !floored(s.map, { ...parse(k), z: b[0] }, { ...parse(k), z: p.z }, counts)));
};
// The floors between a wind and a cloud are read as players are sent the ground (the tiles they are sent alone) when the cloud is the party's, or the wind is and the cloud's point does not stand on a tile
// they are not sent (a foe's cloud in a loft not revealed keeps the real map, as `areaCut` keeps it): what a player's Gust of Wind disperses, and what disperses a player's cloud, must not tell of a level
// they are not sent. Undefined: the real map.
const bandFloors = (s, wind, cloud) => {
  if (allSent(s)) return undefined;
  if (ours(s, cloud)) return sentCounts(s);
  if (!ours(s, wind)) return undefined;
  const a = cloud.terrain?.area ? cloud.terrain : cloud.zone, o = a ? originOf(s, a) : null, at = o ? ground(s.map, o) : null;
  return at && !sentTile(s, at.level.id, o) ? undefined : sentCounts(s);
};
// A hidden caster's Line (`fx.line.stale`: the engine left it where the players were last shown it, engine/world.js `lineGuarded`) is judged where it lies in the state, as its saves and its cost are, so nothing a player is
// sent depends on where that caster went; the DM alone is told, once for each place and direction (`fx.line.gas`, never sent), to end by hand a cloud the Line from the caster now reaches, and told again for a cloud the old Line dispersed.
// A wind whose caster the party does not know of is not named in the reason: "a strong wind dispersed it".
const casterKnown = (s, c) => !!c && (c.side === 'party' || (!c.hidden && !c.hiding && !unknown(s, c)));
export function disperse(s, ev) {
  const winds = terrainsOf(s).filter(dispersesGas);
  if (!winds.length) return;
  for (const wind of winds) {
    if (!effectsOf(s).includes(wind)) continue;
    const clouds = terrainsOf(s).filter((fx) => fx !== wind && gasTerrain(fx)), L = wind.line, c = s.entities[wind.source];
    if (L && !L.stale) delete L.gas;
    if (!clouds.length) continue;
    const cells = areaCells(s, wind) ?? new Set(), left = [];
    for (const cloud of clouds) {
      const own = areaCells(s, cloud), shared = own ? [...own].filter((k) => cells.has(k)) : [];
      const counts = shared.length ? bandFloors(s, wind, cloud) : undefined;
      if (!shared.length || !bandReaches(s, wind, cloud, shared, counts)) { left.push(cloud); continue; }
      // Reached only because a floor of a level players are not sent was not read (#1440): the DM's alone.
      if (counts && !bandReaches(s, wind, cloud, shared)) ev.push({ type: 'manual', actor: null, name: wind.name, partial: true, text: `${wind.name} dispersed ${cloud.name}, though a floor of a level the party has not made out lies between the two, so by the rules the wind does not reach the cloud. The engine judged it as the players see the place, with no such floor, so that they learn nothing of it. The DM settles it: a cloud the floor should have kept is put back by hand.` });
      if (L?.stale) ev.push({ type: 'manual', actor: wind.source, name: wind.name, partial: true, text: `${wind.name} dispersed ${cloud.name}, judged on the Line as the players were last shown it, not the Line from its caster now (the caster is hiding and has moved or turned it). The DM judges whether the Line from ${c?.name ?? 'its caster'} reaches the cloud and undoes it if not.` });
      endEffect(s, ev, cloud, casterKnown(s, c) ? `${wind.name} dispersed it` : 'a strong wind dispersed it');
    }
    if (L?.stale && c?.pos && left.length) {
      const key = `${c.pos.q},${c.pos.r},${c.pos.z ?? 0}/${L.dir.q},${L.dir.r}/${left.map((x) => x.id).join(',')}`;
      if (L.gas !== key) {
        L.gas = key;
        ev.push({ type: 'manual', actor: wind.source, name: wind.name, partial: true, text: `${wind.name}: ${c.name} is hiding and has moved or turned the Line, so the engine judges the gas it disperses on the Line as the players were last shown it (ending a cloud the Line now reaches would draw where ${c.name} is). The DM ends by hand (endEffect) any of ${left.map((x) => x.name).join(', ')} that the Line from ${c.name} now reaches.` });
      }
    }
  }
}

// The wave of a wall that drifts and carries (`zone.drift.carry`, Tsunami) goes off on a creature it now holds, or whose space it entered: the zone's own steps, at most once a round (`once: 'round'`). It
// goes off on no other event (`on` is empty). Returns whether it did.
export const waveHit = (s, ev, kit, fx, t) => trigger(s, ev, kit, fx, t, 'rolled');

// A zone that `hold`s one creature (`zone.hold`, Conjure Elemental: "if the spirit has no creature Restrained"): its steps Restrain a creature and a `release` step lets it go. The zone record has no key
// for it (view-fields.js says what every key of it is to a player), so it is read from the steps.
const holding = (fx) => { let yes = false; walk(fx.zone.steps, (st) => { if ('release' in st) yes = true; }); return yes; };
// Does a creature the zone Restrained, and still living, hold it now? Then the zone goes off on no one else.
const heldBy = (s, fx) => fx.parts.find((p) => p.cond === 'restrained' && !p.ended && s.entities[p.target] && !s.entities[p.target].dead);
// A hold zone that has the spirit's own cells (`body`) goes off on entering only when a creature enters one of them ("enters the spirit's space"); starting a turn keeps the whole area's reach.
// A creature over a floor from the space (on a loft over the spirit, or under one it stands on) is not in it (#1438, DEBT T198: the floor test `holds` makes, from the zone's origin, the space's anchor).
// Nor is one above or below it (#1445, DEBT T201): the space has a height, the height of a creature of the size that fills it (SRD 5.2.1, Conjure Elemental: a "Large, intangible spirit", and a creature "enters the spirit's space";
// a space is a creature's, whose size the engine gives a height: content/sizes.js), standing from the origin up, as a wall of `holds` stands from its surface up. A creature is in it by any foot of its own height that lies in that band.
function inBody(s, fx, t) {
  const z = fx.zone, o = z.origin, keys = new Set(z.body);
  if (!footprint(t, t.pos, gridOf(s.map)).some((f) => keys.has(col(f)))) return false;
  const base = o.z ?? 0, foot = t.pos.z ?? 0;
  return foot < base + sizeOf({ size: z.area.space }).height && foot + sizeOf(t).height > base && !areaCut(s, t.pos, o, ours(s, fx), t);      // the floor read as `holds` reads it (#1440)
}
const bodyRule = (fx) => !!fx.zone.body && holding(fx);

// A zone whose caster is not in the game (not a creature that died: that one is in `s.entities` still). A Concentration zone ends with its caster: every path that takes a creature out of play ends the effects it is the source of
// (engine/dm.js `remove`, companionsteps.js `settleSeen`), so this is a net for a record that was cut some other way; the zone ends, and no step runs. Any other zone is a lasting effect that stays after its caster has gone (the
// caster is in another place of the world, or an old saved game lost it): it goes off with the numbers it kept (`fire`). Returns true where the zone must NOT go off on `t`: where the zone asks something of its caster that is
// not there to answer (`seen` and a choice of light: its sight and its choice; `foes` too where the zone kept no side for it, DEBT T369 (1)), nothing runs and the DM is told, so that it is the DM's to judge for this creature, as for any step the engine cannot judge.
function goneCaster(s, ev, fx, t, why) {
  if (fx.conc) { endEffect(s, ev, fx, 'its caster is gone from the game'); return true; }
  const z = fx.zone;
  // A zone that spares its caster's side (`foes`) and kept the side its caster had when it was cast (DEBT T369 (1)): a creature on it is left alone, as with the caster there, and nothing is said.
  const kept = casterSideOf(s, fx);
  if (z.foes && kept !== undefined && t.side === kept) return true;
  const asks = [...(z.foes && kept === undefined ? ['whether it is on its caster\'s side'] : []), ...(z.seen ? ['whether its caster can see it'] : []), ...(picks(fx) ? ['the light its caster would choose for it'] : [])];
  if (!asks.length) return false;
  ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${fx.name}: its caster is gone from the game, so the engine cannot judge ${asks.join(' or ')} for ${t.name} (${why === 'enter' ? 'it entered' : why === 'turnEnd' ? 'it ended its turn in' : why === 'turnStart' ? 'it started its turn in' : 'it is in'} the zone). Nothing was done to ${t.name}: the DM judges it and applies ${fx.name} by hand if it should.` });
  return true;
}

// The side a zone judges its gone caster by (DEBT T370 (1)): the side the caster has in the place of the world it is in now (a parked record, `s.parked`), where the DM may have changed it since it left; the side the zone kept at the cast
// (`zone.src.casterSide`) only where the caster is in no place of the state. Read, never written: nothing is kept in step and no player is sent it (`src` is withheld whole, view-fields.js). Undefined for a zone that kept none (a game saved before).
export function casterSideOf(s, fx) {
  const live = s.entities?.[fx.source] ?? Object.values(s.parked ?? {}).map((r) => r?.entities?.[fx.source]).find((c) => c);
  return live ? live.side : fx.zone.src?.casterSide;
}
// One zone goes off on one creature, at most once a turn if it says so. Returns whether it did.
function trigger(s, ev, kit, fx, t, why, pre = () => {}) {
  if (t.bond?.thing) return false;                    // the Mage Hand is no creature: no zone goes off on it (C10)
  const z = fx.zone, now = turnKey(s);
  // A zone limited to some creature types (`area.types`, Turn Undead's kind) leaves a creature of another type alone, as aimArea does for
  // those caught when it is cast (the same test, with the same creatureType, which the kit lends); it is not counted as having gone off.
  if (z.area?.types && !z.area.types.includes(kit.creatureType(t))) return false;
  // A caster that is no longer in the game (DEBT T368): see `goneCaster`.
  if (!Object.hasOwn(s.entities, fx.source) && goneCaster(s, ev, fx, t, why)) return false;
  // `foes` and `seen` (Conjure Animals: "a creature you can see ... you can force"): a creature on the caster's side is not forced to save, and one the caster cannot see is not either. Nothing is
  // said or sent of a creature it leaves alone: not counted as having gone off, no event, nothing rolled, so a hidden creature in the area is as a bare cell is.
  if (z.foes || z.seen) {
    const c = s.entities[fx.source];
    // A caster gone from the game has been judged by `goneCaster` (a side the zone kept, or the DM told): nothing more to ask of a record that is not there.
    if (c && (c.dead || (z.foes && t.side === c.side) || (z.seen && !kit.seen(s, c, t)))) return false;
  }
  // `hold`: while the zone has a creature Restrained it forces no one else. Counted as nothing: no event, no turn used (a hidden creature that is held changes nothing a player is sent, bar that the zone is quiet).
  // A held creature the party does not know of does not keep a party caster's zone from a foe (it would tell the players something is held): the zone goes off, and the DM alone is told what the rules would have said.
  const held = holding(fx) ? heldBy(s, fx) : null;
  if (held) {
    const h = s.entities[held.target];
    // (The zone forces only foes of its caster, so the target is a creature of the DM's side when the caster is the party's: it is the caster's side that decides, not the target's.)
    if (!(s.entities[fx.source]?.side === 'party' && (h.hidden || unknown(s, h)))) return false;
    ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${fx.name} already holds ${h.name}, so by the rules it would not have forced ${t.name} to save. The engine did, because the party does not know of ${h.name}; undo it if you want the rule kept.` });
  }
  if (z.once === 'turn' && now !== null && thisTurn(s, z.last[t.id])) return false;
  // `once: 'round'` (Tsunami: "A creature can take this damage only once per round"): the round is the stamp, so the creature's own turn does not matter.
  const round = z.once === 'round' && s.encounter ? `${s.encounter.id}:${s.encounter.round}` : null;
  if (round !== null && z.last[`${t.id}/round`] === round) return false;
  // `once: 'enter'` (Wall of Fire: "when it enters the wall for the first time on a turn or ends its turn there"): only entering is held to the one go; the end of a turn is its own.
  const entering = z.once === 'enter' && why === 'enter';
  if (entering && now !== null && thisTurn(s, z.last[`${t.id}/enter`])) return false;
  // The caster's light (#1395): asked here, after every check that can stop the zone going off on this creature and before any go is used (the stamps below). "Neither" is no light: nothing goes
  // off, nothing is said, and no go is used ("only once per turn" counts a creature the spell affected), so the caster may still bathe it at the next moment the rules give.
  const light = picks(fx) ? lightFor(s, fx, t) : null;
  if (light?.side === 'none') return false;
  const caster = light?.by === 'side' ? s.entities[fx.source] : null;
  const aside = caster && setAside(s, caster);
  if (aside && ownerOf(s, caster)) ev.push({ type: 'manual', actor: caster.id, name: fx.name, partial: true, text: `${aside === caster ? `${caster.name} is set aside, so` : `${aside.name}, its master, is set aside, so ${caster.name}`} was not asked which light of ${fx.name} bathes ${t.name}: the engine chose by its side (${LIGHT_NAMES[lightOf(light.side)]}). The DM changes it by hand if another was wanted.` });
  if (round !== null) z.last[`${t.id}/round`] = round;
  if (entering) { if (now !== null) z.last[`${t.id}/enter`] = now; }
  else if (now !== null && z.once !== 'enter' && z.once !== 'round') z.last[t.id] = now;
  if (s.stack?.length) { (s.zoneQueue ??= []).push({ fx: fx.id, id: t.id, why, ...(light ? { light } : {}) }); return true; }
  pre();
  fire(s, ev, kit, fx, t, why, light);
  return true;
}
// `light` (a zone whose caster picks: `lightFor`): { side, by }. The steps run with the side chosen for this creature (`src.sides`, effects.js), and the event says which light and who chose:
// `chosen: 'caster'`, or `chosen: 'side'` where nobody could be asked. The `zone` event is the DM's and the timeline's; players are sent the save, the damage or the healing as ever.
function fire(s, ev, kit, fx, t, why, light = null) {
  if (fx.line?.stale) ev.push({ type: 'manual', actor: fx.source, name: fx.name, partial: true, text: `${fx.name}: ${t.name} was judged on the Line as the players were last shown it, not the Line from its caster now (the caster is hiding and has moved or turned it). The DM judges whether ${t.name} is in the Line from ${s.entities[fx.source]?.name ?? 'its caster'} and undoes or applies the save by hand.` });
  // A floor of a level players are not sent lies between the creature and the area's point of origin, and the engine did not read it (#1440, DEBT T200): the DM's alone (view.js sends no partial `manual`).
  if (throughUnsent(s, fx, t)) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${fx.name}: a floor of a level the party has not made out lies between ${t.name} and the point ${fx.name} extends from, so by the rules ${t.name} is not in its area. The engine judged ${t.name} as the players see the place, with no such floor, so that they learn nothing of it. The DM settles it: what ${fx.name} now does to ${t.name} is undone by hand if the floor should have kept it out.` });
  ev.push({ type: 'zone', fx: fx.id, name: fx.name, id: t.id, why, ...(light ? { light: lightOf(light.side), chosen: light.by } : {}) });
  const from = ev.length;
  // A caster gone from the game (`goneCaster`): the zone's steps run with the numbers it kept and no creature to act; what needs the caster is taken out and told to the DM, once for this go (DEBT T368).
  const side = casterSideOf(s, fx), gone = !Object.hasOwn(s.entities, fx.source) ? withoutCaster(structuredClone(fx.zone.steps), side) : null;
  begin(s, { steps: gone ? gone.steps : structuredClone(fx.zone.steps), actor: gone ? null : fx.source, targets: [t.id], src: { ...structuredClone(fx.zone.src), ...(gone && side !== undefined ? { casterSide: side } : {}), fx: fx.id, ...(fx.spell ? { magic: true } : {}), ...(light ? { sides: { [t.id]: light.side } } : {}), ...(gone ? { gone: { ...fx.zone.origin }, goneBy: fx.source } : {}) } });
  run(s, ev, kit);
  if (gone?.left.length) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: `${fx.name}: its caster is gone from the game, so the engine did not do ${gone.left.join('; ')} to ${t.name}. The rest ran with the numbers the zone kept (its save DC and what its steps say). The DM applies what was left out if it should be.` });
  // A zone with a `budget` (Guardian of Faith) is used up by the damage its steps deal: what its source dealt to this creature now is added, and at the budget the effect ends.
  if (fx.zone.budget && effectsOf(s).includes(fx)) {
    fx.zone.spent = (fx.zone.spent ?? 0) + ev.slice(from).filter((e) => e.type === 'damage' && (e.by === fx.source || (gone && (e.by ?? null) === null))).reduce((n, e) => n + (e.amount ?? 0), 0);
    if (fx.zone.spent >= fx.zone.budget) endEffect(s, ev, fx, `it dealt ${fx.zone.budget} damage`);
  }
}

// The zone is rolled to a new place (Flaming Sphere: "you can move the sphere up to 30 feet ... If you move the sphere into a creature's space, that creature makes the save against
// the sphere"): it keeps its steps and what each creature has had of it, and has new hexes and a new origin. `met` is the creature whose space it rolled into, if any: it goes off on
// that creature at once (outside the once-a-turn count: it is the moving that does it, not the creature's own turn).
export function shiftZone(s, ev, kit, fx, { hexes, origin, body }, met = null) {
  const floorsWere = unsentFloors(s, fx).join();
  fx.zone.hexes = hexes.map(col);
  fx.zone.origin = { ...origin };
  if (body) fx.zone.body = body.map(col);
  freeLeavers(s, ev);                                   // a creature the zone has left behind (#1194)
  // The ground or air the same spell changes (Cloudkill's Heavy Obscurement) goes with it: one record of where the area is, not two.
  if (fx.terrain && !fx.terrain.follows && Array.isArray(fx.terrain.hexes) && fx.terrain.hexes.length) { fx.terrain.hexes = hexes.map(col); fx.terrain.origin = { ...origin }; }
  // The area has come under or over ground players are not sent, other than where it was: the DM alone is told how its floors are read there (#1440; `unsentFloors`).
  { const floors = unsentFloors(s, fx); if (floors.length && floors.join() !== floorsWere) ev.push({ type: 'manual', actor: null, name: fx.name, partial: true, text: unsentFloorsText(fx.name, floors) }); }
  disperse(s, ev);                                      // a gas cloud moved into a strong wind is dispersed (#1398): asked once the zone and its ground are both in the new place
  if (!effectsOf(s).includes(fx)) return;
  if (met && !met.dead) fire(s, ev, kit, fx, met, 'rolled');
}

// Run what waited for the effect stack to empty.
export function flushZones(s, ev, kit) {
  while (s.zoneQueue?.length) {
    const { fx: id, id: who, why, light } = s.zoneQueue.shift();
    const fx = zonesOf(s).find((x) => x.id === id), t = s.entities[who];
    if (fx && t && !t.dead && !(!Object.hasOwn(s.entities, fx.source) && goneCaster(s, ev, fx, t, why))) fire(s, ev, kit, fx, t, why, light ?? null);
  }
  delete s.zoneQueue;
}
