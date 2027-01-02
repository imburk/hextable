// #2020 (T1a): whether the turn that is up is one this person runs (turn-from-sheet.md, Decision 3), and what hangs on it since docs/specs/menu.md (M1, M2): the die's ring, End turn beside the die, the die's sheet. The page code is laid beside the rules as ./shared, as tracker.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'turnhome-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { turnHome, turnMine, endsItself } = await import(pathToFileURL(join(tmp, 'tracker.js')));
const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { autoPlays } = await import(pathToFileURL(join(tmp, 'shared/ai.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// The valley in a fight; `turnOf(id)` moves the turn to a creature (the order is the engine's own).
function fight() {
  const s = newGame(7);
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'Pat' }, PAT));
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  ok(apply(s, { type: 'startEncounter', center: foe.pos, radius: 14 }, DM));
  return s;
}
const turnOf = (s, id) => { const i = s.encounter.order.findIndex((o) => o.id === id); assert.ok(i >= 0, id); s.encounter.turn = i; return s; };
const foeId = (s) => s.encounter.order.map((o) => o.id).find((id) => s.entities[id].side === 'foe');

// What the page hands in. A player plays the hero that is theirs; the DM, the party except a hero another player plays.
const player = (uid) => ({ plays: (e) => e.owner === uid, dm: false, auto: true, byAI: () => false });
const dmSide = (s, { auto = true, solo = false } = {}) => ({
  dm: true, auto, byAI: (e) => autoPlays(s, e.id, {}),
  plays: (e) => e.side === 'party' && (solo || !e.owner),
});

test('a player: the die is the sheet on the turn of a hero they play, the arc on any other', () => {
  const s = turnOf(fight(), 'fighter');
  assert.equal(turnHome(s, player('pat')), 'sheet');
  assert.equal(turnHome(s, player('someone-else')), 'arc', "another player's hero");
  turnOf(s, foeId(s));
  assert.equal(turnHome(s, player('pat')), 'arc', 'a foe\'s turn');
});

test('no fight, the pause between two turns, a turn nobody is sent, and a hero who is down: the arc', () => {
  const s = newGame(7);
  assert.equal(turnHome(s, player('pat')), 'arc');
  assert.equal(turnHome(null, player('pat')), 'arc');
  const f = turnOf(fight(), 'fighter');
  f.encounter.between = true;
  assert.equal(turnHome(f, player('pat')), 'arc', 'between two turns (legendary actions)');
  assert.equal(turnHome(f, dmSide(f)), 'arc');
  delete f.encounter.between;
  f.encounter.order[f.encounter.turn] = { someone: true };
  assert.equal(turnHome(f, player('pat')), 'arc', 'an unseen turn');
  const g = turnOf(fight(), 'fighter');
  g.entities.fighter.hp = 0; g.entities.fighter.cond = { ...g.entities.fighter.cond, unconscious: {} };
  assert.equal(turnHome(g, player('pat')), 'arc', 'a hero who is down: the ring is dark today too');
});

test('the DM: a foe the AI plays is the arc, the same foe with the AI off is the sheet', () => {
  const s = fight(), id = foeId(s);
  turnOf(s, id);
  assert.equal(turnHome(s, dmSide(s, { auto: true })), 'arc', 'the monsters\' AI plays it: nothing to press');
  assert.equal(turnHome(s, dmSide(s, { auto: false })), 'sheet', 'the DM plays it by hand: the ring lights and the die is its sheet');
});

test('the DM: a hero nobody has claimed is the sheet, another player\'s hero is the arc, a solo table\'s hero is the sheet', () => {
  const s = fight();
  assert.ok(s.entities.cleric && !s.entities.cleric.owner, 'the cleric is nobody\'s');
  turnOf(s, 'cleric');
  assert.equal(turnHome(s, dmSide(s)), 'sheet', 'unclaimed, with no stand-in');
  turnOf(s, 'fighter');
  assert.equal(turnHome(s, dmSide(s)), 'arc', 'Pat\'s fighter: the lit chip is the DM\'s way to its sheet');
  assert.equal(turnHome(s, dmSide(s, { solo: true })), 'sheet', 'solo has no other player');
});

test('the DM: a hero set aside under a stand-in is the AI\'s, so the arc', () => {
  const s = fight();
  turnOf(s, 'cleric');
  assert.equal(turnHome(s, dmSide(s)), 'sheet', 'before: nobody\'s hero is the DM\'s');
  ok(apply(s, { type: 'setting', key: 'away', value: 'standIn' }, DM));
  ok(apply(s, { type: 'stepAway', actor: 'cleric' }, DM));
  turnOf(s, 'cleric');
  assert.ok(autoPlays(s, 'cleric', {}), 'the engine\'s own answer: the AI plays it');
  assert.equal(turnHome(s, dmSide(s)), 'arc');
});

