// #1996: which form the DM's desk gets for a question: a bar for a player who is connected and answering, the card otherwise.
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
const L = new Map([['u1', { state: 'good' }], ['u2', { state: 'lost' }]]);
const q = { n: 3, trigger: 'hit', options: [{ reaction: 'shield', name: 'Shield' }] };

test('the desk gets a bar for a question a connected player answers, until the DM opens it', () => {
  assert.equal(deskForm(q, true, false, 'u1', L), 'bar');
  assert.equal(deskForm(q, true, true, 'u1', L), 'card', 'Answer for them opens the card');
});
test('the card stays where nobody is heard answering: a player who is lost, one not heard from, a solo table, a creature of nobody', () => {
  assert.equal(deskForm(q, true, false, 'u2', L), 'card');
  assert.equal(deskForm(q, true, false, 'u3', L), 'card');
  assert.equal(deskForm(q, true, false, 'local', undefined), 'card', 'solo has no links');
  assert.equal(deskForm(q, true, false, null, L), 'card');
  assert.equal(deskForm({ ...q, n: -1 }, true, false, 'u1', L), 'card', 'no player is asked (n < 0)');
});
test('a player always has the card, and a waiting notice is not a question', () => {
  assert.equal(deskForm(q, false, false, 'u1', L), 'card');
  assert.equal(deskForm({ waiting: true }, true, false, 'u1', L), 'card');
  assert.equal(deskForm(null, true, false, 'u1', L), 'card');
});
test('the bar says who is choosing and what', () => {
  assert.equal(deskLine({ trigger: 'hit', options: [{ name: 'Shield' }] }, 'Ventus'), 'Ventus is choosing: use Shield?');
  assert.equal(deskLine({ trigger: 'ownHit' }, 'Ventus'), 'Ventus is choosing: add a smite?');
});

test('#2001: a question is up for a player while their prompt is a question, and not once it is cleared or only a waiting notice', async () => {
  const { questionUp } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  assert.equal(questionUp({ prompt: { n: 1, trigger: 'ownHit', options: [] } }, false), true);
  assert.equal(questionUp({ prompt: null }, false), false, 'the desk answered: the card must close');
  assert.equal(questionUp({}, false), false);
  assert.equal(questionUp({ prompt: { waiting: true } }, false), false);
  assert.equal(questionUp({ pending: { n: 1 } }, true), true);
  assert.equal(questionUp({ pending: null }, true), false);
});
