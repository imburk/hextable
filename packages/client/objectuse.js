// Using a map object from a distance (issue #1918). Pure: plain data in, plain data out; it decides no rule. The engine's `use` and its reach (`nearObject`) are the only judges: this module asks them,
// on a copy of the table with the hero somewhere else, and says what to offer. It reads only `S.map.objects` and the entities of the viewer's own state, so it tells nothing a player was not sent.
//   objectUses(S, e, id)         what the hero may do to an object wherever it stands: [{ verb, label, time, why, here }]; `here`: within reach where it stands now
//   reachPlan(S, e, id, o)       'here' (within reach), 'walk' (the cheapest cell the walk reaches from which the engine's reach holds) or 'none' (and why)
//   objectsTapped(S, e, tap)     the objects a tap on the map meant, if the hero could use them (a thing on its own cell, a door near the finger)
//   farUseRows(S, e)             the Use list's rows for what is in sight and out of reach (the one whose press only asked is armed)
//   afterWalk(w, v)              once the walk was sent: 'wait', 'go' (send the use) or 'drop'
//   dropWords(w, v, names)       the words that say why a walk's use was dropped (#1955: a drop is never silent)
import { col as cellCol, key as cellKey, gridOf } from './shared/grid.js';
import { usesFor, nearObject, objectName, objectShown, inFight, up, isPile, pickUpsFor } from './shared/engine.js';
import { objectDef, objectHexes, objectSegment } from './shared/walls.js';
import { chooseWalk } from './walkup.js';
import { bodyBox } from './nexttarget.js';
import { objectsWhere } from './objectaim.js';
import { STEP_MAX } from './shared/space.js';

export const SIGHT_FT = 60;       // how far the Use list looks for objects out of reach
export const DOOR_PX = 40;        // a finger this near a door's drawn place (page pixels) is a tap on the door

// An object a hero may be offered: a placed thing with something to do to it. A heap of items (it has its own Pick up), a ladder or a way down (a tap on one is a step onto it) and a thing whose state hides it are not.
export const usable = (S, o) => { const d = o && objectDef(o); return !!d && d.kind !== 'pile' && !d.connects && !!d.use?.length && objectShown(S.map, o); };
const objectOf = (S, id) => S.map.objects?.find((x) => x.id === id) ?? null;

// Where the hero would stand on the object's own cell (its floor): the engine's reach holds there for any object, so the answers that do not depend on where the hero is (whose turn, an action left, a key) are read there.
// #2402: a player is sent a door on the edge of what he has seen before he is sent the floor behind it, and the door may be written on that far side. The hero then stands on the other cell the door flanks,
// which was sent: on a cell nobody sent the engine offers nothing, and a tap on the door beside the hero did nothing. Only the viewer's own state is read.
export function standOf(S, o) {
  const l = S.map.levels.find((x) => x.id === o.level);
  if (!l) return null;
  const c = l.tiles[cellCol(o.at)] ? o.at : objectHexes(o, gridOf(S.map)).find((h) => l.tiles[cellCol(h)]) ?? o.at;
  return { q: c.q, r: c.r, z: l.z + (l.tiles[cellCol(c)]?.h ?? 0) };
}
// A copy of the table with the hero somewhere else (the entity is copied, the rest shared), and the copy's hero.
const hereCopy = (S, e, pos) => { const he = { ...e, pos }, W = { ...S, entities: { ...S.entities, [e.id]: he } }; return { W, he }; };

// What the engine's `use` asks of a hero's kit that `usesFor` does not say: the tool a use's check needs (`hasTool`, `toolName` in engine/features.js, read the same way: the gear's slug is the tool's id). A missing tool does not
// depend on where the hero stands, so the card says it before any walk (#1922). Client side only: the engine still refuses it on arrival.
const slug = (x) => String(x).toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const toolName = (t) => (t === 'thieves-tools' ? "Thieves' Tools" : t.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' '));
const toolWhy = (o, e, verb) => { const t = objectDef(o).use.find((x) => x.id === verb)?.check?.tool; return t && !(e.gear ?? []).some((g) => slug(g) === t) ? `${e.name} needs ${toolName(t)} for that.` : ''; };

