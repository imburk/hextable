// A character nobody removed is never dropped (#2302). The lobby's list is read when the page opens; the send-off and other windows write storage after
// that. Each way the list is saved is run here against a list written under the screen. The page is a small fake and the build screen a stand-in.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'mychars-keep-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
writeFileSync(join(tmp, 'importfg.js'), `export const seen = [];
export function initImport() { return { button(text, o) { const b = document.createElement('button'); b.fgUse = o?.use; return b; } }; }`);
writeFileSync(join(tmp, 'buildsheet.js'), 'export const opened = [];\nexport const openBuild = (o) => opened.push(o);');
after(() => rmSync(tmp, { recursive: true, force: true }));

const byId = new Map();
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.style = {}; this.className = ''; this.textContent = ''; this.hidden = false; this.onclick = null; this.onchange = null; this.onsubmit = null; this.disabled = false; this.type = ''; this.files = null; this.classList = { add() {}, remove() {}, toggle() {} }; }
  append(...k) { this.children.push(...k); } replaceChildren(...k) { this.children = k; }
  setAttribute(k, v) { this.attrs[k] = v; } addEventListener() {} focus() {} click() {} remove() {} querySelector() { return null; } querySelectorAll() { return []; }
  set id(v) { this._id = v; byId.set(v, this); } get id() { return this._id; }
}
globalThis.document = { createElement: (t) => new Node(t), getElementById: (id) => byId.get(id) ?? (byId.set(id, new Node('div')), byId.get(id)), body: new Node('body'), addEventListener() {} };
const store = new Map(), events = {};
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.addEventListener = (type, f) => { events[type] = f; };
const walk = (n, f) => { f(n); for (const c of n.children ?? []) if (c && typeof c === 'object') walk(c, f); };
const find = (pred) => { let r = null; walk(byId.get('mychars'), (n) => { if (!r && pred(n)) r = n; }); return r; };
const button = (id) => find((n) => n.id === id);

const load = (f) => import(pathToFileURL(join(tmp, f)));
const M = await load('mycharacters.js'), { opened } = await load('buildsheet.js'), { keepFile } = await load('sendoff.js');
const { pregens } = await load('shared/content/srd52/pregens.js');
const sheet = (name) => ({ ...structuredClone(pregens[0].sheet), name });
const file = (name, cid) => M.makeFile(sheet(name), { cid: cid.repeat(22) });
const stored = () => JSON.parse(store.get(M.KEY)).map((f) => f.sheet?.name ?? f.sheet);
const write = (...files) => store.set(M.KEY, JSON.stringify(files));      // as another window does, with no event

const mc = M.initMyCharacters({ twoTap: (b, a, n, go) => go(), toast: () => {} });
// The screen is opened on a list holding Old alone; Wim is then written under it.
beforeEach(() => {
  write(file('Old', 'o'));
  byId.get('lobby-mychars').onclick();
  write(file('Old', 'o'), file('Wim', 'w'));
});

test('import a file keeps a hero written since the page opened', async () => {
  const input = button('mc-file') ?? find((n) => n.type === 'file');
  input.files = [{ name: 'sela.json', size: 100, text: async () => M.fileText(file('Sela', 's')) }];
  await input.onchange();
  assert.deepEqual(stored(), ['Old', 'Wim', 'Sela']);
});
test('a new character keeps it', () => {
  button('mc-new').onclick();
  assert.equal(opened.at(-1).onSave(sheet('Sela')), '');
  assert.deepEqual(stored(), ['Old', 'Wim', 'Sela']);
});
test('a Fantasy Grounds import keeps it', () => {
  assert.equal(button('mc-fg').fgUse(sheet('Sela')), '');
  assert.deepEqual(stored(), ['Old', 'Wim', 'Sela']);
});
test('an edit keeps it', () => {
  button(`mc-edit-${'o'.repeat(22)}`).onclick();
  assert.equal(opened.at(-1).onSave(sheet('Older')), '');
  assert.deepEqual(stored(), ['Older', 'Wim']);
});
test('an edit does not go over a character that changed meanwhile', () => {
  button(`mc-edit-${'o'.repeat(22)}`).onclick();
  write(file('Old at another table', 'o'));
  assert.match(opened.at(-1).onSave(sheet('Older')), /changed while you were editing/);
  assert.deepEqual(stored(), ['Old at another table']);
});
test('a copy keeps it', () => {
  button(`mc-dup-${'o'.repeat(22)}`).onclick();
  assert.deepEqual(stored(), ['Old', 'Wim', 'Old (copy)']);
});
test('a delete removes the one deleted and no other', () => {
  button(`mc-del-${'o'.repeat(22)}`).onclick();
  assert.deepEqual(stored(), ['Wim']);
});
test('the send-off writes on what is there, and the screen follows it', () => {
  assert.equal(keepFile(M.fileText(file('Sela', 's'))), '');
  assert.deepEqual(stored(), ['Old', 'Wim', 'Sela']);
  assert.deepEqual(mc.list().map((f) => f.sheet.name), ['Old', 'Wim', 'Sela']);
  assert.equal(byId.get('lobby-mychars').textContent, 'My characters (3)');
});
test('the screen follows a write from another window', () => {
  events.storage({ key: 'something.else' });
  assert.equal(mc.list().length, 1);
  events.storage({ key: M.KEY });
  assert.deepEqual(mc.list().map((f) => f.sheet.name), ['Old', 'Wim']);
  assert.ok(button(`mc-del-${'w'.repeat(22)}`), 'the open list is drawn again');
});
test('an entry that cannot be read here is kept through a save', () => {
  const later = { format: 'hextable-character', v: 2, cid: 'z'.repeat(22), sheet: 'from a later version' };
  write(file('Old', 'o'), later);
  button(`mc-dup-${'o'.repeat(22)}`).onclick();
  assert.deepEqual(stored(), ['Old', 'Old (copy)', 'from a later version']);
});
test('a list that cannot be read is not written over', () => {
  const r = M.changeList((l) => M.addFile(l, file('Sela', 's')), { getItem() { throw new Error('blocked'); }, setItem() { assert.fail('wrote'); } });
  assert.equal(r.ok, false);
});
test('a rename keeps it', () => {
  button(`mc-rename-${'o'.repeat(22)}`).onclick();
  find((n) => n.className === 'mc-rename').onsubmit({ preventDefault() {}, target: { elements: { name: { value: 'Older' } } } });
  assert.deepEqual(stored(), ['Older', 'Wim']);
});
