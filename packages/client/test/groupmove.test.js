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
const { HEX } = await import(pathToFileURL(join(tmp, 'shared/grid.js')));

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
test('#2180: whoever leads is told who dropped off and why; not what the walk or the new leader\'s line said, and too far alone is the one line above', () => {
  const stop = (id, why, was = 'zaarth') => ({ type: 'follow', id, leader: null, was, ...(why ? { why } : {}) }), mineZ = (id) => id === 'zaarth';
  const ids = (evs) => evs.map((e) => e.id);
  assert.deepEqual(ids(G.toldStops([stop('jed', 'not able to move'), stop('wren', 'moved on its own'), stop('mor', 'too far to keep up'), stop('bel')], mineZ, true)), ['jed', 'wren', 'mor']);
  assert.deepEqual(G.toldStops([stop('mor', 'too far to keep up')], mineZ, true), []);
  assert.deepEqual(ids(G.toldStops([stop('mor', 'too far to keep up')], mineZ, false)), ['mor'], 'a hosted DM has no other line');
  assert.deepEqual(G.toldStops(['already there', 'on another level', 'no way through', 'takes the lead'].map((w) => stop('jed', w)), mineZ), []);
  assert.deepEqual(G.toldStops([stop('jed', 'not able to move', 'other')], mineZ), [], 'not the viewer\'s party');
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

// #2090 (dress rehearsal KT53, item 3): the walk marched heroes already at the destination back out to line up, and set Follow on one 30 ft below.
const where = (s) => Object.fromEntries(Object.values(s.entities).filter((x) => x.side === 'party').map((x) => [x.id, JSON.stringify(x.pos)]));
// The valley with the rogue standing by the destination, far from the fighter who leads.
const ahead = () => {
  const s = newGame(7), to = far(s), beside = [...moveOptions(s, s.entities.fighter).values()].find((v) => v.canStop && HEX.dist(v.h, to) === 1);
  s.entities.rogue.pos = { ...beside.h };
  return { s, to };
};

test('stayPut: one apart from the leader and near the destination stays; one in the leader\'s column walks', () => {
  const s0 = newGame(7);
  assert.deepEqual(G.stayPut(s0, s0.entities.fighter, far(s0)), [], 'the party as it starts walks as one');
  const { s, to } = ahead();
  assert.deepEqual(G.stayPut(s, s.entities.fighter, to), [{ id: 'rogue', why: 'there' }]);
  s.entities.rogue.follow = 'fighter';
  assert.deepEqual(G.stayPut(s, s.entities.fighter, to), [{ id: 'rogue', why: 'there' }], 'one who already follows stays too');
});

test('plan: the DM\'s walk leaves a hero at the destination where it is, sets Follow only on the others, and lets go one who followed', () => {
  for (const was of [false, true]) {
    const { s, to } = ahead();
    if (was) for (const id of ['rogue', 'cleric', 'wizard']) s.entities[id].follow = 'fighter';
    const before = where(s), p = G.plan(s, s.entities.fighter, to, DM);
    assert.equal(p.why, '');
    assert.deepEqual(p.stays, [{ id: 'rogue', why: 'there' }]);
    assert.ok(!p.actions.some((a) => a.type === 'partyFollow'), 'nobody is taken along by partyFollow');
    assert.ok(!p.actions.some((a) => a.type === 'follow' && a.actor === 'rogue' && a.leader), 'Follow is never set on the one who stays');
    assert.equal(p.actions.some((a) => a.type === 'follow' && a.actor === 'rogue' && a.leader === null), was);
    for (const a of p.actions) ok(apply(s, a, DM));
    assert.equal(where(s).rogue, before.rogue, 'the rogue did not move');
    assert.ok(!s.entities.rogue.follow);
    for (const id of ['cleric', 'wizard']) { assert.equal(s.entities[id].follow, 'fighter'); assert.notEqual(where(s)[id], before[id], `${id} walked`); }
  }
});

// #2204 (dress rehearsal 26 Dec, M1): a hero 3 hexes from the leader was told "stays put: already there" while the others walked 10 hexes off round a corner: the measure was a straight line, through the walls.
// The valley's heroes on a bare floor of `cells`.
const floor = (cells, places) => {
  const s = newGame(7);
  s.map = { ...s.map, levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: Object.fromEntries(cells.map(([q, r]) => [`${q},${r}`, { t: 'stone' }])) }], walls: [], objects: [], regions: [] };
  for (const [id, x] of Object.entries(s.entities)) if (x.side !== 'party') delete s.entities[id];
  for (const [id, q, r] of places) s.entities[id].pos = { q, r, z: 0 };
  return s;
};
const run = (from, to, r) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, r]);

