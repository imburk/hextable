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
  assert.equal(M.attachPiece(before, read, beast.id).error, `Add ${call.name} first, then ${beast.name}.`);
  const file = ok(M.attachPiece(ok(M.attachPiece(before, read, call.id)), read, beast.id));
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
