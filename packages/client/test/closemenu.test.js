// #1885: the smoke helper `closeMenu` folds the arc with a tap on the die, a toggle. If the arc folds by itself between its look and its tap, the tap opens it again;
// `foldArc` looks again and taps again instead of waiting for ever. Driven here with a fake die.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldArc } from '../../../scripts/smoke/lib.mjs';

const die = (up, onTap) => {
  const s = { up, taps: 0 };
  return { s, look: async () => ({ arc: s.up }), tap: async () => { s.taps++; onTap?.(s); s.up = !s.up; },
    gone: async () => { if (s.up) throw new Error('still up'); } };
};

test('an arc that stays up is folded by one tap', async () => {
  const d = die(true);
  assert.equal(await foldArc(d), true);
  assert.equal(d.s.taps, 1);
});

test('an arc that is not up is left alone', async () => {
  const d = die(false);
  assert.equal(await foldArc(d), false);
  assert.equal(d.s.taps, 0);
});

test('an arc that folds between the look and the tap is not left open by the tap', async () => {
  const d = die(true, (s) => { if (s.taps === 1) s.up = false; });        // it folds by itself just before the first tap lands: the tap opens it
  assert.equal(await foldArc(d), true);
  assert.equal(d.s.taps, 2);
  assert.equal(d.s.up, false);
});

test('an arc that will not fold fails with what each look saw', async () => {
  const d = { look: async () => ({ arc: true }), tap: async () => {}, gone: async () => { throw new Error('up'); } };
  await assert.rejects(foldArc(d, 3), /after 3 taps.*true, true, true/);
});
