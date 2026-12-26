// The magic item builder (docs/specs/homebrew.md, "Build notes: B13, the item builder"): every field of an item has a control, an item opened and saved unchanged is
// unchanged, the makes in a tap are the SRD's own numbers, the linter's sentences are written under their fields, the tier is worked out, and what is saved is given to
// a hero and used through the engine's own actions. The form is drawn on a stand-in page (no browser); the screen itself is the smoke pass (`itemMaker`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Just enough of a page to draw on: nodes that keep their children, attributes and handlers.
const node = (tagName) => ({ tagName, children: [], dataset: {}, attrs: {}, append(...k) { this.children.push(...k); }, setAttribute(k, v) { this.attrs[k] = v; } });
globalThis.document = { createElement: node };

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'itemmaker-'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { ITEM_SHAPES, CHANGES, applyPreset, blankItem, finishItem, hasWork, itemForm, itemProblems, itemSections, newUse, savedWords, setKind, spellsFor } = await load('homebrewitem.js');
const { packWith } = await load('homebrew.js');
const { fieldsOf, holder, stepKindOf } = await load('homebrewcards.js');
const { lintEntry } = await load('shared/content/schema.js');
const { CONTENT } = await load('shared/content/index.js');
const { loadPack, overlayOf, using } = await load('shared/content/registry.js');
const { hashOf, vetAdd, vetUpdate } = await load('shared/content/packs.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');

const all = (n, out = []) => { out.push(n); for (const k of n.children ?? []) all(k, out); return out; };
// The item's sections drawn with stand-ins for the screen's own controls, which write each field's path as the screen's do.
function draw(entry, fresh = false) {
  const labels = [], fields = new Map();
  const at = (path, ...kids) => { const n = node('div'); n.dataset.at = path; n.append(...kids); return n; };
  const ctx = {
    fields, shapes: ITEM_SHAPES, opened: new Set(), changed() {}, redraw() {},
    steps: (h, key, path) => at(path, ...(h.get()?.[key] ?? []).flatMap((s, i) => fieldsOf(ctx, holder(s), `step.${stepKindOf(s)}`, `${path}[${i}]`))),
  };
  const field = (path, label) => { fields.set(path, { label }); return at(path); };
  const ui = {
    ctx, fields, pack: 'mine', fresh, changed() {}, redraw() {},
    text: field, dice: field, number: field, select: field,
    check: (label) => { labels.push(label); return node('label'); },
    group: (label, ...kids) => at(undefined, ...kids),
    folding: (name, label, kids) => at(undefined, ...kids),
    steps: (owner, xs, path) => ctx.steps({ get: () => ({ xs }) }, 'xs', path),
  };
  const nodes = itemSections(entry, ui).flatMap((x) => all(x));
  const has = (path) => nodes.some((n) => n.dataset.at === path || n.dataset.at?.startsWith(`${path}.`) || n.dataset.at?.startsWith(`${path}[`));
  return { nodes, has, labels };
}

// The SRD's items as a table's own: a new id, a new name, not checked.
const copy = (s) => ({ ...structuredClone(s), id: `hb-mine-${s.id}`, name: `Old ${s.name.replace(/, \+(\d)$/, ' Mark $1')}`, source: 'homebrew:mine', checked: false });
const named = (preset, name = 'Tide Gift') => { const e = blankItem(); applyPreset(e, preset); e.name = name; return e; };

test('every SRD item opens with a control for what it holds, is not changed by being drawn, and saved unchanged is unchanged', () => {
  for (const s of Object.values(CONTENT.items)) {
    const e = copy(s), was = JSON.stringify(e), p = draw(e);
    assert.equal(JSON.stringify(e), was, `${s.id} was changed by being drawn`);
    assert.deepEqual(itemProblems(e, 'mine'), [], s.id);
    assert.equal(JSON.stringify(finishItem(e, 'mine', e.id, e)), was, `${s.id} was changed by being saved`);
    for (const key of Object.keys(e)) {
      if (['id', 'source', 'checked', 'tier'].includes(key)) continue;
      if (key === 'charges') assert.ok(p.labels.includes('It has charges') && p.has('charges.max'), s.id);
      else if (key === 'trained' && e.trained === true) assert.ok(p.labels.includes('Usable without the usual training'), s.id);
      else assert.ok(p.has(key), `${s.id}: ${key} has no control`);
    }
    for (const [i, u] of (e.activate ?? []).entries()) for (const key of Object.keys(u)) {
      if (key === 'consumed') assert.ok(p.labels.includes('Used up: the item is gone afterwards'), s.id);
      else assert.ok(p.has(`activate[${i}].${key}`), `${s.id}: activate[${i}].${key} has no control`);
    }
    for (const key of Object.keys(e.grants ?? {})) assert.ok(p.has(`grants.${key}`), `${s.id}: grants.${key} has no control`);
  }
});

