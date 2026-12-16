// #1856: a melee attack is armed and a foe cannot be struck from here: which hex the walk goes to, and the words. Pure: the page's engine answers are lent as plain functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { whyNot, rearmStep, chooseWalk, orderByWalk, keyOrder, walkOfferWords, noWalkWords, shownWords, markWalkWords, walkAsk } from '../walkup.js';

const opt = (q, r, cost, canStop = true) => [`${q},${r},0`, { cost, canStop, h: { q, r, z: 0 } }];
const never = () => 'There is a wall between Sanator and Animated Flying Sword 2.';

test('whyNot: out of reach, a wall between, or something a walk does not mend', () => {
  assert.equal(whyNot({ why: 'Greataxe reaches 5 ft', feet: 20, reach: 5 }), 'far');
  assert.equal(whyNot({ why: 'There is a wall between Sanator and Sword.', feet: 5, reach: 5 }), 'wall');
  assert.equal(whyNot({ why: 'No attacks left.', feet: 5, reach: 5 }), 'other');
});

test('a Large foe whose body touches the hero, with a wall between, is "a wall is between", not "out of reach"', () => {
  // Measured middle to middle a Large foe beside the hero is 10 ft away; the engine's own words come first, and the page measures body to body besides.
  assert.equal(whyNot({ why: 'There is a wall between Sanator and Ogre 1.', feet: 10, reach: 5 }), 'wall');
  assert.equal(whyNot({ why: 'There is a wall between Sanator and Ogre 1.', feet: 5, reach: 5 }), 'wall');
  assert.equal(whyNot({ why: 'Ogre 1 is out of reach.', feet: 10, reach: 5 }), 'far');
  assert.equal(walkOfferWords({ foe: 'Ogre 1', kind: whyNot({ why: 'There is a wall between A and Ogre 1.', feet: 10, reach: 5 }), feet: 10, cost: 10 }), 'Ogre 1: a wall is between. Walk 10 ft to reach it');
});

test('the walk sent is armed again only when it is done: an unrelated update first, then the echo', () => {
  const w = { at: 1000, from: { q: 0, r: 0, z: 0 }, hex: { q: 2, r: 0, z: 0 }, sel: 'wen', turn: '1:1:0', modeSeq: 4 };
  const v = (o = {}) => ({ now: 2000, hero: { pos: { q: 0, r: 0, z: 0 } }, sel: 'wen', turn: '1:1:0', modeSeq: 4, pending: false, refused: false, canStrike: false, ...o });
  assert.equal(rearmStep(w, v()), 'wait', 'an update that is not the walk\'s own: the hero has not moved, so it waits');
  assert.equal(rearmStep(w, v({ now: 3000 })), 'wait', 'and again');
  assert.equal(rearmStep(w, v({ hero: { pos: { q: 2, r: 0, z: 0 } }, canStrike: true })), 'arm', 'the echo: the hero stands on the hex');
});

test('a refusal, a walk stopped short, a question on the way, the player arming something else', () => {
  const w = { at: 1000, from: { q: 0, r: 0 }, hex: { q: 2, r: 0 }, sel: 'wen', turn: 't', modeSeq: 4 };
  const v = (o = {}) => ({ now: 2000, hero: { pos: { q: 0, r: 0 } }, sel: 'wen', turn: 't', modeSeq: 4, pending: false, refused: false, canStrike: false, ...o });
  assert.equal(rearmStep(w, v({ refused: true })), 'drop', 'a refused move is put away at once');
  assert.equal(rearmStep(w, v({ hero: { pos: { q: 1, r: 0 } }, canStrike: false })), 'drop', 'stopped short with the foe out of reach: not armed');
  assert.equal(rearmStep(w, v({ hero: { pos: { q: 1, r: 0 } }, canStrike: true })), 'arm', 'stopped elsewhere where the foe can be struck: armed');
  assert.equal(rearmStep(w, v({ hero: { pos: { q: 1, r: 0 } }, pending: true })), 'wait', 'a question (an Opportunity Attack) on the way: it waits for the answer');
  assert.equal(rearmStep(w, v({ pending: true })), 'wait');
  assert.equal(rearmStep(w, v({ modeSeq: 5 })), 'drop', 'the player armed something else meanwhile');
  assert.equal(rearmStep(w, v({ sel: 'pip' })), 'drop', 'another hero was selected');
  assert.equal(rearmStep(w, v({ turn: 'u' })), 'drop', 'the turn moved on');
  assert.equal(rearmStep(w, v({ hero: null })), 'drop', 'the hero is gone');
  assert.equal(rearmStep(w, v({ now: 1000 + 31000 })), 'drop', 'the time is up');
});

