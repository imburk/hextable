// End turn asks once before an unused turn ends (#2109, item 4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shouldAskEnd, endWords, asksEnd, END_ASK_PREF } from '../firststeps.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), app = read('app.js');
const turn = { turn: '1/1/0/pip', action: true, foe: 'Skeleton 1' };

test('asked with an Action left and a foe that can be hit; not otherwise; never twice in one turn', () => {
  assert.equal(shouldAskEnd(turn), true);
  assert.equal(shouldAskEnd({ ...turn, action: false }), false, 'the Action is used');
  assert.equal(shouldAskEnd({ ...turn, foe: '' }), false, 'nobody can be hit from here');
  assert.equal(shouldAskEnd({ ...turn, asked: turn.turn }), false, 'asked in this turn already');
  assert.equal(shouldAskEnd({ ...turn, asked: '1/1/3/pip' }), true, 'another turn is asked again');
  assert.equal(shouldAskEnd({ ...turn, on: false }), false); assert.equal(shouldAskEnd({ ...turn, turn: null }), false);
  assert.equal(endWords('Pip', 'Skeleton 1'), 'Pip still has an Action, and can hit Skeleton 1 now. Tap End turn again to end the turn.');
});

test('on unless this device turned it off; storage that throws leaves it on', () => {
  assert.equal(asksEnd({ get: () => null }), true); assert.equal(asksEnd({ get: (k) => (k === END_ASK_PREF ? false : null) }), false);
  assert.equal(asksEnd({ get() { throw new Error('no'); } }), true);
  assert.match(read('index.html'), /id="set-askend" checked> Ask before I end a turn I have not used/);
  assert.match(read('settings.js'), /\$\('set-askend'\)\.onchange = \(ev\) => prefs\.set\(END_ASK_PREF, ev\.target\.checked\);/);
});

test('the button and key N ask through the same function, for a hero only, and never while beats play, a question waits or the link is down', () => {
  assert.match(app, /const endTurn = \(id\) => \{ if \(CLS\.askCure\(S\.entities\[id\]\)\) return false; if \(askUnused\(id\)\) return false; if \(skippedBy\(\)\) \{ if \(!askedWords\(\)\) toast\('[^']*Tap again to end the turn\.', true, 3200\); return false; \} return !!act\(\{ type: 'endTurn', actor: id \}\); \};/);
  assert.match(app, /const on = !!e && !e\.actions && plays\(e\) && up\(e\) && asksEnd\(prefs\) && !isOffline\(\) && !askedWords\(\) && !\(TL\.pace === 'wait' && TL\.busy\(\)\);/);
});
