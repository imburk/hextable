// My characters with no table (#1943): "Import from Fantasy Grounds" is offered at any time, and the imported character lands in the list as one made
// there does. The page is a small fake; importfg.js is replaced in the temporary copy by a stand-in that records the button and its `use`, and the sheet
// handed to `use` is the real importer's reading of a repo fixture (invented SRD character). Not looked at in a browser here: the smoke pass does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'mychars-fg-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
writeFileSync(join(tmp, 'importfg.js'), `export const seen = [];
export function initImport(o) { return { button(text, opts) { const b = document.createElement('button'); b.textContent = text; b.fgUse = opts?.use; b.fgOffer = opts?.offer; seen.push(b); return b; } }; }`);
after(() => rmSync(tmp, { recursive: true, force: true }));

const byId = new Map();
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.style = {}; this.className = ''; this.textContent = ''; this.hidden = false; this.classList = { add() {}, remove() {}, toggle() {} }; }
  append(...k) { this.children.push(...k); } replaceChildren(...k) { this.children = k; }
  setAttribute(k, v) { this.attrs[k] = v; } addEventListener() {} focus() {} click() {} remove() {} querySelector() { return null; } querySelectorAll() { return []; }
  set id(v) { this._id = v; byId.set(v, this); } get id() { return this._id; }
}
globalThis.document = { createElement: (t) => new Node(t), getElementById: (id) => byId.get(id) ?? (byId.set(id, new Node('div')), byId.get(id)), body: new Node('body'), addEventListener() {} };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const walk = (n, f) => { f(n); for (const c of n.children ?? []) if (c && typeof c === 'object') walk(c, f); };
const find = (root, pred) => { let r = null; walk(root, (n) => { if (!r && pred(n)) r = n; }); return r; };

const M = await import(pathToFileURL(join(tmp, 'mycharacters.js')));
const IMP = await import(pathToFileURL(join(tmp, 'importfg.js')));
const { importFgxml } = await import(pathToFileURL(join(tmp, 'shared/import-fgxml.js')));
const xml = readFileSync(join(here, '../../rules/test/fixtures/fgxml-cleric.xml'), 'utf8');
const sheet = importFgxml(xml).character;

const mc = M.initMyCharacters({ twoTap: () => {}, toast: () => {} });
const panel = () => byId.get('mychars');
const fgButton = () => find(panel(), (n) => n.id === 'mc-fg');
const open = () => { byId.get('lobby-mychars').onclick(); return fgButton(); };

test('the Fantasy Grounds button is in My characters with no table, as well as when bringing', () => {
  const b = open();
  assert.ok(b, 'the button is drawn with no chooser');
  assert.equal(b.textContent, 'Import a Fantasy Grounds file');
  assert.equal(b.disabled, false);
  assert.equal(typeof b.fgUse, 'function');
  assert.equal(b.fgOffer, false, 'the panel does not speak of offering it');
});

test('the imported sheet is kept in the list as one made there is, and nothing is offered', () => {
  const b = open();
  assert.deepEqual(M.sheetProblems(sheet), []);
  const before = mc.list().length;
  assert.equal(b.fgUse(structuredClone(sheet)), '');
  const l = mc.list();
  assert.equal(l.length, before + 1);
  assert.equal(l.at(-1).how ?? l.at(-1).born.how, 'imported-fgxml');
  assert.equal(l.at(-1).sheet.name, sheet.name);
  assert.ok(find(panel(), (n) => n.id === 'mc-list'), 'the list is drawn');
  assert.match(JSON.stringify(find(panel(), (n) => n.id === 'mc-msg')), /was imported/);
});

test('a sheet that cannot be played is refused in words, and a full list refuses and disables the button', () => {
  const b = open();
  assert.match(b.fgUse({ ...structuredClone(sheet), level: 99 }), /cannot be played/);
  const n = mc.list().length;
  for (let i = n; i < M.LIMITS.saved; i++) assert.equal(open().fgUse({ ...structuredClone(sheet), name: `Copy ${i}` }), '');
  assert.equal(mc.list().length, M.LIMITS.saved);
  assert.equal(fgButton().disabled, true);
  assert.match(b.fgUse(structuredClone(sheet)), /keeps 20 characters/);
  assert.equal(mc.list().length, M.LIMITS.saved);
});

test('bringing a character still keeps the sheet and offers it', () => {
  let offered = null;
  mc.bring((x) => { offered = x; });
  const n = mc.list().length;   // full from the test above: the sheet is offered and not kept
  assert.equal(fgButton().fgOffer, true);
  assert.equal(fgButton().fgUse(structuredClone(sheet)), '');
  assert.equal(offered.name, sheet.name); assert.equal(mc.list().length, n);
});
