// How fast the monsters' turns go on the DM's screen, and what one Skip does to them (issue #1860). Pure: no DOM, no clock, no imports, so it runs in Node under test.
//
// The monster AI runs in the DM's browser: it sends one step (a move, an attack, End turn), the table answers, the beats of that update play, and a short pause after
// the picture is still the next step is sent (app.js `idled`). A turn of three gargoyles is some twelve steps, so the pause and the beats are paid twelve times.
//   - `wait` and `flow` use the same pause: the beats already show what happened; `flow` used to wait 800 ms where `wait` waited 350.
//   - `instant` plays no beats and waits only 150 ms (#1862): the eye still sees one step after another, and whoever picks Instant is no longer the one who waits longest
//     (it was 800 ms, the pause from before the timeline). The smoke passes run at `instant` and were paced by the 800 ms; they ask for it back with the preference
//     `hextable.aiPauseInstant` (`AI_PAUSE_PREF`, set once in scripts/smoke/lib.mjs, `SMOKE_AI_PAUSE_INSTANT`). Nothing in the game's own settings sets it.
//   - A Skip pressed while a foe's turn plays hurries the rest: every later update of the run of foe turns is shown at once (the log lines and the floating numbers are
//     still written, as at `instant`) and its dice are not thrown (#1867) and the pause is short. It ends where a person has something to do: a party creature's turn, a question, the end of the fight.

export const AI_PAUSE = 350;           // ms after the picture is still before a monster's next step
export const AI_PAUSE_INSTANT = 150;   // ms at `instant` (no beats to wait for, but one step is still seen after another)
export const AI_PAUSE_PREF = 'hextable.aiPauseInstant';   // a device preference for the smoke passes only: the pause at `instant`, in ms (0 to AI_PAUSE_PREF_MAX)
export const AI_PAUSE_PREF_MAX = 5000;
export const AI_HURRY = 120;           // ms between steps while a skip hurries the run

// `instantMs` is that preference as stored; a number out of range, or anything else, is not read. It changes only the pause at `instant`, never a hurry's.
export const aiPause = ({ pace, hurry, instantMs } = {}) => {
  if (hurrying(hurry)) return AI_HURRY;      // a hurry held by a question sends nothing, and at its end the pause is the hurry's
  if (pace !== 'instant') return AI_PAUSE;
  return Number.isFinite(instantMs) && instantMs >= 0 && instantMs <= AI_PAUSE_PREF_MAX ? instantMs : AI_PAUSE_INSTANT;
};

// Is the turn in play a foe's, as this viewer is sent it: a creature of the foes' side, or a turn the viewer is told nothing of (`someone`: a hidden creature's), which
// must not read differently from a foe's, or a skip's hurry would end where one is hidden.
export function foeTurn(S) {
  const enc = S?.encounter;
  if (!enc || enc.between) return false;
  const o = enc.order?.[enc.turn];
  if (!o) return false;
  if (o.someone) return true;
  return S.entities?.[o.id]?.side === 'foe';
}

// #1873: a legendary window that opens after a foe's turn is part of the run of foe turns (it plays itself, and the run goes on after it). `after` is who just had the turn; one the viewer
// is sent nothing of reads as a foe, as `someone` does. A window after a hero's turn is the start of a run or the end of the last one, never the middle.
export const runTurn = (S) => {
  if (foeTurn(S)) return true;
  const w = S?.encounter?.between;
  if (!w || typeof w !== 'object') return false;
  const a = S.entities?.[w.after];
  return !a || a.side === 'foe';
};

// #1886 (the replay KT24: a question to a player on the way, a Counterspell, a Shield or an Opportunity Attack, ended the hurry for good: the rest of a run of six foes took 8.3 s of dice and three foes at their
// normal pace after the answer, and "…" was offered again with nobody knowing to press it). A question PAUSES a hurry, it does not end it. A press leaves one of three states:
//   false   no hurry: the table is shown at the pace the viewer chose;
//   true    hurrying: the run of foe turns is shown at once, its dice are not thrown, the pause is short;
//   HELD    a hurry begun earlier that a question has stopped: while the question waits nothing is hurried (the question and what led to it are shown as ever), and once it is answered the run goes on hurried.
// `hurryHolds(S, hurry, { broken })` is the state after an update, as this viewer is sent it. It ends (false) at a party creature's turn (also one a question comes to: a hero's question is the hero's player's to
// read), at the end of the fight or any place that is no run of foe turns (`runTurn`), and when `broken`: the update is an undo or a redo, or the whole table was sent anew (a reconnect, a new table), or the DM takes the
// monsters by hand (app.js sets it false itself, at `idled`). A second question while held keeps it held; the hurry comes back when the last is answered.
export const HELD = 'held';
export const hurrying = (hurry) => hurry === true;
export const hurryHolds = (S, hurry, { broken } = {}) => {
  if (!hurry || broken || !runTurn(S)) return false;
  return S.pending || S.prompt ? HELD : true;
};

