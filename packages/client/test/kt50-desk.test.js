// #2050 (dress rehearsal KT50, the desk's stops). The rules are laid beside the client as ./shared, as leftbring.test.js does.
//   1. a die that shows a badge opens the waiting list, not the place a card folded the menu away from (drawer.js `toggle`);
//   2. the DM's Skip keeps its ask when `act` drops the action, and says why (app.js `endOrSkip`);
//   3. "The fight is over. The DM is working out the rewards." fades (conclusion.js `waitFresh`, `waitLine`);
//   4. the "Fight won" card of foes left outside the fight goes once they are dead or in the fight (todo.js `fightWonStale`).
// The wiring of 1 and 2 is covered by the smoke passes drawer and todo; those two are pinned here by their source, as drawer.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'kt50desk-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const P = await imp('adventurepanel.js');
const { initTodo, fightWonStale } = await imp('todo.js');
const C = await imp('conclusion.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const DM = { role: 'dm', userId: 'dm' };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, n) => Object.values(s.entities).find((e) => e.name === n);
const src = (f) => readFileSync(join(here, '..', f), 'utf8');

// ---- 1 ----
test('the menu button with something new waiting opens the list, where Waiting for you is, and not the folded place', () => {
  const d = src('drawer.js');
  assert.match(d, /const waitN = \(\) => \(!\$\('menu-waiting'\) \|\| \$\('menu-waiting'\)\.hidden \? 0 : Number\(\$\('menu-waiting'\)\.dataset\.count\) \|\| 0\);/);
  assert.match(d, /folded = \[\.\.\.path\]; foldedN = waitN\(\); close\(false\);/, 'what waited at the fold is kept');
  assert.match(d, /const waits = what === 'back' && waitN\(\) > foldedN;\s*open\(what === 'back' && !waits \? folded : \[\], from\);/, 'only something new since the fold takes the menu button to the list; what waited already (#2050b) returns to the folded place');
  assert.match(d, /if \(isOpen && !leafOf\(path\)\) rootList\.scrollTop = 0;/, 'and the list is scrolled to its top');
  assert.match(d, /if \(tokenOf\(\)\?\.wait && dieHome\(\{ wait: true \}\) === 'confirm' && confirm\(\)\) return;/, 'the die\'s confirm is as it was (menu.md: the die is the sheet, the menu button the menu)');
});

// ---- 2 ----
test('Skip clears its ask only when the action went out, and says why when it did not', () => {
  const a = src('app.js'), f = a.slice(a.indexOf('function endOrSkip('), a.indexOf("$('turn-end').onclick"));
  assert.ok(f.length > 200, 'the function was found');
  assert.doesNotMatch(f, /skipAsk = null; act\(/, 'no longer cleared before the send');
  assert.match(f, /if \(act\(\{ type: 'endTurn', actor: id, skip: true \}\)\) \{ skipAsk = null; return; \}/);
  assert.match(f, /toast\(`Not skipped: [^`]*\$\{shownName\(S, e\)\}/, 'a dropped skip is told');
  assert.match(f, /if \(!isOffline\(\) && !askedWords\(\)\)/, 'the link\'s and the question\'s own words are not said twice');
  assert.match(f, /if \(skippedBy\(\)\) \{ if \(!askedWords\(\)\) toast\(/, 'a tap that only skipped the beats says so');
});

// ---- 3 ----
const pending = (fight, extra = {}) => ({ conclusion: { pending: true, fight }, encounter: null, entities: {}, ...extra });
test('the wait line stands for WAIT_MS from its first showing, then fades', () => {
  const st = pending(3);
  let r = C.waitFresh(null, st, 1000);
  assert.equal(r.fresh, true);
  assert.deepEqual(r.mem, { fight: 3, at: 1000 });
  r = C.waitFresh(r.mem, st, 1000 + C.WAIT_MS - 1);
  assert.equal(r.fresh, true, 'still there just before');
  assert.equal(r.mem.at, 1000, 'the clock does not restart on every update');
  r = C.waitFresh(r.mem, st, 1000 + C.WAIT_MS);
  assert.equal(r.fresh, false, 'faded');
  assert.equal(C.waitFresh(r.mem, pending(4), 1000 + C.WAIT_MS + 5).fresh, true, 'the next fight\'s wait starts again');
});
test('once settled, the line is short (#2338: it stays until the rewards come), and says what can be done for a dying hero', () => {
  const calm = pending(3);
  assert.equal(C.waitLine(calm, () => false), 'The fight is over. The DM is working out the rewards.');
  assert.equal(C.waitLine(calm, () => false, true), 'Rewards are still to come.');
  const dying = pending(3, { entities: { a: { id: 'a', name: 'Ann', kind: 'pc', side: 'party', hp: 0, death: { s: 1, f: 0 }, cond: {} } } });
  const late = C.waitLine(dying, () => false, true);
  assert.match(late, /Ann is dying\. Heal or stabilise them\./);
  assert.doesNotMatch(late, /working out the rewards/);
});

// ---- 4 ----
function closed() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: 'grass' };
  s.map.walls = []; s.map.objects = [];
  s.map.regions.push({ id: 'yard', name: 'Yard', level: lv.id, hexes: ['-6,0', '-5,0', '-5,1', '-4,0', '-4,1', '-3,0', '-3,1', '-2,0', '-2,1', '-1,0', '-1,1', '0,0', '0,1', '1,0', '1,1', '2,0', '3,0', '4,0'], revealed: true });
  s.map.regions.push({ id: 'barracks', name: 'Barracks', level: lv.id, hexes: ['5,0', '6,0', '5,1', '6,-1'], revealed: false });
  must(s, { type: 'setting', key: 'autoEngage', value: false });
  for (const [id, to] of [['wizard', { q: 0, r: 0 }], ['fighter', { q: -1, r: 1 }], ['rogue', { q: -2, r: 0 }], ['cleric', { q: -3, r: 1 }]]) must(s, { type: 'place', actor: id, to });
  must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 4, r: 0 }, name: 'Near' });
  [['5', '0'], ['6', '0']].forEach(([q, r], i) => { must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: +q, r: +r }, name: `Skeleton ${i + 5}`, hidden: true }); byName(s, `Skeleton ${i + 5}`).enc = 'cliff/E1'; });
  must(s, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  must(s, { type: 'harm', actor: byName(s, 'Near').id, amount: 999 });
  return s;
}
const note = (s) => s.todo.cards.find((c) => c.name === 'Fight won');
const tray = (s) => initTodo({ mount: { hidden: true, innerHTML: '', addEventListener() {}, contains: () => true, querySelector: () => null }, state: () => s, isDM: () => true, act: () => true, toast() {}, place() {} });

