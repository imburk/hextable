// Which name labels keep their name where they would overlap (#1845, labels.js): who keeps it, the margin before a name returns, the order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepNames, numberOf, shortRect, shortNames, heroColours, HERO_COLOURS, ownHeroes, tierOf, meets, MARGIN, TIER, leadWords } from '../labels.js';

const at = (x, y = 0, w = 60, h = 14) => ({ x, y, w, h });
const it = (id, name, extra = {}) => ({ id, tier: TIER.rest, dist: 10, name, pill: null, named: true, pilled: true, ...extra });
const names = (items, opt) => [...keepNames(items, opt).names].sort();

test('names that do not touch are all kept', () => {
  assert.deepEqual(names([it('a', at(0)), it('b', at(100)), it('c', at(0, 40))]), ['a', 'b', 'c']);
});

test('two names over each other: the nearer to the eye keeps its name', () => {
  assert.deepEqual(names([it('far', at(0), { dist: 20 }), it('near', at(30), { dist: 8 })]), ['near']);
  assert.deepEqual(names([it('near', at(0), { dist: 8 }), it('far', at(30), { dist: 20 })]), ['near']);
});

test('the order of importance: marked, turn, selected, lit, the rest by distance, the dead last', () => {
  const hl = { marked: 'k', turn: 't', selected: 's', targets: ['l'], allies: ['m'] };
  assert.deepEqual(['k', 't', 's', 'l', 'm', 'x'].map((id) => tierOf(id, hl)), [0, 1, 2, 3, 3, 4]);
  assert.equal(tierOf('x', hl, true), TIER.dead);
  assert.equal(tierOf('t', { turn: 't', selected: 't' }), TIER.turn, 'a creature that is the turn and the selected is the turn');
  assert.equal(tierOf(7, { selected: '7' }), TIER.selected, 'ids are strings from players and numbers elsewhere');
  assert.equal(tierOf('x', {}), TIER.rest);
  assert.equal(tierOf('q', { asked: 'q' }), TIER.lit, '#2343: whom a question is about counts as an armed action\'s target');
  assert.equal(tierOf('x', { asked: null }), TIER.rest);
  const order = ['marked', 'turn', 'selected', 'lit', 'rest', 'dead'];
  for (let i = 0; i < order.length; i++) {
    // the more important one keeps its name even when it is the farthest from the eye
    const worse = order[i + 1]; if (!worse) continue;
    assert.deepEqual(names([it('hi', at(0), { tier: TIER[order[i]], dist: 99 }), it('lo', at(20), { tier: TIER[worse], dist: 1 })]), ['hi'], `${order[i]} beats ${worse}`);
  }
});

test('a name that was lost comes back only with a margin of room', () => {
  const lost = (gap) => names([it('a', at(0), { dist: 5 }), it('b', at(60 + gap), { dist: 9, named: false })]);
  assert.deepEqual(lost(0), ['a'], 'touching: no');
  assert.deepEqual(lost(MARGIN - 1), ['a'], 'just short of the margin: no');
  assert.deepEqual(lost(MARGIN), ['a', 'b'], 'with the margin: yes');
  // while a name that is kept needs no margin: it stays when the gap is a pixel
  assert.deepEqual(names([it('a', at(0), { dist: 5 }), it('b', at(61), { dist: 9, named: true })]), ['a', 'b']);
});

test('no flicker: a name that is kept is not taken by one a little nearer, only by one clearly nearer', () => {
  const two = (da, db) => names([it('a', at(0), { dist: da, named: true }), it('b', at(30), { dist: db, named: false })]);
  assert.deepEqual(two(10, 9), ['a'], 'b a little nearer: a stays');
  assert.deepEqual(two(10, 5), ['b'], 'b much nearer: b takes it');
  // and the one that lost it needs room to get it back: the same overlap next frame decides the same
  const first = names([it('a', at(0), { dist: 10, named: true }), it('b', at(30), { dist: 9, named: true })]);
  const next = names([it('a', at(0), { dist: 10, named: first.includes('a') }), it('b', at(30), { dist: 9, named: first.includes('b') })]);
  assert.deepEqual(next, first);
});

