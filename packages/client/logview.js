// The log by combat (docs/specs/table-ui.md, Decision 5 and T7c).
//
// The log is a list of blocks. A fight is one block: a summary line made from what the viewer was sent (where, rounds, outcome, who,
// XP and items from the `conclusion`), and inside it the blow-by-blow under "Round N" headings, then the spoils. Between fights the
// entries go in an Exploring block, which ends at the next fight or after an hour of world time. Trades, loot and items picked up
// or dropped are entries of their own kind and are always kept.
//
// The client filters nothing for secrecy: every entry here came from an event the viewer's view delivered (live, `recent`, a
// history answer or, in solo, the local timeline). Nothing is made up to fill a gap.
//
//   the model     createLog(), add(), seed(), merge(), record(), view()   pure, no page; tests drive them from engine events
//   the page      initLogView(ctx)                                        chips, <details> groups, the open state, lazy load
import { foeLine, shares } from './conclusion.js';
import { decorateLine, initSpellCards } from './spellcard.js';
import { esc } from './esc.js';
import { properName } from './shared/walls.js';
import { dmSentences } from './shared/todo.js';
import { rolledHTML } from './dicein.js';
import { MAX_DICE } from './dice.js';

export const CHIPS = [['combat', 'Fights'], ['explore', 'Exploring'], ['loot', 'Loot and trades'], ['talk', 'Talk'], ['dm', 'DM only'], ['outside', 'Rolled outside']];       // `outside` is no kind: it is a mark a line carries (outside dice)
const FILTER = 'hextable.logFilter';
export const GAP = 60;           // minutes of world time that end an Exploring block
const MAX_ENTRIES = 2500;        // the oldest blocks go when the log is longer than this

// ---- what an event is, for the filters ----
const COMBAT = new Set(['encounterStart', 'encounterEnd', 'turn', 'joined', 'attack', 'damage', 'heal', 'cast', 'act', 'recharge', 'save', 'down', 'died', 'deathSave', 'std', 'cond', 'condEnd', 'effectStart', 'effectEnd', 'help', 'concentration', 'stood', 'tempHp', 'fell', 'countered', 'vanished', 'strikeOption', 'hold', 'holdEnd']);
const LOOT = new Set(['gear', 'conclusion', 'conclusionSkipped', 'levelReady', 'bought', 'sold', 'took', 'quoted', 'jointOpened', 'pledged', 'jointEnded', 'shopShown', 'shopHidden', 'shopClosed', 'goodsRevealed']);
const TALK = new Set(['say', 'note', 'privateNote', 'checkAsked']);
// The line for a `std` event (a standard action the engine names): "Brenna uses Dash." The engine also sends one that is not an action
// but a thing that happened ("reached level 2"), which reads as "Brenna reached level 2."
// The Help action (#2445): whom it helps and what it gives. `n(id)`: the name this screen shows.
export const helpLine = (ev, n) => (ev.skill
  ? `${n(ev.id)} helps ${n(ev.target)}: Advantage on the next ${ev.skill.split('-').map((w) => (w === 'of' ? w : w[0].toUpperCase() + w.slice(1))).join(' ')} check.`
  : `${n(ev.id)} distracts ${n(ev.target)} (Help): the next attack on it by an ally of ${n(ev.id)} has Advantage.`);
export const stdLine = (name, action) => (/^reached level \d+$/.test(String(action)) ? `${name} ${action}.` : action === 'Shake awake' ? `${name} shakes a creature awake.` : `${name} uses ${action}.`);

// The line for a `hands` event (docs/specs/hands.md, Decision 10): "Brenna draws their Longsword." `weapon(id, key)` is the name of the weapon a key stands for on that creature, or null (a viewer who is
// only told "it drew" has no key). A throw has its own line (the attack's), so the hands event of one says nothing. Null for an event that is not one, or says nothing.
export function handsLine(ev, name, weapon = () => null) {
  if (ev?.type !== 'hands' || ev.by === 'thrown') return null;
  const who = name(ev.id), key = [ev.drew, ev.stowed].find((k) => typeof k === 'string'), w = key ? weapon(ev.id, key) : null, what = w ? `their ${w}` : 'a weapon';
  const how = ev.by === 'utilize' ? ' (Utilize action)' : '';
  if (ev.drew !== undefined) return `${who} draws ${what}${how}.`;
  if (ev.stowed !== undefined) return `${who} stows ${what}${how}.`;
  if (ev.dropped !== undefined || ev.by === 'fell') return `${who} drops what they were holding.`;
  return null;
}

// A line said at the table, as the log draws it: [text, class]. #1830: narration (Read aloud) is the words alone; a line of the DM's with no speaker and no `narration` field
// (a ruling, an answer, and every line saved before the field existed) is "DM: ..."; a player out of character is marked as that; a character or NPC speaks in quotes.
export const sayWords = (ev) => (ev.narration === true ? [ev.text, 'narr']
  : ev.as === null ? (ev.from === 'dm' ? [`${ev.name ?? 'DM'}: ${ev.text}`] : [`(${ev.name}, out of character) ${ev.text}`])
    : [`${ev.name}: “${ev.text}”`]);

