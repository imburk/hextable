// "Show it and bring them in" on the DM's "Fight won" note of unseen foes left out (#2038, #2024 follow-up; adventurepanel.js `bringNote`, the button in todo.js). The rules are laid beside the client as ./shared.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'leftbring-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const P = await import(pathToFileURL(join(tmp, 'adventurepanel.js')));
const { initTodo } = await import(pathToFileURL(join(tmp, 'todo.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const DM = { role: 'dm', userId: 'dm' };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, n) => Object.values(s.entities).find((e) => e.name === n);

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
const note = (s) => s.todo.cards.find((c) => c.name === 'Fight won');

test('the closed fight leaves the note, and the note reads back the unseen foes it names', () => {
  const s = closed();
  assert.equal(s.encounter, null);
  const c = note(s);
  assert.ok(c, 'a Fight won card');
  const b = P.bringNote(s, c);
  assert.deepEqual(b.names.sort(), ['Skeleton 5', 'Skeleton 6', 'Skeleton 7']);
  assert.deepEqual(b.steps.map((x) => x.type), ['reveal', 'reveal', 'reveal', 'revealRegion', 'startEncounter']);
  assert.equal(P.bringNote({ ...s, encounter: {} }, c), null, 'not while a fight is on');
  assert.equal(P.bringNote(s, { ...c, name: 'Left behind' }), null, 'no other note');
});

test('the steps are actions the engine takes: the room is shown and the three are in the order', () => {
  const s = closed();
  for (const a of P.bringNote(s, note(s)).steps) must(s, a);
  assert.equal(s.map.regions.find((r) => r.id === 'barracks').revealed, true);
  const ids = P.bringNote(closed(), note(closed())).ids;
  for (const id of ids) assert.ok(s.encounter.order.some((o) => o.id === id), `${s.entities[id].name} rolls initiative`);
  assert.equal(P.bringNote(s, note(s)), null, 'nothing is left to bring');
});

test('the button is the DM\'s and sends the steps in order; a player has none', async () => {
  for (const dm of [true, false]) {
    const s = closed(), sent = [], mount = { hidden: true, innerHTML: '', addEventListener(t, f) { (this.on ??= {})[t] = f; }, contains: () => true, querySelector: () => null };
    const TD = initTodo({ mount, state: () => s, isDM: () => dm, act: (a) => sent.push(a), toast() {}, place() {} });
    TD.sync();
    assert.equal(/Show it and bring them in/.test(mount.innerHTML), dm);
    if (!dm) continue;
    const n = String(note(s).n), card = { dataset: { n } }, btn = { dataset: { bring: '1' }, closest: (q) => (q === '.todo-card' ? card : null) };
    mount.on.click({ target: { closest: () => btn } });
    await new Promise((r) => setTimeout(r, 600));
    assert.deepEqual(sent.map((x) => x.type), ['reveal', 'reveal', 'reveal', 'revealRegion', 'startEncounter']);
    for (const a of sent) must(s, a);
    assert.equal(s.encounter.order.filter((o) => /Skeleton/.test(s.entities[o.id]?.name)).length, 3);
  }
});
