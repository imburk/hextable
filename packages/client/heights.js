// Heights a flyer can end a move at, as data (docs/specs/fly-swim-control.md, stage C1). Pure: no DOM and no Three.js, so Node tests it.
// Everything here is read from the engine's own search (`moveOptions`): a height is offered only if the engine has a place to stop at
// it now. The column and the plane (C2) are drawn from what `heightsOf` returns; the feet left are the engine's own formula, copied
// (`waysLeft`), and a test pins that every stop the engine reports is within it.
import { aloft, current, EXPLORE_BUDGET, FLY_CEILING, FT, inFight, moveOptions, steering, up } from './shared/engine.js';
import { incapacitatedBy, speedOf, walksOn } from './shared/modifiers.js';
import { ground, overlapAt, STEP_MAX, surfaces, under, waterAt } from './shared/space.js';
import { gridOf, key as cellKey } from './shared/grid.js';
import { THUMB, GROW, growFor } from './three-build.js';

// The creature whose feet a move of `e` spends: its mount, if it rides one (the engine moves the mount).
const moverOf = (S, e) => { const m = e?.riding ? S.entities[e.riding.on] : null; return m && m.rider === e.id && !m.riding ? m : e; };
// The turn's budget a creature moves from in a fight, or null when it may not move now (the engine's `turnBudget`).
function budgetOf(S, e) {
  const enc = S.encounter;
  if (!enc?.budget) return null;
  if (current(S) === e.id) return enc.budget;
  const r = steering(S, e);
  return r && current(S) === r.id && enc.budget.mount && typeof enc.budget.mount === 'object' ? enc.budget.mount : null;
}

// The feet each way of moving has left now: { walk, climb, fly } as the engine counts them (they can be below zero: a creature that
// flew farther than its walking Speed has less than none of walking left), `fighting`, `flying` (it can stay up), and `turn` (false in
// a fight when it is not its turn: nothing can be spent). Out of a fight a tap may go as far as the engine's free-roaming limit.
export function waysLeft(S, e) {
  const who = moverOf(S, e), walk = who && up(who) ? speedOf(S, who) : 0, flying = !!who && aloft(S, who), flySpeed = flying ? speedOf(S, who, 'fly') : 0, climbSpeed = who ? speedOf(S, who, 'climb') : 0;
  const fighting = !!who && inFight(S, who.id), bud = fighting ? budgetOf(S, who) : null;
  if (!who || !up(who) || (fighting && !bud)) return { walk: 0, climb: 0, fly: 0, fighting, flying, turn: false };
  const left = (speed) => (fighting ? bud.move + (speed - walk) * (1 + (bud.dashes | 0)) : EXPLORE_BUDGET);
  return { walk: left(walk), climb: left(climbSpeed > 0 ? climbSpeed : walk), fly: flying ? (fighting ? left(flySpeed) : Math.max(60, flySpeed)) : 0, fighting, flying, turn: true };
}
// Feet for words: never below nothing.
export const feet = (n) => Math.max(0, Math.round(n));

// ---------- swimming (C5) ----------
// Whether the creature has a swimming column: it is in the water (below the surface, or at it unless it walks on water), or it has a
// Swim Speed and stands beside water it can step into. `inIt` is true when it is in the water now.
function swimming(S, who) {
  if (!who?.pos || !S.map) return { has: false, inIt: false };
  const w = waterAt(S.map, who.pos), inIt = !!w && ((who.pos.z ?? 0) < w.z || !walksOn(S, who, 'water'));
  if (inIt) return { has: true, inIt };
  if (w || !(speedOf(S, who, 'swim') > 0)) return { has: false, inIt };
  const beside = gridOf(S.map).neighbors(who.pos).concat([who.pos]).some((n) => surfaces(S.map, n).some((sf) => Math.abs(sf.z - (who.pos.z ?? 0)) <= STEP_MAX && waterAt(S.map, { q: n.q, r: n.r, z: sf.z })));
  return { has: beside, inIt };
}
// Whether there is a column to open for `e` at all: it can stay up, or it swims.
export const columned = (S, e) => { const who = moverOf(S, e); return !!who && up(who) && (aloft(S, who) || swimming(S, who).has); };

