// The monster builder (docs/specs/homebrew.md, "Build notes: B13, the monster builder"): a copy of every SRD monster opens in the form, lints clean and is saved
// unchanged; a monster made by hand is judged, tiered and read; the linter's sentences are written under their fields; what is saved is spawned by the engine's own
// action and a player is sent none of its numbers. The form is drawn on a stand-in page (no browser); the screen itself is the smoke pass (`monsterMaker`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Just enough of a page to draw on: nodes that keep their children, attributes and handlers.
const node = (tagName) => ({ tagName, children: [], dataset: {}, attrs: {}, append(...k) { this.children.push(...k); }, setAttribute(k, v) { this.attrs[k] = v; } });
globalThis.document = { createElement: node };

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'monstermaker-'));
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '../../client'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const M = await load('homebrewmonster.js');
const { packWith } = await load('homebrew.js');
const { lintEntry } = await load('shared/content/schema.js');
const { CONTENT } = await load('shared/content/index.js');
const { loadPack, overlayOf, using } = await load('shared/content/registry.js');
const { apply } = await load('shared/engine.js');
const { view } = await load('shared/view.js');
const { newGame } = await load('shared/scenario.js');
const { hashOf } = await load('shared/content/packs.js');

const all = (n, out = []) => { out.push(n); for (const k of n.children ?? []) all(k, out); return out; };
// The monster's sections drawn with stand-ins for the screen's own controls, which write each field's path as the screen's do.
function draw(entry, fresh = false) {
  const fields = new Map(), labels = [], sets = new Map();
  const at = (path, ...kids) => { const n = node('div'); n.dataset.at = path; n.append(...kids); return n; };
  const ctx = {
    fields, shapes: M.monsterShapes(), opened: new Set(), changed() {}, redraw() {},
    steps: (h, key, path) => at(path),
  };
  const field = (path, label, value, set) => { fields.set(path, { label }); sets.set(path, set); return at(path); };
  const ui = {
    ctx, fields, pack: 'mine', fresh, changed() {}, redraw() {},
    text: field, dice: field, number: field, select: (path, label, value, options, set) => field(path, label, value, set),
    check: (label) => { labels.push(label); return node('label'); },
    group: (label, ...kids) => { const n = node('fieldset'); n.append(...kids); return n; },
    folding: (name, label, kids) => at(undefined, ...kids),
    steps: (owner, xs, path) => at(path),
  };
  const nodes = M.monsterSections(entry, ui).flatMap((x) => all(x));
  const has = (path) => [...nodes.map((n) => n.dataset.at), ...fields.keys()].some((p) => p === path || p?.startsWith(`${path}.`) || p?.startsWith(`${path}[`));
  return { nodes, has, labels, fields, sets };
}

// An SRD monster as a table's own: a new id, a new name, not checked, as the form's copy makes it.
function copied(id, name = 'Bog Hulk') {
  const e = M.blankMonster();
  e.name = name; M.applyCopy(e, id);
  return e;
}
// A monster made as the form makes one.
function lurker() {
  const e = M.blankMonster();
  Object.assign(e, { name: 'Marsh Lurker', text: 'A grey thing in the reeds.', cr: 2, ...M.atRating(2), ac: 14, hp: 39 });
  const a = M.newAction('melee', e.actions); e.actions.push(a);
  M.rename(e, e.actions, a, 'Claw', 'action'); a.text = 'It rakes one creature.'; a.effects[0].onHit[0].damage = '2d6+3';
  return e;
}

