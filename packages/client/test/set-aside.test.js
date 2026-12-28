// #2272: setting a hero aside from the screen (docs/specs/table-ui.md, E20). Made-up games through the real engine: what the Turns list draws for the DM and for a player, and that what its buttons
// send is taken. The client imports the rules as ./shared, so the two are laid side by side in a temporary folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'aside-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { trackerRows, rowHTML, breakHTML, asideWays, asideWatch } = await load('tracker.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { view } = await load('shared/view.js');

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function fight(settings = {}) {
  const s = newGame(7);
  ok(apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'pat' }, PAT));
  for (const [key, value] of Object.entries(settings)) ok(apply(s, { type: 'setting', key, value }, DM));
  const foe = Object.values(s.entities).find((e) => e.side === 'foe');
  ok(apply(s, { type: 'place', actor: 'fighter', to: { q: foe.pos.q - 1, r: foe.pos.r } }, DM));
  ok(apply(s, { type: 'startEncounter', center: foe.pos }, DM));
  return s;
}
const row = (S, id, opts = {}) => rowHTML(S, trackerRows(S, { dm: true }).find((r) => r.e?.id === id), { dm: true, ...opts });
const pat = (e) => e.owner === 'pat';
const mineBlock = (s) => breakHTML(view(s, 'pat', 'player'), { mine: pat });
const buttons = (html) => [...html.matchAll(/<button[^>]*data-do="([a-z]+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]);

test("point 1: a hero's row has Set aside; it opens every way, the table's rule first; each is taken by the engine", () => {
  const s = fight({ away: 'hold' });
  assert.deepEqual(asideWays(s).slice(0, 1), ['hold']);
  assert.ok(row(s, 'fighter').includes('data-do="away"'));
  assert.doesNotMatch(row(s, 'fighter'), /data-do="(back|awayhow)"/);
  const open = buttons(row(s, 'fighter', { aside: 'fighter' })).filter(([w]) => w === 'awayhow').map(([, t]) => t);
  assert.deepEqual(open, ['Turns held (table rule)', 'Takes Dodge', 'Played by the engine', 'Goes at the end of the round', 'Goes last from now on']);
  for (const how of asideWays(s)) ok(apply(structuredClone(s), { type: 'stepAway', actor: 'fighter', how }, DM));
  const foe = s.encounter.order.map((o) => s.entities[o.id]).find((e) => e.side === 'foe');
  assert.doesNotMatch(row(s, foe.id), /data-do="away"/, 'no monster is set aside from here');
});

test('point 1: set aside, the row says so and has Back; outside a fight neither button', () => {
  const s = fight();
  ok(apply(s, { type: 'stepAway', actor: 'fighter', how: 'standIn' }, DM));
  const h = row(s, 'fighter', { aside: 'fighter' });
  assert.match(h, /Set aside: a stand-in plays its turns/);
  assert.deepEqual(buttons(h).filter(([w]) => /^(away|back|awayhow)$/.test(w)), [['back', 'Back']]);
  ok(apply(s, { type: 'stepBack', actor: 'fighter' }, DM));
  assert.ok(row(s, 'fighter').includes('data-do="away"'));
  assert.doesNotMatch(row(newGame(7), 'fighter'), /data-do="(away|back)"/);
});

test("point 2: a player's break, under each of the table's rules, and I'm back", () => {
  const on = fight();
  assert.deepEqual(buttons(mineBlock(on)), [['away', 'I need a break']]);
  assert.match(mineBlock(on), /at once/);
  ok(apply(on, { type: 'stepAway', actor: 'fighter' }, PAT));
  assert.deepEqual(buttons(mineBlock(on)), [['back', 'I\u2019m back']]);
  assert.match(mineBlock(on), /takes Dodge/);
  ok(apply(on, { type: 'stepBack', actor: 'fighter' }, PAT));
  assert.deepEqual(buttons(mineBlock(on)), [['away', 'I need a break']]);

  const ask = fight({ breaks: 'ask' });
  assert.match(mineBlock(ask), /Asks the DM/);
  ok(apply(ask, { type: 'stepAway', actor: 'fighter' }, PAT));
  assert.deepEqual(buttons(mineBlock(ask)), [['back', 'Cancel the request']]);
  assert.match(mineBlock(ask), /You asked the DM/);
  assert.deepEqual(buttons(row(ask, 'fighter')).filter(([w]) => w === 'away' || w === 'back'), [['away', 'Set aside'], ['back', 'Decline']]);

  assert.equal(mineBlock(fight({ breaks: 'off' })), '', 'only the DM: no button');
  const dms = fight();
  ok(apply(dms, { type: 'stepAway', actor: 'fighter' }, DM));
  assert.deepEqual(buttons(mineBlock(dms)), [], "the DM's is not the player's to undo");
  assert.match(mineBlock(dms), /only the DM can bring them back/);
  assert.equal(breakHTML(newGame(7), { mine: () => true }), '', 'outside a fight there is nothing to step away from');
});

test('point 3: a link lost a while in a fight is asked about, never acted on; Not now holds until the link is back', () => {
  const s = fight(), was = structuredClone(s), w = asideWatch();
  let state = 'lost';
  const see = (now) => w.see(s, { link: (e) => (e.id === 'fighter' ? { state } : null), now, ms: 15000 });
  assert.equal(see(0), null, 'not yet a while');
  assert.match(see(15000).text, /\u2019s connection is lost: step them aside\?$/);
  assert.ok(w.lost.has('fighter'));
  assert.match(row(s, 'fighter', { lost: w.lost }), /connection is lost: step them aside\?/);
  assert.deepEqual(s, was, 'nothing was done');
  w.dismiss('fighter');
  assert.equal(see(20000), null);
  assert.ok(w.lost.has('fighter'), 'the row still says it');
  state = 'good'; assert.equal(see(21000), null); assert.equal(w.lost.size, 0);
  state = 'lost'; see(22000); assert.equal(see(36000), null, 'the while is counted again'); assert.equal(see(37000).id, 'fighter');
  ok(apply(s, { type: 'stepAway', actor: 'fighter' }, DM));
  assert.equal(see(60000), null, 'already aside');
  const asked = fight({ breaks: 'ask' });
  ok(apply(asked, { type: 'stepAway', actor: 'fighter' }, PAT));
  assert.match(asideWatch().see(asked).text, /asks to step away\.$/);
});
