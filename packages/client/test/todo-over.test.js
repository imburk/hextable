// A to-do card whose matter is over is folded and not counted, and a journey's card has the way to what it says (#2360).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'todo-over-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initTodo } = await import(pathToFileURL(join(tmp, 'todo.js')));
const { noteManual } = await import(pathToFileURL(join(tmp, 'shared/todo.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
globalThis.document ??= { body: { classList: { contains: () => false } } };

function tray(edit) {
  const s = newGame(5), seen = [];
  edit(s);
  const mount = { innerHTML: '', hidden: false, ls: {}, addEventListener(t, f) { this.ls[t] = f; }, contains: () => true, querySelector: () => null, querySelectorAll: () => [] };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act() {}, toast() {}, place() {}, atlas: () => seen.push('atlas') });
  TD.sync();
  return { s, TD, mount, seen };
}
const note = (s, name, text, actor = null) => noteManual(s, { type: 'manual', actor, name, partial: true, text });

test('food and water, a route\'s table and a card whose creature is gone are folded and not counted', () => {
  const t = tray((s) => {
    note(s, 'Food and water', 'Everyone needs food and water.');
    note(s, 'Encounters', 'The road has an encounter table.');
    const foe = Object.values(s.entities).find((e) => e.side === 'foe');
    note(s, 'Curse', `${foe.name} is cursed. The DM rules it.`);
    delete s.entities[foe.id];
  });
  assert.equal(t.TD.due(), 0);
  assert.match(t.mount.innerHTML, /Only if it comes up \(1\): Food and water/);
  assert.match(t.mount.innerHTML, /Nothing to do \(2\)/);
});

test('an encounter card offers the atlas, where the fight is called and the party travels on', () => {
  const t = tray((s) => { s.journey = { stopped: 'fight', found: { row: 0 } }; note(s, 'Encounter', 'Wolves. Call the fight on the way, or travel on to skip it.'); });
  assert.match(t.mount.innerHTML, /data-atlas="1"[^>]*>Fight or travel on</);
  const b = { dataset: { atlas: '1' }, closest: (sel) => (sel === '.todo-card' ? { dataset: { n: '1' } } : sel === 'button' ? b : null) };
  t.mount.ls.click({ target: b });
  assert.deepEqual(t.seen, ['atlas']);
});

test('a creature kept in another place, or in its master\'s pocket, is not gone: its card does not fold as over', () => {
  for (const keep of [(s, e) => { s.parked = { cellar: { entities: { [e.id]: e } } }; }, (s, e) => { Object.values(s.entities).find((x) => x.side === 'party').pocket = { [e.id]: e }; }]) {
    const t = tray((s) => {
      const foe = Object.values(s.entities).find((e) => e.side === 'foe');
      note(s, 'Curse', `${foe.name} is cursed. The DM rules it.`);
      delete s.entities[foe.id];
      keep(s, foe);
    });
    assert.equal(t.TD.due(), 1);
  }
});
