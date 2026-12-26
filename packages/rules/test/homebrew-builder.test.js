// The spell builder, slice two (docs/specs/homebrew.md, B10): every step and field `shapes.js` lists for spells has a control, a spell opened and saved unchanged is
// unchanged, and what Try it shows is there to be shown. The controls are drawn on a stand-in page (no browser); the screen itself is the smoke pass `builder`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Just enough of a page to draw on: nodes that keep their children, attributes and handlers.
const node = (tagName) => ({ tagName, children: [], dataset: {}, attrs: {}, append(...k) { this.children.push(...k); }, setAttribute(k, v) { this.attrs[k] = v; } });
globalThis.document = { createElement: node };

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'builder-'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { PLAIN, SHAPES, STEP_WORDS, OWN_FIELDS, fieldsOf, holder, under, newStep, stepKindOf, valueOf } = await load('homebrewcards.js');
const { blankStep, finish, trySpell, FORM_STEPS } = await load('homebrew.js');
const { STEPS } = await load('shared/content/schema.js');
const { shapesOf } = await load('shared/content/shapes.js');
const { CONTENT } = await load('shared/content/index.js');
const { dryRun } = await load('shared/content/dryrun.js');

const all = (n, out = []) => { out.push(n); for (const k of n.children ?? []) all(k, out); return out; };
// The builder's context, with its step lists stood in for: each step's fields from the shapes.
function page() {
  const nodes = [], ctx = {
    fields: new Map(), opened: new Set(), changed() {}, redraw() {},
    steps: (h, key, at) => {
      const box = node('div'); box.dataset.at = at;
      for (const [i, s] of (h.get()?.[key] ?? []).entries()) box.append(...fieldsOf(ctx, holder(s), `step.${stepKindOf(s)}`, `${at}[${i}]`));
      return box;
    },
  };
  const draw = (list) => { nodes.push(...list.flatMap((x) => all(x))); return nodes; };
  const has = (at) => nodes.some((n) => n.dataset.at === at || n.dataset.at?.startsWith(`${at}.`) || n.dataset.at?.startsWith(`${at}[`));
  return { ctx, draw, has, nodes };
}

test('every field the shapes list for spells has a control', () => {
  assert.deepEqual(Object.keys(shapesOf('spells')).sort(), Object.keys(SHAPES).sort());
  for (const [shape, s] of Object.entries(shapesOf('spells'))) {
    if (s.map) continue;                                  // a map (levels to dice) is drawn as names and values by the field that holds it
    const p = page();
    p.draw(fieldsOf(p.ctx, holder({}), shape, 'x'));
    for (const key of Object.keys(s.fields)) assert.ok(p.has(`x.${key}`), `${shape}.${key} has no control`);
  }
});

test('every effect step is in the menu and can be added', () => {
  assert.deepEqual(Object.keys(STEP_WORDS).sort(), [...STEPS].sort());
  for (const k of STEPS) {
    const step = FORM_STEPS.includes(k) ? blankStep(k) : newStep(k);
    assert.equal(stepKindOf(step), k);
    const p = page(); p.draw(fieldsOf(p.ctx, holder(step), `step.${k}`, 'x'));
    for (const key of Object.keys(SHAPES[`step.${k}`].fields)) assert.ok(p.has(`x.${key}`), `${k}: ${key}`);
  }
});

// Every key of an object in the entry, by the path its control is under.
function* keysOf(v, at = '') {
  if (Array.isArray(v)) { for (const [i, x] of v.entries()) yield* keysOf(x, `${at}[${i}]`); return; }
  if (v === null || typeof v !== 'object') return;
  for (const [k, x] of Object.entries(v)) { const p = at ? `${at}.${k}` : k; yield p; yield* keysOf(x, p); }
}

test('every SRD spell opens with a control for all it holds, is not changed by being drawn, and saved unchanged is unchanged', () => {
  for (const spell of Object.values(CONTENT.spells)) {
    const draft = structuredClone(spell), was = JSON.stringify(draft), p = page();
    p.draw(fieldsOf(p.ctx, holder(draft), 'spells', '', [...OWN_FIELDS]));
    assert.equal(JSON.stringify(draft), was, `${spell.id} was changed by being drawn`);
    for (const at of keysOf(draft)) if (!OWN_FIELDS.includes(at)) assert.ok(p.has(at), `${spell.id}: ${at} has no control`);
    assert.equal(JSON.stringify(finish(draft, 'mine', spell.id, spell)), was, `${spell.id} was changed by being saved`);
  }
});

test('a control writes only when it is used, and an emptied field takes its empty box with it', () => {
  const entry = {}, p = page(), slot = under(under(holder(entry), 'higher'), 'slot');
  p.draw(fieldsOf(p.ctx, slot, 'slot', 'higher.slot'));
  assert.deepEqual(entry, {});
  const times = p.nodes.find((n) => n.tagName === 'input' && n.dataset.at === 'higher.slot.times');
  times.value = '2'; times.oninput();
  assert.deepEqual(entry, { higher: { slot: { times: 2 } } });
  times.value = ''; times.oninput();
  assert.deepEqual(entry, {});
  assert.equal(valueOf('12'), 12); assert.equal(valueOf('2d6'), '2d6'); assert.equal(valueOf('true'), true);
});

// A heavy spell stops sooner, at dryrun.js's own work ceiling: the builder's heading says how many were run.
// The control at `at`, typed into.
function type(p, at, v) { const i = p.nodes.find((n) => n.tagName === 'input' && n.dataset.at === at); i.value = v; i.oninput(); }
function tickBox(p, at, on) { const i = p.nodes.find((n) => n.tagName === 'input' && n.dataset.at === at); i.checked = on; i.onchange(); }

