// #1996: which form the DM's desk gets for a question: a bar for a player who is connected and answering, the card otherwise.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactionprompt-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { deskForm, deskLine, choosingWords, timeUpWords, triggerText } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
const L = new Map([['u1', { state: 'good' }], ['u2', { state: 'lost' }]]);
const q = { n: 3, trigger: 'hit', options: [{ reaction: 'shield', name: 'Shield' }] };

test('the desk gets a bar for a question a connected player answers, until the DM opens it', () => {
  assert.equal(deskForm(q, true, false, 'u1', L), 'bar');
  assert.equal(deskForm(q, true, true, 'u1', L), 'card', 'Answer for them opens the card');
});
test('the card stays where nobody is heard answering: a player who is lost, one not heard from, a solo table, a creature of nobody', () => {
  assert.equal(deskForm(q, true, false, 'u2', L), 'card');
  assert.equal(deskForm(q, true, false, 'u3', L), 'card');
  assert.equal(deskForm(q, true, false, 'local', undefined), 'card', 'solo has no links');
  assert.equal(deskForm(q, true, false, null, L), 'card');
  assert.equal(deskForm({ ...q, n: -1 }, true, false, 'u1', L), 'card', 'no player is asked (n < 0)');
});
test('a player always has the card, and a waiting notice is not a question', () => {
  assert.equal(deskForm(q, false, false, 'u1', L), 'card');
  assert.equal(deskForm({ waiting: true }, true, false, 'u1', L), 'card');
  assert.equal(deskForm(null, true, false, 'u1', L), 'card');
});
test('the bar says who is choosing and what', () => {
  assert.equal(deskLine({ trigger: 'hit', options: [{ name: 'Shield' }] }, 'Ventus'), 'Ventus is choosing: use Shield?');
  assert.equal(deskLine({ trigger: 'ownHit' }, 'Ventus'), 'Ventus is choosing: add a smite?');
});

test('#2001: a question is up for a player while their prompt is a question, and not once it is cleared or only a waiting notice', async () => {
  const { questionUp } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  assert.equal(questionUp({ prompt: { n: 1, trigger: 'ownHit', options: [] } }, false), true);
  assert.equal(questionUp({ prompt: null }, false), false, 'the desk answered: the card must close');
  assert.equal(questionUp({}, false), false);
  assert.equal(questionUp({ prompt: { waiting: true } }, false), false);
  assert.equal(questionUp({ pending: { n: 1 } }, true), true);
  assert.equal(questionUp({ pending: null }, true), false);
});

// #2026: the desk's bar carries Undo (the one control the DM has while a question waits), and its click sends the DM's Undo and answers nothing.
test('#2026: the desk bar has an "Undo the move" button that undoes and answers nothing; the card has none; a player cannot press one', async () => {
  const { initReactionPrompt, undoWords } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  assert.equal(undoWords({ type: 'move' }), 'Undo the move');
  assert.equal(undoWords({ type: 'act' }), 'Undo this');
  const el = () => { const e = { hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: new Set(), setAttribute() {}, addEventListener(t, f) { this.listeners[t] = f; }, querySelector: () => null }; e.classList.toggle = (c, on) => { on ? e.classList.add(c) : e.classList.delete(c); }; e.classList.remove = (c) => e.classList.delete(c); e.classList.contains = (c) => e.classList.has(c); return e; };
  const made = [];
  globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
  globalThis.window = { hextable: { links: new Map([['u1', { state: 'good' }]]) } };
  const st = { entities: { z: { id: 'z', name: 'Zaarth', owner: 'u1', kind: 'pc', side: 'party' } }, pending: { n: 3, action: { type: 'move' }, ask: { reactor: 'z', trigger: 'fall', options: [{ reaction: 'feather-fall', name: 'Feather Fall' }] } } };
  const sent = [], undone = [];
  let dm = true;
  const RP = initReactionPrompt({ act: (a) => sent.push(a), state: () => st, isDM: () => dm, undo: () => undone.push(1) });
  RP.refresh();
  const modal = made[0];
  assert.match(modal.innerHTML, /data-undo="1">Undo the move</, 'the bar carries Undo, named for the move');
  assert.match(modal.innerHTML, /Zaarth is choosing/);
  const press = (data) => modal.listeners.click({ target: { closest: () => ({ dataset: data, disabled: false }) } });
  await new Promise((r) => setTimeout(r, 650));      // past the arming of an answer: Undo is not held by it
  press({ undo: '1' });
  assert.equal(undone.length, 1, 'Undo is sent');
  assert.deepEqual(sent, [], 'and no answer is');
  dm = false;
  press({ undo: '1' });
  assert.equal(undone.length, 1, 'a player pressing it (it is never drawn for one) sends nothing');
  dm = true; st.pending = null;
  press({ undo: '1' });
  assert.equal(undone.length, 1, 'with no question waiting it does nothing');
  delete globalThis.document; delete globalThis.window;
});

