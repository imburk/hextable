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
  state = 'good'; assert.equal(see(17000), null); assert.equal(see(21000), null); assert.equal(w.lost.size, 0);      // held: "Not now" is let go
  state = 'lost'; see(22000); assert.equal(see(36000), null, 'the while is counted again'); assert.equal(see(37000).id, 'fighter');
  ok(apply(s, { type: 'stepAway', actor: 'fighter' }, DM));
  assert.equal(see(60000), null, 'already aside');
  const asked = fight({ breaks: 'ask' });
  ok(apply(asked, { type: 'stepAway', actor: 'fighter' }, PAT));
  assert.match(asideWatch().see(asked).text, /asks to step away\.$/);
});

// ---------- #2276: the player comes back ----------
const { awayNote } = await load('waiting.js');
// A watch over the fighter's hero with a link the test sets, looked at once a second as the page does.
function watched(s) {
  const w = asideWatch();
  let now = 0, state = 'good', last = null;
  const run = (st, seconds) => { state = st; for (let i = 0; i < seconds; i++) last = w.see(s, { link: (e) => (e.id === 'fighter' ? { state, who: 'Pip' } : null), now: (now += 1000), ms: 15000 }); return last; };
  return { w, run };
}
const aside = (s, ctx = DM) => ok(apply(s, { type: 'stepAway', actor: 'fighter' }, ctx));

test('#2276 point 1: lost, set aside, back: the DM is asked to bring them in, and nothing is done by itself', () => {
  const s = fight(), { run } = watched(s);
  run('good', 2);
  assert.equal(run('lost', 17).kind, 'lost');
  aside(s);
  assert.equal(run('lost', 5), null);
  assert.equal(run('good', 2), null, 'not until the link has held');
  const was = structuredClone(s), ask = run('good', 3), name = s.entities.fighter.name;
  assert.deepEqual([ask.text, ask.yes, ask.send], [`Pip is back: bring ${name} in?`, 'Back', 'stepBack']);
  assert.deepEqual(s, was);
  ok(apply(s, { type: ask.send, actor: ask.id }, DM));
  assert.equal(run('good', 2), null);
  aside(s);
  assert.equal(run('good', 10), null, 'set aside again with the player here: nothing to say');
});

test('#2276 point 1: a flapping link and "Not now"; a hero set aside before the link was lost; the DM\'s own link; a break of the player\'s own', () => {
  const s = fight(), { w, run } = watched(s);
  run('good', 2); aside(s);
  run('good', 5);
  for (let i = 0; i < 4; i++) { assert.equal(run('lost', 2), null); assert.equal(run('good', 5), null, 'a blip is not being away'); }
  run('lost', 17);
  assert.equal(run('good', 5).kind, 'back', 'set aside before the link was lost');
  assert.equal(run('lost', 2), null, 'gone again: the card goes');
  assert.equal(run('good', 5).kind, 'back');
  w.dismiss('fighter');
  for (let i = 0; i < 3; i++) { run('lost', 2); assert.equal(run('good', 6), null, 'Not now holds through blips'); }
  run('lost', 17);
  assert.equal(run('good', 5).kind, 'back', 'lost a while once more: asked again');

  const early = fight(), e = watched(early);
  e.run('good', 2); e.run('lost', 3); aside(early); e.run('lost', 3);
  assert.equal(e.run('good', 5).kind, 'back', 'set aside from the row before the card was due');

  const dmDrop = fight(), d = watched(dmDrop);
  d.run('good', 2); aside(dmDrop); d.run('good', 2); d.run('lost', 8); d.w.pause(); d.run('lost', 8);
  assert.equal(d.run('good', 6), null, 'time across the DM\'s own drop is not counted');

  const own = fight(), o = watched(own);
  o.run('good', 2); aside(own, PAT); o.run('lost', 20);
  assert.equal(o.run('good', 6), null, "the player's own break is theirs to end");

  const blip = fight(), b = watched(blip);
  b.run('good', 2); b.run('lost', 16); b.w.dismiss('fighter'); b.run('good', 1);
  assert.equal(b.run('lost', 17), null, '"Not now" to a lost link holds through a blip');
});

test('#2276 point 2: the player is told over the die, with "I\'m back" only for a break of their own', () => {
  const s = fight(), name = s.entities.fighter.name, note = () => awayNote(view(s, 'pat', 'player'), pat);
  assert.equal(note(), null);
  aside(s);
  assert.deepEqual(note(), { id: 'fighter', back: false, text: `${name} is set aside \u00b7 only the DM can bring them back` });
  ok(apply(s, { type: 'stepBack', actor: 'fighter' }, DM));
  aside(s, PAT);
  assert.deepEqual(note(), { id: 'fighter', back: true, text: `${name} is set aside` });
  ok(apply(s, { type: 'stepBack', actor: note().id }, PAT));
  assert.equal(note(), null);
});
