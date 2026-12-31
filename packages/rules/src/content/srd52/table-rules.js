// The table rules a pack declares (docs/specs/rules-expansion.md, Decision 8 and R12). Data only. The DM switches one with the `setting` action
// (engine/dm.js SETTINGS takes its ids and choices from here) and the engine reads it through `tableRule` (tablerules.js) alone.
// `point` is where the engine reads it (schema.js RULE_POINTS). The numbers were compared with reference/srd52/srd52-flow.txt ("Carrying Capacity", "Carrying Objects").
export const tableRules = [
  { id: "encumbrance", name: "Encumbrance", point: "carry", default: "off", source: "SRD 5.2.1", checked: true,
    text: "Whether the weight a hero carries can slow them. The SRD leaves this to the GM.",
    choices: [
      { id: "off", name: "Not counted", text: "Nothing is counted: a hero carries what they like (the default)." },
      { id: "capacity", name: "Carrying Capacity", text: "The SRD's Carrying Capacity table, by size and Strength: a hero over what they can carry has a Speed of 5 feet at most, and over what they can drag, lift or push a Speed of 0." },
      { id: "strict", name: "Carrying Capacity, and half slows", text: "As Carrying Capacity, and a hero over half of what they can carry has 10 feet less Speed. That last part is a house rule, not in the SRD." },
    ] },
];
