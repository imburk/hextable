// The first steps of a solo game (#2109, item 1), the attack question that waits (item 5) and the two sharp edges (item 6). The page's wiring is read as text; what the lines say and when is run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createFirstSteps, readSteps, stepWords, wayWords, foeToMeet, TIPS_PREF } from '../firststeps.js';

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = src('app.js'), html = src('index.html'), css = src('style.css');
const store = (start = {}) => { const m = { ...start }; return { m, get: (k) => m[k] ?? null, set: (k, v) => { m[k] = structuredClone(v); return true; } }; };
const hero = (q = 0) => ({ id: 'pip', side: 'party', pos: { q, r: 0, z: 0 } });
const table = (q, encounter = null) => ({ map: { id: 'valley' }, encounter, entities: { pip: hero(q), g: { id: 'g', side: 'foe', tpl: 'goblin-warrior', hp: 7, pos: { q: 9, r: 0, z: 0 } } } });
const fight = (turn, round = 1) => ({ id: 1, round, turn });

test('each line shows once and leaves when it is done: walk, meet, your turn, after the fight', () => {
  const prefs = store(), F = createFirstSteps({ prefs });
  assert.equal(F.see(table(0)), 'walk');
  assert.equal(F.see(table(0)), 'walk', 'it stays until it is done');
  assert.equal(F.see(table(1)), 'meet', 'a walk is the first one done');
  assert.equal(F.see(table(2)), 'meet', 'a walk alone does not do the second');
  assert.equal(F.see(table(2, fight(0)), { mine: false }), null, 'a foe\'s turn says nothing');
  assert.equal(F.see(table(2, fight(1)), { mine: true }), 'turn');
  assert.equal(F.see(table(3, fight(1)), { mine: true }), 'turn', 'moving in my turn does not end the line');
  assert.equal(F.see(table(3, fight(2)), { mine: true }), 'turn', '#2139: the next hero of the first fight is told too');
  assert.equal(F.see(table(3, fight(2)), { mine: false }), null);
  assert.equal(F.see(table(3)), 'after');
  assert.equal(F.see(table(3)), 'after');
  assert.equal(F.see(table(4)), null, 'walked on: all four are done');
  assert.deepEqual(readSteps(prefs).done, ['walk', 'meet', 'turn', 'after']);
  assert.equal(createFirstSteps({ prefs }).see(table(0)), null, 'and none comes back on this device');
});

test('a fight that starts first does the walk and the meeting; a page opened again goes on where it was', () => {
  const prefs = store();
  assert.equal(createFirstSteps({ prefs }).see(table(0, fight(0)), { mine: true }), 'turn');
  assert.deepEqual(readSteps(prefs).done, ['walk', 'meet']);
  assert.equal(createFirstSteps({ prefs }).see(table(0)), 'after');
});

test('nothing is said, and nothing counts as done, where the lines do not belong; a party off the map has nobody to walk', () => {
  const prefs = store(), F = createFirstSteps({ prefs });
  assert.equal(F.see(table(0), { on: false }), null);
  assert.equal(F.see(table(5), { on: false }), null);
  assert.equal(F.see(null), null);
  assert.deepEqual(readSteps(prefs).done, []);
  assert.equal(F.see({ map: {}, encounter: null, entities: {} }), null);
});

test('another game starts afresh: its heroes standing elsewhere are not a walk', () => {
  const F = createFirstSteps({ prefs: store() }); F.see(table(0)); F.fresh();
  assert.equal(F.see(table(5)), 'walk'); assert.equal(F.see(table(6)), 'meet');
  assert.equal((app.match(/endAsked = null; FS\.fresh\(\);/g) ?? []).length, 2, 'a start and a new world in place both clear it, and the End turn question');
});

test('Hide tips ends them all on this device; Setup brings them back from the first', () => {
  const prefs = store(), F = createFirstSteps({ prefs });
  F.see(table(0)); F.see(table(1)); F.hide();
  assert.equal(F.see(table(1)), null);
  assert.equal(createFirstSteps({ prefs }).hidden, true, 'kept');
  F.show();
  assert.equal(F.hidden, false); assert.equal(F.see(table(1)), 'walk');
});

