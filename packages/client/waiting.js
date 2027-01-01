// Waiting at the table (issue #1756): what a person is told while something else has the turn.
//
//   words        pure: the lines this module draws, tested alone (test/waiting.test.js)
//   initWaiting  the page's piece: a note over the die that says whose turn it plays and how to skip it, a visible turn timer with a nudge on a
//                turn that has gone long, and the word for a foe that was hurt (the engine sends the band in `health`; only the state is read)
//
// It reads the state it is given and sends nothing. The engine is not asked for anything: a turn the engine passes over by itself already comes as
// `awayTurn` and `turnMoved` events, and those are only worded here.
import { current } from './shared/engine.js';
import { autoPlays } from './shared/ai.js';
import { shownName } from './tracker.js';

export const SLOW_MS = 45000;      // a turn this long shows its timer
export const NUDGE_MS = 90000;     // the viewer's own turn this long is nudged: the End turn button is pointed at
const BAND = { healthy: 'Healthy', bloodied: 'Bloodied', down: 'Down', dead: 'Dead' };

// ---------- pure ----------

// "1:05". Whole seconds, never negative.
export const clockWords = (ms) => { const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// The creature whose turn it is, as this viewer is told of it: { name } for one the viewer is sent, { unseen: true } for a turn the viewer sees nobody take, or null.
export function whoseTurn(S) {
  const enc = S?.encounter;
  if (!enc || enc.between) return null;
  const o = enc.order?.[enc.turn];
  if (!o) return null;
  if (o.someone) return { unseen: true };
  const e = S.entities?.[o.id];
  return e ? { id: e.id, name: shownName(S, e) } : null;
}

// The turn line's words while the table waits for another's answer (`S.prompt.waiting`, which a player is sent in place of the question): whose turn it is is added, because
// the question is part of that turn. Any other line is returned as it was. `tl` is `screenTurnLine`'s answer; a table that says nothing of an unseen turn keeps saying nothing.
export function turnLineWords(S, tl) {
  if (!tl || !tl.waiting || S?.prompt?.waiting !== true) return tl;
  const who = whoseTurn(S);
  if (!who || who.unseen) return tl;
  return { ...tl, text: `${tl.text.replace(/…$/, '')} · ${who.name}'s turn` };
}

// #2020 (T1a; docs/specs/turn-from-sheet.md, Decision 2): the one line over the die that says what the order strip does not. The strip says whose turn it is, which round and who is "You", so none of that is
// repeated; what is left is the words of a wait or a state: "Waiting for a choice…", "Waiting for the DM" (the pause between two turns, for a player; the DM is told "Legendary actions"), "You are down · Death saves ✓ ○ ○", and
// `why` (allowance.js `turnLineWhy`: why a foe's turn is held). `tl` is `screenTurnLine`'s own answer, not `turnLineWords`' (a question's wait does not name the turn). '' when there is nothing to say.
export function noteWords(S, tl, why = '') {
  if (!tl) return '';
  if (tl.waiting || tl.down || S?.encounter?.between) return String(tl.text ?? '').replace(/^Round \d+ \u00b7 /, '');
  return String(why ?? '');
}

// A question waits for an answer (#1784): the words a tap or a button is met with when it cannot go through, or "" when none waits. A tap that only skipped the beats
// said nothing, and the engine's own refusal ("The table is waiting for a reaction to be answered.") does not say that the question is the player's to answer.
// `S.prompt` is what a player is sent (`{ waiting: true }` when it is another's to answer), `S.pending` what the DM is sent; `dm` says which this viewer is.
export const QUESTION_ENGINE = 'The table is waiting for a reaction to be answered.';
export function questionWords(S, dm) {
  if (dm) return S?.pending ? 'A question is waiting: answer it first.' : '';
  const q = S?.prompt;
  const who = S?.entities?.[q?.who]?.name;      // #2338: named where the view sent `who`
  return !q ? '' : q.waiting ? (who ? `The table is waiting for ${who} to choose.` : 'The table is waiting for another player to answer a question.') : 'A question is waiting: answer it first.';
}

// The note over the die while beats play and the player's controls skip instead of acting (`pace: wait`). `who` is the turn the last beat started.
export function playingWords(S, who) {
  const turn = who?.unseen ? (S?.settings?.unseenTurns === 'quiet' ? '' : 'Something moves unseen') : who?.name ? (who.acts ? `${who.name} acts` : `${who.name}'s turn`) : '';
  return { text: `${turn || 'Playing'} · tap to hurry`, label: `Playing${turn ? `: ${turn}` : ''}. Tap to hurry` };
}

// #1907: a Skip has been pressed and the run of monsters' turns is being shown at once. The note is no button then (there is nothing left to skip to); it says what is going on for the
// seconds the run may still take. `who` is the turn as `playingWords` has it: a turn the viewer sees nobody take, at a table that says nothing of one, is not named either ("Skipping ahead").
export function skippingWords(S, who) {
  const text = who?.unseen && S?.settings?.unseenTurns === 'quiet' ? 'Skipping ahead' : "Skipping the monsters' turns";
  return { text, label: text };
}

// #1907: the log line of a lasting effect that ended (`effectEnd`, rules/durations.js `endEffect`; the engine's event is as it was). An effect that ended because it is spent or its time is up reads as a plain
// sentence ("Shield has run out."), not "Shield ends: nothing is left of it."; any other reason is told as it was.
export const RUN_OUT = new Set(['nothing is left of it', 'its time ran out']);
export const effectEndWords = (ev) => (RUN_OUT.has(ev?.why) ? `${ev.name} has run out.` : `${ev?.name} ends: ${ev?.why}.`);

// What the turn timer is, said the first time it shows on a device (#1819).
export const TIMER_WHY = 'Counts up so the table can see who is thinking. Nothing happens when it gets long.';
export const TIMER_PREF = 'hextable.turnTimer', TIMER_TOLD = 'hextable.turnTimerTold';

// A turn that has gone long. `ms` is how long this device has seen it go on; `mine` says whether the viewer plays the creature. Returns { text, nudge } or null.
// Nothing before SLOW_MS; the viewer's own turn also says what to do, and from NUDGE_MS on it is a nudge. A player (`dm` false) waiting on a turn the DM runs (a
// foe's, one nobody is sent, or a hero nobody has claimed) is told it is the DM the table waits for (#2085).
export function slowTurnWords(S, ms, mine = () => false, { dm = true } = {}) {
  const enc = S?.encounter;
  if (!enc || enc.between || S.prompt || !(ms >= SLOW_MS)) return null;
  const who = whoseTurn(S);
  if (!who) return null;
  const own = !who.unseen && mine(S.entities[who.id]);
  const t = clockWords(ms);
  const wait = !dm && !own && dmRuns(S, who) ? 'Waiting for the DM · ' : '';
  if (who.unseen) return S?.settings?.unseenTurns === 'quiet' ? null : { text: `${wait}Something moves unseen · ${t}`, nudge: false };
  if (!own) return { text: `${wait}${who.name}'s turn · ${t}`, nudge: false };
  return ms >= NUDGE_MS ? { text: `Still your turn, ${who.name} · ${t} · End turn is beside the die`, nudge: true } : { text: `Your turn, ${who.name} · ${t}`, nudge: false };
}

// Is the turn one the DM moves? A companion is its master's player's, and a hero somebody has claimed is theirs. While a party member holds a Dominate spell a foe's turn may be
// that player's, and the others are sent neither which foe it holds nor when it is commanded, so no foe's turn is said to be waiting for the DM then.
const dominating = (S) => (S.effects ?? []).some((f) => String(f.spell).startsWith('dominate-') && S.entities[f.source]?.side === 'party');
const dmRuns = (S, who) => { const e = who.unseen ? null : S.entities[who.id]; return !e || (!e.bond && (e.side === 'party' ? !e.owner : !dominating(S))); };

// #2418: the DM has no connection (the server says so, transport.js `dmAway`) and the turn waits for them: their screen plays the foes, runs an unclaimed hero, a stand-in and a companion that acts by itself, and answers
// the pause between two turns and their own creatures' questions. A player's words then, else '': their own turn goes on as it did.
export const DM_AWAY_WORDS = 'The DM is away. The fight goes on when they are back.';
export function dmAwayWords(S) {
  const enc = S?.encounter;
  if (!enc) return '';
  const held = (e) => !e || dmRuns(S, { id: e.id }) || ((e.kind === 'pc' || (e.bond && e.side === 'party')) && autoPlays(S, e.id));
  if (enc.between) return DM_AWAY_WORDS;
  if (S.prompt) return S.prompt.waiting && S.entities[S.prompt.who] && held(S.entities[S.prompt.who]) ? DM_AWAY_WORDS : '';
  const who = whoseTurn(S);
  return who && held(who.unseen ? null : S.entities[who.id]) ? DM_AWAY_WORDS : '';
}

// The clock of a turn: how long this device has seen the same turn go on. A turn joined in the middle counts from the joining (nothing earlier is known).
export function createTurnClock(now = () => Date.now()) {
  let key = null, since = 0;
  return {
    see(S) {
      const enc = S?.encounter, k = enc && !enc.between ? `${enc.id ?? ''}/${enc.round}/${enc.turn}/${enc.order?.[enc.turn]?.id ?? ''}` : null;
      if (k !== key) { key = k; since = now(); }
      return k === null ? 0 : now() - since;
    },
    reset() { key = null; since = 0; },
  };
}

// The words of the turns the engine passes over by itself (`awayTurn`; the view sends them for a party creature only, as it does `away` and `back`).
// `standIn` has its line in app.js. null for a kind this does not word.
export function awayTurnWords(ev, n) {
  const who = n(ev.id);
  if (ev.how === 'hold') return [`${who} is away: ${who}'s turn is held, to be taken later this round.`];
  if (ev.how === 'dodge') return [`${who} is away: ${who}'s turn passes with the Dodge action.`];
  if (ev.how === 'resumed') return [`${who} takes the turn that was set aside.`];
  return null;
}
export function turnMovedWords(ev, n) {
  if (ev.type !== 'turnMoved') return null;
  const who = n(ev.id);
  return ev.to === 'next' ? [`${who}'s held turn comes next.`] : ev.to === 'end' ? [`${who}'s turn moves to the end of the round.`] : null;
}

// What a foe's health band says, when it changes: "Goblin Warrior 1: Bloodied". The band is the engine's own word (`health`); a creature sent without it is read
// from its numbers the way the bar is (three-build.js barFor), and one with neither says nothing. `dm` adds the numbers the DM is sent.
export function bandOf(e) {
  if (e.health) return e.health;
  if (e.dead) return 'dead';
  if (typeof e.hp !== 'number') return null;
  return typeof e.maxHp === 'number' && e.maxHp > 0 ? (e.hp <= 0 ? 'down' : e.hp <= e.maxHp / 2 ? 'bloodied' : 'healthy') : e.hp > 0 ? 'healthy' : 'down';
}
export function bandChanges(S, seen, { dm = false } = {}) {
  const out = [];
  const hidden = !dm && S?.settings?.foeHealth === 'hidden';
  for (const e of Object.values(S?.entities ?? {})) {
    if (e.side === 'party' || e.kind === 'pc' || e.hidden) { seen.delete(e.id); continue; }
    const w = hidden ? null : bandOf(e);
    const was = seen.get(e.id);
    if (w) seen.set(e.id, w); else seen.delete(e.id);
    if (w && was !== undefined && was !== w && BAND[w]) out.push(`${shownName(S, e)}: ${BAND[w]}${dm && typeof e.maxHp === 'number' ? ` (${e.hp} / ${e.maxHp} HP)` : ''}`);
  }
  return out;
}

// The lobby's line for someone waiting to be let in (homebrew.md, Decision 5): how many packs the table uses, and nothing of them. '' for none.
export function homebrewLine(n) {
  return Number.isInteger(n) && n > 0 ? `This table uses homebrew: ${n} ${n === 1 ? 'pack' : 'packs'}` : '';
}

// #2276: what a player reads over the die while a hero of theirs is set aside in a fight, and who can bring them back: { id, back, text } (`back`: the player may do it themselves, a break of
// their own, which is said first) or null. A break only asked for is not one yet.
export function awayNote(S, mine = () => false) {
  if (!S?.encounter) return null;
  const aside = Object.values(S.entities ?? {}).filter((e) => e.kind === 'pc' && !e.dead && e.away && !e.away.asked && mine(e));
  const e = aside.find((x) => x.away.by === 'player') ?? aside[0];
  if (!e) return null;
  const n = shownName(S, e), own = e.away.by === 'player';
  return { id: e.id, back: own, text: own ? `${n} is set aside` : `${n} is set aside \u00b7 only the DM can bring them back` };
}

// ---------- the page ----------

// ctx: { state(), isDM(), mine(e), plays(e), skip(), sheet() (opens the sheet of the creature up: the nudge's tap), note (the element of the health note, #hp-note), now(), said() (the words `noteWords` gives, drawn when nothing else is),
// mine(e) (the viewer's own creature; the DM has none here), back(id) ("I'm back"), dmAway() (a player's: the DM has no connection) }
export function initWaiting(ctx) {
  const now = ctx.now ?? (() => Date.now());
  const clock = createTurnClock(now);
  const seen = new Map();
  let who = null, turn = null, on = false, hurried = false, hpTimer = 0, first = true, awayId = null;
  const el = document.createElement('button');
  el.type = 'button'; el.id = 'wait-note'; el.hidden = true;
  el.addEventListener('click', () => { if (el.classList.contains('skip')) ctx.skip(); else if (el.classList.contains('nudge')) ctx.sheet?.(); else if (el.classList.contains('imback')) ctx.back?.(awayId); });      // #2020: a tap on the nudge opens the sheet, where End turn is outlined
  const whyEl = document.createElement('p');
  whyEl.id = 'wait-why'; whyEl.hidden = true; whyEl.textContent = TIMER_WHY; whyEl.setAttribute('role', 'note');
  document.body.append(el, whyEl);
  const chip = document.getElementById('pace-wait');
  const timerOn = () => { try { return ctx.prefs?.get(TIMER_PREF) !== false; } catch { return true; } };      // Settings: this device only
  let explained = false, explaining = false;
  try { explained = ctx.prefs?.get(TIMER_TOLD) === true; } catch { /* no storage */ }

  function render() {
    const S = ctx.state();
    if (!S) { el.hidden = true; whyEl.hidden = true; return; }
    let text = '', cls = '', label = '', go = false, why = '';
    if (!S.encounter) turn = null;
    // #1873: a run of foe turns offers the skip between its beats too, when no beat has named the turn yet: the turn in play is then named
    if (hurried) { const p = skippingWords(S, who ?? turn ?? whoseTurn(S)); text = p.text; label = p.label; }      // #1907: a hurry is on: said, and no button
    else if (on) { const p = playingWords(S, who ?? turn ?? whoseTurn(S)); text = p.text; label = p.label; go = true; }
    else {
      const ms = clock.see(S), slow = timerOn() ? slowTurnWords(S, ms, ctx.plays, { dm: ctx.isDM() }) : null;
      const away = ctx.isDM() || !ctx.mine ? null : awayNote(S, ctx.mine);      // #2276: said before the timer and the words of a wait
      if (away) {
        awayId = away.id; cls = away.back ? 'imback' : '';
        text = away.back ? `${away.text} \u00b7 I\u2019m back` : away.text; label = away.back ? `${away.text}. I\u2019m back` : text;
      } else if (ctx.dmAway?.() && dmAwayWords(S)) { explaining = false; text = dmAwayWords(S); label = text; }       // #2418
      else if (slow) {
        text = slow.text; cls = slow.nudge ? 'nudge' : ''; label = slow.text;
        // The first time it shows on this device it says what it is, for as long as it stays up; it is not said again.
        if (!explained) { explaining = true; explained = true; try { ctx.prefs?.set(TIMER_TOLD, true); } catch { /* no storage: said once this visit */ } }
        if (explaining) { why = TIMER_WHY; label = `${slow.text}. ${TIMER_WHY}`; }
      } else { explaining = false; text = ctx.said?.() ?? ''; label = text; }      // #2020: with no timer to show, the words of a wait
    }
    if (chip) chip.setAttribute('aria-label', on ? label : 'Playing: tap to hurry');
    el.hidden = !text;
    el.classList.toggle('nudge', cls === 'nudge');
    el.classList.toggle('skip', go);
    el.classList.toggle('imback', cls === 'imback');
    el.disabled = !(go || cls === 'nudge' || cls === 'imback');                    // the playing note skips on a tap, the nudge opens the sheet; the rest is words
    if (text && el.textContent !== text) el.textContent = text;
    if (text) el.setAttribute('aria-label', label || text);
    whyEl.hidden = !(text && why);                    // what the timer is, in a line of its own above it: the first time it shows on this device
    document.body.classList.toggle('turn-nudge', cls === 'nudge');
  }

  // A foe's band said aloud for three seconds beside the die, in the place the health note of one's own character uses.
  function bands() {
    const S = ctx.state();
    if (!S) return;
    const said = bandChanges(S, seen, { dm: ctx.isDM() });
    if (first) { first = false; return; }          // the first look is not news
    const note = ctx.note;
    if (!said.length || !note) return;
    note.textContent = said.slice(0, 2).join(' · ') + (said.length > 2 ? ` · +${said.length - 2}` : '');
    note.hidden = false; note.classList.add('bad', 'foe');
    clearTimeout(hpTimer); hpTimer = setTimeout(() => { note.hidden = true; note.classList.remove('bad', 'foe'); }, 3000);
  }

  setInterval(render, 1000);
  return {
    // The playing state of the timeline changed (app.js syncPlaying). The turn is forgotten when the beats end.
    // #1907: `skipping` says a Skip's hurry is on (pace.js `hurrying`, not held by a question): the note then says so and is no button.
    playing(v, skipping = false) { if (v !== on || skipping !== hurried) { on = v; hurried = skipping; if (!v) who = null; render(); } },      // `turn` outlives a run of beats: a monster's turn begins in one update and is played in the next
    // One event plays: a turn beginning names whose turn the note is about.
    beat(ev) {
      if (ev?.type === 'turn') { const S = ctx.state(); who = turn = ev.someone ? { unseen: true } : S?.entities?.[ev.id] ? { id: ev.id, name: shownName(S, S.entities[ev.id]) } : null; render(); }
      else if (ev?.type === 'undone' || ev?.type === 'redone') { clock.reset(); turn = null; }
      else if (!who && !turn && on) {          // beats of a turn that began before this run: the creature that acts is named until the turn's own beat comes
        const S = ctx.state(), id = typeof ev?.actor === 'string' ? ev.actor : ev?.type === 'moved' || ev?.type === 'move' ? ev.id : null;
        if (id && S?.entities?.[id] && S.entities[id].side !== 'party') { who = { id, name: shownName(S, S.entities[id]), acts: true }; render(); }
      }
    },
    refresh() { render(); bands(); },
    line: (tl) => turnLineWords(ctx.state(), tl),
    fresh() { on = false; hurried = false; who = null; turn = null; explaining = false; clock.reset(); seen.clear(); first = true; el.hidden = true; whyEl.hidden = true; document.body.classList.remove('turn-nudge'); },
    current: () => { const S = ctx.state(); return S?.encounter ? current(S) : null; },
  };
}
