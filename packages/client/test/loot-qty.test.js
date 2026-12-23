// #2087: what a hero is given as loot is counted on the sheet's potion rows, and a quantity saved in a gear name is read as a count.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'loot-qty-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { itemRows, healLabel } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

test('two looted potions are one Drink row counted x2, "Give" keeps the count, and drinking leaves one', () => {
  const s = newGame(11);
  const id = ok(apply(s, { type: 'setSheet', sheet: { name: 'Vee', class: 'fighter', level: 1, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, weapons: ['longbow'], items: [{ id: 'i1', item: 'potion-of-healing' }, { id: 'i2', item: 'potion-of-healing' }] } }, DM)).events.find((e) => e.type === 'spawned').id;
  const rows = () => itemRows(s, s.entities[id]).uses;
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].sub, 'Potion of Healing · gone once used · x2');
  assert.equal(healLabel(rows()[0]).sub, 'x2');
  ok(apply(s, rows()[0].send, DM));
  assert.equal(rows()[0].sub, 'Potion of Healing · gone once used');
  assert.equal(healLabel(rows()[0]).sub, '');
});

test('a gear name saved with "x2" shows as the thing and its count; Give and Drop still send the name as it is', () => {
  const s = newGame(11), e = s.entities.fighter;
  e.gear.push('Potion of Healing x2', 'Rope', 'Rope');
  const names = itemRows(s, e).names, of = (label) => names.find((n) => n.label === label);
  assert.equal(of('Potion of Healing').count, 2);
  assert.equal(of('Potion of Healing').acts.find((a) => a.send?.type === 'drop').send.item, 'Potion of Healing x2');
  assert.equal(of('Rope').count, 2);
});
