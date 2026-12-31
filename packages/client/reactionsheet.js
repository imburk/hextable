// The Reactions section of the character sheet: which reactions a creature has, whether its Reaction
// is spent, and the standing instruction for each (rules reactions.js). Shown to the creature's
// controller and the DM only. It decides no rule: the list and the allowed values come from
// `reactionsOf`, and a change is sent as { type: 'reactions', actor, set: { id: when } }.
import { reactionsOf, instruction, defaultOf, WHEN, canReact, INSPIRATION, BARDIC_DIE } from './shared/reactions.js';
import { inFight } from './shared/engine.js';
import { hitChoicesOf, hitInstruction } from './shared/hitchoices.js';
import { RESISTANCE, INSTRUCTION, resistLeft, resistMax, lairShowHtml, isLegendary, countsText } from './legendary.js';
import { esc } from './esc.js';

export const TRIGGER = { leave: 'when a creature leaves its reach', hit: 'when it is hit by an attack', targeted: 'when a spell targets it', cast: 'when a creature it can see casts a spell', damaged: 'when a creature damages it',
  familiarDamaged: 'when its familiar takes damage: Resistance to it', attacks: 'when a creature under its effect makes an attack' };
const COST = { attack: 'Costs only the Reaction.', spell: 'Spends a spell slot.', feature: '', trait: '' };

// What a Reaction spell costs. A monster casts it through the line of its Spellcasting that lists it (#1519; #1522): no slot, a use of that line, or nothing when it is at will.
function costOf(e, r) {
  const f = r.kind === 'spell' && e.kind !== 'pc' ? (e.feats ?? []).find((x) => x.freeCast?.spells?.includes(r.id)) : null;
  if (!f) return COST[r.kind];
  return f.freeCast.atWill ? 'No spell slot: at will.' : `Spends a use of ${f.name}, no spell slot (${e.uses?.[f.id] ?? 0} of ${f.uses?.max ?? '?'} left).`;
}

// What was set for this creature: the DM is sent it on the creature, a player in `S.reactions`.
const setFor = (S, e) => e.reactions ?? S.reactions?.[e.id] ?? {};

// Same shape as the reaction list, with each one's current instruction. Empty if there is nothing to show.
export function reactionRows(S, e) {
  const set = setFor(S, e), at = { ...e, reactions: set };
  // A default that depends on who runs the creature (Investment of the Chain Master: `ask` for a player's) is worked out from the view.
  // The view is handed over for what only it can say: the Bardic die a creature holds is a lasting effect (rules reactions.js `holdsDie`; docs/specs/prompts.md, stage P1).
  return reactionsOf(e, S).map((r) => ({ ...r, now: instruction(at, r, S), dflt: defaultOf(r, S, e) }));
}

// The choices after a hit (Divine Smite; rules hitchoices.js): the DM is sent them on the creature as `hitChoices`, a player inside `S.reactions` with the reactions.
// Each has the engine's own default (`ask` for a creature a player runs and for a party character nobody has claimed, whose question is the DM's, #1527; else `never`), worked out by `hitInstruction` from the creature as the view has it.
const HIT_WHEN = { ask: 'Ask me', crit: 'Only on a critical hit', always: 'Always, when it fits', never: 'Never' };
export function hitRows(S, e) {
  const set = e.hitChoices ?? S.reactions?.[e.id] ?? {}, at = { ...e, hitChoices: set };
  return hitChoicesOf(e).map((c) => ({ ...c, now: hitInstruction(S, at, c), dflt: hitInstruction(S, { ...e, hitChoices: {} }, c) }));
}

// The Reactions tab's summary (docs/specs/player-screen.md, Decision 2; #1954): one line to a reaction, "Shield \u00b7 asks you", "Opportunity Attack \u00b7 always". The words are the engine's instruction in plain speech.
const SAYS = { ask: 'asks you', always: 'always', never: 'never', miss: 'only if it turns a hit into a miss', leveled: 'spells of level 1 or higher' };
export const reactionWords = (now) => SAYS[now] ?? WHEN[now] ?? String(now);
export const reactionLine = (r) => `${r.name} \u00b7 ${reactionWords(r.now)}`;

// What a `free` instruction waits for (#230): not a trigger of a Reaction, a moment of the fight.
const FREE_ON = { initiative: 'when you roll Initiative', damagingHit: 'when your hit deals damage (in a fight)' };       // damagingHit: a species' rider (Fire's Burn, Frost's Chill, Hill's Tumble; T122 (7))

