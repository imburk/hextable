// #2040 (KT49 findings 7, 3 and 5): the sheet folds after its own End turn on a phone, "Show it and bring them in" says what it is doing while its steps run, and the unseen-foes card stands above the bring-in bar.
// The page code is laid beside the rules as ./shared (leftbring.test.js does the same).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'kt49stops-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initTodo } = await import(pathToFileURL(join(tmp, 'todo.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const app = readFileSync(join(here, '../app.js'), 'utf8'), css = readFileSync(join(here, '../adventurepanel.css'), 'utf8');
const DM = { role: 'dm', userId: 'dm' };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, n) => Object.values(s.entities).find((e) => e.name === n);

// The closed fight of leftbring.test.js: three skeletons in a room not shown, the fight won without them, the note left.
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
  [['5', '0'], ['6', '0'], ['5', '1']].forEach(([q, r], i) => { must(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: +q, r: +r }, name: `Skeleton ${i + 5}`, hidden: true }); byName(s, `Skeleton ${i + 5}`).enc = 'cliff/E1'; });
  must(s, { type: 'startEncounter', center: { q: 2, r: 0 }, radius: 8 });
  must(s, { type: 'harm', actor: byName(s, 'Near').id, amount: 999 });
  return s;
}

test('Show it and bring them in: a toast says what is happening at the click, the button reads busy and is off until the last step is sent', async () => {
  const s = closed(), sent = [], toasts = [], card = s.todo.cards.find((c) => c.name === 'Fight won');
  let playing = false;       // the beats of a step play after it is sent: the next step waits for them
  const mount = { hidden: true, innerHTML: '', addEventListener(t, f) { (this.on ??= {})[t] = f; }, contains: () => true, querySelector: () => null };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act: (a) => { sent.push(a); must(s, a); playing = true; return true; }, toast: (...a) => toasts.push(a), place() {}, busy: () => playing });
  TD.sync();
  assert.match(mount.innerHTML, /Show it and bring them in/);
  assert.doesNotMatch(mount.innerHTML, /disabled/);
  const click = () => mount.on.click({ target: { closest: () => ({ dataset: { bring: '1' }, closest: (q) => (q === '.todo-card' ? { dataset: { n: String(card.n) } } : null) }) } });
  click();
  assert.equal(toasts.length, 1, 'one toast at the click');
  assert.match(toasts[0][0], /Showing their room and calling the fight/);
  assert.equal(toasts[0][1], true, 'a plain note, not an error');
  assert.ok(toasts[0][2] >= 4000, 'it stays long enough to be read');
  assert.match(mount.innerHTML, /Bringing them in/);
  assert.match(mount.innerHTML, /<button[^>]*todo-bring[^>]*disabled/);
  assert.doesNotMatch(mount.innerHTML, />Show it and bring them in</);
  assert.equal(sent.length, 1, 'the first step went at the click; the rest wait for its beats');
  click();       // a second press while it runs starts nothing more
  assert.match(toasts[1][0], /One moment/);
  assert.match(mount.innerHTML, /Bringing them in/, 'still busy while the beats play');
  const end = Date.now() + 3000;
  while (sent.length < 5 && Date.now() < end) { await new Promise((r) => setTimeout(r, 40)); playing = false; }
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(sent.map((x) => x.type), ['reveal', 'reveal', 'reveal', 'revealRegion', 'startEncounter']);
  TD.sync();
  assert.doesNotMatch(mount.innerHTML, /Bringing them in/, 'the button is not left busy');
});

test('the button is back on if the steps were sent but none applied: the first is waited on, the rest are not sent', async () => {
  const s = closed(), sent = [], toasts = [], card = s.todo.cards.find((c) => c.name === 'Fight won');
  const mount = { hidden: true, innerHTML: '', addEventListener(t, f) { (this.on ??= {})[t] = f; }, contains: () => true, querySelector: () => null };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act: (a) => { sent.push(a); return true; }, toast: (...a) => toasts.push(a), place() {} });
  TD.sync();
  mount.on.click({ target: { closest: () => ({ dataset: { bring: '1' }, closest: (q) => (q === '.todo-card' ? { dataset: { n: String(card.n) } } : null) }) } });
  await new Promise((r) => setTimeout(r, 4600));
  assert.equal(sent.length, 1, 'the first step did not apply, so no second step went (no fight in a room never shown)');
  assert.equal(s.encounter, null);
  assert.match(toasts.at(-1)[0], /not taken/);
  assert.match(mount.innerHTML, />Show it and bring them in</, 'nothing was applied (the state is as it was), so the button is offered again');
});

test('a step act dropped (beats playing, offline) stops the run at once and frees the button', async () => {
  const s = closed(), sent = [], toasts = [], card = s.todo.cards.find((c) => c.name === 'Fight won');
  const mount = { hidden: true, innerHTML: '', addEventListener(t, f) { (this.on ??= {})[t] = f; }, contains: () => true, querySelector: () => null };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act: (a) => { sent.push(a); return undefined; }, toast: (...a) => toasts.push(a), place() {} });
  TD.sync();
  mount.on.click({ target: { closest: () => ({ dataset: { bring: '1' }, closest: (q) => (q === '.todo-card' ? { dataset: { n: String(card.n) } } : null) }) } });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sent.length, 1);
  assert.match(toasts.at(-1)[0], /not sent/);
  assert.match(mount.innerHTML, />Show it and bring them in</);
});

test('the sheet folds when its own End turn is sent on a phone, and not for a Skip, an ask, or a wide screen', () => {
  const m = /const endTurn = \(id\) => \{([^\n]*)\};[^\n]*\n[\s\S]*?function endOrSkip\(id\) \{([\s\S]*?)\n\}\n/.exec(app);
  assert.ok(m, 'endTurn and endOrSkip are found');
  assert.match(m[1], /if \(CLS\.askCure\(S\.entities\[id\]\)\) return false;.*return !!act\(\{ type: 'endTurn', actor: id \}\);/, 'endTurn says whether it sent');
  const a = /function act\(action, byAI = false\) \{([\s\S]*?)\n\}\n/.exec(app)[1];
  assert.match(a, /skippedBy\(\)\) return;/, 'act sends nothing back for a dropped action (beats playing)');
  assert.match(a, /toast\(OFFLINE_WHY\); return false;/, 'act says an offline action did not go');
  assert.match(a, /T\.send\(action\); return true;/, 'act says a sent action did');
  assert.match(m[2], /if \(!playedByOther\(e\)\) \{ if \(endTurn\(id\) && D\.isOpen && !D\.columns && D\.tab === 'sheet'\) foldMenu\(\); return; \}/, 'own End turn: fold a phone\'s sheet');
  assert.doesNotMatch(m[2].split('skippedBy()')[1], /foldMenu/, 'a Skip keeps the sheet');
});

test('the unseen-foes card stands above the bring-in bar', () => {
  assert.match(app, /document\.body\.classList\.toggle\('join-up', !!out\.length\)/);
  assert.match(app, /setProperty\('--join-top', `\$\{Math\.max\(0, Math\.round\(innerHeight - \$\('join'\)\.getBoundingClientRect\(\)\.top\)\)\}px`\)/);
  assert.match(css, /body\.join-up \.ap-ask \{ bottom: calc\(\(var\(--join-top, 0px\) \+ 8px\) \/ var\(--ui, 1\)\);/);
});
