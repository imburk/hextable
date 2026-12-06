// The client's one HTML escape: every character it must turn, and what a value that is not a string becomes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { esc, escStrict } from '../esc.js';

test('esc turns & < > " and \' and nothing else', () => {
  assert.equal(esc('&'), '&amp;');
  assert.equal(esc('<'), '&lt;');
  assert.equal(esc('>'), '&gt;');
  assert.equal(esc('"'), '&quot;');
  assert.equal(esc("'"), '&#39;');
  assert.equal(esc(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(esc('plain text 1 + 2\n`ok`'), 'plain text 1 + 2\n`ok`');
  assert.equal(esc('&amp;'), '&amp;amp;');
});

test('esc: null and undefined are empty, other values are written as String() writes them', () => {
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
  assert.equal(esc(0), '0');
  assert.equal(esc(false), 'false');
  assert.equal(esc(12.5), '12.5');
  assert.equal(esc(['a<', 'b']), 'a&lt;,b');
});

test('escStrict is the copy that had no `?? \'\'`: null and undefined are written out', () => {
  assert.equal(escStrict(null), 'null');
  assert.equal(escStrict(undefined), 'undefined');
  assert.equal(escStrict(0), '0');
  assert.equal(escStrict(`<'">&`), '&lt;&#39;&quot;&gt;&amp;');
});
