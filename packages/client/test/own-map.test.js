import { readFileSync } from 'node:fs';
// #2304: the map made under Make a map, offered when a game starts. It is read from the workshop's save, comes without play record, and says why when it cannot go.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'ownmap-'));
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { workshopMap, carryPictures, WORKSHOP_KEY, OWN_MAP_BYTES } = await imp('transport.js');
const { ownMapNote, ownMapKept } = await imp('tablecontrols.js');
const { mapLine } = await imp('start.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { newMap } = await imp('shared/map.js');
const { MAX_MAP_ACTION_BYTES } = await import('../../server/src/tables.js');

const DM = { role: 'dm', userId: 'local' };
const tiles = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i},0`, { t: 'stone' }]));
const own = (extra = {}) => newMap({ id: 'new-map', name: 'The crypt', grid: 'square', levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: tiles(8) }], starts: [{ q: 0, r: 0, z: 0 }], ...extra });
// A store that holds one workshop save and refuses to be written to.
const store = (value) => ({ getItem: (k) => (k === WORKSHOP_KEY ? value : null), setItem() { assert.fail('the workshop save is not written'); }, removeItem() { assert.fail('the workshop save is not removed'); } });
const saved = (map) => { const s = newGame(1); const r = apply(s, { type: 'loadMap', map }, DM); assert.ok(r.ok, r.error); return JSON.stringify({ ...s, timeline: [], timelineIn: true }); };

test('no workshop save, or an unmade map, is no choice', () => {
  assert.equal(workshopMap(store(null)), null);
  assert.equal(workshopMap({ getItem() { throw new Error('off'); } }), null);
});

test('the map comes without the workshop play record, and a new game puts its heroes on its starts', () => {
  const played = JSON.parse(saved(own({ regions: [{ id: 'r1', name: 'Hall', level: 'ground', hexes: ['0,0'] }] })));
  assert.ok(played.map.regions[0].revealed, 'the workshop heroes saw the room they stood in');
  played.map.seen = { tiles: { ground: ['0,0'] } };
  const text = JSON.stringify(played), w = workshopMap(store(text));
  assert.equal(w.name, 'The crypt');
  assert.equal(w.problem, null);
  assert.equal(w.tooBig, false);
  assert.equal(w.map.seen, undefined);
  assert.equal(w.map.regions[0].revealed, undefined);
  assert.deepEqual(Object.keys(w.map).filter((k) => ['entities', 'timeline', 'encounter'].includes(k)), []);
  const game = newGame(2), r = apply(game, { type: 'loadMap', map: w.map }, DM);
  assert.ok(r.ok, r.error);
  assert.deepEqual(Object.values(game.entities).filter((e) => e.side !== 'party'), []);
  assert.ok(Object.values(game.entities).some((e) => e.pos.q === 0 && e.pos.r === 0), 'a hero stands on the start');
});

test('a map no game can start on says why, and one too big for a table says so', () => {
  const small = JSON.parse(saved(own()));
  small.map.levels[0].tiles = tiles(1);
  const w = workshopMap(store(JSON.stringify(small)));
  assert.match(w.problem, /no room for the party/);
  assert.match(ownMapNote(w), /“The crypt” can’t start a game yet: That map has no room/);
  assert.match(ownMapKept(w), /kept on this device, but a game can’t start on it yet/);
  assert.match(workshopMap(store('nonsense')).problem, /could not be read/);
  const big = JSON.parse(saved(own()));
  big.map.levels[0].tiles = { ...tiles(8), ...Object.fromEntries(Array.from({ length: 19000 }, (_, i) => [`${i % 200},${1 + Math.floor(i / 200)}`, { t: 'stone', dry: { t: 'stone', note: 'x'.repeat(30) } }])) };
  const b = workshopMap(store(JSON.stringify(big)));
  assert.equal(b.problem, null);
  assert.equal(b.tooBig, true); assert.match(ownMapNote(b), /too big for a hosted table .*1 MB/); assert.match(ownMapKept(b), /play it alone/);
  assert.equal(OWN_MAP_BYTES, MAX_MAP_ACTION_BYTES);
});

test('the line under the choices says whose map it is', () => {
  assert.equal(mapLine('own', 'Your map: The crypt', 'square'), 'Your map: The crypt');
  assert.match(ownMapKept(workshopMap(store(saved(own())))), /Change map and pick “Your map: The crypt”/);
});

test('pictures under the map are put up at the table and the map names them there; one that cannot be is left off and counted', async () => {
  const level = (id, z, asset) => ({ id, name: id, z, tiles: tiles(3), image: { asset, feet: [10, 10], origin: [0, 0] } });
  const map = own({ levels: [level('ground', 0, 'aaaaaaaa'), level('up', 10, 'aaaaaaaa'), level('top', 20, 'gone0000')] });
  // The stored bytes are read from the store itself: a blob: address cannot be fetched under the page's rules (connect-src), so `url` is not asked for.
  const sent = [], from = { url: async () => assert.fail('no address is fetched'), blob: async (id) => { if (id === 'gone0000') throw new Error('not here'); return `blob:${id}`; } };
  const out = await carryPictures(map, { upload: async (b) => { sent.push(b); return { id: 'table111' }; } }, from);
  assert.deepEqual(sent, ['blob:aaaaaaaa'], 'one file, sent once');
  assert.deepEqual(out.map.levels.map((l) => l.image?.asset), ['table111', 'table111', undefined]);
  assert.equal(out.lost, 1);
  assert.equal(map.levels[0].image.asset, 'aaaaaaaa', 'the map given is not written to');
});

// Found while #2304 was built: the map chosen for the last new game stayed chosen, and Continue loaded it over the saved game.
test('Continue, and a copy of a saved game, never load a starting map over it', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const solo = app.split('\n').find((l) => l.startsWith("$('lobby-solo').onclick")), copy = app.split('\n').find((l) => l.includes('copyOf: key'));
  assert.ok(solo && copy);
  for (const line of [solo, copy]) assert.doesNotMatch(line, /lobbyChoice/);
  assert.match(solo, /else if \(!mapRefused\(false\)\) newSolo\(key\)/, 'a new game still asks about the chosen map');
});

// #2303 review: a solo party may be up to six, so the room on the map is checked for the party that will play.
test('the room for the party is checked for as many heroes as will play', () => {
  const five = JSON.parse(saved(own()));
  five.map.levels[0].tiles = tiles(5);
  const s = store(JSON.stringify(five));
  assert.equal(workshopMap(s).problem, null, 'four fit: a hosted table begins with four');
  assert.equal(workshopMap(s, 5).problem, null);
  assert.match(workshopMap(s, 6).problem, /no room for the party/);
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /ownMap: \(size\) => workshopMap\(undefined, size\)/);
  assert.match(app, /TC\.lobbyProblem\(hosted, hosted \? undefined : MC\.party\(\)\.party\?\.length\)/, 'a new solo game asks for its own party');
});

