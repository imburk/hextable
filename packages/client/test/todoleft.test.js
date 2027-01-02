// #1819 (2): every card of the DM's tray starts with one line that says what is left for the DM, and the rest is folded under "More". The line of a spell's standing note comes from the
// spell's own data: Moonbeam (an assist spell the engine rolls and applies, and whose area its caster may move) is one line and a fold, not ten lines of rules.
// Laid out beside the rules as ./shared, as todocards.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'todoleft-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initTodo, leftLine, standingSpell } = await import(pathToFileURL(join(tmp, 'todo.js')));
const { cardFacts, noteManual } = await import(pathToFileURL(join(tmp, 'shared/todo.js')));
const { typedGame } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/typed.js')));
const { CONTENT } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));

const field = () => { const s = typedGame(5); s.encounter = null; return s; };
const standing = (s, spell, extra = {}) => { noteManual(s, { type: 'manual', actor: 'wizard', name: spell.name, partial: true, text: spell.text, ...extra }); return s.todo.cards.at(-1); };
const drawn = (s) => {
  const mount = { hidden: true, innerHTML: '', addEventListener() {}, contains: () => true, querySelector: () => null };
  initTodo({ mount, state: () => s, isDM: () => true, act() {}, toast() {}, place() {} }).sync();
  return mount.innerHTML;
};
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('Moonbeam: one line, "Move the column ... if the caster asks", and the whole description folded under More', () => {
  const s = field(), sp = CONTENT.spells.moonbeam;
  assert.equal(sp.tier, 'assist');
  const c = standing(s, sp);
  assert.equal(standingSpell(c)?.id, 'moonbeam');
  const l = leftLine(c, cardFacts(c, s));
  assert.equal(l.line, 'Move the column up to 60 feet if the caster asks. The DM reverts shape-shifters.');     // #2354: the DM's part, in place of what the game rolled
  assert.equal(l.more, sp.text);
  const html = drawn(s);
  assert.match(html, /class="todo-text todo-left">Move the column up to 60 feet if the caster asks\./);
  const fold = html.match(/<details class="todo-fold" data-fold="\d+:text"><summary>More<\/summary>([\s\S]*?)<\/details>/);
  assert.ok(fold, 'a fold called More');
  assert.ok(fold[1].includes('pale light'), 'the description is in it');
  assert.ok(!html.slice(0, html.indexOf('<details')).includes('pale light'), 'and nowhere above it');
  assert.ok(!/ open[ >]/.test(html.match(/<details class="todo-fold" data-fold="\d+:text">/)[0]), 'closed to begin with');
});

// Every SRD assist spell names a part for the DM (#2354), so "Nothing to do" is pinned on the pack's spells with that sentence taken out for the length of the test.
const bare = (sp) => { const text = sp.text; sp.text = text.split(/(?<=[.!?])\s+(?=[A-Z])/).filter((x) => !/\bDM\b/.test(x)).join(' '); return () => { sp.text = text; }; };
test('an assist spell with nothing to move says there is nothing to do, and what the game rolled', () => {
  const s = field();
  for (const id of ["dragons-breath", "mage-armor", "bless"]) {
    const sp = CONTENT.spells[id]; if (!sp || sp.tier !== 'assist') continue;
    const back = bare(sp);
    try { if (!sp.again?.move) assert.match(leftLine(standing(s, sp), cardFacts(standing(s, sp), s)).line, /^Nothing to do: the game (rolled the [a-z, ]+|applied it)\.$/, id); } finally { back(); }
  }
  const sp = Object.values(CONTENT.spells).find((x) => x.tier === 'assist' && !x.again && x.effects?.some((e) => e.save) && JSON.stringify(x.effects).includes('"damage"'));
  assert.ok(sp, 'some assist spell with a save and damage and no moving');
  const back = bare(sp);
  try {
    const c = standing(s, sp);
    assert.equal(leftLine(c, cardFacts(c, s)).line, 'Nothing to do: the game rolled the saves and the damage.');
  } finally { back(); }
});

test('a manual spell\'s standing note says the game applied none of it, and its asks stay on the card', () => {
  const s = field(), sp = Object.values(CONTENT.spells).find((x) => x.tier === 'manual' && /\bsave\b/i.test(x.text));
  const c = standing(s, sp);
  const l = leftLine(c, cardFacts(c, s));
  assert.equal(l.line, `The game applied none of ${sp.name}: you do it.`);
  assert.equal(l.more, sp.text);
});

test('an engine note is its first sentence, and the rest, if there is any, is folded; a one-sentence note has no More', () => {
  const s = field();
  const long = noteManual(s, { type: 'manual', actor: 'wizard', name: 'A note', partial: true, text: 'The glyph is set off. It makes a Dexterity saving throw against DC 14. The DM rolls the damage.' }) ?? s.todo.cards.at(-1);
  const c1 = s.todo.cards.at(-1), l1 = leftLine(c1, cardFacts(c1, s));
  assert.equal(l1.line, 'The glyph is set off.');
  assert.match(l1.more, /Dexterity saving throw/);
  noteManual(s, { type: 'manual', actor: 'fighter', name: 'Short', partial: true, text: 'The DM moves the cart.' });
  const c2 = s.todo.cards.at(-1), l2 = leftLine(c2, cardFacts(c2, s));
  assert.deepEqual(l2, { line: 'The DM moves the cart.', more: '' });
  const html = drawn(s);
  const cardHtml = html.split('<article').filter((x) => x.includes('Short'))[0];
  assert.ok(!cardHtml.includes('>More<'), 'no fold for a one-sentence note');
  assert.match(html, />More<\/summary>/);
  assert.ok(plain(html).includes('Ask for a Dexterity save, DC 14.'), 'what to ask stays on the card');
});

test('a "You run" card says nothing is rolled for you, with its abilities under More', () => {
  const c = { n: 9, kind: 'run', actor: 'm1', name: 'Goblin Warrior 1', why: 'added', runs: [{ name: 'Spellcasting', text: 'It casts.' }], ids: [] };
  const l = leftLine(c, cardFacts(c, field()));
  assert.match(l.line, /^Nothing is rolled or applied for you/);
});

// #2453: a fire among many objects left the DM one long list.
test('a fire note that names many objects says what to decide and folds the list', () => {
  const text = 'Fireball: Crate 1, Crate 2, Barrel, Table, Chair in the area have no burning state. The DM says whether they are flammable and starts them burning.';
  const c = { kind: 'manual', name: 'Fireball', text };
  const l = leftLine(c, cardFacts(c, { entities: {} }));
  assert.equal(l.line, 'You decide what catches fire: 5 things in the area, among them Crate 1, Crate 2, Barrel. The game set none of them alight.');
  assert.equal(l.more, text);
  const commas = { kind: 'manual', name: 'Fireball', text: 'Fireball: Crate, Crate, Statue (stone, west), Barrel in the area have no burning state. The DM says whether they are flammable and starts them burning.' };
  assert.equal(leftLine(commas, cardFacts(commas, { entities: {} })).line, 'You decide what catches fire: 4 things in the area, among them Crate, Crate, Statue (stone, west). The game set none of them alight.');
  const few = { kind: 'manual', name: 'Fireball', text: 'Fireball: Crate, Barrel in the area have no burning state. The DM says whether they are flammable and starts them burning.' };
  assert.equal(leftLine(few, cardFacts(few, { entities: {} })).line, 'Fireball: Crate, Barrel in the area have no burning state.', 'a short list is left as it was');
});
