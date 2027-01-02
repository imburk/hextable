// #2457: what cluttered the DM's screen in a fight.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'fight-clutter-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { savedFloat } = await imp('labels.js');
const { chipStands } = await imp('conclusion.js');
const { leftLine } = await imp('todo.js');
const { cardFacts } = await imp('shared/todo.js');
const { CONTENT } = await imp('shared/content/index.js');

test('a save that is still hurt floats one number, "Saved −11", not two drawn on each other', () => {
  const save = (id, success) => ({ type: 'save', id, success }), dmg = (target, amount) => ({ type: 'damage', target, amount });
  const cast = { type: 'cast', actor: 'w' };
  const evs = [cast, save('a', true), dmg('a', 11), save('b', false), dmg('b', 22), save('c', true), dmg('c', 4), dmg('c', 5)];
  const floated = (list) => list.map((e) => savedFloat(list, e, e.type === 'damage' ? `−${e.amount}` : e.type === 'save' && e.success ? 'Saved' : 'x'));
  assert.deepEqual(floated(evs), ['x', null, 'Saved −11', 'x', '−22', null, 'Saved −4', '−5']);
  assert.deepEqual(floated([save('a', true)]), ['Saved'], 'nothing hurt it: the word stays');
  assert.deepEqual(floated([save('a', true), cast, dmg('a', 3)]), ['Saved', 'x', '−3'], 'another spell\'s damage is not this save\'s');
  assert.match(readFileSync(join(here, '../app.js'), 'utf8'), /savedFloat\(ctx\.update\.events, ev, f\[1\]\)/);
});

test('"Rewards waiting" does not stand over the map while a fight is running, and is back after it', () => {
  const c = { foes: [{ counts: true }], loot: [], xp: { bonus: [], fixed: [], per: {} } }, quiet = { open: false, held: false, fighting: false };
  assert.equal(chipStands(c, quiet), true);
  assert.equal(chipStands(c, { ...quiet, fighting: true }), false);
  assert.equal(chipStands(c, { ...quiet, open: true }), false, 'the card is up');
  assert.match(readFileSync(join(here, '../conclusion.js'), 'utf8'), /fighting: !!St\.encounter/);
});

test('the fire spell\'s own card does not repeat the card of what the area caught; its whole text is under More', () => {
  for (const id of ['fireball', 'burning-hands', 'fire-storm']) {
    const sp = CONTENT.spells[id], own = { n: 2, kind: 'manual', actor: 'w', name: sp.name, text: sp.text };
    const caught = (words) => ({ n: 1, kind: 'manual', actor: 'w', name: sp.name, text: `${sp.name}: ${words} The DM says whether it is flammable.` });
    const line = (cards) => leftLine(own, cardFacts(own, { entities: {} }), cards);
    const alone = line([own]);
    assert.match(alone.line, /flammable/, id);
    for (const words of ['Crate in the area has no burning state.', 'Crate, Statue in the area have no burning state.']) {
      const l = line([caught(words), own]);
      assert.equal(l.line, 'Anything else the fire should reach, such as an object not found yet.', id);
      assert.equal(l.more, sp.text, id);
    }
    assert.equal(line([{ ...caught('Crate in the area has no burning state.'), actor: 'x' }, own]).line, alone.line, 'another caster\'s');
  }
});
