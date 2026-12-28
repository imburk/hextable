// A move that leaves a foe's reach can draw an Opportunity Attack (#1750, V103 playtest: no warning before it). Pure: it reads a game state and a way and says who might; the engine alone decides
// (movement.js `threatsAt` and the creature's standing instruction), so this is a preview, worded "can".
// It counts as the engine does where the screen holds the facts: a foe that is hostile, up, still has its Reaction (as far as the screen is told), has a melee attack (or one the screen is not sent: #2247), is within a hex of the step the mover leaves, with nothing in the way,
// and a step that ends outside that hex. It does not know who the foe sees, or what its standing instruction says; a creature the screen was not sent is not counted.
import { gridOf } from './shared/grid.js';
import { gap, footprint } from './shared/space.js';
import { hostile, inFight, up, clear, opportunityAttack } from './shared/engine.js';
import { canReact } from './shared/reactions.js';
import { modifiers } from './shared/modifiers.js';

// #2247: a player is sent nothing of what a foe they only see attacks with (view-seen.js `seenRecord`: no `maxHp`, `actions` or `attacks`), so such a foe counts as one that can. Where the screen holds them it is judged as the engine lists them.
const mayStrike = (o, S) => (o.maxHp === undefined && !o.actions && !o.attacks ? !modifiers(S, o, 'opportunity').autoFail : !!opportunityAttack(o, S));

// `way`: the cells the mover passes, from where it stands to where it ends (`[e.pos, ...path]`). Returns the foes (their entities) that may take an Opportunity Attack, nearest first to the start.
export function provokers(S, e, way) {
  if (!S?.encounter || !e?.pos || !Array.isArray(way) || way.length < 2) return [];
  if (e.cond?.disengaged || e.bond?.thing) return [];
  const G = gridOf(S.map), near = (o, at) => { for (const a of footprint(o, o.pos, G)) for (const b of footprint(e, at, G)) if (gap(S, a, b) <= 1) return true; return false; };
  const out = [];
  for (const o of Object.values(S.entities)) {
    if (o.id === e.id || !o.pos || o.dead || o.hidden || !up(o) || !hostile(o, e) || !inFight(S, o.id) || !canReact(o) || !mayStrike(o, S)) continue;
    for (let i = 1; i < way.length; i++) {
      if (near(o, way[i - 1]) && !near(o, way[i]) && clear(S, o.pos, way[i - 1])) { out.push(o); break; }
    }
  }
  return out;
}
