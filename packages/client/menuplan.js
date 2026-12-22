// The menu as a list of names, the turn chip's words, and where the die goes (docs/specs/menu.md, Decisions 1 to 5; stages M1 and M2). Pure: it reads the state
// this person was sent and what the app says of the table, and gives back words. drawer.js draws the rows from it, app.js the chip, and both follow `dieHome`.
// Nothing here is new knowledge: the chip is made from `screenTurnLine` (tracker.js), so a turn nobody is sent is still "Something moves unseen".
import { screenTurnLine, shownName, turnHome } from './tracker.js';

const LINK_WORDS = { good: 'Good', shaky: 'Shaky', lost: 'Lost' };
const up = (e) => !!e && !e.dead;

// The turn chip (Decision 4): one line beside the menu button through a fight. `{ round, who, rest, text, mine, label }`: `round` ("Round 2") and `rest` ("you in 2",
// "you next", "you run it") are never cut; `who` (the name, or the whole sentence when the line is not a creature's turn) is cut with an ellipsis when the screen is narrow.
// `mine`: the chip is filled (a turn this person runs). `turn` is what `screenTurnLine` takes ({ dm, player, youIn }); `home` is `turnHome`'s answer for this person.
// Null out of a fight.
export function turnChip(S, plays = () => false, { turn = {}, home = 'arc' } = {}) {
  const enc = S?.encounter; if (!enc) return null;
  const tl = screenTurnLine(S, plays, turn); if (!tl) return null;
  const round = `Round ${enc.round}`, o = enc.order?.[enc.turn], cur = o && !o.someone ? S.entities?.[o.id] : null;
  const plain = (text) => ({ round: '', who: text, rest: '', text, mine: false, label: text });
  // The lines that are not "whose turn": between two turns, a reaction asked, this person's hero down, an unseen turn, nobody up. They stand as `screenTurnLine` says them.
  if (enc.between || tl.waiting || tl.down || !cur || o.someone) {
    if (tl.text.startsWith(`${round} \u00b7 `)) { const who = tl.text.slice(round.length + 3); return { round, who, rest: '', text: tl.text, mine: false, label: tl.text }; }
    return tl.text === round ? { round, who: '', rest: '', text: round, mine: false, label: round } : plain(tl.text);
  }
  const name = shownName(S, cur);
  if (tl.mine) { const who = `Your turn: ${name}`; return { round, who, rest: '', text: `${round} \u00b7 ${who}`, mine: true, label: `${round}. ${who}` }; }
  const by = /\(([^()]+)\)(?: \u00b7 you (?:next|in \d+))?$/.exec(tl.text)?.[1] ?? '';       // the DM is told whose hero it is: "Zaarth (Jed)"
  const away = / \u00b7 (you next|you in \d+)$/.exec(tl.text)?.[1] ?? '';
  const runs = home === 'sheet';                                                               // the DM runs this one by hand: the die's ring is lit, End turn stands beside it
  const who = `${name}${by && turn.dm ? ` (${by})` : ''}`, rest = runs ? 'you run it' : away;
  const text = [round, who, rest].filter(Boolean).join(' \u00b7 ');
  return { round, who, rest, text, mine: runs, label: text };
}

// The rows of the menu's first level, top to bottom as the spec lists them (Decision 5); drawer.js keeps the person's own order from Arrange over it.
// Each row: { id, name, sum (the second line), badge (a count, 0 for none) }. `chars` are rows of their own ({ id: 'c:<entity id>', ... }).
//   dm: the viewer is the DM; plays(e): the viewer plays e; fight: a fight is on (S.encounter by default); waiting: what "Waiting for you" counts;
//   pick: a player with no character may pick one; link: { state, text, dm } or null (a solo table); lastRoll, lastLine: words for Dice and for Log and chat;
//   handouts: handouts not opened yet; dmWaiting: what waits in DM tools; turn, home: as `turnChip` takes them.
// Also `chip` (the turn chip, null out of a fight) and `foot` (the connection line: { state, word, text } or null).
export function menuPlan(S, { dm = false, plays = () => false, fight = !!S?.encounter, waiting = 0, pick = false, link = null, lastRoll = '', lastLine = '', handouts = 0, dmWaiting = 0, turn = {}, home = 'arc' } = {}) {
  if (!S) return { rows: [{ id: 'settings', name: 'Setup', sum: '', badge: 0 }, { id: 'about', name: 'About', sum: '', badge: 0 }, { id: 'help', name: 'Help and feedback', sum: '', badge: 0 }], chip: null, foot: null };       // before a table: the lobby's links open Setup or About, and the list holds these
  const chip = fight ? turnChip(S, plays, { turn: { ...turn, dm }, home }) : null;
  const mine = Object.values(S.entities ?? {}).filter((e) => e.kind === 'pc' && plays(e));
  const hp = (e) => (typeof e.maxHp === 'number' ? `${e.hp} / ${e.maxHp} HP` : '');
  const party = Object.values(S.entities ?? {}).filter((e) => e.kind === 'pc' && e.side === 'party' && up(e));
  const rows = [];
  if (waiting > 0) rows.push({ id: 'waiting', name: 'Waiting for you', sum: '', badge: waiting });
  if (pick) rows.push({ id: 'pick', name: 'Pick who you play', sum: '', badge: 0 });
  rows.push(fight
    ? { id: 'turns', name: 'Turns', sum: chip ? [chip.round, chip.who].filter(Boolean).join(' \u00b7 ') : '', badge: 0 }
    : { id: 'turns', name: 'Party', sum: party.length ? party.map((e) => `${shownName(S, e)} ${e.hp}/${e.maxHp}`).join(', ') : '', badge: 0 });
  for (const e of mine) rows.push({ id: `c:${e.id}`, name: shownName(S, e), sum: [e.dead ? 'Dead' : hp(e), e.class && e.level ? `${String(e.class).replace(/^./, (c) => c.toUpperCase())} ${e.level}` : ''].filter(Boolean).join(' \u00b7 '), badge: 0 });
  rows.push({ id: 'dice', name: 'Dice', sum: lastRoll, badge: 0 });
  rows.push({ id: 'log', name: 'Log and chat', sum: lastLine, badge: handouts });
  rows.push({ id: 'settings', name: 'Setup', sum: '', badge: 0 });
  if (dm) rows.push({ id: 'dm', name: 'DM tools', sum: dmWaiting ? `Waiting (${dmWaiting})` : '', badge: dmWaiting });
  rows.push({ id: 'about', name: 'About', sum: '', badge: 0 }, { id: 'help', name: 'Help and feedback', sum: '', badge: 0 });
  const state = link && LINK_WORDS[link.state] ? link.state : link ? 'lost' : null;
  const foot = state ? { state, word: LINK_WORDS[state], text: [link.text, link.dm ? `The DM's connection: ${link.dm}` : ''].filter(Boolean).join('. ').replace(/\.\. /g, '. ') } : null;
  return { rows, chip, foot };
}