// The ways into the column: a Fly Speed, water, or both. { has, can, why }, and for water `swim: true` with `verb` ("Swim", "Fly or swim").
export function flyState(S, e, name = e?.name ?? 'It') {
  const who = moverOf(S, e), fly = wingState(S, e, name);
  if (!who || who.dead || !swimming(S, who).has) return fly;
  const verb = fly.has ? 'Fly or swim' : 'Swim';
  let why = '';
  if (!up(who)) why = `Can't swim: ${name} is down.`;
  else if (!(speedOf(S, who) > 0) && !(speedOf(S, who, 'swim') > 0)) why = `Can't swim: ${name}'s Speed is 0.`;
  else if (inFight(S, who.id) && !budgetOf(S, who)) why = 'Waiting for your turn.';
  const can = !why || fly.can;
  return { has: true, can, why: can ? '' : fly.has ? fly.why : why, swim: true, verb };
}

// Whether `e` has a way to fly at all (a Fly Speed, its own or lent), and if it cannot use it now, why, in the menu's words.
// { has, can, why }. `name` is how the screen names the creature.
function wingState(S, e, name) {
  const who = moverOf(S, e);
  if (!who || who.dead) return { has: false, can: false, why: '' };
  const has = speedOf(S, who, 'fly') > 0;
  if (!has) return { has: false, can: false, why: '' };
  if (!up(who)) return { has, can: false, why: `Can't fly: ${name} is down.` };
  if (!aloft(S, who)) {
    const by = incapacitatedBy(who);
    return { has, can: false, why: who.cond?.prone ? `Can't fly: ${name} is Prone. Stand up first.` : by ? `Can't fly: ${name} is ${by}.` : `Can't fly: ${name} can't stay up.` };
  }
  if (inFight(S, who.id) && !budgetOf(S, who)) return { has, can: false, why: 'Waiting for your turn.' };
  return { has, can: true, why: '' };
}

