// #2048 (dress rehearsal KT50, finding 3): a Fireball caught four skeletons in a barracks the party had not been shown, and the DM's card for it read "Nothing to do". The DM's to-do tray now adds a card that says so in words that ask,
// with Undo beside it. The DM's alone, read from the state and the update's events; nothing is sent, so a player is told nothing new.
// Laid out beside the rules as ./shared, as todoleft.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'todounseen-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { initTodo, reachedUnseen, unseenWords } = await imp('todo.js');
const { newGame } = await imp('shared/scenario.js');
const { newMap } = await imp('shared/map.js');
const { apply, current } = await imp('shared/engine.js');
const { createHistory, describeStep, mark } = await imp('shared/history.js');
const DM = { role: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// The label of the DM tools' Undo button, which the page keeps at "<last step>" (app.js `showUndo`).
let undoLabel = 'Nothing', undoOff = false, clicks = 0;
globalThis.document = { body: { classList: { contains: () => false } }, getElementById: (id) => (id === 'dm-undo' ? { disabled: undoOff, querySelector: () => ({ textContent: undoLabel }), click: () => { clicks++; } } : null) };

// A field of grass; the wizard at 0,0 with Fireball, a yard (shown) round it and a barracks (not shown) four hexes east with `n` goblins in it, one more goblin standing in the yard.
function barracks(n = 3) {
  const tiles = {};
  for (let q = -8; q <= 8; q++) for (let r = -8; r <= 8; r++) tiles[`${q},${r}`] = { t: 'grass', h: 0 };
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== 'wizard') delete s.entities[id];
  ok(apply(s, { type: 'loadMap', map: newMap({ id: 'field', name: 'Field', starts: [{ q: 0, r: 0 }], levels: [{ id: 'g', name: 'G', z: 0, tiles }] }) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 1: 3, 3: 3 }, slotsMax: { 1: 3, 3: 3 }, hp: 500, maxHp: 500 });
  s.entities.wizard.spells.push('fireball');
  const spawn = (q, r) => ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q, r } }, DM)).events.find((e) => e.type === 'spawned').id;
  const known = spawn(-3, 0), unseen = Array.from({ length: n }, (_, i) => spawn(4, i));
  const hexes = []; for (let q = 3; q <= 6; q++) for (let r = -1; r <= n + 1; r++) hexes.push(`${q},${r}`);
  s.map.regions = [{ id: 'yard', name: '1. Yard', level: 'g', hexes: ['0,0', '1,0', '-3,0', '-2,0', '-1,0', '2,0'], revealed: true }, { id: 'bar', name: '2. Barracks', level: 'g', hexes, revealed: false }];
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== 'wizard'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  for (const id of [known, ...unseen]) Object.assign(s.entities[id], { hp: 5, maxHp: 5 });
  return { s, known, unseen };
}
const ball = (s, q = 2, r = 0) => ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'fireball', hex: { q, r }, slot: 3 }, DM)).events;

function tray(s, over = {}) {
  const toasts = [], on = {}, sent = [];
  const mount = { hidden: true, innerHTML: '', addEventListener: (t, fn) => { on[t] = fn; }, contains: () => true, querySelector: () => null };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act: (a) => { sent.push(a); return true; }, toast: (t) => toasts.push(t), place() {}, ...over });
  const tap = (data) => { const el = { dataset: data, closest: (q) => (q === 'button' ? el : null) }; on.click({ target: el }); };
  return { TD, toasts, mount, tap, sent };
}
const un = (t) => t.TD.cards().filter((c) => c.kind === 'unseen').length;       // the cards of this kind (the engine's own notes, the initiative card of the fight, come with the cast)
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('an area that catches creatures in a room the party has not seen: the creatures, their room and what became of them; not the one the party knows', () => {
  const { s, known, unseen } = barracks(3);
  const events = ball(s, 3, 1);
  const found = reachedUnseen(s, events);
  assert.equal(found.length, 1);
  assert.equal(found[0].spell, 'Fireball');
  assert.deepEqual(found[0].rows.map((r) => r.id).sort(), [...unseen].sort(), 'the three in the barracks');
  assert.ok(!found[0].rows.some((r) => r.id === known), 'the one in the shown yard, and the caster, are not named');
  assert.ok(found[0].rows.every((r) => r.place === '2. Barracks'));
  assert.ok(found[0].rows.every((r) => r.how === 'died' && r.dead), 'five Hit Points each: all died');
  assert.equal(unseenWords(found[0]), 'Fireball also reached 3 creatures in 2. Barracks that the party has not seen: 3 died.');
});

