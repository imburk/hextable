// The Hands row (docs/specs/hands.md, Decision 11; stage R10c, #1998): what is in each hand of a character built from a sheet, Draw and Stow with what each would cost,
// and "Draw and attack" for an attack whose weapon is not in hand. Nothing here decides a rule: the cost is the engine's `wieldCost`, a refusal its own sentence
// (`heldRefusal`, `readyBy`), and a tap sends the same `wield` or `attack` (with `first`) the engine takes. Pure; actionpanel.js draws it and sends what it says.
import { copiesOf, handHolds, heldLight, lightName, needsBothHands, handsFull, handsHeld, handsUsed, heldRefusal, inHand, readyBy, shieldLoadsRefusal, weaponName } from './shared/weapons.js';
import { wieldCost, up } from './shared/engine.js';
import { weaponKey } from './shared/imbue.js';
import { esc } from './esc.js';

// What a change of weapon costs, in the words of the Hands row (`time` as `wieldCost` answers it).
export const COST_WORDS = { none: 'free', attack: 'free with your attack', free: 'free: your one interaction', action: 'Utilize action' };
export const costWords = (cost) => COST_WORDS[cost?.time ?? 'none'] ?? COST_WORDS.none;
// The same as a one-word chip.
export const COST_CHIP = { none: 'Free', attack: 'With attack', free: 'Free', action: 'Utilize' };

// The keys of the weapons a creature carries, once each (a weapon listed twice is two copies of one key: `copiesOf`).
export const carriedKeys = (e) => [...new Set((e?.attacks ?? []).filter((a) => typeof a?.weapon === 'string' && !a.spell && a.id === weaponKey(a)).map((a) => a.id))].filter((k) => weaponName(e, k) !== null);

// Does this creature have a Hands row: a character built from a sheet that keeps its hands, carries a weapon, is up and is not in another form (its weapons are part of the form).
export const hasHands = (S, e) => !!e && Array.isArray(e.hands) && !e.form && !e.dead && up(e) && carriedKeys(e).length > 0;

// One change the creature could make now: what it would be sent, what it costs, and why it cannot be made ('' if it can).
function change(S, e, send, name, dry) {
  const cost = wieldCost(S, e), stow = send.stow !== undefined;
  const own = cost.why || (!stow && handsUsed(S, e) >= 2 ? `${e.name} has no hand free for ${name}.` : '');
  const why = own || (dry ? dry(send) : '') || '';
  return { send, words: costWords(cost), time: cost.time, why };
}

// The Hands row of `e`: { rule, chips: [{ kind: 'weapon' | 'shield' | 'hold' | 'empty', label, key? }], stows: { key: change }, draws: [{ key, name, ...change }], summary } or null for a creature with none.
// `dry(action)` answers the engine's reason an action would be refused ('' if not), when the page can ask; without it the row's own reading of the cost is used.
export function handsRow(S, e, { dry = null } = {}) {
  if (!hasHands(S, e)) return null;
  const held = inHand(e) ?? [], holds = handHolds(S, e), chips = [], stows = {};
  for (const key of held) {
    const name = weaponName(e, key);
    chips.push({ kind: 'weapon', label: name, key, ...(needsBothHands(S, e, key) ? { both: true } : {}) });      // a Two-Handed weapon costs one hand to hold, and both to attack with (Decision 2)
    stows[key] ??= change(S, e, { type: 'wield', actor: e.id, stow: key }, name, dry);
  }
  if (e.shield) chips.push({ kind: 'shield', label: 'Shield' });
  const lit = litName(S, e);
  if (lit) chips.push({ kind: 'light', label: lit });      // a lit Torch, Lamp or Lantern takes a hand at a table that holds attacks to its hands (Decision 12)
  for (const t of holds) chips.push({ kind: 'hold', label: t.name });
  while (chips.length < 2) chips.push({ kind: 'empty', label: 'empty' });        // a third thing in hand is not cut off: a held creature (a grapple) always shows
  const draws = carriedKeys(e).filter((k) => held.filter((x) => x === k).length < copiesOf(e, k)).map((key) => {
    const name = weaponName(e, key);
    const note = handsHeld(S) ? shieldLoadsRefusal(S, e, e.attacks.find((a) => a.id === key)) : '';      // drawing it is allowed, but it cannot be loaded beside the Shield: the Hands row says so too
    return { key, name, ...(note ? { note: SHIELD_NOTE } : {}), ...change(S, e, { type: 'wield', actor: e.id, draw: key }, name, dry) };
  });
  return { rule: handsHeld(S), chips, stows, draws, summary: handsSummary(S, e) };
}

// The short reason a one-handed Ammunition weapon cannot be loaded beside a Shield (table rule), for a dim attack row and a Draw offer.
export const SHIELD_NOTE = 'Shield in the way (table rule)';
// "Torch (lit)": a lit light that takes a hand, at a table whose rule `weaponsInHand` is on; '' otherwise.
export const litName = (S, e) => (handsHeld(S) && heldLight(e) ? `${lightName(heldLight(e))} (lit)` : '');