// The heights `e` can end a move at now, lowest first, each with the places at it:
// { can, z0 (the floor under it, in feet), here (its own height above that floor), left (waysLeft), capped (the top is as high as the
//   engine searches), heights: [{ z, ft (above z0), ground (the bottom block: the walking reach and every place to land), here (the
//   creature is at it), stand (a floor is at this height somewhere: a roof, a ledge), up (the feet to that height in its own
//   column: straight up or down, or the way round a floor that is between; null when it cannot get there), cells: [{ key, h, cost, floor }] cheapest first }], gaps: [{ z, ft }] heights with nothing
//   between two that have something }.
// `reach` is the engine's search when the caller has it already (the app looks through `previewState`); it is never changed.
export function heightsOf(S, e, { reach = null } = {}) {
  const who = moverOf(S, e), out = { can: false, z0: 0, here: 0, left: waysLeft(S, e), capped: false, heights: [], gaps: [] };
  if (!columned(S, who)) return out;
  const base = under(S.map, who.pos), z0 = base ? base.z : who.pos.z ?? 0, zNow = who.pos.z ?? 0;
  out.z0 = z0; out.here = zNow - z0;
  const wetFloor = base?.tile.t === 'water';                  // the column stands over water: the bottom dry height is its surface, not a ground
  const rows = new Map(), rowAt = (z) => { let r = rows.get(z); if (!r) rows.set(z, (r = { z, ft: z - z0, ground: z === z0 && !wetFloor, here: z === zNow, stand: z === z0 && !wetFloor, up: null, cells: [] })); return r; };
  const waterOf = (h, z) => waterAt(S.map, { q: h.q, r: h.r, z });
  const all = reach ?? moveOptions(S, who), bottom = rowAt(z0);
  rowAt(zNow);                                                  // where it is now is always a block, with or without a place beside it
  const onLattice = (z) => Math.abs(((z - zNow) / FT) - Math.round((z - zNow) / FT)) < 1e-9;
  for (const [key, v] of all) {
    const z = v.h.z ?? 0, own = v.h.q === who.pos.q && v.h.r === who.pos.r;
    const w = waterOf(v.h, z);
    if (own && z !== zNow && (z === z0 || ((z > z0 || w) && onLattice(z)))) { rowAt(z).up = v.cost; if (v.canStop) rowAt(z).own = key; }
    if (!v.canStop) continue;
    // Water holds a creature up without being a floor: a place in it is marked `wet` (with its bed), and its surface goes with the floors.
    const floor = !w && !!ground(S.map, { q: v.h.q, r: v.h.r, z }), cell = { key, h: v.h, cost: v.cost, floor };
    if (w) { cell.wet = true; cell.bed = w.bed; cell.depth = w.z - z; out.water = true; }
    // The bottom block is the walking reach: every floor it could stop on, at whatever height, and the air level with its own floor.
    const top = w && cell.depth === 0;
    if (floor || top || z === z0) bottom.cells.push(cell);
    if (z !== z0 && (z > z0 || w) && onLattice(z)) { const r = rowAt(z); r.cells.push(cell); if (floor) r.stand = true; }
  }
  for (const sf of surfaces(S.map, who.pos)) if (rows.has(sf.z)) rows.get(sf.z).stand = true;
  const list = [...rows.values()].filter((r) => r.cells.length || r.here).sort((a, b) => a.z - b.z);
  // The water part of the column: its own cell's water, or (from a shore) a height with places in the water and no ground.
  const swim = swimming(S, who);
  if (swim.has) {
    out.water = true; out.inWater = swim.inIt;
    const speed = speedOf(S, who, 'swim'), l = out.left;
    out.swim = { left: !l.turn ? 0 : l.fighting ? budgetOf(S, who).move + ((speed > 0 ? speed : speedOf(S, who)) - speedOf(S, who)) * (1 + (budgetOf(S, who).dashes | 0)) : EXPLORE_BUDGET, step: speed > 0 ? FT : 2 * FT };
  }
  for (const r of list) {
    const own = waterOf(who.pos, r.z), wet = own ?? (r.ground ? null : r.cells.find((c) => c.wet));
    if (!wet) { if (wetFloor && r.z === z0) r.surface = true; continue; }
    const depth = own ? own.z - r.z : wet.depth, bed = own ? own.bed : wet.bed;
    if (!r.ground) { r.water = true; if (depth === 0) r.surface = true; if (r.z === bed) r.bed = true; }
  }
  // #2180: a height where the place straight above or below holds somebody says who (`taken`, an id). Only what the viewer's state holds is asked, so nothing hidden from them is told: the engine's own search,
  // run on that state, then offers the place, and the words stay the plain ones. A creature that shares the space with the mover (its rider or mount) takes nothing from it.
  const others = Object.values(S.entities).filter((o) => o !== who && o.pos && !o.dead && !o.melded && !o.bond?.thing && o.riding?.on !== who.id && who.riding?.on !== o.id);
  for (const r of list) {
    if (r.z === zNow || r.own) continue;
    const at = { q: who.pos.q, r: who.pos.r, z: r.z }, G = gridOf(S.map), o = others.find((x) => overlapAt(x, x.pos, who, at, G));
    if (o) r.taken = o.id;
  }
  for (const r of list) r.cells.sort((a, b) => a.cost - b.cost || (a.key < b.key ? -1 : 1));
  out.heights = list; out.can = list.some((r) => r.cells.length);
  // A height with nothing at it between two that have something is a gap (drawn as a faint outline, so the column does not look broken).
  const have = new Set(list.map((r) => r.z)), top = list.at(-1).z, k0 = Math.floor((Math.min(z0, list[0].z) - zNow) / FT) + 1;
  for (let z = zNow + k0 * FT; z < top; z += FT) if (!have.has(z)) out.gaps.push({ z, ft: z - z0 });
  const ceiling = Math.max(...S.map.levels.map((l) => l.z), zNow) + FLY_CEILING;
  out.capped = top + FT > ceiling;
  return out;
}

