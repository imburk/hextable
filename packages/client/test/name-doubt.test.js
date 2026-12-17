// #1884 (replay KT24, 17 Dec): a name drawn over another creature's body took two of five taps meant for that body, and an attack goes on the tap itself. Where the name's creature is not the only one the tap could be for and the armed action could be
// aimed at both, the first tap asks (tilepick.js `nameDoubt`, hints.js `doubtWords`, app.js `friendGate`) and the same tap again goes. Pure parts here; the wiring is read as text; the browser pass is scripts/smoke/nametap.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nameDoubt, nameOrBody, takeName } from '../tilepick.js';
import { doubtWords, doubtGo } from '../hints.js';

const all = () => true, only = (...ids) => (id) => ids.includes(id);
const on = (id, far, exact = true) => ({ id, far, exact });

test('a name taking the tap from another creature\'s body is in doubt where the action could be aimed at both', () => {
  const raw = { id: 'imp', far: 30, named: [on('gargoyle', 22)] };
  assert.deepEqual(nameDoubt(raw, { may: all, aim: all }), { took: 'gargoyle', other: 'imp' });
});
test('where only one of the two can be aimed at, one tap goes as it did', () => {
  const raw = { id: 'imp', far: 30, named: [on('gargoyle', 22)] };
  assert.equal(nameDoubt(raw, { may: all, aim: only('gargoyle') }), null);       // the body is out of reach or behind a wall
  assert.equal(nameDoubt(raw, { may: all, aim: only('imp') }), null);            // the name's creature cannot be taken: the tap is refused as before, nothing is sent
  assert.equal(nameDoubt(raw, { may: only('gargoyle'), aim: all }), null);       // the body is a friend, or not a foe: not what the attack is for
  assert.equal(nameDoubt(raw, { may: only('imp'), aim: all }), null);            // the name does not count at all
});
test('where body and name agree, or the body is nearer, or only the margin of a name is on it, nothing is in doubt', () => {
  assert.equal(nameDoubt({ id: 'imp', far: 30, named: [on('imp', 30)] }, { aim: all }), null);
  assert.equal(nameDoubt({ id: 'imp', far: 15, named: [on('gargoyle', 22)] }, { aim: all }), null);
  assert.equal(nameDoubt({ id: 'imp', far: 22, named: [on('gargoyle', 22)] }, { aim: all }), null);
  assert.equal(nameDoubt({ id: 'imp', far: 30, named: [on('gargoyle', 22, false)] }, { aim: all }), null);
  assert.equal(nameDoubt({ id: 'imp', named: [on('gargoyle', 22)] }, { aim: all }), null);       // a body that cannot be compared wins, as `nameOrBody` has it
  assert.equal(nameDoubt({ id: 'imp', far: 30, named: [] }, { aim: all }), null);
  assert.equal(nameDoubt({ id: 'imp', far: 30 }, { aim: all }), null);
});
test('a name over bare ground, with no other label under the tap, is one tap', () => {
  assert.equal(nameDoubt({ id: null, named: [on('gargoyle', 22)] }, { aim: all }), null);
  assert.equal(nameDoubt({ id: null, named: [on('gargoyle', 22, false)] }, { aim: all }), null);
  assert.equal(nameDoubt({ id: null, named: [] }, { aim: all }), null);
  assert.equal(nameDoubt({ named: [on('gargoyle', 22)] }, { aim: all }), null);
});
test('a name\'s margin against another name, or two names over each other, is in doubt', () => {
  assert.deepEqual(nameDoubt({ id: null, named: [on('imp', 18, false), on('gargoyle', 22, true)] }, { aim: all }), { took: 'gargoyle', other: 'imp' });       // inside the farther name, the margin of the nearer
  assert.deepEqual(nameDoubt({ id: null, named: [on('imp', 18, true), on('gargoyle', 22, true)] }, { aim: all }), { took: 'imp', other: 'gargoyle' });
  assert.deepEqual(nameDoubt({ id: null, named: [on('imp', 18, false), on('gargoyle', 22, false)] }, { aim: all }), { took: 'imp', other: 'gargoyle' });
});
test('the other name counts only if its creature may be aimed at, and not its margin where margins count for nothing', () => {
  const named = [on('imp', 18, false), on('gargoyle', 22, true)];
  assert.equal(nameDoubt({ id: null, named }, { aim: only('gargoyle') }), null);
  assert.equal(nameDoubt({ id: null, named }, { may: only('gargoyle'), aim: all }), null);       // a friend's name is ground
  assert.equal(nameDoubt({ id: null, named }, { aim: all, margin: false }), null);               // beside a lit wall only the label itself takes the tap
  assert.deepEqual(nameDoubt({ id: null, named: [on('imp', 18, true), on('gargoyle', 22, true)] }, { aim: all, margin: false }), { took: 'imp', other: 'gargoyle' });
});
test('a doubt is exactly where takeName takes the tap away from what the ray met, or chooses between names', () => {
  const posOf = () => ({ q: 1, r: 1, z: 0 });
  for (const raw of [{ id: 'imp', far: 30, named: [on('gargoyle', 22)] }, { id: 'imp', far: 15, named: [on('gargoyle', 22)] }, { id: null, hex: { q: 0, r: 0 }, named: [on('imp', 18, false), on('gargoyle', 22)] }, { id: null, hex: { q: 0, r: 0 }, named: [on('imp', 18)] }]) {
    const taken = takeName(raw, posOf), d = nameDoubt(raw, { aim: all });
    if (d) { assert.ok(taken.byName, 'a doubt is only where a name took the tap'); assert.equal(taken.id, d.took); assert.notEqual(d.other, d.took); }
  }
  assert.equal(nameOrBody({ bodyId: 'imp', bodyFar: 30, named: [on('gargoyle', 22)] }), 'gargoyle');
});
test('a fly column and the plane of one are never in doubt', () => {
  assert.equal(nameDoubt({ block: 3, id: 'imp', far: 30, named: [on('gargoyle', 22)] }, { aim: all }), null);
  assert.equal(nameDoubt({ plane: true, id: 'imp', far: 30, named: [on('gargoyle', 22)] }, { aim: all }), null);
  assert.equal(nameDoubt(null, { aim: all }), null);
});

