// The screen's pure half of a loot package made of a fight's loot or of a pile (docs/specs/shops.md, P8 part 2; #2382).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hx-loot-'));
cpSync(join(here, '..'), tmp, { recursive: true });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
const load = (f) => import(pathToFileURL(join(tmp, f)));
const D = await load('shops-dm.js'), { itemRows } = await load('actionpanel.js'), { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js');
const DM = { role: 'dm', userId: 'dm' };
const go = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, r.error); };

test("the DM is offered every pile with something on it, and only the DM's card has the button; closing says where the things go", () => {
  const s = newGame({ seed: 3 }), e = s.entities.fighter;
  assert.deepEqual(D.pileRows(s), []);
  e.gear.push('Rusty key');
  go(s, { type: 'drop', actor: 'fighter', item: 'Rusty key' });
  const [row] = D.pileRows(s);
  assert.equal(row.things, 'Rusty key');
  assert.equal(itemRows(s, s.entities.fighter, { dm: false }).ground[0].make, undefined);
  assert.deepEqual(itemRows(s, s.entities.fighter, { dm: true }).ground[0].make.send, row.action);
  go(s, row.action);
  assert.deepEqual(D.pileRows(s), []);
  const [shop] = D.shopRows(s);
  assert.equal(D.closeAsks(shop), 'Close the Spoils? What is left goes back into the pile it came from. Undo brings the package back.');
});