// "Longsword and Shield", "Longsword", "nothing": what the creature holds, for the sheet and the row's label.
export function handsSummary(S, e) {
  if (!Array.isArray(e?.hands)) return '';
  const parts = [...(inHand(e) ?? []).map((k) => weaponName(e, k)), ...(e.shield ? ['Shield'] : []), ...(litName(S, e) ? [litName(S, e)] : []), ...handHolds(S, e).map((t) => `${t.name} (held)`)];
  return parts.length ? parts.join(' and ') : 'nothing';
}
export const sheetHandsHtml = (S, e) => (carriedKeys(e).length && Array.isArray(e.hands) && !e.form ? `<p class="note" id="sheet-hands">In hand: ${esc(handsSummary(S, e))}.</p>` : '');

// The row as HTML: a chip for each hand, and under them what the chip a player tapped offers (`open`: 'stow:<key>', 'empty' or 'shield'). `shield`: the Shield row of actionpanel.js (or null).
export function handsHtml(h, { open = '', shield = null } = {}) {
  if (!h) return '';
  const chip = (c) => {
    const id = c.kind === 'weapon' ? `stow:${c.key}` : c.kind === 'empty' ? 'empty' : c.kind === 'shield' ? 'shield' : '';
    const sub = c.kind === 'weapon' ? (c.both ? 'Stow · both hands to attack' : 'Stow') : c.kind === 'empty' ? 'Draw' : c.kind === 'shield' ? (shield ? 'Put away' : 'In hand') : c.kind === 'light' ? 'In hand' : 'Held';
    const tag = id ? 'button' : 'span';
    return `<${tag}${id ? ` type="button" data-hand="${esc(id)}" aria-expanded="${open === id}"` : ''} class="ap-hand ${c.kind}${c.both ? ' both' : ''}${open === id ? ' on' : ''}"><b>${esc(c.label)}</b><small>${esc(sub)}</small></${tag}>`;
  };
  const offer = (label, c, attr, extra = '') => `<button type="button" class="ap-handgo${c.why ? ' off' : ''}" ${attr} aria-disabled="${c.why ? 'true' : 'false'}"><span>${esc(label)}</span><small>${esc(c.why || extra || (c.note ? `${c.words} · ${c.note}` : c.words))}</small></button>`;
  let more = '';
  if (open.startsWith('stow:')) { const c = h.stows[open.slice(5)]; if (c) more = offer(`Stow ${h.chips.find((x) => x.key === open.slice(5))?.label ?? 'it'}`, c, `data-wield="${esc(open)}"`); }
  else if (open === 'empty') more = h.draws.length ? h.draws.map((d) => offer(`Draw ${d.name}`, d, `data-wield="draw:${esc(d.key)}"`)).join('') : '<small class="ap-handnote">Nothing else to draw.</small>';
  else if (open === 'shield' && shield) more = offer(shield.label, { why: shield.why, words: shield.chip || '' }, 'data-wield="shield"', shield.sub);
  return `<div class="ap-hands" role="group" aria-label="Hands"><span class="ap-handl">Hands</span>${h.chips.map(chip).join('')}</div>${more ? `<div class="ap-handoffer" role="group" aria-label="Change what is in hand">${more}</div>` : ''}`;
}

// "Draw and attack" (Decision 11, with R10d's client part): an attack `a` of `e` that the table's rule holds to its hands and whose weapon is not ready. null when nothing is in the way: the rule is off,
// the creature keeps no hands, or the weapon is ready. Else { why, first, words }: `why` is the engine's own sentence, `first` the one change that makes the attack allowed ({ draw: key } or { stow: key }) or
// null when none does (a Shield or a held creature is in the way), and `words` the button's text. A Bonus Action attack carries no change (engine/attacks.js), so it has no `first`.
export function drawFirst(S, e, a, { bonus = false } = {}) {
  if (!handsHeld(S) || !Array.isArray(e?.hands) || e.form) return null;
  const hold = heldRefusal(S, e, a);
  if (!hold) return null;
  const fix = bonus ? null : readyBy(S, e, a);
  const name = (k) => weaponName(e, k) ?? 'weapon';
  const why = handsFull(S, e, a) || hold, short = /free of your Shield/.test(why) ? SHIELD_NOTE : /is not in hand/.test(why) ? 'Sheathed' : 'Hands full';      // the dim row's words
  return { why, first: fix, short, words: fix ? (fix.draw !== undefined ? 'Draw and attack' : `Stow ${name(fix.stow)} and attack`) : '' };
}
// Whether a mode's `extra` is only the change of weapon (what the "Draw and attack" row arms) and so the plain row's own.
export const onlyFirst = (extra) => !!extra && Object.keys(extra).length === 1 && extra.first !== undefined;
