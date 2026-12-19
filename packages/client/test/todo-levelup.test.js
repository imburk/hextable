// A player's request to level up, in the DM's tray (#1944, docs/specs/player-screen.md Decision 8 and 11): the private note levelup.js sends is read back out of the DM's timeline and
// drawn as a card with the DM's own Level up button. The model (`levelRequests`) is pure; the drawing is run against a stand-in mount, laid out beside the rules as ./shared the way
// the page has them (as todocards.test.js does).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'todolevel-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initTodo, levelRequests } = await import(pathToFileURL(join(tmp, 'todo.js')));
const { ask } = await import(pathToFileURL(join(tmp, 'levelup.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { playerView, viewEvents } = await import(pathToFileURL(join(tmp, 'shared/view.js')));

globalThis.document ??= { body: { classList: { contains: () => false } } };          // the toast looks at the page's body
const DM = { role: 'dm', userId: 'dm' }, P1 = { role: 'player', userId: 'p1' };
// A table where Brenna is p1's and has the XP, and p1 has asked.
function asked() {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300; f.owner = 'p1'; f.ownerName = 'Ana';
  const r = apply(s, { type: 'note', to: 'dm', text: 'Brenna has 300 XP and is ready for level 2.' }, P1);
  assert.ok(r.ok, r.error);
  return s;
}
function tray(s, over = {}) {
  const toasts = [], on = {}, opened = [];
  const mount = { hidden: true, innerHTML: '', addEventListener: (t, fn) => { on[t] = fn; }, contains: () => true, querySelector: () => null };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act() {}, toast: (t) => toasts.push(t), place() {}, levelUp: (id) => opened.push(id), ...over });
  const tap = (data) => { const el = { dataset: data, closest: (q) => (q === 'button' ? el : null) }; on.click({ target: el }); };
  return { TD, toasts, opened, mount, tap };
}

test('a request is read out of the DM\'s timeline: the character, the level, who asked; one per character and level', () => {
  const s = asked();
  apply(s, { type: 'note', to: 'dm', text: 'Brenna has 300 XP and is ready for level 2.' }, P1);          // asked twice
  assert.deepEqual(levelRequests(s), [{ key: 'fighter:2', id: 'fighter', name: 'Brenna', level: 2, from: 'p1', by: 'Ana' }]);
});

test('at a table the DM\'s state has no timeline: the notes the page hears as events make the card, once the tray is told of them', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300; f.owner = 'p1'; f.ownerName = 'Ana';
  assert.equal(s.timeline.length > 0, true); s.timeline = undefined;
  const t = tray(s); t.TD.sync(); assert.equal(t.TD.count(), 0);
  t.TD.events([{ type: 'privateNote', from: 'p1', to: 'dm', text: 'Brenna has 300 XP and is ready for level 2.' }, { type: 'privateNote', from: 'p1', to: 'dm', text: 'I pocket the ring.' }, { type: 'say', text: 'x' }]);
  t.TD.sync();
  assert.equal(t.TD.count(), 1); assert.match(t.mount.innerHTML, /data-lvgo="fighter"/);
  assert.deepEqual(levelRequests(s, [{ type: 'privateNote', from: 'dm', to: 'dm', text: 'Brenna has 300 XP and is ready for level 2.' }]), [], 'the DM\'s own note is no request');
  f.level = 2; t.TD.sync(); assert.equal(t.TD.count(), 0, 'the level taken: the card goes');
});

test('nothing is made of a note that is not one: the DM\'s own, other words, a character not ready, a name nobody has, the level taken', () => {
  const s = newGame(5), f = s.entities.fighter; f.owner = 'p1';
  apply(s, { type: 'note', to: 'dm', text: 'Brenna has 300 XP and is ready for level 2.' }, P1);          // not ready: no XP
  assert.deepEqual(levelRequests(s), []);
  f.xp = 300;
  assert.equal(levelRequests(s).length, 1, 'ready now');
  apply(s, { type: 'note', to: 'dm', text: 'Nobody has 300 XP and is ready for level 2.' }, P1);
  apply(s, { type: 'note', to: 'dm', text: 'Brenna would like a word.' }, P1);
  apply(s, { type: 'note', to: 'p1', text: 'Rogue has 300 XP and is ready for level 2.' }, DM);
  s.entities.rogue.xp = 300;
  assert.deepEqual(levelRequests(s).map((r) => r.id), ['fighter'], 'only the player\'s note to the DM, naming a ready character');
  f.level = 2; f.xp = 300;
  assert.deepEqual(levelRequests(s), [], 'once the level is taken the card goes');
});

