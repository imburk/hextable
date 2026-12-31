// Spell materials (docs/specs/rules-expansion.md, R12; #2379): every SRD spell whose Material component has a cost or is used up says what it is, and its
// `gp` and `consumed` are compared here with the spell's own Components line in the SRD text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONTENT } from '../src/content/index.js';
import { lintEntry } from '../src/content/schema.js';
import { schemaOf } from '../src/content/shapes.js';
import { readEntry } from '../src/content/reader.js';

const TEXT = readFileSync(new URL('../../../reference/srd52/srd52-flow.txt', import.meta.url), 'utf8').split('\n').map((l) => l.replace(/^\f/, ''));
const SPELLS = Object.values(CONTENT.spells);
const FROM = TEXT.indexOf('Spell Descriptions');
const key = (s) => s.toLowerCase().replace(/[^a-z]/g, '');

// Every Components line of the spell chapter, joined over its two to four printed lines (to the closing bracket).
const BLOCKS = [];
for (let i = FROM; i < TEXT.length; i++) {
  if (!/^Components?:/.test(TEXT[i])) continue;
  let text = TEXT[i], k = i + 1;
  while (text.split('(').length > text.split(')').length && k < i + 8) text += ` ${TEXT[k++]}`;
  BLOCKS.push({ at: i, text });
}
const COSTS = /\b[GC]P\b|Copper Pieces|consum/;

// The text is read one column at a time, so a few pages put another spell's lines under a heading. These are named by the words of their own line
// (null: the spell's line has no cost; the one found under its heading belongs to the spell before it).
const BY_WORDS = {
  'programmed-illusion': '(jade dust worth 25+', 'private-sanctum': null, 'reverse-gravity': null, scrying: '(a focus worth 1,000+', 'secret-chest': '(a chest, 3 feet', 'summon-dragon': '(an object with the image of a dragon',
};

function blockOf(spell) {
  if (Object.hasOwn(BY_WORDS, spell.id)) return BY_WORDS[spell.id] === null ? null : BLOCKS.find((b) => b.text.includes(BY_WORDS[spell.id]));
  for (let i = FROM; i < TEXT.length; i++) {
    if (key(TEXT[i]) !== key(spell.name)) continue;
    let n = i + 1;
    while (!TEXT[n].trim()) n++;
    if (/^(Level \d [A-Z]|[A-Z][a-z]+ Cantrip)/.test(TEXT[n])) return BLOCKS.find((b) => b.at > n);
  }
  return null;
}

// What one line says, material by material: each price in gold pieces, and whether the words after it (before the next price) say it is consumed.
function said(text) {
  const prices = [...text.matchAll(/([\d,]+)\+? (GP|CP|Copper Pieces)/g)];
  const all = /all of which the spell consumes/.test(text);
  if (!prices.length) return [{ gp: undefined, consumed: /consum/.test(text) }];
  return prices.map((p, i) => ({
    gp: Number(p[1].replace(/,/g, '')) / (p[2] === 'GP' ? 1 : 100),
    consumed: all || /consum/.test(text.slice(p.index, prices[i + 1]?.index ?? text.length)),
  }));
}

test('each Components line with a price or a consumed material is one spell\'s `material`, with the same gp and consumed; no other spell has one', () => {
  const claimed = new Map();
  for (const spell of SPELLS) {
    const block = blockOf(spell);
    if (!block || !COSTS.test(block.text)) {
      assert.equal(spell.material, undefined, `${spell.id}: has a material, but its line has no price and nothing consumed`);
      assert.equal(spell.costly, undefined, `${spell.id}: costly, but its line has no price and nothing consumed`);
      continue;
    }
    assert.equal(claimed.has(block.at), false, `${spell.id} and ${claimed.get(block.at)} read the same line`);
    claimed.set(block.at, spell.id);
    assert.equal(spell.costly, true, `${spell.id}: ${block.text}`);
    assert.ok(spell.material, `${spell.id}: no material for ${block.text}`);
    // Coins are written per coin with their `count` (#2380: Gentle Repose's two Copper Pieces), and the line gives what they come to.
    assert.deepEqual([spell.material].flat().map((m) => ({ gp: m.coin ? m.gp * m.count : m.gp, consumed: m.consumed === true })), said(block.text), `${spell.id}: ${block.text}`);
  }
  const lines = BLOCKS.filter((b) => COSTS.test(b.text));
  assert.deepEqual(lines.filter((b) => !claimed.has(b.at)).map((b) => `${b.at + 1}: ${b.text}`), [], 'a line with a cost that no spell claims');
  assert.equal(lines.length, 58);
});

