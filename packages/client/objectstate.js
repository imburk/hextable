// The DM's way to put a map object into one of its states (issue #1221): open a gate, lift a portcullis, spring or spend a trap. A section of "Map, sight and light": every
// object on the map with the states its definition has, in the definition's own words, one button each; or "Pick on the map" and tap the object. Each button sends one
// `setObject` (engine/dm.js); the engine is the one that refuses, and its words come back through `refused()`. Pure helpers first (tested in test/objectstate.test.js), then the screen.
// Also here: `blockerFor`, what a hero's refused tap on a place behind a closed way can be told (the engine's own refusal there is only "Can't get there.").
import { gridOf, key as cellKey, parse as cellParse } from './shared/grid.js';
import { objectName, moveOptions } from './shared/engine.js';
import { reachPlan } from './objectuse.js';
import { objectDef, objectHexes, objectSegment, objectBlocks, crosses, barriers } from './shared/walls.js';
import { objectAt } from './objectaim.js';
import { regionAt, under, deckCells } from './shared/space.js';

// The objects the DM may set, in the map's order: a heap of items on the ground has no states to choose between.
const settable = (o) => objectDef(o) && objectDef(o).kind !== 'pile';
// #2009: a way (a door, gate or portcullis: a `door` kind of object) that is open, so nothing in its present state blocks a step.
const opened = (o) => objectDef(o)?.kind === 'door' && !objectBlocks(o, 'move');
// The rooms an open way borders that the players have not been shown: the regions its hexes (both sides of an edge) lie in, unrevealed, each once, in the map's order. [] for anything that is not an open way. { id, name }.
export function roomsBehind(S, o, G = gridOf(S.map)) {
  if (!S?.map?.regions?.length || !opened(o)) return [];
  const level = o.level ?? S.map.levels?.[0]?.id, ids = new Set();
  for (const h of objectHexes(o, G)) { const r = regionAt(S.map, level, h); if (r && !r.revealed) ids.add(r.id); }
  return S.map.regions.filter((r) => ids.has(r.id)).map((r) => ({ id: r.id, name: r.name ?? r.id }));
}
// The action for "Reveal <room>" under an open way: the same `revealRegion` the Rooms and foes list sends. Null if there is no such room or it is shown already.
export function revealAction(S, region) {
  const r = S?.map?.regions?.find((x) => x.id === region);
  return r && !r.revealed ? { type: 'revealRegion', region, revealed: true } : null;
}
// The level the DM is looking at: the one the selected creature stands on, else the one most of the party stands on. Null on a map of one level, or when nobody is placed.
export function levelInView(S, selected) {
  if (!S?.map?.levels || S.map.levels.length < 2) return null;
  const on = (e) => (e?.pos ? under(S.map, e.pos)?.level.id ?? null : null);
  const mine = on(S.entities?.[selected]);
  if (mine) return mine;
  const count = new Map();
  for (const e of Object.values(S.entities ?? {})) { if (e.kind !== 'pc' || e.dead) continue; const l = on(e); if (l) count.set(l, (count.get(l) ?? 0) + 1); }
  let best = null;
  for (const [l, n] of count) if (!best || n > best[1]) best = [l, n];
  return best ? best[0] : null;
}
// The rows the list shows: all of them, or with `view` a level id, the rows of that level and the chosen one. `all` is the DM's tap on "Show all".
export const foldRows = (rows, { view = null, all = false, chosen = null } = {}) => (all || !view ? rows : rows.filter((r) => r.levelId === view || r.id === chosen));

