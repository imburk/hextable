// Attacking a wall from the screen (issue #981, DEBT W84 (1); the engine's `hitWall`, docs/specs/rules-expansion.md C2 "Build notes (hitWall)"). Pure: plain data in, plain data out; it decides no rule.
// While an attack is armed, a tap on a space beside a wall (within a finger's reach of it) sends `hitWall { actor, at: { x, y }, level, attack }`. Which walls are offered is the walls the screen holds
// (what a player was sent, or all of them on the DM's) within the attack's reach; `ok(offer)` is the screen's own answer from the engine on a copy of the state (the DM's and a solo screen), and
// a player's screen has none: the table refuses after Send, in its own words. This module also reads the `attack` event the engine makes of it (`target: null, wall: true`).
import { wallsWithin, wallAt } from './wallpick.js';
import { key as cellKey } from './shared/grid.js';
import { footprint, under } from './shared/space.js';

const MOST = 12;
// What an attack record reaches, in feet: a melee attack its reach, a ranged one its long range.
export const reachOf = (atk) => (!atk ? 0 : atk.type === 'melee' ? atk.reach ?? 5 : atk.range?.[1] ?? 0);
// An attack that may be aimed at a wall from the aim: a plain attack, with no option chosen (a Shove, a Grapple, a Cunning Strike or Brutal Strike goes with a creature: the engine refuses them),
// or a monster's own action that is one weapon attack (#986; an area, a save or a Multiattack is not).
export const wallable = (mode) => !!mode && ((mode.kind === 'attack' && !mode.extra) || (mode.kind === 'action' && !mode.area));
// The attack record `hitWall` makes of `id` for `e`, as the engine reads it (attacks.js `wallStrike`): one of its own actions whose first step is a weapon attack roll with damage (a Scimitar), else
// one of its attack records. Only what reach needs is kept: { id, name, type, reach | range }; null if the engine would refuse it.
export function strikeOf(e, id) {
  const def = e?.actions?.find((x) => x.id === id && !x.multiattack);
  if (!def) return e?.attacks?.find((x) => x.id === id) ?? null;
  const st = def.effects?.[0], hits = Array.isArray(st?.onHit) ? st.onHit : [], c = def.target?.creature;
  if (!(st && 'attack' in st && st.kind === 'weapon' && Number.isFinite(st.bonus) && c)) return null;
  if (!hits.some((x) => 'damage' in x && !x.when?.length)) return null;
  return { id: def.id, name: def.name, type: st.attack, ...(st.attack === 'melee' ? { reach: c.reach ?? 5 } : { range: c.range ?? [80, 320] }) };
}
// The Explore tab's rows (#986, #990): "Attack a wall" for each attack record of `e` with a wall in reach, then for each of its own actions that is one weapon attack (`strikeOf`: a monster's Scimitar), at most two
// in all. `dry` (the DM's and a solo screen) is the engine's answer on a copy; without it (an online player's) a wall within reach is enough and the table refuses after Send. Nothing is spent outside a fight,
// so the rows are for one (the Attack group has the aim there).
export function wallRows(S, e, { dry = null, mode = null } = {}) {
  if (!S?.map || !e?.pos || S.encounter || e.bond?.noAttack || e.dead || e.hp <= 0) return [];
  const rows = [], mine = (e.actions ?? []).filter((x) => !x.multiattack && strikeOf(e, x.id)), ids = new Set(mine.map((x) => x.id));
  const add = (id, atk, kind) => {
    const walls = wallsToHit(S, e, atk, dry ? wallOk(e.id, id, dry) : null);
    if (!walls.length) return;
    const w = walls[0], armed = mode?.kind === kind && mode.id === id;
    rows.push({ id: `hitwall:${id}`, kind: 'arm', label: 'Attack a wall', sub: `${atk.name} \u00b7 ${w.feet ? `${w.feet} ft` : 'beside you'}${w.dir ? ` ${w.dir}` : ''}`, why: '', armed, mode: kind === 'action' ? { kind, id, area: false, aim: null } : { kind, id } });
  };
  // an attack record whose id is also a weapon action of the creature is that action to the engine (it reads the action first), and a monster aims it as one: its row is the action's, below
  for (const atk of e.attacks ?? []) { if (rows.length === 2) break; if (!ids.has(atk.id)) add(atk.id, atk, 'attack'); }
  for (const def of mine) { if (rows.length === 2) break; add(def.id, strikeOf(e, def.id), 'action'); }
  return rows;
}

