// The start page (#2146, docs/specs/start-page.md, Layout B): the tools that are not ready, the states of the page with no table server, the map line and the name kept
// on the device. The pure half of start.js; what the page looks like is checked in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS, KIND_WORDS, serverState, pingServer, mapLine, keepName, rememberedName, NAME_KEY } from '../start.js';

test('every row of the tools list is full, its kind has words, and it says what to do or what it will be', () => {
  for (const t of TOOLS) {
    assert.ok(t.id && t.title && KIND_WORDS[t.kind], JSON.stringify(t));
    assert.ok(t.more?.length > 30, `${t.id} has no sentence`);
    assert.doesNotMatch(`${t.title} ${t.more}`, /dungeons|d&d|dnd/i);
  }
});

test('the ping: a table server, none in this copy, or one that cannot be reached', async () => {
  assert.equal(serverState({ status: 200, body: { ok: true } }), 'ok');
  assert.equal(serverState({ status: 404 }), 'none');
  assert.equal(serverState({ status: 200, body: null }), 'none');
  assert.equal(serverState({ status: 502 }), 'down');
  assert.equal(await pingServer(async () => { throw new TypeError('offline'); }), 'down');
  assert.equal(await pingServer(async () => ({ status: 404, json: async () => { throw new SyntaxError('a page'); } })), 'none');
});

test('the map line names the map, and the grid of the valley', () => {
  assert.equal(mapLine('', 'The starter valley', 'square'), 'Map: The starter valley, on squares');
  assert.equal(mapLine('', 'The starter valley', 'hex'), 'Map: The starter valley, on hexes');
  assert.equal(mapLine('undercroft', 'Thornwick Undercroft (squares)', 'hex'), 'Map: Thornwick Undercroft (squares)');
});

test('the name is kept on the device, a blank one forgets it, and no storage is not an error', () => {
  const m = new Map(), store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  keepName('Isaac', store); assert.equal(m.get(NAME_KEY), 'Isaac'); assert.equal(rememberedName(store), 'Isaac');
  keepName('  ', store); assert.equal(rememberedName(store), '');
  const broken = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
  keepName('x', broken); assert.equal(rememberedName(broken), '');
});

test('the page wires Settings, asks a name before Join and Host, and shows itself with no table server', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8'), html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" id="start-settings"/); assert.match(html, /href="\.\/start\.css"/);
  assert.match(app, /\$\('lobby-host'\)\.onclick = \(\) => \{ if \(!SP\.needName\(\)\) return;/);
  assert.match(app, /if \(!SP\.needName\(\)\) return;\n/);
  assert.match(app, /if \(state !== 'ok'\) return showLobby\(\);/);
});
