// Grapples and holds: starting one, a condition that lasts only as long as it, and ending it.
import { CONTENT } from '../content/index.js';
import { effectsOf, endEffect, nextHolder, passOn } from '../durations.js';
import { objectDef } from '../walls.js';
import { apart, FT } from '../space.js';
import { conditionName, incapacitated } from '../modifiers.js';
import { up } from './shared.js';
import { holdsOf } from './world.js';
import { condition, grip } from './rolls.js';
import { rank } from './riding.js';

// One hold on `t`, the one `by` has, ends: it leaves the list, `source` names the first hold left, and the Grappled condition
// goes when none is left (`condEnd` with `by` and `why`), or stays (`holdEnd`). A condition tied to the hold (`grapple: by`, a
// stat block's "Restrained until the grapple ends") ends with it. `why`: 'escaped', 'released', 'incapacitated', 'distance', 'gone'.
// The grapples that hold a `whileHeld` condition: `grapples` (every grappler's id); an older entry has a single `grapple`.
export const tiedTo = (v) => (Array.isArray(v?.grapples) ? v.grapples : typeof v?.grapple === 'string' ? [v.grapple] : []);
// The last grapple a `whileHeld` condition was tied to is over: a live lasting effect's part for it on the creature holds it now (`alsoHeld`), so it is pointed at that effect and stays (true); else it goes (false; #1185).
function tieEnds(s, t, c) {
  const next = nextHolder(s, t, c);
  if (next) passOn(t, c, next); else delete t.cond[c];
  return !!next;
}
export function endHold(s, t, by, why, ev) {
  const g = t.cond.grappled;
  if (!Array.isArray(g?.holds) || !g.holds.some((h) => h.by === by)) return false;
  g.holds = g.holds.filter((h) => h.by !== by);
  if (g.holds.length) { g.source = g.holds[0].by; ev.push({ type: 'holdEnd', id: t.id, by, why }); }
  else { delete t.cond.grappled; ev.push({ type: 'condEnd', id: t.id, cond: 'grappled', by, why }); }
  for (const [c, v] of Object.entries(t.cond)) {
    const list = tiedTo(v);
    if (!list.includes(by)) continue;
    const rest = list.filter((x) => x !== by);
    if (rest.length) { v.grapples = rest; delete v.grapple; if (v.effect === undefined && v.source !== undefined && !rest.includes(v.source)) v.source = rest[0]; }       // another grapple still holds it: `source` follows
    else if (!tieEnds(s, t, c)) ev.push({ type: 'condEnd', id: t.id, cond: c, by, why });
  }
  return true;
}
// A creature's hold put on by a condition step with `escape` (docs/specs/grapple-shove.md, Decision 7): `e` is the grappler, `src` the
// action running (its id is the part that holds, its reach or range the hold's range), `step` the Grappled step. A target above
// `largest` is not grappled, and nothing is said. One part holds `holds` creatures (1 if left out): while it holds that many it
// holds no other (`takeAction` refuses the action; this is for a way round it, an Opportunity Attack).
export function hold(s, e, t, src, step, ev) {
  if (step.largest && rank(t) > rank({ size: step.largest })) return;
  const part = src.action ?? src.name, mine = holdsOf(s, e).filter((x) => x.hold.with === part);
  if (!mine.some((x) => x.t.id === t.id) && mine.length >= (step.holds ?? 1)) {
    return ev.push({ type: 'note', id: e.id, text: `${src.name} already holds ${mine.length === 1 ? mine[0].t.name : `${mine.length} creatures`}, so it can't hold ${t.name} too` });
  }
  grip(s, t, { by: e.id, with: part, escape: step.escape, range: src.range ?? src.reach ?? 5, ...(step.escapeDis ? { escapeDis: true } : {}) }, ev);
}
// A condition of the same action that lasts only as long as the grapple (`whileHeld`: the Restrained of a kraken's Tentacle): it goes on
// only if `e` holds `t`, is tied to that hold (`grapple`), and ends with it (`endHold`). One `t` already has is left as it was.
export function heldCondition(s, e, t, step, f, ev) {
  if (!(t.cond.grappled?.holds ?? []).some((h) => h.by === e.id)) return;
  const was = t.cond[step.condition];
  if (was) {                                                                          // from another grapple: this one holds it too; from another source: untagged, left alone
    const list = tiedTo(was);
    if (list.length && !list.includes(e.id)) { was.grapples = [...list, e.id]; delete was.grapple; }
    // Held by a lasting effect (a spell's Restrained): this grapple is a second holder beside it, and `source` and `effect` stay as they were (#1192); `endPart` leaves it when the effect's part ends.
    else if (!list.length && was.effect !== undefined && step.condition !== 'grappled') was.grapples = [e.id];
    return;
  }
  condition(s, t, step.condition, ev, f, step, undefined, true);
  if (!t.cond[step.condition]) return;
  t.cond[step.condition].grapples = [e.id];
  const also = CONTENT.conditions[step.condition]?.also;
  if (also) ev.push({ type: 'manual', actor: e.id, name: f.src.name, partial: true, text: `${t.name} is ${conditionName(step.condition)}. The engine applies what it can; the DM applies the rest: ${also}` });
}
// What the DM is told when a hold ends by distance: what moved the two apart. A grappler's own walk never ends a hold, for it drags
// (movement.js); so it is a teleport, or a push, a fall or the DM's placing, said for what it was.
function holdNote(s, g, t, h, ev) {
  const what = ev.some((x) => x.type === 'moved' && x.id === g.id && x.teleport) ? `${g.name} teleported away from ${t.name}` : `${g.name} and ${t.name} are now more than ${h.range} ft apart`;
  ev.push({ type: 'note', id: t.id, text: `${what}, so the grapple ended` });
}
// A hold a map object laid (a Falling Net's Restrained, `escape` on the object's step: engine/rolls.js `objectHold`, #1552) ends when the object is broken: it is in the state its definition `breaks` into (at 0 Hit Points,
// or the DM broke it) and the creature in it is freed, the effect ending as one whose creature broke free does. Judged on the map the hold was laid on: with another place in play, or the object gone from the map (the DM
// took the placed object away: that is not the Net destroyed), the hold stands and the creature escapes by the check. Told to the table as the condition ending is (`condEnd`, `effectEnd`).
function freeFromBroken(s, ev) {
  for (const fx of [...effectsOf(s)]) {
    if (fx.object === undefined || fx.map !== (s.map?.id ?? null)) continue;
    const o = (s.map?.objects ?? []).find((x) => x.id === fx.object), broken = o ? objectDef(o)?.breaks : undefined;
    if (o && broken !== undefined && o.state === broken) endEffect(s, ev, fx, `${fx.name} was destroyed`);
  }
}
// After every action (engine.js, apply, beside settleBonds): every hold whose grappler is gone from the map, is dead, down or
// Incapacitated (any condition that includes it), or is farther from the held creature than the hold's range, ends (SRD
// "Grappling", Ending a Grapple). A pass after the action cannot miss a way of moving (a push, a teleport, a fall). A condition
// tied to a hold that is no longer there (the DM took the Grappled condition off) ends too. In the order the creatures are kept.
export function settleHolds(s, ev) {
  freeFromBroken(s, ev);
  for (const t of Object.values(s.entities)) {
    for (const h of [...(t.cond?.grappled?.holds ?? [])]) {
      const g = Object.hasOwn(s.entities, h.by) ? s.entities[h.by] : null;
      // A dead creature is held by no one (a removed one takes its holds with it): the hold ends, and the hand is free.
      const why = t.dead ? 'released' : !g ? 'gone' : g.dead || !up(g) || incapacitated(g) ? 'incapacitated' : apart(s, g, t) * FT > h.range ? 'distance' : null;
      if (!why) continue;
      endHold(s, t, h.by, why, ev);
      if (why === 'distance') holdNote(s, g, t, h, ev);
    }
    for (const [c, v] of Object.entries(t.cond ?? {})) {
      const list = tiedTo(v);
      if (!list.length) continue;
      const live = list.filter((id) => (t.cond.grappled?.holds ?? []).some((h) => h.by === id));
      if (live.length === list.length) continue;
      if (live.length) { v.grapples = live; delete v.grapple; if (v.effect === undefined && v.source !== undefined && !live.includes(v.source)) v.source = live[0]; continue; }
      if (!tieEnds(s, t, c)) ev.push({ type: 'condEnd', id: t.id, cond: c, by: list[0], why: 'released' });
    }
  }
}
