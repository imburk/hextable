// The group move (#1761, playtest finding dm4): one control on the map that walks the whole party to a tapped hex, so the DM does not select five heroes
// and tap five times. It sends the engine's own actions and nothing else: `partyFollow { leader }` once, when the others are not yet falling in behind
// the leader (the marching order and the formation they keep are the engine's), then `move { actor: leader, to }`, and the party walks after the
// leader as it always does outside a fight (movement.js). Nothing here decides what the rules allow: the plan is run on a copy of the state through
// the engine first, and a refusal comes back as its own words with nothing sent, so a rejected move leaves the party as it was (a follow that went
// before a move that could not be made would be a change). Pure helpers, so the test lays this file beside the rules as formation.test.js does.
// #2090: where someone should stay where they are (`stayPut`), the walk is put together from `follow` actions, one hero at a time, instead.
import { aloft, apply, moveOptions, ownerOf, up } from './shared/engine.js';
import { gridOf } from './shared/grid.js';
import { FT, under } from './shared/space.js';
import { objectDef, plainName } from './shared/walls.js';

const byMarch = (a, b) => (a.march ?? Infinity) - (b.march ?? Infinity);
const parties = (S) => Object.values(S.entities).filter((x) => x.side === 'party' && !x.dead && x.pos).sort(byMarch);

// Who leads the walk: the selected creature if it is the party's and the viewer controls it, else the first of the party in marching order that the
// viewer controls and that can walk. `mine(e)` says whether the viewer controls `e` (the DM controls all). null when there is nobody.
export function leaderFor(S, selId, mine) {
  if (!S) return null;
  const ok = (x) => x && x.side === 'party' && !x.dead && x.pos && up(x) && mine(x);
  const sel = S.entities[selId];
  return ok(sel) ? sel : parties(S).find(ok) ?? null;
}

// Why the control cannot be used now, or '' when it can. A rejected move is the engine's to explain; this is only what is plain from the table.
export function groupWhy(S, leader) {
  if (!S) return 'There is no game yet.';
  if (S.encounter) return 'Nobody falls into line in the middle of a fight.';
  if (!leader) return 'Select one of your characters to lead the party.';
  const others = parties(S).filter((x) => x.id !== leader.id && up(x));
  if (!others.length) return `Nobody else in the party can walk with ${leader.name}.`;
  return '';
}

// Whether `partyFollow` has to go first: someone who would fall in behind the leader does not yet, or the leader itself follows another.
// (The engine leaves out a rider, who goes with its mount, and the mount of a rider the leader carries; so does this.)
// A player's lead takes only the heroes that player controls and asks the rest (#1811): a hero already asked, who has not agreed, is no reason to
// send `partyFollow` again at every walk. `asked` is what this page was told (`noteAsked`): Map { leader id -> Set of ids }. The DM's lead takes everyone.
export function needsFollow(S, leader, who = { role: 'dm' }, asked = null) {
  if (leader.follow) return true;
  const dm = who?.role === 'dm', again = asked?.get(leader.id);
  return parties(S).some((x) => x.id !== leader.id && up(x) && !x.riding && x.rider !== leader.id && x.follow !== leader.id
    && (dm || (!!ownerOf(S, x) && ownerOf(S, x) === who?.userId) || !again?.has(x.id)));
}
// Remember who a `followAsked` event named, so that the next walk does not ask them again.
export function noteAsked(asked, ev) {
  if (!ev || ev.type !== 'followAsked' || typeof ev.leader !== 'string' || !Array.isArray(ev.ids)) return;
  const set = asked.get(ev.leader) ?? new Set();
  for (const id of ev.ids) if (typeof id === 'string') set.add(id);
  asked.set(ev.leader, set);
}