test('a heap of eight: no two kept names meet, and the marked one is kept', () => {
  const items = Array.from({ length: 8 }, (_, i) => it(`c${i}`, at(i * 12, (i % 3) * 3), { dist: 10 + i }));
  items[6].tier = TIER.marked;
  const kept = keepNames(items).names, rects = items.filter((x) => kept.has(x.id)).map((x) => x.name);
  assert.ok(kept.has('c6') && kept.size >= 1 && kept.size < 8);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.ok(!meets(rects[i], rects[j]), `${i} and ${j} meet`);
});

test('a label with no name rectangle (not measured, or nothing to draw) always keeps its name', () => {
  assert.deepEqual(names([it('a', null), it('b', at(0))]), ['a', 'b']);
});

test('a place pill gives way to any creature name, and comes back with a margin', () => {
  const pill = at(10, 20, 80, 14);
  assert.equal(keepNames([it('a', at(0, 0), { pill }), it('n', at(0, 18), { dist: 99 })]).pills.has('a'), false, 'a far creature\'s name is over the pill: the pill goes');
  assert.equal(keepNames([it('a', at(0, 0), { pill })]).pills.has('a'), true, 'on its own it stays (its own name never counts)');
  const lone = (gap, pilled) => keepNames([it('a', at(0, 0), { pill: at(0, 100, 80, 14), pilled }), it('n', at(0, 114 + gap), { dist: 1 })]).pills.has('a');
  assert.equal(lone(0, false), false); assert.equal(lone(MARGIN - 1, false), false); assert.equal(lone(MARGIN, false), true);
  assert.equal(lone(1, true), true, 'a pill that is drawn stays at a pixel');
  // the marked one's name is over the pill of another; the name that gave way draws nothing, so it does not count
  const covered = keepNames([it('a', at(200), { pill: at(0, 100, 80, 14) }), it('x', at(0, 100), { tier: TIER.marked }), it('y', at(10, 104), { dist: 1 })]);
  assert.equal(covered.names.has('y'), false); assert.equal(covered.pills.has('a'), false);
  const clear = keepNames([it('a', at(200), { pill: at(0, 100, 80, 14) }), it('y', at(10, 104), { dist: 1, name: at(10, 104), tier: TIER.rest }), it('x', at(10, 104), { tier: TIER.marked })]);
  assert.equal(clear.names.has('y'), false);
});

test('the input is not changed, and an empty list is fine', () => {
  const items = [it('a', at(0)), it('b', at(10))], copy = JSON.stringify(items);
  keepNames(items); assert.equal(JSON.stringify(items), copy);
  assert.equal(keepNames([]).names.size, 0);
});

test('#1851: a bar of a creature that has no name takes no name away; the name is drawn over it', () => {
  const bar = at(0, 20, 44, 6), r = keepNames([it('far', at(200), { dist: 20, bars: [bar] }), it('near', at(10, 14), { dist: 1 }), it('x', at(10, 14), { dist: 30 })]);
  assert.deepEqual([...r.names].sort(), ['far', 'near'], 'x loses to the name of near, not to bars');
  const lost = keepNames([it('a', at(0, 0), { dist: 1 }), it('b', at(0, 4), { dist: 2, bars: [bar] }), it('c', at(10, 14), { dist: 3 })]);
  assert.equal(lost.names.has('b'), false); assert.equal(lost.names.has('c'), true, 'the bar of b, whose name was lost, does not count');
  assert.ok(r.z.get('near') > r.z.get('x') || !r.z.has('x'), 'a name that is kept is over the others');
});

