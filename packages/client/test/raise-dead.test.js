// #2391 (second play test of 31 Dec): a friend is down for good and the cleric has the spell. The sheet shows the way: the spell of the dead stays listed in a fight with why, it is under Heal, a body outside the
// turn order is offered, and a double door is one row. Pure: no page. The client imports the rules as ./shared, so the test lays the two side by side, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'raisedead-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const AP = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { groupsFor, panelContext, spellRows } = AP;
const { apply, current, makeEntity } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { derive } = await import(pathToFileURL(join(tmp, 'shared/derive.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const cleric = { name: 'Hild', class: 'cleric', level: 5, subclass: 'life', abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 18, cha: 10 }, skills: ['insight', 'medicine'], spells: ['revivify', 'cure-wounds'] };

// Hild the cleric, the valley's fighter (Brenna) 10 ft east of her, a goblin far enough off; open grass.
function table({ dead = false, fight = true, seed = 5 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (id !== 'fighter') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'grass' };
  s.settings.autoEngage = false;
  s.entities.hild = makeEntity(derive(cleric).record, { id: 'hild', kind: 'pc', side: 'party', owner: 'pat', ownerName: 'Pat', pos: { q: 0, r: 0, z: 0 } });
  s.entities.hild.sheet = structuredClone(cleric);
  s.entities.fighter.pos = { q: 2, r: 0, z: 0 };
  const foe = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 4, r: 0 } }, DM)).events[0].id;
  Object.assign(s.entities[foe], { hp: 500, maxHp: 500 });
  if (dead) ok(apply(s, { type: 'harm', actor: 'fighter', amount: 9999, dtype: 'necrotic' }, DM));
  if (fight) {
    ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 40 && current(s) !== 'hild'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
    assert.equal(current(s), 'hild');
  }
  return s;
}
const groups = (s) => { const e = s.entities.hild; return groupsFor(s, e, panelContext(s, e, { dm: true }), { dm: true }).groups; };
const row = (s, group) => groups(s).find((g) => g.id === group)?.offered.find((r) => r.id === 'spell:revivify');
const spell = (s) => spellRows(s, s.entities.hild).find((r) => r.id === 'spell:revivify');
const harmed = (s) => ok(apply(s, { type: 'harm', actor: 'fighter', amount: 9999, dtype: 'necrotic' }, DM));

test('in a fight Revivify stays on the sheet with no body in reach: greyed, with who and how far', () => {
  const s = table(); harmed(s);
  const r = row(s, 'spells');
  assert.ok(r, 'listed');
  assert.equal(r.why, "Brenna's body is 10 ft away: Revivify reaches 5 ft");
  s.entities.fighter.pos = { q: 1, r: 0, z: 0 };
  assert.equal(row(s, 'spells').why, '', 'beside the body it can be cast');
});

test('with nobody dead it says so; a body the DM hid is never named; dust leaves no body', () => {
  const s = table();
  assert.equal(row(s, 'spells').why, 'Nobody is dead.');
  harmed(s);
  const hid = structuredClone(s); hid.entities.fighter.hidden = true;
  assert.equal(spell(hid).why, 'Nobody is dead.');
  const dust = structuredClone(s); dust.entities.fighter.remains = 'dust';
  assert.equal(spell(dust).why, 'There is no body to bring back.');
  // a player who was not sent the body is told what a table with none is told
  const unsent = structuredClone(s); delete unsent.entities.fighter;
  assert.equal(spell(unsent).why, 'Nobody is dead.');
});

test('a spell the hero cannot cast at all is left out of a fight as before', () => {
  const s = table(); harmed(s);
  s.entities.hild.slots = { 1: 4, 2: 3, 3: 0 };
  assert.equal(row(s, 'spells'), undefined);
});

test('a body that died before Initiative is offered to the aim: not in the order, but inside the arena', async () => {
  const { aimableIn } = await import(pathToFileURL(join(tmp, 'objectuse.js')));
  const s = table({ dead: true });
  s.entities.fighter.pos = { q: 1, r: 0, z: 0 };
  assert.ok(!s.encounter.order.some((o) => o.id === 'fighter'));
  assert.deepEqual(aimableIn(s, ['fighter']), ['fighter']);
  assert.equal(spell(s).why, '');
  const out = structuredClone(s); delete out.encounter.arena['1,0'];
  assert.deepEqual(aimableIn(out, ['fighter']), []);
  assert.equal(spell(out).why, "Brenna's body is outside the battle.");
});

test('Heal holds the spells that raise the dead while a body the hero knows of is on the map', () => {
  const s = table();
  const heal = (t) => groups(t).find((g) => g.id === 'heal').offered.map((r) => r.id);
  assert.ok(!heal(s).includes('spell:revivify'), 'nobody is dead');
  harmed(s);
  assert.ok(heal(s).includes('spell:revivify'), 'a body 10 ft away: greyed, but there');
  const hid = structuredClone(s); hid.entities.fighter.hidden = true;
  assert.ok(!heal(hid).includes('spell:revivify'), 'not for a body the viewer was not told of');
});

test('a double door is one row on the sheet, in reach or out of it; a single door beside another kind stays its own', async () => {
  const { farUseRows } = await import(pathToFileURL(join(tmp, 'objectuse.js')));
  const s = newGame(7, { grid: 'square' });
  const e = s.entities.fighter;
  for (const id of Object.keys(s.entities)) if (id !== 'fighter') delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: 'floor' };
  e.pos = { q: 0, r: 0, z: s.map.levels[0].z };
  const door = (id, q, r, state = 'closed') => ({ id, def: 'door-wooden', level: s.map.levels[0].id, at: { q, r }, edge: 0, state });
  s.map.objects = [door('a', 0, 0), door('b', 0, 1)];
  const open = (rows) => rows.filter((r) => r.label === 'Open' || /^Open/.test(r.label)).map((r) => r.id);
  const sheet = () => open(AP.groupRows(s, e, 'use'));
  assert.equal(AP.rankExplore(s, e).filter((r) => /^use:.:open$/.test(r.id)).length, 1);
  assert.deepEqual(sheet(), ['use:a:open']);
  // one leaf opened: what is left to do with each is its own row
  s.map.objects[0].state = 'open';
  assert.ok(sheet().includes('use:b:open'));
  s.map.objects[0].state = 'closed';
  // out of reach: one row too
  e.pos = { q: -5, r: 0, z: e.pos.z };
  assert.equal(farUseRows(s, e).filter((r) => r.walk.verb === 'open').length, 1);
  // two doors a space apart are two doors
  s.map.objects = [door('a', 0, 0), door('b', 0, 2)];
  assert.equal(farUseRows(s, e).filter((r) => r.walk.verb === 'open').length, 2);
});
