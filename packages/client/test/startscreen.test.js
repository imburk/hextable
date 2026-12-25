// The start page's folded parts (#2146, start-page.md Layout B): which part holds which control, and that the page's markup puts every control where the pure half says it
// is. The pure half of startscreen.js; the page is checked in a browser by the smoke passes (scripts/smoke/lib.mjs opens the part that holds a control before it taps it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDS, homeOf, panelFor } from '../startscreen.js';

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');

test('two folded parts: Host and the Map and party sheet', () => {
  assert.deepEqual(IDS, ['host', 'setup']);
});

test('homeOf: each folded control is in its part; the rest are on the page', () => {
  for (const id of ['lobby-host', 'host-module', 'lobby-open', 'host-mill', 'lobby-pair', 'pair-go', 'rescue-list']) assert.equal(homeOf(`#${id}`), 'host', id);
  for (const id of ['lobby-map', 'lobby-grid', 'lobby-map-grid', 'lobby-party', 'lobby-party-sum', 'lobby-party-count', 'lobby-slot-2', 'lobby-party-chars']) assert.equal(homeOf(id), 'setup', id);
  assert.equal(homeOf('#lobby-grid label:first-child'), 'setup');       // a selector that goes inside a control is in that control's part
  for (const id of ['lobby-name', 'lobby-code', 'lobby-join', 'seat-open', 'lobby-solo', 'lobby-new', 'lobby-mychars', 'lobby-module', 'markets-open', 'lobby-desk-list', 'desk-add', 'lobby-remember', 'lobby-about', 'gl', '', null, undefined, '.x y']) assert.equal(homeOf(id), null, String(id));
});

test('panelFor: nothing to open when the part is open already or the control is on the page', () => {
  assert.equal(panelFor('#lobby-host', []), 'host');
  assert.equal(panelFor('#lobby-host', ['host']), null);
  assert.equal(panelFor('#lobby-map', ['host']), 'setup');
  assert.equal(panelFor('#lobby-join', []), null);
});

const at = (id) => { const i = html.indexOf(`id="${id}"`); assert.ok(i >= 0, `no ${id}`); return i; };
const inside = (id, from, to) => assert.ok(at(id) > at(from) && at(id) < at(to), `${id} is not between ${from} and ${to}`);
test('index.html: Play (with others, alone) then Tools, with every control kept', () => {
  for (const id of ['lobby-name', 'lobby-code', 'lobby-join', 'seat-go', 'start-host', 'lobby-host', 'lobby-desk']) inside(id, 'start-others', 'start-alone');
  for (const id of ['lobby-host', 'host-module', 'lobby-open', 'pair-go', 'rescue-list']) inside(id, 'start-host-panel', 'lobby-desk');
  for (const id of ['lobby-mill', 'lobby-solo', 'lobby-new', 'start-setup', 'lobby-map', 'lobby-grid', 'lobby-party', 'lobby-party-count', 'lobby-slots']) inside(id, 'start-alone', 'start-tools');
  for (const id of ['lobby-mychars', 'lobby-module', 'markets-open', 'start-tool-list']) inside(id, 'start-tools', 'start-foot');
  inside('lobby-about', 'start-foot', 'lobby-draft');
  for (const id of ['lobby-remember', 'lobby-rejoin', 'start-carry-solo', 'lobby-rejoining', 'lobby-msg']) assert.ok(at(id) < at('start-choices'), `${id} is below Play`);
});

test('index.html: every id on the start page is unique, and each fold button names its part', () => {
  const card = html.slice(html.indexOf('<div id="lobby" hidden>'), html.indexOf('<div id="editor"'));
  const ids = [...card.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []);
  for (const id of IDS) assert.match(card, new RegExp(`id="start-${id}"[^>]*aria-controls="start-${id}-panel"`));
});

test('the waiting card replaces Play while the DM has not let the player in', () => {
  assert.match(html, /<div id="lobby-waiting"[^>]*hidden>\s*<h2 id="lobby-waiting-title">Waiting for the DM to let you in<\/h2>/);
  assert.ok(html.indexOf('id="lobby-waiting"') < html.indexOf('id="start-choices"'));
  const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'app.js'), 'utf8');
  assert.match(app, /const lobbyWaiting = \(code\) => \{ \$\('lobby-waiting'\)\.hidden = !code; \$\('start-choices'\)\.hidden = !!code;/);
  assert.match(app, /waiting for the DM to let you in…`; lobbyWaiting\(you\.code\);/);
  assert.match(app, /\$\('lobby-rejoining'\)\.hidden = true; lobbyWaiting\(null\);/);
});
