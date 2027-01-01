// The DM's to-do tray: what the engine handed to the DM and the DM has not yet settled.
//
// `s.todo` is `{ n, cards, ran? }`: `n` counts the numbers ever given (a card's own `n` is its identity, Done names it; `up` is the number it
// last came up under, new when it is made again) (so no card number is used twice: an undo puts back the cards the undone step
// knows, keeps any made since by an action outside history, and never sets the counter below one that stays; a rewind to a pin carries such cards too; history.js, DEBT T340, T346), `cards` are the open ones, oldest first. A card is DM-only: `s.todo` is one top-level key that
// `playerView` does not list, so no player is sent it (docs/specs/dm-todo.md). It is kept in the state, not made on
// the screen, so it survives a reload and a second tab, and an undo takes back both the card and its Done. Who made a card (the history's steps or an action outside it) is
// not on the card: `history.js` keeps it (DEBT T347), so a card made again keeps counting here and the state is the same with a history or without one.
//
//   { n, t, kind: 'manual', actor, name, text, ids, count?, partial?, at? }
//       one `manual` event: who (`actor`, or null), what it is called (a spell, a feature), the words the engine gave the
//       DM, and the creatures its words name (`ids`). The same note made again while its card is open adds to `count`.
//       The opened-chest note (#2439) also has `give`, the hero who opened it (the card's Give item); `chests` on the tray remembers each chest and hero told.
//   { n, t, kind: 'run', actor, name, runs: [{ name, text }], why: 'added' | 'turn' }
//       a creature with abilities the engine does not run (Spellcasting, and the manual options of a legendary block): the DM runs
//       them. One open card for a creature; a new turn makes it new.
//
// Pure: the dice and the clock are the game's own. Design: docs/specs/dm-todo.md.
import { CONTENT } from './content/index.js';

// An assist spell's standing note carries its whole description (casting.js), and the engine has played most of it: the sentences that name the DM are the part that is left (#2353, #2354). The log's line
// (logview.js) and the to-do card (todo.js) both say this. '' when none names the DM; null for a homebrew spell (its author writes as they like), which is said whole.
export function dmSentences(spellId, text) {
  if (String(spellId).startsWith('hb-')) return null;
  return String(text ?? '').split(/(?<=[.!?])\s+(?=[A-Z])/).filter((x) => /\bDM\b/.test(x)).join(' ');
}

export const MAX_CARDS = 150;
// Assist spells whose description, beyond what the engine plays, asks nothing of the DM (rules-expansion.md, build notes for #674: the engine
// applies them whole to a built character; for anything it cannot, a note of its own says so). Guarded by test/todo.test.js.
export const NO_DM_WORK = new Set(['mage-armor', 'light']);
const TEXT = 700;
const cut = (x, n) => (x.length > n ? `${x.slice(0, n - 1)}…` : x);

// The abilities of a monster's block that the engine does not play. A trait with text and nothing the engine can read
// (no modifiers, no effects, no reaction) whose name says it is one of these. When M5 and M6 are built the traits carry
// what the engine reads and this list goes quiet by itself.
const RUNS = /^(?:innate |psionic )?spellcasting\b|^legendary (?:actions|resistance)\b/i;
const SPELLS_ONLY = /^(?:innate |psionic )?spellcasting\b/i;
const unread = (t) => !(Array.isArray(t.modifiers) && t.modifiers.length) && !(Array.isArray(t.effects) && t.effects.length) && !t.reaction;

export function runsOf(e) {
  if (!e || e.side === 'party' || e.kind === 'pc') return [];
  const tpl = CONTENT.monsters?.[e.tpl], traits = tpl?.traits;
  if (!Array.isArray(traits)) return [];
  const out = [];
  // A creature with a `legendary` block has its legendary actions and Legendary Resistance run by the engine (docs/specs/legendary.md, L4b): the card keeps only the
  // options of the block that are the DM's alone (no `use`, `effects` or `move`) and Spellcasting. A trait still written as text (no block) keeps the old card.
  const block = e.legendary ?? tpl?.legendary;
  if (block && typeof block === 'object') {
    for (const o of Array.isArray(block.actions?.options) ? block.actions.options : []) {
      if (o && typeof o.name === 'string' && o.use === undefined && o.effects === undefined && o.move === undefined && !out.some((x) => x.name === o.name)) out.push({ name: o.name.slice(0, 60), text: String(o.manual ?? o.text ?? '').slice(0, 700) });
    }
  }
  const re = block && typeof block === 'object' ? SPELLS_ONLY : RUNS;
  for (const t of traits) if (t && typeof t.name === 'string' && re.test(t.name) && unread(t) && !out.some((x) => x.name === t.name)) out.push({ name: t.name.slice(0, 60), text: String(t.text ?? '').slice(0, 700) });
  return out;
}

