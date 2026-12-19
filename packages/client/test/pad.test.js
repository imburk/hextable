// The pad check page (#1836): pad.html, padtest.js and padtest.css stand alone, load no game code, use no inline script, and stay in plain syntax.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const read = (f) => readFileSync(fileURLToPath(new URL('../' + f, import.meta.url)), 'utf8');
const html = read('pad.html'), js = read('padtest.js'), css = read('padtest.css');

test('the page loads its own script and style and no inline script', () => {
  assert.match(html, /<script src="\.\/padtest\.js" defer><\/script>/);
  assert.match(html, /href="\.\/padtest\.css"/);
  assert.equal([...html.matchAll(/<script\b[^>]*>/g)].filter((m) => !/\bsrc=/.test(m[0])).length, 0, 'an inline script');
  assert.doesNotMatch(html, /\son[a-z]+=/i, 'an inline handler');
  assert.doesNotMatch(html + js, /shared\/|import\s|fetch\(|XMLHttpRequest|WebSocket|sendBeacon/, 'game code or a network call');
  assert.ok(css.length > 500);
});

test('every id the script looks up is on the page', () => {
  const ids = new Set([...js.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]).concat([...js.matchAll(/(?:setText|fillTable)\('([\w-]+)'/g)].map((m) => m[1])));
  assert.ok(ids.size > 20);
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), `no #${id}`);
});

test('the script is plain syntax: no arrows, let, const, ?. ?? or template strings', () => {
  const code = js.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const [re, what] of [[/=>/, 'arrow'], [/\b(let|const|class|async|await)\b/, 'keyword'], [/\?\./, '?.'], [/\?\?/, '??'], [/`/, 'template string']])
    assert.doesNotMatch(code.replace(/'[^'\n]*'/g, "''"), re, what);
  new vm.Script(js);
});

test('with no browser features at all the script loads quietly and says "nothing arrived"', () => {
  const ctx = { window: {} };
  ctx.window = ctx; // a global with no document: the script stops after its pure helpers
  vm.createContext(ctx);
  vm.runInContext(js, ctx);
  const P = ctx.padPure;
  assert.equal(P.NONE, 'nothing arrived');
  assert.equal(P.count(0), 'nothing arrived');
  assert.equal(P.count(3), '3');
  assert.equal(P.toText([['a', 'b']], [['A', 'x', 'y']]), 'a: b\nGuided list (run 1 | run 2):\n  A: x | y');
  assert.ok(P.STEPS.length >= 20);
  for (const s of P.STEPS) assert.ok(P.ACCEPT[s[2]], s[0]);
});
