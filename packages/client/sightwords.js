import { sees } from './shared/sight.js';
// #1900: a healer who cannot see the fallen friend (in the dark, Blinded) is told by the engine only "Sanator can't see Ventus: Healing Word needs a creature the caster can see." The refusal stays the engine's words; this adds what would
// do, only from what the player's own sheet and view hold: a healing spell of the caster's that works by touch, with its name ("Cure Wounds works by touch."), and "Bring a light." where the dark is the reason (the table's sight
// rule is light and the caster is not Blinded). Nothing from the engine's state the player is not sent. Pure: `spells` is the content's table by id (`SPELLS[id].def`).
// #2272: the dark stops a creature's sight under every sight rule, so the light is said at every table. Under `light` as before. Under `rooms` and `los` the DM's state holds the light, and the engine's own
// `sees` says whether the dark is the reason; a player's view carries no light there (view-map.js), so the player is told it as an "if". Never where a magical Darkness, which no torch lights, or a fog is up.
export const SIGHT_REFUSAL = /^(.+?) can't see (.+?): (.+?) needs a creature the caster can see\.$/;
// #2254: in a fight only a spell cast with an action, a Bonus Action or a Reaction is any help (Regenerate takes a minute), and where the dark is the reason the light is named beside the touch spell, not only without one.
// `dm`: the viewer has "Give a torch" (DM tools), so the DM is told that. A light is no help against an Invisible target (read off the view the screen already holds).
const IN_FIGHT = new Set(['action', 'bonus', 'reaction']);
export function touchHealers(e, spells, fight = false) {
  return (e?.spells ?? []).map((id) => spells[id]).filter((sp) => sp && sp.def?.range === 'touch' && (!fight || IN_FIGHT.has(sp.def.time)) && (sp.def.effects ?? []).some((x) => x && 'heal' in x) && sp.def.target?.creature && sp.def.target.creature.see !== true).map((sp) => sp.name);
}
const join = (n) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`);
export function sightHelp(msg, { e, S, spells, dm = false }) {
  const m = SIGHT_REFUSAL.exec(String(msg ?? ''));
  if (!m || !e || m[1] !== e.name) return msg;
  const out = [msg], touch = touchHealers(e, spells, !!S?.encounter).filter((n) => n !== m[3]);
  if (touch.length) out.push(`${join(touch)} ${touch.length === 1 ? 'works' : 'work'} by touch.`);
  const them = Object.values(S?.entities ?? {}).find((x) => x.name === m[2]), byLight = S?.settings?.sight === 'light';
  if (!e.cond?.blinded && !them?.cond?.invisible && !(S?.effects ?? []).some((fx) => fx.terrain?.dark || fx.terrain?.obscured)) {
    const torch = `Give ${e.light ? m[2] : e.name} a torch (DM tools).`;       // a caster who has a light already: it is the target that stands in the dark
    if (byLight) out.push(dm ? torch : 'Bring a light.');
    else if (!dm) out.push('If it is dark where they are, bring a light.');
    else if (S?.map && them?.pos && sees(S, e, them).why === 'dark') out.push(torch);
  }
  return out.join(' ');
}