// The scene transcript's row for a line (#1830), the same three drawings as the log: narration is the words alone, a DM line is the DM's, a player without a character is out of character.
// A small local escaper keeps this pure.
const escHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function sceneSayRow(ev, { mine = false, picked = false } = {}) {
  const narr = ev.narration === true, ooc = ev.as === null && ev.from !== 'dm';
  const cls = [narr ? 'narr' : ooc ? 'ooc' : '', mine ? 'mine' : '', picked ? 'picked' : ''].filter(Boolean).join(' ');
  return `<li data-line="${ev.line}" class="${cls}">${narr ? '' : `<b>${escHtml(ev.name)}</b>${ooc ? '<small>out of character</small>' : ''}`}<span>${escHtml(ev.text)}</span></li>`;
}

// Who is speaking (#1816). `opts` are the speakers the Say box offers, as [value, label] (a character's id, or '' for out of character, or for the DM as the DM);
// `saved` is what this device was last told to use (null: never chosen). A choice that is still on offer is kept; with none, a player speaks as their hero once they
// have one (and out of character before that), and the DM as the DM.
export function sayAs(opts, saved, dm = false) {
  if (typeof saved === 'string' && opts.some(([v]) => v === saved)) return saved;
  if (dm) return opts.some(([v]) => v === '') ? '' : opts[0]?.[0] ?? '';
  return opts.find(([v]) => v !== '')?.[0] ?? '';
}

// The line for a rest (#1582): a Short Rest that stays open for Hit Point Dice (`rest` with `open`) begins, and is finished when the DM closes it (`restClosed`); one that
// is over at once is finished as it is told. A Long Rest is finished as it is told. Null for an event that is not a rest.
export function restLine(ev) {
  if (ev?.type === 'restClosed') return 'The party finishes a Short Rest.';
  if (ev?.type !== 'rest') return null;
  return ev.short ? `The party ${ev.open ? 'begins' : 'finishes'} a Short Rest.` : 'The party finishes a Long Rest.';
}

// What players are never sent, or what is the DM's own bookkeeping. A player is sent the undo lines, so those stay in a player's log.
const DM_ONLY = new Set(['shopOpened', 'shopEdited', 'undone', 'redone', 'chronicle', 'manual', 'conclusionReady', 'concealed']);
const REWARD = new Set(['conclusionReady', 'conclusion', 'conclusionSkipped', 'levelReady', 'xp', 'conclusionEdited']);

