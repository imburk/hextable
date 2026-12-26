// #1991: a hero at 0 HP rolls Death Saving Throws when the party rests, so the rest card names each dying hero in red and the rest buttons need a second tap.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'restdying-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));

class El {
  constructor(tag) { this.tag = tag; this.kids = []; this.attrs = {}; this.hidden = false; this.className = ''; this._text = ''; this.parent = null; this.l = []; }
  append(...k) { for (const x of k) { if (x instanceof El) x.parent = this; this.kids.push(x); } }
  after(x) { x.parent = this.parent; this.parent.kids.splice(this.parent.kids.indexOf(this) + 1, 0, x); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { if (t === 'click') this.l.push(f); }
  focus() {}
  set textContent(v) { this._text = String(v); this.kids = []; }
  get textContent() { return this._text + this.kids.map((k) => (k instanceof El ? k.textContent : String(k))).join(''); }
  set innerHTML(v) { this._text = v; }
  all() { return [this, ...this.kids.flatMap((k) => (k instanceof El ? k.all() : []))]; }
}
const body = new El('body'), host = new El('button'); host.textContent = 'Long rest (everyone)'; body.append(host);
globalThis.document = { createElement: (t) => new El(t), createTextNode: (t) => t, body: Object.assign(body, { append: (...k) => El.prototype.append.apply(body, k) }) };
const { initShortRest, dyingHeroes } = await import(pathToFileURL(join(tmp, 'features.js')));

const mk = (id, name, hp, extra = {}) => ({ death: { s: 0, f: 0 }, id, name, side: 'party', kind: 'pc', hp, maxHp: 20, hd: 1, hitDie: 8, uses: {}, feats: [], ...extra });
const S = { entities: { a: mk('a', 'Aela', 3), b: mk('b', 'Bo', 0, { death: { s: 0, f: 0 } }) }, encounter: null };
const sent = [];
const sr = initShortRest({ host, act: (a) => sent.push(a), getState: () => S });
const btn = host.parent.kids.find((k) => k.id === 'dm-short-rest'), card = body.kids.find((k) => k.id === 'dm-short-box');
const find = (id) => card.all().find((x) => x.id === id);
const hostClick = () => { let stopped = false; const ev = { stopImmediatePropagation() { stopped = true; } }; for (const f of host.l) f(ev); return !stopped; };

test('dyingHeroes: 0 HP and not Stable, not dead, party only', () => {
  const E = (o) => ({ entities: o });
  assert.deepEqual(dyingHeroes(E({ a: mk('a', 'A', 5) })).length, 0);
  assert.equal(dyingHeroes(E({ a: mk('a', 'A', 0) })).length, 1);
  assert.equal(dyingHeroes(E({ a: mk('a', 'A', 0, { cond: { stable: true } }) })).length, 0);
  assert.equal(dyingHeroes(E({ a: mk('a', 'A', 0, { dead: true }) })).length, 0);
  assert.equal(dyingHeroes(E({ a: mk('a', 'A', 0, { side: 'foe' }) })).length, 0);
});

test('with a hero dying the card names him in red and the Short Rest needs two taps', () => {
  btn.onclick();
  const lines = card.all().filter((x) => x.className === 'rest-dying');
  assert.deepEqual(lines.map((x) => x.textContent), ['Bo is dying: resting rolls Death Saving Throws']);
  find('dm-short-go').onclick();
  assert.equal(sent.length, 0, 'the first tap only arms');
  assert.match(find('dm-short-go').textContent, /Death Saves/);
  find('dm-short-go').onclick();
  assert.equal(sent.at(-1).type, 'shortRest');
});

test('the card Long Rest is a two-tap too', () => {
  sent.length = 0; btn.onclick();
  find('dm-rest-card-long').onclick(); assert.equal(sent.length, 0);
  find('dm-rest-card-long').onclick(); assert.deepEqual(sent.at(-1), { type: 'rest' });
});

test('"Long rest (everyone)" is stopped on the first tap while someone is dying, and warns', () => {
  sr.sync(S);
  const w = body.kids.find((k) => k.id === 'dm-rest-all-dying');
  assert.ok(!w.hidden); assert.match(w.textContent, /Bo is dying/);
  assert.equal(hostClick(), false); assert.equal(hostClick(), true);
});

test('nobody dying: no warning, one tap', () => {
  S.entities.b.hp = 4; sent.length = 0; sr.sync(S);
  assert.ok(body.kids.find((k) => k.id === 'dm-rest-all-dying').hidden);
  assert.equal(hostClick(), true);
  btn.onclick();
  assert.equal(card.all().filter((x) => x.className === 'rest-dying').length, 0);
  find('dm-short-go').onclick(); assert.equal(sent.at(-1).type, 'shortRest');
});

test('DM tools asks a second tap for a Long Rest, naming an open Short Rest, and to end a fight only with a foe of it still up (#2198)', async () => {
  const { longRestAsk, foeStillUp } = await import(pathToFileURL(join(tmp, 'features.js')));
  assert.equal(longRestAsk({}), 'Tap again: Long Rest');
  assert.equal(longRestAsk({ restOpen: { ids: ['a'] } }), 'Tap again: Long Rest, closes the open Short Rest');
  assert.equal(longRestAsk({ restOpen: { ids: [] } }, true), 'Tap again: Long Rest for everyone, closes the open Short Rest');
  const s = { entities: { h: { side: 'party', hp: 5 }, g: { side: 'foe', hp: 3 } }, encounter: { order: [{ id: 'h' }, { id: 'g' }] } };
  assert.equal(foeStillUp(s), true);
  s.entities.g.hp = 0;
  assert.equal(foeStillUp(s), false);
  s.entities.g = { side: 'foe', hp: 3, dead: true };
  assert.equal(foeStillUp(s), false);
  assert.equal(foeStillUp({ entities: {} }), false);
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /twoTap\(\$\('dm-rest'\), longRestAsk\(S\)/);
  assert.match(app, /twoTap\(\$\('dm-end'\)/);
});
