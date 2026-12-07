// Ground and air that a lasting spell changes: Difficult Terrain and Heavily or Lightly Obscured
// areas (Ice Storm's hail, Sleet Storm, Fog Cloud, Grease). Design: docs/specs/rules-expansion.md,
// build notes for #165.
//
// It is `fx.terrain` on a lasting effect (durations.js), made when the spell is cast (engine/casting.js):
//   { area, hexes: [col keys], origin, difficult?: true | 'foes', obscured?: 'heavy' | 'light', dark?: true, silence?: true, globe?: true, shell?: true, follows?: id }
// laid out as the spell's area was, and gone when the effect ends. Movement reads difficultAt()
// (engine/world.js, moveOptions); sight reads obscuredAt() (sight.js, sees).
import { boxOf, col, gridOf, squareAround } from './grid.js';
import { FT, areaCut, footprint, gap, landing, rise, sizeOf } from './space.js';

export const terrainsOf = (s) => (s.effects ?? []).filter((fx) => fx.terrain);

// Is a position (a hex at a height) inside this effect's area (`fx.terrain`)? As zones.js holds a creature: the hexes it
// was laid out on, the height of a cylinder, a cube or a sphere from where it went off, and no floor between the position and that
// point of origin (#1438, DEBT T198; the test `holds` makes): a fog or a Darkness on the ground does not fill the loft over it.
// The floor is read as players are sent the ground (#1440, DEBT T200; space.js `areaCut`, which says when the real map is kept): a level they are not sent is no floor to a place they are sent, so the
// ground under a Darkness a player laid at a point that is in fact a loft in a room not revealed is dark, as under a point in the air. This file cannot ask vision.js what is sent (vision.js imports it);
// space.js answers. Asked last: most places asked about are in no area's columns.
function inside(s, fx, pos) {
  const t = fx.terrain;
  if (!t.hexes.includes(col(pos))) return false;
  const o = t.origin, z = pos.z ?? 0, shape = t.area.shape, tall = t.area.height ?? t.area.size;
  return within(s, t, o, z, pos, shape, tall) && !areaCut(s, pos, o, ours(s, fx));
}
function within(s, t, o, z, pos, shape, tall) {
  if (shape === 'cylinder') return z > o.z - FT / 2 && z <= o.z + tall;
  if (shape === 'cube') return z >= o.z && z < o.z + t.area.size;
  if (shape === 'sphere') return gap(s, o, pos) <= t.area.size / FT;
  if (shape === 'line' && t.area.placed) return z >= o.z && z < o.z + (t.area.height ?? FT);
  return true;
}
// Is this place Difficult Terrain because of a spell? (It is or it is not: it does not stack.)
// `difficult: "others"` (#1048) is the same Emanation, difficult for every creature but the caster.
// `difficult: "foes"` (Conjure Minor Elementals, #916) is an Emanation that follows its caster and is difficult only for a creature hostile to the caster: it needs `mover`, the creature that
// would stand at `pos`, and `seen(s, caster)`, which says the party may know of the caster (a hidden foe's aura must not show itself in what a party creature's walk costs).
export function difficultAt(s, pos, mover, seen = () => true) {
  for (const fx of terrainsOf(s)) {
    const t = fx.terrain;
    if (t.difficult === 'foes' || t.difficult === 'others') {
      // `others` (Investiture of Ice): difficult for every creature but the caster, its allies too.
      const c = s.entities[t.follows];
      if (mover && c && !c.dead && c.id !== mover.id && (t.difficult === 'others' || c.side !== mover.side) && (mover.side !== 'party' || seen(s, c)) && inShell(s, fx, mover, pos)) return true;
    } else if (t.difficult && inside(s, fx, pos)) return true;
  }
  return false;
}
// What a foot moved into this place costs because of a spell (`fx.terrain.cost`, copied from the entry's `terrain.cost` at the cast: Wall of Thorns 4, Gust of Wind 2 with `toward`), in feet of movement, or 0 when no spell sets one. A creature
// moving from `from` into `pos` (a hex at a height; a big creature by any hex of its space) pays the dearest cost that applies: it is not a product, and it does not add to Difficult Terrain
// (the dearer holds, as overgrown ground does). `toward` (the spell's `terrain.toward`): the cost holds only for a step that ends nearer the caster's space than it began, by the grid's distance, from where
// the caster stands now. `seen(s, caster)` says the party may know of the caster: a party creature is charged no `toward` cost by a caster it does not know of (it would tell the players which way the caster lies; the cast told the DM). A wall's cost is charged whoever cast it: its zone is drawn anyway.
export function costAt(s, from, pos, mover, seen = () => true) {
  let out = 0;
  for (const fx of terrainsOf(s)) {
    const t = fx.terrain, rule = t.cost ? t : null;          // `cost` and `toward` were copied from the spell's entry when it was cast
    if (!rule?.cost || rule.cost <= out) continue;
    const c = s.entities[fx.source];
    // A wall's zone is drawn to the party whoever cast it, so its cost tells nothing more; the direction of a gust would tell where its caster is.
    if (rule.toward && mover.side === 'party' && (!c || !seen(s, c))) continue;
    const G = gridOf(s.map);
    if (rule.toward) {
      if (!c || c.dead || !c.pos || G.dist(pos, c.pos) >= G.dist(from, c.pos)) continue;
    }
    if (footprint(mover, pos, G).some((f) => inside(s, fx, { q: f.q, r: f.r, z: pos.z ?? 0 }))) out = rule.cost;
  }
  return out;
}
// The Lines that go with a hidden caster and were moved or turned since the players were last shown them (`fx.line.stale`) that a step into `pos` is charged by: the engine charged it on the old Line, which the DM is told.
export function staleCharges(s, mover, pos) {
  return terrainsOf(s).filter((fx) => fx.line?.stale && fx.terrain.cost && fx.source !== mover.id && footprint(mover, pos, gridOf(s.map)).some((f) => inside(s, fx, { q: f.q, r: f.r, z: pos.z ?? 0 })));
}
// ---------- Wind Wall's gauge, and the gases it keeps at bay (docs/specs/rules-expansion.md, "Build notes: gases kept at bay (#1364)") ----------
// A wall of wind (`fx.zone.area.wind`, #1355) is read once into a gauge ({ fx, keys: a Set of its columns, tall: its height, base(cell): the ground it stands on there, kept as asked }), which a caller reuses for every step and every
// cell it judges; building one is the only per-wall work. It lives here, below zones.js, because the obscured read (`obscuredAt`) must ask it and zones.js imports vision.js, which imports this file.
export function windGauges(s) {
  const out = [];
  for (const fx of s.effects ?? []) {
    if (!fx.zone || fx.zone.area?.wind !== true || !Array.isArray(fx.zone.hexes) || !fx.zone.hexes.length) continue;
    const memo = new Map(), z0 = fx.zone.origin?.z ?? 0;
    out.push({ fx, keys: new Set(fx.zone.hexes), tall: fx.zone.area.height ?? FT, base: (cell) => { const k = col(cell); if (!memo.has(k)) memo.set(k, landing(s.map, cell, z0)?.z ?? z0); return memo.get(k); } });
  }
  return out;
}
// Is a body of `high` feet standing at height `z` in this cell inside the wall (a gauge): the cell is one of its columns, and the body overlaps the wall's span from the ground there up to its height? Each wall binds at its own height only.
export const windCell = (w, cell, z, high) => { if (!w.keys.has(col(cell))) return false; const base = w.base(cell); return z < base + w.tall && z + high > base; };
// `terrain.gas` (Fog Cloud, Stinking Cloud, Cloudkill, Incendiary Cloud): a lasting cloud of gas, fog or smoke. "The strong wind keeps fog, smoke, and other gases at bay": it has no effect in a space of a wind wall.
export const gasTerrain = (fx) => fx.terrain?.gas === true;
// The wall gauges a gas cloud must be asked against, read once for a whole search or a whole look: null when no gas cloud lasts or no wall stands (so a game with neither pays for one scan of its effects).
export function gasWalls(s) {
  if (!terrainsOf(s).some(gasTerrain)) return null;
  const walls = windGauges(s);
  return walls.length ? walls : null;
}
// `terrain.disperses: "gas"` (Gust of Wind, #1398; docs/specs/rules-expansion.md, "Build notes: Gust of Wind disperses gas clouds (#1398)"): the area is a strong wind that disperses a cloud of gas ("The gust disperses gas or vapor").
// Copied from the spell's entry at the cast (engine/casting.js), so it is the data that says it, never the spell's id or the shape of its area. zones.js `disperse` ends every gas cloud (`gasTerrain`) such an area overlaps.
export const dispersesGas = (fx) => fx.terrain?.disperses === 'gas';
// How obscured a spell makes this place: 'heavy', 'light' or null. `seeThroughDark` (a viewer with Truesight in range: "You can see in normal and magical Darkness") leaves out what magical
// Darkness (`terrain.dark`) obscures; fog it does not see through.
// A gas cloud gives no obscurement in a space of a wind wall (`walls`: the gauges `gasWalls` read, passed by a caller that asks about many places; read here if not): the place is judged at the height it is asked at, as a body one foot high.
export function obscuredAt(s, pos, seeThroughDark = false, walls) {
  let out = null;
  for (const fx of terrainsOf(s)) {
    const o = fx.terrain.obscured;
    if (!o || (seeThroughDark && fx.terrain.dark) || !inside(s, fx, pos)) continue;
    if (gasTerrain(fx) && (walls === undefined ? (walls = gasWalls(s)) : walls)?.some((w) => windCell(w, pos, pos.z ?? 0, 1))) continue;
    if (o === 'heavy') return 'heavy';
    out = 'light';
  }
  return out;
}
// "Ranged attacks with weapons are impossible there" (Storm of Vengeance, from caster turn 5; `terrain.noRanged`, docs/specs/rules-expansion.md, "Build notes: #1198"): read as an attack whose attacker or whose
// target stands in the area. Returns the reason a weapon attack of `atk` from `e` at `t` is refused, or ''. A spell attack (`atk.spell`) and a melee attack are not held to it. A creature's place is the space it
// stands on (as `obscuredAt` reads it); it is looked at for every creature alike, so the refusal never depends on who is there that a player does not know of.
export function rangedBarred(s, e, t, atk) {
  if (!atk || atk.spell || atk.type !== 'ranged') return '';
  for (const fx of terrainsOf(s)) {
    if (!fx.terrain.noRanged) continue;
    if ((e.pos && inside(s, fx, e.pos)) || (t?.pos && inside(s, fx, t.pos))) return `${atk.name}: ranged attacks with weapons are impossible in ${fx.name}'s area, from inside it or at a creature inside it.`;
  }
  return '';
}
// Does a monster action make a ranged weapon attack at any step (an `attack` step of kind weapon, in its steps or in a branch of one: onHit, onMiss and the like)? Not only its first (#1203).
export function makesRangedWeapon(def) {
  const look = (steps) => Array.isArray(steps) && steps.some((st) => st && typeof st === 'object' && ((st.attack === 'ranged' && st.kind === 'weapon') || Object.values(st).some((v) => Array.isArray(v) && look(v))));
  return look(def?.effects);
}
// Is this place inside magical Darkness (the `dark` terrain: Darkness)? Nonmagical light cannot illuminate it, and Darkvision does not see through it (it is Heavily Obscured too: the cast lays
// `obscured: 'heavy'` with it). The engine cannot tell a magical light from a nonmagical one, so every light is put out there (DEBT T141).
export function darkAt(s, pos) {
  for (const fx of terrainsOf(s)) if (fx.terrain.dark && inside(s, fx, pos)) return true;
  return false;
}
// Is this place inside a Sphere of Silence (the `silence` terrain: Silence)? No sound is made there, and a spell with a Verbal component cannot be cast from it.
export function silentAt(s, pos) {
  for (const fx of terrainsOf(s)) if (fx.terrain.silence && inside(s, fx, pos)) return true;
  return false;
}
// Is the creature entirely inside such a sphere (Silence: Immunity to Thunder damage, Deafened)? Every hex of its space, at its feet and at its head.
export function silentAll(s, t) {
  if (!t.pos) return false;
  const G = gridOf(s.map), z0 = t.pos.z ?? 0, z1 = z0 + Math.max(0, (sizeOf(t).height ?? FT) - 1);
  const cells = footprint(t, t.pos, G);
  return terrainsOf(s).some((fx) => fx.terrain.silence && cells.every((c) => inside(s, fx, { ...c, z: z0 }) && inside(s, fx, { ...c, z: z1 })));
}

