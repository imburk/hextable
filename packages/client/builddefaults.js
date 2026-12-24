// What the build screen offers a new character (#2110): the class's suggested ability scores, its SRD starting kit, our own short list of spells,
// and what is still not chosen. Pure (no DOM), so it runs in Node under test. It decides no rule: `derive` and `validate` do.
// Line numbers are those of reference/srd52/srd52-flow.txt; a test reads the file and checks every class against it.
import { ABILITIES } from './shared/content/schema.js';
import { ARRAY_BY_CLASS } from './shared/scores.js';

// ---------- ability scores ----------
// SRD "Standard Array by Class" (line 2923). A class the table does not list gets 10s, as before.
export const suggestedScores = (cls) => (Object.hasOwn(ARRAY_BY_CLASS, cls) ? { ...ARRAY_BY_CLASS[cls] } : Object.fromEntries(ABILITIES.map((a) => [a, 10])));

// ---------- what is still to choose ----------
// The lines shown beside Save. They warn and jump to their section; whether Save is on is `validate`'s word alone.
// `s`: { weapons: [ids], armour: id|null, offerArmour, skills: how many are still to tick, casters: [{ name, cantrips: [have, most], prepared: [have, most], book?: [have, most] }] }.
export function missingLines(s) {
  const out = [], n = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
  if (!s.weapons?.length) out.push({ key: 'weapon', sec: 'gear', t: 'No weapon chosen', short: 'No weapon' });
  if (s.offerArmour && !s.armour) out.push({ key: 'armour', sec: 'gear', t: 'No armour chosen', short: 'No armour' });
  if (s.skills > 0) out.push({ key: 'skills', sec: 'skills', t: `${n(s.skills, 'skill')} not chosen`, short: n(s.skills, 'skill') });
  const many = (s.casters?.length ?? 0) > 1;
  (s.casters ?? []).forEach((q, i) => {
    for (const [key, word] of [['cantrips', 'cantrip'], ['book', 'spellbook spell'], ['prepared', 'spell']]) {
      if (!q[key]) continue;
      const left = q[key][1] - q[key][0];
      const short = `${many ? `${q.name}: ` : ''}${n(left, word)}`;
      if (left > 0) out.push({ key: `${key}-${i}`, sec: 'spells', t: `${short} not chosen`, short });
    }
  });
  return out;
}

// ---------- the starting kit ----------
// Each class's "Starting Equipment", choice (A). `items` are the SRD's own words for every item of it; `armour`, `shield` and `weapons` are
// the ones the sheet has fields for. `weapons` is in the order the attacks are offered: the class's usual weapon first (our choice of order).
const kit = (items, weapons, armour = null, shield = false) => Object.freeze({ items: Object.freeze(items), weapons: Object.freeze(weapons), armour, shield });
export const KITS = Object.freeze({
  // line 4671: "(A) Greataxe, 4 Handaxes, Explorer’s Pack, and 15 GP"
  barbarian: kit(['Greataxe', '4 Handaxes', 'Explorer’s Pack', '15 GP'], ['greataxe', 'handaxe']),
  // line 5242: "(A) Leather Armor, 2 Daggers, Musical Instrument of your choice, Entertainer’s Pack, and 19 GP"
  bard: kit(['Leather Armor', '2 Daggers', 'Musical Instrument of your choice', 'Entertainer’s Pack', '19 GP'], ['dagger'], 'leather-armor'),
  // line 6892: "(A) Chain Shirt, Shield, Mace, Holy Symbol, Priest’s Pack, and 7 GP"
  cleric: kit(['Chain Shirt', 'Shield', 'Mace', 'Holy Symbol', 'Priest’s Pack', '7 GP'], ['mace'], 'chain-shirt', true),
  // line 8479: "(A) Leather Armor, Shield, Sickle, Druidic Focus (Quarterstaff), Explorer’s Pack, Herbalism Kit, and 9 GP"
  druid: kit(['Leather Armor', 'Shield', 'Sickle', 'Druidic Focus (Quarterstaff)', 'Explorer’s Pack', 'Herbalism Kit', '9 GP'], ['quarterstaff', 'sickle'], 'leather-armor', true),
  // line 10335: "(A) Chain Mail, Greatsword, Flail, 8 Javelins, Dungeoneer’s Pack, and 4 GP"
  fighter: kit(['Chain Mail', 'Greatsword', 'Flail', '8 Javelins', 'Dungeoneer’s Pack', '4 GP'], ['greatsword', 'flail', 'javelin'], 'chain-mail'),
  // line 10786: "(A) Spear, 5 Daggers, Artisan’s Tools or Musical Instrument chosen for the tool proficiency above, Explorer’s Pack, and 11 GP"
  monk: kit(['Spear', '5 Daggers', 'Artisan’s Tools or Musical Instrument chosen for the tool proficiency above', 'Explorer’s Pack', '11 GP'], ['spear', 'dagger']),
  // line 11378: "(A) Chain Mail, Shield, Longsword, 6 Javelins, Holy Symbol, Priest’s Pack, and 9 GP"
  paladin: kit(['Chain Mail', 'Shield', 'Longsword', '6 Javelins', 'Holy Symbol', 'Priest’s Pack', '9 GP'], ['longsword', 'javelin'], 'chain-mail', true),
  // line 12462: "(A) Studded Leather Armor, Scimitar, Shortsword, Longbow, 20 Arrows, Quiver, Druidic Focus (sprig of mistletoe), Explorer’s Pack, and 7 GP"
  ranger: kit(['Studded Leather Armor', 'Scimitar', 'Shortsword', 'Longbow', '20 Arrows', 'Quiver', 'Druidic Focus (sprig of mistletoe)', 'Explorer’s Pack', '7 GP'], ['longbow', 'shortsword', 'scimitar'], 'studded-leather-armor'),
  // line 13526: "(A) Leather Armor, 2 Daggers, Shortsword, Shortbow, 20 Arrows, Quiver, Thieves’ Tools, Burglar’s Pack, and 8 GP"
  rogue: kit(['Leather Armor', '2 Daggers', 'Shortsword', 'Shortbow', '20 Arrows', 'Quiver', 'Thieves’ Tools', 'Burglar’s Pack', '8 GP'], ['shortsword', 'shortbow', 'dagger'], 'leather-armor'),
  // line 13987: "(A) Spear, 2 Daggers, Arcane Focus (crystal), Dungeoneer’s Pack, and 28 GP"
  sorcerer: kit(['Spear', '2 Daggers', 'Arcane Focus (crystal)', 'Dungeoneer’s Pack', '28 GP'], ['spear', 'dagger']),
  // line 15879: "(A) Leather Armor, Sickle, 2 Daggers, Arcane Focus (orb), Book (occult lore), Scholar’s Pack, and 15 GP"
  warlock: kit(['Leather Armor', 'Sickle', '2 Daggers', 'Arcane Focus (orb)', 'Book (occult lore)', 'Scholar’s Pack', '15 GP'], ['sickle', 'dagger'], 'leather-armor'),
  // line 17341: "(A) 2 Daggers, Arcane Focus (Quarterstaff), Robe, Spellbook, Scholar’s Pack, and 5 GP"
  wizard: kit(['2 Daggers', 'Arcane Focus (Quarterstaff)', 'Robe', 'Spellbook', 'Scholar’s Pack', '5 GP'], ['quarterstaff', 'dagger']),
});
export const kitOf = (cls) => (Object.hasOwn(KITS, cls) ? KITS[cls] : null);
// The rest of the kit as the sheet's gear lines: what no armour, Shield or weapon field holds, and how many where the SRD gives more than one
// (the sheet lists each weapon once). Coins are a line, not the purse: the builder has no purse.
export function kitGear(cls) {
  const k = kitOf(cls);
  if (!k) return [];
  return k.items.filter((t) => !/^(Leather Armor|Studded Leather Armor|Chain Shirt|Chain Mail|Shield)$/.test(t) && !k.weapons.some((w) => t.toLowerCase().replace(/ /g, '-') === w))
    .map((t) => (/^\d+ GP$/.test(t) ? `${t} (not yet in your purse)` : t.replace(/ chosen for the tool proficiency above$/, '')));
}

