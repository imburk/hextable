// (Stage M4 of docs/specs/one-token-menu.md moved this panel into the Character screen of the menu and took the dock away: the tabs became the action groups, `groupsFor` below.)
// The action panel (docs/specs/table-ui.md, Decision 6, task T3): the card at the foot of the screen. Its head (name, Sheet, End turn),
// Hit Point bar and status line (with a small card on how each condition or lasting effect ends), and tabs chosen by what the
// table is doing, `panelContext(S, e)`. Built here: Explore (outside a fight, ranked by `rankExplore`), Attacks, Spells, Bonus, Move,
// Features, Items (gear, a Use row for each use of an item, Give... and Drop, what lies on the ground in reach, the light), Reactions (on another's turn) and Down.
//
// The top of this file is pure: it reads a state (a full state or a player's view) and the engine's own helpers, and returns
// plain data, so a test can drive it with no page. `initActionPanel` below is the only part that touches the page. Nothing here
// decides a rule: what can be done, and why not, is `usesFor`, `blocked`, `hideProblem` and `reactionsOf`; a tap sends the same
// action the bar sends.
import { gridOf, col as cellCol } from './shared/grid.js';
import { farUseRows, objectUses } from './objectuse.js';
import { blockerFor } from './objectstate.js';
import { moveOptions, acShown, unblocked, inFight, current, up, blocked, ownerOf, bonusActsOf, targetsFor, usesFor, itemUsesFor, hideProblem, passTargets, pickUpsFor, interactionOf, clockText, mod, aloft, FT, fromPool, attacksLeft, actionSpent, objectName } from './shared/engine.js';
import { actionProfile, rangeAt } from './shared/effects.js';
import { armed, isWeapon, baked } from './shared/imbue.js';
import { attackRefusal } from './shared/weapons.js';
import { handsRow, handsHtml, handsPlace, heldFirst, drawFirst, onlyFirst } from './handsrow.js';
import { heldItems, itemName, attuneMax, attuneProblem } from './shared/derive.js';
import { LIGHTS } from './shared/content/lights.js';
import { carriesLight } from './shared/engine/dm.js';
import { reactionsOf, canReact, WHEN } from './shared/reactions.js';
import { conditionName, conditionDef, untrainedGear, walksOn, incapacitatedBy } from './shared/modifiers.js';
import { shakeParts } from './shared/durations.js';
import { SPELLS, MONSTERS, CONTENT, rollLabel } from './shared/content/index.js';
import { lightAt } from './shared/sight.js';
import { under, apart, waterAt, landing, STEP_MAX } from './shared/space.js';
import { objectDef, objectHexes } from './shared/walls.js';
import { key as cellKey } from './shared/grid.js';
import { reactionsHtml, bindReactions, reactionRows, hitRows } from './reactionsheet.js';
import { noObjectWhy } from './objectaim.js';
import { lightObjects } from './lightaim.js';
import { studyOffers, studyRow } from './portalaim.js';
import { noWallWhy } from './wallpick.js';
import { gridPlan } from './accordion.js';
import { featureRows as baseFeatureRows, CHIP } from './features.js';
import { strikeChoices, slotAim, slotSub, skillBonus, isMonsterCast, monsterCast, castVia, usesLeft, leaveFeat } from './classes.js';
import { slotChoices } from './upcast.js';
import { shownName } from './tracker.js';
import { levelUpChip } from './levelup.js';
import { classTitle } from './buildsheet.js';
import { initSpellCards, spellAttrs } from './spellcard.js';
import { formationWhy, leads, shapeLabel, currentShape, leaderOf } from './formation.js';
import { rollers, rollMode, packReady } from './wallaim.js';
import { drifters, driftMode } from './driftaim.js';
import { againRows, isOpen } from './againaim.js';
import { leapState } from './leapui.js';
import { wallRows } from './hitwall.js';
import { strikeRows, holdRows, heldText, howHeldEnds } from './grapple.js';
import { esc } from './esc.js';

const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);

// #1840 (keyboard.md): the keys 1 to 9 choose the panel's tabs in the order they are drawn. The place of a digit key among them (0 to 8), or -1 for any other key.
export const digitIndex = (code) => { const m = /^Digit([1-9])$/.exec(code ?? ''); return m ? +m[1] - 1 : -1; };
// The tab a digit chooses: the one at that place among `ids` (the tabs drawn, in drawn order), or null when there are not that many.
export const tabAt = (ids, i) => (i >= 0 && i < ids.length ? ids[i] : null);

// ---------- which tabs, when ----------
export const TAB_LABEL = { explore: 'Explore', attacks: 'Attacks', spells: 'Spells', bonus: 'Bonus', move: 'Move', features: 'Features', items: 'Items', reactions: 'Reactions', down: 'Down' };
// The tabs that have rows today.
export const BUILT = new Set(['explore', 'reactions', 'down', 'attacks', 'spells', 'bonus', 'move', 'features', 'items']);

// Whether the Reactions tab is available for `e` now, and if not why, in words. A question waiting for this creature makes it
// active whatever else is true: `S.prompt` is what a player is sent, `S.pending` what the DM is sent.
export function reactionState(S, e, { dm = false } = {}) {
  const q = dm ? S.pending?.ask : S.prompt;
  const pending = !!q && !q.waiting && q.reactor === e.id;
  // A `free` instruction (Persistent Rage, Indomitable...) is not a Reaction: it does not make the Reaction usable, but it is on this tab (`free` counts them).
  const real = reactionsOf(e).filter((r) => r.kind !== 'free'), free = reactionsOf(e).length - real.length;
  const why = !real.length ? `${e.name} has no reactions.` : e.reactionUsed ? 'Reaction used this round.' : !canReact(e) ? `${e.name} can't take a reaction now.` : '';
  return { ok: !why, why, pending, free };
}

// The panel is a function of the state and the selected creature. `mine`: the viewer controls `e` (the DM controls all).
// Whether a turn opens on Spells although the creature has attacks (issue 678). The rule: a character (not a monster, and not a creature in a form such as
// Wild Shape, which opens on Attacks) opens on Spells when it can cast something worth casting and has no weapon worth using; otherwise Attacks.
// "A weapon worth using" is a weapon attack that hits for 5.5 or more on average (WEAPON_WORTH: a Mace with a +2 modifier, a Rapier, a Greatsword). Unarmed Strike (with its
// Bonus Action twin, Grapple and Shove, which are rows of it), improvised weapons and the d4 and d6 weapons a wizard carries (a Dagger, a Quarterstaff, also two-handed) are not: a
// wizard's cantrip beats them and grows with level. So a cleric with a mace and a paladin with a greatsword open on Attacks, a wizard with a dagger on Spells.
// "Something worth casting" is a spell that can be cast on this creature's turn at all (`time: 'action'`) and either a cantrip whose roll is an attack or a
// saving throw, or a levelled spell with a slot left. The action economy is left out on purpose (a spent Action does not flip the tab), and `initActionPanel` keeps
// the tab a turn opened on, so it does not move under the player when the last slot goes. A tab the player picked wins over all of this.
export const WEAPON_WORTH = 5.5;
const damageAvg = (d) => {
  const m = /^\s*(?:(\d+)d(\d+))?\s*([+-]\s*\d+)?\s*$/.exec(String(d ?? ''));
  return m ? (m[1] ? (+m[1] * (+m[2] + 1)) / 2 : 0) + (m[3] ? +m[3].replace(/\s/g, '') : 0) : 0;
};
// #1388: an Unarmed Strike that would do 0 or 1 damage (no Strength bonus): not worth a tap that swings at once when a cantrip is known.
export const poorStrike = (w) => !!w && /^unarmed-strike/.test(w.id ?? '') && damageAvg(w.damage) <= 1;
export function opensOnSpells(S, e) {
  if (e.form || e.actions || !e.spells?.length) return false;
  if ((e.attacks ?? []).some((a) => !/^unarmed-strike|-two-handed$/.test(a.id) && !/improvised/i.test(`${a.id} ${a.name}`) && damageAvg(a.damage) >= WEAPON_WORTH)) return false;
  return e.spells.some((id) => {
    const sp = SPELLS[id];
    if (!sp || sp.time !== 'action') return false;
    return sp.level > 0 ? slotChoices(e, sp).length > 0 : sp.roll === 'attack' || /^save:/.test(sp.roll ?? '');
  });
}

// Returns { situation, tabs: [{ id, label, built, ... }], default } with every tab the spec names; the shell draws the built ones.
export function panelContext(S, e, { mine = true, dm = false } = {}) {
  if (!e) return { situation: 'none', tabs: [], default: null };
  const tab = (id, extra = {}) => ({ id, label: TAB_LABEL[id], built: BUILT.has(id), ...extra });
  if (!mine) return { situation: 'watch', tabs: [], default: null };
  if (e.dead || !up(e)) return { situation: 'down', tabs: [tab('down')], default: 'down' };
  const fight = !!S.encounter && inFight(S, e.id);
  if (!fight) return { situation: 'explore', tabs: ['explore', 'spells', 'features', 'items'].map((id) => tab(id)), default: 'explore' };
  if (current(S) === e.id) {
    const armed = attackRows(S, e).length > 0;
    return { situation: 'turn', tabs: ['attacks', 'spells', 'bonus', 'move', 'features', 'items'].map((id) => tab(id)), default: armed && !opensOnSpells(S, e) ? 'attacks' : 'spells' };
  }
  const r = reactionState(S, e, { dm });
  return { situation: 'wait', tabs: ['reactions', 'spells', 'features', 'items'].map((id) => tab(id, id === 'reactions' ? { ok: r.ok, why: r.why, pending: r.pending, free: r.free } : { why: 'It isn\'t your turn.' })), default: 'reactions' };
}

// The tabs the shell draws: the built ones in the spec's order. `has` says which tabs have anything in them: Attacks, Spells, Features and Items are left out when
// empty (a wizard has no attack; a monster no features); Bonus and Move are always there on your turn, and a Bonus tab with nothing available says why.
export function visibleTabs(ctx, { spells = true, attacks = true, features = true, items = true } = {}) {
  const out = [];
  for (const t of ctx.tabs) {
    if (!t.built) continue;
    if ((t.id === 'attacks' && !attacks) || (t.id === 'spells' && !spells) || (t.id === 'features' && !features) || (t.id === 'items' && !items)) continue;
    out.push(t);
  }
  return out;
}

// Which tab is open. `pref`: 'auto' (the spec's default) or 'remember' (the last tab used in this situation). `last`: { [situation]: tab id }.
export function defaultTab(ctx, tabs, { pref = 'auto', last = {} } = {}) {
  const has = (id) => tabs.some((t) => t.id === id);
  if (pref === 'remember' && has(last[ctx.situation])) return last[ctx.situation];
  if (ctx.situation === 'wait') {
    const r = ctx.tabs.find((t) => t.id === 'reactions');
    if (r && (r.ok || r.pending) && has('reactions')) return 'reactions';
    if (has(last.wait)) return last.wait;
  }
  if (has(ctx.default)) return ctx.default;
  return has('spells') ? 'spells' : tabs[0]?.id ?? null;
}

// ---------- the Explore tab ----------
// The nearest other living party member: whom Follow picks if nobody is tapped.
export function nearestAlly(S, e) {
  const G = gridOf(S.map);
  return Object.values(S.entities).filter((x) => x.id !== e.id && x.side === 'party' && !x.dead)
    .sort((a, b) => G.dist(a.pos, e.pos) - G.dist(b.pos, e.pos))[0] ?? null;
}
// Why a spell cannot be cast now, in the engine's words ('' if it can).
// #1249 The one line for a caster whose gear bars every spell ('' when nothing does): the Cast group shows it even in a fight, where greyed rows are left out.
export const untrainedLine = (e) => { const unfit = untrainedGear(e); return unfit.length ? `${unfit.join(' and ')} worn without training: ${e.name} can't cast spells.` : ''; };
// #1249 The spell finder: rows whose name holds the typed text (case-insensitive substring); nothing typed keeps every row. It is offered only for a long list.
export const FIND_MIN = 8;
export const findSpells = (rows, q) => { const t = String(q ?? '').trim().toLowerCase(); return t ? rows.filter((r) => String(r.label ?? '').toLowerCase().includes(t)) : rows; };
export const findShown = (count, q) => count > FIND_MIN || String(q ?? '').trim() !== '';
const TURN_TIMES = ['action', 'bonus', 'reaction', 'free'];      // the casting times that fit in a turn; any other is a minute or more
// A spell that attacks with a weapon (True Strike, `weaponAttack`): each weapon record of `e` with the reason the cast would refuse it ('' for one it takes), as engine/casting.js `strikeFor` builds its list. `strikeFor` is not exported, so the
// words are kept in step with it here (the test in actionpanel.test.js sends the cast to the engine and compares).
const weaponStrike = (sp) => (sp.def.effects ?? []).some((st) => st?.weaponAttack);
function strikeList(S, e) {
  const why = (r) => !baked(r) ? 'it was made before the engine could change a weapon: remake it first (equip it, rest or level up)' : r.untrained ? `${e.name} is not proficient with it` : attackRefusal(S, e, r).replace(/\.$/, '');
  return (e.attacks ?? []).filter(isWeapon).map((r) => [r, why(r)]);
}
// The engine's refusal when no weapon fits ('' when one does, or the spell attacks with none): said before any aiming, so the row is greyed and no foe is tapped for nothing.
const strikeWhy = (S, e, sp) => {
  if (!weaponStrike(sp)) return '';
  const list = strikeList(S, e);
  return list.some(([, w]) => !w) ? '' : `${e.name} has no weapon ${sp.name} can attack with${list.length ? ` (${list.map(([r, w]) => `${r.name}: ${w}`).join('; ')})` : ' (it has no weapon)'}.`;
};
export function spellWhy(S, e, sp) {
  const unfit = untrainedLine(e);      // armour worn without training bars every spell (SRD Armor Training): said before any aiming
  if (unfit) return unfit;
  // A creature in a form (Wild Shape, Polymorph) casts nothing: the engine's own words (engine/casting.js), said before any aiming. A whole form (Polymorph) also cannot speak.
  if (e.form) return e.form.whole ? `${e.name} can't speak or cast spells in the form of a ${e.form.name}${(sp.def.components ?? []).includes('v') ? `, and ${sp.name} has a Verbal component` : ''}.` : `${e.name} can't cast spells in the form of a ${e.form.name}.`;
  const ritual = sp.def.ritual === true && !S.encounter && !!e.spells?.includes(sp.id);      // #1726: out of a fight a prepared Ritual needs no slot
  // A casting time longer than a turn (1 minute, 1 hour...) is refused in a fight (engine/casting.js): the row says so here, so it is not offered nor left as noise (#1751).
  if (S.encounter && !TURN_TIMES.includes(sp.time)) return `${sp.name} takes longer than a turn to cast, so it can't be cast during a fight.`;
  return blocked(S, e, sp.time) || (sp.level > 0 && !ritual && !slotChoices(e, sp).length && `${e.name} has no level ${sp.level} spell slots left.`) ||
    (sp.level > 0 && S.encounter?.flags.slot && 'Only one spell slot can be spent per turn.') || strikeWhy(S, e, sp);
}
// Features and spells that give Hit Points back, found by what the record says.
const HEAL_FEATS = ['second-wind', 'lay-on-hands'];
const hurt = (e) => e.maxHp > 0 && e.hp > 0 && e.hp <= e.maxHp / 2;

// Search and Study (#1541, DEBT T302): two ways to find what is hidden, one action each, `{ type: 'search', actor }` and `{ type: 'search', mode: 'study', actor }`. A Search is Wisdom (Perception) within 15 feet;
// a Study is Intelligence (Investigation) within 5 feet, and the only way to find what the engine keeps for it (the pits). The row is the same in a fight and out of one; `lead` (a fight's "Action · ") and the
// `chip`/`time` of the Move tab are the caller's. The engine's reason for a spent action greyes both.
export const FIND = {
  search: { label: 'Search', skill: 'perception', name: 'Perception', what: 'secret doors, traps, things hiding', feet: 15 },
  study: { label: 'Study', skill: 'investigation', name: 'Intelligence (Investigation)', what: 'pits, lids and catches in the floor', feet: 5 },
};
// How the log words a find (the check event carries `search: true`, and `study: true` for a Study, with `found` the count): { verb, end } or null for any other check.
export const findWords = (ev) => (ev?.search ? { verb: ev.study ? 'studies (Investigation)' : 'searches', end: ev.found ? ` and finds ${ev.found === 1 ? 'something' : `${ev.found} things`}.` : ' and finds nothing.' } : null);
export const findRow = (S, e, how, { lead = '', ...rest } = {}) => {
  const f = FIND[how];
  return { id: how, kind: 'send', label: f.label, ...rest, sub: `${lead}${f.name}${skillShown(S, e, f.skill)} · ${f.what} · ${f.feet} ft`,
    why: blocked(S, e, 'action'), send: how === 'study' ? { type: 'search', mode: 'study', actor: e.id } : { type: 'search', actor: e.id } };
};
// The Magic action of a running Detect Magic (#1574, DEBT T321; engine/features.js `search` with `mode: 'aura'`): one row beside Search and Study while the creature's own Detect Magic lasts. It rolls nothing and costs the action
// in a fight; the engine's own refusal (a reading that senses no magic, a spent action) is the row's `why`, asked of `dry` as Study's is (an answer that cannot be had leaves the row open for the table to decide). What the
// client reads is the creature's own lasting effects, which a player is sent; the readings come back as a `privateNote` to its runner, which the log shows.
export const detectsMagic = (S, e) => (S.effects ?? []).some((fx) => fx?.source === e.id && (SPELLS[fx.spell]?.def?.effects ?? []).some((st) => st?.sense === 'magic'));
export const auraRow = (S, e, dry = null, { lead = '', ...rest } = {}) => {
  if (!detectsMagic(S, e)) return null;
  const send = { type: 'search', actor: e.id, mode: 'aura' };
  return { id: 'aura', kind: 'send', label: 'Aura (Detect Magic)', ...rest, sub: `${lead}Magic action · see the aura and school of what bears magic, within 30 ft`, why: blocked(S, e, 'action') || (typeof dry === 'function' ? dry(send) : ''), send };
};
const dimHere = (S, e) => {
  if (S.settings?.sight !== 'light') return false;
  if (S.sight?.rule === 'light') return !!S.sight.light?.[under(S.map, e.pos)?.level]?.[cellCol(e.pos)];       // a player is sent which tiles are not Bright
  try { return lightAt(S, e.pos) !== 'bright'; } catch { return false; }
};
// Whether a party member is under half or has spent spell slots: the DM's rests are then worth offering first.
const wearyParty = (S) => Object.values(S.entities).some((x) => x.side === 'party' && x.kind === 'pc' && !x.dead && (hurt(x) || x.hp <= 0 || Object.keys(x.slotsMax ?? {}).some((l) => (x.slots?.[l] ?? 0) < x.slotsMax[l])));

// What to offer outside a fight, most likely first (Decision 6). Rows: { id, kind, label, sub, why, send?, ... }. `kind` says what a tap does:
// an action to send (`send`), `follow` (arm a tap on a party member), `jump` (go to a row of another tab), `ritual`, `shortRest`, `check`.
// The first four are drawn as large buttons, the rest under "More". Inputs: `dm`; `mode` (follow armed); `found`: a `noticed` or
// `triggered` event came in the last two updates.
// An open Short Rest (#1238): the die a creature spends next is its largest left, plus its Constitution modifier (at least 1 Hit Point back). `restOpen.ids` is sent to players
// filtered to the creatures they know of. One row for a creature the rest names, in the Rest group; the engine checks again and says why it refuses.
export const dieOf = (e) => (e.hdBy ? Math.max(0, ...Object.keys(e.hdBy).filter((d) => e.hdBy[d] > 0).map(Number)) : 0) || e.hitDie || 0;
export const restOpenFor = (S, e) => !!e && !S.encounter && Array.isArray(S.restOpen?.ids) && S.restOpen.ids.includes(e.id) && e.side === 'party' && !e.dead;
export function hitDieRows(S, e) {
  if (!restOpenFor(S, e)) return [];
  const n = e.hd ?? 0, m = e.abil ? mod(e.abil.con) : 0;
  const why = e.hp <= 0 ? `${e.name} is at 0 Hit Points and can't spend Hit Point Dice.` : n < 1 ? `${e.name} has no Hit Point Dice left.` : '';
  // Dice of more than one size left: a row for each size, largest first, each sending its `size` (SRD: the player chooses which to spend).
  const sizes = e.hdBy ? Object.keys(e.hdBy).filter((d) => e.hdBy[d] > 0).map(Number).sort((a, b) => b - a) : [];
  const row = (size, many) => ({ id: many ? `spendHitDie:${size}` : 'spendHitDie', kind: 'send', label: `Spend a Hit Die (d${size}${m ? ` ${m < 0 ? '-' : '+'} ${Math.abs(m)}` : ''})`,
    sub: `HP ${e.hp}/${e.maxHp} · ${many ? `${e.hdBy[size]} d${size} of ` : ''}${n} Hit Point Di${n === 1 ? 'e' : 'ce'} left · the Short Rest is open`, why,
    send: many ? { type: 'spendHitDie', id: e.id, size } : { type: 'spendHitDie', id: e.id }, grid: true });
  return sizes.length > 1 ? sizes.map((d) => row(d, true)) : [row(dieOf(e), false)];
}