// #2090 (dress rehearsal KT53, item 3): a walk marched heroes already in the yard back out through the gate pits to line up behind a new leader, and set Follow again on one 30 ft below. Who a walk leaves where they are:
//  'there': THE RULE: a hero is already there when it stands apart from the leader (more than WITH_LEADER cells), on the destination's level, and within NEAR cells of the destination by the way it would walk
//           (about the room the party takes); anyone else comes along, however far ahead of the leader it stands (#2210). One put near by a straight line, through a wall or round a corner, is not near (#2204).
//           One beside the leader is in its column and walks with it.
//  'level': does not follow this leader yet and is on another level than it.
//  'way': does not follow this leader yet and has no way to where it stands (the engine's own `moveOptions`); a leader off the ground is not asked.
// One who already follows this leader, on a stair or round a corner, keeps following: how far it keeps up is the engine's. [{ id, why }], in marching order.
export const WITH_LEADER = 2, NEAR = 2;
const walkers = (S, leader) => parties(S).filter((x) => x.id !== leader.id && up(x) && !x.riding && x.rider !== leader.id);       // those `partyFollow` would take
export function stayPut(S, leader, to) {
  if (!S?.map?.levels || !leader?.pos || !to) return [];
  const G = gridOf(S.map), level = (p) => under(S.map, p)?.level.id, mid = level(leader.pos), end = level(to);
  // One search for each creature, and only when asked (a search of a large map takes a while). One that follows the leader is asked only whether it is near the destination, so its search goes no further than `ceiling`.
  const searched = new Map();
  const reach = (x, ceiling) => {
    if (!searched.has(x.id)) { let r = []; try { r = [...moveOptions(S, x, x.follow === leader.id && ceiling !== undefined ? { ceiling } : {}).values()]; } catch { r = null; } searched.set(x.id, r); }
    return searched.get(x.id);
  };
  // The feet of `x`'s way to a place (of the column's places, the one nearest the height asked); 0 where it stands there, Infinity where it has no way.
  const feet = (ways, x, p) => {
    if (x.pos.q === p.q && x.pos.r === p.r && (x.pos.z ?? 0) === (p.z ?? 0)) return 0;
    let best = null;
    for (const v of ways ?? []) if (v.h.q === p.q && v.h.r === p.r && (!best || Math.abs((v.h.z ?? 0) - (p.z ?? 0)) < Math.abs((best.h.z ?? 0) - (p.z ?? 0)))) best = v;
    return best ? best.cost : Infinity;
  };
  const reachNear = (NEAR + 1) * FT - 0.1;                                                  // NEAR steps: on squares two diagonals (14.1 ft) are within it, three feet-steps are not
  const near = (x) => G.dist(x.pos, to) <= NEAR && feet(reach(x, reachNear), x, to) <= reachNear;     // the straight line first: no search for those it puts farther
  const wayTo = (x) => {
    if (aloft(S, leader)) return true;
    const ways = reach(x);
    return !ways || ways.some((v) => v.h.q === leader.pos.q && v.h.r === leader.pos.r && (v.h.z ?? 0) === (leader.pos.z ?? 0));
  };
  const out = [];
  for (const x of walkers(S, leader)) {
    const apart = G.dist(x.pos, leader.pos), on = level(x.pos);
    let why = '';
    if (apart > WITH_LEADER && on === end && near(x)) why = 'there';
    else if (x.follow !== leader.id) {
      if (on !== mid && !(apart <= WITH_LEADER && Math.abs((x.pos.z ?? 0) - (leader.pos.z ?? 0)) <= 5)) why = 'level';
      else if (!wayTo(x)) why = 'way';
    }
    if (why) out.push({ id: x.id, why });
  }
  return out;
}
const STAY_WHY = { there: () => 'already there', level: () => 'on another level', way: (leader) => `no way to ${leader}` };
// "Zaarth and Jed stay put: already there. Wren stays put: on another level." `name(id)` names a creature.
export function stayWords(stays, name, leader) {
  return Object.keys(STAY_WHY).flatMap((why) => {
    const who = (stays ?? []).filter((x) => x.why === why).map((x) => name(x.id));
    if (!who.length) return [];
    const list = who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0];
    return [`${list} ${who.length > 1 ? 'stay' : 'stays'} put: ${STAY_WHY[why](leader)}.`];
  }).join(' ');
}