test('a field that takes true or words saves true as true, and an emptied zone.on stays a list', () => {
  const entry = { terrain: {}, zone: { on: ['enter'] } }, p = page();
  p.draw([...fieldsOf(p.ctx, under(holder(entry), 'terrain', true), 'terrain', 'terrain'), ...fieldsOf(p.ctx, under(holder(entry), 'zone', true), 'zone', 'zone')]);
  for (const at of ['terrain.difficult', 'zone.ward']) {
    const [a, b] = at.split('.');
    type(p, at, 'true'); assert.equal(entry[a][b], true, at);
    type(p, at, 'False'); assert.equal(entry[a][b], false, at);
    type(p, at, 'bar'); assert.equal(entry[a][b], 'bar', at);
  }
  tickBox(p, 'zone.on.enter', false);
  assert.deepEqual(entry.zone.on, []);
});

test('a zone asks when it works with ticks in plain words, shown at once, and a new one starts with the usual choice', () => {
  const entry = {}, first = page();
  const add = first.draw(fieldsOf(first.ctx, holder(entry), 'spells', '', Object.keys(SHAPES.spells.fields).filter((k) => k !== 'zone'))).find((n) => n.tagName === 'button' && n.dataset.at === 'zone');
  add.onclick();
  assert.deepEqual(entry.zone, { on: ['enter', 'turnEnd'], once: 'turn', atCast: true });
  const p = page(), shown = fieldsOf(p.ctx, under(holder(entry), 'zone', true), 'zone', 'zone'), open = [];
  const walk = (n) => { if (n.tagName === 'details') return; open.push(n); for (const k of n.children ?? []) walk(k); };
  shown.forEach(walk);
  const words = open.filter((n) => n.tagName === 'span').map((n) => n.textContent);
  for (const w of ['When a creature enters it', 'When a creature starts its turn there', 'When a creature ends its turn there', 'As it appears, on everyone already in it']) assert.ok(words.includes(w), w);
  assert.deepEqual(open.filter((n) => n.type === 'checkbox' && n.checked).map((n) => n.dataset.at), ['zone.on.enter', 'zone.on.turnEnd', 'zone.atCast']);
  p.draw(shown); tickBox(p, 'zone.on.turnStart', true);
  assert.deepEqual(entry.zone.on, ['enter', 'turnStart', 'turnEnd']);
});

test('every field of a zone has a plain label and a line of explanation, and every plain label names a field', () => {
  for (const key of Object.keys(SHAPES.zone.fields).filter((k) => k !== 'on' && k !== 'atCast')) assert.ok(PLAIN[`zone.${key}`]?.every((w) => w.length > 3), `zone.${key}`);
  for (const at of Object.keys(PLAIN)) { const [shape, key] = at.split('.'); assert.ok(SHAPES[shape]?.fields[key], `${at} names no field`); }
});

test('Try it a cast at a time says what one run of all of them says, and lets go of a run that is stale', async () => {
  for (const id of ['fire-bolt', 'fireball', 'spirit-guardians']) {
    const spell = { ...structuredClone(CONTENT.spells[id]), id: 'hb-mine-ember', name: 'Ember', source: 'homebrew:mine', checked: false };
    const pack = { format: 'hextable-pack', v: 1, pack: { id: 'mine', name: 'Mine', version: 1, license: 'CC0, by the author', attribution: 'x' }, spells: [spell] };
    const dry = (o) => dryRun('spell', spell, { pack, level: 1, ...o }), whole = dry({ seed: 1 });
    let pauses = 0;
    const r = await trySpell(spell, dry, { every: 0, pause: async () => { pauses++; } });
    assert.deepEqual(r.repeated, whole.repeated, id);
    assert.deepEqual(r.summary.lines, whole.summary.lines, id);
    assert.equal(pauses, r.repeated.runs - 1);
    assert.equal(await trySpell(spell, dry, { every: 0, stale: () => true }), null);
  }
});

test('Try it has one cast and the average of 200 seeded casts to show, the average last', () => {
  const spell = { ...structuredClone(CONTENT.spells['fire-bolt']), id: 'hb-mine-ember', name: 'Ember', source: 'homebrew:mine', checked: false };
  const pack = { format: 'hextable-pack', v: 1, pack: { id: 'mine', name: 'Mine', version: 1, license: 'CC0, by the author', attribution: 'x' }, spells: [spell] };
  const r = dryRun('spell', spell, { seed: 1, pack, level: 1 });
  assert.ok(r.ok, r.problems?.join(' '));
  assert.equal(r.repeated.runs, 200);
  assert.match(r.summary.lines.at(-1), /^Over 200 casts .*average damage/);
});

test('an empty list of effects says what goes there when the spell has a zone', async () => {
  const { lintEntry } = await load('shared/content/schema.js');
  const spell = { ...structuredClone(CONTENT.spells.fireball), id: 'hb-mine-mire', name: 'Mire', source: 'homebrew:mine', checked: false, effects: [] };
  assert.ok(lintEntry('spells', spell, { pack: 'mine' }).some((x) => x.endsWith('effects must be a non-empty list')));
  const zoned = lintEntry('spells', { ...spell, duration: '1 minute', zone: { on: ['enter'] } }, { pack: 'mine' });
  assert.ok(zoned.some((x) => /effects must be a non-empty list: with a `zone`, what the area does .* goes here/.test(x)), zoned.join('\n'));
  const { placeProblems } = await load('homebrew.js');
  assert.deepEqual(placeProblems({ ...spell, zone: { on: ['enter'] } }, zoned.filter((x) => x.includes('effects must'))), [{ at: 'effects', say: 'needs at least one effect: add what the area does here (its save or its damage)' }]);
});