test('the words: the one the tap is taken for, the one it may have been, and what the next tap does', () => {
  assert.equal(doubtWords({ took: 'Gargoyle 2', other: 'Imp 1', touch: true }), 'Gargoyle 2, not Imp 1? Tap again to attack Gargoyle 2');
  assert.equal(doubtWords({ took: 'Gargoyle 2', other: 'Imp 1' }), 'Gargoyle 2, not Imp 1? Click again, or press Enter, to attack Gargoyle 2');
  assert.equal(doubtWords({ took: 'Ogre', other: 'Imp', verb: 'use Shove on', touch: true }), 'Ogre, not Imp? Tap again to use Shove on Ogre');
  assert.doesNotMatch(doubtWords({ took: 'A', other: 'B', touch: true }), /click|Enter/i);
  assert.equal(doubtGo('attack', 'Gargoyle 2'), 'Attack Gargoyle 2');
  assert.equal(doubtGo('use Shove on', 'Ogre'), 'Use Shove on Ogre');
});

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
test('the app asks first only for an attack, an action and a feature, through the question there is, and sends nothing on the first tap', () => {
  const f = app.slice(app.indexOf('function friendGate('), app.indexOf('// #1750: a step that leaves a foe'));
  assert.match(f, /friendAsk = \{ id: tapped\.id, send, \.\.\.\(doubt \? \{ doubt \} : \{\}\) \}/);
  assert.ok(f.indexOf('friendAsk?.id === tapped.id') < f.indexOf('needsConfirm('), 'the same creature tapped again goes whatever the second tap was on');
  assert.match(f, /if \(doubt\) keyMark = \{ id: tapped\.id/, 'the mark of the V key');
  const w = app.slice(app.indexOf('function namesWanted(raw0) {'), app.indexOf('R.onTap = (raw0)'));
  assert.match(w, /aim: \(id\) => !!ids\?\.includes\(id\)/, 'an attack or an action: who it can be aimed at now');
  assert.match(w, /mode\.kind === 'feature' \? \{ aim:/, 'a feature goes on the tap');
  assert.doesNotMatch(w.slice(w.indexOf("if (mode.kind === 'follow')"), w.indexOf('if (!e ||')), /aim/, 'following is not asked');
  assert.match(app, /const doubt = raw\.byName && names\.aim \? nameDoubt\(raw0, names\) : null/);
  assert.equal((app.match(/, doubt\); \}/g) ?? []).length, 2, 'the attack and the action');
  assert.match(app, /friendGate\(e, tapped, send, doubt\)/, 'the feature');
  assert.match(app, /if \(friendAsk\?\.doubt\) \{ hint = doubtWords\(/);
  assert.match(app, /if \(keyMark\?\.doubt && !friendAsk\?\.doubt\) keyMark = null/, 'the mark goes with the question');
  assert.doesNotMatch(app.slice(app.indexOf("mode.kind === 'spell') {\n    const sp = aimOf();\n    if (dirAgain())"), app.indexOf('// #1724: a tap on the hex beside')), /doubt/, 'a spell marks first and keeps its way');
});
