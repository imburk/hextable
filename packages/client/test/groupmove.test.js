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

// #1811: a player's lead takes only their own heroes and asks the rest, so a hero who was asked and did not agree is no reason to send partyFollow at every walk.
test('needsFollow: a player\'s walk asks once; the DM\'s takes everyone', () => {
  const s = newGame(7), pat = { role: 'player', userId: 'pat' };
  s.entities.fighter.owner = 'pat';
  const asked = new Map();
  assert.equal(G.needsFollow(s, s.entities.fighter, pat, asked), true, 'nobody asked yet');
  const r = apply(s, { type: 'partyFollow', leader: 'fighter' }, pat); ok(r);
  const ev = r.events.find((e) => e.type === 'followAsked');
  assert.ok(ev, 'the engine asked');
  G.noteAsked(asked, ev);
  assert.equal(G.needsFollow(s, s.entities.fighter, pat, asked), false, 'asked, not agreed: do not ask again at every walk');
  const p = G.plan(s, s.entities.fighter, far(s), pat, asked);
  assert.deepEqual(p.actions.map((a) => a.type), ['move']);
  assert.equal(G.needsFollow(s, s.entities.fighter, pat, new Map()), true, 'a page that was not told of the ask asks');
  assert.equal(G.needsFollow(s, s.entities.fighter, DM, asked), true, 'the DM takes everyone: unchanged');
  assert.equal(G.needsFollow(s, s.entities.fighter), true, 'no viewer given: as the DM');
  // A new hero of theirs who does not follow yet, or a leader who follows another, is a reason.
  s.entities.rogue.owner = 'pat';
  assert.equal(G.needsFollow(s, s.entities.fighter, pat, asked), true, 'their own hero does not follow');
  s.entities.rogue.follow = 'fighter';
  assert.equal(G.needsFollow(s, s.entities.fighter, pat, asked), false);
  s.entities.fighter.follow = 'rogue'; s.entities.rogue.follow = undefined;
  assert.equal(G.needsFollow(s, s.entities.fighter, pat, asked), true, 'the leader follows another');
});

test('noteAsked: remembers who was named for each leader, and nothing else', () => {
  const m = new Map();
  G.noteAsked(m, { type: 'followAsked', leader: 'a', ids: ['b', 'c'] });
  G.noteAsked(m, { type: 'followAsked', leader: 'a', ids: ['d', 7] });
  G.noteAsked(m, { type: 'follow', id: 'x', leader: 'a' });
  G.noteAsked(m, { type: 'followAsked', leader: 'z' });
  assert.deepEqual([...m.get('a')].sort(), ['b', 'c', 'd']);
  assert.equal(m.size, 1);
});

// #1908: the toast to the player who leads, once for all the followers left behind.
test('followers left behind by a leader: one line, to the one who leads, for "too far to keep up" only', () => {
  const stop = (id, why = 'too far to keep up', was = 'zaarth') => ({ type: 'follow', id, leader: null, was, why });
  const mineZ = (id) => id === 'zaarth';
  const four = ['jed', 'wren', 'mor', 'bel'].map((id) => stop(id));
  assert.equal(G.stoppedWords(four, mineZ), 'Your party has stopped following: you are too far away.');
  assert.equal(G.stoppedWords(four, mineZ), G.STOPPED_WORDS);
  assert.equal(G.stoppedWords(four, (id) => id === 'someone-else'), '', 'not the viewer\'s party');
  assert.equal(G.stoppedWords(four), '', 'no one says it is theirs');
  assert.equal(G.stoppedWords([stop('jed', 'fell'), stop('wren', 'not able to move'), stop('mor', 'the way is perilous')], mineZ), '', 'other reasons stay in the log');
  assert.equal(G.stoppedWords([{ type: 'follow', id: 'jed', leader: 'zaarth' }, { type: 'moved', id: 'zaarth' }], mineZ), '', 'a follower who starts to follow');
  assert.equal(G.stoppedWords([], mineZ) + G.stoppedWords(undefined, mineZ), '');
});
test('app.js says it once per update, to a player who leads (the DM only at a solo table)', async () => {
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../app.js', import.meta.url), 'utf8'), /const say = GM\.stoppedWords\(events, \(id\) => \(T\.solo \|\| !isDM\(\)\) && mine\(S\.entities\[id\]\)\); if \(say\) toast\(say, true\);/);
});
// #1919 (replay KT32): a press that began on the map beside the Party button, handed to the button by the phone's touch adjustment, is a tap on the map and never arms the walk.
test('strayPress: a press that began outside the button is the map\'s; one inside, or none, is the button\'s', async () => {
  const G = await import(pathToFileURL(join(tmp, 'groupmove.js')).href);
  const rect = { left: 304, top: 117, right: 378, bottom: 161 };
  assert.deepEqual(G.strayPress({ x: 297, y: 160 }, rect), { x: 297, y: 160 }, 'seven pixels left of the button: the map');
  assert.deepEqual(G.strayPress({ x: 340, y: 166 }, rect), { x: 340, y: 166 }, 'below it');
  assert.equal(G.strayPress({ x: 304, y: 161 }, rect), null, 'the corner pixel is the button');
  assert.equal(G.strayPress({ x: 340, y: 140 }, rect), null, 'on it');
  assert.equal(G.strayPress(null, rect), null, 'a key or a call from code has no press');
});
test('app.js: the Party button sends a press that began outside it to the map, before it arms anything', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8'), at = src.indexOf("$('cam-party').onclick");
  const body = src.slice(at, src.indexOf('\nfunction partyTap', at));
  assert.match(src, /\$\('cam-party'\)\.addEventListener\('pointerdown'/);
  assert.ok(body.indexOf('GM.strayPress') > 0 && body.indexOf('GM.strayPress') < body.indexOf("setMode({ kind: 'party'"), 'the stray press is answered first');
  assert.match(body, /R\.tapAt\(stray\.x, stray\.y\)/);
});
