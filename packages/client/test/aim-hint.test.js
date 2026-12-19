// #1939: while a fight runs, the names an attack or spell aim hint gives, and the Next target cycle that follows them, leave out a creature the engine would refuse as outside the battle (`inFight`, or a creature of no turn
// of its own bound to one in the order). `aimableIn` (objectuse.js; tracker.js `inTheFight` is the plain `inFight` filter, without the bound creature the engine also allows) is the filter the page puts on `targetsFor`; out of a fight every creature stays.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'aimhint-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
imp.content = await imp('shared/content/index.js');
const { aimableIn } = await imp('objectuse.js');
const { newGame } = await imp('shared/scenario.js');
const { targetsFor, hostile } = await imp('shared/engine.js');

test('a creature outside the fight\'s order is left out of the names and of the cycle; one in it stays; out of a fight nobody is left out', () => {
  const s = newGame(7), pc = Object.values(s.entities).find((x) => x.kind === 'pc');
  const foes = Object.values(s.entities).filter((x) => x.side !== 'party' && x.pos).slice(0, 3);
  assert.ok(foes.length >= 3);
  const ids = foes.map((x) => x.id);
  s.encounter = null;
  assert.deepEqual(aimableIn(s, ids), ids, 'no fight: all stay');
  s.encounter = { id: 1, round: 1, turn: 0, order: [{ id: pc.id }, { id: ids[0] }, { id: ids[1] }], arena: {}, flags: {} };
  assert.deepEqual(aimableIn(s, ids), [ids[0], ids[1]], 'the third stands outside the order');
  assert.deepEqual(aimableIn(s, []), []);
});

test('a creature with no turn of its own bound to one in the fight stays, as the engine allows it; one bound to a creature outside it does not', () => {
  const s = newGame(7), [a, b, c] = Object.values(s.entities).filter((x) => x.side !== 'party' && x.pos);
  s.encounter = { id: 1, round: 1, turn: 0, order: [{ id: a.id }], arena: {}, flags: {} };
  b.bond = { to: a.id, turn: 'none' }; c.bond = { to: b.id, turn: 'none' };
  assert.deepEqual(aimableIn(s, [a.id, b.id, c.id]), [a.id, b.id]);
  b.bond = { to: a.id, turn: 'none', thing: true };
  assert.deepEqual(aimableIn(s, [a.id, b.id]), [a.id], 'a bound thing is not a creature to aim at');
});

test('the names an armed attack would give: both foes in reach are lit by `targetsFor`, and the one outside the order is not named', () => {
  const s = newGame(7), pc = Object.values(s.entities).find((x) => x.kind === 'pc');
  const [a, b] = Object.values(s.entities).filter((x) => x.side !== 'party' && x.pos);
  const atk = pc.attacks.find((x) => x.type === 'melee');
  assert.ok(atk);
  a.pos = { ...pc.pos, q: pc.pos.q + 1 }; b.pos = { ...pc.pos, r: pc.pos.r + 1 };
  for (const x of [a, b]) { x.hidden = false; x.hiding = false; }
  s.encounter = { id: 1, round: 1, turn: 0, order: [{ id: pc.id }, { id: a.id }], arena: {}, flags: {} };
  const lit = targetsFor(s, pc, { attack: atk.id }).filter((id) => hostile(s.entities[id], pc));
  assert.ok(lit.includes(a.id), 'a foe in the order and in reach is lit');
  assert.ok(lit.includes(b.id), 'the engine lists the foe outside the order too');
  assert.ok(!aimableIn(s, lit).includes(b.id), 'the hint does not name it');
  assert.ok(aimableIn(s, lit).includes(a.id));
});
