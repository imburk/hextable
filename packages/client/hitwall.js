// Attacking a wall from the screen (issue #981, DEBT W84 (1); the engine's `hitWall`, docs/specs/rules-expansion.md C2 "Build notes (hitWall)"). Pure: plain data in, plain data out; it decides no rule.
// While an attack is armed, a tap on a space beside a wall (within a finger's reach of it) sends `hitWall { actor, at: { x, y }, level, attack }`. Which walls are offered is the walls the screen holds
// (what a player was sent, or all of them on the DM's) within the attack's reach; `ok(offer)` is the screen's own answer from the engine on a copy of the state (the DM's and a solo screen), and
// a player's screen has none: the table refuses after Send, in its own words. This module also reads the `attack` event the engine makes of it (`target: null, wall: true`).
import { wallsWithin, wallAt } from './wallpick.js';

const MOST = 12;
// What an attack record reaches, in feet: a melee attack its reach, a ranged one its long range.
export const reachOf = (atk) => (!atk ? 0 : atk.type === 'melee' ? atk.reach ?? 5 : atk.range?.[1] ?? 0);
// An attack that may be aimed at a wall from the aim: a plain attack, with no option chosen (a Shove, a Grapple, a Cunning Strike or Brutal Strike goes with a creature: the engine refuses them).
export const wallable = (mode) => !!mode && mode.kind === 'attack' && !mode.extra;

// The walls to offer: [{ id, level, a, b, feet, near, dir, length, hexes }] nearest first, at most MOST; `ok(o)` is false for a wall the engine would refuse (left out).
export function wallsToHit(S, e, atk, ok = null) {
  if (!S?.map || !e?.pos || !atk) return [];
  const all = wallsWithin(S, e, reachOf(atk));
  return (ok ? all.filter((o) => ok(o)) : all).slice(0, MOST);
}
// What a tap on `hex` means: the offered wall nearest it and the point of it nearest the tapped space, or null.
export const wallTapped = (S, offers, hex, atk, e, G) => wallAt(S, offers, hex, reachOf(atk), G.center(e.pos));
// The action a tap sends.
export const hitWallAction = (actor, attack, got, offers) => {
  const o = offers.find((x) => x.id === got.id);
  return { type: 'hitWall', actor, at: { x: got.point[0], y: got.point[1] }, level: o?.level, attack };
};
// The hint while the aim is armed.
export function hitWords(name, offers, targets) {
  if (!offers.length) return targets ? '' : `${name}: nobody in reach`;
  const w = offers.length === 1 ? 'the lit wall' : 'a lit wall';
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
