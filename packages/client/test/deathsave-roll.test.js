// #2090 (dress rehearsal KT53, item 4): the engine rolls a Death Saving Throw as the downed hero's turn starts, so the die says the number, what it did and the count, and the hero's player is told in words.
// Laid beside the rules in a temporary folder, as tracker.test.js does. Run with the rest by `npm test`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'deathroll-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { deathRollWords } = await import(pathToFileURL(join(tmp, 'tracker.js')));
const { deathSave } = await import(pathToFileURL(join(tmp, 'shared/engine/rolls.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const ev = (o) => ({ type: 'deathSave', id: 'jed', s: 0, f: 0, dead: false, stable: false, hp: 0, ...o });

test('the die\'s words: the number, what it did, the count', () => {
  assert.equal(deathRollWords(ev({ roll: 14, s: 1, f: 2 })), '14 \u00b7 Success \u00b7 \u2713\u25cb\u25cb \u2717\u2717\u25cb');
  assert.equal(deathRollWords(ev({ roll: 7, f: 1 })), '7 \u00b7 Failure \u00b7 \u25cb\u25cb\u25cb \u2717\u25cb\u25cb');
  assert.equal(deathRollWords(ev({ roll: 1, f: 2 })), '1 \u00b7 Two failures \u00b7 \u25cb\u25cb\u25cb \u2717\u2717\u25cb');
  assert.equal(deathRollWords(ev({ roll: 9, total: 12, s: 1 })), '9 (total 12) \u00b7 Success \u00b7 \u2713\u25cb\u25cb \u25cb\u25cb\u25cb');
  assert.equal(deathRollWords(ev({ roll: 20, hp: 1 })), '20 \u00b7 Back up with 1 HP');
  assert.equal(deathRollWords(ev({ roll: 15, stable: true })), '15 \u00b7 Stable');
  assert.equal(deathRollWords(ev({ roll: 3, f: 3, dead: true })), '3 \u00b7 Dead \u00b7 \u25cb\u25cb\u25cb \u2717\u2717\u2717');
});

test('the engine\'s own event carries the die and reads the same', () => {
  const s = newGame(7), f = s.entities.fighter, events = [];
  f.hp = 0; f.death = { s: 0, f: 0 }; f.cond.unconscious = {};
  deathSave(s, f, events);
  const e = events.find((x) => x.type === 'deathSave');
  assert.ok(e.dice.length, 'a die to draw');
  assert.ok(deathRollWords(e).startsWith(`${e.roll} \u00b7 `), deathRollWords(e));
});

test('app.js: the die says it, the hero\'s own player is told it with or without dice, and it is never summed into "more rolls"', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /case 'deathSave': g\.label \+= behalf\(who\); g\.sub = deathRollWords\(ev\);/);
  assert.match(app, /if \(ev\.type === 'deathSave' && \(T\.solo \|\| !isDM\(\)\) && S\.entities\[ev\.id\] && mine\(S\.entities\[ev\.id\]\)\) toast\(`\$\{shownName\(S, S\.entities\[ev\.id\]\)\}, Death Save: \$\{deathRollWords\(ev\)\}`/);
  assert.match(app, /const rest = groups\.splice\(3\), more = rest\.filter\(\(g\) => g\.type !== 'deathSave'\)/);
});

test('app.js: the log counts "1 success" and "1 failure" (#2367)', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  const line = /\$\{ev\.s\} success[^`]*\.(?=`)/.exec(app);
  assert.ok(line, 'the line is there');
  const say = new Function('ev', `return \`${line[0]}\`;`);
  assert.equal(say({ s: 1, f: 0 }), '1 success, 0 failures.');
  assert.equal(say({ s: 2, f: 1 }), '2 successes, 1 failure.');
});
