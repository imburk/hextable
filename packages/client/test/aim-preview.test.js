// The aim preview names what the cast hits (#1707): an area's catch is the engine's own `aimArea(...).targets`, never a filter on columns (`areaCaught` in app.js, read out of its source: app.js cannot be imported).
// Found by a playthrough: Ice Storm aimed at a flyer's cell listed all five heroes below it, and the cast hit only the flyer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newGame } from '../../rules/src/scenario.js';
import { aimArea, areaHexes } from '../../rules/src/engine.js';
import { SPELLS } from '../../rules/src/content/index.js';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../app.js'), 'utf8');
const line = src.split('\n').find((l) => l.startsWith('const areaCaught =')) ?? assert.fail('app.js has no "const areaCaught ="');
const areaCaught = new Function(`${line}\nreturn areaCaught;`)();
const ids = (xs) => xs.map((x) => x.id).sort();

// A party on the ground at one spot, a flyer (m1) five feet above them, everyone else far away.
function scene() {
  const s = newGame(1), b = { q: -8, r: 3 }, put = (id, q, r, z) => { s.entities[id].pos = { q, r, z }; };
  put('wizard', b.q, b.r, 0); put('fighter', b.q + 2, b.r, 0); put('rogue', b.q + 3, b.r, 0); put('cleric', b.q + 2, b.r + 1, 0); put('m1', b.q + 3, b.r, 5);
  for (const id of ['m2', 'm3', 'm4', 'm5', 'm6']) put(id, b.q + 20, b.r + 20, 0);
  return { s, b, caster: s.entities.wizard };
}
const preview = (s, caster, id, at) => areaCaught(aimArea, s, caster, SPELLS[id], at);

test('a cylinder centred on the flyer lists the flyer alone, as the cast hits it; on the ground it lists the group', () => {
  const { s, b, caster } = scene(), sp = SPELLS['ice-storm'];
  const up = preview(s, caster, 'ice-storm', { q: b.q + 3, r: b.r, z: 5 });
  assert.deepEqual(ids(up), ['m1']);
  assert.deepEqual(ids(up), ids(aimArea(s, caster, sp.name, sp.area, sp.range, { q: b.q + 3, r: b.r, z: 5 }).targets));
  const down = preview(s, caster, 'ice-storm', { q: b.q + 3, r: b.r, z: 0 });
  assert.ok(['fighter', 'rogue', 'cleric', 'm1'].every((id) => ids(down).includes(id)), ids(down).join());
  // the old filter (every creature in the area's columns) would have listed the heroes under the flyer's cell too
  const cols = areaHexes(s, caster, sp, { q: b.q + 3, r: b.r, z: 5 }).map((h) => `${h.q},${h.r}`);
  const old = Object.values(s.entities).filter((x) => !x.dead && cols.includes(`${x.pos.q},${x.pos.r}`));
  assert.ok(old.length > up.length, 'the column filter over-listed');
});

test('a cone lists what the engine says it catches, at either height of the aim', () => {
  const { s, b, caster } = scene(), sp = SPELLS['cone-of-cold'];
  for (const z of [0, 5]) {
    const at = { q: b.q + 3, r: b.r, z };
    assert.deepEqual(ids(preview(s, caster, 'cone-of-cold', at)), ids(aimArea(s, caster, sp.name, sp.area, sp.range, at).targets), `z ${z}`);
  }
  assert.ok(ids(preview(s, caster, 'cone-of-cold', { q: b.q + 3, r: b.r, z: 5 })).includes('m1'), 'the flyer is in the cone');
});

test('a lay the engine refuses catches nobody', () => {
  const { s, caster } = scene();
  assert.deepEqual(preview(s, caster, 'ice-storm', { q: 999, r: 999, z: 0 }), []);
});

test('app.js asks the engine, and no longer filters columns, for a plain area', () => {
  assert.match(src, /areaCaught\(aimArea, S, e, sp, mode\.aim/);
  assert.ok(!/filter\(\(x\) => !x\.dead && hl\.area\.includes\(cellCol\(x\.pos\)\)\)/.test(src.split('\n').filter((l) => l.includes('const caught = cubeSt')).join('')));
});
