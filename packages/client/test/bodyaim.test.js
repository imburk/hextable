// #2387 (play test of 31 Dec, finding 1): a body is picked for the spells of the dead. The choosing rule is pure (tilepick.js `isBody`, `bodyPick`; castaims.js `aimsAtBody`); the app's and the renderer's wiring is
// read as text, and scripts/smoke/revivify.mjs (in the `cast-aims` entry) casts Revivify by taps at 1280x800 and at 390x844 with touch.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isBody, bodyPick } from '../tilepick.js';
import { TAP_WORDS } from '../hints.js';
import { apply, targetsFor } from '../../rules/src/engine.js';
import { newGame } from '../../rules/src/scenario.js';
import { SPELLS } from '../../rules/src/content/index.js';

// castaims.js imports the rules as the built game does (`./shared`)
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'bodyaim-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { aimsAtBody, bodyAimWords, noBodyWords } = await import(pathToFileURL(join(tmp, 'castaims.js')));

// an empty hex beside a creature, on the ground it stands on
const beside = (s, e) => {
  for (const [q, r] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, -1], [-1, 1]]) {
    const to = { q: e.pos.q + q, r: e.pos.r + r, z: e.pos.z };
    try { apply(structuredClone(s), { type: 'place', actor: Object.values(s.entities).find((x) => x.side === 'party' && x !== e).id, to }, { role: 'dm' }); return to; } catch { /* taken or not ground */ }
  }
  throw new Error('no free hex');
};
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('a body is a dead creature with a place: not a living one, one in the stone or one that vanished', () => {
  const dead = { dead: true, pos: { q: 0, r: 0, z: 0 } };
  assert.equal(isBody(dead), true);
  for (const e of [{ ...dead, dead: false }, { ...dead, melded: true }, { ...dead, vanished: true }, { dead: true }, undefined]) assert.equal(isBody(e), false);
});

test('the body under the finger, else the one on the hex; of each the nearest; no body, nothing', () => {
  const at = (id, far, drawn, lies) => ({ id, far, drawn, lies });
  assert.equal(bodyPick([]), null);
  assert.equal(bodyPick([at('a', 1, false, false)]), null);
  assert.equal(bodyPick([at('hex', 1, false, true), at('drawn', 9, true, false)]), 'drawn');
  assert.equal(bodyPick([at('far', 9, true, false), at('near', 2, true, false)]), 'near');
  assert.equal(bodyPick([at('far', 9, false, true), at('near', 2, false, true)]), 'near');
});

test('only the cast of a spell of the dead aims at a body', () => {
  const spell = (id) => ({ kind: 'spell', id });
  for (const id of ['revivify', 'raise-dead', 'resurrection', 'true-resurrection']) assert.equal(aimsAtBody(spell(id), SPELLS[id]), true, id);
  // the other spells that speak of a corpse are cast on the caster (Gentle Repose, Speak with Dead) or are the DM's on any creature (Reincarnate): no body aim
  for (const id of ['gentle-repose', 'speak-with-dead', 'reincarnate', 'healing-word', 'cure-wounds']) assert.equal(aimsAtBody(spell(id), SPELLS[id]), false, id);
  assert.equal(aimsAtBody({ kind: 'spell', again: 'fx1' }, SPELLS.revivify), false);
  assert.equal(aimsAtBody({ kind: 'attack' }, SPELLS.revivify), false);
});

test('the words of the aim ask for a body', () => {
  for (const w of [bodyAimWords('Revivify'), noBodyWords('Revivify', 5), TAP_WORDS.noBody('Revivify')]) assert.match(w, /body/);
});

test('in a fight a dead hero keeps their place in the order, so the body is still a target', () => {
  const dm = { role: 'dm' };
  const s = newGame(1);
  const heroes = Object.values(s.entities).filter((e) => e.side === 'party');
  const caster = heroes.find((e) => e.spells?.length), friend = heroes.find((e) => e !== caster);
  const run = (a) => { const r = apply(s, a, dm); assert.equal(r.ok, true, r.error); };
  run({ type: 'place', actor: friend.id, to: beside(s, caster) });
  // a foe beside them, so the fight does not end as the hero falls
  run({ type: 'spawn', monster: 'goblin-warrior', at: beside(s, friend) });
  run({ type: 'startEncounter', center: caster.pos });
  assert.ok(s.encounter, 'a fight is on');
  run({ type: 'harm', actor: friend.id, amount: 999 });
  assert.equal(s.entities[friend.id].dead, true);
  assert.ok(s.encounter.order.some((o) => o.id === friend.id));
  assert.deepEqual(targetsFor(s, s.entities[caster.id], { spell: 'revivify' }), [friend.id]);
});

test('the app gives the renderer one switch, and the Party row and a tap on no body ask the same question', () => {
  const app = src('app.js'), r = src('render-three.js');
  assert.equal(app.match(/hl\.bodies = true/g)?.length, 1);
  assert.match(app, /else if \(b && !pickBody\(b\.dataset\.id\)\) pickChar\(b\.dataset\.id\)/);
  assert.match(app, /if \(!tapped && bodyAim\(\)\) return toast\(TAP_WORDS\.noBody\(sp\.name\), true\);/);
  assert.match(r, /!this\.hl\.bodies\) return null;/);       // with no such aim, no body is picked
});
