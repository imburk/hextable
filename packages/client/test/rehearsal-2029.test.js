// #2084 (Part A of #2029): the table-screen stops of Isaac's 20 Dec Cliff Keep rehearsal, the pure parts of each fix. Numbers are the items of #2029.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'rehearsal-2029-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { weaponLabel, attackRows, partyVerb, exploreVerbs } = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { nextTake } = await import(pathToFileURL(join(tmp, 'nexttarget.js')));
const { hitOptions } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
const { floatDelay, FLOAT_GAP } = await import(pathToFileURL(join(tmp, 'labels.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' };

// (5) Two buttons named Javelin.
test('(5) a thrown form is named "(throw)" and the plain form beside it "(melee)"; a weapon with one form keeps its name', () => {
  const names = ['Javelin', 'Javelin (thrown)', 'Longsword', 'Dart'];
  assert.equal(weaponLabel('Javelin (thrown)', names), 'Javelin (throw)');
  assert.equal(weaponLabel('Javelin', names), 'Javelin (melee)');
  assert.equal(weaponLabel('Longsword', names), 'Longsword');
  assert.equal(weaponLabel('Dart', names), 'Dart');
  assert.equal(weaponLabel('Javelin +1', ['Javelin +1', 'Javelin +1 (thrown)']), 'Javelin +1 (melee)');
});
test('(5) the Attack rows of a hero with a Javelin say throw and melee, and each still arms its own record', () => {
  const s = newGame(7);
  assert.ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM).ok);
  const e = Object.values(s.entities).find((x) => x.side === 'party' && x.attacks?.length);
  e.attacks = [{ id: 'javelin', name: 'Javelin', type: 'melee', bonus: 5, damage: '1d6+3', dtype: 'piercing', reach: 5, weapon: 'javelin' },
    { id: 'javelin-thrown', name: 'Javelin (thrown)', type: 'ranged', bonus: 5, damage: '1d6+3', dtype: 'piercing', range: [30, 120], weapon: 'javelin' }];
  const rows = attackRows(s, e).filter((r) => r.id.startsWith('atk:'));
  assert.deepEqual(rows.map((r) => [r.id, r.label]), [['atk:javelin', 'Javelin (melee)'], ['atk:javelin-thrown', 'Javelin (throw)']]);
  assert.deepEqual(rows.map((r) => r.arm.id), ['javelin', 'javelin-thrown']);
});

// (13) Lead and Follow beside Search and Hide at the same size.
test('(13) Follow and Lead are the party pair of the Explore verbs, drawn quieter than the finders, and the verbs keep their order', () => {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.side === 'party');
  const verbs = exploreVerbs(s, e).map((r) => r.id);
  assert.deepEqual(verbs, ['search', 'hide', 'follow', 'lead']);
  assert.deepEqual(verbs.map(partyVerb), [false, false, true, true]);
  assert.equal(partyVerb('stopFollow'), true);
  const css = readFileSync(join(here, '../actionpanel.css'), 'utf8');
  const party = /\.ap-row\.ap-verb\.ap-party \{[^}]*min-height: (\d+)px/.exec(css), tile = /\.ap-row\.ap-verb \{[^}]*min-height: (\d+)px/.exec(css);
  assert.ok(party && tile && Number(party[1]) >= 44 && Number(party[1]) < Number(tile[1]), 'the pair is a thumb high, lower than the finders');
  assert.match(readFileSync(join(here, '../actionpanel.js'), 'utf8'), /ap-verb\$\{partyVerb\(r\.id\) \? ' ap-party' : ''\}/);
});

// (10) Next target moves the camera but selects no one.
test('(10) Next target chooses where a tap would only choose (a spell that waits for the die) and marks where a tap would send', () => {
  assert.equal(nextTake({ kind: 'spell', most: 1, n: 0, picked: [] }, 'g1'), 'take');
  assert.equal(nextTake({ kind: 'spell', most: 1, n: 1, picked: ['g2'] }, 'g1'), 'take', 'one target: Next swaps it');
  assert.equal(nextTake({ kind: 'spell', most: 3, n: 0, picked: [] }, 'g1'), 'take', 'the first of several');
  assert.equal(nextTake({ kind: 'spell', most: 3, n: 1, picked: ['g2'] }, 'g1'), 'mark', 'with some chosen it does not add one');
  assert.equal(nextTake({ kind: 'spell', most: 1, n: 1, picked: ['g1'] }, 'g1'), 'mark', 'never a second tap on the chosen one (that would cast)');
  assert.equal(nextTake({ kind: 'attack', most: undefined, n: undefined }, 'g1'), 'mark', 'an attack is sent by a tap: marked only');
  assert.equal(nextTake({ kind: 'action' }, 'g1'), 'mark');
  assert.equal(nextTake(null, 'g1'), 'mark');
});

// (4) Two things called Divine Smite.
test('(4) a smite offered with a slot and as a free cast is named by its cost, each with the line that says the difference', () => {
  const q = [{ reaction: 'divine-smite', name: 'Divine Smite', kind: 'spell', slots: [1, 2] },
    { reaction: 'divine-smite@paladins-smite', name: "Divine Smite (Paladin's Smite, no slot)", kind: 'spell', free: true }];
  const out = hitOptions(q);
  assert.deepEqual(out.map((o) => o.name), ['Divine Smite with a spell slot', "Divine Smite, free (Paladin's Smite)"]);
  assert.deepEqual(out.map((o) => o.reaction), ['divine-smite', 'divine-smite@paladins-smite'], 'what each sends is unchanged');
  assert.match(out[0].diff, /spell slot.*free use of Paladin's Smite/);
  assert.match(out[1].diff, /No spell slot: spends a use of Paladin's Smite/);
  assert.notEqual(out[0].name, out[1].name);
  const alone = hitOptions([{ reaction: 'divine-smite', name: 'Divine Smite', kind: 'spell', slots: [1] }, { reaction: 'gwm', name: 'Great Weapon Master', kind: 'feature' }]);
  assert.deepEqual(alone.map((o) => [o.name, o.diff]), [['Divine Smite', undefined], ['Great Weapon Master', undefined]]);
  assert.match(readFileSync(join(here, '../reactionprompt.js'), 'utf8'), /q\.trigger === 'ownHit' \? hitOptions\(q\.options\) : q\.options/);
});
test('(4) numbers over one creature wait for the one before; another creature\'s do not', () => {
  const free = new Map();
  assert.equal(floatDelay(free, 'sk4', 10), 0);
  assert.equal(floatDelay(free, 'sk4', 10), FLOAT_GAP, 'the smite\'s number after the weapon\'s');
  assert.ok(Math.abs(floatDelay(free, 'sk4', 10.1) - (2 * FLOAT_GAP - 0.1)) < 1e-9);
  assert.equal(floatDelay(free, 'sk5', 10.1), 0);
  assert.ok(Math.abs(floatDelay(free, 'sk5', 20, 0.28) - 0.28) < 1e-9, 'a stagger already given is kept');
  assert.match(readFileSync(join(here, '../app.js'), 'utf8'), /R\.floater\(f\[0\], f\[1\], f\[2\], floatDelay\(floatFree, f\[0\]/);
});
