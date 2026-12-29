// "Paste from an AI" (docs/specs/homebrew.md, Decision 8, stage B11): the written brief the DM copies into an AI of their own, and the reading of what comes back as
// text. No model is called and nothing is sent: the page makes a text, and later reads one. Pure, and it imports nothing: the caller hands in the schema (`schemaOf`).
// test/aibrief.test.js (in packages/rules) holds the words below to that schema: a step or a kind of target added to the vocabulary must be given a line here.

// One line for each effect step. The closed lists of plain names (damage types, conditions...) are not written here: they are read from the schema.
export const STEP_WORDS = Object.freeze({
  attack: 'the caster rolls a spell attack; the step needs "attack": "ranged" or "melee" and "kind": "spell"; the steps in onHit (and onMiss) follow',
  save: 'each target makes a saving throw; onFail and onSuccess hold steps, half: true halves damage on a success',
  damage: 'deal dice of one damage type',
  heal: 'restore Hit Points',
  tempHp: 'give Temporary Hit Points',
  condition: 'put a condition on the creature; ends says how it stops',
  modifier: 'change a roll or a number while the spell lasts',
  move: 'push or pull the creature a distance in feet',
  fall: 'the creature falls a distance in feet',
  set: 'put a thing on the map in a named state (for things on the map, not most spells)',
  reveal: 'a hidden target is seen',
  resource: 'a named resource; the game may leave it to the DM',
  counter: 'stop the spell being cast (in a reaction)',
  teleport: 'move to another space without crossing the ones between',
  cure: 'end conditions, curses or reductions',
  kill: 'the creature dies',
  remains: 'what is left of a creature the spell killed',
  endConcentration: 'the creature loses Concentration',
  maxHp: 'lower the Hit Point maximum',
  abilityDrop: 'lower one ability score',
  summon: 'bring creatures to the map',
  imbue: 'change what a weapon does for a while',
  nextHit: 'for an item: something on its next hit (not for a spell)',
  manual: 'the DM does this by hand; the text says what',
  weaponAttack: 'a cantrip that makes one attack with a weapon',
  grant: 'put items in the creature\'s gear while the spell lasts',
  stabilize: 'a creature at 0 Hit Points becomes Stable',
  light: 'the creature sheds light while the spell lasts',
  lights: 'lights hung in the air where the caster names them, which a later Bonus Action can move',
  resize: 'one size larger or smaller while the spell lasts',
  polymorph: 'the creature takes a Beast\'s form',
  dispel: 'end ongoing spells on the creature',
  revive: 'a dead creature returns to life',
  eachTurn: 'steps run on the creature at the start of each of its turns',
  endSpell: 'inside eachTurn: the whole spell ends',
  release: 'inside eachTurn: the spell ends on this creature only',
  arm: 'the creature gets a spell attack it can make on later turns',
  command: 'the creature obeys a one-word order on its next turn',
  ward: 'attackers must save before they can target the creature',
  confuse: 'the creature behaves at random on its turns',
  sense: 'the DM is told what the caster senses nearby',
  cut: 'open a passage through a wall the spell is aimed at',
  meld: 'the caster steps into a wall and is hidden there',
  water: 'raise or part the water in the area',
  overgrow: 'plants in the area grow thick',
  objects: 'do something to things on the map in the area (ignite, push, outline, disintegrate)',
  banish: 'send the creature off the map while the spell lasts',
  upfall: 'creatures in the area fall upward',
  levitate: 'the creature rises and is held in the air',
  wall: 'raise walls on the map',
  glyph: 'inscribe a glyph that goes off later',
  portal: 'open a portal to a far circle',
  afterEnd: 'steps that run on the creature when the spell ends',
  extraAction: 'one extra action on each of its turns',
  bonusAct: 'some actions may be taken as a Bonus Action',
  noCast: 'the creature cannot cast spells',
});
// One line for each way a spell is aimed (`target`).
export const TARGET_WORDS = Object.freeze({
  self: '{"self": true}: the caster',
  creature: '{"creature": {"count": 2}}: creatures the caster picks',
  area: '{"area": {"shape": "sphere", "size": 20}}: everything in a shape (size in feet)',
  near: 'a second creature within that many feet of the first (not for a spell)',
  object: '{"creature": {...}, "object": {}}: a creature or a thing on the map',
  wall: '{"wall": {}}: a wall on the map',
});

