// The conditions of the SRD 5.2.1. Data only. Format: docs/specs/rules-expansion.md.
//
// `modifiers` is what the engine applies. `also` is the part of the condition the engine does
// not apply yet; when the condition is put on a creature the DM is shown it. `visible` says
// whether players can see the condition on a creature that is not theirs.
// `checked: true` means nobody has yet compared the entry against the SRD text.
export const conditions = [
  { id: "blinded", name: "Blinded", source: "SRD 5.2.1", visible: false, checked: true,
    modifiers: [{ on: "attack.roll", op: "disadvantage" }, { on: "attack.received", op: "advantage" }],
    also: "It cannot see, and fails any ability check that needs sight.",
    text: "Cannot see. Its attacks have Disadvantage and attacks against it have Advantage." },
  { id: "charmed", name: "Charmed", source: "SRD 5.2.1", visible: false, checked: true,
    modifiers: [],
    also: "It cannot attack whoever charmed it or target them with harmful abilities or magic, and the charmer has Advantage on checks to interact with it socially.",
    text: "Cannot harm the one who charmed it, who finds it easier to influence." },
  { id: "deafened", name: "Deafened", source: "SRD 5.2.1", visible: false, checked: true,
    modifiers: [],
    also: "It cannot hear, and fails any ability check that needs hearing.",
    text: "Cannot hear. The engine only records it: the DM has the creature fail any ability check that needs hearing." },
  { id: "exhaustion", name: "Exhaustion", source: "SRD 5.2.1", visible: false, checked: true, levels: 6,
    modifiers: [
      { on: "check", op: "add", value: { perLevel: -2 } }, { on: "attack.roll", op: "add", value: { perLevel: -2 } },
      { on: "save.str", op: "add", value: { perLevel: -2 } }, { on: "save.dex", op: "add", value: { perLevel: -2 } },
      { on: "save.con", op: "add", value: { perLevel: -2 } }, { on: "save.int", op: "add", value: { perLevel: -2 } },
      { on: "save.wis", op: "add", value: { perLevel: -2 } }, { on: "save.cha", op: "add", value: { perLevel: -2 } },
      { on: "save.death", op: "add", value: { perLevel: -2 } }, { on: "initiative", op: "add", value: { perLevel: -2 } },
      { on: "speed", op: "add", value: { perLevel: -5 } },
    ],
    also: "At level 6 the creature dies.",
    text: "Stacks in levels. Each level takes 2 from every d20 roll and 5 feet from Speed, and a Long Rest removes one level. The engine does not kill a creature that reaches level 6 (only suffocation does), so the DM does." },
  { id: "frightened", name: "Frightened", source: "SRD 5.2.1", visible: false, checked: true,
    modifiers: [],
    also: "While the source of its fear is within its line of sight it has Disadvantage on ability checks and attack rolls, and it cannot willingly move closer to that source.",
    text: "Afraid of something: worse at checks and attacks while the source is in line of sight, and unable to approach it. The engine only records it: the DM gives the creature Disadvantage on ability checks and attack rolls while it can see the source of its fear, and keeps it from moving closer to that source." },
  { id: "grappled", name: "Grappled", source: "SRD 5.2.1", visible: true, checked: true,
    modifiers: [{ on: "speed", op: "set", value: 0 }, { on: "attack.roll", op: "disadvantage", when: ["target.notGrappler"] }],
    // The Disadvantage below holds only for a hold the engine keeps (`holds`, docs/specs/grapple-shove.md): a Grappled condition
    // that names no grappler (the DM's, a monster action's) is the DM's to apply, as `also` says.
    also: "It has Disadvantage on attack rolls against anyone but its grappler. The grappler can drag or carry it, but each foot of that movement costs the grappler 1 extra foot unless the grappled creature is Tiny or two or more sizes smaller.",
    text: "Held. Speed is 0 and cannot rise, and it attacks at Disadvantage anyone but the grappler." },
  { id: "incapacitated", name: "Incapacitated", source: "SRD 5.2.1", visible: true, checked: true, incapacitated: true,
    modifiers: [{ on: "initiative", op: "disadvantage" }],
    also: "It cannot speak.",
    text: "Cannot take actions, Bonus Actions or Reactions." },
  { id: "invisible", name: "Invisible", source: "SRD 5.2.1", visible: false, checked: true,
    // SRD: "If a creature can somehow see you, you don't gain this benefit against that creature."
    modifiers: [{ on: "attack.roll", op: "advantage", when: ["attacker.unseen"] }, { on: "attack.received", op: "disadvantage", when: ["target.unseen"] }, { on: "initiative", op: "advantage" }],
    also: "It is not affected by any effect that needs its target to be seen, unless the effect's creator can somehow see it, and what it wears or carries is hidden too.",
    text: "Cannot be seen. Its attacks have Advantage and attacks against it have Disadvantage." },
  { id: "paralyzed", name: "Paralyzed", source: "SRD 5.2.1", visible: true, checked: true, includes: ["incapacitated"],
    modifiers: [
      { on: "speed", op: "set", value: 0 }, { on: "save.str", op: "autoFail" }, { on: "save.dex", op: "autoFail" },
      { on: "attack.received", op: "advantage" }, { on: "attack.received", op: "crit", when: ["within5"] },
    ],
    text: "Cannot move or act. Fails Strength and Dexterity saves. Attacks against it have Advantage, and hits from within 5 feet are critical." },
  { id: "petrified", name: "Petrified", source: "SRD 5.2.1", visible: true, checked: true, includes: ["incapacitated"],
    modifiers: [
      { on: "speed", op: "set", value: 0 }, { on: "save.str", op: "autoFail" }, { on: "save.dex", op: "autoFail" },
      { on: "attack.received", op: "advantage" }, { on: "damage.taken", op: "resist" },
    ],
    also: "It and the nonmagical objects it wears or carries become solid stone or similar, ten times as heavy. It stops ageing and has Immunity to the Poisoned condition.",
    text: "Turned to stone. Cannot move or act, fails Strength and Dexterity saves, and resists all damage." },
  { id: "poisoned", name: "Poisoned", source: "SRD 5.2.1", visible: false, checked: true,
    modifiers: [{ on: "attack.roll", op: "disadvantage" }, { on: "check", op: "disadvantage" }],
    text: "Disadvantage on attack rolls and ability checks." },
  { id: "prone", name: "Prone", source: "SRD 5.2.1", visible: true, checked: false,
    modifiers: [
      { on: "attack.roll", op: "disadvantage" },
      { on: "attack.received", op: "advantage", when: ["within5"] }, { on: "attack.received", op: "disadvantage", when: ["beyond5"] },
    ],
    text: "On the ground. Its attacks have Disadvantage. Attacks from within 5 feet have Advantage against it and others have Disadvantage. Standing up costs half its Speed." },
  { id: "restrained", name: "Restrained", source: "SRD 5.2.1", visible: true, checked: true,
    modifiers: [
      { on: "speed", op: "set", value: 0 }, { on: "attack.roll", op: "disadvantage" },
      { on: "attack.received", op: "advantage" }, { on: "save.dex", op: "disadvantage" },
    ],
    text: "Bound. Speed is 0, its attacks and Dexterity saves have Disadvantage, and attacks against it have Advantage." },
  { id: "stunned", name: "Stunned", source: "SRD 5.2.1", visible: true, checked: true, includes: ["incapacitated"],
    modifiers: [{ on: "save.str", op: "autoFail" }, { on: "save.dex", op: "autoFail" }, { on: "attack.received", op: "advantage" }],
    text: "Cannot act. Fails Strength and Dexterity saves, and attacks against it have Advantage." },
  { id: "unconscious", name: "Unconscious", source: "SRD 5.2.1", visible: true, checked: true, includes: ["incapacitated", "prone"],
    modifiers: [
      { on: "speed", op: "set", value: 0 }, { on: "save.str", op: "autoFail" }, { on: "save.dex", op: "autoFail" },
      { on: "attack.received", op: "advantage" }, { on: "attack.received", op: "crit", when: ["within5"] },
    ],
    also: "It drops whatever it is holding and is unaware of its surroundings. When the condition ends it stays Prone.",
    text: "Out cold and on the ground. Cannot move or act, fails Strength and Dexterity saves. Attacks against it have Advantage, and hits from within 5 feet are critical." },
];