// The walls to offer: [{ id, level, a, b, feet, near, dir, length, hexes }] nearest first, at most MOST; `ok(o)` is false for a wall the engine would refuse (left out).
export function wallsToHit(S, e, atk, ok = null) {
  if (!S?.map || !e?.pos || !atk) return [];
  const all = wallsWithin(S, e, reachOf(atk));
  return (ok ? all.filter((o) => ok(o)) : all).slice(0, MOST);
}
// Who stands or lies on `hex` (#1812): any creature of the screen's state on the wall's level whose space it is, the dead too, but never the attacker itself (a wall beside you is tapped on your own space).
export function occupant(S, hex, level, G, except = null) {
  if (!S?.map || !hex) return null;
  const k = cellKey({ q: hex.q, r: hex.r });
  return Object.values(S.entities ?? {}).find((x) => x.id !== except && x.pos && under(S.map, x.pos)?.level.id === level && footprint(x, x.pos, G).some((f) => cellKey({ q: f.q, r: f.r }) === k)) ?? null;
}
// What a tap on `hex` means: the offered wall it is on and the point of it nearest the tapped space, or null (#1812). The tap is on a wall when its space is one of the spaces beside the wall's line (`hexes`)
// and within a finger's reach of it: not on a space where a creature stands or a dead one lies (a tap there is the creature's), and not on the open floor of a space further off.
export function wallTapped(S, offers, hex, atk, e, G) {
  if (!hex || !offers.length) return null;
  const k = cellKey({ q: hex.q, r: hex.r }), here = offers.filter((o) => o.hexes?.includes(k) && !occupant(S, hex, o.level, G, e?.id));
  return wallAt(S, here, hex, reachOf(atk), G.center(e.pos));
}
// What a tap that is on no foe in reach and no wall says, with a weapon armed (#1812): what can be tapped. Nothing is spent.
export const strayWords = (name, offers) => `${name}: tap a foe in reach${offers.length ? `, or ${litWall(offers)}` : ''}.`;
// The wall a mouse over `hex` would attack with a click: the same answer a tap gets (`wallTapped`), as the offer, or null. A creature under the pointer is what a click attacks, so it names no wall.
export const wallHovered = (S, offers, hex, atk, e, G, over = null) => {
  if (over && over !== e?.id) return null;
  const got = wallTapped(S, offers, hex, atk, e, G);
  return got ? offers.find((o) => o.id === got.id) ?? null : null;
};
// The hint while a mouse is over a wall the click would attack: "Click to attack this wall: 10 ft north".
export const hoverWords = (o) => `Click to attack this wall: ${o.feet ? `${o.feet} ft${o.dir ? ` ${o.dir}` : ''}` : `beside you${o.dir ? `, ${o.dir}` : ''}`}`;
// The action a tap sends.
export const hitWallAction = (actor, attack, got, offers) => {
  const o = offers.find((x) => x.id === got.id);
  return { type: 'hitWall', actor, at: { x: got.point[0], y: got.point[1] }, level: o?.level, attack };
};
// The hint while the aim is armed.
export const litWall = (offers) => (offers.length === 1 ? 'the lit wall' : 'a lit wall');
export function hitWords(name, offers, targets) {
  if (!offers.length) return targets ? '' : `${name}: nobody in reach`;
  const w = litWall(offers);
  return targets ? `, or tap ${w}` : `${name}: tap ${w} to attack it`;
}
// The engine's answer to the attack on a copy, as the offer filter: `dry(action)` is '' for an answer of yes (app.js `dry`).
export const wallOk = (actor, attack, dry) => (o) => !dry({ type: 'hitWall', actor, at: { x: o.near[0], y: o.near[1] }, level: o.level, attack });

// ---------- the event the engine makes of it ----------
// `{ type: 'attack', actor, target: null, wall: true, name, rolls, nat, total, ac?, hit?, crit, mode, why, dice, bonus }`. A panel (a Wall of Stone's) has an AC and `hit`; any other wall has neither and the
// DM judges it (a `manual` event comes with it). A player is sent no `ac` (the wall is no creature they were shown) and, for a creature they cannot see, no rolls.
export const isWallAttack = (ev) => ev?.type === 'attack' && ev.wall === true;
export const judged = (ev) => isWallAttack(ev) && ev.hit === undefined;
export const wallTarget = (ev) => (judged(ev) ? 'a wall' : 'the wall');
export const wallResult = (ev) => (judged(ev) ? (ev.crit ? 'A natural critical. The DM judges it.' : 'The DM judges it.') : ev.crit ? 'Critical hit!' : ev.hit ? 'Hit.' : 'Miss.');
// The floating text, as [id, text, class] or null. A blow at a wall has no creature to float over: a miss floats over the attacker, a critical too; a hit is told in the engine's own `note` and a judged wall floats nothing.
export const wallFloat = (ev) => (ev.hit === false ? [ev.actor, 'Miss', 'miss'] : ev.hit && ev.crit ? [ev.actor, 'Critical!', 'crit'] : null);
// The dice's second line.
export const wallSub = (ev) => `${ev.total}${ev.ac !== undefined ? ` vs AC ${ev.ac}` : ''} · ${judged(ev) ? 'the DM judges it' : ev.crit ? 'Critical hit!' : ev.hit ? 'Hit' : 'Miss'}`;