test('an item changed after it is opened keeps what was not changed, and does not claim more than it did', () => {
  for (const s of Object.values(CONTENT.items)) {
    const was = copy(s), now = finishItem({ ...structuredClone(was), name: `${was.name} Again` }, 'mine', was.id, was);
    const { name: _a, tier: t1, ...a } = was, { name: _b, tier: t2, ...b } = now;
    assert.deepEqual(b, a, s.id);
    if (t1 !== 'auto') assert.equal(t2, t1, s.id);
  }
});

test('a make in a tap is the SRD\u2019s own numbers, needs only a name (and the spell), and the engine plays what it says', () => {
  for (const kind of ['weapon', 'armor', 'shield']) for (const n of [1, 2, 3]) {
    const e = finishItem(named(`${kind}-${n}`), 'mine'), srd = CONTENT.items[`${kind}-plus-${n}`];
    assert.deepEqual([e.category, e.wear, e.rarity, e.bonus, e.base, e.tier], [srd.category, srd.wear, srd.rarity, n, srd.base, 'auto']);
    assert.deepEqual(itemProblems(e, 'mine'), [], `${kind} +${n}`);
  }
  const potion = finishItem(named('potion'), 'mine');
  assert.deepEqual(potion.activate, CONTENT.items['potion-of-healing'].activate);
  assert.deepEqual(itemProblems(potion, 'mine'), []);
  const charged = named('charged');
  assert.deepEqual(itemProblems(finishItem(charged, 'mine'), 'mine'), [{ at: 'activate[0].spell', say: 'is not chosen yet: pick the spell' }]);
  charged.activate[0].spell = 'false-life';
  assert.deepEqual(itemProblems(finishItem(charged, 'mine'), 'mine'), []);
  assert.equal(finishItem(charged, 'mine').tier, 'assist', 'what the last charge does is the DM\u2019s');
});

test('a make keeps the name and the description the DM wrote, and asks before it throws other work away', () => {
  const e = blankItem();
  assert.equal(hasWork(e), false);
  e.name = 'Mine'; e.text = 'My own words.';
  applyPreset(e, 'weapon-1');
  assert.deepEqual([e.name, e.text], ['Mine', 'My own words.']);
  assert.equal(hasWork(e), false, 'another make loses nothing of this one');
  e.attune = true;
  assert.equal(hasWork(e), true);
  const f = blankItem(); applyPreset(f, 'weapon-1'); applyPreset(f, 'potion');
  assert.equal(f.text, CONTENT.items['potion-of-healing'].text, 'a make\u2019s own description follows the make');
});

test('changing the kind moves where it is worn and drops only what the new kind cannot hold', () => {
  const e = named('weapon-2');
  setKind(e, 'shield');
  assert.deepEqual([e.category, e.wear, e.base, e.bonus], ['armor', 'shield', undefined, 2]);
  setKind(e, 'ring');
  assert.deepEqual([e.category, e.wear, e.bonus], ['ring', 'ring', undefined]);
  setKind(e, 'armor');
  assert.deepEqual([e.wear, e.base], ['armour', { armour: 'any' }]);
});

