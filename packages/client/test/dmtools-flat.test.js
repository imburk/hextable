// #2021: DM tools is one page with one scroll. Its sections open in place (any number at once), what sits under a section is told by colour and indent, nothing inside has
// a scroll bar of its own, and Place selected, Hide and Remove lead the Creatures section instead of sitting under Add monsters. The page as written and the CSS are read as text;
// the browser passes (dmscreens, drawer) look at the real layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('index.html'), css = read('style.css'), drawer = read('drawer.js'), app = read('app.js');
const flatCss = css.slice(css.indexOf('DM tools is one page with one scroll (#2021'));
const creatures = (() => { const a = html.indexOf('<div class="sec-screen" id="dm-sec-creatures"'), b = html.indexOf('<div class="sec-screen"', a + 10); return html.slice(a, b); })();
const section = (id) => { const a = creatures.indexOf(`<section id="${id}"`), b = creatures.indexOf('</section>', a); assert.ok(a >= 0, id); return creatures.slice(a, b); };

test('the DM panel is marked flat, so drawer.js never pins it and never keeps one section open at a time', () => {
  assert.match(html, /<section id="dm" class="tabpanel"[^>]* data-flat\b/);
  assert.match(drawer, /const isFlat = \(leaf\) =>/);
  assert.match(drawer, /panel\.classList\.toggle\('pin', !!at && !scr && !flat\)/, 'a flat page is never pinned');
  assert.match(drawer, /const on = flat \? set\.has\(x\.dataset\.sec\) : at === x\.dataset\.sec/, 'each section is open or shut by itself');
  assert.match(drawer, /isFlat\(shownLeaf\)/, 'the page scrolls, not an open section');
});

test('Place selected, Hide and Remove (with its question) are at the top of Creatures and no longer under Add monsters', () => {
  const sel = section('dm-selected'), box = section('dm-creatures-box');
  for (const id of ['dm-place', 'dm-hide', 'dm-remove', 'dm-remove-sure', 'dm-remove-yes', 'dm-remove-no']) {
    assert.ok(sel.includes(`id="${id}"`), `#${id} is in the selected-creature block`);
    assert.ok(!box.includes(`id="${id}"`), `#${id} is not under Add monsters`);
    assert.equal(html.split(` id="${id}"`).length - 1, 1, `#${id} is there once`);
  }
  assert.ok(creatures.indexOf('id="dm-selected"') < creatures.indexOf('id="dm-give"'), 'it comes before the first fold');
  for (const id of ['dm-fly', 'dm-size', 'dm-rest', 'dm-rest-all', 'dm-cond', 'dm-spawn']) assert.ok(box.includes(`id="${id}"`), `#${id} stays where it was`);
});

test('a section of Creatures opens in place and the others stay as they are (app.js)', () => {
  assert.match(app, /bar\.onclick = \(\) => set\(k, bar\.getAttribute\('aria-expanded'\) !== 'true'\)/);
  assert.doesNotMatch(app, /FOLDS\.toggle|FOLDS\.current/);
});

test('what sits under a section has a colour band and an indent, in two colours', () => {
  assert.match(flatCss, /#dm\[data-flat\] > \.acc-sec\.open > \.acc-body[^{]*\{[^}]*margin: [^;]*12px[^}]*border-left: 4px solid var\(--accent\)/);
  assert.match(flatCss, /\.fold-sec\.open[^{]*\{[^}]*border-left: 4px solid var\(--good\)/);
});

test('no inner scroll in DM tools: the lists that had a max-height flow in the page', () => {
  const rule = flatCss.match(/#dm\[data-flat\] :is\(([^)]*(?:\([^)]*\))?[^)]*)\)[^{]*\{([^}]*)\}/);
  assert.ok(rule, 'the rule that frees the lists is there');
  for (const c of ['.spawn-list', '.ar-whos', '.kb-room']) assert.ok(rule[1].includes(c), c);
  assert.match(rule[2], /max-height: none; overflow: visible/);
  // the CSS files that gave them a cap are the ones named, so a new cap on a DM list is seen here
  assert.match(read('pickui.css'), /\.spawn-list \{ max-height/);
  assert.match(read('askroll.css'), /#dm-askroll \.ar-whos \{[^}]*max-height: 220px/);
});

test('no section of DM tools is given a height or a scroll of its own in the page', () => {
  const dm = html.slice(html.indexOf('<section id="dm"'), html.indexOf('</section>\n', html.indexOf('id="dm-solo"')));
  assert.doesNotMatch(dm, /style="[^"]*(max-height|overflow)/);
});

test('#2039: nothing in DM tools is wider than its page, and Creatures and Map are not open together', () => {
  // a select with a long option (the water tool's room list) took the width of its longest line and pushed the page sideways
  assert.match(flatCss, /#dm\[data-flat\] :is\(select, input[^)]*\), textarea\) \{[^}]*min-width: 0; max-width: 100%/);
  assert.match(flatCss, /#dm\[data-flat\] \.row > select \{ flex: 1 1 8em; \}/);
  assert.match(flatCss, /#dm\[data-flat\] \.row \{ flex-wrap: wrap; \}/);
  // the two sections that can run to thousands of pixels shut each other; the small ones stack
  assert.match(drawer, /const HEAVY = new Set\(\['creatures', 'map'\]\)/);
  assert.match(drawer, /else \{ oneHeavy\(set, sec\); noReveal = true;/, 'a tap on a bar shuts the other heavy section');
  assert.match(drawer, /if \(flat && at && !scr\) \{ oneHeavy\(set, at\); set\.add\(at\); \}/, 'so does a section opened by a path');
});
