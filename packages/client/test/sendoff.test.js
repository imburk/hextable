// The send-off's screen, the part with no page (sendoff.js; docs/specs/portable-characters.md, stage P9): what the player is told, and the file kept on their device.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, so the two are laid side by side in a temporary folder (as mycharacters.test.js does).
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'sendoff-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !p.includes('/test') && !p.includes('/vendor') });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initSendOff, keepFile, takeLines } = await import(pathToFileURL(join(tmp, 'sendoff.js')));
const { makeFile, loadList } = await import(pathToFileURL(join(tmp, 'mycharacters.js')));
const { pregens } = await import(pathToFileURL(join(tmp, 'shared/content/srd52/pregens.js')));

test('what is taken and what stays is said in words, and a level left behind is named', () => {
  const lines = Object.fromEntries(takeLines({ level: 1, from: 1, reached: 2, coins: { gp: 1200 }, takes: [], stays: ['Bag of Holding'] }));
  assert.match(lines.Level, /^1 \(the levels gained here, up to 2, stay\)$/);
  assert.equal(lines.Coins, '1,200 GP');
  assert.equal(lines['Gained here, staying'], 'Bag of Holding');
  assert.equal(lines['Gained here, going with you'], undefined);
});

test('the file is kept in My characters, replacing the copy of the same id; one that cannot be read is said', () => {
  const data = new Map(), storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const file = makeFile(structuredClone(pregens[0].sheet), { cid: 'a'.repeat(22) });
  assert.equal(keepFile(JSON.stringify(file), storage), '');
  assert.equal(keepFile(JSON.stringify({ ...file, coins: { gp: 3 } }), storage), '');
  assert.deepEqual(loadList(storage).list.map((f) => f.coins), [{ gp: 3 }]);
  assert.match(keepFile('not json', storage), /not JSON/);
});

test('a record here that the new file does not carry on is not overwritten', () => {
  const data = new Map(), storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const block = (n, c) => ({ cid: 'a'.repeat(22), n, prev: null, tid: 't'.repeat(12), dm: null, at: '2026-12-01', key: 'ab'.repeat(8), entries: [], head: { level: 1, xp: 0, sheetHash: '0'.repeat(64) }, sig: Buffer.alloc(64, c).toString('base64') });
  const file = makeFile(structuredClone(pregens[0].sheet), { cid: 'a'.repeat(22) });
  const of = (...marks) => JSON.stringify({ ...file, blocks: marks.map((c, i) => block(i + 1, c)), keys: { ['ab'.repeat(8)]: Buffer.alloc(32, 1).toString('base64') } });
  const kept = () => loadList(storage).list[0].blocks?.length ?? 0;
  assert.equal(keepFile(of(1), storage), '');
  assert.equal(keepFile(of(1, 2), storage), '');
  assert.match(keepFile(of(1), storage), /another record/, 'older');
  assert.match(keepFile(of(1, 3), storage), /another record/, 'diverged');
  assert.equal(kept(), 2);
});

