// Waiting at the table (issue #1756): the words of waiting.js, the turn line while a reaction is awaited, the lines for turns the engine passes over, a long turn's timer,
// the foe's health word, and the quieter to-do tray (todogroups.js). Laid beside the rules as ./shared the way the page has them (as tracker.test.js does).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'waiting-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const W = await import(pathToFileURL(join(tmp, 'waiting.js')));
const { groupCards } = await import(pathToFileURL(join(tmp, 'todogroups.js')));
const { screenTurnLine } = await import(pathToFileURL(join(tmp, 'tracker.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));

const DM = { role: 'dm', userId: 'dm' };
function fight() {
  const s = newGame(7);
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  const r = apply(s, { type: 'startEncounter', center: foe.pos, radius: 14 }, DM);
  assert.ok(r.ok, r.error);
  return s;
}
const nobody = () => false;

test('a clock reads minutes and seconds', () => {
  assert.equal(W.clockWords(0), '0:00'); assert.equal(W.clockWords(65000), '1:05'); assert.equal(W.clockWords(-5), '0:00'); assert.equal(W.clockWords('x'), '0:00');
});

test('the note while beats play names whose turn it is and says how to hurry it; with none known it still says how', () => {
  const S = { settings: {} };
  assert.deepEqual(W.playingWords(S, { id: 'm1', name: 'Wolf 1' }), { text: "Wolf 1's turn · tap to hurry", label: "Playing: Wolf 1's turn. Tap to hurry" });
  assert.equal(W.playingWords(S, { id: 'm1', name: 'Wolf 1', acts: true }).text, 'Wolf 1 acts · tap to hurry');
  assert.equal(W.playingWords(S, null).text, 'Playing · tap to hurry');
  assert.equal(W.playingWords(S, { unseen: true }).text, 'Something moves unseen · tap to hurry');
  assert.equal(W.playingWords({ settings: { unseenTurns: 'quiet' } }, { unseen: true }).text, 'Playing · tap to hurry', 'a table that says nothing of an unseen turn says nothing here');
});

test('a reaction the table waits for is put with the turn it belongs to; no other line changes; a legendary pause names no one', () => {
  const s = fight();
  const cur = s.entities[s.encounter.order[s.encounter.turn].id];
  s.prompt = { waiting: true };
  const tl = screenTurnLine(s, nobody);
  assert.equal(tl.text, 'Waiting for a choice…');
  assert.equal(W.turnLineWords(s, tl).text, `Waiting for a choice · ${cur.name}'s turn`);
  delete s.prompt;
  const plain = screenTurnLine(s, nobody);
  assert.equal(W.turnLineWords(s, plain), plain);
  s.encounter.between = true;
  const between = screenTurnLine(s, nobody);
  assert.equal(W.turnLineWords(s, between), between);
  assert.equal(W.turnLineWords(s, null), null);
});

test('a turn shows its timer once it has gone long; the viewer\'s own turn says what to do and is nudged later', () => {
  const s = fight();
  const cur = s.entities[s.encounter.order[s.encounter.turn].id];
  assert.equal(W.slowTurnWords(s, W.SLOW_MS - 1, nobody), null);
  assert.deepEqual(W.slowTurnWords(s, 65000, nobody), { text: `${cur.name}'s turn · 1:05`, nudge: false });
  const mine = (e) => e.id === cur.id;
  assert.deepEqual(W.slowTurnWords(s, 50000, mine), { text: `Your turn, ${cur.name} · 0:50`, nudge: false });
  const n = W.slowTurnWords(s, W.NUDGE_MS, mine);
  assert.equal(n.nudge, true); assert.match(n.text, /End turn is beside the die$/); assert.doesNotMatch(n.text, /tap End turn/);
  s.prompt = { waiting: true };
  assert.equal(W.slowTurnWords(s, 99999, nobody), null, 'a question is waiting: that is what the line says');
  delete s.prompt; s.encounter = null;
  assert.equal(W.slowTurnWords(s, 99999, nobody), null);
});

test('a question that waits is said to the one who may answer it; another player is told the table waits; with none, nothing (#1784)', () => {
  assert.equal(W.questionWords(null, false), '');
  assert.equal(W.questionWords({}, false), '');
  assert.equal(W.questionWords({ prompt: { n: 3, reactor: 'a', options: [] } }, false), 'A question is waiting: answer it first.');
  assert.equal(W.questionWords({ prompt: { waiting: true } }, false), 'The table is waiting for another player to answer a question.');
  assert.equal(W.questionWords({ pending: { n: 3 } }, false), '', 'a player is sent the prompt, not the DM\'s record');
  assert.equal(W.questionWords({ pending: { n: 3 } }, true), 'A question is waiting: answer it first.');
  assert.equal(W.questionWords({ prompt: { n: 3 } }, true), '', 'the DM is sent the pending record');
  assert.ok(readFileSync(join(here, '../../rules/src/engine.js'), 'utf8').includes(`fail('${W.QUESTION_ENGINE}')`), 'the engine\'s own refusal, which the page rewords: the words are still its');
});

test('the turn clock counts from the first sight of a turn and starts again on the next', () => {
  let t = 1000; const c = W.createTurnClock(() => t);
  const s = fight();
  assert.equal(c.see(s), 0);
  t += 5000; assert.equal(c.see(s), 5000);
  s.encounter.turn = (s.encounter.turn + 1) % s.encounter.order.length;
  t += 1000; assert.equal(c.see(s), 0);
  c.reset(); assert.equal(c.see(null), 0);
});

test('a turn passed over by the engine is said in the log', () => {
  const n = (id) => ({ a: 'Brenna' })[id];
  assert.match(W.awayTurnWords({ type: 'awayTurn', id: 'a', how: 'hold' }, n)[0], /Brenna is away: Brenna's turn is held/);
  assert.match(W.awayTurnWords({ type: 'awayTurn', id: 'a', how: 'dodge' }, n)[0], /Dodge/);
  assert.match(W.awayTurnWords({ type: 'awayTurn', id: 'a', how: 'resumed' }, n)[0], /takes the turn that was set aside/);
  assert.equal(W.awayTurnWords({ type: 'awayTurn', id: 'a', how: 'standIn' }, n), null, 'the stand-in has its own line');
  assert.equal(W.turnMovedWords({ type: 'turnMoved', id: 'a', to: 'end' }, n)[0], "Brenna's turn moves to the end of the round.");
  assert.equal(W.turnMovedWords({ type: 'turnMoved', id: 'a', to: 'next' }, n)[0], "Brenna's held turn comes next.");
  assert.equal(W.turnMovedWords({ type: 'attack' }, n), null);
});

test('a foe\'s band is said when it changes, from the engine\'s word; the first look, hidden foes and the party say nothing', () => {
  const S = { settings: {}, entities: {
    g: { id: 'g', name: 'Goblin', side: 'foe', kind: 'npc', hp: 1, health: 'healthy' },
    w: { id: 'w', name: 'Wolf', side: 'foe', kind: 'npc', hp: 1, health: 'healthy' },
    p: { id: 'p', name: 'Pip', side: 'party', kind: 'pc', hp: 4, maxHp: 9 },
    h: { id: 'h', name: 'Secret', side: 'foe', kind: 'npc', hp: 1, health: 'healthy', hidden: true } } };
  const seen = new Map();
  assert.deepEqual(W.bandChanges(S, seen), [], 'the first look');
  S.entities.g.health = 'bloodied'; S.entities.p.hp = 1; S.entities.h.health = 'down';
  assert.deepEqual(W.bandChanges(S, seen), ['Goblin: Bloodied']);
  assert.deepEqual(W.bandChanges(S, seen), [], 'said once');
  S.entities.g.health = 'down'; S.entities.w.health = 'dead';
  assert.deepEqual(W.bandChanges(S, seen), ['Goblin: Down', 'Wolf: Dead']);
  S.settings.foeHealth = 'hidden'; S.entities.g.health = 'dead';
  assert.deepEqual(W.bandChanges(S, seen), [], 'a table that hides foes\' health says nothing to a player');
  assert.deepEqual(W.bandChanges(S, new Map(), { dm: true }), []);
  const dmSeen = new Map([['g', 'bloodied']]);
  S.entities.g.maxHp = 7; S.entities.g.hp = 0; delete S.entities.g.health;
  assert.deepEqual(W.bandChanges(S, dmSeen, { dm: true }), ['Goblin: Down (0 / 7 HP)'], 'the DM is sent the numbers: a record with none of the word is read from them');
  assert.equal(W.bandOf({ hp: 0 }), 'down'); assert.equal(W.bandOf({}), null);
});

test('the tray folds the routine and the repeated, and keeps every card', () => {
  const run = (n, actor, why = 'turn') => ({ n, kind: 'run', actor, name: actor.toUpperCase(), why, runs: [] });
  const note = (n, name, actor = 'x') => ({ n, kind: 'manual', actor, name, text: '' });
  const cards = [run(1, 'a'), note(2, 'Hold Person'), run(3, 'b'), note(4, 'Hold Person'), note(5, 'Web', 'y'), run(6, 'c')];
  const g = groupCards(cards, { live: (c) => c.actor === 'c' });
  assert.deepEqual(g.notes.map((x) => [x.head.n, x.more.map((c) => c.n)]), [[6, []], [5, []], [4, [2]]]);
  assert.deepEqual(g.runs.map((c) => c.n), [3, 1]);
  const all = [...g.notes.flatMap((x) => [x.head, ...x.more]), ...g.runs].map((c) => c.n).sort();
  assert.deepEqual(all, [1, 2, 3, 4, 5, 6], 'every card is still reachable');
  const one = groupCards([run(1, 'a'), note(2, 'Web')]);
  assert.deepEqual(one.notes.map((x) => x.head.n), [2, 1], 'one routine card alone is no noise');
  assert.deepEqual(one.runs, []);
});

test('#1907: while a Skip has the run hurried the note says so and is no button; an unseen turn is named no more than before', () => {
  const S = { settings: {} };
  assert.deepEqual(W.skippingWords(S, { id: 'm1', name: 'Wolf 1' }), { text: "Skipping the monsters' turns", label: "Skipping the monsters' turns" });
  assert.equal(W.skippingWords(S, { unseen: true }).text, "Skipping the monsters' turns");
  assert.equal(W.skippingWords({ settings: { unseenTurns: 'quiet' } }, { unseen: true }).text, 'Skipping ahead', 'a table that says nothing of an unseen turn says nothing here');
  assert.equal(W.skippingWords(S, null).text, "Skipping the monsters' turns");
});

test('#1907: app.js hands the hurry to the waiting note, and the note is no button while it is on', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8'), wait = readFileSync(join(here, '../waiting.js'), 'utf8');
  assert.match(app, /WAIT\.playing\(offered, hurrying\(hurry\)\)/);
  assert.match(wait, /if \(hurried\) \{ const p = skippingWords/);
  assert.match(wait, /el\.disabled = !\(go \|\| cls === 'nudge' \|\| cls === 'imback'\);/, 'only the playing note, the nudge and "I\\u2019m back" (#2276) are buttons');
  assert.doesNotMatch(wait, /if \(hurried\) \{[^}]*go = true/);
});

test('#1907: an effect that is spent or out of time reads as a plain sentence in the log; other reasons are told as they were', () => {
  assert.equal(W.effectEndWords({ type: 'effectEnd', name: 'Shield', why: 'nothing is left of it' }), 'Shield has run out.');
  assert.equal(W.effectEndWords({ type: 'effectEnd', name: 'Bless', why: 'its time ran out' }), 'Bless has run out.');
  assert.equal(W.effectEndWords({ type: 'effectEnd', name: 'Web', why: 'the fight ended' }), 'Web ends: the fight ended.');
  assert.equal(W.effectEndWords({ type: 'effectEnd', name: 'Fire Shield', why: 'Odessa left' }), 'Fire Shield ends: Odessa left.');
  // The words are the engine's own (read only here): if the engine's reasons are reworded this test says so, rather than the log going back to "ends: nothing is left of it".
  const dur = readFileSync(join(here, '../../rules/src/durations.js'), 'utf8');
  for (const why of W.RUN_OUT) assert.ok(dur.includes(`'${why}'`), why);
  assert.match(readFileSync(join(here, '../app.js'), 'utf8'), /case 'effectEnd': return \[effectEndWords\(ev\)\]/);
});

// #2020 (T1a): the one line over the die says what the order strip does not.
test('the note says the words of a wait and none the strip already says (turn-from-sheet.md, Decision 2)', () => {
  const s = fight();
  assert.equal(W.noteWords(s, screenTurnLine(s, nobody)), '', 'a plain turn: the strip says whose turn it is and the round');
  assert.equal(W.noteWords(s, screenTurnLine(s, () => true)), '', 'and "Your turn" is the lit chip and the ring');
  assert.equal(W.noteWords(s, null), '');
  assert.equal(W.noteWords(s, screenTurnLine(s, nobody), 'Waiting for Zaarth to move'), 'Waiting for Zaarth to move', 'why a foe\'s turn is held is said');
  s.prompt = { waiting: true };
  const tl = screenTurnLine(s, nobody);
  assert.equal(W.noteWords(s, tl, 'ignored'), 'Waiting for a choice…', 'the wait is said, without the round or whose turn (the strip has them)');
  assert.ok(!/Round|turn/.test(W.noteWords(s, tl)));
  delete s.prompt;
  s.encounter.between = true;
  assert.equal(W.noteWords(s, screenTurnLine(s, nobody)), 'Waiting for the DM', 'a player waits for the DM between two turns');
  assert.equal(W.noteWords(s, screenTurnLine(s, nobody, { dm: true })), 'Legendary actions', 'and the DM is told what the pause is, with no round');
  delete s.encounter.between;
  const hero = Object.values(s.entities).find((e) => e.kind === 'pc');
  hero.hp = 0; hero.death = { s: 1, f: 0 };
  const down = screenTurnLine(s, (e) => e.id === hero.id);
  assert.ok(down.down);
  assert.equal(W.noteWords(s, down), down.text, 'a hero who is down is told how the saves stand (the line has no round)');
  assert.match(W.noteWords(s, down), /^You are down · Death saves /);
});

test('a player waiting on a turn the DM runs is told so; the DM, and a player waiting on another player, are not (#2085)', () => {
  const s = fight(), order = s.encounter.order;
  const at = (pred) => { s.encounter.turn = order.findIndex((o) => pred(s.entities[o.id])); return s.entities[order[s.encounter.turn].id]; };
  const words = (opts) => W.slowTurnWords(s, W.SLOW_MS, nobody, opts).text;
  const foe = at((e) => e.side === 'foe');
  assert.equal(words({ dm: false }), `Waiting for the DM · ${foe.name}'s turn · 0:45`);
  assert.equal(words({ dm: true }), `${foe.name}'s turn · 0:45`);
  const hero = at((e) => e.side === 'party');
  delete hero.owner;
  assert.equal(words({ dm: false }), `Waiting for the DM · ${hero.name}'s turn · 0:45`, 'a hero nobody has claimed is the DM\'s to move');
  hero.owner = 'u2';
  assert.equal(words({ dm: false }), `${hero.name}'s turn · 0:45`);
  at((e) => e.id === foe.id);
  s.effects = [{ id: 'fx1', spell: 'dominate-monster', source: hero.id, parts: [] }];      // as another player is sent it: no target
  assert.equal(words({ dm: false }), `${foe.name}'s turn · 0:45`, 'a foe may be that player\'s to move');
  s.effects = [];
  assert.equal(words({ dm: false }), `Waiting for the DM · ${foe.name}'s turn · 0:45`);
  s.encounter.order[s.encounter.turn] = { someone: true };
  assert.equal(words({ dm: false }), 'Waiting for the DM · Something moves unseen · 0:45');
});
