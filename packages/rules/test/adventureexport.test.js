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
const { buildModule, moduleFromTable, moduleId, shareLines } = await load('adventureexport.js');
const { readModuleZip } = await load('modulezip.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { lintAdventure, SRD_ATTRIBUTION, startAdventure } = await load('shared/adventure.js');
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
  const made = moduleFromTable(s, { title: 'X' }, { date: '2026-12-25' });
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

test('the form says why a saved module could not be shared, or that it could (A16)', async () => {
  const made = await buildModule(table(), { title: 'The Old Cellar', by: 'A DM' }, { sha256, date: '2026-12-25' });
  const [head, ...why] = shareLines(made);
  assert.equal(head, 'This module could not be shared as it is:');
  assert.match(why.join(' '), /marked private.*"all-rights-reserved".*SRD/);
  made.manifest.module.content = 'srd-only';
  made.manifest.module.licence = { name: 'CC0-1.0', attribution: 'A DM', srd: SRD_ATTRIBUTION };
  assert.deepEqual(shareLines(made), ['This module could be shared.']);
});