// What happened to a map object, in plain words, for the `object` verbs that move or remove it (never the DM's own bookkeeping).
// `moved` is a push (Thunderwave; view.js sends only the ends the party sees, so `from` or `to` may be missing), `disintegrated` carries `gone: true`.
// `outlined` (Faerie Fire) is never sent as an event: the mark is on the object. Any other verb with a state reads as the state it is now; nothing at all is never the answer.
// `dist` is the grid's distance between two cells, in cells (`gridOf(map).dist`); `n` names a creature.
// A name that reads as a proper name ("Cell door 2": walls.js `properName`) is kept as written; any other reads "the wooden door" mid-line (#2102, 5).
// A note the engine hands the DM (`manual`): "Name: text", and a text that opens with the name already ("Knock: the engine unlocked…", the spell's data) is not given it twice (#2102, 5). The event keeps its text.
// An assist spell's standing note: the line says only the part that is the DM's (rules/src/todo.js `dmSentences`, #2353). One with none is said whole. The event keeps its text, and the to-do card folds it under "More".
const leftForDM = (ev, text) => (ev?.standing === 'assist' ? dmSentences(ev.spell, text) || text : text);
export const manualLine = (ev) => { const name = String(ev?.name ?? ''), text = leftForDM(ev, String(ev?.text ?? '')); return name && !text.startsWith(`${name}: `) ? `${name}: ${text}` : text; };
// #2108: "the great hall doors are now open": a name whose last word is a plural takes a plural verb ("the dais", "the glass" do not).
// #2449: the word that says so is the head of the name, before "of ...", "for ...", a comma: a "Book of Stars" is one book, and a "Chest of winter cloaks" one chest.
const manyOf = (name) => ((head) => /[a-z]s$/i.test(head) && !/(ss|us|is)$/i.test(head))(name.split(/,| (?:of|on|for|from|in|with|to|at|by|under) /i)[0]);
// #2108: a trap or a pit set off. An object's own name ("Gate pit 1") takes no article, nor does a plural.
export function setOffWords(who, ev) {
  const name = String(ev.name ?? 'trap'), own = properName(ev.name), thing = own ? name : `${manyOf(name) ? '' : 'a '}${name.toLowerCase()}`;
  return ev.open ? `${who} jumps down into ${thing}.` : `${who} sets off ${thing}!`;
}
export function objectLogWords(ev, n, dist) {
  const name = String(ev.name ?? 'object'), own = properName(ev.name);
  const the = own ? name : `The ${name.toLowerCase()}`, mid = own ? name : the.toLowerCase();
  const be = manyOf(name) ? 'are' : 'is';
  if (ev.verb === 'disintegrated') return `${the} ${be} disintegrated.`;
  if (ev.verb === 'moved') {
    if (ev.driven) return ev.from && ev.to ? `${the} ${manyOf(name) ? 'move' : 'moves'}.` : ev.from ? `${the} ${manyOf(name) ? 'move' : 'moves'} out of sight.` : `${the} ${manyOf(name) ? 'come' : 'comes'} into view.`;
    if (ev.from && ev.to) { const ft = (dist ? dist(ev.from, ev.to) : 0) * 5; return ft > 0 ? `${the} ${be} pushed ${ft} ft.` : `${the} ${be} pushed.`; }
    return ev.from ? `${the} ${be} pushed out of sight.` : `${the} ${be} pushed into view.`;
  }
  if (ev.stateName === undefined) return `${the} ${be} changed.`;
  // #1726: out of `locked` into `closed` is an unlock, and into `locked` a lock: "closed" alone reads as a chest being shut. `was` is the state it left (never a hidden one: the engine leaves it out).
  const is = ev.was === 'locked' && ev.state === 'closed' ? `${be} unlocked` : ev.state === 'locked' && ev.was !== undefined ? `${be} locked` : `${be} now ${ev.stateName}`;
  return ev.actor ? `${n(ev.actor)}: ${mid} ${is}.` : `${the} ${is}.`;
}
// A fall (#2010). Through a map object the event names the object (`name`, only where the viewer was sent it) and the level landed on (`level`, its name, only where the viewer is sent that level): "Gate pit 1 opens under
// Zaarth: Zaarth falls 30 ft into the Cellars." Neither field, or only the level: "Zaarth falls 30 ft." / "Zaarth falls 30 ft into the Cellars." `n` names a creature. `fellToast` says whether the line is one to toast: a fall through an object.
export const fallLine = (ev, n) => {
  const who = n(ev.id), lv = typeof ev.level === 'string' && ev.level ? ` into ${/^the\s|\d/i.test(ev.level) ? '' : 'the '}${ev.level}` : '';
  const fell = `${who} falls ${ev.feet} ft${lv}.`;
  return typeof ev.name === 'string' && ev.object !== undefined ? `${ev.name} opens under ${who}: ${fell}` : fell;
};
export const fellToast = (ev) => ev?.type === 'fell' && (ev.object !== undefined || ev.level !== undefined);
// #2041 (dress rehearsal KT49): three things that change a phone's game were told by the log alone. All three are read from events the viewer was already sent; `line` is app.js `describe`'s line for the event.
// A room the DM showed (`region`, sent to every player as it is) is toasted where the viewer's own map has it revealed (a roof layer has no line, and a region this viewer is not told of is not in its map), and not when the update also moves
// someone: walking into a room shows it too, and the walker sees that. A skipped turn (`skipped`, sent wherever its creature is not hidden) is public at the table: every seat is told. Returns { text, ms } or null.
export function noticeToast(ev, line, { map = null, items = [] } = {}) {
  const text = Array.isArray(line) && typeof line[0] === 'string' ? line[0] : '';
  if (!text) return null;
  if (ev?.type === 'skipped') return { text, ms: 4500 };
  if (ev?.type !== 'region') return null;
  if (!map?.regions?.some((r) => r.id === ev.region && r.revealed)) return null;
  if (items.some((it) => it?.ev?.type === 'moved')) return null;
  return { text, ms: 4500 };
}
// An undo or redo as the log and the toast say it (KT50). The DM reads the step's label; a player is told the DM took it back, `ev.label` being the line they may be told, or 'the last step' where
// there is none (rules history.js `UNDO_PLAIN`).
export function undoWords(ev, dm) {
  const back = ev.type === 'undone';
  if (dm) return `${back ? 'Taken back' : 'Done again'}: ${ev.label}.`;
  if (ev.label === 'the last step') return back ? 'The DM took back the last step.' : 'The DM did the last step again.';
  return `${back ? 'The DM took back' : 'The DM did again'}: ${ev.label}.`;
}
// For a player the undo is the last thing that happened to them, whatever creature it was about: the last-thing line (lastline.js) reads it as an event of a creature of theirs.
export const lastLineEvent = (ev, dm) => (!dm && ev?.type === 'undone' ? { type: 'std', id: '' } : ev);
// A fall is told on every screen that was sent it (the log, a toast), and stays as the last line on each of them, not only the faller's: for a fall the last-thing line (lastline.js) counts every creature as the viewer's.
export const lastLineOwns = (ev, owns) => (ev?.type === 'fell' || ev?.type === 'undone' ? () => true : owns);
// A player's tap on ground not seen yet: a step closer is often enough, so that is said first, then who to ask (#2402).
export const askTheDm = (words) => (typeof words === 'string' && words ? `${words} Try a step closer, or ask the DM.` : words);
// The log's kind of an event: combat, explore, loot, talk or dm. Where it stands (inside a fight or not) refines combat and explore.
export function kindOf(ev) {
  const t = ev?.type;
  if (DM_ONLY.has(t)) return 'dm';
  if (LOOT.has(t) || (t === 'coins' && ev.why === 'exchange') || (t === 'object' && (ev.verb === 'drop' || ev.verb === 'pickup'))) return 'loot';       // a pile dropped on or taken from (E17) is a trade of things, as `gear` is
  if (TALK.has(t)) return 'talk';
  if (t === 'rewound') return ev.to === 'rest' ? 'explore' : 'combat';
  return COMBAT.has(t) ? 'combat' : 'explore';
}
// Inside a fight everything that is not loot, talk or the DM's is the fight's; outside, a stray blow is just something that happened.
const placed = (kind, inFight) => (kind === 'combat' || kind === 'explore' ? (inFight ? 'combat' : 'explore') : kind);

