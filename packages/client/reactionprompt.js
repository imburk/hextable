// The question a reaction asks (rules engine, "Asking in the moment"; packages/server/README.md, Reactions).
// When a player's standing instruction for a reaction is "ask", the engine pauses the action and the view says so:
//   the player asked:  state.prompt = { n, reactor, trigger, options: [{ reaction, name, slots?, ac? }], by?, attack?, total?, ac?, crit?, spell?, target? }
//   every other player: state.prompt = { waiting: true, who? } (`who`: the creature choosing, where they may be told), and nothing more
//   the DM:            state.pending = { n, action, ctx, answers, ask }, the whole record
// This file draws that and sends the answer, { type: 'react', prompt: n, take: reactionId | null, slot? }, through `act`.
// It decides nothing: what is offered, what it costs and whether the answer is allowed are the engine's; a refusal is shown as it came.
import { SPELLS } from './shared/content/index.js';
import { resistMax, RESISTANCE } from './legendary.js';
import { hitRows, reactionRows } from './reactionsheet.js';
import { reactionsOf } from './shared/reactions.js';
import { ownerOf } from './shared/engine.js';
import { esc } from './esc.js';
import { gainsFromSlot } from './upcast.js';
import { secondsLeft, clockWords } from './dicein.js';

// #2084 (#2029 item 4, the 20 Dec rehearsal): the question after a hit offered "Divine Smite" and "Divine Smite (Paladin's Smite, no slot)" and said nothing of how they differ. Where one spell is offered both with a
// slot and as a feature's free cast, each is named by what it costs and carries a line that says the difference. `options` as the question has them; the answer is a copy with `name` and `diff` set
// (the `reaction` each sends is the same). An option with no twin keeps its name and has no `diff`.
export function hitOptions(options = []) {
  const freeOf = (o) => /^(.*) \((.*), no slot\)$/.exec(String(o.name ?? ''));
  const spellOf = (o) => String(o.reaction ?? '').split('@')[0];
  return options.map((o) => {
    const twin = options.find((x) => x !== o && spellOf(x) === spellOf(o) && x.kind === 'spell');
    if (!twin || o.kind !== 'spell') return { ...o };
    const f = o.free ? freeOf(o) : null, tf = !o.free && twin.free ? freeOf(twin) : null;
    if (f) return { ...o, name: `${f[1]}, free (${f[2]})`, diff: `No spell slot: spends a use of ${f[2]} instead.` };
    if (tf) return { ...o, name: `${o.name} with a spell slot`, diff: `Spends a spell slot and keeps the free use of ${tf[2]}.` };
    return { ...o };
  });
}

// An option's name as the engine words it (rules engine/rolls.js: "Reroll with Indomitable (+9): spends 1 of 1"), as `[what it does, what it costs]`; a name that says no cost is all of the first.
export function optionWords(name) {
  const m = /^(.*): ((?:spends|the die is spent)\b.*)$/.exec(String(name ?? ''));
  return m ? [m[1], `${m[2][0].toUpperCase()}${m[2].slice(1)}`] : [String(name ?? ''), ''];
}

const ARM_MS = 600;      // a tap meant for the map, a moment before the question came, must not answer it

// #2001: whether a state holds a question this viewer is to answer (a player's `prompt`, not the waiting notice others get; the DM's `pending`).
// A question for dice, which this card does not draw (stage O3 builds its card; `draw` below).
export const diceQuestion = (q) => !!q && !q.waiting && q.kind === 'dice';
export const questionUp = (st, dm) => !!(dm ? st?.pending : (st?.prompt && !st.prompt.waiting));

// The DM's note under a question (T279): a question with a player's number waits for that player, and the DM may answer for them; one with no player (`n < 0`: the hit of a hero
// nobody has claimed, Legendary Resistance) is the DM's own to answer.
export const dmNote = (q, who) => (q.n < 0 ? `You are asked for ${who}, whom no player controls.` : 'A player is being asked. The table waits until it is answered; you may answer for them.');

// #1996: what the DM's desk gets for a question. One a connected player is answering (`n >= 0`) is a one-line bar with "Answer for them", the full card only once the DM asks for it; one with no player
// (`n < 0`: a hero nobody has claimed, a monster's Legendary Resistance) is the DM's own and keeps the card. A player's own screen always has the card.
// `owner`: the user who plays the creature asked (rules `ownerOf`); `links`: what a hosted table's DM is told of each player's connection (transport `links`, a Map userId -> { state }; none at a solo
// table, where the one at the desk is the one asked, and no entry until a player has reported). The bar only where that player is heard from and not lost; otherwise the card.
export const deskForm = (q, dm, opened = false, owner = null, links = null) => (dm && q && !q.waiting && q.n >= 0 && !!owner && !opened && !!links?.get?.(owner) && links.get(owner).state !== 'lost' ? 'bar' : 'card');
// The bar's words: who is choosing and about what, short.
export const deskLine = (q, who) => `${who} is choosing: ${q.trigger === 'ownHit' ? 'add a smite?' : q.trigger === 'save' ? 'use Legendary Resistance?' : q.trigger === 'reroll' ? (q.options?.every((o) => String(o.reaction).startsWith('heroic-inspiration')) ? 'reroll with Heroic Inspiration?' : 'change a roll?') : q.trigger === 'light' ? 'which light?' : q.trigger === 'leap' ? 'where does it leap?' : (q.options ?? []).length ? `use ${q.options.map((o) => o.name).join(' or ')}?` : 'use a reaction?'}`;

// #2026: the desk's bar is the one control the DM has while a question waits (DM tools are held shut, the die and the Undo chip lie under it), so it carries Undo: it takes back the action that asked
// (the engine's own Undo, which goes back past every question of it). The words name the action where it is a move, which is what a fall is.
export const undoWords = (action) => (action?.type === 'move' ? 'Undo the move' : 'Undo this');

// The others' one line while somebody chooses (#2338): the name where the view sent `who`; never what is chosen.
export const choosingWords = (who) => (who ? `${who} is choosing\u2026` : 'Waiting for a choice\u2026');
// The log's line for a question the clock answered (#2338), for the player asked and the DM.
export const timeUpWords = (ev, who) => (ev.trigger === 'reroll' ? `Time ran out for ${who}: the roll stands.` : `Time ran out for ${who}'s choice: nothing was used.`);

