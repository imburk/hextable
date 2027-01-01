// The tracker's effects and held turns (#1958, stage T2 of docs/specs/rules-expansion.md, "The combat tracker"): a creature set aside is marked in its row with what its turn waits for, and the DM (only) ends
// a lasting effect from its tag, with a confirm for Concentration. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'tracker-fx-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const { trackerRows, rowHTML, createTracker, heldWords, effectsOn, timeOffer } = await imp('tracker.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { view } = await imp('shared/view.js');

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// The valley: the wizard's Mage Armor (no Concentration) and the cleric's Shield of Faith on the fighter (Concentration) are running when the four heroes and the foes fight. Pat plays the rogue.
function fight() {
  const s = newGame(7);
  ok(apply(s, { type: 'claim', entity: 'rogue', user: 'pat', userName: 'pat' }, PAT));
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  s.entities.wizard.spells.push('mage-armor');
  ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'mage-armor', slot: 1, targets: ['wizard'] }, DM));
  ok(apply(s, { type: 'cast', actor: 'cleric', spell: 'shield-of-faith', slot: 1, targets: ['fighter'] }, DM));
  ['fighter', 'cleric', 'wizard', 'rogue'].forEach((id, i) => ok(apply(s, { type: 'place', actor: id, to: { q: foe.pos.q - 1 - i, r: foe.pos.r } }, DM)));
  ok(apply(s, { type: 'startEncounter', center: foe.pos }, DM));
  return s;
}
const rowOf = (S, id, opts) => rowHTML(S, trackerRows(S, opts).find((r) => r.e?.id === id), { mine: (e) => e.owner === 'pat', ...opts });

test('a creature set aside is marked with what its turn waits for; one that is not has no mark', () => {
  const s = fight();
  const plain = text(rowOf(s, 'fighter', { dm: true }));
  assert.ok(!/Set aside:|step away/.test(plain));      // #2272: the DM's button is "Set aside"; the mark is "Set aside: ..."
  ok(apply(s, { type: 'stepAway', actor: 'rogue', how: 'hold' }, DM));
  assert.match(text(rowOf(s, 'rogue', { dm: true })), /Set aside: its turn is held until it is back/);
  ok(apply(s, { type: 'stepAway', actor: 'wizard', how: 'end' }, DM));
  assert.match(text(rowOf(s, 'wizard', { dm: true })), /its turn waits for the end of the round/);
  ok(apply(s, { type: 'stepAway', actor: 'cleric', how: 'standIn' }, DM));
  assert.match(text(rowOf(s, 'cleric', { dm: true })), /a stand-in plays its turns/);
  // The player is sent a party creature's `away`, so the same words show; nothing else is added.
  const V = view(s, PAT);
  assert.match(text(rowOf(V, 'rogue')), /Set aside: its turn is held until it is back/);
  ok(apply(s, { type: 'stepBack', actor: 'rogue' }, DM));
  assert.ok(!/Set aside:/.test(text(rowOf(s, 'rogue', { dm: true }))), 'back: the mark goes');
});

test('a request to step away is marked as asked; a held turn passed this round says so (the DM\'s state alone holds that)', () => {
  const s = fight();
  assert.equal(heldWords(s, { id: 'x', away: { asked: true, by: 'player' } }), 'Asked to step away');
  assert.equal(heldWords(s, { id: 'x' }), null);
  const S = { encounter: { round: 2, held: { x: 2 } } };
  assert.match(heldWords(S, { id: 'x', away: { how: 'hold' } }), /\(passed this round\)$/);
  assert.ok(!/passed/.test(heldWords({ encounter: { round: 3, held: { x: 2 } } }, { id: 'x', away: { how: 'hold' } })), 'last round\'s hold is not this round\'s');
  assert.ok(!/passed/.test(heldWords({ encounter: { round: 2 } }, { id: 'x', away: { how: 'hold' } })), 'a player\'s view has no `held`: nothing is said of it');
});

