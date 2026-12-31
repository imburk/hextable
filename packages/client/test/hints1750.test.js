// #1750 (queue P3, the V103 playtests): the aim line names the foe and says why there is none to tap, a tap on a creature out of reach says so and keeps the aim, a feature's reach is drawn before a target is
// chosen, the d20 confirm is explained once, a move that leaves a foe's reach asks first, a save says Advantage, a countered spell has its line. The pure words are run; app.js (which runs a page when imported) is read as text.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hints1750-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const W = await imp('hints.js'), { provokers } = await imp('provokes.js'), { apply } = await imp('shared/engine.js'), { newGame } = await imp('shared/scenario.js'), { view } = await imp('shared/view.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8'), feedback = readFileSync(new URL('../feedback.js', import.meta.url), 'utf8');
const DM = { role: 'dm', userId: 'dm' };

test('names are listed, three at most', () => {
  assert.equal(W.nameList([]), '');
  assert.equal(W.nameList(['Ash']), 'Ash');
  assert.equal(W.nameList(['Ash', 'Bo']), 'Ash or Bo');
  assert.equal(W.nameList(['Ash', 'Bo', 'Cy']), 'Ash, Bo or Cy');
  assert.equal(W.nameList(['Ash', 'Bo', 'Cy', 'Di', 'Ed']), 'Ash, Bo, Cy or 2 more');
});

test('an armed attack names the foes in reach with their cover, not a wall', () => {
  assert.equal(W.foeWords('Greataxe', [{ name: 'Armor 1', cover: 'half cover' }, { name: 'Armor 2' }]), 'Greataxe: tap a target, Armor 1 (half cover) or Armor 2');
  assert.match(W.foeWords('Greataxe', [{ name: 'Armor 1' }], ', or tap the lit wall'), /^Greataxe: tap a target, Armor 1, or tap the lit wall$/);
  assert.doesNotMatch(W.foeWords('Greataxe', [{ name: 'Armor 1' }]), /wall/);
});

test('with no one to tap the nearest foe says why: how far, or what is between', () => {
  assert.equal(W.nobodyWords('Greataxe', 5, { name: 'Armor 2', feet: 20 }), 'Greataxe: Armor 2 is 20 ft away, and it reaches 5 ft');
  assert.equal(W.nobodyWords('Greataxe', 5, { name: 'Armor 2', feet: 5, why: 'There is a wall between Zaarth and Armor 2.' }), 'Greataxe: There is a wall between Zaarth and Armor 2');
  assert.equal(W.nobodyWords('Greataxe', 5, null), 'Greataxe: nobody in reach (5 ft)');
  assert.equal(W.outOfReach('', 'Armor 2', 20, 'Greataxe', 5), 'Armor 2 is 20 ft away. Greataxe reaches 5 ft.');
  assert.equal(W.outOfReach('There is a wall between A and B.', 'B', 5, 'Greataxe', 5), 'There is a wall between A and B.');
});

test('a feature says how far it reaches before a target is chosen', () => {
  assert.equal(W.featureWords('Divine Spark', 30, ['a']), 'Divine Spark: tap a creature within 30 ft');
  assert.equal(W.featureWords('Divine Spark', 30, []), 'Divine Spark: nobody within 30 ft');
  assert.equal(W.featureWords('Divine Spark', 30, null), 'Divine Spark: tap a creature within 30 ft', 'a mode not chosen yet names no one');
  assert.equal(W.featureWords('Stunning Strike', 0, []), 'Stunning Strike: tap a creature');
});

test('a save with Advantage or Disadvantage says so, with its reasons; a plain one says nothing', () => {
  assert.equal(W.saveHow({ mode: 'adv', why: ['Pack Tactics', 'Pack Tactics'] }), ' with Advantage (Pack Tactics)');
  assert.equal(W.saveHow({ mode: 'dis', why: [] }), ' with Disadvantage');
  assert.equal(W.saveHow({ mode: 'normal' }), '');
  assert.equal(W.saveHow({}), '');
  assert.match(app, /rolls a \$\{ev\.abil\.toUpperCase\(\)\} save\$\{saveHow\(ev\)\}: /);
});