// #2074: after two "Do not react" in a round the card offers "Not this round", which answers No by itself until the creature's own next turn starts.
test('#2074: a creature\'s round runs from the start of its turn to the next', async () => {
  const { ownRound } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  const at = (round, turn) => ({ encounter: { id: 'e1', round, turn, order: [{ id: 'g' }, { id: 'j' }, { id: 'h' }] } });
  assert.equal(ownRound(at(2, 1), 'j'), 'e1:2', 'its turn');
  assert.equal(ownRound(at(2, 2), 'j'), 'e1:2', 'after it');
  assert.equal(ownRound(at(3, 0), 'j'), 'e1:2', 'the next round, before its turn');
  assert.equal(ownRound(at(3, 1), 'j'), 'e1:3');
  assert.equal(ownRound(at(2, -1), 'j'), null, 'who is up is not told');
  assert.equal(ownRound(at(2, 0), 'x'), null);
  assert.equal(ownRound({}, 'j'), null);
});

test('#2074: "Not this round" is offered after two "Do not react", answers by itself, and lapses at the creature\'s next turn', async () => {
  const { initReactionPrompt } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  const el = () => ({ hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, addEventListener(t, f) { this.listeners[t] = f; }, querySelector: () => null });
  const made = [];
  globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
  globalThis.window = { hextable: {} };
  const st = { entities: { j: { id: 'j', name: 'Jed', owner: 'u1', kind: 'pc', side: 'party' } }, encounter: { id: 'e1', round: 1, turn: 0, order: [{ id: 'g' }, { id: 'j' }] } };
  st.encounter.turn = 1; st.encounter.round = 1;
  const sent = [];
  const RP = initReactionPrompt({ act: (a) => sent.push(a), state: () => st, isDM: () => false });
  const modal = made[0];
  const ask = (n, trigger = 'hit') => { st.prompt = { n, reactor: 'j', trigger, total: 15, ac: 12, options: [{ reaction: 'shield', name: 'Shield', ac: 5 }] }; RP.refresh(); };
  const press = async (data) => { await new Promise((r) => setTimeout(r, 620)); modal.listeners.click({ target: { closest: () => ({ dataset: data, disabled: false }) } }); };
  const offered = () => /data-quiet="round"/.test(modal.innerHTML);
  const clear = () => { st.prompt = null; RP.refresh(); };
  st.encounter.turn = 0; st.encounter.round = 2;      // the foe's turn
  ask(1); assert.equal(offered(), false); await press({ take: '' }); clear();
  ask(2); assert.equal(offered(), false, 'one "Do not react" is not enough'); await press({ take: '' }); clear();
  ask(3); assert.equal(offered(), true);
  assert.match(modal.innerHTML, /no Shield question for hits on you until your next turn/);
  sent.length = 0;
  await press({ quiet: 'round' });
  assert.deepEqual(sent, [{ type: 'react', prompt: 3, take: null }], 'one answer, not two');
  clear(); sent.length = 0;
  ask(4);
  assert.deepEqual(sent, [{ type: 'react', prompt: 4, take: null }], 'answered by itself');
  assert.equal(modal.hidden, true);
  clear(); sent.length = 0;
  ask(5, 'targeted');
  assert.deepEqual(sent, [], 'Magic Missile is still asked about');
  assert.ok(!modal.hidden);
  clear();
  st.encounter.turn = 1; RP.refresh();      // Jed's turn starts, with no question
  st.encounter.turn = 0; st.encounter.round = 3;
  ask(6);
  assert.deepEqual(sent, [], 'lapsed: the card is shown again');
  assert.equal(offered(), false, 'and the count starts again');
  delete globalThis.document; delete globalThis.window;
});

