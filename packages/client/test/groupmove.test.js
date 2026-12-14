// The group move's pure part (groupmove.js, #1761): who leads, why the control is refused, and the actions a tap sends, each checked by the engine on a copy.
// Laid beside the rules in a temporary folder, as formation.test.js does. Run with the rest by `npm test`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'groupmove-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const G = await import(pathToFileURL(join(tmp, 'groupmove.js')));
const { apply, moveOptions } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' }, all = () => true;
// A cell the fighter can stop on, far from the party.
const far = (s) => {
  const reach = moveOptions(s, s.entities.fighter);
  const [, v] = [...reach].filter(([, x]) => x.canStop).sort((a, b) => b[1].cost - a[1].cost)[0];
  return v.h;
};
const ok = (r) => assert.ok(r.ok, r.error);

test('leader: the selected hero if the viewer controls it, else the first of the party in marching order', () => {
  const s = newGame(7);
  assert.equal(G.leaderFor(s, 'rogue', all).id, 'rogue');
  assert.equal(G.leaderFor(s, 'nobody', all).id, Object.values(s.entities).filter((x) => x.side === 'party').sort((a, b) => a.march - b.march)[0].id);
  assert.equal(G.leaderFor(s, 'fighter', (e) => e.id === 'cleric').id, 'cleric', 'a player leads with their own hero, not another');
  assert.equal(G.leaderFor(s, 'fighter', () => false), null);
  const g = Object.values(s.entities).find((x) => x.side !== 'party');
  assert.notEqual(G.leaderFor(s, g.id, all)?.id, g.id, 'a foe never leads');
});

test('why: not in a fight, not alone, not without a leader', () => {
  const s = newGame(7), l = s.entities.fighter;
  assert.equal(G.groupWhy(s, l), '');
  assert.match(G.groupWhy(s, null), /Select one/);
  const fight = structuredClone(s); fight.encounter = { id: 1 };
  assert.match(G.groupWhy(fight, l), /fight/);
  for (const x of Object.values(s.entities)) if (x.side === 'party' && x.id !== 'fighter') x.dead = true;
  assert.match(G.groupWhy(s, l), /Nobody else/);
});

test('plan: partyFollow then move when the party is not yet behind the leader, only the move when it is', () => {
  const s = newGame(7), to = far(s);
  const p = G.plan(s, s.entities.fighter, to, DM);
  assert.equal(p.why, '');
  assert.deepEqual(p.actions.map((a) => a.type), ['partyFollow', 'move']);
  assert.deepEqual(p.actions[0], { type: 'partyFollow', leader: 'fighter' });
  assert.equal(p.actions[1].actor, 'fighter');
  // Sending them walks everyone: the others end up near where the leader stopped, and follow the leader.
  for (const a of p.actions) ok(apply(s, a, DM));
  assert.ok(['rogue', 'cleric', 'wizard'].every((id) => s.entities[id].follow === 'fighter'));
  const f = s.entities.fighter.pos;
  assert.ok(['rogue', 'cleric', 'wizard'].every((id) => Math.hypot(s.entities[id].pos.q - f.q, s.entities[id].pos.r - f.r) < 6), 'the party arrived together');
  const back = G.plan(s, s.entities.fighter, { ...s.entities.fighter.pos, q: s.entities.fighter.pos.q - 1 }, DM);
  assert.ok(!back.actions.some((a) => a.type === 'partyFollow'), 'everyone already follows: no second partyFollow');
});

test('plan: a move the engine refuses sends nothing, and says the engine\'s words', () => {
  const s = newGame(7), before = JSON.stringify(s);
  const p = G.plan(s, s.entities.fighter, { q: 9999, r: 9999, z: 0 }, DM);
  assert.deepEqual(p.actions, []);
  assert.ok(p.why.length > 0);
  assert.equal(JSON.stringify(s), before, 'the plan ran on a copy');
  assert.ok(!Object.values(s.entities).some((x) => x.follow), 'no one was told to follow');
});

test('plan: a player may lead with their own hero (partyFollow is the leader\'s controller\'s)', () => {
  const s = newGame(7), who = { role: 'player', userId: 'p1' }, other = { role: 'player', userId: 'p2' };
  s.entities.rogue.owner = who.userId;
  const to = (() => { const [, v] = [...moveOptions(s, s.entities.rogue)].filter(([, x]) => x.canStop).sort((a, b) => b[1].cost - a[1].cost)[0]; return v.h; })();
  const p = G.plan(s, s.entities.rogue, to, who);
  assert.equal(p.why, '');
  assert.deepEqual(p.actions.map((a) => a.type), ['partyFollow', 'move']);
  // Someone else's player is refused by the engine, and so by the plan: nothing is sent.
  const no = G.plan(s, s.entities.rogue, to, other);
  assert.deepEqual(no.actions, []);
  assert.ok(no.why);
});