// A line's number on the page (`data-ln`), so the last-thing line can open the log at it. The entry stays what it was: the number lives beside it.
const LINES = new WeakMap();
let lineSeq = 0;
export const lineId = (e) => { let n = LINES.get(e); if (n === undefined) LINES.set(e, n = ++lineSeq); return n; };

// ---- the model ----
export function createLog() {
  return { blocks: [], fights: new Map(), byFight: new Map(), cursor: { cur: null, round: null, post: null }, bid: 0, anon: 0, lastT: 0, lastFight: null, late: [] };
}
const metaOf = (m, id) => { let f = m.fights.get(id); if (!f) m.fights.set(id, f = { id, where: null, rounds: null, result: null, conclusion: null, skipped: false, taken: false, open: false, t: null }); return f; };

function fightBlock(m, id, loaded) {
  let b = m.byFight.get(id);
  if (!b) { b = { id: ++m.bid, type: 'fight', fight: id, entries: [], loaded: loaded !== false, loading: false, cut: false }; m.blocks.push(b); m.byFight.set(id, b); }
  return b;
}
function exploreBlock(m, t) {
  const last = m.blocks[m.blocks.length - 1];
  if (last?.type === 'explore' && t - last.t1 <= GAP) { last.t1 = Math.max(last.t1, t); return last; }
  const b = { id: ++m.bid, type: 'explore', t0: t, t1: t, entries: [] };
  m.blocks.push(b);
  return b;
}

// #2343: a time that ran out on a roll's card is recorded before the waiting action runs again (engine.js `react`), so its line arrives ahead of the roll it speaks of (and ahead of another question's).
// It is shown at once, and moves under that creature's next roll when it comes. A new turn or a step taken back ends the wait.
const ROLLS = new Set(['attack', 'save', 'concentration', 'check', 'deathSave', 'encounterStart', 'joined']);
const rolledBy = (ev, id) => ROLLS.has(ev.type) && (ev.type === 'encounterStart' ? !!ev.order?.some((o) => o.id === id) : (ev.type === 'attack' ? ev.actor : ev.id) === id);
function follow(m, ev, entry, block) {
  const i = m.late.findIndex((l) => rolledBy(ev, l.id));
  if (i < 0) return;
  const [{ e }] = m.late.splice(i, 1), from = m.blocks.find((b) => b.entries.includes(e));
  if (!from) return;
  from.entries.splice(from.entries.indexOf(e), 1);
  if (from.type === 'explore' && !from.entries.length) m.blocks.splice(m.blocks.indexOf(from), 1);
  Object.assign(e, { round: entry.round, spoils: entry.spoils });
  block.entries.splice(block.entries.indexOf(entry) + 1, 0, e);
}
// One event, with its words `line` = [text, class, kind] from the app's describe (null when the event says nothing). The cursor
// says which fight is going on; a record rebuilt for one fight brings its own. opts: { clock, loaded }.
export function add(m, ev, line, cursor = m.cursor, opts = {}) {
  const t = typeof ev.t === 'number' ? ev.t : (opts.clock ?? m.lastT);
  let fight = null, spoils = false, round = null;
  switch (ev.type) {
    case 'encounterStart': {
      const id = ev.fight ?? `local${++m.anon}`, f = metaOf(m, id);
      Object.assign(f, { where: ev.where ?? null, t, open: true, taken: false });
      cursor.cur = id; cursor.round = 0; cursor.post = null; m.lastFight = id;
      fightBlock(m, id, opts.loaded);
      break;
    }
    case 'encounterEnd': {
      const id = ev.fight ?? cursor.cur;
      if (id != null) { Object.assign(metaOf(m, id), { result: ev.result, rounds: ev.rounds, open: false }); cursor.post = id; round = cursor.round; fight = id; }
      cursor.cur = null;
      break;
    }
    case 'turn': if (cursor.cur != null) cursor.round = ev.round; break;
    case 'undone': {
      // Taking back the start of a fight closes it as taken back.
      if (ev.label === 'The fight began' && cursor.cur != null) { Object.assign(metaOf(m, cursor.cur), { taken: true, open: false }); fight = cursor.cur; cursor.cur = null; }
      break;
    }
    case 'rewound': {
      const id = ev.to === 'rest' ? null : (cursor.cur ?? cursor.post ?? m.lastFight);
      if (id != null) { Object.assign(metaOf(m, id), { taken: true, open: false }); fight = id; spoils = true; }
      cursor.cur = null;
      break;
    }
    case 'conclusion': {
      const id = ev.fight ?? cursor.post;
      if (id != null) { metaOf(m, id).conclusion = ev; fight = id; spoils = true; if (cursor.post === id) cursor.post = null; }
      break;
    }
    case 'conclusionSkipped': {
      const id = ev.fight ?? cursor.post;
      if (id != null) { metaOf(m, id).skipped = true; fight = id; spoils = true; if (cursor.post === id) cursor.post = null; }
      break;
    }
    case 'chronicle':
      // The record of a fight is written to the chronicle too; the log shows the conclusion, so inside its group that line is dropped.
      if ((ev.tags ?? []).includes('fight') && (ev.fight === undefined || m.fights.has(ev.fight))) return null;
      break;
    default:
  }
  if (fight === null) {
    if (cursor.cur != null) fight = cursor.cur;
    else if (cursor.post != null && (REWARD.has(ev.type) || (ev.type === 'gear' && ev.why === 'loot'))) { fight = ev.fight ?? cursor.post; spoils = true; }
  }
  if (ev.type === 'turn' && cursor.cur != null) round = cursor.round;
  else if (fight !== null && !spoils && round === null) round = cursor.cur === fight ? cursor.round : null;
  m.lastT = Math.max(m.lastT, t);
  if (ev.type === 'turn' || ev.type === 'undone' || ev.type === 'rewound') m.late = [];
  if (!line) return null;
  // Outside a fight no movement is counted, so a creature just stands up (#2105), whatever the event says (a revived one's too).
  const text = ev.type === 'stood' && fight === null ? line[0].replace(' (half their Speed)', '') : line[0];
  const e = { type: ev.type, kind: line[2] ?? kindOf(ev), text, cls: line[1] || '', dice: ev.dice?.length ? ev.dice : null, ...(ev.outside ? { outside: ev.outside } : {}), spell: (ev.type === 'cast' || ev.type === 'delivered') && typeof ev.spell === 'string' ? ev.spell : null, round, spoils, t };
  const block = fight !== null ? fightBlock(m, fight, opts.loaded) : exploreBlock(m, t);
  block.entries.push(e);
  if (ev.type === 'reactionAnswered' && ev.by === 'clock' && ev.trigger === 'reroll') m.late.push({ id: ev.id, e });
  else follow(m, ev, e, block);
  if (m.blocks.length > 1) trim(m);
  return e;
}
function trim(m) {
  let n = m.blocks.reduce((a, b) => a + b.entries.length, 0);
  while (n > MAX_ENTRIES && m.blocks.length > 1) {
    const b = m.blocks.shift(); n -= b.entries.length;
    if (b.type === 'fight') { m.byFight.delete(b.fight); m.fights.delete(b.fight); }
  }
}

