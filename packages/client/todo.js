// The DM's to-do tray: a card for every note the engine handed to the DM (a `manual` event) and for every creature that has
// abilities the DM runs (Spellcasting, Legendary Actions), each with the nearest tools and Done. Design: docs/specs/dm-todo.md.
//
//   const TD = initTodo({ mount, state, isDM, act, toast, place });
//   TD.sync()      after every update: draws the cards, says once when a new one arrives
//   TD.count()     how many cards are open: the DM's badge counts them
//   TD.waiting()   for a player: draws the "waiting for the DM" line for what their own creatures used
//
// The cards are in the game state (`state.todo`, the DM's alone: rules/src/todo.js), so a reload, a second tab and an undo all
// find them as they were. This module only draws them and sends actions; it keeps one thing in memory, which tool is open.
// It is its own module with one mount point, so the one-token menu (docs/specs/one-token-menu.md, M6) can move it to "Waiting for you".
import { CONTENT } from './shared/content/index.js';
import { cardFacts, dmSentences, DAMAGE_TYPES } from './shared/todo.js';
import { spellStats, current, aloft } from './shared/engine.js';
import { unseenCreature, under, regionAt } from './shared/space.js';
import { groupCards } from './todogroups.js';
import { trapsNamed, trapWords } from './groupmove.js';
import { bringNote } from './adventurepanel.js';
import { copyCardButtons } from './spellpicks.js';
import { levelReady, levelNext, levelUpWhy } from './levelup.js';
import { heroes } from './givepanel.js';
import { escStrict as esc } from './esc.js';

const TYPES = ['untyped', ...DAMAGE_TYPES];
const TOOLS = [['place', 'Place'], ['harm', 'Damage'], ['mend', 'Heal'], ['cond', 'Condition'], ['ac', 'AC']];

// What a badge counts, in words (#844): `things` are the short phrases of what waits ("Ana asks to join", "rewards to settle"), `cards` the open
// to-do cards. One place for the title and aria-label of both badges and for the DM tools' first row. -> { n, text: "2 waiting: Ana asks to join; rewards to settle" }
export function waitingWords(things = [], cards = []) {
  const parts = [...things];
  if (cards.length) {
    const names = cards.map((c) => String(c.name || 'a note'));
    parts.push(cards.length === 1 ? `a to-do card (${names[0]})` : `${cards.length} to-do cards (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', ...' : ''})`);
  }
  const n = things.length + cards.length;
  return { n, text: n ? `${n} waiting: ${parts.join('; ')}` : '' };
}

// The valley's own foes, as the starter scenario names them (scenario.js; a test keeps the two equal).
export const VALLEY_FOES = ['Goblin Warrior 1', 'Goblin Warrior 2', 'Goblin Warrior 3', 'Wolf 1', 'Skeleton 1', 'Skeleton 2'];
// The note Begin hands the DM for the creatures left on the map the party goes away from (engine/dm.js, `begin`) is noise when the map is the starter valley and those who
// stayed are its own goblins, wolf and skeletons: a new table's party leaves a place nobody played (#1728). A note of any other map, or naming any other creature, is kept.
export function valleyLeftovers(card) {
  if (card?.kind !== 'manual' || card.name !== 'Left behind') return false;
  const m = /^(?:One creature was|\d+ creatures were) left on The valley and (?:is|are) not kept: (.+?)\. The map is not kept either\./.exec(String(card.text ?? ''));
  return !!m && m[1].split(', ').every((n) => VALLEY_FOES.includes(n));
}

// A manual card's words, all of them (#1738). `cardFacts` gives the first sentence (cut at 160 characters, with an ellipsis, when it is long) and the rest; the card used to show
// the cut line and fold the rest away, so a DM read half a rule. The first sentence stays the card's line; what follows is shown under it, not folded. A line that was cut
// is not shown cut: `more` then holds the whole text, and that is the line.
export function textParts(f) {
  const cut = String(f?.happened ?? '').endsWith('…');
  return cut ? { line: String(f.more ?? f.happened), rest: '' } : { line: String(f?.happened ?? ''), rest: String(f?.more ?? '') };
}

// The spell a card is the standing note of: its own words are the card's (rules/src/todo.js, `cardFacts`), or null for any other card.
export const standingSpell = (c) => (c?.kind === 'manual' && typeof c.name === 'string' && c.text ? Object.values(CONTENT.spells ?? {}).find((sp) => sp.name === c.name && sp.text === String(c.text)) ?? null : null);

// What the spell's data says the game did for it: the parts of its steps the engine rolls or applies (the words of "Nothing to do: the game rolled ...").
function didOf(sp) {
  const found = new Set();
  (function take(x) {
    if (Array.isArray(x)) return x.forEach(take);
    if (!x || typeof x !== 'object') return;
    if (typeof x.save === 'string') found.add('saves');
    if (typeof x.damage === 'string') found.add('damage');
    if (typeof x.heal === 'string') found.add('healing');
    if (typeof x.condition === 'string') found.add('conditions');
    if (x.modifier) found.add('bonuses');
    for (const v of Object.values(x)) if (v && typeof v === 'object') take(v);
  })([sp.effects, sp.zone]);
  const parts = ['saves', 'damage', 'healing', 'conditions', 'bonuses'].filter((k) => found.has(k));
  return parts.length ? `the game rolled ${parts.length > 1 ? `the ${parts.slice(0, -1).join(', the ')} and the ${parts.at(-1)}` : `the ${parts[0]}`}` : 'the game applied it';
}
const SHAPES = { cylinder: 'column', sphere: 'sphere', cube: 'cube', cone: 'cone', line: 'line', emanation: 'emanation', wall: 'wall' };

// #2453: the engine's note of the objects a fire cannot judge (engine/objectsteps.js) names every one of them. With more than three, the line is what the DM decides and the first names; the
// engine's own words, all the names, are folded under More. '' for any other card.
// The names that note is about (one or more), or none for any other card.
function burnNames(c) {
  if (c?.kind !== 'manual') return [];
  const text = String(c.text ?? ''), lead = `${c.name}: `;
  const m = /^(.+) in the area (?:has|have) no burning state\. The DM says whether /.exec(text.startsWith(lead) ? text.slice(lead.length) : text);
  return m ? m[1].split(/, (?![^()]*\))/) : [];       // a comma inside a name's brackets is part of the name
}
function burnLine(c) {
  const names = burnNames(c);
  return names.length > 3 ? `You decide what catches fire: ${names.length} things in the area, among them ${names.slice(0, 3).join(', ')}. The game set none of them alight.` : '';
}

