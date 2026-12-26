// The DM's cheat-sheet cards (docs/specs/table-ui.md, "DM cards"): what a card shows for each kind of hand-off, and which existing DM actions its buttons send.
// The model (`cardFacts`, rules/src/todo.js) is tested from events in to card fields out; the drawing (client/todo.js) is run against a stand-in for its mount, laid out
// beside the rules as ./shared the way the page has them (as waitwords.test.js does).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'todocards-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { initTodo } = await import(pathToFileURL(join(tmp, 'todo.js')));
const { cardFacts, noteManual, splitWords } = await import(pathToFileURL(join(tmp, 'shared/todo.js')));
const { typedGame } = await import(pathToFileURL(join(here, '../../rules/test/fixtures/typed.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { CONTENT } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));

const DM = { role: 'dm', userId: 'dm' };
const field = () => { const s = typedGame(5); s.encounter = null; s.settings.autoEngage = false; return s; };
const card = (s) => s.todo.cards.at(-1);
const note = (s, text, extra = {}) => { noteManual(s, { type: 'manual', actor: 'wizard', name: 'A note', partial: true, text, ...extra }); return card(s); };

test('a save card: what happened in a line, the save and its DC from the engine\'s own words', () => {
  const s = field();
  const c = note(s, 'Goblin Warrior 1 is bound by the glyph. It makes a Dexterity saving throw against DC 14 or takes 8d6 fire damage, half as much on a success. The DM rolls it.');
  const f = cardFacts(c, s);
  assert.equal(f.happened, 'Goblin Warrior 1 is bound by the glyph.');
  assert.deepEqual(f.save, { ability: 'dex', dc: 14 });
  assert.deepEqual(f.damage, { dice: '8d6', amount: null, type: 'fire', half: true });
  assert.deepEqual(f.asks, ['Ask for a Dexterity save, DC 14.', 'Damage: 8d6 fire, half on a success.']);
  assert.ok(f.numbers);
  assert.deepEqual(f.targets, ['m1', 'wizard'], 'the creature the words name, then the actor');
});

test('a damage card: a fixed amount, its type, a condition it names, the check and its DC', () => {
  const s = field();
  const f = cardFacts(note(s, 'Brenna takes 7 fire damage at once and is Prone. The DM rolls an Intelligence (Investigation) check, DC 14, to spot the trap.'), s);
  assert.deepEqual(f.damage, { dice: null, amount: 7, type: 'fire', half: false });
  assert.deepEqual(f.check, { what: 'Investigation', dc: 14 });
  assert.deepEqual(f.conditions, ['prone']);
  assert.deepEqual(f.targets, ['fighter', 'wizard']);
  assert.ok(f.asks.includes('Ask for an Investigation check, DC 14.') && f.asks.includes('Damage: 7 fire.') && f.asks.includes('Conditions named: Prone.'));
});

test('healing is read the same way', () => {
  const s = field();
  const f = cardFacts(note(s, 'Pip regains 2d4+2 Hit Points from the potion.'), s);
  assert.deepEqual(f.heal, { dice: '2d4+2', amount: null });
  assert.equal(f.damage, null);
  assert.ok(f.numbers);
});

test('a words-only card has no numbers, no save and no buttons to offer but Dismiss', () => {
  const s = field();
  const f = cardFacts(note(s, 'The diamond dust is for the DM to take. The glyph does not shed light: the DM sets the light.'), s);
  assert.equal(f.save, null); assert.equal(f.check, null); assert.equal(f.damage, null); assert.equal(f.heal, null);
  assert.deepEqual(f.conditions, []); assert.deepEqual(f.asks, []); assert.equal(f.numbers, false);
  assert.match(f.more, /light/);
});

test('a number the card does not carry is never made up: a save with no DC says so, and "6" in "3d6" is not an amount', () => {
  const s = field();
  const f = cardFacts(note(s, 'Pip makes a Wisdom save or takes 3d6 psychic damage.'), s);
  assert.equal(f.save.dc, null);
  assert.equal(f.damage.amount, null);
  assert.equal(f.damage.dice, '3d6');
  assert.deepEqual(f.asks, ['Ask for a Wisdom save (the card gives no DC).', 'Damage: 3d6 psychic.']);
  assert.equal(cardFacts(note(s, 'The goblin is 10 feet from the wall.'), s).damage, null);
});

test('a DC written as a formula is not shown as its bare base (Intimidating Presence, in the pack\'s own words)', async () => {
  const s = field();
  const { barbarian } = await import(pathToFileURL(join(tmp, 'shared/content/srd52/classes/barbarian.js')));
  const feat = JSON.stringify(barbarian) && (function find(x) { if (Array.isArray(x)) { for (const y of x) { const r = find(y); if (r) return r; } } else if (x && typeof x === 'object') { if (x.name === 'Intimidating Presence' && x.text) return x; for (const v of Object.values(x)) { const r = find(v); if (r) return r; } } return null; })(barbarian);
  assert.match(feat.text, /DC 8 \+/, 'the pack\'s text is a formula');
  const f = cardFacts(note(s, feat.text), s);
  assert.equal(f.save.dc, null);
  assert.match(f.asks[0], /the card gives no DC/);
  for (const text of ['Make a Wisdom save, DC 10 + your level.', 'Make a Wisdom save, DC 8 plus the modifier.']) assert.equal(cardFacts(note(s, text), s).save.dc, null);
  assert.equal(cardFacts(note(s, 'Make a Wisdom save, DC 14, or be Frightened.'), s).save.dc, 14, 'a bare DC still counts');
});

test('a manual spell\'s standing note takes its save, damage and DC from the spell\'s own data and the caster\'s own DC; an assist spell\'s shows words only', () => {
  const s = field();
  s.entities.wizard.spells.push('dragons-breath', 'burning-hands');
  const db = CONTENT.spells['dragons-breath'];
  const c = note(s, db.text, { name: db.name, standing: 'manual', spell: 'dragons-breath' });
  const f = cardFacts(c, s, { dcOf: (e, id) => 8 + e.prof + Math.floor((e.abil.int - 10) / 2) });
  assert.equal(f.save.ability, 'dex');
  assert.ok(Number.isInteger(f.save.dc) && /Tavin's spell save DC/.test(f.save.dcWords));
  assert.equal(f.damage.dice, '3d6'); assert.equal(f.damage.half, true);
  assert.equal(cardFacts(c, s).save.dc, null, 'with no DC lent, none is shown');
  assert.equal(cardFacts({ ...c, text: `${db.text} (changed)` }, s, { dcOf: () => 99 }).save.dc, null, 'a different note under the same name is not the spell: no DC is lent for it');
  const bh = CONTENT.spells['burning-hands'];
  const a = cardFacts(note(s, bh.text, { name: bh.name, standing: 'assist', spell: 'burning-hands' }), s, { dcOf: () => 13 });
  assert.deepEqual([a.asks, a.numbers, a.save, a.damage], [[], false, null, null], 'the engine rolled that save and damage already');
  assert.match(a.happened, /15-foot cone/);
});

test('a condition the engine already put on every creature a note names is not offered again', () => {
  const s = field();
  const c = note(s, 'Goblin Warrior 1 is Charmed and Prone. Nothing ends it yet: the DM removes it.');
  assert.deepEqual(cardFacts(c, s).conditions, ['charmed', 'prone']);
  s.entities.m1.cond.charmed = {}; s.entities.wizard.cond.charmed = {};
  assert.deepEqual(cardFacts(c, s).conditions, ['prone']);
});

test('a "You run" card shows its words and Dismiss, no numbers', () => {
  const f = cardFacts({ kind: 'run', actor: 'm1', name: 'Mage', runs: [{ name: 'Spellcasting', text: 'DC 13, 3d6 fire damage' }], why: 'added' }, field());
  assert.equal(f.numbers, false); assert.deepEqual(f.asks, []); assert.deepEqual(f.targets, []);
});

test('the first line is cut at a sentence, or at 160 characters', () => {
  assert.deepEqual(splitWords('One. Two.'), { happened: 'One.', more: 'Two.' });
  const long = `${'word '.repeat(60)}end`;
  const w = splitWords(long);
  assert.ok(w.happened.length <= 160 && w.happened.endsWith('…'));
  assert.equal(w.more, long);
});

// ----- the drawing and the buttons, against a stand-in for the mount -----
function table(s) {
  const sent = [], toasts = [], on = {};
  const mount = { hidden: true, innerHTML: '', addEventListener: (t, fn) => { on[t] = fn; }, contains: () => true, querySelector: () => null };
  const TD = initTodo({ mount, state: () => s, isDM: () => true, act: (a) => { sent.push(a); return apply(s, a, DM).ok; }, toast: (t) => toasts.push(t), place: () => {} });
  // A tap: `data` are the button's data- attributes; `inCard` the card it sits in (its number); `inCr` set for a button of a creature's tool.
  const tap = (data, inCard, inCr = false) => {
    const el = { dataset: data, closest: (q) => (q === 'button' ? el : q === '.todo-card' ? (inCard === undefined ? null : { dataset: { n: String(inCard) } }) : q === '.todo-cr' ? (inCr ? { dataset: { id: inCr }, querySelector: () => null } : null) : null) };
    on.click({ target: el });
  };
  const type = (key, value) => on.input({ target: { dataset: { h: key }, value } });
  return { sent, toasts, mount, TD, tap, type, text: () => mount.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
}

test('a damage card draws a line, the asks, Apply HP and Dismiss; Apply HP sends the existing harm action with the amount typed', () => {
  const s = field();
  const c = note(s, 'Goblin Warrior 1 makes a Constitution saving throw against DC 13 or takes 12 poison damage.');
  const t = table(s); t.TD.sync();
  assert.match(t.mount.innerHTML, /data-face="hp"/); assert.match(t.mount.innerHTML, /data-done="1"/);
  assert.match(t.mount.innerHTML, /data-face="cond"[^>]*>Condition/, 'a card that names no condition still offers the pick when it has a save');
  assert.match(t.text(), /Ask for a Constitution save, DC 13\./); assert.match(t.text(), /Dismiss/);
  t.tap({ face: 'hp' }, c.n);
  assert.match(t.mount.innerHTML, /data-h="amount" value="12"/, 'the amount the card carries is filled in, and can be changed');
  assert.match(t.mount.innerHTML, /<option selected>poison<\/option>/);
  const hp = s.entities.m1.hp;
  t.type('amount', '5');
  t.tap({ go: 'quick' }, c.n);
  assert.deepEqual(t.sent, [{ type: 'harm', actor: 'm1', amount: 5, dtype: 'poison' }]);
  assert.equal(s.entities.m1.hp, hp - 5);
});

test('with dice and no fixed amount the field is empty, its placeholder the dice, and an empty amount is refused with a word', () => {
  const s = field();
  const c = note(s, 'Pip regains 2d4+2 Hit Points.');
  const t = table(s); t.TD.sync();
  t.tap({ face: 'hp' }, c.n);
  assert.match(t.mount.innerHTML, /data-mode="mend" aria-pressed="true"/);
  assert.match(t.mount.innerHTML, /placeholder="2d4\+2"/);
  t.tap({ go: 'quick' }, c.n);
  assert.deepEqual(t.sent, []); assert.equal(t.toasts.at(-1), 'Type how many Hit Points.');
  s.entities.rogue.hp = 3; t.TD.sync(); t.tap({ face: 'hp' }, c.n); t.tap({ face: 'hp' }, c.n);   // closed, then opened again
  t.type('amount', '4'); t.tap({ go: 'quick' }, c.n);
  assert.deepEqual(t.sent, [{ type: 'mend', actor: 'rogue', amount: 4 }]); assert.equal(s.entities.rogue.hp, 7);
});

test('Condition offers what the card names first and sends the existing condition action; the target can be picked', () => {
  const s = field();
  const c = note(s, 'Goblin Warrior 1 and Goblin Warrior 2 are Frightened and Prone while the spell holds.');
  const t = table(s); t.TD.sync();
  t.tap({ face: 'cond' }, c.n);
  assert.match(t.mount.innerHTML, /<optgroup label="On the card"><option value="frightened" selected>/);
  assert.match(t.mount.innerHTML, /data-target="m2"/);
  t.tap({ target: 'm2' }, c.n);
  t.tap({ go: 'quickCond' }, c.n);
  assert.deepEqual(t.sent, [{ type: 'condition', actor: 'm2', condition: 'frightened', on: true }]);
  assert.ok(s.entities.m2.cond.frightened && !s.entities.m1.cond.frightened);
});

test('Dismiss sends todoDone for that card (an undoable action), Dismiss all sends all, newest first', () => {
  const s = field();
  const a = note(s, 'First note for the DM.'), b = note(s, 'Second note for the DM.', { name: 'Other' });
  const t = table(s); t.TD.sync();
  assert.ok(t.mount.innerHTML.indexOf(`data-n="${b.n}"`) < t.mount.innerHTML.indexOf(`data-n="${a.n}"`), 'newest first');
  assert.doesNotMatch(t.mount.innerHTML, /data-face=/, 'no numbers: words only');
  t.tap({ done: String(a.n) }, a.n);
  assert.deepEqual(t.sent.at(-1), { type: 'todoDone', n: a.n });
  assert.deepEqual(s.todo.cards.map((c) => c.n), [b.n]);
  t.tap({ done: 'all' }, undefined);
  assert.deepEqual(t.sent.at(-1), { type: 'todoDone', all: true });
});

test('the old per-creature tools are still there, folded under "Tools"', () => {
  const s = field();
  const c = note(s, 'Brenna is hit by a falling beam.');
  const t = table(s); t.TD.sync();
  assert.match(t.mount.innerHTML, /<details class="todo-fold" data-fold="\d+:tools"><summary>Tools: Brenna, Tavin<\/summary>/);
  assert.match(t.mount.innerHTML, /data-tool="harm"/); assert.match(t.mount.innerHTML, /data-tool="ac"/);
  t.tap({ tool: 'harm' }, c.n, 'fighter');   // the old form still opens
  assert.match(t.mount.innerHTML, /data-go="harm"/);
});

test('what is typed survives a redraw, and a card another table sees never holds these facts', () => {
  const s = field();
  const c = note(s, 'Pip takes 4 fire damage.');
  const t = table(s); t.TD.sync(); t.tap({ face: 'hp' }, c.n); t.type('amount', '9');
  s.entities.fighter.hp -= 1; t.TD.sync();
  assert.match(t.mount.innerHTML, /data-h="amount" value="9"/);
  assert.equal(JSON.stringify(card(s)).includes('asks'), false, 'the facts are read when a card is drawn, never saved with it');
});

test('the files: the buttons send only harm, mend, condition, todoDone and a trap set safe; they are finger-sized; the page loads the card styles', () => {
  const js = readFileSync(join(here, '../todo.js'), 'utf8'), css = readFileSync(join(here, '../todo.css'), 'utf8');
  const sent = [...js.matchAll(/act\(\{ type: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(sent)].sort(), ['condition', 'harm', 'mend', 'setAc', 'setObject', 'todoDone']);      // setObject: a trap the party knows of, set safe from its note (#2210)
  assert.doesNotMatch(js, /Math\.random/);
  for (const sel of ['.todo-act', '.todo-done', '.todo-chips button, .todo-seg button']) assert.match(css.match(new RegExp(`${sel.replace(/[.,\s]/g, (c) => `\\${c === ' ' ? 's' : c}`)} \\{[^}]*\\}`))?.[0] ?? css, /min-height: (44|48)px/, sel);
  assert.match(readFileSync(join(here, '../index.html'), 'utf8'), /todo\.css/);
});

// ---------- Begin on a new table (#1728) ----------
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { valleyLeftovers, VALLEY_FOES } = await import(pathToFileURL(join(tmp, 'todo.js')));
const LEFT = (text) => ({ kind: 'manual', name: 'Left behind', text });

test('the valley\'s own foes are the starter scenario\'s', () => {
  assert.deepEqual(Object.values(newGame(3).entities).filter((e) => e.side !== 'party').map((e) => e.name), VALLEY_FOES);
});

test('"Left behind" for the valley\'s own foes is no card; for any other map or creature it stays', () => {
  const foes = VALLEY_FOES.join(', ');
  assert.equal(valleyLeftovers(LEFT(`6 creatures were left on The valley and are not kept: ${foes}. The map is not kept either. Stage or add them again if the party goes back.`)), true);
  assert.equal(valleyLeftovers(LEFT('One creature was left on The valley and is not kept: Wolf 1. The map is not kept either. Stage or add them again if the party goes back.')), true);
  assert.equal(valleyLeftovers(LEFT('2 creatures were left on The valley and are not kept: Wolf 1, Bandit 1. The map is not kept either. Stage or add them again if the party goes back.')), false, 'a creature the DM added');
  assert.equal(valleyLeftovers(LEFT('One creature was left on The cellar and is not kept: Wolf 1. The map is not kept either. Stage or add them again if the party goes back.')), false, 'another map');
  assert.equal(valleyLeftovers({ kind: 'manual', name: 'Bless', text: 'One creature was left on The valley and is not kept: Wolf 1. The map is not kept either.' }), false);
  assert.equal(valleyLeftovers(null), false);
});

test('the tray leaves the valley\'s leftovers out of its cards and its count', () => {
  const s = typedGame(5);
  s.todo = { cards: [{ n: 1, kind: 'manual', name: 'Left behind', text: 'One creature was left on The valley and is not kept: Wolf 1. The map is not kept either. Stage or add them again if the party goes back.', ids: [] }, { n: 2, kind: 'manual', name: 'A note', text: 'Do this.', ids: [] }] };
  const mount = { hidden: false, innerHTML: '', addEventListener() {}, querySelector() { return null; } };
  const td = initTodo({ mount, state: () => s, isDM: () => true, act() {}, toast() {}, place() {} });
  assert.equal(td.count(), 1);
  assert.deepEqual(td.cards().map((c) => c.n), [2]);
});
