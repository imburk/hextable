// Inscribing a glyph from the spell sheet (issue #958): the taps, what the cast carries, the choices, and the engine's own answer on a copy.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'glyphaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const G_ = await imp('glyphaim.js');
const { isGlyphSpell, holdsSpell, glyphTap, glyphMost, closableAt, glyphArgs, glyphKeys, glyphPreview, glyphWords, goesOffWords, onOptions, feetOptions, whoOptions, typeOptions, toggleType, storable, storedOptions, storedSlots, storedSlotOptions } = G_;
const { SPELLS } = await imp('shared/content/index.js');
const { apply } = await imp('shared/engine.js');
const { gridOf } = await imp('shared/grid.js');
const { newGame } = await imp('shared/scenario.js');
const { objectDef } = await imp('shared/walls.js');

const DM = { role: 'dm', userId: 'dm' };
function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', 3, 0], ['rogue', -4, 4], ['cleric', -3, 3]]) assert.ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM).ok);
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3, 3: 3, 4: 1 }, slotsMax: { 1: 4, 2: 3, 3: 3, 4: 1 } });
  s.entities.wizard.spells.push('glyph-of-warding', 'fireball', 'misty-step');
  return s;
}
const run = (copy, a) => apply(copy, a, DM);

test('only a spell with a glyph step inscribes one; the rune can hold a spell', () => {
  assert.ok(isGlyphSpell(SPELLS['glyph-of-warding']));
  assert.ok(holdsSpell(SPELLS['glyph-of-warding']));
  for (const id of ['fireball', 'knock', 'wall-of-fire']) assert.ok(!isGlyphSpell(SPELLS[id]), id);
  assert.ok(!isGlyphSpell(undefined));
});

test('taps: the first is the cell, a touching cell is added or taken off, the first clears, a far cell starts again', () => {
  const G = gridOf(newGame(5).map);
  let c = glyphTap([], { q: 1, r: 0 }, G).cells;
  assert.deepEqual(c, [{ q: 1, r: 0 }]);
  c = glyphTap(c, { q: 1, r: -1 }, G).cells;
  c = glyphTap(c, { q: 2, r: -1 }, G).cells;
  assert.deepEqual(c.map((h) => `${h.q},${h.r}`), ['1,0', '1,-1', '2,-1']);
  c = glyphTap(c, { q: 1, r: -1 }, G).cells;
  assert.deepEqual(c.map((h) => `${h.q},${h.r}`), ['1,0', '2,-1']);
  assert.deepEqual(glyphTap(c, { q: 6, r: 6 }, G).cells, [{ q: 6, r: 6 }]);
  assert.deepEqual(glyphTap(c, { q: 1, r: 0 }, G).cells, []);
});

test('a glyph covers seven cells at most; the eighth tap says so and changes nothing', () => {
  const G = gridOf(newGame(5).map);
  let c = [{ q: 0, r: 0 }];
  for (const [q, r] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) c = glyphTap(c, { q, r }, G).cells;
  assert.equal(c.length, glyphMost(G));
  assert.equal(glyphMost(G), 7);
  const r = glyphTap(c, { q: 1, r: 1 }, G);   // (1,1) is not touching the first, so it starts again; a touching one is refused below
  assert.deepEqual(r.cells, [{ q: 1, r: 1 }]);
  const full = glyphTap([...c], { q: 0, r: 1 }, G);
  assert.equal(full.cells.length, 6, 'a cell already in is taken off');
});

test('on squares a glyph is a block of two by two', () => {
  const G = { kind: 'square', dist: (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r)) };
  assert.equal(glyphMost(G), 4);
  let c = [{ q: 0, r: 0 }];
  c = glyphTap(c, { q: 1, r: 0 }, G).cells; c = glyphTap(c, { q: 0, r: 1 }, G).cells; c = glyphTap(c, { q: 1, r: 1 }, G).cells;
  assert.equal(c.length, 4);
  assert.match(glyphTap(c, { q: 0, r: -1 }, G).why, /4 cells/);
  const three = [{ q: 0, r: 0 }, { q: 1, r: 0 }];
  const wide = glyphTap(three, { q: -1, r: 0 }, G);
  assert.deepEqual(wide.cells, three);
  assert.match(wide.why, /two by two/);
});

test('a closable container is found by its cell; one that stays open, or a plain cell, is not', () => {
  const objects = [{ id: 'c1', def: 'chest', at: { q: 2, r: 0 }, state: 'closed' }, { id: 'p1', def: 'hidden-pit', at: { q: 1, r: 1 }, state: 'found' }];
  assert.equal(closableAt(objects, { q: 2, r: 0 }, objectDef)?.id, 'c1');
  assert.equal(closableAt(objects, { q: 1, r: 1 }, objectDef), null);
  assert.equal(closableAt(objects, { q: 0, r: 0 }, objectDef), null);
  assert.equal(closableAt(objects, null, objectDef), null);
});

test('the cast carries the first cell as `at`, the rest as `cells`, and no default', () => {
  assert.equal(glyphArgs({ cells: [] }), null);
  assert.deepEqual(glyphArgs({ cells: [{ q: 1, r: 0 }], on: 'enter', who: 'any', types: [] }), { at: { q: 1, r: 0 } });
  assert.deepEqual(glyphArgs({ cells: [{ q: 1, r: 0 }, { q: 2, r: -1 }], on: 'near', feet: 15, who: 'foes', types: ['undead', 'fiend'] }),
    { at: { q: 1, r: 0 }, cells: [{ q: 2, r: -1 }], on: 'near', feet: 15, who: 'foes', types: ['fiend', 'undead'] });
  assert.deepEqual(glyphArgs({ cells: [], within: 'c1', on: 'near', feet: 10 }), { within: 'c1' }, 'a container goes off when opened: no `on`, no `feet`');
  assert.deepEqual(glyphArgs({ cells: [{ q: 1, r: 0 }], stored: 'fireball', storedSlot: 4 }), { at: { q: 1, r: 0 }, stored: 'fireball', storedSlot: 4 });
  assert.deepEqual(glyphArgs({ cells: [{ q: 1, r: 0 }], stored: 'fireball', storedSlot: 4 }, false), { at: { q: 1, r: 0 } });
});

