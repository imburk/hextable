// A companion leaving the map, the summon step's parts, one familiar per master and the pocket dimension, and corpses that rise.
import { col } from '../grid.js';
import { CONTENT, MONSTERS, SPELLS, summonTemplate } from '../content/index.js';
import { walk as walkSteps } from '../effects.js';
import { concentrationLost, effectsOf, endEffect, LEAVING, startEffect, useUp } from '../durations.js';
import { under } from '../space.js';
import { seenName, unknown } from '../vision.js';
import { conditionName } from '../modifiers.js';
import { companionsOf, inFight, ownerOf, pocketOf, roomForCompanions, RuleError, spellStats, up } from './shared.js';
import { arrival, holdsOf, joinEncounter, knownTo, lookAround, nearestFloorNote, objectName, isPile, pileAt, pileId, unfollow } from './world.js';
import { makeEntity } from './sheets.js';
import { investIn } from '../summons.js';
import { endHold, tiedTo } from './grapples.js';
import { checkEnd } from './encounter.js';

// What a bonded creature carried stays where it was (SRD Find Familiar: "leaves behind anything it was
// wearing or carrying"): its gear by name, and any magic items on a sheet, go onto the pile in its cell
// (or a new one), past PILE_MAX if need be, so nothing is lost and nothing is made twice. With nothing
// at all under it, the DM is told what it carried.
// One the party did not know of leaves them as `drop` does for such a creature: on a pile of its own, marked
// `by` it (world.js, pileOpen), and `left`, since it is gone and the party can never come to know of it:
// `seePiles` keeps such a pile the DM's (they open it, with the map editor, when the party finds it), and so
// every pile it dropped unseen before. Players are told nothing: their view is as if it had simply died
// unseen with nothing on it (review of #313, M1).
export function leaveGear(s, e, ev, unseen, went = 'vanished') {
  if (unseen) for (const o of s.map.objects) if (isPile(o) && o.by === e.id) o.left = true;
  const items = [...(Array.isArray(e.gear) ? e.gear : []).map((g) => ({ name: String(g) })),
    ...(Array.isArray(e.sheet?.items) ? e.sheet.items : []).filter((x) => x && typeof x === 'object').map(({ id: _k, equipped: _q, attuned: _a, ...spec }) => spec)];
  if (!items.length) return;
  const sf = under(s.map, e.pos);
  if (!sf) {
    ev.push({ type: 'manual', actor: e.id, name: e.name, partial: true, text: `${e.name} ${went} with nothing under it. What it carried is the DM's to place: ${items.map((x) => x.name ?? CONTENT.items[x.item]?.name ?? x.item).join(', ')}.` });
    return;
  }
  const by = unseen ? e.id : null;
  let o = pileAt(s, sf.level.id, e.pos, by);
  const placed = !o;
  if (!o) {
    o = { id: pileId(s, sf.level.id, e.pos, by), def: 'pile', level: sf.level.id, at: { q: e.pos.q, r: e.pos.r }, state: CONTENT.objects.pile.initial, contents: [], ...(by ? { by, left: true } : {}) };
    s.map.objects.push(o);
  }
  if (!Array.isArray(o.contents)) o.contents = [];
  for (const x of items) {
    let n = 1;
    while (o.contents.some((y) => y?.id === `c${n}`)) n++;
    o.contents.push({ id: `c${n}`, ...x });
  }
  // Seen by the party, `seen` lets the line reach them though the creature is gone (view.js, `object`).
  ev.push({ type: 'object', object: o.id, name: objectName(o), state: o.state, stateName: CONTENT.objects.pile.states[o.state]?.name, actor: e.id, verb: 'drop', ...(placed ? { placed: true } : {}) });
  if (unseen) ev.push({ type: 'manual', actor: e.id, name: e.name, partial: true,
    text: `${e.name} ${went} where the party could not see it. What it carried (${items.map((x) => x.name ?? CONTENT.items[x.item]?.name ?? x.item).join(', ')}) lies in ${o.id}, which only you see: when the party finds it, open it to them with the map editor: the pile without \`by\` or \`left\`, and with the id of the cell's own pile (\`pile-<level>-<q>_<r>\`, no \`-h\`), or onto that pile if there is one.` });
}
// What a companion the party could see leaves undone ends with it. A part on it, or one that was to end with
// a turn of its (`ends.who`: "until the end of its next turn"), ends: that turn will not come (review of #313,
// L7). A condition it put on another with no lasting effect behind it: a grapple ends, since there is nobody
// left to hold on (SRD Grappled); any other loses the name of a creature that is no longer there, and the DM
// is told it is theirs to end (L3).
export function settleSeen(s, e, ev, went = 'vanished') {
  const name = e.name, its = (p) => !p.ended && (p.target === e.id || p.ends?.who === e.id);
  LEAVING.add(e.id);
  try {
    for (const fx of [...effectsOf(s)]) {
      if (fx.source === e.id) { endEffect(s, ev, fx, `${name} ${went}`); continue; }
      const on = fx.parts.filter(its);
      if (!on.length) continue;
      if (fx.parts.every((p) => p.ended || its(p))) endEffect(s, ev, fx, `${name} ${went}`);
      else useUp(s, ev, on);
    }
  } finally { LEAVING.delete(e.id); }
  for (const x of Object.values(s.entities)) {
    if (x.id === e.id || !x.cond) continue;
    for (const [c, v] of Object.entries(x.cond)) {
      if (v?.source !== e.id || v.effect !== undefined) continue;
      if ((c === 'grappled' && Array.isArray(v.holds)) || tiedTo(v).includes(e.id)) continue;      // holds, and what ends with them: below
      if (c === 'grappled') { delete x.cond[c]; ev.push({ type: 'condEnd', id: x.id, cond: c }); continue; }
      delete v.source;
      ev.push({ type: 'manual', actor: null, name, partial: true, text: `${x.name} is still ${conditionName(c)} from ${name}, which has ${went === 'vanished' ? 'vanished' : 'gone'}. Whether that ends is the DM's.` });
    }
  }
  // A grapple it held ends, and only that one: the creature may be held by another too (docs/specs/grapple-shove.md, Decision 3).
  for (const { t } of holdsOf(s, e)) endHold(s, t, e.id, 'gone', ev);
}
// A companion the party could not see (round 3 of the review of #313, N2). Taking its record away would
// change what it did as an unseen creature's death never does: a zone it left would lose its caster and stop
// working, conditions and effects would point at nothing, its turn would pass at once. So it stays in the
// state as what such a death leaves: dead, at 0 Hit Points, hidden by the DM's switch for good (`vanished`
// marks it: `reveal` refuses it, settleBonds passes it by), in the fight order as the dead are (skipped, and
// its turn, if it is going on, waits for the DM as a dead creature's does). Only what it carried leaves it,
// onto a pile players are not sent (leaveGear). Everything it did goes on as after any death; the DM is told
// what is left, to end by hand, and may `remove` the record when nothing of it is needed.
export function vanishUnseen(s, e, why, ev) {
  const name = e.name, left = [], kind = e.bond?.kind;
  // The husk is no one's companion: it does not count toward its master's companions (BOND_MAX, and a master
  // can't itself be bonded while it has any), and it is what any unseen death leaves (review of #313, round 4, L2).
  delete e.bond;
  leaveGear(s, e, ev, true);
  e.gear = [];
  if (Array.isArray(e.sheet?.items)) { e.sheet.items = []; delete e.sheet.attuning; }
  if (!e.dead) { e.hp = 0; e.dead = true; concentrationLost(s, ev, e, `${name} vanished`); }      // gone, not killed: no `died`
  e.hidden = true;
  e.vanished = why;
  for (const fx of effectsOf(s)) {
    if (fx.source === e.id) left.push(`${fx.name} (its own)`);
    else if (fx.parts.some((p) => !p.ended && (p.target === e.id || p.ends?.who === e.id))) left.push(`${fx.name} (a part on it, or ending with its turn)`);
  }
  for (const x of Object.values(s.entities)) for (const [c, v] of Object.entries(x.cond ?? {})) if (x.id !== e.id && v?.source === e.id) left.push(`${x.name} is ${conditionName(c)} from it`);
  ev.push({ type: 'vanished', id: e.id, name, why });
  ev.push({ type: 'manual', actor: null, name, partial: true,
    text: `${name} vanished where the party could not see it. So that the party learns nothing it could not, its record stays, dead and hidden, and what it did goes on as after a death${left.length ? `: ${left.join('; ')}` : ''}. End what should end (endEffect, condition) when the party could know, and remove ${name} when nothing of it is needed.${inFight(s, e.id) ? ` If this fight is won, ${name} counts toward its XP as any death does, unless you untick it.` : ''}` });
  if (why === 'hp0' && kind === 'object')
    ev.push({ type: 'manual', actor: null, name, partial: true, text: `${name} reverts to the object it was. The damage that took it past 0 carries over to that object: the DM's to apply.` });
  checkEnd(s, ev);
}
// The 24 hours of control of a creature raised from a corpse ran out (Decision 7; owner's question 5; stage C5b): the
// bond ends, the creature stays where it is, and it "stops obeying any command you've given it": no longer its
// master's, a foe the DM plays. That happens in the middle of a fight too (the SRD gives it no choice), where it keeps
// its place in the order. The DM is told (`manual`, the DM's alone); the party's own caster's player is told that it
// no longer obeys, which they would know (the control is the caster's own); nothing reaches players of a foe's. One
// that is dead by then is only freed: a corpse has nothing to obey.
export function lapse(s, e, m, ev) {
  const from = e.bond.to, src = SPELLS[e.bond.source]?.name ?? 'the spell', was = e.side, mine = !!m && m.side === 'party';
  // A creature Dominate Beast, Person or Monster held (#1697): its charm is over, and with it the bond. It never left its side, so nothing else changes: it is the DM's again, with
  // no standing order, command or stamp of a turn left on it. The DM alone is told, and not when it is dead (a corpse has nothing to obey).
  if (e.bond.dominated === true) {
    delete e.bond;
    ev.push({ type: 'unbonded', id: e.id, from, why: 'freed' });
    if (!e.dead) ev.push({ type: 'manual', actor: null, name: src, partial: true, text: `${e.name} is free of ${m?.name ?? 'its master'}'s control: ${src} no longer holds it. It obeys no command and the DM plays it as it was before.` });
    return;
  }
  delete e.bond;
  ev.push({ type: 'unbonded', id: e.id, from, why: 'lapsed' });
  if (e.dead) return;
  if (was !== 'foe') {
    if (e.follow) unfollow(s, e, ev);
    for (const x of Object.values(s.entities)) if (x.follow === e.id) unfollow(s, x, ev);
    e.side = 'foe';
  }
  const who = m?.name ?? 'its master';
  if (mine) ev.push({ type: 'manual', actor: m.id, name: src, text: `${e.name} no longer obeys ${who}: ${src}'s 24 hours of control are over.` });
  ev.push({ type: 'manual', actor: null, name: src, partial: true,
    text: `${e.name} is no longer under ${who}'s control: ${src}'s 24 hours ran out without the spell being cast on it again. It obeys no command and ${was === 'foe' ? 'is the DM\'s to play as it likes' : 'has joined the foes, the DM\'s to play'}.` });
  // A new foe in a fight going on: whether the fight still stands is settled now, not at the next action. (A party
  // creature that is not a character does not keep the party standing, partyOf, so this can only keep a fight going.)
  checkEnd(s, ev);
}
// ---------- Dominate Beast, Dominate Person, Dominate Monster (docs/specs/companions.md, "Amendment: Dominate ..."; #1697) ----------
// What the DM plays a dominated creature on when its caster has given it no command (SRD: "it acts and moves as it likes, focusing on protecting itself"): its standing order, so that
// the brain leaves it to the DM's hand (ai.js `brainMode`) and the lock of a creature that has no command (shared.js `commandLock`) does not apply.
export const DOMINATED_STANDING = 'acts and moves as it likes, focusing on protecting itself';
// Why the engine does not bond `t` to `m` (the DM then runs its orders), or null when it may. Nothing is judged of what players do not know.
function domineering(s, m, t) {
  if (!up(m)) return `${m.name} is down`;
  if (t.kind === 'pc' || ownerOf(s, t)) return `${t.name} is a player's character, who plays it`;
  if (t.side === 'party') return `${t.name} is on the party's side, so the engine does not take it from the party`;
  if (t.bond && !(t.bond.dominated === true && t.bond.to === m.id)) return `${t.name} is already ${s.entities[t.bond.to]?.name ?? 'someone'}'s companion`;
  if (m.bond) return `${m.name} is a companion itself and can't have companions`;
  if (companionsOf(s, t.id).length || pocketOf(t).length) return `${t.name} has companions of its own`;
  try { roomForCompanions(s, m, t.bond ? 0 : 1); } catch (err) { if (err instanceof RuleError) return err.message.replace(/\.$/, ''); throw err; }
  return null;
}
// The creatures a cast of Dominate Beast, Person or Monster charmed (the parts the Charmed step marked, effects.js: `dominate: true`) are bonded to the caster, with orders `command`, no range and a command that costs nothing
// (`cost: 'free'`, companions.js `command`), their own Initiative and turn, and the hold of the charm (`p.dominate: 'bonded'`: durations.js `holds`), so that when it ends, by a save or by the spell, settleBonds frees them (`lapse`).
// A creature the engine cannot bond (a player's character, a creature of the party's side, a companion already, a master that is one) is left charmed and handed to the DM in words. Run once, after the cast has resolved (casting.js).
export function dominate(s, m, fx, ev) {
  for (const p of fx.parts) {
    if (p.dominate !== true || p.ended) continue;
    const t = Object.hasOwn(s.entities, p.target) ? s.entities[p.target] : null;
    if (!t || t.dead) { delete p.dominate; continue; }
    const why = domineering(s, m, t);
    if (why) {
      delete p.dominate;                                                  // the mark is not told to players: a creature of the party's would show it
      ev.push({ type: 'manual', actor: m.id, name: fx.name, partial: true, text: `${t.name} is Charmed by ${fx.name} and obeys ${m.name}'s commands, which the engine does not run for it (${why}). On ${m.name}'s turn the DM plays ${t.name} on ${m.name}'s commands, at no cost to ${m.name}; with none it acts and moves as it likes, to protect itself. A command to take a Reaction costs ${m.name}'s Reaction.` });
      continue;
    }
    p.dominate = 'bonded';
    t.bond = { to: m.id, kind: 'pet', source: fx.spell ?? null, fx: fx.id, turn: 'own', orders: 'command', at0: 'dies', ends: [], dominated: true, cost: 'free', lapse: 'foe', standing: DOMINATED_STANDING, commanded: null, auto: false };
    ev.push({ type: 'bonded', id: t.id, to: m.id, kind: 'pet' });
    ev.push({ type: 'manual', actor: m.id, name: fx.name, partial: true, text: `${t.name} is bonded to ${m.name} while ${fx.name} holds it charmed. On ${m.name}'s turn, ${m.name} commands it at no cost (command, with an order of up to 80 characters); on its own turn the DM plays it, on the order that stands or, with none, as it likes to protect itself. It stays on its own side in the engine, so the fight does not end while it stands, it counts as a foe for XP if it falls, and the other side is hostile to it for Opportunity Attacks: the DM judges what the spell changes of those. When the charm ends it is the DM's as before.` });
  }
}
// How many creatures a step's `count` (or `reassert`) gives at spell level `slot`: a whole number, or { slot, base, above }.
export const summonCount = (c, slot) => (c === undefined ? 1 : Number.isInteger(c) ? c : (c.base ?? 0) + c.slot * (slot - (c.above ?? 0)));
// What `on: 'corpse'` works on (Decision 7; both SRD spells that raise corpses, Animate Dead and Create Undead, say the
// same): the corpse of a Medium or Small Humanoid. Control lasts 24 hours.
export const CORPSE = { sizes: ['small', 'medium'], type: 'humanoid', control: '24 hours' };
// What a summon step makes, for its master `m` and the choices `pick` ({ variant?, type?, form? }) at spell level
// `slot` with the master's numbers `caster`: { tplId, record, type, name }. The cast checked all of it.
export function summonMade(step, pick, slot, caster) {
  if (step.forms !== undefined) {
    const m = CONTENT.monsters[pick.form];
    return { tplId: pick.form, record: MONSTERS[pick.form], type: pick.type ?? m.type, name: m.name };
  }
  if (CONTENT.summons[step.summon]) {
    const t = summonTemplate(step.summon, { slot, caster, ...(pick.variant !== undefined ? { variant: pick.variant } : {}), ...(pick.type !== undefined ? { type: pick.type } : {}) });
    return { tplId: step.summon, record: t.record, type: t.type, name: t.name };
  }
  const m = CONTENT.monsters[step.summon];
  return { tplId: step.summon, record: MONSTERS[step.summon], type: pick.type ?? m.type, name: m.name };
}
// `over` (Phantom Steed's Speed 100): its speeds replaced on the made record.
export function overRecord(record, over) {
  if (!over?.speed) return record;
  const r = structuredClone(record);
  for (const [k, v] of Object.entries(over.speed)) { if (k === 'walk') r.speed = v; else (r.speeds ??= {})[k] = v; }
  return r;
}
// A summon cast with no `summon` field (engine/casting.js, summonFor; #332): nothing is made. The DM is told what
// this casting would make and with which numbers (each choice of the block baked at this level with the master's
// numbers, as the step would bake it), where it may go and how to add it. That line is the DM's alone (`partial`): the
// numbers are the block's. The player's own line says only that the DM adds what it summons (#331 review, M1/M2).
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
const or = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);
const an = (w) => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;
export function summonHandOver(s, m, step, src, ev) {
  const { slot, caster, count } = src.summon, block = !!CONTENT.summons[step.summon], def = SPELLS[src.spell]?.def;
  const cap = (w) => `${w[0].toUpperCase()}${w.slice(1)}`;
  // The numbers `spawn` gives: a block baked for this casting, or the pack monster as it is (`over`, a Speed the spell
  // replaces, is not something `spawn` or any DM tool sets, so it is said apart).
  const core = (made) => {
    const r = made.record, moves = Object.entries(r.speeds ?? {}).map(([k, v]) => `${cap(k)} ${v} ft.`);
    return `${made.name} (AC ${r.ac}, ${r.hp} Hit Points, Speed ${[`${r.speed} ft.`, ...moves].join(', ')}`;
  };
  let what, over = '', single = false;
  if (step.forms !== undefined) {
    what = Array.isArray(step.forms) ? or(step.forms.map((f) => CONTENT.monsters[f]?.name ?? f)) : `any ${step.forms.type} of Challenge Rating ${step.forms.cr}`;
  } else {
    // Picks that bake to the same numbers are listed once, with every size or creature type they cover (Draconic
    // Spirit's five breath types; Animated Object's Tiny, Small and Medium; the steed's three creature types).
    const groups = new Map();
    for (const variant of step.variants ?? [undefined]) for (const type of (block ? step.types : null) ?? [undefined]) {
      const pick = { ...(variant !== undefined ? { variant } : {}), ...(type !== undefined ? { type } : {}) };
      const made = summonMade(step, pick, slot, caster), key = core(made), g = groups.get(key) ?? { sizes: [], types: [] };
      if (!g.sizes.includes(made.record.size)) g.sizes.push(made.record.size);
      if (type !== undefined) g.types.push(type);
      groups.set(key, g);
    }
    what = or([...groups].map(([key, g]) => `${key.replace(' (AC', g.types.length ? ` as a ${or(g.types)} (AC` : ' (AC')}, ${or(g.sizes.map(cap))})`));
    single = groups.size === 1 && !!step.variants;
    const o = step.over?.speed;
    if (o && !block) over = ` The spell gives it Speed ${or(Object.entries(o).map(([k, v]) => `${k === 'walk' ? '' : `${k} `}${v} ft.`))}, which \`spawn\` does not set: the DM notes that by hand.`;
  }
  const choose = step.forms !== undefined || step.variants || (block && step.types);
  const objects = step.summon === 'animated-object';
  const types = step.types && !block ? `, of a creature type the caster picks (${or(step.types)}; \`spawn\` takes no creature type for a pack monster, so the DM notes the type by hand)` : '';
  const picked = single ? ` The caster's pick (${or(step.variants)}) changes none of these numbers; it is in the block's text.` : '';
  const numbers = block ? ` Its numbers are baked from ${m.name}'s: spell attack ${signed(caster.attack)}, spell save DC ${caster.dc}, Proficiency Bonus ${signed(caster.pb)}.${picked}` : '';
  const spawn = block ? `spawn with monster ${step.summon}, slot ${slot}${step.variants ? ', the variant' : ''}${step.types ? ', kind (its creature type)' : ''} and caster ${m.id}`
    : `spawn with the monster${step.forms !== undefined ? ' picked' : ` ${step.summon}`}`;
  const rest = (def?.effects ?? []).some((x) => !('summon' in x) && !('manual' in x)) ? ` The rest of ${src.name} that needs no creature, such as a Resistance it gives ${m.name}, was applied as usual.` : '';
  const tier = def && def.tier !== 'auto' ? ` ${def.text}` : '';
  const adds = objects ? `up to ${Math.max(caster.mod, 0)} objects (a Large counts as two, a Huge as three), of the size the caster picks`
    : count === 1 ? `the creature${choose ? ' the caster picks' : ''}` : `${count} creatures${choose ? ', of the kind the caster picks' : ''}`;
  const b = step.bond ?? {};
  // One per master (C5c): what the casting does to the one the master has, which the cast with picks would have done.
  const olds = (src.summon.had ?? []).map((id) => s.entities[id]?.name ?? m.pocket?.[id]?.name ?? id);
  const had = !olds.length ? '' : step.one === 'reform'
    ? ` ${m.name} already has ${olds[0]}: by the spell it takes the new form instead, where it is. The cast with \`summon: { form, type }\` (no space) does that; or the DM edits it.`
    : ` ${m.name} already has ${or(olds)}: by the spell the new one replaces it. The cast with picks does that; by hand the DM removes the old one.`;
  // Players are told only that the DM has something to add: no numbers, and nothing that says a creature exists.
  // (A hidden caster's line is dropped by the view, as any manual line of a creature the party does not know of.)
  ev.push({ type: 'manual', actor: m.id, name: src.name, text: `${src.name}: the DM adds what it summons.` });
  ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true,
    text: `${src.name} was cast at level ${slot} with nothing picked for the engine to summon, so it made nothing. The DM adds ${adds}: ${what}${types}.${over}${numbers}`
      + ` ${count === 1 && !objects ? 'It goes' : 'Each goes'} in an unoccupied space within ${src.range} ft. that ${m.name} can see (inside the arena in a fight). The DM's ${spawn} makes ${count === 1 && !objects ? 'it' : 'each'}; bond ${count === 1 && !objects ? 'it' : 'each'} to ${m.name} as ${an(b.kind ?? 'companion')}${b.turn ? ` with turn ${b.turn}` : ''}.`
      + `${src.fx ? ` A creature added so is not kept by the spell: the DM removes it when ${src.name} ends.` : ''}${had}${rest}${tier}` });
}
// Investment of the Chain Master (docs/specs/companions.md, C9c): the casting's choices baked into the creature it made or
// reformed (summons.js, investIn). A caster with the feature who left the choices out (a client with no chooser for them yet)
// gets the creature as the spell alone makes it, and the DM is told what the feature would have given.
export function invested(m, e, pick, ev) {
  if (pick.invest) investIn(e, pick.invest, pick.caster.dc);
  if (!pick.uninvested) return;
  const f = (m.feats ?? []).find((x) => x.id === pick.uninvested), I = f?.invest;
  if (!I) return;
  ev.push({ type: 'manual', actor: m.id, name: f.name, partial: true,
    text: `${m.name} cast without ${f.name}'s choices, so ${e.name} was made without them: ${[I.speed ? `a ${I.speed.of.join(' or ')} Speed of ${I.speed.feet} feet` : '', I.damage ? `${I.damage.to.join(' or ')} damage instead of ${I.damage.from.join(', ')}, if chosen` : ''].filter(Boolean).join('; ')}. Cast again with them, or the DM applies them.${I.saveDc ? ` It uses ${m.name}'s spell save DC all the same.` : ''}` });
}
// The save DC of a familiar's action (Investment of the Chain Master's `saveDc`; review of #467, 2): "If the familiar forces a
// creature to make a saving throw, it uses your spell save DC" is a standing rule, so while its master is on the map and has the
// feature for the spell that made it, every save its actions force is against the master's spell save DC now (a level gained or a
// Charisma raised counts). The number baked at the casting stays as the fallback for a master who is gone. `steps` is a copy.
export function masterDc(s, e, steps) {
  const b = e.bond, m = b?.kind === 'familiar' && typeof b.to === 'string' && Object.hasOwn(s.entities, b.to) ? s.entities[b.to] : null;
  const f = m && (m.feats ?? []).find((x) => x.invest?.saveDc && x.invest.spell === b.source);
  if (!f) return;
  const dc = spellStats(m, s, f.invest.spell).dc;
  if (Number.isInteger(dc)) walkSteps(steps, (st) => { if (typeof st.save === 'string' && typeof st.dc === 'number') st.dc = dc; });
}
// The creatures a step with `one` acts on: master `m`'s companions of the step's kind made by this same spell, on the map
// (and, for `reform`, in its pocket dimension: a familiar there is still the master's). The SRD's "you can't have more
// than one familiar at a time" and "if you already have a steed from this spell" (Find Familiar, Find Steed).
export function oneOf(s, m, step, spell) {
  if (!step?.one) return [];
  const mine = (x) => x?.bond?.to === m.id && x.bond.kind === step.bond?.kind && x.bond.source === spell && !x.vanished;
  return [...Object.values(s.entities).filter(mine), ...(step.one === 'reform' ? pocketOf(m).filter(mine) : [])];
}
// What a familiar keeps when it takes a new form (`reform`): where it is and what is going on with it. The rest is the new
// form's statistics, Hit Points at the new form's maximum ("the familiar has the statistics of the chosen form").
const KEPT_ON_REFORM = ['cond', 'reactionUsed', 'gear', 'hidden', 'hiding', 'follow', 'light', 'look', 'away'];
// Find Familiar cast while the master has a familiar (`one: 'reform'`; SRD "One Familiar Only": "you instead cause it to
// adopt a new eligible form"): the same creature, same id, where it is (on the map, or in the pocket dimension), takes the
// form and creature type picked. It is made again from the new form's block, so its statistics and Hit Points (at the
// form's maximum) are the new form's; its place, conditions, Reaction, what it carries, its light and look, whether it is
// hidden or hiding and whom it follows stay, as does its place in a fight. `reformed { id, by, form, name, pocket? }`.
export function reform(s, m, step, src, ev) {
  const pick = src.summon, id = pick.reform, inPocket = !Object.hasOwn(s.entities, id);
  const old = inPocket ? m.pocket[id] : s.entities[id];
  const made = summonMade(step, pick, pick.slot, pick.caster), record = overRecord(made.record, step.over), b = step.bond;
  const fx = src.fx ? effectsOf(s).find((x) => x.id === src.fx) ?? null : null;
  const n = Object.values(s.entities).filter((o) => o.id !== id && o.tpl === made.tplId).length + 1;
  const bond = { to: m.id, kind: b.kind, source: src.spell ?? null, fx: fx ? fx.id : null, turn: b.turn, orders: b.orders ?? 'free', at0: b.at0, ends: [...(b.ends ?? [])],
    ...(b.range !== undefined ? { range: b.range } : {}), ...(b.leash ? { leash: b.leash } : {}), ...(b.noAttack ? { noAttack: true } : {}), ...(b.cost ? { cost: b.cost } : {}), ...(b.thing ? { thing: true } : {}), ...(b.mount ? { mount: b.mount } : {}), slot: pick.slot, commanded: null, auto: old.bond?.auto === true };
  const e = makeEntity(record, { id, tpl: made.tplId, name: m.side === 'party' ? `${m.name}'s ${made.name}` : `${made.name} ${n}`, pos: { ...old.pos }, side: old.side, ...(made.type ? { type: made.type } : {}), bond });
  invested(m, e, pick, ev);
  for (const k of KEPT_ON_REFORM) if (old[k] !== undefined) e[k] = structuredClone(old[k]);
  if (old.bond?.order !== undefined) e.bond.order = old.bond.order;
  if (inPocket) m.pocket[id] = e; else s.entities[id] = e;
  if (fx) fx.parts.push({ target: id, summon: true });
  ev.push({ type: 'reformed', id, by: m.id, form: made.tplId, name: e.name, ...(inPocket ? { pocket: true } : {}) });
}
// Take a creature out of the fight's order, as a vanish does (it is no longer on the map). True if it was its own turn.
export function outOfOrder(s, e) {
  const enc = s.encounter;
  if (!enc) return false;
  const i = enc.order.findIndex((o) => o.id === e.id);
  let theirs = false;
  if (i >= 0) {
    theirs = i === enc.turn;
    enc.order.splice(i, 1);
    if (i <= enc.turn) enc.turn--;
    if (enc.moved) { delete enc.moved[e.id]; if (!Object.keys(enc.moved).length) delete enc.moved; }
    if (enc.held) delete enc.held[e.id];
  }
  for (const k of Object.keys(enc.flags ?? {})) if (k.split(':').includes(e.id)) delete enc.flags[k];
  return theirs;
}
// What the familiar loses as it goes into the pocket dimension: nobody holds it there, it is not lying down, and what it
// did with its turn is over.
export const LEFT_IN_POCKET = ['grappled', 'prone', 'dodging', 'disengaged'];
// A familiar brought back from the pocket dimension (companions.js, `recall`) to `at`, checked there: the same record, id
// and Hit Points. A party one looks around (what it sees, the party sees); in the arena of a fight going on it joins it as
// any creature that arrives does (world.js, joinEncounter, with the C2 rules: a familiar rolls its own Initiative).
// `recalled { id, by, at }`; players who do not know of the master are told what a creature the DM adds tells them (view.js).
export function unpocket(s, m, id, at, ev) {
  const e = m.pocket[id];
  delete m.pocket[id];
  if (!Object.keys(m.pocket).length) delete m.pocket;
  e.pos = { q: at.q, r: at.r, z: at.z ?? 0 };
  s.entities[id] = e;
  ev.push({ type: 'recalled', id, by: m.id, at: { ...e.pos } });
  if (e.side === 'party') lookAround(s, ev, [e]);
  if (s.encounter?.arena[col(e.pos)]) joinEncounter(s, e, ev);
  // Back in the fight it went from, it is one of the fight's creatures again, not one that left it (A3; review of #343, L6).
  const enc = s.encounter;
  if (enc?.gone && inFight(s, id)) { enc.gone = enc.gone.filter((g) => g.id !== id); if (!enc.gone.length) delete enc.gone; }
}
// A familiar in the pocket dimension dismissed forever: its record goes. Nothing of it is on the map, so nothing else ends.
export function unpocketForever(s, m, id, ev) {
  const e = m.pocket[id], party = e.side === 'party';
  delete m.pocket[id];
  if (!Object.keys(m.pocket).length) delete m.pocket;
  // Players know of it only where they know of its master's pocket: the party's own (view.js).
  ev.push({ type: 'vanished', id, name: e.name, why: 'dismissed', ...(party ? { seen: true, party: true } : {}), pocket: true });
}
// Its 24 hours of control, a lasting effect of its own for each creature (so ending one, by the DM's `remove` or a
// vanish, frees no other), held by a `bond` part (durations.js, holds): when it ends, settleBonds frees it (lapse).
function control24(s, m, src, id) {
  const fx = startEffect(s, { name: src.name, spell: src.spell, source: m.id, conc: false, duration: CORPSE.control });
  fx.parts.push({ target: id, bond: true });
  return fx;
}
// The corpses `src.summon.ids` names rise, or the master's own creatures of this spell are kept under control for
// another 24 hours (checked when the spell was cast, engine/casting.js, corpsesFor). A corpse leaves as the DM's
// `remove` takes a creature (`removed`, with `seen` and `party` for view.js; what was still on it ends as for a seen
// vanish; its companions are freed; what it carried stays in its space, as a vanish leaves it), and the step's
// creature is made in its space (the nearest unoccupied one if a creature stands there now), named as a summon is:
// "Ven's Zombie" for the party, "Zombie 2" for a foe, so its name says nothing of the corpse or of a master.
// Players who do not know of the master are sent `spawned` as for any creature the DM adds (view.js).
export function raise(s, m, step, src, ev) {
  const pick = src.summon, b = step.bond, made = summonMade(step, {}, pick.slot, pick.caster);
  if (!pick.raise) {
    for (const id of pick.ids) {
      const t = s.entities[id], old = effectsOf(s).find((x) => x.id === t.bond.fx);
      const fx = control24(s, m, src, id);
      t.bond.fx = fx.id;
      if (old) endEffect(s, ev, old, `${m.name} renewed it`);
      ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: m.id, conc: false, lasts: fx.lasts, targets: [id] });
      ev.push({ type: 'reasserted', id, by: m.id, fx: fx.id });
    }
    return;
  }
  for (const id of pick.ids) {
    const t = s.entities[id], at0 = { ...t.pos }, seen = !unknown(s, t);
    // As the DM's `remove` does, and what was still on it ends as for a creature that vanished where the party saw it.
    settleSeen(s, t, ev, 'is gone');
    for (const x of Object.values(s.entities)) if (x.bond?.to === t.id) { delete x.bond; ev.push({ type: 'unbonded', id: x.id, from: t.id }); }
    // A familiar in the dead master's pocket dimension (stage C5c) has nowhere to come back to: the master is no more. It
    // goes, as dismissed forever, and the DM is told (the SRD says nothing of it; the DM may `spawn` it again).
    for (const x of pocketOf(t)) {
      ev.push({ type: 'vanished', id: x.id, name: x.name, why: 'master', ...(t.side === 'party' ? { seen: true, party: true } : {}), pocket: true });
      ev.push({ type: 'manual', actor: null, name: x.name, partial: true, text: `${x.name} was in ${t.name}'s pocket dimension when ${t.name}'s corpse rose, so it is gone with its master's record. The SRD says nothing of this; the DM may spawn it again.` });
    }
    leaveGear(s, t, ev, !seen, 'rose as undead');
    // On a fight's card that is not yet published it is named as one the party saw go (A3), if it did.
    const due = !s.encounter && s.conclusion && !s.conclusion.published ? s.conclusion.foes.find((f) => f.id === t.id && !f.gone) : null;
    if (due && seen) Object.assign(due, { gone: true, shown: seenName(t) });
    ev.push({ type: 'removed', id: t.id, name: t.name, ...(seen ? { seen: true } : {}), ...(t.side === 'party' ? { party: true } : {}) });
    for (const x of Object.values(s.entities)) if (x.follow === t.id) unfollow(s, x, ev);
    delete s.entities[t.id];
    // A creature the master did not know of standing there is shared with (`arrival`, DEBT W108, #1444), and the DM alone is told.
    const { at, lurkers } = arrival(s, { size: made.record.size }, at0, (o) => knownTo(s, m, o));
    if (!at) { ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true, text: `${t.name}'s corpse rose, but the engine found no unoccupied space near it for the ${made.name}, so nothing appeared. The DM places it (the player has not been told why).` }); continue; }
    if (at.q !== at0.q || at.r !== at0.r) ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true, text: `A creature stands where ${t.name}'s corpse lay, so the ${made.name} rose in the nearest unoccupied space.` });
    if (lurkers.length) ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true, text: sharedText(`The ${made.name} rose`, lurkers, m) });
    if (at.q !== at0.q || at.r !== at0.r) nearestFloorNote(s, { size: made.record.size }, at, ev, `The ${made.name} that rose`, src.name);      // the nearest space was read on what players are sent (DEBT W115, #1499)
    const nid = `m${++s.seq}`;
    const fx = control24(s, m, src, nid);
    const n = Object.values(s.entities).filter((o) => o.tpl === made.tplId).length + 1;
    const bond = { to: m.id, kind: b.kind, source: src.spell ?? null, fx: fx.id, turn: b.turn, orders: b.orders, range: b.range, at0: b.at0, ends: [...(b.ends ?? [])],
      lapse: 'foe', slot: pick.slot, commanded: null, auto: false };
    const e = makeEntity(made.record, { id: nid, tpl: made.tplId, name: m.side === 'party' ? `${m.name}'s ${made.name}` : `${made.name} ${n}`, pos: at, side: m.side, bond });
    s.entities[nid] = e;
    ev.push({ type: 'summoned', id: nid, by: m.id, kind: b.kind, fx: fx.id, corpse: t.id });
    ev.push({ type: 'effectStart', fx: fx.id, name: fx.name, source: m.id, conc: false, lasts: fx.lasts, targets: [nid] });
    if (e.side === 'party') lookAround(s, ev, [e]);
    if (s.encounter?.arena[col(at)]) joinEncounter(s, e, ev);
  }
}
// What the DM alone is told of a creature that arrived in a space shared with creatures its master did not know of (`arrival`, DEBT W108, #1444).
export const sharedText = (what, lurkers, m) => `${what} in the space where ${lurkers.map((o) => o.name).join(' and ')} ${lurkers.length === 1 ? 'stands' : 'stand'}, which ${m.name} did not know of. The engine put it there so the players learn nothing; the DM decides where each of them ends up (the spell wants an unoccupied space).`;
// Where the summon step puts a creature named for `want` (resolve.js `summon`): the space named, shared with creatures the master did not know of (`arrival`); one it knows of there now
// (the space was taken since it was named) sends it to the nearest space where none it knows of stands. Every line is the DM's alone (`partial`): a player caster must not be told a creature it
// does not know of is there. Null when there is no such space (the DM is told).
export function summonSpot(s, m, src, body, want, ev) {
  const { at, lurkers } = arrival(s, body, want, (o) => knownTo(s, m, o));
  if (!at) { ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true, text: `The space named for ${src.name} is taken by a creature ${m.name} knows of, and the engine found no unoccupied space near it, so nothing appeared. The DM places the creature.` }); return null; }
  if (at !== want) ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true, text: `A creature ${m.name} knows of stands in the space named for ${src.name}, so the creature appeared in the nearest unoccupied space.` });
  if (lurkers.length) ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true, text: sharedText(`The creature ${src.name} summoned appeared`, lurkers, m) });
  if (at !== want) nearestFloorNote(s, body, at, ev, `The creature ${src.name} summoned`, src.name);      // the nearest space was read on what players are sent (DEBT W115, #1499)
  return at;
}
// A corpse spell cast with no `summon` field (#332, as summonHandOver): nothing changes. The DM is told what this
// casting could have done, with the creature's numbers, and how to do it by hand; players are told only that the DM
// applies it, with no number and nothing that says a corpse or a creature exists.
export function corpseHandOver(m, step, src, ev) {
  const { slot, caster, count, reassert } = src.summon, def = SPELLS[src.spell]?.def, b = step.bond ?? {};
  const made = summonMade(step, {}, slot, caster), r = made.record;
  const moves = Object.entries(r.speeds ?? {}).map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} ${v} ft.`);
  const stat = `${made.name} (AC ${r.ac}, ${r.hp} Hit Points, Speed ${[`${r.speed} ft.`, ...moves].join(', ')})`;
  const corpses = count === 1 ? 'the corpse of a Medium or Small Humanoid' : `up to ${count} corpses of Medium or Small Humanoids`;
  ev.push({ type: 'manual', actor: m.id, name: src.name, text: `${src.name}: the DM applies it.` });
  ev.push({ type: 'manual', actor: m.id, name: src.name, partial: true,
    text: `${src.name} was cast at level ${slot} with no corpse or creature named for the engine, so it changed nothing. It could have raised ${corpses} within ${src.range} ft. of ${m.name}, each as a ${stat}, or kept up to ${reassert} of the creatures ${m.name} made with ${src.name} under control for another 24 hours.`
      + ` By hand: remove each corpse, spawn the monster ${step.summon} in its space, and bond it to ${m.name} as undead with orders command. A creature bonded so has no command range (the spell's is ${b.range} ft.) and its 24 hours are not timed: when they run out, free it (bond with to: null) and play it as a foe.${def && def.tier !== 'auto' ? ` ${def.text}` : ''}` });
}
