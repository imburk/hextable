// Save as module (packages/client/adventureexport.js; docs/specs/adventure-module.md, Decision 10 route 1, build row A9). The
// client imports the rules as ./shared, so the test lays the two side by side in a folder of its own, as the build does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'adventureexport-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));
writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
cpSync(join(here, '../src'), join(tmp, 'shared'), { recursive: true });
for (const f of ['adventureexport.js', 'modulezip.js', 'vendor']) cpSync(join(here, '../../client', f), join(tmp, f), { recursive: true });
const load = (p) => import(pathToFileURL(join(tmp, p)));
const { buildModule, formFrom, moduleFromTable, moduleId, notesFromNotebook } = await load('adventureexport.js');
const { readModuleZip } = await load('modulezip.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { lintAdventure, startAdventure } = await load('shared/adventure.js');
const { newMap } = await load('shared/map.js');
const { col, gridOf } = await load('shared/grid.js');

const sha256 = async (bytes) => createHash('sha256').update(bytes).digest('hex');
const DM = { role: 'dm' };
const act = (s, a) => { const r = apply(s, a, DM); assert.equal(r.ok, true, `${a.type}: ${r.error}`); };
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+Ws9wAAAABJRU5ErkJggg==', 'base64'));
const CELLAR = [[3, 0], [4, 0], [5, 0], [3, 1], [4, 1]];

// A painted map with a room, a handout, and three hidden goblins in the room.
function table(grid = 'hex') {
  const s = newGame(5);
  const G = gridOf({ grid }), tiles = {};
  for (const h of grid === 'square' ? G.cellsIn(-30, -30, 60, 30) : G.range({ q: 0, r: 0 }, 6)) tiles[col(h)] = { t: 'stone' };
  act(s, { type: 'loadMap', map: newMap({ id: 'new-map', name: 'The old cellar', grid, levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }], regions: [{ id: 'cellar', name: 'Cellar', level: 'ground', hexes: CELLAR.map(([q, r]) => `${q},${r}`), revealed: false }], starts: [{ q: -2, r: 0, z: 0 }] }) });
  act(s, { type: 'handout', handout: { title: 'The deed', text: 'Signed in red.' } });
  for (const [q, r] of CELLAR.slice(0, 3)) act(s, { type: 'spawn', monster: 'goblin-warrior', at: { q, r, z: 0 }, hidden: true });
  return s;
}
const goblins = (s) => Object.values(s.entities).filter((e) => e.tpl === 'goblin-warrior' && e.enc);

for (const grid of ['hex', 'square']) {
  test(`a saved module, added to a new game, has the goblins in the same region (${grid})`, async () => {
    const s = table(grid), before = JSON.stringify(s);
    const made = await buildModule(s, { title: 'The Old Cellar!', by: 'A DM', readAloud: 'It is damp.\nSomething moves.', notes: 'They flee.' }, { sha256, date: '2026-12-25' });
    assert.equal(made.ok, true, made.problems?.join(' '));
    assert.equal(made.filename, 'the-old-cellar.hextable-adventure.zip');
    assert.equal(JSON.stringify(s), before, 'saving changes nothing');
    const read = await readModuleZip(made.bytes, { sha256 });
    assert.equal(read.ok, true, read.problems?.join(' '));
    assert.equal(await sha256(read.dataBytes), read.manifest.data.sha256);
    const unpacked = { manifest: read.manifest, data: read.data };
    assert.equal(lintAdventure(unpacked).ok, true);
    const next = startAdventure(unpacked, 11, { hash: 'a'.repeat(64) });
    const rats = goblins(next);
    assert.equal(rats.length, 3);
    assert.ok(rats.every((e) => e.hidden && CELLAR.some(([q, r]) => q === e.pos.q && r === e.pos.r)));
    assert.ok(next.map.regions.find((r) => r.id === 'cellar'));
    assert.deepEqual(read.data.encounters.map((e) => [e.id, e.region, e.creatures.length]), [['cellar', 'cellar', 3]]);
    assert.deepEqual(read.data.handouts, [{ id: 'handout-1', title: 'The deed', text: 'Signed in red.' }]);
    assert.equal(read.data.notes[0].readAloud, 'It is damp.\nSomething moves.');
    assert.equal(read.data.start.clock, s.clock);
  });
}

