// #2012 (KT47 #8): an open Short Rest shows on the desk as a chip that says how many may still spend, and a tap closes it as the card's button does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'restchip-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

class El {
  constructor() { this.kids = []; this.hidden = true; this._text = ''; this.parent = null; }
  append(...k) { for (const x of k) { if (x instanceof El) x.parent = this; this.kids.push(x); } }
  after(x) { x.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this) + 1, 0, x); }
  setAttribute() {}
  addEventListener() {}
  focus() {}
  set textContent(v) { this._text = String(v); this.kids = []; }
  get textContent() { return this._text; }
}
const body = new El(), host = new El(); body.append(host);
globalThis.document = { createElement: () => new El(), createTextNode: (t) => t, body };
const { initShortRest, restChipWords } = await import(pathToFileURL(join(tmp, 'features.js')));

const hero = (id, hp, hd) => ({ id, name: id, side: 'party', hp, maxHp: 20, hd, hitDie: 8, uses: {}, feats: [] });
const S = { entities: { a: hero('a', 5, 2), b: hero('b', 0, 1), c: hero('c', 9, 0), d: hero('d', 7, 1) }, encounter: null, restOpen: { ids: ['a', 'b', 'c', 'd'] } };

test('the words: how many may still spend a die (alive, above 0 Hit Points, a die left)', () => {
  assert.equal(restChipWords(S), 'Short Rest open: 2 may still spend \u00b7 Close');
  S.entities.a.hd = 0;
  assert.equal(restChipWords(S), 'Short Rest open: 1 may still spend \u00b7 Close');
  S.entities.a.hd = 2;
});

test('no words with no rest open, or in a fight', () => {
  assert.equal(restChipWords({ ...S, restOpen: undefined }), '');
  assert.equal(restChipWords({ ...S, encounter: {} }), '');
});

test('the chip shows while the rest is open, only to the DM, and goes when it closes', () => {
  const chip = new El(), sent = []; let dm = true;
  const sr = initShortRest({ host, act: (a) => sent.push(a), getState: () => S, chip, isDM: () => dm });
  sr.sync(S);
  assert.equal(chip.hidden, false);
  assert.equal(chip.textContent, 'Short Rest open: 2 may still spend \u00b7 Close');
  dm = false; sr.sync(S); assert.equal(chip.hidden, true, 'a player is not shown the DM\'s chip'); dm = true;
  const closed = { ...S, restOpen: undefined };
  sr.sync(closed);
  assert.equal(chip.hidden, true);
  sr.sync(S); assert.equal(chip.hidden, false);
});

test('a tap on the chip sends closeRest, as the card\'s Close the rest does', () => {
  const chip = new El(), sent = [];
  const sr = initShortRest({ host, act: (a) => sent.push(a), getState: () => S, chip, isDM: () => true });
  sr.sync(S);
  chip.onclick();
  assert.deepEqual(sent, [{ type: 'closeRest' }]);
  const btn = host.parent.kids.find((k) => k !== host && k.onclick);
  btn.onclick();
  const card = body.kids.find((k) => k.kids.some((x) => x._text === 'Close the rest'));
  card.kids.find((x) => x._text === 'Close the rest').onclick();
  assert.deepEqual(sent.at(-1), { type: 'closeRest' }, 'the same action from the card');
});