// pairs: [[event, line], ...] oldest first. A scratch log that has read them, for seed, merge and record.
function scratch(pairs, loaded, start = null) {
  const s = createLog();
  // A batch that begins in the middle of a fight says so by ending it before it starts one.
  const first = pairs.find(([ev]) => ev.type === 'encounterStart' || ev.type === 'encounterEnd');
  if (first && first[0].type === 'encounterEnd' && first[0].fight !== undefined) s.cursor.cur = first[0].fight;
  if (start !== null) s.cursor.cur = start;
  let sawStart = s.cursor.cur === null;
  for (const [ev, line] of pairs) {
    if (ev.type === 'encounterStart') sawStart = true;
    add(s, ev, line, s.cursor, { loaded: loaded && sawStart });
  }
  return s;
}
// What happened before this device sat down (the `recent` history, or in solo the whole local timeline): goes in front of what is there.
// A fight that began before the batch has only its tail: it is marked as not loaded, to be asked for when opened.
export function seed(m, pairs, loaded = true) {
  const s = scratch(pairs, loaded);
  const front = [];
  for (const b of s.blocks) {
    const had = b.type === 'fight' && m.byFight.get(b.fight);
    if (had) { had.entries = [...b.entries, ...had.entries]; had.loaded = had.loaded && b.loaded; } else front.push(b);
  }
  for (const [id, f] of s.fights) { const mine = m.fights.get(id); if (mine) fill(mine, f); else m.fights.set(id, f); }
  for (const b of front) { b.id = ++m.bid; if (b.type === 'fight') m.byFight.set(b.fight, b); }
  m.blocks.unshift(...front);
  if (m.lastFight === null) m.lastFight = s.lastFight;
  trim(m);
}
const fill = (to, from) => { for (const k of ['where', 'rounds', 'result', 'conclusion', 't']) if (to[k] == null && from[k] != null) to[k] = from[k]; if (from.skipped) to.skipped = true; if (from.taken) to.taken = true; };
// Older fights, from their start, end and conclusion events only: one collapsed block each, before everything the log holds.
export function merge(m, pairs) {
  const s = scratch(pairs, false);
  const older = [];
  for (const b of s.blocks) if (b.type === 'fight' && !m.byFight.has(b.fight)) older.push(b);
  for (const [id, f] of s.fights) { const mine = m.fights.get(id); if (mine) fill(mine, f); }
  for (const b of older) { b.id = ++m.bid; b.loaded = false; m.byFight.set(b.fight, b); m.fights.set(b.fight, s.fights.get(b.fight)); }
  older.sort((a, b) => String(a.fight).localeCompare(String(b.fight), undefined, { numeric: true }));
  m.blocks.unshift(...older);
  trim(m);
}
// One fight's blow-by-blow, as the viewer may see it (the server's answer to history { fight }). Its start and end come with it; the
// spoils and the conclusion, which follow the end, are kept from what the block already has.
export function record(m, id, pairs, cut = false) {
  const b = m.byFight.get(id);
  if (!b) return false;
  const s = scratch(pairs, true, null);
  const got = s.byFight.get(id) ?? s.blocks.find((x) => x.type === 'fight');
  b.entries = [...(got?.entries ?? []), ...b.entries.filter((e) => e.spoils)];
  b.loaded = true; b.loading = false; b.cut = !!cut;
  return true;
}

