// The feat builder (docs/specs/homebrew.md, "Build notes: B13, the feat and map object builders"): a copy of an SRD feat opens in the form, lints clean, loads in a
// pack and is saved unchanged; a feat made by hand is judged, tiered and read; the linter's sentences are written under their fields; what is saved is taken by a
// hero's sheet. The form is drawn on a stand-in page (no browser); the screen itself is the smoke pass (`featMaker`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Just enough of a page to draw on: nodes that keep their children, attributes and handlers.
const node = (tagName) => ({ tagName, children: [], dataset: {}, attrs: {}, append(...k) { this.children.push(...k); }, setAttribute(k, v) { this.attrs[k] = v; } });
globalThis.document = { createElement: node };

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'featmaker-'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const F = await load('homebrewfeat.js');
const { packWith } = await load('homebrew.js');
const { CONTENT } = await load('shared/content/index.js');
const { loadPack, overlayOf, using } = await load('shared/content/registry.js');
const { derive, validate } = await load('shared/derive.js');

const all = (n, out = []) => { out.push(n); for (const k of n.children ?? []) all(k, out); return out; };
// The feat's sections drawn with stand-ins for the screen's own controls, which write each field's path as the screen's do.
function draw(entry, fresh = false) {
  const fields = new Map(), sets = new Map(), ticks = new Map();
  const at = (path, ...kids) => { const n = node('div'); n.dataset.at = path; n.append(...kids); return n; };
  const ctx = { fields, shapes: F.featShapes(), opened: new Set(), changed() {}, redraw() {}, steps: (h, key, path) => at(path) };
  const field = (path, label, value, set) => { fields.set(path, { label }); sets.set(path, set); return at(path); };
  const ui = {
    ctx, fields, pack: 'mine', fresh, changed() {}, redraw() {}, base: structuredClone(entry),
    text: field, dice: field, number: field, select: (path, label, value, options, set) => field(path, label, value, set),
    check: (label, on, set) => { ticks.set(label, set); return node('label'); },
    group: (label, ...kids) => { const n = node('fieldset'); n.append(...kids); return n; },
    folding: (name, label, kids) => at(undefined, ...kids), steps: (owner, xs, path) => at(path),
  };
  F.featSections(entry, ui).flatMap((x) => all(x));
  return { fields, sets, ticks };
}
const save = (e) => F.finishFeat(e, 'mine');
const problems = (e) => F.featProblems(save(e), 'mine');
const made = (more) => ({ ...F.blankFeat(), name: 'Marsh Walker', text: 'At home in the reeds.', ...more });
const packed = (e) => loadPack(packWith(null, e, { id: 'mine', name: 'Mine' }, 'feats'));

test('every SRD feat that can be copied lints clean under a name of its own, loads in a pack, and is not changed by being drawn or saved again', () => {
  const ids = F.srdList().map(([id]) => id);
  assert.ok(ids.includes('skilled') && !ids.includes('magic-initiate') && !ids.includes('savage-attacker') && !ids.includes('grappler'));
  for (const id of ids) {
    const d = made(); F.applyCopy(d, id);
    const e = save(d), was = JSON.stringify(e);
    assert.deepEqual(F.featProblems(e, 'mine'), [], id);
    const loaded = packed(e);
    assert.equal(loaded.ok, true, `${id}: ${JSON.stringify(loaded.problems)}`);
    draw(e);
    assert.equal(JSON.stringify(e), was, `${id} was changed by being drawn`);
    assert.equal(JSON.stringify(F.finishFeat(e, 'mine', e.id, e)), was, `${id} was changed by being saved`);
    assert.equal(e.name, 'Marsh Walker');
    assert.equal(e.checked, false);
  }
});

test('a copy keeps the name and the description the DM wrote, and asks before it throws other work away', () => {
  const d = F.blankFeat();
  assert.equal(F.hasWork(d), false);
  F.applyCopy(d, 'archery');
  assert.equal(d.text, CONTENT.feats.archery.text);
  assert.equal(F.hasWork(d), false);
  F.applyCopy(d, 'defense');
  assert.equal(d.text, CONTENT.feats.defense.text, 'an SRD description follows the copy');
  d.name = 'Nib'; d.text = 'Mine.'; d.grants.armouredAc = 2;
  assert.equal(F.hasWork(d), true);
  F.applyCopy(d, 'archery');
  assert.deepEqual([d.name, d.text, d.grants], ['Nib', 'Mine.', { rangedAttack: 2 }]);
});

