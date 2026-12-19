// #1900: a healer who cannot see the fallen friend (in the dark, Blinded) is told by the engine only "Sanator can't see Ventus: Healing Word needs a creature the caster can see." The refusal stays the engine's words; this adds what would
// do, only from what the player's own sheet and view hold: a healing spell of the caster's that works by touch, with its name ("Cure Wounds works by touch."), else "Bring a light." where the dark is the reason (the table's sight
// rule is light and the caster is not Blinded). Nothing from the engine's state the player is not sent. Pure: `spells` is the content's table by id (`SPELLS[id].def`).
export const SIGHT_REFUSAL = /^(.+?) can't see (.+?): (.+?) needs a creature the caster can see\.$/;
export function touchHealers(e, spells) {
  return (e?.spells ?? []).map((id) => spells[id]).filter((sp) => sp && sp.def?.range === 'touch' && (sp.def.effects ?? []).some((x) => x && 'heal' in x) && sp.def.target?.creature && sp.def.target.creature.see !== true).map((sp) => sp.name);
}
const join = (n) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`);
export function sightHelp(msg, { e, S, spells }) {
  const m = SIGHT_REFUSAL.exec(String(msg ?? ''));
  if (!m || !e || m[1] !== e.name) return msg;
  const touch = touchHealers(e, spells).filter((n) => n !== m[3]);
  if (touch.length) return `${msg} ${join(touch)} ${touch.length === 1 ? 'works' : 'work'} by touch.`;
  if (S?.settings?.sight === 'light' && !e.cond?.blinded) return `${msg} Bring a light.`;
  return msg;
}
