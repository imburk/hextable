// Outside dice (docs/specs/outside-dice.md, stage O3): the card a person types the faces of their own dice on, the DM's side of it, the control that chooses which rolls are
// theirs, and the words that mark a roll as entered from outside (the turn order, the log, the dice on screen).
//
// It decides nothing. A tap sends one of the engine's own actions through `act` and the engine judges it; a refusal is shown in its words:
//   { type: 'roll', prompt, faces, from }      the faces, never a total
//   { type: 'roll', prompt, game: true }       "Use the game's dice"
//   { type: 'diceOk', prompt, take }           the DM's word under `outsideCheck: 'dm'`
//   { type: 'diceFrom', actor, kinds }         which rolls a creature's controller makes
// What it is drawn from is what the viewer was sent: a player's `state.prompt` (`kind: 'dice'`), the DM's `state.pending.ask`. No die the game set aside is in either, and no
// picture or word here calls an entered face checked. Every name is set as text (`esc`).
import { esc } from './esc.js';
import { ownerOf } from './shared/engine.js';

// A die with its faces showing as dots: the mark of a roll made at the table. Drawn, so that it does not hang on a phone's fonts.
export const DIE_ICON = '<svg class="di-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="5" cy="5" r="1.4" fill="currentColor"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><circle cx="11" cy="11" r="1.4" fill="currentColor"/></svg>';

// The kinds of roll (rules engine/shared.js DICE_KINDS), as a mark says them and as the control asks them. `ASKED` are the kinds the engine asks for today (stage O1a: a roll in the
// creature's own action); saving throws, Death Saving Throws and initiative are still the game's, and are not offered until they are asked.
export const KIND_WORDS = { attack: 'attacks', damage: 'damage', save: 'saves', death: 'death saves', check: 'checks', initiative: 'initiative', heal: 'healing', extra: 'extra dice' };
export const ASKED = [['attack', 'Attack rolls'], ['damage', 'Damage'], ['check', 'Ability checks (skills, Search, Hide)'], ['heal', 'Healing and Hit Dice'], ['extra', 'Extra dice (Bless, Bane)']];
export const kindsWords = (kinds = []) => kinds.map((k) => KIND_WORDS[k] ?? k).join(', ');
export const outsideOn = (settings) => settings?.outsideDice === 'players' || settings?.outsideDice === 'everyone';
export const JOIN_LINE = 'This table lets you roll your own dice. Rolls you enter are marked in the log.';

// The kinds this creature's controller rolls now: none while the table's rule is off (the choice sleeps), or for a creature of the DM's unless the rule is `everyone`.
export function rollsOwn(S, e) {
  if (!outsideOn(S?.settings) || !e || e.object || !Array.isArray(e.dice?.kinds)) return [];
  return ownerOf(S, e) || S.settings.outsideDice === 'everyone' ? e.dice.kinds : [];
}

// The mark of a roll event's `outside`: how its faces were got, or why the game's dice stand. The source is the sender's claim, and is said as one.
export function rolledWords(o) {
  if (!o) return '';
  if (o.lapsed) return 'the wait ran out: the game\'s dice';
  if (o.took) return o.took === 'dm' ? 'the DM used the game\'s dice' : 'took the game\'s dice';
  const from = String(o.from ?? '');
  if (from.startsWith('roller:')) return `rolled outside, from ${from.slice(7)}`;
  const how = { typed: 'typed', dm: 'typed by the DM', camera: 'read by camera', bluetooth: 'from a Bluetooth die', pixels: 'from a Pixels die' }[from];
  return how ? `rolled at the table, ${how}` : 'rolled outside';
}
export const rolledHTML = (o) => (o ? ` <span class="di-mark">${DIE_ICON}${esc(rolledWords(o))}</span>` : '');