// What the hero may do to one object, wherever it stands now: the engine's own list (`usesFor`) with the hero on the object's cell, and for each use whether it is in reach from where the hero is.
export function objectUses(S, e, id) {
  const o = objectOf(S, id), at = o && e?.pos && up(e) ? standOf(S, o) : null;
  if (!at || !usable(S, o)) return [];
  const { W, he } = hereCopy(S, e, at), now = new Set(usesFor(S, e).filter((u) => u.object === id).map((u) => u.verb));
  return usesFor(W, he).filter((u) => u.object === id).map((u) => ({ verb: u.verb, label: u.label, time: u.time, why: u.why || toolWhy(o, e, u.verb), here: now.has(u.verb), name: u.name }));
}

// ---------- the DM is told that a player worked an object (#2449) ----------
// A player opens, pulls or sets an object and the DM may have to judge it (a puzzle's order), so the DM's screen says so in one short line: the log's own (`line`, app.js `describe`), which holds only what was sent.
// Only where a player did it: `played` is whether a player other than this viewer runs the actor, and `own` whether this screen sent the use (the DM working it for that player's hero). A pile is the `gear`
// events' news and a thing pushed or broken is a blow's, not a hand's. Returns the words, or null.
const NOT_A_HAND = new Set(['drop', 'pickup', 'moved', 'damaged', 'disintegrated']);
export function workedWords(ev, line, { dm = false, solo = false, played = false, own = false } = {}) {
  if (!dm || solo || !played || own || ev?.type !== 'object' || !ev.actor || !ev.verb || NOT_A_HAND.has(ev.verb)) return null;
  const text = Array.isArray(line) && typeof line[0] === 'string' ? line[0] : '';
  return text || null;
}
// Which uses are this screen's own: the events do not say who sent them. `sent(action)` notes a use, `took(ev)` says whether the event heard now is that one's, and uses the note up.
export function ownUses(now = Date.now) {
  const at = new Map();
  const k = (actor, object) => `${actor}|${object}`;
  return {
    sent(a) { if (a?.type === 'use' && a.object !== undefined) at.set(k(a.actor, a.object), now()); },
    took(ev) { const key = k(ev?.actor, ev?.object), t = at.get(key); at.delete(key); return t !== undefined && now() - t < 15000; },
  };
}

// ---------- a pile on the ground (#2410) ----------
export const TIME_WORDS = { free: 'Free: the first thing you handle this turn.', action: 'Uses your action.' };
// The piles in reach as rows, the one list the sheet's "On the ground here" (actionpanel.js) and the card at a pile both show: a button for each thing and, outside a fight, Take all; for the DM (`dm`) the piles
// dropped unseen too, marked `unseen`, and a package made of what lies there. The piles, their things and the reasons are the engine's (`pickUpsFor`): a player's state holds only what he was sent.
export function groundRows(S, e, { dm = false } = {}) {
  if (!e) return [];
  const fighting = !!S.encounter && inFight(S, e.id);
  return pickUpsFor(S, e, { dm }).map((p) => ({
    id: `pile:${p.object}`, object: p.object, label: p.name, unseen: p.unseen === true, why: p.why, time: p.time,
    things: p.items.map((x) => ({ id: `pick:${p.object}:${x.id}`, label: x.name, why: p.why, send: { type: 'pickUp', actor: e.id, object: p.object, item: x.id } })),
    all: !fighting && p.items.length > 1 ? { id: `pick:${p.object}`, label: 'Take all', why: p.why, send: { type: 'pickUp', actor: e.id, object: p.object } } : null,
    // The DM alone: what lies there becomes a loot package the players take from (docs/specs/shops.md, P8 part 2).
    ...(dm ? { make: { id: `make:${p.object}`, label: 'Make a package of this', why: '', send: { type: 'openShop', kind: 'loot', pile: p.object } } } : {}),
  }));
}
// One pile's row wherever the hero stands: in reach (`here`), or read with the hero on the pile's cell, as `objectUses` reads a lever's. Null if the viewer was sent nothing on it (a pile remembered out of view
// comes without its things), the hero is down, or it is no pile.
export function pileRow(S, e, id, { dm = false } = {}) {
  const o = objectOf(S, id), at = o && isPile(o) && e?.pos && up(e) ? standOf(S, o) : null;
  if (!at) return null;
  const mine = (rows) => rows.find((r) => r.object === id), now = mine(groundRows(S, e, { dm }));
  if (now) return { ...now, here: true };
  const { W, he } = hereCopy(S, e, at), far = mine(groundRows(W, he, { dm }));
  return far ? { ...far, here: false } : null;
}
// The button of a pile's row by its id (`pick:<object>`, `pick:<object>:<thing>`), or null.
export const pileAct = (row, id) => (row && [...row.things, row.all].find((a) => a?.id === id)) || null;