test('no record of play and no character goes in; what is left out is said', () => {
  const s = table();
  s.map.seen = { tiles: { ground: ['0,0'] } };
  s.handouts[0].shown = 'all';
  act(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: 3, z: 0 }, hidden: true, name: 'Snik', unique: true });
  act(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: -3, z: 0 } });
  const made = moduleFromTable(s, { title: 'X' }, { date: '2026-12-25', bring: false });
  const map = Object.values(made.data.maps)[0], text = JSON.stringify(made);
  assert.equal(map.seen, undefined);
  assert.ok(!text.includes('shown') && !text.includes('"pc"') && !text.includes('timeline'));
  assert.equal(made.data.encounters.find((e) => e.id === 'elsewhere').creatures[0].name, 'Snik');
  assert.equal(made.data.encounters.find((e) => e.id === 'cellar').creatures[0].name, undefined);
  assert.match(made.left.join(' '), /1 creature the players can see is not in the module/);
});

test('the scene with its people, and the pictures, are carried; a picture that cannot be read is said', async () => {
  const s = table(), asset = 'abcdefgh12345678', lost = 'zzzzzzzz12345678';
  act(s, { type: 'handout', handout: { title: 'A portrait', asset } });
  act(s, { type: 'handout', handout: { title: 'Gone', asset: lost } });
  s.scene = { id: 'prep1', title: 'At the door', image: asset, present: [{ id: 'prep1', name: 'Oswin', notes: 'Lies.' }], said: 0, open: true };
  const made = await buildModule(s, { title: 'Pictures' }, { sha256, picture: async (id) => { if (id !== asset) throw new Error('no'); return PNG; } });
  assert.equal(made.ok, true, made.problems?.join(' '));
  assert.deepEqual(Object.keys(made.manifest.pictures), ['a-1']);
  assert.equal(made.data.start.scene, 'scene');
  assert.equal(made.data.npcs[0].roleplay, 'Lies.');
  assert.match(made.left.join(' '), /"Gone".*1 picture could not be read/);
  const read = await readModuleZip(made.bytes, { sha256 });
  assert.deepEqual(read.found, ['a-1']);
  assert.equal(startAdventure({ manifest: read.manifest, data: read.data }, 2, { hash: 'a'.repeat(64) }).scene.title, 'At the door');
});

test('a module that would be refused is not written, and says why', async () => {
  const s = table();
  assert.deepEqual((await buildModule(s, { title: '  ' }, { sha256 })).problems, ['Give the module a name.']);
  s.map.starts = [];
  const made = await buildModule(s, { title: 'No start' }, { sha256 });
  assert.equal(made.ok, false);
  assert.match(made.problems.join(' '), /no starts/);
  assert.equal(moduleId('  Éléonore\'s Cave — part 2 '), 'eleonore-s-cave-part-2');
});

test('traps and secret doors found or sprung in play go back to unfound; revealed rooms stay, and both are said', () => {
  const s = table();
  s.map.objects = [
    { id: 'o1', def: 'arrow-trap', level: 'ground', at: { q: 0, r: 2 }, state: 'sprung', fired: 1 },
    { id: 'o2', def: 'pit-trap', level: 'ground', at: { q: 1, r: 2 }, state: 'found' },
    { id: 'o3', def: 'pit-trap', level: 'ground', at: { q: 2, r: 2 }, state: 'hidden' },
    { id: 'o4', def: 'secret-door', level: 'ground', at: { q: 0, r: -2 }, edge: 0, state: 'open' },
  ];
  s.map.regions[0].revealed = true;
  const made = moduleFromTable(s, { title: 'Played' }, { date: '2026-12-25' });
  const map = Object.values(made.data.maps)[0];
  assert.deepEqual(map.objects.map((o) => o.state), ['hidden', 'hidden', 'hidden', 'secret']);
  assert.equal(map.regions[0].revealed, true);
  assert.match(made.left.join(' '), /3 traps or secret doors found or set off in this game were reset/);
  assert.match(made.left.join(' '), /1 room already revealed to players stays revealed/);
  assert.equal(s.map.objects[0].state, 'sprung', 'saving changes nothing');
});

const placed = (s) => Object.values(s.entities).filter((e) => e.side === 'foe').map((e) => [e.tpl, e.pos.q, e.pos.r, !!e.hidden]).sort();

