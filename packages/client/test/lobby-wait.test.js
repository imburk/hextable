// Waiting to be let in (#1889): the words of the card that has waited a while, and of the card shown when the server withdrew the request
// (it does so when the socket closes). The pure part of startflow.js; the lobby itself is driven in a browser by scripts/smoke/lobbywait.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'lobbywait-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const F = await import(pathToFileURL(join(tmp, 'startflow.js')));

test('the waiting card says nothing more until about 30 seconds have passed', () => {
  assert.equal(F.STILL_MS, 30000);
  assert.equal(F.stillLine(0), '');
  assert.equal(F.stillLine(29999), '');
  assert.equal(F.stillLine(30000), 'Still waiting. Ask your DM to look for your name under Let in.');
  assert.equal(F.stillLine(10 * 60000), 'Still waiting. Ask your DM to look for your name under Let in.');
});
test('no number, no line', () => {
  assert.equal(F.stillLine(NaN), '');
  assert.equal(F.stillLine(undefined), '');
});
test('a smoke pass may shorten the wait by the address, but nothing lengthens it or makes it zero', () => {
  assert.equal(F.stillAfter(''), 30000);
  assert.equal(F.stillAfter('?stillms=1500'), 1500);
  assert.equal(F.stillAfter('?stillms=0'), 30000);
  assert.equal(F.stillAfter('?stillms=99999'), 30000);
  assert.equal(F.stillAfter('?stillms=soon'), 30000);
  assert.equal(F.stillLine(1500, F.stillAfter('?stillms=1500')), 'Still waiting. Ask your DM to look for your name under Let in.');
});
test('a withdrawn request is said in words, with the table and the name, and one button', () => {
  const w = F.withdrawnWords({ code: 'abc123', name: 'Sam' });
  assert.equal(w.title, 'Your request was withdrawn when the connection dropped.');
  assert.equal(w.who, 'Table ABC123 as Sam');
  assert.equal(w.button, 'Ask again');
  assert.match(w.note, /Ask again/);
});
test('a withdrawn request with no name still names the table; with nothing it names nothing', () => {
  assert.equal(F.withdrawnWords({ code: 'XYZ789', name: '  ' }).who, 'Table XYZ789');
  assert.equal(F.withdrawnWords(null).who, '');
});
test('asking again sends the same join, with the code and the name that were asked with', () => {
  assert.deepEqual(F.askAgain({ code: 'ABC123', name: 'Sam' }), { t: 'join', code: 'ABC123', name: 'Sam' });
  assert.deepEqual(F.askAgain({ code: 'ABC123', name: '' }), { t: 'join', code: 'ABC123', name: 'Adventurer' });
  assert.equal(F.askAgain(null), null);
  assert.equal(F.askAgain({ code: '  ' }), null);
});
test('only the answer to a seat the server no longer has is a withdrawn request; a decline and a wrong code are not', () => {
  assert.equal(F.seatGone('That table is no longer available. Host or join again.'), true);
  assert.equal(F.seatGone('The DM declined your request to join.'), false);
  assert.equal(F.seatGone('No table has that code. Check it with your DM.'), false);
  assert.equal(F.seatGone(undefined), false);
});
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), m }; };
test('a reload finds the request that was waiting under the seat it resumes, and only that seat', () => {
  const st = mem(), seat = { code: 'ABC123', token: 'tok-1' };
  assert.equal(F.loadAsk(seat, st), null);                                              // nothing noted: a seat that was let in, or never asked
  assert.equal(F.keepAsk({ ...seat, name: 'Sam' }, st), true);
  assert.deepEqual(F.loadAsk(seat, st), { code: 'ABC123', name: 'Sam' });
  assert.equal(F.loadAsk({ code: 'ABC123', token: 'tok-2' }, st), null);                // another seat of the same table
  assert.equal(F.loadAsk({ code: 'XYZ789', token: 'tok-1' }, st), null);                // another table
  assert.equal(F.loadAsk(null, st), null);
  F.dropAsk(st);                                                                        // let in, declined, shown, or given up
  assert.equal(F.loadAsk(seat, st), null);
});
test('the note survives storage that is missing, full or broken, and is never made without a seat', () => {
  const full = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(F.keepAsk({ code: 'A', token: 'b', name: 'S' }, full), false);
  assert.equal(F.loadAsk({ code: 'A', token: 'b' }, full), null);
  assert.doesNotThrow(() => F.dropAsk(full));
  const st = mem();
  assert.equal(F.keepAsk({ code: 'A' }, st), false);                                    // no token: nothing to match, nothing kept
  assert.equal(st.m.size, 0);
  st.setItem(F.ASK_KEY, '{not json'); assert.equal(F.loadAsk({ code: 'A', token: 'b' }, st), null);
  st.setItem(F.ASK_KEY, JSON.stringify({ code: 'A', token: 'b' })); assert.deepEqual(F.loadAsk({ code: 'A', token: 'b' }, st), { code: 'A', name: '' });
});
test('the app notes a waiting request, drops the note when it ends, and starts every table with no request', () => {
  const app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(app, /pendingMap = map; asked = null;/);                                // an unrelated start (host, another seat) never inherits an old request
  assert.match(app, /if \(you\.approved\) \{ asked = null; dropAsk\(\); \} else \{ asked \?\?= .*keepAsk\(/);
  assert.match(app, /function askedBefore\(sess\)/);
  assert.match(app, /else \{ asked = null; dropAsk\(\); \} \}/);                      // a decline or any other refusal ends it
  assert.match(app, /function leaveWaiting\(\) \{ asked = null; dropAsk\(\);/);
});
test('the page has the card, its button and the line, and the app wires them', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  for (const id of ['lobby-withdrawn', 'lobby-withdrawn-title', 'lobby-withdrawn-who', 'lobby-withdrawn-note', 'lobby-ask-again', 'lobby-waiting-still']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(app, /\$\('lobby-ask-again'\)\.onclick/);
  assert.match(app, /if \(seatGone\(msg\)\) lobbyWithdrawn\(\)/);       // only an expired seat, and only one that was waiting, gets the card; a wrong code or a refusal goes by showLobby alone
});
