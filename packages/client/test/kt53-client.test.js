// #2080: the small things of the KT53 dress rehearsal: who Lay On Hands lists, which attack a tap suggests, who may ask for a level, how a split bonus reads,
// the ring note's Hit Points and the one pick list.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'kt53-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const { poolTargets, poolFill } = await load('classes.js');
const { meleeInstead, memoFor } = await load('armedtap.js');
const { newWalkMemo, walkTakeUp, WALK_TRIES } = await load('walkup.js');
const { levelUpHtml, levelUpChip } = await load('levelup.js');
const { bonusWords } = await load('conclusion.js');
const { ringWords } = await load('drawer.js');
const { targetsFor, makeEntity } = await load('shared/engine.js');
const { derive } = await load('shared/derive.js');
const { newGame } = await load('shared/scenario.js');
const src = (f) => readFileSync(join(here, '..', f), 'utf8');

const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 14 };
const party = () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  const add = (id, cls, q) => { s.entities[id] = makeEntity(derive({ name: id, class: cls, level: 5, abilities: A, skills: ['athletics', 'perception'] }).record, { id, kind: 'pc', side: 'party', pos: { q, r: 0, z: 0 } }); return s.entities[id]; };
  return { s, pal: add('Pala', 'paladin', 0), near: add('Zed', 'fighter', 1), far: add('Amy', 'fighter', 6) };
};

test('Lay On Hands lists only who is within reach, a dying ally first, and starts at what brings them to 1', () => {
  const { s, pal, near, far } = party();
  near.hp = 0; far.hp = 0;
  const reach = new Set(targetsFor(s, pal, { feature: 'lay-on-hands' }));
  assert.deepEqual([...reach].sort(), ['Pala', 'Zed'], 'the hero 30 ft away is not in reach');
  const list = poolTargets(pal, Object.values(s.entities).filter((x) => reach.has(x.id)));
  assert.deepEqual(list.map((x) => x.id), ['Zed', 'Pala']);
  assert.equal(poolFill(pal, list[0], 25), 1);
  assert.equal(poolFill(pal, list[0], 0), 0, 'an empty pool fills nothing');
  assert.equal(poolFill(pal, pal, 25), 0, 'a healthy target starts at 0');
  assert.equal(poolFill(pal, { side: 'foe', hp: 0 }, 25), 0, 'a fallen foe is not filled in');
});

test('a dying ally comes before a Stable one, a hurt one, oneself, a whole ally and a foe', () => {
  const me = { id: 'me', side: 'party', hp: 5, maxHp: 10, name: 'Me' };
  const x = (id, side, hp, cond = {}) => ({ id, side, hp, maxHp: 10, name: id, cond });
  const out = poolTargets(me, [x('Foe', 'foe', 10), x('Whole', 'party', 10), me, x('Hurt', 'party', 3), x('Stable', 'party', 0, { stable: true }), x('Dying', 'party', 0)]);
  assert.deepEqual(out.map((e) => e.id), ['Dying', 'Stable', 'Hurt', 'me', 'Whole', 'Foe']);
});

test('a ranged attack at Disadvantage gives way to a melee one in reach or a walk away, and to nothing else', () => {
  const spear = { id: 'spear-thrown', type: 'ranged' }, sword = { id: 'greatsword', type: 'melee' }, walk = { ok: true, cost: 5, provokers: [] };
  const base = { melee: [sword], disadvantaged: (a) => a.type === 'ranged' };
  assert.deepEqual(meleeInstead(spear, { ...base, inReach: () => true }), { id: 'greatsword' });
  assert.deepEqual(meleeInstead(spear, { ...base, walkTo: () => walk }), { id: 'greatsword', walk });
  assert.equal(meleeInstead(spear, { ...base, walkTo: () => ({ ok: false }) }), null, 'no way there this turn');
  assert.equal(meleeInstead(spear, { ...base, walkTo: () => ({ ...walk, provokers: ['Orc'] }) }), null, 'not through an Opportunity Attack');
  assert.equal(meleeInstead(spear, { ...base, disadvantaged: () => false, inReach: () => true }), null, 'a clean throw stands');
  assert.equal(meleeInstead(sword, { ...base, inReach: () => true }), null, 'a melee pick is left alone');
  const app = src('app.js');
  assert.match(app, /const over = a \? meleeOver\(e, tapped, d, a\) : null;/, 'the tap asks it');
  assert.ok(app.indexOf('return toast(TAP_WORDS.menuShut') < app.indexOf('if (over?.walk) { setMode('), 'the tap that shut the menu arms nothing');
});