function list(s) {
  const t = s.todo;
  if (!t || typeof t !== 'object' || !Array.isArray(t.cards) || !Number.isInteger(t.n)) s.todo = { n: 0, cards: [] };
  return s.todo;
}
const keep = (t) => { while (t.cards.length > MAX_CARDS) t.cards.shift(); };

// The creatures a note names: its actor, and any creature whose name stands in the words, as a whole name.
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RES = new Map();
const wholeName = (name) => { let r = RES.get(name); if (!r) { if (RES.size > 500) RES.clear(); r = new RegExp(`(?<![\\w])${esc(name)}(?![\\w])`); RES.set(name, r); } return r; };
export function namedIn(s, text, actor) {
  const ids = [];
  if (typeof actor === 'string' && Object.hasOwn(s.entities, actor)) ids.push(actor);
  const words = String(text ?? '');
  for (const e of Object.values(s.entities)) {
    if (ids.length >= 8) break;
    if (ids.includes(e.id) || typeof e.name !== 'string' || e.name.length < 2) continue;
    if (wholeName(e.name).test(words)) ids.push(e.id);
  }
  return ids;
}

// #2254: a note about a place (the water's) carries it, `{ map, level, q, r, hexes }`: the card's Show on the map (client/todo.js).
const placeOf = (ev) => (ev.at && typeof ev.at === 'object' ? { at: structuredClone(ev.at) } : {});

const CHEST_WORDS = ': give what is inside.';
// The chest of that name nearest to its opener (the note carries no object id).
function chestBy(s, id, name) {
  const at = s.entities[id].pos;
  const far = (o) => (at && o.at ? Math.max(Math.abs(o.at.q - at.q), Math.abs(o.at.r - at.r), Math.abs(o.at.q + o.at.r - at.q - at.r)) : Infinity);
  return (s.map?.objects ?? []).filter((o) => o.def === 'chest' && (o.name ?? CONTENT.objects.chest.name) === name).sort((a, b) => far(a) - far(b))[0] ?? null;
}

// A `manual` event, told by `record` (engine.js) as it is written to the record.
// `standing` (casting.js) is a spell's own description, said on every cast of an assist or manual spell. Of a manual spell it is the
// only word, so it makes a card, and its caster waits. Of an assist spell it is what the engine did not do (Haste's lethargy, Hold
// Person's Humanoid check, Mind Blank, Geas): a card too, but the engine did its part, so the caster does not wait. Only a spell known
// to leave the DM nothing once the engine applied it (NO_DM_WORK) makes none: the notes for what it left out say so themselves.
// `waits` marks a note for which the engine applied none of the spell: its caster is told it waits for the DM.
export function noteManual(s, ev) {
  if (ev.standing === 'assist' && NO_DM_WORK.has(ev.spell)) return;
  const t = list(s);
  const actor = typeof ev.actor === 'string' && Object.hasOwn(s.entities, ev.actor) ? ev.actor : null;
  const name = String(ev.name ?? '').slice(0, 80), text = cut(String(ev.text ?? ''), TEXT);
  // A newer check's card takes the place of an older one's (#2360): that one was passed by.
  if (actor === null && name === JOURNEY_CHECK) t.cards = t.cards.filter((c) => !(c.kind === 'manual' && c.actor === null && c.name === name && c.text !== text));
  const waits = ev.waits === true || ev.partial !== true || ev.standing === 'manual';
  // #2439: the opened-chest note (engine/features.js, known by its words) offers Give item to its opener, and is made once for a chest and a hero: `t.chests` remembers.
  const opener = actor !== null && text.endsWith(CHEST_WORDS) ? actor : null;
  const chest = opener === null ? null : chestBy(s, opener, name);
  if (chest) {
    const key = `${s.map.id}|${chest.id}|${opener}`;
    if (t.chests?.[key]) return;
    t.chests = { ...t.chests, [key]: 1 };
  }
  const caught = (ev.caught ?? []).filter((id) => Object.hasOwn(s.entities, id));       // #2355: who the spell caught
  const i = t.cards.findIndex((c) => c.kind === 'manual' && c.actor === actor && c.name === name && c.text === text);
  if (i >= 0) {                                      // made again: it counts, and comes up as new (a new number, the clock now), so the DM sees it
    const [same] = t.cards.splice(i, 1);
    t.cards.push({ ...same, up: ++t.n, t: Number.isFinite(s.clock) ? s.clock : 0, count: (same.count ?? 1) + 1, ...(caught.length ? { caught: [...new Set([...(same.caught ?? []), ...caught])], ids: [...new Set([...(same.ids ?? []), ...caught])] } : {}), ...placeOf(ev) });
    return;
  }
  const n = ++t.n;
  t.cards.push({ n, up: n, t: Number.isFinite(s.clock) ? s.clock : 0, kind: 'manual', actor, name, text, ids: [...new Set([...namedIn(s, text, actor), ...caught])], ...(caught.length ? { caught } : {}), ...(ev.partial ? { partial: true } : {}), ...(waits ? { waits: true } : {}), ...(opener !== null ? { give: opener } : {}), ...placeOf(ev) });
  keep(t);
}

