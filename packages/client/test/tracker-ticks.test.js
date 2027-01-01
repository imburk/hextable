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

function table(sends = () => true, busy = undefined) {
  const s = newGame(7), els = {}, sent = [], said = [];
  const el = (id) => (els[id] ??= { textContent: '', hidden: false, innerHTML: '', scrollTop: 0, value: '', ls: {}, setAttribute() {}, querySelector: () => null, classList: { toggle() {}, contains: () => false },
    addEventListener(t, f) { (this.ls[t] ??= []).push(f); }, fire(t, ev) { for (const f of this.ls[t] ?? []) f(ev); } });
  const root = { hidden: false, classList: { toggle() {}, contains: () => false }, innerHTML: '', querySelector: (sel) => el(sel), addEventListener() {} };
  const tr = createTracker({ root, state: () => s, isDM: () => true, mine: () => false, busy, act: (a) => (sends(a) ? sent.push(a) : undefined), pick() {}, openSheet() {}, toast: (w) => said.push(w), link: () => null });
  tr.render();
  const tick = (...ids) => { for (const id of ids) el('#tr-list').fire('change', { target: { closest: () => ({ dataset: { id } }), classList: { contains: () => true }, checked: true } }); };
  const press = (w) => (el('#tr-amt').value ||= '5') && el('#tr-dm').fire('click', { target: { closest: () => ({ dataset: { all: w } }) } });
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
  assert.deepEqual(t.sent, [{ type: 'harm', who: [a.id, b.id], amount: 5 }]);      // one action, so one Undo (#2371)
  assert.equal(t.label('dmg'), 'Damage ticked');
  assert.equal(t.boxes(), 0);
  assert.equal(t.el('#tr-amt').value, '', 'a used amount is cleared (#2439)');
  t.press('dmg');
  assert.equal(t.sent.length, 1, 'nobody is ticked now');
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
  assert.deepEqual(t.sent.map((x) => x.who.length), [3]);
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
  assert.deepEqual(h.sent.map((x) => [x.type, x.actor ?? x.who.length]), [['mend', h.hero.id], ['mend', 2]]);
});

test('one creature ticked is sent with `actor`, as its own button sends it; the dead among several are raised by the same heal and left out of damage', () => {
  const one = table(), [a] = one.foes;
  one.tick(a.id);
  one.press('dmg');
  assert.deepEqual(one.sent, [{ type: 'harm', actor: a.id, amount: 5 }]);
  const h = table(), [f, g] = h.foes;
  h.hero.hp = 0; h.hero.dead = true;
  h.tick(h.hero.id, f.id);
  h.press('heal'); h.press('heal');
  assert.deepEqual(h.sent, [{ type: 'mend', who: [h.hero.id, f.id], amount: 5, revive: true }]);
  h.tick(h.hero.id, f.id, g.id);
  h.press('dmg'); h.press('dmg');
  assert.deepEqual(h.sent[1], { type: 'harm', who: [f.id, g.id], amount: 5 });
  assert.equal(h.boxes(), 0);
});

test('a send the table drops keeps its ticks', () => {
  const t = table(() => false), [a, b] = t.foes;
  t.tick(a.id, b.id);
  t.press('dmg');
  assert.equal(t.sent.length, 0);
  assert.equal(t.label('dmg'), `Damage ${a.name}, ${b.name}`);
});

test('while beats play, or a question waits, the tap is held and then sent once, to every ticked creature', async () => {
  let playing = true;
  const t = table(undefined, () => playing), [a, b] = t.foes;
  t.tick(a.id, b.id);
  t.press('dmg');
  t.press('dmg');      // pressed again while it is held: nothing more is sent
  assert.equal(t.sent.length, 0);
  playing = false;
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(t.sent.map((x) => x.who), [[a.id, b.id]]);
  assert.equal(t.label('dmg'), 'Damage ticked');
  t.s.pending = { n: 1, ask: {} };
  t.tick(a.id, b.id);
  t.press('dmg');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(t.sent.length, 1);
  assert.ok(t.said.some((w) => /question/i.test(w)), JSON.stringify(t.said));
  delete t.s.pending;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(t.sent.length, 2);
});

test('the question names everybody; the plain button past three says how many', () => {
  const t = table(), ids = Object.keys(t.s.entities).slice(0, 5), names = ids.map((id) => t.s.entities[id].name);
  t.tick(...ids);
  assert.match(t.label('dmg'), /^Damage 5: .+ \+3$/);
  t.press('dmg');
  for (const n of names) assert.ok(t.label('dmg').includes(n), `${n} in ${t.label('dmg')}`);
});

test('a covered body does not stop the others: they are healed in one action, the refused one is named and keeps its tick (#2389)', async () => {
  const { apply } = await imp('shared/engine.js');
  const t = table(), [f, g] = t.foes, h = t.hero;
  h.hp = 0; h.dead = true;
  g.pos = { ...h.pos };
  f.hp = 1;
  t.tick(h.id, f.id, g.id);
  t.press('heal'); t.press('heal');
  assert.deepEqual(t.sent, [{ type: 'mend', who: [f.id, g.id], amount: 5 }]);
  assert.equal(t.label('heal'), `Heal ${h.name}`, 'the refused one alone keeps its tick');
  assert.deepEqual(t.said, [`${h.name} is not raised: ${g.name} stands where the body lies. Move one of them first.`]);
  const r = apply(t.s, t.sent[0], { role: 'dm', userId: 'dm' });
  assert.ok(r.ok, r.error);      // the engine takes what is sent, and refuses the one left out
  assert.match(apply(t.s, { type: 'mend', who: [h.id], amount: 5, revive: true }, { role: 'dm', userId: 'dm' }).error, /stands where/);
  t.press('heal'); t.press('heal');
  assert.equal(t.sent.length, 1, 'only the covered body is ticked: nothing is sent');
  assert.equal(t.said.length, 2);
  assert.equal(t.label('heal'), `Heal ${h.name}`);
});
