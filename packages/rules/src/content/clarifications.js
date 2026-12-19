// Clarifications for the spell card: what people look up about a spell and the entry does not say. Data only, as the pack files are: no imports, no functions.
//
// THIS IS NOT SRD TEXT AND NOT RULES. The SRD entry in srd52/ and the engine decide what a spell does; nothing in this file changes either, and no engine code reads it.
// The spell card (packages/client/spellcard.js) shows these lines under "Clarifications", each with its label, so a reader can tell a ruling from a habit:
//   official  the publisher answers it in its Sage Advice Compendium            card label: "Official ruling"
//   common    readers agree on it, nobody has ruled                             card label: "Common reading, not a rule"
//   open      readers differ, the text does not settle it: the DM decides       card label: "Tables differ, the DM decides"
// A common reading is never shown as a rule. Every text is our own words, one or two plain sentences, at most 240 letters; at most 6 lines to a spell.
// A line that the SRD text contradicts, or that only repeats the entry, does not belong here. `lintClarifications` (schema.js) refuses an unknown spell id or `by`,
// an empty or over-long text and a seventh line; `npm run content` and packages/rules/test/clarifications.test.js run it.
// Design: docs/specs/spells-on-the-sheet.md, "Clarifications on the spell card".
export const CLARIFICATIONS = {
  'guardian-of-faith': [
    { by: 'official', text: 'Only damage the guardian actually deals counts toward its 60. What a successful save halves, or a Resistance removes, is not counted.' },
    { by: 'open', text: 'The text does not say whether the guardian gives cover to anyone.' },
  ],
  'sanctuary': [
    { by: 'official', text: 'Grappling or shoving does not end it. A grapple and a shove are saving throws, not attack rolls and not damage; only an attack roll, a cast spell or damage dealt ends the ward.' },
  ],
  'globe-of-invulnerability': [
    { by: 'official', text: 'Dispel Magic can end the barrier itself. It does not undo the effects of spells that were already running inside it.' },
  ],
  'flame-blade': [
    { by: 'common', text: 'The blade makes a melee spell attack, not a weapon attack, so features that need a weapon, such as Sneak Attack, do not apply to it.' },
    { by: 'common', text: 'A Sorcerer with Innate Sorcery active has Advantage on the blade’s attack roll, as on any attack roll of a Sorcerer spell.' },
  ],
  'heat-metal': [
    { by: 'open', text: 'Read literally, the text gives Disadvantage to any holder that does not drop the object, even one that saved. Some readers give it only after a failed save.' },
  ],
  'spike-growth': [
    { by: 'open', text: 'Readers differ on whether a creature that flies or jumps across the area is hurt. The text hurts a creature that moves into or within it and says nothing of height.' },
  ],
  'wall-of-fire': [
    { by: 'open', text: 'Readers differ on a creature that is pushed into the wall or that leaves it. The text damages one that first enters on a turn, or ends a turn in the wall or within 10 feet of the hot side.' },
  ],
  'blade-barrier': [
    { by: 'open', text: 'Readers differ on whether the Three-Quarters Cover works from both sides of the wall. The text names no side.' },
    { by: 'open', text: 'Readers differ on how often a creature that stays in the wall saves. The text asks for a save when it appears, when a creature enters or ends its turn there, once per turn.' },
  ],
  'command': [
    { by: 'common', text: 'Readers agree the 2024 wording has no shared-language requirement and no exception for Undead.' },
    { by: 'open', text: 'The text does not say whether a target made to Approach or Flee avoids a known hazard or provokes an Opportunity Attack. The DM decides.' },
  ],
  'silence': [
    { by: 'common', text: 'The sphere stays at the point where it was placed. It does not follow a creature or object that moves away from it.' },
    { by: 'open', text: 'Readers differ on a sphere placed on a moving ship or wagon. The text names only a point, so the DM decides whether it travels.' },
  ],
  'see-invisibility': [
    { by: 'open', text: 'Readers differ on whether a creature that is hidden as well as Invisible is found at once. The spell shows Invisible creatures as if visible and does not mention hiding.' },
  ],
  'freedom-of-movement': [
    { by: 'open', text: 'Readers differ on what counts as a magical effect, for example a monster’s paralysing touch. The spell stops only spells and other magical effects. The DM decides.' },
  ],
  'antilife-shell': [
    { by: 'open', text: 'Readers differ on what “forced to pass through the barrier” covers when the caster moves. The spell does not push creatures aside. The DM decides.' },
  ],
  'dispel-evil-and-good': [
    { by: 'open', text: 'Readers differ on where Dismissal sends an Undead or Fey creature that is not on its home plane. The wording is loose, so the DM decides.' },
  ],
  'confusion': [
    { by: 'common', text: 'On a 9 or 10 the creature chooses its own behavior, but it still cannot take Bonus Actions or Reactions that turn.' },
    { by: 'common', text: 'Damage does not end it. Only a successful save at the end of the creature’s turn does.' },
  ],
  'detect-magic': [
    { by: 'open', text: 'Readers differ on whether a spellcaster with no effect running shows an aura. The text speaks of the magic a creature or object bears. The DM decides.' },
  ],
  'arcane-eye': [
    { by: 'common', text: 'A caster who is Blinded can still use what the eye sees, since the eye’s sight is not the caster’s.' },
    { by: 'open', text: 'Readers differ on how far from the caster the eye may travel. The text limits only its move of 30 feet per Bonus Action and the hour of Concentration.' },
  ],
  'stone-shape': [
    { by: 'open', text: 'Readers differ on reshaping a creature turned to stone by Flesh to Stone. The spell works on a stone object, with no finer detail than two hinges and a latch.' },
  ],
  'control-water': [
    { by: 'common', text: 'The wave carries Huge or smaller vehicles in its path. The text pushes no creature by itself, though those aboard travel with their vehicle.' },
  ],
  'jump': [
    { by: 'open', text: 'Readers differ on whether the jump adds to another jump the creature already has. The text allows one jump of up to 30 feet per turn, for 10 feet of movement.' },
  ],
  'teleport': [
    { by: 'common', text: 'Knowing where a paired or tracked item lies does not make that place known. The table asks how well the caster knows the place itself, though a description of it may count.' },
  ],
  'greater-restoration': [
    { by: 'common', text: 'It does not list disease, poison, Blinded or Deafened. Lesser Restoration ends Blinded, Deafened and Poisoned. Some tables allow more.' },
  ],
};
