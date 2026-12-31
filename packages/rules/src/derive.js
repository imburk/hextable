// Characters built from class and level: a sheet of choices in, the record the engine plays out.
//
//   derive(sheet)   -> { record, why }      the finished record (the shape lintRecord checks), and
//                                           for each derived number the reasons, in words
//   validate(sheet) -> [ "plain words", ... ]   what is wrong with a sheet; empty when it can be played
//
// A sheet records choices only (docs/specs/rules-expansion.md, decision 1 and "Built characters"):
//   { name, class, subclass?, level, abilities: { str, dex, con, int, wis, cha },
//     skills: [class skill picks and skills from features], extraSkills?: [from background or species],
//     expertise?: [skills], choices?: { featureId: optionId | [optionIds] | [skills] (the skills a subclass feature gives from a short list)}, armour?: id, armourCarried?: id (a plain suit carried, not worn: no AC and no Stealth or Strength rule from it; `equip` dons it), shield?: true | armourId (a Shield entry), shieldStowed?: true (the Shield is carried, not held),
//     trainedArmour?: ['light' | 'medium' | 'heavy'] (training in armour the DM grants, a house rule the DM chooses at import; it counts for `untrained` and for nothing else; only the DM sets it: setSheet, never a player's offer),
//     weapons?: [ids, "unarmed-strike"], spells?: [cantrips and prepared spells],
//     spellsAt?: { spellId: character level it was chosen at }, book?: [{ id, at?, copied? }] (a Wizard's spellbook)   (docs/specs/spells-on-the-sheet.md, Decision 6; both optional),
//     size?, speed?, senses?, tools?, gear?, look?,
//     species?: { id, lineage?, ability?, choices?: { featureId: optionId | [optionIds] } } }   (docs/specs/species.md, Decision 2)
// Ability scores are entered as they stand after background and feats; class features that raise
// them (Primal Champion) are added here. Pure: no state, no dice.
//
// A character with more than one class (SRD "Multiclassing") lists them in the order taken, in
// place of `class`, `level`, `subclass` and `spells`:
//   { name, classes: [{ class, level, subclass?, spells?, spellsAt?, book? }, ...], abilities, skills, ... }
// Its level is the sum; each class's features and resources go by that class's level; the
// Proficiency Bonus, cantrips and Hit Dice by the total. A sheet with one class is unchanged.
import { CONTENT } from './content/index.js';
import { ABILITIES, DAMAGE_TYPES, SKILLS, WEAR_ONE } from './content/schema.js';
import { checkScores } from './scores.js';
import { checkHpRolls, fixedOf, levelsOwed, rollsFor } from './hitpoints.js';
// A table of content looked up by an id a sheet gave: only an id the table has itself. `CONTENT.classes.constructor` is the Object function and
// `CONTENT.classes.__proto__` is Object.prototype, both truthy; taken for a class or a spell they threw deep in the build (#1401, DEBT T176).
const inTable = (table, id) => (typeof id === 'string' && Object.hasOwn(table, id) ? table[id] : undefined);

export const mod = (score) => Math.floor((score - 10) / 2);
export const proficiencyFor = (level) => 2 + Math.floor((level - 1) / 4);
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
const dice = (d, n) => (n ? `${d}${signed(n)}` : d);
const nice = (id) => id.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
// Bigger of two dice of one count ("1d6" or "1d8" -> "1d8").
const sides = (d) => +(/d(\d+)/.exec(d)?.[1] ?? 0);
const bigger = (a, b) => (sides(b) > sides(a) ? b : a);

const ABILITY_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
// The first class (the one a character started in).
export const classOf = (sheet) => inTable(CONTENT.classes, Array.isArray(sheet?.classes) ? sheet.classes[0]?.class : sheet?.class) ?? null;
export const multiclassed = (sheet) => Array.isArray(sheet?.classes);
// Each class the sheet has, in the order taken: { c, level, subclass, spells, first, i }, with its `spellsAt` and `book` where the sheet has
// them. A sheet with one class gives one, from its `class`, `level`, `subclass`, `spells`, `spellsAt` and `book`.
export function classesOf(sheet) {
  const list = multiclassed(sheet) ? sheet.classes : [{ class: sheet?.class, level: sheet?.level, subclass: sheet?.subclass, spells: sheet?.spells, spellsAt: sheet?.spellsAt, book: sheet?.book }];
  return list.map((x, i) => ({ c: inTable(CONTENT.classes, x?.class) ?? null, level: x?.level | 0, subclass: x?.subclass, spells: x?.spells, first: i === 0, i,
    ...(x?.spellsAt !== undefined ? { spellsAt: x.spellsAt } : {}), ...(x?.book !== undefined ? { book: x.book } : {}) }));
}
// The subclass a class of the sheet plays: the SRD one, a loaded homebrew one of that class, or none
// (docs/specs/homebrew-subclasses.md, Decision 3). `k` is an entry of `classesOf`. A homebrew subclass is
// found in `CONTENT.subclasses`, which holds a table's own while its packs are lent to the content lookups
// (`using`, `install`); with none loaded the answer is the SRD's or null.
export function subclassOf(k) {
  if (k.subclass === undefined || !k.c) return null;
  if (k.subclass === k.c.subclass.id) return k.c.subclass;
  const h = typeof k.subclass === 'string' && Object.hasOwn(CONTENT.subclasses, k.subclass) ? CONTENT.subclasses[k.subclass] : null;
  return h && h.class === k.c.id ? h : null;
}
// A homebrew subclass the sheet names for a class of level 3 or more that is not loaded at this table (Decision 4): the pack was removed,
// switched off, or the character came from another table. [{ kind: 'subclass', id, class }]. Its id stays on the sheet; its features are absent.
// A homebrew id has the shape of a pack entry's id, "hb-<pack>-<name>" (the registry's own: lower case letters, digits and single dashes); any other text is no subclass.
export const HB_ID = /^hb-[a-z0-9]+(-[a-z0-9]+)+$/;
const missingSubclass = (k) => !!k.c && k.level >= 3 && typeof k.subclass === 'string' && k.subclass !== k.c.subclass.id && HB_ID.test(k.subclass) && !Object.hasOwn(CONTENT.subclasses, k.subclass);
export const missingOf = (sheet) => classesOf(sheet).filter(missingSubclass).map((k) => ({ kind: 'subclass', id: k.subclass, class: k.c.id }));
// The character's level: the sum of its class levels.
export const levelOf = (sheet) => classesOf(sheet).reduce((n, k) => n + k.level, 0);

// ---------- species (docs/specs/species.md, S1) ----------
// A sheet's `species` names a species of the pack (CONTENT.species: the SRD's, or a table's own while its packs are lent), its
// lineage, the ability its spells use and its features' choices. The species' features are played as feats' are, at the character
// level (`SPECIES_CLASS`, as `FEAT_CLASS`), under ids of their own: `species-<feature id>`, and `species-<lineage id>-<feature id>` for
// a lineage's, so they never meet a class feature's, a feat's (`feat-`) or an item's (`item-`).
const SPECIES_CLASS = { id: 'species', name: 'Species', table: {}, features: [], subclass: { id: null, features: [] } };
const speciesId = (sheet) => (sheet?.species && typeof sheet.species === 'object' && !Array.isArray(sheet.species) && typeof sheet.species.id === 'string' ? sheet.species.id : null);
// The species entry the sheet names, if it is loaded here; else null.
export function speciesOf(sheet) {
  const id = speciesId(sheet);
  return id !== null && Object.hasOwn(CONTENT.species, id) ? CONTENT.species[id] : null;
}
// A homebrew species the sheet names whose pack is not loaded at this table (Decision 5): [{ kind: 'species', id }]. The id stays on the
// sheet and its traits are absent. Any other unknown id is refused by `validate`. Apart from `missingOf`, which is about subclasses and is
// read as such by `engine/sheets.js` (spent uses kept while away) and the client; `derive` returns both in `missing`.
export function missingSpeciesOf(sheet) {
  const id = speciesId(sheet);
  return id !== null && HB_ID.test(id) && !Object.hasOwn(CONTENT.species, id) ? [{ kind: 'species', id }] : [];
}
// The lineage option the sheet picked, if the species has it.
const lineageOf = (sp, sheet) => (sp?.lineage && typeof sheet.species.lineage === 'string' ? sp.lineage.options.find((o) => o.id === sheet.species.lineage) ?? null : null);
// Every feature the character has from its species, up to the character level: the species' own, then its lineage's, each with the
// option chosen for it (`species.choices`, by the feature's own id). [{ f, option?, of?, cls, species: true, key }], `key` the id the
// sheet's choices use. A cost or `with` naming a species feature is relabelled with it, as a later class's are.
export function speciesFeatures(sheet) {
  const sp = speciesOf(sheet);
  if (!sp) return [];
  const total = levelOf(sheet), lin = lineageOf(sp, sheet), cls = { c: SPECIES_CLASS, level: total, i: -2, first: false };
  const map = new Map([...sp.features.map((f) => [f.id, `species-${f.id}`]), ...(lin ? lin.features.map((f) => [f.id, `species-${lin.id}-${f.id}`]) : [])]);
  const out = [], choices = sheet.species.choices && typeof sheet.species.choices === 'object' ? sheet.species.choices : {};
  for (const f0 of [...sp.features, ...(lin ? lin.features : [])].filter((x) => x.level <= total)) {
    const f = relabel(f0, map);
    out.push({ f, cls, species: true, key: f0.id });
    if (!f.options) continue;
    const chose = Object.hasOwn(choices, f0.id) ? choices[f0.id] : undefined, ids = Array.isArray(chose) ? (f.pick ? chose : []) : [chose];
    for (const o of f.options.filter((x) => ids.includes(x.id))) out.push({ f: { ...o, id: `${f.id}-${o.id}`, level: f.level, checked: f.checked }, option: true, of: f.id, cls, species: true, key: f0.id });
  }
  return out;
}

// A later class's feature whose id an earlier class's feature has (Spellcasting, Channel Divinity,
// Ability Score Improvement) is played under the class's id in front ("bard-spellcasting"), and so
// are what the class's own features say of it (a cost in its uses, `with`), so each keeps its own
// uses and choices. The first class's ids are never changed.
const REFS = ['resource', 'of', 'with', 'while', 'pool', 'cost', 'after', 'regain', 'unless'];
function relabel(x, map) {
  if (Array.isArray(x)) return x.map((y) => relabel(y, map));
  if (!x || typeof x !== 'object') return x;
  const out = {};
  for (const [k, v] of Object.entries(x)) out[k] = (k === 'id' || REFS.includes(k)) && typeof v === 'string' && map.has(v) ? map.get(v) : relabel(v, map);
  return out;
}

// Every feature the character has from its classes: each class's, its subclass's from the level it
// is gained, and each option chosen. Returns [{ f, option?, of?, cls }], `cls` the class it is from
// (classesOf), whose level its numbers go by.
function classFeatures(sheet) {
  const out = [], taken = new Set();
  for (const k of classesOf(sheet)) {
    const c = k.c;
    if (!c) continue;
    const sc = subclassOf(k);
    const own = [...c.features, ...c.subclass.features, ...(sc && sc !== c.subclass ? sc.features : [])];
    const map = new Map(own.filter((f) => taken.has(f.id)).map((f) => [f.id, `${c.id}-${f.id}`]));
    for (const f of own) taken.add(f.id);
    const sub = sc?.features ?? [];
    for (const f0 of [...c.features, ...sub].filter((x) => x.level <= k.level).sort((a, b) => a.level - b.level)) {
      const f = map.size ? relabel(f0, map) : f0;
      out.push({ f, cls: k });
      if (f.options) {
        // A feature with `pick: n` takes a list of n options (Metamagic); otherwise one.
        const chose = sheet.choices?.[f.id], ids = Array.isArray(chose) ? (f.pick ? chose : []) : [chose];   // a picked list, or one option
        // An option that is a feat (a Fighting Style feat) grants what the feat grants.
        for (const o of f.options.filter((x) => ids.includes(x.id))) out.push({ f: { ...o, ...(o.feat ? { grants: inTable(CONTENT.feats, o.feat)?.grants } : {}), id: `${f.id}-${o.id}`, level: f.level, checked: f.checked }, option: true, of: f.id, cls: k });
      }
    }
  }
  return out;
}

// ---------- feats ----------
// A sheet's feats (SRD "Feats"; docs/specs/rules-expansion.md, "Feats" amendment):
//   feats: [{ id, at, abilities?, skills?, tools?, list?, ability?, spells? }]
// `at` is the place the feat is taken: "background" (the background's Origin feat), "species" (an
// Origin feat a species gives: the Human's Versatile; species are not entered, so the DM checks it), or
// the id of a class feature with `feat` (Ability Score Improvement, Epic Boon; "bard-ability-score-
// improvement-4" for a later class). A Fighting Style feat taken with a class's Fighting Style feature
// is that feature's choice (`choices`), as before. The other fields are the feat's own choices: ability
// points (`abilities: { str: 2 }`), skills and tools (Skilled), a spell list, an ability and spells
// (Magic Initiate). A choice left out adds nothing, so the scores typed on the sheet stand for it: a
// sheet's `abilities` are its scores before the feats it lists.
const FEAT_CLASS = { id: 'feat', name: 'Feat', table: {}, features: [], subclass: { id: null, features: [] } };
// The places for an Origin feat (docs/specs/species.md, S4): the background's, and the species' when its species has a feature that is one (`feat: 'origin'`:
// the Human's Versatile). A sheet that names no species (one made before species were entered), or a homebrew one whose pack is not loaded here, keeps the
// place it always had, so the feat it took there still plays (question Q3); a loaded species without such a feature has no place.
function originSlots(sheet) {
  const out = [{ at: 'background', name: 'Background: Origin feat' }], sp = speciesOf(sheet);
  if (!sp) out.push({ at: 'species', name: 'Species: Origin feat (Human)' });
  else if ([...sp.features, ...(lineageOf(sp, sheet)?.features ?? [])].some((f) => f.feat === 'origin' && f.level <= levelOf(sheet))) out.push({ at: 'species', name: `Species: Origin feat (${sp.name})` });
  return out;
}
// The places this sheet has for a feat, in the order they are gained: { at, name, category, level }.
// `level` is the character level the place comes at, for a feat's level prerequisite: the class level
// for a character with one class; with several, the character's level now (the order the levels were
// taken in is not recorded).
export function featSlots(sheet, cf = classFeatures(sheet)) {
  const multi = multiclassed(sheet), total = levelOf(sheet);
  return [...originSlots(sheet).map((o) => ({ ...o, category: 'origin', level: 1 })),
    ...cf.filter((x) => x.f.feat && !x.option).map((x) => ({ at: x.f.id, name: multi ? `${x.f.name} (${x.cls.c.name} ${x.f.level})` : `${x.f.name} (level ${x.f.level})`, category: x.f.feat, level: multi ? total : x.f.level }))];
}
// The sheet's feats that name a feat of the pack and a place the sheet has, in the order of the places,
// each with the id its feature has in the record (`feat-alert`, `feat-skilled-2` for the second).
function chosenFeats(sheet, cf) {
  if (!Array.isArray(sheet?.feats)) return [];
  const slots = featSlots(sheet, cf), order = new Map(slots.map((sl, i) => [sl.at, i]));
  const out = [];
  sheet.feats.forEach((x, i) => {
    const def = x && typeof x === 'object' ? inTable(CONTENT.feats, x.id) : null, slot = def ? slots.find((sl) => sl.at === x.at) : null;
    if (def && slot) out.push({ x, def, slot, i });
  });
  out.sort((a, b) => order.get(a.slot.at) - order.get(b.slot.at) || a.i - b.i);
  const seen = {};
  for (const y of out) { const n = seen[y.def.id] = (seen[y.def.id] ?? 0) + 1; y.rid = n === 1 ? `feat-${y.def.id}` : `feat-${y.def.id}-${n}`; }
  return out;
}
// The ability points a feat places, as the sheet chose them (only abilities the feat allows, whole and positive).
const points = (y) => Object.entries(y.x.abilities && typeof y.x.abilities === 'object' ? y.x.abilities : {}).filter(([a, n]) => y.def.increase?.from.includes(a) && Number.isInteger(n) && n > 0);
// Scores after each feat in turn: `before[i]` is what they were before the i-th; none above the feat's maximum.
function raised(base, chosen) {
  const abil = { ...base }, before = [];
  for (const y of chosen) { before.push({ ...abil }); for (const [a, n] of points(y)) abil[a] = Math.max(abil[a], Math.min(y.def.increase.max, abil[a] + n)); }
  return { abil, before };
}
const listOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
// A chosen feat as a feature the engine plays: its grants, and for Magic Initiate the free casting of its level 1 spell.
function featFeature(y, total) {
  const d = y.def, x = y.x, grants = structuredClone(d.grants ?? {});
  let name = d.name, uses = null;
  if (d.spellPick && d.spellPick.lists.includes(x.list)) {
    name = `${d.name} (${inTable(CONTENT.classes, x.list)?.name ?? x.list})`;
    const l1 = listOf(x.spells).filter((id) => inTable(CONTENT.spells, id)?.level === 1);
    if (l1.length) { grants.freeCast = { spells: l1 }; uses = { max: 1, recharge: 'long' }; }
  }
  return { f: { id: y.rid, name, level: y.slot.level, tier: d.tier, text: d.text, checked: d.checked, ...(Object.keys(grants).length ? { grants } : {}), ...(uses ? { uses } : {}) },
    cls: { c: FEAT_CLASS, level: total, i: -1, first: false }, feat: d.id, at: y.slot.at };
}
// Every feature the character has: its species' (speciesFeatures), its classes' (classFeatures) and then its feats', each as a feature.
export function featuresOf(sheet) {
  const cf = classFeatures(sheet), total = levelOf(sheet);
  return [...speciesFeatures(sheet), ...cf, ...chosenFeats(sheet, cf).map((y) => featFeature(y, total))];
}