// ---------- the screens, over a small fake page ----------
class Node {
  constructor(tag) { this.tag = tag; this.kids = []; this.attrs = {}; this.dataset = {}; this.own = ''; this.hidden = false; this.disabled = false; }
  set textContent(v) { this.own = String(v); this.kids = []; }
  get textContent() { return this.own + this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(' '); }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...k) { this.kids.push(...k); }
  replaceChildren(...k) { this.kids = k; }
  all() { return this.kids.filter((k) => typeof k !== 'string').flatMap((k) => [k, ...k.all()]); }
  querySelector(s) { return this.all().find((n) => (s[0] === '#' ? n.attrs.id === s.slice(1) : n.tag === s)) ?? null; }
  addEventListener() {} focus() {} remove() {} click() { this.onclick?.(); }
}
const screens = (full = false) => {
  globalThis.document = { createElement: (t) => new Node(t), body: new Node('body') };
  const data = new Map();
  globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('full'); data.set(k, v); } };
  const sent = [], left = [], heroes = {}, table = { userId: 'p', role: 'player' };
  const T = { you: table, take: (m) => sent.push(m), takeResult: (m) => sent.push(m), lobby: {} };
  const so = initSendOff({ getT: () => T, getState: () => ({ entities: heroes }), leave: (kept) => left.push(kept), toast: () => {}, twoTap: (b, armed, note, go) => { if (b.textContent === armed) return go(); b.textContent = armed; } });
  const at = (id) => document.body.querySelector(`#${id}`);
  const open = () => !at('sendoff').hidden;
  const give = (name) => { heroes.h = { kind: 'pc', owner: 'p', sheet: { name } }; };
  const taken = () => so.result({ status: 'taken', name: 'Kerrin', file: JSON.stringify(makeFile(structuredClone(pregens[0].sheet), { cid: 'a'.repeat(22) })) });
  return { so, T, sent, left, at, open, give, taken };
};

test('once the file is on the device the player can close and stay; while it is not, they cannot', () => {
  const a = screens();
  a.taken();
  assert.equal(a.at('so-shut').disabled, false);
  a.at('so-shut').click();
  assert.deepEqual([a.open(), a.sent, a.left], [false, [{ close: true }], []]);
  const b = screens(true);
  b.taken();
  assert.deepEqual([b.at('so-shut').disabled, b.at('so-leave').disabled], [true, true]);
  URL.createObjectURL ??= () => 'blob:x';
  b.at('so-file').click();
  assert.deepEqual([b.at('so-shut').disabled, b.at('so-leave').disabled], [false, false]);
});

test('with the old file kept and a new hero to play, leaving without its file still says the old one is kept', () => {
  const a = screens();
  a.taken();
  a.at('so-shut').click();
  a.give('Vex');
  assert.equal(a.so.ask(), true);
  a.at('so-plain').click();
  assert.deepEqual(a.left, [true]);
  const b = screens();
  b.give('Vex');
  b.so.ask();
  b.at('so-plain').click();
  assert.deepEqual(b.left, [false]);
});

test('the DM is told beforehand what it ends, and removes a seat holding a file only after a second tap', () => {
  const a = screens();
  a.T.you.role = 'dm';
  a.T.lobby = { takes: [{ userId: 'u', player: 'Pat', name: 'Kerrin', seen: 's', level: { from: 1, to: 1, xp: 0, xpFrom: 0 }, coins: { now: {}, came: {} }, items: [], ticks: { level: true, coins: true, items: [] } }] };
  a.so.openDM('u');
  assert.match(a.at('so-final').textContent, /Kerrin leaves the table, and earlier steps can then not be undone/);
  const table = new Node('div');
  a.so.rows(table, { unkept: [{ userId: 'u', player: 'Pat', name: 'Kerrin' }] });
  const drop = table.querySelector('#so-drop-u');
  drop.click();
  assert.deepEqual([a.sent, drop.textContent], [[], 'Tap again: the file is lost']);
  drop.click();
  assert.deepEqual(a.sent, [{ userId: 'u', remove: true }]);
});

test('coins that stay are listed with what stays', () => {
  const lines = Object.fromEntries(takeLines({ level: 1, from: 1, reached: 1, coins: { gp: 20 }, takes: [], stays: ['Silver Mirror'], stayCoins: { pp: 3 } }));
  assert.equal(lines['Gained here, staying'], 'Silver Mirror, 3 PP');
});

// ---------- #2299: the DM's countdown and one tap, the undo warning, the spells learned here ----------
const row = (more = {}) => ({ userId: 'u', player: 'Pat', name: 'Kerrin', seen: 's', answered: false, wait: 42, level: { from: 1, to: 2, xp: 0, xpFrom: 0 }, coins: { now: {}, came: {} }, items: [{ key: 'item:1', name: 'Bag of Holding' }],
  ticks: { level: true, coins: false, items: ['item:1'] }, spells: ['Misty Step'], ...more });