// How the hero comes within reach of an object: `options` is the engine's `moveOptions` for the hero (a Map or a list of [key, { cost, canStop, h }]; in a fight only what this turn's movement reaches). `provokes(h)` names who
// may strike as the hero goes (a cell that draws fewer is preferred); `drop(h)` is the words of a question the tap on that cell would ask first (a way down, a pit): a cell that asks none is preferred over a cheaper one that
// does, and one that asks is taken only when no other reaches (#1918 review). { kind: 'here' } | { kind: 'walk', hex, key, cost, provokers, asks } | { kind: 'none', fight, words }.
export function reachPlan(S, e, id, options, { provokes = () => [], drop = () => null } = {}) {
  const o = objectOf(S, id);
  if (!o || !e?.pos) return { kind: 'none', fight: false, words: 'There is nothing to reach.' };
  if (nearObject(S, e, o)) return { kind: 'here' };
  const { W, he } = hereCopy(S, e, e.pos);
  const near = (h) => { he.pos = h; return nearObject(W, he, o); };
  let got = chooseWalk({ options, near, probe: (h) => (drop(h) ? 'asks' : ''), provokes });
  let asks = false;
  if (!got.ok) { got = chooseWalk({ options, near, probe: () => '', provokes }); asks = got.ok; }
  if (got.ok) return { kind: 'walk', hex: got.hex, key: got.key, cost: got.cost, provokers: got.provokers, asks };
  const fight = !!S.encounter && inFight(S, e.id), name = isPile(o) ? 'pile' : objectName(o);
  return { kind: 'none', fight, words: fight ? `The ${name.toLowerCase()} is too far to reach this turn.` : `There is no way to the ${name.toLowerCase()}.` };
}

// The question before a walk, as the ordinary tap-to-move asks it (app.js): `say` is the words of what the walk would risk or who plays the hero ('' for none), `key` names this walk, `mem` is the last question asked
// ({ key, at } or null). { ask: words, mem } the first time (the press only asks), { go: true } for the same press again within `ttl` ms, or when nothing was to be asked.
export function askStep({ say, key, mem = null, now, ttl = 6000 }) {
  if (!say) return { go: true };
  if (mem && mem.key === key && now - mem.at < ttl) return { go: true };
  return { ask: /again/i.test(say) ? say : `${say} Press again to walk.`, mem: { key, at: now } };
}

// The words of a walk that asked first, whoever shows them (the object card's button, the Use list's row, the toast): "Tap again: Player Two plays Zaarth." `askSay` is the question without the closing words askStep
// and the page add ("Press again to walk.", "Tap again to move them."), which the row's own state says instead (#1939).
export const askSay = (ask) => String(ask ?? '').replace(/\s*(Press again to walk\.|Tap again to move them\.)$/, '').trim();
export const armedWords = (say) => (say ? `Tap again: ${say}` : 'Tap again');
// The one press that only asked, as the object card keeps it: { actor, object, verb, say, until } or null. The Use list's row for that use shows it armed until `until` (#1939); the card sets and clears it (`armUse`).
let useArm = null;
export const armUse = (a) => { useArm = a ?? null; };

// The distance in feet from the hero to the object: the nearest of its cells (objectaim.js measures it the same way for a spell).
export const feetTo = (S, e, id) => objectsWhere(S, e, 1e6, (o) => o.id === id)[0]?.feet ?? null;