test('#2247: the card says whether +5 turns this hit, from the numbers the question gives, and nothing where it gives none', async () => {
  const { turnWords, initReactionPrompt } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  const shield = { reaction: 'shield', name: 'Shield', ac: 5, slots: [1] }, q = { trigger: 'hit', total: 23, ac: 18, options: [shield] };
  assert.equal(turnWords(shield, q), 'With Shield your Armor Class is 23: this attack still hits.');
  assert.equal(turnWords(shield, { ...q, total: 22 }), 'With Shield your Armor Class is 23: this attack misses.');
  assert.equal(turnWords(shield, q, 'Jed'), 'With Shield Jed\'s Armor Class is 23: this attack still hits.');
  for (const none of [{ ...q, total: undefined }, { ...q, ac: undefined }, { ...q, crit: true }, { ...q, trigger: 'targeted' }]) assert.equal(turnWords(shield, none), '', JSON.stringify(none));
  assert.equal(turnWords({ reaction: 'hellish-rebuke', name: 'Hellish Rebuke' }, q), '', 'an option that adds no Armor Class');
  const el = () => ({ hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, addEventListener(t, f) { this.listeners[t] = f; }, querySelector: () => null });
  const made = [];
  globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
  globalThis.window = { hextable: {} };
  const st = { entities: { j: { id: 'j', name: 'Jed', owner: 'u1', kind: 'pc', side: 'party' } }, prompt: { n: 1, reactor: 'j', ...q } };
  initReactionPrompt({ act: () => {}, state: () => st, isDM: () => false }).refresh();
  assert.match(made[0].innerHTML, /class="rp-cost rp-diff rp-turns">With Shield your Armor Class is 23: this attack still hits\.</);
  delete globalThis.document; delete globalThis.window;
});