// ---------- the pick ----------
// The height chosen for the next move is kept only while nothing has changed under it: { id, z, stamp }. The stamp is where the
// creature is and whose turn it is, so a move, a fall, a landing or a turn change makes it stale; so does losing the flight.
export const pickStamp = (S, e) => `${cellKey(e.pos)}|${e.pos.z ?? 0}|${S.encounter ? `${S.encounter.id ?? 0}:${S.encounter.round}:${S.encounter.turn}` : 'free'}`;
export const makePick = (S, e, z) => ({ id: e.id, z, stamp: pickStamp(S, e) });
// The pick if it still stands for `e` among the heights `H`, else null.
export function livePick(pick, S, e, H) {
  if (!pick || !e || pick.id !== e.id || !H?.heights.length) return null;
  if (pick.stamp !== pickStamp(S, e)) return null;
  return H.heights.some((r) => r.z === pick.z) ? pick : null;
}
// The block a move would go to: the live pick's, else the one the creature is at (so keeping its height costs no choosing).
export function rowOf(H, pick) {
  if (!H?.heights.length) return null;
  return (pick && H.heights.find((r) => r.z === pick.z)) || H.heights.find((r) => r.here) || H.heights[0];
}
// One block higher or lower than `row` that has a place to go, or null at the end of the column. `dir` +1 or -1.
export function stepRow(H, row, dir) {
  const list = H?.heights.filter((r) => r.cells.length || r === row) ?? [], i = list.indexOf(row);
  return i < 0 ? null : list[i + dir] ?? null;
}
// The place at `row` in the column of `hex` (a tap lands on the floor under the place meant), or null.
export const cellAt = (row, hex) => (row && hex ? row.cells.find((c) => c.h.q === hex.q && c.h.r === hex.r && (!(row.ground || row.surface) || hex.z === undefined || (c.h.z ?? 0) === (hex.z ?? 0))) ?? row.cells.find((c) => c.h.q === hex.q && c.h.r === hex.r) ?? null : null);
// Whether a place of the engine's search belongs to a block: the bottom block takes every floor and the air level with its own, any other only its own height.
export const inRow = (map, row, h) => {
  if (!row || (h.z ?? 0) === row.z) return true;
  if (!row.ground && !row.surface) return false;
  const at = { q: h.q, r: h.r, z: h.z ?? 0 }, w = waterAt(map, at);
  return w ? w.z === at.z : !!ground(map, at);
};