test('every SRD monster can be copied: it lints clean under a name of its own, opens with a control for what it holds, and is not changed by being drawn or saved again', () => {
  for (const id of Object.keys(CONTENT.monsters)) {
    const e = M.finishMonster(copied(id), 'mine'), was = JSON.stringify(e);
    assert.deepEqual(M.monsterProblems(e, 'mine'), [], id);
    assert.equal(e.checked, false, id);
    assert.equal(e.mount, undefined, id);
    const p = draw(e);
    assert.equal(JSON.stringify(e), was, `${id} was changed by being drawn`);
    assert.equal(JSON.stringify(M.finishMonster(e, 'mine', e.id, e)), was, `${id} was changed by being saved`);
    for (const key of Object.keys(e)) {
      if (['id', 'source', 'checked', 'tier'].includes(key)) continue;
      // Lists of ticks are drawn through `ui.group`, which the stand-in does not name.
      if (['resist', 'vulnerable', 'immune', 'conditionImmune'].includes(key)) assert.ok(p.fields.has(key), `${id}: ${key}`);
      else assert.ok(p.has(key), `${id}: ${key} has no control`);
    }
    for (const [i, a] of e.actions.entries()) for (const key of ['name', 'text', ...(a.multiattack ? ['multiattack'] : ['effects', 'target'])]) assert.ok(p.has(`actions[${i}].${key}`), `${id}: actions[${i}].${key}`);
  }
});

test('a copy keeps the name and the description the DM wrote, and asks before it throws other work away', () => {
  const e = M.blankMonster();
  assert.equal(M.hasWork(e), false);
  M.applyCopy(e, 'ogre-zombie');
  assert.equal(e.name, '');
  assert.equal(e.text, CONTENT.monsters['ogre-zombie'].text);
  assert.equal(M.hasWork(e), false, 'another SRD monster may be picked without a question');
  M.applyCopy(e, 'goblin-warrior');
  assert.equal(e.text, CONTENT.monsters['goblin-warrior'].text, 'an SRD description follows the copy');
  e.name = 'Nib'; e.text = 'Mine.'; e.hp = 99;
  assert.equal(M.hasWork(e), true);
  M.applyCopy(e, 'ogre-zombie');
  assert.deepEqual([e.name, e.text, e.hp], ['Nib', 'Mine.', CONTENT.monsters['ogre-zombie'].hp]);
});

test('a challenge rating fills in the XP and Proficiency Bonus of the SRD\u2019s own monsters of that rating', () => {
  assert.deepEqual(M.atRating(2), { xp: 450, pb: 2 });
  const e = M.blankMonster(), p = draw(e);
  p.sets.get('cr')('5');
  assert.deepEqual([e.cr, e.xp, e.pb], [5, CONTENT.monsters['air-elemental'].xp, CONTENT.monsters['air-elemental'].pb]);
});

test('an action is named by an id made of its name, and what names it follows a new name or goes with it', () => {
  const e = lurker(), bite = M.newAction('melee', e.actions);
  e.actions.push(bite); M.rename(e, e.actions, bite, 'Claw', 'action');
  assert.deepEqual(e.actions.map((a) => a.id), ['claw', 'claw-2']);
  const multi = M.newAction('multi', e.actions); e.actions.push(multi);
  assert.deepEqual(multi.multiattack, [{ action: 'claw', times: 2 }]);
  M.rename(e, e.actions, e.actions[0], 'Talon', 'action');
  assert.equal(multi.multiattack[0].action, 'talon');
  M.relabel(e, 'talon', null);
  assert.deepEqual(multi.multiattack, []);
  // One that came with a copy keeps its id: the engine knows some by it.
  const c = copied('goblin-warrior'), was = c.traits.map((t) => t.id);
  if (c.traits.length) { M.rename(c, c.traits, c.traits[0], 'Something else', 'trait'); assert.equal(c.traits[0].id, was[0]); }
});

test('the tier is worked out: all by hand is manual, a trait in words or a step by hand is assist, and the DM may say the description says more', () => {
  assert.equal(M.finishMonster(lurker(), 'mine').tier, 'auto');
  const words = lurker(), t = M.newTrait(words.traits); words.traits.push(t); Object.assign(t, { name: 'Reed Born', text: 'Unseen in reeds.' });
  assert.equal(M.finishMonster(words, 'mine').tier, 'assist');
  const hand = lurker(); hand.actions[0].effects[0].onHit.push({ manual: 'It drags the target under.' });
  assert.equal(M.finishMonster(hand, 'mine').tier, 'assist');
  const only = lurker(); only.actions = [{ ...M.newAction('manual', []), name: 'Whisper', text: 'It whispers.', effects: [{ manual: 'The DM says what it whispers.' }] }];
  assert.equal(M.finishMonster(only, 'mine').tier, 'manual');
  const more = lurker(); more.tier = 'assist';
  assert.equal(M.finishMonster(more, 'mine').tier, 'assist');
  assert.deepEqual(M.monsterProblems(M.finishMonster(hand, 'mine'), 'mine'), []);
});

