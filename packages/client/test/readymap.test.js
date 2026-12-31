// The atlas's ready map (readymap.js; #2369): a picture drawn by code, with no words, kept as a navigation map whose scale is set.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply } from '../../rules/src/engine.js';
import { newGame } from '../../rules/src/scenario.js';
import { NAV_SCALES } from '../../rules/src/worldpack.js';
import { READY_MAP, readySvg } from '../readymap.js';

const DM = { role: 'dm', userId: 'dm' };

test('the ready map is one picture, the same every time, with no words and nothing fetched', () => {
  const svg = readySvg();
  assert.equal(svg, readySvg());
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.endsWith('</svg>'));
  assert.ok(svg.includes(`width="${READY_MAP.size[0]}" height="${READY_MAP.size[1]}"`), 'it is rasterised at the size the pins are counted in');
  assert.doesNotMatch(svg, /<(text|image|foreignObject|script)\b|href=|NaN|undefined|Infinity/);
  assert.doesNotMatch(svg.replace('http://www.w3.org/2000/svg', ''), /https?:|data:/);
});

test('its scale is set, so a route between two pins gets its length', () => {
  const s = newGame(5), ok = (a) => { const r = apply(s, { type: 'atlasEdit', ...a }, DM); assert.ok(r.ok, r.error); return r.events.find((e) => e.type === 'atlasEdited'); };
  assert.ok(NAV_SCALES.includes(READY_MAP.scale));
  assert.equal((READY_MAP.size[0] * READY_MAP.miles) / 100, READY_MAP.across, 'the words on the DM\'s card');
  const node = ok({ op: 'node', do: 'add', name: READY_MAP.name, image: 'store-ready-0001', size: READY_MAP.size, scale: READY_MAP.scale, miles: READY_MAP.miles }).node;
  const pin = (name, at) => ok({ op: 'pin', do: 'add', node, at, name }).pin;
  const from = pin('West', [500, 750]), to = pin('East', [1500, 750]);
  ok({ op: 'route', do: 'add', node, from, to, mode: 'foot' });
  assert.equal(s.world.routes[0].miles, 30);
});