test('#1851: a bar counts against a name only when its label is drawn above it (its own name was kept first)', () => {
  const bar = at(0, 20, 44, 6);
  assert.deepEqual(names([it('a', at(200), { dist: 1, bars: [bar] }), it('b', at(10, 14), { dist: 9 })]), ['a'], 'a is nearer and kept: its bar is over the name of b');
  assert.deepEqual(names([it('a', at(200), { dist: 9, bars: [bar] }), it('b', at(10, 14), { dist: 1 })]), ['a', 'b'], 'b is the nearer: the bar of a is under it');
  const r = keepNames([it('a', at(200), { dist: 1 }), it('b', at(0), { dist: 5 }), it('c', at(0, 40), { dist: 9 })]);
  assert.ok(r.z.get('a') > r.z.get('b') && r.z.get('b') > r.z.get('c'), 'the more important is on top');
  assert.deepEqual([...keepNames([it('a', at(200), { dist: 1, bars: [bar] }), it('b', at(10, 14), { dist: 9, tier: TIER.lit })]).names].sort(), ['a', 'b'], 'a lit name wins over a bar');
  assert.deepEqual(names([it('b', at(10, 14), { bars: [at(10, 14, 20, 6)] })]), ['b'], 'its own parts never count');
});

test('#1851: marks with words and the height tag count against the names of every other creature, whatever the order', () => {
  const mark = at(0, 20, 50, 16);
  assert.deepEqual(names([it('a', at(200), { dist: 20, parts: [mark] }), it('b', at(10, 14), { dist: 1 })]), ['a'], 'a nearer name under the words of a far creature goes');
  assert.deepEqual(names([it('a', at(200), { dist: 20, parts: [mark] }), it('b', at(10, 14), { dist: 1, tier: TIER.lit })]), ['a', 'b'], 'a lit one stays');
  const gap = (g, named) => names([it('a', at(200), { parts: [at(0, 100, 40, 6)] }), it('b', at(0, 106 + g, 40, 14), { named })]);
  assert.deepEqual(gap(0, false), ['a'], 'a lost name needs the margin from a mark'); assert.deepEqual(gap(MARGIN, false), ['a', 'b']);
  assert.deepEqual(gap(1, true), ['a', 'b']);
});

test('#1851: "Following" gives way to a kept name and to the parts of another, not to its own label', () => {
  const f = at(0, 0, 50, 16), own = at(0, 16, 50, 14);
  const fol = (more) => [...keepNames([it('a', own, { follow: f }), ...more]).follows].filter((x) => x === 'a');
  assert.deepEqual(fol([]), ['a']);
  assert.deepEqual(fol([it('b', at(10, 4, 30, 14), { dist: 1 })]), [], 'a name over it: it goes');
  assert.deepEqual(fol([it('b', at(300), { bars: [at(20, 8, 44, 6)] })]), [], 'a bar over it: it goes');
  assert.deepEqual(fol([it('b', at(300, 300))]), ['a']);
});

test('#1978: a level pill gives way to the lead mark, a chip or a height tag of another creature, not to its own', () => {
  const plate = at(150, 40, 70, 16), mark = at(160, 44, 80, 16);
  const pillOf = (more, pilled = true) => keepNames([it('jed', at(150, 22), { tier: TIER.selected, pill: plate, pilled }), ...more]).pills.has('jed');
  assert.equal(pillOf([]), true, 'alone it stays');
  assert.equal(pillOf([it('zaarth', at(300, 300), { dist: 5, parts: [mark] })]), false, 'Zaarth\'s lead mark is under the selected creature\'s plate: the plate goes');
  assert.equal(pillOf([it('zaarth', at(300, 300), { dist: 5, parts: [at(300, 40, 80, 16)] })]), true, 'a mark that is clear of it: it stays');
  assert.equal(keepNames([it('jed', at(150, 22), { pill: plate, parts: [mark] })]).pills.has('jed'), true, 'its own parts never count');
  assert.equal(pillOf([it('zaarth', at(300, 300), { dist: 5, parts: [at(plate.x + plate.w + MARGIN - 1, 40, 40, 16)] })], false), false, 'a plate that was not drawn needs the margin');
  assert.equal(pillOf([it('zaarth', at(300, 300), { dist: 5, parts: [at(plate.x + plate.w + MARGIN, 40, 40, 16)] })], false), true, 'and has it');
  assert.equal(pillOf([it('zaarth', at(300, 300), { dist: 5, parts: [at(plate.x + plate.w + 1, 40, 40, 16)] })], true), true, 'a plate that is drawn stays at a pixel');
  const heap = (sel) => keepNames([it('zaarth', at(300, 300), { dist: 5, parts: [mark] }), it('jed', at(150, 22), { tier: sel, pill: plate })]);
  for (const t of [TIER.marked, TIER.turn, TIER.selected, TIER.lit, TIER.rest]) assert.equal(heap(t).pills.has('jed'), false, `whatever its tier (${t}), the plate goes and the mark does not`);
  assert.equal(heap(TIER.selected).pills.has('zaarth'), true, 'Zaarth has no plate to take away');
});

