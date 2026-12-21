// #2049 (dress rehearsal KT50, the phone stops): an aimed spell folds the sheet when its choices have an answer; a tap on the closed keep's shell aims at the floor under it; the one-time tip says what a phone does;
// the view follows a hero a "walk and open" row or "Bring them in" moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foldAnswered, DIE_HELP } from '../hints.js';

const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = src('app.js'), three = src('render-three.js');
const on = (label) => ({ value: label, label, sub: '', on: true, why: '' }), off = (label) => ({ value: label, label, sub: '', on: false, why: '' });

test('the sheet folds for an aimed spell on a phone whose every choice has an answer', () => {
  const slot = { id: 'slot', label: 'Cast Fireball at which level?', options: [on('3'), off('4')] };
  assert.equal(foldAnswered({ groups: [slot], aimed: true, columns: false }), true);
  assert.equal(foldAnswered({ groups: [slot, { id: 'pick', label: 'Which?', options: [on('a')] }], aimed: true, columns: false }), true);
});
test('it stays up where a choice has no answer yet, where the menu is beside the map, and where nothing is aimed on the map', () => {
  const slot = { id: 'slot', options: [on('3')] }, pick = { id: 'pick', options: [off('a'), off('b')] };
  assert.equal(foldAnswered({ groups: [slot, pick], aimed: true, columns: false }), false, 'a pick still to make');
  assert.equal(foldAnswered({ groups: [slot], aimed: true, columns: true }), false, 'a wide screen or a phone on its side has the column beside the map');
  assert.equal(foldAnswered({ groups: [slot], aimed: false, columns: false }), false, 'armed only to choose the slot: Cast or Cancel in the hint bar');
  assert.equal(foldAnswered({ groups: [], aimed: true, columns: false }), false);
  assert.equal(foldAnswered({ groups: [{ id: 'x' }], aimed: true, columns: false }), false);
  assert.equal(foldAnswered({}), false);
});
test('the app folds through the drawer (the die returns to it), in setMode and when the sheet would open for the choices', () => {
  assert.match(app, /const answered = foldedAim\(\); if \(answered \|\| !choicesFor\(\)\) \{ if \(answered\) foldSheet\(\); else foldMenu\(\);/);
  assert.match(app, /if \(c === menuCloses && !foldedAim\(\)\) showSheet\(\)/);
  assert.match(app, /foldSheet = \(\) => D\.fold\(\);/);
  assert.match(app, /columnsNow = \(\) => D\.columns;/);
});

test('the one-time tip says what a phone does with a weapon attack', () => {
  assert.doesNotMatch(DIE_HELP, /goes on the tap itself/);
  assert.match(DIE_HELP, /die is the confirm/);
  assert.match(DIE_HELP, /tap the foe, then tap it again on a phone/);
  assert.match(app, /: tap again to attack`/, 'and that is what the phone asks');
});

test('a tap on the closed keep shell is the hex under it, a hex of `map.shell.tiles` only, and only for an armed area', () => {
  const shellHex = three.slice(three.indexOf('#shellHex(px, py) {'), three.indexOf('#shellHex(px, py) {') + 1100);
  assert.match(shellHex, /this\.shellOpen/, 'an open shell is no roof');
  assert.match(shellHex, /sh\.tiles\.find\(\(x\) => x\.k === k\)/, 'only a column the table sent');
  assert.match(shellHex, /z: tile\.base/);
  assert.match(three, /const shellHex = hit \? null : this\.#shellHex\(\.\.\.p\);/);
  assert.match(app, /if \(raw0\.none && raw0\.shellHex && spotAimed\(\)\)/);
  const spot = app.slice(app.indexOf('function spotAimed() {'), app.indexOf('R.onTap = (raw0)'));
  assert.match(spot, /mode\.kind === 'feature' \|\| mode\.kind === 'action'\) return !!mode\.area/);
  assert.match(spot, /!!sp\.area && !unaimed\(sp\)/);
  assert.doesNotMatch(spot, /'move'/, 'a walk never takes the shell');
  // it comes after the tap that skips what plays, and before the "Nothing there" of a tap that met nothing
  assert.ok(app.indexOf('tapSkips()) return;') < app.indexOf('raw0.shellHex && spotAimed()'));
  assert.ok(app.indexOf('raw0.shellHex && spotAimed()') < app.indexOf('toast(TAP_WORDS.void, true);       // #1820: a tap that met nothing drawn'));
});

test('the view goes to where a hero walks to once the picture has the steps, whoever asked for the walk', () => {
  assert.match(app, /else if \(selId && events\?\.some\(\(ev\) => ev\.type === 'moved' && ev\.id === selId && ev\.path\?\.length\)\) R\.focus\(selId\);/);
  const onShow = app.slice(app.indexOf('onShow: (state, events) => {'), app.indexOf('onDone: (u)'));
  assert.ok(onShow.indexOf('R.setState(') < onShow.indexOf("ev.type === 'moved'"), 'after the steps are in');
});