const VERB_IDS = ['search', 'hide', 'follow', 'stopFollow', 'lead', 'formation'];
export function rankExplore(S, e, { dm = false, mode = null, found = false, dry = null, under = false } = {}) {
  const enc = S.encounter, row = (r) => ({ sub: '', why: '', ...r });
  // 1. Objects in reach: those that can be done first.
  const uses = usesFor(S, e).map((u) => row({ id: `use:${u.object}:${u.verb}`, kind: 'use', label: u.label,
    sub: `${u.name}${enc ? (u.time === 'free' ? ' · free once a turn' : ' · Action') : ''}`, why: u.why, send: { type: 'use', actor: e.id, object: u.object, verb: u.verb } }));
  const study = studyOffers(S, e, dry).map((o) => row(studyRow(e, o)));      // #974: a circle within 5 feet whose sigil the engine would let it learn
  const objects = [...uses.filter((u) => !u.why), ...study, ...uses.filter((u) => u.why)];
  // 1b. A hold: breaking free (nothing is spent outside a fight) and letting go come first, since a held creature can't walk.
  const holds = holdRows(S, e), hold = [...holds.escape, ...holds.letGo].map((r) => row(r));
  // 2. Following. "Lead the party" is for whoever controls `e` (a player for their own creature, the DM for anyone; this panel is only ever
  // drawn for a creature the viewer controls), and "Formation..." while someone follows `e` (formation.js).
  const follows = []; let formationRow = null;
  if (!inFight(S, e.id) && e.side === 'party') {
    const leader = e.follow && S.entities[e.follow];
    if (leader) follows.push(row({ id: 'stopFollow', kind: 'send', label: 'Stop following', sub: `Following ${leader.name}`, send: { type: 'follow', actor: e.id, leader: null } }));
    else {
      const armed = mode?.kind === 'follow', near = nearestAlly(S, e);
      follows.push(row({ id: 'follow', kind: 'follow', armed, label: armed ? 'Follow nearest' : 'Follow', sub: armed ? (near ? `${near.name} · or tap someone` : 'Tap a party member') : 'Walk behind someone',
        why: near ? '' : 'Nobody else in the party to follow.', send: near ? { type: 'follow', actor: e.id, leader: near.id } : null }));
    }
    if (!enc) {
      const why = formationWhy(S, e, { dm: true, mine: true });
      if (leads(S, e)) follows.push(formationRow = row({ id: 'formation', kind: 'formation', label: 'Formation…', sub: `Now: ${shapeLabel(currentShape(e))}`, why }));
      follows.push(row({ id: 'lead', kind: 'lead', label: 'Lead the party', sub: 'Everyone follows, in the shape you used last', why, send: { type: 'partyFollow', leader: e.id } }));
    }
  }
  // 3. Hurt: the healing this creature can do now, as shortcuts to its rows in Spells and Features, and the DM's rests.
  const aid = [];
  if (hurt(e)) {
    for (const id of e.spells ?? []) {
      const sp = SPELLS[id];
      if (sp?.heals && !spellWhy(S, e, sp)) aid.push(row({ id: `heal:${id}`, kind: 'jump', label: sp.name, sub: `${sp.level ? 'Slot' : 'Cantrip'}${sp.time === 'bonus' ? ' · Bonus' : ''} · heals`, jump: `spell:${id}`, jumpTab: 'spells' }));
    }
    for (const f of e.feats ?? []) {
      if (!HEAL_FEATS.includes(f.id)) continue;
      const left = f.uses ? (e.uses?.[f.id] ?? 0) : null;
      if (blocked(S, e, f.action?.time === 'free' ? null : f.action?.time ?? 'action') || (left !== null && left < 1)) continue;
      aid.push(row({ id: `heal:${f.id}`, kind: 'jump', label: f.name, sub: `${left === null ? '' : `${left} left · `}heals`, jump: `feat:${f.id}`, jumpTab: 'features' }));
    }
    if (e.features?.secondWind && !(e.feats ?? []).some((f) => f.id === 'second-wind') && e.uses?.secondWind > 0 && !blocked(S, e, 'bonus'))
      aid.push(row({ id: 'heal:secondWind', kind: 'jump', label: 'Second Wind', sub: `${e.uses.secondWind} left · heals`, jump: 'feat:secondWind', jumpTab: 'features' }));
  }
  const rests = dm && !enc ? [
    row({ id: 'shortRest', kind: 'shortRest', label: 'Short rest…', sub: 'Choose who spends Hit Point Dice' }),
    row({ id: 'longRest', kind: 'send', label: 'Long rest', sub: 'The party', send: { type: 'rest' } })] : [];
  const weary = wearyParty(S);
  // 5. Search is always offered. Where nothing else finds things it is in the top four; where passive Perception does part of the work it drops below.
  const search = row(findRow(S, e, 'search', { lead: enc ? 'Action · ' : '' })), studied = row(findRow(S, e, 'study', { lead: enc ? 'Action · ' : '' }));       // Study sits next to Search (#1541)
  // 6. Light, when the party sees by light and it is not Bright here and this creature carries none.
  const dark = !e.light && dimHere(S, e) ? [(({ label, why, send }) => row({ id: 'light', kind: 'send', label, sub: 'It is not bright here', why, send }))(lightRow(S, e, { dm }))] : [];
  // 7. Hide, with the engine's reason when it cannot be done.
  const hideTime = e.features?.nimbleEscape ? 'bonus' : 'action';
  const hide = e.hiding ? row({ id: 'hide', kind: 'none', armed: true, label: 'Hidden', sub: `Stealth ${e.hiding.dc} to find`, why: 'Already hidden: an attack, a spoken spell or a noise gives it away.' })
    : row({ id: 'hide', kind: 'send', label: 'Hide', sub: `${enc ? (hideTime === 'bonus' ? 'Bonus · ' : 'Action · ') : ''}Stealth${skillShown(S, e, 'stealth')} · DC 15`,
      why: (enc && inFight(S, e.id) ? blocked(S, e, hideTime, 'hide') : '') || hideProblem(S, e), send: { type: 'hide', actor: e.id } });
  // 8. Rituals: out of a fight the sheet offers "As a Ritual" (the default, no slot) or "With a slot" (#1726); in a fight only the slot cast.
  const rituals = (e.spells ?? []).filter((id) => SPELLS[id]?.def.ritual).map((id) => {
    const sp = SPELLS[id], armed = mode?.kind === 'spell' && mode.id === id;
    return row({ id: `ritual:${id}`, kind: 'ritual', spell: id, armed, label: sp.name, sub: `Ritual · ${!sp.level ? 'Cantrip' : S.encounter ? 'Slot' : 'no slot, 10 min'}`, roll: sp.roll ?? null, why: spellWhy(S, e, sp) });
  });
  // 9. A check, from the sheet's skills.
  const check = row({ id: 'check', kind: 'check', label: 'Check…', sub: 'Skills, on the sheet' });

  const head = [...hold, ...objects, ...dark], tail = [hide, ...rituals, check];       // #2036: in the dark the light is among the first rows, not under Hide
  // A hurt creature's healing comes before Formation...: the party follows its first hero from the start of a solo game, so Formation... is
  // there from the first turn and would push the healing under More (#671).
  const base = aid.length && formationRow ? [...follows.filter((r) => r !== formationRow), ...aid, formationRow, ...(weary ? rests : [])] : [...follows, ...aid, ...(weary ? rests : [])];
  let list;
  if (found) list = [...head, search, ...base, ...tail];                                  // something was just found or sprung: Search moves up
  else if ((S.settings?.passiveFind ?? 'off') === 'off') {
    const top = [...head, ...base]; top.splice(Math.min(top.length, 3), 0, search); list = [...top, ...tail];
  } else list = [...head, ...base, search, ...tail];
  if (found) { const i = list.indexOf(search); if (i > 3) { list.splice(i, 1); list.splice(3, 0, search); } }
  list.splice(list.indexOf(search) + 1, 0, studied);
  const aura = auraRow(S, e, dry, { lead: enc ? 'Action · ' : '' }), auraAt = aura ? row(aura) : null;       // the Magic action sits after Study (#1574)
  if (auraAt) list.splice(list.indexOf(studied) + 1, 0, auraAt);
  if (!weary) list.push(...rests);
  // `under` (#1957, Decision 6): the four verbs and Lead's second line are drawn by `exploreRows` above this list, so they are left out of it, and the first four of what remains are the tiles.
  if (under) { const rest = list.filter((r) => !VERB_IDS.includes(r.id)); return rest.map((r, i) => ({ ...r, grid: i < 4 || r === studied || r === auraAt })); }
  // Study is the one action that finds a pit (#1550, DEBT T303 (2)): it is a tile where a player looks, beside Search. When Search is the fourth tile that makes five (the last spans both columns), and nothing leaves the grid.
  // "Lead the party" is the row a party uses most outside a fight: it is a tile wherever it falls, so levers and winches in reach (they come first) do not push it under More (#1715).
  return list.map((r, i) => ({ ...r, grid: i < 4 || r === studied || r === auraAt || r.id === 'lead' }));
}

// ---------- Exploring: four fixed verbs, Lead's second line, a friend is down (docs/specs/player-screen.md, Decision 6; #1957) ----------
// `exploreRows` is what the Explore group shows: the verbs Search, Hide, Follow and Lead first, always, in that order (`verb`), then the line under them when someone leads (`line`: "Leading · two abreast · Change",
// or "Pip leads · Take the lead"), then each friend at 0 Hit Points (`top`), then `rankExplore`'s rows under them. Nothing here decides a rule: a verb is greyed with the engine's own reason
// (`blocked`, `hideProblem`, `formationWhy`), and the Medicine check is the engine's `stabilize` (the same row the Heal group has).
export function exploreVerbs(S, e) {
  const enc = S.encounter, party = e.side === 'party', fight = inFight(S, e.id);
  const found = findRow(S, e, 'search');
  const search = { id: 'search', kind: 'send', verb: true, label: 'Search', sub: `Perception${skillShown(S, e, 'perception')} · ${FIND.search.feet} ft`, why: found.why, send: found.send };
  const hideTime = e.features?.nimbleEscape ? 'bonus' : 'action';
  const hide = e.hiding ? { id: 'hide', kind: 'none', verb: true, armed: true, label: 'Hidden', sub: `Stealth ${e.hiding.dc} to find`, why: 'Already hidden: an attack, a spoken spell or a noise gives it away.' }
    : { id: 'hide', kind: 'send', verb: true, label: 'Hide', sub: `Stealth${skillShown(S, e, 'stealth')} · DC 15`, why: (enc && fight ? blocked(S, e, hideTime, 'hide') : '') || hideProblem(S, e), send: { type: 'hide', actor: e.id } };
  const leadWhy = formationWhy(S, e, { dm: true, mine: true }), near = party ? nearestAlly(S, e) : null, leader = party && e.follow && S.entities[e.follow];
  const follow = leader ? { id: 'stopFollow', kind: 'send', verb: true, armed: true, label: 'Following', sub: 'Tap to stop', why: '', send: { type: 'follow', actor: e.id, leader: null } }
    : { id: 'follow', kind: 'follow', verb: true, armed: false, label: 'Follow', sub: 'Walk behind someone', send: near ? { type: 'follow', actor: e.id, leader: near.id } : null,
      why: !party ? 'Only a member of the party can follow.' : fight || enc ? 'Nobody falls into line in a fight.' : near ? '' : 'Nobody else in the party to follow.' };
  const lead = { id: 'lead', kind: 'lead', verb: true, label: 'Lead', sub: 'Everyone walks behind you', why: leadWhy, send: { type: 'partyFollow', leader: e.id } };
  return [search, hide, follow, lead];
}
// Lead's second line (Decision 6): while `e` leads, the shape and Change (the formation popup at once); while someone else leads, who, and Take the lead. Nothing when nobody leads, or in a fight.
export function leadLine(S, e) {
  if (S.encounter || e.side !== 'party' || e.dead) return null;
  const why = formationWhy(S, e, { dm: true, mine: true });
  if (leads(S, e)) return { id: 'formation', kind: 'formation', line: true, text: `Leading · ${shapeLabel(currentShape(e)).toLowerCase()}`, label: 'Change', why };
  const L = leaderOf(S, e);
  return L ? { id: 'takeLead', kind: 'lead', line: true, text: `${L.name} leads`, label: 'Take the lead', why, send: { type: 'partyFollow', leader: e.id } } : null;
}
// A friend is down: each party member at 0 Hit Points that the viewer sees and that is not dead, as a header row (the bad colour, a sign), under it each healing spell and each healing item `e` can use on
// them (a row that arms or sends with them already chosen; greyed, with the reason, when they are out of reach), or the line that `e` has none, then Stabilise with Medicine. `mode` is the armed mode.
// A creature that is itself at 0 Hit Points is on the Down page and is offered none.
export function friendRows(S, e, { mode = null } = {}) {
  if (!e.pos || e.dead || e.hp <= 0 || e.side !== 'party') return [];
  const fighting = !!S.encounter && inFight(S, e.id), G = gridOf(S.map);
  const friends = Object.values(S.entities).filter((t) => t.id !== e.id && t.side === 'party' && !t.dead && !t.hidden && t.pos && t.hp <= 0).sort((a, b) => a.name.localeCompare(b.name));
  if (!friends.length) return [];
  const spells = (e.spells ?? []).map((id) => SPELLS[id]).filter((sp) => sp?.heals && sp.aim === 'creature' && !sp.area && !spellWhy(S, e, sp));
  const items = itemRows(S, e).uses.filter((r) => healsRow(r) && !r.why && !r.aimed && r.reach > 0 && !(r.upTo > r.level));
  const stab = stabilizeRows(S, e), out = [];
  for (const f of friends) {
    const stable = !!f.cond?.stable, feet = G.dist(e.pos, f.pos) * FT;
    out.push({ id: `down:${f.id}`, kind: 'none', top: true, sign: '⚠', bad: true, label: `${f.name} is ${stable ? 'stable' : 'dying'} (0 HP)`,
      sub: fighting ? '' : stable ? 'Healing brings them back up.' : `Outside a fight, each 6 seconds that pass rolls ${f.name}'s death save.`, why: '' });
    let any = false;
    for (const sp of spells) {
      const near = targetsFor(S, e, { spell: sp.id }).includes(f.id), reach = rangeAt(sp.def, e.level);
      const armed = mode?.kind === 'spell' && mode.id === sp.id && !mode.item && !mode.again && mode.picked?.[0] === f.id;
      out.push({ id: `heal:${f.id}:${sp.id}`, kind: 'friendspell', top: true, spell: sp.id, target: f.id, armed, label: `${sp.name} on ${f.name}`, chip: CHIP[sp.time] && sp.time !== 'free' ? CHIP[sp.time] : '', time: sp.time,
        sub: `${sp.level ? 'Slot' : 'Cantrip'} · heal ${sp.heal?.dice ?? ''}`.trim(), why: near ? '' : `${f.name} is ${feet} ft away: ${sp.name} reaches ${reach > 0 ? `${reach} ft` : 'a creature you touch'}.` });
      any = true;
    }
    for (const r of items) {
      const near = r.targets.some((t) => t.id === f.id);
      out.push({ id: `heal:${f.id}:${r.id}`, kind: 'frienditem', top: true, target: f.id, label: `${r.itemName ?? r.label} on ${f.name}`, sub: r.sub, chip: r.chip, time: r.time,
        why: near ? '' : `${f.name} is ${feet} ft away: it is given within ${r.reach} ft.`, send: { ...r.send, target: f.id } });
      any = true;
    }
    if (!spells.length && !items.length) out.push({ id: `nohealing:${f.id}`, kind: 'none', top: true, label: `${e.name} has no healing spell or item.`, sub: '', why: '' });
    const st = stab.find((x) => x.id === `stabilize:${f.id}`);
    if (st) out.push({ ...st, top: true, label: 'Stabilise with Medicine (DC 10)', sub: fighting ? 'Takes the Action' : 'A round of time' });
  }
  return out;
}
export function exploreRows(S, e, { dm = false, mode = null, found = false, dry = null } = {}) {
  const line = leadLine(S, e);
  return [...exploreVerbs(S, e), ...(line ? [line] : []), ...friendRows(S, e, { mode }), ...rankExplore(S, e, { dm, mode, found, dry, under: true })];
}

// ---------- what the martial classes added (#230, DEBT T19) ----------
// The Features rows of features.js, with three things the record says and that file does not: the Focus Point versions of Patient Defense and Step of the Wind (a feature
// with `action.acts` paid from another feature's pool: what it spends and what it does, greyed when the pool is empty), a feature that works through a standing instruction
// (Persistent Rage, Indomitable...: what it is set to now, and that it does nothing until set), and a use that another pool can pay for (Intimidating Presence).
const ACT_NAME = { dash: 'Dash', disengage: 'Disengage', dodge: 'Dodge', hide: 'Hide', search: 'Search' };
export function featureRows(S, e, { mode = null } = {}) {
  const rows = baseFeatureRows(S, e, { mode }), free = reactionRows(S, e).filter((r) => r.kind === 'free');
  return rows.map((r) => {
    const f = (e.feats ?? []).find((x) => `feat:${x.id}` === r.id);
    if (!f) return r;
    // A monster's Spellcasting (#1522): the row names its spells and says at will or how many are left today. A line of only Reaction spells has no button: the Reactions tab sets it.
    if (isMonsterCast(e, f)) { const mc = monsterCast(e, f); return mc.casts.length ? { ...r, sub: mc.sub } : { ...r, label: mc.label, sub: mc.sub, chip: 'Reaction' }; }
    const a = f.action, fr = free.find((x) => x.id === f.id);
    // A feature that only heals its user (Second Wind of a built Fighter) is greyed at full Hit Points, as the hand-typed Second Wind was: the engine would spend the use for nothing.
    if (!r.why && r.kind === 'send' && a?.target?.self && a.effects?.length && a.effects.every((x) => x.heal !== undefined) && e.hp >= e.maxHp) return { ...r, why: `${e.name} is at full Hit Points.` };
    // A feature that costs a spell slot (`cost.slot`): the row says so, with the lowest level and what a higher slot adds (the chooser of classes.js lets the player pick the level).
    if (r.kind === 'chooser' && slotAim(f)) return { ...r, sub: slotSub(e, f) };
    if (fr && r.kind === 'none') {
      return { ...r, chip: 'Not a Reaction', sub: `Standing instruction: ${WHEN[fr.now] ?? fr.now}${fr.now === 'always' ? '' : '. Does nothing until set to Always'}. Set it on the Sheet or the Reactions tab` };
    }
    if (a?.acts && a.cost?.resource && !f.uses) {
      const pool = (e.feats ?? []).find((x) => x.id === a.cost.resource), n = a.cost.n ?? 1, left = e.uses?.[a.cost.resource] ?? 0;
      const sub = `Spend ${n} ${/focus/i.test(pool?.name ?? '') ? 'Focus Point' : pool?.name ?? 'point'}${n === 1 ? '' : 's'}: ${a.acts.map((x) => ACT_NAME[x] ?? x).join(' and ')}. The free version is a Bonus Action row of its own`;
      return { ...r, sub, why: r.why || (left < n ? `${e.name} has no uses of ${pool?.name ?? a.cost.resource} left.` : '') };
    }
    return r;
  });
}

// Brutal Strike and Cunning Strike (`attack.brutal`, `attack.cunning`): the row after an attack that can take them. It opens the card of classes.js where the choice is made and the
// attack armed with it; `why` is the attack's own reason, else the choices' reasons when none can be made now.
function strikeRow(S, e, a, base, mode) {
  const ch = strikeChoices(S, e, a);
  if (!ch) return null;
  const what = [ch.use, ch.brutal, ch.cunning].filter(Boolean).map((o) => o.name).join(' or ');
  const bits = [ch.use ? `${ch.use.name} changes the weapon` : '', ch.brutal ? `${ch.brutal.dice} more damage and an effect, no Advantage` : '', ch.cunning ? `${ch.cunning.dice} dice of Sneak Attack${ch.cunning.dice ? ' for effects' : ''}` : ''].filter(Boolean);
  const offered = [ch.use, ch.brutal, ch.cunning].filter(Boolean), stuck = offered.every((o) => o.why);
  return { id: `strike:${a.id}`, kind: 'strike', attack: a.id, label: `${a.name} with ${what}`, sub: bits.join(' · '), chip: base.chip, time: base.time, armed: armedBy(mode, 'attack', a.id) && !!mode.extra && !onlyFirst(mode.extra),
    why: base.why || (stuck ? offered[0].why : '') };
}

// ---------- the Attacks, Bonus, Move and Features tabs (T4a) ----------
// Each returns rows of one shape: { id, kind, label, sub, why, chip, time, armed, ... }. `kind` says what a tap does: `send` (an action to send, `send`), `arm`
// (set the mode `mode`; a tap on the armed row puts it down again), `spell` (cast `spell`, or arm it), `chooser` (open the card of `feature`), `fly` (`delta` feet
// to the height the next move ends at) or `none` (nothing to tap). `why` is the engine's reason a row cannot be used now ('' if it can); the shell writes it on the
// row. `time` is what it costs ('action', 'bonus', 'reaction', 'free' or null) and `chip` its words. The Bonus tab is a filter on the others by `time`.
const armedBy = (mode, kind, id) => !!mode && mode.kind === kind && mode.id === id;

// The attack record as it stands under a spell or feature that changes the weapon (imbue.js): a new record, or the same one.
export const imbuedAttack = (S, e, a) => armed(S, e, a);
// Haste's extra action takes one plain attack: not a Multiattack, not an action that recharges or has uses (engine/attacks.js `takeAction`).
const plainAttack = (def, p, time) => time === 'action' && !def.multiattack && !def.recharge && !def.uses && (p.roll === 'melee' || p.roll === 'ranged');
// Attacks: a character's `attacks`, or a monster's `actions` (Multiattack, recharge, uses a day).
export function attackRows(S, e, { mode = null } = {}) {
  const b = S.encounter?.budget, mineTurn = !!b && current(S) === e.id, rows = [];
  if (e.actions) {
    for (const def of e.actions) {
      const p = actionProfile(def);
      if (e.bond?.noAttack && (def.multiattack || p.roll === 'melee' || p.roll === 'ranged')) continue;      // a familiar can't attack: the engine would refuse the row (companions.md, Decision 1)
      const armed = armedBy(mode, 'action', def.id), time = p.time === 'bonus' ? 'bonus' : 'action';
      const pooled = mineTurn && !!b.attacks && fromPool(b, def.id);
      const why = (pooled ? blocked(S, e, null) : blocked(S, e, time, plainAttack(def, p, time) ? 'attack' : null)) || actionSpent(e, def) || (def.multiattack && !S.encounter ? `${def.name} is for a fight. Use one of its attacks to start one.` : '');
      const reach = p.reach ? `reach ${p.reach} ft` : p.range ? `range ${p.range[0]}/${p.range[1]} ft` : '';
      const sub = [p.short, p.bonus !== undefined ? signed(p.bonus) : '', p.dc ? `DC ${p.dc}` : '', reach, p.recharge ? `recharge ${p.recharge[0]}–6${e.spent?.[def.id] ? ' (not yet)' : ''}` : '', p.uses ? `${e.charges?.[def.id] ?? p.uses.n}/day left` : ''].filter(Boolean).join(' · ');
      const sends = p.aim === 'multi' || p.aim === 'self' || p.aim === 'none';
      rows.push({ id: `act:${def.id}`, label: def.name, sub, why, chip: pooled ? 'Multiattack' : CHIP[time], time: pooled ? null : time, armed,
        ...(sends ? { kind: 'send', send: { type: 'act', actor: e.id, action: def.id } }
          : { kind: 'arm', arm: { kind: 'action', id: def.id }, mode: { kind: 'action', id: def.id, area: p.aim === 'area', aim: null } }) });
    }
    return rows;
  }
  for (const a of e.bond?.noAttack ? [] : heldFirst(S, e, e.attacks ?? [])) {       // #2017: with the table's rule on, the weapon in hand first; else the sheet's order (handsrow.js `heldFirst`)
    const armed = armedBy(mode, 'attack', a.id), flurry = !!b?.bonusAttacks && b.bonusAttacks.with === a.id && b.bonusAttacks.left > 0;
    const bonusTime = !flurry && a.time === 'bonus', pooled = mineTurn && !flurry && !bonusTime && !!b.attacks && fromPool(b, a.id);
    const time = flurry || pooled ? null : bonusTime ? 'bonus' : 'action';
    const reach = a.type === 'melee' ? `reach ${a.reach ?? 5} ft` : a.range ? `range ${a.range[0]}/${a.range[1]} ft` : '';
    const w = imbuedAttack(S, e, a);       // a weapon a spell or feature has changed shows its changed numbers (imbue.js)
    const hf = drawFirst(S, e, a, { bonus: flurry || bonusTime });       // handsrow.js: the table holds attacks to the weapons in hand and this one is not ready
    const row = { id: `atk:${a.id}`, kind: 'arm', label: a.name, ...(hf ? { unready: true } : {}), sub: [hf ? (hf.first ? hf.words : hf.short) : '', `${signed(w.bonus)} to hit`, `${w.damage} ${[w.dtype, ...(w.alt ?? [])].join(' or ')}`, reach, ...(w.imbued ?? [])].filter(Boolean).join(' · '), why: blocked(S, e, time, 'attack'),
      chip: flurry ? `Flurry: ${b.bonusAttacks.left} left` : pooled ? 'Extra Attack' : CHIP[time], time: flurry || pooled ? null : time, armed: armed && (!mode.extra || (!!hf?.first && onlyFirst(mode.extra))), arm: { kind: 'attack', id: a.id }, mode: { kind: 'attack', id: a.id, ...(hf?.first ? { extra: { first: hf.first } } : {}) }, ranged: a.type === 'ranged' };
    if (hf && !hf.first) Object.assign(row, { kind: 'hands', handsWhy: hf.why, dim: true, arm: undefined, mode: undefined });       // nothing one change fixes: a tap opens the Hands row with the engine's sentence
    rows.push(row);
    const strike = hf ? null : strikeRow(S, e, a, row, mode);
    if (strike) rows.push(strike);
    rows.push(...strikeRows(S, e, a, row, mode));                  // Grapple, Shove and Punch and Grab: the Unarmed Strike's other options (grapple.js)
  }
  return rows;
}

