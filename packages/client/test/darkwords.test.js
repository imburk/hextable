// #2137: the dark under the sight rules `rooms` and `los` is said from what a player was already sent: an attack's `why`, and the `lightBand` event.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saysDark, darkAttack, darkAttackWords, nightWords } from '../hints.js';

const jed = { name: 'Jed', lit: false, darkvision: 0, torch: 'Light a torch' };
const hero = (id) => id === 'jed';
const atk = (extra) => ({ type: 'attack', actor: 'gob', target: 'jed', mode: 'adv', why: ['attacker in darkness'], ...extra });

test('the sight rules that are not told otherwise: rooms (the default) and los, not light', () => {
  assert.equal(saysDark({}), true);
  assert.equal(saysDark({ sight: 'los' }), true);
  assert.equal(saysDark({ sight: 'light' }), false);
});

test('an attack darkness made worse for my hero, from either side; nothing else', () => {
  assert.deepEqual(darkAttack(atk(), hero), { hero: 'jed', foe: 'gob', kind: 'adv' });
  assert.deepEqual(darkAttack(atk({ actor: 'jed', target: 'gob', mode: 'dis', why: ['target in darkness'] }), hero), { hero: 'jed', foe: 'gob', kind: 'dis' });
  assert.equal(darkAttack(atk({ actor: 'jed', target: 'gob', why: ['attacker in darkness'] }), hero), null, 'the dark helped my hero');
  assert.equal(darkAttack(atk({ target: 'other' }), hero), null, 'not my hero');
  assert.equal(darkAttack(atk({ why: ['prone'] }), hero), null);
  assert.equal(darkAttack(atk({ actor: null }), hero), null, 'a trap');
  assert.equal(darkAttack({ type: 'save' }, hero), null);
});

test('the words name the roll and the torch: only one carried is offered, none when lit or the dark is magical', () => {
  assert.equal(darkAttackWords({ kind: 'adv', hero: jed, foe: 'Goblin' }), 'Too dark for Jed to see Goblin: it attacks with Advantage. Light a torch (Items).');
  assert.equal(darkAttackWords({ kind: 'dis', hero: { ...jed, torch: null }, foe: 'Goblin' }), 'Too dark for Jed to see Goblin: Disadvantage. A torch or lamp would help.');
  assert.equal(darkAttackWords({ kind: 'dis', hero: { ...jed, lit: true }, foe: 'Goblin' }), 'Too dark for Jed to see Goblin: Disadvantage.');
  assert.equal(darkAttackWords({ kind: 'dis', hero: jed, foe: 'Goblin', magic: true }), 'Too dark for Jed to see Goblin: Disadvantage.');
});

test('night falling: the heroes who cannot see are named; not at dusk, under moonlight, under sight light, or when all can see', () => {
  const night = { type: 'lightBand', band: 'night' }, ana = { ...jed, name: 'Ana', torch: null };
  assert.equal(nightWords(night, {}, [jed, ana, { ...jed, name: 'Elf', darkvision: 60 }]), 'It is dark outdoors. Jed and Ana have no light or Darkvision. Light a torch (Items).');
  assert.match(nightWords(night, {}, [jed, { ...jed, name: 'Tavin', torch: 'Light a lamp' }]), / Light a torch or lamp \(Items\)\.$/);
  assert.equal(nightWords(night, { sight: 'los' }, [ana]), 'It is dark outdoors. Ana has no light or Darkvision. A torch or lamp would help.');
  assert.equal(nightWords({ type: 'lightBand', band: 'dusk' }, {}, [jed]), '');
  assert.equal(nightWords(night, { night: 'moon' }, [jed]), '');
  assert.equal(nightWords(night, { sight: 'light' }, [jed]), '');
  assert.equal(nightWords(night, {}, [{ ...jed, lit: true }]), '');
});

test('the page says it: each event goes through darkSay, for players and solo', () => {
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(src, /\n {2}darkSay\(ev\);/);
});