// ---------- Globe of Invulnerability and Antilife Shell (docs/specs/rules-expansion.md, "Build notes: wave 3b part 1") ----------
// Globe: `terrain.globe`, an Emanation that stays where it was laid out: `hexes` are its columns (the caster's own space too), `origin` the caster's place.
// Shell: `terrain.shell`, an Emanation that moves with its caster: `follows` is the caster, and it keeps no hexes.
export const globesOf = (s) => terrainsOf(s).filter((fx) => fx.terrain.globe);
export const shellsOf = (s) => terrainsOf(s).filter((fx) => fx.terrain.shell && s.entities[fx.terrain.follows] && !s.entities[fx.terrain.follows].dead);
// The area is the party's: its caster (`fx.source`) is of the party. Players know where such an area's point is, so its floors are read as they are sent the ground (space.js `areaCut`).
const ours = (s, fx) => s.entities?.[fx.source]?.side === 'party';
// Is a creature, standing at `pos` (its own place if none), in this globe: any hex of its space is one of the globe's columns, within its height of where it went off, and (#1445, DEBT T201) with no floor between
// it and where it went off (SRD 5.2.1, "Areas of Effect": an area stops at total cover; the test `holds` and `inside` make), read as players are sent the ground (space.js `areaCut`, #1440). Asked last.
export function inGlobe(s, fx, t, pos = t.pos) {
  if (!pos) return false;
  const T = fx.terrain, keys = new Set(T.hexes);
  return footprint(t, pos, gridOf(s.map)).some((f) => keys.has(col(f))) && rise((pos.z ?? 0) - (T.origin.z ?? 0)) <= T.area.size / FT && !areaCut(s, pos, T.origin, ours(s, fx), t);
}
// Is a creature, standing at `pos`, within the shell: within its Emanation of the caster's space (the caster is at its centre, so it is in it) and, as for the globe, with no floor between it and the caster's place
// (#1445, DEBT T201). `from` is the place the caster is taken to stand (its own, if none): the shell as it stood before a move. As zones.js `holds` measures an Emanation that follows a creature.
export function inShell(s, fx, t, pos = t.pos, from) {
  const c = s.entities[fx.terrain.follows];
  if (!c || !pos) return false;
  const at = from ?? c.pos, n = fx.terrain.area.size / FT, G = gridOf(s.map), cp = { ...at };
  if (G.kind === 'square') {
    const keys = new Set(squareAround(boxOf(footprint(c, at, G)), n, s.settings?.areaFill ?? 'round').map(col));
    return footprint(t, pos, G).some((f) => keys.has(col(f))) && rise((pos.z ?? 0) - (at.z ?? 0)) <= n && !areaCut(s, pos, at, ours(s, fx), t);
  }
  return footprint(t, pos, G).some((f) => G.dist(f, cp) <= n) && gap(s, cp, pos) <= n && !areaCut(s, pos, at, ours(s, fx), t);
}
