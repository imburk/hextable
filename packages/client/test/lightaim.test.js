// Light on an object (issue #1541, DEBT T300 (1)): which map objects the cast is offered, what a tap and the sheet's list mean, the words, and the argument the cast carries.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'lightaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { isLightAim, lightable, lightObjects, lightPick, lightOptions, lightArg, lightWords, itemAim, SELF, spotObjects, spotOptions, POINT } = await imp('lightaim.js');
const { objectAt } = await imp('objectaim.js');
const { SPELLS } = await imp('shared/content/index.js');
const { newGame } = await imp('shared/scenario.js');

// Light with the step the engine reads (`object: true`, rules-expansion.md "Build notes: Light on an object", #1536). A copy, so that the test says what it relies on whichever tree it runs in.
const real = SPELLS.light;
const LIGHT = { ...real, def: { ...real.def, effects: real.def.effects.map((st) => (st.light ? { ...st, object: true } : st)) } };
const PLAIN = { ...real, def: { ...real.def, effects: real.def.effects.map(({ object, ...st }) => st) } };
// A PC in the valley with objects set a given number of hexes east of it.
function world(objs) {
  const s = newGame(7), e = Object.values(s.entities).find((x) => x.kind === 'pc'), level = s.map.levels[0];
  const at = (n) => ({ q: e.pos.q + n, r: e.pos.r });
  s.map.objects = objs.map(([id, def, n, state, extra]) => ({ id, def, level: level.id, at: at(n), state, ...extra }));
  for (const o of s.map.objects) level.tiles[`${o.at.q},${o.at.r}`] ??= { t: 'grass', h: 0 };
  return { s, e, at };
}

test('only a spell whose Light step takes an object is aimed at one', () => {
  assert.ok(isLightAim(LIGHT));
  assert.ok(!isLightAim(PLAIN), 'a Light without the step names no object');
  assert.ok(!isLightAim(SPELLS['fire-bolt']));
  assert.ok(!isLightAim(undefined));
  const { s, e } = world([['c', 'chest', 1, 'locked']]);
  assert.deepEqual(lightObjects(s, e, PLAIN), []);
  assert.deepEqual(lightObjects(s, e, SPELLS['fire-bolt']), []);
});

test('the objects within a Touch of the caster are offered, nearest first; farther ones are not', () => {
  const { s, e } = world([['far', 'chest', 3, 'locked'], ['lever', 'lever', 1, 'off'], ['door', 'door-wooden', 1, 'closed']]);
  const got = lightObjects(s, e, LIGHT);
  assert.ok(got.length >= 1 && got.every((o) => o.feet <= 5), JSON.stringify(got));
  assert.ok(got.some((o) => o.id === 'lever'), 'any placed object, not only those with a lock');
  assert.ok(!got.some((o) => o.id === 'far'), 'a chest 15 ft away is beyond Touch');
  assert.deepEqual(got.map((o) => o.feet), [...got.map((o) => o.feet)].sort((a, b) => a - b));
  for (const o of got) { assert.ok(o.name && o.state && o.hexes.length && o.near); }
});

test('an object that is worn or carried, a pile, a glyph, a portal or a huge thing is not offered; a large one is', () => {
  const { s, e } = world([
    ['ok', 'chest', 1, 'locked'], ['held', 'chest', 1, 'locked', { held: e0() }], ['pile', 'pile', 1, 'open'],
    ['glyph', 'chest', 1, 'locked', { glyph: { on: 'enter' } }], ['portal', 'chest', 1, 'locked', { portal: { to: 'x' } }],
    ['huge', 'chest', 1, 'locked', { size: 'huge' }], ['large', 'chest', 1, 'locked', { size: 'large' }], ['tiny', 'chest', 1, 'locked', { size: 'tiny' }]]);
  const ids = lightObjects(s, e, LIGHT).map((o) => o.id).sort();
  assert.deepEqual(ids, ['large', 'ok', 'tiny']);
  for (const o of s.map.objects) assert.equal(lightable(o), ['ok', 'large', 'tiny'].includes(o.id), o.id);
});
function e0() { return 'someone'; }