// ---------- the column and the plane, as highlights (C2) ----------
// What the renderer draws for the column: the blocks of `H` on the creature's own cell, with the picked one (`row`), the one it is at,
// and `hover` (a block the pointer is over, or null). `color` is the creature's own colour ('#rrggbb'), for the block it is at.
export function columnHl(e, H, row, { hover = null, color = null } = {}) {
  return { at: { q: e.pos.q, r: e.pos.r }, z0: H.z0, color,
    blocks: H.heights.map((r) => ({ z: r.z, ft: r.ft, ground: r.ground, here: r.here, stand: r.stand && !r.ground, picked: r === row, hover: r.z === hover, empty: !r.cells.length, ...(r.water ? { water: true } : {}), ...(r.surface ? { surface: true } : {}) })),
    gaps: H.gaps.map((g) => ({ z: g.z, ft: g.ft })) };
}
// What lies under a place in the air: the floor's height, or null where there is none; `bad` names what matters if the flight ends there.
export function below(map, h) {
  const sf = under(map, { q: h.q, r: h.r, z: (h.z ?? 0) });
  if (!sf) return { z: null, drop: null, bad: 'nothing below' };
  return { z: sf.z, drop: (h.z ?? 0) - sf.z, bad: sf.tile.t === 'water' ? 'water below' : '' };
}
// The third of the reach a cost falls in: 0 the nearest, 1 the middle, 2 the farthest (C3 shades by it). `most` is the feet the way has.
export const band = (cost, most) => (!(most > 0) ? 0 : cost <= most / 3 + 1e-9 ? 0 : cost <= (2 * most) / 3 + 1e-9 ? 1 : 2);
// The feet a place's cost is counted against: flying for the air, the larger of the ways for a floor, swimming (or flying in) for water.
export const mostOf = (H, c) => (c.wet ? Math.max(H.swim?.left ?? 0, H.left.fly) : c.floor ? Math.max(H.left.walk, H.left.climb, H.left.fly) : H.left.fly);
// What the renderer draws for the plane: the places of `row`, each with its third of the reach; `faint` for a preview; `point` the key
// of the place pointed at (a line runs down from it to the floor under it).
export function planeHl(map, H, row, { faint = false, point = null } = {}) {
  if (!row) return null;
  const cells = row.cells.map((c) => ({ key: c.key, h: c.h, floor: c.floor, cost: c.cost, band: band(c.cost, mostOf(H, c)), ...(c.wet ? { wet: true } : {}) }));
  const p = point ? row.cells.find((c) => c.key === point) : null;
  // In the water the line runs down to the bed.
  return { z: row.z, ground: row.ground, faint, cells, point: p?.wet ? { h: p.h, z: p.bed, drop: (p.h.z ?? 0) - p.bed, bad: '', wet: true } : p && !p.floor ? { h: p.h, ...below(map, p.h) } : p ? { h: p.h, z: p.h.z ?? 0, drop: 0, bad: '' } : null };
}

// ---------- words ----------
// A height in words: the ground, the surface, so far under it (from a shore: so far down), or so far up. `short` is for the stepper.
export function rowName(H, row, short = false) {
  if (row.ground) return 'Ground';
  if (row.surface) return 'Surface';
  if (short) return row.bed ? 'Bed' : `${row.ft} ft`;
  if (!row.water) return `${row.ft} ft up`;
  return `${-row.ft} ft ${H.heights.some((r) => r.surface && r.z === H.z0) ? 'under the surface' : 'down'}${row.bed ? ', on the bed' : ''}`;
}
// What is left, in the menu's words. In a fight the ways are named, because the engine spends them together; out of one a tap goes as far as it goes.
export function leftWords(H) {
  const l = H.left, fly = l.flying || !H.swim;
  if (!l.fighting) return `Up to ${feet(Math.max(fly ? l.fly : 0, H.swim?.left ?? 0))} ft a move.`;
  return [fly ? `${feet(l.fly)} ft of flying left` : null, H.swim ? `${feet(H.swim.left)} ${fly ? '' : 'ft '}of swimming${fly ? '' : ' left'}` : null, `${feet(l.walk)} of walking.`].filter(Boolean).join(', ');
}
// The feet left after `cost` straight to `row`, named.
const afterWords = (H, row, cost) => (row.water && H.swim ? `${feet(H.swim.left - cost)} ft of swimming left` : `${feet(H.left.fly - cost)} ft of flying left`);
// #2180: "Pip is above you", for a height whose place straight up or down somebody holds; `name(id)` names a creature.
export const takenWords = (H, row, name = () => 'Someone') => `${name(row.taken)} is ${row.z > H.z0 + H.here ? 'above' : 'below'} you`;
// The one line under the column: where it is, what is picked and what that costs.
export function stateLine(H, row, name) {
  if (!row) return '';
  const top = H.capped && row === H.heights.at(-1) ? ` ${row.ft} ft is as high as the table's search goes here.` : '';
  if (row.here) {
    const at = row.ground ? 'On the ground' : row.surface && H.inWater ? 'Swimming at the surface' : row.surface ? 'Over the surface' : row.water ? `Swimming ${rowName(H, row)}` : `Flying at ${row.ft} ft`;
    return `${at}. ${leftWords(H)}${row.ground || row.surface ? ' Pick a height.' : ''}${top}`;
  }
  if (row.taken) return `${rowName(H, row)}. ${takenWords(H, row, name)}.${top}`;
  const way = row.z > H.z0 + H.here ? 'up' : 'down';
  const cost = row.up === null ? `No way straight ${way}.` : `Straight ${way} costs ${row.up} ft.`;
  const after = row.up !== null && H.left.fighting ? ` ${afterWords(H, row, row.up)}.` : '';
  return `${rowName(H, row)}. ${cost}${after}${top}`;
}
// A place's number: what it costs and what is left after it ("35 ft, 25 left"); out of a fight only the cost. In the water, what a step costs.
export function cellWords(H, c) {
  if (!c) return '';
  const rate = c.wet && H.swim && (c.depth > 0 || H.inWater) ? `, swimming ${H.swim.step} ft a step` : '';
  return `${H.left.fighting ? `${c.cost} ft, ${feet(mostOf(H, c) - c.cost)} left` : `${c.cost} ft`}${rate}`;
}

