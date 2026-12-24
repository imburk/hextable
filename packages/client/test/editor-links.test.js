// The map editor's links (#1588, DEBT T327): a link that sets another object off (`fires`) and the ways of opening this one that do it (`uses`).
// The form offers only what map.js's linter takes, and what it builds passes `lintMap`. The helpers are editor.js's own, loaded as the browser loads them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'editorlinks-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['editor.js', 'shopareas.js', 'symbols.js', 'esc.js']) cpSync(join(here, '..', f), join(tmp, f));
after(() => rmSync(tmp, { recursive: true, force: true }));
const { canFire, toolUses, linkLine, buildLink } = await import(pathToFileURL(join(tmp, 'editor.js')));
const { CONTENT } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
const { newMap, lintMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')));

const K = (id) => CONTENT.objects[id];
// A locked chest with a Poisoned Needle on the next hex, as the editor's form would leave them.
const mapWith = (links) => {
  const tiles = { '0,0': { t: 'stone' }, '1,0': { t: 'stone' } };
  return newMap({
    levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }],
    objects: [
      { id: 'o1', def: 'chest', level: 'ground', at: { q: 0, r: 0 }, state: 'locked', ...(links ? { links } : {}) },
      { id: 'o2', def: 'poisoned-needle', level: 'ground', at: { q: 1, r: 0 }, state: 'hidden' },
    ],
  });
};

test('"sets it off" is offered only for a state the other object goes off into', () => {
  assert.equal(canFire(K('poisoned-needle'), 'sprung'), true);       // its Open the lock use leads there
  for (const s of ['hidden', 'found', 'safe']) assert.equal(canFire(K('poisoned-needle'), s), false, s);
  assert.equal(canFire(K('chest'), 'open'), false);                  // an ordinary use has a check or a key: it is not a firing
  assert.equal(Object.keys(K('chest').states).some((s) => canFire(K('chest'), s)), false);
  // a trap with a trigger that has steps is offered too: a dart trap goes off into its trigger's state
  const trap = Object.values(CONTENT.objects).find((d) => (d.triggers ?? []).some((t) => t.effects && t.to));
  assert.ok(trap, 'the pack has a trap with a trigger');
  assert.equal(canFire(trap, trap.triggers.find((t) => t.effects && t.to).to), true);
});

test('"only when opened with a tool" names the uses the linter allows: a tool, never the key, and leading to the state followed', () => {
  assert.deepEqual(toolUses(K('chest'), 'closed').map((u) => u.id), ['pick']);
  assert.deepEqual(toolUses(K('chest'), 'broken'), []);              // Force open has a check but no tool
  assert.deepEqual(toolUses(K('chest'), 'locked'), []);              // Lock needs the key
  for (const def of Object.values(CONTENT.objects)) for (const st of Object.keys(def.states)) for (const u of toolUses(def, st)) {
    assert.ok(u.check.tool && u.key !== true && u.to === st, `${def.id} ${u.id}`);
  }
});

test('the list line says the link in words', () => {
  const chest = K('chest'), needle = K('poisoned-needle'), what = 'Poisoned Needle (o2)';
  assert.equal(linkLine(chest, needle, { object: 'o2', when: 'closed', sets: 'sprung', fires: true, uses: ['pick'] }, what), 'When picked: Poisoned Needle (o2) goes off');
  assert.equal(linkLine(chest, needle, { object: 'o2', when: 'closed', sets: 'sprung', fires: true }, what), `When ${chest.states.closed.name}: Poisoned Needle (o2) goes off`);
  assert.equal(linkLine(chest, needle, { object: 'o2', when: 'closed', sets: 'found' }, what), `When ${chest.states.closed.name}: Poisoned Needle (o2) goes ${needle.states.found.name}`);
});

test('the link the form builds passes lintMap, with and without a tool', () => {
  const chest = K('chest'), needle = K('poisoned-needle');
  const pick = { object: 'o2', when: 'closed', sets: 'sprung', fires: true, only: true, uses: ['pick'] };
  const a = buildLink(chest, needle, pick);
  assert.deepEqual(a.link, { object: 'o2', when: 'closed', sets: 'sprung', fires: true, uses: ['pick'] });
  assert.deepEqual(lintMap(mapWith([a.link])), []);
  const b = buildLink(chest, needle, { ...pick, only: false, uses: undefined });
  assert.deepEqual(b.link, { object: 'o2', when: 'closed', sets: 'sprung', fires: true });
  assert.deepEqual(lintMap(mapWith([b.link])), []);
  const c = buildLink(chest, needle, { object: 'o2', when: 'closed', sets: 'found' });       // an ordinary link keeps its two states and nothing else
  assert.deepEqual(c.link, { object: 'o2', when: 'closed', sets: 'found' });
  assert.deepEqual(lintMap(mapWith([c.link])), []);
});

test('a pick the linter would refuse is an error in words, not a link', () => {
  const chest = K('chest'), needle = K('poisoned-needle');
  assert.match(buildLink(chest, needle, { object: 'o2', when: 'closed', sets: 'found', fires: true }).error, /does not go off/);
  assert.match(buildLink(chest, needle, { object: 'o2', when: 'closed', sets: 'sprung', fires: true, only: true, uses: [] }).error, /Tick the way/);
  // a use that is not offered for that state is dropped, so the link never names one the linter refuses
  assert.match(buildLink(chest, needle, { object: 'o2', when: 'closed', sets: 'sprung', fires: true, only: true, uses: ['unlock', 'force'] }).error, /Tick the way/);
  assert.deepEqual(buildLink(chest, needle, { object: 'o2', when: 'closed', sets: 'sprung', fires: true, only: true, uses: ['unlock', 'pick'] }).link.uses, ['pick']);
  // the linter itself still refuses what the form never builds
  assert.ok(lintMap(mapWith([{ object: 'o2', when: 'closed', sets: 'sprung', fires: true, uses: ['unlock'] }])).some((m) => /proper key/.test(m)));
});