// A creature that has abilities the DM runs was added or began its turn. It is said when it is added and once more at its first
// turn (`ran`: 1, 2), not again: a DM who has settled it does not have it back every round.
export function noteRuns(s, e, why) {
  const runs = runsOf(e);
  if (!runs.length) return;
  const t = list(s);
  if (!t.ran || typeof t.ran !== 'object') t.ran = {};
  const stage = why === 'added' ? 1 : 2;
  if ((t.ran[e.id] ?? 0) >= stage) return;
  t.ran[e.id] = stage;
  t.cards = t.cards.filter((c) => !(c.kind === 'run' && c.actor === e.id));
  const n = ++t.n;
  t.cards.push({ n, up: n, t: Number.isFinite(s.clock) ? s.clock : 0, kind: 'run', actor: e.id, name: String(e.name).slice(0, 60), runs, why });
  keep(t);
}

// The cards a journey hands the DM (engine/journeys.js) go when their matter is over (#2360): a check's card once the DM has travelled on, called the fight or ended the journey; the note of a
// route's table with the journey itself.
const JOURNEY_CHECK = 'Encounter', JOURNEY_TABLE = 'Encounters';
function journeyOver(s, c) {
  if (c.kind !== 'manual' || c.actor !== null) return false;
  const j = s.journey;
  if (c.name === JOURNEY_TABLE) return !j;
  return c.name === JOURNEY_CHECK && (!j || !!j.wayside || !(j.stopped === 'check' || !!j.found));      // what was found can be fought for as long as `found` stands, the DM's own stop or not
}

// What `record` does last: a creature that has died or gone takes its "You run" card with it, and is forgotten.
export function tidy(s) {
  const t = s.todo;
  if (!t || typeof t !== 'object' || !Array.isArray(t.cards)) return;
  const here = (id) => typeof id === 'string' && Object.hasOwn(s.entities, id);      // an inherited name (`constructor`) is no creature (DEBT T187, T188)
  const gone = (id) => !here(id) || s.entities[id].dead;
  if (t.cards.some((c) => c.kind === 'run' && gone(c.actor))) t.cards = t.cards.filter((c) => !(c.kind === 'run' && gone(c.actor)));
  if (t.cards.some((c) => journeyOver(s, c))) t.cards = t.cards.filter((c) => !journeyOver(s, c));
  if (t.ran) for (const id of Object.keys(t.ran)) if (!here(id)) delete t.ran[id];
}

// The DM is done with one card, or with all of them.
export function settle(s, n) {
  const t = list(s);
  if (n === 'all') { const had = t.cards.length; t.cards = []; return had; }
  const i = t.cards.findIndex((c) => c.n === n);
  if (i < 0) return 0;
  t.cards.splice(i, 1);
  return 1;
}

