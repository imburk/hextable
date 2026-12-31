// #1897: with an aim armed, a tap on a creature is the aim whichever part was touched (the "up 5 ft" badge of a flier lay over its name and bar and took their taps), and a tap on anything else never puts the aim away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apply } from '../../rules/src/engine.js';
import { newGame } from '../../rules/src/scenario.js';
import { view } from '../../rules/src/view.js';
import { TAP_WORDS } from '../hints.js';
import { tagDoubt } from '../tilepick.js';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after } from 'node:test';
// #2355: the module asks the rules which refusals are for something solid between, so it is read beside them, as the page lays them (`./shared`).
const laid = mkdtempSync(join(tmpdir(), 'armedtap-'));
cpSync(new URL('../../rules/src', import.meta.url), join(laid, 'shared'), { recursive: true });
cpSync(new URL('..', import.meta.url), laid, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(laid, { recursive: true, force: true }));
const { armedTap, tagTap, tagHit, strikeWords, strikeAsked, strikePress, openTap, firstHeroes, NO_AIM, PARTS } = await import(pathToFileURL(join(laid, 'armedtap.js')));

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const ARMED = ['attack', 'action', 'spell', 'feature', 'follow'];

test('armed x part touched x may be aimed at: a creature aim takes every part, and what cannot be aimed at says so and leaves the aim', () => {
  for (const kind of ARMED) for (const part of PARTS) {
    assert.equal(armedTap({ kind, part, may: true }), 'aim', `${kind} ${part}`);
    assert.equal(armedTap({ kind, part, may: false }), 'say', `${kind} ${part} that cannot be aimed at`);
  }
});
test('no part of any creature puts an armed aim away, whatever the creature is', () => {
  const gone = [];
  for (const kind of [...ARMED, 'summon', 'drift', 'roll', 'leap']) for (const part of PARTS) for (const creature of [true, false]) for (const may of [true, false]) for (const own of [false, true]) {
    const r = armedTap({ kind, part, creature, may, own });
    if (r === 'select' || (r === 'column' && !own)) gone.push({ kind, part, creature, may, own, r });
  }
  assert.deepEqual(gone, [], 'only the hero\'s own tag, the way to the column of heights, may leave the aim');
});
test('an aim that is a hex, an area or a place takes a name, a bar, a mark and a tag as the ground drawn under it', () => {
  for (const kind of ['spell', 'drift', 'roll']) for (const part of PARTS) assert.equal(armedTap({ kind, creature: false, part }), 'ground', `${kind} ${part}`);
});
test('with nothing armed a body selects, a name, bar or mark is the ground under it (#1881), a tag opens the column', () => {
  assert.equal(armedTap({ kind: 'move', part: 'body' }), 'select');
  for (const part of ['name', 'bar', 'mark']) assert.equal(armedTap({ kind: 'move', part }), 'ground');
  for (const kind of NO_AIM) assert.equal(armedTap({ kind, part: 'badge' }), 'column', kind);
});
test('the hero\'s own tag is the way to the column of heights, armed or not', () => {
  for (const kind of [...ARMED, 'move']) assert.equal(armedTap({ kind, part: 'badge', own: true }), 'column');
  assert.equal(tagTap({ kind: 'attack', own: true }), 'open');
});
test('the tag of another creature is a tap on it while an aim is armed, and what it always was otherwise', () => {
  for (const kind of [...ARMED, 'summon', 'drift', 'roll', 'leap', 'cmdTp', 'recall']) assert.equal(tagTap({ kind }), 'aim', kind);
  for (const kind of ['move', 'fly', 'party', 'spawn', 'place', 'encounter', 'owed']) assert.equal(tagTap({ kind }), 'open', kind);
  assert.equal(tagTap({}), 'open');
});
test('the hit of a tag is the body of its creature, alone, unless the caller says it is in doubt', () => {
  const h = tagHit({ id: 'm7', pos: { q: 2, r: -1, z: 5 } }, 'touch');
  assert.deepEqual(h, { id: 'm7', hex: { q: 2, r: -1, z: 5 }, along: ['m7'], pointer: 'touch' });
  assert.equal(h.named, undefined); assert.equal(h.tagDoubt, undefined);
  assert.deepEqual(tagHit({ id: 'm7', pos: { q: 0, r: 0 } }, 'mouse', { took: 'm7', other: 'm8' }).tagDoubt, { took: 'm7', other: 'm8' });
  const pos = { q: 0, r: 0, z: 0 }; tagHit({ id: 'a', pos }).hex.q = 9; assert.equal(pos.q, 0, 'a copy of the place');
});

