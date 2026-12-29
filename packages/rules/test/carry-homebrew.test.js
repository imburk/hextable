// Carrying a character's own homebrew from My characters (stage P11, #2311): the pure part of `mycharacters.js`, which adds pieces from a pack file to a
// character file and leaves every rule to `parseCharacterFile` and `gateBundle`. The client imports the rules as ./shared, so the two are laid side by side.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { characterFile, entryHash, HOMEBREW_CARRY, TABLE_PACK_ONLY } from '../src/characterfile.js';
import { guestPacks, NOT_THIS_CHARACTERS } from '../src/compat.js';
import { pregens } from '../src/content/srd52/pregens.js';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'carry-'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const M = await import(pathToFileURL(join(tmp, 'mycharacters.js')));

const fixture = (n) => JSON.parse(readFileSync(join(here, `fixtures/${n}.json`), 'utf8'));
const SAMPLE = fixture('sample-pack'), RK = fixture('reader-kinds-pack');
const WIZARD = pregens.find((p) => p.sheet.class === 'wizard').sheet;
const dart = SAMPLE.spells[0], beast = { ...RK.monsters[0], id: 'hb-sample-jaw', source: 'homebrew:sample' };
const call = { ...structuredClone(SAMPLE.spells.find((x) => x.id === 'hb-sample-call-wisp')), id: 'hb-sample-call-jaw', name: 'Call Jaw' };
call.effects = [{ summon: beast.id, bond: call.effects[0].bond }];
const stranger = { ...structuredClone(dart), id: 'hb-sample-stranger', name: 'Stranger' };
const PACK = JSON.stringify({ format: 'hextable-pack', v: 1, pack: SAMPLE.pack, spells: [dart, call, stranger], monsters: [beast, { ...beast, id: 'hb-sample-loose', name: 'Loose' }], objects: [{ id: 'hb-sample-door', name: 'Door' }] });
const sheetNaming = (spells) => ({ ...structuredClone(WIZARD), spells: [...WIZARD.spells ?? [], ...spells] });
const fileOf = (spells) => characterFile({ cid: 'c'.repeat(22), sheet: sheetNaming(spells), born: { level: 1, how: 'built', by: 'self' } }).file;
const read = M.readPack(PACK);
const ok = (r) => { assert.ok(r.ok, r.error); return r.file; };

test('a file that names homebrew and carries none is kept, to be offered and added to', () => {
  const r = M.parseFile(JSON.stringify(fileOf([dart.id])));
  assert.ok(r.ok, r.problems.join(' '));
  assert.deepEqual(M.fileProblems(r.file), []);
  assert.ok(M.isCarried(r.file));
});

test('a pack file is read, and what is not one is refused', () => {
  assert.equal(read.ok, true);
  assert.equal(read.pieces.length, 6);
  for (const bad of ['x', '{}', ' '.repeat(300 * 1024)]) assert.equal(M.readPack(bad).ok, false);
});

test('a spell and then its companion are added, and go out and come in the same, listed with id and hash', () => {
  const before = fileOf([call.id]), was = JSON.stringify(before);
  assert.equal(M.attachPiece(before, read, beast.id).error, `${beast.name} comes with ${call.name}. Add ${call.name} to add both.`);
  const both = M.attachPiece(before, read, call.id), file = ok(both);
  assert.deepEqual(both.added, [beast.name]);
  assert.equal(JSON.stringify(before), was);
  const back = M.parseFile(M.fileText(file));
  assert.ok(back.ok, back.problems.join(' '));
  assert.deepEqual(back.file.homebrew, { bundle: { spells: [call], companions: [beast] } });
  assert.deepEqual(back.file.needs.homebrew, [{ id: call.id, pack: 'sample', hash: entryHash(call) }, { id: beast.id, pack: 'sample', hash: entryHash(beast) }]);
  // Declined for one piece at a table: the file the player holds still has both.
  const kept = JSON.stringify(back.file);
  assert.deepEqual(guestPacks(back.file, {}, [call.id]).allowed, []);
  assert.equal(JSON.stringify(back.file), kept);
  assert.equal(M.duplicateFile([back.file], back.file.cid).list[1].needs.homebrew.length, 2);
  // Taking the spell off takes the companion that came by it; what the sheet names stays listed.
  const less = ok(M.detachPiece(back.file, call.id));
  assert.equal(less.homebrew, undefined);
  assert.deepEqual(less.needs.homebrew.map((x) => x.id), [call.id]);
  // Taking the companion off takes the spell that names it, and says so.
  assert.deepEqual(M.detachPiece(back.file, beast.id).also, [call.name]);
});

test('what may not be carried is refused with the sentence', () => {
  const file = fileOf([call.id]);
  const why = (id) => M.attachPiece(file, read, id).error;
  assert.equal(why(stranger.id), `Stranger was not added: ${NOT_THIS_CHARACTERS}.`);
  assert.equal(why('hb-sample-loose'), `Loose was not added: ${TABLE_PACK_ONLY}.`);
  assert.equal(why('hb-sample-door'), `Door was not added: ${TABLE_PACK_ONLY}.`);
});