test('the card: who asked, Level up with the character\'s name, Dismiss; the tray counts it and the badge names it', () => {
  const s = asked(), t = tray(s);
  t.TD.sync();
  assert.equal(t.mount.hidden, false);
  assert.match(t.mount.innerHTML, /<article class="todo-card todo-lvl" data-lvl="fighter:2"/);
  assert.match(t.mount.innerHTML, /<b>Level up Brenna<\/b><span class="todo-who">Ana asks<\/span>/);
  assert.match(t.mount.innerHTML, /<button type="button" class="todo-act todo-lvgo" data-lvgo="fighter">Level up Brenna<\/button>/);
  assert.match(t.mount.innerHTML, /data-lvx="fighter:2"/);
  assert.doesNotMatch(t.mount.innerHTML, /disabled/);
  assert.equal(t.TD.count(), 1);
  assert.deepEqual(t.TD.cards().map((c) => c.name), ['Ana asks to level up Brenna']);
});

test('Level up opens the DM\'s own level-up for that character; Dismiss hides the card and sends nothing', () => {
  const s = asked(), t = tray(s);
  t.TD.sync(); t.tap({ lvgo: 'fighter' });
  assert.deepEqual(t.opened, ['fighter']);
  t.tap({ lvx: 'fighter:2' });
  assert.equal(t.mount.hidden, true); assert.equal(t.TD.count(), 0);
  assert.equal(levelRequests(s).length, 1, 'the request itself is in the record: Dismiss only hides the card');
});

test('in a fight the button is off and the reason is words on the card (not a faded button alone)', () => {
  const s = asked(), t = tray(s);
  apply(s, { type: 'startEncounter', center: s.entities.m1.pos, radius: 40 }, DM);
  assert.equal(levelRequests(s).length, 1);
  t.TD.sync();
  assert.match(t.mount.innerHTML, /data-lvgo="fighter" disabled aria-describedby="todo-lv-why-fighter"/);
  assert.match(t.mount.innerHTML, /<p class="lu-why" id="todo-lv-why-fighter">Brenna can&#39;t level up in the middle of a fight\./);
});

test('a card that arrives while the DM is looking is said once; one already there on a reload is not', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300; f.owner = 'p1'; f.ownerName = 'Ana';
  const t = tray(s, {});
  t.TD.sync(); assert.deepEqual(t.toasts, []);
  apply(s, { type: 'note', to: 'dm', text: 'Brenna has 300 XP and is ready for level 2.' }, P1);
  t.TD.sync(); t.TD.sync();
  assert.deepEqual(t.toasts, ['To do: Ana asks to level up Brenna']);
});

test('a player is never sent the request: the view of the table leaves the DM\'s timeline and todo out, and a note is told to its two people only', () => {
  const s = asked();
  const other = playerView(s, { userId: 'p2', role: 'player' }), mine = playerView(s, { userId: 'p1', role: 'player' });
  for (const v of [other, mine]) { assert.equal(v.todo, undefined); assert.equal(v.timeline, undefined); }
  const r = apply(s, { type: 'note', to: 'dm', text: 'Brenna has 300 XP and is ready for level 2.' }, P1);
  assert.ok(r.events.some((e) => e.type === 'privateNote'));
  const told = (userId) => viewEvents(r.events, s, { userId, role: 'player' }).filter((e) => e.type === 'privateNote').length;
  assert.deepEqual([told('p1'), told('p2'), told('p3')], [1, 0, 0], 'the sender is told their own note; the other players are told nothing');
});

test('the player\'s tap then the DM\'s tray, end to end through apply(): ask() sends the note, the tray shows the card', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300; f.owner = 'p1'; f.ownerName = 'Ana';
  const sent = [];
  assert.equal(ask('fighter', { state: s, act: (a) => { sent.push(a); return apply(s, a, P1); }, link: { known: true, state: 'good' } }), true);
  assert.equal(sent.length, 1);
  const t = tray(s); t.TD.sync();
  assert.match(t.mount.innerHTML, /data-lvgo="fighter"/);
});
