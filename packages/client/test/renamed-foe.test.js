// A creature the DM renamed ("Hooded stranger") is not named for what it is on a player's screen (#2115): the card's line under the name is
// `blockName` (tracker.js). The view still sends `tpl`; what is pinned here is what gets written. Loaded as tracker.test.js loads the client.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'renamed-foe-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { blockName, trackerRows, rowHTML } = await import(pathToFileURL(join(tmp, 'tracker.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// The valley with an ogre beside the fighter, under `name` when one is given. Returns the state and the ogre's id.
function table(name) {
  const s = newGame(7), hero = s.entities.fighter;
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'pat' }, PAT));
  const id = ok(apply(s, { type: 'spawn', monster: 'ogre', at: { q: hero.pos.q + 2, r: hero.pos.r }, ...(name ? { name } : {}) }, DM)).events[0].id;
  return { s, id };
}

test('a renamed creature: the player is given no block name, the DM is', () => {
  const { s, id } = table('Hooded stranger');
  const sent = view(s, PAT).entities[id];
  assert.equal(sent.name, 'Hooded stranger');
  assert.equal(sent.tpl, 'ogre');       // the premise: the view still sends it, so the card has to hold it back
  assert.equal(blockName(sent, false), null);
  assert.equal(blockName(s.entities[id], true), 'Ogre');
});

test('a creature under the name of its block, numbered or alone, keeps it on the card', () => {
  const { s, id } = table();
  const sent = view(s, PAT).entities[id];
  assert.match(sent.name, /^Ogre \d+$/);
  assert.equal(blockName(sent), 'Ogre');
  assert.equal(blockName({ tpl: 'ogre', name: 'Ogre' }), 'Ogre');
});

test('a name that only starts like the block\'s is a renamed one; no block, no name', () => {
  for (const name of ['Ogre chief', 'Ogre 2 (the liar)', 'Ogres', 'ogre 2', 'The Ogre']) assert.equal(blockName({ tpl: 'ogre', name }), null, name);
  assert.equal(blockName({ tpl: 'no-such-block', name: 'x' }, true), null);
  assert.equal(blockName({ name: 'x' }), null);
});

test("a player's tracker row for a renamed creature names it only as sent", () => {
  const { s, id } = table('Hooded stranger');
  ok(apply(s, { type: 'startEncounter', center: s.entities[id].pos }, DM));
  const S = view(s, PAT), row = trackerRows(S).find((r) => r.e?.id === id);
  assert.ok(row, 'the renamed creature has a row');
  const html = rowHTML(S, row);
  assert.match(html, /Hooded stranger/);
  assert.doesNotMatch(html, /ogre/i);
});

// The card is drawn by actionpanel.js against a page, so its one line is read as text.
test('the card writes a foe\'s line through blockName, with the viewer\'s role', () => {
  const src = readFileSync(join(here, '../actionpanel.js'), 'utf8');
  const line = src.split('\n').find((l) => l.includes("$('c-sub').textContent ="));
  assert.ok(line.includes("blockName(e, ctx.isDM()) ?? 'Creature'"), line);
  assert.ok(!line.includes("MONSTERS[e.tpl]?.name"), line);
});