test('#1978: "Following" gives way to a pill that is drawn; a pill that gave way takes nothing', () => {
  const f = at(100, 40, 80, 16), own = at(100, 70, 50, 14), plate = at(120, 44, 70, 16);
  const fol = (more) => keepNames([it('a', own, { follow: f }), ...more]).follows.has('a');
  assert.equal(fol([it('b', at(300, 300), { dist: 1, pill: plate })]), false, 'the plate of another is over the mark: the mark goes');
  assert.equal(fol([it('b', at(300, 300), { dist: 1, pill: at(300, 300, 70, 16) })]), true, 'a plate that is clear of it');
  // a plate that gave way is not drawn and takes nothing from a mark: b's plate is under a's own mark here, so it goes, and a's follow mark stays
  const r = keepNames([it('a', own, { follow: f, parts: [at(110, 44, 40, 16)] }), it('b', at(300, 300), { dist: 1, pill: plate })]);
  assert.equal(r.pills.has('b'), false, 'the plate of b is under a\'s mark: it goes'); assert.equal(r.follows.has('a'), true, 'and so a\'s follow mark, which no plate is over, stays');
  const own1 = keepNames([it('a', own, { follow: f, pill: plate })]);
  assert.equal(own1.follows.has('a'), true, 'its own pill is not another creature\'s');
  const pad = (g, followed) => keepNames([it('a', own, { follow: f, followed }), it('b', at(300, 300), { dist: 1, pill: at(f.x + f.w + g, 40, 30, 16) })]).follows.has('a');
  assert.equal(pad(MARGIN - 1, false), false); assert.equal(pad(MARGIN, false), true); assert.equal(pad(1, true), true, 'a mark that is drawn needs no margin');
});

test('#1978: the crowd on a phone: the leader\'s mark shows whole, the followers\' marks are folded into it, and no mark lies under a plate that is drawn', () => {
  // Five heroes within two hexes. Zaarth leads (mark among his parts), the four others follow, Jed is selected and has a plate over Zaarth's mark.
  const row = (id, x, y, extra = {}) => it(id, at(x, y + 16, 50, 14), { dist: 10, follow: at(x - 10, y, 80, 16), ...extra });
  const heroes = [
    row('zaarth', 200, 300, { dist: 12, parts: [at(190, 300, 68, 16)], follow: null }),
    row('jed', 160, 300, { tier: TIER.selected, dist: 9, pill: at(165, 312, 90, 16) }),
    row('sanator', 120, 316), row('ventus', 170, 322), row('kagrul', 210, 330),
  ];
  const r = keepNames(heroes);
  assert.equal(r.pills.has('jed'), false, 'Jed\'s plate gives way to Zaarth\'s mark');
  const shown = heroes.filter((h) => r.follows.has(h.id) && h.follow).map((h) => h.follow);
  const marks = [...heroes.flatMap((h) => h.parts ?? []), ...shown], plates = heroes.filter((h) => h.pill && r.pills.has(h.id)).map((h) => h.pill);
  for (const m of marks) for (const p of plates) assert.ok(!meets(m, p), 'a mark that is drawn is under no plate that is drawn');
  for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) assert.ok(!meets(shown[i], shown[j]), 'and the marks that are drawn do not meet one another');
  assert.equal(r.follows.has('zaarth'), true, 'the leader has no follow mark to give way');
});