// The standard actions and the objects in reach, for the Move tab. `fly`: { aloft, alt, up, down } for a creature that can fly (the height its next move goes to, and the next one up and down).
export function moveRows(S, e, { fly = null, mode = null, dry = null } = {}) {
  const enc = S.encounter, nimble = !!e.features?.nimbleEscape, rows = [], row = (r) => ({ sub: '', why: '', armed: false, std: true, ...r });
  // "Fly…" (docs/specs/fly-swim-control.md, "Getting in"): the main road to the column of heights, for a creature with a Fly Speed; greyed with the reason when it cannot fly now.
  if (fly?.has) rows.push(row({ id: 'fly', kind: 'flyOpen', label: 'Fly\u2026', sub: fly.words ?? 'Pick a height, then a place', armed: mode?.kind === 'fly', time: null, std: false, why: fly.why ?? '' }));
  // The same move without the picture: a list of the places in reach, nearest first, in words (Accessibility).
  if (fly?.has && !fly.why) rows.push(row({ id: 'fly-to', kind: 'flyOpen', list: true, label: 'Fly to\u2026', sub: 'A list of the places in reach, nearest first', time: null, std: false }));
  rows.push(row({ id: 'dash', kind: 'send', label: 'Dash', sub: 'Double your move', chip: CHIP.action, time: 'action', why: blocked(S, e, 'action', 'dash'), send: { type: 'dash', actor: e.id } }));
  const dt = nimble ? 'bonus' : 'action';
  rows.push(row({ id: 'disengage', kind: 'send', label: 'Disengage', sub: 'No Opportunity Attacks', chip: CHIP[dt], time: dt, why: blocked(S, e, dt, 'disengage'), send: { type: 'disengage', actor: e.id } }));
  rows.push(row({ id: 'dodge', kind: 'send', label: 'Dodge', sub: 'Attackers roll with Disadvantage', chip: CHIP.action, time: 'action', why: blocked(S, e, 'action'), send: { type: 'dodge', actor: e.id } }));
  // Leap (#818): arm it, then a tap on a hex sends `leap`; "Use Jump" is the same with `spell: true`, only for a creature with a Jump effect it has not used this turn.
  { const L = leapState(S, e), lm = mode?.kind === 'leap';
    rows.push(row({ id: 'leap', kind: 'arm', label: 'Leap', sub: L.sub, chip: 'Move', time: null, std: false, why: L.why, armed: lm && !mode.spell, arm: { kind: 'leap', id: e.id }, mode: { kind: 'leap', id: e.id, spell: false } }));
    if (L.spellFree && !L.why) rows.push(row({ id: 'leap-jump', kind: 'arm', label: 'Use Jump', sub: `Leap up to ${L.spell} ft${enc?.budget ? ' for 10 ft of movement' : ''}`, chip: 'Move', time: null, std: false, armed: lm && !!mode.spell, arm: { kind: 'leap', id: e.id }, mode: { kind: 'leap', id: e.id, spell: true } })); }
  // Conjure Animals' pack: moved when its caster moves, no action spent (docs/specs/rules-expansion.md, wave 5 part 3). Offered once the caster has moved this turn.
  if (packReady(S, e)) for (const r of rollers(S, e)) if (r.pack) rows.push(row({ id: `roll:${r.id}`, kind: 'arm', pack: true, label: 'Move the pack', sub: `${r.name} · up to ${r.feet} ft · tap the map`, chip: 'Move', time: null, std: false, armed: !!mode && mode.kind === 'roll' && mode.effect === r.id, mode: rollMode(r) }));
  // A cloud that drifts at its caster's choice (Incendiary Cloud, #1103): due at the start of the turn, no action or Bonus Action spent.
  for (const d of drifters(S, e)) rows.push(row({ id: `drift:${d.id}`, kind: 'arm', label: `Move ${d.name}`, sub: `${d.feet} ft, away from you · tap the map`, chip: 'Move', time: null, std: false, drift: true, armed: !!mode && mode.kind === 'drift' && mode.effect === d.id, mode: driftMode(d) }));
  rows.push(hideRow(S, e, row));
  for (const how of ['search', 'study']) rows.push(row({ ...findRow(S, e, how), chip: CHIP.action, time: 'action' }));       // #1541
  { const a = auraRow(S, e, dry); if (a) rows.push(row({ ...a, chip: CHIP.action, time: 'action' })); }       // #1574
  const sh = shieldRow(S, e, row);
  if (sh) rows.push(sh);
  for (const u of usesFor(S, e)) rows.push(row({ id: `use:${u.object}:${u.verb}`, kind: 'send', label: u.label, sub: u.name, chip: u.time === 'free' ? 'Free once a turn' : CHIP.action, time: u.time === 'free' ? 'free' : 'action', why: u.why,
    send: { type: 'use', actor: e.id, object: u.object, verb: u.verb }, std: false }));
  rows.push(...waterWalkRows(S, e, row));
  rows.push(...climbRows(S, e, row));
  if (fly?.aloft) {
    // One press, one block (docs/specs/fly-swim-control.md): the next height the engine has a place at, up or down. Without `up` and `down` (an older caller) it is 5 ft a press.
    const alt = fly.alt, up = 'up' in fly ? fly.up : alt + FT, down = 'down' in fly ? fly.down : alt ? alt - FT : null;
    rows.push(row({ id: 'fly-up', kind: 'fly', label: 'Higher', sub: up === null ? `At ${alt} ft` : `Fly at ${up} ft`, delta: FT, time: null, std: false, why: up === null ? 'Nowhere higher in reach.' : '' }));
    rows.push(row({ id: 'fly-down', kind: 'fly', label: alt ? 'Lower' : 'On the ground', sub: down !== null ? `Fly at ${down} ft${down === 0 ? ' (land)' : ''}` : alt ? `At ${alt} ft` : 'Tap Higher to take off', delta: -FT, time: null, std: false, why: down !== null ? '' : alt ? 'Nowhere lower in reach.' : 'Already as low as it goes.' }));
  }
  return rows;
}
// Water Walk (T155 (2), docs/specs/fly-swim-control.md, "Build notes (Water Walk's Bonus Action, #1150)"): a creature standing on the water it walks on is offered "Go under", one step straight
// down; one under the surface that has the spell is offered "Surface", straight up to it. Each is the ordinary `move` to that place; the engine decides, and the row is offered only where
// `moveOptions` (with `dive`, as `move` searches) has the place. In a fight a pass takes the Bonus Action: the row is greyed with the engine's reason when it is spent or it is not the creature's turn.
export function waterWalkRows(S, e, row = (r) => ({ sub: '', why: '', armed: false, std: true, ...r })) {
  if (!e?.pos || e.dead || !S.map || !walksOn(S, e, 'water')) return [];
  const w = waterAt(S.map, e.pos);
  if (!w) return [];
  const z = e.pos.z ?? 0, below = z < w.z, fight = !!S.encounter && inFight(S, e.id), time = fight ? 'bonus' : null;
  const to = { q: e.pos.q, r: e.pos.r, z: below ? w.z : z - FT };
  const cost = fight ? 'takes a Bonus Action' : 'a Bonus Action in a fight';
  let why = (fight ? blocked(S, e, 'bonus') : blocked(S, e, null)) || '';
  if (!why) {
    let place = null;
    try { place = moveOptions(S, e, below ? {} : { dive: true }).get(cellKey(to)); } catch { /* the search refused: nowhere to offer */ }
    if (!place?.canStop) why = below ? 'No way up to the surface from here with the movement left.' : 'No place to go under here, or no movement left.';
  }
  return [row({ id: below ? 'surface' : 'dive', kind: 'send', label: below ? 'Surface' : 'Go under', sub: below ? `Up to the surface · ${cost}` : `Down ${FT} ft into the water · ${cost}`,
    chip: time ? CHIP.bonus : 'Move', time, why, send: { type: 'move', actor: e.id, to }, std: true, keep: true })];
}
// A ladder, a rope or a stair (an object whose def `connects`) joins its hex to a far end on another level, often one that cannot be tapped (under the floor in the same column). When the creature
// is at one end, or on the hex beside it, the Move group offers "Climb down <name>" / "Climb up <name>" ("Take the stair" for a stair): the ordinary `move` to the other end. The engine decides:
// the row is greyed with its reason unless `moveOptions` (the same search `move` uses) lists the far end as a place to stop. The client never works out the outcome.
export function climbRows(S, e, row = (r) => ({ sub: '', why: '', armed: false, std: true, ...r })) {
  if (!e?.pos || e.dead || !S.map?.objects?.length) return [];
  const G = gridOf(S.map), z = e.pos.z ?? 0, out = [];
  let reach;
  for (const o of S.map.objects) {
    const def = o.to ? objectDef(o) : null;
    if (!def?.connects) continue;
    const level = S.map.levels.find((l) => l.id === o.level), far = landing(S.map, o.to, o.to.z ?? 0);
    if (!level || !far) continue;
    const here = { q: o.at.q, r: o.at.r, z: level.z + (level.tiles[cellCol(o.at)]?.h ?? 0) };
    const gap = (end) => { const d = G.dist(e.pos, end); return d <= 1 && Math.abs(z - end.z) <= STEP_MAX ? d : Infinity; };
    const da = gap(here), db = gap(far);
    if (da === Infinity && db === Infinity) continue;
    let to = da <= db ? far : here;
    let why = blocked(S, e, null) || '', place = null;
    const dir = to.z > z ? 'up' : to.z < z ? 'down' : '';
    if (!why) {
      if (reach === undefined) { try { reach = moveOptions(S, e); } catch { reach = null; } }
      place = reach?.get(cellKey(to));
      if (!place?.canStop) {
        // #1705: the landing is taken (the leader who climbed first): aim at the nearest place around it the engine lists as one to stop, least cost first, then nearest the landing.
        let best = null;
        for (const n of reach?.values() ?? []) {
          if (!n.canStop || !n.h || Math.abs((n.h.z ?? 0) - to.z) > STEP_MAX || G.dist(n.h, to) !== 1) continue;
          if (!best || n.cost < best.cost) best = n;
        }
        if (best) { place = best; to = { q: best.h.q, r: best.h.r, z: best.h.z ?? 0 }; }
        else if (place) {       // the landing can be got to but not stopped on: someone is on it
          const who = Object.values(S.entities).find((x) => x.id !== e.id && !x.dead && !x.hidden && x.pos && x.pos.q === to.q && x.pos.r === to.r && (x.pos.z ?? 0) === (to.z ?? 0));
          why = who ? `${who.name} is in the way, and nothing around the landing can be reached.` : `The way ${dir || 'across'} is blocked.`;
        } else why = 'No way across from here with the movement left.';
      }
    }
    const name = objectName(o), stair = /stair/i.test(`${def.id} ${def.name} ${name}`);
    out.push(row({ id: `climb:${o.id}`, kind: 'send', label: stair ? 'Take the stair' : `Climb ${dir ? `${dir} ` : ''}${name}`, sub: [stair ? name : '', dir ? `${dir === 'up' ? 'Up' : 'Down'} ${Math.abs(to.z - z)} ft` : '', place?.canStop ? `${feetShown(S, place.cost)} ft of movement` : ''].filter(Boolean).join(' · '),
      chip: 'Move', time: null, why, send: { type: 'move', actor: e.id, to: { q: to.q, r: to.r, z: to.z } }, std: true, keep: true }));
  }
  return out;
}
// Put a Shield away or take it up (the `shield` action): one row for a built creature that carries a Shield, the sheet's own or a magic one. In a fight it costs the
// action and is greyed with the engine's reason when that is spent or it is not the creature's turn; outside one it is free. The outcome is the engine's: a refusal is shown as it says it.
export function shieldRow(S, e, row = (r) => r) {
  const sheet = e.sheet;
  if (!sheet) return null;
  const mags = (Array.isArray(sheet.items) ? sheet.items : []).filter((y) => CONTENT.items?.[y?.item]?.wear === 'shield');
  const plain = sheet.shield === true;
  if (!plain && !mags.length) return null;
  const held = mags.some((y) => y.equipped === true) || (plain && sheet.shieldStowed !== true), on = !held;
  const fight = !!S.encounter && inFight(S, e.id);
  const send = { type: 'shield', actor: e.id, on };
  if (on && !(plain && sheet.shieldStowed === true)) send.item = mags.find((y) => y.equipped !== true)?.id;      // a magic Shield to take up; a stowed sheet Shield needs no name
  if (send.item === undefined) delete send.item;
  return row({ id: 'shield', kind: 'send', label: on ? 'Take up Shield' : 'Put Shield away', sub: on ? 'Back in hand: its Armor Class bonus returns' : 'A hand free for a Two-Handed weapon; loses its Armor Class bonus',
    chip: fight ? CHIP.action : CHIP.free, time: fight ? 'action' : 'free', why: fight ? blocked(S, e, 'action', 'utilize') : '', send });
}
// A check's bonus as a row shows it (with its space: " +3"), or nothing for a creature whose ability scores the viewer is not sent: a foe held by the party's caster, played on its commanded turn (#1703), is sent its actions and not its scores.
function skillShown(S, e, skill) { return e.abil ? ` ${signed(skillBonus(S, e, skill))}` : ''; }
// A foe held by the party's caster is the viewer's on the turn commanded (#1703): the view marks it `commanded` for that player and that turn only (rules view.js, thrallView), as its bond is never sent.
// `playsIt` is app.js's `mine()` for a player; `turnBarShown` says the status block shows the turn's budget, which such a foe is sent without its whole record.
export const playsIt = (S, e, you) => !!e && (ownerOf(S, e) === you || e.commanded === true);
export const turnBarShown = (e, full) => !!full || e?.commanded === true;
const hideRow = (S, e, row = (r) => r) => {
  const enc = S.encounter, time = e.features?.nimbleEscape ? 'bonus' : 'action';
  return e.hiding ? row({ id: 'hide', kind: 'none', armed: true, label: 'Hidden', sub: `Stealth ${e.hiding.dc} to find`, why: 'Already hidden: an attack, a spoken spell or a noise gives it away.', time: null })
    : row({ id: 'hide', kind: 'send', label: 'Hide', sub: `Stealth${skillShown(S, e, 'stealth')} · DC 15`, chip: CHIP[time], time, why: (enc && inFight(S, e.id) ? blocked(S, e, time, 'hide') : '') || hideProblem(S, e), send: { type: 'hide', actor: e.id } });
};
// Feet of movement as shown: on a square map the engine keeps fractions (a diagonal is 5 x √2 ft) and the table sees the whole
// feet left, rounded down, as the engine's own messages say them (`feetLeft`); hex maps show the number as it is.
export const feetShown = (S, n) => (S?.map?.grid === 'square' ? Math.floor(n + 1e-6) : n);

// The speed left this turn for the Move tab's meter: { left, max, prone }. `max` is the walking Speed with each Dash added.
export function moveBudget(S, e) {
  const b = S.encounter?.budget;
  if (!b) return null;
  const base = e.speed ?? b.move, max = Math.max(b.move, base * (1 + (b.dashes ?? 0)));
  return { left: feetShown(S, b.move), max: feetShown(S, max), prone: !!e.cond?.prone };
}

// The words at a space the pointer is over (player-screen.md, Decision 3): what the walk there costs and what is left after it, "15 ft · 15 left"; a space past the Speed left says how far it is, "Too far: 40 ft".
// `cost` is the engine's cost of the walk (null when there is no walk the creature can stop at), `most` the feet it has, `ft` the straight distance. A space within the feet but with no way to stop there says so.
export function reachWords(S, { cost, most, ft }) {
  if (cost !== null && cost !== undefined) return `${feetShown(S, cost)} ft · ${Math.max(0, feetShown(S, most - cost))} left`;
  return ft > most + 1e-6 ? `Too far: ${Math.round(ft)} ft` : "Can't stop there";
}
// The line under the Move tab's meter: what the solid edge on the map is (no Dash wording until the Dash edge is drawn, player-screen.md E-P1).
export const REACH_LEGEND = 'Solid edge: where you can walk this turn.';

// ---------- the Spells tab (T4b) ----------
// A spell as a row. `why` is the engine's own reason it cannot be cast now (`spellWhy`), then the range: a spell aimed at a creature with nobody within its range says so
// (`targetsFor`, the engine's own list of who it could be aimed at). The Bonus tab lists the spells that cost a Bonus Action; the Spells tab lists them all.
const LONGER = { minute: '1 minute', hour: '1 hour' };
export const castGroup = (sp) => (CHIP[sp.time] && sp.time !== 'free' ? CHIP[sp.time] : 'Longer');
// #1751: a spell aimed at "a creature you can see" (`target.creature.see`) in the dark, or by a Blinded caster, has nobody to aim at though creatures stand in range. Its row says why, and a fight keeps it
// on the list greyed (`sight`) instead of letting it vanish: the table sees that the spell is there and what stops it. { why, sight }; `sight` only when the reason is the caster's sight.
export const needsSight = (sp) => sp.aim === 'creature' && sp.def.target?.creature?.see === true;
export function rangeIssue(S, e, sp) {
  const none = { why: '', sight: false }, reach = rangeAt(sp.def, e.level);
  if (sp.aim === 'object') return { ...none, why: noObjectWhy(S, e, sp) };
  if (sp.aim === 'wall') return { ...none, why: noWallWhy(S, e, sp) };
  if (sp.aim !== 'creature' || !(reach > 0) || isOpen(sp)) return none;       // #1019: an open spell's cast names nobody, so nobody need be in range
  try {
    if (targetsFor(S, e, { spell: sp.id }).length) return none;
    if (needsSight(sp)) {
      const G = gridOf(S.map), near = Object.values(S.entities).some((x) => x.id !== e.id && !x.dead && x.pos && G.dist(e.pos, x.pos) * FT <= reach && unblocked(S, e, x));
      const need = `${sp.name} needs a creature the caster can see`;
      if (e.cond?.blinded) return { why: `${e.name} is Blinded and can't see: ${need}.`, sight: true };
      if (near) return { why: `${e.name} can't see anyone within ${reach} ft${S.settings?.sight === 'light' ? ' (too dark to see: sight needs light)' : ''}: ${need}.`, sight: true };
    }
    return { ...none, why: `Nobody within ${reach} ft.` };
  } catch { return none; }
}
const rangeWhy = (S, e, sp) => rangeIssue(S, e, sp).why;
// What the cast turns on, for a creature that is sent the numbers of its casts and not its ability scores (a foe the party's caster holds, on its commanded turn: rules view.js `castStats`, #1712): the save
// DC its target makes, or the spell attack bonus. Nothing for a creature that is sent no such numbers (a hero's own sheet shows them), or a spell that rolls neither.
export function castNote(e, sp, S = null, pick = null) {
  // A spell that attacks with a weapon (True Strike, `weaponAttack`): a weapon attack in the spellcasting ability, so the number is the weapon's own, read as the engine reads it (imbue.js `armed`, over the
  // record with the spell's ability in place of its own): its magic bonus, Archery and a Shillelagh on it count. No number until the weapon is the chosen or only one.
  if (sp.def.effects?.some((st) => st.weaponAttack)) {
    // The same list the cast picks from (engine/casting.js `strikeFor`): a weapon record the engine can read, its wielder proficient, and nothing holding its hands or its Loading (`attackRefusal`).
    const fits = S ? (e.attacks ?? []).filter((a) => isWeapon(a) && baked(a) && !a.untrained && !attackRefusal(S, e, a)) : [], rec = fits.find((a) => a.id === pick) ?? (fits.length === 1 ? fits[0] : null);
    const abil = e.spellAbil?.[sp.id] ?? e.castAbil;
    if (!rec || !S || !e.abil || !abil) return 'weapon attack';
    return `weapon attack ${signed(armed(S, e, { ...rec, abil, bonus: rec.bonus + mod(e.abil[abil] ?? 10) - mod(e.abil[rec.abil] ?? 10) }).bonus)}`;
  }
  const c = e.castStats;
  if (!c || typeof c !== 'object') return '';
  if (sp.roll === 'attack') return `spell attack ${signed(c.attack)}`;
  const save = /^save:(str|dex|con|int|wis|cha)$/.exec(sp.roll ?? '');
  return save ? `${save[1].toUpperCase()} save DC ${c.dc}` : '';
}
export function spellRow(S, e, id, { mode = null } = {}) {
  const sp = SPELLS[id], what = sp.heal ? `heal ${sp.heal.dice}${sp.heal.addMod && e.abil ? signed(mod(e.abil[e.castAbil])) : ''}` : sp.short;
  const reach = rangeAt(sp.def, e.level), range = sp.aim === 'self' ? 'Self' : reach > 0 ? `${reach} ft` : '';
  const early = spellWhy(S, e, sp), issue = early ? null : rangeIssue(S, e, sp);
  return { id: `spell:${id}`, kind: 'spell', spell: id, label: sp.name, sub: [sp.level ? `Level ${sp.level}` : 'Cantrip', range, sp.def.concentration ? 'Concentration' : '', sp.def.ritual ? 'Ritual' : '', what, castNote(e, sp, S, mode?.kind === 'spell' && mode.id === id ? mode.choice : null)].filter(Boolean).join(' · '),
    why: early || issue.why, ...(issue?.sight ? { keep: true, sight: true } : early && early === strikeWhy(S, e, sp) ? { keep: true, apart: true } : {}), chip: CHIP[sp.time] && sp.time !== 'free' ? CHIP[sp.time] : (LONGER[sp.time] ?? sp.time), time: sp.time, armed: armedBy(mode, 'spell', id) && !mode.item && !mode.again,
    level: sp.level, roll: sp.roll ?? null, school: sp.def.school ?? '', cast: castGroup(sp), conc: !!sp.def.concentration, ritual: !!sp.def.ritual, kinds: sp.kinds ?? [] };
}

// The slot strip: one entry per spell level the creature has slots of (`e.slots` left, `e.slotsMax`); Pact Magic's are one row of the pact level.
export function slotStrip(e) {
  return Object.keys(e.slotsMax ?? {}).map(Number).sort((a, b) => a - b).map((l) => ({ level: l, left: e.slots?.[l] ?? 0, max: e.slotsMax[l], label: e.pact ? `Pact slots, level ${l}` : `Level ${l}` }));
}

