// #2227: the object card says a walk's cost in whole feet (a square grid's diagonals cost 5 times the root of 2), rounded down as the engine says it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'cardfeet-')), at = (p) => fileURLToPath(new URL(p, import.meta.url));
cpSync(at('../src'), join(tmp, 'shared'), { recursive: true });
cpSync(at('../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { reachWords } = await import(pathToFileURL(join(tmp, 'objectcard.js')));

test('a walk to a door is said in whole feet', () => {
  assert.equal(reachWords({ kind: 'walk', cost: 12.071067811865476 }), 'walk 12 ft first');
  assert.equal(reachWords({ kind: 'walk', cost: 10, provokers: ['Rat'] }), 'walk 10 ft first, Rat may strike as you go');
});