// What the hit has dealt so far, as a question after it says it (`total` and `dtype`: the weapon's damage alone, sent only where the party knows of the foe; rules engine/resolve.js `previewStrike`).
// A smite adds to it. Nothing is said where the question carries no damage (a creature the party does not know of).
// The weapon's own damage is the number the strike deals; any other part of the hit (Divine Favor's die) is told by its dice and type, still to roll (#2102, 3).
export const dealtText = (q) => {
  const more = (Array.isArray(q.more) ? q.more : []).filter((m) => m && typeof m.dice === 'string').map((m) => `${m.dice}${m.dtype ? ` ${m.dtype}` : ''}${m.from ? ` (${m.from})` : ''}`);
  if (!(q.total > 0) && !more.length) return '';
  const list = more.length === 1 ? more[0] : `${more.slice(0, -1).join(', ')} and ${more.at(-1)}`;
  if (!(q.total > 0)) return ` So far the weapon deals no damage${q.dtype ? ` (no ${q.dtype} gets through)` : ''}, and ${list} more is still to roll; a smite adds to that.`;      // a foe immune to the weapon (#2102, review 3)
  const rest = more.length ? ` with the weapon, and ${list} more is still to roll` : '';
  return ` So far it deals ${q.total}${q.dtype ? ` ${q.dtype}` : ''} damage${rest}; a smite adds to that.`;
};

// The choices after a hit that a question offers, as the ids a standing instruction is kept under (the free cast of a feature is `<spell>@<feature>`).
export const hitIds = (q) => [...new Set((q?.options ?? []).map((o) => String(o.reaction).split('@')[0]))];

// The standing answers a question after a hit may carry (#1850), each one an instruction the engine already has for that reaction (rules reactions.js: `reactions` action, `{ [reaction id]: when }`), nothing the client invents:
//   `miss`   "Only if it turns the hit into a miss": taken by itself, with the lowest slot, on a hit it would turn (a critical hit never), and no question on any other hit.
//   `never`  never taken, never asked.
// Offered for a question that offers one reaction (with two, which one is meant is not clear) and only those the creature's own list of that reaction allows. `e` is the creature asked, as the viewer's state has it.
// `take`/`slot`: what this hit is answered with. `miss` takes the reaction now if it turns this very hit (the same test the engine makes: `total < ac + what it adds`), else lets it pass; `never` lets it pass.
export function standingAnswers(q, e) {
  if ((q?.trigger !== 'hit' && q?.trigger !== 'cast') || q.options?.length !== 1 || !e) return [];
  const o = q.options[0], row = reactionsOf(e).find((r) => r.id === o.reaction);
  if (!row) return [];
  const out = [];
  if (q.trigger === 'cast') return row.on === 'cast' ? castAnswers(q, o, row) : [];
  if (row.options.includes('miss') && typeof o.ac === 'number' && o.ac > 0) {
    const turns = !q.crit && typeof q.total === 'number' && typeof q.ac === 'number' && q.total < q.ac + o.ac, first = o.slots?.[0];
    out.push({ key: 'miss', set: { [row.id]: 'miss' }, take: turns ? row.id : null, ...(turns && first !== undefined ? { slot: first } : {}),
      label: `Use it by itself when it turns a hit${first === undefined ? '' : first === 0 ? ' (free use)' : ` (lowest slot)`}` });
  }
  if (row.options.includes('never')) out.push({ key: 'never', set: { [row.id]: 'never' }, take: null, label: `Never use ${o.name}` });
  return out;
}

// The standing answers of the question before a spell (#1857; Counterspell, rules reactions.js: `leveled`, `always`, `never`). The question does not carry the spell (nor its level: the card says only that a
// spell is being cast), so nothing here may depend on it, and the words say no more than the card does:
//   `leveled` "spells of level 1 or higher": the client cannot know whether this very spell is one, so this one is answered No (the engine takes it by itself from the next spell on).
//   `always`  every spell it may counter, a cantrip too, with the lowest slot (the engine's `slots[0]`; a free use first where the feature gives one): this one is taken now, with that slot.
//   `never`   never taken, never asked: this one passes.
function castAnswers(q, o, row) {
  const first = o.slots?.[0], how = first === undefined ? '' : first === 0 ? ' (free use)' : ' (lowest slot)', out = [];
  if (row.options.includes('leveled')) out.push({ key: 'leveled', set: { [row.id]: 'leveled' }, take: null, label: `Not this one. Counter spells of level 1 or higher by itself${how}` });
  if (row.options.includes('always')) out.push({ key: 'always', set: { [row.id]: 'always' }, take: row.id, ...(first !== undefined ? { slot: first } : {}), label: `Counter every spell by itself, cantrips too${how}` });
  if (row.options.includes('never')) out.push({ key: 'never', set: { [row.id]: 'never' }, take: null, label: `Never use ${o.name}` });
  return out;
}

// "Not this turn" (#1819): the creature, round and turn a question after a hit was put off for, on this device only. A question for the same creature in the same turn is then answered No at once.
export const turnKey = (st, q) => `${q.reactor}:${st?.encounter?.round ?? 0}:${st?.encounter?.order?.[st.encounter.turn]?.id ?? ''}`;

// "Not this round" (#2074): the same kind of put-off for the question that asks "Do not react", after that was answered twice. It lapses at the start of the creature's own next turn, when its Reaction
// comes back. `ownRound` names the stretch from one start of its turn to the next; null outside a fight, for a creature with no turn of its own, or where the viewer is not told who is up.
export function ownRound(st, id) {
  const enc = st?.encounter, i = enc?.order?.findIndex((o) => o.id === id) ?? -1;
  return i < 0 || !(enc.turn >= 0) ? null : `${enc.id}:${(enc.round ?? 0) - (enc.turn >= i ? 0 : 1)}`;
}
// What "Not this round" puts off: each reaction offered, for this kind of trigger only (Shield put off against hits is still asked about against Magic Missile).
export const roundKeys = (q) => (q?.options ?? []).map((o) => `${q.trigger}:${o.reaction}`);
export function roundWords(q, who, dm) {
  return `Not this round: no ${q.options.map((o) => o.name).join(' or ')} question for ${q.trigger === 'hit' ? `hits on ${dm ? who : 'you'}` : 'this'} until ${dm ? `${who}'s` : 'your'} next turn.`;
}

