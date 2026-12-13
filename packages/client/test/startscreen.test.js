// The start screen's three choices (issue #1235): which panel holds which control, what a tap on a choice does, and that the page's markup puts every
// control in the panel the pure half says it is in. The pure half of startscreen.js; the page is checked in a browser by the smoke passes (scripts/smoke/lib.mjs opens
// the panel that holds a control before it taps it) and by screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHOICES, IDS, homeOf, panelFor, toggled, nameWhere } from '../startscreen.js';

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');

test('three choices: Play, Host, Prep, in that order', () => {
  assert.deepEqual(IDS, ['play', 'host', 'prep']);
  assert.deepEqual(CHOICES.map((c) => c.label), ['Play', 'Host', 'Prep']);
});

test('homeOf: each control is in the panel of its choice', () => {
  for (const id of ['lobby-solo', 'lobby-new', 'lobby-party', 'lobby-party-count', 'lobby-slot-2', 'lobby-code', 'lobby-join', 'seat-open', 'seat-go']) assert.equal(homeOf(id), 'play', id);
  for (const id of ['lobby-host', 'lobby-map', 'lobby-grid', 'lobby-desk', 'lobby-desk-list', 'desk-add', 'pair-go', 'rescue-list']) assert.equal(homeOf(`#${id}`), 'host', id);
  for (const id of ['lobby-mychars', 'lobby-module']) assert.equal(homeOf(id), 'prep', id);
  assert.equal(homeOf('#lobby-grid label:first-child'), 'host');       // a selector that goes inside a control is in that control's panel
  assert.equal(homeOf('#lobby-slot-1 option'), 'play');
  for (const id of ['lobby-remember', 'lobby-rejoin', 'lobby-msg', 'lobby-back', 'lobby-about', 'lobby-name', 'gl', '', null, undefined, '.x y']) assert.equal(homeOf(id), null, String(id));
});

test('panelFor: nothing to open when the control is in the open panel or outside the panels', () => {
  assert.equal(panelFor('#lobby-solo', 'play'), null);
  assert.equal(panelFor('#lobby-rejoin', null), null);
  assert.equal(panelFor('#btn-leave', 'host'), null);
  assert.equal(panelFor('#lobby-solo', null), 'play');
  assert.equal(panelFor('#lobby-solo', 'host'), 'play');
  assert.equal(panelFor('#lobby-host', 'play'), 'host');
  assert.equal(panelFor('#lobby-module', 'play'), 'prep');
});

test('the name is in Play and in Host: either will do, and with none open it is Play', () => {
  assert.equal(panelFor('#lobby-name', 'play'), null);
  assert.equal(panelFor('#lobby-name', 'host'), null);
  assert.equal(panelFor('#lobby-name', null), 'play');
  assert.equal(panelFor('#lobby-name', 'prep'), 'play');
  assert.equal(nameWhere('host'), 'host');
  assert.equal(nameWhere('prep'), null);
  assert.equal(nameWhere(null), null);
});

test('the draft note and Start over show with any panel open', () => {
  assert.equal(panelFor('#lobby-startover', 'prep'), null);
  assert.equal(panelFor('#lobby-startover', null), 'play');
});

test('toggled: one panel at a time, and a tap on the open one folds it', () => {
  assert.equal(toggled(null, 'host'), 'host');
  assert.equal(toggled('host', 'prep'), 'prep');
  assert.equal(toggled('prep', 'prep'), null);
  assert.equal(toggled('play', 'nonsense'), null);
});

// The markup: every id the pure half puts in a panel is inside that panel's element, and nothing but the choices, a remembered table and the message is outside.
const panelHtml = (id) => {
  const start = html.indexOf(`<div id="start-${id}-panel"`);
  assert.ok(start > 0, `no panel for ${id}`);
  const next = html.indexOf('</section>\n      <section class="start-sec">', start);
  return html.slice(start, next > 0 ? next : html.indexOf('<div id="lobby-draft"', start));
};
test('index.html: the controls are in the panels the pure half names, with their ids kept', () => {
  const panels = Object.fromEntries(IDS.map((id) => [id, panelHtml(id)]));
  const has = (p, id) => new RegExp(`id="${id}"`).test(panels[p]);
  for (const id of ['lobby-name', 'lobby-solo', 'lobby-new', 'lobby-party', 'lobby-party-sum', 'lobby-party-count', 'lobby-slots', 'lobby-code', 'lobby-join', 'lobby-seat', 'seat-open', 'seat-form', 'seat-code', 'seat-go', 'seat-msg']) assert.ok(has('play', id), `Play lacks ${id}`);
  for (const id of ['lobby-host', 'lobby-map', 'lobby-map-grid', 'lobby-grid', 'lobby-desk', 'lobby-desk-list', 'desk-add', 'desk-devices', 'lobby-pair', 'pair-open', 'pair-go', 'lobby-rescue', 'rescue-list']) assert.ok(has('host', id), `Host lacks ${id}`);
  for (const id of ['lobby-mychars', 'lobby-module']) assert.ok(has('prep', id), `Prep lacks ${id}`);
  // The remembered table, the rejoin, and the message sit above the choices; the name is not duplicated.
  const choices = html.indexOf('id="start-choices"');
  for (const id of ['lobby-remember', 'lobby-rejoin', 'lobby-rejoining', 'lobby-msg']) assert.ok(html.indexOf(`id="${id}"`) < choices, `${id} is below the choices`);
  assert.equal((html.match(/id="lobby-name"/g) ?? []).length, 1);
});
test('index.html: every id on the start screen is unique, and each choice button names its panel', () => {
  const card = html.slice(html.indexOf('<div id="lobby" hidden>'), html.indexOf('<div id="editor"'));
  const ids = [...card.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []);
  for (const id of IDS) assert.match(card, new RegExp(`id="start-${id}"[^>]*aria-controls="start-${id}-panel"`));
});

// Join a game comes before Solo in Play; a joined player waiting for the DM sees a card in place of the choices, and #lobby-msg keeps saying it too.
test('index.html: Play lists Join a game before Solo', () => {
  const play = panelHtml('play');
  assert.ok(play.indexOf('Join a game</h3>') > 0 && play.indexOf('Join a game</h3>') < play.indexOf('>Solo</h3>'));
  assert.ok(play.indexOf('id="lobby-join"') < play.indexOf('id="lobby-solo"'));
});
test('the waiting card replaces the choices while the DM has not let the player in', () => {
  assert.match(html, /<div id="lobby-waiting"[^>]*hidden>\s*<h2 id="lobby-waiting-title">Waiting for the DM to let you in<\/h2>/);
  assert.ok(html.indexOf('id="lobby-waiting"') < html.indexOf('id="start-choices"'));
  const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'app.js'), 'utf8');
  assert.match(app, /const lobbyWaiting = \(code\) => \{ \$\('lobby-waiting'\)\.hidden = !code; \$\('start-choices'\)\.hidden = !!code;/);
  assert.match(app, /waiting for the DM to let you in…`; lobbyWaiting\(you\.code\);/);
  assert.match(app, /\$\('lobby-rejoining'\)\.hidden = true; lobbyWaiting\(null\);/);
});