// ---------- magic items ----------
// A sheet's magic items (SRD "Magic Items"; docs/specs/rules-expansion.md, "Magic items" amendment):
//   items: [{ id, item, base?, type?, spell?, equipped?, attuned?, charges?, from? }]
// `id` is the item's own short key on the sheet ("i1"), `item` a magic item of the pack, `base` the weapon or
// armour it is made from where the item lets you choose, `type` and `spell` its variant (a Ring of Resistance's
// damage type, a Spell Scroll's spell). An item works while worn or held (`equipped`; one that works from your
// person needs nothing) and, if it needs Attunement, while `attuned`. Its magic flows into the record: the armour
// worn, a Shield, attacks, Armor Class, scores, and features whose modifiers modifiers.js reads. Without the
// Attunement it needs, it gives only what its mundane item gives. `attuning: { item, end? }` is the item the
// character will spend its next Short Rest attuning to, or ending its Attunement to (engine/rests.js, shortRest).
// An item with a use that is a switch (`activate: [{ time, switch }]`: Sun Blade) is on only while the sheet's item says `active: true`: off, its magic
// does not apply, and a weapon's attacks stay listed with why they can't be made (`off`, weapons.js `handsFull`).
export const ATTUNE_MAX = 3;
// How many magic items this character may be attuned to: three, or more with a feature that says so (Use Magic Device: four).
export const attuneMax = (sheet) => Math.max(ATTUNE_MAX, ...classFeatures(sheet).map((x) => x.f.grants?.attune ?? 0));
export const ORBIT_MAX = 3;
export function heldItems(sheet) {
  if (!Array.isArray(sheet?.items)) return [];
  return sheet.items.filter((x) => x && typeof x === 'object' && Object.hasOwn(CONTENT.items, x.item)).map((x) => ({ x, def: inTable(CONTENT.items, x.item) }));
}
// The mundane weapon or armour a magic item is: the sheet's `base` if the item allows it, else the one item it names.
export function itemBase(def, x) {
  const b = def?.base;
  if (!b) return null;
  const weapon = b.weapon !== undefined, pool = weapon ? CONTENT.weapons : CONTENT.armour, want = weapon ? b.weapon : b.armour;
  const fits = (id) => Object.hasOwn(pool, id) && (want === 'any' ? weapon || pool[id].category !== 'shield' : want === 'melee' ? pool[id].kind === 'melee' : want.includes(id));
  if (x?.base !== undefined) return fits(x.base) ? pool[x.base] : null;
  return Array.isArray(want) && want.length === 1 ? pool[want[0]] : null;
}
// The Shield entry a sheet holds: `shield: true` is the SRD Shield, a string is the id of an armour entry (a table's own Shield).
// A Shield item worn is its base entry, else the SRD Shield. Null when the entry is missing or is not a Shield with a usable `ac`.
const usableShield = (a) => (a && a.category === 'shield' && Number.isInteger(a.ac) && a.ac >= 0 ? a : null);
export function shieldEntry(sheet, item) {
  if (item) return usableShield(itemBase(item.def, item.x)) ?? CONTENT.armour.shield ?? null;
  const v = sheet?.shield;
  return v === true ? usableShield(CONTENT.armour.shield) : typeof v === 'string' && Object.hasOwn(CONTENT.armour, v) ? usableShield(inTable(CONTENT.armour, v)) : null;
}
// "Spear +1" for a Weapon, +1 made from a Spear; a named item keeps its name.
export function itemName(def, x) {
  if (!def) return '';
  if (/^(Weapon|Armor|Shield), \+\d$/.test(def.name)) return `${def.wear === 'shield' ? 'Shield' : itemBase(def, x)?.name ?? def.name.split(',')[0]} +${def.bonus}`;
  if (def.variant === 'spell' && inTable(CONTENT.spells, x?.spell)) return `${def.name} (${inTable(CONTENT.spells, x.spell).name})`;
  if (def.variant === 'damageType' && typeof x?.type === 'string') return `${def.name} (${nice(x.type)})`;
  return def.name;
}
const isWorn = (y) => y.def.wear === 'carried' || y.x.equipped === true;
// Where its magic can work: worn or held, and attuned if it needs it. A use of it (the switch too) asks this.
export const itemReady = (y) => isWorn(y) && (!y.def.attune || y.x.attuned === true);
// The use of an item that turns it on and off, or null.
export const switchUse = (def) => (Array.isArray(def?.activate) ? def.activate.find((u) => u?.switch) ?? null : null);
// Its magic works now: ready, and switched on if it has a switch.
export const itemActive = (y) => itemReady(y) && (!switchUse(y.def) || y.x.active === true);
// Why a weapon item that is off can't be attacked with: what to do about it.
const SWITCH_COST = { action: 'an action', bonus: 'a Bonus Action', free: 'no action needed' };
export function offWhy(y) {
  const u = switchUse(y.def), name = itemName(y.def, y.x);
  if (!itemReady(y)) return `The ${name} has to be ${isWorn(y) ? 'attuned' : 'held'} before "${u.switch.on}" works.`;
  return `The ${name} ${u.switch.why ?? `is off: ${u.switch.on.toLowerCase()} first`}, ${SWITCH_COST[u.time] ?? u.time}`;
}
// An active item that grants something, as a feature the engine plays. Its Armor Class bonuses that hold
// always are put in the record's AC (`acBonus`), not left as modifiers, so the sheet shows the AC played.
function itemFeature(y, level) {
  const g = structuredClone(y.def.grants ?? {});
  for (const m of g.modifiers ?? []) if (Array.isArray(m.types)) m.types = m.types.map((t) => (t === 'chosen' ? y.x.type : t));
  let acBonus = 0;
  if (g.modifiers) {
    g.modifiers = g.modifiers.filter((m) => { const flat = m.on === 'ac' && m.op === 'add' && typeof m.value === 'number' && !m.when; if (flat) acBonus += m.value; return !flat; });
    if (!g.modifiers.length) delete g.modifiers;
  }
  // A weapon's own "when you hit with it" damage (`damage.dealt` with `attack.weapon`: Sun Blade against Undead) is for hits with that weapon only (`own`, modifiers.js).
  const own = !!y.def.base?.weapon && !!g.modifiers?.some((m) => m.on === 'damage.dealt' && m.when?.includes('attack.weapon'));
  return { f: { id: `item-${y.x.id}`, name: itemName(y.def, y.x).slice(0, 60), level: 1, tier: y.def.tier, text: y.def.text, checked: y.def.checked, ...(Object.keys(g).length ? { grants: g } : {}), ...(acBonus ? { acBonus } : {}), ...(own ? { own: true } : {}) },
    cls: { c: FEAT_CLASS, level, i: -1, first: false }, item: y.x.id };
}

// A number that grows with the class (schema.js, lintAmount).
export function amount(x, c, level, abil, pb = proficiencyFor(level)) {
  if (typeof x === 'number') return x;
  if (x?.prof !== undefined) return Math.floor(x.prof * pb);                       // so many times the Proficiency Bonus (Alert); 0.5 is half, rounded down (Jack of All Trades)
  if (x?.column !== undefined) return c.table[x.column][level - 1];
  // { mod, min, die }: so many of that die as the modifier (Sear Undead: Wisdom modifier d8s, at least one).
  if (x?.mod !== undefined && x.die !== undefined) return `${Math.max(x.min ?? 0, mod(abil[x.mod]))}d${x.die}`;
  if (x?.mod !== undefined) return Math.max(x.min ?? -Infinity, mod(abil[x.mod]));
  if (x?.perLevel !== undefined) return x.perLevel * level;
  // { byLevel: { 7: "1d8", 14: "2d8" } }: the value for the highest class level reached (Divine Strike).
  if (x?.byLevel !== undefined) { const at = Object.keys(x.byLevel).map(Number).filter((l) => l <= level).sort((a, b) => b - a)[0]; return at === undefined ? null : x.byLevel[at]; }
  return x;
}
// How many options a feature with `pick` takes at a class level: a number, or by the class table (Eldritch
// Invocations, `{ column: 'invocations' }`). For the build screen too.
export const pickFor = (f, c, level) => (typeof f.pick === 'number' ? f.pick : amount(f.pick, c, level, {}) ?? 0);
const isAmount = (v) => !!v && typeof v === 'object' && ['column', 'mod', 'perLevel', 'byLevel', 'prof'].some((k) => v[k] !== undefined);
// A class feature's modifiers and steps with their numbers put in.
// A modifier value of `{ speed: n }` in a list of steps (and in their branches) becomes n times the Speed given (species.md, S8).
function ownSpeed(list, speed) {
  for (const x of Array.isArray(list) ? list : []) {
    for (const m of [x, x?.modifier]) if (m && m.value && typeof m.value === 'object' && Number.isInteger(m.value.speed)) m.value = m.value.speed * speed;
    for (const b of ['onHit', 'onMiss', 'onFail', 'onSuccess']) ownSpeed(x?.[b], speed);
  }
}
function bakeAt(list, c, level, abil, pb = proficiencyFor(level)) {
  return structuredClone(list).map((x) => {
    const fix = (m) => { if (m && isAmount(m.value)) m.value = amount(m.value, c, level, abil, pb); };
    fix(x); fix(x.modifier);
    if (x.addLevel) { x.heal = dice(x.heal, level); delete x.addLevel; }
    for (const k of ['heal', 'tempHp', 'damage']) {
      if (x[k] && typeof x[k] === 'object') {
        x[k] = amount(x[k], c, level, abil);                  // a die from the class table
        // Or a flat amount (`{ prof }`: Adrenaline Rush's Temporary Hit Points), as dice text ("+3"), as a step's dice are. A modifier it adds
        // (`addMod`) goes into the number, so it is "+5", not "+3+2", which no dice reader takes.
        if (typeof x[k] === 'number') {
          if (typeof x.addMod === 'string') { x[k] += mod(abil[x.addMod]); delete x.addMod; }
          x[k] = signed(x[k]);
        }
      }
      if (k in x && typeof x.addMod === 'string') { x[k] = dice(x[k], mod(abil[x.addMod])); delete x.addMod; }
    }
    if ('save' in x && typeof x.dc === 'string') x.dc = 8 + pb + mod(abil[x.dc]);   // the class's own DC (Proficiency Bonus by total level)
    for (const b of ['onHit', 'onMiss', 'onFail', 'onSuccess']) if (Array.isArray(x[b])) x[b] = bakeAt(x[b], c, level, abil, pb);   // and inside branches
    return x;
  });
}

// Steps that come with a later feature (`with: feature id`: Sear Undead's damage in Turn Undead)
// are kept only if the character has that feature, and lose the mark.
function prune(steps, held) {
  return steps.filter((x) => x.with === undefined || held.has(x.with)).map((x) => {
    const { with: _w, ...y } = x;
    for (const b of ['onHit', 'onMiss', 'onFail', 'onSuccess']) if (Array.isArray(y[b])) y[b] = prune(y[b], held);
    return y;
  });
}

// What a weapon category word in a class's list covers.
function weaponTrained(w, words) {
  return words.some((k) => k === w.category || k === w.id || (k === 'martial-light' && w.category === 'martial' && w.properties.includes('light'))
    || (k === 'martial-finesse-or-light' && w.category === 'martial' && (w.properties.includes('light') || w.properties.includes('finesse'))));
}
// The skills a class feature gives from a short list (`grants.skills: { n, from: [skills], expertise? }`, a subclass's feature): the sheet's `choices` for the feature names
// them. `got` is what counts: the skills named that are on the list, each once, at most n. A feature's option never gives one (the gate refuses it).
// A species' feature may give one too (docs/specs/species.md, S3: Keen Senses); its pick is in the sheet's `species.choices`, by the feature's own id.
const pickedFor = (sheet, x) => (x.species ? (sheet.species?.choices && typeof sheet.species.choices === 'object' && Object.hasOwn(sheet.species.choices, x.key) ? sheet.species.choices[x.key] : undefined) : sheet.choices?.[x.f.id]);
// A list as long as `n` (the 2014 Half-Orc's Menacing: `{ n: 1, from: ['intimidation'] }`) is a fixed grant: every skill on it, no pick on the sheet.
export const fixedSkills = (g) => Array.isArray(g?.from) && g.n === g.from.length;
function skillPicks(sheet, cf) {
  return cf.filter((x) => !x.option && Array.isArray(x.f.grants?.skills?.from)).map((x) => {
    const g = x.f.grants.skills, got = [];
    if (fixedSkills(g)) return { x, g, got: [...g.from] };
    for (const k of listOf([pickedFor(sheet, x)].flat())) if (g.from.includes(k) && !got.includes(k) && got.length < g.n) got.push(k);
    return { x, g, got };
  });
}
const grantsOf = (feats) => feats.map((x) => x.f.grants).filter(Boolean);
// The innate spells of a list of features (`grants.innate`, S2): for each feature that gives some, the ability they are cast with and their ids. A species'
// feature uses the sheet's `species.ability`; a pick the feature leaves open (`innate.pick`) is the sheet's `species.spells`, by the feature's own id, when it
// names exactly as many spells of that list and level as the pick asks; otherwise the spells the feature lists stand. `picked` is what the sheet named.
function innateOf(sheet, feats) {
  const out = [];
  for (const x of feats) {
    const inn = x.f.grants?.innate;
    if (!inn) continue;
    const ab = x.species ? sheet.species?.ability : inn.ability;
    if (!ABILITIES.includes(ab)) continue;                          // validate says so
    const raw = x.species && inn.pick && !x.option && sheet.species.spells && typeof sheet.species.spells === 'object' && Object.hasOwn(sheet.species.spells, x.key) ? sheet.species.spells[x.key] : undefined;
    const picked = raw === undefined ? null : listOf([raw].flat());
    const fits = (id) => inTable(CONTENT.spells, id)?.level === inn.pick.level && (inTable(CONTENT.spells, id).classes ?? []).includes(inn.pick.list);
    const good = picked && picked.length === inn.pick.n && new Set(picked).size === picked.length && picked.every(fits);
    out.push({ x, ab, inn, picked, ids: good ? picked : [...(inn.spells ?? [])] });
  }
  return out;
}

// Everything the sheet's classes and features add up to, before the record is assembled. A class
// taken after the first gives only its multiclass training (SRD, each class's "As a Multiclass
// Character"); saving throw proficiencies come from the first class alone.
function gather(sheet) {
  const ks = classesOf(sheet), c = ks[0].c, level = ks.reduce((n, k) => n + k.level, 0), cf = classFeatures(sheet), chosen = chosenFeats(sheet, cf);
  const held = heldItems(sheet), on = held.filter(itemActive);
  const feats = [...speciesFeatures(sheet), ...cf, ...chosen.map((y) => featFeature(y, level)), ...on.filter((y) => y.def.grants).map((y) => itemFeature(y, level))], G = grantsOf(feats);
  // Scores as typed, then each feat's points in the order the feats were taken, then class features that raise them (Primal Champion).
  const typed = Object.fromEntries(ABILITIES.map((a) => [a, sheet.abilities?.[a] ?? 10]));
  const { abil, before } = raised(typed, chosen);
  // A bonus never lowers a score already above its maximum.
  for (const g of G) if (g.abilityBonus) for (const a of ABILITIES) if (g.abilityBonus[a]) abil[a] = Math.max(abil[a], Math.min(g.abilityBonus.max ?? 30, abil[a] + g.abilityBonus[a]));
  // A score an item sets (Amulet of Health: Constitution 19) holds unless the score is already as high; of two, the higher.
  for (const g of G) for (const [a, v] of Object.entries(g.setAbility ?? {})) abil[a] = Math.max(abil[a], v);
  // The DM's score bonus (a sheet's `scoreBonus`, e.g. what an import could not place: a score of 22 on another system's sheet) comes last,
  // after every cap above, and never takes a score past 30. `abilBase` is the score before it, which validate checks the bonus against.
  const abilBase = { ...abil }, bonus = sheet.scoreBonus && typeof sheet.scoreBonus === 'object' && !Array.isArray(sheet.scoreBonus) ? sheet.scoreBonus : {};
  for (const a of ABILITIES) if (Number.isInteger(bonus[a]) && bonus[a] > 0) abil[a] = Math.min(30, abil[a] + Math.min(10, bonus[a]));
  const armourWords = new Set(c.armour), weaponWords = new Set(c.weapons);
  for (const k of ks.slice(1)) { for (const a of k.c.multiclass.armour) armourWords.add(a); for (const w of k.c.multiclass.weapons) weaponWords.add(w); }
  for (const g of G) { for (const a of g.proficiency?.armour ?? []) armourWords.add(a); for (const w of g.proficiency?.weapons ?? []) weaponWords.add(w); }
  // Magic armour worn as if trained (Elven Chain): its own category.
  const suit = held.find((y) => isWorn(y) && y.def.wear === 'armour'), shieldItem = held.find((y) => isWorn(y) && y.def.wear === 'shield');
  const trainedSuit = suit?.def.trained ? itemBase(suit.def, suit.x)?.category : null;
  // Skills and tools a feat gives (Skilled).
  const featSkills = chosen.flatMap((y) => (y.def.proficiencies ? listOf(y.x.skills).filter((k) => Object.hasOwn(SKILLS, k)) : []));
  const featTools = chosen.flatMap((y) => (y.def.proficiencies ? listOf(y.x.tools) : []));
  return { ks, c, level, cf, chosen, before, typed, feats, G, abil, abilBase, armourWords, weaponWords, featSkills, featTools, held, suit, shieldItem, trainedSuit, picks: skillPicks(sheet, [...feats.filter((x) => x.species), ...cf]), pb: proficiencyFor(level) };
}

