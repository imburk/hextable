// The front page (#2118): one plain sentence, a picture of a fight and Try it now; Join is secondary; the seat code is a small link. Read from the page's own files, as
// millstart.test.js reads the start screen: what the browser does with them is looked at by eye and by the start screen's smoke passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homeOf, panelFor } from '../startscreen.js';

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url));
const html = String(file('index.html')), css = String(file('style.css')), app = String(file('app.js'));
const at = (id) => { const i = html.indexOf(`id="${id}"`); assert.ok(i >= 0, `index.html has no ${id}`); return i; };

test('the first line says what this is', () => {
  assert.match(html, /<p id="lobby-intro">Play fifth-edition-compatible adventures with friends in your browser, in&nbsp;3D\. The game knows the rules\.<\/p>/);
});

test('a picture and Try it now come before the three choices, outside every panel', () => {
  assert.ok(at('lobby-intro') < at('lobby-remember') && at('lobby-remember') < at('lobby-hero'), 'a table to rejoin comes before the picture');
  assert.ok(at('lobby-hero') < at('lobby-try') && at('lobby-try') < at('start-choices'));
  assert.match(html, /<button type="button" id="lobby-try">Try it now<\/button>/);
  assert.equal(homeOf('lobby-try'), null);
  assert.equal(panelFor('#lobby-try', 'host'), null);
});

test('the picture is committed, small, described, and the size the page says', () => {
  const img = /<div id="lobby-hero">\s*<img src="\.\/frontpage\.png" width="(\d+)" height="(\d+)" alt="([^"]+)">/.exec(html);
  assert.ok(img, 'the picture is in the hero');
  const png = file('frontpage.png');
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(img[1]), Number(img[2])]);
  assert.ok(png.length < 150_000, `${png.length} bytes is too big for a front page`);
});

test('Try it now is The Flooded Mill in one tap, and an ordinary solo game in a build without it; it waits while the mill is opening', () => {
  assert.match(app, /\$\('lobby-mill'\)\.onclick = tapMill;/);
  assert.match(app, /\$\('lobby-try'\)\.onclick = \(ev\) => \(millAt\(\) \? tapMill\(ev\) : \$\('lobby-solo'\)\.click\(\)\);/);
  assert.match(app, /const tapMill = .*hasSoloGame\(windowSoloKey\(\)\) \? twoTap\(.*'Tap again to replace the saved game'/, 'a saved game is asked about first');
  assert.match(app, /\$\('lobby-try'\)\.disabled = \$\('host-mill'\)\.disabled = true/);
});

test('Join is gold only on an invite link, and nothing is put over it there', () => {
  assert.match(css, /#lobby-host, #lobby-card\.invited #lobby-join \{ background: var\(--accent\)/);
  assert.doesNotMatch(css, /#lobby-host, #lobby-join \{/);
  assert.match(css, /#lobby-card\.invited #lobby-hero,[^{]*\{ display: none; \}/);
  assert.match(css, /#lobby-card\.start-open:not\(\.invited\) #lobby-intro \{ display: none; \}/, 'an opened choice has the room to itself');
  assert.match(app, /classList\.add\('invited'\)/);
  assert.match(app, /classList\.remove\('invited'\)/);
});

test('"I have a seat code" sits beside the table code\'s label and takes no row of its own', () => {
  assert.match(html, /<div class="code-head"><label for="lobby-code">Table code<\/label><button type="button" id="seat-open" aria-expanded="false" aria-controls="seat-form">I have a seat code<\/button><\/div>/);
  assert.ok(at('seat-open') < at('lobby-code') && at('lobby-code') < at('seat-form'));
  assert.match(css, /#seat-open \{[^}]*text-decoration: underline/);
  assert.equal(homeOf('seat-open'), 'play');
});