// ---------- aiming in a fight (#1939) ----------
// `targetsFor` lists who is in reach, whoever stands outside the fight; the engine then refuses a creature that is not in the order ("X is outside the battle", `targetable`: `inFight`, or a creature of no turn
// of its own bound to one in it). The names an aim hint gives and the Next target cycle leave out whom it would refuse. Out of a fight every id stays.
// A body in the arena is aimed at though it is not in the order (#2391): only a spell of the dead lists one.
export const aimableIn = (S, ids) => (S?.encounter ? ids.filter((id) => { const t = S.entities[id]; return inFight(S, id) || (!!t?.dead && !!t.pos && !!S.encounter.arena?.[cellCol(t.pos)]) || (t?.bond?.turn === 'none' && !t.bond.thing && inFight(S, t.bond.to)); }) : ids);

// ---------- the tap ----------
// #2332: a step of a stair: the floor the tap met has a tile beside it, on its own level, that is higher or lower by no more than a step.
export function onStair(S, hex) {
  const G = gridOf(S.map);
  return (S.map.levels ?? []).some((l) => {
    const t = l.tiles?.[cellCol(hex)]; if (!t || (hex.z !== undefined && Math.abs(l.z + (t.h ?? 0) - hex.z) > 0.01)) return false;
    return G.DIRS.some(([dq, dr]) => { const n = l.tiles[cellCol({ q: hex.q + dq, r: hex.r + dr })], d = n ? Math.abs((n.h ?? 0) - (t.h ?? 0)) : 0; return d > 0 && d <= STEP_MAX; });
  });
}
// #2332: is the finger on the door as it is drawn: a standing leaf on the object's line, from its level's floor to DOOR_FT up (three-build.js DOOR_TALL), with a little room for the finger. `screen(h, up)`:
// the page point of a place, `up` drawing units above its floor (the renderer's `screenOf`); a place between cells is asked as a fraction of q and r.
export const DOOR_FT = 7, DOOR_SLACK_PX = 8;
const FOOT_UNITS = Math.sqrt(3) / 5;       // drawing units a foot (three-build.js UNIT)
export function onDoorBody(S, o, at, screen) {
  const G = gridOf(S.map), seg = objectSegment(o, G), z = S.map.levels.find((l) => l.id === o.level)?.z ?? 0;
  if (!seg || !at) return false;
  // a map point (feet) as a place: the cell centres are linear in q and r, so two of them give the way back
  const c0 = G.center({ q: 0, r: 0 }), a = G.center({ q: 1, r: 0 }), b = G.center({ q: 0, r: 1 }), ax = a[0] - c0[0], ay = a[1] - c0[1], bx = b[0] - c0[0], by = b[1] - c0[1], det = ax * by - ay * bx;
  const place = ([x, y]) => ({ q: ((x - c0[0]) * by - (y - c0[1]) * bx) / det, r: ((y - c0[1]) * ax - (x - c0[0]) * ay) / det, z });
  const [p, q] = seg.map(place), up = DOOR_FT * FOOT_UNITS, quad = [screen(p, 0), screen(q, 0), screen(q, up), screen(p, up)];
  if (quad.some((c) => !c)) return false;
  const [x, y] = at;
  let inside = false, near = Infinity;
  quad.forEach((u, i) => {
    const v = quad[(i + 1) % 4], dx = v.x - u.x, dy = v.y - u.y, t = Math.max(0, Math.min(1, ((x - u.x) * dx + (y - u.y) * dy) / (dx * dx + dy * dy || 1)));
    near = Math.min(near, Math.hypot(u.x + dx * t - x, u.y + dy * t - y));
    if ((u.y > y) !== (v.y > y) && x < u.x + (dx * (y - u.y)) / (v.y - u.y)) inside = !inside;
  });
  return inside || near <= DOOR_SLACK_PX;
}