test('the three flags this set right: Programmed Illusion and True Strike have a priced component, Private Sanctum has none', () => {
  assert.deepEqual(CONTENT.spells['programmed-illusion'].material, { item: 'Jade Dust', gp: 25, stuff: true });
  assert.equal(CONTENT.spells['true-strike'].material.gp, 0.01);
  assert.equal(CONTENT.spells['private-sanctum'].costly, undefined);
});

const home = (more) => ({
  id: 'hb-t-gem-light', name: 'Gem Light', source: 'homebrew:t', level: 1, school: 'evocation', classes: ['wizard'], time: 'action', range: 'self', components: ['v', 'm'], costly: true,
  duration: 'instant', concentration: false, ritual: false, target: { self: true }, effects: [{ manual: 'A gem glows.' }], tier: 'manual', checked: false, text: 'A gem glows.', ...more,
});
const lint = (more) => lintEntry('spells', home(more), { pack: 't' });

test('the linter: one material or a list, closed keys, only on a costly spell; homebrew may leave it out, an SRD spell may not', () => {
  assert.deepEqual(lint({}), []);
  assert.deepEqual(lint({ material: { item: 'Opal', gp: 25, consumed: true, note: 'A blue one.' } }), []);
  assert.deepEqual(lint({ material: [{ item: 'Opal', gp: 0.07 }, { item: 'Salt', consumed: true }] }), []);
  const bad = (more, words) => assert.match(lint(more).join('\n'), words, JSON.stringify(more));
  bad({ material: { item: 'Opal', weight: 1 } }, /"weight" is not something a spell's material has/);
  bad({ material: [{ item: 'Opal', weight: 1 }] }, /"weight" is not something a spell's material has/);
  bad({ material: { gp: 5 } }, /`material\.item`/);
  bad({ material: { item: 'Opal', gp: 0 } }, /gp/);
  bad({ material: { item: 'Opal', gp: '5' } }, /gp/);
  bad({ material: { item: 'Opal', consumed: false } }, /consumed/);
  bad({ material: [] }, /one material or a list/);
  bad({ material: 'Opal' }, /material/);
  const { costly, ...free } = home({ material: { item: 'Opal' } });
  assert.match(lintEntry('spells', free, { pack: 't' }).join('\n'), /`material` is for a spell with `costly: true`/);
  const { material, ...srd } = CONTENT.spells.revivify;
  assert.match(lintEntry('spells', srd, { strict: false }).join('\n'), /says what its `material` is/);
});

test('the JSON Schema takes one material or a list, and no other key', () => {
  const defs = schemaOf('spell').$defs;
  assert.deepEqual(defs.spells.properties.material, { anyOf: [{ $ref: '#/$defs/material' }, { type: 'array', items: { $ref: '#/$defs/material' } }] });
  assert.deepEqual(Object.keys(defs.material.properties).sort(), ['also', 'coin', 'consumed', 'count', 'gp', 'item', 'note', 'says', 'stuff', 'together', 'weapon']);
  assert.deepEqual(defs.material.required, ['item']);
  assert.equal(defs.material.additionalProperties, false);
});

test('the reader says the material in words, and quotes a name that is the author\'s own', () => {
  const words = (e) => readEntry('spell', e, { strict: false }).lines.find((l) => l.startsWith('Material component:'));
  assert.equal(words(CONTENT.spells.revivify), 'Material component: a Diamond worth 300 GP or more, used up.');
  assert.equal(words(CONTENT.spells.clone), 'Material component: a Diamond worth 1000 GP or more, used up; and a Sealable Vessel worth 2000 GP or more (note: "It must be large enough to hold the creature being cloned.").');
  assert.equal(words(CONTENT.spells['glyph-of-warding']), 'Material component: Powdered Diamond worth 200 GP or more, used up.');
  assert.equal(words(home({ material: { item: 'Moon Opal', gp: 0.5 } })), 'Material component: a "Moon Opal" worth 50 CP (0.5 GP) or more.');
  assert.equal(words(home({})), undefined);
  assert.ok(readEntry('spell', home({ material: [5] }), { strict: false }).problems.some((p) => p.includes('`material`')));
});