export const SPELL_SORTS = { level: 'Level', name: 'Name', school: 'School', time: 'Casting time' };
export const SPELL_KIND_CHIPS = ['damage', 'healing', 'control', 'utility'];
export const SPELL_CASTS = ['Action', 'Bonus', 'Reaction', 'Longer'];
export const noFilters = () => ({ cast: [], conc: false, ritual: false, level: [], can: false, kind: [] });
export const filtersOn = (f) => f.cast.length + f.level.length + f.kind.length + (f.conc ? 1 : 0) + (f.ritual ? 1 : 0) + (f.can ? 1 : 0);
// The Sort and filter button and its sheet as markup (pure, so a test can read it). `bar` is the one button, with the count of filters on; `sheet` is '' while it is shut.
const sfChip = (f, label, on) => `<button type="button" class="ap-fchip" data-f="${esc(f)}" aria-pressed="${on}">${esc(label)}</button>`;
export function sortFilterHtml({ sort, filters, open }) {
  const n = filtersOn(filters);
  const bar = `<div class="ap-tools"><button type="button" id="ap-sortfilter" data-filters aria-haspopup="dialog" aria-expanded="${!!open}">Sort and filter${n ? ` (${n})` : ''}</button></div>`;
  const sheet = !open ? '' : `<div class="ap-sheet" id="ap-sf-sheet" role="dialog" aria-label="Sort and filter">
    <label class="ap-sort">Sort <select data-sort>${Object.entries(SPELL_SORTS).map(([k, v]) => `<option value="${k}"${k === sort ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <div class="ap-filters">
      <span class="ap-fgroup" role="group" aria-label="Casting time">${SPELL_CASTS.map((c) => sfChip(`cast:${c}`, c, filters.cast.includes(c))).join('')}</span>
      <span class="ap-fgroup" role="group" aria-label="Level">${sfChip('level:cantrip', 'Cantrips', filters.level.includes('cantrip'))}${sfChip('level:prepared', 'Prepared', filters.level.includes('prepared'))}</span>
      <span class="ap-fgroup" role="group" aria-label="Kind">${SPELL_KIND_CHIPS.map((k) => sfChip(`kind:${k}`, k[0].toUpperCase() + k.slice(1), filters.kind.includes(k))).join('')}</span>
      <span class="ap-fgroup" role="group" aria-label="Other">${sfChip('conc', 'Concentration', filters.conc)}${sfChip('ritual', 'Ritual', filters.ritual)}${sfChip('can', 'Can cast now', filters.can)}</span></div>
    <div class="ap-sf-end">${n ? '<button type="button" data-clear>Clear</button>' : ''}<button type="button" data-filters>Done</button></div></div>`;
  return { bar, sheet };
}

// The rows of the Spells tab: every spell of `e`, then Metamagic for a sorcerer (`meta`: the button classes.js builds, or null).
export function spellRows(S, e, { mode = null } = {}) {
  return [...(e.spells ?? []).filter((id) => SPELLS[id]).map((id) => spellRow(S, e, id, { mode })), ...lineRows(S, e, { mode })];
}
// T273: a monster's spells are in the lines of its Spellcasting (one feature for each line of the stat block), not in `e.spells`. Each spell that costs an Action or a Bonus Action
// is a row of the Spells group of its own, so the filters, Ready and the Bonus tab find it; a tap casts it through its line as the Features row does (`via`). The first line that lists a
// spell has it. What stops it is the creature's turn, the line's uses and the range; there is no slot to be short of.
export function lineSpells(e) {
  const seen = new Set(e.spells ?? []), out = [];
  for (const f of e.feats ?? []) {
    if (!isMonsterCast(e, f)) continue;
    for (const id of monsterCast(e, f).casts) if (!seen.has(id)) { seen.add(id); out.push({ id, f }); }
  }
  return out;
}
export function lineRow(S, e, { id, f }, { mode = null } = {}) {
  const r = spellRow(S, e, id, { mode }), sp = SPELLS[id], mc = monsterCast(e, f), left = usesLeft(e, f);
  const why = untrainedLine(e) || blocked(S, e, sp.time) || (left !== null && !f.freeCast.atWill && left < 1 ? `${e.name} has no uses of ${f.name} left.` : '') || rangeWhy(S, e, sp);
  const at = f.freeCast.level ? ` at level ${f.freeCast.level}` : '';
  const { keep, sight, ...plain } = r;      // a row kept for its sight reason stays kept only while that is still the reason
  return { ...plain, via: f.id, why, ...(keep && why === r.why ? { keep, sight } : {}), sub: [r.sub, `${mc.how}${at}`].join(' · ') };
}
const lineRows = (S, e, o) => lineSpells(e).map((x) => lineRow(S, e, x, o));
// The filters combine: a creature's row must pass every kind of chip that is on, and any one chip of the same kind (Action or Bonus; Cantrips or Prepared;
// Damage or Healing). The engine has no spellbook, so Prepared is "not a cantrip". A spell whose kind the engine cannot tell (`kinds` empty) passes every Kind chip.
export function filterSpells(rows, f) {
  return rows.filter((r) => (!f.cast.length || f.cast.includes(r.cast)) && (!f.conc || r.conc) && (!f.ritual || r.ritual) && (!f.can || !r.why) &&
    (!f.level.length || f.level.includes(r.level === 0 ? 'cantrip' : 'prepared')) && (!f.kind.length || !r.kinds.length || r.kinds.some((k) => f.kind.includes(k))));
}
// Rows in groups, as the sort says: Level (Cantrips first), Name (one list), School, Casting time. Within a group by level, then name.
export function sortSpells(rows, sort = 'level') {
  const byName = (a, b) => a.level - b.level || a.label.localeCompare(b.label);
  if (sort === 'name') return rows.length ? [{ head: '', rows: [...rows].sort((a, b) => a.label.localeCompare(b.label)) }] : [];
  const key = { level: (r) => (r.level ? `Level ${r.level}` : 'Cantrips'), school: (r) => (r.school ? r.school[0].toUpperCase() + r.school.slice(1) : 'Other'), time: (r) => r.cast }[sort] ?? ((r) => (r.level ? `Level ${r.level}` : 'Cantrips'));
  const groups = new Map();
  for (const r of [...rows].sort(byName)) { const k = key(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const order = sort === 'time' ? SPELL_CASTS : null;
  return [...groups].map(([head, list]) => ({ head, rows: list })).sort((a, b) => (order ? order.indexOf(a.head) - order.indexOf(b.head) : sort === 'school' ? a.head.localeCompare(b.head) : 0));
}

// #1223 The Ready group at the top of the spell list: the spells this viewer pinned for this creature (in the order pinned), then up to RECENT_MAX it cast most recently
// (newest first) that are not pinned. Only spells among `rows` (so the filters and a fight's "offered" apply). A row in the group is moved out of its level group: the list stays as short as it can.
// `pins` and `recent` are lists of spell ids. Returns { ready: [row with `ready: 'pin' | 'recent'`], rest: rows }.
export const RECENT_MAX = 3;
export function readyRows(rows, pins = [], recent = []) {
  const by = new Map(rows.map((r) => [r.spell, r])), pinned = pins.filter((id) => by.has(id)), seen = new Set(pinned);
  const recents = []; for (const id of recent) { if (recents.length >= RECENT_MAX) break; if (by.has(id) && !seen.has(id)) { seen.add(id); recents.push(id); } }
  return { ready: [...pinned.map((id) => ({ ...by.get(id), ready: 'pin' })), ...recents.map((id) => ({ ...by.get(id), ready: 'recent' }))], rest: rows.filter((r) => !seen.has(r.spell)) };
}
// What the pin store holds for one creature: a list of known-looking ids, whatever was written there. `store` is { [creatureId]: [spellId] }.
export const pinsOf = (store, id) => (Array.isArray(store?.[id]) ? store[id].filter((x) => typeof x === 'string') : []);
export const togglePin = (list, spell) => (list.includes(spell) ? list.filter((x) => x !== spell) : [...list, spell]);
// Remember a cast: newest first, no repeats, only the last few kept.
export const noteCast = (list, spell) => [spell, ...list.filter((x) => x !== spell)].slice(0, RECENT_MAX + 6);

// Everything that costs a Bonus Action, from every kind (Decision 6): spells with `time: 'bonus'`, features whose action is a Bonus Action, the standard actions that are
// one for this creature (Nimble Escape: Disengage and Hide; Cunning Action, `bonusActs`, or a spell's `bonusAct` part: Dash, Disengage, Hide), a monster's bonus actions and a bonus attack.
// Returns { rows, available, why }: `available` is whether a Bonus Action is left, `why` the engine's reason when it is not.
export function bonusRows(S, e, { mode = null, fly = null } = {}) {
  const rows = [], seen = new Set(), add = (r) => { if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); } };
  for (const r of attackRows(S, e, { mode })) if (r.time === 'bonus') add(r);
  for (const r of featureRows(S, e, { mode })) if (r.time === 'bonus') add(r);
  for (const id of e.spells ?? []) if (SPELLS[id]?.time === 'bonus') add(spellRow(S, e, id, { mode }));
  for (const x of lineSpells(e)) if (SPELLS[x.id].time === 'bonus') add(lineRow(S, e, x, { mode }));
  const std = moveRows(S, e, { fly }), nimble = !!e.features?.nimbleEscape;
  for (const r of std) if (r.std && r.time === 'bonus') add(r);
  for (const kind of bonusActsOf(S, e)) {
    if (nimble && kind !== 'dash') continue;                                                      // already a Bonus Action row above
    const base = std.find((r) => r.id === kind);
    if (!base) continue;
    add({ ...base, id: `${kind}-bonus`, label: `${base.label} (Bonus)`, chip: CHIP.bonus, time: 'bonus', why: kind === 'hide' && base.kind === 'none' ? base.why : (kind === 'hide' ? (S.encounter && inFight(S, e.id) ? blocked(S, e, 'bonus') : '') || hideProblem(S, e) : blocked(S, e, 'bonus')),
      ...(base.send ? { send: { ...base.send, bonus: true } } : {}) });
  }
  for (const r of againRows(S, e, { mode, time: 'bonus' })) add(r);       // #1011: a spell's later action (Heat Metal)
  for (const r of rollers(S, e)) if (!r.pack) add({ id: `roll:${r.id}`, kind: 'arm', label: `Roll ${r.name}`, sub: `Up to ${r.feet} ft · tap the map`, chip: CHIP.bonus, time: 'bonus', armed: !!mode && mode.kind === 'roll' && mode.effect === r.id, mode: rollMode(r) });
  const why = blocked(S, e, 'bonus');
  return { rows: rows.map((r) => (r.why || !why ? r : { ...r, why })), available: !why, why };
}

// ---------- the Items tab (T4b, E18) ----------
// What a creature carries and what it can do with it. Three parts: `uses`, a row for each use of an item, as `itemUsesFor` (the engine's own list, with its reason a row is greyed);
// `gear`, each magic item of the sheet with where it is (carried, worn or held, attuned) and the buttons that change that (the `equip` and `attune` actions); and `light`, the light carried.
// A potion is given to the user or to a creature within `reach` (5 ft), so its row has `reach` and `targets` (`potionTargets`). Nothing here decides a rule: the engine's words are the reasons.
const GEAR_WORDS = (def) => (def.wear === 'weapon' || def.wear === 'shield' ? { on: 'Wield', off: 'Put away', is: 'Held', not: 'Not held' } : { on: 'Wear', off: 'Take off', is: 'Worn', not: 'Not worn' });

// Who a potion can be given to besides its drinker: creatures not dead within `reach` feet (the engine checks walls and height), in the fight if there is one.
export function potionTargets(S, e, reach) {
  if (!(reach > 0) || !e.pos) return [];
  const G = gridOf(S.map), fighting = !!S.encounter && inFight(S, e.id);
  return Object.values(S.entities).filter((x) => x.id !== e.id && !x.dead && x.pos && G.dist(e.pos, x.pos) * FT <= reach && (!fighting || inFight(S, x.id)))
    .sort((a, b) => G.dist(e.pos, a.pos) - G.dist(e.pos, b.pos) || a.name.localeCompare(b.name)).map((x) => ({ id: x.id, name: x.name, hp: x.hp, down: x.hp <= 0 }));
}

// The gear of a built creature: one entry per magic item on its sheet. `acts`: { id, label, why, send } for `equip` (Wear, Take off, Wield, Put away) and `attune`.
export function gearRows(S, e) {
  const sheet = e.sheet;
  if (!sheet) return [];
  const fighting = !!S.encounter && inFight(S, e.id), pending = sheet.attuning ?? null;
  // A plain suit of the sheet (T163): `armour` worn, `armourCarried` carried. `equip` takes its id; it has no magic item's key, so no Give or Drop (`plain`).
  const plainRows = [[sheet.armour, true], [sheet.armourCarried, false]].filter(([id]) => typeof id === 'string' && CONTENT.armour[id]).map(([id, on]) => ({
    id: `gear:armour:${id}`, key: id, label: CONTENT.armour[id].name, sub: on ? 'Worn' : 'Carried, not worn', plain: true, held: on, pack: id,
    acts: [{ id: `equip:${id}`, label: on ? 'Take off' : 'Wear', why: fighting ? `${e.name} can't change what they wear in the middle of a fight.` : '', send: { type: 'equip', actor: e.id, item: id, on: !on } }] }));
  if (!Array.isArray(sheet.items)) return plainRows;
  const attunedNow = heldItems(sheet).filter((y) => y.x.attuned === true).length;
  return heldItems(sheet).map(({ x, def }) => {
    const w = GEAR_WORDS(def), name = itemName(def, x), acts = [], state = [];
    if (def.wear === 'carried') state.push('Carried');
    else {
      const on = x.equipped === true;
      state.push(on ? w.is : w.not);
      acts.push({ id: `equip:${x.id}`, label: on ? w.off : w.on, why: fighting ? `${e.name} can't change what they wear in the middle of a fight.` : '', send: { type: 'equip', actor: e.id, item: x.id, on: !on } });
    }
    if (def.attune) {
      const mine = pending?.item === x.id, ending = mine && pending.end === true;
      state.push(x.attuned === true ? (ending ? 'Attuned, ending at the next Short Rest' : 'Attuned') : mine ? 'Attuning at the next Short Rest' : 'Needs attunement');
      if (mine) acts.push({ id: `attune:${x.id}`, label: ending ? 'Keep attunement' : 'Cancel attuning', why: fighting ? `${e.name} can't attune to an item in the middle of a fight.` : '', send: { type: 'attune', actor: e.id, item: null } });
      else if (x.attuned === true) acts.push({ id: `attune:${x.id}`, label: 'End attunement', why: fighting ? `${e.name} can't attune to an item in the middle of a fight.` : '', send: { type: 'attune', actor: e.id, item: x.id, end: true } });
      else acts.push({ id: `attune:${x.id}`, label: 'Attune', send: { type: 'attune', actor: e.id, item: x.id },
        why: fighting ? `${e.name} can't attune to an item in the middle of a fight.` : attuneProblem(sheet, def) || (attunedNow >= attuneMax(sheet) ? `${e.name} is attuned to ${attuneMax(sheet)} items already: end one first.` : '') });
    }
    return { id: `gear:${x.id}`, key: x.id, label: name, sub: state.join(' · '), acts, pack: def.id, held: x.equipped === true };
  }).concat(plainRows);
}

// The light a creature carries, as one row (#2010): put it out, or light one. The DM does either, free, and lights a torch; the one who plays the creature (this panel is drawn only for a creature its viewer controls) lights
// the first of its torch, lamp, hooded lantern or candle that its gear holds, and puts out one it lit, as the engine's `setLight` has it: in a fight, lighting takes a Bonus Action and putting out burning Oil in a Lamp or Lantern
// the Utilize action (SRD "Tinderbox", "Fuel"); out of one, nothing. `why` is the engine's own reason, or the one it would give.
const LIGHT_ORDER = ['torch', 'lamp', 'hooded-lantern', 'candle'];
export function lightRow(S, e, { dm = false } = {}) {
  const fight = !!S.encounter && inFight(S, e.id), word = (k) => (LIGHTS[k]?.name ?? 'light').replace(/ \(.*\)$/, '').toLowerCase();
  if (e.light) {
    const l = e.light, oil = l.item !== 'torch' && l.item !== 'candle', name = l.item && LIGHTS[l.item] ? LIGHTS[l.item].name.toLowerCase() : 'light';
    const why = dm ? '' : !up(e) ? `${e.name} is down.` : !l.item ? 'This light is not one you carry. Ask the DM.' : oil && fight ? blocked(S, e, 'action', 'utilize') : '';
    return { id: 'light', kind: 'send', label: `Put out the ${name}`, sub: `Carried: Bright ${l.bright} ft, then Dim ${l.dim} ft more${!dm && oil && fight ? ' · Action' : ''}`, chip: '', why, send: { type: 'setLight', actor: e.id, item: null } };
  }
  const item = dm ? 'torch' : LIGHT_ORDER.find((k) => carriesLight(e, k)) ?? 'torch', l = LIGHTS[item];
  const why = dm ? '' : !up(e) ? `${e.name} is down.` : !carriesLight(e, item) ? `${e.name} carries no torch, lamp or candle to light.` : fight ? blocked(S, e, 'bonus') : '';
  return { id: 'light', kind: 'send', label: `Light a ${word(item)}`, sub: `Bright ${l.bright} ft, then Dim ${l.dim} ft more${!dm && fight ? ' · Bonus Action' : ''}`, chip: '', why, send: { type: 'setLight', actor: e.id, item } };
}

// The Items tab: { uses, gear, also, light }. `also`: what the creature carries that is only a name (`gear`, for a creature typed in by hand or plain kit).
export function itemRows(S, e, { dm = false, mode = null } = {}) {
  // A spell from an item is aimed as a spell is (tap the row to arm it, then the target or the hex). The engine greys such a use with "Pick a target for ..." (or a direction, or where it
  // goes off) until it is given an aim: that reason means arm, not disabled, so the row is not greyed for it. Any other reason stays.
  // #1562: a self spell that may be put on an object (Light) is aimed too while an object is in reach (`lightObjects`); with none in reach the row sends at once.
  const needsAim = (u) => !!u.spell && ((!u.self && !['self', 'none'].includes(SPELLS[u.spell]?.aim)) || (!!SPELLS[u.spell] && lightObjects(S, e, SPELLS[u.spell]).length > 0));
  const aimOnly = (u) => needsAim(u) && /^Pick (a target|a direction|where)\b/.test(u.why);
  const row = (u) => ({ id: `item:${u.key}:${u.which}`, kind: 'item', label: u.label, sub: [u.item, u.consumed ? 'used up' : '', u.spell && SPELLS[u.spell] ? SPELLS[u.spell].name : ''].filter((t, i, a) => t && a.indexOf(t) === i && t !== u.label).join(' · '),
    aimed: needsAim(u), itemName: u.item, cost: u.cost, spell: u.spell, level: u.level, upTo: u.upTo ?? 0, armed: !!mode && mode.kind === 'spell' && mode.item?.key === u.key && mode.item.which === u.which,
    why: aimOnly(u) ? '' : u.why, chip: CHIP[u.time] ?? '', time: u.time, reach: u.reach, targets: u.reach ? potionTargets(S, e, u.reach) : [],
    pips: u.charges !== undefined ? { left: u.charges, max: u.max, unit: 'charges', text: u.cost ? `${u.cost} a use` : '' } : null, send: { type: 'use', actor: e.id, item: u.key, which: u.which } });
  // Two of the same potion (or scroll of one spell, or any item with no charges) are one row, "x2"; a tap uses the first.
  const all = [];
  for (const u of itemUsesFor(S, e)) {
    const r = row(u), twin = !u.charges && u.charges !== 0 && all.find((o) => !o.pips && o.group === `${u.pack}|${u.which}|${u.item}|${u.why}`);
    if (twin) { twin.count++; continue; }
    all.push({ ...r, count: 1, group: `${u.pack}|${u.which}|${u.item}|${u.why}` });
  }
  for (const r of all) if (r.count > 1) r.sub = [r.sub, `x${r.count}`].filter(Boolean).join(' · ');
  const uses = [...all.filter((r) => !r.why), ...all.filter((r) => r.why)];
  const gear = gearRows(S, e), also = (e.gear ?? []).filter((g) => typeof g === 'string' && g);
  const carried = gear.length > 0 || also.length > 0 || !!e.light;
  // E17: Give... and Drop on each thing carried, and what lies on the ground in reach. The engine's lists and its reasons (`passTargets`, `interactionOf`, `pickUpsFor`).
  const hand = handRows(S, e, { dm });
  for (const g of gear) if (!g.plain) g.acts.push(...hand.actsFor(g.key, g.held));
  for (const g of gear) if (g.held && !g.plain) g.note = TAKE_OFF;
  const names = [];
  for (const n of also) { const t = names.find((x) => x.label === n); if (t) t.count++; else names.push({ id: `name:${n}`, label: n, count: 1, acts: hand.actsFor(n, false), note: '' }); }
  return { uses, gear, also, names, light: carried ? lightRow(S, e, { dm }) : null, targets: hand.targets, time: hand.time, ground: hand.ground, any: carried || hand.ground.length > 0 };
}

// What a creature can do with what it carries and what lies by it (E17). `targets`: the creatures it can hand something to, as `passTargets` gives them (a player's state holds only the ones the
// party knows of; one that is hidden is left out for anyone but the DM besides); `time`: what the next object interaction costs. `actsFor(item, held)`: the Give... and Drop buttons of a thing carried
// (`item` is a sheet key or a name in `gear`, as the engine takes it); a worn or held thing has none, it says "take it off first". `ground`: the piles in reach, a button for each thing on them
// and, outside a fight, Take all; for the DM the piles dropped unseen too, marked `unseen`.
const TAKE_OFF = 'Take it off first.';
const TIME_WORDS = { free: 'Free: the first thing you handle this turn.', action: 'Uses your action.' };
export function handRows(S, e, { dm = false } = {}) {
  if (!e) return { targets: [], time: null, ground: [], actsFor: () => [] };
  const { why, time } = interactionOf(S, e), fighting = !!S.encounter && inFight(S, e.id);
  const targets = passTargets(S, e).filter((t) => dm || !S.entities[t.id]?.hidden).map((t) => ({ id: t.id, name: t.name, why: t.why, time: t.time }));
  const ready = targets.some((t) => !t.why);
  const actsFor = (item, held) => (held ? [] : [
    { id: `give:${item}`, label: 'Give...', give: { item }, why: why || (targets.length ? (ready ? '' : targets.find((t) => t.why)?.why ?? '') : 'Nobody is within 5 feet.'), time },
    { id: `drop:${item}`, label: 'Drop', why, time, send: { type: 'drop', actor: e.id, item } },
  ]);
  const ground = pickUpsFor(S, e, { dm }).map((p) => ({
    id: `pile:${p.object}`, object: p.object, label: p.name, unseen: p.unseen === true, why: p.why, time: p.time,
    things: p.items.map((x) => ({ id: `pick:${p.object}:${x.id}`, label: x.name, why: p.why, send: { type: 'pickUp', actor: e.id, object: p.object, item: x.id } })),
    all: !fighting && p.items.length > 1 ? { id: `pick:${p.object}`, label: 'Take all', why: p.why, send: { type: 'pickUp', actor: e.id, object: p.object } } : null,
  }));
  return { targets, time, ground, actsFor };
}

// The rows of the tab `id` for `e` ('' for a tab with none). One place for the shell and the tests.
export function tabRows(S, e, id, { mode = null, fly = null } = {}) {
  if (id === 'attacks') { const h = holdRows(S, e); return [...h.escape, ...attackRows(S, e, { mode }), ...h.letGo]; }       // breaking free comes first for a held creature: nothing else is likely worth its action
  if (id === 'bonus') return bonusRows(S, e, { mode, fly }).rows;
  if (id === 'move') return moveRows(S, e, { fly, mode });
  if (id === 'features') return [...featureRows(S, e, { mode }), ...holdRows(S, e).letGo];
  if (id === 'spells') return spellRows(S, e, { mode });
  return [];
}


// ---------- the action groups (docs/specs/one-token-menu.md, Decision 4 and R29; stage M4) ----------
// The old tabs sorted rows by kind; the groups sort the same rows by what the player wants to do. A row may be in two groups (a healing spell is in Cast and in Heal): it is the same row.
// In a fight only what can be used now is shown (R29): a row with a `why` is left out unless it is armed (a tap on it puts it down), and a group with nothing left is left out. Out of a fight the
// rows stay and say why. `groupsFor` is pure: a test walks it.
export const GROUP_LABEL = { stone: 'In the stone', explore: 'Explore', attacks: 'Attack', spells: 'Cast', heal: 'Heal', move: 'Move', defend: 'Defend and hide', use: 'Use', features: 'Features', companions: 'Companions', reactions: 'Reactions', rest: 'Rest', items: 'Inventory' };
// The order never changes within a state (Decision 4), so a hand learns it. Inventory ends the list in both.
export const GROUP_ORDER = { fight: ['attacks', 'spells', 'heal', 'move', 'defend', 'use', 'features', 'companions', 'reactions', 'items'], free: ['explore', 'spells', 'heal', 'use', 'rest', 'features', 'companions', 'items', 'reactions'] };
// What a turn-bar segment opens (Decision 4: the segment is the question): a screen of everything that costs that, or the group it stands for.
export const COSTS = { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction', move: 'Move' };
const HEAL_ROW = /^feat:(second-?wind|lay-on-hands)$/i;
const spellHeals = (id) => !!(SPELLS[id]?.heals || SPELLS[id]?.heal);
export const healsRow = (r) => HEAL_ROW.test(r.id) || ((r.kind === 'spell' || r.kind === 'ritual') && spellHeals(r.spell)) || (r.kind === 'item' && ((!!r.spell && spellHeals(r.spell)) || /heal/i.test(r.label) || (!!r.reach && /heal/i.test(r.itemName ?? ''))));
// In Heal a potion that heals reads as what a player there means to do with it: give it (to a dying friend, or to themself): "Give Potion of Healing". Same row id, so the same "Give it to" pick as Inventory.
export const healLabel = (r) => (r.kind === 'item' && r.reach && r.itemName && !r.spell ? { ...r, label: `Give ${r.itemName}`, sub: '' } : r);
// Whether a row is offered in a fight: usable, or armed (so a tap can put it down again).
// `keep`: a row that stays on the screen greyed, with its reason, in a fight too (Go under and Surface once the Bonus Action is spent).
export const offered = (r) => !r.why || !!r.armed || !!r.keep;

// #1999: in the Heal group the rows that can be used now come first and the greyed ones (out of reach, spent) follow, in a fight and out of one; each keeps its order among its own kind. An armed row counts as usable.
export const usableFirst = (rows) => [...rows.filter((r) => !r.why || r.armed), ...rows.filter((r) => r.why && !r.armed)];
// #2008: in the Attack group what is in hand comes first, then the weapons one change makes ready ("Draw and attack"), then the dimmed ones no change fixes (they open the Hands row); each keeps its order among its own kind.
// #2036: with nothing in hand (Unarmed Strike is the only ready weapon row) the carried weapons' "Draw and attack" rows come before the bare-handed ones (Unarmed Strike and its Grapple and Shove).
export const readyFirst = (rows) => {
  const draw = rows.filter((r) => r.unready && r.kind !== 'hands'), bare = (r) => !r.unready && /unarmed-strike/.test(r.id ?? '');
  const lead = draw.length ? rows.filter((r) => !r.unready && !bare(r)) : rows.filter((r) => !r.unready);
  return [...lead, ...draw, ...(draw.length ? rows.filter(bare) : []), ...rows.filter((r) => r.kind === 'hands')];
};
// The rows of one group for `e`, every one (greyed ones too: `groupsFor` takes them out of a fight). `o`: { mode, fly, dm, found, comp: { attacks, features, move } (companions.js), inv (an `itemRows`) }.
export function groupRows(S, e, id, { mode = null, fly = null, dm = false, found = false, comp = null, inv = null, dry = null, wallDry = null } = {}) {
  const cr = comp ?? { attacks: [], features: [], move: [] };
  const std = (...ids) => moveRows(S, e, { fly, mode, dry }).filter((r) => ids.includes(r.id));
  const bonusStd = (...ids) => bonusRows(S, e, { mode, fly }).rows.filter((r) => ids.includes(r.id));
  const items = () => inv ?? itemRows(S, e, { dm, mode });
  switch (id) {
    case 'attacks': {
      const a = attackRows(S, e, { mode }), sp = spellRows(S, e, { mode }).filter((r) => r.roll === 'attack');
      // #1994 (kept for the sheet, #2020 T1b: the quick bar that did it is gone): a creature with no weapon (a sorcerer: its attacks are Unarmed Strike and the rows of it, Grapple and Shove) leads its Attack section with its attack cantrips; the strikes come after them.
      const weapon = a.some((r) => r.kind !== 'send' && /^atk:/.test(r.id) && !/^atk:unarmed-strike/.test(r.id)), cantrip = (r) => r.kind === 'spell' && r.level === 0;
      return readyFirst(!weapon && sp.some(cantrip) ? [...sp.filter(cantrip), ...a, ...cr.attacks, ...sp.filter((r) => !cantrip(r))] : [...a, ...cr.attacks, ...sp]);
    }
    case 'spells': return [...spellRows(S, e, { mode }), ...againRows(S, e, { mode })];       // #1011: "<Spell> again" (Call Lightning, Sunbeam, Heat Metal)
    case 'heal': return usableFirst([...stabilizeRows(S, e), ...shakeRows(S, e), ...touchHealRows(S, e, spellRows(S, e, { mode }).filter(healsRow)), ...featureRows(S, e, { mode }).filter(healsRow), ...items().uses.filter(healsRow).map(healLabel)]);
    case 'move': { const h = holdRows(S, e); return [...moveRows(S, e, { fly, mode }).filter((r) => r.drift), ...std('fly'), ...h.escape, ...std('dash', 'disengage', 'leap', 'leap-jump', 'dive', 'surface', 'fly-up', 'fly-down', 'fly-to'), ...moveRows(S, e, { fly, mode }).filter((r) => r.pack || r.id.startsWith('climb:')), ...bonusStd('dash-bonus', 'disengage-bonus'), ...h.letGo]; }
    case 'defend': return [...std('dodge', 'hide', 'search', 'study', 'aura', 'shield'), ...bonusStd('hide-bonus')];
    case 'use': return [...moveRows(S, e, { fly }).filter((r) => r.id.startsWith('use:')), ...farUseRows(S, e), ...items().uses.filter((r) => !healsRow(r))];       // #1918: and what is in sight but out of reach, greyed
    case 'features': return featureRows(S, e, { mode }).filter((r) => !healsRow(r));
    case 'companions': return [...cr.features, ...cr.move];
    // Out of a fight there is no Move group: a flyer finds Fly… here, among the first tiles (it is the word a player looks for), and a Water Walker its Go under and Surface; Higher and Lower are under More.
    case 'explore': return [...std('fly', 'dive', 'surface').map((r) => ({ ...r, grid: true })), ...moveRows(S, e, { fly }).filter((r) => r.id.startsWith('climb:')).map((r) => ({ ...r, grid: true })), ...exploreRows(S, e, { dm, mode, found, dry }), ...farDoorRows(S, e), ...wallRows(S, e, { dry: wallDry, mode }).map((r) => ({ ...r, grid: true })), ...std('leap', 'leap-jump', 'fly-up', 'fly-down', 'fly-to')].filter((r) => r.kind !== 'jump' && r.id !== 'shortRest' && r.id !== 'longRest');
    case 'rest': return [...hitDieRows(S, e), ...(dm && S.restOpen && !S.encounter ? [{ id: 'closeRest', kind: 'send', label: 'Close the rest', sub: 'Players stop spending Hit Point Dice', why: '', send: { type: 'closeRest' } }] : []), ...rankExplore(S, e, { dm, mode, found, dry }).filter((r) => r.id === 'shortRest' || r.id === 'longRest')];
    case 'items': { const it = items(); return [...(it.light ? [it.light] : []), ...it.uses]; }
    default: return [];
  }
}


// #1994: in the Heal group a healing spell that works by touch is greyed, as Stabilise is, when someone in the party is hurt but nobody hurt is within the spell's reach (the caster
// among them): a friend 10 ft away and a healer at full Hit Points. It says who and how far; the Spells group keeps the row as it was. With nobody hurt, or one hurt within reach, nothing changes.
export function touchHealRows(S, e, rows) {
  if (!e.pos || e.dead || e.hp <= 0) return rows;
  const hurt = Object.values(S.entities).filter((t) => t.side === e.side && !t.dead && !t.hidden && t.pos && t.maxHp > 0 && t.hp < t.maxHp);
  if (!hurt.length) return rows;
  const G = gridOf(S.map), far = hurt.filter((t) => t.id !== e.id).sort((a, b) => G.dist(e.pos, a.pos) - G.dist(e.pos, b.pos))[0];
  return rows.map((r) => {
    const sp = r.kind === 'spell' && !r.why && !r.armed ? SPELLS[r.spell] : null;
    if (!sp?.heal || sp.aim !== 'creature') return r;
    const reach = rangeAt(sp.def, e.level);
    if (!(reach > 0 && reach <= 5)) return r;
    let near = false;
    try { const can = targetsFor(S, e, { spell: sp.id }); near = hurt.some((t) => can.includes(t.id)); } catch { return r; }
    if (near || !far) return r;
    return { ...r, why: `${far.name} is ${Math.round(G.dist(e.pos, far.pos) * FT)} ft away: ${sp.name} reaches ${reach} ft (a creature you touch).`, keep: true, apart: true };
  });
}

// ---------- A friend is down (docs/specs/one-token-menu.md, Heal; #781) ----------
// One row for each ally at 0 Hit Points and not Stable, first in the Heal group: a DC 10 Wisdom (Medicine) check within 5 feet, which anyone may try (engine/features.js
// `stabilize`). In a fight it takes the action; outside one it costs nothing. The engine decides the check and refuses what it must; this row only says why it is greyed.
export function stabilizeRows(S, e) {
  if (!e.pos || e.dead) return [];
  const fighting = !!S.encounter && inFight(S, e.id);
  return Object.values(S.entities).filter((t) => t.id !== e.id && t.side === e.side && t.pos && !t.dead && t.hp <= 0 && !t.cond?.stable && !t.hidden)
    .sort((a, b) => a.name.localeCompare(b.name)).map((t) => {
      let why = '', far = false;
      if (e.hp <= 0) why = `${e.name} is down.`;
      else if (fighting && blocked(S, e, 'action')) why = blocked(S, e, 'action');
      else if (!unblocked(S, e, t)) why = `There is a wall between ${e.name} and ${t.name}.`;
      else if (apart(S, e, t) * FT > 5) { why = `${t.name} is out of reach: stabilising is done within 5 feet.`; far = true; }
      return { id: `stabilize:${t.id}`, kind: 'send', label: `Stabilise ${t.name}`, sub: `A friend is down · Medicine, DC 10${fighting ? '' : ' · a round of time'}`, why, chip: fighting ? CHIP.action ?? 'Action' : '', time: fighting ? 'action' : null, ...(far ? { keep: true, apart: true } : {}),      // a friend out of reach stays in a fight, greyed with the reason (Decision 6)
        send: { type: 'stabilize', actor: e.id, target: t.id } };
    });
}

// ---------- Wake a friend (#1614, DEBT T354; engine/features.js `shakeAwake`) ----------
// One row for each ally within 5 feet with a part that a shake ends (Sleep's Incapacitated, Eyebite's Asleep, Hypnotic Pattern's Charmed, the Pseudodragon's Unconscious: `ends.shake`, read from the effects in the state the
// client holds, so a creature it cannot see is never offered). It sits in the Heal group, after Stabilize: the same errand (a friend who cannot act for themselves, brought round by someone beside them), and it is where a hand
// looks for it; Use holds objects. In a fight it takes the Action; outside one it costs nothing. The engine decides; the row only says why it is greyed.
export function shakeRows(S, e) {
  if (!e.pos || e.dead) return [];
  const fighting = !!S.encounter && inFight(S, e.id);
  return Object.values(S.entities).filter((t) => t.id !== e.id && t.side === e.side && t.pos && !t.dead && !t.hidden && shakeParts(S, t.id).length)
    .sort((a, b) => a.name.localeCompare(b.name)).map((t) => {
      let why = '';
      if (e.hp <= 0) why = `${e.name} is down.`;
      else if (incapacitatedBy(e)) why = `${e.name} is ${incapacitatedBy(e)} and can't act.`;
      else if (fighting && blocked(S, e, 'action')) why = blocked(S, e, 'action');
      else if (!unblocked(S, e, t)) why = `There is a wall between ${e.name} and ${t.name}.`;
      else if (apart(S, e, t) * FT > 5) why = `${t.name} is out of reach: shaking a creature awake is done within 5 feet.`;
      return { id: `shake:${t.id}`, kind: 'send', label: `Wake ${t.name}`, sub: `Shake ${t.name} awake${fighting ? '' : ' · no time'}`, why, chip: fighting ? CHIP.action ?? 'Action' : '', time: fighting ? 'action' : null,
        send: { type: 'use', actor: e.id, shake: t.id } };
    });
}

// ---------- Merged with stone (Meld into Stone, #826; #827) ----------
// A creature in the wall (`melded`) can do only what the engine's `control` allows: leave (`unmeld`), cast on itself, end its turn, check and answer reactions. So its page is two groups:
// Step out (greyed with the engine's own reason: out of turn, or under 5 ft of movement left in a fight) and the spells it may cast on itself. Pure.
export const meldedLeft = (S, e) => { const fx = (S.effects ?? []).find((x) => x.id === e.melded?.fx), t = fx ? untilText(S, fx) : ''; return t ? t.replace(/^until /, 'until ') : ''; };
export function stepOutRow(S, e) {
  const fight = !!S.encounter && inFight(S, e.id);
  let why = '';
  if (e.hp <= 0 || e.dead) why = `${e.name} is down.`;
  else if (fight && current(S) !== e.id) why = `It isn't ${e.name}'s turn.`;
  else if (fight && S.encounter.budget.move < FT - 1e-9) why = `Leaving the stone takes ${FT} ft of movement; ${e.name} has ${feetShown(S, S.encounter.budget.move)} ft left.`;
  return { id: 'unmeld', kind: 'send', label: 'Step out', sub: `Leave the stone${fight ? ` · costs ${FT} ft of movement` : ''}`, chip: fight ? 'Move' : '', time: null, why, send: { type: 'unmeld', actor: e.id } };
}
const meldedGroups = (S, e, o) => {
  const out = [], step = stepOutRow(S, e), self = spellRows(S, e, { mode: o.mode }).filter((r) => SPELLS[r.spell]?.aim === 'self');
  const fight = !!S.encounter && inFight(S, e.id), filtered = fight ? (l) => l.filter(offered) : (l) => l;
  for (const [id, rows] of [['stone', [step]], ['spells', self]]) {
    const g = { id, label: GROUP_LABEL[id], rows, offered: id === 'stone' ? rows : filtered(rows), tip: '', why: '', shown: id === 'stone' || rows.length > 0 };
    g.tip = g.offered.length ? names(g.offered) : rows.find((r) => r.why)?.why || '';
    out.push(g);
  }
  return out;
};

// What a group says closed, in a few words: the rows to use now (or, with none, why).
const names = (rows, n = 2) => { const l = rows.map((r) => r.label); return l.slice(0, n).join(', ') + (l.length > n ? ` +${l.length - n}` : ''); };

// Everything the Character screen's action part needs: { situation, fight, groups, shown, empty }. A group is { id, label, rows (all), offered (what a fight shows), tip, why, shown }.
// `ctx`: the `panelContext`; `o`: as `groupRows`, and `meta` (the Metamagic button of classes.js, or null), `react` (a `reactionState`).
// #1893: whether `e` has any standing instruction or hit choice to set (what `reactionsHtml` would draw).
export const toInstruct = (S, e) => reactionRows(S, e).length > 0 || hitRows(S, e).length > 0;
export function groupsFor(S, e, ctx, o = {}) {
  const fight = !!S.encounter && inFight(S, e.id), mine = ctx.situation !== 'watch' && ctx.situation !== 'none' && ctx.situation !== 'down';
  if (!mine) return { situation: ctx.situation, fight, groups: [], shown: [], empty: '' };
  const dm = !!o.dm, inv = o.inv ?? itemRows(S, e, { dm, mode: o.mode });
  if (e.melded && ctx.situation !== 'down') { const groups = meldedGroups(S, e, o), shown = groups.filter((g) => g.shown); return { situation: ctx.situation, fight, groups, shown, empty: '' }; }
  const react = o.react ?? reactionState(S, e, { dm }), groups = [];
  const filtered = fight ? (list) => list.filter(offered) : (list) => list;
  for (const id of GROUP_ORDER[fight ? 'fight' : 'free']) {
    const g = { id, label: GROUP_LABEL[id], rows: [], offered: [], tip: '', why: '', shown: false };
    if (id === 'reactions') {
      g.shown = fight ? (react.ok || react.pending || react.free > 0) : toInstruct(S, e);      // #1893: out of a fight, where a player sets these up, the bar is there when there is anything to instruct; last, so it pushes no free-play bar down
      g.tip = !fight ? 'Standing instructions' : react.pending ? 'A question is waiting' : react.ok ? 'Ready' : react.free ? 'Standing instructions' : react.why; g.why = !fight || react.ok ? '' : react.why;
    } else if (id === 'items') {
      g.rows = groupRows(S, e, id, { ...o, inv });
      const acts = [...inv.gear.flatMap((x) => x.acts), ...inv.names.flatMap((x) => x.acts), ...inv.ground.flatMap((p) => [...p.things, ...(p.all ? [p.all] : [])])];
      g.offered = [...(inv.light && offered(inv.light) ? [inv.light] : []), ...filtered(inv.uses), ...acts.filter((a) => !a.why)];
      g.shown = fight ? g.offered.length > 0 : inv.any;
      g.tip = inv.any ? `${inv.gear.length + inv.names.length} carried${inv.uses.length ? ` · ${inv.uses.length} to use` : ''}` : 'Nothing carried';
    } else {
      g.rows = groupRows(S, e, id, { ...o, inv });
      if (id === 'spells' && o.meta) g.rows = [{ id: 'metamagic', kind: 'meta', label: o.meta.label, why: o.meta.why, armed: /\barmed\b/.test(o.meta.cls ?? '') }, ...g.rows];
      g.offered = filtered(g.rows);
      // Out of a fight a group is left out when nothing is in it (a fighter has no Cast); Heal and Explore stay, greyed, with their reason (Decision 4).
      g.shown = fight ? g.offered.length > 0 : g.rows.length > 0 || id === 'heal' || id === 'explore';
      if (id === 'spells' && g.rows.some((r) => r.spell) && untrainedLine(e)) { g.shown = true; g.why = untrainedLine(e); }      // #1249 kept in a fight too, with the reason
      if (id === 'heal' && !g.rows.length) g.why = `${e.name} has no healing spell or item.`;
      const usable = g.offered.filter((r) => !((r.sight || r.apart) && r.why));      // a spell kept greyed for its sight reason is not a thing to do now: the tip names what can be done, else says why
      const inHand = id === 'attacks' ? usable.filter((r) => r.kind !== 'hands') : usable;      // #2008: the header names what can be used, not a weapon that is not in hand and that no one change draws
      g.tip = inHand.length ? names(inHand) : usable.length ? names(usable) : g.why || g.offered.find((r) => r.why)?.why || g.rows.find((r) => r.why)?.why || '';
    }
    groups.push(g);
  }
  if (fight && current(S) !== e.id) { const i = groups.findIndex((g) => g.id === 'reactions'); if (i > 0) groups.unshift(...groups.splice(i, 1)); }      // not your turn: Reactions comes first
  const shown = groups.filter((g) => g.shown);
  // The whole page empty in a fight: one line, the engine's own reason.
  const empty = fight && !shown.length ? (blocked(S, e, 'action') || groups.flatMap((g) => g.rows).find((r) => r.why)?.why || `${e.name} has nothing to do right now.`) : '';
  return { situation: ctx.situation, fight, groups, shown, empty };
}

// #2033: the nearest door or lid in sight that is out of reach, as the Use list lists it ("walk and open"), a tile of Explore: a player who looks for the door first looks there. None while one is in reach (its own row is first already).
export function farDoorRows(S, e) {
  if (usesFor(S, e).some((u) => u.verb === 'open')) return [];
  const far = farUseRows(S, e).find((r) => r.walk?.verb === 'open');
  return far ? [{ ...far, grid: true }] : [];
}
// #2033: a walk the engine refused with "Can't get there" because a door stands in the way: the door the hero could use (it may be out of reach: its card walks there first), where to put that card (`at`, page pixels through
// `screen(hex)`) and the plain words. Null where the way is blocked by nothing usable (the plain refusal stands). Reads only the party's own view.
export function blockedDoor(S, e, hex, screen) {
  const b = blockerFor(S, e, hex), o = b && S.map.objects.find((x) => x.id === b.id);
  if (!o || !e.pos || !objectUses(S, e, o.id).length) return null;
  const cells = objectHexes(o, gridOf(S.map)), pts = cells.map((h) => screen({ q: h.q, r: h.r, z: e.pos.z })).filter(Boolean);
  if (!cells.length || !pts.length) return null;
  return { id: o.id, hex: { q: cells[0].q, r: cells[0].r, z: e.pos.z }, at: [pts.reduce((a, p) => a + p.x, 0) / pts.length, pts.reduce((a, p) => a + p.y, 0) / pts.length], words: `The ${b.name.toLowerCase()} is ${b.stateName}.` };
}
// #1994: on a phone, while a group is open, the bars of the other groups are folded: all those after the open one in a single row (two when there are more than five), not the two or
// three rows of three that left the open list a strip two rows high (Healing Word below the fold under Cure Wounds). A pinned page is a grid of `cols` columns (60 splits into 1 to 6);
// a page that is not pinned, or a wide screen, keeps accordion.js's own plan of 6. Pure. Returns { plan, cols, fold }.
export const NARROW = '(max-width: 600px)';
export function foldPlan(ids, open, narrow) {
  const base = gridPlan(ids, open);
  if (!narrow || !base.pinned) return { plan: base, cols: 6, fold: false };
  return { plan: gridPlan(ids, open, 5, 60), cols: 60, fold: true };
}
// #1863: a class's main limited features, on the first screen of the Character screen (the turn line they stood in is gone, #2020 T1b). Chosen from the data, not from a list for each class:
// the rows of the Features and Heal groups that have a count of uses (`pips`: its own uses or the pool it spends) and a button (send, arm or chooser, not "works by itself"), that can be
// used now (a greyed one stays in its group and says why). A chip is a feature that costs a Bonus Action, an Action or nothing but its use (`time`): one with no cost of its own (Favored Enemy, Font of Magic,
// Wild Resurgence) is done inside another action and is only counted under "+N more". One chip for each pool (Divine Spark and Preserve Life both spend Channel Divinity: the first of them stands for it; Flurry of
// Blows, Patient Defense and Step of the Wind spend Focus Points). The order is the order the creature was given them (`e.feats` is level order, so the feature a class is known for, Rage, Wild Shape,
// Channel Divinity, Second Wind, Bardic Inspiration, Lay On Hands, comes before its subclass's). The first `max` are chips; every other usable one is counted for "+N more", which opens the group that
// holds the first of them. `G` is `groupsFor`'s answer. Pure.
export const FEAT_MORE = 'feat-more';
export const FEAT_KINDS = new Set(['send', 'arm', 'chooser']);
// #1878: while a creature is in a form it can leave (Wild Shape), the way back is the first chip, ahead of the others and in place of the feature's own: it opens the same card ("Leave the form",
// "Change form"). It does not need a use (leaving costs none), so it stays with none left; it costs what the feature's time says, in a fight, and says so ("End form (Bonus)"). Offered only when
// the engine would allow it now (`dry`, the engine's answer on a copy; with none, the budget check): a spent Bonus Action, a creature that is down, leave no chip. Null when there is nothing to leave.
// `armed` is false: the feature's own row is lit while in a form, which would make the way back look already chosen.
export function leaveChip(S, e, dry = null) {
  const f = S && e.form ? leaveFeat(S, e) : null;
  if (!f) return null;
  const time = f.action.time === 'free' ? null : f.action.time, cost = time && S.encounter && inFight(S, e.id) ? time : null;
  const why = typeof dry === 'function' ? dry({ type: 'feature', actor: e.id, feature: f.id }) : (cost && blocked(S, e, cost)) || '';
  if (why) return null;
  return { id: `feat:${f.id}`, kind: 'chooser', feature: f.id, label: `End form${cost ? ` (${CHIP[cost] ?? cost})` : ''}`, why: '', time: cost, chip: cost ? CHIP[cost] : '', leave: true, armed: false, pips: null };
}
export function featurePlan(e, G, { max = 2, S = null, dry = null } = {}) {
  if (!G || !G.groups?.length) return { rows: [], more: 0, group: null };
  const leave = leaveChip(S, e, dry);
  const feats = e.feats ?? [], order = (r) => { const i = feats.findIndex((f) => `feat:${f.id}` === r.id); return i < 0 ? feats.length : i; };
  const pool = (r) => { const f = feats.find((x) => `feat:${x.id}` === r.id); return f?.action?.cost?.resource ?? f?.id ?? r.id; };
  const seen = new Set(), all = [];
  for (const g of G.groups.filter((x) => x.id === 'features' || x.id === 'heal')) for (const r of g.rows) {
    if (!/^feat:/.test(r.id) || seen.has(r.id)) continue;
    seen.add(r.id);
    if (r.pips && FEAT_KINDS.has(r.kind) && !r.why) all.push({ r, g: g.id });
  }
  all.sort((a, b) => order(a.r) - order(b.r));
  const pools = new Set(), one = [];
  if (leave) { pools.add(pool(leave)); one.push({ r: leave, g: 'features' }); }
  for (const x of all.filter((y) => y.r.time && y.r.id !== leave?.id)) { const p = pool(x.r); if (!pools.has(p)) { pools.add(p); one.push(x); } }
  const also = all.filter((x) => x.r.id !== leave?.id && !one.slice(0, max).includes(x));      // "+N more" counts every usable feature the chips do not show, even one that shares a pool
  return { rows: one.slice(0, max).map((x) => x.r), more: also.length, group: also.length ? (also[0].g) : null };
}
// What a chip says of the uses left: "2/2", "25/25 HP".
export const usesChip = (r) => (r.pips ? `${r.pips.left}/${r.pips.max}${r.pips.unit ? ` ${r.pips.unit}` : ''}` : '');

// Everything that costs `cost` ('action', 'bonus', 'reaction'), from every group, once each (Decision 4: the turn bar filters). `G` is `groupsFor`'s answer.
export function costRows(S, e, cost, G, { mode = null, fly = null } = {}) {
  if (cost === 'bonus') return bonusRows(S, e, { mode, fly }).rows;
  const seen = new Set(), out = againRows(S, e, { mode, time: cost });       // a later action of a running spell comes first: it is the likeliest use of the turn (#1011)
  for (const r of out) seen.add(r.id);
  for (const g of G.groups) for (const r of g.rows) if (r.time === cost && !seen.has(r.id)) { seen.add(r.id); out.push(r); }
  return out;
}


// ---------- the sheet's plan (docs/specs/turn-from-sheet.md, Decisions 4 and 5; #2020 T2) ----------
// The Character screen as data: the one order of its sections, the filters that choose among them, and for the chosen filter the rows to draw. Pure: it reads `groupsFor`'s answer (and asks
// `costRows` and `bonusRows` what costs a time), and nothing here decides a rule. T3 draws it; nothing draws it yet.
// The sections, in the one order every creature has, in a fight and out of one. A section with nothing in it is left out and the others keep their place. Heal is not a section: its rows are
// the rows of Features, Cast and Items (and In reach, for a friend to stabilise or wake), so each row is on the page once.
export const SECTION_ORDER = ['explore', 'attacks', 'features', 'spells', 'move', 'defend', 'use', 'items', 'companions', 'reactions', 'rest', 'sheet'];
export const SECTION_LABEL = { explore: 'Explore', attacks: 'Attack', features: 'Features', spells: 'Cast', move: 'Move', defend: 'Defend and hide', use: 'In reach', items: 'Items', companions: 'Companions', reactions: 'Reactions', rest: 'Rest', sheet: 'Sheet' };
export const PART_LABEL = { time: 'By time', kind: 'By kind' };
// All first, then the times (the first row on a phone), then the kinds. `cost`: what `costRows` is asked; `groups`: the sections a kind shows (Heal is the healing rows of every section).
export const FILTERS = [
  { id: 'all', part: '', label: 'All', short: 'All' },
  { id: 'action', part: 'time', label: 'Action', short: 'Action', cost: 'action' },
  { id: 'bonus', part: 'time', label: 'Bonus Action', short: 'Bonus', cost: 'bonus' },
  { id: 'reaction', part: 'time', label: 'Reaction', short: 'Reaction', cost: 'reaction' },
  { id: 'free', part: 'time', label: 'Free', short: 'Free' },
  { id: 'attack', part: 'kind', label: 'Attack', short: 'Attack', groups: ['attacks'] },
  { id: 'cast', part: 'kind', label: 'Cast', short: 'Cast', groups: ['spells'] },
  { id: 'heal', part: 'kind', label: 'Heal', short: 'Heal', groups: ['heal'] },
  { id: 'move', part: 'kind', label: 'Move', short: 'Move', groups: ['move'] },
  { id: 'defend', part: 'kind', label: 'Defend', short: 'Defend', groups: ['defend'] },
  { id: 'item', part: 'kind', label: 'Item', short: 'Item', groups: ['use', 'items'] },
  { id: 'feature', part: 'kind', label: 'Feature', short: 'Feature', groups: ['features'] },
  { id: 'explore', part: 'kind', label: 'Explore', short: 'Explore', groups: ['explore'] },
  { id: 'companion', part: 'kind', label: 'Companion', short: 'Companion', groups: ['companions'] },
];
const FRIEND_ROW = /^(stabilize|shake):/;
// Where the plan's Heal rows live: the section of the thing that heals.
const homeOfHeal = (r) => (r.kind === 'item' ? 'items' : /^feat:/.test(r.id) ? 'features' : r.kind === 'spell' || r.kind === 'ritual' ? 'spells' : 'use');
// The section of a row `costRows` found that no section holds (a Roll row of a drifting wall, say): Move for a roll, else Features.
const orphanHome = (r) => (/^roll:/.test(r.id) ? 'move' : 'features');

// `G`: `groupsFor`'s answer. `filter`: the one chosen ('all' when it is not one this creature has). `budget`: `ctx.budget(e)`, the turn's budget, passed on the creature's own turn only (with none
// the filters have no second line). `mode`, `fly`: as `costRows`.
// Returns { filter, filters, sections, line, why, count, situation, empty }.
//   filters:  [{ id, part, label, short, sub, state: 'ready' | 'spent' | 'none', dim, on, n }]; the set depends on the creature, never on the budget, so a button stays where a hand left it. `dim`: nothing to show now.
//   sections: [{ id, label, rows, page }], in SECTION_ORDER; `page` is a section whose rest the page draws itself (the instructions of Reactions, the gear of Items, the Sheet).
//   line:     "Showing: Bonus Action (2)", '' for All.      why: the engine's words when the chosen filter has nothing.
export function sheetPlan(S, e, G, { filter = 'all', budget = null, mode = null, fly = null } = {}) {
  const fight = !!G?.fight, groups = G?.groups ?? [], gr = Object.fromEntries(groups.map((g) => [g.id, g])), mine = groups.length > 0;
  const own = fight && !!S.encounter && current(S) === e.id, b = own ? budget : null;
  const seen = (rows) => { const ids = new Set(); return rows.filter((r) => !ids.has(r.id) && ids.add(r.id)); };
  // What each section holds, every row (greyed ones too).
  const heal = gr.heal?.rows ?? [], healBy = new Map(heal.map((r) => [r.id, r])), full = {};
  for (const g of groups) {
    if (g.id === 'heal' || g.id === 'reactions') continue;
    let rows = g.rows;
    if (g.id === 'spells') rows = rows.map((r) => (r.kind === 'spell' && healBy.has(r.id) ? healBy.get(r.id) : r));       // the touch spell greyed for a friend out of reach is greyed in both
    else if (g.id === 'features') { const feats = e.feats ?? [], at = (r) => { const i = feats.findIndex((f) => `feat:${f.id}` === r.id); return i < 0 ? feats.length : i; }; rows = seen([...rows, ...heal.filter((r) => /^feat:/.test(r.id))]).map((r, i) => ({ r, i })).sort((a, c) => at(a.r) - at(c.r) || a.i - c.i).map((x) => x.r); }
    else if (g.id === 'use') rows = [...heal.filter((r) => FRIEND_ROW.test(r.id)), ...rows.filter((r) => r.kind !== 'item')];
    else if (g.id === 'items') rows = [...rows.filter((r) => r.kind === 'item'), ...rows.filter((r) => r.kind !== 'item')];       // its uses first, then the light
    full[g.id] = seen(rows);
  }
  // A friend to stabilise or wake is the Heal group's, and it is In reach when the group of In reach is not there (a fight with nothing to use): make the section from them.
  if (!full.use) { const f = heal.filter((r) => FRIEND_ROW.test(r.id)); if (f.length) full.use = f; }
  const vis = (rows) => (fight ? rows.filter(offered) : rows);
  const pageOf = (id) => id === 'reactions' ? !!gr.reactions?.shown : id === 'items' ? !!gr.items?.shown : false;       // the instructions of Reactions and the gear of Items are drawn by the page, beside the rows
  const section = (id, rows) => ({ id, label: SECTION_LABEL[id] ?? gr[id]?.label ?? id, rows, page: id === 'reactions' || id === 'items' || id === 'sheet' });
  const present = (id, rows) => rows.length > 0 || pageOf(id);
  const order = [...Object.keys(full).filter((id) => !SECTION_ORDER.includes(id)), ...SECTION_ORDER];       // the stone a Meld into Stone creature is in comes before them all
  // The rows under each filter.
  const allSections = () => {
    const taken = new Set(), out = [];
    for (const id of order) {
      if (id === 'sheet') { out.push(section('sheet', [])); continue; }
      const rows = vis(full[id] ?? []).filter((r) => !taken.has(r.id));
      for (const r of rows) taken.add(r.id);
      if (present(id, rows)) out.push(section(id, rows));
    }
    return out;
  };
  const byTime = (def) => {
    const all = allSections().filter((s) => s.id !== 'sheet');
    let rows;
    if (def.cost) {
      const have = new Map(all.flatMap((s) => s.rows.map((r) => [r.id, s.id])));
      const costed = costRows(S, e, def.cost, G, { mode, fly });
      rows = vis(costed).map((r) => ({ r, s: have.get(r.id) ?? Object.keys(full).find((id) => (full[id] ?? []).some((x) => x.id === r.id)) ?? orphanHome(r) }));
    } else rows = all.flatMap((s) => s.rows.filter((r) => r.time === 'free').map((r) => ({ r, s: s.id })));
    const out = [];
    for (const id of order) { const own = rows.filter((x) => x.s === id).map((x) => x.r); if (own.length) out.push(section(id, own)); }
    if (def.cost === 'reaction' && pageOf('reactions') && !out.some((s) => s.id === 'reactions')) { out.push(section('reactions', [])); out.sort((a, c) => order.indexOf(a.id) - order.indexOf(c.id)); }
    return out;
  };
  const byKind = (def) => {
    if (def.id === 'heal') {
      const rows = vis(heal), out = [];
      for (const id of order) { const own = rows.filter((r) => homeOfHeal(r) === id); if (own.length) out.push(section(id, own)); }
      return out;
    }
    return def.groups.map((id) => [id, vis(full[id] ?? [])]).filter(([id, rows]) => present(id, rows)).map(([id, rows]) => section(id, rows));
  };
  const sectionsOf = (def) => (def.id === 'all' ? allSections() : def.part === 'time' ? byTime(def) : byKind(def));
  const countOf = (secs) => secs.reduce((n, s) => n + s.rows.length, 0);
  const hasPage = (secs) => secs.some((s) => s.id === 'reactions' || (s.id === 'items' && s.rows.length === 0));       // a section only the page can fill still has something to show
  // Which filters this creature has: the times always, a kind when the creature has any row of it. It does not depend on the budget or on whose turn it is.
  const party = e.side === 'party';
  const kindHas = { attack: !!full.attacks?.length, cast: !!full.spells?.length, heal: party || heal.length > 0, move: !!full.move?.length, defend: !!full.defend?.length, item: party || !!full.use?.length || !!full.items?.length || !!gr.items?.shown,
    feature: !!full.features?.length, explore: !!gr.explore, companion: !!full.companions?.length };
  const defs = !mine ? [FILTERS[0]] : FILTERS.filter((d) => d.part !== 'kind' || kindHas[d.id]);
  const chosen = defs.some((d) => d.id === filter) ? filter : 'all';
  // The budget on the filters: a second line, on the creature's own turn (Reaction through the whole fight).
  const nAct = b ? (b.action > 0 ? 1 : 0) + (hasExtra(S, e) && !b.extraUsed ? 1 : 0) : 0, atk = b ? (b.attacksLeft ?? attacksLeft(b)) : 0;
  const react = (() => { if (!fight || !inFight(S, e.id)) return null; if (!reactionsOf(e).some((r) => r.kind !== 'free')) return null; return !e.reactionUsed && canReact(e) ? 'ready' : 'spent'; })();
  const second = (id) => {
    if (id === 'action' && b) return atk > 0 ? { state: 'ready', sub: `${atk} attack${atk === 1 ? '' : 's'} left` } : nAct > 1 ? { state: 'ready', sub: `${nAct} ready` } : nAct === 1 ? { state: 'ready', sub: 'ready' } : { state: 'spent', sub: 'spent' };
    if (id === 'bonus' && b) return b.bonus > 0 ? { state: 'ready', sub: 'ready' } : { state: 'spent', sub: 'spent' };
    if (id === 'reaction' && react) return { state: react, sub: react };
    if (id === 'move' && b) return { state: b.move >= 5 ? 'ready' : 'spent', sub: `${feetShown(S, b.move)} ft left` };
    return { state: 'none', sub: '' };
  };
  let sections = [], count = 0;
  const filters = defs.map((d) => {
    const secs = d.id === chosen || d.id !== 'all' ? sectionsOf(d) : [], n = countOf(secs);
    if (d.id === chosen) { sections = secs; count = n; }
    return { id: d.id, part: d.part, label: d.label, short: d.short, ...second(d.id), dim: d.id !== 'all' && n === 0 && !hasPage(secs), on: d.id === chosen, n };
  });
  const def = defs.find((d) => d.id === chosen);
  // What the chosen filter says when it has nothing, in the engine's words.
  let why = '';
  if (chosen !== 'all' && count === 0 && !hasPage(sections)) {
    const grey = (ids) => ids.flatMap((id) => full[id] ?? []).find((r) => r.why)?.why ?? '';
    if (chosen === 'action') why = blocked(S, e, 'action') || `Nothing ${e.name} can do now costs an Action.`;
    else if (chosen === 'bonus') why = bonusRows(S, e, { mode, fly }).why || `Nothing ${e.name} can do now costs a Bonus Action.`;
    else if (chosen === 'reaction') why = reactionState(S, e).why || 'Nothing is waiting for a Reaction.';
    else if (chosen === 'free') why = `Nothing ${e.name} can do now is free.`;
    else if (chosen === 'heal') why = gr.heal?.why || heal.find((r) => r.why)?.why || `${e.name} has no healing spell or item.`;
    else why = (fight && blocked(S, e, null)) || gr[def.groups[0]]?.why || grey(def.groups) || `${e.name} has nothing under ${def.label} now.`;
  }
  const line = chosen === 'all' ? '' : `Showing: ${def.label} (${count})`;
  return { filter: chosen, filters, sections, line, why, count, situation: G?.situation ?? 'none', empty: G?.empty ?? '' };
}


// ---------- the status line ----------
// What the pills say, and how each ends. Pure: it reads the creature and the state's lasting effects.
const effectsOn = (S, e) => (S.effects ?? []).filter((fx) => fx.source === e.id || fx.parts.some((p) => p.target === e.id && !p.ended));
const untilText = (S, fx) => (!fx.until ? '' : fx.until.clock !== undefined ? `until ${clockText(fx.until.clock)}` : S.encounter ? `${Math.max(0, fx.until.round - S.encounter.round)} rounds left` : '');
const CONC = 'Ends if you take damage and fail a Constitution save (DC 10 or half the damage, at most 30), cast another spell that needs Concentration, or are incapacitated.';

// The small card a pill opens: { title, lines, end }. `key`: `fx:<id>`, `cond:<id>` or `dying`. `end`: the effect `mine` may end.
export function howItEnds(S, e, key, { mine = false, dm = false } = {}) {
  const [kind, id] = String(key).split(':');
  if (kind === 'fx') {
    const fx = (S.effects ?? []).find((x) => x.id === id);
    if (!fx) return null;
    const lines = [fx.lasts ? `Lasts ${fx.lasts}.` : '', untilText(S, fx) ? `${untilText(S, fx)[0].toUpperCase()}${untilText(S, fx).slice(1)}.` : fx.until ? '' : 'Until the DM ends it.'].filter(Boolean);
    if (fx.conc) lines.unshift(`${S.entities[fx.source]?.id === e.id ? 'Concentrating' : `${S.entities[fx.source]?.name ?? 'Someone'} is concentrating`} on ${fx.name}.`, CONC);
    // The DM, on a creature the effect changes the rolls of (Heat Metal's Disadvantage, Beacon of Hope) that is not its caster, may end it on that creature alone (#1369): the spell goes on.
    const endOn = dm && fx.source !== e.id && fx.parts.some((p) => p.target === e.id && p.modifier && !p.ended) ? { effect: fx.id, target: e.id, name: e.name } : null;
    return { title: fx.name, lines, end: mine && S.entities[fx.source] ? fx.id : null, endOn };
  }
  if (kind === 'dying') {
    const stable = e.cond?.stable;
    return { title: stable ? 'Stable' : 'Dying', lines: [stable ? `${e.name} is at 0 Hit Points and no longer rolling death saves. Healing brings ${e.name} back up.` : `Death saves ${e.death?.s ?? 0}✓ ${e.death?.f ?? 0}✗: ${S.encounter ? 'rolled for you at the start of your turn' : 'rolled for you as time passes (a rest, or the DM moving the clock on)'}. Three successes make you stable; three failures end you; any healing brings you back up.`], end: null };
  }
  if (kind === 'cond') {
    const def = conditionDef(id), by = effectsOn(S, e).filter((fx) => fx.parts.some((p) => p.target === e.id && p.cond === id && !p.ended));
    const lines = [def?.text ?? ''];
    if (id === 'prone') lines.push('You stand at the start of your turn, for half your Speed.');
    const held = id === 'grappled' ? howHeldEnds(S, e) : [];
    if (by.length) for (const fx of by) lines.push(`From ${fx.name}${untilText(S, fx) ? `: ${untilText(S, fx)}` : ''}.`);
    else if (held.length) lines.push(...held);
    else lines.push('Until the DM removes it.');
    return { title: conditionName(id) + (e.cond?.[id]?.level ? ` ${e.cond[id].level}` : ''), lines: lines.filter(Boolean), end: null };
  }
  return null;
}

// A lasting effect gives the creature an extra action (Haste: a part with `extra`, engine/shared.js `extraLeft`).
const hasExtra = (S, e) => (S.effects ?? []).some((fx) => (fx.parts ?? []).some((p) => p.target === e.id && Array.isArray(p.extra)));
// The pills of a creature: { html } for the status line. `full`: we were sent its whole record; `myTurn`: the turn budget is shown.
export function statusHtml(S, e, { mine = false, full = false, formLabel = '', budget = null, open = '' } = {}) {
  const enc = S.encounter, b = budget;
  // The turn bar's four segments are buttons (a tap opens everything that costs it: Decision 4); the rest are plain words.
  const pip = (label, have, cost = '') => (cost && mine ? `<button type="button" class="pip ${have ? 'have' : 'spent'}" data-cost="${cost}" aria-pressed="${open === (cost === 'move' ? 'move' : cost === 'reaction' ? 'reactions' : `cost:${cost}`)}">${label}</button>` : `<span class="${have ? 'have' : 'spent'}">${label}</span>`);
  const pill = (key, label, cls = '') => `<button type="button" class="pill ${cls}" data-how="${esc(key)}" aria-expanded="false">${label}</button>`;
  const dying = !e.dead && e.hp <= 0 && full && (e.cond?.stable ? 'Stable' : `Dying ${e.death?.s ?? 0}✓ ${e.death?.f ?? 0}✗`);
  const conds = Object.keys(e.cond ?? {}).filter((c) => e.cond[c] && c !== 'stable');
  const plain = (e.dead ? ['Dead'] : []).map((t) => `<span>${esc(t)}</span>`).join('');
  const lasting = effectsOn(S, e).map((fx) => {
    const left = untilText(S, fx), label = `${esc(fx.name)}${fx.conc ? ' (C)' : ''}${left ? ` · ${esc(left.replace(' left', '').replace(/^until /, 'until '))}` : ''}`;
    return pill(`fx:${fx.id}`, label, 'fx');
  }).join('');
  return (b ? pip('Action', b.action > 0, 'action') + (hasExtra(S, e) ? pip('Extra action', !b.extraUsed, 'action') : '') + (b.attacks ? pip(`Attacks left ${b.attacksLeft}`, true) : '') + pip('Bonus Action', b.bonus > 0, 'bonus') + pip(`Move ${feetShown(S, b.move)} ft`, b.move >= 5, 'move') : '') +
    (full && enc && inFight(S, e.id) ? pip('Reaction', !e.reactionUsed, 'reaction') : '') +
    Object.keys(e.slotsMax || {}).map((l) => pip(`<span class="sl-long">Level ${l} slots ${e.slots[l]}/${e.slotsMax[l]}</span><span class="sl-short" aria-hidden="true">L${l} ${e.slots[l]}/${e.slotsMax[l]}</span>`, e.slots[l] > 0)).join('') +
    (e.melded && !e.dead ? `<span class="stone">Melded into stone${meldedLeft(S, e) ? ` · ${esc(meldedLeft(S, e))}` : ''}</span>` : '') + plain + (formLabel ? `<b class="form">${esc(formLabel)} form</b>` : '') + (dying ? pill('dying', esc(dying)) : '') + (e.hidden ? '<span>Hidden from players</span>' : '') +
    conds.map((c) => pill(`cond:${c}`, esc(c === 'grappled' ? heldText(S, e) : conditionName(c) + (e.cond[c].level ? ` ${e.cond[c].level}` : '')))).join('') + lasting;
}

// ---------- the page ----------
const $ = (id) => document.getElementById(id);
// #1751: a row that scrolls sideways (the pinned status line: turn bar, slots, lasting effects) says so: a fade on each edge that has more beyond it (`more-l`, `more-r`, drawn by actionpanel.css), so a pill
// cut by the edge reads as "scroll for more" and not as a clipped label. Re-read after every draw, on a scroll and when the window changes size.
export function edgeClasses(el) {
  const max = el.scrollWidth - el.clientWidth, at = el.scrollLeft;
  el.classList.toggle('more-l', max > 1 && at > 1);
  el.classList.toggle('more-r', max > 1 && at < max - 1);
}
function edges(el) {
  if (!el.dataset.edges) { el.dataset.edges = '1'; el.addEventListener('scroll', () => edgeClasses(el), { passive: true }); window.addEventListener('resize', () => edgeClasses(el)); }
  edgeClasses(el);
}
const ARMS = (m) => !!m && m.kind !== 'move';

// ctx: { prefs, state(), isDM(), mine(e), act, toast, skipping(), setMode(m), move (the idle mode), castSpell(e, id, armed), openSheet(),
//        shortRest(), hpFraction(e), formLabel(e), budget(e), openFeature(e, id) (a chooser of classes.js), flyInfo(e) ({ has, why, words, aloft, alt, up, down }),
//        choices() (what the armed spell waits to be told: { key, name, groups }, confirm.js; #750 part 2), choose(group, value),
//        fly(e, delta) (change the height of the next move), flyOpen(e, armed) (open the column of heights, or close it), metamagic(e) (the Metamagic button of classes.js, or null), render(), selected() }.
// The groups are drawn into `#ap-body` of the Character screen (`#sheet`): one bar for each group, one open at a time (Decision 4d), under the status block, which draws the turn bar.
// M10: the page is one accordion. The sheet is its last section (`#sheet-body` is moved into it), and while a section is open the page is pinned (`#sheet.pin`): the status block goes
// compact, the open section's pane scrolls, and the other bars stay on the screen above and below it as titles side by side (accordion.js `gridPlan`), so every one is one tap away.
export function initActionPanel(ctx) {
  initSpellCards();                                      // hover, long press or the I key on any node with data-spellcard (#787)
  const { prefs } = ctx;
  const card = $('card'), body = $('ap-body'), how = $('ap-how');
  let sel = { key: '', tab: null }, rowsBy = {}, moreOpen = false, howKey = null, ctxNow = null, found = [false, false], openNow = '', curE = null, groupsNow = [], featNow = [], featMore = null;
  const pref = () => (prefs.get('hextable.panelTab') === 'remember' ? 'remember' : 'auto');
  const last = () => prefs.get('hextable.panelLast') ?? {};
  // One section for each group, then the screen of a turn-bar segment (`cost`) and the note of a creature that is down. Each is a bar (a button) and the pane it opens.
  const secs = {}, panes = {}, bars = {};
  const mk = (tag, props = {}, ...kids) => { const x = document.createElement(tag); for (const [k, v] of Object.entries(props)) x.setAttribute(k, v); x.append(...kids); return x; };
  // #1863: the class features strip, at the top of the Character screen's action part: the chips of `featurePlan` and "+N more". The same chips stand in the turn line on the creature's own turn.
  const featEl = mk('div', { id: 'ap-feats', class: 'ap-feats', role: 'group', 'aria-label': 'Class features' }); featEl.hidden = true;
  card.insertBefore(featEl, body);
  featEl.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-fc]'); if (!b || ctx.skipping()) return;
    if (b.dataset.fc === FEAT_MORE) { if (featMore) choose(featMore.group); return; }
    const r = featNow.find((x) => x.id === b.dataset.fc); if (r) run(r);
  });
  const noteEl = mk('p', { id: 'ap-empty', class: 'ap-why-line', role: 'status' }); noteEl.hidden = true;
  panes.down = mk('div', { id: 'ap-down', class: 'ap-down', role: 'status' }); panes.down.hidden = true;
  body.append(noteEl, panes.down);
  // #750 part 2: the choices an armed action waits for (a spell's slot level, its weapon or skill), at the top of the open section. One element, moved into the pane that is open.
  const choicesEl = mk('div', { id: 'ap-choices', class: 'ap-choices', role: 'group' }); choicesEl.hidden = true;
  let choiceSeen = '';
  let sfSeen = '';                                       // what the Sort and filter sheet was opened over: the creature, the armed action and the tab; a change shuts it (a sheet left open over the list on a phone hides the rows and the tab bar)
  choicesEl.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-ch]'); if (!b || ctx.skipping()) return;
    if (b.getAttribute('aria-disabled') === 'true') return ctx.toast(b.dataset.why);
    const g = b.dataset.ch, v = b.dataset.v;
    ctx.choose(g, v);
    choicesEl.querySelector(`[data-ch="${g}"][data-v="${CSS.escape(v)}"]`)?.focus({ preventScroll: true });      // the options are drawn again: the keyboard keeps its place
  });
  const choicesHtml = (c) => `<p class="ap-ch-h">${esc(c.name)} waits for the die. Choose, then tap it.</p>${c.groups.map((g) => {
    const gid = `ap-chl-${g.id}`;
    return `<div class="ap-ch-g" role="${g.multi ? 'group' : 'radiogroup'}" aria-labelledby="${gid}"><span class="ap-ch-l" id="${gid}">${esc(g.label)}</span><div class="ap-ch-o">${g.options.map((o, i) => {
      const wid = `ap-chw-${g.id}-${i}`;
      return `<button type="button" role="${g.multi ? 'checkbox' : 'radio'}" class="ap-ch ${o.why ? 'off' : 'use'}${o.on ? ' on' : ''}" data-ch="${g.id}" data-v="${esc(o.value)}" data-why="${esc(o.why)}" aria-checked="${o.on}" aria-disabled="${o.why ? 'true' : 'false'}"${o.why ? ` aria-describedby="${wid}"` : ''}><span class="ap-ch-t">${o.on ? '\u2713 ' : ''}${esc(o.label)}</span>${o.sub ? `<small>${esc(o.sub)}</small>` : ''}${o.why ? `<small class="ap-why" id="${wid}">${esc(o.why)}</small>` : ''}</button>`;
    }).join('')}</div></div>`;
  }).join('')}`;
  for (const id of ['cost', ...new Set([...GROUP_ORDER.fight, ...GROUP_ORDER.free, 'stone']), 'sheet']) {      // 'stone': the one group of a creature merged with stone
    const bar = mk('button', { type: 'button', class: 'ap-bar', id: `ap-bar-${id}`, 'data-sec': id, 'aria-expanded': 'false', 'aria-controls': `ap-${id}` },
      mk('span', { class: 'ap-bt' }), mk('small', { class: 'ap-tip' }), mk('span', { class: 'ap-chev', 'aria-hidden': 'true' }, '›'));
    const pane = mk('div', { id: `ap-${id}`, class: 'ap-pane', role: 'region', 'aria-labelledby': `ap-bar-${id}` }); pane.hidden = true;
    const likely = mk('button', { type: 'button', class: 'ap-likely', 'data-likely': id }); likely.hidden = true;
    const sec = mk('section', { class: 'ap-sec', 'data-sec': id }, mk('h3', { class: 'ap-h' }, bar), likely, pane); sec.hidden = true;
    secs[id] = sec; panes[id] = pane; bars[id] = bar; body.append(sec);
  }
  const LISTS = ['explore', 'attacks', 'spells', 'heal', 'move', 'defend', 'use', 'features', 'companions', 'rest', 'stone', 'cost', 'items'];
  let picking = null;                                    // the Inventory, Heal or Use row whose potion is being given: { id, actor }
  let giving = null;                                     // the Give... button whose list of creatures is open: { id (of the act), actor }
  // The Cast section's sort (kept on this device) and filters (kept while the page is open, not between sessions).
  const sortNow = () => (SPELL_SORTS[prefs.get('hextable.spellSort')] ? prefs.get('hextable.spellSort') : 'level');
  let filters = noFilters(), filtersOpen = false, refocus = null;
  // #1249 The finder: its text is kept while the page is open, for the creature it was typed for. The input is made once and never rebuilt, so typing keeps focus (and a phone's keyboard).
  let findText = '', findFor = null;
  const findEl = mk('div', { class: 'ap-find' }, mk('input', { type: 'search', 'data-find': '', placeholder: 'Find a spell', 'aria-label': 'Find a spell by name', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' }));
  const findIn = findEl.firstChild;
  // #2008 One head for the slots, the finder and the sort: the slots on a line of their own when the finder is there, the finder and "Sort and filter" side by side under them (a phone's Cast pane is about 170 px high).
  const spellHead = mk('div', { class: 'ap-spellhead' }), slotsHost = mk('div', { class: 'ap-host' }), toolsHost = mk('div', { class: 'ap-host' }), spellRes = mk('div', { class: 'ap-spellres' });
  spellHead.append(slotsHost, findEl, toolsHost);
  panes.spells.append(spellHead, spellRes);
  // #1223 pins (kept on this device, for each creature: `hextable.spellPins`) and the spells each creature cast lately (kept while the page is open, from the cast events).
  const recentCasts = new Map();
  const pinStore = () => { try { const v = prefs.get('hextable.spellPins'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
  const pinsNow = (id) => memPins[id] ?? pinsOf(pinStore(), id);
  const setPins = (id, list) => { try { prefs.set('hextable.spellPins', { ...pinStore(), [id]: list }); } catch { /* storage unavailable: the pin lasts until the page closes */ memPins[id] = list; } };
  const memPins = {};
  const rowOfId = (id) => Object.values(rowsBy).flat().find((x) => x?.id === id);

  const setHtml = (el, html) => { if (el.dataset.sig !== html) { el.dataset.sig = html; el.innerHTML = html; } };

  // A bar opens its group; a second tap on the open one leaves it open (#1751: on a phone a second tap shut the section and the whole page jumped; another bar, or the turn bar's segments, change what is open).
  // `''` is "none open" (a choice: it stays), `null` is "not chosen yet" (the likeliest opens).
  function choose(id) {
    sel.tab = id;
    if (pref() === 'remember' && ctxNow && id) prefs.set('hextable.panelLast', { ...last(), [ctxNow.situation]: id });
    ctx.render();
  }
  body.addEventListener('click', (ev) => {
    const bar = ev.target.closest('.ap-bar');
    if (bar) { if (openNow !== bar.dataset.sec) choose(bar.dataset.sec); bar.focus({ preventScroll: true }); return; }
    const lk = ev.target.closest('[data-likely]');
    if (lk) { const r = rowOfId(lk.dataset.rid); if (r) run(r); return; }
  });
  // A turn bar segment opens everything that costs it (Decision 4); a second tap closes it. Move and Reaction stand for their groups.
  $('c-res').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-cost]'); if (!b) return;
    const k = b.dataset.cost, id = k === 'move' ? 'move' : k === 'reaction' ? 'reactions' : `cost:${k}`;
    if (!id.startsWith('cost:') && !groupsNow.some((g) => g.id === id)) return ctx.toast(k === 'move' ? 'Nothing you can do with your Move now.' : (reactionState(ctx.state(), ctx.state().entities[ctx.selected()], { dm: ctx.isDM() }).why || 'No Reaction to use now.'));
    choose(openNow === id ? '' : id);
  });

  // A tap on a row does what the same button of the bar did.
  function run(r) {
    const S = ctx.state(), e = S.entities[ctx.selected()];
    if (!e || ctx.skipping()) return;
    if (r.why) return ctx.toast(r.why);
    switch (r.kind) {
      case 'send': case 'use': return ctx.act(r.send);
      case 'lead': return ctx.lead ? ctx.lead(e) : ctx.act(r.send);
      case 'formation': return ctx.formation?.(e);
      case 'friendspell': return ctx.setMode(r.armed ? ctx.move : { kind: 'spell', id: r.spell, aim: null, keep: false, picked: [r.target] });       // armed with the friend already chosen (#1957)
      case 'frienditem': return ctx.act(r.send);
      case 'item': {
        // A potion can be given to someone within reach: ask whom, unless there is only the drinker. Anything else is sent as it is.
        if (r.armed) return ctx.armItem(e, r, null, true);                                        // armed: a tap puts it down
        if (r.targets?.length || r.upTo > r.level) { picking = picking?.id === r.id ? null : { id: r.id, actor: e.id }; return ctx.render(); }
        return r.aimed ? ctx.armItem(e, r, null, false) : ctx.act(r.send);
      }
      case 'arm': return ctx.setMode(r.armed ? ctx.move : r.mode);
      case 'again': return ctx.again(e, r.again, r.armed);
      case 'strike': return ctx.openAttack(e, r.attack);
      case 'hands': handsOpen = 'empty'; handsFor = e.id; ctx.toast(r.handsWhy, true, 4200); ctx.render(); return panes.attacks.querySelector('.ap-hands')?.scrollIntoView?.({ block: 'nearest' });       // handsrow.js: the weapon is not ready and no one change fixes it: the Hands row, with the engine's sentence
      case 'spell': return r.via && !r.armed ? castVia(e, r.via, r.spell) : ctx.castSpell(e, r.spell, r.armed);
      case 'meta': return ctx.metamagic?.(e)?.onClick();
      case 'chooser': return ctx.openFeature(e, r.feature, r.leave ? { leave: true } : undefined);       // #1900: the End form chip opens the card with "Leave the form" as its main button
      case 'comp': return ctx.comp?.run(e, r);
      case 'walkuse': return ctx.walkUse?.(e, r.walk);       // #1918
      case 'fly': return ctx.fly(e, r.delta);
      case 'flyOpen': return ctx.flyOpen?.(e, r.armed, !!r.list);
      case 'follow': if (r.armed) { ctx.setMode(ctx.move); return ctx.act(r.send); } return ctx.setMode({ kind: 'follow' });
      case 'ritual': return ctx.castSpell(e, r.spell, r.armed);
      case 'shortRest': return ctx.shortRest();
      case 'check': return ctx.openSheet();
      default: return;
    }
  }
  for (const id of LISTS) {
    panes[id].addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-row]'); if (!b) return;
      const r = (rowsBy[id] ?? []).find((x) => x.id === b.dataset.row); if (r) run(r);
    });
  }
  for (const id of ['features', 'move', 'attacks', 'companions']) ctx.comp?.bindPane(panes[id]);
  // The Inventory's own controls: whom a potion is for, and the equip and attune buttons of a piece of gear (a use row goes through `run`).
  body.addEventListener('click', (ev) => {   // the pickers and the gear buttons can be in the Heal, Use and Inventory sections
    const S = ctx.state(), e = S.entities[ctx.selected()];
    const pick = ev.target.closest('[data-pick], [data-pick-cancel]');          // data-pick-cancel also closes the level chooser
    if (pick && e && !ctx.skipping()) {
      const r = picking && rowOfId(picking.id);
      if (pick.dataset.pickCancel !== undefined || !r) { picking = null; return ctx.render(); }
      const who = pick.dataset.pick; picking = null;
      ctx.act(who === 'self' ? r.send : { ...r.send, target: who });
      return ctx.render();
    }
    const lv = ev.target.closest('[data-lvl]');
    if (lv && e && !ctx.skipping()) {
      const r = picking && rowOfId(picking.id), level = Number(lv.dataset.lvl); picking = null;
      if (!r) return ctx.render();
      if (r.aimed) return ctx.armItem(e, r, level, false);
      return ctx.act(level > r.level ? { ...r.send, level } : r.send);
    }
    const to = ev.target.closest('[data-give-to], [data-give-cancel]');
    if (to) {
      const a = giving && giving.actor === e?.id && (rowsBy.itemsGear ?? []).find((x) => x.id === giving.id);
      if (!e || ctx.skipping()) return;
      if (to.dataset.giveCancel !== undefined || !a) { giving = null; return ctx.render(); }
      const t = (rowsBy.itemsTargets ?? []).find((x) => x.id === to.dataset.giveTo);         // only a creature the engine offered; a greyed one says why
      if (!t) { giving = null; return ctx.render(); }
      if (t.why) return ctx.toast(t.why);
      giving = null; ctx.act({ type: 'pass', actor: e.id, item: a.give.item, to: t.id });
      return ctx.render();
    }
    const g = ev.target.closest('[data-gact]');
    if (g) {
      const a = (rowsBy.itemsGear ?? []).find((x) => x.id === g.dataset.gact);
      if (a && e && !ctx.skipping()) {
        if (a.why) return ctx.toast(a.why);
        if (a.give) { giving = giving?.id === a.id ? null : { id: a.id, actor: e.id }; picking = null; return ctx.render(); }
        giving = null; ctx.act(a.send);
      }
      return;
    }
  });
  // The Spells tab's own controls: the sort, the filters, and Clear. A chip is `data-f="group:value"` (`conc`, `ritual` and `can` have no value).
  const keep = (sel) => { refocus = sel; ctx.render(); const b = refocus && panes.spells.querySelector(refocus); refocus = null; b?.focus({ preventScroll: true }); };
  panes.spells.addEventListener('click', (ev) => {
    const pin = ev.target.closest('[data-pin]');
    if (pin) { const id = ctx.selected(); if (id) setPins(id, togglePin(pinsNow(id), pin.dataset.pin)); return keep(`[data-pin="${CSS.escape(pin.dataset.pin)}"]`); }
    const c = ev.target.closest('[data-f], [data-filters], [data-clear]'); if (!c) return;
    if (c.dataset.filters !== undefined) { filtersOpen = !filtersOpen; return keep('[data-filters]'); }
    if (c.dataset.clear !== undefined) { filters = noFilters(); return keep('[data-filters]'); }
    const [g, v] = c.dataset.f.split(':');
    if (v === undefined) filters[g] = !filters[g];
    else filters[g] = filters[g].includes(v) ? filters[g].filter((x) => x !== v) : [...filters[g], v];
    keep(`[data-f="${CSS.escape(c.dataset.f)}"]`);
  });
  panes.spells.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && filtersOpen && ev.target.closest('.ap-sheet')) { ev.stopPropagation(); filtersOpen = false; keep('#ap-sortfilter'); } });
  findIn.addEventListener('input', () => { findText = findIn.value; ctx.render(); });
  panes.spells.addEventListener('change', (ev) => { if (ev.target.matches('[data-sort]')) { prefs.set('hextable.spellSort', ev.target.value); keep('[data-sort]'); } });
  panes.explore.addEventListener('toggle', (ev) => { if (ev.target.matches('details.ap-more')) moreOpen = ev.target.open; }, true);

  const pipDots = (p) => (p.max <= 8 ? `<span class="pips" aria-hidden="true">${'●'.repeat(Math.max(0, Math.min(p.left, p.max)))}${'○'.repeat(Math.max(0, p.max - p.left))}</span> ` : '');
  const pipsHtml = (p) => (p ? `<small class="ap-pips">${pipDots(p)}<b>${p.left} / ${p.max}${p.unit ? ` ${esc(p.unit)}` : ''}</b>${p.text ? ` · ${esc(p.text)}` : ''}</small>` : '');
  // A spell's roll as a tag the size of its level, in words and in a shape of its own (never colour alone): Attack, DEX save, No roll.
  const rollTagHtml = (roll) => (rollLabel(roll) ? `<span class="ap-roll" data-roll="${roll === 'attack' || roll === 'none' ? roll : 'save'}">${esc(rollLabel(roll))}</span> ` : '');
  const rowHtml = (r) => {
    const wid = `ap-w-${esc(r.id).replace(/[^\w-]/g, '_')}`, tag = r.kind === 'none' && !r.why ? 'div' : 'button';
    return `<${tag}${tag === 'button' ? ' type="button"' : ''} class="ap-row${r.armed ? ' armed' : ''}${r.why ? ' off' : ''}${r.far ? ' far' : ''}${tag === 'div' ? ' info' : ''}${r.bad ? ' bad' : ''}${r.dim ? ' dim' : ''}" data-row="${esc(r.id)}"${r.spell && SPELLS[r.spell] ? spellAttrs(r.spell) : ''}${tag === 'button' ? ` aria-disabled="${r.why ? 'true' : 'false'}"` : ''}${r.why ? ` aria-describedby="${wid}"` : ''}>
    <span class="ap-top"><span class="ap-t">${r.sign ? `<span class="ap-sign" aria-hidden="true">${esc(r.sign)}</span> ` : ''}${esc(r.label)}</span>${r.chip ? `<span class="ap-chip">${esc(r.chip)}</span>` : ''}</span>${r.sub || rollLabel(r.roll) ? `<small class="ap-s">${rollTagHtml(r.roll)}${esc(r.sub ?? '')}</small>` : ''}${pipsHtml(r.pips)}${r.why ? `<small class="ap-why" id="${wid}">${esc(r.why)}</small>` : ''}</${tag}>`;
  };
  const rowsHtml = (list) => list.map((r) => { const on = r.kind === 'item' && picking?.id === r.id; return rowHtml(on ? { ...r, armed: true } : r) + (on ? picker(r, curE) : ''); }).join('');
  const listHtml = (head, list) => `${head}<div class="ap-list">${rowsHtml(list)}</div>`;
  // The Move tab's meter: the Speed left this turn.
  const moveHead = (S, e) => {
    const m = moveBudget(S, e); if (!m) return '';
    return `<div class="ap-speed"><span>Speed left <b>${m.left} ft</b>${m.max > m.left ? ` of ${m.max}` : ''}</span><span class="ap-meter" role="presentation"><i style="width:${m.max ? Math.round((m.left / m.max) * 100) : 0}%"></i></span></div><p class="ap-legend">${REACH_LEGEND}</p>${m.prone ? '<p class="ap-why-line">Prone. You stand at the start of your turn, using half your Speed.</p>' : ''}`;
  };
  const levels = (r) => `<div class="ap-pick" role="group" aria-label="Cast at which level?"><span>Cast at level</span>${Array.from({ length: r.upTo - r.level + 1 }, (_, i) => r.level + i).map((l) =>
      `<button type="button" data-lvl="${l}">${l}${l > r.level ? ` (${r.cost + l - r.level} charges)` : ''}</button>`).join('')}<button type="button" data-pick-cancel>Cancel</button></div>`;
  const picker = (r, e) => r.upTo > r.level && !r.targets.length ? levels(r) : `<div class="ap-pick" role="group" aria-label="Who is it for?"><span>Give it to</span><button type="button" data-pick="self">${esc(e.name)}</button>${
      r.targets.map((t) => `<button type="button" data-pick="${esc(t.id)}">${esc(t.name)}${t.down ? ' (down)' : ''}</button>`).join('')}<button type="button" data-pick-cancel>Cancel</button></div>`;
  // Explore (Decision 6): the four verbs in one row, Lead's second line, a friend who is down, then the tiles and More.
  const verbHtml = (r) => `<button type="button" class="ap-row ap-verb${r.armed ? ' armed' : ''}${r.why ? ' off' : ''}" data-row="${esc(r.id)}" aria-disabled="${r.why ? 'true' : 'false'}"${r.why ? ` aria-describedby="ap-w-${esc(r.id)}"` : ''}><span class="ap-t">${esc(r.label)}</span>${r.why ? `<small class="ap-why" id="ap-w-${esc(r.id)}">${esc(r.why)}</small>` : `<small class="ap-s">${esc(r.sub ?? '')}</small>`}</button>`;
  const lineHtml = (r) => `<div class="ap-lead2"><span>${esc(r.text)}</span> <button type="button" class="ap-row${r.why ? ' off' : ''}" data-row="${esc(r.id)}" aria-disabled="${r.why ? 'true' : 'false'}">${esc(r.label)}</button></div>`;
  const exploreHtml = (list) => `<div class="ap-verbs" role="group" aria-label="Explore">${list.filter((r) => r.verb).map(verbHtml).join('')}</div>${list.filter((r) => r.line).map(lineHtml).join('')}${list.some((r) => r.top) ? `<div class="ap-list ap-friend">${list.filter((r) => r.top).map(rowHtml).join('')}</div>` : ''}<div class="ap-grid">${list.filter((r) => r.grid && !r.verb && !r.line && !r.top).map(rowHtml).join('')}</div>${list.some((r) => !r.grid && !r.verb && !r.line && !r.top) ? `<details class="ap-more"${moreOpen ? ' open' : ''}><summary>More</summary><div class="ap-list">${list.filter((r) => !r.grid && !r.verb && !r.line && !r.top).map(rowHtml).join('')}</div></details>` : ''}`;

  // The Spells tab: the slot strip (always there, whatever the sort), the sort and filters, Metamagic, then the spells in groups.
  const slotsHtml = (e) => {
    const strip = slotStrip(e);
    return strip.length ? `<div class="ap-slots" role="group" aria-label="Spell slots">${strip.map((t) => `<span class="ap-slot${t.left ? '' : ' spent'}"><b>${esc(t.label)}</b> <span class="pips" aria-hidden="true">${'●'.repeat(Math.max(0, Math.min(t.left, t.max)))}${'○'.repeat(Math.max(0, t.max - t.left))}</span><span class="sr-only"> ${t.left} of ${t.max} left</span></span>`).join('')}</div>` : '';
  };
  // The Spells tab's one "Sort and filter" button and the small sheet it opens (docs/specs/player-screen.md, Decision 9): the sort, the filter chips, Clear and Done. The sorting and filtering are unchanged.
  const toolbarHtml = () => {
    const html = sortFilterHtml({ sort: sortNow(), filters, open: filtersOpen });
    return { bar: html.bar, panel: html.sheet };
  };
  function spellsPane(S, e, mode, fight) {
    if (findFor !== e.id) { findFor = e.id; findText = ''; findIn.value = ''; }
    const all = spellRows(S, e, { mode }), canNow = filterSpells(all, filters).filter(fight ? offered : () => true), meta = ctx.metamagic?.(e);
    const finder = findShown(all.filter(fight ? offered : () => true).length, findText);
    const shown = finder ? findSpells(canNow, findText) : canNow;
    const metaRow = meta ? { id: 'metamagic', kind: 'meta', label: meta.label, sub: meta.sub, why: meta.why, armed: /\barmed\b/.test(meta.cls ?? ''), chip: 'Cast with' } : null;
    rowsBy.spells = [...(metaRow ? [metaRow] : []), ...shown];
    const kindOn = filters.kind.length > 0;
    const mark = (r) => (kindOn && !r.kinds.length ? { ...r, sub: `${r.sub} · kind not known` } : r);
    const tb = toolbarHtml(), pins = pinsNow(e.id), { ready, rest } = readyRows(shown, pins, recentCasts.get(e.id) ?? []);
    const groupsRest = sortSpells(rest, sortNow());
    const spellHtml = (r) => `<div class="ap-rw">${rowHtml(mark(r))}${pinHtml(r, pins.includes(r.spell))}</div>`;
    const readyHtml = ready.length ? `<h4 class="ap-head" id="ap-ready-h">Ready</h4><div class="ap-list ap-ready" role="group" aria-labelledby="ap-ready-h">${ready.map(spellHtml).join('')}</div>` : '';
    const unfit = untrainedLine(e), typed = finder && findText.trim();
    setHtml(slotsHost, slotsHtml(e)); setHtml(toolsHost, tb.bar);
    findEl.hidden = !finder; if (findIn.value !== findText) findIn.value = findText;
    setHtml(spellRes, `${tb.panel}${unfit ? `<p class="ap-why-line ap-unfit" role="status">${esc(unfit)}</p>` : ''}${metaRow ? `<div class="ap-list">${rowHtml(metaRow)}</div>` : ''}${readyHtml}${
      groupsRest.map((g) => `${g.head ? `<h4 class="ap-head">${esc(g.head)}</h4>` : ''}<div class="ap-list">${g.rows.map(spellHtml).join('')}</div>`).join('')}${
      all.length && !shown.length && !(unfit && fight) ? `<p class="ap-why-line">${typed ? `No spell is named like \u201c${esc(findText.trim())}\u201d.` : fight ? 'No spell can be cast now.' : 'No spell matches these filters.'}</p>` : ''}`);
  }
  const pinHtml = (r, on) => `<button type="button" class="ap-pin${on ? ' on' : ''}" data-pin="${esc(r.spell)}" aria-pressed="${on}" aria-label="${on ? 'Unpin' : 'Pin'} ${esc(r.label)}" title="${on ? 'Unpin' : 'Pin to Ready'}">${on ? '\u2605' : '\u2606'}</button>`;

  // The Items tab: what can be used (greyed with the engine's reason), what is carried and how, the light.
  function itemsPane(S, e, it, fight) {
    // In a fight only what can be done now is shown: a use that is greyed, a button that is greyed, a thing that is only carried (nothing to do with it now) are left out.
    if (fight) {
      it = { ...it, uses: it.uses.filter(offered), light: it.light && offered(it.light) ? it.light : null,
        gear: it.gear.map((g) => ({ ...g, acts: g.acts.filter((a) => !a.why) })).filter((g) => g.acts.length),
        names: it.names.map((n) => ({ ...n, acts: n.acts.filter((a) => !a.why) })).filter((n) => n.acts.length),
        ground: it.ground.map((p) => ({ ...p, things: p.things.filter((x) => !x.why), all: p.all && !p.all.why ? p.all : null })).filter((p) => p.things.length) };
      it.any = it.gear.length > 0 || it.names.length > 0 || it.ground.length > 0 || !!it.light;
    }
    const lightList = it.light ? [it.light] : [];
    const groundActs = it.ground.flatMap((p) => [...p.things, ...(p.all ? [p.all] : [])]);
    const acts = [...it.gear.flatMap((g) => g.acts), ...it.names.flatMap((n) => n.acts), ...groundActs];
    rowsBy.items = [...lightList, ...it.uses]; rowsBy.itemsGear = acts; rowsBy.itemsTargets = it.targets;
    if (giving && (giving.actor !== e.id || !acts.some((a) => a.id === giving.id && a.give && !a.why))) giving = null;
    const wid = (a) => `ap-w-${esc(a.id).replace(/[^\w-]/g, '_')}`;
    const btn = (a, did = wid(a)) => `<button type="button" data-gact="${esc(a.id)}" aria-disabled="${a.why ? 'true' : 'false'}"${a.why ? ` aria-describedby="${did}" class="off"` : ''}${a.give ? ` aria-expanded="${giving?.id === a.id}"` : ''}>${esc(a.label)}</button>`;
    const why = (list) => list.filter((a) => a.why).map((a) => `<small class="ap-why" id="${wid(a)}">${esc(a.why)}</small>`).join('');
    const timeLine = it.time && TIME_WORDS[it.time] ? `<small class="ap-s">${esc(TIME_WORDS[it.time])}</small>` : '';
    const givePick = (a) => giving?.id === a.id ? `<div class="ap-pick" role="group" aria-label="Who gets it?"><span>Hand it to</span>${it.targets.map((t) =>
      `<button type="button" data-give-to="${esc(t.id)}" aria-disabled="${t.why ? 'true' : 'false'}"${t.why ? ' class="off"' : ''}>${esc(t.name)}${t.why ? `<small class="ap-why"> ${esc(t.why)}</small>` : ''}</button>`).join('')}<button type="button" data-give-cancel>Cancel</button></div>` : '';
    const carriedRow = (key, label, sub, list, note) => `<div class="ap-row ap-gear info" data-gear="${esc(key)}"><span class="ap-top"><span class="ap-t">${esc(label)}</span></span>${sub ? `<small class="ap-s">${esc(sub)}</small>` : ''}${
      list.length ? `<span class="ap-acts">${list.map(btn).join('')}</span>${timeLine}${why(list)}${list.map(givePick).join('')}` : ''}${note ? `<small class="ap-why">${esc(note)}</small>` : ''}</div>`;
    const uses = it.uses.map((r) => { const on = picking?.id === r.id; return rowHtml(on ? { ...r, armed: true } : r) + (on ? picker(r, e) : ''); }).join('');
    const gear = it.gear.map((g) => carriedRow(g.key, g.label, g.sub, g.acts, g.note)).join('');
    const names = it.names.map((n) => carriedRow(n.id, n.label, n.count > 1 ? `x${n.count}` : '', n.acts, '')).join('');
    const ground = it.ground.map((p) => `<div class="ap-row ap-gear info" data-pile="${esc(p.object)}"><span class="ap-top"><span class="ap-t">${esc(p.label)}</span>${p.unseen ? '<span class="ap-chip">Not seen by the players</span>' : ''}</span>${
      p.things.map((x) => `<span class="ap-line"><span>${esc(x.label)}</span>${btn({ ...x, label: 'Pick up' }, wid(p.things[0]))}</span>`).join('')}${p.all ? `<span class="ap-acts">${btn(p.all, wid(p.things[0]))}</span>` : ''}${timeLine}${why(p.things.slice(0, 1))}</div>`).join('');
    setHtml(panes.items, `${lightList.length ? `<h4 class="ap-head">Light</h4><div class="ap-list">${lightList.map(rowHtml).join('')}</div>` : ''}${handsHead(S, e)}${it.uses.length ? `<h4 class="ap-head">Use</h4><div class="ap-list">${uses}</div>` : ''}${gear || names ? `<h4 class="ap-head">Carried</h4><div class="ap-list">${gear}${names}</div>` : ''}${
      ground ? `<h4 class="ap-head">On the ground here</h4><div class="ap-list">${ground}</div>` : ''}${!it.any ? `<p class="ap-why-line">${fight ? 'Nothing to do with what you carry now.' : 'Nothing carried.'}</p>` : ''}`);
  }

  let rxEdit = null;       // #1954: the creature whose Reactions summary is open as selects (the Change button)
  function reactionsPane(S, e, r) {
    const el = panes.reactions;
    el.classList.toggle('ap-free', !(S.encounter && inFight(S, e.id)));      // #1893: out of a fight the pane is short at Large text (actionpanel.css)
    const html = `${r.pending ? '<p class="ap-q" role="status">A question is waiting.</p>' : ''}${!r.ok && S.encounter && inFight(S, e.id) ? `<p class="ap-why-line">${esc(r.why)}</p>` : ''}${reactionsHtml(S, e, { panel: true, dm: ctx.isDM(), edit: rxEdit === e.id })}`;
    if (el.dataset.sig !== html) {
      el.dataset.sig = html; el.innerHTML = html; bindReactions(el, e, ctx.act);
      for (const b of el.querySelectorAll('[data-rx-change]')) b.onclick = () => { rxEdit = b.dataset.rxChange === 'open' ? e.id : null; reactionsPane(S, e, r); (el.querySelector('[data-rx-change]') ?? el).focus?.(); };      // #1954: Change opens the selects in place; Done folds them back to the summary
    }
  }
  function downPane(S, e) {
    const k = e.dead ? null : howItEnds(S, e, 'dying');
    setHtml(panes.down, e.dead ? `<p class="ap-why-line">${esc(e.name)} is dead.</p>` : k ? `<p class="ap-why-line"><b>${esc(k.title)}.</b> ${k.lines.map(esc).join(' ')}</p>` : '');
  }

  function renderHow(S, e) {
    const k = howKey && howItEnds(S, e, howKey, { mine: ctx.mine(e), dm: ctx.isDM() });
    if (!k) { howKey = null; how.hidden = true; how.textContent = ''; for (const b of $('c-res').querySelectorAll('[aria-expanded="true"]')) b.setAttribute('aria-expanded', 'false'); return; }
    how.hidden = false;
    const html = `<b>${esc(k.title)}</b>${k.lines.map((l) => `<p>${esc(l)}</p>`).join('')}<span class="row">${k.end ? `<button type="button" data-end="${esc(k.end)}">End it</button>` : ''}${k.endOn ? `<button type="button" data-end-on="${esc(k.endOn.target)}" data-effect="${esc(k.endOn.effect)}">End on ${esc(k.endOn.name)}</button>` : ''}<button type="button" data-close="1">Close</button></span>`;
    setHtml(how, html);
    for (const b of $('c-res').querySelectorAll('[data-how]')) b.setAttribute('aria-expanded', String(b.dataset.how === howKey));
  }
  $('c-res').addEventListener('click', (ev) => { const b = ev.target.closest('[data-how]'); if (b) { howKey = howKey === b.dataset.how ? null : b.dataset.how; ctx.render(); } });
  how.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.end) { ctx.act({ type: 'endEffect', effect: b.dataset.end }); howKey = null; }
    else if (b.dataset.endOn) { ctx.act({ type: 'endEffect', effect: b.dataset.effect, target: b.dataset.endOn }); howKey = null; }
    else howKey = null;
    ctx.render();
  });


  // The Settings tab's choice of how the panel picks its section.
  const pick = $('set-paneltab');
  if (pick) { pick.value = pref(); pick.onchange = () => { prefs.set('hextable.panelTab', pick.value); sel = { key: '', tab: null }; ctx.render(); }; }

  // The Hands row (handsrow.js): what is in each hand and what a tap on a chip offers. `handsOpen`: 'stow:<key>', 'empty' or 'shield', for the creature `handsFor`.
  let handsOpen = '', handsFor = null, handsUnfold = false;      // #2017: `handsUnfold`: the folded line of a table whose rule is off, opened
  // `where`: 'top' (above the attacks: the rule is on), 'under' (one line under them: the rule is off, handsrow.js `handsPlace`) or null (the Items tab: the whole row, whatever the rule).
  const handsHead = (S, e, where = null) => {
    if (handsFor !== e.id) { handsFor = e.id; handsOpen = ''; }
    const h = ctx.mine(e) ? handsRow(S, e, { dry: ctx.canDry?.() ? ctx.dry : null }) : null;
    if (!h || (where && handsPlace(h) !== where)) return '';
    const sh = shieldRow(S, e);
    return handsHtml(h, { open: handsOpen, shield: sh && e.shield ? { ...sh, why: sh.why || '' } : null, ...(where === 'under' ? { fold: { unfold: handsUnfold } } : {}) });
  };
  const handsClick = (ev) => {
    const S = ctx.state(), e = S.entities[ctx.selected()];
    const chip = ev.target.closest('[data-hand]'), go = ev.target.closest('[data-wield]'), fold = ev.target.closest('[data-hands-fold]');
    if (fold) { handsUnfold = !handsUnfold; handsOpen = ''; return ctx.render(); }
    if (!e || (!chip && !go)) return;
    if (chip) { handsOpen = handsOpen === chip.dataset.hand ? '' : chip.dataset.hand; return ctx.render(); }
    if (ctx.skipping()) return;
    const h = handsRow(S, e, { dry: ctx.canDry?.() ? ctx.dry : null }), k = go.dataset.wield;
    const c = k === 'shield' ? shieldRow(S, e) : k.startsWith('stow:') ? h?.stows[k.slice(5)] : h?.draws.find((d) => `draw:${d.key}` === k);
    if (!c) { handsOpen = ''; return ctx.render(); }
    if (c.why) return ctx.toast(c.why);
    handsOpen = ''; ctx.act(c.send);
  };
  body.addEventListener('click', handsClick);

  // The list of one group, as HTML: the move meter and the companions' picker above it where they belong.
  function groupPane(S, e, id, list, mode) {
    let head = '';
    if (id === 'move') head = moveHead(S, e);
    if (id === 'move' || id === 'attacks' || id === 'companions') head += ctx.comp?.picker(e) ?? '';
    if (id === 'attacks') head = handsHead(S, e, 'top') + head;
    if (id === 'heal' && !list.length) head += `<p class="ap-why-line">${esc(`${e.name} has no healing spell or item.`)}</p>`;
    rowsBy[id] = list;
    setHtml(panes[id], listHtml(head, list) + (id === 'attacks' ? handsHead(S, e, 'under') : ''));       // #2017: with the table's rule off the Hands row is one line under the attacks
    ctx.comp?.after(panes[id]);
  }

  // #1840: the tabs drawn now, in drawn order (the cost bar of a turn-bar segment is no tab; the Sheet bar is the last), and the digit keys that choose them.
  const drawn = () => Object.keys(secs).filter((id) => id !== 'cost' && !secs[id].hidden).sort((a, b) => (+secs[a].style.order || 0) - (+secs[b].style.order || 0));
  addEventListener('keydown', (ev) => {
    const i = digitIndex(ev.code);
    // keys.js `leaveAlone` would refuse every key in the menu (the drawer is a dialog), and the panel lives there: so the same rules without the dialog ones.
    const t = ev.target?.closest ? ev.target : null, shown = (el) => !el.hidden && el.getClientRects().length > 0;
    if (i < 0 || ev.shiftKey || ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey || body.hidden || !body.getClientRects().length) return;
    if (t && (t.isContentEditable || t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) return;
    if (document.body.classList.contains('rp-open') || [...document.querySelectorAll('[aria-modal="true"]')].some((m) => m.id !== 'drawer' && shown(m))) return;
    const id = tabAt(drawn(), i);
    if (!id) return;       // a digit past the last tab does nothing, and the browser keeps the key
    ev.preventDefault();
    choose(id);
    bars[id].focus({ preventScroll: true });       // focus goes into the tab: the arrows and Tab go on from there
  });
  return {
    // Events of an update: a `noticed` or `triggered` one moves Search up for the next two updates.
    updated(events) {
      for (const ev of events) if (ev.type === 'cast' && ev.actor && ev.actor === findFor && findText) { findText = ''; findIn.value = ''; }      // #1751: the name typed to find the spell was for that cast; the next list opens whole
      for (const ev of events) if (ev.type === 'cast' && ev.actor && ev.spell && !ev.via && !ev.item) recentCasts.set(ev.actor, noteCast(recentCasts.get(ev.actor) ?? [], ev.spell));      // #1223: a spell from an item or a feature is not one the creature has to find again
      found = [events.some((ev) => ev.type === 'noticed' || ev.type === 'triggered'), found[0]]; },
    // Opens a group of the Character screen (the Rest chip's tap, #1255).
    openGroup(id) { choose(id); },
    fresh() { featNow = []; featMore = null; found = [false, false]; sel = { key: '', tab: null }; howKey = null; picking = null; giving = null; },
    // Draws the status block and the groups for `e` (or hides them). `mode` is app.js's current mode. Returns the open group.
    render(e, mode, { my, full }) {
      const S = ctx.state(), enc = S.encounter, cur = current(S);
      card.hidden = !e; $('status-block').hidden = !e; featNow = []; featMore = null;
      // The sheet is the page's last section while a creature is selected; with none, its words ("Select one of the characters") stand alone on the page.
      const page = $('sheet'), sheetBody = $('sheet-body');
      if (!e) { if (sheetBody.parentElement !== page) page.append(sheetBody); page.classList.remove('pin'); return null; }
      if (sheetBody.parentElement !== panes.sheet) panes.sheet.append(sheetBody);
      curE = e;
      $('c-name').textContent = shownName(S, e);
      $('c-sub').textContent = e.bond && ctx.comp?.subLine(e) ? `${e.bond.kind[0].toUpperCase()}${e.bond.kind.slice(1)} · ${ctx.comp.subLine(e)}` : e.bond ? `${e.bond.kind[0].toUpperCase()}${e.bond.kind.slice(1)}${MONSTERS[e.tpl] ? ` · ${MONSTERS[e.tpl].name}` : ''}` : e.kind === 'pc' ? `Level ${e.level} ${classTitle(e)}${e.ownerName ? ` · ${e.ownerName}` : ''}` : MONSTERS[e.tpl]?.name ?? 'Creature';
      $('c-hp').querySelector('i').style.width = `${ctx.hpFraction(e) * 100}%`;
      const showNumbers = full && (my || e.side === 'party');
      const noHealth = !showNumbers && !ctx.isDM() && S.settings?.foeHealth === 'hidden';      // Decision 7a: under Hidden a player's card for a foe says nothing of its health
      $('c-hp').hidden = noHealth;
      const looks = e.health ?? (e.dead ? 'dead' : e.hp <= 0 ? 'down' : e.hp <= e.maxHp / 2 ? 'bloodied' : 'healthy');
      $('c-hp-text').textContent = showNumbers ? `${e.hp} / ${e.maxHp} HP${e.tempHp > 0 ? ` +${e.tempHp} temp` : ''}` : { dead: 'Dead', down: 'Down', bloodied: 'Bloodied', healthy: 'Healthy' }[looks];
      if (noHealth) $('c-hp-text').textContent = '';
      $('c-ac').textContent = showNumbers ? `AC ${acShown(S, e, ctx.isDM()).ac}` : '';
      setHtml($('c-level'), showNumbers && e.kind === 'pc' ? levelUpChip(S, e, { dm: ctx.isDM(), me: ctx.userId?.() ?? null }) : '');      // XP reached the next level: Level up (the DM), or why not (#672)
      $('c-end').hidden = !(my && enc && cur === e.id);      // the same rule as key N and the engine's `endTurn` (app.js `endNow`)
      { const w = ctx.endWords?.(e) ?? { text: 'End turn', skip: false }; if ($('c-end').textContent !== w.text) $('c-end').textContent = w.text; $('c-end').classList.toggle('skip', w.skip); }       // #2020: the DM on another player's turn sees Skip, which asks once more
      // A companion's player may hand its turns to the engine's companion brain (companions.md, Decision 9): { type: 'companion', actor, auto }.
      let letIt = $('btn-let');
      if (!letIt) {
        letIt = document.createElement('label'); letIt.id = 'btn-let'; letIt.className = 'check'; letIt.style.cssText = 'margin:0;white-space:nowrap;font-size:.85em'; letIt.innerHTML = '<input type="checkbox"> Let it act';
        letIt.querySelector('input').onchange = (ev) => { const id = letIt.dataset.id; if (id) ctx.act({ type: 'companion', actor: id, auto: ev.target.checked }); };
        $('c-row').prepend(letIt);
      }
      letIt.hidden = !(my && e.bond); letIt.dataset.id = e.id; letIt.querySelector('input').checked = !!e.bond?.auto;
      { const why = my && e.bond ? ctx.dry?.({ type: 'companion', actor: e.id, auto: !e.bond.auto }) ?? '' : ''; letIt.querySelector('input').disabled = !!why; letIt.title = why; letIt.classList.toggle('off', !!why); }
      const myTurn = !!enc && cur === e.id && up(e);


      const dm = ctx.isDM(), fight = !!enc && inFight(S, e.id);
      ctxNow = panelContext(S, e, { mine: my, dm });
      const fly = ctx.flyInfo(e), comp = my ? ctx.comp?.rows(e) ?? null : null, meta = my ? ctx.metamagic?.(e) ?? null : null;
      const inv = itemRows(S, e, { dm, mode });
      if (picking && (picking.actor !== e.id || !inv.uses.some((r) => r.id === picking.id && !r.why && (r.targets.length || r.upTo > r.level)))) picking = null;
      const react = reactionState(S, e, { dm });
      const G = groupsFor(S, e, ctxNow, { mode, fly, dm, found: found[0] || found[1], comp, inv, meta, react, dry: ctx.dry, wallDry: ctx.canDry?.() ? ctx.dry : null });
      groupsNow = G.shown;
      const key = `${e.id}|${ctxNow.situation}|${enc ? `${enc.round}:${enc.turn}` : ''}|${react.pending ? 'q' : ''}`;
      { const fp = my && ctxNow.situation !== 'wait' ? featurePlan(e, G, { S, dry: ctx.canDry?.() ? ctx.dry : null }) : null; featNow = fp ? fp.rows : []; featMore = fp?.more ? fp : null; }
      { const html = featNow.map((r) => `<button type="button" class="ap-fc${r.armed ? ' armed' : ''}" data-fc="${esc(r.id)}" aria-pressed="${!!r.armed}" aria-label="${esc(r.label)}${usesChip(r) ? `, ${esc(usesChip(r))} left` : ''}"><span class="ap-fc-n">${esc(r.label)}</span>${usesChip(r) ? `<small>${esc(usesChip(r))}</small>` : ''}</button>`).join('') + (featMore ? `<button type="button" class="ap-fc ap-fc-more" data-fc="${FEAT_MORE}"><span class="ap-fc-n">+${featMore.more} more</span></button>` : '');
        featEl.hidden = !html; setHtml(featEl, html); }
      if (sel.key !== key) sel = { key, tab: null };
      // #750 part 2: the choices an armed action waits for. When they first appear the section that holds the armed row opens (the one already open if it holds it); they are drawn at its top.
      const ch = my ? ctx.choices?.() ?? null : null;
      const armedIn = G.shown.filter((g) => g.rows.some((r) => r.armed)).map((g) => g.id), armedId = armedIn.includes(openNow) ? openNow : armedIn[0] ?? null;
      if (!ch) choiceSeen = ''; else if (ch.key !== choiceSeen) { choiceSeen = ch.key; if (armedId) sel.tab = armedId; }
      const kinds = G.shown;
      const costOk = (id) => /^cost:(action|bonus)$/.test(id) && G.fight && ctxNow.situation === 'turn';
      const wanted = sel.tab !== null && (sel.tab === '' || sel.tab === 'sheet' || costOk(sel.tab) || kinds.some((g) => g.id === sel.tab)) ? sel.tab : null;
      // A creature with nothing to do here (someone else's, a foe looked at) opens on its sheet: it is the only section it has.
      let tab = wanted ?? (!kinds.length && !G.empty && ctxNow.situation !== 'down' ? 'sheet' : ctxNow.situation === 'wait' && kinds.some((g) => g.id === 'reactions') ? 'reactions' : defaultTab(ctxNow, kinds, { pref: pref(), last: last() })) ?? '';
      if (ch && !tab) tab = armedId ?? kinds[0]?.id ?? 'sheet';      // the choices need a section to sit in: closing every section does not hide them
      openNow = tab;
      { const k = `${e.id}|${mode ? `${mode.kind}:${mode.id ?? ''}` : ''}|${tab}`; if (k !== sfSeen) { sfSeen = k; filtersOpen = false; } }
      if (ctxNow.situation === 'turn' && tab && sel.tab === null) sel.tab = tab;       // the group a turn opens on stays for the turn: spending the last slot does not move it (opensOnSpells, from main)
      // the status block's turn bar says which segment is open
      setHtml($('c-res'), statusHtml(S, e, { mine: my, full, formLabel: ctx.formLabel(e), budget: !!enc && cur === e.id && up(e) && turnBarShown(e, full) ? ctx.budget(e) : null, open: openNow }));
      edges($('c-res'));
      renderHow(S, e);

      // the bars: each group that is shown, in the state's order, with its tip; the open one shows its rows under it
      let order = 0;
      const sorted = [...kinds];
      const cost = /^cost:/.test(tab) ? tab.slice(5) : '';
      secs.cost.hidden = !cost; secs.cost.style.order = -1;
      if (cost) {
        bars.cost.querySelector('.ap-bt').textContent = `Costs your ${COSTS[cost]}`; bars.cost.querySelector('.ap-tip').textContent = '';
        bars.cost.setAttribute('aria-expanded', 'true'); panes.cost.hidden = false;
        let list = costRows(S, e, cost, G, { mode, fly });
        list = list.filter(offered);
        const b = bonusRows(S, e, { mode, fly });
        rowsBy.cost = list;
        setHtml(panes.cost, listHtml(list.length ? '' : `<p class="ap-why-line">${esc(cost === 'bonus' && !b.available ? `No Bonus Action: ${b.why}` : `Nothing you can do now costs your ${COSTS[cost]}.`)}</p>`, list));
      } else { panes.cost.hidden = true; bars.cost.setAttribute('aria-expanded', 'false'); }
      const first = ctxNow.situation === 'turn' ? sorted[0] : null;
      for (const id of Object.keys(secs)) {
        if (id === 'cost') continue;
        if (id === 'sheet') {
          secs.sheet.hidden = false; secs.sheet.style.order = 99;
          const bt = bars.sheet.querySelector('.ap-bt'), tp = bars.sheet.querySelector('.ap-tip');
          if (bt.textContent !== 'Sheet') { bt.textContent = 'Sheet'; tp.textContent = 'Abilities, features, spells, story'; }
          bars.sheet.setAttribute('aria-expanded', String(tab === 'sheet')); panes.sheet.hidden = tab !== 'sheet';
          continue;
        }
        const g = G.groups.find((x) => x.id === id), on = !!g?.shown;
        secs[id].hidden = !on;
        if (!on) { bars[id].setAttribute('aria-expanded', 'false'); panes[id].hidden = true; if (panes[id].dataset.sig) setHtml(panes[id], ''); continue; }      // a group that is gone leaves nothing behind
        secs[id].style.order = sorted.indexOf(g);
        const bt = bars[id].querySelector('.ap-bt'), tp = bars[id].querySelector('.ap-tip');
        if (bt.textContent !== g.label) bt.textContent = g.label;
        const tip = g.tip ?? '';
        if (tp.textContent !== tip) tp.textContent = tip;
        const isOpen = id === tab;
        bars[id].setAttribute('aria-expanded', String(isOpen)); bars[id].classList.toggle('off', !G.fight && (g.rows.length ? g.rows.every((r) => r.why) : !!g.why));
        panes[id].hidden = !isOpen;
        rowsBy[id] = g.offered;
        // The likeliest row, inline, on my turn: the first group's first usable row (it replaces the old choice of a tab)
        const lk = secs[id].querySelector('.ap-likely'), top = g === first && !isOpen ? g.offered.find((r) => !r.why && r.kind !== 'none' && r.kind !== 'hands') : null;
        lk.hidden = !top;
        if (top) { lk.dataset.rid = top.id; const t = `${top.label}${top.sub ? ` · ${top.sub}` : ''}`; if (lk.textContent !== t) lk.textContent = t; lk.setAttribute('aria-label', `${g.label}: ${top.label}`); }
        order++;
        if (!isOpen) { if (panes[id].dataset.sig) setHtml(panes[id], ''); continue; }
        if (id === 'explore') { rowsBy.explore = g.rows; setHtml(panes.explore, exploreHtml(g.rows)); }
        else if (id === 'spells') spellsPane(S, e, mode, G.fight);
        else if (id === 'items') { rowsBy.items = [...(inv.light && (!G.fight || offered(inv.light)) ? [inv.light] : []), ...inv.uses.filter((r) => !G.fight || offered(r))]; itemsPane(S, e, inv, G.fight); }
        else if (id === 'reactions') reactionsPane(S, e, react);
        else groupPane(S, e, id, g.offered, mode);
      }
      // a creature that is down: the words, and no groups (R29, Decision 7)
      panes.down.hidden = ctxNow.situation !== 'down';
      if (ctxNow.situation === 'down') downPane(S, e);
      // a fight with nothing to do: one line, the engine's reason
      const empty = G.empty && ctxNow.situation !== 'down';
      noteEl.hidden = !empty; if (empty && noteEl.textContent !== G.empty) noteEl.textContent = G.empty;
      { const host = ch && tab ? panes[cost ? 'cost' : tab] : null;
        choicesEl.hidden = !host;
        if (host) { setHtml(choicesEl, choicesHtml(ch)); if (host.firstChild !== choicesEl) host.prepend(choicesEl); }
        else if (choicesEl.isConnected) choicesEl.remove(); }
      body.hidden = false;
      // Where each bar goes (accordion.js): with a section open, the bars before it fill the rows above it and those after it the rows below, side by side.
      const openId = cost ? 'cost' : tab, ids = [...(cost ? ['cost'] : []), ...sorted.map((g) => g.id), 'sheet'];
      const { plan, cols, fold } = foldPlan(ids, openId, typeof matchMedia === 'function' && matchMedia(NARROW).matches);
      for (const id of Object.keys(secs)) { const sp = `span ${plan.span[id] ?? cols}`; if (secs[id].style.gridColumn !== sp) secs[id].style.gridColumn = sp; secs[id].classList.toggle('open', plan.pinned && id === openId); }
      { const tc = fold ? `repeat(${cols}, minmax(0, 1fr))` : ''; if (body.style.gridTemplateColumns !== tc) body.style.gridTemplateColumns = tc; body.toggleAttribute('data-fold', fold); }
      const lead = (noteEl.hidden ? 0 : 1) + (panes.down.hidden ? 0 : 1);
      const rowsCss = plan.pinned ? [...Array(lead).fill('auto'), ...plan.rows.map((r) => (r === 'open' ? 'minmax(164px, 1fr)' : 'auto'))].join(' ') : '';
      if (body.style.gridTemplateRows !== rowsCss) body.style.gridTemplateRows = rowsCss;
      page.classList.toggle('pin', plan.pinned);
      body.dataset.open = tab && !cost ? tab : cost ? 'cost' : '';
      body.toggleAttribute('data-open-any', !!tab);
      card.dataset.tab = tab ?? '';
      card.dataset.situation = ctxNow.situation;
      if (tab && !cost && picking) { const pk = panes[tab]?.querySelector('.ap-pick'); pk?.focus?.({ preventScroll: true }); pk?.scrollIntoView?.({ block: 'nearest' }); }      // a short pane on a phone: the "Give it to" pick comes into view
      return tab;
    },
    get tab() { return openNow || card.dataset.tab; },
    choose,
  };
}
