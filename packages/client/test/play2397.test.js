// #2397: play findings. The level line once, the die's words for a spell, and no field name on a spell row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'play2397-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { readyHtml } = await load('conclusion.js');
const { levelUpHtml } = await load('levelup.js');
const { dieHelp, DIE_HELP } = await load('hints.js');
const { shortNow } = await load('actionpanel.js');

test('a player reads why once under all the heroes who can level up', () => {
  const pc = (id, owner) => ({ id, name: id, kind: 'pc', level: 1, xp: 400, owner });
  const st = { entities: { a: pc('a', 'p1'), b: pc('b', 'p2'), c: pc('c') } }, c = { party: ['a', 'b', 'c'] };
  const html = readyHtml(st, c, (e) => levelUpHtml(st, e, { me: 'p1' }), false);
  assert.equal(html.match(/Only the DM levels/g).length, 1);
  assert.match(html, /data-asklevel="a"/);
  assert.doesNotMatch(readyHtml(st, c, (e) => levelUpHtml(st, e, { dm: true }), true), /Only the DM/);
});

test('no line about weapons while a spell is aimed', () => {
  assert.doesNotMatch(dieHelp(true), /Weapons/);
  assert.match(dieHelp(true), /tap the d20\.$/);
  assert.equal(dieHelp(false), DIE_HELP);
});

test('a spell row says Hit Point maximum, not the field name', () => {
  assert.equal(shortNow({ level: 2, short: '+5 hp.max' }, 3), '+5 Hit Point maximum');
});
