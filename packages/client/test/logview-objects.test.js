// The log's words for what happened to a map object (#1276): a push, a disintegration, and the generic fallback.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'logobj-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { objectLogWords } = await import(pathToFileURL(join(tmp, 'logview.js')));
const { gridOf } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const dist = gridOf(newGame(7).map).dist, n = (id) => `<${id}>`;
const base = { type: 'object', object: 'o1', name: 'Crate', state: 'whole', stateName: 'whole' };

test('a push says how far, or that it left or came into view', () => {
  const from = { q: 2, r: 2 };
  assert.equal(objectLogWords({ ...base, verb: 'moved', from, to: { q: 4, r: 2 } }, n, dist), 'The crate is pushed 10 ft.');
  assert.equal(objectLogWords({ ...base, verb: 'moved', from }, n, dist), 'The crate is pushed out of sight.');
  assert.equal(objectLogWords({ ...base, verb: 'moved', to: from }, n, dist), 'The crate is pushed into view.');
  assert.equal(objectLogWords({ ...base, verb: 'moved', from, to: from }, n, dist), 'The crate is pushed.');
});
test('a disintegrated object is gone, not in a state', () => {
  assert.equal(objectLogWords({ ...base, name: 'Door', verb: 'disintegrated', gone: true, actor: 'a' }, n, dist), 'The door is disintegrated.');
});
test('an unknown verb still gets a line, with its state when it has one', () => {
  assert.equal(objectLogWords({ ...base, verb: 'outlined' }, n, dist), 'The crate is now whole.');
  assert.equal(objectLogWords({ ...base, verb: 'shimmered', actor: 'a' }, n, dist), '<a>: the crate is now whole.');
  assert.equal(objectLogWords({ type: 'object', object: 'o', name: 'Crate', verb: 'x' }, n, dist), 'The crate is changed.');
});

// #2449: one thing whose own name ends in a plural word is still one thing; a group is not.
test('the verb follows the head of the name, not its last word', () => {
  const words = (name) => objectLogWords({ ...base, name, state: 'down', stateName: 'down' }, n, dist);
  for (const one of ['Lever 1: Book of Stars', 'Song for Two Rivers', 'Chest of winter cloaks', 'Gate, Reeds to Herons', 'Map on Three Skins']) assert.match(words(one), / is now down\.$/i, one);
  for (const many of ['great hall doors', 'Old crates', 'Bars of the cage', 'Stairs to the loft']) assert.match(words(many), / are now down\.$/i, many);
});