test('#1962: the lead mark of a label that lost its name says whose it is; a label that kept its name draws "Leading"', () => {
  assert.equal(leadWords('Zaarth', false), '★ Leading', 'the name is drawn under the mark: as before');
  assert.equal(leadWords('Zaarth', true), '★ Zaarth leads');
  assert.equal(leadWords('Wren (Brown Bear)', true), '★ Wren leads', 'a form in brackets is not the leader\'s name');
  assert.equal(leadWords('Sir Reginald Thornwood', true), '★ Sir leads', 'a long name is cut to its first word');
  assert.equal(leadWords('Aaaaaaaaaaaaaaaaaaaa', true), '★ Aaaaaaaaaaa… leads', 'and one word to 12 letters');
  assert.equal(leadWords('', true), '★ Leading', 'no name to say: the plain mark');
  // The rule in a heap: Jed (the selected one) keeps his name where Zaarth's mark is drawn; Zaarth loses his, so his mark must name him. The mark is a part, so it counts.
  const lead = at(100, 20, 40, 16), wide = at(100, 20, 90, 16);
  const heap = (mark) => keepNames([it('zaarth', at(100, 30), { dist: 5, parts: [mark] }), it('jed', at(110, 22), { tier: TIER.selected })]);
  assert.deepEqual([...heap(lead).names], ['jed'], 'Jed keeps the name over the mark; Zaarth keeps only his marks');
  assert.ok(meets(wide, at(110, 22)), 'the mark that names its leader is measured as its own box, and meets Jed\'s name as the short one did');
});

// #1858: a name whole on the screen.
import { shiftIn } from '../labels.js';
test('shiftIn: a label hanging over the left or right side is moved inward by what overhangs', () => {
  assert.equal(shiftIn(20, 100, 4, 386, 390), 34, 'left: its left edge is at -30, it goes to 4');
  assert.equal(shiftIn(370, 100, 4, 386, 390), -34, 'right: its right edge is at 420, it goes to 386');
  assert.equal(shiftIn(200, 100, 4, 386, 390), 0, 'a label inside is not moved');
});
test('shiftIn: the TV margin counts: inside the margin is cut', () => {
  assert.equal(shiftIn(60, 100, 30, 360, 390), 20, 'its left edge at 10 is inside a margin of 30');
});
test('shiftIn: wider than the room, the name starts at the left side', () => {
  assert.equal(shiftIn(100, 500, 4, 386, 390), 4 - (100 - 250));
});
test('shiftIn: a creature off the screen leaves its label alone, and the move fades out so that nothing jumps', () => {
  assert.equal(shiftIn(-300, 100, 4, 386, 390), 0);
  assert.equal(shiftIn(700, 100, 4, 386, 390), 0);
  let last = shiftIn(0, 100, 4, 386, 390);
  for (let x = -1; x >= -100; x--) { const d = shiftIn(x, 100, 4, 386, 390); assert.ok(Math.abs(d - last) <= 2, `at ${x}: ${last} then ${d}`); assert.ok(d >= 0); last = d; }
  assert.equal(last, 0);
});
test('shiftIn: the same input gives the same move, and a move is continuous as the camera turns', () => {
  let prev = shiftIn(-50, 80, 4, 386, 390);
  for (let x = -49; x <= 440; x++) { const d = shiftIn(x, 80, 4, 386, 390); assert.ok(Math.abs(d - prev) <= 2.5, `jump at ${x}`); prev = d; }
});