test('the tier is worked out: a description alone is manual, a step by hand is assist, and the DM may say the description says more', () => {
  const plain = { ...blankItem(), name: 'Odd Stone', text: 'It hums near water.' };
  assert.equal(finishItem(plain, 'mine').tier, 'manual');
  assert.deepEqual(itemProblems(finishItem(plain, 'mine'), 'mine'), []);
  assert.deepEqual(itemProblems(finishItem(blankItem(), 'mine'), 'mine').map((p) => p.at).sort(), ['name', 'text'], 'an untouched form says nothing about its tier');
  const hand = { ...plain, activate: [{ time: 'action', effects: [{ manual: 'The water parts.' }] }] };
  assert.equal(finishItem(hand, 'mine').tier, 'manual', 'all by hand');
  assert.equal(finishItem({ ...hand, grants: { resist: ['fire'] } }, 'mine').tier, 'assist');
  const ring = { ...plain, grants: { resist: ['fire'] } };
  assert.equal(finishItem(ring, 'mine').tier, 'auto');
  assert.equal(finishItem({ ...ring, tier: 'assist' }, 'mine').tier, 'assist');
  const opened = finishItem({ ...ring, tier: 'assist' }, 'mine');
  assert.equal(finishItem({ ...opened, tier: 'auto' }, 'mine', opened.id, opened).tier, 'auto', 'the tick can be taken off a saved item');
});

test('every change the menu adds passes the linter, and a sentence of the linter is written under its field', () => {
  for (const [v, , make] of CHANGES) if (make) assert.deepEqual(itemProblems(finishItem({ ...blankItem(), name: 'Odd Stone', text: 't', grants: { modifiers: [make()] } }, 'mine'), 'mine'), [], v);
  const ats = (more) => itemProblems(finishItem({ ...blankItem(), name: 'Odd Stone', text: 't', ...more }, 'mine'), 'mine').map((p) => p.at);
  assert.deepEqual(ats({ grants: { modifiers: [{ on: 'ac', op: 'add', value: 1 }, { on: 'ac', op: 'add' }] } }), ['grants.modifiers[1]']);
  assert.deepEqual(ats({ attune: { by: [] }, activate: [newUse('effects')] }), ['attune', 'activate[0].effects']);
  assert.deepEqual(ats({ activate: [newUse('cast', true)] }), ['activate[0].spell']);
  assert.deepEqual(ats({ activate: [{ time: 'action', spell: 'light', cost: 1 }] }), ['activate[0].cost']);
  assert.deepEqual(ats({ category: 'weapon', wear: 'weapon', base: { weapon: [] }, bonus: 1 }), ['base']);
  assert.deepEqual(ats({ name: 'Ring of Protection' }), ['name']);
});

test('a new pack with an item, then its next version: the table takes both, beside a spell already there', () => {
  const one = finishItem(named('weapon-1', 'Tide Blade'), 'mine'), first = packWith(null, one, { id: 'mine', name: 'Mine' }, 'items');
  assert.deepEqual(first.items, [one]);
  const added = vetAdd([], first);
  assert.ok(added.ok, JSON.stringify(added.problems));
  const spell = { ...structuredClone(CONTENT.spells.light), id: 'hb-mine-glimmer', name: 'Glimmer', source: 'homebrew:mine', checked: false };
  const two = finishItem({ ...named('charged', 'Glimmer Charm'), activate: [{ time: 'action', spell: spell.id, cost: 1 }] }, 'mine');
  const second = packWith({ ...first, spells: [spell] }, two, {}, 'items');
  assert.equal(second.pack.version, 2);
  assert.deepEqual(second.items.map((x) => x.id), ['hb-mine-tide-blade', 'hb-mine-glimmer-charm']);
  const up = vetUpdate([added.record], second);
  assert.ok(up.ok, JSON.stringify(up.problems ?? up));
  assert.deepEqual(lintEntry('items', two, { pack: 'mine' }), []);
});

test('a saved item is given to a hero and used by the engine\u2019s own give, equip and use', () => {
  const blade = finishItem(named('weapon-2', 'Tide Blade'), 'mine');
  const charm = finishItem({ ...named('charged', 'Ember Charm'), activate: [{ time: 'action', spell: 'false-life', cost: 1 }] }, 'mine');
  const doc = packWith(packWith(null, blade, { id: 'mine', name: 'Mine' }, 'items'), charm, {}, 'items');
  const loaded = loadPack(doc);
  assert.ok(loaded.ok, JSON.stringify(loaded.problems));
  using(overlayOf([loaded.pack]), () => {
    let s = newGame(7);
    const hero = Object.values(s.entities).find((e) => e.side === 'party' && e.sheet).id;
    const act = (a) => { const r = apply(s, a, { role: 'dm', userId: 'local' }); assert.ok(r.ok, `${a.type}: ${r.error}`); s = r.state ?? s; return r; };
    act({ type: 'setPacks', packs: [{ id: 'mine', version: doc.pack.version, hash: hashOf(doc) }] });
    act({ type: 'give', actor: hero, item: blade.id, base: 'longsword' });
    act({ type: 'give', actor: hero, item: charm.id });
    const [b, c] = s.entities[hero].sheet.items;
    act({ type: 'equip', actor: hero, item: b.id });
    assert.equal(s.entities[hero].sheet.items[0].equipped, true);
    act({ type: 'use', actor: hero, item: c.id });
    assert.equal(s.entities[hero].sheet.items[1].charges, 2);
    assert.ok(s.entities[hero].tempHp > 0, 'False Life was cast from it');
  });
});