// The one line a card starts with: what is left for the DM (#1819). Of an assist spell's standing note: moving the area when its caster asks, and the sentences of its text that name the DM, as the log says them
// (`dmSentences`, #2354); "Nothing to do" only where neither is so, and a homebrew spell with nothing to move is said whole. Of a manual spell's, that
// the game applied none of it. Of any other card, its first sentence (`textParts`); a "You run" card says that nothing is rolled for you. `more` is what the line leaves out, folded under "More" (it is
// the spell's whole description for a standing note, so the long text of Moonbeam is one line and a fold). -> { line, more }
export function leftLine(c, f, cards = []) {
  if (c?.kind === 'run') return { line: 'Nothing is rolled or applied for you: read each ability under More.', more: '' };
  const burn = burnLine(c);
  if (burn) return { line: burn, more: String(c.text) };
  const sp = standingSpell(c), words = textParts(f);
  if (sp?.tier === 'assist') {
    const did = didOf(sp), shape = SHAPES[sp.target?.area?.shape] ?? 'area';
    const dm = dmSentences(sp.id, c.text);
    // #2457: where the note of what the fire caught stands as its own card, that one asks the DM what burns; the spell's card says only what that one does not.
    if (!sp.again?.move && /flammable/.test(dm ?? '') && cards.some((o) => o.name === c.name && o.actor === c.actor && burnNames(o).length)) {
      return { line: 'Anything else the fire should reach, such as an object not found yet.', more: String(c.text) };
    }
    if (!sp.again?.move) return dm === null ? { line: String(c.text), more: '' } : { line: dm || `Nothing to do: ${did}.`, more: String(c.text) };
    return { line: `Move the ${shape} ${Number.isInteger(sp.again.move) ? `up to ${sp.again.move} feet ` : ''}if the caster asks. ${dm || `${did[0].toUpperCase()}${did.slice(1)}.`}`, more: String(c.text) };
  }
  if (sp?.tier === 'manual') return { line: `The game applied none of ${sp.name}: you do it.`, more: String(c.text) };
  return { line: words.line, more: words.rest };
}

// The assist spells whose DM part is due as they are cast, or on each turn while they last, whatever the table holds (a number to change, a condition, damage, a ruling). Every other DM part waits for something
// that may not come up (an odd object, a wind, a later attack): counting those would put a red number on nearly every assist cast (#2354).
export const DM_NOW = new Set(['acid-arrow', 'befuddlement', 'contact-other-plane', 'fear', 'find-traps', 'geas', 'harm', 'heroes-feast', 'imprisonment', 'irresistible-dance', 'mass-heal', 'mass-suggestion',
  'meteor-swarm', 'modify-memory', 'phantasmal-killer', 'prismatic-spray', 'silence', 'slow', 'spirit-guardians', 'suggestion', 'vitriolic-sphere', 'weird']);
// #2109: a card that leaves the DM nothing to do now (an assist spell's note with nothing to move and no part that is due). It stays in the tray, folded, and the badge does not count it: a red number means something waits.
export const nothingLeft = (c) => { const sp = standingSpell(c); return sp?.tier === 'assist' && !sp.again?.move && !DM_NOW.has(sp.id); };

// #2360: a note whose creatures have all left the table, or are foes that died, outside a fight: its matter is over.
function overBy(c, s) {
  if (c?.kind !== 'manual' || !s?.entities || s.encounter) return false;
  const ids = [c.actor, ...(c.ids ?? [])].filter((id) => typeof id === 'string');
  return ids.length > 0 && ids.every((id) => { const e = creatureOf(s, id); return !e || (e.dead && e.side !== 'party'); });
}
// A creature wherever the game keeps it: on the table, in a place parked, or in its master's pocket dimension. One of those is not gone.
function creatureOf(s, id) {
  const sets = [s.entities, ...Object.values(s.parked ?? {}).map((r) => r?.entities)];
  for (const m of sets.flatMap((x) => Object.values(x ?? {}))) if (m.pocket) sets.push(m.pocket);
  return sets.find((x) => x && Object.hasOwn(x, id))?.[id] ?? null;
}
// The travel day's food and water (engine/rests.js): something to ask only of a party that went short.
const onlyIfShort = (c) => c?.kind === 'manual' && !c.actor && c.name === 'Food and water';
// Folded and not counted: nothing left to do, only to tell (a route's encounter table), only if it comes up, or over.
export const quiet = (c, s) => nothingLeft(c) || onlyIfShort(c) || (c?.kind === 'manual' && !c.actor && c.name === 'Encounters') || overBy(c, s);

// A player's request to be levelled up (#1944): the private note levelup.js sends, `askText`, read back out of the DM's record: the timeline when the state has one (a table's server keeps
// it back from the DM: tables.js `stateFor`), and the notes the page has heard since it opened (`heard`, from `TD.events`). It is not an engine card (the engine hands the DM `manual` events;
// a note is a `privateNote`), so it is made here and is gone by itself when the character has the level. A request names a
// character that is a party character, ready for a level it has not taken, and is from a player (not the DM's own note to a player). One per character and level, whoever sent it
// last. -> [{ key, id, name, level, from, by }] oldest first; `by` is the character's player's name when the state has it.
const ASKED = /^(.{1,80}) has (\d+) XP and is ready for level (\d+)\.$/;
export function levelRequests(s, heard = []) {
  const out = new Map();
  for (const ev of [...(Array.isArray(s?.timeline) ? s.timeline : []), ...heard]) {
    if (ev?.type !== 'privateNote' || ev.to !== 'dm' || ev.from === 'dm' || typeof ev.text !== 'string') continue;
    const m = ASKED.exec(ev.text.trim());
    if (!m) continue;
    const named = Object.values(s.entities ?? {}).filter((e) => e.kind === 'pc' && e.name === m[1] && levelReady(e) && (e.level ?? 1) < Number(m[3]));
    const e = named.find((x) => x.owner === ev.from) ?? (named.length === 1 ? named[0] : null);
    if (!e) continue;
    const key = `${e.id}:${levelNext(e)}`;
    out.delete(key);
    out.set(key, { key, id: e.id, name: e.name, level: levelNext(e), from: ev.from, by: e.ownerName ?? '' });
  }
  return [...out.values()];
}

