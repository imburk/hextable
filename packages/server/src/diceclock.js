// The server's clock for a question put to a player: for dice (docs/specs/outside-dice.md, Decision 4, "The lapse"; stage O2, #2238) and for a reaction or a choice after a roll
// (docs/specs/prompts.md, "A player who is away"; stage P3, #2326). The rules have no clock: this is the host's.
//
// One timer for each table with a question a player has yet to answer. `sync(code, state)` is all it is told: the same question with the same wait keeps its timer, anything
// else drops it, and arms a new one if there is something to time. When a timer runs out `lapse(code, n)` is called once; what a lapse does is the engine's to say.
// Nothing of it is kept in the state or the save, so a table that is dropped from memory (`drop`) or read in again starts with a full wait.
//
// The timer functions and the time are passed in, so a test waits for nothing. `ownerOf` (the engine's: who plays a creature) is passed in too, since only tables.js reads the engine.

// The question the clock runs for, and for how long, or null. Never one put to, or handed to, the DM. A dice question: with no dice of theirs waiting for the DM's word
// (`outsideCheck`), for `outsideWait`. Any other: one with a player's number (`n > 0`; the DM's own are negative) about a creature a player still has, for `askWait`.
// Either wait is 60 when absent and no clock at 0.
export function timedQuestion(state, ownerOf) {
  const p = state?.pending;
  if (!p?.ask) return null;
  let seconds;
  if (p.ask.kind === "dice") {
    if (p.ask.to === "dm" || p.ask.answer) return null;
    seconds = state.settings?.outsideWait ?? 60;
  } else {
    const e = state.entities?.[p.ask.reactor];
    if (!(p.n > 0) || !e || !ownerOf(state, e)) return null;
    seconds = state.settings?.askWait ?? 60;
  }
  return seconds > 0 ? { n: p.n, seconds } : null;
}

// A timer must not keep a process alive by itself: a server is kept up by its socket.
const unrefTimeout = (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; };

export function createDiceClock({ lapse, ownerOf, setTimer = unrefTimeout, clearTimer = clearTimeout, now = Date.now }) {
  const clocks = new Map();       // table code -> { n, seconds, id, at, timer }; `timer` is null once it has run out, so the same question is not lapsed twice
  let made = 0;
  function drop(code) {
    const c = clocks.get(code);
    if (!c) return;
    if (c.timer !== null) clearTimer(c.timer);
    clocks.delete(code);
  }
  function sync(code, state) {
    const q = timedQuestion(state, ownerOf), had = clocks.get(code);
    if (q && had && had.n === q.n && had.seconds === q.seconds) return;
    drop(code);
    if (!q) return;
    const c = { ...q, id: ++made, at: now() + q.seconds * 1000, timer: null };
    clocks.set(code, c);
    c.timer = setTimer(() => {
      if (clocks.get(code) !== c) return;
      c.timer = null;
      lapse(code, c.n);
    }, q.seconds * 1000);
  }
  // The running clock of a table: `left` and `wait` in whole seconds (`left` rounded up), `id` new for each timer armed. Null when none runs.
  function running(code) {
    const c = clocks.get(code);
    return c && c.timer !== null ? { id: c.id, n: c.n, left: Math.max(0, Math.ceil((c.at - now()) / 1000)), wait: c.seconds } : null;
  }
  return { sync, drop, running, has: (code) => clocks.has(code) };
}