// #2210: "already there" was said of heroes twenty hexes short. The four stories: the straight road, the goal twenty hexes off, the corner (below) and the yard.
const road = (rogueAt) => floor([...run(-1, 22, 0), ...run(-1, 22, 1)], [['fighter', 0, 0], ['rogue', rogueAt, 0], ['cleric', 0, 1], ['wizard', -1, 1]]);

test('stayPut: on a straight road a hero within the party\'s room of the goal stays, one 3 hexes short comes along', () => {
  const to = { q: 20, r: 0, z: 0 };
  for (const [at, stays] of [[20, true], [18, true], [17, false], [8, false]]) {
    const s = road(at), want = stays ? [{ id: 'rogue', why: 'there' }] : [];
    assert.deepEqual(G.stayPut(s, s.entities.fighter, to), want, `at ${at}`);
    s.entities.rogue.follow = 'fighter';
    assert.deepEqual(G.stayPut(s, s.entities.fighter, to), want, `at ${at}, following`);
  }
});

test('stayPut: a goal twenty hexes off takes along the heroes who stand ahead of the leader, and they arrive with it', () => {
  const s = floor([...run(-1, 30, 0), ...run(-1, 30, 1)], [['fighter', 0, 0], ['rogue', 4, 0], ['cleric', 5, 1], ['wizard', -1, 1]]), to = { q: 24, r: 0, z: 0 };
  const p = G.plan(s, s.entities.fighter, to, DM);
  assert.equal(p.why, '');
  assert.deepEqual(p.stays, []);
  for (const a of p.actions) ok(apply(s, a, DM));
  for (const id of ['rogue', 'cleric', 'wizard']) assert.ok(HEX.dist(s.entities[id].pos, to) <= 4, `${id} arrived: ${JSON.stringify(s.entities[id].pos)}`);
});

test('stayPut: heroes in the yard are not marched back out: those at the goal stay, one farther in walks to it and stays in the yard', () => {
  // A yard 9 wide (q 6 to 14) behind a passage one cell wide (q 0 to 5): the leader is at the passage's far end, outside.
  const yard = [-3, -2, -1, 0, 1, 2, 3].flatMap((r) => run(6, 14, r)), s = floor([...run(0, 5, 0), ...yard], [['fighter', 0, 0], ['rogue', 10, 0], ['cleric', 11, -1], ['wizard', 13, -3]]);
  const to = { q: 9, r: 0, z: 0 }, p = G.plan(s, s.entities.fighter, to, DM);
  assert.equal(p.why, '');
  assert.deepEqual(p.stays.map((x) => x.id).sort(), ['cleric', 'rogue']);
  for (const a of p.actions) ok(apply(s, a, DM));
  assert.deepEqual(s.entities.rogue.pos, { q: 10, r: 0, z: 0 });
  assert.deepEqual(s.entities.cleric.pos, { q: 11, r: -1, z: 0 });
  assert.ok(s.entities.wizard.pos.q >= 6, `the wizard is still in the yard: ${JSON.stringify(s.entities.wizard.pos)}`);
});

test('stayPut: one the straight line puts near, but farther on foot round a corner, walks with the party', () => {
  // A passage that doubles back: out along r = 0, across at q = 12, back along r = 2. The rows between are not there.
  const cells = [...run(0, 12, 0), [12, 1], ...run(-1, 12, 2)];
  const s = floor(cells, [['fighter', 3, 0], ['rogue', 0, 0], ['cleric', 4, 0], ['wizard', 2, 0]]), to = { q: 0, r: 2, z: 0 };
  assert.ok(HEX.dist(s.entities.rogue.pos, to) <= HEX.dist(s.entities.fighter.pos, to), 'in a straight line the rogue is as near as the leader');
  assert.ok(HEX.dist(s.entities.rogue.pos, s.entities.fighter.pos) > G.WITH_LEADER);
  assert.deepEqual(G.stayPut(s, s.entities.fighter, to), []);
  s.entities.rogue.pos = { q: -1, r: 2, z: 0 };                             // round the corner already, on the destination's side
  assert.deepEqual(G.stayPut(s, s.entities.fighter, to), [{ id: 'rogue', why: 'there' }]);
});