// A spell of our own, invented for the brief; the test holds it to the linter.
export const EXAMPLE = Object.freeze({
  id: 'hb-example-ember-burst', name: 'Ember Burst', source: 'homebrew:example', level: 3, school: 'evocation', classes: ['wizard'], time: 'action', range: 150,
  components: ['v', 's'], duration: 'instant', concentration: false, ritual: false, target: { area: { shape: 'sphere', size: 20 } },
  effects: [{ save: 'dex', half: true, onFail: [{ damage: '8d6', type: 'fire' }] }], higher: { slot: { damage: '1d6' } },
  tier: 'auto', checked: false, text: 'A handful of embers bursts into a ball of fire.',
});

// Two more of our own, for what a model gets wrong without seeing it: a spell with an attack roll, and a zone (an area that lasts and goes on working). The test lints both.
export const ATTACK_EXAMPLE = Object.freeze({
  id: 'hb-example-cinder-lance', name: 'Cinder Lance', source: 'homebrew:example', level: 1, school: 'evocation', classes: ['wizard'], time: 'action', range: 60,
  components: ['v', 's'], duration: 'instant', concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ attack: 'ranged', kind: 'spell', onHit: [{ damage: '3d6', type: 'fire' }] }], higher: { slot: { damage: '1d6' } },
  tier: 'auto', checked: false, text: 'A thin lance of cinders strikes one creature.',
});
export const ZONE_EXAMPLE = Object.freeze({
  id: 'hb-example-sour-mire', name: 'Sour Mire', source: 'homebrew:example', level: 2, school: 'conjuration', classes: ['wizard'], time: 'action', range: 60,
  components: ['v', 's'], duration: '1 minute', concentration: true, ritual: false, target: { area: { shape: 'sphere', size: 10 } },
  effects: [{ save: 'con', half: true, onFail: [{ damage: '2d8', type: 'acid' }] }], zone: { on: ['enter', 'turnEnd'], once: 'turn', atCast: true }, higher: { slot: { damage: '1d8' } },
  tier: 'auto', checked: false, text: 'A pool of sour mire burns those who wade into it or linger.',
});

// The values of the closed list at `key` of the shape `def` in the schema.
const values = (schema, def, key) => { const p = schema.$defs?.[def]?.properties?.[key]; return p?.enum ?? p?.items?.enum ?? []; };
export const listsOf = (schema) => [
  ['Area shapes', values(schema, 'area', 'shape')],
  ['Damage types', values(schema, 'step.damage', 'type')],
  ['Conditions', values(schema, 'step.condition', 'condition')],
  ['Saving throws', values(schema, 'step.save', 'save')],
  ['Schools', values(schema, 'spells', 'school')],
  ['Casting times', values(schema, 'spells', 'time')],
  ['A modifier\'s "on"', values(schema, 'modifier', 'on')],
  ['A modifier\'s "op"', values(schema, 'modifier', 'op')],
];

