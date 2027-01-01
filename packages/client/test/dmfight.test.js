// #2249: the DM's fight on a hosted table. The pure parts are imported as they are (hints.js has no imports); what the page does with them is read from app.js, and the dmhero smoke pass plays it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'hextable-dmfight-'));
cpSync(join(root, 'client'), dir, { recursive: true });
cpSync(join(root, 'rules', 'src'), join(dir, 'shared'), { recursive: true });
const imp = (f) => import(pathToFileURL(join(dir, f)));
const { dmTurnWords, dmStrikeWords } = await imp('hints.js');
const { fightLookIds } = await imp('nexttarget.js');
const src = readFileSync(join(root, 'client', 'app.js'), 'utf8');

test('the DM with a foe selected is told whose turn it is, and the button names the attack and the hero', () => {
  assert.equal(dmTurnWords('Zaarth', 'Gargoyle 3'), "Zaarth's turn. Gargoyle 3 is selected.");
  assert.equal(dmTurnWords('Zaarth', 'Gargoyle 3', 'no action left'), "Zaarth's turn. Gargoyle 3 is selected. no action left.");
  assert.equal(dmStrikeWords('Greatsword', 'Zaarth'), "Attack it with Greatsword (Zaarth's turn)");
  assert.equal(dmStrikeWords('Longsword', 'Zaarth', 15), "Walk 15 ft to it, then attack with Longsword (Zaarth's turn)");
  assert.equal(dmStrikeWords('', 'Zaarth'), "Attack it (Zaarth's turn)");
});

test('the button is the player\'s own tap, never for a hero a connected player plays, and not while beats play', () => {
  assert.match(src, /if \(myTurn && tapped\.id !== e\.id && tapsAt\(e, tapped\)\) return tapFoe\(e, tapped, hit\.pointer, asked\);/);
  assert.match(src, /tapFoe\(o\.e, o\.f, fingerNow\(\) \? 'touch' : 'mouse', asked, true\);/);
  assert.match(src, /\(playedByOther\(e\) && playerHere\(e\.id\)\)/);
  assert.match(src, /const o = dmOffer\(\); if \(!o \|\| o\.why \|\| skipping\(\)\) return;/);
  assert.match(src, /!isDM\(\) \|\| T\.readOnly/);
  assert.match(src, /e\.side === 'party' \? !T\.solo && /);       // #2418: a solo table's own heroes are still tapped as ever; a foe run by hand is offered there too
});

test('a fight\'s opening look: the creature up, then the rest of the order nearest first, without the dead and the hidden', () => {
  const at = (id, x, more = {}) => [id, { id, pos: { x }, ...more }];
  const S = { entities: Object.fromEntries([at('up', 0), at('far', 9), at('near', 2), at('dead', 1, { dead: true }), at('hid', 1, { hidden: true }), at('out', 1)]), encounter: { order: ['far', 'dead', 'up', 'hid', 'near'].map((id) => ({ id })) } };
  assert.deepEqual(fightLookIds(S, 'up', (a, b) => Math.abs(a.x - b.x)), ['up', 'near', 'far']);
});

test('the DM\'s screen frames the fight once, and the first turn\'s own event leaves that look alone', () => {
  assert.match(src, /R\.frame\(ids, rect, \{ snap: reducedMotion\(\), near: true \}\)/);
  assert.match(src, /const opened = fightOpened === ev\.id; fightOpened = null;/);
  assert.match(src, /followTurn\(\) && !opened && !turnFrame\(ev\.id\)/);
  assert.match(src, /if \(innerWidth <= NARROW_PX\) return void R\.focus\(up\.id, reducedMotion\(\)\);\n  const G/);       // a phone looks as before
});

test('the die\'s sheet on a phone keeps the view while the hero is on the map (Fireball left foes off it)', () => {
  assert.match(src, /goToActive\(\{ keep: true \}\)/);
  assert.match(src, /if \(!\(keep && innerWidth <= NARROW_PX && \(coming \|\| inView\(R\.bodyOf\(e\.id\), clearMap\(\)\)\)\)\) R\.focus\(e\.id, reducedMotion\(\)\);/);
});