test('stayPut: one on another level, or with no way to the leader, is not given Follow; one who already follows keeps it', () => {
  const s = newGame(7), to = far(s), w = s.entities.wizard;
  s.map.levels.push({ id: 'loft', name: 'the loft', z: 30, tiles: { [`${w.pos.q},${w.pos.r}`]: { t: 'grass' } } });
  w.pos = { ...w.pos, z: 30 };
  s.entities.cleric.cond.restrained = {};
  assert.deepEqual(G.stayPut(s, s.entities.fighter, to), [{ id: 'cleric', why: 'way' }, { id: 'wizard', why: 'level' }]);
  const p = G.plan(s, s.entities.fighter, to, DM);
  assert.equal(p.why, '');
  assert.ok(!p.actions.some((a) => a.type === 'partyFollow' || (a.type === 'follow' && ['cleric', 'wizard'].includes(a.actor))));
  for (const a of p.actions) ok(apply(s, a, DM));
  assert.ok(!s.entities.cleric.follow && !s.entities.wizard.follow);
  assert.equal(s.entities.rogue.follow, 'fighter');
  s.entities.wizard.follow = 'fighter';
  assert.ok(!G.stayPut(s, s.entities.fighter, to).some((x) => x.id === 'wizard'), 'already following: the engine says how far it keeps up');
});

test('plan: a new leader who follows somebody is let go first', () => {
  const { s, to } = ahead();
  s.entities.fighter.follow = 'cleric';
  const p = G.plan(s, s.entities.fighter, to, DM);
  assert.equal(p.why, '');
  assert.deepEqual(p.actions[0], { type: 'follow', actor: 'fighter', leader: null, why: 'lead' });       // #2180: a stop says why
});

test('plan: a player\'s walk lets their own hero stay, asks for another\'s, and never stops another player\'s follower', () => {
  const pat = { role: 'player', userId: 'pat' };
  const set = () => { const { s, to } = ahead(); s.entities.fighter.owner = 'pat'; s.entities.rogue.owner = 'pat'; s.entities.cleric.owner = 'sam'; s.entities.wizard.owner = 'pat'; return { s, to }; };
  { const { s, to } = set(), before = where(s), p = G.plan(s, s.entities.fighter, to, pat, new Map());
    assert.equal(p.why, '');
    assert.deepEqual(p.stays, [{ id: 'rogue', why: 'there' }]);
    for (const a of p.actions) ok(apply(s, a, pat));
    assert.equal(where(s).rogue, before.rogue);
    assert.ok(!s.entities.rogue.follow && !s.entities.cleric.follow, 'the other player\'s hero was asked, not taken');
    assert.equal(s.entities.wizard.follow, 'fighter'); }
  { const { s, to } = set(); s.entities.rogue.owner = 'sam'; s.entities.rogue.follow = 'fighter';
    const p = G.plan(s, s.entities.fighter, to, pat, new Map());
    assert.equal(p.why, '', 'no action the engine refuses');
    assert.deepEqual(p.stays, [], 'another player\'s follower is not named as staying');
    assert.ok(!p.actions.some((a) => a.type === 'follow' && a.actor === 'rogue')); }
});

test('stayWords: who stays, and why, in one line', () => {
  const name = (id) => ({ z: 'Zaarth', j: 'Jed', w: 'Wren' })[id];
  assert.equal(G.stayWords([{ id: 'z', why: 'there' }, { id: 'w', why: 'level' }, { id: 'j', why: 'there' }], name, 'Sanator'), 'Zaarth and Jed stay put: already there. Wren stays put: on another level.');
  assert.equal(G.stayWords([{ id: 'j', why: 'way' }], name, 'Sanator'), 'Jed stays put: no way to Sanator.');
  assert.equal(G.stayWords([], name, 'Sanator'), '');
});