// Once the beats are shown and the screen is still (app.js `idled`): a DM who is to play the creature up by hand (the switch "Run monsters automatically" is off, or the creature is not one the screen plays) has something
// to do, and a hurry, held or not, is over. A viewer that is not the DM's keeps what it has.
export const hurryAtRest = (hurry, { dm, plays, auto } = {}) => (dm && !(plays && auto) ? false : hurry);

// Are the dice of this update thrown? Not in a run of foe turns that a skip hurries (#1867): the run is shown at once, and a foe's attack used to hold the next step for the 2 to 4 seconds its dice took to land
// (the rolls are in the log and the floating numbers). The update that brings a question is not hurried (the dice that lead to it are thrown as ever), a hero's turn ends the hurry, and the update that answers
// a question is hurried again (#1886: the attack that waited on the answer is in the log).
export const diceThrown = (S, hurry, opts) => !hurrying(hurryHolds(S, hurry, opts));

// #1905 (the replay KT26: a foe's end-of-turn save in Moonbeam and its damage took 4.1 to 4.3 s with the skip pressed). The update that ends the last foe's turn and hands the table to a hero was judged by the state
// after it, so it counted as the hero's turn and every die in it was thrown. Its dice are of two kinds: the run's (the foe's save at the end of its turn, its damage), rolled before the turn passes on, and the hero's own
// (a Death Saving Throw, a save at the start of the turn). `diceFrom` is the index of the first event of `events` (this viewer's, in the order sent) whose dice are thrown: 0 all, `events.length` none.
//   - No hurry, an update that is an undo, a redo or a table sent anew (`broken`), or one that brings a question (S.pending, S.prompt): all, as ever (#1870, #1886).
//   - The run goes on (a foe's turn, or one this viewer is told nothing of): none, as before (#1867).
//   - The run ends in this update (a hero's turn begins, or the fight is over): the dice from the start of the last unbroken stretch of rolls that belong to a creature that is no foe, so a dying hero's
//     death save and the start-of-turn rolls of the one after are thrown, and what the foes rolled before them is not. When the fight ends, or a hero comes next with nothing to roll, that is no die at all.
// Whose a roll is, as the viewer is sent it: a save, death save or check is its `id`'s, an attack its `actor`'s, damage, healing or Temporary Hit Points what they happen to (`target`; `by` may not be sent). A creature
// not in the state, or whose side is not told, is not a hero's. Nothing here is read of what this viewer was not sent, so a hidden creature's turn reads as a foe's (`foeTurn`) and moves nothing.
const rollerOf = (ev) => (ev.type === 'attack' ? ev.actor : ['damage', 'heal', 'tempHp'].includes(ev.type) ? ev.target : ev.id);
export function diceFrom(S, hurry, events, opts) {
  if (!hurry || opts?.broken || S?.pending || S?.prompt) return 0;
  if (!diceThrown(S, hurry, opts)) return events.length;
  let from = events.length;
  for (let i = events.length - 1; i >= 0; i--) {
    if (!events[i]?.dice?.length) continue;
    const side = S?.entities?.[rollerOf(events[i])]?.side;
    if (typeof side !== 'string' || side === 'foe') break;
    from = i;
  }
  return from;
}

// #1870: a skip pressed while the dice of a foe's attack are in the air (the timeline is not busy then: the dice are thrown once the beats before them are done, and the update they belong to is
// shown when they land). `dicing` is the state OF THE UPDATE whose dice are flying, or null when none are. That is the state to ask whose turn it is: app.js's `S` is the one BEFORE that update (it is
// replaced when the dice have landed), so it names the turn that was, which differs when the update starts a turn (a Command or Confusion save, a death save) or ends one.
// A foe's dice offer the skip and a skip there hurries the run (`skipHurries`); a hero's own dice do not: a tap ends that throw and nothing else. A turn nobody is told of (`someone`) reads as a foe's (`foeTurn`).
export const diceSkips = (dicing) => !!dicing && foeTurn(dicing);
// A press while a question waits leaves the hurry held (nothing is offered then, but Escape or a tap may arrive); one that answers it hurries.
export const skipHurries = (S, dicing) => hurryHolds(dicing ?? S, true);

