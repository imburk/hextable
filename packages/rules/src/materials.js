// Spell materials (docs/specs/rules-expansion.md, Decision 8 and R12; SRD "Material (M)" and "Spellcasting Focus"): what the table rule
// `spell-materials` asks of a hero who casts, whether it is there, and what is used up. Pure: it reads the game and the caster's record, which is
// all a hero's own player is sent, so the client may ask it for a spell's card. `spendMaterials` alone changes the creature given.
//
// The rule: `ignore` (the default) asks nothing. `focus-or-pouch`: a Material component with no price that is not used up needs a Component Pouch or
// a Spellcasting Focus of the caster's class; one with a price, or used up, is the DM's. `track`: the SRD's rule, so that one must be in the gear too.
// Never a monster, and never a cast from an item or by something that needs no Material component.
import { CONTENT, SPELLS } from './content/index.js';
import { gearNamed, isMaterial, plainName, readPriced, splitCount, writePriced } from './gearnames.js';
import { countsLoad, spellings } from './carrying.js';
import { tableRule } from './tablerules.js';
import { parsePrice, pay } from './market.js';

// Features that say their holder casts a spell without its Material component, however it is cast (SRD Dragon Companion).
const NO_MATERIAL = { 'dragon-companion': 'summon-dragon' };

// What a class may focus with (`casting.focus` of the class data), in words; a bare family name in gear is a focus of it.
const FOCUS_WORDS = { arcane: 'an Arcane Focus', druidic: 'a Druidic Focus', holy: 'a Holy Symbol', instrument: 'a Musical Instrument', spellbook: 'a Spellbook' };
const FAMILY_NAMES = Object.fromEntries(Object.entries(FOCUS_WORDS).map(([kind, words]) => [plainName(words.replace(/^an? /, '')), kind]));
// SRD "Magic Items": unless its description notes otherwise, a rod, a staff or a wand can be used as an Arcane Focus.
const ITEM_FOCUS = { rod: 'arcane', staff: 'arcane', wand: 'arcane' };

const own = (table, id) => (typeof id === 'string' && Object.hasOwn(table, id) ? table[id] : null);
const gearNames = (e) => (Array.isArray(e.gear) ? e.gear.map(String) : []);

// Does the hero carry a Component Pouch, and which kinds of focus?
function carried(e) {
  const out = { pouch: false, kinds: new Set() };
  for (const g of gearNames(e)) {
    const { base, form, n } = splitCount(g);
    if (form !== 'bare' && !n) continue;
    for (const x of spellings(base)) {
      const hit = gearNamed(x, CONTENT), thing = hit?.kind === 'gear' ? own(CONTENT.gear, hit.id) : null;
      if (thing?.pouch) out.pouch = true;
      const kind = thing?.focus ?? own(FAMILY_NAMES, plainName(x));
      if (kind) out.kinds.add(kind);
    }
  }
  const lying = new Set((Array.isArray(e.loose) ? e.loose : []).map((l) => l?.key));
  for (const x of Array.isArray(e.sheet?.items) ? e.sheet.items : []) {
    const kind = own(ITEM_FOCUS, own(CONTENT.items, x?.item)?.category);
    if (kind && !lying.has(`item-${x.id}`)) out.kinds.add(kind);
  }
  return out;
}

// The kinds of focus the class the spell is cast with allows. With several classes: those that prepared it, else those whose list has it, and of those
// the ones whose ability it is cast with; where that does not tell, any one of them.
function focusKinds(e, sp) {
  const sheet = e.sheet, several = Array.isArray(sheet?.classes);
  const ids = several ? sheet.classes.map((x) => x?.class) : sheet ? [sheet.class] : Array.isArray(e.classes) ? e.classes.map((x) => x?.id) : [String(e.cls ?? '').toLowerCase()];
  let list = ids.map((id) => own(CONTENT.classes, id)).filter((c) => c?.casting?.focus);
  if (several) {
    const prepared = list.filter((c) => sheet.classes.find((x) => x?.class === c.id)?.spells?.includes(sp.id));
    const listed = list.filter((c) => sp.def.classes?.includes(c.id));
    list = prepared.length ? prepared : listed.length ? listed : list;
    const ability = e.spellAbil?.[sp.id] ?? e.castAbil, by = list.filter((c) => c.casting.ability === ability);
    if (by.length) list = by;
  }
  return [...new Set(list.flatMap((c) => c.casting.focus))];
}