test('the app: the tag asks the rule, a tap on no creature leaves a spell, a feature and a follow armed, the selection keeps the aim it took away', () => {
  const a = src('app.js'), r = src('render-three.js');
  assert.match(r, /detail: \{ id: e\.id, at: \[ev\.clientX, ev\.clientY\], pointer: ev\.pointerType/);
  assert.match(a, /tagTap\(\{ kind: mode\.kind, own: e\.id === selId \}\) === 'aim' && e\.pos\) \{/);
  assert.match(a, /if \(!tapped\) \{ const was = sp\.name; return toast\(TAP_WORDS\.noCreature\(was\), true\); \}/);
  assert.match(a, /if \(!tapped\) return toast\(TAP_WORDS\.noCreature\(mode0\.name \?\? 'The feature'\), true\);/);
  assert.doesNotMatch(a, /if \(!tapped\) \{ const was = sp\.name; setMode\(MOVE\)/);
  assert.match(a, /if \(tapped && tapped\.id !== selId && tapped\.side === 'party'\) \{ setMode\(MOVE\); return act\(\{ type: 'follow'/);
  assert.match(a, /function select\(id\) \{ if \(id !== selId\) \{ keepAim\(\);/);
  assert.doesNotMatch(a, /turn-go|turn-text|turn-quick/, 'the turn line is gone (#2020): the die and the lit chip bring the lost aim back through `goToActive`');
  assert.match(a, /if \(turnHomeNow\(\) === 'sheet' && openTurnSheet\(\)\) return true;/, 'the die, on a turn this person runs (menu.md: the lit chip of the strip is gone)');
  assert.match(a, /if \(!isDM\(\) && !\(mine\(e\) && plays\(e\)\)\) return false;/);
  assert.match(a, /const l = lostAimNow\(e\); lostAim = null;/);
  assert.match(a, /setMode\(\{ \.\.\.m, \.\.\.\(Array\.isArray\(m\.picked\) \? \{ picked: \[\] \} : \{\}\) \}\)/);
});
test('the words of a tap that is no aim say what to tap, and that the aim is still there', () => {
  const w = TAP_WORDS.noCreature('Bless');
  assert.match(w, /^No creature there\./); assert.match(w, /Bless/); assert.match(w, /Cancel/); assert.doesNotMatch(w, /put away/);
  assert.ok(w.length < 80);
});

test('a tag tap is in doubt where its point is also on another creature the armed action may be aimed at, and only then', () => {
  const may = () => true, aim = (id) => id !== 'far';
  assert.equal(tagDoubt({ id: null, named: [{ id: 'a', exact: true }] }, 'a', { may, aim }), null, 'the tag\'s own label alone');
  assert.equal(tagDoubt({ id: 'a', named: [{ id: 'a', exact: true }] }, 'a', { may, aim }), null, 'its own body under it');
  assert.deepEqual(tagDoubt({ id: 'b', named: [{ id: 'a', exact: true }] }, 'a', { may, aim }), { took: 'a', other: 'b' }, 'another creature\'s body under the tag');
  assert.deepEqual(tagDoubt({ id: null, named: [{ id: 'a', exact: true }, { id: 'c', exact: true }] }, 'a', { may, aim }), { took: 'a', other: 'c' }, 'another creature\'s label under it');
  assert.deepEqual(tagDoubt({ id: 'b', named: [] }, 'a', { may, aim, margin: false }), { took: 'a', other: 'b' });
  assert.equal(tagDoubt({ id: null, named: [{ id: 'a', exact: true }, { id: 'c', exact: false }] }, 'a', { may, aim, margin: false }), null, 'the margin of a label counts only where margins count');
  assert.equal(tagDoubt({ id: 'far', named: [] }, 'a', { may, aim }), null, 'the other cannot be aimed at now: no doubt');
  assert.equal(tagDoubt({ id: 'b', named: [] }, 'far', { may, aim }), null, 'the tag\'s creature cannot be aimed at: the engine\'s reason is said, nothing is asked');
  assert.equal(tagDoubt({ id: 'b', named: [] }, 'a', { may: (id) => id !== 'b', aim }), null, 'a friend\'s body is no aim of an attack');
  assert.equal(tagDoubt(null, 'a'), null);
  const a = src('app.js');
  assert.match(a, /const doubt = raw\.tagDoubt \?\? \(raw\.byName && names\.aim \? nameDoubt\(raw0, names\) : null\);/);
  assert.match(a, /R\.onTap\(tagHit\(e, ev\.detail\?\.pointer, raw \? tagDoubt\(raw, e\.id, nm\) : null\)\)/);
  assert.match(src('render-three.js'), /hitAt\(cx, cy, pointer = 'touch'\)/);
});

// #2332 (play test V159, finding 6): the hint bar's strike button names the foe; a finger's first press asks, a mouse's click attacks, and the question stands only for what it named.
test('the strike button: a mouse sends at once, a finger is asked first, and a new turn, foe or weapon asks again', () => {
  const S = { encounter: { id: 1, round: 1, turn: 0, budget: { action: 1 } }, entities: { h: { pos: { q: 0, r: 0 } }, f: { pos: { q: 1, r: 0 }, hp: 5 }, g: { pos: { q: 0, r: 1 }, hp: 5 } } };
  const want = { id: 'h', foe: 'f', attack: 'scimitar' };
  assert.equal(strikeWords('Scimitar', 'Skeleton 1'), 'Scimitar on Skeleton 1');
  assert.deepEqual(strikePress(null, want, S, false), { send: true, ask: null });
  const first = strikePress(null, want, S, true);
  assert.equal(first.send, false);
  assert.equal(strikeAsked(first.ask, want, S), true);
  assert.deepEqual(strikePress(first.ask, want, S, true), { send: true, ask: null });
  for (const other of [{ ...want, foe: 'g' }, { ...want, attack: 'fist' }, { ...want, id: 'g' }]) assert.equal(strikePress(first.ask, other, S, true).send, false, JSON.stringify(other));
  const next = { ...S, encounter: { ...S.encounter, round: 2 } };
  assert.equal(strikeAsked(first.ask, want, next), false, 'a new turn');
  assert.equal(strikePress(first.ask, want, next, true).send, false);
  assert.equal(strikeAsked(null, want, S), false);
});

// #2339 (play test V161, finding 4): a finger's first tap on a foe says what the engine will refuse, and no button offers it.
test('openTap leaves out what the engine refuses; a cantrip only for a wall', () => {
  const plan = { weapon: { id: 'greatsword' }, cantrip: { id: 'fire-bolt' } };
  assert.deepEqual(openTap(plan, () => ''), { plan, why: '' });
  const walled = openTap(plan, () => 'There is a wall between A and B.');
  assert.deepEqual(walled, { plan: { weapon: null, cantrip: null }, why: 'There is a wall between A and B.' });
  assert.deepEqual(openTap(plan, (it, cantrip) => (cantrip ? 'Choose a damage type.' : '')).plan, plan);
});

test('the engine, asked on what a player was sent, refuses a strike through a wall the player has seen', () => {
  const s = newGame(3), dm = { role: 'dm', userId: 'dm' }, ok = (r) => assert.ok(r.ok, r.error);
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  const foe = Object.values(s.entities).find((x) => x.side !== 'party').id;
  ok(apply(s, { type: 'place', actor: 'fighter', to: { q: 3, r: 0 } }, dm));
  ok(apply(s, { type: 'place', actor: foe, to: { q: 4, r: 0 } }, dm));
  s.entities[foe].hidden = false;
  s.map.walls.push({ id: 'w-test', level: s.map.levels[0].id, kind: 'wall', a: [20, -20], b: [20, 20] });
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'u1' }, dm));
  const seen = view(s, { role: 'player', userId: 'u1' });
  assert.ok(seen.entities[foe], 'the player is sent the foe');
  const r = apply(structuredClone({ ...seen, timeline: [] }), { type: 'attack', actor: 'fighter', target: foe, attack: 'longsword' }, { role: 'player', userId: 'u1' });
  assert.equal(r.ok, false); assert.match(r.error, /There is a wall between/);
});

// #2339 (finding 6): the first look at a map takes in the viewer's own heroes, else the party.
test('firstHeroes: a player\'s own, else the party; the asked one leads', () => {
  const pc = (id, q, owner) => ({ id, side: 'party', kind: 'pc', pos: { q, r: 0 }, owner });
  const all = [pc('a', 0, 'u2'), pc('b', 9, 'u1'), pc('c', 1, 'u1'), { id: 'foe', side: 'foe', pos: { q: 2, r: 0 } }, { id: 'away', side: 'party', kind: 'pc' }];
  assert.deepEqual(firstHeroes(all, { own: (x) => x.owner === 'u1' }), ['b', 'c']);
  assert.deepEqual(firstHeroes(all, { own: (x) => x.owner === 'u9' }), ['a', 'c', 'b']);
  assert.deepEqual(firstHeroes(all, { first: 'b' }), ['b', 'c', 'a']);
  assert.deepEqual(firstHeroes([], {}), []);
});