// What a player's tap past an open way can say: the open ways (door kind, nothing blocking a step) of the party's view that stand next to ground no tile was sent for (an object's own hexes, or the ones around them). { id, name, hexes },
// the hexes unsent, on the object's level. A player is never sent the rooms behind: this reads only what the table sent. Pure.
export function waysIntoUnseen(S) {
  if (!S?.map?.objects?.length || !S.map.levels) return [];
  const G = gridOf(S.map), out = [];
  for (const o of S.map.objects) {
    if (!opened(o)) continue;
    const tiles = (S.map.levels.find((l) => l.id === (o.level ?? S.map.levels[0]?.id)) ?? S.map.levels[0])?.tiles ?? {};
    const seen = new Set(), hexes = [];
    for (const h of objectHexes(o, G)) for (const n of [h, ...G.neighbors(h)]) { const k = cellKey(n); if (!seen.has(k) && !tiles[k]) { seen.add(k); hexes.push({ q: n.q, r: n.r }); } }
    if (hexes.length) out.push({ id: o.id, name: objectName(o), hexes });
  }
  return out;
}
// #2035 (dress rehearsal KT48, finding 1): a room the party has not been shown that lies on open floor a few hexes from a party creature (no door, gate or wall on the line between: the engine shows a room only once a creature stands beside it,
// so this one waits for the DM). #2048 (KT50, finding 2): and the room behind an open way (a door, a gate, a raised portcullis) that a party creature stands beside, which no straight line from where it stands need pass through
// (a hero at the side of a double door has a wall between it and most of the hall): `roomsBehind`, the same rooms the object's own row offers, now offered on the die too. The DM's alone: it reads the whole map, which a player is never sent.
// { id, name }, in the map's order, each once. A map with no regions has none.
export const NEAR_ROOM = 3;
export const NEAR_WAY = 1;
export function roomsNearParty(S, reach = NEAR_ROOM) {
  if (!S?.map?.regions?.length || !S.map.levels) return [];
  const G = gridOf(S.map), B = barriers(S.map);
  const party = Object.values(S.entities ?? {}).filter((e) => e?.side === 'party' && e.kind === 'pc' && !e.dead && !e.melded && e.pos).map((e) => ({ pos: e.pos, level: under(S.map, e.pos)?.level.id })).filter((p) => p.level);
  const open = (level, a, b) => !B.blocked(level, a, b, 'move') && !B.blocked(level, a, b, 'sight');
  const ids = new Set(S.map.regions.filter((r) => !r.revealed && party.some((p) => p.level === r.level && r.hexes.some((k) => { const h = cellParse(k); return G.dist(p.pos, h) <= reach && open(p.level, p.pos, h); }))).map((r) => r.id));
  for (const o of S.map.objects ?? []) {
    if (!opened(o) || !party.length) continue;
    const level = o.level ?? S.map.levels[0]?.id, hexes = objectHexes(o, G);
    if (party.some((p) => p.level === level && hexes.some((h) => G.dist(p.pos, h) <= NEAR_WAY))) for (const r of roomsBehind(S, o, G)) ids.add(r.id);
  }
  return S.map.regions.filter((r) => ids.has(r.id)).map((r) => ({ id: r.id, name: r.name ?? r.id }));
}
// What a player's tap past the edge of what they were sent can say (#2035): the hexes no tile was sent for that touch a hex that was, within `reach` of the creature. Only what the table sent is read, so the answer is the same whether
// a room, a wall of rock or nothing lies there: a player learns no more from it than from the map in front of them. [] on a map the table sent no room of (the starting valley has none: "Nothing there" is true on it). { q, r } list.
export function unsentBeside(S, e, reach = 6) {
  if (!S?.map?.levels || !S.map.regions?.length || !e?.pos) return [];
  const G = gridOf(S.map), lv = under(S.map, e.pos)?.level ?? S.map.levels[0], tiles = lv?.tiles ?? {}, seen = new Set(), out = [];
  for (const h of G.range(e.pos, reach)) {
    if (!tiles[cellKey(h)]) continue;
    for (const n of G.neighbors(h)) { const k = cellKey(n); if (!tiles[k] && !seen.has(k) && G.dist(e.pos, n) <= reach) { seen.add(k); out.push({ q: n.q, r: n.r }); } }
  }
  return out;
}
// One row for each: { id, name, level, levelId, state, stateName, states: [{ id, name, current }], hexes, behind }. A state's name is what the definition calls it ("lowered", "undiscovered"); `behind` the rooms still unseen behind it once it is open (roomsBehind).
export function objectRows(S) {
  if (!S?.map?.objects) return [];
  const G = gridOf(S.map), out = [];
  for (const o of S.map.objects) {
    if (!settable(o)) continue;
    const def = objectDef(o), states = Object.entries(def.states).map(([id, s]) => ({ id, name: s.name ?? id, current: id === o.state }));
    out.push({ id: o.id, name: objectName(o), level: S.map.levels.find((l) => l.id === o.level)?.name ?? o.level, levelId: o.level, state: o.state, stateName: def.states[o.state]?.name ?? o.state, states, hexes: (def.carries ? deckCells(S.map, o, def.deck) : objectHexes(o, G)).map(cellKey), behind: roomsBehind(S, o, G), ...(def.carries ? { carries: true } : {}) });
  }
  return out;
}
// The action for one button, or null if the object has no such state or is in it already (the engine would refuse either).
export function stateAction(S, id, state) {
  const r = objectRows(S).find((x) => x.id === id);
  return r && r.states.some((s) => s.id === state && !s.current) ? { type: 'setObject', object: id, state } : null;
}
// The action for a tap on `hex` while the DM is moving a vehicle (travel.md, Decision 8), or null if it is no longer on the map.
export function driveAction(S, id, hex) {
  const o = S?.map?.objects?.find((x) => x.id === id);
  return o && objectDef(o)?.carries && hex ? { type: 'setObject', object: id, to: { q: hex.q, r: hex.r } } : null;
}
// The object a tap on `hex` means (one covering it, or the nearest within a hex: a door is thin), or null.
export const objectTapped = (S, hex) => objectAt(S, objectRows(S), hex);

