// The shape of every kind of homebrew entry, as data, and the JSON Schema made from it (docs/specs/homebrew.md,
// Decision 6, stage B2). Pure: no I/O.
//
// Which keys a shape has, and what nests under them, is not written a second time here: it is read out of the linter's own
// walk (`lintKeys`), and each key's type out of `HOMEBREW_TYPES`, so the two cannot drift apart. What is written here is
// what the linter keeps inside its functions: which fields are required, the closed lists of values, and whose range in
// `HOMEBREW_RANGES` a number takes. test/shapes.test.js holds every SRD entry to the result.
//
// The schema is structural: an entry that fits it may still be refused. `lintEntry` is the judge.
import {
  ABILITIES, AREA_SHAPES, ARMOUR_CATEGORIES, CAST_TIMES, CONDITIONS, CREATURE_TYPES, DAMAGE_TYPES, FEAT_CATEGORIES,
  GRANTS, HOMEBREW_ENTRY_KINDS, HOMEBREW_LIMITS, HOMEBREW_RANGES, HOMEBREW_TYPES, HOOKS, ITEM_CATEGORIES, ITEM_VARIANTS,
  MASTERIES, OBJECT_KINDS, OBJECT_SIZES, OPS, PRIES, RARITIES, SCHOOLS, SIZES, SPECIES_SIZES, SPELL_KINDS, SPELL_ROLLS,
  STEPS, TIERS, WEAPON_PROPERTIES, WEAR, lintKeys,
} from "./schema.js";

// The names a person may give a kind: its list's name in a pack, or the singular.
export const KIND_NAMES = Object.freeze(Object.fromEntries(HOMEBREW_ENTRY_KINDS.flatMap((k) => {
  const one = k === "armour" || k === "species" ? k : k === "subclasses" ? "subclass" : k.slice(0, -1);
  return [[k, k], [one, k]];
})));

// The fields the linter asks of every entry of a kind, and of the shapes that have one they cannot do without.
export const REQUIRED = Object.freeze({
  spells: ["id", "name", "source", "level", "school", "classes", "time", "range", "components", "duration", "concentration", "ritual", "target", "effects", "tier", "checked", "text"],
  monsters: ["id", "name", "source", "size", "type", "cr", "xp", "pb", "ac", "hp", "speed", "abilities", "resist", "vulnerable", "immune", "actions", "tier", "checked", "text"],
  items: ["id", "name", "category", "rarity", "wear", "tier", "source", "checked", "text"],
  feats: ["id", "name", "category", "tier", "source", "checked", "text"],
  objects: ["id", "name", "kind", "source", "tier", "checked", "states", "initial", "use", "text"],
  weapons: ["id", "name", "category", "kind", "damage", "type", "properties", "mastery", "source", "checked"],
  armour: ["id", "name", "category", "ac", "source", "checked"],
  subclasses: ["id", "name", "class", "source", "checked", "text", "features"],
  species: ["id", "name", "source", "checked", "tier", "type", "sizes", "speed", "text", "features"],
  area: ["shape"],
  material: ["item"],
  modifier: ["on", "op"],
});