// The usable objects a tap may mean, nearest first, each `{ id, name, how }`: 'cell' (a thing whose own cell was tapped) or 'door' (a thing on an edge, the finger near where it is drawn; `at` is the
// finger's page point and `screen(h)` the page point of a hex). A door's flanking hexes are ordinary floor to walk to: only a finger on the door itself is a tap on the door.
// A pile (#2410) is meant by a tap on its own cell too, if `piles` (a real tap) and the card has a row for it (`pileRow`; `dm`: the DM's screen).
// A hero standing on a thing's cell, or over a door's edge, is under the finger of a tap on either: the caller offers the object beside the hero (#1918, 3).
// #2332: on a step of a stair the hero can walk to (`canStop(hex)`), a door is meant only by a finger on the door as drawn (`onDoorBody`): beside it the tap is the step's.
export function objectsTapped(S, e, { hex, at = null, screen = () => null, canStop = () => false, dm = false, piles = true }) {       // `hex.z`, where the renderer gives it, is the floor the tap met: an object on another level of the same column is not meant
  if (!hex || !e?.pos) return [];
  const G = gridOf(S.map), out = [];
  for (const o of S.map.objects ?? []) {
    const pile = isPile(o);
    if (pile ? !(piles && pileRow(S, e, o.id, { dm })) : !usable(S, o)) continue;
    if (hex.z !== undefined && Math.abs(hex.z - (standOf(S, o)?.z ?? hex.z)) > STEP_MAX) continue;
    if (!pile && !objectUses(S, e, o.id).length) continue;
    const seg = objectSegment(o, G), cells = objectHexes(o, G).map(cellKey);
    if (!seg) { if (o.at.q === hex.q && o.at.r === hex.r) out.push({ id: o.id, name: objectName(o), how: 'cell', d: 0 }); continue; }
    if (!at || !cells.includes(cellKey({ q: hex.q, r: hex.r }))) continue;
    const pts = objectHexes(o, G).map((h) => screen({ q: h.q, r: h.r, z: standOf(S, o)?.z })).filter(Boolean);
    if (!pts.length) continue;
    const mid = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length }, d = Math.hypot(mid.x - at[0], mid.y - at[1]);
    if (d <= DOOR_PX && !(onStair(S, hex) && !onDoorBody(S, o, at, screen) && canStop(hex))) out.push({ id: o.id, name: objectName(o), how: 'door', d });
  }
  out.sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
  return out;
}

// #2453: a figure can hide a thing (a lever behind the hero): the things to do something to, each in a cell of its own, whose drawn place (a post's half height, `up`) lies inside the figure's box on screen,
// when the tap `at` [x, y] landed on that figure. `body` is the renderer's `bodyOf`; `z` is the floor the creature stands on. [{ id, name }]
export function objectsBehind(S, e, { body, at, z, screen = () => null }) {
  if (!body || !at || !e?.pos) return [];
  const box = bodyBox(body), inside = (x, y) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom, G = gridOf(S.map);
  if (!inside(at[0], at[1])) return [];       // a tap on the name over it is a tap on the creature
  return (S.map.objects ?? []).filter((o) => {
    if (!usable(S, o) || objectSegment(o, G) || !objectUses(S, e, o.id).length) return false;
    const floor = standOf(S, o)?.z;
    if (z !== undefined && floor !== undefined && Math.abs(z - floor) > STEP_MAX) return false;
    const p = screen({ q: o.at.q, r: o.at.r, z: floor }, 0.4);
    return !!p && inside(p.x, p.y);
  }).map((o) => ({ id: o.id, name: objectName(o) }));
}

// ---------- a double door (#2391) ----------
// Two leaves: doors of one kind and state, side by side in one line.
export function sameLeaf(S, a, b) {
  const A = S.map.objects.find((o) => o.id === a), B = S.map.objects.find((o) => o.id === b);
  if (!A || !B || A === B || A.def !== B.def || A.level !== B.level || A.state !== B.state) return false;
  const G = gridOf(S.map), p = objectSegment(A, G), q = objectSegment(B, G);
  if (!p || !q) return false;
  const same = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1]) < 0.1, dir = ([u, v]) => [v[0] - u[0], v[1] - u[1]], [a1, a2] = dir(p), [b1, b2] = dir(q);
  return p.some((u) => q.some((v) => same(u, v))) && Math.abs(a1 * b2 - a2 * b1) < 0.1;
}
// Of the uses (`usesFor`'s), one for both leaves where both would do the same: the first is kept.
export const oneLeaf = (S, uses) => uses.filter((u, i) => !uses.slice(0, i).some((v) => v.verb === u.verb && v.label === u.label && v.name === u.name && v.time === u.time && v.why === u.why && sameLeaf(S, v.object, u.object)));