test('the words say died, hurt and unhurt, and one creature in the singular', () => {
  const row = (how) => ({ id: how, name: how, place: '2. Barracks', how, hp: 1, dead: how === 'died' });
  assert.equal(unseenWords({ spell: 'Fireball', rows: [row('died'), row('hurt'), row('hurt'), row('unhurt')] }), 'Fireball also reached 4 creatures in 2. Barracks that the party has not seen: 1 died, 2 hurt, 1 unhurt.');
  assert.equal(unseenWords({ spell: 'Thunderwave', rows: [{ ...row('hurt'), place: '' }] }), 'Thunderwave also reached 1 creature that the party has not seen: 1 hurt.');
  assert.equal(unseenWords({ spell: 'Fireball', rows: [row('died'), { ...row('died'), place: '3. Hall' }] }), 'Fireball also reached 2 creatures in 2. Barracks and 3. Hall that the party has not seen: 2 died.');
});

test('nothing when the area reaches only what the party knows, or none of the shown room\'s foes are unknown, or the cast is not an area', () => {
  const { s, known } = barracks(2);
  assert.deepEqual(reachedUnseen(s, ball(s, -3, 0)), [], 'the ball on the known goblin');
  const t = tray(s); t.TD.sync(); t.TD.events([]); t.TD.sync(); assert.equal(un(t), 0);
  assert.deepEqual(reachedUnseen(s, [{ type: 'save', id: known }, { type: 'damage', target: known, amount: 3 }]), [], 'no cast named an area');
  assert.deepEqual(reachedUnseen(s, [{ type: 'cast', actor: 'wizard', name: 'Shield', spell: 'shield' }, { type: 'damage', target: known, amount: 3 }]), [], 'a cast of no area');
  assert.deepEqual(reachedUnseen(null, []), []);
  assert.deepEqual(reachedUnseen(s, null), []);
});

test('the card: the words, Undo beside it, Dismiss; the badge counts it and the die\'s words name it', () => {
  const { s } = barracks(4);
  const t = tray(s); t.TD.sync(); const was = t.TD.count();
  t.TD.events(ball(s, 4, 1)); t.TD.sync();
  assert.equal(un(t), 1);
  const base = s.todo.cards.filter((c) => c.kind === 'manual' || c.kind === 'run').length;
  assert.equal(t.TD.count(), base + 1, 'the badge counts it with the engine\'s own cards');
  assert.equal(t.mount.hidden, false);
  const text = plain(t.mount.innerHTML);
  assert.match(text, /Fireball also reached 4 creatures in 2\. Barracks that the party has not seen: 4 died\./);
  assert.match(t.mount.innerHTML, /data-unseen-undo="u1"[^>]*>Undo Fireball</);
  assert.match(t.mount.innerHTML, /data-unseen-x="u1"[^>]*>Dismiss</);
  assert.ok(t.TD.cards().some((c) => c.kind === 'unseen' && /Fireball reached creatures the party has not seen/.test(c.name)));
  assert.match(t.toasts.at(-1), /Fireball reached creatures the party has not seen/);
  const again = t.mount.innerHTML; t.TD.sync(); assert.equal(t.mount.innerHTML, again, 'a redraw changes nothing');
});

test('Undo beside it is the table\'s own Undo, sent only while the last step is that spell; a step that is something else is named and left alone', () => {
  const { s } = barracks(2);
  const t = tray(s); t.TD.sync(); t.TD.events(ball(s, 4, 0)); t.TD.sync();
  clicks = 0; undoOff = false;
  undoLabel = 'Zaarth moved'; t.tap({ unseenUndo: 'u1' });
  assert.equal(clicks, 0); assert.match(t.toasts.at(-1), /last step was not Fireball \(it was: Zaarth moved\)/);
  undoOff = true; undoLabel = 'Wizard cast Fireball'; t.tap({ unseenUndo: 'u1' });
  assert.equal(clicks, 0); assert.match(t.toasts.at(-1), /nothing to undo/);
  undoOff = false; t.tap({ unseenUndo: 'u1' });
  assert.equal(clicks, 1, 'pressed once');
  t.tap({ unseenUndo: 'u9' }); assert.equal(clicks, 1, 'no such card');
});