// What stands in a hero's way to `hex` as a move-blocking object in its present state: one that covers the hex, or a door or gate across the straight line from the hero. Null if none.
// Reads only the party's own view (`S.map.objects` is what the table sent), so it tells nothing a player does not know.
export function blockerFor(S, e, hex) {
  if (!S?.map?.objects || !e?.pos || !hex) return null;
  const G = gridOf(S.map), a = G.center(e.pos), b = G.center(hex), k = cellKey({ q: hex.q, r: hex.r });
  let best = null;
  for (const o of S.map.objects) {
    if (!settable(o) || !objectBlocks(o, 'move') || (o.level && e.pos.level && o.level !== e.pos.level)) continue;
    const seg = objectSegment(o, G), covers = !seg && objectHexes(o, G).some((h) => cellKey(h) === k);
    if (!covers && !(seg && crosses(a, b, seg[0], seg[1]))) continue;
    const d = Math.hypot(...[0, 1].map((i) => (seg ? (seg[0][i] + seg[1][i]) / 2 : G.center(o.at)[i]) - a[i]));
    if (!best || d < best.d) best = { d, o };
  }
  return best && { id: best.o.id, name: objectName(best.o), stateName: objectDef(best.o).states[best.o.state]?.name ?? best.o.state, verbs: (objectDef(best.o).use ?? []).filter((u) => u.from.includes(best.o.state)).map((u) => ({ id: u.id, name: u.name })) };
}
// The words for it. `near`: the hero could use it from where it stands (the Use list has it). A player is told no DC: the DM sets and keeps it.
export function blockerWords(b, near) {
  if (!b) return '';
  const the = `The ${b.name.toLowerCase()} is ${b.stateName}`;
  if (!b.verbs.length) return `${the}. Only the DM can change that.`;
  const names = b.verbs.map((v) => v.name.toLowerCase()).join(' or ');
  return near ? `${the}. Use it: ${names}, from the Use list. Or ask the DM.` : `${the}. Go next to it to ${names} it, or ask the DM.`;
}

