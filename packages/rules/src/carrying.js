// What a hero carries and weighs it against (docs/specs/rules-expansion.md, R12: Encumbrance; SRD "Carrying Capacity"). Pure: the content to
// search is passed in (as gearnames.js), so modifiers.js may use it without a cycle. The engine never guesses a weight: a name that no table
// has weighs nothing and is listed in `unknown`.
import { gearNamed, isMaterial, plainName, readPriced, splitCount } from './gearnames.js';
import { SIZES } from './content/sizes.js';

const SIZE_ORDER = Object.keys(SIZES);
const CARRY = { tiny: 7.5, small: 15, medium: 15, large: 30, huge: 60, gargantuan: 120 };      // times Strength; drag, lift or push is twice it
const COINS_A_POUND = 50;
const SPELLBOOK = 3;                                                                            // the Wizard's Spellbook (its class text)
const ALIAS = { 'crossbow bolt': 'bolt', 'crossbow bolts': 'bolts' };                           // Fantasy Grounds' name of the SRD's Bolts
const round = (n) => Math.round(n * 1000) / 1000;

// The other ways a written name (without its count) may name a table entry, and no looser than these: turned round at its comma
// ("Clothes, Fine"), and without words in brackets ("Rations (1 Day)").
export function spellings(base) {
  const bare = base.replace(/\s*\([^()]*\)$/, '');
  const turned = (x) => { const m = /^([^,]+),\s*([^,]+)$/.exec(x); return m ? [`${m[2]} ${m[1]}`] : []; };
  return [...new Set([base, ...turned(base), bare, ...turned(bare)])].map((x) => ALIAS[plainName(x)] ?? x);
}

// What one name in `gear` is: { id, name, pounds, count } of a thing with a weight, { none: true } of a known thing with none, or null.
function find(written, content) {
  const { base, form, n } = splitCount(written);
  const counted = form === 'bare' ? 1 : n;
  if (plainName(base) === 'spellbook') return { id: 'spellbook', name: 'Spellbook', each: SPELLBOOK, count: counted };
  const forms = spellings(base);
  for (const x of [written, ...forms]) {
    let hit = gearNamed(x, content);
    if (!hit) continue;
    // "Druidic Focus (Quarterstaff)" is the Quarterstaff it also is, so that one staff is not counted twice.
    if (/focus \(quarterstaff\)$/.test(plainName(base)) && content.weapons.quarterstaff) hit = { ...hit, kind: 'weapon', id: 'quarterstaff' };
    const e = content[hit.kind === 'gear' ? 'gear' : hit.kind === 'weapon' ? 'weapons' : 'armour'][hit.id];
    return { id: hit.id, name: e.name, each: (e.weight ?? 0) / (e.bundle ?? 1), count: x !== written && form !== 'bare' ? n : hit.count };
  }
  // A magic item kept by name (a creature with no sheet): its base weapon or armour, and nothing where the SRD gives it none.
  const plus = /^(.+?) \+\d$/.exec(base);
  if (plus) { const under = find(plus[1], content); if (under) return { ...under, count: counted }; }
  for (const x of forms) {
    const def = Object.values(content.items).find((i) => plainName(i.name) === plainName(x));
    if (!def) continue;
    const under = baseOf(def, {}, content);
    return under ? { id: under.id, name: under.name, each: under.weight ?? 0, count: counted } : { none: true };
  }
  // A priced spell material (materials.js): the SRD gives it no weight, so it counts nothing and is not an unknown thing.
  const priced = readPriced(written);
  if (priced.gp !== null && Object.values(content.spells ?? {}).some((sp) => [sp.material ?? []].flat().some((m) => isMaterial(priced.base, m)))) return { none: true };
  return null;
}
// The mundane weapon or armour a magic item is made from, or null (as derive.js `itemBase`, which this module may not import).
function baseOf(def, x, content) {
  if (def.wear === 'shield') return content.armour.shield ?? null;
  const b = def.base;
  if (!b) return null;
  const pool = b.weapon !== undefined ? content.weapons : content.armour, want = b.weapon ?? b.armour;
  const id = x.base ?? (Array.isArray(want) && want.length === 1 ? want[0] : null);
  return id !== null && Object.hasOwn(pool, id) ? pool[id] : null;
}
// A name is read often (every Speed), so what the SRD's tables say of it is kept. Not while a table's homebrew is lent to the lookups.
const KNOWN = new Map();
const lent = (content) => ['weapons', 'armour', 'items'].some((k) => Object.keys(content[k]).some((id) => id.startsWith('hb-')));
function reader(content) {
  if (lent(content)) return (g) => find(g, content);
  return (g) => { if (!KNOWN.has(g)) { if (KNOWN.size > 4000) KNOWN.clear(); KNOWN.set(g, find(g, content)); } return KNOWN.get(g); };
}

