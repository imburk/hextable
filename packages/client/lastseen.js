// Last-seen markers (#1961; docs/specs/sight.md, "Decision 6", layer 2: "the client may show a last-seen marker, which is the client's business").
// Under line of sight or light a creature that leaves the party's view is not sent any more, so it vanishes from the map. A player who watched a
// goblin step behind a pillar may want to know where it was last. This module keeps that: a memory built ONLY from the views this client was already
// sent. Nothing is asked of the server, nothing new is sent, and no game state changes; a creature the party never saw is never in it.
//
// Pure: no page, no clock, no renderer, and no imports, so Node tests it as it is. app.js feeds it every state it shows (`see`), and the renderer
// draws what `see` returns.
//
// A creature is remembered when it was in a view (alive, not the party's own, not hidden) and the next view does not hold it, unless an event says
// it was taken out of the game while in view (`removed`, `vanished`), or it was dead (a corpse stays in the state, and a creature that dies is sent as dead).
// It is forgotten when it is sent again, when the place or the map changes (or a game is rewound), at the end of a fight under the rooms rule, after
// KEEP_ROUNDS rounds in the fight it was lost in or KEEP_MINUTES of game clock, and as soon as the cell it was last seen on is in view now with nothing
// there: a ghost is never drawn over a cell the player can see.
// The DM sees everything, so the DM has no ghosts.

export const KEEP_ROUNDS = 10;      // in the fight it was lost in
export const KEEP_MINUTES = 60;     // of game clock (a round is 0.1 minute); the longer of the two never applies in a fight, see `stale`

const colKey = (p) => `${p.q},${p.r}`;
const REWIND = new Set(['map', 'undone', 'redone', 'begun']);       // a new place, a game taken back or begun: what was remembered is another game's
const GONE = new Set(['removed', 'vanished']);                      // taken out of the game; when the viewer is sent one the creature was in view, and it is not "out of view"

export const newMemory = () => ({ map: null, enc: null, prev: new Map(), ghosts: new Map() });

// Whether a cell (q, r, z) of the map is one the party can see now: under los or light, a cell in `sight.now` of the level it is on; under rooms every
// cell the map has (tiles are sent as the party reaches them, and inside a revealed room everything is seen). A cell the map does not have is not in view.
export function inView(state, pos) {
  const k = colKey(pos), levels = (state.map?.levels ?? []).filter((l) => l.tiles?.[k]);
  if (!levels.length) return false;
  if (!state.sight) return true;
  // The level the creature stood on: the highest floor in the column at or below it, else the lowest above (it hung in the air over nothing).
  const surface = (l) => (l.z ?? 0) + (l.tiles[k].h ?? 0), below = levels.filter((l) => surface(l) <= (pos.z ?? 0) + 0.01);
  const lv = below.length ? below.reduce((a, b) => (surface(b) > surface(a) ? b : a)) : levels.reduce((a, b) => (surface(b) < surface(a) ? b : a));
  return !!state.sight.now?.[lv.id]?.includes(k);
}

const stamp = (state) => ({ clock: Number(state.clock) || 0, enc: state.encounter ? state.encounter.id ?? 0 : null, round: state.encounter?.round ?? null });

// Whether a memory has outlived its time at `state`: KEEP_ROUNDS rounds if it was made in the fight still going, else KEEP_MINUTES of clock.
export function stale(g, state) {
  const st = stamp(state);
  if (g.enc !== null && st.enc === g.enc && g.round !== null && st.round !== null) return st.round - g.round >= KEEP_ROUNDS;
  return st.clock - g.clock >= KEEP_MINUTES;
}

// Takes the state this viewer is shown now (and the events that came with it) and returns what to draw: [{ id, name, pos, side, size, kind, at }], in the
// order they were lost. `dm` is true for the DM and for a solo player (who is sent the whole game). The memory `mem` is changed in place.
export function see(mem, state, events = [], { dm = false } = {}) {
  if (!state || dm || !state.map) { mem.prev.clear(); mem.ghosts.clear(); mem.map = null; mem.enc = null; return []; }
  const place = state.map.id ?? null;
  if (place !== mem.map || events.some((e) => REWIND.has(e.type))) { mem.prev.clear(); mem.ghosts.clear(); }
  mem.map = place;
  const eid = state.encounter ? state.encounter.id ?? 0 : null;
  if (mem.enc !== null && eid === null && !state.sight) mem.ghosts.clear();       // the fight is over, and a table with no line of sight has none to remember
  mem.enc = eid;

  const gone = new Set(events.filter((e) => GONE.has(e.type) && e.id !== undefined).map((e) => String(e.id)));
  const here = state.entities ?? {}, at = stamp(state);
  for (const [id, was] of mem.prev) {
    if (here[id] || gone.has(id)) continue;
    mem.ghosts.delete(id); mem.ghosts.set(id, was);       // (it carries the time it was last seen) re-set so the order is the order they were lost in
  }
  mem.prev.clear();
  for (const e of Object.values(here)) {
    const id = String(e.id);
    mem.ghosts.delete(id);          // sent again: no longer a memory
    if (!e.pos || e.dead || e.hidden || e.melded || e.side === 'party' || !(e.hp > 0 || e.hp === undefined)) continue;
    mem.prev.set(id, { id, name: e.form?.name ? `${e.name} (${e.form.name})` : String(e.name ?? 'Someone'), pos: { q: e.pos.q, r: e.pos.r, z: e.pos.z ?? 0 }, side: e.side ?? 'foe', size: e.size ?? 'Medium', kind: e.kind ?? 'npc', ...at });
  }
  for (const [id, g] of mem.ghosts) if (stale(g, state) || inView(state, g.pos)) mem.ghosts.delete(id);
  return [...mem.ghosts.values()];
}

// The words on a marker's label.
export const ghostWords = (g) => `${g.name} (last seen)`;