// A reroll or an added die (`on: 'reroll'`) is for the rolls its own data names (#2392): Indomitable a failed saving throw, Tactical Mind a failed ability check. A `reroll` that names no
// roll is for a saving throw; an added die with `after` may follow a roll that did not fail.
const ROLL_WORDS = { check: 'an ability check', save: 'a saving throw', 'attack.roll': 'an attack roll' };
const orList = (x) => (x.length < 2 ? x[0] ?? '' : `${x.slice(0, -1).join(', ')} or ${x.at(-1)}`);
function rerollWords(f) {
  if (f?.reroll) return f.reroll.on === 'spellAttack' ? 'when you miss with a spell attack' : `when you fail ${orList(f.reroll.on === 'd20' ? Object.values(ROLL_WORDS) : [ROLL_WORDS.save])}`;
  const dice = (f?.modifiers ?? []).filter((m) => (m.onFail || m.after) && m.cost), rolls = orList(Object.keys(ROLL_WORDS).filter((on) => dice.some((m) => m.on === on)).map((on) => ROLL_WORDS[on]));
  return !rolls ? '' : dice.every((m) => m.after) ? `once you see the roll for ${rolls}` : `when you fail ${rolls}`;
}

// What a `free` row says under its name: when its moment comes, and what the instruction set now does. The Bardic die (docs/specs/prompts.md) is added to a failed attack roll or saving throw and
// spent when rolled; a reroll feature is for a failed save.
const DIE_NOW = { always: 'The die is spent when it is rolled.', ask: 'You are asked when it applies; it is spent only if you take it.', never: 'The die is not used.' };
const freeWords = (r, e) => (r.id === BARDIC_DIE ? ['when you fail an attack roll or a saving throw', DIE_NOW[r.now] ?? '']
  : [r.on === 'reroll' ? rerollWords((e.feats ?? []).find((f) => f.id === r.id)) : FREE_ON[r.on] ?? '', r.now === 'always' ? 'Spends a use when it applies.' : r.now === 'ask' ? 'You are asked when it applies; it is spent only if you take it.' : 'Does nothing until set to Always.']);

