// #1966 (docs/specs/sight.md, S9): light and "unseen" in the aim hint. When a creature aims an attack, or a spell with an attack roll or one that needs a creature it can see, the words say what sight does to the roll,
// and they are the engine's own answers, not a copy of its rules: `sees` (sight.js) is what `rollMode` (engine/rolls.js) asks for both ways, "can the attacker see the target" and "can the target see the attacker", and `spellRoll`
// (effects.js) says whether a spell turns on an attack roll. This file only turns those answers into words; `test/aimlight.test.js` holds the words to `rollMode`'s own reasons.
// What a player may be told is what their state holds. Their state has no ambient light (levels carry none) and the light of a cell is told in `S.sight.light` (the cells that are not Bright, as the party sees them), so for a
// player the questions are put to a copy of the state whose map has a region on each of those cells holding that light: `sees` then reads the light the player was sent, and never the DM's.
// The DM holds the whole state: `sees` is asked of it directly, as the roll is. A table that plays by rooms is told of nothing: the words are for the los and light rules.
import { sees } from './shared/sight.js';
import { spellRoll } from './shared/effects.js';
import { rollMode, hostile } from './shared/engine.js';

const BAD = { dark: 'in darkness', 'out of sight': 'out of sight', hidden: 'hidden', invisible: 'invisible', obscured: 'heavily obscured', 'merged with stone': 'merged with stone' };
const THIN = { dim: 'dim light', obscured: 'lightly obscured' };

// A player's state, with the light it was sent read as the ambient light of each cell (kept for one `sight` record and one map).
const lent = new WeakMap();
export function sentState(S) {
  const sight = S.sight;
  if (!sight?.light) return S;
  const had = lent.get(sight);
  if (had && had.map === S.map && had.src === S) return had.state;
  if (had && had.map === S.map) { const state = { ...S, map: had.state.map }; lent.set(sight, { map: S.map, src: S, state }); return state; }
  const regions = [...(S.map.regions ?? [])];
  for (const [level, cells] of Object.entries(sight.light)) for (const [k, light] of Object.entries(cells)) regions.push({ id: `lit:${level}:${k}`, name: 'light', level, hexes: [k], light, revealed: true });
  const state = { ...S, map: { ...S.map, regions } };
  lent.set(sight, { map: S.map, src: S, state });
  return state;
}

// What sight does between `e` and `t`: { mine, theirs } as `sees` answers them ({ see, why }), or null where there is nothing to say (the rooms rule, a creature with no place, a trap).
export function sightBetween(S, e, t, { dm = false } = {}) {
  if (!S?.settings || (S.settings.sight ?? 'rooms') === 'rooms' || !e?.pos || !t?.pos || e.object || t.object || e.id === t.id) return null;
  const W = dm ? S : sentState(S);
  return { mine: sees(W, e, t), theirs: sees(W, t, e) };
}

// The words for one pair. `roll`: the aim is an attack roll, so what the unseen does to it is said (": Disadvantage"); without one only what is seen is said. [] when there is nothing: bright and seen both ways.
export function sightWords(b, { roll = true } = {}) {
  if (!b) return [];
  const out = [], { mine, theirs } = b;
  if (mine.see === 'no') {
    const dis = roll ? ': Disadvantage' : '';
    out.push(mine.why === 'blinded' ? `you are blinded${dis}` : `${BAD[mine.why] ?? mine.why}, you can't see it${dis}`);
  } else if (mine.see === 'dim') out.push(THIN[mine.why] ?? 'dim light');
  if (roll && theirs.see === 'no') out.push(theirs.why === 'dark' ? 'you stand in darkness, unseen by it: Advantage' : theirs.why === 'blinded' ? 'it is blinded: Advantage' : 'you are unseen by it: Advantage');
  return out;
}

// Whether the aim has an attack roll, or needs a creature the caster can see: an attack of any kind, a spell with an attack roll, or `target.creature.see`. A spell with neither is told of nothing.
export function aimsAtSight(kind, sp) {
  if (kind === 'attack') return { roll: true };
  if (kind !== 'spell' || !sp?.def) return null;
  const roll = spellRoll(sp.def) === 'attack';
  return roll || sp.def.target?.creature?.see === true ? { roll } : null;
}

// The words for each target of the aim: Map of id -> [phrase, ...], only for those with something to say. `kind`: 'attack', 'action' or 'spell'; `sp`: the spell's content entry.
export function aimLight(S, e, ids, { kind = 'attack', sp = null, dm = false } = {}) {
  const out = new Map(), aim = aimsAtSight(kind, sp);
  if (!aim || !e) return out;
  for (const id of ids) {
    const w = sightWords(sightBetween(S, e, S.entities[id], { dm }), aim);
    if (w.length) out.set(id, w);
  }
  return out;
}

// #2449: a foe beside the shooter gives a ranged attack roll Disadvantage (SRD "Ranged Attacks in Close Combat"). The answer is `rollMode`'s own for this attack; only the words are made here. It is the
// shooter's trouble, whatever the target, so it is said once for an aim. A player is never told of a foe their hero cannot see: the question is put to their state without such creatures, and with no other
// foe there nothing is said. `atk`: the weapon attack armed; `sp`: the spell's content entry. '' for a melee attack, a spell with no ranged attack roll, or no foe beside.
export const CLOSE_WORDS = 'a foe within 5 ft of you: Disadvantage';
const shoots = (steps) => !!steps?.some((x) => x.attack === 'ranged');
const rangedSpell = (def, name) => (shoots(def.effects) || def.modes?.some((m) => shoots(m.effects)) ? { name, type: 'ranged', spell: true, range: [Infinity, Infinity] } : null);
export function closeWords(S, e, ids, { atk = null, sp = null, dm = false } = {}) {
  const shot = sp?.def ? rangedSpell(sp.def, sp.name) : atk?.type === 'ranged' ? atk : null;
  const id = ids.find((x) => S.entities[x]?.pos);
  if (!shot || !e?.pos || id === undefined) return '';
  let W = S;
  if (!dm) {
    const lit = sentState(S), unseen = (o) => o.id !== e.id && o.pos && hostile(o, e) && sees(lit, e, o).see === 'no';
    W = { ...lit, entities: Object.fromEntries(Object.entries(lit.entities).filter(([, o]) => !unseen(o))) };
  }
  try { return rollMode(W, W.entities[e.id], S.entities[id], shot).dis.includes('enemy within 5 ft') ? CLOSE_WORDS : ''; } catch { return ''; }       // a state that cannot be judged says nothing
}
