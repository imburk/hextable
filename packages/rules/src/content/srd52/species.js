// The nine species of the SRD 5.2.1 "Character Origins" chapter ("Species Descriptions", reference/srd52/srd52-flow.txt
// 19607-19993). Data only (format: content/schema.js, lintSpecies; design: docs/specs/species.md). Each was compared with the
// SRD text field by field: creature type, size, Speed, every trait, its level, its uses and recharge, and every number.
// `text` is a short description, not the SRD wording.
//
//   type      always humanoid in the SRD
//   sizes     the sizes a sheet may pick from (the first when it names none)
//   speed     feet
//   ability   the abilities the species' spells may use, chosen once on the sheet (Elf, Gnome, Tiefling)
//   features  class-shaped features, by character level (`level`), with uses, grants and options as a class feature's
//   lineage   the one choice that brings features of its own (Draconic Ancestry, Elven Lineage, Gnomish Lineage,
//             Giant Ancestry, Fiendish Legacy)
//
// What the vocabulary cannot say yet is a `manual` feature whose text tells the DM what to apply. Where the trait has
// uses, the feature keeps them, so using it spends one (and, for a Bonus Action, the Bonus Action) and tells the DM.
// Played since SP3: species spells (`innate`, S2: known outside every class's count, cast with the sheet's `species.ability`;
// a level 3 or 5 spell's casting without a slot is its feature's `freeCast` and uses), a skill from a short list (S3) and the
// Origin feat place (`feat: "origin"`, S4).
// Played since SP4: Breath Weapon (a mode aimed by a target of its own, S5, in place of one attack of the Attack action,
// `inAttack`, S6), Relentless Endurance (`relentless: { hp }` on a feature with uses, S7) and Draconic Flight (a Fly Speed
// of `{ speed: 1 }`, the creature's own Speed, S8).
// Played since SP5: the Giant Ancestry riders on a hit that deals damage (`after: "damagingHit"`, S9: Fire's Burn, Frost's
// Chill, Hill's Tumble) and its Reactions to damage (`reaction: { on: "damaged", cut | within and effects }`, S10: Stone's
// Endurance, Storm's Thunder), each by standing instruction and for a use.
// Played since SP6: Luck (`lucky`, S11: a 1 on the d20 of a D20 Test is rolled again) and Halfling Nimbleness (`nimble`,
// S12: through a larger creature's space, never stopping there). Every amendment of docs/specs/species.md is built; what
// is still `manual` has its reason in its text (the spec's Decision 4, last paragraph).
export const species = [
  // ---------- Dragonborn (19608-19698) ----------
  {
    id: "dragonborn", name: "Dragonborn", source: "SRD 5.2.1", checked: true, tier: "auto", type: "humanoid", sizes: ["medium"], speed: 30,
    text: "Descendants of dragons, with a breath weapon, a resistance and later spectral wings of their ancestor's kind.",
    features: [
      { id: "darkvision", name: "Darkvision", level: 1, tier: "auto", checked: true, text: "You see in the dark out to 60 feet.", grants: { senses: { darkvision: 60 } } },
      { id: "draconic-flight", name: "Draconic Flight", level: 5, tier: "auto", checked: true,
        text: "Once per Long Rest, as a Bonus Action, spectral wings give you a Fly Speed equal to your Speed for 10 minutes, until you retract them (no action: end the effect) or until you have the Incapacitated condition.",
        uses: { max: 1, recharge: "long" },
        grants: { action: { time: "bonus", target: { self: true }, cost: { resource: "draconic-flight" }, duration: "10 minutes", endsWhenIncapacitated: true,
          effects: [{ modifier: { on: "speed.fly", op: "set", value: { speed: 1 } } }] } } },
    ],
    lineage: { name: "Draconic Ancestry", options: [
      { id: "black", name: "Black", text: "A black dragon ancestor: Acid.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Acid)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Acid damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "acid" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "acid" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Acid)", level: 1, tier: "auto", checked: true, text: "Resistance to Acid damage.", grants: { resist: ["acid"] } }] },
      { id: "blue", name: "Blue", text: "A blue dragon ancestor: Lightning.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Lightning)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Lightning damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "lightning" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "lightning" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Lightning)", level: 1, tier: "auto", checked: true, text: "Resistance to Lightning damage.", grants: { resist: ["lightning"] } }] },
      { id: "brass", name: "Brass", text: "A brass dragon ancestor: Fire.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Fire)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Fire damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "fire" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "fire" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Fire)", level: 1, tier: "auto", checked: true, text: "Resistance to Fire damage.", grants: { resist: ["fire"] } }] },
      { id: "bronze", name: "Bronze", text: "A bronze dragon ancestor: Lightning.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Lightning)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Lightning damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "lightning" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "lightning" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Lightning)", level: 1, tier: "auto", checked: true, text: "Resistance to Lightning damage.", grants: { resist: ["lightning"] } }] },
      { id: "copper", name: "Copper", text: "A copper dragon ancestor: Acid.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Acid)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Acid damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "acid" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "acid" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Acid)", level: 1, tier: "auto", checked: true, text: "Resistance to Acid damage.", grants: { resist: ["acid"] } }] },
      { id: "gold", name: "Gold", text: "A gold dragon ancestor: Fire.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Fire)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Fire damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "fire" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "fire" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Fire)", level: 1, tier: "auto", checked: true, text: "Resistance to Fire damage.", grants: { resist: ["fire"] } }] },
      { id: "green", name: "Green", text: "A green dragon ancestor: Poison.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Poison)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Poison damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "poison" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "poison" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Poison)", level: 1, tier: "auto", checked: true, text: "Resistance to Poison damage.", grants: { resist: ["poison"] } }] },
      { id: "red", name: "Red", text: "A red dragon ancestor: Fire.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Fire)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Fire damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "fire" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "fire" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Fire)", level: 1, tier: "auto", checked: true, text: "Resistance to Fire damage.", grants: { resist: ["fire"] } }] },
      { id: "silver", name: "Silver", text: "A silver dragon ancestor: Cold.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Cold)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Cold damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "cold" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "cold" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Cold)", level: 1, tier: "auto", checked: true, text: "Resistance to Cold damage.", grants: { resist: ["cold"] } }] },
      { id: "white", name: "White", text: "A white dragon ancestor: Cold.", features: [
        { id: "breath-weapon", name: "Breath Weapon (Cold)", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "In place of one attack of the Attack action on your turn, exhale a 15-foot Cone or a 30-foot Line 5 feet wide (chosen each time): each creature there makes a Dexterity save (DC 8 + Constitution modifier + Proficiency Bonus), taking 1d10 Cold damage on a failure and half on a success; 2d10 from character level 5, 3d10 from 11, 4d10 from 17. Uses equal to your Proficiency Bonus, all back on a Long Rest.",
          grants: { action: { time: "action", inAttack: true, cost: { resource: "breath-weapon" }, target: { area: { shape: "cone", size: 15 } }, modes: [
            { id: "cone", name: "15-foot Cone", effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "cold" }] }] },
            { id: "line", name: "30-foot Line", target: { area: { shape: "line", size: 30, width: 5 } }, effects: [{ save: "dex", dc: "con", half: true, onFail: [{ damage: { byLevel: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } }, type: "cold" }] }] }] } } },
        { id: "damage-resistance", name: "Damage Resistance (Cold)", level: 1, tier: "auto", checked: true, text: "Resistance to Cold damage.", grants: { resist: ["cold"] } }] },
    ] },
  },
  // ---------- Dwarf (19699-19719) ----------
  {
    id: "dwarf", name: "Dwarf", source: "SRD 5.2.1", checked: true, tier: "manual", type: "humanoid", sizes: ["medium"], speed: 30,
    text: "Hardy folk of stone and forge: long sight in the dark, a body that shrugs off poison, and a feel for the stone.",
    features: [
      { id: "darkvision", name: "Darkvision", level: 1, tier: "auto", checked: true, text: "You see in the dark out to 120 feet.", grants: { senses: { darkvision: 120 } } },
      { id: "dwarven-resilience", name: "Dwarven Resilience", level: 1, tier: "auto", checked: true, text: "Resistance to Poison damage, and Advantage on saves to avoid or end the Poisoned condition.",
        grants: { resist: ["poison"], modifiers: [{ on: "save", op: "advantage", scope: { condition: "poisoned" } }] } },
      { id: "dwarven-toughness", name: "Dwarven Toughness", level: 1, tier: "auto", checked: true, text: "Your Hit Point maximum is 1 higher for each character level.", grants: { hp: { perLevel: 1 } } },
      { id: "stonecunning", name: "Stonecunning", level: 1, tier: "manual", checked: true,
        text: "As a Bonus Action, gain Tremorsense out to 60 feet for 10 minutes, usable only while on or touching stone (natural or worked). Uses equal to your Proficiency Bonus, all back on a Long Rest. Using it spends the Bonus Action and a use; the engine does not use Tremorsense in what a creature perceives, so the DM applies it.",
        uses: { max: { prof: 1 }, recharge: "long" },
        grants: { action: { time: "bonus", target: { self: true }, cost: { resource: "stonecunning" },
          effects: [{ manual: "Stonecunning: the creature has Tremorsense out to 60 feet for 10 minutes while it is on or touching stone. The engine does not use Tremorsense; the DM tells it what it senses." }] } } },
    ],
  },
  // ---------- Elf (19720-19788) ----------
  {
    id: "elf", name: "Elf", source: "SRD 5.2.1", checked: true, tier: "assist", type: "humanoid", sizes: ["medium"], speed: 30, ability: ["int", "wis", "cha"],
    text: "Long-lived people touched by the Feywild, of one of three lineages, each with its own magic.",
    features: [
      { id: "darkvision", name: "Darkvision", level: 1, tier: "auto", checked: true, text: "You see in the dark out to 60 feet.", grants: { senses: { darkvision: 60 } } },
      { id: "fey-ancestry", name: "Fey Ancestry", level: 1, tier: "auto", checked: true, text: "Advantage on saves to avoid or end the Charmed condition.",
        grants: { modifiers: [{ on: "save", op: "advantage", scope: { condition: "charmed" } }] } },
      { id: "keen-senses", name: "Keen Senses", level: 1, tier: "auto", checked: true, text: "Proficiency in one of Insight, Perception or Survival, chosen on the sheet.",
        grants: { skills: { n: 1, from: ["insight", "perception", "survival"] } } },
      { id: "trance", name: "Trance", level: 1, tier: "assist", checked: true,
        text: "You don't need sleep and magic can't put you to sleep: you succeed on a saving throw against magic that would put you to sleep (the Sleep spell, a Symbol of Sleep) without rolling. A Long Rest can be finished in 4 hours of trance, during which you stay conscious; the engine does not track sleep or the length of a rest, so the DM applies that.",
        grants: { modifiers: [{ on: "save", op: "autoSucceed", scope: { sleep: true } }] } },
    ],
    lineage: { name: "Elven Lineage", options: [
      { id: "drow", name: "Drow", text: "Darkvision out to 120 feet and Dancing Lights; Faerie Fire at level 3 and Darkness at level 5.", features: [
        { id: "superior-darkvision", name: "Drow Darkvision", level: 1, tier: "auto", checked: true, text: "Your Darkvision reaches 120 feet.", grants: { senses: { darkvision: 120 } } },
        { id: "dancing-lights", name: "Dancing Lights", level: 1, tier: "auto", checked: true, text: "You know the Dancing Lights cantrip, cast with the ability chosen for your lineage.",
          grants: { innate: { spells: ["dancing-lights"] } } },
        { id: "faerie-fire", name: "Faerie Fire", level: 3, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Faerie Fire prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["faerie-fire"] }, freeCast: { spells: ["faerie-fire"] } } },
        { id: "darkness", name: "Darkness", level: 5, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Darkness prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["darkness"] }, freeCast: { spells: ["darkness"] } } }] },
      { id: "high-elf", name: "High Elf", text: "Prestidigitation, which may be swapped on a Long Rest; Detect Magic at level 3 and Misty Step at level 5.", features: [
        { id: "prestidigitation", name: "Prestidigitation", level: 1, tier: "assist", checked: true,
          text: "You know the Prestidigitation cantrip, cast with the ability chosen for your lineage; when you finish a Long Rest you may replace it with another cantrip of the Wizard list. The engine gives the cantrip the sheet names (Prestidigitation until it names another) but does not change the pick on a rest: the player says which cantrip, and the DM sets it on the sheet.",
          grants: { innate: { spells: ["prestidigitation"], pick: { list: "wizard", level: 0, n: 1 } } } },
        { id: "detect-magic", name: "Detect Magic", level: 3, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Detect Magic prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["detect-magic"] }, freeCast: { spells: ["detect-magic"] } } },
        { id: "misty-step", name: "Misty Step", level: 5, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Misty Step prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["misty-step"] }, freeCast: { spells: ["misty-step"] } } }] },
      { id: "wood-elf", name: "Wood Elf", text: "Speed 35 feet and Druidcraft; Longstrider at level 3 and Pass without Trace at level 5.", features: [
        { id: "fleet", name: "Wood Elf Speed", level: 1, tier: "auto", checked: true, text: "Your Speed is 35 feet.", grants: { speed: { add: 5 } } },
        { id: "druidcraft", name: "Druidcraft", level: 1, tier: "auto", checked: true, text: "You know the Druidcraft cantrip, cast with the ability chosen for your lineage.",
          grants: { innate: { spells: ["druidcraft"] } } },
        { id: "longstrider", name: "Longstrider", level: 3, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Longstrider prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["longstrider"] }, freeCast: { spells: ["longstrider"] } } },
        { id: "pass-without-trace", name: "Pass without Trace", level: 5, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Pass without Trace prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["pass-without-trace"] }, freeCast: { spells: ["pass-without-trace"] } } }] },
    ] },
  },
  // ---------- Gnome (19789-19831) ----------
  {
    id: "gnome", name: "Gnome", source: "SRD 5.2.1", checked: true, tier: "manual", type: "humanoid", sizes: ["small"], speed: 30, ability: ["int", "wis", "cha"],
    text: "Small, quick-witted folk with a knack for illusion or for tinkering.",
    features: [
      { id: "darkvision", name: "Darkvision", level: 1, tier: "auto", checked: true, text: "You see in the dark out to 60 feet.", grants: { senses: { darkvision: 60 } } },
      { id: "gnomish-cunning", name: "Gnomish Cunning", level: 1, tier: "auto", checked: true, text: "Advantage on Intelligence, Wisdom and Charisma saves.",
        grants: { modifiers: [{ on: "save.int", op: "advantage" }, { on: "save.wis", op: "advantage" }, { on: "save.cha", op: "advantage" }] } },
    ],
    lineage: { name: "Gnomish Lineage", options: [
      { id: "forest-gnome", name: "Forest Gnome", text: "Minor Illusion, and Speak with Animals always prepared.", features: [
        { id: "minor-illusion", name: "Minor Illusion", level: 1, tier: "auto", checked: true, text: "You know the Minor Illusion cantrip, cast with the ability chosen for your lineage.",
          grants: { innate: { spells: ["minor-illusion"] } } },
        { id: "speak-with-animals", name: "Speak with Animals", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "You always have Speak with Animals prepared, cast with your lineage's ability: without a spell slot a number of times equal to your Proficiency Bonus (all back on a Long Rest), or with any spell slot.",
          grants: { innate: { spells: ["speak-with-animals"] }, freeCast: { spells: ["speak-with-animals"] } } }] },
      { id: "rock-gnome", name: "Rock Gnome", text: "Mending and Prestidigitation, and small clockwork devices.", features: [
        { id: "cantrips", name: "Mending and Prestidigitation", level: 1, tier: "auto", checked: true, text: "You know the Mending and Prestidigitation cantrips, cast with the ability chosen for your lineage.",
          grants: { innate: { spells: ["mending", "prestidigitation"] } } },
        { id: "clockwork-device", name: "Clockwork Devices", level: 1, tier: "manual", checked: true,
          text: "Spending 10 minutes casting Prestidigitation, you build a Tiny clockwork device (AC 5, 1 HP) that makes one Prestidigitation effect, picked when it is built (one choice within that effect), whenever a creature touches it as a Bonus Action. At most three exist at a time; each falls apart after 8 hours, or when you take it apart with a touch as a Utilize action. The engine does not make these devices; the DM keeps track of them." }] },
    ] },
  },
  // ---------- Goliath (19832-19880) ----------
  {
    id: "goliath", name: "Goliath", source: "SRD 5.2.1", checked: true, tier: "manual", type: "humanoid", sizes: ["medium"], speed: 35,
    text: "Towering descendants of giants, with a boon of their giant forebear and, later, a giant's size.",
    features: [
      { id: "large-form", name: "Large Form", level: 5, tier: "assist", checked: true, uses: { max: 1, recharge: "long" },
        text: "Once per Long Rest, as a Bonus Action, if there is room, you become Large for 10 minutes or until you end it (no action): Advantage on Strength checks and 10 feet more Speed. The engine gives the Advantage and the Speed for 10 minutes but does not change a size, so the DM makes you Large and checks the room.",
        grants: { action: { time: "bonus", target: { self: true }, cost: { resource: "large-form" }, duration: "10 minutes",
          effects: [
            { modifier: { on: "check", op: "advantage", scope: { ability: "str" } } },
            { modifier: { on: "speed", op: "add", value: 10 } },
            { manual: "Large Form: the creature becomes Large if it is in a big enough space (it may not use the trait otherwise). The engine does not change a creature's size; the DM does, and sets it back when the effect ends." }] } } },
      { id: "powerful-build", name: "Powerful Build", level: 1, tier: "auto", checked: true,
        text: "Advantage on ability checks to end the Grappled condition, and you count as one size larger for your carrying capacity. The engine gives the Advantage on a check to escape a grapple, and counts the size where the table uses Encumbrance.",
        grants: { modifiers: [{ on: "check", op: "advantage", when: ["check.escape"] }, { on: "carry", op: "add", value: 1 }] } },
    ],
    lineage: { name: "Giant Ancestry", options: [
      { id: "cloud", name: "Cloud's Jaunt (Cloud Giant)", text: "Teleport a short way as a Bonus Action.", features: [
        { id: "clouds-jaunt", name: "Cloud's Jaunt", level: 1, tier: "manual", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "As a Bonus Action, teleport up to 30 feet to an unoccupied space you can see. Uses equal to your Proficiency Bonus, all back on a Long Rest. Using it spends the Bonus Action and a use; the engine cannot take a destination for a species' teleport yet, so the DM moves you.",
          grants: { action: { time: "bonus", target: { self: true }, cost: { resource: "clouds-jaunt" },
            effects: [{ manual: "Cloud's Jaunt: the creature teleports up to 30 feet to an unoccupied space it can see. The DM moves it." }] } } }] },
      { id: "fire", name: "Fire's Burn (Fire Giant)", text: "Fire damage added to a damaging hit.", features: [
        { id: "fires-burn", name: "Fire's Burn", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "When you hit a target with an attack roll and deal damage to it, you also deal it 1d10 Fire damage. Uses equal to your Proficiency Bonus, all back on a Long Rest. Set by standing instruction (never until you set it to always): then each such hit in a fight spends a use, while uses last.",
          grants: { action: { time: "free", after: "damagingHit", target: { creature: {} }, effects: [{ damage: "1d10", type: "fire" }] } } }] },
      { id: "frost", name: "Frost's Chill (Frost Giant)", text: "Cold damage and a slowed target on a damaging hit.", features: [
        { id: "frosts-chill", name: "Frost's Chill", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "When you hit a target with an attack roll and deal damage to it, you also deal it 1d6 Cold damage, and its Speed is 10 feet lower until the start of your next turn. Uses equal to your Proficiency Bonus, all back on a Long Rest. Set by standing instruction (never until you set it to always): then each such hit in a fight spends a use, while uses last.",
          grants: { action: { time: "free", after: "damagingHit", target: { creature: {} },
            effects: [{ damage: "1d6", type: "cold" }, { modifier: { on: "speed", op: "add", value: -10 }, ends: { on: "turnStart", of: "source" } }] } } }] },
      { id: "hill", name: "Hill's Tumble (Hill Giant)", text: "A damaging hit knocks a Large or smaller creature Prone.", features: [
        { id: "hills-tumble", name: "Hill's Tumble", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "When you hit a Large or smaller creature with an attack roll and deal damage to it, it has the Prone condition. Uses equal to your Proficiency Bonus, all back on a Long Rest. Set by standing instruction (never until you set it to always): then each such hit in a fight spends a use, while uses last.",
          grants: { action: { time: "free", after: "damagingHit", largest: "large", target: { creature: {} }, effects: [{ condition: "prone" }] } } }] },
      { id: "stone", name: "Stone's Endurance (Stone Giant)", text: "A Reaction that lessens damage taken.", features: [
        { id: "stones-endurance", name: "Stone's Endurance", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "When you take damage, you take a Reaction to reduce it by 1d12 plus your Constitution modifier. Uses equal to your Proficiency Bonus, all back on a Long Rest. Taken by standing instruction (never until you set it to always or to ask).",
          grants: { reaction: { on: "damaged", cut: { dice: "1d12", add: [{ mod: "con" }] } } } }] },
      { id: "storm", name: "Storm's Thunder (Storm Giant)", text: "A Reaction that strikes back with thunder.", features: [
        { id: "storms-thunder", name: "Storm's Thunder", level: 1, tier: "auto", checked: true, uses: { max: { prof: 1 }, recharge: "long" },
          text: "When you take damage from a creature within 60 feet of you, you take a Reaction to deal it 1d8 Thunder damage. Uses equal to your Proficiency Bonus, all back on a Long Rest. Taken by standing instruction (never until you set it to always or to ask).",
          grants: { reaction: { on: "damaged", within: 60, effects: [{ damage: "1d8", type: "thunder" }] } } }] },
    ] },
  },
  // ---------- Halfling (19881-19899) ----------
  {
    id: "halfling", name: "Halfling", source: "SRD 5.2.1", checked: true, tier: "manual", type: "humanoid", sizes: ["small"], speed: 30,
    text: "Small, bold and lucky folk who slip past bigger creatures unseen.",
    features: [
      { id: "brave", name: "Brave", level: 1, tier: "auto", checked: true, text: "Advantage on saves to avoid or end the Frightened condition.",
        grants: { modifiers: [{ on: "save", op: "advantage", scope: { condition: "frightened" } }] } },
      { id: "halfling-nimbleness", name: "Halfling Nimbleness", level: 1, tier: "auto", checked: true,
        text: "You can move through the space of any creature a size larger than you, but you can't end your move there.", grants: { nimble: true } },
      { id: "luck", name: "Luck", level: 1, tier: "auto", checked: true,
        text: "When you roll a 1 on the d20 of a D20 Test (an attack roll, an ability check or a saving throw), the die is rolled again and the second roll is used.", grants: { lucky: true } },
      { id: "naturally-stealthy", name: "Naturally Stealthy", level: 1, tier: "manual", checked: true,
        text: "You can take the Hide action when the only thing obscuring you is a creature at least one size larger than you. The engine's Hide works out being obscured by its own rules, which do not know this exception; the DM allows it." },
    ],
  },
  // ---------- Human (19900-19912) ----------
  {
    id: "human", name: "Human", source: "SRD 5.2.1", checked: true, tier: "manual", type: "humanoid", sizes: ["medium", "small"], speed: 30,
    text: "Adaptable and ambitious people of every land, Medium or Small.",
    features: [
      { id: "resourceful", name: "Resourceful", level: 1, tier: "assist", checked: true,
        text: "You gain Heroic Inspiration whenever you finish a Long Rest. The engine gives it when the DM's Long Rest ends and shows it on the sheet, but does not spend it: the player rerolls a die by hand and the DM takes it off." },
      { id: "skillful", name: "Skillful", level: 1, tier: "auto", checked: true, text: "Proficiency in one skill of your choice.", grants: { skills: { n: 1, from: "any" } } },
      { id: "versatile", name: "Versatile", level: 1, tier: "auto", checked: true, feat: "origin",
        text: "An Origin feat of your choice (Skilled is suggested), taken in the sheet's place for the species' Origin feat." },
    ],
  },
  // ---------- Orc (19913-19930) ----------
  {
    id: "orc", name: "Orc", source: "SRD 5.2.1", checked: true, tier: "auto", type: "humanoid", sizes: ["medium"], speed: 30,
    text: "Tough, driven people who surge forward in a fight and are hard to put down.",
    features: [
      { id: "adrenaline-rush", name: "Adrenaline Rush", level: 1, tier: "auto", checked: true,
        text: "Dash as a Bonus Action, gaining Temporary Hit Points equal to your Proficiency Bonus. Uses equal to your Proficiency Bonus, all back on a Short or Long Rest.",
        uses: { max: { prof: 1 }, recharge: "short" },
        grants: { action: { time: "bonus", target: { self: true }, cost: { resource: "adrenaline-rush" }, acts: ["dash"], effects: [{ tempHp: { prof: 1 } }] } } },
      { id: "darkvision", name: "Darkvision", level: 1, tier: "auto", checked: true, text: "You see in the dark out to 120 feet.", grants: { senses: { darkvision: 120 } } },
      { id: "relentless-endurance", name: "Relentless Endurance", level: 1, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
        text: "When you are reduced to 0 Hit Points but not killed outright, you drop to 1 Hit Point instead; once per Long Rest.",
        grants: { relentless: { hp: 1 } } },
    ],
  },
  // ---------- Tiefling (19931-19993) ----------
  {
    id: "tiefling", name: "Tiefling", source: "SRD 5.2.1", checked: true, tier: "auto", type: "humanoid", sizes: ["medium", "small"], speed: 30, ability: ["int", "wis", "cha"],
    text: "People marked by a fiendish legacy that gives them a resistance and spells, Medium or Small.",
    features: [
      { id: "darkvision", name: "Darkvision", level: 1, tier: "auto", checked: true, text: "You see in the dark out to 60 feet.", grants: { senses: { darkvision: 60 } } },
      { id: "otherworldly-presence", name: "Otherworldly Presence", level: 1, tier: "auto", checked: true, text: "You know the Thaumaturgy cantrip, cast with the ability chosen for your Fiendish Legacy.",
        grants: { innate: { spells: ["thaumaturgy"] } } },
    ],
    lineage: { name: "Fiendish Legacy", options: [
      { id: "abyssal", name: "Abyssal", text: "Resistance to Poison and Poison Spray; Ray of Sickness at level 3 and Hold Person at level 5.", features: [
        { id: "resistance", name: "Abyssal Resistance", level: 1, tier: "auto", checked: true, text: "Resistance to Poison damage.", grants: { resist: ["poison"] } },
        { id: "poison-spray", name: "Poison Spray", level: 1, tier: "auto", checked: true, text: "You know the Poison Spray cantrip, cast with the ability chosen for your lineage.",
          grants: { innate: { spells: ["poison-spray"] } } },
        { id: "ray-of-sickness", name: "Ray of Sickness", level: 3, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Ray of Sickness prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["ray-of-sickness"] }, freeCast: { spells: ["ray-of-sickness"] } } },
        { id: "hold-person", name: "Hold Person", level: 5, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Hold Person prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["hold-person"] }, freeCast: { spells: ["hold-person"] } } }] },
      { id: "chthonic", name: "Chthonic", text: "Resistance to Necrotic and Chill Touch; False Life at level 3 and Ray of Enfeeblement at level 5.", features: [
        { id: "resistance", name: "Chthonic Resistance", level: 1, tier: "auto", checked: true, text: "Resistance to Necrotic damage.", grants: { resist: ["necrotic"] } },
        { id: "chill-touch", name: "Chill Touch", level: 1, tier: "auto", checked: true, text: "You know the Chill Touch cantrip, cast with the ability chosen for your lineage.",
          grants: { innate: { spells: ["chill-touch"] } } },
        { id: "false-life", name: "False Life", level: 3, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have False Life prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["false-life"] }, freeCast: { spells: ["false-life"] } } },
        { id: "ray-of-enfeeblement", name: "Ray of Enfeeblement", level: 5, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Ray of Enfeeblement prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["ray-of-enfeeblement"] }, freeCast: { spells: ["ray-of-enfeeblement"] } } }] },
      { id: "infernal", name: "Infernal", text: "Resistance to Fire and Fire Bolt; Hellish Rebuke at level 3 and Darkness at level 5.", features: [
        { id: "resistance", name: "Infernal Resistance", level: 1, tier: "auto", checked: true, text: "Resistance to Fire damage.", grants: { resist: ["fire"] } },
        { id: "fire-bolt", name: "Fire Bolt", level: 1, tier: "auto", checked: true, text: "You know the Fire Bolt cantrip, cast with the ability chosen for your lineage.",
          grants: { innate: { spells: ["fire-bolt"] } } },
        { id: "hellish-rebuke", name: "Hellish Rebuke", level: 3, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Hellish Rebuke prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["hellish-rebuke"] }, freeCast: { spells: ["hellish-rebuke"] } } },
        { id: "darkness", name: "Darkness", level: 5, tier: "auto", checked: true, uses: { max: 1, recharge: "long" },
          text: "You always have Darkness prepared, cast with your lineage's ability: once without a spell slot (back on a Long Rest), or with any spell slot of a fitting level.",
          grants: { innate: { spells: ["darkness"] }, freeCast: { spells: ["darkness"] } } }] },
    ] },
  },
];