// The closed lists, by `shape.key`; for a list, what each item is drawn from.
const TIERED = ["spells", "monsters", "items", "feats", "objects", "species", "feature", "option", "speciesFeature", "speciesOption"];
export const ENUMS = Object.freeze({
  ...Object.fromEntries(TIERED.map((s) => [`${s}.tier`, TIERS])),
  "spells.school": SCHOOLS, "spells.time": CAST_TIMES, "spells.components": ["v", "s", "m"], "spells.kinds": SPELL_KINDS, "spells.roll": SPELL_ROLLS, "spells.pry": PRIES,
  "area.shape": AREA_SHAPES, "area.types": CREATURE_TYPES, "creature.types": CREATURE_TYPES,
  "monsters.size": SIZES, "monsters.resist": DAMAGE_TYPES, "monsters.vulnerable": DAMAGE_TYPES, "monsters.immune": DAMAGE_TYPES, "monsters.conditionImmune": CONDITIONS,
  "items.category": ITEM_CATEGORIES, "items.rarity": RARITIES, "items.wear": WEAR, "items.variant": ITEM_VARIANTS, "items.damageType": DAMAGE_TYPES, "items.properties": WEAPON_PROPERTIES,
  "feats.category": FEAT_CATEGORIES,
  "objects.kind": OBJECT_KINDS, "objects.size": OBJECT_SIZES, "objects.deck": OBJECT_SIZES,
  "weapons.category": ["simple", "martial"], "weapons.kind": ["melee", "ranged"], "weapons.type": DAMAGE_TYPES, "weapons.properties": WEAPON_PROPERTIES, "weapons.mastery": MASTERIES,
  "armour.category": ARMOUR_CATEGORIES,
  "species.type": CREATURE_TYPES, "species.sizes": SPECIES_SIZES, "species.ability": ABILITIES,
  "modifier.on": HOOKS, "modifier.op": OPS,
  // A zone's closed words (`lintZone`).
  "zone.on": ["enter", "turnStart", "turnEnd", "step", "casterTurnStart", "casterTurnEnd"], "zone.once": ["turn", "enter", "round"], "zone.with": ["move"], "zone.anchor": ["caster"],
  "step.save.save": ABILITIES, "step.damage.type": [...DAMAGE_TYPES, "chosen"], "step.condition.condition": CONDITIONS,
});

// The name `HOMEBREW_RANGES` knows a shape's numbers by. A shape not here has none that hold in every place it is used.
const OWNER = Object.freeze({
  spells: "spells", monsters: "monsters", items: "items", feats: "feats", weapons: "weapons", armour: "armour", species: "species",
  area: "area", ring: "ring", creature: "creature", terrain: "terrain", ends: "ends", zone: "zone", bolts: "bolts", charges: "charges",
  increase: "increase", prerequisite: "prerequisite", action: "action", uses: "uses", featureUses: "uses", feature: "features",
  speciesFeature: "speciesFeatures", legendaryActions: "legendary", legendaryOption: "options", legendaryLair: "lair",
  legendaryResistance: "resistance", monsterCast: "cast", monsterCastGroup: "groups", check: "check", light: "light", objectDc: "dc",
  activate: "activate", abilities: "abilities", material: "material",
});
const rangeOf = (shape, key) => {
  const owner = shape.startsWith("step.") ? "step" : OWNER[shape];
  return owner ? HOMEBREW_RANGES[`${owner}.${key}`] ?? (shape === "abilities" ? HOMEBREW_RANGES["abilities.*"] : undefined) : undefined;
};

// ---------- reading the linter's walk ----------
const CANDIDATES = [...new Set([...Object.values(HOMEBREW_TYPES).flatMap(Object.keys), ...GRANTS, "when", "ifChoice"])].filter((k) => k !== "*");
const FULL = Object.fromEntries(CANDIDATES.map((k) => [k, 0]));
const visits = (shape, value) => { const out = []; lintKeys(shape, value, () => {}, (s, key, v, path) => out.push({ shape: s, key: String(key), path })); return out; };