// #2210: a trap everyone knows of strands the party, and these say what helps: the DM sets it safe ("disarmed", a pit "wedged shut"), or each hero walks alone.
// #2247: the second only where it is so (`alongToo`): in a corridor one hex wide a hero alone cannot pass either.
export const TRAP_PANEL = 'DM tools > Map, sight and light > Doors, gates and traps';
// The traps the party knows of that can still be set safe: a thing with a `safe` state that is in neither that nor a hidden one (a player's view holds no hidden one).
export const knownTraps = (S) => (S?.map?.objects ?? []).filter((o) => { const d = objectDef(o); return !!d?.states.safe && !!d.triggers?.length && o.state !== 'safe' && !d.states[o.state]?.hidden; });
export const trapsNamed = (S, name) => knownTraps(S).filter((o) => [plainName(o, o.name), objectDef(o).name].includes(name));
export function trapWords(S, ...names) {
  const each = (names.length ? [...new Set(names)] : [undefined]).map((name) => {
    const state = objectDef(trapsNamed(S, name)[0] ?? {})?.states.safe.name ?? 'safe', n = names.filter((x) => x === name).length;
    return `${name ? `the ${name}` : 'the trap'} ${state}${n > 1 ? ` (${n} of them)` : ''}`;
  });
  const list = each.length > 1 ? `${each.slice(0, -1).join(', ')} and ${each.at(-1)}` : each[0];
  return `To get past: the DM can set ${list} (${TRAP_PANEL}).`;
}
const orAlone = (words, can) => (can ? words.replace(/\.$/, ', or each hero walks alone.') : words);
// Whether `x` alone has a way, by the engine's own search on the state the screen holds, to a place `goal` accepts and can stop there. A known trap's own hex is listed as a stop and is no way past it.
function goesAlone(S, x, goal) {
  const onTrap = (h) => knownTraps(S).some((o) => o.at?.q === h.q && o.at?.r === h.r);
  try { return [...moveOptions(S, x).values()].some((v) => v.canStop && goal(v.h) && !onTrap(v.h)); } catch { return false; }
}
// Once for the followers of an update that stopped because the way is perilous or dangerous; '' for none, or where what bars the way is a spell's area.
export function helpWords(S, events) {
  const stopped = (events ?? []).filter((ev) => ev?.type === 'follow' && !ev.leader && (ev.why === 'the way is perilous' || ev.why === 'the way is dangerous') && ev.hazard !== 'a lasting effect');
  if (!stopped.length) return '';
  // "Alone" only where every one of them has a way of their own up to whoever they followed.
  const G = S.map && gridOf(S.map);
  const can = stopped.every((ev) => {
    const x = S.entities?.[ev.id], lead = S.entities?.[ev.was];
    return !!x?.pos && !!lead?.pos && goesAlone(S, x, (h) => G.dist(h, lead.pos) <= 1 && Math.abs((h.z ?? 0) - (lead.pos.z ?? 0)) <= 5);
  });
  return orAlone(trapWords(S, stopped.find((ev) => ev.hazard)?.hazard), can);
}
// A walk refused that would go with the known traps set safe is refused for them: the engine's words and then what helps. Asked on copies; nothing is sent.
function barredBy(S, actions, who, leader, to) {
  const traps = knownTraps(S);
  if (!traps.length) return '';
  const goes = (safe) => {
    const copy = structuredClone({ ...S, timeline: [] }), ids = new Set(safe.map((t) => t.id));
    for (const o of copy.map.objects) if (ids.has(o.id)) o.state = 'safe';
    return actions.every((a) => apply(copy, a, { role: who.role, userId: who.userId }).ok);
  };
  try {
    if (!goes(traps)) return '';
    // #2214: the traps that do bar the way. One that is enough by itself (any of three pits side by side); else as few of them as still let the walk go.
    const one = traps.find((t) => goes([t]));
    let bar = one ? [one] : traps;
    if (!one) for (const t of traps) { const less = bar.filter((x) => x !== t); if (goes(less)) bar = less; }
    const alone = goesAlone(S, leader, (h) => h.q === to.q && h.r === to.r && (h.z ?? 0) === (to.z ?? 0));
    return orAlone(trapWords(S, ...bar.map((t) => plainName(t, t.name))), alone);
  } catch { return ''; }
}