// ---- words ----
const num = (n) => Number(n).toLocaleString('en-US');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const OUTCOME = { victory: 'Won', defeat: 'Fell', ended: 'Ended by the DM', stalemate: 'Stalemate' };
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
// The summary of a fight, as far as the viewer was sent it: { title, sub }. A part nobody sent is left out, with no placeholder.
export function summaryOf(f, n, nameOf = (id) => id) {
  const outcome = f.taken ? 'Taken back' : f.open ? 'In progress' : (OUTCOME[f.result] ?? null);
  const title = [`Fight ${n}`, f.where, f.rounds ? plural(f.rounds, 'round') : null, outcome].filter(Boolean).join(' · ');
  const c = f.conclusion, parts = [];
  if (c) {
    const names = (c.party ?? []).map(nameOf), foes = foeLine(c.foes);
    if (names.length && foes) parts.push(`${list(names)} beat ${foes}`);
    const sh = shares(c, nameOf);
    if (sh.rows.length) parts.push(sh.each !== null ? `${num(sh.each)} XP each` : sh.rows.map((r) => `${r.name} ${num(r.n)}`).join(', '));
    if (c.loot?.length) parts.push(plural(c.loot.length, 'item'));
  } else if (f.skipped) parts.push('No rewards');
  return { title, sub: parts.join(' · ') };
}

// ---- what to draw ----
// filter: a Set of kinds; empty means everything. A player has no DM chip, so a stored one does not count.
export function activeFilter(filter, dm) { const f = new Set([...(filter ?? [])].filter((k) => dm || k !== 'dm')); return f; }
const chosen = (f, e, inFight) => f.has(placed(e.kind, inFight)) || (f.has('outside') && !!e.outside);
// The blocks as the viewer sees them, filtered: a fight keeps its summary line whatever the filter and shows inside only what matches.
// Exploring blocks with nothing that matches are left out.
export function view(m, { filter = [], dm = false, nameOf, clockText = String } = {}) {
  const f = activeFilter(filter, dm), out = [];
  let fights = 0;
  for (const b of m.blocks) {
    const inFight = b.type === 'fight';
    const shown = b.entries.filter((e) => f.size === 0 || chosen(f, e, inFight));
    const common = { id: b.id, total: b.entries.length, entries: shown, last: b === m.blocks[m.blocks.length - 1] };
    if (inFight) {
      const meta = metaOf(m, b.fight);
      out.push({ ...common, type: 'fight', fight: b.fight, n: ++fights, open: meta.open, loaded: b.loaded, loading: b.loading, cut: b.cut, ...summaryOf(meta, fights, nameOf) });
    } else if (shown.length) {
      out.push({ ...common, type: 'explore', title: `Exploring · ${clockText(b.t0)}` });
    }
  }
  return out;
}
// Entries of a group by round: the start, Round 1, Round 2 ..., the spoils.
export function rounds(entries) {
  const out = [];
  for (const e of entries) {
    const key = e.spoils ? 'spoils' : e.round;
    const r = out[out.length - 1];
    if (r && r.key === key) r.entries.push(e); else out.push({ key, label: key === 'spoils' ? 'Spoils' : key === 0 ? 'Start' : key == null ? '' : `Round ${key}`, entries: [e] });
  }
  return out;
}

