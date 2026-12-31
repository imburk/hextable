// #1763: the aim hint for a save that ignores cover (Sacred Flame, #1749) carries no cover words; an attack roll's hint still does.
// app.js runs a page when imported, so it is read as text; the engine's own list is the one the client imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../rules/src/engine.js';      // the rules package has import cycles; the engine first, as the client loads it
import { SAVES_PAST_COVER } from '../../rules/src/effects.js';

const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const fn = app.match(/function coverHint\(e, ids, spellId\) \{[\s\S]*?\n\}\n/)?.[0] ?? '';

test('coverHint answers nothing for a spell on the engine list, before it asks about cover', () => {
  assert.ok(SAVES_PAST_COVER.has('sacred-flame'));
  assert.match(app, /import \{ SAVES_PAST_COVER \} from '\.\/shared\/effects\.js'/);
  assert.ok(fn, 'coverHint takes the spell id');
  assert.ok(fn.indexOf("if (SAVES_PAST_COVER.has(spellId)) return ''") > 0);
  assert.ok(fn.indexOf('SAVES_PAST_COVER') < fn.indexOf('knownCover'));
});

test('the spell aim hint passes the spell id; the weapon attack hints still name cover', () => {
  assert.match(app, /coverHint\(e, hl\.targets \?\? \[\], sp\.id\)/);
  assert.equal((app.match(/coverOnly\(e, hl\.targets\)/g) ?? []).length, 2, 'attack aims keep the cover beside the foe');
});

test('the coverHint itself, run with a stub, is empty for Sacred Flame and not for another spell', () => {
  const body = fn.replace('function coverHint', 'return function coverHint');
  const make = new Function('SAVES_PAST_COVER', 'inTheFight', 'S', 'isDM', 'knownCover', 'coverOf', 'COVER_NAME', 'name', 'sightOf', 'coverWhy', 'inTheWay', body);       // #1966: coverHint also asks sightOf for light and unseen (aimlight.js), and #2355 what makes the cover (aimrange.js); stubs that say nothing
  const h = make(SAVES_PAST_COVER, (S, ids) => ids, { entities: { a: { id: 'a' } } }, () => false, null, () => 'half', { half: 'half cover' }, () => 'Ash', () => new Map(), (c) => c, () => []);
  assert.equal(h({}, ['a'], 'sacred-flame'), '');
  assert.equal(h({}, ['a'], 'toll-the-dead'), ' (Ash: half cover)');
});