// The log's line for the dice events that have no roll of their own to carry a mark, or null. (Kept apart from app.js `words`, whose line kinds the feedback report classifies.)
export function diceLine(ev, name) {
  if (ev?.type === 'diceFrom') return ev.kinds?.length ? `${name(ev.id)} rolls their own dice: ${kindsWords(ev.kinds)}.` : `${name(ev.id)} leaves the dice to the game.`;
  if (ev?.type === 'diceAnswered') return ev.held ? `${name(ev.id)}'s dice wait for the DM.` : null;
  if (ev?.type === 'diceLapsed') return ev.how === 'dm' ? `${name(ev.id)}'s wait ran out: the DM decides the roll.` : `${name(ev.id)}'s wait ran out: the game rolls.`;
  return null;
}

// ---------- what is asked ----------
// One slot to a die, in the order of `parts`, which is the order `faces` are sent in.
export const dieSlots = (parts = []) => parts.flatMap((p, part) => Array.from({ length: p.n }, (_, i) => ({ sides: p.sides, part, i, n: p.n, ...(p.name ? { name: p.name } : {}), neg: !!p.neg })));
export const rangeWords = (sides) => `A d${sides} shows 1 to ${sides}.`;
const paired = (q, p, i) => i === 0 && !!q.keep && p.sides === 20 && p.n === 2;
const signedWords = (n) => `${n < 0 ? '-' : '+'} ${Math.abs(n)}`;
export function rollWords(q) {
  const bits = (q.parts ?? []).map((p, i) => {
    const dice = paired(q, p, i) ? `1d20 with ${q.keep === 'high' ? 'Advantage (two d20s, the higher counts)' : 'Disadvantage (two d20s, the lower counts)'}` : `${p.n}d${p.sides}${p.name ? ` (${p.name})` : ''}`;
    return `${p.neg ? '- ' : i ? '+ ' : ''}${dice}`;
  });
  return `Roll ${bits.join(' ')}${q.bonus ? ` ${signedWords(q.bonus)}` : ''}.${q.crit ? ' Critical hit: the dice are doubled.' : ''}`;
}
// #2244: what the faces sent come to, and for an attack what against: the DM who accepts a roll may know both. The AC is the creature's own; cover is the engine's to count.
export function totalWords(q, against) {
  let i = 0, total = q.bonus ?? 0;
  for (const [k, p] of (q.parts ?? []).entries()) {
    const faces = q.answer.faces.slice(i, i += p.n);
    total += (p.neg ? -1 : 1) * (paired(q, p, k) ? Math[q.keep === 'high' ? 'max' : 'min'](...faces) : faces.reduce((a, b) => a + b, 0));
  }
  return `Total ${total}${against ? ` against ${against.name}, AC ${against.ac} (cover not counted)` : ''}.`;
}
export const bonusWords = (q) => (q.bonus ? `The game ${q.bonus < 0 ? `takes off ${-q.bonus}` : `adds +${q.bonus}`} itself. Enter only what the dice show.` : 'Enter only what the dice show. The game does the sums.');
export const partCaption = (q, p, i) => (paired(q, p, i) ? `two d20s, the ${q.keep === 'high' ? 'higher' : 'lower'} counts` : `${p.n}d${p.sides}${p.name ? ` ${p.name}` : ''}${p.neg ? ' (taken off)' : ''}`);
// The pad's keys for a die: one key to a face, so a die is one tap. A larger die (a d100) is typed digit by digit: null.
export const faceKeys = (sides) => (sides <= 20 ? Array.from({ length: sides }, (_, i) => i + 1) : null);