test('each sentence of the linter is written under its field, the unnamed and the unfilled all at once', () => {
  const at = (e) => M.monsterProblems(M.finishMonster(e, 'mine'), 'mine');
  assert.deepEqual(at(M.blankMonster()).map((p) => p.at), ['name', 'text', 'actions']);
  assert.match(at(M.blankMonster())[1].say, /what the monster is/);
  const e = M.blankMonster(); e.actions.push(M.newAction('melee', e.actions));
  assert.deepEqual(at(e).map((p) => p.at).sort(), ['actions[0].name', 'actions[0].text', 'name']);
  const dice = lurker(); dice.actions[0].effects[0].onHit[0].damage = '';
  assert.deepEqual(at(dice), [{ at: 'actions[0].effects[0].onHit[0].damage', say: 'needs dice, like 1d8+3' }]);
  const reach = lurker(); delete reach.actions[0].target.creature.reach;
  assert.deepEqual(at(reach).map((p) => p.at), ['actions[0].target.creature.reach']);
  const taken = lurker(); taken.name = 'Ogre Zombie';
  assert.deepEqual(at(taken).map((p) => p.at), ['name']);
});

test('each range box writes its own number only, and a box left empty is said under it', () => {
  const e = lurker(), bow = M.newAction('ranged', e.actions);
  e.actions.push(bow); M.rename(e, e.actions, bow, 'Spine', 'action'); bow.text = 'It throws a spine.'; bow.effects[0].onHit[0].damage = '1d6';
  const long = (path) => `actions[1].target.creature.range.${path}`, c = bow.target.creature, box = (n, v) => draw(e).sets.get(long(n))(v), at = () => M.monsterProblems(M.finishMonster(e, 'mine'), 'mine').map((p) => p.at);
  box(0, null);
  assert.deepEqual(c.range, [null, 320], 'emptying Range does not copy the long range into it');
  assert.deepEqual(at(), [long(0)]);
  box(1, null);
  assert.equal(c.range, undefined);
  box(1, 600);
  assert.deepEqual(c.range, [null, 600]);
  assert.ok(at().includes(long(0)));
  box(1, null); box(0, 60);
  assert.deepEqual(c.range, [60, null], 'the first key of 600 is not copied to the other box');
  assert.deepEqual(at(), [long(1)]);
  assert.doesNotThrow(() => M.readDraft(M.finishMonster(e, 'mine')));
  box(1, 120);
  assert.deepEqual(at(), []);
});

test('a casting trait\u2019s spells are held to what the table checks: an unknown one, and one that needs the DC, are said under the spells', () => {
  const e = lurker(), t = M.newTrait(e.traits); e.traits.push(t);
  Object.assign(t, { name: 'Spellcasting', text: 'It casts.', cast: { ability: 'int', groups: [{ spells: ['firebolt'], atWill: true }] } });
  const run = () => M.monsterProblems(M.finishMonster(e, 'mine'), 'mine'), under = 'traits[0].cast.groups[0].spells';
  let p = run();
  assert.deepEqual(p.map((x) => x.at), [under]);
  assert.match(p[0].say, /"firebolt" is not a spell/);
  t.cast.groups[0].spells = ['fireball'];
  p = run();
  assert.deepEqual(p.map((x) => x.at), [under]);
  assert.match(p[0].say, /saving throw.*Spell save DC/);
  t.cast.dc = 10;      // 8 + Proficiency Bonus 2 + Intelligence 0
  assert.deepEqual(run(), []);
  assert.equal(loadPack(packWith(null, M.finishMonster(e, 'mine'), { id: 'mine', name: 'Mine' }, 'monsters')).ok, true);
});