test('#2268: an option that would not change the attack is not the highlighted button, and neither is "Do not react"; one that turns it stays highlighted', async () => {
  const { initReactionPrompt } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  const shield = { reaction: 'shield', name: 'Shield', ac: 5, slots: [1] };
  const draw = (total) => {
    const made = [], el = () => ({ hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, addEventListener() {}, querySelector: () => null });
    globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
    globalThis.window = { hextable: {} };
    const st = { entities: { j: { id: 'j', name: 'Jed', owner: 'u1', kind: 'pc', side: 'party' } }, prompt: { n: 1, reactor: 'j', trigger: 'hit', total, ac: 18, options: [shield] } };
    initReactionPrompt({ act: () => {}, state: () => st, isDM: () => false }).refresh();
    delete globalThis.document; delete globalThis.window;
    return made[0].innerHTML;
  };
  const take = (html) => /<button[^>]*data-take="shield"[^>]*>/.exec(html)[0];
  assert.match(take(draw(23)), / data-still="1"/);
  assert.doesNotMatch(draw(23), /rp-main/);
  assert.match(readFileSync(join(here, '../reactionprompt.js'), 'utf8'), /querySelector\('\.rp-take\[data-still\]'\) \? '\.rp-card' : '\.rp-take, \.rp-no'/, 'and neither is given the focus ring');
  assert.doesNotMatch(take(draw(22)), /data-still|rp-plain/);
  assert.match(readFileSync(join(here, '../reactionprompt.css'), 'utf8'), /\.rp-take\[data-still\] \{ background: transparent;/);
});

// #2338: the lines the others and the log are given.
test("the others' line names who chooses where told, and the log's line says what a time that ran out left", () => {
  assert.equal(choosingWords("Jed"), "Jed is choosing\u2026");
  assert.equal(choosingWords(undefined), "Waiting for a choice\u2026");
  assert.equal(timeUpWords({ trigger: "reroll" }, "Jed"), "Time ran out for Jed: the roll stands.");
  assert.equal(timeUpWords({ trigger: "hit" }, "Jed"), "Time ran out for Jed's choice: nothing was used.");
});

test("#2338: an attack's card names the target and says it hits or misses, where the question carries them", async () => {
  const { initReactionPrompt } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));
  const draw = (more) => {
    const made = [], el = () => ({ hidden: false, innerHTML: '', textContent: '', dataset: {}, listeners: {}, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, addEventListener() {}, querySelector: () => null });
    globalThis.document = { createElement: () => { const e = el(); made.push(e); return e; }, body: { append() {}, classList: { toggle() {}, remove() {}, add() {} } }, activeElement: null };
    globalThis.window = { hextable: {} };
    const st = { entities: { j: { id: 'j', name: 'Jed', owner: 'u1', kind: 'pc', side: 'party' }, s: { id: 's', name: 'Skeleton', side: 'foe' } },
      prompt: { n: 1, reactor: 'j', trigger: 'reroll', roll: 'attack', rolled: 11, total: 22, options: [{ reaction: 'heroic-inspiration', name: 'Reroll the 11' }], ...more } };
    initReactionPrompt({ act: () => {}, state: () => st, isDM: () => false }).refresh();
    delete globalThis.document; delete globalThis.window;
    return made[0].innerHTML;
  };
  assert.match(draw({ target: 's', hit: true, attack: 'Fire Bolt' }), /Jed, Fire Bolt: 11 on the die, 22 to hit Skeleton\. It hits\./);
  assert.match(draw({ target: 's', hit: false }), /Jed: 11 on the die, 22 to hit Skeleton\. It misses\./);
  assert.doesNotMatch(draw({}), /It hits|It misses|Skeleton/);
  // #2343: "a new roll must be used" is said of a reroll alone.
  const die = { reaction: 'bardic-die', name: 'Roll the Bardic Inspiration die (1d8) and add it: the die is spent' }, hi = { reaction: 'heroic-inspiration', name: 'Reroll the 11 with Heroic Inspiration' };
  assert.doesNotMatch(draw({ options: [die] }), /new roll/i);
  assert.match(draw({ options: [die, hi] }), /If you reroll, the new roll must be used\./);
  assert.match(draw({ options: [{ reaction: 'indomitable', name: 'Reroll with Indomitable (+9): spends 1 of 1' }] }), />A new roll must be used\./);
});

test("another creature's roll is named by what was rolled (#2363)", () => {
  const nameOf = (id) => (id === "m1" ? "Goblin" : id === "f" ? "Kim" : "Zaa");
  const say = (q) => triggerText({ trigger: "rolled", reactor: "zaa", by: "m1", options: [{ reaction: "x", name: "x" }], ...q }, undefined, nameOf);
  assert.equal(say({ roll: "check" }), "Goblin makes an ability check.");
  assert.equal(say({ roll: "save" }), "Goblin makes a saving throw.");
  assert.equal(say({ roll: "damage", target: "f" }), "Goblin rolls damage against Kim.");
  assert.equal(say({ roll: "damage" }), "Goblin rolls damage.");
  assert.equal(say({ roll: "attack", target: "f" }), "Goblin hits Kim.");
  assert.equal(say({ roll: "attack", target: "f", options: [{ reaction: "x", name: "x", modes: [] }] }), "Goblin attacks Kim.");
  assert.equal(say({ roll: "check", by: "zaa", total: 12 }), "You make an ability check: 12.");
});