// ---------- words ----------
const sentence = (list, last) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} ${last} ${list.at(-1)}` : list[0]);
const itemWords = (m) => sentence([m.item].flat(), 'or');
const gpWords = (gp) => `${gp.toLocaleString('en-US')} GP`;
const article = (name) => (/^[aeiou]/i.test(name) ? 'an' : 'a');
function wantWords(m) {
  const name = itemWords(m), worth = m.gp ? ` worth ${gpWords(m.gp)} or more` : '';
  if (m.weapon) return 'a weapon in hand';
  if (m.coin) return `${m.count ?? 1} ${name}${(m.count ?? 1) > 1 ? 's' : ''} in the purse`;
  if (m.together) return `${name}s${m.gp ? ` worth ${gpWords(m.gp)} or more together` : ''}`;
  if (m.count) return `${m.count} ${name}s${worth}${m.gp ? ' each' : ''}`;
  return `${m.stuff ? '' : `${article(name)} `}${name}${worth}`;
}

// For a spell's card: each priced or used-up component in words, in the order of `materialsFor`'s `needs`; and what the hero carries that covers a
// component with no price ('a Holy Symbol', 'a Component Pouch'), or null.
export const materialWords = (sp) => [sp.def.material ?? []].flat().map((m) => ({ words: wantWords(m), many: !!(m.count > 1 || m.together), stuff: !!m.stuff }));
export function coverWords(e, sp) {
  const has = carried(e), kind = focusKinds(e, sp).find((k) => has.kinds.has(k));
  return kind ? FOCUS_WORDS[kind] : has.pouch ? 'a Component Pouch' : null;
}

// ---------- what a name with no price is (DEBT T543) ----------
// What a bare name counts at: the pack's cost for a thing of its gear table, the cheapest holy symbol's for the family's bare name. { name, gp }, or null:
// no other price is ever guessed.
function packThing(base) {
  const worth = (g) => parsePrice(g?.cost) / 100 || null;
  if (plainName(base) === 'holy symbol') {
    const gp = Math.min(...Object.values(CONTENT.gear).filter((g) => g.focus === 'holy').map(worth).filter(Boolean));
    return { name: 'Holy Symbol', gp };
  }
  const hit = gearNamed(base, CONTENT), thing = hit?.kind === 'gear' ? own(CONTENT.gear, hit.id) : null, gp = worth(thing);
  return gp === null ? null : { name: thing.name, gp };
}
// Is a written thing what `m` asks for, by its own name or by the name of the pack's thing it is ("Holy Symbol (emblem)" is an Emblem)?
const asked = (base, m, pack = packThing(base)) => isMaterial(base, m) || (!!pack && isMaterial(pack.name, m));
// Is a bought or taken thing of this name, worth `cp`, to be written with its price? When a priced component of some spell (the pack's, or the table's
// homebrew while it is lent) asks for it and the bare name would count for less.
export function pricedInGear(name, cp) {
  if (readPriced(name).gp !== null) return false;
  const pack = packThing(name);
  if ((pack?.gp ?? 0) * 100 >= cp) return false;
  return Object.values(SPELLS).some((sp) => [sp.def.material ?? []].flat().some((m) => m.gp && !m.coin && !m.weapon && asked(name, m, pack)));
}

// ---------- what is in the gear ----------
const cp = (gp) => Math.round(gp * 100);
// Picks what pays for one priced material: `units`, the matching entries as [{ at, cp, n }] (n: how many are still free). Returns [{ at, cp, take }]
// (`take`: the value used of one unit), or null when there is not enough. The cheapest that is enough is used.
function pick(m, units) {
  const need = cp(m.gp ?? 0), count = m.count ?? 1, sorted = [...units].sort((a, b) => a.cp - b.cp || a.at - b.at);
  const each = sorted.flatMap((u) => Array.from({ length: Math.min(u.n, 200) }, () => u));
  if (m.stuff) {                                  // divided by value: several entries add up, the smallest used first
    let left = need * count;
    if (each.reduce((n, u) => n + u.cp, 0) < left) return null;
    const out = [];
    for (const u of each) { if (left <= 0) break; const take = Math.min(u.cp, left); out.push({ u, take }); left -= take; }
    return out;
  }
  if (m.together) {                               // whole things that add up: the small ones first, then those not needed are put back
    const chosen = [];
    let sum = 0;
    for (const u of each) { if (sum >= need) break; chosen.push(u); sum += u.cp; }
    if (sum < need) return null;
    for (let i = 0; i < chosen.length;) { if (sum - chosen[i].cp >= need) { sum -= chosen[i].cp; chosen.splice(i, 1); } else i++; }
    return chosen.map((u) => ({ u, take: u.cp }));
  }
  const enough = each.filter((u) => u.cp >= need).slice(0, count);
  return enough.length < count ? null : enough.map((u) => ({ u, take: u.cp }));
}

// The whole of it: what the cast needs, whether it is there, and what would be used. Not exported: `materialsFor` is its public face.
function reckon(s, e, spell, opts) {
  const out = { ok: true, why: '', needs: [], by: null, used: [], coins: null, notes: [] };
  const rule = tableRule(s, 'spell-materials');
  if (rule === 'ignore' || !countsLoad(e) || opts.item || opts.via?.freeCast?.components === 'none') return out;
  const sp = typeof spell === 'string' ? own(SPELLS, spell) : spell;
  if (!sp?.def.components?.includes('m') || (e.feats ?? []).some((f) => NO_MATERIAL[f.id] === sp.id)) return out;
  const track = rule === 'track';

  if (sp.def.costly !== true) {
    if (opts.subtle) return out;                  // Subtle Spell waives a component with no price that is not used up, and only that
    const has = carried(e), kinds = focusKinds(e, sp);
    if (has.kinds.size && kinds.some((k) => has.kinds.has(k))) out.by = 'focus';
    else if (has.pouch) out.by = 'pouch';
    else {
      out.ok = false;
      out.why = `${e.name} needs ${sentence(['a Component Pouch', ...kinds.map((k) => FOCUS_WORDS[k])], 'or')} to cast ${sp.name}.`;
    }
    return out;
  }

  const list = [sp.def.material ?? []].flat();
  if (!list.length) {                             // a homebrew spell that does not say what it is
    out.notes.push(`${sp.name}'s Material component has a price or is used up, and its entry does not say what it is: the DM settles it.`);
    return out;
  }
  const names = gearNames(e), priced = names.map((g) => readPriced(g)), spentUnits = new Map(), missing = [], unpriced = new Set();
  for (const m of list) {
    const need = { item: itemWords(m), gp: m.gp ?? null, count: m.count ?? 1, consumed: m.consumed === true, have: null };
    out.needs.push(need);
    if (m.weapon) {                               // True Strike: any weapon the hero has ready, which the engine can see
      need.have = (e.attacks ?? []).some((a) => own(CONTENT.weapons, a?.weapon));
      if (!need.have) missing.push(wantWords(m));
      continue;
    }
    if (!track) {
      out.notes.push(`${sp.name}'s Material component (${wantWords(m)}${m.consumed ? ', which the spell uses up' : ''}) is not checked: the DM settles it.`);
      continue;
    }
    if (m.note) out.notes.push(`${sp.name}: ${m.note}`);
    if (m.coin) {
      const price = cp(m.gp ?? 0) * (m.count ?? 1), paid = pay(out.coins?.purse ?? e.coins ?? {}, price);
      need.have = paid.ok === true;
      if (!paid.ok) missing.push(wantWords(m));
      else if (m.consumed) out.coins = { purse: paid.purse, price };
      continue;
    }
    const units = [];
    priced.forEach((r, at) => {
      const pack = packThing(r.base);
      if (!asked(r.base, m, pack)) return;
      const gp = r.gp ?? pack?.gp ?? null;
      if (gp === null) { if (r.count) unpriced.add(r.base); return; }
      const free = r.count - (spentUnits.get(at) ?? 0);
      if (free > 0) units.push({ at, cp: cp(gp), n: free });
    });
    const chosen = pick(m, units);
    need.have = !!chosen;
    if (!chosen) { missing.push(wantWords(m)); continue; }
    for (const { u, take } of chosen) {
      spentUnits.set(u.at, (spentUnits.get(u.at) ?? 0) + 1);
      if (m.consumed) out.used.push({ at: u.at, cp: u.cp, take, stuff: m.stuff ? itemWords(m) : null });
    }
  }
  if (missing.length) {
    out.ok = false;
    const no = unpriced.size ? ` (the ${sentence([...unpriced], 'and')} carried: its price is not written)` : '';
    out.why = `${e.name} needs ${sentence(missing, 'and')} to cast ${sp.name}${no}.`;
  }
  return out;
}