// #2022 (adventure-places.md, Decision 5): a module's mark on the DM's map ranks below every name and pill. It gives way to a name, a pill and a label's parts, and takes nothing from any of them.
test('a place mark gives way to a name, a pill and a label\'s parts, and takes nothing away', () => {
  const r = (x, y, w = 40, h = 14) => ({ x, y, w, h });
  const goblin = { id: 'g', tier: TIER.rest, dist: 10, name: r(100, 100), pill: r(100, 118), parts: [r(100, 140, 20, 10)], bars: [] };
  const over = { id: 'mark:a', mark: true, tier: TIER.mark, dist: 0, name: r(110, 104, 30, 20) };
  const onPill = { id: 'mark:b', mark: true, tier: TIER.mark, dist: 0, name: r(105, 120, 30, 10) };
  const onPart = { id: 'mark:c', mark: true, tier: TIER.mark, dist: 0, name: r(102, 141, 10, 6) };
  const clear = { id: 'mark:d', mark: true, tier: TIER.mark, dist: 0, name: r(400, 400, 30, 20) };
  const k = keepNames([goblin, over, onPill, onPart, clear]);
  assert.ok(k.names.has('g') && k.pills.has('g'), 'the creature keeps its name and its pill');
  assert.deepEqual([...k.marks], ['mark:d'], 'only the mark clear of every label is drawn');
  assert.ok(!k.names.has('mark:a') && !k.z.has('mark:a'), 'a mark is no name');
  assert.ok(TIER.mark > TIER.dead, 'below the dead too');
  assert.deepEqual(keepNames([goblin]).names, k.names, 'the marks change nothing of the names');
});

// ---------- #2446: the number alone, where the whole name has no room ----------
const numbered = (id, x, n, extra = {}) => ({ ...it(id, at(x), extra), short: shortRect(at(x), n) });

test('#2446: the short form is the number at the end of the name, and there is none without one', () => {
  assert.equal(numberOf('Goblin Warrior 2'), '2');
  assert.equal(numberOf('Skeleton 12'), '12');
  for (const n of ['Brenna', 'Wolf2', 'Heap 3 of the long names', 'Hooded stranger', '', null, undefined, '7']) assert.equal(numberOf(n), null, String(n));
  assert.equal(shortRect(at(0), null), null);
  assert.equal(shortRect(null, '2'), null);
  const r = shortRect(at(100, 20, 60, 14), '2');
  assert.deepEqual([r.y, r.h, r.x + r.w / 2], [20, 14, 130], 'on the name\'s own line, in its middle');
  assert.ok(r.w < 20 && shortRect(at(0), '12').w > r.w && shortRect(at(0, 0, 8, 14), '2').w === 8, 'no wider than the name');
});

test('#2446: two goblins side by side: one keeps its name, the other shows its number', () => {
  const r = keepNames([numbered('g1', 0, '1', { dist: 8 }), numbered('g2', 45, '2', { dist: 9 })]);
  assert.deepEqual([[...r.names], [...r.shorts]], [['g1'], ['g2']]);
  assert.ok(r.z.get('g1') > r.z.get('g2'), 'the whole name is over the number');
});

test('#2446: a number that has no room either, and a name with none, are left as before', () => {
  const r = keepNames([numbered('g1', 0, '1', { dist: 8 }), numbered('g2', 10, '2', { dist: 9 }), it('jed', at(12), { dist: 10 })]);
  assert.deepEqual([[...r.names], [...r.shorts]], [['g1'], []]);
  assert.ok(!r.z.has('g2'));
});

test('#2446: a number never takes a whole name\'s place, and numbers do not lie over each other', () => {
  // `far` comes last and has room for its whole name: the number of `mid`, which comes before it, does not take that.
  const r = keepNames([numbered('near', 0, '1', { dist: 1 }), numbered('mid', 45, '2', { dist: 2 }), it('far', at(82), { dist: 3 })]);
  assert.deepEqual([[...r.names].sort(), [...r.shorts]], [['far', 'near'], []]);
  const heap = keepNames([numbered('a', 0, '1', { dist: 1 }), numbered('b', 45, '2', { dist: 2 }), numbered('c', 46, '3', { dist: 3 })]);
  assert.deepEqual([...heap.shorts], ['b']);
});

test('#2446: a number gives way to another\'s words and bar, and comes back only with the margin', () => {
  const words = { x: 60, y: 0, w: 30, h: 14 }, g1 = numbered('g1', 0, '1', { dist: 1 });
  assert.equal(keepNames([g1, numbered('g2', 45, '2'), it('x', at(400), { parts: [words] })]).shorts.has('g2'), false);
  const short = shortRect(at(45), '2'), next = short.x + short.w;
  const with_ = (gap, shorted) => keepNames([g1, numbered('g2', 45, '2', { shorted }), it('x', at(400), { parts: [at(next + gap, 0, 10, 14)] })]).shorts.has('g2');
  assert.deepEqual([with_(MARGIN - 1, false), with_(MARGIN, false), with_(1, true)], [false, true, true]);
});

