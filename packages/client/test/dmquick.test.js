// #2143: DM tools leads with the four everyday tools, and the rare ones are behind one "Advanced" row. The page and app.js are read as text; the browser passes look at the layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('index.html'), app = read('app.js'), css = read('drawer.css');

test('the four everyday tools come before everything else a DM can do in DM tools, and each is wired', () => {
  const at = html.indexOf('id="dm-quick"');
  assert.ok(at > html.indexOf('<section id="dm"') && at < html.indexOf('id="dm-override"'));
  for (const id of ['dmq-add', 'dmq-roll', 'dmq-room', 'dmq-hurt']) {
    assert.equal(html.split(` id="${id}"`).length - 1, 1, id);
    assert.ok(app.includes(`$('${id}').onclick`), `${id} has a click`);
  }
});

test('water and tides, legendary creatures and model packs are moved behind the Advanced row, which starts shut', () => {
  assert.match(html, /id="dm-adv-bar" aria-expanded="false" aria-controls="dm-adv-body"/);
  assert.match(html, /<div id="dm-adv-body" hidden><\/div>/);
  const move = "$('dm-adv-body').append($('dm-water'), $('dm-legendary-box'), $('dm-models'));";
  assert.ok(app.includes(move));
  assert.ok(app.indexOf(move) < app.indexOf('mountFolds(screen)'), 'moved before the folds are made, so no empty Legendary bar is left in Creatures');
});

test('KT57-b: the DM tools row of the menu stays in sight however many heroes there are, and is not faded', () => {
  assert.match(css, /#menu-root #tab-dm \{ position: sticky; bottom: 0;/);
  assert.match(css, /#menu-root\.more:has\(#tab-dm:not\(\[hidden\]\)\) \{[^}]*mask-image: none/);
});