test('a countered spell has a log line, and the line is not a new kind of `words`', () => {
  const n = (id) => ({ a: 'Mira', b: 'Ketch' }[id] ?? 'Someone');
  assert.equal(W.counterWords({ type: 'countered', id: 'a', name: 'Fireball', by: 'b' }, n), "Mira's Fireball is countered by Ketch.");
  assert.equal(W.counterWords({ type: 'countered', id: 'a' }, n), "Mira's spell is countered.");
  assert.equal(W.counterWords({ type: 'cast' }, n), null);
  assert.match(app, /const c = counterWords\(ev, name\);/);
  assert.doesNotMatch(app.slice(app.indexOf('function words(ev)')), /case 'countered'/, 'a case there would need LINE_KINDS and docs/specs/feedback.md');
  assert.doesNotMatch(feedback, /countered/);
});

test('a move that leaves a foe\'s reach can draw an Opportunity Attack: who, and not after Disengage', () => {
  const s = newGame();
  const ok = (a) => { const r = apply(s, a, DM); assert.ok(r.ok, r.error); };
  ok({ type: 'place', actor: 'fighter', to: { q: 3, r: -1, z: 0 } });
  ok({ type: 'startEncounter', center: { q: 4, r: -1, z: 0 } });
  const e = s.entities.fighter, away = [e.pos, { q: 2, r: -1, z: 0 }, { q: 1, r: -1, z: 0 }], along = [e.pos, { q: 3, r: 0, z: 0 }];
  assert.deepEqual(provokers(s, e, away).map((o) => o.id), ['m1']);
  assert.deepEqual(provokers(s, e, [e.pos, e.pos]), [], 'a step that goes nowhere leaves nothing');
  assert.deepEqual(provokers(s, e, along).map((o) => o.id), [], 'a step that stays beside it provokes nothing');
  assert.deepEqual(provokers(s, { ...e, cond: { ...e.cond, disengaged: true } }, away), [], 'after Disengage');
  assert.deepEqual(provokers({ ...s, encounter: null }, e, away), [], 'outside a fight');
  assert.equal(W.provokeWords(['Goblin Warrior 1']), "Leaving Goblin Warrior 1's reach can draw an Opportunity Attack. Tap again to go anyway, or Disengage first");
  assert.match(app, /oaAsk\(e, to\)/);
});

test('the tap on a creature out of reach is said and keeps the aim, for an attack, an action and a feature', () => {
  assert.match(app, /!targetsFor\(S, e, \{ attack: mode\.id \}\)\.includes\(tapped\.id\)\) return (walkTap\(e, tapped, wasWalk\) \|\| )?refuseReach/);       // #1856: a melee attack offers the walk first, then says why
  assert.match(app, /!targetsFor\(S, e, \{ action: mode\.id \}\)\.includes\(tapped\.id\)\) return refuseReach/);
  assert.match(app, /!targetsFor\(S, e, \{ feature: mode\.id, mode: mode\.extra\?\.mode \}\)\.includes\(tapped\.id\)\) \{/);
  assert.match(app, /if \(far > 5\) hl\.range = reachEdge\(S, e, far\)/, 'the reach of a feature is drawn');
});