test('a melee attack that would be at Disadvantage too is not suggested, judged for a walk from where it ends', () => {
  const bow = { id: 'longbow', type: 'ranged' }, sword = { id: 'greatsword', type: 'melee' }, axe = { id: 'axe', type: 'melee' }, hex = { q: 1, r: 0, z: 0 };
  const walk = { ok: true, cost: 5, provokers: [], hex }, all = () => true;       // Poisoned, Restrained, Frightened, a Dodging foe
  assert.equal(meleeInstead(bow, { melee: [sword], disadvantaged: all, inReach: () => true }), null);
  assert.equal(meleeInstead(bow, { melee: [sword], disadvantaged: all, walkTo: () => walk }), null);
  const asked = [];
  assert.equal(meleeInstead(bow, { melee: [sword], disadvantaged: (a, from) => { asked.push([a.id, from]); return a.type === 'ranged' || from === hex; }, walkTo: () => walk }), null);
  assert.deepEqual(asked.at(-1), ['greatsword', hex]);
  assert.deepEqual(meleeInstead(bow, { melee: [sword, axe], disadvantaged: (a) => a.id !== 'axe', inReach: () => true }), { id: 'axe' }, 'the next one in reach that is clean');
  const searched = [];
  meleeInstead(bow, { melee: [sword, axe], disadvantaged: (a) => a.type === 'ranged', walkTo: (a) => { searched.push(a.id); return { ok: false }; } });
  assert.deepEqual(searched, ['greatsword'], 'only the best is searched for');
});

test('a suggestion search that keeps running out of time stops asking for another drawing, whichever attack is looked at', () => {
  const memos = {};
  let pending = 1, drawn = 0;
  while (pending && drawn < 1000) {
    pending--; drawn++;
    const memo = memoFor(memos, 7, `hero|${drawn % 2 ? 'sword' : 'axe'}`, newWalkMemo, WALK_TRIES);
    if (memo && walkTakeUp(memo) !== null) pending++;
  }
  assert.ok(drawn <= 2 * WALK_TRIES + 3, `${drawn} drawings`);
  assert.equal(memoFor(memos, 8, 'hero|sword', newWalkMemo, WALK_TRIES).retries, 0, 'a new state of the table is searched afresh');
  assert.match(src('app.js'), /memoFor\(tapMemos, stamp, `\$\{e\.id\}\|\$\{a\.id\}`, newWalkMemo, WALK_TRIES\)/);
});

test('a player is offered "Ask the DM to level up" for their own hero only, not one nobody plays', () => {
  const { s, near } = party(); near.xp = 99999;
  const offers = (me) => [levelUpHtml(s, near, { me }), levelUpChip(s, near, { me })].map((h) => h.includes('data-asklevel'));
  assert.deepEqual(offers('u1'), [false, false], 'nobody plays it: it is not this viewer\'s');
  near.owner = 'u1';
  assert.deepEqual(offers('u1'), [true, true]);
  assert.deepEqual(offers('u2'), [false, false]);
});

test('a split bonus says it is the total; a whole one says each; the card is drawn again when a hero levels', () => {
  assert.equal(bonusWords(100000), '100,000 XP in all');
  assert.equal(bonusWords(100000, 'split'), '100,000 XP in all');
  assert.equal(bonusWords(50, 'full'), '+50 XP each');
  assert.match(src('conclusion.js'), /map\(\(e\) => \[e\.xp, e\.level, !!e\.inspired\]\)/);
});

test('the ring note says the Hit Points as they are, and is rewritten while it is not in view', () => {
  assert.equal(ringWords('Zaarth', { hp: 91, maxHp: 108 }), "The ring round the die is Zaarth's health: 91 of 108 HP.");
  assert.match(src('drawer.js'), /\(open && !fanOn && !leaf\) \|\| !note\.hidden/);
});

test('the characters nobody plays are listed once: the menu rows are only the viewer\'s own', () => {
  const app = src('app.js');
  assert.doesNotMatch(app, /<span class="pr-pre">/);
  assert.match(app, /const mineRows = .*&& mine\(x\)\);/);
});