// The actions for walking the party to `to` behind `leader`, each checked in turn on a copy of the state (a copy that cannot be run, as a
// player's view may be, is no answer: the actions go and the table decides). { actions, why, stays }: `why` is the engine's refusal, with no
// actions; `stays` is who is left where they are (`stayPut`). A player cannot stop another player's hero that already follows: that one walks,
// and is not named.
export function plan(S, leader, to, who, asked = null) {
  const dm = who?.role === 'dm', own = (x) => dm || (!!ownerOf(S, x) && ownerOf(S, x) === who?.userId);
  const at = { q: to.q, r: to.r, z: to.z ?? leader.pos.z ?? 0 };
  const stays = stayPut(S, leader, at).filter((x) => own(S.entities[x.id]) || S.entities[x.id].follow !== leader.id);
  let copy;
  try { copy = structuredClone({ ...S, timeline: [] }); } catch { copy = null; }
  const actions = [];
  let why = '';
  const add = (a) => {
    if (why) return;
    actions.push(a);
    if (!copy) return;
    let r;
    try { r = apply(copy, a, { role: who.role, userId: who.userId }); } catch { copy = null; return; }
    if (!r.ok) why = r.error;
  };
  const stayWhy = new Map(stays.map((x) => [x.id, x.why]));
  const stop = (id) => add({ type: 'follow', actor: id, leader: null, why: stayWhy.get(id) ?? 'lead' });       // #2180: the log's line says why it stops following (engine movement.js `STOP_WHY`)
  if (!stays.length) {
    if (needsFollow(S, leader, who, asked)) add({ type: 'partyFollow', leader: leader.id });
  } else {
    const left = new Set(stays.map((x) => x.id)), come = walkers(S, leader).filter((x) => !left.has(x.id) && x.follow !== leader.id);
    if (!dm && come.some((x) => !own(x) && !asked?.get(leader.id)?.has(x.id))) {
      add({ type: 'partyFollow', leader: leader.id });       // another player's hero is asked, as ever; it takes all of this player's own, so those who stay are let go after it
      for (const x of stays) if (own(S.entities[x.id]) && (copy?.entities[x.id] ?? S.entities[x.id]).follow) stop(x.id);
    } else {
      if (leader.follow) stop(leader.id);
      for (const x of stays) if (own(S.entities[x.id]) && S.entities[x.id].follow) stop(x.id);
      for (const x of come) if (own(x)) add({ type: 'follow', actor: x.id, leader: leader.id });
    }
  }
  add({ type: 'move', actor: leader.id, to: at });
  if (!why) return { actions, why, stays };
  const help = barredBy(S, actions, who, leader, at);
  // #2214: where setting traps safe lets the walk go, it is a trap in the way, not the wall the engine's search makes of it.
  return { actions: [], why: help ? `${why.replace(/(A wall and a door are|A wall is) in the way/, 'A trap is in the way')} ${help}` : why, stays: [] };
}

// What the hint bar says while the control waits for a hex.
export const hintWords = (leader, grid = 'hex') => `Tap a ${grid === 'square' ? 'square' : 'hex'} to walk the party there, ${leader.name} in front`;

// #2180: the followers of an update that dropped off and are to be told to the one who leads them: the `follow` events with a reason, but the ones the Party walk or the new leader's line has said already (`ASKED`)
// and, where `farSaid` (that player already has `stoppedWords`' one line), too far away when that is the only reason. `mine(leaderId)` says the viewer leads it. -> the events.
const ASKED = new Set(['already there', 'on another level', 'no way through', 'takes the lead']);
export function toldStops(events, mine = () => false, farSaid = false) {
  const out = (events ?? []).filter((ev) => ev?.type === 'follow' && !ev.leader && ev.why && !ASKED.has(ev.why) && ev.was !== undefined && mine(ev.was));
  return farSaid && out.every((ev) => ev.why === 'too far to keep up') ? [] : out;
}

// #1908 (replay KT28, 17 Dec): a leader who falls, or walks on, leaves the party behind, and each follower's `follow` event ("stops following X: too far to keep up") reached the log only. One line for the player who leads, once for all of them:
// where at least one follow event of these says a follower stopped for being too far (`why: 'too far to keep up'`, world.js `keepUpWhy`) and `mine(leaderId)` says the viewer leads it, the words; else ''. Other reasons (a follower who fell,
// could not move, a perilous way) are told in the log as before: the words here are only true of a leader who is too far away.
export const STOPPED_WORDS = 'Your party has stopped following: you are too far away.';
export function stoppedWords(events, mine = () => false) {
  return (events ?? []).some((ev) => ev?.type === 'follow' && !ev.leader && ev.why === 'too far to keep up' && ev.was !== undefined && mine(ev.was)) ? STOPPED_WORDS : '';
}

// #1919 (replay KT32, 18 Dec): the Party button lies over the map's upper right, where far cells of a ramp are drawn. A finger that comes down on the map a few pixels from the button is
// handed to the button by the phone's touch adjustment (the press starts on the button, its click is moved onto it), and a tap meant to walk armed the party's walk instead. `down` is where
// the press began (pointerdown's own point, not the click's, which is the adjusted one) and `rect` the button's box: where the press began outside it, the point, else null (a press on
// the button, a key, a call from code: no `down`, or one inside).
export function strayPress(down, rect) {
  if (!down || !rect) return null;
  const inside = down.x >= rect.left && down.x <= rect.right && down.y >= rect.top && down.y <= rect.bottom;
  return inside ? null : { x: down.x, y: down.y };
}