const dmScreens = (rows) => {
  const a = screens(), places = [];
  a.T.you.role = 'dm';
  document.querySelectorAll = () => places;
  a.T.lobby = { takes: rows };
  const place = () => { const n = new Node('span'); n.getAttribute = () => 'u'; places.push(n); return n; };
  return { ...a, place };
};

test('the DM\'s send-off row counts down, warns before the undo goes, and one tap answers with the rule\'s ticks', () => {
  const a = dmScreens([row()]);
  a.so.lobby();
  const table = new Node('div');
  a.so.rows(table, a.T.lobby);
  assert.match(table.textContent, /42 s left/);
  assert.match(table.textContent, /Once they confirm, earlier steps can no longer be undone/);
  const [item] = a.so.waitItems();
  assert.deepEqual([item.left, item.also.act, item.note], ['u', 'takeas:u', 'Once they confirm, earlier steps can no longer be undone.']);
  assert.doesNotMatch(item.text, /\d+ s/, 'the number is not in the words the list is compared by');
  const n = a.place();
  a.so.tick();
  assert.equal(n.textContent, ' (42 s left)');
  table.querySelector('#so-let-u').click();
  assert.deepEqual(a.sent, [{ userId: 'u', seen: 's', level: true, coins: false, items: ['item:1'] }]);
  a.T.lobby = { takes: [row({ answered: true, wait: 0 })] };
  a.so.lobby();
  a.so.letTake('u');
  const after = new Node('div');
  a.so.rows(after, a.T.lobby);
  assert.deepEqual([a.sent.length, after.querySelector('#so-let-u'), a.so.waitItems()], [1, null, []]);
  a.so.reset();
});

test('the first word of a send-off says the undo goes with it', () => {
  globalThis.document = { createElement: (t) => new Node(t), body: new Node('body') };
  const said = [], so = initSendOff({ getT: () => ({ lobby: { takes: [row({ wait: 0 })] } }), getState: () => null, leave() {}, toast: (t) => said.push(t), twoTap() {} });
  so.lobby();
  assert.match(said[0], /Once they confirm, earlier steps can no longer be undone/);
});

test('the spells learned here are listed for the player, and for the DM only while the level goes', () => {
  assert.equal(Object.fromEntries(takeLines({ level: 3, from: 3, reached: 3, coins: {}, takes: [], stays: [], spells: ['Misty Step', 'Web'] }))['Spells learned here'], 'Misty Step, Web');
  assert.equal(Object.fromEntries(takeLines({ level: 1, from: 1, reached: 1, coins: {}, takes: [], stays: [], spells: [] }))['Spells learned here'], undefined);
  const a = dmScreens([row()]);
  a.so.openDM('u');
  const line = a.at('so-spells'), box = document.body.querySelector('#so-level');
  assert.deepEqual([line.textContent, line.hidden], ['Spells learned here: Misty Step', false]);
  box.checked = false;
  box.onchange();
  assert.equal(line.hidden, true);
});

// ---------- #2342: two heroes ----------
const pair = (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const a = screens(), away = {};
  const heroes = { h: { id: 'h', name: 'Kerrin', kind: 'pc', owner: 'p', sheet: { name: 'Kerrin' } }, i: { id: 'i', name: 'Vex', kind: 'pc', owner: 'p', sheet: { name: 'Vex' } } };
  const state = { entities: heroes, away };
  const so = initSendOff({ getT: () => a.T, getState: () => state, leave: (kept) => a.left.push(kept), toast: () => {}, twoTap() {} });
  // `screens` made a box of its own for the first one: the one looked at is this one's.
  document.body.kids = document.body.kids.slice(-1);
  const title = () => a.at('so-title').textContent, later = () => t.mock.timers.tick(700);
  const taken = () => so.result({ status: 'taken', name: 'Vex', file: JSON.stringify(makeFile(structuredClone(pregens[0].sheet), { cid: 'b'.repeat(22) })) });
  return { ...a, so, heroes, away, title, later, taken };
};