test('End is offered on each effect in the DM\'s row, never in a player\'s; the tag is still there for both', () => {
  const s = fight();
  const fx = effectsOn(s, s.entities.fighter);
  assert.equal(fx.length, 1);
  assert.equal(fx[0].conc, true);
  const dm = rowOf(s, 'fighter', { dm: true });
  assert.match(dm, new RegExp(`data-do="endfx" data-fx="${fx[0].id}"`));
  assert.match(dm, /aria-label="End Shield of Faith \(Concentration\)"/);
  assert.match(text(dm), /Shield of Faith \(C\)/);
  const mage = rowOf(s, 'wizard', { dm: true });
  assert.match(mage, /aria-label="End Mage Armor"/, 'an effect without Concentration is ended in one tap');
  const V = view(s, PAT);
  for (const id of ['fighter', 'wizard']) {
    const html = rowOf(V, id);
    assert.ok(!html.includes('endfx') && !html.includes('data-fx'), `${id}: a player's row has no End`);
  }
  assert.match(text(rowOf(V, 'fighter')), /Shield of Faith \(C\)/, 'the player still reads the tag');
});

// A root with just enough DOM for the tracker (as polish1390.test.js).
function fakeRoot() {
  const els = {};
  const el = (id) => (els[id] ??= { id, textContent: '', hidden: false, innerHTML: '', scrollTop: 0, value: '', ls: {}, setAttribute() {}, querySelector: () => null, classList: { toggle() {}, contains: () => false },
    addEventListener(t, f) { (this.ls[t] ??= []).push(f); }, fire(t, ev = {}) { for (const f of this.ls[t] ?? []) f(ev); } });
  const list = el('#tr-list');
  return { root: { hidden: false, classList: { toggle() {}, contains: () => false }, innerHTML: '', querySelector: (sel) => el(sel), addEventListener() {} }, list };
}
const tap = (list, doWhat, fx, id) => { const b = { dataset: { do: doWhat, fx }, closest: (sel) => (sel === 'li' ? { dataset: { id } } : b) }; list.fire('click', { target: { closest: (sel) => (sel.startsWith('button') ? b : null) } }); };