// #1873 (the replay KT21: in a run of foe turns something moves for half a second and then nothing for a second or more, and the "…" button, which showed only while beats or
// dice played, came and went with it; a press in between did nothing and the run went on at full length).
//
// What the screen that plays the monsters sends next, with no tap (app.js `idled`): 'window' (a legendary window all of whose creatures play by themselves), 'step' (the next step of
// the creature whose turn it is: a monster, a companion the brain plays, a stand-in) or '' (nothing: the DM or a player has the next move, or this screen is not the DM's).
// `selfPlays` says a window plays itself (legendary.js `selfPlay`), `plays` that the creature up is one this screen plays (ai.js `autoPlays`), `waits` that the auto-play waits for a party
// creature (allowance.js), `auto` is the DM's switch "Run monsters automatically", `tookBack` that the last update was an undo or a redo. One function, so the pause and the offer cannot differ.
export function autoSends({ dm, readOnly, tookBack, auto, between, selfPlays, plays, waits } = {}) {
  if (!dm || readOnly || tookBack) return '';
  if (between) return selfPlays ? 'window' : '';
  return plays && auto && !waits ? 'step' : '';
}

// Is the "…" skip offered now? One answer for the button, Escape and the waiting note.
//   - While a foe's dice are in the air, at every pace (`diceSkips`); while beats play at `wait` (any turn), at `flow` (a foe's turn).
//   - On the screen that plays the monsters (`sends`, from `autoSends`): for the whole run of foe turns, moving or not, from the first foe's turn to the next hero's turn, a question or
//     the end of the fight, at every pace. A press between two steps starts the hurry as one during a step does.
//   - Not once the hurry is on, nor while it is held by a question: the rest of the run is shown at once, or nothing is hurried and a press would do nothing (the question is the table's wait, not the beats').
// `busy` is the timeline's (beats playing now), `dicing` the state of the update whose dice fly (or null), `hurry` the run's hurry.
export function skipOffered({ S, pace, busy, dicing, hurry, sends } = {}) {
  if (hurry) return false;
  if (diceSkips(dicing)) return true;
  if (busy && (pace === 'wait' || (pace === 'flow' && foeTurn(S)))) return true;
  return !!sends && !!S?.encounter && runTurn(S) && !S.pending && !S.prompt;
}

// #1907 (the replay KT25: a DM watched a run of monsters' turns for a long time and nothing said where to make them quicker). The first time on a device that a run of monsters' turns the DM's screen plays
// goes on for more than LONG_RUN_MS with no Skip pressed, one quiet line says where the Skip is and where the setting is. Once: `RUN_TIP_PREF` is kept on the device (wrapped storage: a device that cannot keep it
// says it once a visit). Never to a player (`dm`), and never to a screen that does not play the monsters (`sends`, from `autoSends`: a DM who plays them by hand is the one taking long). A question or the end
// of the run starts the count again; a Skip pressed in the run (`hurry`) ends the offer for that run.
export const LONG_RUN_MS = 15000;
export const RUN_TIP_PREF = 'hextable.skipTipTold';
// #1915: the button is named by what it shows, "the three dots", with the glyph beside it so it can be found; a lone "…" in a sentence read as an omission.
// #1908 round 2: where the button stands (`#pace-wait`, "…": in the row of chips beside the die, on a desk and on a phone held upright; top right on a short screen, drawer.css) and the menu path as the menu names it
// (Menu, top left, since the die opens the character; DM tools; Undo and the pace; the "How fast the table plays out what happens" setting).
export const RUN_TIP = "Monsters' turns taking long? Tap the three dots (…) beside the die to skip them (top right of a phone held sideways). To always play them faster: Menu (top left), DM tools, Undo and the pace, \"How fast the table plays out what happens\".";
// #2453: the tip never stands over a card that waits for an answer: none is said while one is up, and one already up goes when a question comes. `up(id)` says the page shows that card:
// the reaction card (the desk's line with "Answer for them" too), the legendary window, typed dice, the rewards, the defeat and an adventure's question.
export const TIP_CARDS = ['rp', 'lg', 'di', 'cc', 'df', 'ap-ask'];
export const tipYields = (S, up) => !!(S?.pending || S?.prompt) || TIP_CARDS.some(up);
export function createRunWatch(now = () => Date.now()) {
  let since = null, pressed = false;
  return {
    // True once the run in play has gone on long enough, with no press. `sends` is `!!autoSends(...)` of this screen.
    see({ S, dm, sends, hurry } = {}) {
      if (!dm || !sends || !S?.encounter || !runTurn(S)) { since = null; pressed = false; return false; }
      if (hurry) pressed = true;
      if (pressed) return false;
      if (S.pending || S.prompt) { since = null; return false; }
      since ??= now();
      return now() - since > LONG_RUN_MS;
    },
  };
}