test('Undo while the beats play is not sent, and the card stays (skipping)', () => {
  const { s } = barracks(2);
  let busy = true;
  const t = tray(s, { busy: () => busy }); t.TD.sync(); t.TD.events(ball(s, 4, 0)); t.TD.sync();
  clicks = 0; undoOff = false; undoLabel = 'Wizard cast Fireball';
  t.tap({ unseenUndo: 'u1' });
  assert.equal(clicks, 0); assert.match(t.toasts.at(-1), /One moment/); assert.equal(un(t), 1, 'the card stays');
  busy = false; t.tap({ unseenUndo: 'u1' }); assert.equal(clicks, 1);
});

test('a page that gives its own undo is asked, and a refusal is said', () => {
  const { s } = barracks(2);
  const asked = [];
  const t = tray(s, { undo: (a) => { asked.push(a.spell); return asked.length > 1; } }); t.TD.sync(); t.TD.events(ball(s, 4, 0)); t.TD.sync();
  t.tap({ unseenUndo: 'u1' }); assert.deepEqual(asked, ['Fireball']); assert.match(t.toasts.at(-1), /nothing was undone/);
  t.tap({ unseenUndo: 'u1' }); assert.equal(asked.length, 2);
});

test('a real undo takes the card away by itself: the creatures are as they were; so does showing their room, and Dismiss. The step is named for the spell, as the check of the Undo button reads it', () => {
  const { s, unseen } = barracks(2), h = createHistory(), before = mark(s);
  const act = { type: 'cast', actor: 'wizard', spell: 'fireball', hex: { q: 4, r: 0 }, slot: 3 }, r = ok(apply(s, act, DM));
  const step = describeStep(act, r.events, before, s), label = typeof step === 'string' ? step : step.label;
  assert.match(label, /Fireball/i, `the label of the step names the spell: ${label}`);
  h.record(before, s, step);
  const t = tray(s); t.TD.sync(); t.TD.events(r.events); t.TD.sync();
  assert.equal(un(t), 1);
  assert.ok(h.undo(s));
  assert.ok(unseen.every((id) => !s.entities[id].dead), 'the undo put them back');
  t.TD.sync(); assert.equal(un(t), 0, 'the note is gone');
  const b = barracks(2), u = tray(b.s); u.TD.sync(); u.TD.events(ball(b.s, 4, 0)); u.TD.sync();
  assert.equal(un(u), 1);
  ok(apply(b.s, { type: 'revealRegion', region: 'bar', revealed: true }, DM));
  u.TD.sync(); assert.equal(un(u), 0, 'their room is shown: the party has seen it now');
  const c = barracks(2), v = tray(c.s); v.TD.sync(); v.TD.events(ball(c.s, 4, 0)); v.TD.sync();
  assert.equal(un(v), 1); v.tap({ unseenX: 'u1' }); assert.equal(un(v), 0, 'Dismissed'); assert.ok(!/todo-unseen/.test(v.mount.innerHTML));
});

test('a creature the DM hid, in a room that is shown, counts as one the party does not know of (the area brings it into view: its `revealed` event is in the same update)', () => {
  const { s, known } = barracks(1);
  s.entities[known].hidden = true;
  const events = ball(s, -3, 0);
  assert.ok(events.some((e) => e.type === 'revealed' && e.id === known), 'the engine brought it into view');
  const found = reachedUnseen(s, events);
  assert.equal(found[0]?.rows[0]?.id, known);
  assert.equal(found[0].rows[0].place, '', 'its room is shown: no room is named');
  assert.equal(unseenWords(found[0]), 'Fireball also reached 1 creature that the party has not seen: 1 died.');
});

test('a player is shown nothing and sent nothing: no note, no count, no card, and the state is not touched', () => {
  const { s } = barracks(3);
  const before = JSON.stringify(s);
  const t = tray(s, { isDM: () => false }); t.TD.sync();
  const events = ball(s, 4, 1), after = JSON.stringify(s);
  t.TD.events(events); t.TD.sync();
  assert.equal(t.TD.count(), 0); assert.deepEqual(t.TD.cards(), []); assert.equal(t.mount.hidden, true); assert.equal(t.mount.innerHTML, '');
  assert.deepEqual(t.sent, [], 'nothing sent');
  const again = JSON.stringify(s); assert.equal(again, after, 'reading changed no state');
  assert.notEqual(before, after);
});
