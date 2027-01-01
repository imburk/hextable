// #2418: what a player is told when the server says the DM has no connection. The words are pure (waiting.js, linkdot.js); the wiring is read as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'hx-away-'));
cpSync(here('..'), tmp, { recursive: true });
cpSync(here('../../rules/src'), join(tmp, 'shared'), { recursive: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { dmAwayWords, DM_AWAY_WORDS } = await load('waiting.js');
const { lineHTML } = await load('linkdot.js');
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

const S = (turn, o = {}) => ({
  entities: { gob: { id: 'gob', name: 'Goblin', side: 'foe', kind: 'monster' }, mine: { id: 'mine', name: 'Ann\'s', side: 'party', kind: 'pc', owner: 'u1' }, spare: { id: 'spare', name: 'Spare', side: 'party', kind: 'pc' } },
  encounter: { round: 2, turn: 0, order: [turn === 'unseen' ? { someone: true } : { id: turn }] }, ...o,
});

test('the turn waits for the DM on a foe\'s turn, an unclaimed hero\'s, a turn nobody is sent and the pause between two turns', () => {
  assert.equal(DM_AWAY_WORDS, 'The DM is away. The fight goes on when they are back.');
  for (const t of ['gob', 'spare', 'unseen']) assert.equal(dmAwayWords(S(t)), DM_AWAY_WORDS, t);
  const between = S('mine'); between.encounter.between = true;
  assert.equal(dmAwayWords(between), DM_AWAY_WORDS);
});
test('a companion the DM\'s screen plays waits for the DM too, one its player commands does not', () => {
  const pet = (bond) => { const g = S('pet'); g.entities.mine = { ...g.entities.mine, hp: 9, maxHp: 9 }; g.entities.pet = { id: 'pet', name: 'Owl', side: 'party', kind: 'monster', hp: 1, maxHp: 1, bond: { master: 'mine', ...bond } }; return g; };
  assert.equal(dmAwayWords(pet({ auto: true })), DM_AWAY_WORDS);
  assert.equal(dmAwayWords(pet({ orders: 'command' })), DM_AWAY_WORDS);       // no command given: it guards, by the DM's screen
  assert.equal(dmAwayWords(pet({})), '');
});
test('a player\'s own turn, a question of the player\'s own and no fight say nothing', () => {
  assert.equal(dmAwayWords(S('mine')), '');
  assert.equal(dmAwayWords(S('gob', { prompt: { reactor: 'mine' } })), '');       // the player's own card: they answer it
  assert.equal(dmAwayWords(S('gob', { prompt: { waiting: true, who: 'mine' } })), '');       // another player is choosing
  assert.equal(dmAwayWords(S('mine', { prompt: { waiting: true, who: 'gob' } })), DM_AWAY_WORDS);       // the DM's creature is
  assert.equal(dmAwayWords({ entities: {}, encounter: null }), '');
});
test('the menu\'s line says the DM is away, and the DM\'s connection otherwise', () => {
  assert.match(lineHTML({ state: 'good', text: '' }, 'away'), /<span class="ld-dm">The DM is away<\/span>/);
  assert.match(lineHTML({ state: 'good', text: '' }, 'good'), /The DM's connection: good/);
});
test('a player\'s transport keeps one word of the DM, and a new welcome lets it go', () => {
  const t = src('transport.js'), a = src('app.js');
  assert.match(t, /if \(t\.you\?\.role !== 'dm'\) \{ t\.links\.clear\(\); t\.dmAway = msg\.state === 'away'; \}/);
  assert.match(t, /if \(msg\.role !== 'dm'\) \{ t\.links\.clear\(\); t\.dmAway = false;/);
  assert.match(a, /dmAway: \(\) => !isDM\(\) && !!T\?\.dmAway/);
});
test('#2418: the DM is offered the attack of any creature they run, a foe by hand among them, and is not told to move another on that turn', () => {
  const a = src('app.js');
  assert.match(a, /const runs = !!e && \(e\.kind === 'pc' && e\.side === 'party' \? !T\.solo && !\(playedByOther\(e\) && playerHere\(e\.id\)\) : turnMine\(S, turnWho\(\)\)\);/);
  assert.match(a, /mine\(tapped\) && !notUp \? gridWords\(' Tap a hex to move\.'/);
});
