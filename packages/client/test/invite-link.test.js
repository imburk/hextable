// The invite link (#2109, item 3): the address holds the table's code and nothing else, and a code from an address is untrusted text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inviteUrl, inviteFrom, withoutInvite, inviteWords, INVITE_BAD } from '../firststeps.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8'), app = read('../app.js'), card = read('../hostcard.js');

test('the address carries the code alone: whatever else the DM\'s own address held is left out', () => {
  assert.equal(inviteUrl('https://play.example/', 'ABC234'), 'https://play.example/?join=ABC234');
  assert.equal(inviteUrl('http://localhost:8080/game/index.html?token=s3cret&seat=ABCDEFGHJK&renderer=none#key=zzz', 'ABC234'), 'http://localhost:8080/game/index.html?join=ABC234');
  assert.equal(inviteUrl('https://dm:pass@play.example/', 'ABC234'), 'https://play.example/?join=ABC234', 'nor a name and password');
  for (const c of ['', null, undefined, 'ABC23', 'ABC2345', 'ABCDEFGHJK', 'AB 234', '<b>234']) assert.equal(inviteUrl('https://play.example/', c), '', String(c));
  assert.equal(inviteUrl('file:///tmp/index.html', 'ABC234'), ''); assert.equal(inviteUrl(undefined, 'ABC234'), '');
});

test('every code the server makes is one an address may carry', () => {
  const abc = /const ALPHABET = "([A-Z0-9]+)";/.exec(read('../../server/src/tables.js'))[1];
  for (const ch of abc) assert.deepEqual(inviteFrom(`?join=${ch.repeat(6)}`), { code: ch.repeat(6) }, ch);
});

test('an opened address gives a clean code, or is refused; nothing of a bad one is passed on', () => {
  assert.equal(inviteFrom(''), null); assert.equal(inviteFrom('?renderer=none'), null); assert.equal(inviteFrom(undefined), null);
  assert.deepEqual(inviteFrom('?join=abc234'), { code: 'ABC234' }); assert.deepEqual(inviteFrom('?x=1&join=%20ABC234%20'), { code: 'ABC234' });
  for (const s of ['', 'ABC23', 'ABC2345', 'ABC10O', '%3Cimg%20src=x%20onerror=alert(1)%3E', 'ABC234%00', '\u0410BC234', '%E0%A4%A']) assert.deepEqual(inviteFrom(`?join=${s}`), { bad: true }, s);
  assert.doesNotMatch(INVITE_BAD, /[<>$]/); assert.match(inviteWords('ABC234'), /table ABC234/);
});

test('the invite leaves the address once it is read; the rest of it stays', () => {
  assert.equal(withoutInvite('https://play.example/g/?join=ABC234'), '/g/');
  assert.equal(withoutInvite('https://play.example/?renderer=none&join=ABC234#x'), '/?renderer=none#x');
});

test('the page fills Join\'s box and says so as plain text; this window\'s own seat at that table is rejoined as before', () => {
  assert.match(app, /if \(invite && \(!own \|\| own\.code !== invite\.code\)\) openInvite\(invite\); else if \(own\) rejoinAtLoad\(own\); else showLobby\(\);/);
  assert.match(app, /if \(code\) \{ \$\('lobby-code'\)\.value = code; saveFront\(\); \}/);
  assert.match(app, /\$\('lobby-msg'\)\.textContent = msg;/, 'the message is text, never markup');
  const fn = app.slice(app.indexOf('function openInvite('), app.indexOf("$('lobby-card').onsubmit")); assert.doesNotMatch(fn, /innerHTML|askToJoin|start\(/, 'it neither writes markup nor joins by itself');
});

test('the host card copies the link, and the code by itself as before', () => {
  assert.match(card, /data-hc="copy">Copy code</); assert.match(card, /data-hc="link">Copy invite link</);
  assert.match(card, /const link = \(\) => inviteUrl\(globalThis\.location\?\.href, code\(\)\);/);
  assert.doesNotMatch(card, /token|reseat/);
});
