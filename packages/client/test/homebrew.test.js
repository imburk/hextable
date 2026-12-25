// The spell builder's own arithmetic (homebrew.js, docs/specs/homebrew.md B9): the entry it saves, the pack it puts it in, the tier it works out, and
// which field a sentence of the linter is written under. The screen itself is the smoke pass (scripts/smoke/homebrew.mjs, `builder`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'homebrew-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { blankSpell, blankStep, FORM_STEPS, kindOf, slugOf, tierOf, problemsOf, packTaken, isBehind, finish, packWith, placeProblems, endsOf, rangeAsk } = await load('homebrew.js');
const { lintEntry, CONDITIONS } = await load('shared/content/schema.js');
const { readEntry } = await load('shared/content/reader.js');
const { loadPack } = await load('shared/content/registry.js');
const { vetAdd, vetUpdate } = await load('shared/content/packs.js');
const { CONTENT } = await load('shared/content/index.js');
const SAMPLE = JSON.parse(readFileSync(join(here, '../../rules/test/fixtures/sample-pack.json'), 'utf8'));

const ember = () => ({ ...blankSpell(), name: 'Ember Burst', level: 3, range: 150, classes: ['wizard'], text: 'A burst of embers.', target: { area: { shape: 'sphere', size: 20 } },
  effects: [{ save: 'dex', half: true, onFail: [{ damage: '8d6', type: 'fire' }] }], higher: { slot: { damage: '1d6' } } });
const placed = (e) => placeProblems(e, lintEntry('spells', e, { pack: 'mine' }));

test('Ember Burst from the form passes the linter, is played by the engine and reads as Decision 6 says', () => {
  const e = finish(ember(), 'mine');
  assert.equal(e.id, 'hb-mine-ember-burst');
  assert.deepEqual(lintEntry('spells', e, { pack: 'mine' }), []);
  assert.equal(e.tier, 'auto');
  const r = readEntry('spell', e);
  for (const l of ['Each creature in a 20-foot sphere makes a Dexterity saving throw.', 'On a failure it takes 8d6 fire damage; on a success, half.', 'Cast with a higher slot, +1d6 for each level above 3rd.']) assert.ok(r.lines.includes(l), l);
});

test('the tier is worked out: by hand alone is manual, a part for the DM is assist, and an SRD spell gets the tier it has', () => {
  assert.equal(tierOf({ ...ember(), effects: [{ manual: 'It rains.' }] }), 'manual');
  assert.equal(tierOf({ ...ember(), effects: [...ember().effects, { manual: 'It rains.' }] }), 'assist');
  assert.equal(tierOf({ ...ember(), effects: [{ save: 'dex', onFail: [{ manual: 'It rains.' }] }] }), 'assist');
  assert.equal(tierOf({ ...ember(), effects: [{ save: 'dex', onFail: [{ condition: 'blinded' }] }] }), 'assist', 'nothing ends it but the DM');
  for (const s of Object.values(CONTENT.spells)) { const t = finish(s, 'mine', s.id, s).tier; if (s.tier === 'manual') assert.notEqual(t, 'auto', s.id); else assert.equal(t, s.tier, s.id); }
});

test('a sentence of the linter is written under the field it is about', () => {
  const at = (change) => placed({ ...finish(ember(), 'mine'), ...change });
  assert.deepEqual(at({ effects: [{ save: 'dex', half: true, onFail: [{ damage: 'x', type: 'fire' }] }] }), [{ at: 'effects[0].onFail[0].damage', say: 'must be dice like 2d6+3' }]);
  assert.equal(at({ higher: { slot: { damage: 'x' } } })[0].at, 'higher.slot.damage');
  assert.equal(at({ level: 0, higher: { level: { 5: 'x' } } })[0].at, 'higher.level.5');
  assert.equal(at({ name: '' })[0].at, 'name');
  assert.equal(at({ name: 'Fireball' })[0].at, 'name');
  assert.equal(at({ text: '' })[0].at, 'text');
  assert.equal(at({ range: 0 })[0].at, 'range');
  assert.equal(at({ target: { area: { shape: 'sphere', size: null } } })[0].at, 'target.area.size');
  assert.equal(at({ target: { creature: { count: 0 } }, higher: { slot: { damage: '1d6' } } })[0].at, 'target.creature.count');
  assert.ok(at({ effects: [{ save: 'dex', half: true, onFail: [{ damage: '900d6', type: 'fire' }] }] }).some((p) => p.at === 'effects[0].onFail[0].damage'));
  assert.deepEqual(at({ effects: [{ save: 'dex', onFail: [] }, { attack: 'ranged', kind: 'spell', onHit: [] }] }).map((p) => p.at), ['effects[0].onFail', 'effects[1].onHit']);
  assert.deepEqual(at({ effects: [] }).map((p) => p.at), ['effects']);
  assert.deepEqual(at({ tier: 'manual', effects: [{ manual: 'Yes.' }, { manual: '' }] }).map((p) => p.at), ['effects[1].manual']);
});

test('all that is missing is said at once, though the linter stops at its first kind of problem, and a sound spell has nothing said of it', () => {
  const ats = (e) => problemsOf(finish(e, 'mine'), 'mine').map((p) => p.at).sort();
  assert.deepEqual(ats(blankSpell()), ['effects', 'name', 'text']);
  assert.deepEqual(ats({ ...blankSpell(), range: null, target: { area: { shape: 'sphere', size: null } }, effects: [blankStep('save'), blankStep('heal')] }), ['effects[0].onFail[0].damage', 'effects[1].heal', 'name', 'range', 'target.area.size', 'text']);
  assert.deepEqual(ats(ember()), []);
  const e = finish({ ...ember(), name: '' }, 'mine'); problemsOf(e, 'mine'); assert.equal(e.name, '', 'the draft itself is not filled in');
});

