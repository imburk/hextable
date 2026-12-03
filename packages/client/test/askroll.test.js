// The DM's Ask for a roll (issue #1226): what a form means as an engine action, and that the engine takes it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'askroll-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { askable, blank, build, words } = await imp('askroll.js');
const { newGame } = await imp('shared/scenario.js');
const { apply } = await imp('shared/engine.js');

const S = newGame(7), ids = askable(S).map((c) => c.id);
const party = askable(S).filter((c) => c.side === 'party').map((c) => c.id);

test('the list is the living creatures that roll, the party first', () => {
  const l = askable(S);
  assert.ok(l.length >= 2);
  assert.equal(l[0].side, 'party');
  assert.ok(l.every((c) => S.entities[c.id] && !S.entities[c.id].dead));
});

test('a group save is one save action with every option; the engine takes it and tells each result', () => {
  const f = { ...blank(party), ability: 'dex', dc: 15, adv: 'disadvantage', secret: true, damage: true, dice: '8d6', type: 'fire', half: true, cond: true, condition: 'prone' };
  const r = build(f, S);
  assert.deepEqual(r.actions, [{ type: 'save', who: party, ability: 'dex', dc: 15, adv: 'disadvantage', secret: true, damage: { dice: '8d6', type: 'fire', half: true }, condition: 'prone' }]);
  const out = apply(structuredClone(S), r.actions[0], { role: 'dm' });
  assert.ok(!out.error, out.error);
  assert.equal(out.events.filter((e) => e.type === 'save').length, party.length);
  assert.ok(out.events.every((e) => e.type !== 'save' || (e.called && e.secret)));
});

test('a plain save leaves out what was not asked for', () => {
  assert.deepEqual(build({ ...blank([ids[0]]), ability: 'wis', dc: 12 }, S).actions, [{ type: 'save', who: [ids[0]], ability: 'wis', dc: 12 }]);
});

test('a check is one action per creature, a skill or an ability, with Advantage; the engine takes it', () => {
  const r = build({ ...blank(party), kind: 'check', skill: 'stealth', dc: 13, adv: 'advantage' }, S);
  assert.equal(r.actions.length, party.length);
  assert.deepEqual(r.actions[0], { type: 'check', actor: party[0], skill: 'stealth', dc: 13, adv: 'advantage' });
  assert.deepEqual(build({ ...blank([ids[0]]), kind: 'check', skill: 'str', dc: 10 }, S).actions, [{ type: 'check', actor: ids[0], ability: 'str', dc: 10 }]);
  const out = apply(structuredClone(S), r.actions[0], { role: 'dm' });
  assert.ok(!out.error, out.error);
  assert.ok(out.events.some((e) => e.type === 'check'));
});

test('a form the engine would refuse is said in words and sends nothing', () => {
  assert.match(build(blank([]), S).error, /who rolls/);
  assert.match(build({ ...blank(['nobody']), }, S).error, /who rolls/);
  assert.match(build({ ...blank(party), dc: 0 }, S).error, /DC/);
  assert.match(build({ ...blank(party), dc: 41 }, S).error, /DC/);
  assert.match(build({ ...blank(party), dc: 'x' }, S).error, /DC/);
  assert.match(build({ ...blank(party), damage: true, dice: 'lots' }, S).error, /dice/);
});

test('the players are refused the same action: the control is the DM\'s', () => {
  const a = build({ ...blank(party), dc: 10 }, S).actions[0], out = apply(structuredClone(S), a, { role: 'player', player: 'p1' });
  assert.ok(out.error);
});

test('the line under the form says it in plain words', () => {
  const t = words({ ...blank(party), adv: 'advantage', damage: true, dice: '8d6', type: 'fire', cond: true, condition: 'prone' }, S);
  assert.match(t, /DC 15 Dexterity saving throw with Advantage/);
  assert.match(t, /8d6 fire damage, half on a success/);
  assert.match(t, /prone/);
  assert.match(words({ ...blank(party), kind: 'check', skill: 'stealth' }, S), /Stealth check/);
});
