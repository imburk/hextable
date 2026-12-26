// "Paste from an AI" (docs/specs/homebrew.md, Decision 8, stage B11): the brief's vocabulary is the schema's, its example passes the linter, a model's reply is read out of
// the words around it, and the approval is of one hash. The screen itself is the smoke pass (scripts/smoke/homebrew.mjs, `paster`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dryRun } from '../src/content/dryrun.js';
import { aiBrief, readPaste, listsOf, STEP_WORDS, TARGET_WORDS, EXAMPLE, ZONE_EXAMPLE, ATTACK_EXAMPLE, PASTE_MAX } from '../../client/aibrief.js';
import { schemaOf } from '../src/content/shapes.js';
import { STEPS, lintEntry } from '../src/content/schema.js';
import { readEntry } from '../src/content/reader.js';

const schema = schemaOf('spell');

test('the brief names every step and every way to aim that the schema has, and no other', () => {
  const inSchema = Object.keys(schema.$defs).filter((k) => k.startsWith('step.')).map((k) => k.slice(5));
  assert.deepEqual(Object.keys(STEP_WORDS).sort(), inSchema.sort());
  assert.deepEqual(Object.keys(STEP_WORDS).sort(), [...STEPS].sort());
  assert.deepEqual(Object.keys(TARGET_WORDS).sort(), Object.keys(schema.$defs.target.properties).sort());
});

test('its closed lists are read from the schema, and none is empty', () => {
  const text = aiBrief({ schema, request: 'A ring of green fire', pack: 'ashes', classes: ['wizard', 'druid'] });
  for (const [name, xs] of listsOf(schema)) {
    assert.ok(xs.length, `${name} is empty: the schema no longer has it where the brief looks`);
    assert.ok(text.includes(`${name}: ${xs.join(', ')}`), name);
  }
  for (const k of Object.keys(STEP_WORDS)) assert.ok(text.includes(`\n- ${k}: `), k);
  assert.ok(text.includes('A ring of green fire') && text.includes('"hb-ashes-"') && text.includes('from: wizard, druid'));
  assert.ok(text.endsWith(JSON.stringify(schema)), 'the schema itself is in it');
  assert.ok(aiBrief({ schema }).includes('The DM has not said yet'));
});

test('the example in the brief passes the linter and reads', () => {
  assert.deepEqual(lintEntry('spells', structuredClone(EXAMPLE), { pack: 'example' }), []);
  const r = readEntry('spell', structuredClone(EXAMPLE));
  assert.ok(!r.refused && r.lines.some((l) => l.includes('8d6')));
});

test('the reply of a model is read out of the words and the code block around it', () => {
  const json = JSON.stringify(EXAMPLE, null, 2);
  for (const t of [json, `Here it is:\n\`\`\`json\n${json}\n\`\`\`\nTell me if the {numbers} are wrong.`, `Sure. ${json} Enjoy.`]) assert.deepEqual(readPaste(t).entry, EXAMPLE);
  assert.deepEqual(readPaste('   '), { say: '' });
  for (const t of ['a fireball please', '{"id": ', '[1, 2]', '"x"']) assert.match(readPaste(t).say, /one JSON object/);
  assert.match(readPaste(JSON.stringify({ format: 'hextable-pack', v: 1 })).say, /whole pack/);
  assert.match(readPaste('x'.repeat(PASTE_MAX + 1)).say, /far too long/);
});

// homebrew.js imports './shared/...', as the built page has it: the client and the rules are copied side by side, as homebrew.test.js does.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'aibrief-'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { judgePaste, pastedId } = await import(pathToFileURL(join(tmp, 'homebrew.js')));

test('a pasted spell gets the address of the chosen pack and a reading, and one character changed is another hash', () => {
  const a = judgePaste({ ...structuredClone(EXAMPLE), checked: true }, 'ashes');
  assert.deepEqual(a.problems, []);
  assert.deepEqual([a.entry.id, a.entry.source, a.entry.checked], ['hb-ashes-ember-burst', 'homebrew:ashes', false]);
  assert.match(a.hash, /^[0-9a-f]{64}$/);
  assert.equal(judgePaste(structuredClone(EXAMPLE), 'ashes').hash, judgePaste(structuredClone(EXAMPLE), 'other').hash, 'the approval is of the spell, whatever pack it goes to');
  const b = judgePaste(JSON.parse(JSON.stringify(EXAMPLE).replace('8d6', '9d6')), 'ashes');
  assert.notEqual(b.hash, a.hash);
  assert.ok(b.read.lines.some((l) => l.includes('9d6')));
});