// ---------- the record ----------

export function derive(sheet, opts = {}) {
  const { ks, c, level, chosen, feats, G, abil: abilFull, armourWords, weaponWords, featSkills, featTools, held, suit, shieldItem, trainedSuit, picks, pb } = gather(sheet);
  const multi = ks.length > 1;
  const why = {};
  // A score lowered by a drain (`opts.lost`, the creature's `abilLost`: docs/specs/rules-expansion.md, #1187): everything worked out from a score below (attacks, Armor Class, features' numbers, the
  // spell DC) reads the lowered one, at least 1 (a score of 0 is a death, which the engine keeps as `dead`). Hit Points and what is counted from the unlowered scores (`abilFull`) are not touched.
  const abil = { ...abilFull }, taken = {};
  for (const [a, n] of Object.entries(opts?.lost ?? {})) if (ABILITIES.includes(a) && Number.isInteger(n) && n > 0) { const take = Math.min(n, Math.max(0, abil[a] - 1)); if (take > 0) { abil[a] -= take; taken[a] = take; } }
  // Magic armour or a magic Shield worn is the armour or Shield (validate refuses a second); its bonus only with the Attunement it needs.
  const armour = suit ? itemBase(suit.def, suit.x) : sheet.armour ? inTable(CONTENT.armour, sheet.armour) : null, gone = typeof sheet.shield === 'string' && !sheet.shieldStowed && !shieldEntry(sheet),
    shield = (!!sheet.shield && !sheet.shieldStowed && !gone) || !!shieldItem;   // a Shield id whose entry is not loaded (a pack removed) is no Shield held
  const shieldOk = shield && armourWords.has('shield');
  // SRD "Armor Training": armour worn without training gives Disadvantage on D20 Tests that use Strength or Dexterity and bars spellcasting.
  // The record names it (`untrained`); modifiers.js and the cast action apply it. A Shield without training only loses its Armor Class bonus (`shieldOk`).
  const untrainedGear = armour && !armourWords.has(armour.category) && trainedSuit !== armour.category && !(Array.isArray(sheet.trainedArmour) && sheet.trainedArmour.includes(armour.category)) ? [armour.name] : [];
  const unarmoured = !armour, bare = unarmoured && !shield;
  const sum = (k) => G.reduce((n, g) => n + (typeof g[k] === 'number' ? g[k] : 0), 0);

  // Hit Points: the Hit Die's highest number at level 1, its fixed value after; each level adds the
  // Constitution modifier, at least 1 Hit Point a level (SRD "Gaining a Level"). Another class's
  // levels add its own fixed value; only the first class gives the level 1 Hit Points (Multiclassing).
  const con = mod(abilFull.con);
  let hp = 0;
  why.hp = [];
  let unrolledHp = 0;                              // levels a rolled table has still to roll (0 at a fixed table)
  const rolled = opts?.hp === 'rolled';            // the table rolls its Hit Points (hitpoints.js): the sheet's rolls count, a level not rolled yet counts the fixed value
  ks.forEach((k, i) => {
    const fixed = fixedOf(k.c.hitDie), n = levelsOwed(k.level, i === 0), rolls = rolled ? rollsFor(sheet, k.c.id, n) : [];
    if (i === 0) { hp += Math.max(1, k.c.hitDie + con); why.hp.push(`${k.c.hitDie} at level 1`); }
    const got = rolls.filter((v) => v !== null), unrolled = n - got.length;
    if (rolled) unrolledHp += unrolled;
    for (const v of got) hp += Math.max(1, v + con);
    hp += unrolled * Math.max(1, fixed + con);
    if (got.length) why.hp.push(`Rolled${multi ? ` for ${k.c.name}` : ''}: ${got.join(', ')} (d${k.c.hitDie})`);
    if (unrolled) why.hp.push(rolled
      ? `${fixed} for each of ${unrolled} ${multi ? `${k.c.name} ` : ''}level${unrolled === 1 ? '' : 's'} not rolled yet (the fixed value stands until they are)`
      : multi ? `${fixed} for each of ${unrolled} ${k.c.name} level${unrolled === 1 ? '' : 's'}${i === 0 ? ' after the first' : ''}` : `${fixed} for each of ${unrolled} more levels`);
  });
  why.hp.push(`Constitution ${signed(con)} a level${scoreBonusOf(sheet, 'con') ? ` (score includes the DM's bonus of +${scoreBonusOf(sheet, 'con')})` : ''}`);
  for (const x of feats) if (x.f.grants?.hp) { const n = amount(x.f.grants.hp, x.cls.c, x.cls.level, abilFull); hp += n; why.hp.push(`${x.f.name} ${signed(n)}`); }

  // Armor Class: the armour's, or 10 + Dexterity, or the best Unarmored Defense; a Shield adds its entry's number if
  // trained (and not for a formula that forbids it); Defense adds 1 in armour.
  const dex = mod(abil.dex);
  let ac, acWhy;
  if (armour) {
    const d = armour.dex === 'full' ? dex : typeof armour.dex === 'number' ? Math.min(dex, armour.dex) : 0;
    ac = armour.ac + d; acWhy = [`${armour.name} ${armour.ac}`, ...(armour.dex !== undefined ? [`Dexterity ${signed(d)}`] : [])];
  } else {
    ac = 10 + dex; acWhy = ['10', `Dexterity ${signed(dex)}`];
    for (const x of feats) {
      const f = x.f.grants?.ac;
      if (!f || (!f.shield && shield)) continue;
      const n = f.base + f.abilities.reduce((t, a) => t + mod(abil[a]), 0);
      if (n > ac) { ac = n; acWhy = [`${x.f.name}: ${f.base}`, ...f.abilities.map((a) => `${nice(a)} ${signed(mod(abil[a]))}`)]; }
    }
  }
  const acBase = ac;           // what the armour, or the best way to work it out unarmoured, gives: before a Shield and what features and items add (Mage Armor replaces this, never those)
  if (gone && !shieldItem) acWhy.push(`Shield "${sheet.shield.slice(0, 60)}": its entry is not loaded at this table, so it gives no Armor Class`);
  if (shieldOk) {
    const se = shieldEntry(sheet, shieldItem);
    if (se) { ac += se.ac; acWhy.push(`${se.name} +${se.ac}`); }
  }
  if (armour && sum('armouredAc')) { ac += sum('armouredAc'); acWhy.push(`Defense ${signed(sum('armouredAc'))}`); }
  // Magic armour and Shields, items that add to AC (Ring of Protection), and those that add only with no armour and no Shield (Bracers of Defense).
  for (const y of [suit, shieldItem]) if (y && y.def.bonus && itemActive(y)) { ac += y.def.bonus; acWhy.push(`Magic +${y.def.bonus} (${itemName(y.def, y.x)})`); }
  for (const x of feats) if (x.f.acBonus) { ac += x.f.acBonus; acWhy.push(`${x.f.name} ${signed(x.f.acBonus)}`); }
  if (!armour && !shield) for (const x of feats) if (x.f.grants?.bareAc) { ac += x.f.grants.bareAc; acWhy.push(`${x.f.name} +${x.f.grants.bareAc}`); }
  if (scoreBonusOf(sheet, 'dex') && acWhy.some((t) => /^Dexterity/.test(t))) acWhy.push(`Dexterity score includes the DM's bonus of +${scoreBonusOf(sheet, 'dex')}`);
  why.ac = acWhy;

  // Speed: the species' (validate refuses the sheet's own beside a loaded species), else the sheet's (30 if not given); heavy armour too
  // heavy for the wearer costs 10 feet, and features add.
  const sp = speciesOf(sheet), lin = sp ? lineageOf(sp, sheet) : null, spGone = missingSpeciesOf(sheet);
  let speed = sp ? sp.speed : sheet.speed ?? 30;
  why.speed = [sp ? `${speed} ft (${sp.name})` : `${speed} ft`];
  if (armour?.strength && !suit?.def.mithral && abil.str < armour.strength) { speed -= 10; why.speed.push(`${armour.name} needs Strength ${armour.strength}: -10 ft`); }
  for (const x of feats) {
    const sp = x.f.grants?.speed;
    if (!sp) continue;
    if (sp.unless === 'heavy' && armour?.category === 'heavy') continue;
    if (sp.unless === 'armour' && !bare) continue;
    const n = amount(sp.add, x.cls.c, x.cls.level, abil);
    speed += n; why.speed.push(`${x.f.name} +${n} ft`);
  }
  const speeds = {};
  for (const g of G) {
    if (Array.isArray(g.speeds)) for (const m of g.speeds) speeds[m] = Math.max(speeds[m] ?? 0, speed);
    else for (const [m, v] of Object.entries(g.speeds ?? {})) speeds[m] = Math.max(speeds[m] ?? 0, v);     // feet (Ring of Swimming)
  }
  const senses = { ...(sheet.senses ?? {}) };
  for (const g of G) for (const [k, v] of Object.entries(g.senses ?? {})) senses[k] = Math.max(senses[k] ?? 0, v);
  for (const g of G) for (const [k, v] of Object.entries(g.senseRange ?? {})) senses[k] = (senses[k] ?? 0) + v;     // gained, or longer (Goggles of Night)

  // Saves, skills, expertise.
  const saveProf = new Set(c.saves);
  for (const g of G) { if (g.saves === 'all') ABILITIES.forEach((a) => saveProf.add(a)); else for (const a of g.saves ?? []) saveProf.add(a); }
  const listed = picks.flatMap((p) => p.got), listedExpert = picks.filter((p) => p.g.expertise === true).flatMap((p) => p.got);       // skills a subclass feature gives from a list
  const skills = Object.keys(SKILLS).filter((k) => sheet.skills?.includes(k) || sheet.extraSkills?.includes(k) || featSkills.includes(k) || listed.includes(k));
  const expertise = skills.filter((k) => sheet.expertise?.includes(k) || listedExpert.includes(k));

  // Attacks, from the weapons carried.
  const maX = feats.find((x) => x.f.grants?.martialArts), maDie = maX && bare ? amount(maX.f.grants.martialArts, maX.cls.c, maX.cls.level, abil) : null;
  const ranged = sum('rangedAttack');
  const attacks = [];
  const add = (a) => attacks.push(a);
  // A weapon's attacks. A magic weapon (`it`) adds its bonus to attack and damage, and may deal another type or
  // have more properties (Sun Blade); `id` and `name` are the item's.
  const magicPlus = {};
  const weaponAttacks = (w0, it = null) => {
    const w = it?.props ? { ...w0, properties: [...new Set([...w0.properties, ...it.props])] } : w0;
    const key = it?.id ?? w.id, label = it?.name ?? w.name, plus = it?.plus ?? 0;
    if (plus) for (const sfx of ['', '-two-handed', '-thrown']) magicPlus[`${key}${sfx}`] = `${label} +${plus}`;
    const monkWeapon = maDie && w.kind === 'melee' && (w.category === 'simple' || w.properties.includes('light'));
    const finesse = w.properties.includes('finesse') || monkWeapon;
    const ab = finesse ? (abil.dex > abil.str ? 'dex' : 'str') : w.kind === 'ranged' ? 'dex' : 'str';
    // `trained` on a magic weapon (Sun Blade: Shortswords): training with any of those weapons is training with this one.
    const m = mod(abil[ab]), trained = weaponTrained(w, [...weaponWords]) || !!it?.as?.some((id) => Object.hasOwn(CONTENT.weapons, id) && weaponTrained(CONTENT.weapons[id], [...weaponWords]));
    const base = m + (trained ? pb : 0) + plus, die = monkWeapon ? bigger(w.damage, maDie) : w.damage;
    const dmg = (d) => (/^\d+$/.test(d) ? signed(+d + m + plus) : dice(d, m + plus));
    // `plus`, `magic` and `trained` (and each record's own `die`, below) are what imbue.js reads to change a weapon for a while (docs/specs/on-hit.md, Decision 8).
    const common = { dtype: it?.dtype ?? w.type, abil: ab, weapon: w.id, plus, ...(it ? { magic: true } : {}), ...(trained ? { trained: true } : { untrained: true }), ...(finesse && w.properties.includes('finesse') ? { finesse: true } : {}), ...(it?.off ? { off: it.off } : {}) };
    const reach = w.properties.includes('reach') ? 10 : 5;
    if (w.kind === 'melee') {
      add({ id: key, name: label, type: 'melee', bonus: base, damage: dmg(die), die, reach, ...common });
      // Versatile: the two-handed damage, while no Shield takes the other hand.
      if (w.versatile && !shield) { const d2 = monkWeapon ? bigger(w.versatile, maDie) : w.versatile; add({ id: `${key}-two-handed`, name: `${label} (two hands)`, type: 'melee', bonus: base, damage: dmg(d2), die: d2, reach, ...common }); }
      if (w.properties.includes('thrown')) add({ id: `${key}-thrown`, name: `${label} (thrown)`, type: 'ranged', bonus: base, damage: dmg(w.damage), die: w.damage, range: [...w.range], ...common });
    } else add({ id: key, name: label, type: 'ranged', bonus: base + ranged, damage: dmg(die), die, range: [...w.range], ...common });
  };
  for (const id of sheet.weapons ?? []) {
    if (id === 'unarmed-strike') continue;
    const w = inTable(CONTENT.weapons, id);
    if (w) weaponAttacks(w);
  }
  // Magic weapons held (a Staff of Striking is a magic Quarterstaff). Without the Attunement one needs, it is its plain weapon.
  for (const y of held) {
    const w = y.def.base?.weapon !== undefined && isWorn(y) ? itemBase(y.def, y.x) : null;
    if (!w) continue;
    const on = itemActive(y);
    weaponAttacks(w, { id: `item-${y.x.id}`, name: itemName(y.def, y.x).slice(0, 28), plus: on ? y.def.bonus ?? 0 : 0, ...(on && y.def.damageType ? { dtype: y.def.damageType } : {}), ...(on && y.def.properties ? { props: y.def.properties } : {}),
      ...(on && Array.isArray(y.def.trained) ? { as: y.def.trained } : {}), ...(!on && switchUse(y.def) ? { off: offWhy(y) } : {}) });
  }
  // Unarmed Strike: 1 + Strength modifier Bludgeoning; Martial Arts makes it its die with the
  // better of Strength and Dexterity, and adds one as a Bonus Action. Every character can make one (SRD "Unarmed
  // Strike", Damage: "Your bonus to the roll equals your Strength modifier plus your Proficiency Bonus. On a hit, the
  // target takes Bludgeoning damage equal to 1 plus your Strength modifier"), so it is always the last attack; it names
  // no weapon, so weapons.js never refuses it. A sheet that lists it or has Martial Arts gets what it always did.
  {
    const ab = maDie && abil.dex > abil.str ? 'dex' : 'str', m = mod(abil[ab]);
    const u = { name: 'Unarmed Strike', type: 'melee', bonus: m + pb, damage: maDie ? dice(maDie, m) : signed(1 + m), dtype: 'bludgeoning', reach: 5, abil: ab, dc: 8 + m + pb };
    add({ id: 'unarmed-strike', ...u });
    if (maDie) add({ id: 'unarmed-strike-bonus', ...u, name: 'Unarmed Strike (Bonus Action)', time: 'bonus' });
  }

  // Spellcasting. Each class prepares its own spells and casts them with its own ability (`spellAbil`
  // for those whose ability is not the first casting class's). With Spellcasting from more than one
  // class the slots come from the Multiclass Spellcaster table by combined caster level (Multiclassing).
  const casters = ks.filter((k) => k.c.casting), spells = [], slots = {}, spellAbil = {};
  const castAbil = casters[0]?.c.casting.ability;
  let pact = false;
  for (const k of casters) {
    const always = new Set(), ab = k.c.casting.ability;
    for (const x of feats) if (x.cls.i === k.i) for (const id of x.f.grants?.spells ?? []) always.add(id);
    for (const [l, list] of Object.entries(subclassOf(k)?.spells ?? {})) if (+l <= k.level) list.forEach((id) => always.add(id));
    const book = bookIds(k);                   // a Wizard with a spellbook prepares from it: a level 1+ spell that is not in it is not prepared (validate says so)
    for (const id of [...(k.spells ?? []), ...always]) {
      if (!inTable(CONTENT.spells, id)) continue;
      if (book && CONTENT.spells[id].level > 0 && !always.has(id) && !book.has(id)) continue;
      // A spell two classes prepare is cast with the better of their abilities.
      if (!spells.includes(id)) { spells.push(id); if (ab !== castAbil) spellAbil[id] = ab; }
      else if (mod(abil[ab]) > mod(abil[spellAbil[id] ?? castAbil])) { if (ab === castAbil) delete spellAbil[id]; else spellAbil[id] = ab; }
    }
  }
  if (casters.length === 1) {
    const k = casters[0], cast = k.c.casting;
    if (cast.kind === 'pact') { slots[cast.slotLevel[k.level - 1]] = cast.slots[k.level - 1]; pact = true; }
    else cast.slots[k.level - 1].forEach((n, i) => { slots[i + 1] = n; });
  } else if (casters.length > 1) {
    // Pact Magic beside Spellcasting is refused by validate (not built); its slots are left out here.
    const at = casters.reduce((n, k) => n + (k.c.multiclass.caster === 'full' ? k.level : k.c.multiclass.caster === 'half' ? Math.ceil(k.level / 2) : 0), 0);
    if (at > 0) CONTENT.multiclass.slots[Math.min(20, at) - 1].forEach((n, i) => { slots[i + 1] = n; });
  }
  // Spells a feat teaches (Magic Initiate), cast with the ability chosen for it; one a class also prepares uses the better.
  const featCast = [];
  let firstAbil = castAbil;
  for (const y of chosen) {
    const sp0 = y.def.spellPick, ab = y.x.ability;
    if (!sp0 || !sp0.lists.includes(y.x.list) || !sp0.abilities.includes(ab)) continue;
    firstAbil ??= ab;
    for (const id of listOf(y.x.spells)) {
      if (!inTable(CONTENT.spells, id)) continue;
      featCast.push(`${inTable(CONTENT.spells, id).name} (${y.def.name}, ${nice(ab)})`);
      if (!spells.includes(id)) { spells.push(id); if (ab !== firstAbil) spellAbil[id] = ab; }
      else if (mod(abil[ab]) > mod(abil[spellAbil[id] ?? firstAbil])) { if (ab === firstAbil) delete spellAbil[id]; else spellAbil[id] = ab; }
    }
  }
  // Innate spells (docs/specs/species.md, S2): spells a feature gives outside every class's count, cast with the ability the sheet chose for its species
  // (or the ability a class's feature names). One a class also prepares uses the better ability, as a feat's does.
  for (const { x, ab, ids } of innateOf(sheet, feats)) {
    firstAbil ??= ab;
    for (const id of ids) {
      if (!inTable(CONTENT.spells, id)) continue;
      featCast.push(`${inTable(CONTENT.spells, id).name} (${x.f.name}, ${nice(ab)})`);
      if (!spells.includes(id)) { spells.push(id); if (ab !== firstAbil) spellAbil[id] = ab; }
      else if (mod(abil[ab]) > mod(abil[spellAbil[id] ?? firstAbil])) { if (ab === firstAbil) delete spellAbil[id]; else spellAbil[id] = ab; }
    }
  }
  const cast = casters.length > 0 || featCast.length > 0;

  // Features the engine plays: their uses, modifiers and actions, with the numbers put in.
  const feat = [];
  const legacy = {};
  let critOn = 20;
  const bonusActs = new Set(), resist = new Set(), condImmune = new Set();
  for (const x of feats) {
    const f = x.f, g = f.grants ?? {}, c = x.cls.c, level = x.cls.level;            // a feature's numbers go by its own class's level
    const bake = (list) => bakeAt(list, c, level, abil, pb);
    const out = { id: f.id, name: f.name, tier: f.tier, text: f.text, ...(f.own ? { own: true } : {}) };
    if (f.uses) {
      const rest = typeof f.uses.recharge === 'string' ? f.uses.recharge : Object.entries(f.uses.recharge).filter(([l]) => +l <= level).sort((a, b) => b[0] - a[0])[0][1];
      out.uses = { max: amount(f.uses.max, c, level, abil), recharge: rest, ...(f.uses.short && rest === 'long' ? { short: f.uses.short } : {}) };
    }
    if (g.modifiers) { out.modifiers = bake(g.modifiers); ownSpeed(out.modifiers, speed); }
    if (g.action) {
      const a = structuredClone(g.action);
      const held = new Set(feats.map((y) => y.f.id));
      if (a.orCost?.with !== undefined) { if (held.has(a.orCost.with)) delete a.orCost.with; else delete a.orCost; }   // Sorcery Incarnate
      if (a.effects) a.effects = prune(bake(a.effects), held);
      for (const m of a.modes ?? []) m.effects = prune(bake(m.effects), held);
      if (a.form) for (const k of ['maxCr', 'fly', 'hours', 'tempHp']) if (isAmount(a.form[k])) a.form[k] = amount(a.form[k], c, level, abil);
      if (isAmount(a.target?.creature?.count)) a.target.creature.count = amount(a.target.creature.count, c, level, abil);
      if (a.gain?.attacks) a.gain.attacks.n = amount(a.gain.attacks.n, c, level, abil);
      // `{ speed: 1 }` (species.md, S8): a modifier's value that is the creature's own Speed, as this record has it (Draconic Flight: a Fly Speed equal to Speed).
      ownSpeed(a.effects, speed); for (const m of a.modes ?? []) ownSpeed(m.effects, speed);
      out.action = a;
    }
    if (g.recover) out.recover = { ...g.recover };
    if (g.freeCast) out.freeCast = structuredClone(g.freeCast);
    for (const k of ['metamagic', 'metamagicMax', 'exchange', 'swap']) if (g[k]) out[k] = structuredClone(g[k]);
    if (g.restore) out.restore = { of: g.restore.of, max: amount(g.restore.max, c, level, abil) };
    // An aura (Aura of Protection): what it gives its holder and allies within range (modifiers.js, aurasOn).
    if (g.aura) out.aura = { range: amount(g.aura.range, c, level, abil), ...(g.aura.modifiers ? { modifiers: bake(g.aura.modifiers) } : {}), ...(g.aura.immune ? { immune: [...g.aura.immune] } : {}) };
    // A reaction's cut with its class numbers put in (Deflect Attacks: 1d10 + Dexterity + Monk level).
    if (g.reaction) {
      const r = structuredClone(g.reaction);
      if (r.cut?.add) { r.cut = { dice: dice(r.cut.dice, r.cut.add.reduce((n, x) => n + amount(x, c, level, abil), 0)) }; }
      if (Array.isArray(r.effects)) r.effects = bake(r.effects);                 // a damaged Reaction's own steps (species.md, S10: Storm's Thunder)
      out.reaction = r;
      // `once` (Boon of Fate): one use, back on a Short or Long Rest and as its holder rolls Initiative (engine/features.js).
      if (r.once) { out.uses = { max: 1, recharge: 'short', initiative: true }; out.reaction = { ...r, cost: f.id }; }
    }
    // Since #224: movement with another feature's action, Brutal Strike's options, Relentless Rage's
    // Hit Points, and what happens on rolling Initiative, with their class numbers put in.
    if (g.moveWith) out.moveWith = { ...g.moveWith };
    if (g.brutal) out.brutal = { ...(g.brutal.after ? { after: g.brutal.after, dice: g.brutal.dice } : {}), options: g.brutal.options.map((o) => ({ ...o, effects: bake(o.effects) })) };
    // `relentless: { hp }` alone (species.md, S7: Relentless Endurance) spends the feature's own uses and makes no save: it is `endure` in the record, so that nothing
    // written for Relentless Rage's count of saves (rests, a remade creature) takes its uses for that count.
    if (g.relentless && g.relentless.while === undefined) out.endure = { hp: amount(g.relentless.hp, c, level, abil) };
    else if (g.relentless) out.relentless = { ...g.relentless, hp: amount(g.relentless.hp, c, level, abil) };
    if (g.initiative) {
      const { addLevel, heal, ...rest } = g.initiative;
      out.initiative = { ...rest, ...(heal !== undefined ? { heal: addLevel ? dice(amount(heal, c, level, abil), level) : amount(heal, c, level, abil) } : {}) };
    }
    if (g.reroll) out.reroll = { cost: g.reroll.cost, ...(g.reroll.add !== undefined ? { add: amount(g.reroll.add, c, level, abil) } : {}), ...(g.reroll.on ? { on: g.reroll.on } : {}), ...(g.reroll.set ? { set: g.reroll.set } : {}) };
    if (g.missed) out.missed = structuredClone(g.missed);
    for (const k of ['evasion', 'surfaces', 'lucky', 'nimble']) if (g[k]) out[k] = true;      // `lucky`, `nimble`: species.md, S11 and S12
    if (g.selfCure) out.selfCure = { conditions: [...g.selfCure.conditions] };
    if (g.fleet) out.fleet = { ...g.fleet };
    for (const k of ['empowered', 'overchannel', 'markSpread', 'steadfast']) if (g[k]) out[k] = { ...g[k] };      // since #232: the Evoker, the Hunter
    if (g.afterHit) out.afterHit = structuredClone(g.afterHit);
    if (g.triggers && x.cls.i >= 0) {
      out.triggers = structuredClone(g.triggers);
      // The numbers of an attackAction modifier are put in as a grant's modifiers are (`{ mod }`, `{ column }`, `{ byLevel }`...); one whose amount gives no number at this level (a `byLevel` not yet reached) is left out.
      const t = out.triggers.attackAction;
      // Only a modifier that had an amount and has none now is left out: one with no value at all (advantage, disadvantage) never had one.
      if (t) { const raw = t.modifiers; t.modifiers = bake(raw).filter((m, i) => !(isAmount(raw[i]?.value) && (m.value === null || m.value === undefined))); if (!t.modifiers.length) delete out.triggers.attackAction; }
      if (!Object.keys(out.triggers).length) delete out.triggers;
    }      // addition H: only a class's own or a subclass's feature (a feat or an item has no class: `cls.i` is -1)
    if (g.restExhaustion) out.restExhaustion = g.restExhaustion;
    if (g.spellRange) out.spellRange = { spell: g.spellRange.spell, add: g.spellRange.perLevel * level };     // Eldritch Spear: 30 feet a Warlock level
    if (g.repel) out.repel = { ...g.repel };
    for (const k of ['forgoAttack', 'invest']) if (g[k]) out[k] = structuredClone(g[k]);      // since #464: Pact of the Chain, Investment of the Chain Master
    if (g.cunning) out.cunning = { ...(g.cunning.max ? { max: g.cunning.max } : {}), ...(g.cunning.options ? { options: g.cunning.options.map((o) => ({ ...o, ...(o.effects ? { effects: bake(o.effects) } : {}) })) } : {}) };
    if (g.extraAttack) legacy.extraAttack = Math.max(legacy.extraAttack ?? 0, g.extraAttack);
    if (g.sneak) legacy.sneak = amount(g.sneak, c, level, abil);
    if (g.critOn) critOn = Math.min(critOn, g.critOn);
    for (const b of g.bonusActs ?? []) bonusActs.add(b);
    for (const t of g.resist ?? []) resist.add(t);
    for (const t of g.conditionImmune ?? []) condImmune.add(t);
    feat.push(out);
  }

  // Conditions a later feature lets a pool remove (Restoring Touch), added to that pool's own.
  for (const x of feats) {
    const cu = x.f.grants?.cure, to = cu && feat.find((o) => o.id === cu.of)?.action;
    if (to?.cure) to.cure.conditions = [...new Set([...to.cure.conditions, ...cu.conditions])];
  }

  // A feature reaction another lets work against any damage type (Deflect Energy on Deflect Attacks).
  for (const x of feats) {
    const w = x.f.grants?.allTypes, to = w && feat.find((o) => o.id === w.of)?.reaction;
    if (to) delete to.types;
  }
  // A feature whose lasting effect another makes last without renewing (Persistent Rage on Rage): its
  // parts no longer end with the turn, and it ends early only on the condition named.
  for (const x of feats) {
    const p = x.f.grants?.persist, to = p && feat.find((o) => o.id === p.of)?.action;
    if (!to) continue;
    for (const st of to.effects ?? []) if (st.ends?.on === 'turnEnd') delete st.ends;
    delete to.endsWhenIncapacitated;
    to.endsOn = p.endsOn;
  }

  // What a feature of a subclass changes about another feature's form (Wild Shape; `formOf`, homebrew-subclasses.md addition J), the class's own numbers put in at the
  // class's level as its own are: the higher Challenge Rating stands, the types are added (with a rating of their own, `typesMaxCr`: `form.typeMaxCr`, by type), named
  // forms are added (`form.forms`, a monster id each, whatever their type and rating), the Temporary Hit Points are added to the form's own, and a price replaces the use
  // of the feature itself for the forms it covers (`form.cost`: { resource, n, types?, forms? }; `types`, when there, the ones this grant added, `forms` the ones it named). Only a
  // feature of the same class changes it, so a feat or an item that holds the key changes nothing. A key a grant does not use leaves the record as it was (no `typeMaxCr`, no `forms`).
  const rated = new Map();                // a feature's form -> { limit: { type: the highest rating a grant gave it }, plain: the types some grant added with no rating of their own }
  for (const x of feats) {
    const fo = x.f.grants?.formOf, base = fo && feats.find((y) => y.f.id === fo.of && y.cls.c === x.cls.c), F = base && feat.find((o) => o.id === fo.of)?.action?.form;
    if (!F) continue;
    const c = x.cls.c, level = x.cls.level, was = base.f.grants?.action?.form?.types ?? [];
    const cr = fo.maxCr === undefined ? null : amount(fo.maxCr, c, level, abil);
    if (typeof cr === 'number' && cr > F.maxCr) F.maxCr = cr;
    // The types it adds. With a rating of its own (`typesMaxCr`) that no level of the class has reached yet (a `byLevel` that starts later) it adds none yet.
    const own = fo.typesMaxCr === undefined ? null : amount(fo.typesMaxCr, c, level, abil);
    const added = Array.isArray(fo.types) && (fo.typesMaxCr === undefined || typeof own === 'number') ? fo.types.filter((t) => !was.includes(t)) : [];
    for (const t of added) if (!F.types.includes(t)) F.types.push(t);
    if (added.length) {
      const r = rated.get(F) ?? { limit: {}, plain: new Set() };
      for (const t of added) { if (typeof own === 'number') r.limit[t] = Math.max(r.limit[t] ?? 0, own); else r.plain.add(t); }
      rated.set(F, r);
    }
    if (Array.isArray(fo.forms)) { F.forms ??= []; for (const m of fo.forms) if (!F.forms.includes(m)) F.forms.push(m); }
    const more = fo.tempHp === undefined ? null : amount(fo.tempHp, c, level, abil);
    if (typeof more === 'number' && more > 0) F.tempHp = (typeof F.tempHp === 'number' ? F.tempHp : 0) + more;
    if (fo.cost) F.cost = { resource: fo.cost.resource, n: fo.cost.n ?? 1, ...(fo.types ? { types: added } : {}), ...(fo.forms ? { forms: [...fo.forms] } : {}) };
  }
  // A type that two grants add, one with a rating of its own and one without, takes the higher of that rating and the feature's own.
  for (const [F, r] of rated) {
    const limit = Object.fromEntries(Object.entries(r.limit).filter(([t, n]) => !(r.plain.has(t) && n <= F.maxCr)));
    if (Object.keys(limit).length) F.typeMaxCr = limit;
  }

  const named = (k) => { const sc = subclassOf(k); return k.level >= 3 && sc ? `${k.c.name} (${sc.name})` : missingSubclass(k) ? `${k.c.name} (subclass not loaded)` : k.c.name; };
  const cls = multi ? [ks.map((k) => `${named(k)} ${k.level}`), ks.map((k) => `${k.c.name} ${k.level}`)].map((l) => l.join(' / ')).find((t) => t.length <= 40) ?? ks.map((k) => `${k.c.name} ${k.level}`).join(' / ').slice(0, 40)
    : named(ks[0]).length <= 40 ? named(ks[0]) : c.name;
  // Hit Dice of more than one size are counted apart (Multiclassing, Hit Points and Hit Point Dice).
  const hitDice = {};
  for (const k of ks) hitDice[k.c.hitDie] = (hitDice[k.c.hitDie] ?? 0) + k.level;
  const thieves = ks.some((k, i) => (i === 0 ? k.c.tools : k.c.multiclass.tools) === "Thieves' Tools");
  const record = {
    name: String(sheet.name ?? '').trim(), cls, level, size: sheet.size ?? sp?.sizes[0] ?? 'medium',
    ...(sp && sp.type !== 'humanoid' ? { type: sp.type } : {}),
    ac, acBase, hp, speed, ...(Object.keys(speeds).length ? { speeds } : {}), ...(Object.keys(senses).length ? { senses } : {}),
    prof: pb, abil, saveProf: ABILITIES.filter((a) => saveProf.has(a)), skills, expertise,
    tools: [...(thieves ? ['thieves-tools'] : []), ...(sheet.tools ?? []), ...featTools].filter((t, i, l) => l.indexOf(t) === i),
    attacks,
    ...(cast ? { castAbil: firstAbil, spells, slots } : {}),
    ...(Object.keys(spellAbil).length ? { spellAbil } : {}),
    ...(pact ? { pact: true } : {}),
    ...(Object.keys(legacy).length ? { features: legacy } : {}),
    feats: feat, hitDie: c.hitDie,
    ...(multi ? { classes: ks.map((k) => ({ id: k.c.id, level: k.level, ...(k.subclass !== undefined ? { subclass: k.subclass } : {}) })) } : {}),
    ...(Object.keys(hitDice).length > 1 ? { hitDice } : {}),
    armour: armour?.category ?? 'none', ...(shield ? { shield: true } : {}),
    ...(untrainedGear.length ? { untrained: untrainedGear } : {}),
    ...(critOn < 20 ? { critOn } : {}), ...(bonusActs.size ? { bonusActs: [...bonusActs] } : {}), ...(resist.size ? { resist: [...resist] } : {}), ...(condImmune.size ? { conditionImmune: [...condImmune] } : {}),
    ...(sheet.gear?.length ? { gear: [...sheet.gear] } : {}),
    ...(sheet.look ? { look: { ...sheet.look } } : {}),
  };
  why.prof = [`Level ${level}: ${signed(pb)}`];
  why.attacks = Object.fromEntries(attacks.map((a) => [a.id, [`${nice(a.abil)} ${signed(mod(abil[a.abil]))}`, ...(a.weapon && !weaponTrained(inTable(CONTENT.weapons, a.weapon), [...weaponWords]) ? ['not proficient'] : [`Proficiency ${signed(pb)}`]), ...(a.type === 'ranged' && ranged && !a.id.endsWith('-thrown') ? [`Archery ${signed(ranged)}`] : []), ...(magicPlus[a.id] ? [magicPlus[a.id]] : [])]]));
  if (casters.length) why.spells = [`${nice(castAbil)} ${signed(mod(abil[castAbil]))}`, `Proficiency ${signed(pb)}`, `save DC ${8 + pb + mod(abil[castAbil])}`, `attack ${signed(pb + mod(abil[castAbil]))}`,
    ...casters.filter((k) => k.c.casting.ability !== castAbil).map((k) => `${k.c.name} spells: ${nice(k.c.casting.ability)}, save DC ${8 + pb + mod(abil[k.c.casting.ability])}, attack ${signed(pb + mod(abil[k.c.casting.ability]))}`)];
  if (featCast.length) why.spells = [...(why.spells ?? []), ...featCast];
  for (const k of casters) { const n = bookIds(k)?.size; if (n !== undefined) why.spells.push(`Spellbook: ${n} spell${n === 1 ? '' : 's'}`); }
  // Ability scores: as typed, and what each feat added.
  why.abil = chosen.filter((y) => points(y).length).map((y) => `${y.def.name}: ${points(y).map(([a, n]) => `${nice(a)} +${n}`).join(', ')}`);
  const dm = ABILITIES.filter((a) => scoreBonusOf(sheet, a));
  for (const [a, n] of Object.entries(taken)) why.abil.push(`Drained: ${ABILITY_NAMES[a]} −${n}`);
  if (dm.length) why.abil.push(`DM bonus: ${dm.map((a) => `${ABILITY_NAMES[a]} +${scoreBonusOf(sheet, a)}`).join(', ')}`);
  // The species: what it is, its lineage, the ability its spells would use; or that its entry is not loaded here (Decision 5).
  if (sp) {
    const ab = sp.ability && typeof sheet.species.ability === 'string' && sp.ability.includes(sheet.species.ability) ? sheet.species.ability : null;
    why.species = [`${sp.name}${lin ? ` (${sp.lineage.name}: ${lin.name})` : ''}`, `${nice(record.size)}, Speed ${sp.speed} ft`,
      ...(sp.type !== 'humanoid' ? [`Creature type: ${nice(sp.type)}`] : []), ...(ab ? [`Spellcasting ability for its spells: ${ABILITY_NAMES[ab]}`] : [])];
  } else if (spGone.length) why.species = [`Species "${spGone[0].id.slice(0, 60)}": its entry is not loaded at this table, so it gives no traits.`];
  // A sheet made before species were entered that took an Origin feat at the species' place keeps it (S4, question Q3), and says so.
  else if (Array.isArray(sheet.feats) && sheet.feats.some((x) => x && typeof x === 'object' && x.at === 'species')) why.species = ['No species is named on the sheet: the Origin feat taken at the species\' place is kept until one is.'];
  return { record, why, unrolledHp, taken, missing: [...missingOf(sheet), ...spGone] };
}

// ---------- what is wrong with a sheet ----------

// What the DM's score bonus adds to one ability (0 where there is none); the sheet's field is checked by validate, this only reads it.
const scoreBonusOf = (sheet, a) => (sheet.scoreBonus && Number.isInteger(sheet.scoreBonus[a]) && sheet.scoreBonus[a] > 0 ? Math.min(10, sheet.scoreBonus[a]) : 0);
const SHEET_FIELDS = ['hpRolls', 'name', 'class', 'subclass', 'level', 'classes', 'abilities', 'skills', 'extraSkills', 'expertise', 'choices', 'armour', 'armourCarried', 'shield', 'shieldStowed', 'trainedArmour', 'weapons', 'spells', 'spellsAt', 'book',
  'size', 'speed', 'senses', 'tools', 'gear', 'look', 'feats', 'items', 'attuning', 'copying', 'scoreBonus', 'scores', 'species'];
export function validate(sheet) {
  const bad = [], say = (m) => bad.push(m);
  if (!sheet || typeof sheet !== 'object') return ['A sheet is a record of choices.'];
  for (const k of Object.keys(sheet)) if (!SHEET_FIELDS.includes(k)) say(`"${k}" is not something a sheet has.`);
  if (JSON.stringify(sheet).length > 20000) say('That sheet is too long.');
  const multi = multiclassed(sheet), choose = `Choose a class: ${Object.keys(CONTENT.classes).join(', ')}.`;
  if (multi) {
    // Several classes (Multiclassing): each with its own level, subclass and spells, in the order taken.
    for (const k of ['class', 'level', 'subclass', 'spells', 'spellsAt', 'book']) if (sheet[k] !== undefined) say(`A sheet with several classes keeps "${k}" in each of its classes.`);
    const list = sheet.classes;
    if (!(list.length >= 2 && list.length <= 12)) return [...bad, 'A character with several classes lists 2 to 12 of them, the first class first.'];
    if (!list.every((x) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every((k) => ['class', 'level', 'subclass', 'spells', 'spellsAt', 'book'].includes(k)))) return [...bad, 'Each class is { class, level, subclass?, spells?, spellsAt?, book? }.'];
    if (list.some((x) => !inTable(CONTENT.classes, x.class))) return [...bad, choose];
    if (new Set(list.map((x) => x.class)).size !== list.length) say('A class is listed twice: add its levels together.');
    if (!list.every((x) => Number.isInteger(x.level) && x.level >= 1)) return [...bad, 'Each class has a level of 1 or more.'];
  }
  const c = classOf(sheet), ks = classesOf(sheet);
  if (!c) return [...bad, choose];
  if (!(typeof sheet.name === 'string' && sheet.name.trim() && sheet.name.trim().length <= 40)) say('It needs a name of up to 40 letters.');
  const level = multi ? levelOf(sheet) : sheet.level;
  if (!(Number.isInteger(level) && level >= 1 && level <= 20)) return [...bad, multi ? 'Its class levels add up to 1 to 20.' : 'Its level is 1 to 20.'];
  for (const k of ks) {
    // The SRD subclass, a loaded homebrew one of this class, or a homebrew id whose pack is not loaded (Decision 4: it plays without
    // its features and the DM is told, where an unloaded Shield id is refused: a level 3 sheet cannot be valid without a subclass).
    const sc = subclassOf(k), own = Object.values(CONTENT.subclasses).filter((h) => h.class === k.c.id);
    const there = typeof k.subclass === 'string' && Object.hasOwn(CONTENT.subclasses, k.subclass) ? CONTENT.subclasses[k.subclass] : null;
    const fine = sc !== null || missingSubclass({ ...k, level: 3 });   // `missingSubclass` checks the id's shape
    if (there && there.class !== k.c.id) say(`${k.subclass} is a ${inTable(CONTENT.classes, there.class)?.name ?? there.class} subclass, not a ${k.c.name} one.`);
    else if (typeof k.subclass === 'string' && k.subclass.startsWith('hb-') && !HB_ID.test(k.subclass)) say(`The ${k.c.name}'s subclass is not the id of a homebrew subclass: that is "hb-", the pack's id, a dash and a name, in lower case letters, digits and dashes (hb-ember-folk-oath-of-the-ember).`);
    else if (k.subclass !== undefined && !fine) say(`The ${k.c.name} subclass in the SRD is ${k.c.subclass.name} (${k.c.subclass.id}).${own.length ? ` This table also has ${own.map((h) => `${h.name} (${h.id})`).join(', ')}.` : ''}`);
    if (k.level >= 3 && !fine) say(`A level ${k.level} ${k.c.name} has a subclass: choose ${k.c.subclass.name}${own.length ? ` or one of this table's (${own.map((h) => h.name).join(', ')})` : ''}.`);
  }
  // Who a message is about: "A level 5 Fighter", or for several classes "This character".
  const who = multi ? 'This character' : `A level ${level} ${c.name}`;
  if (!(sheet.abilities && ABILITIES.every((a) => Number.isInteger(sheet.abilities[a]) && sheet.abilities[a] >= 1 && sheet.abilities[a] <= 20))) say('It needs all six ability scores, each 1 to 20 (features that raise them are added for you).');
  const sp = speciesOf(sheet);
  if (sheet.species !== undefined) checkSpecies(sheet, sp, say);
  // With a loaded species, the size is one of the species' and the Speed is the species' own (Decision 2; question Q2: the DM's `setSpeed` is the override in play).
  if (sp) {
    if (sheet.size !== undefined && !sp.sizes.includes(sheet.size)) say(`${article(sp.name)} ${sp.name} is ${sp.sizes.map(nice).join(' or ')}.`);
    if (sheet.speed !== undefined) say(`Speed comes from the species: ${article(sp.name).toLowerCase()} ${sp.name} has ${sp.speed} ft. Take the sheet's own Speed out.`);
  } else {
    if (sheet.size !== undefined && !['small', 'medium'].includes(sheet.size)) say('Its size is Small or Medium.');
    if (sheet.speed !== undefined && !(Number.isInteger(sheet.speed) && sheet.speed >= 5 && sheet.speed <= 60 && sheet.speed % 5 === 0)) say('Its Speed is a multiple of 5 feet.');
  }
  if (bad.some((m) => m.startsWith('It needs all six'))) return bad;
  // Prerequisites (Multiclassing): 13 or more in the primary ability of each of its classes.
  if (multi) for (const k of ks) {
    const rq = k.c.multiclass?.requires;
    if (!rq) { say(`The ${k.c.name} class cannot be combined with another here.`); continue; }
    const ok = rq.all ? rq.all.every((a) => sheet.abilities[a] >= 13) : rq.any.some((a) => sheet.abilities[a] >= 13);
    if (!ok) say(`A character with levels in ${k.c.name} and another class needs ${(rq.all ?? rq.any).map((a) => ABILITY_NAMES[a]).join(rq.all ? ' and ' : ' or ')} of 13 or more.`);
  }
  for (const m of checkHpRolls(sheet, classesOf(sheet))) say(m);
  for (const m of checkScores(sheet)) say(m);            // how the scores were made, if the sheet says (scores.js); a sheet that does not say is not checked
  const { feats, G, abil, abilBase, armourWords, weaponWords, cf, chosen, before, featSkills, trainedSuit, picks } = gather(sheet);
  if (sheet.scoreBonus !== undefined) {
    const sb = sheet.scoreBonus;
    if (!(sb && typeof sb === 'object' && !Array.isArray(sb) && Object.keys(sb).length && Object.keys(sb).every((a) => ABILITIES.includes(a) && Number.isInteger(sb[a]) && sb[a] >= 1 && sb[a] <= 10))) say('A score bonus (scoreBonus) is { ability: n } for one or more of the six abilities, each n a whole number from 1 to 10.');
    else for (const a of Object.keys(sb)) if (abilBase[a] + sb[a] > 30) say(`The DM's bonus of +${sb[a]} would take ${ABILITY_NAMES[a]} past 30 (it is ${abilBase[a]} before the bonus).`);
  }

  // Skills: the class's choices plus any a feature gives.
  const fromClass = c.skills.from === 'any' ? Object.keys(SKILLS) : c.skills.from;
  const extraClass = G.reduce((n, g) => n + (g.skills?.from === 'class' ? g.skills.n : 0), 0), extraAny = G.reduce((n, g) => n + (g.skills?.from === 'any' ? g.skills.n : 0), 0);
  const skills = sheet.skills ?? [];
  if (!Array.isArray(skills) || skills.some((k) => !Object.hasOwn(SKILLS, k))) say('Its skills must be skills.');
  else {
    if (new Set(skills).size !== skills.length) say('A skill is listed twice.');
    const later = ks.slice(1).reduce((n, k) => n + (k.c.multiclass?.skills?.choose ?? 0), 0);       // a skill from Bard, Ranger or Rogue taken later
    const want = c.skills.choose + extraClass + extraAny + later;
    if (multi && skills.length !== want) say(`This character chooses ${want} skill${want === 1 ? '' : 's'} (${c.skills.choose} from the ${c.name} list${later ? `, ${later} from the classes taken later` : ''}${extraClass + extraAny ? `, ${extraClass + extraAny} from features` : ''}); ${skills.length} ${skills.length === 1 ? 'is' : 'are'} ticked.`);
    else if (skills.length !== want) say(`A level ${level} ${c.name} chooses ${want} skill${want === 1 ? '' : 's'}${extraClass + extraAny ? ` (${c.skills.choose} from the class list, and ${extraClass + extraAny} from features)` : ''}; ${skills.length} ${skills.length === 1 ? 'is' : 'are'} ticked.`);
    const onList = skills.filter((k) => fromClass.includes(k)).length;
    if (onList < Math.min(skills.length, c.skills.choose + extraClass)) say(`${c.skills.choose + extraClass} of its skills must come from the ${c.name} list: ${fromClass.map(nice).join(', ')}.`);
  }
  const extra = sheet.extraSkills ?? [];
  if (!Array.isArray(extra) || extra.some((k) => !Object.hasOwn(SKILLS, k))) say('Its background skills must be skills.');
  else if (extra.some((k) => skills.includes(k))) say('A background skill is also ticked as a class skill; choose another class skill.');
  const listed = picks.flatMap((p) => p.got);
  const exp = sheet.expertise ?? [], expMax = G.reduce((n, g) => n + (g.expertise ?? 0), 0);
  if (!Array.isArray(exp) || exp.some((k) => !Object.hasOwn(SKILLS, k))) say('Expertise must be in skills.');
  else {
    if (exp.length > expMax) say(`${who} has Expertise in ${expMax} skill${expMax === 1 ? '' : 's'}; ${exp.length} chosen.`);
    if (exp.some((k) => !skills.includes(k) && !extra.includes(k) && !featSkills.includes(k) && !listed.includes(k))) say('Expertise needs proficiency in the same skill.');
  }

  // Skills a subclass's feature gives from a short list: the sheet's `choices` for the feature names exactly n of them, each on the list and each once. A skill the character already has
  // (from its class, its background, a feat or another feature) may be named: it gives no second proficiency, and `expertise: true` still gives the Expertise (a sheet imported from
  // another system lists every skill the character has, the feature's among them).
  for (const { x, g } of picks) {
    const f = x.f;
    if (fixedSkills(g)) {                                           // no pick: the skills are given; only a background listing it again is told
      if (x.species) for (const k of g.from) if (Array.isArray(sheet.extraSkills) && sheet.extraSkills.includes(k)) say(`${nice(k)} comes from ${f.name}: take it out of the background's skills.`);
      continue;
    }
    const raw = pickedFor(sheet, x), named = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : raw === undefined ? [] : null;
    if (named === null || named.some((k) => typeof k !== 'string')) continue;                       // "Its choices name options." says so
    const names = g.from.map(nice).join(', '), plural = g.n === 1 ? '' : 's', seen = new Set();
    for (const k of named) {
      const word = Object.hasOwn(SKILLS, k) ? nice(k) : `"${k.slice(0, 30)}"`;
      if (!g.from.includes(k)) say(`${f.name}: ${word} is not one of the skills it offers (${names}).`);
      else if (seen.has(k)) say(`${f.name}: ${word} is chosen twice.`);
      seen.add(k);
    }
    if (named.length > g.n) say(`${f.name} gives ${g.n} skill${plural}; ${named.length} are chosen.`);
    else if (named.length < g.n) say(`Choose ${g.n} skill${plural} for ${f.name}: ${names}; ${named.length ? `${named.length} ${named.length === 1 ? 'is' : 'are'} chosen` : 'none is chosen'}.`);
    // A species' skill is the species' own (Decision 2): listed again among the background's, it is told.
    if (x.species) for (const k of named) if (g.from.includes(k) && Array.isArray(sheet.extraSkills) && sheet.extraSkills.includes(k)) say(`${nice(k)} comes from ${f.name}: take it out of the background's skills.`);
  }

  // Choices a feature asks for.
  for (const x of feats) {
    const f = x.f;
    if (!f.options) continue;
    // A species feature's choice is in the sheet's `species.choices`, by the feature's own id (`key`).
    const pick = x.species ? (sheet.species.choices && typeof sheet.species.choices === 'object' && Object.hasOwn(sheet.species.choices, x.key) ? sheet.species.choices[x.key] : undefined) : sheet.choices?.[f.id];
    // Options picked as a list (Metamagic) may be left unchosen: the character then knows none of
    // them yet, and plays as before they were built (the build screen has no list picker yet).
    if (f.pick) {
      if (pick === undefined) continue;
      const list = typeof pick === 'string' ? [pick] : pick;          // one option may be named alone
      const most = pickFor(f, x.cls.c, x.cls.level);                  // a number, or by the class table (Eldritch Invocations)
      if (!(Array.isArray(list) && list.length <= most && new Set(list).size === list.length)) say(`Choose up to ${most} different options for ${f.name}: ${f.options.map((o) => o.name).join(', ')}.`);
      else for (const p of list) {
        const o = f.options.find((y) => y.id === p);
        if (!o) { say(`${f.name} has no option "${p}".`); continue; }
        // An option's prerequisite (#232): a class level, another option taken with it, a spell known.
        const q = o.requires;
        if (q?.level !== undefined && x.cls.level < q.level) say(`${o.name} needs ${x.species ? 'character' : x.cls.c.name} level ${q.level}.`);
        if (q?.option !== undefined && !list.includes(q.option)) say(`${o.name} needs ${f.options.find((y) => y.id === q.option)?.name ?? q.option}.`);
        if (q?.spell !== undefined && !(x.cls.spells ?? []).includes(q.spell)) say(`${o.name} needs ${inTable(CONTENT.spells, q.spell)?.name ?? q.spell} among the ${x.cls.c.name}'s spells.`);
      }
    } else if (pick === undefined) say(`Choose an option for ${f.name}: ${f.options.map((o) => o.name).join(', ')}.`);
    else if (!f.options.some((o) => o.id === pick)) say(`${f.name} has no option "${pick}".`);
  }
  if (sheet.choices?.['additional-fighting-style'] && sheet.choices['additional-fighting-style'] === sheet.choices['fighting-style']) say('Additional Fighting Style must be a different Fighting Style.');
  checkFeats(sheet, { cf, chosen, before, skills: [...(Array.isArray(skills) ? skills : []), ...(Array.isArray(extra) ? extra : [])] }, say);
  checkCopying(sheet, say);
  checkItems(sheet, { armourWords, weaponWords, trainedSuit, multi, who }, say);

  // Armour and weapons.
  if (sheet.armour !== undefined && sheet.armour !== null) {
    const a = inTable(CONTENT.armour, sheet.armour);
    if (!a) say(`"${sheet.armour}" is not armour in the equipment tables.`);
    else if (a.category === 'shield') say(`"${sheet.armour}" is a Shield, not armour: use the Shield field of the sheet.`);
  }
  if (sheet.armourCarried !== undefined) {      // a plain suit carried, not worn (no AC, no Stealth or Strength rule); `equip` puts it on
    const a = typeof sheet.armourCarried === 'string' ? inTable(CONTENT.armour, sheet.armourCarried) : null;
    if (!a || a.category === 'shield') say('The armour a character carries (armourCarried) is the id of a suit of armour in the equipment tables, not a Shield.');
  }
  for (const id of sheet.weapons ?? []) {
    if (id === 'unarmed-strike') continue;
    if (!inTable(CONTENT.weapons, id)) say(`"${id}" is not a weapon in the equipment tables.`);
  }

  // Spells, for each class by its own level, as if it were the only one (Multiclassing, Spells Prepared).
  if (multi && ks.filter((k) => k.c.casting).length > 1 && ks.some((k) => k.c.casting?.kind === 'pact')) say('Pact Magic beside another class\'s Spellcasting is not built yet: the engine keeps one kind of spell slot.');
  for (const k of ks) {
    const cc = k.c, cast = cc.casting, chosen = k.spells ?? [], at = k.level, mine = feats.filter((x) => x.cls.i === k.i).map((x) => x.f.grants).filter(Boolean);
    if (!Array.isArray(chosen)) { say('Its spells are a list.'); continue; }
    if (!cast && chosen.length) { say(`A ${cc.name} has no Spellcasting feature.`); continue; }
    checkSpellsAt(k.spellsAt, chosen, level, `${cc.name} spells`, say);
    if (k.book !== undefined && !BOOKS[cc.id]) say(`A ${cc.name} keeps no spellbook.`);
    if (!cast) continue;
    const lists = listsOf(cc, mine);
    const top = cast.kind === 'pact' ? cast.slotLevel[at - 1] : cast.slots[at - 1].length;
    let cantrips = 0, prepared = 0;
    for (const id of chosen) {
      const sp = inTable(CONTENT.spells, id);
      if (!sp) { say(`"${id}" is not a spell in the game.`); continue; }
      if (!sp.classes.some((x) => lists.has(x))) say(`${sp.name} is not on the ${[...lists].map(nice).join(', ')} spell list${lists.size > 1 ? 's' : ''}.`);
      if (sp.level > top) say(`${sp.name} is level ${sp.level}; a level ${at} ${cc.name} casts spells up to level ${top}.`);
      if (sp.level === 0) cantrips++; else prepared++;
    }
    const maxC = cast.cantrips[at - 1] + mine.reduce((n, g) => n + (g.cantrips ?? 0), 0), maxP = cast.prepared[at - 1];
    if (cantrips > maxC) say(`A level ${at} ${cc.name} knows ${maxC} cantrip${maxC === 1 ? '' : 's'}; ${cantrips} chosen.`);
    if (prepared > maxP) say(`A level ${at} ${cc.name} prepares ${maxP} spells; ${prepared} chosen (spells the class always has prepared are added and do not count).`);
    if (k.book !== undefined && BOOKS[cc.id]) checkBook(k, chosen, level, lists, say);
  }
  for (const k of ['tools', 'gear', 'weapons']) if (sheet[k] !== undefined && !(Array.isArray(sheet[k]) && sheet[k].length <= 60 && sheet[k].every((x) => typeof x === 'string' && x.length <= 60))) say(`Its ${k} are a list of short names.`);
  if (sheet.choices !== undefined && !(sheet.choices && typeof sheet.choices === 'object' && Object.values(sheet.choices).every((v) => typeof v === 'string' || (Array.isArray(v) && v.length <= 10 && v.every((x) => typeof x === 'string'))))) say('Its choices name options.');
  // The same option twice across features that pick from one list (Metamagic at 2 and at 10).
  const picked = feats.filter((x) => x.f.pick).flatMap((x) => [sheet.choices?.[x.f.id] ?? []].flat().map((o) => `${x.f.name}:${o}`));
  if (new Set(picked).size !== picked.length) say('An option is chosen twice.');
  if (sheet.shield !== undefined && typeof sheet.shield !== 'boolean' && typeof sheet.shield !== 'string') say('Shield is true, false or the id of a Shield in the equipment tables.');
  else if (typeof sheet.shield === 'string' && !shieldEntry(sheet)) say(`"${sheet.shield.slice(0, 60)}" is not a Shield in the equipment tables.`);
  if (sheet.trainedArmour !== undefined && !(Array.isArray(sheet.trainedArmour) && sheet.trainedArmour.length >= 1 && sheet.trainedArmour.length <= 3 && new Set(sheet.trainedArmour).size === sheet.trainedArmour.length && sheet.trainedArmour.every((x) => x === 'light' || x === 'medium' || x === 'heavy'))) say('Armour training the DM grants (trainedArmour) is a list of light, medium or heavy, each once.');
  if (sheet.shieldStowed !== undefined && (sheet.shieldStowed !== true || !(sheet.shield === true || typeof sheet.shield === 'string'))) say('A Shield put away (shieldStowed) is true, and only for a sheet that has a Shield.');
  void abil;
  return bad;
}

// ---------- when each spell was chosen, and the spellbook (docs/specs/spells-on-the-sheet.md, Decision 6) ----------
// `spellsAt` beside a list of spells: { spellId: the character level it was chosen at }. A spell with no entry was chosen before levels were kept.
// In a class it names only spells of the class's list, at a level the character has. In a feat or a species (`list` null) an entry left over from a
// spell since taken off, or from a level since taken back, is allowed: a client that does not know the field carries it along unchanged while it
// changes the spells beside it. `keepSpellLevels` drops the leftovers whenever the game takes the sheet.
const isRec = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
function checkSpellsAt(at, list, level, what, say) {
  if (at === undefined) return;
  const most = list ? level : 20;
  if (!isRec(at) || Object.keys(at).length > 200 || !Object.values(at).every((n) => Number.isInteger(n) && n >= 1 && n <= most)) return say(`The levels its ${what} were chosen at (spellsAt) are { spell: level }, each a whole number from 1 to ${most}.`);
  if (list) for (const id of Object.keys(at)) if (!list.includes(id)) say(`spellsAt names "${id.slice(0, 60)}", which is not among its ${what}.`);
}
// The classes that keep a spellbook (SRD "Spellbook", the Wizard's): six level 1 spells to begin with and two for each class level after 1; and what a
// feature adds for free: the Evoker's Evocation Savant (level 3), two Evocation spells and one more each time a new level of spell slots comes, which
// comes to as many as the highest slot level.
const BOOKS = { wizard: { start: 6, each: 2, savant: { feature: 'evocation-savant', school: 'evocation' } } };
const bookIds = (k) => (k.c && BOOKS[k.c.id] && Array.isArray(k.book) ? new Set(k.book.map((x) => x?.id)) : null);
const topSlot = (c, level) => (c.casting.kind === 'pact' ? c.casting.slotLevel[level - 1] : c.casting.slots[level - 1].length);
// The spell lists a class may choose from: its own, and any its subclass (or another grant of that class) opens.
const listsOf = (c, grants) => new Set([c.id, ...grants.flatMap((g) => g.spellLists ?? [])]);
// How many spells a class's book may hold by its level, those copied into it aside: { own, free, school }, or null for a class that keeps none.
export function bookRoom(k) {
  const b = k.c ? BOOKS[k.c.id] : null;
  if (!b || !(k.level >= 1 && k.level <= 20)) return null;
  const savant = subclassOf(k)?.features?.find((f) => f.id === b.savant.feature && f.level <= k.level);
  return { own: b.start + b.each * (k.level - 1), free: savant ? topSlot(k.c, k.level) : 0, school: b.savant.school };
}
// ---------- copying a found spell into the book (SRD "Copying a Spell into the Book"; build notes SS5) ----------
// "For each level of the spell, the transcription takes 2 hours and costs 50 GP."
export function copyCost(id) { const level = inTable(CONTENT.spells, id)?.level ?? 0; return { level, minutes: 120 * level, gp: 50 * level }; }
const scribe = (sheet) => classesOf(sheet).find((k) => k.c && BOOKS[k.c.id]) ?? null;
// Why this sheet cannot copy the spell into its book, in words; null when it can. A level 1+ Wizard spell "of a level you can prepare" (by the Wizard's own level), not already there.
export function copyProblem(sheet, id) {
  const k = scribe(sheet);
  if (!k) return 'Only a Wizard keeps a spellbook.';
  const sp = typeof id === 'string' ? inTable(CONTENT.spells, id) : null;
  if (!sp) return 'No such spell.';
  if (!sp.level) return `${sp.name} is a cantrip; a spellbook holds spells of level 1 and up.`;
  const grants = () => gather(sheet).feats.filter((x) => x.cls?.i === k.i).map((x) => x.f.grants).filter(Boolean);
  if (!sp.classes.includes(k.c.id) && !sp.classes.some((x) => listsOf(k.c, grants()).has(x))) return `${sp.name} is not a ${k.c.name} spell.`;
  if (sp.level > topSlot(k.c, k.level)) return `${sp.name} is level ${sp.level}; a level ${k.level} ${k.c.name} can prepare spells up to level ${topSlot(k.c, k.level)}.`;
  if (bookOf(k).some((x) => x.id === id)) return `${sp.name} is already in the spellbook.`;
  return null;
}
// The sheet with the spell copied into its book (the caller has asked `copyProblem`): `copied`, so it counts against none of the book's own picks.
export function copyInto(sheet, id) {
  const out = structuredClone(sheet), k = scribe(out), to = multiclassed(out) ? out.classes[k.i] : out;
  to.book = [...bookOf(k), { id, at: levelOf(out), copied: true }];
  if (out.copying?.spell === id) delete out.copying;
  return out;
}
// A level-up sent without a spell copied into the book (a build sheet opened before the copy) keeps it.
export function keepCopied(before, after) {
  const was = scribe(before), out = structuredClone(after), now = scribe(out);
  const to = now && (multiclassed(out) ? out.classes[now.i] : out);
  if (!was || !Array.isArray(to?.book)) return after;
  const have = new Set(to.book.map((x) => x?.id)), lost = bookOf(was).filter((x) => x.copied && !have.has(x.id));
  if (!lost.length) return after;
  to.book = [...to.book, ...structuredClone(lost)];
  return out;
}
function checkCopying(sheet, say) {
  const c = sheet.copying;
  if (c === undefined) return;
  if (!isRec(c) || !Object.keys(c).every((f) => f === 'spell' || f === 'scroll') || (c.scroll !== undefined && c.scroll !== true) || !scribe(sheet) || !inTable(CONTENT.spells, c.spell)?.level) say('copying is { spell, scroll? }: a spell of level 1 and up a Wizard has asked to copy into the spellbook.');
}
// `lists`: the spell lists the class may choose from (its own, and any a subclass opens), as the prepared spells are held to.
function checkBook(k, chosen, level, lists, say) {
  const book = k.book, cc = k.c;
  if (!Array.isArray(book) || book.length > 400 || !book.every((x) => isRec(x) && typeof x.id === 'string' && Object.keys(x).every((f) => ['id', 'at', 'copied'].includes(f))
    && (x.at === undefined || (Number.isInteger(x.at) && x.at >= 1 && x.at <= level)) && (x.copied === undefined || x.copied === true))) return say(`Its spellbook is a list of { id, at?, copied? }: a spell, the character level it was added at (1 to ${level}), and copied: true for one copied into it.`);
  const ids = new Set(book.map((x) => x.id));
  if (ids.size !== book.length) say('A spell is in the spellbook twice.');
  for (const x of book) {
    const sp = inTable(CONTENT.spells, x.id);
    if (!sp) { say(`"${x.id.slice(0, 60)}" is not a spell in the game.`); continue; }
    if (sp.level === 0) { say(`${sp.name} is a cantrip; a spellbook holds spells of level 1 and up.`); continue; }
    if (!sp.classes.some((x) => lists.has(x))) say(`${sp.name} is not on the ${[...lists].map(nice).join(', ')} spell list${lists.size > 1 ? 's' : ''}, so it is not in the spellbook.`);
    // "Each of these spells must be of a level for which you have spell slots": by the level it was added at where that is known (with several classes, that class's level then was at most this).
    const then = Math.min(x.at ?? k.level, k.level);
    if (sp.level > topSlot(cc, then)) say(`${sp.name} is level ${sp.level}; a level ${then} ${cc.name} adds spells up to level ${topSlot(cc, then)} to the spellbook.`);
  }
  const room = bookRoom(k), own = book.filter((x) => !x.copied), other = own.filter((x) => inTable(CONTENT.spells, x.id)?.school !== room.school);
  if (own.length > room.own + room.free || other.length > room.own) say(`A level ${k.level} ${cc.name}'s spellbook holds ${room.own} spells${room.free ? ` and ${room.free} more of the ${nice(room.school)} school` : ''}, besides those copied into it; ${own.length} are in it.`);
  for (const id of chosen) if (inTable(CONTENT.spells, id)?.level > 0 && !ids.has(id)) say(`${CONTENT.spells[id].name} is prepared but is not in the spellbook.`);
}

// ---------- changing spells by the rules (docs/specs/spells-on-the-sheet.md, "What the rules allow", Decisions 3 and 6) ----------
// How many of a class's cantrips and prepared spells may be replaced, and when, from reference/srd52/srd52-flow.txt (each class's "Cantrips" and "Changing Your
// Prepared Spells"): `level`, on gaining a level of that class; `long`, on finishing a Long Rest; `short`, a Short Rest (the Wizard's Memorize Spell, from level 5).
const ANY = Infinity;
const ON_LEVEL = { cantrip: { level: 1 }, prepared: { level: 1 } }, ANY_ON_REST = { cantrip: { level: 1 }, prepared: { long: ANY } }, ONE_ON_REST = { cantrip: { level: 1 }, prepared: { long: 1 } };
const SPELL_RULES = {
  bard: ON_LEVEL, sorcerer: ON_LEVEL, warlock: ON_LEVEL,
  cleric: ANY_ON_REST, druid: ANY_ON_REST,
  paladin: ONE_ON_REST, ranger: ONE_ON_REST,                   // (their cantrips are Blessed Warrior's and Druidic Warrior's)
  wizard: { cantrip: { long: 1 }, prepared: { long: ANY, short: 1, shortFrom: 5 } },
};
// The species' pick that a Long Rest may change: the High Elf's cantrip (species.md, S2).
const restPick = (sheet, key) => sheet.species?.id === 'elf' && sheet.species.lineage === 'high-elf' && key === 'prestidigitation';
const spellName = (id) => inTable(CONTENT.spells, id)?.name ?? String(id);
const partOf = (id) => (inTable(CONTENT.spells, id)?.level === 0 ? 'cantrip' : 'prepared');
// The spells a class always has prepared at this level (its subclass's, its features'), as derive adds them.
function alwaysOf(sheet, k) {
  const out = new Set(classFeatures(sheet).filter((x) => x.cls.i === k.i).flatMap((x) => x.f.grants?.spells ?? []));
  for (const [l, list] of Object.entries(subclassOf(k)?.spells ?? {})) if (+l <= k.level) list.forEach((id) => out.add(id));
  return out;
}
// Every list of chosen spells on a sheet, each with a key that is the same on the sheet after a change: { key, kind, name, ids, at, k?, x?, pick? }.
function spellLists(sheet) {
  const out = [];
  for (const k of classesOf(sheet)) if (k.c) out.push({ key: `class:${k.c.id}`, kind: 'class', name: k.c.name, ids: listOf(k.spells), at: k.spellsAt, k });
  for (const x of Array.isArray(sheet.feats) ? sheet.feats : []) {
    const def = isRec(x) ? inTable(CONTENT.feats, x.id) : null;
    if (def?.spellPick) out.push({ key: `feat:${x.at}:${x.id}`, kind: 'feat', name: def.name, ids: listOf(x.spells), at: x.spellsAt, x });
  }
  for (const y of innateOf(sheet, speciesFeatures(sheet))) if (y.inn.pick) out.push({ key: `species:${y.x.key}`, kind: 'species', name: y.x.f.name, ids: y.ids, at: sheet.species.spellsAt, pick: y.x.key, swaps: restPick(sheet, y.x.key) });
  return out;
}
// What a change of sheet does to its spells, list by list: [{ key, kind, name, out, in, freed, fresh, ... }], those with nothing changed left out. `freed`: taken off
// because the class now always has it prepared, which takes nothing's place. `fresh`: a list the sheet did not have before (a new class, a new feat).
export function spellDiff(before, after) {
  const had = new Map(spellLists(before).map((l) => [l.key, l])), res = [];
  for (const l of spellLists(after)) {
    const was = had.get(l.key), old = was?.ids ?? [], gone = old.filter((id) => !l.ids.includes(id));
    const always = l.kind === 'class' && gone.length ? alwaysOf(after, l.k) : new Set();
    const d = { ...l, was, fresh: !was, out: gone.filter((id) => !always.has(id)), freed: gone.filter((id) => always.has(id)), in: l.ids.filter((id) => !old.includes(id)) };
    if (d.out.length || d.freed.length || d.in.length) res.push(d);
  }
  return res;
}
// How many of a list's spells of one part may be replaced at a moment. A class with no row above is not judged.
function mayReplace(l, part, moment, gained) {
  if (l.kind === 'feat') return moment === 'level' ? 1 : 0;       // Magic Initiate: one of its spells, whichever, on gaining any level
  if (l.kind === 'species') return l.swaps && moment === 'long' ? 1 : 0;
  const all = Object.hasOwn(SPELL_RULES, l.k.c.id) ? SPELL_RULES[l.k.c.id] : null;
  if (!all) return ANY;
  const r = all[part];
  if (moment === 'level') return gained.has(l.k.c.id) ? r.level ?? 0 : 0;
  if (moment === 'short') return l.k.level >= (r.shortFrom ?? 1) ? r.short ?? 0 : 0;
  return r[moment] ?? 0;
}
const useKey = (l, part) => (l.kind === 'class' ? `${l.key}:${part}` : l.key);
// When a list may change, in words.
function whenWords(l, part) {
  if (l.kind === 'feat') return `${l.name} replaces one of its spells when the character gains a level`;
  if (l.kind === 'species') return l.swaps ? `${l.name} is replaced after a Long Rest, one cantrip for one` : `The spell picked for ${l.name} stays`;
  const r = SPELL_RULES[l.k.c.id][part], c = l.k.c.name, one = part === 'cantrip' ? 'one cantrip' : 'one prepared spell';
  if (r.level) return `A ${c} replaces ${one} on gaining a ${c} level`;
  return `${r.long === ANY ? `A ${c} changes prepared spells after a Long Rest` : `A ${c} replaces ${one} after a Long Rest`}${r.short && l.k.level >= r.shortFrom ? ', and one after a Short Rest' : ''}`;
}
// What is wrong with a change of spells at a moment, in words; empty when the rules allow it. Pure: it compares two sheets that `validate` accepts, and it does not say
// again what `validate` says (how many, which list, of what level). `moment`: 'level' (a level gained: the class is the one whose level rose), 'long', 'short', 'new', or
// 'correct' (the DM's Edit); the last two are bound by nothing here. `used`: what a window after a rest has used already ({ key: n }; engine/characters.js, respell).
// A place that is open (a list shorter than its number) may be filled whenever a level is gained, or at a moment its list may change.
export function spellChanges(before, after, moment, used = {}) {
  if (moment === 'new' || moment === 'correct') return [];
  const bad = [], had = new Map(classesOf(before).map((k) => [k.c?.id, k])), rest = moment !== 'level';
  const gained = new Set(classesOf(after).filter((k) => k.c && k.level > (had.get(k.c.id)?.level ?? 0)).map((k) => k.c.id));
  const fix = rest ? 'a mistake on the sheet is the DM\'s to correct' : 'to correct the sheet, use Edit';
  for (const l of spellDiff(before, after)) {
    if (l.fresh) { if (rest) bad.push(`A rest changes spells and nothing else; ${fix}.`); continue; }
    if (l.kind === 'feat' && l.was.x.list !== undefined && l.x.list !== l.was.x.list) bad.push(`${l.name} keeps the spell list it was taken with (${nice(String(l.was.x.list))}); ${fix}.`);
    const parts = l.kind === 'class' ? ['cantrip', 'prepared'] : [null];
    for (const part of parts) {
      const mine = (ids) => (part ? ids.filter((id) => partOf(id) === part) : ids), out = mine(l.out), into = mine(l.in);
      if (!out.length && !into.length) continue;
      const most = mayReplace(l, part, moment, gained), left = most - (Number.isInteger(used?.[useKey(l, part)]) ? used[useKey(l, part)] : 0);
      if (out.length > left || (rest && most === 0)) bad.push(`${whenWords(l, part)}; ${most > 0 && most < ANY ? `${out.length + (most - left)} would be replaced` : `${(out.length ? out : into).map(spellName).join(', ')} cannot change now`}: ${fix}.`);
    }
  }
  for (const k of classesOf(after)) {
    const was = had.get(k.c?.id);
    if (!k.c || !BOOKS[k.c.id] || !was) continue;
    const old = new Set(bookOf(was).map((x) => x.id)), now = Array.isArray(k.book) ? k.book : null;
    const lost = now ? [...old].filter((id) => !now.some((x) => x.id === id)) : [], more = now ? now.filter((x) => !old.has(x.id)) : [];
    if (lost.length) bad.push(`A spellbook only grows: ${lost.map(spellName).join(', ')} stay${lost.length === 1 ? 's' : ''} in it; ${fix}.`);
    const copied = more.filter((x) => x.copied || rest);
    if (copied.length) bad.push(`A ${k.c.name} adds spells to the spellbook on gaining a ${k.c.name} level; copying ${copied.map((x) => spellName(x.id)).join(', ')} into it is the DM's to allow, with Edit.`);
    if (rest) for (const id of listOf(k.spells)) if (partOf(id) === 'prepared' && !old.has(id)) bad.push(`${spellName(id)} is not in the spellbook.${was.book === undefined ? ' It holds only the prepared spells: add the others at the next level, or ask the DM.' : ''}`);
  }
  return bad;
}
// The book of a class that keeps one; a sheet from before books were kept is read as one that holds its prepared spells, added before levels were kept.
const bookOf = (k) => (Array.isArray(k.book) ? k.book : listOf(k.spells).filter((id) => partOf(id) === 'prepared').map((id) => ({ id })));
// What a change uses of a window's allowance: `used` with this change added ({ key: how many replaced }), and whether the window has anything left to give.
export function spellUse(before, after, used = {}) {
  const out = { ...used };
  for (const l of spellDiff(before, after)) for (const id of l.out) { const k = useKey(l, partOf(id)); out[k] = (Number.isInteger(out[k]) ? out[k] : 0) + 1; }
  return out;
}
export const spellWindow = (sheet, moment, used = {}) => spellLists(sheet).some((l) => (l.kind !== 'class' ? [null] : l.k.c.casting && Object.hasOwn(SPELL_RULES, l.k.c.id) ? ['cantrip', 'prepared'] : [])
  .some((part) => mayReplace(l, part, moment, new Set()) - (used?.[useKey(l, part)] ?? 0) > 0));
// The new sheet with the level each spell was chosen at, and the spellbook, kept by the game. Every place that changes a character's sheet goes through it, so a client that
// does not know the fields (it sends a sheet without them) loses nothing: a spell the character had keeps what was recorded of it (nothing, where nothing was: chosen before levels
// were kept), and a new one is recorded at the character's level now. Only the DM's correction ('correct') may say otherwise. With no sheet before, the sheet stands as it was sent.
export function keepSpellLevels(before, after, moment) {
  const out = structuredClone(after);
  if (!before) return out;
  const now = levelOf(out), had = new Map(spellLists(before).map((l) => [l.key, l])), own = (o, id) => (isRec(o) && Object.hasOwn(o, id) && Number.isInteger(o[id]) ? o[id] : undefined);
  const stamp = (to, key, ids, sent) => {
    const was = had.get(key), at = {};
    for (const id of ids) {
      const n = (moment === 'correct' ? own(sent, id) : undefined) ?? (was?.ids.includes(id) ? own(was.at, id) : now);
      if (n !== undefined && inTable(CONTENT.spells, id)) at[id] = Math.min(n, now);
    }
    if (Object.keys(at).length) to.spellsAt = at; else delete to.spellsAt;
  };
  const lists = spellLists(out);
  for (const l of lists) {
    if (l.kind === 'feat') { stamp(l.x, l.key, l.ids, l.at); continue; }        // `l.x` is the feat's own entry on the copy
    if (l.kind !== 'class') continue;
    const to = multiclassed(out) ? out.classes[l.k.i] : out, was = had.get(l.key);
    // A spell the class now always has prepared (a domain's, at the level that brings it) gives its place back.
    if (moment === 'level' && was && to.spells) { const a = alwaysOf(before, was.k), b = alwaysOf(out, l.k); to.spells = to.spells.filter((id) => !b.has(id) || a.has(id)); }
    stamp(to, l.key, listOf(to.spells), l.at);
    if (BOOKS[l.k.c.id]) {
      const book = keepBook(was?.k, { ...l.k, spells: to.spells }, moment, now, !!was && l.k.level < was.k.level);
      if (book) to.book = book; else delete to.book;
    }
  }
  if (isRec(out.species) && speciesOf(out)) {
    const at = {};
    for (const l of lists) if (l.kind === 'species' && isRec(out.species.spells) && Object.hasOwn(out.species.spells, l.pick)) { const o = {}; stamp(o, l.key, l.ids, l.at); Object.assign(at, o.spellsAt); }
    if (Object.keys(at).length) out.species.spellsAt = at; else delete out.species.spellsAt;
  }
  return out;
}
// The spellbook after a change. At a level or a rest: the one there was, with what the level adds (the spells sent in the book, and any newly prepared one: a client with no spellbook
// screen picks prepared spells, and a prepared spell is one that is in the book). At the DM's correction: the book sent, else the one there was with what is newly prepared; what that puts
// past the book's room is marked as copied into it. A sheet with no book, corrected, still has none.
function keepBook(was, k, moment, now, lowered) {
  const old = was ? bookOf(was) : [], known = new Map(old.map((x) => [x.id, x])), prepared = listOf(k.spells).filter((id) => partOf(id) === 'prepared');
  const sent = Array.isArray(k.book) ? k.book : null;
  if (moment !== 'correct') {
    const more = moment === 'level' ? [...new Set([...(sent ?? []).map((x) => x.id), ...prepared])].filter((id) => !known.has(id)) : [];
    return [...structuredClone(old), ...more.map((id) => ({ id, at: now }))];
  }
  if (sent) return sent.map((x) => ({ ...x, ...(x.at === undefined && was && !known.has(x.id) ? { at: now } : x.at === undefined && known.get(x.id)?.at ? { at: Math.min(now, known.get(x.id).at) } : {}) }));
  if (!was || was.book === undefined) return null;
  let book = [...structuredClone(old), ...prepared.filter((id) => !known.has(id)).map((id) => ({ id, at: now }))];
  const room = bookRoom(k), over = () => { const mine = book.filter((x) => !x.copied); return mine.length > room.own + room.free || mine.filter((x) => inTable(CONTENT.spells, x.id)?.school !== room.school).length > room.own; };
  if (lowered) {        // a level taken back takes back what it added
    book = book.filter((x) => prepared.includes(x.id) || (!(x.at > now) && inTable(CONTENT.spells, x.id)?.level <= topSlot(k.c, k.level))).map((x) => (x.at > now ? { ...x, at: now } : x));
    for (let i = book.length - 1; i >= 0 && over(); i--) if (!book[i].copied && !prepared.includes(book[i].id)) book.splice(i, 1);
  }
  for (let i = book.length - 1; i >= 0 && over(); i--) if (!book[i].copied) book[i] = { ...book[i], copied: true };
  return book;
}
// `base` with the spells of `sent` and nothing else of it (engine/characters.js, respell), or null when the two differ in anything but their spells. (A player is not sent an item's `from`.)
export function withSpells(base, sent) {
  const LISTS = ['spells', 'spellsAt', 'book'], holders = (x) => [x, ...(Array.isArray(x.classes) ? x.classes : []), ...(Array.isArray(x.feats) ? x.feats : []), x.species].filter(isRec);
  const bare = (x) => {
    const y = structuredClone(x);
    for (const h of holders(y)) for (const f of LISTS) delete h[f];
    for (const it of Array.isArray(y.items) ? y.items : []) if (isRec(it)) delete it.from;
    return JSON.stringify(y, (_, v) => (isRec(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
  };
  if (bare(base) !== bare(sent)) return null;
  const out = structuredClone(base), from = holders(sent);
  holders(out).forEach((h, i) => { for (const f of LISTS) if (from[i][f] !== undefined) h[f] = structuredClone(from[i][f]); else delete h[f]; });
  return out;
}

// ---------- a species on a sheet ----------
const SPECIES_ENTRY = ['id', 'lineage', 'ability', 'choices', 'spells', 'spellsAt'];
const article = (name) => (/^[AEIOU]/.test(name) ? 'An' : 'A');
// The sheet's `species` (Decision 2): its shape, then, for a loaded species, its lineage, its ability and its choices. A homebrew id whose pack is
// not loaded here is kept (Decision 5: the character must still load) and nothing in it is checked against a species it cannot see.
function checkSpecies(sheet, sp, say) {
  const s = sheet.species;
  if (!s || typeof s !== 'object' || Array.isArray(s) || typeof s.id !== 'string' || Object.keys(s).some((k) => !SPECIES_ENTRY.includes(k))) return say('Its species is { id, lineage?, ability?, choices?, spells?, spellsAt? }: the species, its lineage, the ability its spells use, its features\' choices, and the spells a feature leaves to pick.');
  checkSpellsAt(s.spellsAt, null, levelOf(sheet), 'species spells', say);
  if (!sp) {
    if (HB_ID.test(s.id)) return;
    const known = Object.values(CONTENT.species).map((x) => `${x.name} (${x.id})`);
    return say(s.id.startsWith('hb-') ? 'Its species is not the id of a homebrew species: that is "hb-", the pack\'s id, a dash and a name, in lower case letters, digits and dashes.'
      : `There is no species "${s.id.slice(0, 60)}" in the game${known.length ? `: choose ${known.join(', ')}` : ' (no species is entered yet)'}.`);
  }
  if (sp.lineage) {
    const names = sp.lineage.options.map((o) => o.name).join(', ');
    if (s.lineage === undefined) say(`Choose the ${sp.lineage.name} of the ${sp.name}: ${names}.`);
    else if (!sp.lineage.options.some((o) => o.id === s.lineage)) say(`The ${sp.name}'s ${sp.lineage.name} is one of ${names}; "${String(s.lineage).slice(0, 60)}" is not.`);
  } else if (s.lineage !== undefined) say(`The ${sp.name} has no lineage to choose.`);
  if (sp.ability) {
    const names = sp.ability.map((a) => ABILITY_NAMES[a]).join(', ');
    if (s.ability === undefined) say(`Choose the ability the ${sp.name}'s spells use: ${names}.`);
    else if (!sp.ability.includes(s.ability)) say(`The ${sp.name}'s spells use ${names}; "${String(s.ability).slice(0, 20)}" is not one of them.`);
  } else if (s.ability !== undefined) say(`The ${sp.name} has no spellcasting ability to choose.`);
  if (s.choices !== undefined) {
    const lin = lineageOf(sp, sheet), open = new Set([...sp.features, ...(lin ? lin.features : [])].filter((f) => f.options || (Array.isArray(f.grants?.skills?.from) && !fixedSkills(f.grants.skills))).map((f) => f.id));
    if (!(s.choices && typeof s.choices === 'object' && !Array.isArray(s.choices) && Object.values(s.choices).every((v) => typeof v === 'string' || (Array.isArray(v) && v.length <= 10 && v.every((x) => typeof x === 'string'))))) say('Its species\' choices name options.');
    else for (const k of Object.keys(s.choices)) if (!open.has(k)) say(`The ${sp.name}${lin ? ` (${lin.name})` : ''} has no feature "${k.slice(0, 60)}" with options to choose.`);
  }
  // `spells` (S2): the spells a feature leaves to pick (`innate.pick`), by the feature's own id: exactly as many as the pick asks, each once, each of its list and level.
  if (s.spells !== undefined) {
    const lin = lineageOf(sp, sheet), total = levelOf(sheet), open = new Map([...sp.features, ...(lin ? lin.features : [])].filter((f) => f.grants?.innate?.pick && f.level <= total).map((f) => [f.id, f]));
    if (!(s.spells && typeof s.spells === 'object' && !Array.isArray(s.spells) && Object.keys(s.spells).length <= 12 && Object.values(s.spells).every((v) => typeof v === 'string' || (Array.isArray(v) && v.length <= 4 && v.every((x) => typeof x === 'string'))))) say('Its species\' spells name the spells picked for a feature: { featureId: spell or [spells] }.');
    else for (const [k, v] of Object.entries(s.spells)) {
      const f = open.get(k);
      if (!f) { say(`The ${sp.name}${lin ? ` (${lin.name})` : ''} has no feature "${k.slice(0, 60)}" with a spell to pick.`); continue; }
      const p = f.grants.innate.pick, list = [v].flat(), what = `${p.level === 0 ? 'cantrip' : `level ${p.level} spell`}${p.n === 1 ? '' : 's'} of the ${inTable(CONTENT.classes, p.list)?.name ?? nice(p.list)} list`;
      if (list.length !== p.n || new Set(list).size !== list.length) say(`${f.name}: pick ${p.n} ${what}.`);
      for (const id of list) {
        const d = inTable(CONTENT.spells, id);
        if (!d) say(`${f.name}: "${id.slice(0, 60)}" is not a spell in the game.`);
        else if (d.level !== p.level || !(d.classes ?? []).includes(p.list)) say(`${f.name}: ${d.name} is not a ${p.level === 0 ? 'cantrip' : `level ${p.level} spell`} of the ${inTable(CONTENT.classes, p.list)?.name ?? nice(p.list)} list.`);
      }
    }
  }
  // A feature that leaves a pick open and lists no spell to stand until then needs the pick.
  { const lin = lineageOf(sp, sheet), total = levelOf(sheet);
    for (const f of [...sp.features, ...(lin ? lin.features : [])]) {
      const inn = f.grants?.innate;
      if (inn?.pick && !inn.spells && f.level <= total && !(s.spells && typeof s.spells === 'object' && Object.hasOwn(s.spells, f.id))) say(`Pick ${inn.pick.n} ${inn.pick.level === 0 ? 'cantrip' : `level ${inn.pick.level} spell`}${inn.pick.n === 1 ? '' : 's'} of the ${inTable(CONTENT.classes, inn.pick.list)?.name ?? nice(inn.pick.list)} list for ${f.name} (the sheet's species spells).`);
    } }
}

// ---------- feats on a sheet ----------
const FEAT_ENTRY = ['id', 'at', 'abilities', 'skills', 'tools', 'list', 'ability', 'spells', 'spellsAt'];
const CATEGORY_NAMES = { origin: 'an Origin', general: 'a General', 'fighting-style': 'a Fighting Style', 'epic-boon': 'an Epic Boon' };
// Does the character have a feature of this kind (a feat's prerequisite): its own id, or a later class's ("paladin-fighting-style").
const hasFeature = (cf, id) => cf.some((x) => !x.option && (x.f.id === id || x.f.id.endsWith(`-${id}`)));
// The SRD's rules for taking feats ("Parts of a Feat"): the place's category, the prerequisite, taken
// once unless repeatable, and each choice the feat asks for. A choice left out is allowed (it adds nothing).
function checkFeats(sheet, { cf, chosen, before, skills }, say) {
  if (sheet.feats === undefined) return;
  if (!Array.isArray(sheet.feats) || sheet.feats.length > 30) return say('Its feats are a list of { id, at } and the feat\'s choices.');
  const slots = featSlots(sheet, cf), used = new Set();
  for (const x of sheet.feats) {
    if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some((k) => !FEAT_ENTRY.includes(k))) { say('A feat is { id, at } and the feat\'s choices: abilities, skills, tools, list, ability, spells, spellsAt.'); continue; }
    const def = inTable(CONTENT.feats, x.id);
    if (!def) { say(`There is no feat "${String(x.id)}" in the game.`); continue; }
    const slot = slots.find((sl) => sl.at === x.at);
    const spHere = x.at === 'species' ? speciesOf(sheet) : null;
    if (!slot && spHere) { say(`${def.name}: ${article(spHere.name).toLowerCase()} ${spHere.name} has no place for an Origin feat (a species has one only with a trait that gives it, as the Human's Versatile does). Take the feat at "species" out, or take it at another place.`); continue; }
    if (!slot) { say(`${def.name}: "${String(x.at)}" is not a place this character has for a feat (${slots.map((sl) => sl.at).join(', ')}).`); continue; }
    if (used.has(slot.at)) say(`Two feats are taken at ${slot.name}.`);
    used.add(slot.at);
  }
  // Fighting Style feats chosen with a class's Fighting Style feature (its `choices`).
  const styles = cf.filter((x) => x.option && x.f.feat).map((x) => x.f.feat);
  const had = [];
  chosen.forEach((y, i) => {
    const { def, x, slot } = y, pr = def.prerequisite ?? {}, was = before[i];
    if (slot.category === 'origin' && def.category !== 'origin') say(`${slot.name} takes an Origin feat; ${def.name} is ${CATEGORY_NAMES[def.category]} feat.`);
    if (pr.level && slot.level < pr.level) say(`${def.name} needs level ${pr.level}; ${slot.name} comes at level ${slot.level}.`);
    if (pr.abilities && !pr.abilities.any.some((a) => was[a] >= pr.abilities.min)) say(`${def.name} needs ${pr.abilities.any.map((a) => ABILITY_NAMES[a]).join(' or ')} of ${pr.abilities.min} or more.`);
    if (pr.feature && !hasFeature(cf, pr.feature)) say(`${def.name} needs the ${nice(pr.feature)} feature.`);
    const again = had.filter((z) => z.def.id === def.id);
    if (again.length && !def.repeatable) say(`${def.name} can be taken only once.`);
    // A feat repeatable "by list" (Magic Initiate) needs its list on every copy, and no two copies share one (#635).
    if (def.repeatable === 'list') {
      const all = def.spellPick?.lists ?? [], names = (ids) => ids.map(nice).join(', '), taken = again.map((z) => z.x.list).filter((l) => typeof l === 'string' && all.includes(l));
      if (x.list === undefined) say(`${def.name}: choose a spell list (${names(all)}) for this copy; each copy needs its own${taken.length ? `, and ${names(taken)} ${taken.length === 1 ? 'is' : 'are'} already taken` : ''}.`);
      else if (taken.includes(x.list)) say(`${def.name} is taken again only with another spell list: ${nice(String(x.list))} is already taken (taken: ${names(taken)}).`);
    }
    if (styles.includes(def.id)) say(`${def.name} is already this character's Fighting Style.`);
    had.push(y);
    // Ability points: so many, to the abilities the feat names, none above its maximum.
    if (x.abilities !== undefined) {
      const inc = def.increase, list = x.abilities && typeof x.abilities === 'object' && !Array.isArray(x.abilities) ? Object.entries(x.abilities) : null;
      if (!inc) say(`${def.name} raises no ability score.`);
      else if (!list || list.some(([a, n]) => !inc.from.includes(a) || !Number.isInteger(n) || n < 1)) say(`${def.name} raises ${inc.from.length === 6 ? 'any ability score' : inc.from.map((a) => ABILITY_NAMES[a]).join(' or ')}: give whole points to ${inc.from.length === 6 ? 'abilities' : 'those'}.`);
      else if (list.reduce((t, [, n]) => t + n, 0) !== inc.points || (inc.points === 1 && list.length !== 1)) say(`${def.name} gives ${inc.points === 2 ? '+2 to one ability score or +1 to two' : '+1 to one ability score'}.`);
      else for (const [a, n] of list) if (was[a] + n > inc.max) say(`${def.name} can't raise ${ABILITY_NAMES[a]} above ${inc.max} (it is ${was[a]}).`);
    }
    // Skills and tools (Skilled): up to so many, each one the character is not yet proficient in.
    if (x.skills !== undefined || x.tools !== undefined) {
      const sk = x.skills ?? [], tl = x.tools ?? [];
      if (!def.proficiencies) say(`${def.name} gives no skills or tools.`);
      else if (!Array.isArray(sk) || !Array.isArray(tl) || sk.some((k) => !Object.hasOwn(SKILLS, k)) || tl.some((t) => typeof t !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t) || t.length > 40)) say(`${def.name}: its skills are skills and its tools are kebab-case names such as thieves-tools.`);
      else {
        if (sk.length + tl.length > def.proficiencies.n) say(`${def.name} gives ${def.proficiencies.n} skills or tools; ${sk.length + tl.length} chosen.`);
        const earlier = [...skills, ...had.slice(0, -1).flatMap((z) => listOf(z.x.skills))];
        for (const k of sk) if (earlier.includes(k)) say(`${def.name}: the character is already proficient in ${nice(k)}.`);
        if (new Set(sk).size !== sk.length || new Set(tl).size !== tl.length) say(`${def.name}: a skill or tool is chosen twice.`);
        if ((sheet.tools ?? []).some((t) => tl.includes(t))) say(`${def.name}: the character already has that tool.`);
      }
    }
    // Spells (Magic Initiate): a list, an ability, and so many cantrips and level 1 spells from that list.
    const sp = def.spellPick;
    checkSpellsAt(x.spellsAt, null, levelOf(sheet), `${def.name} spells`, say);
    if (x.list !== undefined || x.ability !== undefined || x.spells !== undefined) {
      if (!sp) say(`${def.name} gives no spells.`);
      else {
        if (x.list !== undefined && !sp.lists.includes(x.list)) say(`${def.name} takes its spells from the ${sp.lists.map(nice).join(', ')} list.`);
        if (x.ability !== undefined && !sp.abilities.includes(x.ability)) say(`${def.name}'s spellcasting ability is ${sp.abilities.map((a) => ABILITY_NAMES[a]).join(', ')}.`);
        if (x.spells !== undefined) {
          if (!Array.isArray(x.spells) || x.spells.some((id) => !inTable(CONTENT.spells, id))) say(`${def.name}: its spells must be spells in the game.`);
          else {
            if (x.list === undefined) say(`${def.name}: choose a spell list before its spells.`);
            for (const id of x.spells) if (x.list !== undefined && !inTable(CONTENT.spells, id).classes.includes(x.list)) say(`${inTable(CONTENT.spells, id).name} is not on the ${nice(String(x.list))} spell list.`);
            const c0 = x.spells.filter((id) => inTable(CONTENT.spells, id).level === 0).length, c1 = x.spells.filter((id) => inTable(CONTENT.spells, id).level === 1).length;
            if (x.spells.some((id) => inTable(CONTENT.spells, id).level > 1)) say(`${def.name} gives cantrips and level 1 spells only.`);
            if (c0 > sp.cantrips || c1 > sp.level1) say(`${def.name} gives ${sp.cantrips} cantrips and ${sp.level1} level 1 spell.`);
            if (new Set(x.spells).size !== x.spells.length) say(`${def.name}: a spell is chosen twice.`);
            if (x.spells.length && x.ability === undefined) say(`${def.name}: choose its spellcasting ability.`);
          }
        }
      }
    }
  });
}

// The places a sheet has for a feat, for a screen that offers them: each place with the feat taken there
// (or null), the feats the character could take there now (`offer`, by validate), and what the taken
// feat still leaves to choose (`open`: "abilities", "skills", "list", "ability", "spells").
export function featChoices(sheet) {
  const slots = featSlots(sheet), list = Array.isArray(sheet?.feats) ? sheet.feats : [];
  return slots.map((sl) => {
    const taken = list.find((x) => x?.at === sl.at) ?? null, others = { ...sheet, feats: list.filter((x) => x?.at !== sl.at) };
    const was = new Set(validate(others));
    // A feat repeatable by list is tried with the first list the other copies have not taken (none left: not offered).
    const offer = Object.values(CONTENT.feats).filter((d) => {
      const e = { id: d.id, at: sl.at };
      if (d.repeatable === 'list') { const free = (d.spellPick?.lists ?? []).find((l) => !others.feats.some((x) => x?.id === d.id && x.list === l)); if (free === undefined) return false; e.list = free; }
      return validate({ ...others, feats: [...others.feats, e] }).every((p) => was.has(p));
    }).map((d) => d.id);
    const def = taken && inTable(CONTENT.feats, taken.id), open = [];
    if (def?.increase && taken.abilities === undefined) open.push('abilities');
    if (def?.proficiencies && (taken.skills ?? []).length + (taken.tools ?? []).length < def.proficiencies.n) open.push('skills');
    if (def?.spellPick) { for (const k of ['list', 'ability']) if (taken[k] === undefined) open.push(k); if ((taken.spells ?? []).length < def.spellPick.cantrips + def.spellPick.level1) open.push('spells'); }
    return { ...sl, taken, offer, open };
  });
}

// ---------- magic items on a sheet ----------
// `from`: the id of the lasting effect that made it (a `grant` step: Goodberry); it goes when that effect ends, wherever it is.
const ITEM_ENTRY = ['id', 'item', 'base', 'type', 'spell', 'equipped', 'attuned', 'charges', 'from', 'active'];
// Can the character cast a spell by its own traits or features (an item's Attunement "by a Spellcaster")?
const castsSpells = (sheet) => classesOf(sheet).some((k) => k.c?.casting && k.level >= (k.c.casting.from ?? 1) && (k.c.casting.cantrips[k.level - 1] > 0 || (k.c.casting.kind === 'pact' ? k.c.casting.slots[k.level - 1] > 0 : k.c.casting.slots[k.level - 1]?.length > 0)))
  || (Array.isArray(sheet.feats) && sheet.feats.some((x) => inTable(CONTENT.feats, x?.id)?.spellPick && Array.isArray(x.spells) && x.spells.length));
// What a character may attune to: the item needs it, and the character meets its prerequisite (SRD "Attunement Prerequisites").
export function attuneProblem(sheet, def) {
  if (!def.attune) return `${def.name} does not need Attunement.`;
  if (def.attune.by && !classesOf(sheet).some((k) => def.attune.by.includes(k.c?.id))) return `Only a ${def.attune.by.map(nice).join(', ').replace(/, ([^,]*)$/, ' or $1')} can attune to ${def.name}.`;
  if (def.attune.spellcaster && !castsSpells(sheet)) return `Only a spellcaster can attune to ${def.name}.`;
  return null;
}
// The SRD's rules for items: what each is and is made from, where it is worn, how many of a kind (one pair of
// footwear, of gloves, of bracers, one suit of armour, one headwear, one cloak, one Shield, three Ioun Stones),
// and Attunement (its prerequisite, three items at most, one copy of an item).
function checkItems(sheet, { armourWords, weaponWords, trainedSuit, multi, who }, say) {
  if (sheet.items === undefined) { if (sheet.attuning !== undefined) say('There is no item to attune to.'); return; }
  if (!Array.isArray(sheet.items) || sheet.items.length > 60) return say('Its items are a list of up to 60.');
  const keys = new Set(), worn = {}, attuned = [];
  for (const x of sheet.items) {
    if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some((k) => !ITEM_ENTRY.includes(k))) { say('An item is { id, item } with base, type, spell, equipped, attuned, charges, from or active.'); continue; }
    if (!(typeof x.id === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x.id) && x.id.length <= 12) || keys.has(x.id)) say('Each item has its own short id, like "i1".');
    keys.add(x.id);
    const def = inTable(CONTENT.items, x.item);
    if (!def) { say(`There is no magic item "${String(x.item)}" in the game.`); continue; }
    const name = itemName(def, x);
    if (x.from !== undefined && !(typeof x.from === 'string' && /^fx\d{1,9}$/.test(x.from))) say(`${name}: from is the id of a lasting effect.`);
    for (const k of ['equipped', 'attuned', 'active']) if (x[k] !== undefined && typeof x[k] !== 'boolean') say(`${name}: ${k} is true or false.`);
    if (x.active !== undefined && !switchUse(def)) say(`${name} is not switched on or off.`);
    // What it is made from.
    if (def.base) {
      const b = itemBase(def, x), want = def.base.weapon ?? def.base.armour;
      if (!b) say(x.base !== undefined ? `${def.name} can't be made from "${String(x.base)}".` : `Choose what ${def.name} is: ${want === 'any' ? (def.base.weapon ? 'any weapon' : 'any armour') : want === 'melee' ? 'any Melee weapon' : want.map((id) => (inTable(CONTENT.weapons, id) ?? inTable(CONTENT.armour, id)).name).join(' or ')}.`);
    } else if (x.base !== undefined) say(`${def.name} is not made from another item.`);
    if (def.variant === 'damageType' ? !DAMAGE_TYPES.includes(x.type) : x.type !== undefined) say(def.variant === 'damageType' ? `Choose the damage type of ${def.name}.` : `${def.name} has no damage type to choose.`);
    if (def.variant === 'spell' ? !inTable(CONTENT.spells, x.spell) : x.spell !== undefined) say(def.variant === 'spell' ? `Name the spell on the ${def.name}.` : `${def.name} holds no spell.`);
    if (x.charges !== undefined && !(def.charges && Number.isInteger(x.charges) && x.charges >= 0 && x.charges <= def.charges.max)) say(def.charges ? `${name} has 0 to ${def.charges.max} charges.` : `${name} has no charges.`);
    // Worn or held.
    if (x.equipped === true && def.wear !== 'carried') (worn[def.wear] ??= []).push(name);
    // Armour worn without training, a Shield used without it (no AC), or a weapon without proficiency is allowed: derive() applies what the SRD says (Armor Training; Proficiency Bonus on attack rolls).
    // Attunement.
    if (x.attuned === true) {
      const why = attuneProblem(sheet, def);
      if (why) say(why); else attuned.push(x.item);
    }
  }
  if (sheet.armour && worn.armour) say(`It wears ${inTable(CONTENT.armour, sheet.armour)?.name ?? 'armour'} and ${worn.armour[0]}: one suit of armour at a time.`);
  if (sheet.shield && !sheet.shieldStowed && worn.shield) say(`It holds a Shield and ${worn.shield[0]}: one Shield at a time.`);
  const WORDS = { feet: 'pair of footwear', hands: 'pair of gloves or gauntlets', wrists: 'pair of bracers', armour: 'suit of armour', head: 'item of headwear', cloak: 'cloak', shield: 'Shield' };
  for (const [k, list] of Object.entries(worn)) if (WEAR_ONE.includes(k) && list.length > 1) say(`One ${WORDS[k]} at a time: ${list.join(' and ')}.`);
  if ((worn.orbit ?? []).length > ORBIT_MAX) say(`Up to ${ORBIT_MAX} Ioun Stones orbit a head at once.`);
  if (attuned.length > attuneMax(sheet)) say(`A creature is attuned to ${attuneMax(sheet)} magic items at most; ${attuned.length} are marked attuned.`);
  const twice = attuned.find((id, i) => attuned.indexOf(id) !== i);
  if (twice) say(`Attuned to two copies of ${inTable(CONTENT.items, twice).name}: one at most.`);
  // The item it will spend its next Short Rest attuning to, or ending its Attunement to.
  const at = sheet.attuning;
  if (at !== undefined) {
    const x = at && typeof at === 'object' && Object.keys(at).every((k) => ['item', 'end'].includes(k)) && (at.end === undefined || typeof at.end === 'boolean') ? sheet.items.find((y) => y?.id === at.item) : null;
    const def = x && inTable(CONTENT.items, x.item);
    if (!def) say('Attuning names an item the character has.');
    else if (at.end) { if (x.attuned !== true) say(`It is not attuned to ${itemName(def, x)}.`); }
    else if (x.attuned === true) say(`It is already attuned to ${itemName(def, x)}.`);
    else { const why = attuneProblem(sheet, def); if (why) say(why); }
  }
}
