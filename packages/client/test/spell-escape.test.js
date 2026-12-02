// The client's Escape row for a spell's hold (#1169; docs/specs/rules-expansion.md, "Build notes: escape from a spell's hold"): a creature Restrained by Entangle is offered an Athletics check
// against the spell save DC, named for the spell, beside (or instead of) a grapple's rows; a tap sends the engine's `escape`. Laid out as grapple.test.js lays out the client and the rules.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'spell-escape-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { holdRows } = await imp('grapple.js');
const { apply, current } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { view } = await imp('shared/view.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); assert.equal(current(s), id); };

// The wizard's Entangle on the cleric, in a fight (the seed is searched: the save is the cleric's to fail).
function entangled() {
  for (let seed = 1; seed < 100; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
    s.settings.autoEngage = false;
    for (const [id, [q, r]] of Object.entries({ wizard: [-2, 0], fighter: [-4, 0], rogue: [-6, -3], cleric: [-3, 0] })) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
    const w = s.entities.wizard;
    Object.assign(w, { slots: { 1: 4 }, slotsMax: { 1: 4 } }); w.abil.int = 30; w.spells.push('entangle'); s.entities.cleric.abil.str = 1;
    ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 9, r: 0 } }, DM));
    ok(apply(s, { type: 'startEncounter', center: { q: -3, r: 0 }, radius: 14 }, DM));
    turnOf(s, 'wizard');
    ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'entangle', hex: { q: -3, r: 0 } }, DM));
    if (s.entities.cleric.cond.restrained) { turnOf(s, 'cleric'); return s; }
  }
  assert.fail('no seed restrained the cleric');
}

test('a creature Restrained by Entangle is offered an Athletics escape named for the spell, with the DC, costing the action', () => {
  const s = entangled(), cleric = s.entities.cleric, rows = holdRows(s, cleric).escape;
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.label, 'Escape Entangle (Athletics)');
  assert.match(r.sub, /Strength check -5 vs DC 20 · frees .* from Entangle on a success/);
  assert.deepEqual(r.send, { type: 'escape', actor: 'cleric', skill: 'athletics' });
  assert.equal(r.time, 'action');
  assert.equal(r.why, '');
  assert.equal(r.grapple, 'escape');
  const sent = ok(apply(s, r.send, DM));
  assert.equal(sent.events.find((e) => e.type === 'check').effect, 'Entangle');
});

test('out of turn the row says why; with a grapple as well the rows name which (effect and from)', () => {
  const s = entangled();
  turnOf(s, 'wizard');
  assert.match(holdRows(s, s.entities.cleric).escape[0].why, /turn/i);
  s.entities.cleric.cond.grappled = { source: 'fighter', holds: [{ by: 'fighter', with: 'hand', escape: 12, range: 5 }] };
  const rows = holdRows(s, s.entities.cleric).escape;
  assert.equal(rows.length, 3);
  const spell = rows.find((x) => x.send.effect);
  assert.match(spell.label, /Entangle/);
  assert.ok(rows.some((x) => x.send.from === 'fighter'));
});

test('a player is sent the escape key on a party creature, so the row is there from the view it holds', () => {
  const s = entangled(), v = view(s, { role: 'player', userId: 'u1' }, { userId: 'u1' });
  const fx = (v.effects ?? []).find((x) => x.name === 'Entangle');
  assert.ok(fx, 'the effect is sent');
  const p = fx.parts.find((q) => q.target === 'cleric');
  assert.deepEqual(p.escape, { skill: 'athletics', ends: 'condition' });
  assert.equal(fx.escapeDc, undefined, 'the spell save DC is not sent');
  const mine = v.entities.cleric;
  assert.ok(mine, 'the cleric is the party\'s');
  const row = holdRows(v, mine).escape.find((x) => /Entangle/.test(x.label));
  assert.ok(row);
  assert.doesNotMatch(row.sub, /DC/);
});

test('a creature held by nothing, or by the DM\'s own Restrained, has no spell row', () => {
  const s = entangled();
  assert.equal(holdRows(s, s.entities.wizard).escape.length, 0);
  const t = entangled();
  for (const fx of t.effects) for (const p of fx.parts) delete p.escape;
  assert.equal(holdRows(t, t.entities.cleric).escape.length, 0);
});
