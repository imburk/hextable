// #2202: a walk that would end on a roof or an upper floor by climbing asks first; stairs, a ladder and a hero already up there ask nothing.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'climbask-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { tapAsk } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
const { apply, moveOptions } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newMap } = await import(pathToFileURL(join(tmp, 'shared/map.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' };
// A yard at 0 and a roof 20 feet up from q = 3 on; `stairs` adds a flight of 5-foot steps up to it along r = 4.
function keep(name, stairs = false) {
  const yard = {}, roof = {};
  for (let q = -3; q < 8; q++) for (let r = 0; r < 6; r++) (q >= 3 ? roof : yard)[`${q},${r}`] = { t: 'stone' };
  if (stairs) for (let i = 0; i < 4; i++) { yard[`${i - 1},4`] = { t: 'stone', h: 5 * i }; }
  if (stairs) for (const k of ['3,4']) roof[k] = { t: 'stone' };
  const s = newGame(3);
  const r = apply(s, { type: 'loadMap', map: newMap({ id: 'k', name: 'K', starts: [{ q: 0, r: 2 }], levels: [{ id: 'g', name: 'Ground', z: 0, tiles: yard }, { id: 'u', name, z: 20, tiles: roof }] }) }, DM);
  assert.ok(r.ok, r.error);
  apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM);
  for (const id of Object.keys(s.entities)) if (id !== 'fighter') delete s.entities[id];
  s.entities.fighter.pos = { q: stairs ? -2 : 0, r: stairs ? 4 : 2, z: 0 };
  return s;
}
const ask = (s, to) => tapAsk(s, s.entities.fighter, to, () => moveOptions(s, s.entities.fighter));

test('a climb onto a roof asks, and names the floor', () => {
  const s = keep('Low roofs (+20 ft)');
  assert.equal(ask(s, { q: 3, r: 2, z: 20 }), 'That is the roof, 20 ft up. Tap again to climb.');
  assert.equal(ask(keep('Gallery (+20 ft)'), { q: 3, r: 2, z: 20 }), 'That is the gallery, 20 ft up. Tap again to climb.');
});
test('the yard asks nothing, nor a hero who is already on the roof', () => {
  const s = keep('Low roofs');
  assert.equal(ask(s, { q: 2, r: 2, z: 0 }), null);
  s.entities.fighter.pos = { q: 3, r: 2, z: 20 };
  assert.equal(ask(s, { q: 4, r: 2, z: 20 }), null);
});
test('stairs up to the roof ask nothing', () => {
  const s = keep('Low roofs', true);
  assert.equal(ask(s, { q: 3, r: 4, z: 20 }), null);
});
