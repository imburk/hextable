// Attacks a feature grants (Flurry of Blows) and what a tap on a foe does with them (issue #614). Pure: the engine decides what
// is allowed (`budget.bonusAttacks = { with, left }`, `budget.attacks`); this file only chooses what the client sends and says.
import { fromPool, blocked, spellStats, targetsFor, attacksLeft, current } from './shared/engine.js';
import { SPELLS } from './shared/content/index.js';
import { scaleSteps } from './shared/effects.js';
import { spellWhy, imbuedAttack } from './actionpanel.js';
import { armed } from './shared/imbue.js';
import { attackRefusal, heavyWeak, spareStrike } from './shared/weapons.js';
import { drawFirst } from './handsrow.js';

// The feature that grants attacks, by its name in a `std` event.
const grantOf = (e, name) => (e?.feats ?? []).find((f) => f.name === name && f.action?.gain?.attacks);
// What the engine granted this creature this turn: { with, left } or null.
export const granted = (S, e) => {
  const g = S.encounter?.budget?.bonusAttacks;
  return g && g.left > 0 && e?.attacks?.some((a) => a.id === g.with) ? g : null;
};
const reaches = (x, d) => (x.type === 'melee' ? d <= (x.reach ?? 5) : !!x.range && d <= x.range[1] && d > 5);
const reachesLoose = (x, d) => x.type === 'ranged' && !!x.range && d <= x.range[1];

// The attack a tap on a foe `d` feet away makes: the armed one; the granted one while some are left; one the Attack action's pool still
// allows; then the best that reaches (a melee attack in reach, a ranged one beyond 5 ft, a ranged one at all). null: nothing reaches.
// "Best" (issue #1224): a weapon in hand before a thrown one beside the foe, before the spare Unarmed Strike (the one every built
// character has, and a Bonus Action attack, which is not this action's); then the higher expected damage, weighed by the chance to hit
// `foe` (its AC when it is known). The rules' own helpers say what the attack is now (`armed`: a Shillelagh staff) and whether it may
// be made (`attackRefusal`: hands, Loading; `heavyWeak`: Disadvantage); nothing is worked out twice. The list order breaks a tie.
const avg = (d) => { const m = /^(?:(\d+)d(\d+))?([+-]\d+)?$/.exec(String(d ?? '').replace(/\s/g, '')); return m ? (m[1] ? +m[1] * (+m[2] + 1) / 2 : 0) + (m[3] ? +m[3] : 0) : 0; };
export function attackScore(S, e, a, d, foe = null) {
  const now = armed(S, e, a), ac = Number.isFinite(foe?.ac) ? foe.ac : 13;
  const hit = Math.min(0.95, Math.max(0.05, (21 + (now.bonus ?? 0) - ac) / 20)) * (heavyWeak(e, a) ? 0.75 : 1);
  const rank = spareStrike(e, a) ? 2 : a.time === 'bonus' ? 3 : a.type === 'ranged' && d <= 5 ? 1 : 0;
  return { rank, value: avg(now.damage) * hit };
}
const bestOf = (S, e, list, d, foe) => {
  let best = null, top = null;
  for (const a of list) {
    if (attackRefusal(S, e, a, true)) continue;
    const k = attackScore(S, e, a, d, foe);
    if (!top || k.rank < top.rank || (k.rank === top.rank && k.value > top.value + 1e-9)) { best = a; top = k; }
  }
  return best ?? list[0];
};
export function tapAttack(S, e, d, armedId = null, foe = null) {
  const list = e.attacks ?? [], b = S.encounter?.budget, g = granted(S, e);
  if (armedId && list.some((a) => a.id === armedId)) return armedId;
  const tiers = [
    list.filter((a) => g && a.id === g.with),
    list.filter((a) => b?.attacks && !(g && a.id === g.with) && a.time !== 'bonus' && fromPool(b, a.id)),
    list,
  ];
  for (const ok of [reaches, reachesLoose]) for (const t of tiers) { const c = t.filter((x) => ok(x, d)); if (c.length) return bestOf(S, e, c, d, foe).id; }
  return null;
}