// What set a question off, in words (`q` as the view sends it; `whom` the creature asked, for the DM; `nameOf` an id's name).
export function triggerText(q, whom, nameOf = () => undefined) {
  const by = q.by !== undefined ? (nameOf(q.by) ?? 'A creature') : 'Something you cannot see';
  const you = whom ?? 'you';
  switch (q.trigger) {
    case 'hit': return `${by} attacks ${you}${q.attack ? ` with ${q.attack}` : ''}${q.total !== undefined ? `: ${q.total}${q.ac !== undefined ? ` against Armor Class ${q.ac}` : ''}` : ''}${q.crit ? ', a critical hit' : ''}.`;
    case 'targeted': return `${by} casts ${q.spell ? SPELLS[q.spell]?.name ?? 'a spell' : 'a spell'} and ${you === 'you' ? 'you are' : `${you} is`} a target.`;
    case 'ownHit': return `${you === 'you' ? 'You hit' : `${you} hit`}${q.target !== undefined ? ` ${nameOf(q.target) ?? 'a creature'}` : ''}${q.attack ? ` with ${q.attack}` : ''}${q.crit ? ', a critical hit' : ''}.${dealtText(q)}`;
    case 'leave': return `${by} is leaving ${you === 'you' ? 'your' : `${you}'s`} reach.`;
    case 'cast': return `${by} is casting a spell.`;
    case 'damaged': return `${by} has just damaged ${you}.`;
    case 'familiarDamaged': return `${you === 'you' ? 'Your' : `${you}'s`} familiar is taking ${q.dtype ? `${q.dtype} ` : ''}damage. ${you === 'you' ? 'Your' : 'Its'} Reaction can give it Resistance to it.`;
    case 'attacks': return q.by !== undefined ? `${by}, under ${you === 'you' ? 'your' : `${you}'s`} effect, is making an attack.` : `A creature under ${you === 'you' ? 'your' : `${you}'s`} effect is making an attack.`;       // `by` only where the party is told of the attacker
    // #1908: the triggers the engine asks about that had no words. A fall: `by` is the faller where the asker sees another creature fall; without it the faller is the asker itself (or one the asker does not see: the question cannot tell them apart).
    // The feet are said where the question carries them (`q.feet`).
    case 'fall': { const who = q.by !== undefined ? by : whom ?? nameOf(q.reactor) ?? 'A creature'; return `${who} is falling${Number.isFinite(q.feet) && q.feet > 0 ? ` ${q.feet} feet` : ''}.`; }
    // Another creature's roll (docs/specs/prompts.md, stage P5: Cutting Words, Boon of Fate), named by what was rolled. `target` is sent only where the party knows of it; `total` and `ac` only where
    // the question may hold them (an attack on a creature of the asked player's, or its own creature's roll). An option with `modes` answers a roll that failed too, so it does not say "hits".
    case 'rolled': {
      const own = q.by !== undefined && q.by === q.reactor, who = own ? (you === 'you' ? 'You' : you) : by, s = own && you === 'you' ? '' : 's';
      const at = q.target === undefined ? undefined : q.target === q.reactor ? you : nameOf(q.target) ?? 'a creature', sum = q.total !== undefined ? `: ${q.total}${q.ac !== undefined ? ` against Armor Class ${q.ac}` : ''}` : '';
      if (q.roll === 'attack') return `${who} ${q.options?.some((o) => o.modes) ? `attack${s}` : `hit${s}`} ${at ?? 'a creature'}${q.attack ? ` with ${q.attack}` : ''}${sum}.`;
      if (q.roll === 'damage') return `${who} roll${s} damage${at ? ` against ${at}` : ''}.`;
      const what = q.roll === 'check' ? 'an ability check' : q.roll === 'save' ? 'a saving throw' : null;
      return what ? `${who} make${s} ${what}${sum}.` : `${who} ${own && you === 'you' ? 'have' : 'has'} made a roll.`;
    }
    default: return 'Something has happened that a reaction answers.';
  }
}

// The light question (rules: zones.js `lightFor`; `trigger: 'light'`, Conjure Celestial): which creature the spell can bathe, in words. `q.target` is sent only where the asker's party knows of the
// creature, and `nameOf` is the name the asker's own view has for it; with neither it is "a creature". The caster's own player is told "you" when it is the caster. `whom` is the caster, for the DM.
export function lightText(q, whom, nameOf = () => undefined) {
  const spell = (q.spell && SPELLS[q.spell]?.name) || 'The spell', who = !whom && q.target !== undefined && q.target === q.reactor ? 'you' : (q.target !== undefined && nameOf(q.target)) || 'a creature';
  return `${whom ? `${whom}'s ${spell}` : spell} can bathe ${who} in one of its lights.`;
}

// A critical hit always hits (#1390): an option that only adds to Armor Class cannot turn it, though what it adds still lasts (Shield: to the start of the next turn; Parry and the like: this attack only, so the note does not promise more). `q` as the view sends it.
export const critNote = (o, q) => (o.ac !== undefined && q?.trigger === 'hit' && q.crit ? 'will not turn this hit, which is a critical hit (what it adds still lasts as long as it says)' : '');

// #2247: whether what an option adds to Armor Class turns this hit (Shield: +5), from the roll and the Armor Class the question gave this viewer; '' where it gives neither, and on a critical hit (said by `critNote`).
export function turnWords(o, q, whom) {
  if (q?.trigger !== 'hit' || q.crit || !(o.ac > 0) || typeof q.total !== 'number' || typeof q.ac !== 'number') return '';
  const ac = q.ac + o.ac;
  return `With ${o.name} ${whom ? `${whom}'s` : 'your'} Armor Class is ${ac}: this attack ${q.total < ac ? 'misses' : 'still hits'}.`;
}

// #2268: the option that would not change this attack (`turnWords` says it still hits) is not the card's main answer: neither button is highlighted. The choice stays: what it adds can turn the next one.
export function stillHits(o, q) {
  return turnWords(o, q) !== '' && q.total >= q.ac + o.ac;
}