// ---------- touch, the camera and words (C4) ----------
// A thumb needs 44 px. A block drawn smaller than that is picked over an area 1.5 times as tall as it is drawn: the rule is three-build.js's, where the renderer picks by it too.
export { THUMB, GROW, growFor };
// The block under a point of the screen. `blocks`: [{ z, x, top, bottom }] in pixels (top above bottom on the screen, so top < bottom).
// Each block's pick area is its own height, grown about its middle when it is small; where grown areas overlap the nearer middle wins.
// `x` is tested only when given: a point farther from the column than `half` pixels (half a thumb at least) is not on it.
export function blockAtPoint(blocks, y, x = null) {
  let best = null;
  for (const b of blocks) {
    const tall = Math.abs(b.bottom - b.top), mid = (b.top + b.bottom) / 2, reach = (tall * growFor(tall)) / 2;
    if (Math.abs(y - mid) > reach) continue;
    if (x !== null && Math.abs(x - b.x) > Math.max(THUMB / 2, tall * 0.75)) continue;
    const d = Math.abs(y - mid);
    if (!best || d < best.d) best = { z: b.z, d };
  }
  return best ? best.z : null;
}
// While a finger drags along the column the pick follows it one block at a time: the block whose middle is nearest, wherever the finger is.
export function blockNearest(blocks, y) {
  let best = null;
  for (const b of blocks) { const d = Math.abs(y - (b.top + b.bottom) / 2); if (!best || d < best.d) best = { z: b.z, d }; }
  return best ? best.z : null;
}
// The camera's tilt when the column opens: looking nearly straight down a block is a sliver, so a view steeper than 1.05 rad eases to
// 0.9. Returns the tilt to go to, or null to leave the view alone.
export const STEEP = 1.05, COLUMN_PITCH = 0.9;
export const pitchFor = (pitch) => (pitch > STEEP ? COLUMN_PITCH : null);
// How far down to slide the picture, in pixels, so the top of the column is on the screen: `top` is where the top block is now, `margin`
// the first pixel row that is free (under the aim bar), `foot` where the creature's own cell is, and `floor` the last row it may be
// pushed to (above the menu's strip). Never more than brings the foot to the floor, and never up.
export function frameNudge({ top, margin, foot, floor }) {
  const missing = Math.max(0, margin - top), room = Math.max(0, floor - foot);
  return Math.min(missing, room);
}