// #1244: what a tap on `foe` (`d` feet away) will do, said before the tap. Pure; the rules still decide what is legal, this only reads the numbers the attack rows show
// (`armed`: the attack as it is now; `spellStats`: the spell attack bonus; `scaleSteps`: a cantrip's dice at this level).
// #2202: what does the most is offered first. Beside the foe (within 5 ft) a ranged attack, a spell's as a weapon's, rolls with Disadvantage and is counted so; a weapon is counted for every attack
// the Attack action still gives (Extra Attack), and with Sneak Attack's dice where it could carry them.
// { weapon, cantrip }: `weapon` is what `tapAttack` would send ({ id, name, bonus, damage }) or null (nothing reaches, or the action is spent); `cantrip` is the best attack
// cantrip the engine lists the foe as a target of ({ id, name, bonus, damage }) when it does more than that weapon, or when there is no weapon: it is then the one offered first. null when none.
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
const strikeBlocked = (S, e, a) => {
  const b = S.encounter?.budget, g = granted(S, e), flurry = g?.with === a.id, bonus = !flurry && a.time === 'bonus', pooled = !flurry && !bonus && !!b?.attacks && fromPool(b, a.id);
  return blocked(S, e, flurry || pooled ? null : bonus ? 'bonus' : 'action', 'attack');
};
const firstDamage = (x) => {
  if (!x || typeof x !== 'object') return null;
  if (typeof x.damage === 'string') return x.damage;
  for (const v of Array.isArray(x) ? x : Object.values(x)) { const r = firstDamage(v); if (r) return r; }
  return null;
};
const hitChance = (bonus, foe) => Math.min(0.95, Math.max(0.05, (21 + bonus - (Number.isFinite(foe?.ac) ? foe.ac : 13)) / 20));
export function attackCantrips(S, e, foe, d = Infinity) {
  if (!foe || !e.castAbil || e.actions) return [];
  const out = [];
  for (const id of e.spells ?? []) {
    const sp = SPELLS[id];
    if (!sp || sp.level !== 0 || sp.roll !== 'attack' || sp.aim !== 'creature' || sp.time !== 'action') continue;
    try {
      if (spellWhy(S, e, sp) || !targetsFor(S, e, { spell: id }).includes(foe.id)) continue;
      const bonus = spellStats(e, S, id).attack, damage = firstDamage(scaleSteps(sp.def, e.level).steps);
      const p = hitChance(bonus, foe), close = d <= 5 && typeof sp.range === 'number' && sp.range > 5;
      if (damage) out.push({ id, name: sp.name, bonus, damage, value: avg(damage) * (close ? p * p : p) });
    } catch { /* the engine will say why when it is cast */ }
  }
  return out.sort((x, y) => y.value - x.value);
}
export function tapPlan(S, e, d, foe) {
  const id = tapAttack(S, e, d, null, foe), a = id && (e.attacks ?? []).find((x) => x.id === id);
  let weapon = null, value = 0;
  if (a && !strikeBlocked(S, e, a)) {
    const w = imbuedAttack(S, e, a), p = hitChance(w.bonus ?? 0, foe), b = S.encounter?.budget;
    weapon = { id, name: a.name, bonus: w.bonus ?? 0, damage: w.damage };
    const swings = a.time === 'bonus' ? 1 : b?.attacks && current(S) === e.id && fromPool(b, id) ? attacksLeft(b) : 1 + (e.features?.extraAttack ?? 0);
    const sneak = a.finesse || a.type === 'ranged' ? avg(e.features?.sneak) * p : 0;
    value = attackScore(S, e, a, d, foe).value * (a.type === 'ranged' && d <= 5 ? p : 1) * swings + sneak;
  }
  const best = granted(S, e)?.with === id ? null : attackCantrips(S, e, foe, d)[0];
  const cantrip = best && (!weapon || best.value > value + 1e-9) ? { id: best.id, name: best.name, bonus: best.bonus, damage: best.damage } : null;
  return { weapon, cantrip };
}
// "Tap Goblin: Longsword, +7, 1d8+4" (the tap sends it); where a cantrip does more, or no weapon reaches, "Tap Goblin: Fire Bolt, +5, 1d10, then the die" (the tap chooses the target, the die casts).
export function tapWords(plan, foeName) {
  if (plan.cantrip) return `Tap ${foeName}: ${plan.cantrip.name}, ${signed(plan.cantrip.bonus)}, ${plan.cantrip.damage}, then the die`;
  if (plan.weapon) return `Tap ${foeName}: ${plan.weapon.name}, ${signed(plan.weapon.bonus)}, ${plan.weapon.damage}`;
  return '';
}
export const cantripWords = (c) => `${c.name} ${signed(c.bonus)}, ${c.damage}`;

