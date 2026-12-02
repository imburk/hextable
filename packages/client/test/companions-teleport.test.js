// Issue #1170: the master's "Teleport first" on the Command picker (Conjure Fey's spirit, docs/specs/companions.md, the Conjure Fey amendment).
// The row is drawn only for a companion whose bond says `teleport`; the hex-pick mode sends `command` with `to`; the engine's refusal is shown.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'companions-tp-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const C = await import(pathToFileURL(join(tmp, 'companions.js')));
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const dryOf = (s) => (a) => { const r = apply(structuredClone({ ...s, timeline: [] }), a, PAT); return r.ok ? '' : r.error; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); assert.equal(current(s), id); };

// The valley with only the party, the wizard owned by Pat with Conjure Fey cast and the spirit's first turn spent: the wizard's next turn.
function later() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== 'party') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [['wizard', 0, 0], ['fighter', -2, 0], ['rogue', -4, 4], ['cleric', -3, 0]]) ok(apply(s, { type: 'place', actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 6: 2 }, slotsMax: { 6: 2 }, owner: 'pat' });
  s.entities.wizard.spells.push('conjure-fey');
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  const g = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 3, r: 5 } }, DM)).events[0].id;
  s.entities[g].hp = s.entities[g].maxHp = 500;
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, 'wizard');
  const id = ok(apply(s, { type: 'cast', actor: 'wizard', spell: 'conjure-fey', slot: 6, summon: { at: [{ q: 2, r: 0 }] } }, PAT)).events.find((e) => e.type === 'summoned').id;
  ok(apply(s, { type: 'endTurn', actor: 'wizard' }, PAT));
  ok(apply(s, { type: 'endTurn', actor: id }, PAT));
  turnOf(s, 'wizard');
  return { s, id };
}
const stubs = (s, mode = { kind: 'move' }) => {
  const sent = [], toasts = [], modes = [];
  const comp = C.initCompanions({ state: () => s, act: (a) => sent.push(a), toast: (m) => toasts.push(m), dry: dryOf(s), setMode: (m) => modes.push(m), move: { kind: 'move' }, mode: () => modes.at(-1) ?? mode, render: () => {}, selected: () => 'wizard' });
  return { comp, sent, toasts, modes };
};

test('"Teleport first" is in the Command picker only for a companion whose bond teleports, and it names the range', () => {
  const { s, id } = later();
  const v = view(s, 'pat');
  assert.equal(v.entities[id].bond.teleport, 30, 'the view carries the bond\'s teleport');
  const html = C.pickerHtml(v, v.entities.wizard, { op: 'command', actor: 'wizard' }, dryOf(v));
  assert.match(html, new RegExp(`data-cc-tp="${id}"`));
  assert.match(html, /Teleport .* first/);
  assert.match(html, /up to 30 ft/);
  // The same spirit with no `teleport` in its bond (what Spiritual Weapon's is): a command picker with no such row.
  const plain = structuredClone(v);
  delete plain.entities[id].bond.teleport;
  assert.ok(!/data-cc-tp/.test(C.pickerHtml(plain, plain.entities.wizard, { op: 'command', actor: 'wizard' }, dryOf(plain))));
});

test('a tap on a space while the teleport is armed sends the command with `to`, and the order typed is kept', () => {
  const { s, id } = later();
  const { comp, sent, modes } = stubs(s);
  const mode = { kind: 'cmdTp', actor: 'wizard', id, order: 'guard the door' };
  assert.equal(comp.tap(mode, { q: 8, r: 0 }, null), true);
  assert.deepEqual(sent, [{ type: 'command', actor: 'wizard', ids: [id], order: 'guard the door', to: { q: 8, r: 0 } }]);
  assert.deepEqual(modes.at(-1), { kind: 'move' });
  assert.ok(apply(structuredClone(s), sent[0], PAT).ok, 'the engine takes exactly that');
  assert.match(comp.hintFor(mode), /within 30 ft of .* to teleport/);
});

test('the engine\'s refusal is shown and the pick stays armed; the reach is lit', () => {
  const { s, id } = later();
  const { comp, sent, toasts, modes } = stubs(s);
  const mode = { kind: 'cmdTp', actor: 'wizard', id };
  assert.equal(comp.tap(mode, { q: 9, r: 0 }, null), true);     // 7 hexes from (2, 0): 35 feet
  assert.equal(sent.length, 0);
  assert.match(toasts.at(-1), /reaches 30 ft|away/);
  assert.equal(modes.length, 0, 'still armed');
});