// A flight that ends on its own (question 4): only when the Fly Speed is lent by something that lasts (a spell, Dragon Wings) and that
// ends before the creature's next turn. A creature with a Fly Speed of its own never falls by the clock, and is never warned.
// Returns { name, rounds } or null. Read from the lasting effects the state carries (durations.js: `until`, and a part's own `ends`).
export function flightEnds(S, e) {
  const who = moverOf(S, e);
  if (!who || (who.speeds?.fly ?? 0) > 0) return null;
  const enc = S.encounter;
  let worst = null;
  for (const fx of S.effects ?? []) {
    for (const p of fx.parts ?? []) {
      const m = p.modifier;
      if (p.ended || p.target !== who.id || !m || (m.on !== 'speed.fly' && !(Array.isArray(m.on) && m.on.includes('speed.fly')))) continue;
      let rounds = Infinity;
      if (p.ends && p.ends.on !== 'save') rounds = 0;                                             // until the end (or start) of a turn: gone before it acts again
      else if (fx.until && enc && fx.until.enc === enc.id) rounds = fx.until.round - enc.round;
      else if (fx.until?.clock !== undefined) rounds = Math.round((fx.until.clock - S.clock) / 0.1);
      if (!worst || rounds > worst.rounds) worst = { name: fx.name, rounds };                       // whatever holds it up longest decides
    }
  }
  return worst && worst.rounds <= 1 ? { name: worst.name, rounds: Math.max(0, worst.rounds) } : null;
}
// The warning for a place `drop` feet above the floor, or ''. The fall's damage is the engine's to roll (1d6 for each 10 ft, by the SRD).
export function fallWarning(S, e, drop) {
  if (!(drop > 0)) return '';
  const end = flightEnds(S, e);
  if (!end) return '';
  return `${end.name} ends ${end.rounds ? 'in 1 round' : 'this round'}: you would fall ${drop} ft${drop >= 10 ? ' (1d6 for each 10 ft)' : ''}.`;
}

// What is said aloud when the pick changes: "Picked 30 ft, 20 ft of flying left".
export function pickedWords(H, row, name) {
  if (!row) return '';
  const what = row.ground ? 'the ground' : row.surface ? 'the surface' : row.water ? rowName(H, row) : `${row.ft} ft`;
  if (row.taken && !row.here) return `Picked ${what}. ${takenWords(H, row, name)}`;
  const cost = row.here ? 0 : row.up, after = H.left.fighting && cost !== null ? `, ${afterWords(H, row, cost)}` : '';
  return `Picked ${what}${after}`;
}
// The way from one cell to another in the words of a compass (north is up the map), from board coordinates (x east, z south).
const WINDS = ['East', 'South-east', 'South', 'South-west', 'West', 'North-west', 'North', 'North-east'];
export function windOf(dx, dz) { return !dx && !dz ? '' : WINDS[((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8]; }
// The places of a block as a list for those who do not use the picture: nearest first, each in words
// ("North-east, 25 ft, at 20 ft up, costs 30 ft"). `G` is the map's grid. [{ key, text }]; where somebody holds the place straight up or down, a first entry that cannot be chosen says who (`disabled`, #2180).
export function placeList(G, e, H, row, name) {
  if (!row) return [];
  const o = G.toWorld(e.pos);
  const held = row.taken ? [{ key: '', disabled: true, text: `Straight ${row.z > H.z0 + H.here ? 'up' : 'down'}: ${takenWords(H, row, name)}` }] : [];
  return [...held, ...row.cells.map((c) => {
    const w = G.toWorld(c.h), far = G.dist(e.pos, c.h) * FT, wind = windOf(w.x - o.x, w.z - o.z), up = (c.h.z ?? 0) - H.z0;
    const where = far ? `${wind}, ${far} ft` : (c.h.z ?? 0) > (e.pos.z ?? 0) ? 'Straight up' : 'Straight down';
    const at = c.wet ? (c.depth ? `${c.depth} ft under the surface` : 'at the surface') : up > 0 ? `at ${up} ft up` : 'on the ground';
    return { key: c.key, far, cost: c.cost, text: `${where}, ${at}${c.floor && up > 0 ? ' (a floor)' : ''}, costs ${cellWords(H, c)}` };
  }).sort((a, b) => a.far - b.far || a.cost - b.cost || (a.key < b.key ? -1 : 1))];
}