test('the room left is shown, and the piece past the size guard is refused', () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ ...structuredClone(dart), id: `hb-sample-d${i}`, name: `Dart ${i}` }));
  const pack = M.readPack(JSON.stringify({ format: 'hextable-pack', v: 1, pack: SAMPLE.pack, spells: many }));
  let file = fileOf(many.map((e) => e.id));
  assert.equal(M.roomLeft(file).pieces, HOMEBREW_CARRY.entries);
  for (let i = 0; i < HOMEBREW_CARRY.entries; i++) file = ok(M.attachPiece(file, pack, many[i].id));
  assert.equal(M.roomLeft(file).pieces, 0);
  for (const i of [48, 49]) assert.match(M.attachPiece(file, pack, many[i].id).error, /more than 48 pieces/);
});

const bolt = { ...structuredClone(dart), id: 'hb-sample-oath-bolt', name: 'Oath Bolt', level: 1, classes: ['paladin'] };
const oath = { id: 'hb-sample-oath-of-tin', name: 'Oath of Tin', class: 'paladin', source: 'homebrew:sample', checked: false, text: 'An oath sworn over tin.', spells: { 3: [bolt.id] },
  features: [{ id: 'hb-sample-tin-rite', name: 'Tin Rite', level: 3, tier: 'manual', checked: false, text: 'A rite of tin.' }] };

const rod = { id: 'hb-sample-rod', name: 'Ember Rod', source: 'homebrew:sample', tier: 'assist', checked: false, text: 'A rod that throws a dart.', category: 'wondrous', rarity: 'common', wear: 'carried',
  charges: { max: 3, regain: '1d3' }, activate: [{ name: 'Dart', time: 'action', cost: 1, spell: dart.id }] };

test('an item and the pack spell it casts are added together and taken off together', () => {
  const sheet = { ...structuredClone(WIZARD), items: [{ id: 'i1', item: rod.id }] };
  const made = characterFile({ cid: 'i'.repeat(22), sheet, born: { level: 1, how: 'built', by: 'self' } });
  const pack = M.readPack(JSON.stringify({ format: 'hextable-pack', v: 1, pack: SAMPLE.pack, spells: [dart], items: [rod] }));
  assert.equal(M.attachPiece(made.file, pack, dart.id).error, `${dart.name} comes with ${rod.name}. Add ${rod.name} to add both.`);
  const added = M.attachPiece(made.file, pack, rod.id), file = ok(added);
  assert.deepEqual(added.added, [dart.name]);
  assert.deepEqual(file.needs.homebrew.map((x) => x.id), [rod.id, dart.id]);
  for (const [off, other] of [[dart, rod], [rod, dart]]) {
    const less = M.detachPiece(file, off.id);
    assert.deepEqual(less.also, [other.name]);
    assert.equal(less.file.homebrew, undefined);
  }
});

// Two faults outside this file (DEBT T522): the gate hands the linter a Map of the pack's spells, which `asSet` (schema.js) makes into a Set of pairs, so no id is
// found; and `namesIn` (compat.js) counts a subclass's own feature ids as pieces it needs, so the DM's Allow denies it.
test('a subclass and the spell it grants are added together and taken off together', { todo: 'DEBT T522' }, () => {
  const bolt = { ...structuredClone(dart), id: 'hb-sample-oath-bolt', name: 'Oath Bolt', level: 1, classes: ['paladin'] };
  const oath = { id: 'hb-sample-oath-of-tin', name: 'Oath of Tin', class: 'paladin', source: 'homebrew:sample', checked: false, text: 'An oath sworn over tin.', spells: { 3: [bolt.id] },
    features: [{ id: 'hb-sample-tin-rite', name: 'Tin Rite', level: 3, tier: 'manual', checked: false, text: 'A rite of tin.' }] };
  const sheet = { name: 'Kerrin', class: 'paladin', level: 3, subclass: oath.id, abilities: WIZARD.abilities };
  const made = characterFile({ cid: 'p'.repeat(22), sheet, born: { level: 3, how: 'built', by: 'self' } });
  const pack = M.readPack(JSON.stringify({ format: 'hextable-pack', v: 1, pack: SAMPLE.pack, spells: [bolt], subclasses: [oath] }));
  const file = ok(M.attachPiece(made.file, pack, oath.id));
  assert.deepEqual(M.detachPiece(file, bolt.id).also, [oath.name]);
  assert.deepEqual(guestPacks(file, {}, [oath.id, bolt.id]).allowed.sort(), [bolt.id, oath.id]);
});

test('a piece nested past the stack is refused in words, and does not stop the list', () => {
  const deep = `{"id":"hb-sample-deep","name":"Deep","effects":${'['.repeat(30000)}${']'.repeat(30000)}}`;
  const pack = M.readPack(`{"format":"hextable-pack","v":1,"pack":{"id":"sample","name":"S"},"spells":[${deep}],"constructor":[{"id":"hb-sample-odd"}]}`);
  assert.ok(pack.ok, pack.error);
  assert.equal(pack.pieces.find((p) => p.id === 'hb-sample-odd').kind, 'table rule');
  const file = fileOf(['hb-sample-deep']);
  assert.ok(M.ownIds(file, pack.pieces).has('hb-sample-deep'));
  assert.equal(M.attachPiece(file, pack, 'hb-sample-deep').error, 'Deep was not added: it cannot be read.');
});