test('every effect the menu adds, filled in, and every condition it offers, passes the linter', () => {
  const fill = (s) => { if ('damage' in s) s.damage = '1d6'; if ('heal' in s) s.heal = '1d8'; if ('manual' in s) s.manual = 'It rains.'; for (const v of Object.values(s)) if (Array.isArray(v)) v.forEach(fill); return s; };
  for (const effects of [...FORM_STEPS.map((k) => [fill(blankStep(k))]), ...CONDITIONS.map((condition) => [{ condition }])]) for (const duration of ['instant', '1 minute']) {
    const e = finish({ ...ember(), higher: undefined, duration, effects }, 'mine'); delete e.higher;
    assert.deepEqual(lintEntry('spells', e, { pack: 'mine' }), [], JSON.stringify(effects));
    assert.equal(kindOf(effects[0]) !== null, true);
  }
  assert.equal(kindOf({ move: 10, dir: 'away' }), null);
  assert.equal(kindOf({ attack: 'melee', kind: 'weapon', bonus: 5, onHit: [] }), null);
});

test('a new pack, then its next version: the table takes both, and nothing in the pack is lost', () => {
  const e = finish(ember(), 'mine'), one = packWith(null, e, { id: 'mine', name: 'Mine' }), first = vetAdd([], one);
  assert.ok(first.ok, first.problems?.join(' '));
  const two = packWith(one, { ...e, name: 'Ember Bloom' }), second = vetUpdate([first.record], two);
  assert.ok(second.ok, second.problems?.join(' '));
  assert.equal(two.pack.version, 2); assert.equal(two.spells.length, 1); assert.equal(two.spells[0].name, 'Ember Bloom'); assert.equal(one.spells[0].name, 'Ember Burst', 'the old document is not touched');
  const more = packWith(SAMPLE, finish(ember(), 'sample'));
  assert.ok(loadPack(more).ok);
  assert.equal(more.spells.length, SAMPLE.spells.length + 1);
  for (const k of Object.keys(SAMPLE)) if (!['pack', 'spells'].includes(k)) assert.deepEqual(more[k], SAMPLE[k]);
});

test('a spell made elsewhere keeps its id and everything in it', () => {
  for (const s of SAMPLE.spells) assert.deepEqual({ ...finish(s, 'sample', s.id, s), tier: s.tier }, s);
});

test('names become ids, and a condition\'s ending is known by its words', () => {
  assert.equal(slugOf("Élan's  Big -- Fire!", 36), 'elans-big-fire');
  assert.equal(slugOf('a'.repeat(19) + ' b', 20), 'a'.repeat(19));
  assert.equal(endsOf(undefined), 'none'); assert.equal(endsOf({ of: 'target', on: 'turnEnd' }), 'targetEnd');
  assert.equal(endsOf({ on: 'save', save: 'wis', at: 'turnEnd' }), 'save'); assert.equal(endsOf({ on: 'save', save: 'wis', at: 'damaged' }), 'kept');
});

test('a new pack may not take the id of a pack on the table, nor of one the browser keeps but could not load', () => {
  const list = [{ id: 'mine' }], dropped = [{ id: 'my-homebrew', reason: 'x', held: true }, { id: 'gone', reason: 'x', held: false }, { id: '', reason: 'x', held: false }];
  assert.match(packTaken('mine', list, dropped), /already has a pack/);
  assert.match(packTaken('my-homebrew', list, dropped), /could not be loaded/);
  assert.equal(packTaken('gone', list, dropped), null, 'nothing is kept of it: nothing can be lost');
  assert.equal(packTaken('other', list, dropped), null);
});

test('a draft is behind when it has changes and its spell has changed in the pack since', () => {
  const base = finish(ember(), 'mine'), mine = { ...base, range: 60 }, theirs = { ...base, level: 4 };
  assert.equal(isBehind({ entry: mine, base }, theirs), true);
  assert.equal(isBehind({ entry: mine, base }, base), false, 'the pack is as it was');
  assert.equal(isBehind({ entry: base, base }, theirs), false, 'nothing of the DM\'s to lose: the draft follows the pack');
  assert.equal(isBehind({ entry: theirs, base }, theirs), false, 'both made the same change');
  assert.equal(isBehind({ entry: mine, base }, null), false);
});

test('#2181: a range beyond a mile is asked about, not refused; a work limit is said in plain words', () => {
  assert.equal(rangeAsk(5280), '');
  assert.equal(rangeAsk('touch'), '');
  assert.match(rangeAsk(99999), /more than a mile.*still save/);
  assert.deepEqual(lintEntry('spells', finish({ ...ember(), range: 99999 }, 'mine'), { pack: 'mine' }), []);
  const big = finish({ ...ember(), target: { creature: { count: 20 } }, effects: Array.from({ length: 20 }, () => ({ damage: '50d12', type: 'fire' })), higher: {} }, 'mine');
  delete big.higher;
  const says = problemsOf(big, 'mine').map((p) => p.say).join(' | ');
  assert.match(says, /^This spell can roll [\d,]+ dice in one casting\. The most is 900\. Use fewer dice or fewer targets\.$/);
});