test('app.js: the walk says who stays, takes the tap\'s own space, and says of a place not shown that it is not', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(src, /if \(mode\.kind === 'party'\) return partyTap\(asked, hit === ghosted \? partySpot\(hit, raw0\) : hit\.hex, raw0\.at\);/);
  assert.match(src, /sayWalk\(GM\.stayWords\(p\.stays, /);       // #2180: one toast with who dropped off
  assert.ok(src.includes("if (raw.none && mode.kind === 'party' && pastTap(S.entities[mode.id], raw0)) return;"));
});

// #2210: a dart plate everyone knows of, or spotted pits, on the only way: the words say what helps.
const passage = (def, state, leaderAt) => {
  const s = floor(run(0, 12, 0), [['fighter', leaderAt, 0], ['rogue', 3, 0], ['cleric', 2, 0], ['wizard', 1, 0]]);
  s.map.objects = [{ id: 'trap', def, level: 'ground', at: { q: 5, r: 0 }, state }];
  return s;
};

test('a spotted pit on the only way refuses the walk, and the refusal says what helps', () => {
  const s = passage('hidden-pit', 'found', 4), p = G.plan(s, s.entities.fighter, { q: 9, r: 0, z: 0 }, DM);
  assert.deepEqual(p.actions, []);
  assert.match(p.why, /^Can't get there\..*set the Hidden Pit wedged shut \(DM tools > Map, sight and light > Doors, gates and traps\)\.$/);       // #2247: one hex wide, nobody passes it alone either
  assert.equal(s.map.objects[0].state, 'found', 'asked on a copy');
  s.map.objects = [];
  const no = G.plan(s, s.entities.fighter, { q: 40, r: 0, z: 0 }, DM);
  assert.ok(no.why && !/each hero/.test(no.why), 'a refusal no trap makes says no more');
});

test('followers stopped by a dart plate are told once what helps', () => {
  const s = passage('poisoned-darts', 'found', 8);
  ok(apply(s, { type: 'partyFollow', leader: 'fighter' }, DM));
  const r = apply(s, { type: 'move', actor: 'fighter', to: { q: 11, r: 0, z: 0 } }, DM);
  ok(r);
  assert.ok(r.events.filter((e) => e.type === 'follow' && !e.leader && e.why === 'the way is perilous').length > 1);
  assert.equal(G.helpWords(s, r.events), 'To get past: the DM can set the Poisoned Darts disarmed (DM tools > Map, sight and light > Doors, gates and traps).');       // #2247: one hex wide, a hero alone cannot pass either
  assert.equal(G.helpWords(s, []), '');
  assert.deepEqual(G.trapsNamed(s, 'Poisoned Darts').map((o) => o.id), ['trap']);
  s.map.objects[0].state = 'safe';
  assert.deepEqual(G.trapsNamed(s, 'Poisoned Darts'), []);
});

// #2214: three spotted pits side by side on the only way, and a fire statue elsewhere that bars nothing: the words name the pits, and say a trap is in the way, not a wall.
test('of several traps the words name one that does bar the way, not the first on the map', () => {
  // A passage two cells wide, pitted right across: either pit wedged shut lets the party by.
  const s = floor([...run(0, 12, 0), ...run(0, 12, 1)], [['fighter', 4, 0], ['rogue', 3, 0], ['cleric', 2, 0], ['wizard', 1, 0]]);
  s.map.objects = [{ id: 'statue', def: 'fire-casting-statue', name: 'Fire statue', level: 'ground', at: { q: 0, r: 1 }, state: 'found' },
    ...[0, 1].map((r) => ({ id: `pit${r}`, def: 'hidden-pit', level: 'ground', at: { q: 5 - r, r }, state: 'found' }))];
  const p = G.plan(s, s.entities.fighter, { q: 9, r: 0, z: 0 }, DM);
  assert.deepEqual(p.actions, []);
  assert.ok(!/wall|statue/i.test(p.why), p.why);
  assert.match(p.why, /set the Hidden Pit wedged shut \(/);
  assert.equal(G.trapWords(s, 'Hidden Pit', 'Hidden Pit').split(' (DM')[0], 'To get past: the DM can set the Hidden Pit wedged shut (2 of them)');
  assert.equal(G.trapWords(s, 'Hidden Pit', 'Fire statue').split(' (')[0], 'To get past: the DM can set the Hidden Pit wedged shut and the Fire statue disarmed');
});

test('#2247: "or each hero walks alone" is said only where the hero could go that way alone', () => {
  // Two hexes wide, one dart plate in one of them: a hero alone goes round it.
  const s = floor([...run(0, 12, 0), ...run(0, 12, 1)], [['fighter', 8, 0], ['rogue', 3, 0], ['cleric', 2, 0], ['wizard', 1, 0]]);
  s.map.objects = [{ id: 'trap', def: 'poisoned-darts', level: 'ground', at: { q: 5, r: 0 }, state: 'found' }];
  const stopped = [{ type: 'follow', id: 'rogue', was: 'fighter', leader: null, why: 'the way is perilous', hazard: 'Poisoned Darts' }];
  assert.match(G.helpWords(s, stopped), /disarmed \(.*\), or each hero walks alone\.$/);
  // The same plate in a passage one hex wide: no way round, for one or for all.
  const narrow = passage('poisoned-darts', 'found', 8);
  assert.match(G.helpWords(narrow, stopped), /Doors, gates and traps\)\.$/);
  assert.equal(narrow.map.objects[0].state, 'found', 'nothing is changed by asking');
});
