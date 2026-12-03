// The rest card (#1225): initShortRest builds the Short Rest form as a dialog on the body, not a section of a DM screen, and sends one `shortRest`
// for the party with what each hero spends. Run against a small stand-in for the page, as the rules are not needed to read the card.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'restcard-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

class El {
  constructor(tag) { this.tag = tag; this.kids = []; this.attrs = {}; this.hidden = false; this.className = ''; this._text = ''; this.parent = null; }
  append(...k) { for (const x of k) { if (x instanceof El) x.parent = this; this.kids.push(x); } }
  after(x) { x.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this) + 1, 0, x); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  focus() {}
  set textContent(v) { this._text = String(v); this.kids = []; }
  get textContent() { return this._text + this.kids.map((k) => (k instanceof El ? k.textContent : String(k))).join(''); }
  set innerHTML(v) { this._text = v; }
  all() { return [this, ...this.kids.flatMap((k) => (k instanceof El ? k.all() : []))]; }
}
const body = new El('body'), host = new El('button'); body.append(host);
globalThis.document = { createElement: (t) => new El(t), createTextNode: (t) => t, body: Object.assign(body, { append: (...k) => El.prototype.append.apply(body, k) }) };
const { initShortRest } = await import(pathToFileURL(join(tmp, 'features.js')));

const party = [
  { id: 'a', name: 'Aela', side: 'party', hp: 3, maxHp: 20, hd: 2, hitDie: 8, uses: {}, feats: [] },
  { id: 'b', name: 'Bo', side: 'party', hp: 0, maxHp: 20, hd: 1, hitDie: 6, uses: {}, feats: [] },
];
const S = { entities: Object.fromEntries(party.map((e) => [e.id, e])), encounter: null };
const sent = [];
initShortRest({ host, act: (a) => sent.push(a), getState: () => S });
const btn = host.parent.kids[1], card = body.kids.find((k) => k.id === 'dm-short-box');
const find = (id) => card.all().find((x) => x.id === id);

test('the card is a dialog on the body, hidden until the button is pressed, and not in the DM tools', () => {
  assert.ok(card && card.parent === body, 'the box hangs on the body');
  assert.equal(card.attrs.role, 'dialog');
  assert.ok(card.hidden);
  assert.equal(btn.id, 'dm-short-rest');
});

test('pressing the button draws the form at once: a Hit Dice field for each hero, the rest, a long rest and a close', () => {
  btn.onclick();
  assert.ok(!card.hidden);
  assert.ok(find('sr-a') && find('sr-b'));
  assert.ok(find('sr-b').disabled, 'a hero at 0 Hit Points spends none');
  assert.ok(find('dm-short-go') && find('dm-rest-card-long'));
  assert.ok(card.all().some((x) => x.className === 'rest-x' && x.attrs['aria-label'] === 'Close'));
});

test('Take the Short Rest sends one shortRest for the party with what was spent, and closes the card', () => {
  find('sr-a').value = '2';
  find('dm-short-go').onclick();
  assert.deepEqual(sent.at(-1), { type: 'shortRest', ids: ['a', 'b'], spend: { a: 2 } });
  assert.ok(card.hidden);
});

test('the Long Rest on the card sends rest for the party; in a fight the card says no rest', () => {
  btn.onclick(); find('dm-rest-card-long').onclick();
  assert.deepEqual(sent.at(-1), { type: 'rest' });
  assert.ok(card.hidden);
  S.encounter = {}; btn.onclick();
  assert.match(card.textContent, /middle of a fight/);
  assert.ok(!find('dm-short-go'));
});
