// The DM's model panel and the cap on drawn models (docs/specs/model-packs.md, Decision 5 and stage M2b): the pure parts. The page itself is `SMOKE_ONLY=models npm run smoke`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedWords, summaryOf, detailsOf, failWords, progressWords, sizeWords } from '../modelpanel.js';
import { chooseModelled, modelCap, shadowLevels, MODEL_CAP } from '../governor.js';

const report = { ok: true, name: 'Bestiary', version: 2, kept: ['a', 'b', 'c'], leftOut: [{ id: 'd', file: 'd.glb', why: ['Picture 0 is a separate file', 'second'] }], heavy: [{ id: 'a', file: 'a.glb', why: ['It has 9,000 triangles'] }], unnamed: ['x.glb'] };

test('the report says in plain words how many models will load, what was left out and why, and what is heavy', () => {
  assert.equal(summaryOf(report), 'Bestiary (version 2): 3 models will load, 1 left out, 1 heavy.');
  assert.equal(summaryOf({ name: 'P', version: 1, kept: ['a'], leftOut: [], heavy: [] }), 'P (version 1): 1 model will load.');
  assert.match(summaryOf(null), /No model pack is loaded/);
  const d = detailsOf(report);
  assert.deepEqual(d.leftOut, ['d (d.glb) was left out: Picture 0 is a separate file. (1 more reason)']);
  assert.deepEqual(d.heavy, ['a (a.glb) is heavy but loads: It has 9,000 triangles.']);
  assert.deepEqual(d.unnamed, ['x.glb is in the zip but no model uses it.']);
  assert.deepEqual(detailsOf(null), { leftOut: [], heavy: [], unnamed: [] });
});

test('a long list is cut after eight lines and says how many more', () => {
  const many = { ...report, leftOut: Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, file: `m${i}.glb`, why: ['bad'] })) };
  const l = detailsOf(many).leftOut;
  assert.equal(l.length, 9);
  assert.equal(l[8], 'and 22 more.');
});

test('a refusal is said in the store\'s own words, and the progress and sizes are words too', () => {
  assert.deepEqual(failWords({ problems: ['zip: the file has no models.json; it is not a model pack.'] }), ['zip: the file has no models.json; it is not a model pack.']);
  assert.deepEqual(failWords({ problems: [] }), ['The pack could not be loaded.']);
  assert.equal(progressWords(null), 'Reading the zip');
  assert.equal(progressWords({ done: 1, name: 'wolf.glb' }), 'Checked 1 file, now wolf.glb');
  assert.equal(progressWords({ done: 5, name: '' }), 'Checked 5 files');
  assert.equal(sizeWords(2097152), '2 MB');
});

test('the cap is 12 on a phone and 40 elsewhere, and the governor\'s last step halves it', () => {
  assert.deepEqual(MODEL_CAP, { phone: 12, desktop: 40 });
  assert.equal(modelCap(true), 12); assert.equal(modelCap(false), 40);
  assert.equal(modelCap(true, { half: true }), 6); assert.equal(modelCap(false, { half: true }), 20);
  const plain = shadowLevels(2, { phone: true }).levels, halved = shadowLevels(2, { phone: true, half: true });
  assert.equal(halved.levels.length, plain.length + 1, 'one more step, and only on request');
  assert.deepEqual(halved.levels.slice(0, -1), plain);
  assert.deepEqual(halved.levels.at(-1), { ratio: 1, shadows: false, half: true }, 'under the lowest pixel ratio');
  assert.equal(shadowLevels(2, { shadows: 'on', half: true }).levels.at(-1).shadows, true, 'a player who asked for shadows keeps them');
});

test('the nearest creatures get the models, never more than the cap, and one at the edge does not flicker', () => {
  const ring = (n) => Array.from({ length: n }, (_, i) => ({ id: `c${String(i).padStart(2, '0')}`, dist: 1 + i }));
  const few = chooseModelled(ring(5), 12);
  assert.equal(few.size, 5, 'under the cap everybody');
  const sel = chooseModelled(ring(30), 12);
  assert.equal(sel.size, 12);
  assert.ok([...sel].every((id) => Number(id.slice(1)) < 12), 'the twelve nearest');
  // the 12th and 13th creatures trade places by a hair each turn of the camera: the one that has the model keeps it
  const at = (a, b) => [...ring(11), { id: 'edgeA', dist: a }, { id: 'edgeB', dist: b }, ...ring(30).slice(13).map((x) => ({ ...x, id: `z${x.id}` }))];
  let held = chooseModelled(at(12.0, 12.2), 12);
  assert.ok(held.has('edgeA') && !held.has('edgeB'));
  for (const [a, b] of [[12.3, 12.1], [12.2, 12.0], [12.4, 12.3], [12.1, 12.05]]) {
    held = chooseModelled(at(a, b), 12, held);
    assert.ok(held.has('edgeA') && !held.has('edgeB'), `${a} ${b}: no flicker`);
    assert.equal(held.size, 12);
  }
  held = chooseModelled(at(15, 9), 12, held);
  assert.ok(held.has('edgeB') && !held.has('edgeA'), 'a clearly nearer one takes the place');
  assert.equal(chooseModelled(ring(30), 0).size, 0);
});

test('a saved table\'s pack is said in one line: nothing for the same pack, a note for none, another edition or another pack', () => {
  const saved = { id: 'bestiary', name: 'Bestiary', version: 2, hash: 'a'.repeat(64) };
  assert.equal(savedWords(null, null), '');
  assert.equal(savedWords({ ...saved, hash: undefined }, null), '');
  assert.equal(savedWords(saved, { id: 'bestiary', name: 'Bestiary', version: 2, hash: 'a'.repeat(64) }), '', 'the same hash needs no word');
  assert.equal(savedWords(saved, null), 'Saved with Bestiary (version 2). Load it to see its models.');
  assert.equal(savedWords(saved, { id: 'bestiary', name: 'Bestiary', version: 3, hash: 'b'.repeat(64) }), 'Saved with Bestiary (version 2). This device has another edition of it, Bestiary (version 3). Load the saved one to see its models.');
  assert.equal(savedWords(saved, { id: 'other', name: 'Zoo', version: 1, hash: 'c'.repeat(64) }), 'Saved with Bestiary (version 2). This device has another pack, Zoo (version 1). Load the saved one to see its models.');
  assert.match(savedWords({ ...saved, name: '<b>x</b>' }, null), /^Saved with <b>x<\/b> /, 'names stay text; the panel sets textContent');
});

test('#2418: the creature whose turn it is and the living heroes are the last to lose their models, however far from the camera', async () => {
  const { modelRank } = await import('../governor.js');
  const S = { encounter: { turn: 0, order: [{ id: 'far' }] } };
  const es = [{ id: 'far', kind: 'monster', d: 40 }, { id: 'hero', kind: 'pc', d: 30 }, { id: 'fallen', kind: 'pc', dead: true, d: 1 }, { id: 'near', kind: 'monster', d: 2 }, { id: 'nearer', kind: 'monster', d: 1 }];
  const items = es.map((e) => ({ id: e.id, dist: e.d, rank: modelRank(S, e) }));
  assert.deepEqual([...chooseModelled(items, 2, new Set(['near', 'nearer']))].sort(), ['far', 'hero']);
  assert.deepEqual([...chooseModelled(items, 3)].sort(), ['far', 'hero', 'fallen'].sort());
  assert.equal(modelRank({ encounter: { between: true, turn: 0, order: [{ id: 'far' }] } }, es[0]), 2);
});