// Where a tap on the die goes (Decision 2), in order: `confirm` while an action waits for it (#750); `back` when the sheet folded for an aim and waits to come back;
// `close` while the sheet is out; `sheet` otherwise, when this person has a creature to show (the one up that they run, the one selected, the first they play);
// and `menu` only when there is no such creature (a player who has not picked one yet: the menu holds "Pick who you play").
//   wait: an action waits for its confirm; folded: the place that folded away (a path) or null; sheetOut: the sheet is out now; has: there is a creature to show.
// The fan of symbols round the die is a setting, off unless turned on ("Decided for the owner", 1). With it on, `confirm`, `close` and `back` stand as above, the fan that is out is put away
// (`close`), and a turn this person runs still pulls out the sheet; at any other time the die answers as it did before the fan went: it closes a page of the menu that is out, brings back a page
// that folded (`menu`), and otherwise fans the places out (`arc`). A player who has still to pick a character gets the menu, where the pick is.
//   fan: the setting; turn: the creature up is one this person runs; fanOut: the fan is out; menuOut: a page of the menu is out; pick: "Pick who you play" is up.
export function dieHome({ wait = false, folded = null, sheetOut = false, has = true, fan = false, turn = false, fanOut = false, menuOut = false, pick = false } = {}) {
  if (wait) return 'confirm';
  if (sheetOut || fanOut) return 'close';
  const gone = Array.isArray(folded) && folded.length ? folded[0] : null;
  if (gone === 'sheet') return 'back';
  if (fan && !turn) return menuOut ? 'close' : gone || pick ? 'menu' : 'arc';
  return has ? 'sheet' : 'menu';
}
// The same for the menu button (Decision 5): it closes the menu while a page of it is out, brings back a page that folded (not the sheet: that is the die's), and otherwise opens the list.
export function menuHome({ folded = null, menuOut = false } = {}) {
  if (menuOut) return 'close';
  return Array.isArray(folded) && folded.length && folded[0] !== 'sheet' ? 'back' : 'open';
}
// End turn stands beside the die only on a turn this person runs: the rule that lights the die's ring (Decision 3).
export const endTurnShown = (S, who = {}) => turnHome(S, who) === 'sheet';

// The shape the one panel takes from its page (docs/specs/menu.md, Decisions 3 and 5; stage M3). `leaf` is the page ('sheet', 'turns', ... or null for the list), `cols` whether the screen
// is one with room for a column (900 px wide, or a phone on its side), `side` the side the menu comes from (Setup's choice, the left unless it says the right).
//   kind: 'sheet' (the die's panel) or 'menu' (the menu button's);
//   shape: 'sheet' (it rises from the bottom) only for the sheet on a phone; 'columns' (a panel from a side) for everything else;
//   at: the side it comes from: the menu from `side`, the sheet's column from the other one, so the two pull-outs have two edges;
//   narrow: the menu on a phone: the full height, the width of the screen less 44 px of map that closes it.
export function panelShape({ leaf = null, cols = false, side = 'left' } = {}) {
  const kind = leaf === 'sheet' ? 'sheet' : 'menu', menuAt = side === 'right' ? 'right' : 'left';
  return { kind, shape: cols || kind === 'menu' ? 'columns' : 'sheet', at: kind === 'sheet' ? (menuAt === 'left' ? 'right' : 'left') : menuAt, narrow: kind === 'menu' && !cols };
}
