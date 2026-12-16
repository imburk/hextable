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
  if (hurry) return AI_HURRY;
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

// Does a hurry begun earlier still hold in this state? Not past a question (the table stops there), nor the end of a run of foe turns.
export const hurryHolds = (S, hurry) => !!hurry && runTurn(S) && !S.pending && !S.prompt;

// Are the dice of this update thrown? Not in a run of foe turns that a skip hurries (#1867): the run is shown at once, and a foe's attack used to hold the next step for the 2 to 4 seconds its dice took to land
// (the rolls are in the log and the floating numbers). A question and a hero's turn end the hurry (`hurryHolds`), so the dice that lead to them are thrown as ever.
export const diceThrown = (S, hurry) => !hurryHolds(S, hurry);

// #1870: a skip pressed while the dice of a foe's attack are in the air (the timeline is not busy then: the dice are thrown once the beats before them are done, and the update they belong to is
// shown when they land). `dicing` is the state OF THE UPDATE whose dice are flying, or null when none are. That is the state to ask whose turn it is: app.js's `S` is the one BEFORE that update (it is
// replaced when the dice have landed), so it names the turn that was, which differs when the update starts a turn (a Command or Confusion save, a death save) or ends one.
// A foe's dice offer the skip and a skip there hurries the run (`skipHurries`); a hero's own dice do not: a tap ends that throw and nothing else. A turn nobody is told of (`someone`) reads as a foe's (`foeTurn`).
export const diceSkips = (dicing) => !!dicing && foeTurn(dicing);
export const skipHurries = (S, dicing) => runTurn(dicing ?? S);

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
//   - Not once the hurry is on: the rest of the run is shown at once and there is nothing left to skip.
// `busy` is the timeline's (beats playing now), `dicing` the state of the update whose dice fly (or null), `hurry` the run's hurry.
export function skipOffered({ S, pace, busy, dicing, hurry, sends } = {}) {
  if (hurry) return false;
  if (diceSkips(dicing)) return true;
  if (busy && (pace === 'wait' || (pace === 'flow' && foeTurn(S)))) return true;
  return !!sends && !!S?.encounter && runTurn(S) && !S.pending && !S.prompt;
}