test('storage that throws or holds nonsense breaks nothing', () => {
  const bad = { get() { throw new Error('no'); }, set() { throw new Error('no'); } }, F = createFirstSteps({ prefs: bad });
  assert.equal(F.see(table(0)), 'walk'); assert.equal(F.see(table(1)), 'meet'); F.hide(); assert.equal(F.see(table(1)), null);
  for (const v of [7, 'x', [], { done: 'walk' }, { done: ['nope', null], hidden: 'yes' }]) assert.deepEqual(readSteps(store({ [TIPS_PREF]: v })), { done: [], hidden: false });
});

test('the way is said as the screen shows it, and only the valley\'s foes are pointed out: the ruins first, never a hidden one', () => {
  const o = { x: 100, y: 100 };
  assert.equal(wayWords(o, { x: 100, y: 10 }), 'up the screen'); assert.equal(wayWords(o, { x: 200, y: 100 }), 'to the right');
  assert.equal(wayWords(o, { x: 20, y: 180 }), 'down and to the left'); assert.equal(wayWords(o, o), ''); assert.equal(wayWords(o, null), '');
  const S = table(0), dist = (a, b) => Math.abs(a.q - b.q);
  assert.equal(foeToMeet(S, S.entities.pip, dist).id, 'g');
  S.entities.s = { id: 's', side: 'foe', tpl: 'skeleton', hp: 9, pos: { q: 30, r: 0, z: 0 } };
  assert.equal(foeToMeet(S, S.entities.pip, dist).id, 's');
  S.entities.s.dead = true; S.entities.g.hidden = true;
  assert.equal(foeToMeet(S, S.entities.pip, dist), null);
  S.entities.g.hidden = false; S.map.id = 'keep';
  assert.equal(foeToMeet(S, S.entities.pip, dist), null, 'an adventure\'s foes are its own to tell');
  assert.match(stepWords('meet', { way: 'up the screen', ruins: true }), /in the ruins, up the screen/);
  assert.match(stepWords('meet'), /Walk on until you meet someone/);
  assert.doesNotMatch(stepWords('meet', { auto: false }), /starts by itself/, 'not where a fight waits for its button');
  assert.match(app, /auto: S\.settings\?\.autoEngage !== false/); assert.match(app, /!\(MILL\.on\(\) && step !== 'turn'\)/, 'the guided mill says its own goal');
  assert.match(stepWords('after', { foes: false }), /valley is quiet/);
  assert.match(stepWords('after', { way: 'to the left', foes: true }), /more foes are to the left/);
});