// Who is counted: a hero (never a monster, an object or a summon) with a character sheet or a list of gear.
export const countsLoad = (e) => e?.kind === 'pc' && !e.object && !!(e.sheet || e.gear);

// What `e` carries: { pounds, items: [{ name, count, pounds }], unknown: [names], carry, drag, band }, `band` 'clear', 'half' (over half of
// what it can carry), 'over' (over what it can carry) or 'drag' (over what it can drag, lift or push). `larger`: sizes it counts as beyond its
// own (Powerful Build). In another form nothing is counted. A creature with no Strength score has no limit (`carry` null).
export function loadOf(e, content, larger = 0) {
  const at = Math.max(0, SIZE_ORDER.indexOf(SIZES[e.size] ? e.size : 'medium'));
  const size = SIZE_ORDER[Math.max(0, Math.min(SIZE_ORDER.length - 1, at + larger))];
  const carry = Number.isFinite(e.abil?.str) ? e.abil.str * CARRY[size] : null, drag = carry === null ? null : carry * 2;
  const out = { pounds: 0, items: [], unknown: [], carry, drag, band: 'clear' };
  if (e.form) return out;
  const read = reader(content);
  // By thing: how many are named in `gear`, how many are ready or worn, how many of those lie on the ground.
  const things = new Map();
  const of = (id, name, each) => { let t = things.get(id); if (!t) things.set(id, t = { name, each, gear: 0, ready: 0, loose: 0 }); return t; };
  for (const g of Array.isArray(e.gear) ? e.gear : []) {
    const hit = read(String(g));
    if (!hit) out.unknown.push(String(g));
    else if (!hit.none) of(hit.id, hit.name, hit.each).gear += hit.count;
  }
  const sheet = e.sheet ?? {};
  const has = (pool, id) => (typeof id === 'string' && Object.hasOwn(content[pool], id) ? content[pool][id] : null);
  const ready = (w) => { if (w) of(w.id, w.name, w.weight ?? 0).ready += 1; };
  for (const id of Array.isArray(sheet.weapons) ? sheet.weapons : []) ready(has('weapons', id));
  ready(has('armour', sheet.armour));
  ready(has('armour', sheet.armourCarried));
  ready(has('armour', sheet.shield === true ? 'shield' : sheet.shield));
  // Magic items: each its own thing, by its base weapon or armour (or the table's own weight, as a Potion of Healing has).
  const magic = new Map();
  for (const x of Array.isArray(sheet.items) ? sheet.items : []) {
    const def = has('items', x?.item);
    const under = def && (baseOf(def, x, content) ?? has('gear', x.item));
    if (under) magic.set(`item-${x.id}`, { name: def.name, each: under.weight ?? 0, gear: 0, ready: 1, loose: 0 });
  }
  // A weapon that was dropped or thrown lies on the ground (`e.loose`): it is not carried.
  for (const l of Array.isArray(e.loose) ? e.loose : []) { const t = things.get(l?.key) ?? magic.get(l?.key); if (t) t.loose += 1; }
  const coins = Object.values(e.coins ?? {}).reduce((n, v) => n + (Number.isFinite(v) && v > 0 ? v : 0), 0);
  if (coins) out.items.push({ name: 'Coins', count: coins, pounds: round(coins / COINS_A_POUND) });
  const sheetGear = new Set((Array.isArray(sheet.gear) ? sheet.gear : []).map((g) => read(String(g))?.id));
  for (const [id, t] of [...things, ...magic]) {
    // Named in both places it is one thing, counted by the greater number. A sheet whose own gear list names it too mirrors the readied one.
    const count = sheetGear.has(id) && t.gear ? Math.max(t.gear, t.ready) - t.loose : Math.max(t.gear, t.ready - t.loose);
    if (count > 0) out.items.push({ name: t.name, count, pounds: round(t.each * count) });
  }
  out.pounds = round(out.items.reduce((n, x) => n + x.pounds, 0));
  if (carry !== null) out.band = out.pounds > drag ? 'drag' : out.pounds > carry ? 'over' : out.pounds > carry / 2 ? 'half' : 'clear';
  return out;
}

// What a band does to a Speed (the rule's choice decides whether 'half' is a band at all: modifiers.js `burdenOf`).
export const ladenSpeed = (band, speed) => (band === 'drag' ? 0 : band === 'over' ? Math.min(speed, 5) : band === 'half' ? Math.max(0, speed - 10) : speed);