test('the cells lit are the cells chosen, or the container\'s own', () => {
  assert.deepEqual(glyphKeys({ cells: [{ q: 1, r: 0 }, { q: 2, r: -1 }] }, []), ['1,0', '2,-1']);
  assert.deepEqual(glyphKeys({ within: 'c1' }, [{ id: 'c1', at: { q: 3, r: 3 } }]), ['3,3']);
  assert.deepEqual(glyphKeys({ within: 'gone' }, []), []);
});

test('the preview is the engine\'s answer on a copy: what it would take, and its words for what it would not; the state is untouched', () => {
  const s = field(), before = JSON.stringify(s);
  const ok = glyphPreview(s, { type: 'cast', actor: 'wizard', spell: 'glyph-of-warding', slot: 3, choice: 'fire', at: { q: 1, r: 0 }, cells: [{ q: 1, r: -1 }] }, run);
  assert.equal(ok.ok, true);
  assert.ok(ok.told.some((t) => /inscribed on 2 cells/.test(t)));
  const far = glyphPreview(s, { type: 'cast', actor: 'wizard', spell: 'glyph-of-warding', slot: 3, choice: 'fire', at: { q: 5, r: 0 } }, run);
  assert.equal(far.ok, false);
  assert.match(far.why, /out of reach/);
  const apart = glyphPreview(s, { type: 'cast', actor: 'wizard', spell: 'glyph-of-warding', slot: 3, choice: 'fire', at: { q: 1, r: 0 }, cells: [{ q: -1, r: 0 }] }, run);
  assert.equal(apart.ok, false);
  assert.match(apart.why, /touch the first/);
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(glyphPreview(null, {}, run), { ok: null });
  assert.deepEqual(glyphPreview(s, { type: 'cast' }, () => { throw new Error('no dice'); }), { ok: null });
});

test('the words: what to tap, what is chosen, and the engine\'s refusal', () => {
  assert.match(glyphWords('Glyph of Warding', { cells: [] }, { ok: null }), /tap the cell .* chest/);
  assert.match(glyphWords('Glyph of Warding', { cells: [{ q: 1, r: 0 }] }, { ok: true }), /1 cell, goes off when a creature steps onto it/);
  assert.match(glyphWords('Glyph of Warding', { cells: [{ q: 1, r: 0 }, { q: 1, r: -1 }], on: 'near', feet: 15 }, { ok: true }), /2 cells, goes off when a creature comes within 15 ft/);
  assert.match(glyphWords('Glyph of Warding', { within: 'c1', cells: [] }, { ok: true }), /within the container/);
  assert.equal(glyphWords('Glyph of Warding', { cells: [{ q: 9, r: 0 }] }, { ok: false, why: 'That is out of reach.' }), 'Glyph of Warding: That is out of reach.');
  assert.equal(goesOffWords({ on: 'near' }), 'when a creature comes within 5 ft');
});

test('the sheet\'s options mark what is chosen', () => {
  assert.deepEqual(onOptions({ on: 'near' }).map((o) => [o.value, o.on]), [['enter', false], ['near', true]]);
  assert.deepEqual(feetOptions({ feet: 20 }).filter((o) => o.on).map((o) => o.value), ['20']);
  assert.deepEqual(feetOptions({}).filter((o) => o.on).map((o) => o.value), ['5']);
  assert.deepEqual(whoOptions({ who: 'foes' }).map((o) => [o.value, o.on]), [['any', false], ['foes', true]]);
  assert.equal(typeOptions({ types: ['undead'] }).filter((o) => o.on).map((o) => o.value).join(), 'undead');
  assert.deepEqual(toggleType(['undead'], 'fiend'), ['undead', 'fiend']);
  assert.deepEqual(toggleType(['undead', 'fiend'], 'undead'), ['fiend']);
});

test('a Spell Glyph holds a known spell of level 1 to 3, no higher than the slot, aimed at a creature or an area; its slot is one still left', () => {
  const wiz = { spells: ['fireball', 'misty-step', 'glyph-of-warding', 'fire-bolt', 'shield', 'cure-wounds', 'lightning-bolt'], slots: { 1: 0, 2: 3, 3: 1, 4: 0 } };
  const ids = (slot) => storable(wiz, SPELLS, slot).map((x) => x.id);
  assert.ok(ids(3).includes('fireball'));
  assert.ok(!ids(3).includes('misty-step'), 'on the caster');
  assert.ok(!ids(3).includes('glyph-of-warding'), 'a level 3 spell is allowed, but this one targets the caster');
  assert.ok(!ids(3).includes('fire-bolt'), 'a cantrip');
  assert.ok(!ids(2).includes('fireball'), 'higher than the slot');
  assert.deepEqual(storedSlots(wiz, 3, 3), [], 'the glyph\'s own slot was the only one');
  assert.deepEqual(storedSlots({ ...wiz, slots: { 3: 2, 4: 1 } }, 3, 3), [3, 4]);
  assert.deepEqual(storedOptions([{ id: 'fireball', name: 'Fireball', level: 3 }], 'fireball').map((o) => [o.value, o.on]), [['none', false], ['fireball', true]]);
  assert.deepEqual(storedSlotOptions([3, 4], 4).map((o) => [o.value, o.on]), [['3', false], ['4', true]]);
});
