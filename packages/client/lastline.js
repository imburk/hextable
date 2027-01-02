// The last-thing line (docs/specs/player-screen.md, Decision 5, stage P5): one line above the map that says in words what just
// happened to my character. It is the log's own line for the newest event that names one of my creatures, as subject or object,
// so the line and the log agree (question 7). The words are never made here: they are `describe(ev)`'s, the line the log already
// holds for an event the viewer was sent, so nothing the log hides can leak through this line.
//
// This file is the choice and nothing else (no page, no state of the game): the app feeds it each event with its line and a test of
// whose creature an id is, and asks it what to show.
//
//   idsOf(ev)                          the creature ids an event names
//   create()                           an empty record
//   feed(st, ev, line, { owns, now, entry })   what an event does to the record
//   choose(st, { now, blocked, any })  null (hidden) or { text, cls, muted, entry }
//   expiry(st, now)                    ms until the shown line goes by itself (exploring), or null

// The events that are a thing happening to a creature or done by it (never the order's own heads, the clock, talk or housekeeping).
export const TYPES = new Set(['attack', 'damage', 'heal', 'cast', 'act', 'legendary', 'save', 'down', 'died', 'deathSave', 'cond', 'condEnd', 'tempHp', 'concentration', 'stood', 'std',
  'item', 'fell', 'effectStart', 'delivered', 'mounted', 'dismounted', 'reformed', 'size', 'speed', 'check', 'inspired', 'summoned', 'recharge', 'zoneMoved', 'hid', 'unhidden',
  'noticed', 'triggered', 'countered', 'hold', 'holdEnd']);
export const QUIET_MS = 60000;       // exploring: a line nobody has followed for this long goes

const FIELDS = ['id', 'target', 'actor', 'by', 'mount', 'met', 'source'];
// The creature ids an event names, as subject or object (an `actor: null` attack by a thing, or an id that is not a string, names nobody).
export function idsOf(ev) {
  const out = [];
  for (const k of FIELDS) { const v = ev?.[k]; if (typeof v === 'string' || typeof v === 'number') out.push(String(v)); }
  if (Array.isArray(ev?.ids)) for (const v of ev.ids) if (typeof v === 'string' || typeof v === 'number') out.push(String(v));
  return out;
}

export const create = () => ({ n: 0, mine: null, fight: null, inFight: false, since: 0, turnMine: false, myTurnOver: false });

// `line` is describe's [text, class, kind] (null when the event says nothing); `owns(id)` is the app's own test of whose a creature is;
// `entry` is the log's entry for the line, to open the log there. `now` is a clock in ms.
export function feed(st, ev, line, { owns, now, entry = null }) {
  const seq = ++st.n;
  switch (ev?.type) {
    case 'encounterStart':
      st.inFight = true; st.mine = null; st.fight = null; st.since = seq; st.turnMine = false; st.myTurnOver = false;
      return;
    case 'encounterEnd':       // #2453: the fight's line goes with the fight; what happens after it is told as usual
      st.inFight = false; st.mine = null; st.fight = null; st.turnMine = false; st.myTurnOver = false;
      return;
    case 'turn': {
      const mineNow = ev.someone !== true && ev.id !== undefined && owns(String(ev.id));
      if (st.turnMine && !mineNow) { st.since = seq; st.myTurnOver = true; }       // my turn has just ended: what is told from now on is news since then
      st.turnMine = mineNow;
      return;
    }
    default:
  }
  if (!line || !TYPES.has(ev.type) || typeof line[0] !== 'string' || !line[0]) return;
  const shown = { text: line[0], cls: line[1] || '', seq, at: now, entry };
  if (st.inFight) st.fight = shown;
  if (idsOf(ev).some(owns)) st.mine = shown;
}

// What the line says now. `blocked`: a card (rewards, defeat) or the reaction question is open. `any`: the viewer has a creature at all.
// A fight: on my own turn, or when something has happened to me since my turn, the newest line about me; on anyone else's turn with nothing
// new about me, the newest line of the fight, muted. Exploring: the newest line about me, for a minute.
export function choose(st, { now, blocked = false, any = true }) {
  if (blocked || !any) return null;
  const m = st.mine, f = st.fight;
  if (st.inFight) {
    if (!st.turnMine && f && (!m || m.seq < st.since) && (st.myTurnOver || !m)) return { text: f.text, cls: f.cls, muted: true, entry: f.entry };
    return m ? { text: m.text, cls: m.cls, muted: false, entry: m.entry } : null;
  }
  if (!m || now - m.at >= QUIET_MS) return null;
  return { text: m.text, cls: m.cls, muted: false, entry: m.entry };
}

export function expiry(st, now) {
  if (st.inFight || !st.mine) return null;
  const left = QUIET_MS - (now - st.mine.at);
  return left > 0 ? left : null;
}
