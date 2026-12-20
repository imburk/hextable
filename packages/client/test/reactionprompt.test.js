// #1996: which form the DM's desk gets for a question: a bar for a player's, the card for its own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactionprompt-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { deskForm, deskLine } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));

test('the desk gets a bar for a question a player answers, until the DM opens it', () => {
  const q = { n: 3, trigger: 'hit', options: [{ reaction: 'shield', name: 'Shield' }] };
  assert.equal(deskForm(q, true), 'bar');
  assert.equal(deskForm(q, true, true), 'card', 'Answer for them opens the card');
});
test('a question with no player keeps the card, and a player always has the card', () => {
  assert.equal(deskForm({ n: -1, trigger: 'ownHit' }, true), 'card');
  assert.equal(deskForm({ n: 3, trigger: 'hit' }, false), 'card');
  assert.equal(deskForm({ waiting: true }, true), 'card');
  assert.equal(deskForm(null, true), 'card');
});
test('the bar says who is choosing and what', () => {
  assert.equal(deskLine({ trigger: 'hit', options: [{ name: 'Shield' }] }, 'Ventus'), 'Ventus is choosing: use Shield?');
  assert.equal(deskLine({ trigger: 'ownHit' }, 'Ventus'), 'Ventus is choosing: add a smite?');
});