// What the rule asks of `e` to cast `spell` (its `SPELLS` entry, or its id): { ok, why, needs: [{ item, gp, count, consumed, have }], by }. `why` is one
// sentence, empty when `ok`; `needs` are the components with a price or used up, `have` null where the rule leaves one to the DM; `by` is what covers a
// component with no price: 'focus', 'pouch' or null. `opts`: { subtle, item, via (the feature the spell is cast through) }.
export function materialsFor(s, e, spell, opts = {}) {
  const { ok, why, needs, by } = reckon(s, e, spell, opts);
  return { ok, why, needs, by };
}

// Takes what the cast uses up, as the slot is spent: the gear or the purse changes, with one `gear` event (`why: 'spell'`; a `coins` event for the
// purse), and the DM is told what is left to them. Returns whether anything was taken.
export function spendMaterials(s, e, spell, opts, ev) {
  const plan = reckon(s, e, spell, opts), sp = typeof spell === 'string' ? SPELLS[spell] : spell, told = [];
  if (plan.used.length) {
    const byEntry = new Map();
    for (const u of plan.used) byEntry.set(u.at, [...(byEntry.get(u.at) ?? []), u]);
    const gone = [], stuffs = new Map();         // what was used, in words: a stuff divided by value is said once, with the whole value taken
    // From the end, so that a splice moves no entry still to be changed.
    for (const at of [...byEntry.keys()].sort((a, b) => b - a)) {
      const list = byEntry.get(at), { base, gp, count } = readPriced(String(e.gear[at])), { cp: unit, stuff } = list[0];
      const taken = list.reduce((n, u) => n + u.take, 0), whole = list.filter((u) => u.take === unit).length, part = list.find((u) => u.take < unit);
      const rest = count - whole - (part ? 1 : 0);
      const left = gp === null ? (rest > 1 ? `${base} x${rest}` : base) : writePriced(base, unit / 100, rest);      // a bare name stays bare
      e.gear.splice(at, 1, ...(rest ? [left] : []), ...(part ? [writePriced(base, (unit - part.take) / 100)] : []));
      if (stuff) stuffs.set(stuff, { base, cp: (stuffs.get(stuff)?.cp ?? 0) + taken });
      else gone.unshift(writePriced(base, unit / 100, whole));
    }
    gone.push(...[...stuffs.values()].map((x) => writePriced(x.base, x.cp / 100)));
    ev.push({ type: 'gear', id: e.id, item: gone.join(', '), why: 'spell', taken: true });      // no count of what is left: names alone do not say what each is worth
    told.push(...gone);
  }
  if (plan.coins) {
    e.coins = plan.coins.purse;
    ev.push({ type: 'coins', id: e.id, coins: { ...e.coins }, why: 'spell', taken: { cp: plan.coins.price }, spell: sp.name });
    told.push(`${plan.coins.price} CP`);
  }
  const notes = [...(told.length && sp.def.tier !== 'auto' ? [`The engine took ${told.join(' and ')} from ${e.name} for ${sp.name}: the DM does not take it again.`] : []), ...plan.notes];
  if (notes.length) ev.push({ type: 'manual', actor: e.id, name: sp.name, partial: true, text: notes.join(' ') });
  return told.length > 0;
}
