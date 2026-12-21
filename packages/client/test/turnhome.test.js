// #2020 (T1a): where the die goes on the turn that is up (turn-from-sheet.md, Decision 3), and the DM's order strip (Decision 6). The page code is laid beside the rules as ./shared, as tracker.test.js does.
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
const { turnHome } = await import(pathToFileURL(join(tmp, 'tracker.js')));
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

test('the page draws the die from turnHome, and the sheet\'s End turn from the same words as the skip', () => {
  const app = readFileSync(join(tmp, 'app.js'), 'utf8'), drawer = readFileSync(join(tmp, 'drawer.js'), 'utf8');
  assert.match(app, /turn = turnHomeNow\(\) === 'sheet'/, 'the ring is lit by the same answer');
  assert.match(app, /home: \(\) => turnHomeNow\(\), lookHome: \(\) => openTurnSheet\(\)/, 'and the die takes it');
  assert.match(drawer, /if \(tokenOf\(\)\?\.wait && confirm\(\)\) return; if \(!isOpen && !folded && home\(\) === 'sheet' && lookHome\(\)\) return; toggle\(\)/, 'the confirm and the fold come before it');
  assert.match(app, /\$\('c-end'\)\.onclick = \(\) => endOrSkip\(selId\)/);
  assert.doesNotMatch(app, /btn-end|turnline/, 'the turn line and its End turn are gone (T1b)');
  assert.match(app, /endTurn: \{ can: \(\) => !!S && !!endNow\(\), run: \(\) => endOrSkip\(endNow\(\)\.id\) \}/, 'key N ends or skips the turn through the sheet\'s own function');
});

// #2020 review of T1a: with an aim armed (no target chosen) the sheet stays shut, and `openTurnSheet` says so (false), so the die falls through to the arc and a lit chip to Turns instead of doing nothing.
test('openTurnSheet returns false when an aim is armed and the sheet did not open', () => {
  const src = readFileSync(join(here, '../app.js'), 'utf8'), at = src.indexOf('function openTurnSheet()'), body = src.slice(at, src.indexOf('\n}\n', at));
  assert.ok(at > 0);
  assert.match(body, /if \(mode\.kind !== 'move'\) return false;/);
  assert.ok(body.indexOf("return false;") < body.indexOf("D.open('sheet')"), 'the refusal comes before the sheet opens');
  assert.match(body, /D\.open\('sheet'\);\s*return true;/);
});
