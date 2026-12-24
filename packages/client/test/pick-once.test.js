// #2097: a player with no hero is offered the characters nobody plays once, in "Pick who you play"; the menu's party rows are only the viewer's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app.js'), 'utf8');

test('the menu\'s party rows list only the viewer\'s own creatures, with no "Play as"', () => {
  assert.match(app, /const mineRows = Object\.values\(S\.entities\)\.filter\(\(x\) => \(x\.kind === 'pc' \|\| \(x\.bond && !isDM\(\) && !x\.dead\)\) && mine\(x\)\);/);
  assert.doesNotMatch(app, /<span class="pr-pre">|claimable/);
});

test('a party row takes nobody: it only opens the character', () => {
  const body = /function pickChar\(id\) \{([\s\S]*?)\n\}/.exec(app)[1];
  assert.doesNotMatch(body, /claim/);
  assert.match(body, /D\.open\('sheet'\)/);
});

test('the pick list still offers each free character and claims on the second tap', () => {
  assert.match(app, /<button type="button" data-pick="\$\{esc\(x\.id\)\}">Play as \$\{esc\(name\)\}<\/button>/);
  assert.match(app, /\$\('pick-list'\)\.addEventListener\('click'[\s\S]{0,900}?twoTap\(b, [\s\S]{0,200}?type: 'claim'/);
});