test('the tier is worked out: nothing given is manual, what the engine applies is auto, and the DM may say the description says more', () => {
  assert.equal(save(made()).tier, 'manual');
  assert.deepEqual(problems(made()), []);
  assert.equal(save(made({ grants: { armouredAc: 1 } })).tier, 'auto');
  assert.equal(save(made({ grants: {} })).tier, 'manual', 'an emptied grants gives nothing');
  assert.equal(save(made({ grants: { armouredAc: 1 }, tier: 'assist' })).tier, 'assist');
  const boon = made(); F.applyCopy(boon, 'boon-of-fate');
  assert.equal(save(boon).tier, 'assist');
});

test('the linter\u2019s sentences are written under their fields, and a clean form loads in a pack', () => {
  assert.deepEqual(problems(F.blankFeat()).map((p) => p.at).sort(), ['name', 'text']);
  assert.deepEqual(problems(made({ name: 'Alert' })).map((p) => p.at), ['name']);
  assert.deepEqual(problems(made({ prerequisite: { level: 40 } })).map((p) => p.at), ['prerequisite.level']);
  assert.deepEqual(problems(made({ prerequisite: { abilities: { any: ['str'] } } })).map((p) => p.at), ['prerequisite.abilities.min']);
  assert.deepEqual(problems(made({ prerequisite: { abilities: { min: 13 } } })).map((p) => p.at), ['prerequisite.abilities.any']);
  assert.deepEqual(problems(made({ increase: { from: [], points: 1, max: 20 } })).map((p) => p.at), ['increase.from']);
  assert.deepEqual(problems(made({ proficiencies: { n: 9 } })).map((p) => p.at), ['proficiencies.n']);
  assert.deepEqual(problems(made({ grants: { modifiers: [{ on: 'ac', op: 'add', value: 1 }, { on: 'save', op: 'add' }] } })).map((p) => p.at), ['grants.modifiers[1]']);
  assert.deepEqual(problems(made({ grants: { senseRange: { darkvision: 7 } } })).map((p) => p.at), ['grants.senseRange']);
});

test('each prerequisite box writes its own field only, and an emptied prerequisite goes', () => {
  const e = made();
  draw(e).sets.get('prerequisite.abilities.min')(13);
  assert.deepEqual(e.prerequisite, { abilities: { min: 13 } });
  draw(e).ticks.get('Strength')(true);
  assert.deepEqual(e.prerequisite, { abilities: { min: 13, any: ['str'] } });
  draw(e).sets.get('prerequisite.level')(4);
  draw(e).sets.get('prerequisite.abilities.min')(null);
  assert.deepEqual(e.prerequisite, { level: 4, abilities: { any: ['str'] } });
  draw(e).ticks.get('Strength')(false);
  draw(e).sets.get('prerequisite.level')(null);
  assert.equal(e.prerequisite, undefined);
  draw(e).sets.get('proficiencies.n')(2);
  assert.deepEqual(e.proficiencies, { n: 2 });
  draw(e).sets.get('proficiencies.n')(null);
  assert.equal(e.proficiencies, undefined);
});

test('the reading of a half-made feat says what is not filled in', () => {
  const lines = F.readDraft(save(made({ prerequisite: { abilities: { min: 13 } }, increase: { from: [], points: 1, max: 20 }, grants: { modifiers: [{ on: 'ac', op: 'add' }] } }))).lines.join('\n');
  for (const say of [/ability prerequisite is not filled in/, /Which abilities it raises is not ticked/, /A change has no amount yet/]) assert.match(lines, say);
  assert.doesNotMatch(lines, /undefined|unreadable/i);
});

test('a saved feat is taken by a hero\u2019s sheet and the engine applies it', () => {
  const e = save(made({ category: 'origin', grants: { modifiers: [{ on: 'ac', op: 'add', value: 1 }] } })), loaded = packed(e);
  assert.equal(loaded.ok, true, JSON.stringify(loaded.problems));
  using(overlayOf([loaded.pack]), () => {
    const sheet = structuredClone(CONTENT.pregens.fighter.sheet);
    delete sheet.feats;
    const before = derive(sheet).record;
    const with_ = { ...sheet, feats: [{ id: e.id, at: 'background' }] };
    assert.deepEqual(validate(with_).filter((x) => !validate(sheet).includes(x)), []);
    assert.equal(derive(with_).record.ac, before.ac, 'a modifier is applied at the roll, not written on the sheet');
    assert.ok(derive(with_).record.feats.some((f) => f.id === `feat-${e.id}`));
  });
});

test('the message after Save says where a hero finds it, and that a Fighting Style is offered to no class', () => {
  assert.match(F.savedWords('Nib', 'Mine', { category: 'general' }), /Edit sheet, Feats\. It is offered in a free General feat place\./);
  assert.match(F.savedWords('Nib', 'Mine', { category: 'fighting-style' }), /only a homebrew subclass in the same pack can give it/);
});