test('the Fight won card stays while its foes stand, and goes when they are in the fight or dead', () => {
  const s = closed(), c = note(s);
  assert.ok(c && /Skeleton 5, Skeleton 6/.test(c.text), 'the engine names the two');
  assert.equal(fightWonStale(s, c), false);
  assert.ok(tray(s).cards().some((x) => x.name === 'Fight won'), 'the tray shows it');
  // fought and dead: the engine's note stays in the state; the card is gone from the tray and the count
  for (const a of P.bringNote(s, c).steps) must(s, a);
  assert.equal(fightWonStale(s, c), true, 'in the fight');
  for (const n of ['Skeleton 5', 'Skeleton 6']) must(s, { type: 'harm', actor: byName(s, n).id, amount: 999 });
  assert.ok(note(s), 'the note itself is still there');
  assert.equal(fightWonStale(s, note(s)), true, 'dead');
  assert.ok(!tray(s).cards().some((x) => x.name === 'Fight won'), 'no card');
  assert.equal(tray(s).count(), tray(s).cards().length, 'the badge counts what the tray shows');
});
test('one foe still standing keeps the card; a note that names no foes, and other notes, are left alone', () => {
  const s = closed(), c = note(s);
  must(s, { type: 'harm', actor: byName(s, 'Skeleton 5').id, amount: 999 });
  assert.equal(fightWonStale(s, c), false, 'Skeleton 6 still stands');
  assert.equal(fightWonStale(s, { ...c, text: 'The fight is won.' }), false);
  assert.equal(fightWonStale(s, { ...c, name: 'Something else' }), false);
  assert.equal(fightWonStale(null, c), false);
});