test('a wall between: the cheapest hex the engine would strike from, and only those near the foe are asked', () => {
  const asked = [];
  const options = [opt(0, 0, 0), opt(1, 0, 5), opt(2, 0, 10), opt(3, 0, 15), opt(4, 0, 20), opt(5, 0, 25, false)];
  const near = (h) => h.q >= 3;
  const probe = (h) => { asked.push(h.q); return h.q >= 4 ? '' : never(); };
  const r = chooseWalk({ options, near, probe });
  assert.equal(r.ok, true);
  assert.deepEqual(r.hex, { q: 4, r: 0, z: 0 });
  assert.equal(r.cost, 20);
  assert.deepEqual(asked, [3, 4], 'the cheap question comes first: the hexes far from the foe are never put to the engine, and it stops at the first that goes through');
});

test('out of reach and no way this turn: nothing is offered, and the words say so plainly', () => {
  const r = chooseWalk({ options: [opt(0, 0, 0), opt(1, 0, 5), opt(2, 0, 10)], near: () => false, probe: () => '' });
  assert.equal(r.ok, false);
  assert.equal(r.gaveUp, false);
  assert.equal(noWalkWords('Animated Flying Sword 2', 'far'), 'Animated Flying Sword 2 cannot be reached this turn');
  assert.equal(noWalkWords('Animated Flying Sword 2', 'wall'), 'Animated Flying Sword 2 cannot be reached this turn');
  assert.equal(noWalkWords('Goblin', 'other'), null, 'a refusal a walk does not mend keeps the engine\'s own words');
  const every = chooseWalk({ options: [opt(1, 0, 5), opt(2, 0, 10)], near: () => true, probe: never });
  assert.equal(every.ok, false, 'the engine refuses from every hex');
});

test('a hex that cannot be stopped on, and the hex the hero stands on, are not candidates', () => {
  const r = chooseWalk({ options: [opt(0, 0, 0), opt(1, 0, 5, false), opt(2, 0, 10)], near: () => true, probe: () => '' });
  assert.equal(r.hex.q, 2);
});

test('a tie: of the hexes that cost the same, one that leaves no foe\'s reach; else the first by key', () => {
  const options = [opt(2, 1, 10), opt(2, 0, 10), opt(2, 2, 10), opt(3, 0, 15)];
  const provokes = (h) => (h.r === 0 ? ['Orc 1'] : h.r === 1 ? ['Orc 1', 'Orc 2'] : []);
  const r = chooseWalk({ options, near: () => true, probe: () => '', provokes });
  assert.deepEqual(r.hex, { q: 2, r: 2, z: 0 });
  assert.deepEqual(r.provokers, []);
  const all = chooseWalk({ options: [opt(2, 1, 10), opt(2, 0, 10)], near: () => true, probe: () => '', provokes: (h) => (h.r === 1 ? ['Orc 1', 'Orc 2'] : ['Orc 1']) });
  assert.deepEqual(all.hex, { q: 2, r: 0, z: 0 }, 'fewest Opportunity Attacks');
  const again = chooseWalk({ options: [opt(2, 0, 10), opt(2, 1, 10)].reverse(), near: () => true, probe: () => '' });
  assert.deepEqual(again.hex, { q: 2, r: 0, z: 0 }, 'the same whoever asks');
  const dear = chooseWalk({ options: [opt(2, 0, 10), opt(3, 0, 15)], near: () => true, probe: () => '', provokes: (h) => (h.q === 2 ? ['Orc 1'] : []) });
  assert.equal(dear.cost, 10, 'cost comes first: a dearer hex that avoids the Opportunity Attack is not preferred');
});

