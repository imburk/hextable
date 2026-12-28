// #2270 (#2029 items 7 and 12): the updates that wait for this screen's dice (dicewait.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDiceWait, aimSpent } from '../dicewait.js';

const later = () => new Promise((r) => setImmediate(r));
// Throws that end only when told to, as in a tab where no frame is drawn.
function rig() {
  const log = [], ends = [];
  const DW = createDiceWait({ idle: () => Promise.resolve(), flush: () => log.push('flush'), end: () => { log.push('end'); ends.shift()?.(); } });
  const add = (n, dice = true) => DW.add(dice ? () => new Promise((done) => { log.push(`throw ${n}`); ends.push(done); }) : null, () => log.push(`show ${n}`));
  return { DW, add, log, ends };
}

test('(7) updates wait for their dice in order, one without dice behind one with', async () => {
  const r = rig();
  r.add(1); r.add(2, false); r.add(3);
  assert.equal(r.DW.waiting, 3);
  await later();
  assert.deepEqual(r.log, ['throw 1']);
  r.ends.shift()(); await later();
  assert.deepEqual(r.log, ['throw 1', 'show 1', 'show 2', 'throw 3']);
  r.ends.shift()(); await later();
  assert.equal(r.DW.waiting, 0);
  assert.equal(r.log.at(-1), 'show 3');
});

test('(7) back from a hidden tab or a lost link: what waited is shown at once, in order, with no more dice', async () => {
  const r = rig();
  for (const n of [1, 2, 3, 4]) r.add(n);
  await later();
  r.DW.shed(); await later();
  assert.equal(r.DW.waiting, 0);
  assert.deepEqual(r.log.filter((x) => !['flush', 'end'].includes(x)), ['throw 1', 'show 1', 'show 2', 'show 3', 'show 4']);
  assert.equal(r.log[r.log.lastIndexOf('show 4') + 1], 'flush', 'the last one plays no beats either');
  r.log.length = 0;
  r.add(5); await later();
  assert.deepEqual(r.log, ['throw 5'], 'what comes afterwards has its dice again');
});

test('(12) a confirmed spell is done once its answer arrives; an attack and an unsent aim are kept', () => {
  assert.equal(aimSpent({ kind: 'spell', id: 'sacred-flame' }, Date.now()), true);
  assert.equal(aimSpent({ kind: 'spell', id: 'sacred-flame' }, 0), false);
  assert.equal(aimSpent({ kind: 'attack' }, Date.now()), false);
});