test('#2446: a label showing its number keeps it against one only a little nearer', () => {
  const two = (da, db) => [...keepNames([it('top', at(0), { tier: TIER.turn }), numbered('a', 45, '1', { dist: da, named: false, shorted: true }), numbered('b', 46, '2', { dist: db, named: false })]).shorts];
  assert.deepEqual(two(10, 9), ['a']);
  assert.deepEqual(two(10, 5), ['b']);
});

test('#2446: a creature\'s own number does not take its own level pill', () => {
  const pill = at(68, 16, 40, 14);       // right under g2's number, clear of g1's name
  assert.equal(keepNames([it('g1', at(0), { dist: 1 }), numbered('g2', 45, '2', { pill, pilled: false })]).pills.has('g2'), true);
});

// ---------- heroes apart (#2450) ----------
const pc = (id, name, extra = {}) => [id, { id, name, side: 'party', kind: 'pc', ...extra }];
const table = (...list) => ({ entities: Object.fromEntries(list) });

test('a hero\'s short form is the first word of its name, and two heroes never show the same', () => {
  const S = table(pc('a', 'Ana Brightwater'), pc('b', 'Bram Stone'), pc('c', 'bram the Small'), pc('d', 'Moss'), pc('e', 'Moss Reed'),
    ['g', { id: 'g', name: 'Goblin Warrior 2', side: 'foe', kind: 'monster' }], ['w', { id: 'w', name: 'Old Wolf', side: 'party', kind: 'npc' }]);
  assert.deepEqual([...shortNames(S)], [['a', 'Ana']], 'shared first words give none; foes and companions are not heroes');
  S.away = { f: { node: 'n', record: { name: 'Ana Vell', side: 'party', kind: 'pc' } } };
  assert.equal(shortNames(S).size, 0, 'a hero kept elsewhere counts');
});

test('a word\'s short rectangle is as wide as it was measured, no wider than the name', () => {
  assert.deepEqual(shortRect(at(100, 20, 60, 14), 'Ana', 24), { x: 118, y: 20, w: 24, h: 14 });
  assert.equal(shortRect(at(0, 0, 20, 14), 'Maximiliana', 90).w, 20);
});

test('each hero has a colour of its own, which a hero who joins later does not change', () => {
  const S = table(pc('fighter', 'Brenna'), pc('wizard', 'Tavin'), pc('pc12', 'Ana'));
  const before = heroColours(S);
  assert.equal(new Set(before.values()).size, 3);
  assert.equal(new Set(HERO_COLOURS).size, HERO_COLOURS.length);
  S.entities = Object.fromEntries([pc('pc100', 'Zed'), pc('pc13', 'Moss'), ...Object.entries(S.entities)]);
  const after = heroColours(S);
  for (const [id, hue] of before) assert.equal(after.get(id), hue, id);
  assert.equal(new Set(after.values()).size, 5);
});

test('a player\'s own hero is marked among others, never for the DM or where every hero is theirs, and keeps its name over another\'s', () => {
  const S = table(pc('a', 'Ana'), pc('b', 'Bram'));
  assert.deepEqual(ownHeroes(S, { mine: (e) => e.id === 'b' }), ['b']);
  assert.deepEqual(ownHeroes(S, { dm: true, mine: () => true }), []);
  assert.deepEqual(ownHeroes(S, { mine: () => true }), []);
  const hl = { own: ['b'] };
  assert.equal(tierOf('b', hl), TIER.yours);
  assert.ok(TIER.yours > TIER.selected && TIER.yours < TIER.lit);
  assert.equal(tierOf('b', hl, true), TIER.dead);
  assert.deepEqual(names([it('a', at(0), { tier: tierOf('a', hl), dist: 1 }), it('b', at(5), { tier: tierOf('b', hl), dist: 9 })]), ['b']);
});
