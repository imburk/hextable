// The DM's way to put a map object into one of its states (issue #1221): open a gate, lift a portcullis, spring or spend a trap. A section of "Map, sight and light": every
// object on the map with the states its definition has, in the definition's own words, one button each; or "Pick on the map" and tap the object. Each button sends one
// `setObject` (engine/dm.js); the engine is the one that refuses, and its words come back through `refused()`. Pure helpers first (tested in test/objectstate.test.js), then the screen.
// Also here: `blockerFor`, what a hero's refused tap on a place behind a closed way can be told (the engine's own refusal there is only "Can't get there.").
import { gridOf, key as cellKey } from './shared/grid.js';
import { objectName } from './shared/engine.js';
import { objectDef, objectHexes, objectSegment, objectBlocks, crosses } from './shared/walls.js';
import { objectAt } from './objectaim.js';

// The objects the DM may set, in the map's order: a heap of items on the ground has no states to choose between.
const settable = (o) => objectDef(o) && objectDef(o).kind !== 'pile';
// One row for each: { id, name, level, state, stateName, states: [{ id, name, current }], hexes }. A state's name is what the definition calls it ("lowered", "undiscovered").
export function objectRows(S) {
  if (!S?.map?.objects) return [];
  const G = gridOf(S.map), out = [];
  for (const o of S.map.objects) {
    if (!settable(o)) continue;
    const def = objectDef(o), states = Object.entries(def.states).map(([id, s]) => ({ id, name: s.name ?? id, current: id === o.state }));
    out.push({ id: o.id, name: objectName(o), level: S.map.levels.find((l) => l.id === o.level)?.name ?? o.level, state: o.state, stateName: def.states[o.state]?.name ?? o.state, states, hexes: objectHexes(o, G).map(cellKey) });
  }
  return out;
}
// The action for one button, or null if the object has no such state or is in it already (the engine would refuse either).
export function stateAction(S, id, state) {
  const r = objectRows(S).find((x) => x.id === id);
  return r && r.states.some((s) => s.id === state && !s.current) ? { type: 'setObject', object: id, state } : null;
}
// The object a tap on `hex` means (one covering it, or the nearest within a hex: a door is thin), or null.
export const objectTapped = (S, hex) => objectAt(S, objectRows(S), hex);
export const stateWords = (r) => `${r.name}: ${r.stateName}`;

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

// Does this `use` action of an object make a check (so a dice tray waits for it)? The definition's verbs are its `use` list.
export const useChecks = (S, a) => !!objectDef(S?.map?.objects?.find((x) => x.id === a.object) ?? {})?.use?.find((u) => u.id === a.verb)?.check;

export function initObjectState({ act, toast, getState, closeMenu, reopen, refresh }) {
  let picking = false, chosen = null, said = '', sentAt = 0;
  const host = document.getElementById('dm-objects');
  const mk = (tag, props = {}, ...kids) => { const e = document.createElement(tag); Object.assign(e, props); e.append(...kids); return e; };
  const pickBtn = mk('button', { type: 'button', id: 'objs-pick', textContent: 'Pick on the map', onclick: () => { picking = !picking; if (picking) closeMenu(); refresh(); } });
  const list = mk('div', { id: 'objs-list' });
  const says = mk('p', { id: 'objs-says', className: 'note', role: 'status', hidden: true });
  host.replaceChildren(mk('h3', { textContent: 'Doors, gates and traps' }),
    mk('p', { className: 'note', textContent: 'Put an object into one of its states: open a gate, lift a portcullis, spring or spend a trap. Players are shown what changes, as they would be if it happened in play.' }),
    mk('div', { className: 'row' }, pickBtn), says, list);
  const say = (t) => { said = t; says.hidden = !t; says.textContent = t; };
  list.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-state]'); if (!b) return;
    const a = stateAction(getState(), b.dataset.object, b.dataset.state);
    if (!a) return say('That object is in that state already.');
    say(''); sentAt = Date.now(); chosen = a.object; act(a);
  });
  return {
    picking: () => picking,
    stop() { picking = false; },
    hint: () => 'Tap a door, gate or trap to set its state. Cancel ends this.',
    // A tap on the map while picking: true if it was ours.
    tap(hex) {
      if (!picking || !hex) return false;
      const id = objectTapped(getState(), hex);
      if (!id) { toast('No object there. Tap a door, gate or trap.', true); return true; }
      picking = false; chosen = id; say(''); refresh(); reopen(); return true;
    },
    marks() { const r = chosen && objectRows(getState()).find((x) => x.id === chosen); return r && (picking || host.offsetParent) ? r.hexes : []; },
    sync(S) {
      host.hidden = !!S.map.holding || !S.map.objects?.length;
      const rows = objectRows(S);
      if (chosen && !rows.some((r) => r.id === chosen)) chosen = null;
      pickBtn.textContent = picking ? 'Done picking' : 'Pick on the map'; pickBtn.setAttribute('aria-pressed', String(picking));
      const ordered = [...rows.filter((r) => r.id === chosen), ...rows.filter((r) => r.id !== chosen)];
      list.replaceChildren(...ordered.map((r) => mk('div', { className: `objs-row${r.id === chosen ? ' on' : ''}`, id: `objs-${r.id}` },
        mk('p', { className: 'objs-name' }, mk('b', { textContent: r.name }), mk('span', { className: 'objs-now', textContent: ` ${r.stateName}` }), mk('small', { textContent: ` ${r.level}` })),
        mk('div', { className: 'row' }, ...r.states.map((s) => { const b = mk('button', { type: 'button', textContent: s.current ? `${s.name} (now)` : s.name, disabled: s.current, ariaLabel: `${r.name}: ${s.current ? 'is' : 'make it'} ${s.name}` }); b.dataset.object = r.id; b.dataset.state = s.id; return b; })))));
    },
    refused(msg) { if (Date.now() - sentAt < 5000) { say(msg); sentAt = 0; } },
  };
}
