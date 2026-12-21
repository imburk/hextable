// #2010: a fall through a map object is told on every screen that may know it, in one line and a toast, and a follower's "stops following" reaches the phone of its player.
// The words are logview.js `fallLine` (pure); app.js plays them as the log's line and a toast. The engine and the view say what each screen may be told (rules tests: fall-sent-floors.test.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'fallwords-'));
cpSync(join(here, '..'), tmp, { recursive: true });
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { fallLine, fellToast } = await import(pathToFileURL(join(tmp, 'logview.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { viewEvents } = await import(pathToFileURL(join(tmp, 'shared/view-events.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')));
const H = await import(pathToFileURL(join(tmp, 'shared/hex.js')));
const app = readFileSync(join(here, '../app.js'), 'utf8');
const n = (id) => ({ zaarth: 'Zaarth' })[id] ?? id;

test('a fall through a pit the viewer is sent reads as the pit opening, with the level landed on', () => {
  assert.equal(fallLine({ type: 'fell', id: 'zaarth', feet: 30, object: 'pit', name: 'Gate pit 1', level: 'Cellars' }, n), 'Gate pit 1 opens under Zaarth: Zaarth falls 30 ft into the Cellars.');
  assert.equal(fallLine({ type: 'fell', id: 'zaarth', feet: 30, object: 'pit', name: 'Pit trap' }, n), 'Pit trap opens under Zaarth: Zaarth falls 30 ft.');
});

test('a pit the viewer is not sent is not named: the fall and the level only, or the plain fall of before', () => {
  assert.equal(fallLine({ type: 'fell', id: 'zaarth', feet: 30, level: 'Cellars' }, n), 'Zaarth falls 30 ft into the Cellars.');
  assert.equal(fallLine({ type: 'fell', id: 'zaarth', feet: 20 }, n), 'Zaarth falls 20 ft.');
  assert.equal(fallLine({ type: 'fell', id: 'zaarth', feet: 30, level: 'Level 2' }, n), 'Zaarth falls 30 ft into Level 2.', 'no "the" before a numbered level');
  assert.equal(fallLine({ type: 'fell', id: 'zaarth', feet: 30, level: 'The Cellars' }, n), 'Zaarth falls 30 ft into The Cellars.');
});

test('only a fall through an object (or onto a level it names) is toasted; a spell\'s or a plain fall is the log\'s alone', () => {
  assert.equal(fellToast({ type: 'fell', id: 'a', feet: 30, object: 'pit', name: 'P', level: 'C' }), true);
  assert.equal(fellToast({ type: 'fell', id: 'a', feet: 30, level: 'C' }), true);
  assert.equal(fellToast({ type: 'fell', id: 'a', feet: 20 }), false);
  assert.equal(fellToast({ type: 'hit' }), false);
  assert.equal(fellToast(undefined), false);
});

test('what a real fall through a pit says on each screen: the engine\'s event, as the view sends it, in the client\'s words', () => {
  const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
  const tiles = (r) => Object.fromEntries(H.range({ q: 0, r: 0 }, r).map((h) => [H.col(h), { t: 'stone' }]));
  const s = newGame(8);
  const map = newMap({ id: 'p', name: 'Pits', starts: [{ q: -4, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: tiles(6) }, { id: 'cellar', name: 'Cellars', z: -30, tiles: tiles(6) }],
    objects: [{ id: 'pit', def: 'pit-trap', level: 'ground', at: { q: 1, r: 0 }, state: 'hidden', fall: 30, name: 'Gate pit 1' }] });
  assert.ok(apply(s, { type: 'loadMap', map }, DM).ok);
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  apply(s, { type: 'claim', entity: 'fighter', user: 'pat', userName: 'Pat' }, PAT);
  apply(s, { type: 'place', actor: 'fighter', to: { q: 0, r: 0 } }, DM);
  const r = apply(s, { type: 'move', actor: 'fighter', to: { q: 1, r: 0 } }, PAT);
  assert.ok(r.ok, r.error);
  const name = () => 'Brenna';
  const dm = viewEvents(r.events, s, DM).find((e) => e.type === 'fell'), pl = viewEvents(r.events, s, { role: 'player', userId: 'zed' }).find((e) => e.type === 'fell');
  assert.equal(fallLine(dm, name), 'Gate pit 1 opens under Brenna: Brenna falls 30 ft into the Cellars.', 'the DM is told the same');
  assert.equal(fallLine(pl, name), 'Gate pit 1 opens under Brenna: Brenna falls 30 ft into the Cellars.');
});

test('app.js plays the line as a toast for a fall through an object, and toasts a follower\'s stop to the follower\'s player', () => {
  assert.match(app, /case 'fell': return \[fallLine\(ev, n\)\];/);
  assert.match(app, /if \(fellToast\(ev\) && line\) toast\(line\[0\], true, 4500\);/);
  assert.match(app, /ev\?\.type === 'follow' && !ev\.leader && ev\.why && ev\.was !== undefined && S\.entities\[ev\.id\] && \(T\.solo \|\| !isDM\(\)\) && mine\(S\.entities\[ev\.id\]\) && !\(S\.entities\[ev\.was\] && mine\(S\.entities\[ev\.was\]\)\)/);
});