// The list's markup. `line(entry, inFight)` gives one entry's <li> (the app adds the dice glyphs); `isOpen(group)` the open state.
export function html(groups, { line, isOpen, filtered = false }) {
  const spelled = (h, e) => (e.spell ? decorateLine(h, e.spell) : h);      // a cast's spell name opens the spell card (#787)
  const li = (e, inFight) => spelled(line ? line(e, inFight) : `<li class="lg-line ${esc(e.cls)}" data-ln="${lineId(e)}" data-kind="${placed(e.kind, inFight)}">${esc(e.text)}${rolledHTML(e.outside)}</li>`, e);
  const body = (g) => {
    const inFight = g.type === 'fight';
    if (inFight && g.loading) return '<p class="lg-note" role="status">Loading the blow-by-blow…</p>';
    if (!g.entries.length) return `<p class="lg-note">${filtered ? 'Nothing in this fight matches the filter.' : 'Nothing was recorded.'}</p>`;
    return rounds(g.entries).map((r) => `<li class="lg-round">${r.label ? `<h4 class="lg-h">${r.label}</h4>` : ''}<ol class="lg-lines">${r.entries.map((e) => li(e, inFight)).join('')}</ol></li>`).join('')
      + (g.cut ? '<p class="lg-note">The record is cut here: only its first lines were sent.</p>' : '');
  };
  return groups.map((g) => {
    const open = isOpen(g) ? ' open' : '';
    if (g.type === 'fight') {
      return `<li class="lg-group lg-fight"><details data-b="${g.id}" data-fight="${esc(g.fight)}"${open}><summary><span class="lg-title">${esc(g.title)}</span>${g.sub ? `<span class="lg-sub">${esc(g.sub)}</span>` : ''}</summary><ol class="lg-rounds">${body(g)}</ol></details></li>`;
    }
    return `<li class="lg-group lg-explore"><details data-b="${g.id}"${open}><summary><span class="lg-title">${esc(g.title)}</span><span class="lg-sub">${plural(g.entries.length, 'entry').replace('entrys', 'entries')}</span></summary><ol class="lg-rounds"><li class="lg-round"><ol class="lg-lines">${g.entries.map((e) => li(e, false)).join('')}</ol></li></ol></details></li>`;
  }).join('');
}

// One line of the list as the game draws it, in the main window and in a pop-out: a roll's line ends with small glyphs of the faces this viewer was sent.
const glyphs = (dice) => ` <span class="dgs">${dice.slice(0, MAX_DICE).map((d) => `<span class="dg${d.drop ? ' drop' : ''}${d.neg ? ' neg' : ''}" data-s="${d.sides}" title="d${d.sides}">${d.value}</span>`).join('')}</span>`;
export const lineHTML = (e, inFight) => `<li class="lg-line ${esc(e.cls)}" data-ln="${lineId(e)}" data-kind="${placed(e.kind, inFight)}">${esc(e.text)}${e.dice ? glyphs(e.dice) : ''}${rolledHTML(e.outside)}</li>`;