test('an Opportunity Attack on the way is said as a move says it', () => {
  const r = chooseWalk({ options: [opt(2, 0, 10)], near: () => true, probe: () => '', provokes: () => ['Orc 1'] });
  assert.deepEqual(r.provokers, ['Orc 1']);
  assert.match(walkAsk(r.provokers), /^Leaving Orc 1's reach can draw an Opportunity Attack\. Tap again to go anyway, or Disengage first$/);
  assert.equal(walkAsk([]), '');
  assert.match(shownWords({ foe: 'Orc 2', cost: 10, ask: walkAsk(['Orc 1']) }), /^Orc 2: walk 10 ft to the lit hex\. Leaving Orc 1's reach/);
});

test('the search stops: after the cap of asks, or the time, with no hex found it says it gave up (the old words stand)', () => {
  let n = 0;
  const options = Array.from({ length: 40 }, (_, i) => opt(i + 1, 0, 5 * (i + 1)));
  const r = chooseWalk({ options, near: () => true, probe: () => { n++; return never(); }, maxProbes: 6 });
  assert.equal(n, 6);
  assert.deepEqual([r.ok, r.gaveUp], [false, true]);
  let t = 0, m = 0;
  const late = chooseWalk({ options, near: () => true, probe: () => { m++; return never(); }, now: () => t++, until: 3 });
  assert.ok(m <= 4 && late.gaveUp && late.timedOut && !r.timedOut, 'the clock cutting it short is told apart from the cap of asks');
});

test('the words: the foe and the walk, the path shown, and what V does', () => {
  assert.equal(walkOfferWords({ foe: 'Animated Flying Sword 2', kind: 'wall', feet: 5, cost: 15 }), 'Animated Flying Sword 2: a wall is between. Walk 15 ft to reach it');
  assert.equal(walkOfferWords({ foe: 'Orc 1', kind: 'far', feet: 30, cost: 25 }), 'Orc 1: 30 ft away, out of reach. Walk 25 ft to reach it');
  assert.match(walkOfferWords({ foe: 'Orc 1', kind: 'far', feet: 30, cost: 25, more: true }), /Walk 25 ft to reach it\. V marks the next foe$/);
  assert.equal(shownWords({ foe: 'Orc 1', cost: 25 }), 'Orc 1: walk 25 ft to the lit hex. Tap again, or press Walk, to go. Then tap it to strike');
  assert.equal(markWalkWords({ name: 'Orc 1', feet: 30, plan: { ok: true, cost: 25 }, kind: 'far' }), 'Marked: Orc 1, 30 ft. Enter shows the walk (25 ft), Enter again walks');
  assert.match(markWalkWords({ name: 'Orc 1', feet: 90, plan: { ok: false }, kind: 'far' }), /^Marked: Orc 1, 90 ft\. Orc 1 cannot be reached this turn/);
});

test('V and C: the foes that can be struck, then those that can be walked to (cheapest first), then the rest', () => {
  const foes = [{ id: 'a', feet: 5 }, { id: 'b', feet: 10 }, { id: 'c', feet: 15 }, { id: 'd', feet: 20 }, { id: 'e', feet: 25 }];
  const plans = new Map([['b', { ok: true, cost: 20 }], ['c', { ok: true, cost: 10 }], ['d', { ok: false }]]);
  assert.deepEqual(keyOrder({ lit: ['a'], foes, plans }), ['a', 'c', 'b', 'd', 'e']);
  assert.deepEqual(keyOrder({ lit: [], foes: foes.slice(1), plans: new Map() }), ['b', 'c', 'd', 'e']);
  assert.deepEqual(orderByWalk([{ id: 'x', plan: { ok: true, cost: 10 }, feet: 20 }, { id: 'y', plan: { ok: true, cost: 10 }, feet: 5 }, { id: 'z', plan: { ok: false }, feet: 1 }]), ['y', 'x']);
});

test('the search has one budget, V keeps its order, a refused move puts the re-arming away (read in app.js)', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /until: m\.until/, 'every plan of a refresh is cut by the one deadline');
  assert.doesNotMatch(app, /until: performance\.now\(\) \+/);
  assert.match(app, /m\.keys = \{ k, order \}/, 'the key order is worked out once for a state of the table');
  assert.match(app, /walkRearm = null; lastMove = null; \};/, 'T.on.error puts it away');
  assert.match(app, /if \(walkShow && walkShow\.foe !== id\) walkShow = null/, 'V moving the mark puts the shown walk away');
  assert.match(app, /walkOffer\(e, \[\], marked\)/, 'a marked foe is the offer\'s foe');
});