// #2058 (KT51, finding 7): a Use row for a thing out of reach is offered only if the thing is on the hero's own level, or there is a way to it (`reachPlan`: the walk its press would make); the feet it says are then that
// walk's, not the straight line through the floor. `rows` are objectuse.js `farUseRows`; reads only the viewer's own state.
export function routedUses(S, e, rows, options = () => moveOptions(S, e)) {
  const mine = S?.map?.levels?.length > 1 && e?.pos ? under(S.map, e.pos)?.level.id : null;
  if (!mine) return rows;
  let opts = null;
  const plans = new Map();
  return rows.flatMap((r) => {
    const o = S.map.objects?.find((x) => x.id === r.walk?.object);
    if (!o?.level || o.level === mine) return [r];
    if (!plans.has(o.id)) plans.set(o.id, reachPlan(S, e, o.id, (opts ??= options())));
    const p = plans.get(o.id);
    if (p.kind === 'here') return [r];
    return p.kind === 'walk' ? [{ ...r, sub: r.sub.replace(/, \d+ ft:/, `, ${Math.round(p.cost)} ft:`) }] : [];
  });
}

// Does this `use` action of an object make a check (so a dice tray waits for it)? The definition's verbs are its `use` list.
export const useChecks = (S, a) => !!objectDef(S?.map?.objects?.find((x) => x.id === a.object) ?? {})?.use?.find((u) => u.id === a.verb)?.check;