// #1908 (KT28): where the card knows that no option it offers can turn this hit (every one only adds to Armor Class and the hit is a critical hit), "Do not react" is the main answer, each option a plain "Use ... anyway" (it may still be wanted:
// what it adds lasts), and the reason is said above them in ordinary text, not in the small print of an option. `critWords` is that reason; '' where the card knows no such thing.
export const critCard = (q) => q?.trigger === 'hit' && !!q.crit && (q.options ?? []).length > 0 && q.options.every((o) => critNote(o, q));
export const critWords = (q) => (critCard(q) ? `${q.options.map((o) => o.name).join(' and ')} will not turn this hit: it is a critical hit, and a critical hit always hits. What it adds still lasts as long as it says.` : '');

// #1927: the question after a hit has ONE way to pick the slot level: a button for each level, and the tap on one answers with it (no level row and a second "Use" button beside it). Where a higher slot adds nothing,
// or only one level is open, there is a single "Use" button (and "Another slot" where several are open), as for every other question.
export const levelButtons = (q, slots, gains) => q?.trigger === 'ownHit' && slots.length >= 2 && !!gains;

// #1932: how many level buttons stand in a row where there are many (more than three): at most four, each whole at the card's narrowest (a 336 px phone card, a 380 px desk card); the rows come out even (6 as 3 and 3, 9 as 3, 3 and 3).
export const levelColumns = (n) => (n <= 4 ? n : n <= 6 || n === 9 ? 3 : 4);

// The creature a question speaks of, to bring into the clear part of the map: the one that acted (`by`) or is acted on (`target`). Only an id the viewer's own state has, with a place;
// a creature the viewer does not know of is never named, so nothing is brought (the question carries no `by` or `target` then).
export const askedAbout = (q, st) => [q?.by, q?.target].find((id) => id !== undefined && st?.entities?.[id]?.pos);

