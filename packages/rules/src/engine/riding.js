// Riding: a controlled mount's turn and order, and a rider who stays on or comes off.
import { CONTENT } from '../content/index.js';
import { useUp } from '../durations.js';
import { SIZES } from '../content/sizes.js';
import { incapacitated, speedOf } from '../modifiers.js';
import { current, fail, inFight, mountOf, steering, turnBudget, up } from './shared.js';
import { tieOf } from './world.js';
import { resistFailure, savingThrow } from './rolls.js';

// A controlled mount's Dash, Disengage or Dodge (stage C6a; SRD "Controlling a Mount": its only three action options):
// on its rider's turn, from its own action (`budget.mount`), never the rider's and never as a Bonus Action. Its Dash adds
// its Speed to its own movement; its Disengage lasts the rest of the turn; its Dodge until the start of its next turn,
// which is its rider's (mountTurnStarts). Used by movement.js (dash, disengage) and attacks.js (dodge).
export function mountAct(s, m, a, what, ev) {
  const r = steering(s, m);
  !a.bonus || fail(`A controlled mount's ${what} takes its action.`);
  inFight(s, m.id) || fail(`${m.name} is outside the battle.`);
  const bud = turnBudget(s, m) || fail(`${m.name} acts on ${r.name}'s turn.`);
  up(m) || fail(`${m.name} is down.`);
  const by = incapacitated(m);
  !by || fail(`${m.name} is ${by} and can't act.`);
  bud.action >= 1 || fail(`${m.name} has already used its action this turn.`);
  bud.action--;
  if (what === 'Dash') { bud.move += speedOf(s, m); bud.dashes = (bud.dashes | 0) + 1; } else if (what === 'Dodge') m.cond.dodging = {}; else m.cond.disengaged = {};
  ev.push({ type: 'std', id: m.id, action: what });
}
// The controlled mount this creature rides in the fight going on, or null.
export const ridden = (s, r) => { const m = r?.riding?.controlled ? mountOf(s, r) : null; return m && steering(s, m) === r && inFight(s, m.id) ? m : null; };
// Is this a controlled mount whose rider, steering it, has its turn still to come this round? Its own place is then
// passed by: its turn's worth is on its rider's turn. One whose rider's turn has gone by without giving it its worth
// (the rider was down or Incapacitated then) takes its own turn (fix round 2, M1).
export const riderToCome = (s, m) => {
  const r = steering(s, m), enc = s.encounter;
  return !!r && inFight(s, r.id) && enc.order.findIndex((o) => o.id === r.id) > enc.turn;
};
// The rider's place has come round and it can't steer its controlled mount now (down, Incapacitated): a mount that has
// not had its turn's worth this round and whose own place has gone by (passed by, waiting for its rider) is seated
// straight behind its rider, so that it takes its own turn this round (fix round 2, M1). Nobody else's place moves.
export function mountOwed(s, r) {
  const enc = s.encounter, m = r.riding?.controlled ? mountOf(s, r) : null;
  if (!m || m.dead || steering(s, m) === r || enc.rode?.[m.id] === enc.round || enc.moved?.[m.id]) return;
  const mi = enc.order.findIndex((o) => o.id === m.id), ri = enc.order.findIndex((o) => o.id === r.id);
  if (mi < 0 || ri < 0 || mi > ri) return;
  const [o] = enc.order.splice(mi, 1);
  enc.order.splice(enc.order.findIndex((x) => x.id === r.id) + 1, 0, o);
  enc.turn = enc.order.findIndex((x) => x.id === r.id);
}
// The owner's question (re-review of #350, M2; open): a controlled mount mounted after it has had its turn this round,
// its own or on another rider's. true: it carries its new rider but gets no more this round, one turn's worth a round
// (fix round 1, M1). false: it moves and acts again, as the SRD's "A controlled mount can move and act even on the turn
// that you mount it" reads with no exception. Either answer is this one constant (riding.test.js tests both).
export const MOUNT_ONCE_A_ROUND = true;
// What a controlled mount has on its rider's turn (`budget.mount`): its Speed, and one action, for Dash, Disengage
// or Dodge ("it has only three action options during that turn"). None if it is Incapacitated.
export const mountBudget = (s, m) => ({ move: speedOf(s, m), action: incapacitated(m) ? 0 : 1, dashes: 0 });
// One turn's worth a round for a mount, however many riders it has in the round (fix round 1, M1): a mount that has had
// its turn this round, its own (its place in the order is behind the turn going on, so it has come: settleOrder keeps
// that true) or on a rider's (`enc.rode`), gets nothing more this round. Mounted after that it carries its rider but
// moves and acts again only on its rider's next turn.
export function mountHadTurn(s, m) {
  const enc = s.encounter;
  if (!enc) return false;
  if (enc.rode?.[m.id] === enc.round) return true;
  const i = enc.order.findIndex((o) => o.id === m.id);
  return i >= 0 && i < enc.turn;
}
// The turn's worth a controlled mount has on its rider's turn: its budget, marking the round as its turn's (`enc.rode`),
// or none if it has had its turn this round.
export function mountTurnBudget(s, m, once = MOUNT_ONCE_A_ROUND) {
  const enc = s.encounter;
  if (once && mountHadTurn(s, m)) return { move: 0, action: 0, dashes: 0 };
  (enc.rode ??= {})[m.id] = enc.round;
  return mountBudget(s, m);
}
// A controlled mount's rider got down (or the pair came apart) in the fight: "The Initiative of a controlled mount
// changes to match yours when you mount it", so its place is now straight behind its rider (and the rider's `after`
// companions), on the rider's count, unless its bond ties it to its master (Decision 3, A1: the bond keeps its place).
// A mount that has had its turn's worth this round (`enc.rode`) takes no other. One that has not (its rider's turn went
// by while it could not steer, and the DM took it down) still takes its turn this round: if the place behind its rider
// has gone by, it is seated straight behind the creature whose turn it is (fix round 2, M1).
export function dismountOrder(s, m, r) {
  const enc = s.encounter;
  if (!enc) return;
  const cur = enc.turn >= 0 ? current(s) : null;
  const ri = enc.order.findIndex((o) => o.id === r.id), o = enc.order.find((x) => x.id === m.id);
  if (!o || ri < 0 || enc.moved?.[m.id] || enc.moved?.[r.id]) return;
  if (cur === m.id) return;                                         // its own turn is going on: it keeps its place (C6b)
  const had = enc.rode?.[m.id] === enc.round, mi = enc.order.indexOf(o);
  if (tieOf(o) && (had || mi > enc.turn)) return;                   // the bond keeps its place (A1)
  if (!had && mi > enc.turn && ri < enc.turn) return;               // its own place is still to come: it takes its turn there
  enc.order.splice(mi, 1);
  let i = enc.order.findIndex((x) => x.id === r.id);
  if (!had && i < enc.order.findIndex((x) => x.id === cur)) i = enc.order.findIndex((x) => x.id === cur);
  const lead = enc.order[i].id;
  while (i + 1 < enc.order.length && enc.order[i + 1].after === lead) i++;
  if (lead === r.id) o.init = enc.order.find((x) => x.id === r.id).init;
  enc.order.splice(i + 1, 0, o);
  if (cur) enc.turn = enc.order.findIndex((x) => x.id === cur);
}
// "If an effect is about to move your mount against its will while you're on it, you must succeed on a DC 10 Dexterity
// saving throw or fall off, landing with the Prone condition in an unoccupied space within 5 feet of the mount. While
// mounted, you must make the same save if you're knocked Prone or the mount is."
export const RIDE_DC = 10;
// Could this creature be a controlled mount (a trained animal, a steed; Decision 8)? Only such a mount's place in the order moves.
export const mountable = (e) => (CONTENT.monsters[e.tpl]?.mount === 'trained' && !e.form) || e.bond?.mount === 'controlled';
// The ride ends: the two fields go, a controlled mount takes its place in the order back (dismountOrder), the rider's
// turn loses the mount's budget. Then `dismounted` (at where the rider is now, which the caller has set).
export function unride(s, r, m) {
  const controlled = r.riding?.controlled === true;
  delete r.riding;
  if (m && m.rider === r.id) delete m.rider;
  if (m && controlled && s.encounter && inFight(s, m.id) && !m.dead) dismountOrder(s, m, r);
  if (s.encounter?.budget?.mount && current(s) === r.id) delete s.encounter.budget.mount;
}
export const offEvent = (r, id, why, more = {}) => ({ type: 'dismounted', id: r.id, mount: id, at: { q: r.pos.q, r: r.pos.r, z: r.pos.z ?? 0 }, why, ...more });
// The rider's DC 10 Dexterity save against falling off. True if it stays on.
export function staysOn(s, r, ev) {
  const { used, ...sv } = savingThrow(s, r, 'dex', RIDE_DC, null, null, null, null, ev, null, false);
  const saved = { type: 'save', id: r.id, abil: 'dex', dc: RIDE_DC, ...sv, against: 'Falling Off' };
  ev.push(saved);
  useUp(s, ev, used ?? []);
  resistFailure(s, r, sv, { matters: true }, ev, saved);                // Legendary Resistance (rolls.js): it would fall off
  return sv.success;
}
export const rank = (x) => Object.keys(SIZES).indexOf(SIZES[x.size] ? x.size : 'medium');