// #2048 (dress rehearsal KT50, finding 3): an area that catches creatures the party does not know of. The engine rolls their saves and damage like any other's and tells players nothing of them (right),
// so the DM's own card for the spell read "Nothing to do" while four skeletons died in a room nobody had been shown. The DM's alone: it reads the whole state, which a player is never sent, and sends nothing.
// `reachedUnseen(s, events)`: for each `cast` event of an area (it names `hexes`) in one update's events, the creatures its saves, damage and deaths name that the party has no knowledge of (the DM hid them, or they stand in a room not
// shown, or the same update says one "comes into view"), as they stand in `s`, the state after the update. -> [{ spell, by, rows: [{ id, name, place, how: 'died' | 'hurt' | 'unhurt', hp, dead }] }], one per cast with any.
const REACH = new Set(['save', 'damage', 'died', 'cond']);
const ABOUT = (ev) => (ev.type === 'damage' ? ev.target : ev.id);
const unknownTo = (s, e) => !!e && e.side !== 'party' && !e.melded && !!e.pos && (!!e.hidden || unseenCreature(s.map, e, (c) => aloft(s, c)));
export function reachedUnseen(s, events) {
  if (!s?.map || !s.entities || !Array.isArray(events)) return [];
  const out = [], revealed = new Set(events.filter((ev) => ev?.type === 'revealed' && typeof ev.id === 'string').map((ev) => ev.id));
  for (let i = 0; i < events.length; i++) {
    const cast = events[i];
    if ((cast?.type !== 'cast' && cast?.type !== 'act') || !Array.isArray(cast.hexes)) continue;
    const seen = new Map();
    for (let j = i + 1; j < events.length && events[j]?.type !== 'cast' && events[j]?.type !== 'act'; j++) {
      const ev = events[j];
      if (!REACH.has(ev?.type)) continue;
      const id = ABOUT(ev), e = typeof id === 'string' && Object.hasOwn(s.entities, id) ? s.entities[id] : null;
      if (!e || (!revealed.has(id) && !unknownTo(s, e))) continue;
      const row = seen.get(id) ?? { id, name: String(e.name ?? id), place: '', how: 'unhurt', hp: e.hp, dead: !!e.dead };
      if (ev.type === 'damage' && ev.amount > 0) row.how = 'hurt';
      if (ev.type === 'died' || e.dead) row.how = 'died';
      seen.set(id, row);
    }
    if (!seen.size) continue;
    for (const row of seen.values()) {
      const e = s.entities[row.id], sf = e.pos ? under(s.map, e.pos) : null, r = sf ? regionAt(s.map, sf.level.id, e.pos) : null;
      row.place = r && !r.revealed ? String(r.name || r.id) : '';      // only a room not shown is named: a creature the DM hid in a shown one is not in "a room the party has not seen"
    }
    out.push({ spell: String(cast.name ?? 'The area'), by: typeof cast.actor === 'string' ? cast.actor : null, rows: [...seen.values()] });
  }
  return out;
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// The words of the card: "Fireball also reached 4 creatures in 2. Barracks that the party has not seen: 4 died." The spell's own card says "Nothing to do"; this one asks the DM whether that is what they want.
export function unseenWords(n) {
  const rows = n.rows, places = [...new Set(rows.map((r) => r.place).filter(Boolean))];
  const tally = ['died', 'hurt', 'unhurt'].map((h) => [h, rows.filter((r) => r.how === h).length]).filter(([, c]) => c).map(([h, c]) => (h === 'died' ? `${c} died` : `${c} ${h}`));
  return `${n.spell} also reached ${plural(rows.length, 'creature', 'creatures')}${places.length ? ` in ${places.join(' and ')}` : ''} that the party has not seen: ${tally.join(', ')}.`;
}

// #2050: the engine's "Fight won" note names the foes still standing outside the initiative order when the fight closed (encounter.js `checkEnd`). Once every one of them is dead, gone or in a fight, the note is
// history and its card goes (the note itself is true and stays in the log). A note that names no foes, or that this cannot read, stays. -> true when the card is stale.
export function fightWonStale(s, card) {
  if (!s?.entities || card?.kind !== 'manual' || card.name !== 'Fight won') return false;
  const m = /Outside the initiative order: (.+?)(?: \(not shown to the party:[^)]*\))?\.(?: |$)/.exec(String(card.text ?? ''));
  if (!m) return false;
  const inFight = new Set((s.encounter?.order ?? []).map((o) => o.id));
  return m[1].split(', ').every((n) => { const es = Object.values(s.entities).filter((e) => e?.side === 'foe' && e.name === n); return es.every((e) => e.dead || e.hp <= 0 || inFight.has(e.id)); });
}

