// The DM's note under a question (DEBT T279 (1)): a player's question says the table waits for the player; a question nobody but the DM is asked (a negative number) says so.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'dmprompt-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { dmNote } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')).href);

test('a player\'s question keeps the old words', () => {
  assert.equal(dmNote({ n: 3 }, 'Brynn'), 'A player is being asked. The table waits until it is answered; you may answer for them.');
});
test('a question with no player (n < 0) is the DM\'s own, named for the hero', () => {
  assert.equal(dmNote({ n: -2 }, 'Brynn'), 'You are asked for Brynn, whom no player controls.');
});
test('the card uses it, both cards that carried the old line', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.equal(src.match(/A player is being asked/g).length, 1, 'the words are in one place');
  assert.equal(src.match(/dmNote\(q, who\)/g).length, 4);      // and the leap card (#2295), and the card of a roll (#2324)
});