export function initObjectState({ act, toast, getState, closeMenu, reopen, refresh, selected = () => null }) {
  let picking = false, moving = null, chosen = null, said = '', sentAt = 0, all = false;
  const host = document.getElementById('dm-objects');
  const mk = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
  const pickBtn = mk('button', { type: 'button', id: 'objs-pick', textContent: 'Pick on the map', onclick: () => { picking = !picking; moving = null; if (picking) closeMenu(); refresh(); } });
  const list = mk('div', { id: 'objs-list' });
  const says = mk('p', { id: 'objs-says', className: 'note', role: 'status', hidden: true });
  host.replaceChildren(mk('h3', { textContent: 'Doors, gates and traps' }),
    mk('p', { className: 'note', textContent: 'Put an object into one of its states: open a gate, lift a portcullis, spring or spend a trap. Players are shown what changes, as they would be if it happened in play.' }),
    mk('div', { className: 'row' }, pickBtn), says, list);
  const say = (t) => { said = t; says.hidden = !t; says.textContent = t; };
  list.addEventListener('click', (ev) => {
    const f = ev.target.closest('[data-fold]'); if (f) { all = !all; return refresh(); }
    const rv = ev.target.closest('[data-reveal]');       // #2009: "Reveal <room>" under an open way: the Rooms and foes list's own action
    if (rv) { const a = revealAction(getState(), rv.dataset.reveal); return a ? (say(''), act(a)) : say('That room is shown already.'); }
    const mv = ev.target.closest('[data-move]');
    if (mv) { moving = chosen = mv.dataset.move; picking = false; say(''); closeMenu(); return refresh(); }
    const b = ev.target.closest('[data-state]'); if (!b) return;
    const a = stateAction(getState(), b.dataset.object, b.dataset.state);
    if (!a) return say('That object is in that state already.');
    say(''); sentAt = Date.now(); chosen = a.object; act(a);
  });
  return {
    picking: () => picking || !!moving,
    stop() { picking = false; moving = null; },
    hint: () => (moving ? 'Tap the space the vehicle goes to. Everyone on it goes too. Cancel ends this.' : 'Tap a door, gate or trap to set its state. Cancel ends this.'),
    // A tap on the map while picking: true if it was ours.
    tap(hex) {
      if (moving && hex) {       // one tap, one move; a refusal is told by the table
        const a = driveAction(getState(), moving, hex);
        moving = null; if (a) { sentAt = Date.now(); act(a); } refresh(); return true;
      }
      if (!picking || !hex) return false;
      const id = objectTapped(getState(), hex);
      if (!id) { toast('No object there. Tap a door, gate or trap.', true); return true; }
      picking = false; chosen = id; say(''); refresh(); reopen(); return true;
    },
    // #2268: the picked object's row, brought into view in DM tools and given the focus: it sits far down "Map, sight and light", so reopening the menu alone showed nothing of the pick.
    show() {
      const row = chosen && document.getElementById(`objs-${chosen}`);
      if (!row) return;
      row.scrollIntoView({ block: 'center' }); row.focus({ preventScroll: true });
    },
    marks() { const r = chosen && objectRows(getState()).find((x) => x.id === chosen); return r && (picking || moving || host.offsetParent) ? r.hexes : []; },
    sync(S) {
      host.hidden = !!S.map.holding || !S.map.objects?.length;
      const rows = objectRows(S);
      if (chosen && !rows.some((r) => r.id === chosen)) chosen = null;
      pickBtn.textContent = picking ? 'Done picking' : 'Pick on the map'; pickBtn.setAttribute('aria-pressed', String(picking));
      const ordered = [...rows.filter((r) => r.id === chosen), ...rows.filter((r) => r.id !== chosen)], view = levelInView(S, selected()), shown = foldRows(ordered, { view, all, chosen });
      const fold = shown.length < ordered.length || (all && view) ? [mk('p', { className: 'note', id: 'objs-fold-note' }, `${all ? `All ${ordered.length} objects. ` : `${shown.length} of ${ordered.length}, on ${ordered.find((r) => r.levelId === view)?.level ?? 'the level in view'}. `}`,
        (() => { const b = mk('button', { type: 'button', id: 'objs-fold', textContent: all ? 'Only this level' : `Show all ${ordered.length}` }); b.dataset.fold = '1'; return b; })())] : [];
      const held = list.contains(document.activeElement) && document.activeElement.classList.contains('objs-row') ? document.activeElement.id : null;       // a redraw keeps the focus on the row that has it
      list.replaceChildren(...fold, ...shown.map((r) => mk('div', { className: `objs-row${r.id === chosen ? ' on' : ''}`, id: `objs-${r.id}`, ...(r.id === chosen ? { tabIndex: -1 } : {}) },
        mk('p', { className: 'objs-name' }, mk('b', { textContent: r.name }), mk('span', { className: 'objs-now', textContent: ` ${r.stateName}` }), mk('small', { textContent: ` ${r.level}` })),
        mk('div', { className: 'row' }, ...r.states.map((s) => { const b = mk('button', { type: 'button', textContent: s.current ? `${s.name} (now)` : s.name, disabled: s.current, ariaLabel: `${r.name}: ${s.current ? 'is' : 'make it'} ${s.name}` }); b.dataset.object = r.id; b.dataset.state = s.id; return b; })),
        ...(r.carries ? [mk('div', { className: 'row' }, (() => { const b = mk('button', { type: 'button', className: 'go', textContent: 'Move it', ariaLabel: `Move the ${r.name.toLowerCase()} and everyone on it` }); b.dataset.move = r.id; return b; })())] : []),
        ...(r.behind.length ? [mk('div', { className: 'row objs-reveal' }, ...r.behind.map((room) => { const b = mk('button', { type: 'button', className: 'go', textContent: `Reveal ${room.name}`, ariaLabel: `Reveal ${room.name}, behind the ${r.name.toLowerCase()}` }); b.dataset.reveal = room.id; return b; }))] : []))));
      if (held) document.getElementById(held)?.focus({ preventScroll: true });
    },
    refused(msg) { if (Date.now() - sentAt < 5000) { say(msg); sentAt = 0; } },
  };
}