// Every shape reachable from `root`: name -> { fields: { key: { type, child?, list?, enum?, range?, required? } }, map? }.
// `child` is the shape of an object under the key and `list` that of a list ("steps", or "<shape>[]").
function discover(root) {
  const found = new Map(), todo = [root];
  const want = (name) => { const n = name.endsWith("[]") ? name.slice(0, -2) : name; if (n !== "open" && n !== "steps" && !found.has(n)) todo.push(n); };
  const nested = (shape, wrap, key) => {
    // What the walk meets under `key` when it holds an object, then a list of objects, then a list of steps.
    const at = shape === "steps" ? `[0].${key}` : key;
    const under = (v) => visits(shape, wrap(v)).find((x) => x.path.startsWith(`${at}.`) || x.path.startsWith(`${at}[`))?.shape;
    const child = under(FULL), list = under([FULL]) ?? (under([{ manual: 0 }]) === "step.manual" ? "steps" : undefined);
    const out = {};
    if (child && child !== "open") out.child = child;
    // An object's shape walks a list's indexes too: only a list shape (or steps) says a list is meant.
    if (list === "steps" || list?.endsWith("[]")) out.list = list;
    return out;
  };
  const field = (shape, key, type, under) => {
    const f = { type, ...under };
    const e = ENUMS[`${shape}.${key}`], r = rangeOf(shape, key);
    if (e) f.enum = e;
    if (r) f.range = r;
    if (REQUIRED[shape]?.includes(key) || (shape.startsWith("step.") && shape === `step.${key}`)) f.required = true;
    if (under.child) want(under.child);
    if (under.list === "steps") for (const k of STEPS) want(`step.${k}`); else if (under.list) want(under.list);
    return f;
  };
  while (todo.length) {
    const shape = todo.pop();
    if (found.has(shape)) continue;
    const types = HOMEBREW_TYPES[shape] ?? {}, fields = {};
    if (shape.startsWith("step.")) {
      const kind = shape.slice(5);
      for (const key of CANDIDATES) {
        const step = (v) => [{ [kind]: 0, [key]: v }];
        if (!visits("steps", step(0)).some((x) => x.shape === shape && x.key === key)) continue;
        const type = types[key] ?? (key === "when" || key === "ifChoice" ? "s[]" : undefined);
        fields[key] = field(shape, key, type, nested("steps", step, key));
      }
      found.set(shape, { fields });
    } else if (types["*"]) {
      // A map: any key, each value of one kind.
      const under = nested(shape, (v) => ({ x: v }), "x");
      found.set(shape, { fields: {}, map: field(shape, "*", types["*"], under) });
    } else {
      const keys = new Set(visits(shape, FULL).filter((x) => x.shape === shape).map((x) => x.key));
      for (const key of keys) fields[key] = field(shape, key, types[key], nested(shape, (v) => ({ [key]: v }), key));
      found.set(shape, { fields });
    }
  }
  return found;
}

// The fields of a kind of entry and of everything that may nest in it, as data: what `schemaOf` is made from, and what a
// form over the vocabulary reads.
export function shapesOf(kind) {
  const k = Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : null;
  if (!k) throw new Error(`unknown kind (one of ${HOMEBREW_ENTRY_KINDS.join(", ")})`);
  return Object.fromEntries(discover(k));
}

// ---------- the schema ----------
const ID_PATTERN = "^[a-z0-9]+(-[a-z0-9]+)*$";
const DICE_PATTERN = "^(((([1-9]\\d{0,2}|0)d[1-9]\\d{0,2})?([+-]\\d{1,3})?)|\\d{1,3})$";
const TEXTS = ["text", "manual", "dmNotes"];
const ref = (name) => ({ $ref: `#/$defs/${name}` });
const id = () => ({ type: "string", pattern: ID_PATTERN, maxLength: 60 });

function schemaField(key, f) {
  const string = () => (f.enum ? { type: "string", enum: [...f.enum] } : { type: "string", maxLength: TEXTS.includes(key) ? HOMEBREW_LIMITS.text : key === "name" ? HOMEBREW_LIMITS.name : HOMEBREW_LIMITS.string });
  const number = (type) => {
    if (!f.range) return { type };
    const [minimum, maximum, frac] = f.range;
    return { type, minimum, maximum, ...(frac ? { multipleOf: 1 / frac } : {}) };
  };
  const list = (items) => ({ type: "array", items });
  const object = () => (f.child ? ref(f.child) : { type: "object" });
  const array = () => (f.list === "steps" ? ref("steps") : f.list ? list(ref(f.list.slice(0, -2))) : list(f.enum ? string() : {}));
  const one = {
    s: string, id, "id[]": () => list(id()), b: () => ({ type: "boolean" }), t: () => ({ const: true }),
    i: () => number("integer"), n: () => number("number"), d: () => ({ type: "string", minLength: 1, pattern: DICE_PATTERN }),
    o: object, a: array, "s[]": () => list(string()), "i[]": () => list(number("number")), "o[]": () => list({ type: "object" }),
  };
  // A key the walk does not type is checked by the kind's own linter alone; the schema says only what nests in it.
  const spec = f.type && f.type !== "?" ? f.type.split("|") : [...(f.child ? ["o"] : []), ...(f.list ? ["a"] : [])];
  const any = spec.map((t) => one[t]?.() ?? {});
  return any.length === 0 ? {} : any.length === 1 ? any[0] : { anyOf: any };
}

