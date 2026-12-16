// The rest of the keys (#1840, docs/specs/keyboard.md): pan, zoom and the digit keys of the action panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS, PRESETS, PACE, actionOf, keyLabel, keyList, createWalker } from '../keys.js';
import { HEX } from '../../rules/src/grid.js';

const PAD = { panUp: 'Numpad8', panLeft: 'Numpad4', panRight: 'Numpad6', panDown: 'Numpad2' };

test('the number pad pans in every preset and zooms with + and -', () => {
  for (const [id, p] of Object.entries(PRESETS)) {
    for (const [a, code] of Object.entries(PAD)) { assert.equal(ACTIONS[a].kind, 'look', `${a} is held`); assert.equal(actionOf({ code }, p), a, `${id}: ${code}`); }
    assert.equal(actionOf({ code: 'NumpadAdd' }, p), 'zoomIn', id);
    assert.equal(actionOf({ code: 'NumpadSubtract' }, p), 'zoomOut', id);
  }
});

test('I J K L pan where a preset leaves them free; = and - zoom where it has no zoom keys of its own', () => {
  for (const [id, p] of Object.entries(PRESETS)) {
    const ownZoom = p.keys.zoomIn.includes('KeyI');      // World-builder style zooms with I and O
    assert.equal(actionOf({ code: 'KeyI' }, p), ownZoom ? 'zoomIn' : 'panUp', id);
    if (!ownZoom) {
      assert.equal(actionOf({ code: 'KeyJ' }, p), 'panLeft'); assert.equal(actionOf({ code: 'KeyK' }, p), 'panDown'); assert.equal(actionOf({ code: 'KeyL' }, p), 'panRight');
      assert.equal(actionOf({ code: 'Equal' }, p), 'zoomIn', id); assert.equal(actionOf({ code: 'Minus' }, p), 'zoomOut', id);
    } else { assert.equal(actionOf({ code: 'Equal' }, p), null, 'a preset with its own zoom keeps = and - free'); }
  }
});

test('the keys list names the new keys', () => {
  const words = keyList(PRESETS.default).map((k) => `${k.words}: ${k.keys.join(' ')}`).join('\n');
  assert.match(words, /Pan the view up \(hold\): I Num 8/);
  assert.match(words, /Zoom in: = Num \+/);
  assert.equal(keyLabel('Minus'), '-');
});

test('a held pan key pans while it is down, at a steady rate, and stops on release; opposite keys cancel', () => {
  const pans = []; let t = 0;
  const io = { now: () => t, start: () => 'pc', actor: () => 'pc', fight: () => false, yaw: () => 0, turns: () => 0, turnKey: () => 'none', grid: () => HEX, busy: () => false, send: () => true, look: () => {}, pan: (x, y) => pans.push([x, y]), stepped() {}, stopped() {} };
  const W = createWalker(io);
  const run = (ms) => { for (let i = 0; i < ms / 10; i++) { t += 10; W.tick(); } };
  W.down('panUp'); run(500); W.up('panUp');
  const n = pans.length; assert.ok(n > 10);
  const sum = pans.reduce((a, [, y]) => a + y, 0); assert.ok(Math.abs(sum - PACE.panRate * 0.5) < PACE.panRate * 0.08, `panned ${sum} px in half a second`);
  assert.ok(pans.every(([x, y]) => x === 0 && y > 0), 'up is the way a drag down would go');
  run(300); assert.equal(pans.length, n, 'nothing after the release');
  W.down('panLeft'); W.down('panRight'); run(200); W.up('panLeft'); W.up('panRight');
  assert.equal(pans.length, n, 'left and right cancel');
});
