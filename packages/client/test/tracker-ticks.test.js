// "Damage ticked" and "Heal ticked" (#2360): a send clears the ticks, the buttons name whom they will hit, and a hero or a creature at 0 Hit Points among them is asked about once.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'tracker-ticks-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const { createTracker } = await imp('tracker.js');
const { newGame } = await imp('shared/scenario.js');

function table(sends = () => true, busy = undefined, replies = undefined) {
  const s = newGame(7), els = {}, sent = [], said = [];
  const el = (id) => (els[id] ??= { textContent: '', hidden: false, innerHTML: '', scrollTop: 0, value: '', ls: {}, setAttribute() {}, querySelector: () => null, classList: { toggle() {}, contains: () => false },
    addEventListener(t, f) { (this.ls[t] ??= []).push(f); }, fire(t, ev) { for (const f of this.ls[t] ?? []) f(ev); } });
  const root = { hidden: false, classList: { toggle() {}, contains: () => false }, innerHTML: '', querySelector: (sel) => el(sel), addEventListener() {} };
  const tr = createTracker({ root, state: () => s, isDM: () => true, mine: () => false, busy, replies, act: (a) => (sends(a) ? sent.push(a) : undefined), pick() {}, openSheet() {}, toast: (w) => said.push(w), link: () => null });
  tr.render();
  const tick = (...ids) => { for (const id of ids) el('#tr-list').fire('change', { target: { closest: () => ({ dataset: { id } }), classList: { contains: () => true }, checked: true } }); };
  const press = (w) => el('#tr-dm').fire('click', { target: { closest: () => ({ dataset: { all: w } }) } });
  const label = (w) => el(`#tr-all-${w}`).textContent;
  const boxes = () => (el('#tr-list').innerHTML.match(/class="tr-tick"[^>]* checked>/g) ?? []).length;
  el('#tr-amt').value = '5';
  const foes = Object.values(s.entities).filter((e) => e.side === 'foe'), hero = s.entities.fighter;
  return { s, tr, sent, said, tick, press, label, boxes, foes, hero, el };
}

test('foes on their feet are hit in one tap, the button names them, and the ticks are gone after it', () => {
  const t = table(), [a, b] = t.foes;
  assert.equal(t.label('dmg'), 'Damage ticked');
  t.tick(a.id, b.id);
  assert.equal(t.label('dmg'), `Damage ${a.name}, ${b.name}`);
  assert.equal(t.label('heal'), `Heal ${a.name}, ${b.name}`);
  t.press('dmg');
  assert.deepEqual(t.sent.map((x) => [x.type, x.actor, x.amount]), [['harm', a.id, 5], ['harm', b.id, 5]]);
  assert.equal(t.label('dmg'), 'Damage ticked');
  assert.equal(t.boxes(), 0);
  assert.equal(t.el('#tr-amt').value, '5', 'the amount stays');
  t.press('dmg');
  assert.equal(t.sent.length, 2, 'nobody is ticked now');
});

test('a hero among them is asked about once; a changed tick asks again', () => {
  const t = table(), [a, b] = t.foes;
  t.tick(a.id, t.hero.id);
  t.press('dmg');
  assert.equal(t.sent.length, 0);
  assert.equal(t.label('dmg'), `Tap again: damage ${t.hero.name} (a hero), ${a.name}`);
  t.tick(b.id);
  t.press('dmg');
  assert.equal(t.sent.length, 0, 'another creature was ticked: asked again');
  t.press('dmg');
  assert.equal(t.sent.length, 3);
});

test('a creature at 0 Hit Points is asked about; healing a downed hero is one tap, healing heroes with a foe is not', () => {
  const t = table(), [a] = t.foes;
  a.hp = 0;
  t.tick(a.id);
  t.press('dmg');
  assert.equal(t.sent.length, 0);
  assert.match(t.label('dmg'), /at 0 Hit Points/);
  const h = table(); h.hero.hp = 0;
  h.tick(h.hero.id);
  h.press('heal');
  assert.equal(h.sent.length, 1);
  h.tick(h.hero.id, h.foes[0].id);
  h.press('heal');
  assert.equal(h.sent.length, 1);
  h.press('heal');
  assert.equal(h.sent.length, 3);
});

test('a send the table drops keeps its tick', () => {
  const t = table((a) => a.actor === 'm1'), [a, b] = t.foes;
  t.tick(a.id, b.id);
  t.press('dmg');
  assert.equal(t.sent.length, a.id === 'm1' || b.id === 'm1' ? 1 : 0);
  assert.equal(t.label('dmg'), `Damage ${a.id === 'm1' ? b.name : a.name}`);
});

test('while the first hit still plays, the next waits for it: every ticked creature is hit', async () => {
  let playing = false, sends = 0;
  const t = table(() => { if (playing) return false; playing = ++sends > 0; setTimeout(() => { playing = false; }, 30); return true; }, () => playing), [a, b] = t.foes;
  t.tick(a.id, b.id);
  t.press('dmg');
  t.press('dmg');      // pressed again while it is still going out: nothing more is sent
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(t.sent.map((x) => x.actor), [a.id, b.id]);
  assert.equal(t.label('dmg'), 'Damage ticked');
});

// At a hosted table a send says nothing of what came of it: the answer comes later, and may be a question, while which the engine refuses every other hit.
test('a hit that opens a question holds the others until it is answered, and each is hit once', async () => {
  let replies = 0;
  const t = table((a) => { setTimeout(() => { if (t.sent.length === 1) t.s.pending = { n: 1, ask: {} }; replies++; }, 30); return true; }, undefined, () => replies), [a, b] = t.foes;
  t.tick(a.id, b.id);
  t.press('dmg');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(t.sent.map((x) => x.actor), [a.id]);
  assert.equal(t.label('dmg'), `Damage ${b.name}`, 'the one not hit keeps its tick');
  assert.ok(t.said.some((w) => /question/i.test(w)), JSON.stringify(t.said));
  t.press('dmg');
  delete t.s.pending;
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(t.sent.map((x) => x.actor), [a.id, b.id]);
  assert.equal(t.label('dmg'), 'Damage ticked');
});

test('the question names everybody; the plain button past three says how many', () => {
  const t = table(), ids = Object.keys(t.s.entities).slice(0, 5), names = ids.map((id) => t.s.entities[id].name);
  t.tick(...ids);
  assert.match(t.label('dmg'), /^Damage 5: .+ \+3$/);
  t.press('dmg');
  for (const n of names) assert.ok(t.label('dmg').includes(n), `${n} in ${t.label('dmg')}`);
});