export function initTodo({ mount, state, isDM, act, toast, place, waitLine = null, atlas = null, levelUp = null, busy = () => false, undo = null, show = null, give = null }) {
  let edit = null;                 // { n, id, tool }: the tool open under a creature of a card
  let face = null;                 // { n, tool: 'hp' | 'cond', mode, target, amount, type, cond }: the one-tap form open on a card (what is typed is kept here, so a redraw keeps it)
  const opened = new Set();        // 'n:more' / 'n:tools': the folds the DM opened
  let sig = null, seen = null;     // what was drawn last; the newest card number the DM has been told of
  const hidden = new Set();        // level-up requests the DM dismissed (until a reload)
  let heard = [];                  // the notes to the DM that came in as events since the page opened (the table's DM state carries no timeline)
  let seenReq = null;              // the requests the DM has been told of
  let bringing = null;             // #2040: the card whose "Show it and bring them in" is still sending its steps: its button says so and is off, so a second press cannot start a second run
  let areas = [], areaN = 0;        // #2048: the notes of areas that reached creatures the party does not know of, heard as events (kept in memory like `heard`: a reload forgets them)
  const seenArea = new Set();            // the notes the DM has been told of
  const gone = new Set();          // the keys of those the DM dismissed
  let queue = [], pump = null;     // the steps of a "Show it and bring them in" still to send, one at a time while the beats play

  const S = () => state();
  const open = () => {
    const s = S();
    return (Array.isArray(s?.todo?.cards) ? s.todo.cards : []).filter((c) => (c.kind !== 'run' || (s.entities[c.actor] && !s.entities[c.actor].dead)) && !valleyLeftovers(c) && !fightWonStale(s, c));
  };
  const requests = () => (isDM() && S() ? levelRequests(S(), heard).filter((r) => !hidden.has(r.key)) : []);
  // The notes still true: one is dropped once any creature it names has moved on from what the area left it (an Undo put it back, the DM changed it) or none of them is unknown to the party any more (their room was shown).
  const notes = () => {
    const s = S();
    if (!isDM() || !s?.entities) return [];
    return areas.filter((a) => !gone.has(a.key) && a.rows.every((r) => Object.hasOwn(s.entities, r.id) && s.entities[r.id].hp === r.hp && !!s.entities[r.id].dead === r.dead) && a.rows.some((r) => unknownTo(s, s.entities[r.id])));
  };
  const cond = (e) => Object.keys(e.cond ?? {});
  const stat = (e) => `HP ${e.hp}/${e.maxHp}${e.tempHp ? ` (+${e.tempHp})` : ''} · AC ${e.ac}${cond(e).length ? ` · ${cond(e).map((c) => CONTENT.conditions[c]?.name ?? c).join(', ')}` : ''}${e.dead ? ' · dead' : ''}`;

  function creature(c, e) {
    const key = (t) => edit && edit.n === c.n && edit.id === e.id && edit.tool === t;
    const tools = TOOLS.map(([t, label]) => `<button type="button" class="todo-tool${key(t) ? ' on' : ''}" data-tool="${t}" aria-pressed="${key(t)}">${label}</button>`).join('');
    let form = '';
    if (edit && edit.n === c.n && edit.id === e.id) {
      const t = edit.tool;
      if (t === 'harm') form = `<input type="number" inputmode="numeric" min="1" max="9999" placeholder="Damage" aria-label="Damage" data-f="n"><select data-f="type" aria-label="Damage type">${TYPES.map((x) => `<option>${x}</option>`).join('')}</select><button type="button" data-go="harm">Damage</button>`;
      else if (t === 'mend') form = `<input type="number" inputmode="numeric" min="1" max="9999" placeholder="Hit Points" aria-label="Hit Points to heal" data-f="n"><button type="button" data-go="mend">Heal</button>`;
      else if (t === 'cond') form = `<select data-f="cond" aria-label="Condition">${Object.values(CONTENT.conditions).map((x) => `<option value="${x.id}">${esc(x.name)}${e.cond?.[x.id] ? ' (on)' : ''}</option>`).join('')}</select><button type="button" data-go="condOn">Add</button><button type="button" data-go="condOff">Remove</button>`;
      else if (t === 'ac') form = `<button type="button" data-go="acDown" aria-label="One less">−1</button><input type="number" inputmode="numeric" min="0" max="40" value="${e.ac}" aria-label="Armor Class" data-f="ac"><button type="button" data-go="acUp" aria-label="One more">+1</button><button type="button" data-go="acSet">Set AC</button>`;
    }
    return `<div class="todo-cr" data-id="${esc(e.id)}"><div class="todo-line"><b>${esc(e.name)}</b><span>${esc(stat(e))}</span></div><div class="todo-tools">${tools}</div>${form ? `<div class="todo-form">${form}</div>` : ''}</div>`;
  }

  // The cheat-sheet face of a card (docs/specs/table-ui.md, "DM cards"): what happened in a line, what to ask, and the one-tap buttons. Its numbers are the card's own
  // (`cardFacts`, rules/src/todo.js); a card with none shows its words and Dismiss. The old tools under each creature stay, folded under "Tools".
  const facts = (c) => cardFacts(c, S(), { dcOf: (e, id) => spellStats(e, S(), id).dc });
  const name = (id) => S().entities[id]?.name ?? 'someone';
  const chips = (f) => (f.targets.length > 1
    ? `<div class="todo-chips" role="group" aria-label="Who">${f.targets.map((id) => `<button type="button" data-target="${esc(id)}" aria-pressed="${face.target === id}" class="${face.target === id ? 'on' : ''}">${esc(name(id))}</button>`).join('')}</div>`
    : `<p class="todo-who1">${esc(name(f.targets[0]))}</p>`);
  function faceForm(c, f) {
    if (!face || face.n !== c.n || !f.targets.includes(face.target)) return '';
    const e = S().entities[face.target];
    if (face.tool === 'hp') {
      const harm = face.mode === 'harm';
      return `<div class="todo-form todo-quick" data-quick="hp">${chips(f)}<div class="todo-seg" role="group" aria-label="Damage or healing"><button type="button" data-mode="harm" aria-pressed="${harm}" class="${harm ? 'on' : ''}">Damage</button><button type="button" data-mode="mend" aria-pressed="${!harm}" class="${!harm ? 'on' : ''}">Heal</button></div>`
        + `<input type="number" inputmode="numeric" min="1" max="9999" data-h="amount" value="${esc(face.amount)}" placeholder="${esc((harm ? f.damage?.dice : f.heal?.dice) ?? 'Amount')}" aria-label="${harm ? 'Damage' : 'Hit Points to heal'}">`
        + (harm ? `<select data-h="type" aria-label="Damage type">${TYPES.map((x) => `<option${x === face.type ? ' selected' : ''}>${x}</option>`).join('')}</select>` : '')
        + `<button type="button" data-go="quick">${harm ? 'Apply damage' : 'Apply healing'}</button><span class="todo-hp1">${esc(stat(e))}</span></div>`;
    }
    const named = f.conditions, rest = Object.keys(CONTENT.conditions).filter((id) => !named.includes(id));
    const opt = (id) => `<option value="${id}"${id === face.cond ? ' selected' : ''}>${esc(CONTENT.conditions[id]?.name ?? id)}${e.cond?.[id] ? ' (on)' : ''}</option>`;
    return `<div class="todo-form todo-quick" data-quick="cond">${chips(f)}<select data-h="cond" aria-label="Condition">${named.length ? `<optgroup label="On the card">${named.map(opt).join('')}</optgroup><optgroup label="Others">${rest.map(opt).join('')}</optgroup>` : rest.map(opt).join('')}</select><button type="button" data-go="quickCond">Add condition</button><span class="todo-hp1">${esc(stat(e))}</span></div>`;
  }

  const onMap = (c) => !!c.at && S().map?.id === c.at.map && S().map.levels.some((l) => l.id === c.at.level);       // #2254: a note about a place on the map in play
  function card(c) {
    const s = S(), f = facts(c);
    // The creatures the words name come first, the actor last: the tool for the target sits under the note, not under the caster.
    const named = (c.ids ?? []).filter((id) => id !== c.actor), ids = [...new Set([...named.slice(0, 3), c.actor, ...named.slice(3)])].filter((id) => typeof id === 'string' && s.entities[id]).slice(0, 4);
    const head = c.kind === 'run'
      ? `<b>You run: ${c.runs.map((r) => esc(r.name)).join(', ')}</b><span class="todo-who">${esc(c.name)}${c.why === 'turn' ? ' · its turn' : ' · added'}</span>`
      : `<b>${esc(c.name || 'A note for you')}</b>${c.actor && s.entities[c.actor] ? `<span class="todo-who">${esc(s.entities[c.actor].name)}</span>` : ''}${c.count > 1 ? `<span class="todo-count">×${c.count}</span>` : ''}`;
    const fold = (k, label, inner) => `<details class="todo-fold" data-fold="${c.n}:${k}"${opened.has(`${c.n}:${k}`) ? ' open' : ''}><summary>${label}</summary>${inner}</details>`;
    // The line first (`leftLine`), what to ask under it where the card has any, and the rest folded under "More".
    const left = leftLine(c, f, open()), line = `<p class="todo-text todo-left">${esc(left.line)}</p>`;
    const more = c.kind === 'run'
      ? fold('text', 'More', c.runs.map((r) => `<details><summary>${esc(r.name)}</summary><p class="note">${esc(r.text)}</p></details>`).join('') + '<p class="note">The engine does not run these. Nothing is rolled or applied for you.</p>')
      : left.more ? fold('text', 'More', `<p class="todo-text todo-rest">${esc(left.more)}</p>`) : '';
    // #2210: a note of a trap the party knows of says how they get past it, with the one tap where the map has one such trap.
    const traps = c.kind === 'manual' && isDM() ? trapsNamed(s, c.name) : [];
    const help = traps.length ? `<p class="todo-text todo-rest">${esc(trapWords(s, c.name))}</p>${traps.length === 1 ? `<button type="button" class="todo-act" data-disarm="${esc(traps[0].id)}">Set it ${esc(CONTENT.objects[traps[0].def].states.safe.name)}</button>` : ''}` : '';
    const held = (c.caught ?? []).filter((id) => s.entities[id]);       // #2355: who the spell caught, so the card says whom the words are about
    const body = `${line}${held.length ? `<p class="todo-caught">Caught: ${held.map((id) => esc(name(id))).join(', ')}</p>` : ''}${help}${c.kind === 'run' ? '' : f.asks.length ? `<ul class="todo-ask">${f.asks.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}${more}`;
    const mine = face && face.n === c.n ? face.tool : null;
    const btn = (tool, label) => `<button type="button" class="todo-act${mine === tool ? ' on' : ''}" data-face="${tool}" aria-pressed="${mine === tool}">${label}</button>`;
    const acts = `<div class="todo-foot">${give && isDM() && heroes(s).some((e) => e.id === c.give) ? `<button type="button" class="todo-act todo-give" data-give="${esc(c.give)}">Give item</button>` : ''}${f.targets.length && f.numbers ? btn('hp', 'Apply HP') : ''}${f.targets.length && (f.conditions.length || f.save || f.check) ? btn('cond', 'Condition') : ''}${isDM() && bringNote(s, c) ? (bringing === c.n ? '<button type="button" class="todo-act todo-bring" data-bring="1" disabled aria-busy="true">Bringing them in…</button>' : '<button type="button" class="todo-act todo-bring" data-bring="1">Show it and bring them in</button>') : ''}${show && onMap(c) ? '<button type="button" class="todo-act" data-where="1">Show on the map</button>' : ''}${atlas && isDM() && s.journey && c.kind === 'manual' && !c.actor && c.name === 'Encounter' ? `<button type="button" class="todo-act" data-atlas="1">${s.journey.stopped === 'scene' ? 'Open the atlas' : 'Fight or travel on'}</button>` : ''}<button type="button" class="todo-done" data-done="${c.n}">Dismiss</button></div>`;
    const tools = ids.length ? fold('tools', `Tools: ${ids.map((id) => esc(s.entities[id].name)).join(', ')}`, ids.map((id) => creature(c, s.entities[id])).join('')) : '';
    return `<article class="todo-card" data-n="${c.n}" data-kind="${c.kind}"><header>${head}</header>${body}${acts}${faceForm(c, f)}${tools}</article>`;
  }

  // An area that caught creatures the party does not know of (#2048): the words that ask, who and where, Undo (the table's own, which takes back the last step: it is offered only while that step is this spell) and Dismiss.
  function unseenCard(a) {
    const who = a.rows.map((r) => `${r.name} (${r.how})`).join(', ');
    return `<article class="todo-card todo-unseen" data-unseen="${esc(a.key)}" data-kind="unseen"><header><b>${esc(a.spell)} reached creatures the party has not seen</b><span class="todo-who">${esc(S().entities[a.by]?.name ?? 'an area')}</span></header>`
      + `<p class="todo-text todo-left">${esc(unseenWords(a))}</p><p class="note todo-rest">${esc(who)}. The players were told nothing of them. Undo takes the spell back while it is the last step; Dismiss keeps what happened.</p>`
      + `<div class="todo-foot"><button type="button" class="todo-act todo-unseen-undo" data-unseen-undo="${esc(a.key)}">Undo ${esc(a.spell)}</button>`
      + `<button type="button" class="todo-lvx" data-unseen-x="${esc(a.key)}">Dismiss</button></div></article>`;
  }

  // A player's request to level up (#1944): who asked, and the DM's own Level up button for that character (`levelUp`, the same as the DM tab's). Where the level cannot be taken now
  // (in a fight, no build sheet) the button is off and the reason is said in words on the card.
  function request(r) {
    const e = S().entities[r.id], why = levelUpWhy(S(), e, { dm: true }), wid = `todo-lv-why-${r.id}`;
    return `<article class="todo-card todo-lvl" data-lvl="${esc(r.key)}" data-kind="levelup"><header><b>Level up ${esc(r.name)}</b><span class="todo-who">${esc(r.by || 'A player')} asks</span></header>`
      + `<p class="todo-text todo-left">${esc(r.name)} has the experience for level ${r.level}.</p>${why ? `<p class="lu-why" id="${esc(wid)}">${esc(why)}</p>` : ''}`
      + `<div class="todo-foot"><button type="button" class="todo-act todo-lvgo" data-lvgo="${esc(r.id)}"${why ? ` disabled aria-describedby="${esc(wid)}"` : ''}>Level up ${esc(r.name)}</button>`
      + `<button type="button" class="todo-lvx" data-lvx="${esc(r.key)}">Dismiss</button></div></article>`;
  }

  // The tray is quieter (#1756): a note made again stands once with its older twins folded under it; the "You run" cards of turns that are not on now are folded together.
  // Every card is still there, whole, one tap down. A fold keeps the number of the card it hangs from, so it stays as the DM left it while that card is open.
  function stack(cards) {
    const s = S(), cur = s?.encounter ? current(s) : null;
    const { notes, runs, idle } = groupCards(cards, { live: (c) => c.why === 'turn' && c.actor === cur, idle: (c) => quiet(c, s) });
    const fold = (k, label, inner) => `<details class="todo-fold todo-stack" data-fold="${k}"${opened.has(k) ? ' open' : ''}><summary>${label}</summary>${inner}</details>`;
    const out = notes.map(({ head, more }) => card(head) + (more.length ? fold(`${head.n}:more`, `${more.length} earlier of the same: ${esc(head.name || 'a note')}`, more.map(card).join('')) : ''));
    if (runs.length) {
      const first = runs[runs.length - 1];       // the oldest stays open while it is: the fold keeps its place
      out.push(fold(`${first.n}:runs`, `Creatures you run (${runs.length}): ${esc([...new Set(runs.map((c) => c.name))].slice(0, 3).join(', '))}${runs.length > 3 ? ', ...' : ''}`, runs.map(card).join('')));
    }
    // #2355: a card with a part for the DM that may come up (Thunderwave's loose objects) is not under "Nothing to do": each fold is called what it holds.
    const later = (c) => onlyIfShort(c) || (!!standingSpell(c) && dmSentences(standingSpell(c).id, c.text) !== '');
    for (const [k, label, list] of [['later', 'Only if it comes up', idle.filter(later)], ['idle', 'Nothing to do', idle.filter((c) => !later(c))]]) {
      if (list.length) out.push(fold(`${list[list.length - 1].n}:${k}`, `${label} (${list.length}): ${esc([...new Set(list.map((c) => c.name))].slice(0, 3).join(', '))}${list.length > 3 ? ', ...' : ''}`, list.map(card).join('')));       // #2109
    }
    return out.join('');
  }

  function sync() {
    if (!mount) return;
    const s = S(), cards = isDM() && s ? open() : [], reqs = requests(), unseen = notes();
    // What was told of before: nothing on the first look at a table (a reload finds its cards waiting; it need not shout), then each new card once.
    const top = cards.reduce((m, c) => Math.max(m, c.up ?? c.n), 0);
    if (seen === null) seen = top;
    else if (top > seen) {
      const fresh = cards.filter((c) => (c.up ?? c.n) > seen && c.kind !== 'run' && !quiet(c, s));      // a "You run" card is routine: the badge counts it, the tray holds it, nothing is said (#1756)
      seen = top;
      if (fresh.length && document.body.classList.contains('drawer-open') === false) toast(fresh.length === 1 ? `To do: ${fresh[0].kind === 'run' ? `you run ${fresh[0].name}'s abilities` : fresh[0].name || 'a note'}` : `${fresh.length} new things to do`, true);
    }
    const keys = reqs.map((r) => r.key);
    if (seenReq === null) seenReq = new Set(keys);
    else {
      const fresh = reqs.filter((r) => !seenReq.has(r.key));
      for (const k of keys) seenReq.add(k);
      if (fresh.length && document.body.classList.contains('drawer-open') === false) toast(fresh.length === 1 ? `To do: ${fresh[0].by || 'a player'} asks to level up ${fresh[0].name}` : `${fresh.length} players ask to level up`, true);
    }
    const next = JSON.stringify([s?.map?.id ?? null, cards, reqs.map((r) => [r.key, r.name, r.by, levelUpWhy(s, s.entities[r.id], { dm: true })]), s?.encounter ? current(s) : null, cards.flatMap((c) => [c.actor, ...(c.ids ?? [])]).filter((id) => s?.entities[id]).map((id) => { const e = s.entities[id]; return [id, e.name, e.hp, e.maxHp, e.tempHp, e.ac, e.dead, cond(e)]; }), edit, face, [...opened], cards.map((c) => bringNote(s, c)?.ids ?? null), bringing, unseen.map((a) => a.key), cards.map((c) => trapsNamed(s, c.name).map((o) => [o.id, o.state]))]);
    const freshAreas = unseen.filter((a) => !seenArea.has(a.key));
    for (const a of unseen) seenArea.add(a.key);
    if (freshAreas.length && document.body.classList.contains('drawer-open') === false) toast(freshAreas.length === 1 ? `To do: ${freshAreas[0].spell} reached creatures the party has not seen` : `${freshAreas.length} areas reached creatures the party has not seen`, true);
    mount.hidden = !cards.length && !reqs.length && !unseen.length;
    if (next === sig) return;
    sig = next;
    if (edit && !cards.some((c) => c.n === edit.n)) edit = null;
    if (face && !cards.some((c) => c.n === face.n)) face = null;
    for (const k of [...opened]) if (!cards.some((c) => c.n === Number(k.split(':')[0]))) opened.delete(k);
    mount.innerHTML = cards.length || reqs.length || unseen.length ? `<h3>To do${((n) => (n ? ` <span class="todo-n">${n}</span>` : ''))(cards.filter((c) => !quiet(c, s)).length + reqs.length + unseen.length)}</h3><p class="note">What the engine left for you: what to ask, and a tap to apply it. Dismiss takes a card away (Undo brings it back).</p>${unseen.map(unseenCard).join('')}${reqs.map(request).join('')}${stack(cards)}${cards.length > 1 ? '<div class="row"><button type="button" class="quiet" data-done="all">Dismiss all</button></div>' : ''}` : '';
    copyCardButtons(mount, s, act);      // a request to copy a spell is answered on its card (#2284)
    // A tool just opened is brought into view: on a phone the dock covers the foot of the menu.
    if (edit || face) mount.querySelector('.todo-form')?.scrollIntoView({ block: 'nearest' });
  }

  // "Show it and bring them in" (#2024 follow-up): the steps of `bringNote`, one at a time (a step the beats are still playing over would be dropped). DM only; the card stays until Dismiss.
  function bring(n) {
    const c = isDM() ? open().find((x) => x.n === n) : null, b = c ? bringNote(S(), c) : null;
    if (!b) return void toast('Nothing to bring in now.', true);
    if (queue.length || busy()) return void toast('One moment, the last step is still playing.', true);
    queue = [...b.steps];
    bringing = n; sig = null; sync();
    toast(`${b.steps.some((x) => x.type === 'revealRegion') ? 'Showing their room and calling the fight' : 'Calling the fight'}… this can take a few seconds.`, true, 6000);       // #2040: the steps wait for the beats, so say at once what is happening
    // Each step goes only once the one before it applied (the state no longer lists it): a refused reveal must not be followed by a fight in a room never shown.
    const key = (x) => JSON.stringify(x), left = (step) => { const fresh = open().find((x) => x.n === n), nb = fresh ? bringNote(S(), fresh) : null; return !!nb && nb.steps.some((x) => key(x) === key(step)); };
    const stop = (why) => { queue = []; bringing = null; sig = null; sync(); toast(why, true); };
    const waited = (step, until) => {
      clearTimeout(pump);
      if (busy()) { pump = setTimeout(() => waited(step, until), 60); return; }
      if (!left(step)) { if (queue.length) pump = setTimeout(next, 80); else { bringing = null; sig = null; sync(); } return; }
      if (Date.now() > until) return stop('A step was not taken, so the rest were not sent. Look at the table, then try again.');
      pump = setTimeout(() => waited(step, until), 60);
    };
    const next = () => {
      clearTimeout(pump);
      if (!queue.length) return;
      if (busy()) { pump = setTimeout(next, 60); return; }
      const step = queue.shift();
      if (!act(step)) return stop('That step was not sent (the table is busy or offline), so the rest were not either.');
      waited(step, Date.now() + 4000);
    };
    next();
  }

  // The one-tap buttons of a card face. Each sends one DM action that already exists (harm, mend, condition), for one creature, so one Undo takes it back.
  function quick(b, cardEl) {
    const n = Number(cardEl.dataset.n), c = open().find((x) => x.n === n);
    if (!c) return;
    const f = facts(c);
    const at = (tool) => {
      const harm = !(f.heal && !f.damage), first = f.targets[0];
      face = { n, tool, mode: harm ? 'harm' : 'mend', target: first, amount: String((harm ? f.damage?.amount : f.heal?.amount) ?? ''), type: f.damage?.type ?? 'untyped', cond: f.conditions[0] ?? Object.keys(CONTENT.conditions).find((id) => !S().entities[first]?.cond?.[id]) ?? 'prone' };
    };
    if (b.dataset.face) { if (face && face.n === n && face.tool === b.dataset.face) face = null; else at(b.dataset.face); edit = null; sig = null; return sync(); }
    if (!face || face.n !== n) return;
    if (b.dataset.target) { face.target = b.dataset.target; sig = null; return sync(); }
    if (b.dataset.mode) {
      face.mode = b.dataset.mode;
      face.amount = String((face.mode === 'harm' ? f.damage?.amount : f.heal?.amount) ?? '');
      sig = null; return sync();
    }
    const id = face.target, amount = Number.parseInt(face.amount, 10);
    if (b.dataset.go === 'quick') {
      if (face.mode === 'harm') { if (!(amount > 0)) return toast('Type how much damage.'); act({ type: 'harm', actor: id, amount, ...(face.type && face.type !== 'untyped' ? { dtype: face.type } : {}) }); }
      else { if (!(amount > 0)) return toast('Type how many Hit Points.'); act({ type: 'mend', actor: id, amount }); }
    } else if (b.dataset.go === 'quickCond') act({ type: 'condition', actor: id, condition: face.cond, on: true });
    else return;
    face = null; sig = null;
  }

  // The DM's own Level up for a character: the page's (`levelUp`), or, when the page has not been given it, the DM tab's button for the selected character.
  function openLevelUp(id) {
    if (levelUp) return levelUp(id);
    const hx = globalThis.hextable, btn = document.getElementById('qb-levelup');
    if (!hx?.select || !btn) return toast('Select the character, then use Level up in the DM tab.');
    hx.select(id);
    if (btn.disabled) return toast(`${S().entities[id]?.name ?? 'The character'} cannot level up now.`);
    btn.click();
  }

  // "Undo <spell>" on an unseen-area card (#2048): the table's own Undo, the one the DM's chips and DM tools send, which takes back the last step; so it is sent only while the last step is this spell (the Undo
  // button names it: "<name> cast Fireball"), and a spell with later steps is told so and left alone. `undo` is the page's, or the button of DM tools. A press while the beats play is not sent and the card stays (#2048, `skipping`).
  function undoArea(key) {
    const a = notes().find((x) => x.key === key);
    if (!a) return void toast('That is not in the table now.', true);
    if (busy()) return void toast('One moment, the last step is still playing.', true);
    const btn = !undo && typeof document.getElementById === 'function' ? document.getElementById('dm-undo') : null;
    const last = String(btn?.querySelector?.('small')?.textContent ?? '');
    if (!undo && (!btn || btn.disabled)) return void toast('There is nothing to undo.', true);
    if (!undo && !last.toLowerCase().includes(a.spell.toLowerCase())) return void toast(`The last step was not ${a.spell} (it was: ${last || 'something else'}). Undo in DM tools takes steps back one at a time.`, true);
    if (undo) { if (undo(a) === false) return void toast('The table is busy or offline: nothing was undone.', true); } else btn.click();
    sig = null;
  }

  mount?.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b || !mount.contains(b)) return;
    if (b.dataset.lvgo) return openLevelUp(b.dataset.lvgo);
    if (b.dataset.lvx) { hidden.add(b.dataset.lvx); sig = null; return sync(); }          // a request is not an engine card: Dismiss hides it here (it comes back after a reload while the level is not taken)
    if (b.dataset.unseenX) { gone.add(b.dataset.unseenX); sig = null; return sync(); }
    if (b.dataset.unseenUndo) return undoArea(b.dataset.unseenUndo);
    if (b.dataset.done) return act({ type: 'todoDone', ...(b.dataset.done === 'all' ? { all: true } : { n: Number(b.dataset.done) }) });
    const cardEl = b.closest('.todo-card'), crEl = b.closest('.todo-cr');
    if (b.dataset.where && cardEl) { const c = open().find((x) => x.n === Number(cardEl.dataset.n)); return void (c && onMap(c) && show(c.at)); }
    if (b.dataset.atlas) return void atlas?.();
    if (b.dataset.give) return void give?.(b.dataset.give);
    if (b.dataset.disarm) return act({ type: 'setObject', object: b.dataset.disarm, state: 'safe' });
    if (b.dataset.bring && cardEl && !crEl) return bring(Number(cardEl.dataset.n));
    if (cardEl && !crEl) return quick(b, cardEl);
    if (!cardEl || !crEl) return;
    const n = Number(cardEl.dataset.n), id = crEl.dataset.id;
    if (b.dataset.tool) {
      if (b.dataset.tool === 'place') { place(id); return; }
      edit = edit && edit.n === n && edit.id === id && edit.tool === b.dataset.tool ? null : { n, id, tool: b.dataset.tool };
      sig = null; sync();
      return;
    }
    const f = (k) => crEl.querySelector(`[data-f="${k}"]`)?.value;
    const num = () => Number.parseInt(f('n'), 10);
    const done = () => { edit = null; sig = null; };
    switch (b.dataset.go) {
      case 'harm': if (!(num() > 0)) return toast('Type how much damage.'); act({ type: 'harm', actor: id, amount: num(), ...(f('type') && f('type') !== 'untyped' ? { dtype: f('type') } : {}) }); return done();
      case 'mend': if (!(num() > 0)) return toast('Type how many Hit Points.'); act({ type: 'mend', actor: id, amount: num() }); return done();
      case 'condOn': act({ type: 'condition', actor: id, condition: f('cond'), on: true }); return done();
      case 'condOff': act({ type: 'condition', actor: id, condition: f('cond'), on: false }); return done();
      case 'acSet': act({ type: 'setAc', actor: id, ac: Number.parseInt(f('ac'), 10) }); return done();
      case 'acUp': act({ type: 'setAc', actor: id, ac: (S().entities[id]?.ac ?? 0) + 1 }); return done();
      case 'acDown': act({ type: 'setAc', actor: id, ac: (S().entities[id]?.ac ?? 0) - 1 }); return done();
    }
  });

  // What is typed or picked in a card's form, and which folds are open, is kept so a redraw (any change in the game) does not lose it.
  mount?.addEventListener('input', (ev) => { const k = ev.target?.dataset?.h; if (face && k) face[k] = ev.target.value; });
  mount?.addEventListener('change', (ev) => { const k = ev.target?.dataset?.h; if (face && k) face[k] = ev.target.value; });
  mount?.addEventListener('toggle', (ev) => { const k = ev.target?.dataset?.fold; if (!k) return; if (ev.target.open) opened.add(k); else opened.delete(k); sig = null; }, true);

  // A player's own: what their creatures used that waits on the DM, by name only (rules/src/view.js, viewWaiting).
  function waiting() {
    if (!waitLine) return;
    const w = !isDM() && Array.isArray(S()?.waiting) ? S().waiting : [];
    waitLine.hidden = !w.length;
    const text = w.map((x) => `${S().entities[x.id]?.name ?? 'Someone'}'s ${x.name}`).join(', ');
    waitLine.textContent = w.length ? `${text}: waiting for the DM` : '';
  }

  // `events(list)`: every update's events, from the page: a note from a player to the DM that asks for a level (levelup.js `askText`) becomes a card. Kept in memory: a reload forgets it (the log still has the note).
  function events(list) {
    if (isDM() && S()) {         // #2048: an area that reached creatures the party does not know of (the state is the one after these events)
      const found = reachedUnseen(S(), list);
      if (found.length) { areas = [...areas, ...found.map((a) => ({ ...a, key: `u${++areaN}` }))].slice(-20); sig = null; }
    }
    const add = (Array.isArray(list) ? list : []).filter((ev) => ev?.type === 'privateNote' && ev.to === 'dm' && ev.from !== 'dm' && typeof ev.text === 'string' && ASKED.test(ev.text.trim()));
    if (!add.length) return;
    heard = [...heard, ...add.map((ev) => ({ type: ev.type, from: ev.from, to: ev.to, text: ev.text }))].slice(-100);
    sig = null;
  }

  return { events, sync, count: () => (isDM() ? open().length + requests().length + notes().length : 0), cards: () => (isDM() ? [...notes().map((a) => ({ n: `unseen:${a.key}`, kind: 'unseen', name: `${a.spell} reached creatures the party has not seen` })), ...requests().map((r) => ({ n: `lv:${r.key}`, kind: 'levelup', name: `${r.by || 'a player'} asks to level up ${r.name}` })), ...open()] : []), waiting,
    // What the badges count and name (#2109): the tray without the cards that leave the DM nothing to do.
    due() { const n = isDM() ? open().filter((c) => quiet(c, S())).length : 0; return this.count() - n; }, dueCards() { return this.cards().filter((c) => !quiet(c, S())); } };
}