// After an update, should the granted attack be armed? Yes when the feature was just used, or one of its strikes was just made.
export function rearm(S, e, events) {
  const g = e && granted(S, e);
  if (!g || S.encounter?.order?.[S.encounter.turn]?.id !== e.id) return null;
  const used = events.some((ev) => (ev.type === 'std' && ev.id === e.id && grantOf(e, ev.action)) || (ev.type === 'attack' && ev.actor === e.id && !ev.opportunity && ev.name === e.attacks.find((a) => a.id === g.with)?.name));
  if (!used) return null;
  const f = (e.feats ?? []).find((x) => x.action?.gain?.attacks?.with === g.with);
  return { kind: 'attack', id: g.with, flurry: true, name: f?.name ?? 'Bonus attacks' };
}

// #2161: Extra Attack. Every table update puts an armed aim down; a weapon armed by hand is taken up again while the Attack action, once begun, has an attack it allows.
// "1 attack left": '' before the first attack, off the creature's turn, or for a weapon the action has none left for.
export function leftWords(S, e, id) {
  const b = S.encounter?.budget, a = e?.attacks?.find((x) => x.id === id);
  if (!a || a.time === 'bonus' || !b?.attacks || current(S) !== e.id || !fromPool(b, id)) return '';
  const n = attacksLeft(b);
  return `${n} attack${n === 1 ? '' : 's'} left`;
}
// The mode to arm again, or null. A Grapple or Shove stays what it was; a choice made for one strike (Brutal, Cunning, a second target) is not carried to the next, which is the plain weapon.
// The change of weapon that readies it (`first`: a thrown javelin's successor has to be drawn) is read afresh.
export function stillArmed(S, e, mode) {
  if (mode?.kind !== 'attack' || mode.flurry || !leftWords(S, e, mode.id)) return null;
  const a = e.attacks.find((x) => x.id === mode.id), hf = drawFirst(S, e, a);
  if (attackRefusal(S, e, a, true) || (hf && !hf.first)) return null;
  const grip = mode.extra?.option !== undefined, { first, ...rest } = grip ? mode.extra : {};
  const extra = { ...rest, ...(hf ? { first: hf.first } : {}) };
  return { kind: 'attack', id: a.id, ...(grip && mode.label ? { label: mode.label } : {}), ...(Object.keys(extra).length ? { extra } : {}) };
}

// "Flurry of Blows: 2 Unarmed Strikes. Tap a foe."
export function hintOf(S, e, mode) {
  const g = granted(S, e), a = e.attacks.find((x) => x.id === mode.id);
  return g ? `${mode.name}: ${g.left} ${a.name}${g.left === 1 ? '' : 's'}. Tap a foe.` : '';
}

// The log line and toast for the use of such a feature: "Flurry of Blows: 1 Focus Point spent (3 left)". '' for any other event.
export function spentWords(e, ev) {
  const f = ev.type === 'std' && e && grantOf(e, ev.action);
  if (!f) return '';
  const c = f.action.cost;
  if (!c?.resource) return `${f.name}.`;
  const pool = (e.feats ?? []).find((x) => x.id === c.resource), n = c.n ?? 1, name = /focus/i.test(pool?.name ?? '') ? 'Focus Point' : pool?.name ?? 'use';
  return `${f.name}: ${n} ${name}${n === 1 ? '' : 's'} spent (${e.uses?.[c.resource] ?? 0} left).`;
}