test('the foes the players can see go in unless unticked, each seen or hidden as it stands; one in a running fight stays out', async () => {
  const s = table();
  act(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: -5, z: 0 } });
  const made = await buildModule(s, { title: 'Seen' }, { sha256 });
  assert.equal(made.ok, true, made.problems?.join(' '));
  assert.match(made.holds, /3 hidden creatures, 1 foe the players can see/);
  const next = startAdventure({ manifest: made.manifest, data: made.data }, 3, { hash: 'a'.repeat(64) });
  assert.deepEqual(placed(next), placed(s));
  assert.equal(next.encounter, null);
  const seen = Object.values(s.entities).find((e) => e.side === 'foe' && !e.hidden);
  const fought = { ...s, encounter: { order: [{ id: seen.id }] } };
  const out = moduleFromTable(fought, { title: 'Fight' });
  assert.equal(out.data.encounters.flatMap((e) => e.creatures).length, 3);
  assert.match(out.left.join(' '), /1 foe in the fight now running is not in the module/);
});

const MARKET = {
  format: 'hextable-market', v: 1, id: 'town', name: 'Town goods', version: 1,
  lists: [{ id: 'arms', name: 'Arms', lines: [{ id: 'dagger', item: 'dagger' }, { id: 'club', item: 'club' }, { id: 'spear', item: 'spear' }] }],
  stores: [{ id: 'smith', name: 'The smith', lists: ['arms'], markup: 120, special: [{ id: 'charm', name: 'Lucky charm', price: '3 GP', qty: 1, hidden: true }] }],
  loot: [{ id: 'cache', name: 'Old cache', lines: [{ id: 'gem', name: 'Red gem', qty: 1 }], coins: { gp: 7 } }],
};
// What a shop holds, without the ids and the play around it.
const shelf = (s) => (s.shops ?? []).map((x) => {
  const m = s.markets.find((y) => y.id === x.from?.market), over = x.overrides ?? {};
  const all = [...x.lines, ...x.lists.flatMap((l) => m.lists.find((y) => y.id === l).lines)].filter((l) => !over[l.id]?.gone);
  return [x.kind, x.name, x.at?.area ?? '', all.map((l) => [l.item ?? l.name, over[l.id]?.price ?? l.price ?? '', over[l.id]?.qty ?? l.qty ?? '', !!l.hidden]).sort(), x.coins ?? {}];
}).sort((a, b) => a[1].localeCompare(b[1]));

