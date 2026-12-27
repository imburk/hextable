// The map object builder (docs/specs/homebrew.md, "Build notes: B13, the feat and map object builders"): a copy of one of the game's objects opens in the form,
// lints clean, loads in a pack and is saved unchanged; a trap made by hand is judged, tiered and read; ids are made from names and what points at them follows; the
// linter's sentences are written under their fields; what is saved is placed and used through the engine. The form is drawn on a stand-in page (no browser); the
// screen itself is the smoke pass (`objectMaker`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Just enough of a page to draw on: nodes that keep their children, attributes and handlers.
const node = (tagName) => ({ tagName, children: [], dataset: {}, attrs: {}, append(...k) { this.children.push(...k); }, setAttribute(k, v) { this.attrs[k] = v; } });
globalThis.document = { createElement: node };

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'objectmaker-'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const O = await load('homebrewobject.js');
const { packWith } = await load('homebrew.js');
const { CONTENT } = await load('shared/content/index.js');
const { loadPack, overlayOf, using } = await load('shared/content/registry.js');
const { hashOf } = await load('shared/content/packs.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { view } = await load('shared/view.js');

// The object's sections drawn with stand-ins for the screen's own controls, which write each field's path as the screen's do.
function draw(entry, fresh = false) {
  const fields = new Map(), sets = new Map(), ticks = [];
  const at = (path, ...kids) => { const n = node('div'); n.dataset.at = path; n.append(...kids); return n; };
  const ctx = { fields, shapes: O.objectShapes(), opened: new Set(), changed() {}, redraw() {}, steps: (h, key, path) => at(path) };
  const field = (path, label, value, set) => { fields.set(path, { label }); sets.set(path, set); return at(path); };
  const ui = {
    ctx, fields, pack: 'mine', fresh, changed() {}, redraw() {}, base: structuredClone(entry),
    text: field, dice: field, number: field, select: (path, label, value, options, set) => field(path, label, value, set),
    check: (label, on, set) => { ticks.push([label, set]); return node('label'); },
    group: (label, ...kids) => { const n = node('fieldset'); n.append(...kids); return n; },
    folding: (name, label, kids) => at(undefined, ...kids), steps: (owner, xs, path, label, kinds, add) => { fields.set(path, { label }); sets.set(path, add); return at(path); },
  };
  O.objectSections(entry, ui);
  return { fields, sets, ticks };
}
const save = (e) => O.finishObject(e, 'mine');
const problems = (e) => O.objectProblems(save(e), 'mine');
const at = (e) => problems(e).map((p) => p.at).sort();
const packed = (e) => loadPack(packWith(null, e, { id: 'mine', name: 'Mine' }, 'objects'));
const made = (more) => ({ ...O.blankObject(), name: 'Bone Lever', text: 'A lever of old bone.', ...more });
// A pit made as the form makes one: two states with stand-in ids, a find, and a trigger that drops whoever steps on it.
function trap() {
  const e = made({ name: 'Bone Pit' });
  e.states = { 'new-1': { name: 'covered', blocks: [], hidden: true }, 'new-2': { name: 'spotted', blocks: [] } };
  e.find = { to: 'new-2' }; e.dc = { find: 13, save: 12 };
  e.triggers = [{ on: 'enter', from: ['new-1', 'new-2'], to: 'new-2', effects: [{ save: 'dex', onFail: [{ damage: '2d6', type: 'piercing' }] }] }];
  e.use = [{ id: 'new-1', name: 'Wedge it shut', from: ['new-2'], time: 'action', check: { ability: 'dex', dc: 12 }, tells: 'It holds.' }];
  return e;
}

test('every object of the game that can be copied lints clean under a name of its own, loads in a pack, and is not changed by being drawn or saved again', () => {
  const ids = O.gameList().map(([id]) => id);
  assert.ok(ids.includes('pit-trap') && !ids.includes('trapdoor') && !ids.includes('glyph'));
  for (const id of ids) {
    const d = made(); O.applyCopy(d, id);
    const e = save(d), was = JSON.stringify(e);
    assert.deepEqual(O.objectProblems(e, 'mine'), [], id);
    const loaded = packed(e);
    assert.equal(loaded.ok, true, `${id}: ${JSON.stringify(loaded.problems)}`);
    draw(e);
    assert.equal(JSON.stringify(e), was, `${id} was changed by being drawn`);
    assert.equal(JSON.stringify(O.finishObject(e, 'mine', e.id, e)), was, `${id} was changed by being saved`);
    assert.equal(e.name, 'Bone Lever');
    assert.equal(e.checked, false);
    assert.deepEqual(Object.keys(e.states), Object.keys(CONTENT.objects[id].states));
  }
});

test('a state and a use are named by ids made from their names, and what points at them follows', () => {
  const e = save(trap());
  assert.deepEqual(Object.keys(e.states), ['covered', 'spotted']);
  assert.deepEqual([e.initial, e.find.to, e.triggers[0].from, e.triggers[0].to, e.use[0].from, e.use[0].id], ['covered', 'spotted', ['covered', 'spotted'], 'spotted', ['spotted'], 'wedge-it-shut']);
  assert.deepEqual(problems(trap()), []);
  assert.equal(packed(e).ok, true, JSON.stringify(packed(e).problems));
  // A number would move a state to the front; two alike are told apart.
  const odd = O.tidy(made({ states: { 'new-1': { name: 'open', blocks: [] }, 'new-2': { name: '1', blocks: [] }, 'new-3': { name: 'Open', blocks: [] } } }));
  assert.deepEqual(Object.keys(odd.states), ['open', 'state-1', 'open-2']);
});

test('a state taken away is taken out of what named it', () => {
  const e = trap(); O.removeState(e, 'new-2');
  assert.deepEqual([e.triggers[0].from, e.triggers[0].to, e.use[0].from, e.find], [['new-1'], undefined, [], {}]);
  O.removeState(Object.assign(e, {}), 'new-1');
  assert.equal(e.find, undefined, 'nothing is hidden any more');
  assert.equal(e.dc.find, undefined);
});

test('a change of kind takes what the new kind cannot hold, and gives it back with the old kind', () => {
  const e = trap(), was = structuredClone(e);
  O.setKind(e, 'pile');
  assert.deepEqual([Object.keys(e.states), e.use, e.triggers, e.find, e.dc], [['new-1'], [], undefined, undefined, undefined]);
  assert.deepEqual(problems(e), []);
  O.setKind(e, 'thing');
  assert.deepEqual(e, was);
});

test('the tier is worked out: all by hand is manual, a step by hand is assist, and the DM may say the description says more', () => {
  assert.equal(save(trap()).tier, 'auto');
  const hand = trap(); hand.triggers[0].effects.push({ manual: 'The DM shuts the door.' });
  assert.equal(save(hand).tier, 'assist');
  const only = trap(); only.triggers[0].effects = [{ manual: 'The DM decides.' }];
  assert.equal(save(only).tier, 'manual');
  assert.equal(save(Object.assign(trap(), { tier: 'assist' })).tier, 'assist');
  const stone = made(); O.applyCopy(stone, 'rolling-stone');
  assert.notEqual(save(stone).tier, 'auto');
});

test('the linter\u2019s sentences are written under their fields', () => {
  assert.deepEqual(at(O.blankObject()), ['name', 'text']);
  assert.deepEqual(at(made({ name: 'Lever' })), ['name']);
  const unnamed = trap(); unnamed.states['new-2'].name = ''; unnamed.use[0].name = '';
  assert.deepEqual(at(unnamed), ['states[1].name', 'use[0].name']);
  const hidden = trap(); delete hidden.find; delete hidden.dc.find;
  assert.deepEqual(at(hidden), ['dc.find', 'find.to']);
  const light = made(); light.states['new-1'].light = { bright: 10 };
  assert.deepEqual(at(light), ['states[0].light.dim']);
  const use = made({ use: [{ id: 'new-1', name: 'Pull', from: [], time: 'action' }] });
  assert.deepEqual(at(use), ['use[0]', 'use[0].from']);
  const dc = trap(); delete dc.use[0].check.dc;
  assert.deepEqual(at(dc), ['use[0].check.dc']);
  const near = trap(); near.triggers = [{ on: 'near', from: [], effects: [] }];
  assert.deepEqual(at(near), ['triggers[0].effects', 'triggers[0].feet', 'triggers[0].from']);
  const dice = trap(); dice.triggers[0].effects[0].onFail[0].damage = '';
  assert.deepEqual(at(dice), ['triggers[0].effects[0].onFail[0].damage']);
  const words = trap(); words.triggers[0].effects.push({ manual: '' });
  assert.deepEqual(at(words), ['triggers[0].effects[1].manual']);
});

test('drawing leaves the draft alone, and each light box writes its own number only', () => {
  const e = trap(); e.use[0].check = { ability: 'str', dc: 12 };
  const was = JSON.stringify(e);
  const p = draw(e);
  assert.equal(JSON.stringify(e), was);
  p.sets.get('states[0].light.bright')(20);
  assert.deepEqual(e.states['new-1'].light, { bright: 20 });
  draw(e).sets.get('states[0].light.bright')(null);
  assert.equal(e.states['new-1'].light, undefined);
  draw(e).sets.get('use[0].onFail.effects').to().push({ manual: 'x' });
  assert.deepEqual(e.use[0].onFail, { effects: [{ manual: 'x' }] });
  draw(e).sets.get('use[0].onFail.effects').drop();
  assert.equal(e.use[0].onFail, undefined);
});

test('the reading of a half-made object says what is not filled in', () => {
  const half = trap(); half.triggers[0].effects[0].onFail[0].damage = ''; half.states['new-2'].name = '';
  const lines = O.readDraft(save(half)).lines.join('\n');
  assert.match(lines, /One effect is not filled in yet\./);
  assert.match(lines, /not named yet/);
  assert.doesNotMatch(lines, /undefined|unreadable|""/);
});

test('a saved object is placed by the map editor\u2019s own edit and set off by the engine, and a player is not told of it while it is hidden', () => {
  const e = save(trap()), doc = packWith(null, e, { id: 'mine', name: 'Mine' }, 'objects'), loaded = loadPack(doc);
  assert.ok(loaded.ok, JSON.stringify(loaded.problems));
  using(overlayOf([loaded.pack]), () => {
    const dm = { role: 'dm', userId: 'dm' };
    let s = newGame(7);
    const act = (a) => { const r = apply(s, a, dm); assert.ok(r.ok, `${a.type}: ${r.error}`); s = r.state ?? s; return r; };
    act({ type: 'setPacks', packs: [{ id: 'mine', version: doc.pack.version, hash: hashOf(doc) }] });
    const hero = Object.values(s.entities).find((c) => c.side === 'party');
    const level = s.map.levels.find((l) => l.z === 0);
    const taken = new Set([...Object.values(s.entities).map((c) => `${c.pos.q},${c.pos.r}`), ...s.map.objects.map((o) => `${o.at.q},${o.at.r}`)]);
    const beside = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].map(([q, r]) => [hero.pos.q + q, hero.pos.r + r]);
    const free = beside.find(([q, r]) => !taken.has(`${q},${r}`) && level.tiles[`${q},${r}`] && level.tiles[`${q},${r}`].t !== 'water');
    act({ type: 'mapEdit', ops: [{ op: 'object', object: { def: e.id, level: level.id, at: { q: free[0], r: free[1] } } }] });
    const placed = s.map.objects.find((o) => o.def === e.id);
    assert.equal(placed.state, 'covered');
    assert.ok(!JSON.stringify(view(s, { role: 'player', userId: 'p1' }).map.objects).includes(e.id), 'hidden');
    act({ type: 'move', actor: hero.id, to: { q: free[0], r: free[1] } });
    assert.equal(s.map.objects.find((o) => o.id === placed.id).state, 'spotted', 'the trigger took it to its next state');
  });
});

test('the message after Save says where the map editor places it', () => {
  assert.match(O.savedWords('Bone Pit', 'Mine'), /Map, sight and light, Edit map, choose Doors & things/);
});
