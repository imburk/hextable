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
const D = await load('shops-dm.js'), SH = await load('shop.js'), { madeShop } = await load('conclusion.js'), { itemRows } = await load('actionpanel.js'), { apply } = await load('shared/engine.js'), { newGame } = await load('shared/scenario.js');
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

// A fight just won, with a line on the form.
function won() {
  const s = newGame({ seed: 3 });
  go(s, { type: 'startEncounter', center: { q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r } });
  go(s, { type: 'endEncounter' });
  go(s, { type: 'conclusion', edit: { loot: { add: [{ name: 'A gem' }] } } });
  return s;
}

test('the form says a package is made only while the shop is there: not for a refused one, nor after it is gone', () => {
  const s = won(), made = { fight: s.conclusion.fight, name: 'Spoils', had: [] };
  assert.equal(apply(s, { type: 'conclusion', package: { object: 'nothing' } }, DM).ok, false);
  assert.equal(madeShop(s, made, made.fight), null);
  const before = structuredClone(s);
  go(s, { type: 'conclusion', package: {} });
  assert.equal(madeShop(s, made, made.fight).name, 'Spoils');
  assert.equal(madeShop(before, made, made.fight), null, 'undone');
});

test("the DM's log says one true line of a package made shown, and keeps both facts of one made hidden", () => {
  const s = won(), r = apply(s, { type: 'conclusion', package: {} }, DM);
  assert.ok(r.ok, r.error);
  const left = (evs) => { const echo = SH.echoesOf(evs); return evs.filter((e) => /^shop/.test(e.type) && !echo.includes(e)).map((e) => SH.shopWords(e, true, s.shops)); };
  assert.deepEqual(left(r.events), ['Things to take: Spoils.']);
  assert.deepEqual(left(r.events.filter((e) => e.type !== 'shopShown')), ['You make the Spoils. Players are not shown it yet.']);
});

test('the name typed under "Open a shop" does not name a package made of a pile', () => {
  const s = newGame({ seed: 3 });
  s.entities.fighter.gear.push('Rusty key');
  go(s, { type: 'drop', actor: 'fighter', item: 'Rusty key' });
  assert.equal(D.openAction(s, D.pileRows(s)[0].action, 'The Outfitter').action.name, undefined);
  assert.equal(D.openAction(s, { type: 'openShop', kind: 'store' }, 'The Outfitter').action.name, 'The Outfitter');
});

test('#2397: the one who takes is told what they got; nobody else is, and a share-out is not a take', () => {
  const took = { type: 'took', shop: 's1', id: 'fighter', name: 'Silver Idol', qty: 1 }, n = () => 'Brenna', shops = [{ id: 's1', kind: 'loot', name: 'Spoils' }];
  assert.equal(SH.gotWords([took], [{ id: 'fighter' }], n, shops), 'Brenna takes Silver Idol from the Spoils.');
  assert.equal(SH.gotWords([took], [{ id: 'cleric' }], n, shops), '');
  assert.equal(SH.gotWords([{ ...took, split: ['fighter'] }], [{ id: 'fighter' }], n, shops), '');
  assert.equal(SH.openWords('Spoils 2', 'loot'), 'Things to take: Spoils 2.');
});