test('nothing is offered to a blinded caster; the list is read from the map the player was sent', () => {
  const { s, e } = world([['seen', 'chest', 1, 'locked'], ['secret', 'chest', 1, 'locked']]);
  assert.equal(lightObjects(s, e, LIGHT).length, 2);
  s.map.objects = s.map.objects.filter((o) => o.id !== 'secret');       // the table did not send it
  assert.deepEqual(lightObjects(s, e, LIGHT).map((o) => o.id), ['seen']);
  e.cond = { ...e.cond, blinded: true };
  assert.deepEqual(lightObjects(s, e, LIGHT), []);
});

test('the list begins with yourself, marks the choice, and a choice that is not offered falls back to yourself', () => {
  const { s, e } = world([['a', 'chest', 1, 'locked'], ['b', 'lever', 1, 'off']]);
  const offers = lightObjects(s, e, LIGHT);
  let opts = lightOptions(offers, null);
  assert.deepEqual(opts.map((o) => o.value), [SELF, ...offers.map((o) => o.id)]);
  assert.deepEqual(opts.map((o) => o.on), [true, false, false], 'with no choice the light is on the caster, as before');
  assert.ok(opts.every((o) => o.why === ''));
  opts = lightOptions(offers, 'b');
  assert.deepEqual(opts.map((o) => o.on), [false, ...offers.map((o) => o.id === 'b')]);
  assert.equal(lightPick(offers, 'b'), 'b');
  assert.equal(lightPick(offers, 'gone'), SELF); assert.equal(lightPick(offers, null), SELF); assert.equal(lightPick([], 'b'), SELF);
  assert.deepEqual(lightOptions(offers, 'gone').map((o) => o.on), [true, false, false]);
});

test('the cast carries the object chosen, and nothing for the caster', () => {
  const { s, e } = world([['a', 'chest', 1, 'locked']]);
  const offers = lightObjects(s, e, LIGHT);
  assert.deepEqual(lightArg(offers, 'a'), { object: 'a' });
  assert.deepEqual(lightArg(offers, null), {});
  assert.deepEqual(lightArg(offers, SELF), {});
  assert.deepEqual(lightArg(offers, 'out-of-reach'), {}, 'an object that left the offer is not sent');
  assert.deepEqual(lightArg([], 'a'), {});
});

test('a tap on the map names an offered object (objectaim.js objectAt); the words follow the choice', () => {
  const { s, e, at } = world([['a', 'chest', 1, 'locked']]);
  const offers = lightObjects(s, e, LIGHT);
  assert.equal(objectAt(s, offers, at(1)), 'a');
  assert.equal(objectAt(s, offers, at(4)), null);
  assert.match(lightWords('Light', offers, null), /on yourself.*the lit object to light it instead/);
  assert.match(lightWords('Light', [...offers, { ...offers[0], id: 'z' }], null), /a lit object to light it instead/);
  assert.match(lightWords('Light', offers, 'a'), /on the chest \(locked, 5 ft\)\. Tap it again for yourself/);
});

test("an item's cast names its object as `cast: { object }` (#1560): `object` beside `item` is a map object's own use", () => {
  assert.deepEqual(itemAim({ object: 'c' }), { cast: { object: 'c' } });
  assert.deepEqual(itemAim({ object: 'c', choice: 'x' }), { choice: 'x', cast: { object: 'c' } });
  assert.deepEqual(itemAim({}), {}, 'on the caster: nothing is added');
  assert.deepEqual(itemAim(lightArg([{ id: 'c' }], SELF)), {});
  assert.deepEqual(itemAim(lightArg([{ id: 'c' }], 'c')), { cast: { object: 'c' } });
});

test('Darkness and Daylight are offered loose objects of any size within their reach, and a point first', () => {
  const { s, e } = world([['huge', 'chest', 3, 'locked', { size: 'huge' }], ['held', 'chest', 1, 'locked', { held: true }]]);
  const got = spotObjects(s, e, SPELLS.darkness);
  assert.deepEqual(got.map((o) => o.id), ['huge']);
  assert.deepEqual(spotObjects(s, e, SPELLS['fire-bolt']), []);
  assert.deepEqual(spotOptions(got, null).map((o) => [o.value, o.on]), [[POINT, true], ['huge', false]]);
  assert.deepEqual(spotOptions(got, 'huge').map((o) => o.on), [false, true]);
});