// What a class feature (a subclass's or a species') may write where other entries write dice, a DC or `true`.
function featured(shape, key, schema) {
  if ((shape === "step.damage" || shape === "step.heal" || shape === "step.tempHp") && key === shape.slice(5)) return { anyOf: [schema, { type: "object" }] };
  if ((shape === "step.save" && key === "dc") || ((shape === "step.heal" || shape === "step.tempHp") && key === "addMod")) return { anyOf: [schema, { type: "string", enum: [...ABILITIES] }] };
  return schema;
}

function defsOf(kinds) {
  const shapes = new Map(kinds.flatMap((k) => [...discover(k)])), classy = kinds.some((k) => k === "subclasses" || k === "species");
  const defs = {};
  for (const [name, s] of [...shapes].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (s.map) { defs[name] = { type: "object", additionalProperties: schemaField("*", s.map) }; continue; }
    const properties = {}, required = [];
    for (const [key, f] of Object.entries(s.fields)) {
      let p = schemaField(key, f);
      if (classy) p = featured(name, key, p);
      // A spell's range is feet, or the words.
      if (name === "spells" && key === "range") p = { anyOf: [schemaField(key, { ...f, type: "i" }), { type: "string", enum: ["self", "touch"] }] };
      properties[key] = p;
      if (f.required) required.push(key);
    }
    defs[name] = { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
  }
  if (STEPS.some((k) => shapes.has(`step.${k}`))) defs.steps = { type: "array", items: { anyOf: STEPS.map((k) => ref(`step.${k}`)) } };
  return defs;
}

const COMMENT = "A structural schema: fitting it is necessary, not sufficient. It does not say the rules that join one field to another (a zone needs an area and a duration; an `auto` entry has no manual step; a homebrew id starts hb-<pack>-). The linter (`lintEntry`, or `hb lint` for a pack) is the judge.";
const head = (title) => ({ $schema: "https://json-schema.org/draft/2020-12/schema", $comment: COMMENT, title, description: COMMENT });

// The JSON Schema (2020-12) of one kind of entry ("spell" or "spells"), or of a whole pack ("pack", or no kind).
export function schemaOf(kind = "pack") {
  if (kind === "pack") {
    return {
      ...head("A Hextable homebrew pack"), type: "object",
      properties: {
        format: { const: "hextable-pack" }, v: { const: 1 },
        pack: { type: "object", properties: { id: id(), name: { type: "string", maxLength: HOMEBREW_LIMITS.name }, version: { type: "integer", minimum: 1 }, license: { type: "string" }, attribution: { type: "string" } }, required: ["id"], additionalProperties: false },
        ...Object.fromEntries(HOMEBREW_ENTRY_KINDS.map((k) => [k, { type: "array", items: ref(k) }])),
      },
      required: ["format", "v", "pack"], additionalProperties: false,
      $defs: defsOf(HOMEBREW_ENTRY_KINDS),
    };
  }
  const k = Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : null;
  if (!k) throw new Error(`unknown kind (one of pack, ${HOMEBREW_ENTRY_KINDS.join(", ")})`);
  return { ...head(`A Hextable homebrew entry: ${k}`), ...ref(k), $defs: defsOf([k]) };
}