test('End sends endEffect; a Concentration effect asks first, and Keep puts the ask away', () => {
  const s = fight();
  const sent = [];
  const { root, list } = fakeRoot();
  const tr = createTracker({ root, state: () => s, isDM: () => true, mine: () => false, act: (a) => sent.push(a), pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  const conc = s.effects.find((f) => f.conc), plain = s.effects.find((f) => !f.conc);
  assert.ok(conc && plain);
  tap(list, 'endfx', plain.id, 'wizard');
  assert.deepEqual(sent, [{ type: 'endEffect', effect: plain.id }], 'no Concentration: sent at once');
  sent.length = 0;
  tap(list, 'endfx', conc.id, 'fighter');
  assert.deepEqual(sent, [], 'Concentration: nothing sent by the first tap');
  assert.match(list.innerHTML, /data-do="endfx-yes"/);
  tap(list, 'endfx-no', conc.id, 'fighter');
  assert.deepEqual(sent, []);
  assert.ok(!list.innerHTML.includes('endfx-yes'), 'Keep: the ask is gone');
  tap(list, 'endfx', conc.id, 'fighter'); tap(list, 'endfx-yes', conc.id, 'fighter');
  assert.deepEqual(sent, [{ type: 'endEffect', effect: conc.id }]);
  assert.match(list.innerHTML, /data-do="endfx-yes"/, 'the ask stays until the effect is gone, so a dropped tap can be made again');
  // The engine takes it, and the effect and the ask go.
  ok(apply(s, sent[0], DM));
  tr.render();
  assert.ok(!list.innerHTML.includes('endfx-yes') && !list.innerHTML.includes(`data-fx="${conc.id}"`));
});

test('a player\'s tracker sends nothing from a stray End', () => {
  const s = fight();
  const sent = [];
  const { root, list } = fakeRoot();
  const tr = createTracker({ root, state: () => view(s, PAT), isDM: () => false, mine: () => false, act: (a) => sent.push(a), pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  tap(list, 'endfx', s.effects[0].id, 'fighter');
  assert.deepEqual(sent, []);
});

// #1977: the Time control (the engine half is `effectTime`, #1975). `inside`: Shield of Faith cast on the cleric's own turn, so it is timed in rounds; `outside`: the same before any fight, timed by the clock.
const { current } = await imp('shared/engine.js');
const turnOf = (s, id) => { for (let i = 0; i < 80 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); assert.equal(current(s), id); };
function inside() {
  const s = newGame(5);
  ok(apply(s, { type: 'startEncounter', center: s.entities.fighter.pos, radius: 30 }, DM)); turnOf(s, 'cleric');
  ok(apply(s, { type: 'cast', actor: 'cleric', spell: 'shield-of-faith', targets: ['fighter'] }, DM));
  return s;
}
function outside() {
  const s = newGame(5);
  ok(apply(s, { type: 'cast', actor: 'cleric', spell: 'shield-of-faith', targets: ['fighter'] }, DM));
  return s;
}
const timeBtn = (html, fx) => new RegExp(`data-do="fxtime" data-fx="${fx}"`).test(html);
const rows = (S, dm = true) => trackerRows(S, { dm }).filter((r) => r.e).map((r) => rowHTML(S, r, { dm, mine: () => false })).join('');

test('Time is offered on a timed effect in the DM\'s row, beside End, in the unit the effect is timed in; a player is offered none', () => {
  const s = inside(), fx = s.effects.find((f) => f.spell === 'shield-of-faith');
  assert.ok(fx.until.enc !== undefined);
  const html = rowOf(s, 'fighter', { dm: true });
  assert.ok(timeBtn(html, fx.id));
  assert.match(html, new RegExp(`data-do="endfx" data-fx="${fx.id}"`), 'End is still there');
  assert.equal(timeOffer(s, fx).unit, 'rounds');
  assert.equal(timeOffer(s, fx).left, fx.until.round - s.encounter.round);
  const o = outside(), fo = o.effects[0];
  assert.deepEqual(timeOffer(o, fo), { unit: 'minutes', left: 10 });
  assert.ok(timeBtn(rowOf(o, 'fighter', { dm: true }), fo.id));
  // Cast before the fight and still on the clock: minutes, though the fight is on.
  ok(apply(o, { type: 'startEncounter', center: o.entities.fighter.pos, radius: 30 }, DM));
  assert.equal(timeOffer(o, o.effects[0]).unit, 'minutes');
  for (const S of [s, o]) {
    const V = view(S, PAT);
    assert.ok(!rows(V, false).includes('fxtime') && !rows(V, false).includes('tr-time'), 'a player\'s row has no Time');
  }
});

test('no Time on an effect that cannot be timed: until the DM ends it, parts that end on their own turns, a fight that is not on', () => {
  const s = inside(), fx = s.effects.find((f) => f.spell === 'shield-of-faith');
  assert.ok(timeOffer(s, fx));
  const copy = (f) => { const c = structuredClone(s); f(c.effects.find((x) => x.id === fx.id)); return c; };
  const none = copy((x) => { x.until = null; });
  assert.equal(timeOffer(none, none.effects.find((x) => x.id === fx.id)), null);
  assert.ok(!rows(none).includes(`data-do="fxtime" data-fx="${fx.id}"`));
  assert.match(rows(none), new RegExp(`data-do="endfx" data-fx="${fx.id}"`), 'it can still be ended');
  const own = copy((x) => { x.parts.forEach((p) => { p.ends = { on: 'turnStart' }; }); });
  assert.equal(timeOffer(own, own.effects.find((x) => x.id === fx.id)), null);
  assert.ok(!rows(own).includes('fxtime'));
  const over = structuredClone(s); over.encounter = null;
  assert.equal(timeOffer(over, over.effects.find((x) => x.id === fx.id)), null, 'timed by a fight that is not on');
});

test('Time opens an editor beside the tag, filled with what is left; Set sends effectTime in the right shape; Cancel puts it away', () => {
  const s = inside(), fx = s.effects.find((f) => f.spell === 'shield-of-faith');
  const sent = [];
  const { root, list } = fakeRoot();
  const tr = createTracker({ root, state: () => s, isDM: () => true, mine: () => false, act: (a) => sent.push(a), pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  tap(list, 'fxtime', fx.id, 'fighter');
  const left = fx.until.round - s.encounter.round;
  assert.match(list.innerHTML, new RegExp(`class="tr-time-n" type="number" inputmode="numeric" min="1" step="1" value="${left}"`));
  assert.equal(list.innerHTML.match(/data-do="fxtime-set"/g).length, 1, 'one editor, in the row that was tapped (the effect is drawn in its caster\'s row too)');
  assert.equal(list.innerHTML.match(new RegExp(`data-do="endfx" data-fx="${fx.id}"`, 'g')).length, 1, 'the editor takes the place of End while it is open, in that row');
  tap(list, 'fxtime-no', fx.id, 'fighter');
  assert.ok(!list.innerHTML.includes('fxtime-set') && timeBtn(list.innerHTML, fx.id), 'Cancel: back to the tag');
  assert.deepEqual(sent, []);
  tap(list, 'fxtime', fx.id, 'fighter');
  list.fire('input', { target: { classList: { contains: (c) => c === 'tr-time-n' }, value: '3' } });
  tap(list, 'fxtime-set', fx.id, 'fighter');
  assert.deepEqual(sent, [{ type: 'effectTime', effect: fx.id, rounds: 3 }]);
  tr.render();
  assert.match(list.innerHTML, /value="3"/, 'the number typed is kept through a redraw');
  assert.match(list.innerHTML, /data-do="fxtime-set"/, 'it stays until the time changes, so a refused or dropped Set can be made again');
  // The engine takes it: the time is the new one, and the editor goes.
  ok(apply(s, sent[0], DM));
  tr.render();
  assert.ok(!list.innerHTML.includes('fxtime-set'));
  assert.equal(s.effects.find((f) => f.id === fx.id).until.round, s.encounter.round + 3);
});

test('outside a fight Set sends minutes; the number is not checked here, the engine\'s refusal is what the DM reads', () => {
  const s = outside(), fx = s.effects[0], sent = [];
  const { root, list } = fakeRoot();
  const tr = createTracker({ root, state: () => s, isDM: () => true, mine: () => false, act: (a) => sent.push(a), pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  tap(list, 'fxtime', fx.id, 'fighter');
  assert.match(list.innerHTML, /type="number" inputmode="decimal" min="0.1" step="any" value="10"/);
  list.fire('input', { target: { classList: { contains: (c) => c === 'tr-time-n' }, value: '45' } });
  tap(list, 'fxtime-set', fx.id, 'fighter');
  assert.deepEqual(sent, [{ type: 'effectTime', effect: fx.id, minutes: 45 }]);
  sent.length = 0;
  list.fire('input', { target: { classList: { contains: (c) => c === 'tr-time-n' }, value: '0' } });
  tap(list, 'fxtime-set', fx.id, 'fighter');
  assert.deepEqual(sent, [{ type: 'effectTime', effect: fx.id, minutes: 0 }]);
  const was = JSON.stringify(s);
  assert.match(apply(s, sent[0], DM).error, /at least 1 round/);
  assert.equal(JSON.stringify(s), was);
  // Starting End's ask (Concentration) puts the editor away.
  tap(list, 'endfx', fx.id, 'fighter');
  assert.ok(!list.innerHTML.includes('fxtime-set'));
});

test('a player\'s tracker sends nothing from a stray Time or Set', () => {
  const s = inside(), sent = [];
  const { root, list } = fakeRoot();
  const tr = createTracker({ root, state: () => view(s, PAT), isDM: () => false, mine: () => false, act: (a) => sent.push(a), pick() {}, openSheet() {}, toast() {}, link: () => null });
  tr.render();
  for (const w of ['fxtime', 'fxtime-set']) tap(list, w, s.effects[0].id, 'fighter');
  assert.deepEqual(sent, []);
});

test('#2404: a caster does not wear the chip of what his spell does to another', () => {
  const ray = { id: 'fx9', name: 'Ray of Frost', source: 'wizard', conc: false, parts: [{ target: 'fighter' }] };
  const S = { effects: [ray, { id: 'fx8', name: 'Web', source: 'wizard', conc: false, parts: [] }] };
  const names = (id, dm) => effectsOn(S, { id }, dm).map((f) => f.name);
  assert.deepEqual(names('fighter'), ['Ray of Frost']);
  assert.deepEqual(names('wizard'), ['Web'], 'what is on nobody stays with its caster, for a player too');
  assert.deepEqual(names('wizard', true), ['Web']);
  ray.conc = true;
  assert.deepEqual(names('wizard'), ['Ray of Frost', 'Web'], 'and what he concentrates on he wears');
});