test('the reading of a half-made item says what is not filled in, and never calls an empty box unreadable', () => {
  const read = (more) => itemForm.read(finishItem({ ...blankItem(), name: 'Half', text: 'x', ...more }, 'mine')).lines.join('\n');
  const charged = named('charged');
  assert.match(itemForm.read(finishItem(charged, 'mine')).lines.join('\n'), /The spell it casts is not chosen yet\./);
  const cases = [
    [{ activate: charged.activate }, /The spell it casts is not chosen yet/],
    [{ activate: [newUse('effects')] }, /What it does is not chosen yet/],
    ...['damage', 'heal', 'tempHp', 'manual'].map((k) => [{ activate: [{ time: 'action', effects: [{ [k]: '' }] }] }, /One of its effects is not filled in yet/]),
    [{ activate: [{ time: 'action', effects: [{ save: 'dex', onFail: [{ damage: '', type: 'fire' }] }] }] }, /One of its effects is not filled in yet/],
    [{ activate: [{ time: 'action', effects: [{ dispel: 0 }] }] }, /\(not filled in yet\)/],
    [{ activate: [{ time: 'bonus', switch: { on: '', off: '' } }] }, /a button that has no words yet/],
    [{ attune: { by: [] } }, /which classes can attune to it is not ticked yet/],
    [{ category: 'weapon', wear: 'weapon', base: { weapon: [] } }, /which ones it may be is not ticked yet/],
    [{ category: 'armor', wear: 'armour', base: { armour: [] } }, /which ones it may be is not ticked yet/],
    [{ grants: { modifiers: [{ on: 'ac', op: 'add' }] } }, /A change has no amount yet/],
  ];
  for (const [more, says] of cases) {
    const got = read(more);
    assert.match(got, says);
    assert.doesNotMatch(got, /unreadable|undefined|does not know that spell|\(no text\)| {2}speed|to {2}| {2}can/i);
  }
  assert.deepEqual(charged.activate, [{ time: 'action', spell: '', cost: 1 }], 'the draft is not touched');
});

test('the message after Save names the screens, and attunement only when the item needs it', () => {
  const ring = savedWords('Band', 'Mine', { wear: 'ring', attune: true });
  assert.match(ring, /DM tools, Creatures, Give item,/);
  assert.match(ring, /under Item and wears it there\. It needs attunement: the player taps Attune there, then takes a Short Rest\./);
  const potion = savedWords('Draught', 'Mine', { wear: 'carried', activate: [{}] });
  assert.match(potion, /under Item and uses it there\.$/);
});

test('a pack is offered its own spells and the game\u2019s, never those of a pack whose id starts the same', () => {
  const pack = (id) => {
    const loaded = loadPack({ format: 'hextable-pack', v: 1, pack: { id, name: id, version: 1, license: 'own', attribution: 'x' }, spells: [{ ...structuredClone(CONTENT.spells.light), id: `hb-${id}-glimmer`, name: `Glimmer ${id}`, source: `homebrew:${id}`, checked: false }] });
    assert.ok(loaded.ok, JSON.stringify(loaded.problems));
    return loaded.pack;
  };
  // The table takes only one of the two, so the other is the pack being made: nothing of `p-q` is offered to a new pack `p`.
  using(overlayOf([pack('p-q')]), () => {
    const own = (id) => spellsFor(id).filter((x) => x.id.startsWith('hb-')).map((x) => x.id);
    assert.deepEqual(own('p'), []);
    assert.deepEqual(own('p-q'), ['hb-p-q-glimmer']);
    assert.ok(spellsFor('p').some((x) => x.id === 'light'));
  });
});
