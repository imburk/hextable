// The creature a reaction question speaks of is brought into the clear part of the map on a phone (#1824): only one the viewer's own state has, with a place.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as lightprompt.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactioncard-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { askedAbout } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));

const st = { entities: { gob: { pos: { q: 1, r: 2 } }, nopos: {} } };

test('the creature a question speaks of: the one that acted, else the one acted on, and only one the viewer knows', () => {
  assert.equal(askedAbout({ by: 'gob' }, st), 'gob');
  assert.equal(askedAbout({ target: 'gob' }, st), 'gob');
  assert.equal(askedAbout({ by: 'unknown', target: 'gob' }, st), 'gob', 'a creature the view has no record of is skipped');
  assert.equal(askedAbout({ by: 'nopos' }, st), undefined, 'no place, nothing to bring');
  assert.equal(askedAbout({ trigger: 'hit' }, st), undefined, 'the question names nobody (a creature the party does not know of)');
  assert.equal(askedAbout(null, st), undefined);
  assert.equal(askedAbout({ by: 'gob' }, null), undefined);
});

test('every question is the one compact card at the foot of the screen, with a body that scrolls and a foot that stays', () => {
  const css = readFileSync(join(here, '../reactionprompt.css'), 'utf8'), js = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.match(css, /#rp\.rp-low \.rp-body \{[^}]*overflow-y: auto/);
  assert.match(css, /#rp\.rp-low \.rp-foot \{ flex: none/);
  assert.match(js, /const compact = !!q;/, 'not only the question after a hit');
  assert.ok(!/aria-modal="\$\{dm \? 'false' : 'true'\}"/.test(js), 'no card claims to be modal: the map stays in reach');
});

test('the creature is brought into the map on a desk as on a phone (#1868): no screen-size gate on bring', () => {
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.match(js, /if \(id\) bring\(id, /);
  assert.ok(!/phone\(\)/.test(js));
});
