// #1731, the V103 team playtest: the camera goes to the hero a player takes; aiming folds the open sheet to its handle and the sheet never covers the hint's Cancel;
// the level-change confirm says its figure once and a confirm armed for one creature is put away when another is selected; two search boxes have ids.
// app.js runs a whole page when imported, so the pieces are read as text (and the one pure function is lifted out and run).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = src('app.js'), drawerCss = src('drawer.css'), styleCss = src('style.css');

test('a player who takes a hero is selected and looked at, at once', () => {
  assert.match(app, /ev\.type === 'claimed' && S\.entities\[ev\.id\] && S\.entities\[ev\.id\]\.owner === T\.you\?\.userId && !isDM\(\)\) \{ select\(ev\.id\); R\.focus\(ev\.id, true\); \}/);
});

const saidOnce = new Function(`${app.match(/^const saidOnce = .*$/m)[0]}\nreturn saidOnce;`)();
test('the level-change confirm says its figure once', () => {
  assert.equal(saidOnce('This takes Bram down to the cellars (-30 ft) (30 ft). Tap again'), 'This takes Bram down to the cellars (30 ft). Tap again');
  assert.equal(saidOnce('This takes Bram down to the cellar (30 ft). Tap again'), 'This takes Bram down to the cellar (30 ft). Tap again', 'a plain level name is left alone');
  assert.equal(saidOnce('This takes Bram down to the cellars (-60 ft) (30 ft). Tap again'), 'This takes Bram down to the cellars (-60 ft) (30 ft). Tap again', 'two different figures are two facts');
  assert.equal(saidOnce('Open pit, 10 ft. Tap again'), 'Open pit, 10 ft. Tap again');
  assert.equal(saidOnce(null), null);
  assert.match(app, /return toast\(saidOnce\(ask\), true, 4500\)/);
});

test('selecting another creature puts away the confirm armed for the first', () => {
  const fn = app.match(/^function select\(id\) \{.*$/m)[0];
  assert.match(fn, /moveAsk = null/);
  assert.match(fn, /dm-remove-sure'\); if \(rm\) rm\.hidden = true/);
  assert.ok(app.indexOf('let moveAsk = null') < app.indexOf(fn), 'moveAsk is declared before select can run');
  assert.equal((app.match(/let moveAsk = null/g) ?? []).length, 1);
});

test('a drag on the dimmed map folds the open sheet while a target is aimed, and a tap on the handle opens it again', () => {
  const fn = app.match(/function aimFold\(\) \{[\s\S]*?\n\}\n/)[0], aiming = app.match(/const aimingNow = \(\) => \{[\s\S]*?\n\};/)[0];
  assert.match(aiming, /mode !== MOVE/);
  assert.match(aiming, /unaimed\(sp\)/, 'a spell that only waits for its slot or option is not an aim');
  assert.match(fn, /!D\.columns/, 'only the bottom sheet folds; a column does not cover the map the same way');
  assert.match(fn, /if \(key !== aimNow\) \{ aimNow = key; aimTucked = false; \}/, 'a new aim, or the end of one, puts the sheet back');
  assert.match(fn, /aiming && aimTucked && D\.isOpen/);
  assert.doesNotMatch(fn, /aimTucked = true/, 'arming alone does not fold: the sheet stays up at its choices (#750, #793)');
  assert.match(app, /scrim\.addEventListener\('pointermove'[\s\S]*?aimTucked = true; aimFold\(\)/);
  assert.match(app, /\n  D\.sync\(S\);\n  aimFold\(\);/);
  assert.match(app, /\$\('drawer-handle'\)\.addEventListener\('click', \(ev\) => \{[\s\S]*?ev\.stopImmediatePropagation\(\); aimTucked = false; aimFold\(\);[\s\S]*?\}, true\);/);
});

test('the folded sheet is a tab above the token, the scrim goes, and the sheet stays under the hint', () => {
  assert.match(drawerCss, /body\.aim-fold\[data-menu-shape="sheet"\] #drawer\.open \{ top: auto; bottom: calc\(92px/);
  assert.match(drawerCss, /body\.aim-fold\[data-menu-shape="sheet"\] #drawer-scrim \{ display: none; \}/);
  // #1848: 12vh is divided by the zoom (--ui, 1 at Normal) and the safe area is --safe-t (the phone's or the edge margin); the rule is the same.
  assert.match(drawerCss, /#drawer \{ top: max\(calc\(12vh \/ var\(--ui\)\), var\(--safe-t\), calc\(var\(--hint-bottom, 0px\) \+ 8px\)\); \}/);
  assert.match(styleCss, /#hint \{ z-index: 5; \}/, 'over the scrim (4), level with the sheet (5), which is later in the page: a column keeps its close control');
  assert.match(app, /setProperty\('--hint-bottom'/);
});

test('the monster search and the spell finder have ids', () => {
  assert.match(app, /q\.id = 'dm-monster-search'/);
  assert.match(app, /f\.id = 'spell-search'/);
  assert.match(src('spawnfind.js'), /class: 'sf-q'/);
  assert.match(src('actionpanel.js'), /'data-find': ''/);
});