test('stores go in as they stand and open again; loot packages wait in the module market; a second save keeps them', async () => {
  const s = table();
  s.map.areas = [{ id: 'stall', name: 'Stall', level: 'ground', hexes: ['0,1'] }];
  act(s, { type: 'market', add: MARKET });
  act(s, { type: 'openShop', kind: 'store', market: 'town', template: 'smith', at: { area: 'stall' } });
  act(s, { type: 'shopEdit', shop: 's1', override: { dagger: { price: '9 GP' }, club: { qty: 2 }, spear: { gone: true } } });
  act(s, { type: 'openShop', kind: 'loot', name: 'Goblin stash' });
  act(s, { type: 'shopEdit', shop: 's2', add: [{ id: 'idol', name: 'Clay idol', qty: 1 }], coins: { sp: 12 } });
  const made = await buildModule(s, { title: 'Goods' }, { sha256 });
  assert.equal(made.ok, true, made.problems?.join(' '));
  assert.match(made.holds, /1 store, 2 loot packages, 2 markets/);
  assert.match(made.left.join(' '), /1 loot package goes into the module's market/);
  const next = startAdventure({ manifest: made.manifest, data: made.data }, 3, { hash: 'a'.repeat(64) });
  assert.deepEqual(shelf(next), shelf(s).filter((x) => x[0] === 'store').map((x) => [x[0], x[1], x[2], x[3], x[4]]));
  const waiting = next.markets.flatMap((m) => m.loot.map((t) => [m.id, t.id, t.name]));
  assert.deepEqual(waiting.map((x) => x[2]).sort(), ['Goblin stash', 'Old cache']);
  const [market, template] = waiting.find((x) => x[2] === 'Goblin stash');
  act(next, { type: 'openShop', kind: 'loot', market, template });
  assert.deepEqual(shelf(next).find((x) => x[1] === 'Goblin stash'), shelf(s).find((x) => x[1] === 'Goblin stash'));
  const again = await buildModule(next, { title: 'Goods' }, { sha256 });
  assert.equal(again.ok, true, again.problems?.join(' '));
  assert.match(again.holds, /1 store, 2 loot packages, 2 markets/);
  assert.deepEqual(shelf(startAdventure({ manifest: again.manifest, data: again.data }, 4, { hash: 'b'.repeat(64) })), shelf(next).filter((x) => x[0] === 'store'));
});

test('what is never saved is said only when the table has it', () => {
  const s = table();
  assert.doesNotMatch(moduleFromTable(s, { title: 'X' }).left.join(' '), /atlas|homebrew|shop|loot/i);
  s.world = { nodes: { town: {} } };
  s.packs = [{ id: 'mine' }];
  assert.match(moduleFromTable(s, { title: 'X' }).left.join(' '), /characters are not in.*atlas.*homebrew packs/);
});

test('the form is filled from the last save of this table, else from the DM\'s own module, never across other modules', async () => {
  const s = table(), meta = { title: 'Mine', by: 'A DM', blurb: 'Short.', readAloud: 'Damp.', notes: 'Secret.' };
  const made = await buildModule(s, meta, { sha256 });
  const copy = { manifest: made.manifest, data: made.data };
  const next = startAdventure(copy, 3, { hash: 'a'.repeat(64) });
  assert.match(moduleFromTable(next, meta).left.join(' '), /What an added module still holds back/);
  const from = formFrom(next, copy, null);
  assert.deepEqual(from.values, meta);
  assert.match(from.from, /module this table started from, Mine/);
  const kept = { ...meta, title: 'Mine, mended', modules: 'mine', date: '2026-12-29' };
  assert.equal(formFrom(next, copy, kept).values.title, 'Mine, mended');
  assert.match(formFrom(next, copy, kept).from, /last save of this table on this device, 2026-12-29/);
  assert.equal(formFrom(s, undefined, kept), null, 'a game without that module is not given its words');
  assert.equal(formFrom(next, { ...copy, manifest: { ...copy.manifest, module: { ...copy.manifest.module, content: 'srd-only' } } }, null), null);
});

// #2303 review: what the dialog says is what is saved. A foe a Begin would refuse to set down stays out, by name, and the rest is saved.
for (const grid of ['hex', 'square']) {
  test(`a foe standing where the party starts is left out by name, and the module is still saved (${grid})`, async () => {
    const s = table(grid);
    act(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: 3, z: 0 }, name: 'Snik', unique: true });
    act(s, { type: 'spawn', monster: 'goblin-warrior', at: { q: 0, r: -3, z: 0 } });
    act(s, { type: 'mapEdit', ops: [{ op: 'starts', starts: [{ q: 0, r: 3, z: 0 }] }] });
    const said = moduleFromTable(s, { title: 'X' });
    assert.ok(said.left.includes('Snik stands where the party starts, so it is not in the module.'), said.left.join(' | '));
    assert.equal(said.data.encounters.flatMap((e) => e.creatures).length, 4, 'three hidden and the other one seen');
    const made = await buildModule(s, { title: 'Start' }, { sha256, date: '2026-12-29' });
    assert.equal(made.ok, true, made.problems?.join(' '));
    assert.ok(made.left.includes('Snik stands where the party starts, so it is not in the module.'));
    assert.equal(goblins(startAdventure({ manifest: made.manifest, data: made.data }, 3, { hash: 'a'.repeat(64) })).length, 4);
  });
}

test('a foe that cannot be set down again for another reason is named too', async () => {
  const s = table();
  const [first, second] = Object.values(s.entities).filter((e) => e.side === 'foe');
  second.pos = { ...first.pos };              // two on one cell, as a rider and its mount are
  const said = moduleFromTable(s, { title: 'X' });
  assert.match(said.left.join(' '), /cannot be set down again where it stands \(.+\), so it is not in the module\./);
  assert.equal(said.data.encounters.flatMap((e) => e.creatures).length, 2);
  assert.equal((await buildModule(s, { title: 'Two' }, { sha256 })).ok, true);
});


test('the private notes field starts from "My notes", cut at what it holds; no notes give nothing (#2333)', () => {
  assert.equal(notesFromNotebook({}), null);
  assert.equal(notesFromNotebook({ notebook: [] }), null);
  assert.deepEqual(notesFromNotebook({ notebook: [{ id: 'n1', title: 'Ambush', text: 'By the well.' }, { id: 'n2', title: 'Names' }] }), { text: 'Ambush\nBy the well.\n\nNames', cut: false });
  const long = notesFromNotebook({ notebook: [{ id: 'n1', title: 't', text: 'x'.repeat(2000) }] });
  assert.equal(long.text.length, 2000);
  assert.equal(long.cut, true);
});