// The faces being entered. A face goes to the die the hand is on and moves on to the next empty one; `pick` puts the hand back on a die to put it right. `digit` takes a keyboard's
// digits (or a d100's pad): a number that no further digit could keep within the die is taken at once, another waits for `commit`. A d10's 0 is ten.
export function createEntry(slots) {
  const values = slots.map(() => null);
  let at = 0, typed = '', error = '';
  const onward = () => { for (let k = 1; k <= values.length; k++) { const i = (at + k) % values.length; if (values[i] === null) return i; } return at; };
  const press = (face) => {
    typed = '';
    const sides = slots[at]?.sides;
    if (!Number.isInteger(face) || face < 1 || face > sides) { error = rangeWords(sides); return false; }
    error = ''; values[at] = face; at = onward();
    return true;
  };
  return {
    slots, values,
    get at() { return at; }, get typed() { return typed; }, get error() { return error; },
    press,
    digit(d) {
      const sides = slots[at]?.sides;
      if (sides === 10 && !typed && d === 0) return press(10);
      typed += String(d);
      const n = Number(typed);
      if (n < 1 || n > sides) return press(n);
      return n * 10 > sides ? press(n) : true;
    },
    commit() { return typed ? press(Number(typed)) : false; },
    erase() {
      error = '';
      if (typed) { typed = ''; return; }
      if (values[at] === null && values.length > 1) at = (at + values.length - 1) % values.length;
      values[at] = null;
    },
    pick(i) { if (i >= 0 && i < values.length) { at = i; typed = ''; error = ''; } },
    full: () => values.length > 0 && values.every((v) => v !== null),
  };
}

// Seconds left of the wait, from the server's `diceClock` frame (stage O2: `{ n, left, wait }`, whole seconds) and when it came, or null: with none for this question, and on a
// question that is no longer open (entered, the DM's to decide), no countdown is drawn. There is no "stopped" frame: the question's own state ends it. Solo has no clock at all.
export function secondsLeft(frame, q, now = Date.now()) {
  if (!q || !frame || frame.n !== q.n || !Number.isFinite(frame.left) || q.sent || q.dm || q.answer || q.to === 'dm') return null;
  return Math.max(0, Math.ceil(frame.left - Math.floor((now - frame.at) / 1000)));
}
export const clockWords = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// What the DM's Undo takes back while a question for dice waits (rules history.js): dice a player sent and the DM has not accepted are taken back alone; after an earlier
// roll of the same action it is that roll; otherwise (the first roll, or a choice made since, as a smite) it is the whole action. #2244.
const ACTION_WORDS = { attack: 'attack', cast: 'spell', check: 'check', search: 'search', hide: 'hiding', move: 'move' };
export function takesBack(pending, askedAgain) {
  if (askedAgain) return 'Undo "Ask again"';
  if (pending?.ask?.answer) return 'Take back what was sent';
  if (pending?.answers?.at(-1)?.dice) return 'Take back the last roll';
  return `Take back the whole ${ACTION_WORDS[pending?.action?.type] ?? 'action'}`;
}

// ---------- the control: which rolls a creature's controller makes (on the character's sheet) ----------
// `mine`: the viewer plays it. Nothing while the table's rule is off. Another's creature says only whose numbers are its own.
export function diceFromHTML(S, e, { mine = false, dm = false } = {}) {
  if (!outsideOn(S?.settings) || !e || e.object || (!ownerOf(S, e) && S.settings.outsideDice !== 'everyone')) return '';
  const kinds = e.dice?.kinds ?? [];
  if (!mine && !dm) return kinds.length ? `<p class="note di-own">${DIE_ICON}Rolls own dice: ${esc(kindsWords(kinds))}.</p>` : '';
  return `<section id="sheet-dice"><h3>${mine ? 'Roll my own dice' : 'Own dice'}</h3>
    <p class="note">${esc(JOIN_LINE)}</p>
    <p class="note">${mine ? 'Tick what you roll yourself: the game asks you what the dice show.' : 'Tick what is rolled by hand for this creature.'} The game rolls the rest.</p>
    ${ASKED.map(([k, words]) => `<label class="check di-kind"><input type="checkbox" data-dice-kind="${k}"${kinds.includes(k) ? ' checked' : ''}> ${esc(words)}</label>`).join('')}
    <p class="note">Saving throws, Death Saving Throws and initiative are rolled by the game for now.</p></section>`;
}
// The ticks send the whole choice (a kind with no box here is kept as it was). A tap the table did not take (beats still playing) is put back.
export function bindDiceFrom(root, e, act) {
  const boxes = [...(root?.querySelectorAll('[data-dice-kind]') ?? [])];
  for (const box of boxes) box.onchange = () => {
    const kept = (e.dice?.kinds ?? []).filter((k) => !boxes.some((b) => b.dataset.diceKind === k));
    if (!act({ type: 'diceFrom', actor: e.id, kinds: [...kept, ...boxes.filter((b) => b.checked).map((b) => b.dataset.diceKind)] })) box.checked = !box.checked;
  };
}