// ---- the page ----
// #2025: is the reader at the newest line? `bottom` is the list's lower edge and `view` the lower edge of what shows, both in the same space; a little slack counts as at it.
export const atNewest = (bottom, view, slack = 60) => !(bottom - view > slack);
// ctx: { root (#log), list (#log-list), prefs, isDM(), nameOf(id), clockText(min), line(entry, inFight), outside() (are outside dice on), ask(fightId), changed?() (the log
// holds something new: a pop-out's copy is stale) }
export function initLogView(ctx) {
  initSpellCards();
  let m = createLog();
  const open = new Map();        // block id -> what the person chose, over the default
  const chips = document.createElement('div'); chips.id = 'log-chips'; chips.className = 'lg-chips'; chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Filter the log');
  ctx.list.before(chips);
  const stored = () => { const v = ctx.prefs.get(FILTER); return Array.isArray(v) ? v.filter((k) => CHIPS.some(([c]) => c === k)) : []; };
  let filter = stored();
  // The chip for rolls entered from outside is there only where there is something for it: the rule is on, or the log holds a marked line. A choice kept from such a log
  // does not hide everything in another.
  const offered = (k) => k !== 'outside' || !!ctx.outside?.() || m.blocks.some((b) => b.entries.some((e) => e.outside));
  const chosenNow = () => [...activeFilter(filter, ctx.isDM())].filter(offered);

  const scroller = () => { for (let e = ctx.list.parentElement; e; e = e.parentElement) { const o = getComputedStyle(e).overflowY; if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e; } return null; };
  // #2025: the log shows its newest line when it opens and as lines arrive, unless the reader scrolled up (`follow` false): then "Newest ↓" brings them back.
  let follow = true;
  const newest = document.createElement('button');
  newest.type = 'button'; newest.id = 'log-newest'; newest.textContent = 'Newest \u2193'; newest.hidden = true;
  newest.style.cssText = 'position:sticky;bottom:8px;margin:6px auto 0;display:block;min-height:44px;padding:6px 16px;border-radius:22px;z-index:2;';
  ctx.list.after(newest);
  const edges = () => { const sc = scroller(); if (!sc) return null; const r = sc.getBoundingClientRect(); return { sc, bottom: ctx.list.getBoundingClientRect().bottom, view: r.bottom }; };
  const seeEnd = () => { const e = edges(); if (!e) return; const by = e.bottom - e.view; if (by > 0) e.sc.scrollTop += by + 8; };
  const syncNewest = () => { const e = edges(); newest.hidden = !e || follow || atNewest(e.bottom, e.view); };
  document.addEventListener('scroll', (ev) => {
    const t = ev.target; if (!(t instanceof Element) || !t.contains(ctx.list)) return;
    const e = edges(); if (!e) return;
    follow = atNewest(e.bottom, e.view); syncNewest();
  }, true);
  newest.addEventListener('click', () => { follow = true; seeEnd(); syncNewest(); });
  // Shown again after being hidden (the drawer puts back the scroll it kept, which is not the end): back to the newest line.
  if (typeof ResizeObserver === 'function') {
    let was = 0;
    new ResizeObserver(() => {
      const h = ctx.list.getBoundingClientRect().height;
      if (was === 0 && h > 0) { follow = true; seeEnd(); requestAnimationFrame(() => { if (follow) seeEnd(); syncNewest(); }); }
      was = h;
    }).observe(ctx.list);
  }
  const changed = () => ctx.changed?.();
  // Opening a fight whose blow-by-blow was never sent asks for it: from this list, or from a pop-out's through its owner.
  function want(b) { if (b?.type === 'fight' && !b.loaded && !b.loading) { b.loading = true; ctx.ask(b.fight); render(); changed(); } }
  function drawChips() {
    const dm = ctx.isDM(), f = new Set(chosenNow());
    chips.innerHTML = CHIPS.filter(([k]) => (dm || k !== 'dm') && offered(k)).map(([k, label]) => `<button type="button" class="lg-chip" data-kind="${k}" aria-pressed="${f.has(k)}">${label}</button>`).join('');
  }
  let here = null, hereTimer = 0;      // the entry the last-thing line's chevron opened the log at: marked for a few seconds, through the redraws a live fight makes
  function render(stick = false) {
    if (ctx.root.hidden) return;
    const stay = follow;
    drawChips();
    const dm = ctx.isDM(), groups = view(m, { filter: chosenNow(), dm, nameOf: ctx.nameOf, clockText: ctx.clockText });
    ctx.list.innerHTML = html(groups, { line: ctx.line, filtered: chosenNow().length > 0, isOpen: (g) => open.get(g.id) ?? (g.type === 'fight' ? g.open : g.last) });
    if (here) ctx.list.querySelector(`[data-ln="${lineId(here)}"]`)?.classList.add('lg-here');
    if (stick || stay) { follow = true; seeEnd(); }
    syncNewest();
  }
  chips.addEventListener('click', (ev) => {
    const k = ev.target.closest?.('.lg-chip')?.dataset.kind; if (!k) return;
    const f = new Set(chosenNow()); f.has(k) ? f.delete(k) : f.add(k);
    filter = [...f]; ctx.prefs.set(FILTER, filter);
    render();
    chips.querySelector(`[data-kind="${k}"]`)?.focus({ preventScroll: true });
  });
  // `toggle` does not bubble: caught on the way down. Opening a fight whose blow-by-blow was never sent asks for it.
  ctx.list.addEventListener('toggle', (ev) => {
    const d = ev.target; if (!(d instanceof HTMLDetailsElement) || !d.dataset.b) return;
    const id = Number(d.dataset.b), b = m.blocks.find((x) => x.id === id); if (!b) return;
    open.set(id, d.open);
    if (d.open) want(b);
  }, true);

  // The log opened at one entry (the last-thing line's chevron): its block opens, a filter that hides it is cleared, the line is scrolled to the middle and marked for a moment.
  // False when the entry has gone (trimmed away, or the log was reset); the log is then just shown as it is.
  function reveal(entry) {
    const b = entry && m.blocks.find((x) => x.entries.includes(entry));
    if (!b) return false;
    open.set(b.id, true);
    const f = new Set(chosenNow());
    if (f.size && !chosen(f, entry, b.type === 'fight')) { filter = []; ctx.prefs.set(FILTER, filter); }
    here = entry; clearTimeout(hereTimer); hereTimer = setTimeout(() => { here = null; ctx.list.querySelector('.lg-here')?.classList.remove('lg-here'); }, 6000);
    render();
    const li = ctx.list.querySelector(`[data-ln="${lineId(entry)}"]`);
    if (!li) return false;
    follow = false; li.scrollIntoView({ block: 'center' }); syncNewest();
    return true;
  }
  return {
    reset() { m = createLog(); open.clear(); here = null; follow = true; changed(); },
    add: (ev, line, clock) => { const e = add(m, ev, line, m.cursor, { clock }); render(); changed(); return e; },
    reveal,
    seed: (pairs, loaded) => { seed(m, pairs, loaded); render(true); changed(); },
    merge: (pairs) => { merge(m, pairs); render(); changed(); },
    record: (id, pairs, cut) => { if (record(m, id, pairs, cut)) { render(); changed(); } },
    open: (fight) => want(m.byFight.get(fight)),
    // What a pop-out is sent, and how it takes it: the blocks and the fights, which is all `view` reads. What the reader of that window opened stays open.
    shared: () => ({ blocks: m.blocks, fights: m.fights }),
    load(next) { m = { ...createLog(), blocks: next?.blocks ?? [], fights: next?.fights ?? new Map() }; m.byFight = new Map(m.blocks.filter((b) => b.type === 'fight').map((b) => [b.fight, b])); render(); },
    render,
    get model() { return m; },
  };
}