test('a hero who drops to 0 Hit Points on its own turn still has End turn: the ring is dark, and the turn is still mine to end', () => {
  const s = turnOf(fight(), 'fighter'), dmSide = { plays: (e) => e.side === 'party' && !e.owner, dm: true };
  s.entities.fighter.hp = 0;
  assert.equal(turnHome(s, player('pat')), 'arc', 'down: no sheet to act from');
  assert.equal(turnMine(s, player('pat')), true, 'the player ends it');
  assert.equal(turnMine(s, player('someone-else')), false, "another player's hero");
  assert.equal(turnMine(s, dmSide), false, 'the DM skips it from its row of Turns, not by End turn');
  s.entities.fighter.dead = true;
  assert.equal(turnMine(s, player('pat')), true, 'dead on its own turn: it is still to be ended');
});

// docs/specs/menu.md (M1, M2): the ring, End turn beside the die and the die's sheet all hang on the one answer; the die follows `dieHome` (menuplan.js) at all times.
test('the page lights the ring, shows End turn beside the die and picks the die\'s sheet from turnHome; the die follows dieHome', () => {
  const app = readFileSync(join(tmp, 'app.js'), 'utf8'), drawer = readFileSync(join(tmp, 'drawer.js'), 'utf8'), html = readFileSync(join(tmp, 'index.html'), 'utf8');
  assert.match(app, /turn = turnHomeNow\(\) === 'sheet'/, 'the ring is lit by the same answer');
  assert.match(app, /const endsTurn = \(\) => !!S && !!T && !T\.readOnly && turnMine\(S, turnWho\(\)\) && !endsItself\(/, 'End turn asks the same question, standing or down, less a turn that plays itself (#2447)');
  assert.match(app, /const ends = endsTurn\(\);\s*\n\s*end\.hidden = !ends;/);
  assert.match(app, /if \(turnHomeNow\(\) === 'sheet' && openTurnSheet\(\)\) return true;/, 'and the die\'s sheet is the creature up');
  assert.match(app, /dieSheet: \(\) => dieSheet\(\)/, 'the die takes it');
  assert.match(drawer, /if \(tokenOf\(\)\?\.wait && dieHome\(\{ wait: true \}\) === 'confirm' && confirm\(\)\) return;/, 'the confirm comes first');
  assert.match(drawer, /const what = dieHome\(\{ folded, sheetOut: sheetOutNow\(\), has: hasChar\(\), fan, turn: fan && myTurn\(\),/, 'then the sheet: away, back, or out (and the fan, where the setting has it)');
  assert.match(app, /myTurn: \(\) => turnHomeNow\(\) === 'sheet'/, 'a turn I run is the sheet with the fan on too');
  assert.match(drawer, /token\.addEventListener\('click', dieTap\)/);
  assert.match(app, /\$\('turn-end'\)\.onclick = \(\) => \{ const now = endNow\(\); if \(now && endsTurn\(\)\) endOrSkip\(now\.id\); \};/);
  assert.match(html, /<button type="button" id="turn-end" hidden>End turn<\/button>/, 'one button, two words');
  assert.doesNotMatch(html, /id="c-end"|id="order"|id="menu-arc"|id="menu-strip"|id="link-dot"/, 'the old ways are out of the page (M2; the fan is made only when its setting is on)');
  assert.doesNotMatch(app, /btn-end|turnline|c-end/, 'the turn line, its End turn and the sheet\'s End turn are gone');
  assert.match(app, /endTurn: \{ can: \(\) => !!S && !!endNow\(\), run: \(\) => endOrSkip\(endNow\(\)\.id\) \}/, 'key N ends or skips the turn through the same function');
});

// menu.md, Decision 3: the DM skips another player's turn from that hero's row of Turns, which asks for a second tap (#1809); the DM's own creature is skipped at once.
test('Skip turn on a row of Turns goes through the app, which asks twice for a hero another player plays', async () => {
  const { rowHTML, trackerRows } = await import(pathToFileURL(join(tmp, 'tracker.js')));
  const s = turnOf(fight(), 'fighter'), row = trackerRows(s, { dm: true }).find((r) => r.e?.id === 'fighter');
  assert.match(rowHTML(s, row, { dm: true }), /<button type="button" data-do="skip">Skip turn<\/button>/);
  assert.match(rowHTML(s, row, { dm: true, skipAsked: 'fighter' }), /<button type="button" data-do="skip" class="sure" aria-live="polite">Tap again to skip<\/button>/);
  assert.doesNotMatch(rowHTML(s, row, { dm: false, skipAsked: 'fighter' }), /data-do="skip"/, 'a player has no Skip');
  const app = readFileSync(join(tmp, 'app.js'), 'utf8'), tr = readFileSync(join(tmp, 'tracker.js'), 'utf8');
  assert.match(tr, /else if \(w === 'skip'\) \{ if \(ctx\.skip\) ctx\.skip\(id\); else ctx\.act\(\{ type: 'endTurn', actor: id, skip: true \}\); \}/);
  assert.match(app, /skip: \(id\) => \{ const e = S\?\.entities\[id\]; if \(!e\) return; if \(playedByOther\(e\)\) endOrSkip\(id\); else act\(\{ type: 'endTurn', actor: id, skip: true \}\); \}, skipAsked: \(\) => skipAsked\(\)/);
  assert.match(app, /pick: \(id\) => \{ if \(!\(S\?\.encounter && !S\.encounter\.between && id === current\(S\) && goToActive\(\)\)\)/, 'a tap on the name of the row that is up looks at the creature up (what Go to active did)');
});

// #2020 review of T1a: with an aim armed (no target chosen) the sheet stays shut, and `openTurnSheet` says so (false), so the die falls through (`dieSheet`: the sheet of the selected creature) instead of doing nothing.
test('openTurnSheet returns false when an aim is armed and the sheet did not open', () => {
  const src = readFileSync(join(here, '../app.js'), 'utf8'), at = src.indexOf('function openTurnSheet('), body = src.slice(at, src.indexOf('\n}\n', at));
  assert.ok(at > 0);
  assert.match(body, /if \(mode\.kind !== 'move'\) \{\s*if \(!cancel\) return false;/, 'an armed aim refuses unless the caller says cancel');
  assert.ok(body.indexOf("return false;") < body.indexOf("D.open('sheet')"), 'the refusal comes before the sheet opens');
  assert.match(body, /D\.open\('sheet'\);\s*return true;/);
});

// #2020 review of T1b: the long-turn nudge is a live button. With an aim armed its tap puts the aim down and opens the sheet (End turn, beside the die, is outlined by `body.turn-nudge`); the die does not cancel.
test('the nudge\'s tap cancels an armed aim and opens the sheet; the die does not cancel', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8'), at = app.indexOf('function openTurnSheet('), body = app.slice(at, app.indexOf('\n}\n', at));
  assert.match(body, /setMode\(MOVE\);\s*\}\s*D\.open\('sheet'\);\s*return true;/, 'the aim is put down before the sheet opens');
  assert.ok(body.indexOf('setMode(MOVE)') > body.indexOf('if (!cancel) return false'), 'only with cancel');
  assert.match(app, /initWaiting\(\{[^\n]*sheet: \(\) => openTurnSheet\(\{ cancel: true \}\)/, 'the nudge asks to cancel');
  assert.match(app, /if \(turnHomeNow\(\) === 'sheet' && openTurnSheet\(\)\) return true;/, 'the die does not');
  const css = readFileSync(join(here, '../style.css'), 'utf8');
  assert.match(css, /body\.turn-nudge #turn-end \{ outline:/, 'End turn is outlined on the nudge');
});

// #2020 review of T1b: the turn line was a live region; its replacement says whose turn it is to a screen reader too.
test('the turn chip has a polite live region beside it that says whose turn it is, and clears it when the fight is over', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(html, /<div id="order-live" class="sr-only" role="status" aria-live="polite"><\/div>/);
  assert.match(app, /orderSaid\(on \? rawTurnLine\(\)\?\.text \?\? '' : ''\)/, 'the words are the turn line\'s own, and cleared when the fight is over');
});

// #2447: a player is offered no End turn on a companion that plays itself: the DM's screen plays and ends it. On their own hero's turn, and on a companion they play, it stands as before.
test('a player: no End turn on a companion that plays itself, unless the DM is away', () => {
  const s = newGame(7);
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'Pat' }, PAT));
  const at = s.entities.fighter.pos;
  for (let q = -3; q <= 3 && Object.keys(s.entities).filter((id) => s.entities[id].tpl === 'wolf').length < 1; q++) apply(s, { type: 'spawn', monster: 'wolf', at: { q: at.q + q, r: at.r + 1, z: 0 } }, DM);
  const wolf = Object.values(s.entities).find((e) => e.tpl === 'wolf');
  wolf.side = 'party';
  ok(apply(s, { type: 'bond', actor: wolf.id, to: 'fighter', kind: 'pet' }, DM));
  ok(apply(s, { type: 'startEncounter', center: at, radius: 14 }, DM));
  const ends = (id, more) => endsItself(view(turnOf(s, id), PAT), { dm: false, ...more });
  assert.equal(ends(wolf.id), false, 'a companion that waits for its player');
  ok(apply(s, { type: 'companion', actor: wolf.id, auto: true }, PAT));
  assert.equal(turnMine(view(turnOf(s, wolf.id), PAT), { plays: () => true }), true, 'it is still theirs');
  assert.equal(ends(wolf.id), true);
  assert.equal(ends(wolf.id, { dmAway: true }), false, 'nothing plays it while the DM is away');
  assert.equal(ends(wolf.id, { dm: true }), false, 'the DM\'s own button is turnMine\'s to say');
  assert.equal(ends('fighter'), false, 'their own hero');
  const app = readFileSync(join(here, '..', 'app.js'), 'utf8');
  assert.match(app, /!endsItself\(S, \{ dm: isDM\(\), dmAway: T\.dmAway \}\)/);
  assert.match(app, /if \(skippedBy\(\)\) \{ if \(!askedWords\(\)\) toast\('What was playing is skipped\. Tap again to end the turn\.', true, 3200\); return false; \} return !!act\(\{ type: 'endTurn'/, 'a tap that only hurried the beats says so');
});