// ---------- suggested spells (our suggestion, not the SRD's) ----------
// In the order they are taken, up to what the class may choose. Only spells the content table marks `auto` (a test checks).
export const SPELL_PICKS = Object.freeze({
  bard: { cantrips: ['vicious-mockery', 'starry-wisp', 'true-strike'], spells: ['healing-word', 'dissonant-whispers', 'heroism', 'sleep', 'bane', 'color-spray', 'cure-wounds', 'longstrider', 'animal-friendship'] },
  cleric: { cantrips: ['sacred-flame', 'guidance', 'spare-the-dying', 'resistance'], spells: ['bless', 'healing-word', 'guiding-bolt', 'shield-of-faith', 'cure-wounds', 'bane', 'inflict-wounds'] },
  druid: { cantrips: ['starry-wisp', 'guidance', 'shillelagh', 'poison-spray', 'resistance', 'spare-the-dying'], spells: ['healing-word', 'entangle', 'cure-wounds', 'ice-knife', 'goodberry', 'longstrider', 'jump', 'animal-friendship'] },
  paladin: { cantrips: [], spells: ['bless', 'shield-of-faith', 'cure-wounds', 'divine-favor', 'heroism', 'searing-smite', 'divine-smite'] },
  ranger: { cantrips: [], spells: ['ensnaring-strike', 'cure-wounds', 'goodberry', 'entangle', 'longstrider', 'jump', 'animal-friendship'] },
  sorcerer: { cantrips: ['fire-bolt', 'ray-of-frost', 'poison-spray', 'acid-splash', 'true-strike'], spells: ['magic-missile', 'shield', 'sleep', 'ice-knife', 'color-spray', 'false-life', 'ray-of-sickness', 'grease', 'jump'] },
  warlock: { cantrips: ['eldritch-blast', 'poison-spray', 'true-strike'], spells: ['hex', 'hellish-rebuke', 'bane'] },
  wizard: { cantrips: ['fire-bolt', 'ray-of-frost', 'poison-spray', 'acid-splash', 'true-strike'], spells: ['magic-missile', 'shield', 'sleep', 'ice-knife', 'color-spray', 'false-life', 'grease', 'ray-of-sickness', 'longstrider', 'jump'] },
});
// The spells to add to those already chosen: up to `room` cantrips and `room` spells, never one already chosen or always prepared (`skip`),
// and only one the table says the class may take (`spells` is CONTENT.spells, `top` the highest level it can prepare).
export function suggestSpells(cls, { spells, chosen = [], skip = new Set(), cantrips = 0, prepared = 0, top = 1 }) {
  const picks = Object.hasOwn(SPELL_PICKS, cls) ? SPELL_PICKS[cls] : { cantrips: [], spells: [] };
  const open = (id) => Object.hasOwn(spells, id) && spells[id].tier === 'auto' && spells[id].level <= top && !chosen.includes(id) && !skip.has(id);
  const have = chosen.filter((id) => Object.hasOwn(spells, id));
  const room = (most, cantrip) => Math.max(0, most - have.filter((id) => (spells[id].level === 0) === cantrip).length);
  return [...picks.cantrips.filter(open).slice(0, room(cantrips, true)), ...picks.spells.filter(open).slice(0, room(prepared, false))];
}