test('two heroes, leaving: each is asked about before the seat goes, and a second tap on the same place answers nothing', (t) => {
  const a = pair(t);
  assert.equal(a.so.ask(), true);
  assert.equal(a.title(), 'Take Kerrin home?');
  a.at('so-plain').click();
  assert.deepEqual([a.title(), a.left], ['Take Vex home?', []]);
  a.at('so-plain').click();
  assert.deepEqual(a.left, [], 'too soon to be an answer about Vex');
  a.later();
  a.at('so-plain').click();
  assert.deepEqual([a.left, a.sent], [[false], []]);
});

test('two heroes, one file taken: the other is asked about, in another place of the world too, and its sheet offers it', (t) => {
  const a = pair(t);
  a.so.ask('i');
  assert.equal(a.title(), 'Take Vex home?');
  a.at('so-take').click();
  assert.deepEqual(a.sent, [{ actor: 'i' }]);
  delete a.heroes.i;
  a.away.h = { record: a.heroes.h };
  delete a.heroes.h;
  a.taken();
  assert.match(a.at('so-others').textContent, /You still have Kerrin/);
  a.at('so-leave').click();
  a.at('so-plain').click();
  assert.deepEqual([a.title(), a.left], ['Take Kerrin home?', []], 'nor does a second tap after "Leave the table"');
  a.at('so-take').click();
  assert.deepEqual(a.sent[1], { kept: true }, 'one hero held at the tap');
  a.so.ask();
  a.later();
  a.at('so-plain').click();
  assert.deepEqual(a.left, [true]);
});

test('with one hero the screen says nothing of others and sends no actor', (t) => {
  const a = pair(t);
  delete a.heroes.i;
  a.so.ask('h');
  assert.equal(a.at('so-each'), null);
  assert.equal(a.at('so-plain').textContent, 'Leave without the file');
  a.at('so-take').click();
  assert.deepEqual(a.sent, [{}]);
});

test('a hero the DM gives while the question is open is asked about, and the take names the one on screen', (t) => {
  const a = pair(t), vex = a.heroes.i;
  delete a.heroes.i;
  a.so.ask();
  assert.equal(a.at('so-each'), null);
  a.heroes.i = vex;
  a.at('so-plain').click();
  assert.deepEqual([a.title(), a.left], ['Take Vex home?', []]);
});

test('a take from the one-hero screen names it once another is held at the tap', (t) => {
  const b = pair(t), other = b.heroes.i;
  delete b.heroes.i;
  b.so.ask();
  b.heroes.i = other;
  b.at('so-take').click();
  assert.deepEqual(b.sent, [{ actor: 'h' }]);
});

test('"Stay at the table" on the next hero\'s question lets the held file go, as "Close and stay" does; one left is one again', (t) => {
  const a = pair(t);
  a.so.ask('i');
  a.at('so-take').click();
  delete a.heroes.i;
  a.taken();
  a.at('so-leave').click();
  a.at('so-stay').click();
  assert.deepEqual([a.sent[1], a.left], [{ close: true }, []]);
  a.so.ask();
  assert.deepEqual([a.at('so-each'), a.at('so-plain').textContent], [null, 'Leave without the file']);
  a.at('so-stay').click();
  assert.equal(a.sent.length, 2, 'from Leave itself, Stay sends nothing');
});

test('a player whose only hero is in a place that is not in play is offered the file (#2353)', (t) => {
  const a = pair(t);
  a.away.h = { record: a.heroes.h };
  delete a.heroes.h; delete a.heroes.i;
  assert.equal(a.so.can(), true);
  assert.equal(a.so.ask(), true);
  assert.equal(a.title(), 'Take Kerrin home?');
  a.at('so-take').click();
  assert.deepEqual(a.sent, [{}]);
});