// `panel`: drawn in the action panel (ids are prefixed, so the sheet's own copy keeps its ids, and it has no heading or long note).
// The `free` instructions (Persistent Rage, Uncanny Metabolism, Indomitable, Disciplined Survivor) are not Reactions: they are listed apart, under their own heading,
// and say that they do nothing until set to Always.
// `edit` (panel only): the selects are drawn, with Done; otherwise the real Reactions are the summary and a Change button (#1954). The rest (the `free` ones, Legendary Resistance, Heroic Inspiration, the choices after a hit) keep their selects.
export function reactionsHtml(S, e, { panel = false, dm = false, edit = false } = {}) {
  const rows = reactionRows(S, e), hits = hitRows(S, e);
  if (!rows.length && !hits.length) return '';
  const fight = !!S.encounter && inFight(S, e.id), pre = panel ? 'ap-' : '';
  const lr = rows.find((r) => r.id === RESISTANCE), hi = rows.find((r) => r.id === INSPIRATION), real = rows.filter((r) => r.kind !== 'free'), free = rows.filter((r) => r.kind === 'free' && r.id !== RESISTANCE && r.id !== INSPIRATION);
  const status = fight && real.length ? `<p class="note rx-status" data-rx-status="${e.reactionUsed ? 'spent' : 'ready'}">Reaction this round: <b>${e.reactionUsed ? 'spent' : canReact(e) ? 'ready' : 'not available'}</b></p>` : '';
  const row = (r) => `<div class="rx${r.kind === 'free' ? ' rx-free' : ''}" data-rx="${esc(r.id)}">
      <label for="${pre}rx-${esc(r.id)}"><b>${esc(r.name)}</b><small>${esc((r.kind === 'free' ? freeWords(r, e) : [TRIGGER[r.on] ?? '', costOf(e, r)]).filter(Boolean).join(' · '))}</small></label>
      <select id="${pre}rx-${esc(r.id)}" data-rx-set="${esc(r.id)}">${r.options.map((o) => `<option value="${o}"${o === r.now ? ' selected' : ''}>${esc(WHEN[o] ?? o)}${o === r.dflt ? ' (default)' : ''}</option>`).join('')}</select>
    </div>`;
  const apart = free.length ? `<section class="rx-group" data-rx-group="free"><h4 class="rx-head">Chosen in advance, not Reactions</h4>
      <p class="note">These cost no Reaction and nothing else sets them off: each does nothing while set to Never. Always spends a use or Focus Point when its moment comes; Ask, where it is offered, asks you first.</p>${free.map(row).join('')}</section>` : '';
  // Legendary Resistance is a choice about a failed save, not a Reaction and not a use that waits for Always: its own words (legendary.md, Decision 6), and for the DM the lair and show switches.
  const lrRow = (r) => `<div class="rx rx-free" data-rx="${esc(r.id)}"><label for="${pre}rx-${esc(r.id)}"><b>${esc(r.name)}</b><small>${esc(['When it fails a saving throw', isLegendary(e) ? `${resistLeft(e)} of ${resistMax(e)} left` : ''].filter(Boolean).join(' · '))}</small></label>
      <select id="${pre}rx-${esc(r.id)}" data-rx-set="${esc(r.id)}">${r.options.map((o) => `<option value="${o}"${o === r.now ? ' selected' : ''}>${esc(INSTRUCTION[o] ?? WHEN[o] ?? o)}${o === r.dflt ? ' (default)' : ''}</option>`).join('')}</select></div>`;
  const legend = lr ? `<section class="rx-group" data-rx-group="legendary"><h4 class="rx-head">Legendary</h4>${lrRow(lr)}${S.settings?.legendaryResistance !== false ? '' : '<p class="note">Legendary Resistance is switched off for this table (DM tools, Table rules).</p>'}
      ${dm && isLegendary(e) ? `<div data-id="${esc(e.id)}">${lairShowHtml(e)}<p class="note">${esc(countsText(e))}</p></div>` : ''}</section>` : '';
  // Heroic Inspiration (#1312): not a Reaction and not set to Always to work; Ask is the default for a creature a player runs. Its own words.
  const hiRow = (r) => `<div class="rx rx-free" data-rx="${esc(r.id)}"><label for="${pre}rx-${esc(r.id)}"><b>${esc(r.name)}</b><small>${esc('Reroll a d20 of an attack roll, a saving throw or an ability check right after rolling it. Costs no Reaction.')}</small></label>
      <select id="${pre}rx-${esc(r.id)}" data-rx-set="${esc(r.id)}">${r.options.map((o) => `<option value="${o}"${o === r.now ? ' selected' : ''}>${esc(o === 'always' ? 'Always, when the roll would fail' : o === 'ask' ? 'Ask me' : WHEN[o] ?? o)}${o === r.dflt ? ' (default)' : ''}</option>`).join('')}</select></div>`;
  // After a hit: a spell cast right after the attack lands, as a Bonus Action. Sent as `hitChoices`, not `reactions`.
  const hitRow = (r) => `<div class="rx" data-hit="${esc(r.id)}"><label for="${pre}hit-${esc(r.id)}"><b>${esc(r.name)}</b><small>${esc('when your attack hits: a Bonus Action, and it spends a spell slot or the free use of its feature')}</small></label>
      <select id="${pre}hit-${esc(r.id)}" data-hit-set="${esc(r.id)}">${r.options.map((o) => `<option value="${o}"${o === r.now ? ' selected' : ''}>${esc(HIT_WHEN[o] ?? o)}${o === r.dflt ? ' (default)' : ''}</option>`).join('')}</select></div>`;
  const after = hits.length ? `<section class="rx-group" data-rx-group="hit">${hits.map(hitRow).join('')}</section>` : '';
  const summary = panel && real.length && !edit
    ? `<div class="rx-sum" data-rx-sum><ul>${real.map((r) => `<li data-rx-line="${esc(r.id)}">${esc(reactionLine(r))}</li>`).join('')}</ul><button type="button" class="rx-change" data-rx-change="open" aria-expanded="false">Change</button></div>` : '';
  const done = panel && real.length && edit ? '<div class="rx-sum-done"><button type="button" class="rx-change" data-rx-change="close" aria-expanded="true">Done</button></div>' : '';
  const body = (summary || real.map(row).join('') + done) + (hi ? hiRow(hi) : '') + after;
  if (panel) return `<section id="ap-rx">${status}${body}${apart}${legend}</section>`;
  return `<section id="sheet-reactions"><h3>Reactions</h3>${status}${body}${apart}${legend}<p class="note">Standing instructions: the engine follows them when the moment comes, even on someone else's turn. Only you and the DM see them.</p></section>`;
}

// #1988: Change opens the selects where the summary was; if the summary had been scrolled so only its button showed, the editor's top was above the fold. The click is seen here before the panel
// redraws (its own handler is bound after this one), and the next bind, for the drawn editor, brings its first row to the top of the scrolling pane (`scroll-margin-top`, style.css).
const opened = new WeakSet();
export function bindReactions(root, e, act) {
  for (const b of root.querySelectorAll('[data-rx-change="open"]')) b.addEventListener('click', () => opened.add(root));
  // After the click's own handler has moved the focus to Done (which scrolls Done into view, the bottom of the editor), a frame later.
  if (opened.delete(root)) (globalThis.requestAnimationFrame ?? ((f) => setTimeout(f, 0)))(() => root.querySelector('.rx')?.scrollIntoView?.({ block: 'start', inline: 'nearest' }));
  for (const c of root.querySelectorAll('[data-lg-set]')) c.onchange = () => act({ type: 'legendarySet', actor: e.id, set: { [c.dataset.lgSet]: c.checked } });
  for (const sel of root.querySelectorAll('[data-lg-self]')) sel.onchange = () => act({ type: 'legendarySet', actor: e.id, set: { self: sel.value === 'self' } });
  for (const sel of root.querySelectorAll('[data-hit-set]')) sel.onchange = () => act({ type: 'hitChoices', actor: e.id, set: { [sel.dataset.hitSet]: sel.value } });
  for (const sel of root.querySelectorAll('[data-rx-set]')) sel.onchange = () => act({ type: 'reactions', actor: e.id, set: { [sel.dataset.rxSet]: sel.value } });
}
