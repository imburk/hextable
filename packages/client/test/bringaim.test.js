// Who comes with a teleport (issue #1088): what the spell carries, who is offered, the taps and the words.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'bringaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { bringOf, whyNot, offers, toggled, bringWords, bringLabel } = await imp('bringaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { newGame } = await imp('shared/scenario.js');

test('Dimension Door and Teleport carry creatures; Misty Step does not', () => {
  assert.deepEqual(bringOf(SPELLS['dimension-door']), { count: 1, within: 5, size: null });
  assert.deepEqual(bringOf(SPELLS.teleport), { count: 8, within: 10, size: null });
  assert.equal(bringOf(SPELLS['misty-step']), null);
  assert.equal(bringOf(undefined), null);
});

test('the DM is offered its caster\'s side within reach, up and able to act; a player only what the player controls', () => {
  const S = newGame(), all = Object.values(S.entities), me = all.find((x) => x.side === 'party'), foe = all.find((x) => x.side !== 'party');
  const b = { count: 8, within: 10, size: null };
  const near = { ...me, id: 'n1', name: 'Near', pos: { ...me.pos, q: me.pos.q + 1 }, hp: 5, cond: {} };
  S.entities.n1 = near;
  assert.equal(whyNot(S, me, near, b, { dm: true }), '');
  assert.match(whyNot(S, me, near, b, { dm: false }), /only a creature you control/);
  assert.match(whyNot(S, me, foe, b, { dm: true }), /not willing/);
  assert.match(whyNot(S, me, { ...near, hp: 0 }, b, { dm: true }), /unconscious or incapacitated/);
  assert.match(whyNot(S, me, { ...near, cond: { paralyzed: true } }, b, { dm: true }), /incapacitated/);
  assert.match(whyNot(S, me, { ...near, pos: { ...me.pos, q: me.pos.q + 4 } }, b, { dm: true }), /within 10 ft/);
  assert.match(whyNot(S, me, me, b, { dm: true }), /without being named/);
  assert.match(whyNot(S, me, { ...near, size: 'huge' }, { ...b, size: 'large' }, { dm: true }), /too large/);
  const list = offers(S, me, b, { dm: true, ask: (id) => (id === 'n1' ? 'the engine says no' : '') });
  assert.equal(list.find((x) => x.id === 'n1').why, 'the engine says no');
  assert.ok(!list.some((x) => x.id === me.id));
});

test('taps: one place swaps, more places add and take off, and the last is refused', () => {
  assert.deepEqual(toggled([], 'a', 1), ['a']);
  assert.deepEqual(toggled(['a'], 'b', 1), ['b']);
  assert.deepEqual(toggled(['a'], 'a', 1), []);
  assert.deepEqual(toggled(['a'], 'b', 2), ['a', 'b']);
  assert.deepEqual(toggled(['a', 'b'], 'a', 2), ['b']);
  assert.deepEqual(toggled(['a', 'b'], 'c', 2), { full: true });
});

test('the words and the button', () => {
  const b = { count: 1, within: 5, size: null };
  assert.match(bringWords('Dimension Door', b, []), /Tap one creature within 5 ft to bring, then Bring nobody/);
  assert.match(bringWords('Teleport', { count: 8, within: 10 }, ['Tom']), /bringing Tom\. Tap up to 8 creatures within 10 ft to bring, then Done/);
  assert.match(bringWords('Dimension Door', b, [], { none: true }), /nobody within 5 ft can come/);
  assert.equal(bringLabel(0), 'Bring nobody');
  assert.equal(bringLabel(2), 'Done');
});