// ---------- the card ----------
// Is a refusal the table's answer to something this card sends (`roll`, `diceOk`)? Their own words (engine.js) and the ones for any action that failed. Anything else refused while
// an answer is on its way (a tap on the map, talk) is not about the dice: it neither gives Send back nor shows on the card. A solo table answers inside `act`, so nothing is guessed there.
const DICE_REFUSAL = /^(No roll is waiting for dice\.|No such creature\.|That question has already been answered\.|.+ isn't yours to control\.|The DM will decide this roll\.|Your dice are sent|The count of rolls|Send the faces rolled|This roll needs \d+ (die|dice)|A d\d+ shows|Say where the dice came from|Only the DM (enters dice|accepts or refuses)|No dice have been sent|Say what to do with the roll|The (table|game) couldn't make sense of that action\.|That could not be done: the table could not settle it|.+ in one action, which is more than the engine allows|The world is still being read)/;
export const diceRefusal = (msg) => DICE_REFUSAL.test(String(msg));

const ARM_MS = 600;       // a tap meant for the map, a moment before the question came, must not answer it
const GUARD_MS = 600;     // and a tap meant for the card, a moment after it went, must not reach the map
const TYPE_MS = 900;      // a typed digit that could still grow ("1" on a d20) is taken after this

// ctx: act(a) (truthy when sent), state(), isDM(), solo(), name(id), line(event) (the log's words for it), undo(), told(words) (a toast), deskForm (reactionprompt.js), links(),
// bring(id, px) (show a creature in the map above the card; bring(null) lets it go), hush() (put away a toast that would stand over the card).
export function initDiceIn(ctx) {
  const { act, state, isDM } = ctx;
  const box = document.createElement('div');
  box.id = 'di'; box.hidden = true;
  document.body.append(box);
  let key = '', entryKey = '', entry = null, form = '', opened = '', sent = false, error = '', armedAt = 0, broughtFor = '', marked = false, typeTimer = 0, frame = null;      // frame: the last `diceClock` the server sent, and when
  let gone = '';      // a question whose dice are on their way: the answer has arrived and the screen still shows the state before it
  const again = new Set();      // the questions the DM asked to have rolled again
  let sending = false, guard = null, guardTimer = 0;
  let folded = '';      // #2430: the question whose card the person put down into a line, to look at their sheet, the log or the menu
  // #2244: the DM's Undo, as a player's screen can tell it: often no event comes with it. An earlier question is back (a lower number), or the card's question went unanswered
  // with nothing in the update to say why (an answer, a lapse or a rewind says so). `askedN` is the number of the question on the card, `takenN` of the one that came back.
  let explained = false, askedN = null, takenN = null;
  const unhold = () => { clearTimeout(guardTimer); guard?.remove(); guard = null; };
  // The card is about to go from under a finger (answered, the DM answered, a lapse, the next question's smaller pad): for a moment a tap where it stood goes nowhere.
  function hold() {
    const r = box.hidden ? null : box.querySelector('.di-card')?.getBoundingClientRect();
    if (!r?.height) return;
    unhold();
    guard = document.createElement('div'); guard.id = 'di-guard';
    Object.assign(guard.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    document.body.append(guard);
    guardTimer = setTimeout(unhold, GUARD_MS);
  }
  const keyOf = (q) => JSON.stringify([!!q.desk, q.n, q.roller, q.label, q.parts ?? null]);

  function question() {
    const S = state();
    if (!S) return null;
    if (isDM()) { const p = S.pending; return p?.ask?.kind === 'dice' ? { ...p.ask, n: p.n, desk: true, action: p.action } : null; }
    const q = S.prompt;
    return q && !q.waiting && q.kind === 'dice' ? q : null;
  }
  const who = (q) => ctx.name?.(q.roller) ?? 'Someone';
  const ownerNow = (q) => { const S = state(); return ownerOf(S, S?.entities?.[q.roller]); };
  function formOf(q, k) {
    if (!q.desk) return q.dm ? 'handed' : q.sent ? 'sent' : folded === k ? 'fold' : 'pad';
    if (q.answer) return 'check';
    if (folded === k) return 'fold';
    return q.to !== 'dm' && !ctx.solo?.() && ctx.deskForm?.(q, true, opened === k, ownerNow(q), ctx.links?.()) === 'bar' ? 'bar' : 'pad';
  }

  function send(msg) {
    if (sent || performance.now() < armedAt) return;
    // Marked sent before it goes: a solo table applies it inside `act`, and the card drawn there (the damage after an attack) is the next question's, not yet sent.
    sent = true; error = ''; sending = true;
    let out = false;
    try { out = act(msg); } finally { sending = false; if (!out) sent = false; }       // dropped (the beats are playing) or offline: the faces stay, and the tap can be made again
    draw(true);
  }
  function sendFaces() {
    const q = question(); if (!q || !entry?.full()) return;
    send({ type: 'roll', prompt: q.n, faces: [...entry.values], from: q.desk && !ctx.solo?.() && ownerNow(q) ? 'dm' : 'typed' });      // `dm`: typed for a player by the DM
  }

  const timeHTML = () => {
    const left = ctx.solo?.() || state()?.settings?.outsideWait === 0 ? null : secondsLeft(frame, question());
    return left === null ? '' : `${clockWords(left)} left`;
  };
  const head = (q) => `<div class="di-head"><h2 id="di-title">${esc(who(q))}: ${esc(q.label)}</h2><span class="di-time" role="timer">${timeHTML()}</span>${form === 'pad' ? '<button type="button" class="di-look" data-do="fold">Look</button>' : ''}</div>`;
  const card = (cls, q, body, foot) => `<div class="di-card ${cls}" role="alertdialog" aria-modal="false" aria-labelledby="di-title" aria-describedby="di-why">${head(q)}<div class="di-body">${body}</div>
    <div class="di-foot"><p class="di-err" role="alert"${error || entry?.error ? '' : ' hidden'}>${esc(entry?.error || error)}</p>${foot}</div></div>`;
  const undoButton = (q) => (q.desk ? `<button type="button" class="di-undo" data-do="undo">${esc(takesBack(state()?.pending, again.has(q.n) && !q.answer))}</button>` : '');
  const bar = (words, buttons = '') => `<div class="di-bar" role="status"><span class="di-bar-text">${esc(words)}</span><span class="di-time" role="timer">${timeHTML()}</span>${buttons}</div>`;

  // What the action had done before this roll, in the log's own words: the last two lines that say something.
  function soFar(q) {
    const lines = (Array.isArray(q.sofar) ? q.sofar : []).filter((ev) => !String(ev.type).startsWith('dice')).map((ev) => ctx.line?.(ev)).filter(Boolean).slice(-2);
    return lines.length ? `<p class="di-sofar">${lines.map(esc).join(' ')}</p>` : '';
  }
  function slotsHTML(q) {
    const many = entry.slots.length;
    return `<div class="di-slots">${q.parts.map((p, part) => `<div class="di-part"><span class="di-cap">${esc(partCaption(q, p, part))}</span><span class="di-boxes">${entry.slots.map((s, i) => {
      if (s.part !== part) return '';
      const v = entry.values[i], typing = i === entry.at && entry.typed;
      return `<button type="button" class="di-slot${v === null && !typing ? ' di-empty' : ''}" data-slot="${i}" aria-pressed="${i === entry.at}" aria-label="Die ${i + 1} of ${many}, d${s.sides}${s.name ? ` ${esc(s.name)}` : ''}: ${v ?? 'not entered'}">${typing ? `${esc(entry.typed)}_` : v ?? `d${s.sides}`}</button>`;
    }).join('')}</span></div>`).join('')}</div>`;
  }
  function padHTML() {
    const sides = entry.slots[entry.at].sides, keys = faceKeys(sides);
    if (!keys) return `<div class="di-pad di-digits" role="group" aria-label="Digits for a d${sides}">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => `<button type="button" data-digit="${d}">${d}</button>`).join('')}<button type="button" data-do="ok">OK</button></div>`;
    const cols = keys.length <= 6 ? keys.length : keys.length === 8 ? 4 : keys.length === 12 ? 6 : 5;
    return `<div class="di-pad" role="group" aria-label="The face of the d${sides}" style="--cols:${cols}">${keys.map((f) => `<button type="button" data-face="${f}"${sent ? ' disabled' : ''}>${f}${sides === 10 && f === 10 ? '<small>(0)</small>' : ''}</button>`).join('')}</div>`;
  }

  function html(q) {
    if (form === 'sent') return bar('Sent. The DM is looking at your dice.');
    if (form === 'handed') return bar(`The DM will decide this roll: ${q.label}.`);
    if (form === 'fold') return bar(`Your dice are still wanted: ${q.label}.`, '<button type="button" class="di-bar-open" data-do="unfold">Back to the roll</button>');
    if (form === 'bar') return bar(`${who(q)} is rolling ${rollWords(q).replace(/^Roll /, '').replace(/\..*$/, '')}: ${q.label}.`, `${undoButton(q).replace('di-undo', 'di-bar-undo')}<button type="button" class="di-bar-open" data-do="open">Answer for them</button>`);
    if (form === 'check') {
      const faces = dieSlots(q.parts).map((s, i) => `<span class="di-sent"><small>d${s.sides}${s.name ? ` ${esc(s.name)}` : ''}${s.neg ? ' (taken off)' : ''}</small><b>${esc(q.answer.faces[i])}</b></span>`).join('');
      return card('di-check', q, `<p id="di-why" class="di-why">${esc(rollWords(q))}</p>${soFar(q)}
        <p class="di-note">Sent, ${esc(rolledWords({ from: q.answer.from }))}:</p><div class="di-faces">${faces}</div><p class="di-total">${esc(totalWords(q, q.rollKind === 'attack' && q.against ? ctx.against?.(q.against) : null))}</p>`,
      `<button type="button" class="di-main" data-do="accept"${sent ? ' disabled' : ''}>Accept</button><div class="di-row"><button type="button" class="di-redo" data-do="again"${sent ? ' disabled' : ''}>Ask again<small>a wrong die</small></button><button type="button" data-do="game"${sent ? ' disabled' : ''}>Use the game's dice</button></div>${undoButton(q)}`);
    }
    const desk = q.desk ? `<p class="di-note">${ctx.solo?.() ? '' : esc(ownerNow(q) ? `You are answering for ${who(q)}. Enter what their dice show.` : 'Only you see this question.')}</p>` : '';
    return card('di-entry', q, `<p id="di-why" class="di-why">${esc(rollWords(q))}</p>${q.desk ? '' : takenN === q.n ? '<p class="di-again">The DM took your roll back. Enter this one again.</p>' : again.has(q.n) ? '<p class="di-again">The DM asks you to roll again.</p>' : ''}${soFar(q)}${desk}
      ${slotsHTML(q)}<p class="di-bonus">${esc(bonusWords(q))}</p>${padHTML()}`,
    `<div class="di-row"><button type="button" class="di-game" data-do="game"${sent ? ' disabled' : ''}>Use the game's dice</button><button type="button" class="di-send di-main" data-do="send"${sent || !entry.full() ? ' disabled' : ''}>${sent ? 'Sent' : 'Send'}</button></div>${undoButton(q)}`);
  }

  // The body's marks say a question is over the map (keys, chips and cards stand aside), as the reaction card's do. Only marks this card put are taken off, and never from under a reaction card.
  function mark(up) {
    if (!up && !marked) return;
    marked = up;
    const other = document.getElementById('rp');
    if (!up && other && !other.hidden) return;
    document.body.classList.toggle('rp-open', up);
    document.body.classList.toggle('rp-compact', up);
  }
  // #2244: the DM's bar stands where the page's own question stands (the module's scene card, "Not yet"): how much of the foot it takes, for that card to stand above it.
  function barRoom() {
    const r = box.hidden || !isDM() ? null : box.querySelector('.di-bar')?.getBoundingClientRect?.();
    document.body.classList.toggle('di-barred', !!r);
    if (r) document.body.style?.setProperty('--di-bar-room', `${Math.round(innerHeight - r.top)}px`);
  }
  function close() {
    hold();
    box.hidden = true; box.textContent = ''; key = entryKey = form = ''; entry = null; sent = false; error = ''; clearTimeout(typeTimer);
    if (broughtFor) { broughtFor = ''; ctx.bring?.(null); }
    mark(false);
    barRoom();
  }

  // How much of the foot of the screen the card (and, on a phone, the dock under it) takes, so that the map's middle is the clear part above.
  const cardInset = () => { const c = box.querySelector('.di-card'); return c ? Math.max(0, Math.round(innerHeight - c.getBoundingClientRect().top)) + 8 : 0; };

  function draw(redraw) {
    const q = question();
    if (!q) {
      const taken = !!key && !isDM() && form === 'pad' && !sent && !explained;
      gone = ''; takenN = null; if (key) close();
      if (taken) ctx.told?.('The DM took your roll back.');
      return;
    }
    if (!q.desk && key && q.n < askedN && !explained) takenN = q.n;
    const k = keyOf(q);
    if (k === gone) return;
    const next = formOf(q, k), full = `${k}|${next}|${JSON.stringify(q.answer ?? null)}`;
    if (!redraw && full === key) { mark(!q.desk && form !== 'fold'); return; }
    if (full !== key) {
      hold();
      askedN = q.n; key = full; sent = false; error = '';
      armedAt = performance.now() + ARM_MS;
      // The faces typed are kept while the same question is asked; a question asked again (or opened from the bar) starts empty.
      if (next === 'pad' && (k !== entryKey || !entry)) entry = createEntry(dieSlots(q.parts));
      if (next !== 'pad' && next !== 'fold') entry = null;
      entryKey = k; form = next;
    }
    const was = document.activeElement?.closest?.('#di') ? document.activeElement.dataset : null;
    const scrolled = box.querySelector('.di-body')?.scrollTop ?? 0;
    box.hidden = false;
    box.className = [q.desk ? 'di-desk' : '', form === 'fold' ? 'di-folded' : ''].filter(Boolean).join(' ');
    box.innerHTML = html(q);
    const body = box.querySelector('.di-body'); if (body) body.scrollTop = scrolled;
    if (was) { const sel = ['face', 'slot', 'digit', 'do'].find((a) => was[a] !== undefined); if (sel) box.querySelector(`[data-${sel}="${CSS.escape(was[sel])}"]`)?.focus({ preventScroll: true }); }
    mark(!q.desk && form !== 'fold');
    barRoom();
    if (form !== 'bar' && form !== 'fold') ctx.hush?.();
    const at = q.against ?? q.roller, spot = `${k}|${form}`;
    if (form === 'pad' && spot !== broughtFor) { broughtFor = spot; ctx.bring?.(state()?.entities?.[at]?.pos ? at : q.roller, cardInset()); }
    if (form !== 'pad' && broughtFor) { broughtFor = ''; ctx.bring?.(null); }
  }

  const tick = () => { const t = frame && !box.hidden ? box.querySelector('.di-time') : null; if (t) t.textContent = timeHTML(); };
  setInterval(tick, 500);

  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'), q = question();
    if (!b || b.disabled || !q) return;
    const d = b.dataset;
    if (d.do === 'undo') { if (q.desk) ctx.undo?.(); return; }      // not armed: it answers nothing
    if (d.do === 'fold' || d.do === 'unfold') { folded = d.do === 'fold' ? keyOf(q) : ''; draw(true); ctx.refolded?.(); return; }      // it answers nothing; the clock runs on
    if (d.do === 'open') { opened = keyOf(q); draw(true); return; }
    if (performance.now() < armedAt) return;
    if (entry && !sent) {
      if (d.face !== undefined) { clearTimeout(typeTimer); error = ''; entry.press(Number(d.face)); draw(true); return; }
      if (d.digit !== undefined) { error = ''; entry.digit(Number(d.digit)); draw(true); return; }
      if (d.slot !== undefined) { entry.pick(Number(d.slot)); draw(true); return; }
      if (d.do === 'ok') { entry.commit(); draw(true); return; }
    }
    if (d.do === 'send') { sendFaces(); return; }
    if (d.do === 'game') { send(form === 'check' ? { type: 'diceOk', prompt: q.n, take: 'game' } : { type: 'roll', prompt: q.n, game: true }); return; }
    if (d.do === 'accept' || d.do === 'again') send({ type: 'diceOk', prompt: q.n, take: d.do });
  });
  // A keyboard types the faces too. The pad's digits and Enter are the card's while it asks, not the table's shortcuts; typing in a field is left alone.
  window.addEventListener('keydown', (ev) => {
    if (box.hidden || form !== 'pad' || !entry || sent || ev.ctrlKey || ev.metaKey || ev.altKey || ev.target?.closest?.('input, textarea, select')) return;
    clearTimeout(typeTimer);
    if (/^\d$/.test(ev.key)) { error = ''; entry.digit(Number(ev.key)); if (entry.typed) typeTimer = setTimeout(() => { entry?.commit(); draw(true); }, TYPE_MS); }
    else if (ev.key === 'Backspace' || ev.key === 'Delete') entry.erase();
    else if (ev.key === 'Enter') { if (entry.typed) entry.commit(); else if (ev.target?.closest?.('#di button')) return; else sendFaces(); }
    else return;
    ev.preventDefault(); ev.stopPropagation();
    draw(true);
  }, true);
  box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') ev.stopPropagation(); }, true);

  return {
    refresh: () => draw(false),
    clock(msg) { frame = { n: msg.n, left: msg.left, at: Date.now() }; tick(); },       // the server's word on the wait (stage O2); it may come before the question is drawn
    // The question is answered and its dice are about to be shown: the card stands out of their way, not until they have lain there.
    // (A table's transport may have patched the state in place already, so the question is taken from what the card holds, not from the state.)
    done() { if (!key) return; gone = entryKey; close(); },
    up: () => !box.hidden,
    folded: () => !box.hidden && form === 'fold',
    // The table refused what was sent (the engine's own words): shown on the card, and the answer can be made again.
    refused(msg) { if (box.hidden || !sent || !(sending || diceRefusal(msg))) return; sent = false; error = msg; draw(true); },
    // The link came back: what was sent may have gone down with it. The same question, if it still waits, can be answered again (a second answer to one that did arrive is refused).
    reconnected() { if (box.hidden || !sent) return; sent = false; error = ''; draw(true); },
    heard(events) { explained = !!events?.some((ev) => ev?.outside || ['diceAnswered', 'diceLapsed', 'rewound'].includes(ev?.type) || (ev?.type === 'diceAsked' && ev.again)); for (const ev of events ?? []) if (ev?.type === 'diceAsked' && ev.again) again.add(ev.n); },
    fresh() { folded = ''; opened = ''; gone = ''; frame = null; takenN = null; explained = false; again.clear(); close(); unhold(); },
  };
}
