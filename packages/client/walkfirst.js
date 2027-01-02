// #2455: a walk that says which way it goes. Found in play: on a floor of hidden pressure plates a tap on a far hex let the game choose the way. Outside a fight, a tap that would walk a hero more than
// one space draws the way first, and the same hex tapped again walks it; one space is still one tap. Each device can turn it off (Setup, "Show the way before a long walk"). In a fight nothing changes.
// Pure (Node tests it): the way is the engine's own `moveOptions`, asked as `move` asks it outside a fight, on what this screen was sent.
import { key as cellKey, col as cellCol, pathTo } from './shared/grid.js';
import { moveOptions, hostile } from './shared/engine.js';

export const WALK_FIRST_PREF = 'hextable.walkFirst';

// The way a move of `e` to `to` would take: { way: [cell keys, from where it stands to where it stops], feet }, or null where there is nothing to show first: a fight, a creature not of the party, a walk of
// one space, or a place it cannot stop on (the engine answers that tap itself). `move` lays a party's way as if a hidden foe were not there; a player is sent none, and the DM's copy is read the same way.
export function walkWay(S, e, to) {
  if (!S?.map || S.encounter || e?.side !== 'party' || !e.pos || !to) return null;
  const unseen = Object.values(S.entities).filter((o) => o.hidden && o.id !== e.id && hostile(o, e));
  const st = unseen.length ? { ...S, entities: Object.fromEntries(Object.entries(S.entities).filter(([, o]) => !unseen.includes(o))) } : S;
  let reach; try { reach = moveOptions(st, e, { dive: true, through: true }); } catch { return null; }
  const at = to.z === undefined ? [...reach].filter(([, v]) => v.canStop && cellCol(v.h) === cellCol(to)).sort((a, b) => Math.abs(a[1].h.z - e.pos.z) - Math.abs(b[1].h.z - e.pos.z))[0]?.[0] : cellKey(to);
  const node = reach.get(at);
  if (!node?.canStop) return null;
  const path = pathTo(reach, at);
  return path.length > 1 ? { way: [cellKey(e.pos), ...path.map(cellKey)], feet: node.cost } : null;
}

// What the first tap says. `who`: the hero's name, for a screen that moves more than one (the DM's); `tail`: what does it, or '' where the caller says that itself.
export const walkWords = (feet, who = '', tail = 'Tap again to walk.') => `${who ? `${who}: ` : ''}${Math.round(feet)} ft by the way drawn.${tail ? ` ${tail}` : ''}`;