test('the assist that a trait in words earned goes with the trait, and the DM\u2019s own tick stays until unticked', () => {
  const made = lurker(), t = M.newTrait(made.traits); made.traits.push(t); Object.assign(t, { name: 'Reed Born', text: 'Unseen in reeds.' });
  const saved = M.finishMonster(made, 'mine');
  assert.equal(saved.tier, 'assist');
  const open = structuredClone(saved); open.traits = [];
  assert.equal(M.finishMonster(open, 'mine', saved.id, saved).tier, 'auto');
  const ticked = lurker(); ticked.tier = 'assist';
  const kept = M.finishMonster(ticked, 'mine'), again = structuredClone(kept);
  again.hp = 40;
  assert.equal(M.finishMonster(again, 'mine', kept.id, kept).tier, 'assist');
  again.tier = 'auto';
  assert.equal(M.finishMonster(again, 'mine', kept.id, kept).tier, 'auto');
});

test('the reading says the damage the dice average, and a half-made draft says what is not filled in', () => {
  const read = M.readDraft(M.finishMonster(lurker(), 'mine'));
  assert.ok(read.lines.some((l) => l.includes('the damage averages 10 when it hits')), read.lines.join('\n'));
  const half = lurker(); half.actions[0].effects[0].onHit[0].damage = '';
  const lines = M.readDraft(M.finishMonster(half, 'mine')).lines.join('\n');
  assert.match(lines, /One effect is not filled in yet\./);
  assert.doesNotMatch(lines, /undefined|unreadable dice/);
});

test('a saved monster goes into a pack, then its next version, is placed by the DM\u2019s spawn, and a player is sent none of its numbers', () => {
  const made = lurker(); Object.assign(made, { ac: 17, hp: 93 }); made.text = 'SECRETWORDS';
  const e = M.finishMonster(made, 'mine'), head = { id: 'mine', name: 'Mine' };
  assert.deepEqual(lintEntry('monsters', e, { pack: 'mine' }), []);
  const one = packWith(null, e, head, 'monsters');
  assert.equal(one.pack.attribution, 'Made by the DM in the monster builder');
  assert.equal(loadPack(one).ok, true, JSON.stringify(loadPack(one).problems));
  const two = packWith(one, M.finishMonster(copied('ogre-zombie'), 'mine'), head, 'monsters');
  assert.equal(two.pack.version, 2);
  assert.equal(loadPack(two).ok, true, JSON.stringify(loadPack(two).problems));
  using(overlayOf([loadPack(two).pack]), () => {
    const dm = { role: 'dm', userId: 'dm' }, s = newGame(7);
    const packs = apply(s, { type: 'setPacks', packs: [{ id: 'mine', version: two.pack.version, hash: hashOf(two) }] }, dm);
    assert.ok(packs.ok, packs.error);
    let done = false;
    for (let q = -8; q <= 8 && !done; q++) for (let r = -8; r <= 8 && !done; r++) done = apply(s, { type: 'spawn', monster: e.id, at: { q, r } }, dm).ok;
    assert.ok(done, 'no cell takes it');
    const foe = Object.values(s.entities).find((c) => c.tpl === e.id);
    assert.deepEqual([foe.hp, foe.ac], [93, 17]);
    const sent = view(s, { role: 'player', userId: 'p1' }), theirs = JSON.stringify(sent);
    assert.ok(!theirs.includes('SECRETWORDS') && !theirs.includes('2d6+3'), 'the block stays with the DM');
    const seen = sent.entities?.[foe.id];
    // Of a foe it sees a player has that it is up (hp 1, engine view-seen.js) and no number of the block.
    if (seen) assert.deepEqual([seen.ac, seen.maxHp, seen.actions, seen.abil, seen.hp], [undefined, undefined, undefined, undefined, 1]);
  });
});

test('the message after Save says how to place it', () => {
  assert.match(M.savedWords('Nib', 'Mine'), /DM tools, Add monsters.*never its numbers/);
});
