// #1820 (playtest 14 Dec items 9 and 19, 13 Dec ana21, ben2, ben6): what a tap on the map does. The picking rule is pure (tilepick.js `floorOfFriend`); the app's own wiring is read as text, as tapfeedback.test.js does,
// and the browser passes (scripts/smoke/armed.mjs, drawer.mjs, timeline.mjs) drive it on a screen of 1280x800 and one of 390x844 with touch.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { floorOfFriend } from '../tilepick.js';
import { TAP_WORDS, playingTapWords } from '../hints.js';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'taps1820-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { onLevelShown } = await imp('floors.js');
const { blockerFor } = await imp('objectstate.js');
const { newMap } = await imp('shared/map.js');
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// ---------- item 1: the picture of a friend over a hex that is not its own ----------
const probe = (o = {}) => ({ own: () => false, filled: () => false, canStop: () => true, ...o });
const G = { q: 3, r: 1, z: 0 };
test('a tap on a friend\'s picture whose floor hex is empty and in reach goes to the floor', () => {
  assert.deepEqual(floorOfFriend(G, probe()), G);
});
test('a tap on the hex the friend stands on, or its lower body (the floor under it is the friend\'s own cell), selects the friend', () => {
  assert.equal(floorOfFriend(G, probe({ own: (h) => h.q === 3 && h.r === 1 })), null);
});
test('a floor hex another creature fills (a friend, the hero itself) is no floor: the friend in front is the tap', () => {
  assert.equal(floorOfFriend(G, probe({ filled: () => true })), null);
});
test('a floor hex out of reach of a move (a tree, water, off the hero\'s turn) is no floor: the friend is the tap', () => {
  assert.equal(floorOfFriend(G, probe({ canStop: () => false })), null);
});
test('no ground under the ray is no floor; the three questions are asked of the ground hex alone and in order', () => {
  assert.equal(floorOfFriend(null, probe()), null);
  const seen = [];
  floorOfFriend(G, { own: (h) => { seen.push(['own', h]); return false; }, filled: (h) => { seen.push(['filled', h]); return true; }, canStop: () => { seen.push(['canStop']); return true; } });
  assert.deepEqual(seen, [['own', G], ['filled', G]], 'the reach is worked out only when the cheaper questions have not already said no');
});
test('the app asks the engine\'s reach for the ground hex, with the creatures the screen holds, and counts the mover\'s own space as full', () => {
  const a = src('app.js');
  assert.match(a, /function floorProbe\(e, tapped\) \{/);
  assert.match(a, /filled: \(h\) => Object\.values\(S\.entities\)\.some\(\(o\) => o\.pos && !o\.dead && !o\.melded && \(o\.pos\.z \?\? 0\) === \(h\.z \?\? 0\) && within\(o, h\)\)/);
  assert.match(a, /reach \?\?= moveOptions\(previewState\(S, e\), e\)/);
  assert.match(a, /\? floorOfFriend\(hit\.ground, floorProbe\(e, tapped\)\) : null/);
  assert.match(a, /if \(tapped\?\.id === selId && !\(mode\.kind === 'move' && !S\.encounter && headOverFloor\(hit\.at, R\.bodyOf\(selId\), raw0\.named, selId\)\)\) hit\.ground = null;/, '#1741 stays (#1913 lets the head and shoulders go to the floor behind them): a tap on the selected hero\'s own body is a tap on the hero');
});

// ---------- item 2: a tap speaks only of the level it was made on ----------
test('a cellar door across the line of a tap on the grass above it is not the answer; the same door is, to a tap in the cellar', () => {
  const map = newMap({ id: 'm', name: 'M', starts: [{ q: 0, r: 0 }], levels: [
    { id: 'ground', name: 'Yard', z: 0, tiles: { '0,0': { t: 'grass' }, '1,0': { t: 'grass' }, '2,0': { t: 'grass' } } },
    { id: 'cellar', name: 'Cellar', z: -30, tiles: { '0,0': { t: 'stone' }, '1,0': { t: 'stone' }, '2,0': { t: 'stone' } } }],
  objects: [{ id: 'cell', def: 'door-wooden', level: 'cellar', at: { q: 0, r: 0 }, edge: 0, state: 'locked', name: 'Cell door 1' }] });
  const e = { id: 'h', pos: { q: 0, r: 0, z: 0 } }, S = { map, entities: { h: e } };
  assert.equal(blockerFor(S, e, { q: 1, r: 0, z: 0 })?.id, 'cell', 'unfiltered, the tap on the grass is answered about the cellar door (the bug)');
  assert.equal(blockerFor(onLevelShown(S, e, { q: 1, r: 0, z: 0 }), e, { q: 1, r: 0, z: 0 }), null);
  const below = { id: 'g', pos: { q: 0, r: 0, z: -30 } };
  assert.equal(blockerFor(onLevelShown(S, below, { q: 1, r: 0, z: -30 }), below, { q: 1, r: 0, z: -30 })?.id, 'cell');
  assert.equal(onLevelShown({ map: { ...map, levels: [map.levels[0]] }, entities: {} }, e, { q: 1, r: 0, z: 0 }).map.objects.length, 1, 'a map of one level is left as it is');
  assert.match(src('app.js'), /blockerFor\(onLevelShown\(S, e, hex\), e, hex\)/);
});

// ---------- item 3 (the client's half): the engine's reasons are shown, the richer words of a door stay ----------
test('the table shows the engine\'s "Can\'t get there." with its reason, and a door or gate in the way keeps its richer words', () => {
  const a = src('app.js');
  const m = a.match(/else if \((\/\^Can't get there[^\n]*?\.test\(msg\)) && lastMove/);
  assert.ok(m, 'the error handler tests the refusal by its start');
  const re = eval(m[1].replace(/\.test\(msg\)$/, ''));
  for (const ok of ["Can't get there.", "Can't get there. A wall is in the way.", "Can't get there. The wooden door is in the way.", "Can't get there. A wall and a door are in the way."]) assert.ok(re.test(ok), ok);
  for (const no of ["Can't get there. Nobody can stand there.", "Can't get there. There is no way up to that level.", "Can't get there. A creature is in that space.", "Too far. Brenna has 30 ft of movement left."]) assert.ok(!re.test(no), no);
});

// ---------- item 4: no tap goes unanswered ----------
test('the renderer reports a tap that met nothing as { none: true }, and the app says so', () => {
  const r = src('render-three.js');
  // #1881: both ways a tap arrives (a pointer lift and the dimmed map's) now report through the one `#tapped`, which says it once.
  assert.equal((r.match(/\{ none: true, hex: null, id: null, along: \[\], \.\.\.more, pointer/g) ?? []).length, 1);
  assert.equal((r.match(/this\.#tapped\(p, /g) ?? []).length, 2, 'both ways a tap arrives (a pointer lift and the dimmed map\'s)');
  assert.doesNotMatch(r, /if \(hit\) this\.onTap/);
  assert.match(src('app.js'), /if \(raw\.none\) return mode\.kind === 'move' && UC\.tap\(raw0, raw, null\) \? undefined : toast\(TAP_WORDS\.void, true\);/);       // #1992: a drawn object under the finger opens its card first
  assert.match(src('renderer.js'), /\{ none: true, hex: null, id: null, along: \[\], pointer, at \}/);
});
test('each silent path of R.onTap now says why: nobody selected, not yours, a hidden floor, the menu just closed, no creature', () => {
  const a = src('app.js');
  assert.match(a, /return mode\.kind === 'move' \? toast\(!e \? TAP_WORDS\.noOne : !mine\(e\) \? TAP_WORDS\.notYours\(name\(e\.id\)\) : TAP_WORDS\.void, true\) : undefined;/);
  assert.match(a, /mode\.kind === 'party' \|\| mode\.kind === 'move'\) toast\(HIDDEN_FLOOR, true\)/);
  assert.match(a, /return toast\(TAP_WORDS\.menuShut, true, 1200\);/);
  assert.match(a, /TAP_WORDS\.noCreature\(was\)/);
  assert.match(a, /TAP_WORDS\.noCreature\(mode0\.name \?\? 'The feature'\)/);
  assert.match(a, /TAP_WORDS\.follow/);
  for (const w of [TAP_WORDS.void, TAP_WORDS.noOne, TAP_WORDS.notYours('Wren'), TAP_WORDS.menuShut, TAP_WORDS.noCreature('Bless'), TAP_WORDS.follow]) assert.ok(w.length < 80 && /\.$/.test(w), w);
});

// ---------- item 5: beats playing ----------
test('while beats play the first tap on the map says what plays, the next skips', () => {
  assert.equal(playingTapWords('Odessa'), "Playing Odessa's turn. Tap again to skip.");
  assert.equal(playingTapWords(''), 'Playing the last turn. Tap again to skip.');
  const a = src('app.js');
  assert.match(a, /if \(!S \|\| !T\) return;\n  if \(placingSkips\(S, isDM\(\), mode\.kind\) && !askedWords\(\)\) skipping\(\);[^\n]*\n  else if \(tapSkips\(\)\) return;/);       // #1902: the DM's placing tap out of a fight skips and goes on; every other tap is told first
  assert.match(a, /if \(askedWords\(\) \|\| Date\.now\(\) - playingSaid < MOVE_ASK_MS\) \{ playingSaid = 0; return skippedBy\(\); \}/);
  assert.match(a, /toast\(playingTapWords\(who && !who\.unseen \? who\.name : ''\), true, 3200\)/);
  assert.match(a, /if \(byAI \? skipping\(\) : skippedBy\(\)\) return;/, 'an action sent while beats play still skips on its first tap: only the map\'s tap is two-step');
});

// ---------- item 6: the sheet ----------
test('a second tap on the picked hero\'s token opens its sheet; the order strip keeps opening Turns', () => {
  const a = src('app.js');
  assert.match(a, /const sheetQ = sheetAsk; sheetAsk = null;/);
  assert.match(a, /if \(same && sheet && sheetQ\?\.id === tapped\.id && Date\.now\(\) - sheetQ\.at < MOVE_ASK_MS\) \{ \$\('toast'\)\.hidden = true; return void setTimeout\(\(\) => \{ if \(selId === tapped\.id\) D\.open\('sheet'\); \}, SHEET_AFTER_MS\); \}/);
  assert.match(a, /const SHEET_AFTER_MS = 350;/, 'the sheet comes up after the click a touch screen sends, which would shut a menu opened at the lift');
  assert.match(a, /if \(sheet\) sheetAsk = \{ id: tapped\.id, at: Date\.now\(\) \};/);
  assert.match(a, /\$\('turn-chip'\)\.onclick = \(ev\) => D\.open\('turns', ev\.currentTarget\);/, 'the turn chip, which took the order strip\'s place (menu.md, Decision 4), opens Turns: the tap has a use already');
  assert.doesNotMatch(a, /turn-text/);
});
