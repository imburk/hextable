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
  constructor(tag) { this.tag = tag; this.kids = []; this.attrs = {}; this.own = ''; this.hidden = false; this.disabled = false; }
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
