// #2455: outside a fight, a walk of more than one space shows its way before it is taken (walkfirst.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const laid = mkdtempSync(join(tmpdir(), 'walkfirst-'));
cpSync(new URL('../../rules/src', import.meta.url), join(laid, 'shared'), { recursive: true });
cpSync(new URL('..', import.meta.url), laid, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(laid, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(laid, f)));
const { walkWay, walkWords } = await load('walkfirst.js');
const { apply, moveOptions } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { key, parse, col } = await load('shared/grid.js');

const start = () => { const s = newGame(7); s.settings.autoEngage = false; const e = Object.values(s.entities).find((x) => x.side === 'party' && x.kind === 'pc'); return { s, e }; };
const places = (s, e) => [...moveOptions(s, e, { dive: true, through: true }).values()].filter((v) => v.canStop && v.cost > 0);

test('one space is one tap; a longer walk has a way from where the hero stands to where it stops, and the move ends there', () => {
  const { s, e } = start();
  const all = places(s, e), one = all.find((v) => v.cost === 5), far = all.find((v) => v.cost >= 20);
  assert.equal(walkWay(s, e, one.h), null);
  const w = walkWay(s, e, far.h);
  assert.equal(w.way[0], key(e.pos));
  assert.equal(w.way.at(-1), key(far.h));
  assert.ok(w.way.length > 2);
  assert.equal(w.feet, far.cost);
  assert.equal(walkWay(s, e, { q: far.h.q, r: far.h.r }).way.at(-1), key(far.h), 'a tap that names no height');
  apply(s, { type: 'move', actor: e.id, to: far.h }, { role: 'dm', userId: 'x' });
  assert.equal(col(s.entities[e.id].pos), col(parse(w.way.at(-1))));
});

test('nothing to show in a fight, for a foe, or for a place the hero cannot stop on', () => {
  const { s, e } = start();
  const far = places(s, e).find((v) => v.cost >= 20);
  assert.equal(walkWay({ ...s, encounter: {} }, e, far.h), null);
  assert.equal(walkWay(s, { ...e, side: 'foe' }, far.h), null);
  assert.equal(walkWay(s, e, { q: 999, r: 999, z: 0 }), null);
});

test("a hidden foe on the way does not bend the DM's way: it is the one a player, who is not sent the foe, would see", () => {
  const { s, e } = start();
  const far = places(s, e).find((v) => v.cost >= 20), plain = walkWay(s, e, far.h);
  const mid = parse(plain.way[1]);
  const foe = Object.values(s.entities).find((x) => x.side !== 'party');
  s.entities[foe.id] = { ...foe, hidden: true, pos: { q: mid.q, r: mid.r, z: mid.z ?? 0 } };
  assert.deepEqual(walkWay(s, e, far.h), plain);
});

test('the words, and the page wiring: the second tap, the drawn way and the device switch', () => {
  assert.equal(walkWords(30), '30 ft by the way drawn. Tap again to walk.');
  assert.equal(walkWords(30, 'Ann'), 'Ann: 30 ft by the way drawn. Tap again to walk.');
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8'), html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(app, /hl\.path = a\?\.way \?\? reachPath\(\)/);
  assert.match(html, /id="set-walkfirst" checked/);
});