// The text for the clipboard. `request` is what the DM wants, `pack` the id of the pack it will go in, `classes` the class ids a spell list may name.
export function aiBrief({ schema, request = '', pack = 'my-homebrew', classes = [] }) {
  const want = String(request).trim() || '(The DM has not said yet. Ask what spell they want before you write anything.)';
  const lines = (words) => Object.entries(words).map(([k, w]) => `- ${k}: ${w}`);
  return [
    'You are helping the Dungeon Master (DM) of a tabletop game add one homebrew spell to Hextable, a 5E compatible virtual tabletop. Write the spell as one JSON object that fits the schema at the end.',
    '', 'WHAT THE DM WANTS', want,
    '', 'HOW TO ANSWER',
    '1. Reply with one JSON object, the spell itself, in one code block. Not a pack, not a list.',
    '2. The game checks it. If the DM pastes problems back to you, fix them and reply with the whole object again.',
    '3. The DM approves the game\'s own reading of your data, not your description of it: make the numbers and the effects do what was asked.',
    '4. Write every name and sentence in your own words. Do not copy text from any rulebook.',
    '', 'THE RULES OF AN ENTRY',
    `- id: "hb-${pack}-" followed by the name in lowercase with hyphens. source: "homebrew:${pack}". checked: false.`,
    '- Use only the keys in the schema.',
    '- level 0 is a cantrip. range is a number of feet, "self" or "touch". components are from "v", "s", "m". duration is "instant", a time such as "1 round" or "10 minutes", or "until dispelled".',
    `- classes says whose spell lists have it${classes.length ? `, from: ${classes.join(', ')}` : ''}.`,
    '- Dice are written like "8d6" or "2d4+3".',
    '- text: what the players read, in a sentence or two.',
    '- tier: "auto" when the steps say all of it; "assist" when part is a manual step; "manual" when every step is manual.',
    '- If the vocabulary cannot express something, do not pretend: use a manual step, {"manual": "..."}, and say what the DM does.',
    '', 'THE VOCABULARY (it is closed: nothing else exists)',
    'Ways to aim it ("target"), one of:', ...lines(TARGET_WORDS),
    'Effect steps. "effects" is a list; each step has exactly one of these keys, and they happen in order:', ...lines(STEP_WORDS),
    ...listsOf(schema).map(([name, xs]) => `${name}: ${xs.join(', ')}`),
    '', 'AN AREA THAT LASTS (a "zone")',
    'For a spell that leaves something on the ground or around the caster: give it an area "target", a "duration" that is not "instant", and "zone". "zone.on" says when it works, a list of: "enter" (a creature enters), "turnStart" (starts its turn there), "turnEnd" (ends its turn there), "step" (each 5 feet walked in it). Use these words exactly. ("casterTurnStart" and "casterTurnEnd", the caster\'s own turns, only go alone.) "once": "turn" catches a creature at most once a turn; "atCast": true also catches everyone in it as it appears.',
    'What the area does, its save and its damage, goes in the spell\'s own "effects", which must not be empty. Leave "zone.effects" out: it is only for an area that does something different later from what it does as it appears.',
    '', 'AN EXAMPLE OF A ZONE', JSON.stringify(ZONE_EXAMPLE),
    '', 'AN EXAMPLE OF A SPELL WITH AN ATTACK ROLL', JSON.stringify(ATTACK_EXAMPLE),
    '', 'AN EXAMPLE (its pack is "example"; yours is given above)', JSON.stringify(EXAMPLE),
    '', 'THE SCHEMA (JSON Schema). Fitting it is needed but not enough: the game\'s linter is the judge.', JSON.stringify(schema),
  ].join('\n');
}

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const PASTE_MAX = 200000;                                             // letters: far past any spell, and short of hanging a phone
// The first code block, or null. Plain searches, so a long paste of fences and new lines costs no more than its length.
function fenced(t) {
  const open = t.indexOf('```'), line = open < 0 ? -1 : t.indexOf('\n', open + 3), close = line < 0 ? -1 : t.indexOf('```', line + 1);
  return close < 0 ? null : t.slice(line + 1, close);
}
const braces = (s) => s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1);
// What was pasted -> { entry } or { say }. A model often puts its JSON in a code block with words around it: the object is taken out of them.
export function readPaste(text) {
  const t = String(text ?? '').trim();
  if (!t) return { say: '' };
  if (t.length > PASTE_MAX) return { say: 'That is far too long to be one spell.' };
  const body = fenced(t) ?? t;
  let v;
  for (const s of [body, braces(body), braces(t)]) {
    try { v = JSON.parse(s); break; } catch { /* try the next */ }
  }
  if (!plain(v)) return { say: 'This is not a spell the game can read: it needs one JSON object, from { to }. Ask the AI to reply with the whole object again.' };
  if (v.format === 'hextable-pack') return { say: 'This is a whole pack, not one spell. Add it under Manage packs, or ask the AI for the spell alone.' };
  return { entry: v };
}
