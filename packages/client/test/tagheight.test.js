// #2425: where a name tag and health bar hang over a creature (models.js `tagRise`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), client = join(here, '..'), tmp = mkdtempSync(join(tmpdir(), 'tag-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['models.js', 'three-build.js', 'floors.js']) cpSync(join(client, f), join(tmp, f));
cpSync(join(client, 'vendor/three'), join(tmp, 'vendor/three'), { recursive: true });
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
after(() => rmSync(tmp, { recursive: true, force: true }));
const { fit, modelTop, shapeTop, tagRise } = await import(pathToFileURL(join(tmp, 'models.js')).href);

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('a pawn, a marker and a game figure keep their tag where it was', () => {
  for (const k of [0.6, 1, 2]) for (const tilt of [0, 0.45, 0.9, 1.45]) close(tagRise({ k, tilt }), (1.95 - 1.05 * Math.min(1, tilt / 0.9)) * k);
});

test("a low pack model's tag comes down with it, not below the least height", () => {
  const snake = { w: 2, h: 0.4 }, top = modelTop(snake, fit(snake, 'medium'));
  assert.ok(tagRise({ top }) < tagRise({}));
  assert.ok(tagRise({ top }) > top);
  close(tagRise({ top: 0.05, k: 0.6 }), 0.6);
  assert.ok(tagRise({ top: modelTop(snake, fit(snake, 'medium'), 5) }) > tagRise({ top }));       // one the pack floats
});

test('a lying model is never named higher than it stood', () => {
  close(tagRise({ top: 0.2, tilt: 1.45 }), tagRise({ top: 0.2 }));
  close(tagRise({ top: 1.7, tilt: 1.45 }), 0.9);
});

test('a mount under a rider is named at its foot, lifted with the deck', () => {
  close(tagRise({ carry: true }), 0);
  close(tagRise({ carry: true, lift: 0.4, top: 1 }), 0.4);
  close(tagRise({ lift: 0.4 }), 2.35);
});

// #2446: a Large shape lower than a pawn of its size (a horse) hangs its tag by its own top.
test('#2446: a Large shape\'s tag is over its own top, never higher than a pawn\'s; a smaller one\'s is where it was', () => {
  const k = 1.7, horse = { pick: { h: 2.58 } };
  close(tagRise({ k, top: shapeTop(horse, k) }), 2.58 + 0.25);
  assert.ok(tagRise({ k, top: shapeTop(horse, k) }) < tagRise({ k }));
  close(tagRise({ k, top: shapeTop({ pick: { h: 1.9 * k } }, k) }), 1.95 * k);
  assert.equal(shapeTop({ pick: { h: 1.15 } }, 1), null);
  assert.equal(shapeTop(null, k), null);
});
