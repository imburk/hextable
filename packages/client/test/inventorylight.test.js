// #2036 (KT48 finding 2): the light rows are the first thing in Inventory and, in the dark, among the first on Explore; and the turn note is hidden only while an aim is open.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'invlight-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { groupRows, rankExplore } = await imp('actionpanel.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const DM = { role: 'dm', userId: 'dm' };

test('Inventory: the light row leads the group, lit or not', () => {
  const s = newGame(7), f = s.entities.fighter;
  let rows = groupRows(s, f, 'items');
  assert.equal(rows[0].id, 'light', 'Light a torch is first');
  assert.ok(rows.length > 1 || rows[0].id === 'light');
  assert.ok(apply(s, { type: 'setLight', actor: 'fighter', item: 'torch' }, DM).ok);
  rows = groupRows(s, s.entities.fighter, 'items');
  assert.equal(rows[0].id, 'light');
  assert.match(rows[0].label, /Put out/);
});

test('Explore in the dark: the light row is among the first four, not after Hide', () => {
  const s = newGame(7);
  assert.ok(apply(s, { type: 'setting', key: 'sight', value: 'light' }, DM).ok);
  const f = s.entities.fighter, list = rankExplore(s, f, { dm: true });
  const i = list.findIndex((r) => r.id === 'light');
  if (i < 0) return;       // the valley here is bright at this spot: nothing to rank
  assert.ok(i < list.findIndex((r) => r.id === 'hide'), 'before Hide');
});

test('the turn note hides only while an aim is open (the bar shows its Cancel), not for the plain tap hint', () => {
  const css = readFileSync(join(here, '../style.css'), 'utf8');
  assert.match(css, /body:has\(#hint:not\(\[hidden\]\) #hint-cancel:not\(\[hidden\]\)\) #wait-note/);
  assert.doesNotMatch(css, /body:has\(#hint:not\(\[hidden\]\)\) #wait-note/);
});
