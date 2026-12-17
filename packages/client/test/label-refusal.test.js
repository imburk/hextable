// #1907 (replay KT27): a refusal after a tap on a drawn name speaks of the name's creature, not of the body of another that stands behind it. Words only: where a tap goes is tilepick.js `takeName` and `nameOrBody` (#1881, settled),
// which this test also runs, so that a change to the words cannot change the place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { labelBehind, takeName, nameMay } from '../tilepick.js';

const here = dirname(fileURLToPath(import.meta.url));
// Two flyers over one hex, both out of reach: Sword 3's body is the one the ray met; Sword 2's name is drawn over it and the tap is inside that name.
const raw = { id: 'sw3', far: 20, hex: { q: 3, r: 1, z: 2 }, along: ['sw3'], named: [{ id: 'sw2', far: 21, exact: true }, { id: 'sw3', far: 20, exact: false }] };
const unreachable = () => false;

test('the refusal speaks of the creature whose name the tap was inside of, not of the body behind it', () => {
  assert.equal(labelBehind(raw, { tapped: 'sw3', self: 'hero', aim: unreachable }), 'sw2');
});
test('no label, a label the tap was only near, the body\'s own label or the hero\'s own: the refusal stands as it was', () => {
  assert.equal(labelBehind({ ...raw, named: [] }, { tapped: 'sw3', aim: unreachable }), null);
  assert.equal(labelBehind({ ...raw, named: [{ id: 'sw2', far: 21, exact: false }] }, { tapped: 'sw3', aim: unreachable }), null);
  assert.equal(labelBehind({ ...raw, named: [{ id: 'sw3', far: 20, exact: true }] }, { tapped: 'sw3', aim: unreachable }), null);
  assert.equal(labelBehind({ ...raw, named: [{ id: 'hero', far: 2, exact: true }] }, { tapped: 'sw3', self: 'hero', aim: unreachable }), null);
  assert.equal(labelBehind(null, {}), null);
  assert.equal(labelBehind({ ...raw, plane: true }, { tapped: 'sw3', aim: unreachable }), null);
});
test('a creature the action can be aimed at is not spoken of as out of reach, and one the app does not count (dead, a friend, hidden) is passed over', () => {
  assert.equal(labelBehind(raw, { tapped: 'sw3', aim: (id) => id === 'sw2' }), null);
  assert.equal(labelBehind({ ...raw, named: [{ id: 'dead', far: 5, exact: true }, { id: 'sw2', far: 21, exact: true }] }, { tapped: 'sw3', ok: (id) => id !== 'dead' }), 'sw2');
});
test('the nearest label the tap is inside of comes first', () => {
  const r = { ...raw, named: [{ id: 'a', far: 9, exact: true }, { id: 'b', far: 12, exact: true }] };
  assert.equal(labelBehind(r, { tapped: 'sw3' }), 'a');
});
test('where a tap goes is as it was: the name of a creature the action cannot be aimed at is not taken (#1881), so the body is the tap', () => {
  const may = (id) => nameMay(id, { self: 'hero', ids: ['sw3'] });
  const taken = takeName({ ...raw, named: [{ id: 'sw2', far: 21, exact: true }] }, (id) => ({ q: 0, r: 0, z: 0, id }), { may });
  assert.equal(taken.id, 'sw3');
  assert.equal(taken.byName, undefined);
});
test('app.js asks it only at a refusal and sends nothing from it', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  const fn = /function labelFoe\([\s\S]*?\n}\n/.exec(app)?.[0] ?? '';
  assert.ok(fn.includes('labelBehind(') && !/\bact\(/.test(fn), 'labelFoe only reads');
  assert.equal((app.match(/labelFoe\(e, raw0,/g) ?? []).length, 7, 'its definition and six refusals: attack, action, feature (two), spell (two)');
  assert.match(app, /const lf = labelFoe\(e, raw0, tapped\); if \(lf\) return refuseReach\(e, lf, strikeOf\(e, mode\.id\), strikeProbe\(e\)\); \}/);
});