// Whether a note is named for something the creature has: a spell it knows, a feature, an attack. Only then may its
// player be told that something waits for the DM, and never in the DM's words (view.js, viewWaiting).
export function isOwnName(e, name) {
  if (!e || typeof name !== 'string' || !name) return false;
  const low = name.toLowerCase();
  for (const id of e.spells ?? []) if (String(CONTENT.spells?.[id]?.name ?? '').toLowerCase() === low) return true;
  for (const f of e.feats ?? []) if (String(f?.name ?? '').toLowerCase() === low) return true;
  for (const a of e.attacks ?? []) if (String(a?.name ?? '').toLowerCase() === low) return true;
  return false;
}

// ---------- what a card says at a glance (client/todo.js draws it) ----------
// A pure reading of one card, for the DM's cheat-sheet: what happened in a line, what to ask the player (a save or a check and its DC, the damage
// or healing, the conditions), and which creatures the card names. It reads only the engine's own words (`c.text`) and, for the standing note of a
// spell the pack knows (the card's words are that spell's own `text`), the spell's own data: nothing is worked out or rolled here, and a number the
// card does not carry is left out, never made up. It is computed when a card is drawn and kept nowhere, so it changes no saved state. Design: docs/specs/table-ui.md.
const ABIL_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const ABIL_OF = Object.fromEntries(Object.entries(ABIL_NAMES).flatMap(([k, v]) => [[v.toLowerCase(), k], [k, k]]));
const SKILLS = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation', 'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];
export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
const TYPE = DAMAGE_TYPES.join('|'), DIE = String.raw`\d+d\d+(?:\s?[+−-]\s?\d+)?`;
const RE_SAVE = new RegExp(String.raw`\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma|STR|DEX|CON|INT|WIS|CHA)\s+(?:saving throw|save)\b`, 'g');
const RE_CHECK = new RegExp(String.raw`\b(?:(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)(?:\s*\(([A-Za-z ]+)\))?\s+(?:ability\s+)?check|(${SKILLS.join('|')})\s+check)\b`, 'g');
// A DC written as a formula ("DC 8 + Strength modifier + Proficiency Bonus") is not a number the card has: only a bare one counts, so the card says it gives no DC.
const RE_DC = /\bDC\s?(\d{1,2})\b(?!\s*(?:[+(−-]\s*\w|plus\b))/g;
const RE_DICE_DMG = new RegExp(String.raw`(?<![\w])(${DIE})\s+(?:(${TYPE})\s+)?damage\b`, 'i');
const RE_FIXED_DMG = new RegExp(String.raw`(?<![\w.])(\d{1,4})\s+(?:(${TYPE})\s+)?damage\b`, 'i');
const RE_HEAL = new RegExp(String.raw`\b(?:regain\w*|heal\w*|restor\w*)\s+(?:(${DIE})|(\d{1,4}))\s+(?:Hit Points?|HP)\b`, 'i');
const nice = (x) => String(x).replace(/\s+/g, '').replace('-', '−');

// The card's first sentence (up to 160 characters) and the rest of its words.
export function splitWords(text) {
  const t = String(text ?? '').trim();
  const m = /^(.+?[.!?])(?:\s+|$)/s.exec(t);
  let one = m ? m[1] : t;
  if (one.length > 160) one = `${one.slice(0, 159).replace(/\s+\S*$/, '')}…`;
  const rest = t.slice(m && one === m[1] ? m[0].length : 0).trim();
  return { happened: one, more: one.endsWith('…') ? t : rest };
}

const nearest = (dcs, i, lo = 70, hi = 110) => dcs.filter((d) => d.at >= i - lo && d.at <= i + hi).sort((a, b) => Math.abs(a.at - i) - Math.abs(b.at - i))[0]?.dc ?? null;

// A spell's own first save, damage, healing and conditions, read from its `effects`. Damage and healing dice grow with the slot, which a card
// does not know: `scales` says the pack gives the spell a higher-slot rule, so the card words them as the lowest slot's.
function specOf(def) {
  const out = { save: null, damage: null, heal: null, conditions: [], scales: !!def.higher };
  const take = (x) => {
    if (Array.isArray(x)) return x.forEach(take);
    if (!x || typeof x !== 'object') return;
    if (typeof x.save === 'string' && ABIL_OF[x.save] && !out.save) out.save = { ability: ABIL_OF[x.save], dc: Number.isInteger(x.dc) ? x.dc : null, half: x.half === true };
    if (typeof x.damage === 'string' && !out.damage) {
      const flat = /^\+?(\d+)$/.exec(x.damage);
      out.damage = { dice: flat ? null : x.damage, amount: flat ? Number(flat[1]) : null, type: DAMAGE_TYPES.includes(x.type) ? x.type : null };
    }
    if (typeof x.heal === 'string' && !out.heal) { const flat = /^\+?(\d+)$/.exec(x.heal); out.heal = { dice: flat ? null : x.heal.replace(/^\+/, ''), amount: flat ? Number(flat[1]) : null }; }
    if (typeof x.condition === 'string' && Object.hasOwn(CONTENT.conditions ?? {}, x.condition) && !out.conditions.includes(x.condition)) out.conditions.push(x.condition);
    for (const v of Object.values(x)) if (v && typeof v === 'object') take(v);
  };
  take(def.effects);
  return out;
}

// -> { happened, more, save, check, damage, heal, conditions, targets, asks, numbers }
//   save: { ability, dc, dcWords? } | null     check: { what, dc } | null     damage: { dice, amount, type, half, base } | null     heal: { dice, amount, base } | null
//   conditions: [condition id] the card names     targets: [creature id] the words name (the actor last), not dead
//   asks: the words of what to ask or judge, one string each     numbers: whether the card gives an amount, so the HP button is offered
// `lend.dcOf(entity, spellId)` is the caster's own spell save DC where the engine has one (engine's `spellStats`); it is used only for a spell the creature knows.
export function cardFacts(c, s, lend = {}) {
  const text = String(c?.text ?? ''), { happened, more } = splitWords(text);
  const ents = s?.entities ?? {}, here = (id) => typeof id === 'string' && Object.hasOwn(ents, id);
  const named = (c?.ids ?? []).filter((id) => id !== c?.actor && here(id)), ids = [...new Set([...named, ...(here(c?.actor) ? [c.actor] : [])])];
  const targets = ids.filter((id) => !ents[id].dead);
  const f = { happened, more, save: null, check: null, damage: null, heal: null, conditions: [], targets, asks: [], numbers: false };
  if (c?.kind === 'run') return { ...f, happened: `You run ${(c.runs ?? []).map((r) => r.name).join(', ')} for ${c.name}.`, more: '', targets: [] };

  // A spell's standing note is the spell's own text. Of an `assist` spell it is only what the engine left: the engine rolled the save and the damage and put the conditions on,
  // so a card that asked for them again would have the DM do twice what was done. It shows its words alone. Of a `manual` spell the engine did nothing, and the card asks.
  // Or it is one `manual` step of the spell's effects (the DM's part of it, cut as a card cuts it): the engine's own words for what the DM does, read as any note is, and the
  // caster's own DC lent to a save it names without one.
  const manualOf = (sp) => (function walk(x, out = []) { if (Array.isArray(x)) x.forEach((y) => walk(y, out)); else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (k === 'manual' && typeof v === 'string') out.push(cut(v, TEXT)); else walk(v, out); } return out; })(sp.effects);
  const spell = typeof c?.name === 'string' && text ? Object.values(CONTENT.spells ?? {}).find((sp) => sp.name === c.name && (sp.text === text || manualOf(sp).includes(text))) : null;
  const standing = !!spell && spell.text === text;
  if (standing && spell.tier === 'assist') return f;
  const dcs = [...text.matchAll(RE_DC)].map((m) => ({ at: m.index, dc: Number(m[1]) }));
  const only = new Set(dcs.map((d) => d.dc)).size === 1 ? dcs[0].dc : null;
  const sv = [...text.matchAll(RE_SAVE)][0], ck = [...text.matchAll(RE_CHECK)][0];
  if (sv) f.save = { ability: ABIL_OF[sv[1].toLowerCase()], dc: nearest(dcs, sv.index) ?? (only !== null && !ck ? only : null) };
  if (ck) f.check = { what: ck[3] ?? (ck[2] ? ck[2].trim() : ABIL_NAMES[ABIL_OF[ck[1].toLowerCase()]]), dc: nearest(dcs, ck.index) ?? (only !== null && !sv ? only : null) };

  let m = RE_DICE_DMG.exec(text);
  if (m) f.damage = { dice: nice(m[1]), amount: null, type: m[2]?.toLowerCase() ?? null };
  else if ((m = RE_FIXED_DMG.exec(text))) f.damage = { dice: null, amount: Number(m[1]), type: m[2]?.toLowerCase() ?? null };
  if (f.damage) f.damage.half = /\bhalf\b/i.test(text);
  if ((m = RE_HEAL.exec(text))) f.heal = m[1] ? { dice: nice(m[1]), amount: null } : { dice: null, amount: Number(m[2]) };

  // The conditions the words name: of a note the engine wrote, those not already on every creature it names (the engine put the others on, or the note is about taking one off).
  // Of a spell, only those its own data puts on a target (below): its description names Invisible, Prone and the like in other senses.
  for (const [id, def] of standing ? [] : Object.entries(CONTENT.conditions ?? {})) {
    if (targets.length && targets.every((t) => ents[t].cond?.[id])) continue;
    const name = String(def?.name ?? id);
    if (new RegExp(`(?<!immun\\w+ to )(?<!can't be )(?<!cannot be )(?<![\\w])${esc(name)}(?![\\w])(?!\\s+immun)`, 'i').test(text)) f.conditions.push(id);
  }

  // The standing note of a manual spell: its data fills what the words leave out.
  if (spell) {
    const sp = standing ? specOf(spell) : { save: null, damage: null, heal: null, conditions: [] };
    if (!f.save && sp.save) f.save = { ability: sp.save.ability, dc: sp.save.dc };
    if (f.save && f.save.dc === null && lend.dcOf && here(c.actor) && ents[c.actor].spells?.includes(spell.id)) {
      const dc = lend.dcOf(ents[c.actor], spell.id);
      if (Number.isInteger(dc)) f.save = { ...f.save, dc, dcWords: `${ents[c.actor].name}'s spell save DC` };
    }
    if (!f.damage && sp.damage) f.damage = { ...sp.damage, half: sp.save?.half === true, base: sp.scales };
    else if (f.damage && !f.damage.half && sp.save?.half) f.damage.half = true;
    if (!f.heal && sp.heal) f.heal = { ...sp.heal, base: sp.scales };
    for (const id of sp.conditions) if (!f.conditions.includes(id)) f.conditions.push(id);
  }
  f.conditions = f.conditions.slice(0, 4);

  // The travel day's note (engine/rests.js `dayOver`) names a save that only a character short of food makes: asked as such, never of everyone.
  if (c?.kind === 'manual' && !c.actor && c.name === 'Food and water') {
    f.save = null;
    f.asks.push('Everyone fed and watered: Dismiss.', 'Short of food (under half): that character makes a DC 10 Constitution save or gains 1 Exhaustion.', 'Short of water (under half): 1 Exhaustion, no save.');
    return f;
  }
  const lowest = (x) => (x.base ? ' (lowest slot)' : '');
  if (f.save) f.asks.push(`Ask for a ${ABIL_NAMES[f.save.ability]} save${f.save.dc !== null ? `, DC ${f.save.dc}${f.save.dcWords ? ` (${f.save.dcWords})` : ''}` : ' (the card gives no DC)'}.`);
  if (f.check) f.asks.push(`Ask for ${/^[AEIOU]/i.test(f.check.what) ? 'an' : 'a'} ${f.check.what} check${f.check.dc !== null ? `, DC ${f.check.dc}` : ' (the card gives no DC)'}.`);
  if (f.damage) f.asks.push(`Damage: ${f.damage.dice ?? f.damage.amount}${f.damage.type ? ` ${f.damage.type}` : ''}${lowest(f.damage)}${f.damage.half ? ', half on a success' : ''}.`);
  if (f.heal) f.asks.push(`Heals: ${f.heal.dice ?? f.heal.amount}${lowest(f.heal)} Hit Points.`);
  if (f.conditions.length) f.asks.push(`Conditions named: ${f.conditions.map((id) => CONTENT.conditions[id]?.name ?? id).join(', ')}.`);
  f.numbers = !!(f.damage || f.heal);
  return f;
}
