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

test('#1255: with a hero a player plays, "Let players spend their own Hit Point Dice" is ticked and sent as open; that hero\'s field is off, a hero nobody plays keeps one', () => {
  S.encounter = null; sent.length = 0;
  S.entities.a.owner = 'u1'; S.entities.a.kind = 'pc'; S.entities.b.hp = 5; S.entities.b.kind = 'pc'; S.entities.c = { id: 'c', name: 'Cy', side: 'party', kind: 'pc', hp: 4, maxHp: 20, hd: 2, hitDie: 8, uses: {}, feats: [] };
  btn.onclick();
  assert.equal(find('sr-open').checked, true);
  assert.ok(find('sr-a').disabled, "a player's hero spends its own dice");
  assert.ok(!find('sr-c').disabled, 'a hero nobody plays is filled in by the DM');
  find('sr-c').value = '1';
  find('dm-short-go').onclick();
  assert.deepEqual(sent.at(-1), { type: 'shortRest', ids: ['a', 'b', 'c'], spend: { c: 1 }, open: true });
  find('sr-open').checked = false; find('sr-open').onchange();
  assert.ok(!find('sr-a').disabled, 'unticked, every field is there again');
  btn.onclick(); find('sr-open').checked = false; find('dm-short-go').onclick();
  assert.ok(!('open' in sent.at(-1)));
});

test('#1255: while a rest is open the card says who may still spend and closes it', () => {
  sent.length = 0; S.restOpen = { ids: ['a', 'c'] };
  btn.onclick();
  assert.match(find('sr-open-now').textContent, /Aela \(2 left\).*Cy \(2 left\)/);
  find('dm-close-rest').onclick();
  assert.deepEqual(sent.at(-1), { type: 'closeRest' });
  assert.ok(card.hidden);
  delete S.restOpen; btn.onclick();
  assert.ok(!find('dm-close-rest'), 'no close button when no rest is open');
});