// `bring(id, px)` (any screen, #1868: the card stands over the middle of a desk's map too): show the creature in the map above a card `px` high; `bring(null)` lets the map go back. `hush(dm)`: a card is up, so the page's toast goes if the viewer is the one to answer (a player, or the one at a solo table).
export function initReactionPrompt({ act, state, isDM, bring = () => {}, hush = () => {}, undo = () => {} }) {
  const modal = document.createElement('div');
  modal.id = 'rp'; modal.hidden = true;
  const bar = document.createElement('div');
  bar.id = 'rp-wait'; bar.hidden = true; bar.setAttribute('role', 'status');
  document.body.append(modal, bar);

  let key = '', opened = '', broughtFor = '', armedAt = 0, sent = false, slotPick = {}, slotMore = {}, error = '';
  const quiet = new Set();      // "Not this turn" (turnKey): kept on this device only, in memory
  const calm = new Map();       // "Not this round" (#2074), by creature: { round, no: the questions answered "Do not react", quiet: roundKeys put off }; on this device only, in memory
  let autoTries = 0, autoKey = '', instr = null;      // a question answered No by itself, tries made; a standing instruction waiting to be sent after the answer: { actor, type: 'hitChoices' | 'reactions', set }
  let frame = null, ticking = null;      // the server's last word on the wait (`clock`, below), and the timer that counts it down while a card with a time is up
  const S = () => state();
  // The time left on the question that is up, or '' where the server told this viewer of none: only the DM and the player asked are told (docs/specs/prompts.md); a solo table has no clock.
  const timeWords = () => {
    const st = S(), q = isDM() ? (st?.pending ? { n: st.pending.n } : null) : st?.prompt;
    const left = st?.settings?.askWait === 0 ? null : secondsLeft(frame, q);
    return left === null ? '' : `${clockWords(left)} left`;
  };
  const timeHTML = () => `<span class="rp-time" role="timer">${timeWords()}</span>`;
  function tick() {
    const words = modal.hidden ? '' : timeWords(), el = modal.querySelector('.rp-time');
    if (el) el.textContent = words;
    if (words && !ticking) { ticking = setInterval(tick, 1000); ticking.unref?.(); }
    else if (!words && ticking) { clearInterval(ticking); ticking = null; }
  }
  const nameOf = (id) => S()?.entities[id]?.name;

  // The creature's entry for its round now; a new one once its turn has started again. While the viewer is not told who is up, the round last seen holds.
  function calmOf(st, id) {
    let c = calm.get(id);
    const now = ownRound(st, id) ?? (st.encounter && c?.round.startsWith(`${st.encounter.id}:`) ? c.round : null);
    if (now === null) return null;
    if (c?.round !== now) calm.set(id, c = { round: now, no: new Set(), quiet: new Set() });
    return c;
  }
  const putOff = (st, q) => { const c = calmOf(st, q.reactor), keys = roundKeys(q); return !!c && keys.length > 0 && keys.every((k) => c.quiet.has(k)); };
  // Offered from the third question of a round on: two others were answered "Do not react".
  const offerRound = (q) => { const c = calmOf(S(), q.reactor); return !!c && [...c.no].filter((n) => n !== q.n).length >= 2; };

  // What set it off, as far as the view says, in words. `me` is the creature asked.
  const trigger = (q, whom) => triggerText(q, whom, nameOf);

  const lv = (l) => (l === 0 ? 'Free use' : `Level ${l}`);      // slot 0 is the feature's own free cast (engine/rolls.js, slotsFor)
  const cost = (o, q) => [o.slots?.includes(0) ? `Uses a free cast of the feature${o.slots.length > 1 ? `, or spends a spell slot (level ${o.slots[1]}${o.slots.length > 2 ? ` to ${o.slots.at(-1)}` : ''})` : ' (no spell slot)'}` : o.slots?.length ? (o.slots.length === 1 ? `Spends a level ${o.slots[0]} spell slot` : `Spends a spell slot (level ${o.slots[0]} to ${o.slots.at(-1)})`) : '', o.ac !== undefined ? `Adds ${o.ac} to Armor Class${critNote(o, q) && !critCard(q) ? `, but ${critNote(o, q)}` : ''}` : '', o.kind === 'spell' ? `Uses your Bonus Action${o.free ? ' and one use of the feature' : ''}${o.ends ? `; ends your Concentration on ${o.ends}` : ''}` : 'Uses your Reaction'].filter(Boolean).join(' · ');

  function answer(n, take, slot, mode) {
    if (sent || performance.now() < armedAt) return;
    sent = true; error = ''; draw(true);
    act({ type: 'react', prompt: n, take, ...(slot !== undefined ? { slot } : {}), ...(mode !== undefined ? { mode } : {}) });
  }

  // Every question is one compact card at the foot of the screen (#1824; the question after a hit began it, #1819): the map stays in view, the choices (`body`) scroll inside the card when they are
  // many, and the refusal, whatever else is in `foot`, and the engine's refusal of an answer never scroll away. `cls` names the kind of card.
  const sheet = (cls, head, body, foot) => `<div class="rp-card ${cls}" tabindex="-1" role="alertdialog" aria-modal="false" aria-labelledby="rp-title" aria-describedby="rp-why">
      <div class="rp-body">${timeHTML()}${head}${body}</div>
      <div class="rp-foot">${foot}<p class="rp-err" id="rp-err" role="alert"${error ? '' : ' hidden'}>${esc(error)}</p></div></div>`;

  // The Legendary Resistance question (docs/specs/legendary.md, Decision 6; `trigger: 'save'`): the save as the question gives it, what the answers do, how many uses are left.
  // Only what the question carries is said: the roll and the DC when they are sent, and that a failed save takes its effect. Never a guess at what the effect is.
  function lrCard(q, who, dm) {
    const e = S()?.entities[q.reactor], max = e ? resistMax(e) : 0, left = typeof q.left === 'number' ? q.left : null;
    const rolled = q.total !== undefined ? `${who} rolled ${q.total}${q.dc !== undefined ? ` against DC ${q.dc}` : ''} and failed the saving throw.` : `${who} failed a saving throw${q.dc !== undefined ? ` against DC ${q.dc}` : ''}.`;
    const uses = left === null ? '' : `Legendary Resistance: ${left}${max >= left && max > 0 ? ` of ${max}` : ''} left.`;
    return sheet('rp-lr', `<h2 id="rp-title">${esc(who)}: use Legendary Resistance?</h2>
      <p id="rp-why" class="rp-why">${esc(rolled)}</p>
      <p class="note">If it fails, the effect applies. If it uses Legendary Resistance, it succeeds instead.</p>
      ${uses ? `<p class="rp-uses">${esc(uses)}</p>` : ''}`,
      `<button type="button" class="rp-take" data-take="${RESISTANCE}"${sent || left === 0 ? ' disabled' : ''}>Use it</button>`,
      `<button type="button" class="rp-no" data-take=""${sent ? ' disabled' : ''}>Let it fail</button>`);
  }

  // The one question at a roll (#1312, #2314, #2324; `trigger: 'reroll'`; docs/specs/prompts.md): the roll as the question gives it, one button for each choice (its name, and under it what it costs) and
  // "Let it stand". `failed` is said only where it was sent: a secret roll carries none. A question about an attack roll that only the die is offered for carries no numbers.
  function rerollCard(q, who, dm) {
    // #2338: an attack names whom it is at and whether it hits as it stands, where the question carries them. #2343: and every card names the creature (a player may run two), with the weapon or spell where sent.
    const at = q.target !== undefined && nameOf(q.target), stands = at && typeof q.hit === 'boolean' ? ` It ${q.hit ? 'hits' : 'misses'}.` : '';
    const what = q.roll === 'attack' ? `to hit${at ? ` ${at}` : ''}` : q.roll === 'save' ? 'on the saving throw' : q.roll === 'check' ? 'on the ability check' : q.roll === 'initiative' ? 'for Initiative' : 'on the roll';
    const only = q.options.every((o) => String(o.reaction).startsWith('heroic-inspiration'));
    const rolled = q.rolled !== undefined ? `${who}${q.attack ? `, ${q.attack}` : ''}: ${q.rolled} on the die${q.total !== undefined ? `, ${q.total}` : ''} ${what}.`
      : `${who}'s roll${q.attack ? ` with ${q.attack}` : ''} ${what}${q.failed && !stands ? ' fails' : ''}.`;
    const words = `${rolled}${stands || (q.failed && q.rolled !== undefined ? ' It fails.' : '')} ${only ? 'Reroll with Heroic Inspiration?' : 'Choose what to use, or let it stand.'}`;
    // "A new roll must be used" is said of a reroll alone (#2343): a die added to the roll, or a number it is turned into, is no new roll.
    const news = q.options.filter((o) => String(o.name).startsWith('Reroll')).length;
    const must = !news ? '' : news === q.options.length ? 'A new roll must be used. ' : 'If you reroll, the new roll must be used. ';
    const opts = q.options.map((o) => {
      const [name, cost] = optionWords(o.name);
      return `<button type="button" class="rp-take" data-take="${esc(o.reaction)}"${sent ? ' disabled' : ''}>${esc(name)}${cost ? `<small class="rp-spends">${esc(cost)}</small>` : ''}</button>`;
    }).join('');
    return sheet('rp-reroll', `<h2 id="rp-title">${dm ? `${esc(who)}: ${only ? 'reroll?' : 'the roll'}` : only ? 'Reroll?' : 'Your roll'}</h2>
      <p id="rp-why" class="rp-why">${esc(words)}</p>
      <p class="note">${only ? 'The new roll must be used, and Heroic Inspiration is spent. It costs no Reaction.' : `${must}What you choose is spent; it costs no Reaction.`}</p>
      ${dm ? `<p class="rp-dm note">${esc(dmNote(q, who))}</p>` : ''}`, opts,
      `<button type="button" class="rp-no rp-main" data-take=""${sent ? ' disabled' : ''}>Let it stand</button>`);
  }

  // The light question (#1395; `trigger: 'light'`): a choice of the caster's, not a reaction. One button for each light the question offers and one for neither; it costs nothing, and the card says so
  // in place of a cost line. The creature is named only as far as the question and the asker's own view name it (`lightText`).
  function lightCard(q, who, dm) {
    const opts = q.options.map((o) => `<button type="button" class="rp-take" data-take="${esc(o.reaction)}"${sent ? ' disabled' : ''}>${esc(o.name)}</button>`).join('');
    return sheet('rp-light', `<h2 id="rp-title">${dm ? `${esc(who)}: which light?` : 'Which light?'}</h2>
      <p id="rp-why" class="rp-why">${esc(lightText(q, dm ? who : null, nameOf))}</p>
      <p class="note">Choosing costs no action and no Reaction. A creature can be affected only once a turn; Neither leaves it alone for now.</p>
      ${dm ? `<p class="rp-dm note">${esc(dmNote(q, who))}</p>` : ''}`, opts,
      `<button type="button" class="rp-no" data-take=""${sent ? ' disabled' : ''}>Neither</button>`);
  }

  // Chromatic Orb's leap (#2295; `trigger: 'leap'`): the caster's choice of the next target, not a reaction, and it must be one of them, so there is no button to decline.
  function leapCard(q, who, dm) {
    const spell = (q.spell && SPELLS[q.spell]?.name) || 'The spell', from = q.target !== undefined && nameOf(q.target);      // sent only where the asker knows of it
    const opts = q.options.map((o) => `<button type="button" class="rp-take" data-take="${esc(o.reaction)}"${sent ? ' disabled' : ''}>${esc(o.name)}</button>`).join('');
    return sheet('rp-light', `<h2 id="rp-title">${dm ? `${esc(who)}: where does it leap?` : 'Where does it leap?'}</h2>
      <p id="rp-why" class="rp-why">${esc(`${dm ? `${who}'s ${spell}` : spell} leaps${from ? ` from ${from}` : ''}: two or more of its damage dice matched. Choose the next creature.`)}</p>
      <p class="note">It costs no action and no Reaction. The new creature gets its own attack roll and damage.</p>
      ${dm ? `<p class="rp-dm note">${esc(dmNote(q, who))}</p>` : ''}`, opts, '');
  }

  // The sheet that asks. `q` has n, trigger, options; `dm` is whether it is the DM answering for a player.
  function card(q, who, dm) {
    if (q.trigger === 'save') return lrCard(q, who, dm);
    if (q.trigger === 'reroll') return rerollCard(q, who, dm);
    if (q.trigger === 'light') return lightCard(q, who, dm);
    if (q.trigger === 'leap') return leapCard(q, who, dm);
    const opts = (q.trigger === 'ownHit' ? hitOptions(q.options) : q.options).map((o, i) => {       // #2084: a smite offered both ways is named by its cost
      const slots = o.slots ?? [], pick = slots.includes(slotPick[`${q.n}:${o.reaction}`]) ? slotPick[`${q.n}:${o.reaction}`] : slots[0];
      // A higher slot that gives the spell nothing more (Shield: +5 AC at any level) is not a choice: one button uses the lowest slot, and "Another slot" opens the row for a player who wants to spare the low ones.
      const own = `${q.n}:${o.reaction}`, gains = gainsFromSlot(SPELLS[String(o.reaction).split('@')[0]], S()?.entities[q.reactor], slots);
      const pickers = slots.length < 2 ? '' : gains || slotMore[own] ? `<div class="rp-slots" role="group" aria-label="Spell slot level">${slots.map((l) => `<button type="button" data-slot="${l}" data-for="${esc(o.reaction)}" aria-pressed="${l === pick}">${lv(l)}</button>`).join('')}</div>`
        : `<button type="button" class="rp-more" data-more="${esc(o.reaction)}"${sent ? ' disabled' : ''}>Another slot</button>`;
      // The question after a hit: the level buttons are the answers (#1927), one tap, one way to choose the level.
      if (levelButtons(q, slots, gains)) return `<div class="rp-opt rp-lv${slots.length > 3 ? ` rp-lv-many rp-cols-${levelColumns(slots.length)}` : ''}" data-option="${esc(o.reaction)}"><div class="rp-name">${esc(o.name)}</div><div class="rp-cost">${esc(cost(o, q))}</div>${o.diff ? `<div class="rp-cost rp-diff">${esc(o.diff)}</div>` : ''}
        <div class="rp-levels" role="group" aria-label="Use ${esc(o.name)} with a spell slot of level">${slots.map((l) => `<button type="button" class="rp-take" data-take="${esc(o.reaction)}" data-slot-now="${l}" aria-label="Use ${esc(o.name)} (${l === 0 ? 'free use' : `level ${l}`})"${sent ? ' disabled' : ''}>${lv(l)}</button>`).join('')}</div></div>`;
      // Boon of Fate (docs/specs/prompts.md, stage P5): the dice are added or taken off, one button each.
      if (o.modes && q.trigger === 'rolled') return `<div class="rp-opt" data-option="${esc(o.reaction)}"><div class="rp-name">${esc(o.name)}</div>${o.modes.map((m) => `<button type="button" class="rp-take" data-take="${esc(o.reaction)}" data-mode="${esc(m.id)}"${sent ? ' disabled' : ''}>${esc(m.name)}</button>`).join('')}</div>`;
      const turns = turnWords(o, q, dm ? who : null);
      return `<div class="rp-opt" data-option="${esc(o.reaction)}"><div class="rp-name">${esc(o.name)}</div><div class="rp-cost">${esc(cost(o, q))}</div>${o.diff ? `<div class="rp-cost rp-diff">${esc(o.diff)}</div>` : ''}${turns ? `<div class="rp-cost rp-diff rp-turns">${esc(turns)}</div>` : ''}${pickers}
        <button type="button" class="rp-take${critNote(o, q) ? ' rp-plain' : ''}"${stillHits(o, q) ? ' data-still="1"' : ''} data-take="${esc(o.reaction)}"${pick !== undefined ? ` data-slot-now="${pick}"` : ''}${q.trigger === 'ownHit' ? ` aria-label="Use ${esc(o.name)}"` : ''}${sent ? ' disabled' : ''}>${q.trigger === 'ownHit' ? 'Use' : `Use ${esc(o.name)}${critNote(o, q) ? ' anyway' : ''}`}${pick !== undefined && slots.length ? ` (${pick === 0 ? 'free use' : `level ${pick}`})` : ''}</button></div>`;
    }).join('');
    const dmLine = dm ? `<p class="rp-dm note">${esc(dmNote(q, who))}</p>` : '';
    // The question after a hit (#1819): a compact card at the foot of the screen, the map left in view. Not now puts off this hit; Not this turn this creature's hits until its turn ends (on this device);
    // the third is the standing instruction `crit` (hitchoices.js): the smite is taken by itself on a Critical Hit and never asked otherwise.
    if (q.trigger === 'ownHit') return sheet('rp-hitcard', `<h2 id="rp-title">${dm ? `${esc(who)} may smite` : 'Add a smite?'}</h2>
      <p id="rp-why" class="rp-why">${esc(trigger(q, dm ? who : null))}</p>
      ${dmLine}`, opts,
      `<div class="rp-row"><button type="button" class="rp-no" data-take=""${sent ? ' disabled' : ''}>Not now</button><button type="button" class="rp-no" data-quiet="turn"${sent ? ' disabled' : ''}>Not this turn</button></div>
      <div class="rp-instr"><span class="rp-instr-lead" id="rp-instr-lead">From now on:</span><button type="button" class="rp-crit" data-crit="1" aria-describedby="rp-instr-lead"${sent ? ' disabled' : ''} title="Sets your standing instruction for ${esc(hitIds(q).map((id) => SPELLS[id]?.name ?? id).join(' and '))}: taken by itself on a critical hit, never asked otherwise. You can change it on your sheet.">Only on a critical hit</button></div>`);
    return sheet('', `<h2 id="rp-title">${dm ? `${esc(who)} can use a reaction` : 'Use a reaction?'}</h2>
      <p id="rp-why" class="rp-why">${esc(trigger(q, dm ? who : null))}</p>
      ${critCard(q) ? `<p class="rp-turn">${esc(critWords(q))}</p>` : ''}${dmLine}`, opts,
      `${declineRow(q, who, dm)}${standing(q, dm)}`);
  }

  function declineRow(q, who, dm) {
    const no = `<button type="button" class="rp-no${critCard(q) ? ' rp-main' : ''}" data-take=""${sent ? ' disabled' : ''}>${dm ? 'No reaction' : 'Do not react'}</button>`;
    if (!offerRound(q)) return no;
    return `<div class="rp-row">${no}<button type="button" class="rp-no" data-quiet="round"${sent ? ' disabled' : ''}>Not this round</button></div>
      <p class="note rp-round-note">${esc(roundWords(q, who, dm))}</p>`;
  }

  // The standing answers of a question after a hit (#1850): for every hit from now on, and where to change it. Nothing where the creature's own list allows none.
  function standing(q, dm) {
    const list = standingAnswers(q, S()?.entities[q.reactor]);
    if (!list.length) return '';
    return `<p class="note rp-stand-note">From now on, for ${q.trigger === 'cast' ? 'every spell this could counter' : 'every hit'}. Change it on ${dm ? 'the character\'s' : 'your'} sheet, under Reactions.</p>
      <div class="rp-row${q.trigger === 'cast' ? ' rp-stack' : ''}">${list.map((a) => `<button type="button" class="rp-stand" data-stand="${a.key}"${sent ? ' disabled' : ''}>${esc(a.label)}</button>`).join('')}</div>`;
  }

  // A question put off ("Not this turn" after a hit, "Not this round" for the others) is answered No at once, without showing it. If the answer was dropped (an action sent while the beats play is), it is tried
  // again a moment later, and after a few tries the card is shown as it would have been.
  function autoDecline(st, q, dm) {
    // `sent`: the tap that put it off has its own answer on the way; no second one.
    if (sent || !(q.trigger === 'ownHit' ? quiet.has(turnKey(st, q)) : putOff(st, q))) return false;
    const k = `${q.n}`;
    if (autoKey !== k) { autoKey = k; autoTries = 0; }
    if (autoTries >= 5) return false;
    autoTries++;
    act({ type: 'react', prompt: q.n, take: null });
    setTimeout(() => { if (autoKey === k && modalNow()?.n === q.n) draw(true); }, 700);
    return true;
  }
  const modalNow = () => { const st = S(); return isDM() ? (st?.pending ? { n: st.pending.n } : null) : st?.prompt; };

  // A standing instruction chosen on the card ("Only on a critical hit": `hitChoices`; the answers of `standingAnswers`: `reactions`), sent once the question is answered (the table takes neither while it waits).
  // Tried again a few times until the creature's own record shows it.
  function sendInstr(tries = 0) {
    if (!instr) return;
    const st = S(), e = st?.entities[instr.actor], rows = e ? (instr.type === 'reactions' ? reactionRows(st, e) : hitRows(st, e)) : [];
    if (!e || Object.entries(instr.set).every(([id, w]) => rows.find((r) => r.id === id)?.now === w) || tries >= 6) { instr = null; return; }
    if (!modalNow() || modalNow().waiting) act({ type: instr.type, actor: instr.actor, set: instr.set });
    setTimeout(() => sendInstr(tries + 1), 900);
  }

  function draw(again) {
    const st = S();
    if (!st) { modal.hidden = bar.hidden = true; key = ''; if (broughtFor) { broughtFor = ''; bring(null); } return; }
    for (const id of calm.keys()) calmOf(st, id);      // #2074: a turn that started between two questions is seen here
    // A question for dice (docs/specs/outside-dice.md; `kind: 'dice'`: the player's `prompt`, the DM's `pending.ask`) is not this card's: it has no options to draw, and its own card is stage O3's.
    // Until that card is built nothing is drawn for it, here or on the DM's desk; the notice other players get (`waiting`) is drawn as for any question.
    const dm = isDM(), pend = dm ? st.pending : null, asked = dm ? (pend ? { n: pend.n, ...pend.ask } : null) : st.prompt, q = diceQuestion(asked) ? null : asked;
    const waiting = !dm && q?.waiting;
    const k = !q ? '' : waiting ? `w${q.on ?? ''}/${q.who ?? ''}` : JSON.stringify([dm, q.n, q.reactor, q.trigger, q.options, q.by, q.total, q.ac, q.spell, q.left, q.dc, q.roll, q.rolled, q.target, q.hit]);
    if (!again && k === key) return;
    if (k !== key) { key = k; sent = false; error = ''; slotPick = {}; slotMore = {}; armedAt = performance.now() + (q && !waiting ? ARM_MS : 0); }
    if (q && !waiting && autoDecline(st, q, dm)) { modal.hidden = true; document.body.classList.remove('rp-open', 'rp-compact'); return; }
    bar.hidden = !waiting;
    // The others are not told what is asked, so the words stay the same for a light question. `on` says the table waits for that creature's dice (outside dice).
    if (waiting) bar.textContent = q.on !== undefined && nameOf(q.on) ? `Waiting for ${nameOf(q.on)}'s dice…` : choosingWords(q.who !== undefined ? nameOf(q.who) : undefined);
    modal.hidden = !q || waiting;
    const asBar = !!q && !waiting && deskForm(q, dm, opened === k, ownerOf(st, st.entities[q.reactor]), window.hextable?.links) === 'bar';
    modal.classList.toggle('rp-deskbar', asBar);
    if (asBar) {      // #1996: a player is answering; the desk gets a line, and the card only when the DM asks
      document.body.classList.remove('rp-open', 'rp-compact');
      modal.classList.add('rp-dm', 'rp-low'); modal.classList.remove('rp-side');
      if (broughtFor) { broughtFor = ''; bring(null); }
      modal.innerHTML = `<div class="rp-bar" role="status"><span class="rp-bar-text">${esc(deskLine(q, nameOf(q.reactor) ?? 'A player'))}</span>${timeHTML()}<button type="button" class="rp-bar-undo" data-undo="1">${undoWords(pend?.action)}</button><button type="button" class="rp-bar-open" data-open="1">Answer for them</button></div>`;
      tick();
      return;
    }
    const compact = !!q;      // every question is the compact card at the foot of the screen, the map left in view (reactionprompt.css)
    modal.classList.toggle('rp-dm', dm);
    modal.classList.toggle('rp-low', compact);
    modal.classList.toggle('rp-side', !!q && q.trigger === 'ownHit');      // #1927: on a desk the question after a hit stands at the right-hand edge, clear of the foes beside the one struck
    document.body.classList.toggle('rp-open', !modal.hidden && !dm);
    document.body.classList.toggle('rp-compact', !modal.hidden && !dm && compact);
    if (modal.hidden) { modal.textContent = ''; if (broughtFor) { broughtFor = ''; bring(null); } return; }
    const focused = document.activeElement?.closest?.('#rp') ? document.activeElement.dataset.take ?? document.activeElement.dataset.slot : null;
    modal.innerHTML = card(q, nameOf(q.reactor) ?? 'A creature', dm);
    tick();
    hush(dm);      // a hint toast left over from the aim would stand over the card (#1824); a refusal of the answer is the card's own
    if (k !== broughtFor) { broughtFor = k; const id = askedAbout(q, st); if (id) bring(id, (modal.querySelector('.rp-card')?.offsetHeight ?? 0) + 16); }
    if (!again) { if (!dm) (modal.querySelector('.rp-main') ?? modal.querySelector(modal.querySelector('.rp-take[data-still]') ? '.rp-card' : '.rp-take, .rp-no'))?.focus({ preventScroll: true }); }
    else if (focused !== null && focused !== undefined) modal.querySelector(`[data-take="${CSS.escape(focused)}"],[data-slot="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  // One handler for the whole sheet: it is redrawn on every change.
  modal.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.undo) { if (isDM() && S()?.pending) undo(); return; }      // #2026: the DM's Undo from the desk's bar (not armed: it answers nothing)
    const st = S(), q = isDM() ? (st?.pending ? { n: st.pending.n } : null) : st?.prompt;
    if (!q || q.waiting) return;
    if (b.dataset.open) { opened = key; draw(true); return; }
    if (b.dataset.more) { slotMore[`${q.n}:${b.dataset.more}`] = true; draw(true); return; }
    if (b.dataset.slot) { slotPick[`${q.n}:${b.dataset.for}`] = +b.dataset.slot; draw(true); return; }
    if (b.dataset.quiet || b.dataset.crit) {
      const full = isDM() ? { ...st.pending.ask, n: st.pending.n } : st.prompt;
      if (performance.now() < armedAt) return;
      if (b.dataset.quiet === 'round') { const c = calmOf(st, full.reactor); if (c) for (const k of roundKeys(full)) c.quiet.add(k); }
      else if (b.dataset.quiet) quiet.add(turnKey(st, full));
      else { instr = { actor: full.reactor, type: 'hitChoices', set: Object.fromEntries(hitIds(full).map((id) => [id, 'crit'])) }; setTimeout(sendInstr, 400); }
      answer(q.n, null);
      return;
    }
    if (b.dataset.stand) {
      const full = isDM() ? { ...st.pending.ask, n: st.pending.n } : st.prompt, a = standingAnswers(full, st.entities[full.reactor]).find((x) => x.key === b.dataset.stand);
      if (!a || performance.now() < armedAt) return;
      instr = { actor: full.reactor, type: 'reactions', set: a.set }; setTimeout(sendInstr, 400);
      answer(q.n, a.take, a.slot);
      return;
    }
    if (b.dataset.take === undefined) return;
    if (b.dataset.take === '' && performance.now() >= armedAt) {      // "Do not react" counts towards "Not this round"
      const full = isDM() ? { ...st.pending.ask, n: st.pending.n } : st.prompt;
      if (!['ownHit', 'save', 'reroll', 'light', 'leap'].includes(full.trigger)) calmOf(st, full.reactor)?.no.add(full.n);
    }
    answer(q.n, b.dataset.take === '' ? null : b.dataset.take, b.dataset.slotNow !== undefined ? +b.dataset.slotNow : undefined, b.dataset.mode);
  });
  // Nothing outside the buttons answers or closes it; Escape does not either.
  modal.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') ev.stopPropagation(); }, true);

  return {
    refresh: () => draw(false),
    // The server's `diceClock` frame for the question that waits (`{ n, left, wait }`, whole seconds); it may come before the card is drawn.
    clock(msg) { frame = { n: msg.n, left: msg.left, at: Date.now() }; tick(); },
    // The table refused something (the engine's own words): if we had sent an answer, show why and let them try again.
    refused(msg) {
      if (modal.hidden) return;
      sent = false; error = msg; draw(true);
      modal.querySelector('.rp-err')?.scrollIntoView({ block: 'nearest' });
    },
    fresh() { frame = null; if (ticking) { clearInterval(ticking); ticking = null; } key = ''; opened = ''; if (broughtFor) { broughtFor = ''; bring(null); } sent = false; error = ''; quiet.clear(); calm.clear(); instr = null; autoKey = ''; modal.hidden = bar.hidden = true; document.body.classList.remove('rp-open', 'rp-compact'); },
  };
}
