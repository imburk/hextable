// Opening a saved table (#1818): the words (startflow.js), and the upload (transport.js `openSavedTable`) against a stand-in for XMLHttpRequest. The page's own
// buttons are checked in a browser by scripts/smoke/open-saved.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'open-saved-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.sessionStorage = { getItem: (k) => (mem.has(`s:${k}`) ? mem.get(`s:${k}`) : null), setItem: (k, v) => mem.set(`s:${k}`, String(v)), removeItem: (k) => mem.delete(`s:${k}`) };
const DESK = 'K'.repeat(43);
const F = await import(pathToFileURL(join(tmp, 'startflow.js')));
const T = await import(pathToFileURL(join(tmp, 'transport.js')));

test('a file is checked before it is sent: none, empty, too large', () => {
  assert.match(F.savedFileProblem(null), /Choose the file/);
  assert.match(F.savedFileProblem({ size: 0 }), /empty/);
  assert.match(F.savedFileProblem({ size: F.SAVED_LIMIT + 1 }), /more than a saved table can be \(64 MB\)/);
  assert.equal(F.savedFileProblem({ size: 5000 }), null);
});

test('the progress line says how far the file is, then that the table is opening', () => {
  assert.equal(F.savedProgress({ sent: 5 * 1048576, total: 20 * 1048576 }), 'Sending the file… 25% of 20 MB');
  assert.equal(F.savedProgress({ sent: 1, total: 1, done: true }), 'Opening the table…');
  assert.equal(F.savedProgress(null), 'Opening the table…');
});

test('a refusal is the server\'s own sentence; a status with none gets one; the notes are the sentence then what was left out', () => {
  assert.equal(F.savedRefusal({ status: 422, body: { error: 'This file is from a newer version of the game.' } }), 'This file is from a newer version of the game.');
  assert.match(F.savedRefusal({ status: 429, body: null }), /Too many requests/);
  assert.match(F.savedRefusal({ status: 500, body: {} }), /Nothing was made/);
  assert.deepEqual(F.savedNotes({ notice: 'Opened from a.json. New code: ABC123', notes: ['1 picture was left out: x (it is damaged).'] }), ['Opened from a.json. New code: ABC123', '1 picture was left out: x (it is damaged).']);
  assert.deepEqual(F.savedNotes(null), []);
});

function fakeXhr(answer) {
  const x = { headers: {}, upload: {}, setRequestHeader(k, v) { x.headers[k.toLowerCase()] = v; }, open(m, u) { x.method = m; x.url = u; },
    send(body) { x.body = body; x.upload.onprogress?.({ loaded: 50, total: 100, lengthComputable: true }); x.upload.onload?.(); Object.assign(x, answer); x.onload?.(); } };
  return x;
}

test('the upload sends the file as it is, with its name, and keeps the new table for this window and a desk key the server made', async () => {
  const seen = []; let x;
  const file = { name: 'hextable-ABC123-2026-12-15.json', size: 100 };
  const r = await T.openSavedTable(file, { name: 'Dee', onProgress: (p) => seen.push(p), make: () => (x = fakeXhr({ status: 201, responseText: JSON.stringify({ code: 'XYZ234', token: 'tok', name: 'Dee', deskKey: DESK, notice: 'Opened' }) })) });
  assert.equal(x.method, 'POST'); assert.equal(x.url, './table-import');
  assert.equal(x.body, file, 'the Blob itself, not read into memory');
  assert.equal(x.headers['content-type'], 'application/json');
  assert.equal(x.headers['x-hextable-file'], encodeURIComponent(file.name));
  assert.equal(x.headers['x-hextable-name'], 'Dee');
  assert.equal(x.headers['x-hextable-desk'], undefined, 'no desk key held yet');
  assert.deepEqual(seen, [{ sent: 50, total: 100 }, { sent: 100, total: 100, done: true }]);
  assert.equal(r.status, 201);
  assert.equal(r.body.deskKey, undefined, 'the desk key is kept and not passed on');
  assert.equal(T.deskKey.has(), true);
  assert.ok([...mem.values()].some((v) => v.includes('XYZ234') && v.includes('tok')), 'this window remembers the new table');
  // A second file goes with the desk key now held, in a header.
  let y;
  await T.openSavedTable(file, { make: () => (y = fakeXhr({ status: 422, responseText: JSON.stringify({ error: 'No.' }) })) });
  assert.equal(y.headers['x-hextable-desk'], DESK);
});

test('a refusal keeps nothing, and a network failure or an answer that is not JSON is told in words', async () => {
  mem.clear();
  const r = await T.openSavedTable({ name: 'a.json', size: 1 }, { make: () => fakeXhr({ status: 422, responseText: JSON.stringify({ error: 'This is not a saved table.' }) }) });
  assert.deepEqual(r, { status: 422, body: { error: 'This is not a saved table.' } });
  assert.equal([...mem.keys()].filter((k) => k.includes('session') || k.includes('hextable.table')).length, 0);
  const net = await T.openSavedTable({ size: 1 }, { make: () => { const x = fakeXhr({}); x.send = () => x.onerror(); return x; } });
  assert.equal(net.status, 0);
  assert.match(net.body.error, /could not be reached, so nothing was opened/);
  const junk = await T.openSavedTable({ size: 1 }, { make: () => fakeXhr({ status: 502, responseText: '<html>' }) });
  assert.match(junk.body.error, /answered 502/);
});

test('the page has the buttons: one beside Host, one with Export table, and the file chooser', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  for (const id of ['lobby-open', 'dm-open', 'open-file', 'dm-open-msg']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /id="lobby-open"[^>]*>Open a saved table/);
  assert.match(app, /\$\('lobby-open'\)\.onclick/); assert.match(app, /\$\('dm-open'\)\.onclick/);
  assert.match(app, /hostFresh = true; \$\('lobby'\)\.hidden = true;\n?\s*start\(serverTransport\(\{ t: 'resume'/, 'the DM sees the new code on the host card');
});
