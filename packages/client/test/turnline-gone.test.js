// #2020, stage T1b (docs/specs/turn-from-sheet.md, Decision 1): the bar above the die is gone, on every seat, and nothing is left that reads it. The page is read as text, as the other
// page tests do; the behaviour of the pieces that took its jobs is tested where they are (turnhome.test.js, order-strip.test.js, waiting.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), up = (f) => readFileSync(join(here, '..', f), 'utf8');
const files = readdirSync(join(here, '..')).filter((f) => /\.(js|css|html)$/.test(f));
const GONE = /turnline|turn-quick|turn-text|turn-go|btn-end|set-quick|hextable\.quickRows|--turn-h|--turn-max/;

test('no file of the client names the turn line, its quick actions, its buttons, its setting or its height', () => {
  const left = files.filter((f) => GONE.test(up(f)));
  assert.deepEqual(left, [], `still named in: ${left}`);
});

test('the page has no #turnline and no setting for its quick actions; the sheet and the note over the die are what is left', () => {
  const html = up('index.html');
  assert.doesNotMatch(html, /id="turnline"|id="turn-quick"|id="set-quick"|Quick actions on the turn line/);
  assert.match(html, /id="turn-end"/, 'End turn is beside the die (menu.md, Decision 3)');
  assert.match(html, /id="turn-chip"/, 'the turn chip says whose turn it is (menu.md, Decision 4)');
  assert.doesNotMatch(html, /id="c-end"|id="order"/, 'the sheet\'s End turn and the order strip are gone');
});

test('the quick-action rows and plans are gone from the action panel, and the panel gives the app no `quick`, `feats` or `runQuick`', () => {
  const ap = up('actionpanel.js');
  assert.doesNotMatch(ap, /quickRows|quickPlan|noFoeInReach|QUICK_MORE|QUICK_KINDS|runQuick|quickNow|featTurn|doorRows/);
  assert.doesNotMatch(ap, /\n    (quick|feats): \(\) =>/);
  assert.doesNotMatch(ap, /featurePlan|ap-feats|data-cost=/, 'T3 of #2020: the strip of feature chips and the time chips of the status line are gone');
});

test('key N ends the turn through the sheet\'s own function, for the creature up, when it is the viewer\'s to end or skip', () => {
  const app = up('app.js');
  assert.match(app, /const endNow = \(\) => \{ const now = S\?\.encounter && !S\.encounter\.between \? S\.entities\[current\(S\)\] : null; return now && mine\(now\) && !T\.readOnly \? now : null; \};/);
  assert.match(app, /endTurn: \{ can: \(\) => !!S && !!endNow\(\), run: \(\) => endOrSkip\(endNow\(\)\.id\) \}/);
  assert.match(up('keys.js'), /End the turn \(as End turn on the sheet does\)/);
});

test('the boxes over the map and the join question no longer stand on the turn line\'s height; the last line stands on the note, else the die', () => {
  const app = up('app.js'), css = up('style.css');
  assert.doesNotMatch(app, /box\('#turnline'/);
  assert.match(app, /\['wait-why', 'wait-note'\]\.map\(\(i\) => \$\(i\)\)\.filter\(\(x\) => x && !x\.hidden && x\.getClientRects\(\)\.length\), anchor = lit\.sort\([^\n]*\?\? \$\('btn-menu'\);/);
  assert.match(css, /#join \{ top: auto; bottom: calc\(var\(--dock-h, 0px\) \+ 56px\);/);
});

test('the long-turn note says where End turn is, and a tap on it opens the sheet (the one line over the die is the only thing between the die and the map)', () => {
  const w = up('waiting.js'), app = up('app.js'), css = up('waiting.css');
  assert.match(w, /End turn is beside the die`/); assert.doesNotMatch(w, /tap End turn/);
  assert.match(w, /else if \(el\.classList\.contains\('nudge'\)\) ctx\.sheet\?\.\(\)/);
  assert.match(app, /sheet: \(\) => openTurnSheet\(\{ cancel: true \}\)/, "the nudge puts an armed aim down and opens the sheet");
  assert.match(up('style.css'), /body\.turn-nudge #turn-end \{ outline:/, 'End turn, beside the die, is the thing outlined');
  assert.doesNotMatch(css, /turn-h/);
});