test('an entry the linter refuses gets its sentences and no hash to approve', () => {
  const bad = judgePaste(JSON.parse(JSON.stringify(EXAMPLE).replace('8d6', 'lots')), 'ashes');
  assert.ok(bad.problems.length && bad.problems.every((p) => !p.startsWith('spells/')));
  assert.match(bad.problems.join(' '), /must be dice like/);
  assert.equal(bad.hash, undefined);
  // Whatever is pasted, sentences and no throw.
  for (const x of [{}, { name: 4 }, { effects: 'x' }, JSON.parse('{"__proto__": {"a": 1}}')]) assert.ok(judgePaste(x, 'ashes').problems.length);
});

test('a paste replaces the spell of its name, and never one of another name that holds its id', () => {
  const named = (name) => ({ ...structuredClone(EXAMPLE), name });
  const embers = judgePaste(named('Great Sphere of the Seven Burning Red Embers'), 'ashes').entry;
  const icicles = judgePaste(named('Great Sphere of the Seven Burning Red Icicles'), 'ashes', [embers]).entry;
  assert.equal(judgePaste(named('Great Sphere of the Seven Burning Red Icicles'), 'ashes').entry.id, embers.id, 'the two names are cut to one id');
  assert.notEqual(icicles.id, embers.id);
  assert.match(icicles.id, /^hb-ashes-[a-z0-9-]{1,36}$/);
  assert.deepEqual(judgePaste(named(icicles.name), 'ashes', [embers, icicles]).entry.id, icicles.id);
  assert.equal(judgePaste(named(embers.name), 'ashes', [embers, icicles]).entry.id, embers.id);
  // Renamed in the builder, a spell keeps its id: its new name replaces it, and its old name is another spell.
  const renamed = { ...embers, name: 'Ash Ring' };
  assert.equal(pastedId(' ash  RING ', 'ashes', [renamed]), embers.id);
  assert.notEqual(pastedId(embers.name, 'ashes', [renamed]), embers.id);
  assert.equal(pastedId(embers.name, 'ashes', [renamed, icicles]), pastedId(embers.name, 'ashes', [icicles, renamed]));
  assert.ok(![renamed.id, icicles.id].includes(pastedId(embers.name, 'ashes', [renamed, icicles])));
});

test('a paste made to be slow to search is read at once', () => {
  for (const t of ['```' + '\n'.repeat(PASTE_MAX - 3), '```a\n' + ' \n'.repeat(90000), '``` '.repeat(49000), '{'.repeat(PASTE_MAX)]) {
    const from = performance.now();
    assert.ok(readPaste(t).say !== undefined);
    assert.ok(performance.now() - from < 500, `${t.slice(0, 8)} took ${Math.round(performance.now() - from)} ms`);
  }
});

test('a claim of auto that the reading does not bear out is lowered, and one the linter catches is its to say', () => {
  const door = JSON.parse(readFileSync(join(here, 'fixtures/sample-pack.json'), 'utf8')).spells.find((x) => x.id === 'hb-sample-stone-door');
  const lowered = judgePaste({ ...door, tier: 'auto' }, 'ashes');
  assert.deepEqual(lowered.problems, []);
  assert.equal(lowered.entry.tier, 'assist');
  assert.ok(lowered.read.doesNot.length);
  const byHand = judgePaste({ ...structuredClone(EXAMPLE), effects: [...EXAMPLE.effects, { manual: 'Grass catches fire.' }] }, 'ashes');
  assert.match(byHand.problems.join(' '), /marked auto but contains a manual step/);
});

test('the brief explains a zone and an attack roll, and its example of each passes the linter and reads as the engine plays it', () => {
  const text = aiBrief({ schema });
  for (const e of [ZONE_EXAMPLE, ATTACK_EXAMPLE]) {
    assert.ok(text.includes(JSON.stringify(e)), e.name);
    assert.deepEqual(lintEntry('spells', structuredClone(e), { pack: 'example' }), [], e.name);
    assert.deepEqual(readEntry('spell', structuredClone(e)).doesNot, [], e.name);
    const run = dryRun('spell', structuredClone(e), { runs: 3 });
    assert.ok(run.ok && run.ran && run.repeated.avgDamage > 0, `${e.name}: ${run.problems ?? run.summary.text}`);
  }
  for (const word of [...schema.$defs.zone.properties.on.items.enum, '"attack": "ranged"', '"kind": "spell"', 'zone.effects']) assert.ok(text.includes(word), word);
});