test('the page draws the line in the hint bar, solo only, with a button to hide it, and Setup has the switch', () => {
  assert.match(app, /FS\.see\(S, \{ on: T\.solo && !T\.readOnly && !ED\.on, mine: endsTurn\(\) \}\)/);
  assert.match(app, /id: 'tips-hide', textContent: 'Hide tips'/);
  assert.match(html, /id="set-tips" checked/);
  assert.match(css, /#hint #tips-hide \{ min-height: 44px; \}/);
});

// ---------- item 5 ----------
// #2355: armedtap.js reads the rules as ./shared, so it is read from a laid-out copy, as the tray below is.
const asked = mkdtempSync(join(tmpdir(), 'firststeps-ask-'));
cpSync(new URL('../../rules/src', import.meta.url), join(asked, 'shared'), { recursive: true }); cpSync(new URL('..', import.meta.url), asked, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(asked, { recursive: true, force: true }));
const { askStamp, askStands } = await import(pathToFileURL(join(asked, 'armedtap.js')));
const duel = () => ({ encounter: { id: 1, round: 1, turn: 0, budget: { action: true, move: 30 } }, entities: { pip: { id: 'pip', hp: 8, pos: { q: 0, r: 0, z: 0 } }, sk: { id: 'sk', hp: 13, pos: { q: 3, r: 0, z: 0 } } } });
test('"tap again to attack" stands however long the player reads, and falls when what it was about changes', () => {
  const S = duel(), ask = { id: 'pip', foe: 'sk', stamp: askStamp(S, 'pip', 'sk'), at: Date.now() - 20000 };
  assert.equal(askStands(ask, S), true, 'twenty seconds later');
  assert.equal(askStands({ ...ask, foe: undefined }, S), false, 'a question about a move keeps its own clock');
  for (const change of [(s) => { s.encounter.turn = 1; }, (s) => { s.encounter.round = 2; }, (s) => { s.encounter = null; }, (s) => { s.encounter.budget.action = false; }, (s) => { s.entities.pip.pos.q = 1; }, (s) => { s.entities.sk.pos.r = 1; }, (s) => { s.entities.sk.hp = 4; }, (s) => { s.entities.sk.dead = true; }, (s) => { delete s.entities.sk; }, (s) => { s.pending = {}; }]) {
    const s = duel(); change(s); assert.equal(askStands(ask, s), false, String(change));
  }
});
test('the page sends the attack on a second tap by that rule and not by a clock; a tap elsewhere puts the question away', () => {
  assert.match(app, /asked\.k === k && asked\.a === a && askStands\(asked, S\)\)/);
  assert.match(app, /const asked = moveAsk; moveAsk = null;/, 'any tap on the map takes it back');
  assert.match(app, /document\.addEventListener\('click', \(ev\) => \{ if \(moveAsk\?\.foe && ev\.target\?\.id !== 'gl'/, 'and any tap off it');
  assert.match(app, /hl\.marked = keyMark\?\.id \?\? stands\?\.foe \?\? null;/, 'the foe keeps a ring');
  assert.match(app, /if \(b\.classList\.contains\('sure'\)\) clearTimeout\(armTimers\.get\(b\)\);/, '"Tap again to play" waits too');
});

// ---------- item 6 ----------
test('the line about casting is as dark as the rest of the gold bar, not grey', () => {
  assert.match(css, /#aim-help \{[^}]*color: inherit;[^}]*\}/);
});
// The tray imports the rules as ./shared: laid side by side in a temporary folder, as todoleft.test.js does.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'firststeps-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
test('a card with nothing left for the DM is folded in the tray and is not counted by the badge', async () => {
  cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true }); cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
  const get = (f) => import(pathToFileURL(join(tmp, f))), { groupCards } = await get('todogroups.js'), { nothingLeft, initTodo } = await get('todo.js'), { CONTENT } = await get('shared/content/index.js');
  const sp = Object.values(CONTENT.spells).find((x) => x.tier === 'assist' && !x.again?.move), mover = Object.values(CONTENT.spells).find((x) => x.tier === 'assist' && x.again?.move);
  const idle = { n: 1, kind: 'manual', name: sp.name, text: sp.text, ids: [] }, moves = { n: 2, kind: 'manual', name: mover.name, text: mover.text, ids: [] }, note = { n: 3, kind: 'manual', name: 'Trap', text: 'Decide what it does.', ids: [] };
  assert.equal(nothingLeft(idle), true); assert.equal(nothingLeft(moves), false); assert.equal(nothingLeft(note), false);
  const g = groupCards([idle, moves, note], { idle: nothingLeft });
  assert.deepEqual(g.idle.map((c) => c.n), [1]); assert.deepEqual(g.notes.map((x) => x.head.n), [3, 2]);
  assert.equal('idle' in groupCards([idle]), false, 'as it was without it');
  globalThis.document ??= { body: { classList: { contains: () => true } }, getElementById: () => null };
  const mount = { hidden: true, innerHTML: '', addEventListener() {}, contains: () => true, querySelector: () => null }, s = { entities: {}, encounter: null, todo: { cards: [idle] } };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act() {}, toast() {}, place() {} });
  TD.sync();
  assert.equal(TD.due(), 0, 'no red number'); assert.deepEqual(TD.dueCards(), []);
  assert.equal(TD.count(), 1, 'the card is still in the tray'); assert.match(mount.innerHTML, /Only if it comes up \(1\)/);      // #2355: its spell names a part for the DM that is not due now
  s.todo.cards.push(note); TD.sync();
  assert.equal(TD.due(), 1); assert.deepEqual(TD.dueCards().map((c) => c.name), ['Trap']);
  assert.match(app, /const n = items\.length \+ TD\.due\(\)/); assert.match(app, /waitingWords\(items\.map\(\(i\) => i\.short\), TD\.dueCards\(\)\)/);
});
