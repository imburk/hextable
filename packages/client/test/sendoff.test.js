// The send-off's screen, the part with no page (sendoff.js; docs/specs/portable-characters.md, stage P9): what the player is told, and the file kept on their device.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, so the two are laid side by side in a temporary folder (as mycharacters.test.js does).
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'sendoff-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !p.includes('/test') && !p.includes('/vendor') });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { keepFile, takeLines } = await import(pathToFileURL(join(tmp, 'sendoff.js')));
const { makeFile, loadList } = await import(pathToFileURL(join(tmp, 'mycharacters.js')));
const { pregens } = await import(pathToFileURL(join(tmp, 'shared/content/srd52/pregens.js')));

test('what is taken and what stays is said in words, and a level left behind is named', () => {
  const lines = Object.fromEntries(takeLines({ level: 1, from: 1, reached: 2, coins: { gp: 1200 }, takes: [], stays: ['Bag of Holding'] }));
  assert.match(lines.Level, /^1 \(the levels gained here, up to 2, stay\)$/);
  assert.equal(lines.Coins, '1,200 GP');
  assert.equal(lines['Gained here, staying'], 'Bag of Holding');
  assert.equal(lines['Gained here, going with you'], undefined);
});

test('the file is kept in My characters, replacing the copy of the same id; one that cannot be read is said', () => {
  const data = new Map(), storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const file = makeFile(structuredClone(pregens[0].sheet), { cid: 'a'.repeat(22) });
  assert.equal(keepFile(JSON.stringify(file), storage), '');
  assert.equal(keepFile(JSON.stringify({ ...file, coins: { gp: 3 } }), storage), '');
  assert.deepEqual(loadList(storage).list.map((f) => f.coins), [{ gp: 3 }]);
  assert.match(keepFile('not json', storage), /not JSON/);
});

test('a record here that the new file does not carry on is not overwritten', () => {
  const data = new Map(), storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const block = (n, c) => ({ cid: 'a'.repeat(22), n, prev: null, tid: 't'.repeat(12), dm: null, at: '2026-12-01', key: 'ab'.repeat(8), entries: [], head: { level: 1, xp: 0, sheetHash: '0'.repeat(64) }, sig: Buffer.alloc(64, c).toString('base64') });
  const file = makeFile(structuredClone(pregens[0].sheet), { cid: 'a'.repeat(22) });
  const of = (...marks) => JSON.stringify({ ...file, blocks: marks.map((c, i) => block(i + 1, c)), keys: { ['ab'.repeat(8)]: Buffer.alloc(32, 1).toString('base64') } });
  const kept = () => loadList(storage).list[0].blocks?.length ?? 0;
  assert.equal(keepFile(of(1), storage), '');
  assert.equal(keepFile(of(1, 2), storage), '');
  assert.match(keepFile(of(1), storage), /another record/, 'older');
  assert.match(keepFile(of(1, 3), storage), /another record/, 'diverged');
  assert.equal(kept(), 2);
});
