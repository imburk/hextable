// A reaction card offers a row of slot levels only where a higher slot gives the spell something (#1902): from the spell's own data (`higher.slot`, the test the cast menu makes), never by name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactionslots-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { gainsFromSlot } = await import(pathToFileURL(join(tmp, 'upcast.js')));
const { SPELLS } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
const levels = [1, 2, 3, 4, 5, 6, 7, 8, 9], wiz = { level: 5, slots: {} };

test('Shield and Counterspell gain nothing from a higher slot; Divine Smite and Hellish Rebuke do', () => {
  assert.equal(gainsFromSlot(SPELLS.shield, wiz, levels), false);
  assert.equal(gainsFromSlot(SPELLS.counterspell, wiz, [3, 4, 5]), false);
  assert.equal(gainsFromSlot(SPELLS['divine-smite'], wiz, levels), true);
  assert.equal(gainsFromSlot(SPELLS['hellish-rebuke'], wiz, levels), true);
});

test('what is not known is taken to gain, so a row is never hidden on a guess; one level alone adds nothing', () => {
  assert.equal(gainsFromSlot(undefined, wiz, levels), true);
  assert.equal(gainsFromSlot(SPELLS['divine-smite'], wiz, [1]), false, 'the lowest slot is the spell\'s own level');
  assert.equal(gainsFromSlot(SPELLS.shield, undefined, levels), false, 'a creature the view does not have: the data alone decides');
});

test('for every spell, the answer is its own `higher.slot` data', () => {
  for (const sp of Object.values(SPELLS)) {
    if (!sp.def || sp.level < 1) continue;
    const all = levels.filter((l) => l >= sp.level), has = !!sp.def.higher?.slot;
    if (has && all.length > 1) assert.equal(gainsFromSlot(sp, wiz, all), true, `${sp.id} grows with the slot`);
    if (!has) assert.equal(gainsFromSlot(sp, wiz, all), false, `${sp.id} has nothing in higher.slot`);
  }
});

test('the card draws one button and "Another slot" where nothing grows, and the row where something does', () => {
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.match(js, /gainsFromSlot\(SPELLS\[String\(o\.reaction\)\.split\('@'\)\[0\]\]/, 'asked of the spell\'s data, not by name');
  assert.match(js, /data-more=/);
  assert.ok(!/['"`]shield['"`]/.test(js.slice(js.indexOf('function card('), js.indexOf('function standing('))), 'no spell named in the card');
});
