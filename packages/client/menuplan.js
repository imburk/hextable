// What the list of the menu says of the table, the turn chip's words, and where the die goes (docs/specs/menu.md, Decisions 1 to 5; stages M1 and M2). Pure: it reads the state
// this person was sent and what the app says of the table, and gives back words. drawer.js draws the rows from it, app.js the chip, and both follow `dieHome`.
// Nothing here is new knowledge: the chip is made from `screenTurnLine` (tracker.js), so a turn nobody is sent is still "Something moves unseen".
import { screenTurnLine, shownName } from './tracker.js';

const up = (e) => !!e && !e.dead;

// Whose hero is whose (#2367): a dead one is nobody's to speak or play as; one left in another place (`away`, a player's; `parked`, the DM's) is still theirs.
export const livingOwn = (entities, user) => Object.values(entities ?? {}).filter((e) => e.side === 'party' && e.owner === user && !e.dead);
export const livingHeroOf = (S, user) => [...Object.values(S?.entities ?? {}), ...Object.values(S?.away ?? {}).map((a) => a.record),
  ...Object.entries(S?.parked ?? {}).filter(([id]) => id !== S.place).flatMap(([, r]) => Object.values(r?.entities ?? {}))].some((e) => e.owner === user && !e.dead);

// "Pick who you play" and, at a table whose rule `moreHeroes` is on, "Play another hero" (#2340): `held` is how many living heroes this person owns, `has` that they play one (or
// watch theirs elsewhere), `open` the heroes nobody plays among what they were sent (none for the DM or a solo game), `another` that the second button is shown
// (there is one to pick, or the table `takes` a character they bring: #2342).
export function pickPlan(S, { me, dm = false, solo = false, takes = false } = {}) {
  const all = Object.values(S?.entities ?? {});
  // A dead hero is not one they play; a living one in another place is (#2367). One who watches and was sent no hero of theirs is taken to have one.
  const held = all.filter((x) => x.owner === me && !x.dead).length;
  const has = livingHeroOf(S, me) || (!!S?.watching && !Object.values(S.away ?? {}).some((a) => a.record.owner === me));
  const open = dm || solo ? [] : all.filter((x) => x.kind === 'pc' && !x.owner && !x.dead);
  return { held, has, open, another: has && S.settings?.moreHeroes === 'on' && !dm && !solo && (open.length > 0 || takes) };
}

// The turn chip (Decision 4): one line beside the menu button through a fight. `{ round, who, rest, text, mine, label }`: `round` ("Round 2") and `rest` ("you in 2",
// "you next", "you run it") are never cut; `who` (the name, or the whole sentence when the line is not a creature's turn) is cut with an ellipsis when the screen is narrow.
// `mine`: the chip is filled (a turn this person runs). `turn` is what `screenTurnLine` takes ({ dm, player, youIn }); `home` is `turnHome`'s answer for this person.
// Null out of a fight.
export function turnChip(S, plays = () => false, { turn = {}, home = 'arc' } = {}) {
  const enc = S?.encounter; if (!enc) return null;
  const tl = screenTurnLine(S, plays, { ...turn, downSaid: true }); if (!tl) return null;       // #2355: a downed hero's chip still says the round and the turn
  const round = `Round ${enc.round}`, o = enc.order?.[enc.turn], cur = o && !o.someone ? S.entities?.[o.id] : null;
  const plain = (text) => ({ round: '', who: text, rest: '', text, mine: false, label: text });
  // The lines that are not "whose turn": between two turns, a reaction asked, an unseen turn, nobody up. They stand as `screenTurnLine` says them.
  if (enc.between || tl.waiting || !cur || o.someone) {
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

// What the list's rows say that the page does not say by itself, and the turn chip (Decisions 4 and 5): `{ rows, chip }`. The rows of the list are written in index.html (and the characters'
// by app.js); `rows` here are the two that drawer.js names or fills from the table: Turns (Party while nobody fights) and, for the DM, DM tools with what waits. Each is { id, name, sum }.
//   dm: the viewer is the DM; plays(e): the viewer plays e; fight: a fight is on (S.encounter by default); dmWaiting: what waits in DM tools; turn, home: as `turnChip` takes them.
export function menuPlan(S, { dm = false, plays = () => false, fight = !!S?.encounter, dmWaiting = 0, turn = {}, home = 'arc' } = {}) {
  if (!S) return { rows: [], chip: null };
  const chip = fight ? turnChip(S, plays, { turn: { ...turn, dm }, home }) : null;
  const party = Object.values(S.entities ?? {}).filter((e) => e.kind === 'pc' && e.side === 'party' && up(e));
  const rows = [fight
    ? { id: 'turns', name: 'Turns', sum: chip ? [chip.round, chip.who].filter(Boolean).join(' \u00b7 ') : '' }
    : { id: 'turns', name: 'Party', sum: party.length ? party.map((e) => `${shownName(S, e)} ${e.hp}/${e.maxHp}`).join(', ') : '' }];
  if (dm) rows.push({ id: 'dm', name: 'DM tools', sum: dmWaiting ? `Waiting (${dmWaiting})` : '' });
  return { rows, chip };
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

// Whether Say, Undo and Redo leave the die's side and stand in a row above it (drawer.css `chips-up`): only when the sheet's column is out on the right, the die is not in that
// corner, and there is less than `need` px between the die and the column. With the die in the column's own corner the column ends above the die and the chips stand beside it.
//   column: the side the sheet's column is out on, or null; token: where the die sits ('center' | 'left' | 'right'); room: px from the die's right edge to a column on the right.
export function chipsUp({ column = null, token = 'center', room = Infinity, need = 0 } = {}) {
  return column === 'right' && token !== 'right' && room < need;
}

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

// What a hero's row in the menu says of it (#2358). `up`: it is this one's turn. `theirs`: null where the viewer runs it, else who plays it ('' if no name is known): the DM is not told "Your turn" of a player's hero.
export function heroState(x, up, theirs = null) {
  if (x.dead) return 'Dead';
  if (x.hp <= 0) return 'Down';
  if (up) return theirs === null ? 'Your turn' : theirs ? `${theirs}'s turn` : 'Their turn';
  return x.abil ? `${x.hp} / ${x.maxHp} HP` : '';
}

// #2419: the DM override does not open on a dead creature when a living one could stand there. Null: keep the selection (it is not dead, or nobody else lives);
// else the id to show: whose turn it is, then a hero who is down, then a hero, then anyone.
export function overrideStandIn(S, sel, turn = null) {
  if (!S?.entities[sel]?.dead) return null;
  const live = Object.values(S.entities).filter((e) => !e.object && !e.dead), party = live.filter((e) => e.side === 'party');
  return (live.find((e) => e.id === turn) ?? party.find((e) => e.hp <= 0) ?? party[0] ?? live[0])?.id ?? null;
}