test('the d20 confirm is explained once on a device', () => {
  assert.match(app, /else if \(!dieTold\) \{ dieTold = true; try \{ prefs\.set\('hextable\.dieTold', true\)/);
  assert.match(W.DIE_HELP, /die is the confirm/);
});

test('an attack armed with a weapon that is gone is put down, said, not read from a record that is not there', () => {
  assert.match(app, /mode\.kind === 'attack' && !e\.attacks\?\.some\(\(x\) => x\.id === mode\.id\)\) \{[^}]*mode = MOVE; toast\(/);
});

test('a toast never takes the tap meant for the map under it', () => {
  assert.match(readFileSync(new URL('../style.css', import.meta.url), 'utf8'), /#toast \{[^}]*pointer-events: none/);
});

test('the first turn I run says once on a device what the die does; with the setting on, the sheet opens instead (#2020)', () => {
  assert.equal(W.TURN_HELP, 'Your turn: the die opens your sheet.');
  assert.match(app, /turnHomeNow\(\) !== 'sheet'\) return;/, 'by the die\'s own rule');
  assert.match(app, /prefs\.get\('hextable\.sheetOnTurn'\) === true/);
  assert.match(app, /else if \(!turnTold\) \{ turnTold = true; try \{ prefs\.set\('hextable\.turnTold', true\)/);
  assert.match(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /<input type="checkbox" id="set-turnsheet"> Open my sheet when my turn starts/, 'off by default: not checked in the page');
});

// #2247: a player is sent no attacks of a foe, so the question never came at a hosted table.
test('a player\'s own record of a foe warns too, only where the step leaves its reach', () => {
  const s = newGame({ seed: 4, grid: 'hex' });
  const ok = (a) => { const r = apply(s, a, DM); assert.equal(r.ok, true, r.error); };
  s.entities.fighter.owner = 'u1';
  ok({ type: 'place', actor: 'm1', to: { q: 4, r: -1, z: 0 } });
  ok({ type: 'place', actor: 'fighter', to: { q: 3, r: -1, z: 0 } });
  ok({ type: 'startEncounter', center: { q: 4, r: -1, z: 0 } });
  const v = view(s, { role: 'player', userId: 'u1' });
  assert.ok(v.entities.m1 && v.entities.m1.attacks === undefined && v.entities.m1.actions === undefined && v.entities.m1.maxHp === undefined, 'the player is sent no attacks');
  const e = v.entities.fighter, away = [e.pos, { q: 2, r: -1, z: 0 }], along = [e.pos, { q: 3, r: 0, z: 0 }];
  assert.deepEqual(provokers(v, e, away).map((o) => o.id), ['m1']);
  assert.deepEqual(provokers(v, e, along), [], 'a step that stays beside it');
  assert.deepEqual(provokers(v, { ...e, cond: { ...e.cond, disengaged: true } }, away), [], 'after Disengage');
  const spent = { ...v, entities: { ...v.entities, m1: { ...v.entities.m1, reactionUsed: true } } };
  assert.deepEqual(provokers(spent, e, away), [], 'a Reaction the screen is told is spent');
  const down = { ...v, entities: { ...v.entities, m1: { ...v.entities.m1, cond: { stunned: true } } } };
  assert.deepEqual(provokers(down, e, away), [], 'a foe seen to be Stunned');
  // Where the screen does hold the facts, they decide as before.
  const bare = structuredClone({ ...s, timeline: [] });
  bare.entities.m1.actions = []; bare.entities.m1.attacks = [];
  assert.deepEqual(provokers(bare, bare.entities.fighter, away), [], 'the DM\'s screen: a foe with no melee attack');
});

test('the health ring\'s tip waits while its creature is dying or dead (#2392)', () => {
  assert.equal(W.ringQuiet({ hp: 0 }), true);
  assert.equal(W.ringQuiet({ hp: 8, dead: true }), true);
  assert.equal(W.ringQuiet({ hp: 1 }), false);
  assert.equal(W.ringQuiet(null), false);
  assert.match(app, /theirs: \(e\) => playedByOther\(e\) \|\| ringQuiet\(e\)/);
});

test('a Long Rest is said as a toast on every screen; a Short Rest is not (#2392)', () => {
  assert.equal(W.restSaid({ type: 'rest' }, ['The party finishes a Long Rest.', 'good']), true);
  assert.equal(W.restSaid({ type: 'rest', short: true }, ['x']), false);
  assert.equal(W.restSaid({ type: 'rest' }, null), false);
  assert.match(app, /if \(restSaid\(ev, line\)\) toast\(line\[0\], true, 4500\);/);
});