// ---------- the Use list ----------
// A row for each use of each object in sight (a clear line, within SIGHT_FT) that is out of reach: greyed, with how far, and a tap walks and uses (kind 'walkuse'). A use the engine would refuse whoever the hero walked to
// (not its turn, no key) carries that reason as `why`, as the rows in reach do. Objects in reach are the ordinary rows.
export function farUseRows(S, e, { arm = useArm, now = Date.now() } = {}) {
  if (!e?.pos || !up(e)) return [];
  const uses = usesFor(S, e), near = new Set(uses.map((u) => u.object));
  const seen = objectsWhere(S, e, SIGHT_FT, (o) => usable(S, o) && !near.has(o.id));
  const fight = !!S.encounter && inFight(S, e.id), rows = [];
  for (const s of seen) for (const u of objectUses(S, e, s.id)) {
    // #2391: the other leaf of a double door already has its row, in reach or nearer.
    if (uses.some((v) => v.verb === u.verb && sameLeaf(S, v.object, s.id)) || rows.some((r) => r.walk.verb === u.verb && r.why === u.why && sameLeaf(S, r.walk.object, s.id))) continue;
    const on = !u.why && !!arm && arm.actor === e.id && arm.object === s.id && arm.verb === u.verb && now < arm.until;       // #1939: the press that only asked (another player's hero) shows it waits for the second, as the object card's row does
    rows.push({ id: `usefar:${s.id}:${u.verb}`, kind: 'walkuse', far: true, label: on ? armedWords(arm.say) : u.label, ...(on ? { armed: true } : {}), sub: `${s.name}, ${Math.round(s.feet)} ft: walk and ${u.label.toLowerCase()}${fight ? (u.time === 'free' ? ' · free once a turn' : ' · Action') : ''}`,
      why: u.why, walk: { object: s.id, verb: u.verb }, chip: '', std: false });
  }
  return rows;
}

// ---------- after the walk ----------
// The walk was sent for a use. `w`: { actor, object, verb, from, hex, at, turn }; `v`: { now, hero (the creature, or null), turn, pending (a question waits), can (the use is offered from where it stands), echo (an update came that carried the hero's own move) }.
// 'wait': the update was not the walk's own, or a question is on the way. 'go': the hero stands on the hex asked for, or has stopped elsewhere where the use is in reach. 'drop': the turn changed, the hero is gone,
// the time is up, or it stopped short with the object out of reach.
export function afterWalk(w, v) {
  if (!v.hero?.pos || v.turn !== w.turn || v.now - w.at > (v.ttl ?? 30000)) return 'drop';
  const same = (a, b) => a.q === b.q && a.r === b.r && (a.z ?? 0) === (b.z ?? 0), at = v.hero.pos;
  if (same(at, w.from)) return v.echo && !v.pending ? 'drop' : 'wait';       // the move was taken and the hero did not leave: nothing more is coming
  if (same(at, w.hex)) return v.can ? 'go' : 'drop';
  if (v.pending) return 'wait';
  return v.can ? 'go' : 'drop';
}

// #1955: why `afterWalk` dropped the use, in words, for the toast (`names`: { who, what } the hero's name and the object's, lower case). A dropped use is never silent: the second press walked, and the player is told what became of the use.
export function dropWords(w, v, { who = 'The hero', what = 'object', pile = false } = {}) {
  const lost = pile ? 'nothing was picked up' : `the ${what} was not used`, it = pile ? lost : 'it was not used';       // #2410
  if (!v.hero?.pos) return `${who} is no longer on the map, so ${lost}.`;
  if (v.turn !== w.turn) return `The turn moved on before ${who} reached the ${what}, so ${it}.`;
  if (v.now - w.at > (v.ttl ?? 30000)) return `${who} took too long to reach the ${what}, so ${it}.`;
  const at = v.hero.pos, same = (a, b) => a.q === b.q && a.r === b.r && (a.z ?? 0) === (b.z ?? 0);
  if (same(at, w.from)) return `${who} did not move, so ${lost}.`;
  if (same(at, w.hex)) return `${who} reached the ${what}, but there is nothing to do there now.`;
  return `${who} stopped short of the ${what}.`;
}