test('app.js reads the choice from walkup.js, probes on a copy of the state, and has the walk never strike', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /from '\.\/walkup\.js'/);
  assert.match(app, /chooseWalk\(\{ options: m\.opts/, 'the engine\'s own move options (the preview\'s) are the candidates');
  assert.match(app, /act\(\{ type: 'move', actor: e\.id, to: w\.hex \}\)/);
  assert.doesNotMatch(app.slice(app.indexOf('function walkGo'), app.indexOf('function rearmWalk')), /type: 'attack'/, 'the walk sends a move and no attack');
  assert.match(app, /if \(walkShow && \(walkShow\.mode !== mode \|\| walkShow\.stamp !== stamp/, 'a shown walk is put away when the state or the aim changes');
});

// ---------- #1869: the walk to a clear aim shares this module's choice and the one place that arms again ----------
test('chooseWalk stops at a budget of calls as at a clock, and a search that ran out is not "none"', () => {
  const options = new Map([opt(1, 0, 5), opt(2, 0, 10), opt(3, 0, 15)]);
  let spent = 0;
  const r = chooseWalk({ options, near: () => true, probe: () => { spent += 4; return 'no'; }, spent: () => spent, budget: 8, maxProbes: Infinity });
  assert.deepEqual([r.ok, r.gaveUp, r.probes], [false, true, 2], 'two places asked, then the budget is spent');
  spent = 0;
  const done = chooseWalk({ options, near: () => true, probe: () => { spent += 1; return 'no'; }, spent: () => spent, budget: 8, maxProbes: Infinity });
  assert.deepEqual([done.ok, done.gaveUp, done.probes], [false, false, 3], 'all asked within the budget: none');
  const first = chooseWalk({ options, near: () => true, probe: (h) => (h.q === 2 ? '' : 'no'), maxProbes: Infinity });
  assert.deepEqual([first.ok, first.cost], [true, 10], 'the cheapest place that does');
});

test('an aimed spell\'s walk is armed again by the same step: waits for the echo, aims on arrival, drops when stopped short', () => {
  const w = { at: 1000, from: { q: 0, r: 0, z: 0 }, hex: { q: 2, r: 0, z: 0 }, sel: 'wen', turn: '1:1:0', modeSeq: 4 };
  const v = (o = {}) => ({ now: 2000, hero: { pos: { q: 0, r: 0, z: 0 } }, sel: 'wen', turn: '1:1:0', modeSeq: 4, pending: false, refused: false, canStrike: false, ...o });
  assert.equal(rearmStep(w, v()), 'wait', 'an update that is not the walk\'s own');
  assert.equal(rearmStep(w, v({ hero: { pos: { q: 2, r: 0, z: 0 } } })), 'arm', 'the echo: the caster stands on the hex');
  assert.equal(rearmStep(w, v({ hero: { pos: { q: 1, r: 0, z: 0 } } })), 'drop', 'stopped short: the spell is not aimed at a hex that was for another place');
  assert.equal(rearmStep(w, v({ hero: { pos: { q: 1, r: 0, z: 0 } }, pending: true })), 'wait', 'an Opportunity Attack is asked as for any move');
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.equal([...src.matchAll(/rearmStep\(/g)].length, 1, 'one place decides, for the attack and for the aim');
  assert.equal([...src.matchAll(/walkRearm = \{/g)].length, 1, 'one place makes the re-arming');
  assert.equal([...src.matchAll(/walkShow = \{/g)].length, 2, 'the walk shown is one slot: the foe\'s and the aim\'s');
  const tap = src.slice(src.indexOf('function aimWalkTap('), src.indexOf('// Highlights and the hint for an action being aimed.'));
  assert.match(tap, /walkGo\(e, was\)/, 'the second press goes by the walk\'s own send');
  assert.ok(tap.indexOf('walkNow?.stamp !== stamp') > 0 && tap.indexOf('walkNow?.stamp !== stamp') < tap.indexOf('walkGo(e, was)'), 'a press on a bar drawn for an older state never walks (review of #1869)');
  assert.match(src, /function aimTap\(hex\) \{\n  if \(walkRearm\?\.aim\) walkRearm = null;/, 'the player\'s own aim, made while the walk is on its way, stands');
  assert.doesNotMatch(tap.slice(0, tap.indexOf('walkShow = {')), /type: 'cast'|confirmDie|mode\.aim =/, 'pressing never casts nor aims before the walk is done');
  const arm = src.slice(src.indexOf('function rearmWalk()'), src.indexOf('// #1837: an armed spell with no creature lit'));
  assert.ok(arm.indexOf('rearmStep(w') < arm.indexOf('w.mode.aim = '), 'the aim is set only after the step says arm');
});
