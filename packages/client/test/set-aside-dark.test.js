// #2272, point 4: Healing Word refused in the dark at a table with `sight: 'rooms'` says what would help. A made-up cellar through the real engine, so the refusal and the DM's state are the engine's own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'aside-dark-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)).href);
const { sightHelp } = await load('sightwords.js');
const { apply } = await load('shared/engine.js');
const { newGame } = await load('shared/scenario.js');
const { newMap } = await load('shared/map.js');
const { view } = await load('shared/view.js');
const { SPELLS } = await load('shared/content/index.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function cellar(ambient) {
  const s = newGame(7);
  const keep = ['cleric', 'fighter'];
  for (const id of Object.keys(s.entities)) if (!keep.includes(id)) delete s.entities[id];
  const tiles = Object.fromEntries([0, 1, 2, 3, 4].map((q) => [`${q},0`, { t: 'stone' }]));
  ok(apply(s, { type: 'loadMap', map: newMap({ id: 'c', name: 'Cellar', starts: [{ q: 0, r: 0 }], levels: [{ id: 'g', name: 'Ground', z: 0, tiles, light: ambient }] }) }, DM));
  s.entities.fighter.pos = { q: 4, r: 0, z: 0 }; s.entities.cleric.pos = { q: 0, r: 0, z: 0 };
  ok(apply(s, { type: 'claim', entity: 'cleric', user: 'pat', userName: 'pat' }, { role: 'player', userId: 'pat' }));
  Object.assign(s.entities.cleric.senses ??= {}, { darkvision: 0 });
  if (!s.entities.cleric.spells.includes('healing-word')) s.entities.cleric.spells.push('healing-word');
  s.entities.fighter.hp = 1;
  return s;
}

test('by rooms, in the dark: the engine refuses, the DM is told of a torch and the player of a light', () => {
  const s = cellar('dark'), c = s.entities.cleric;
  assert.equal(s.settings.sight ?? 'rooms', 'rooms');
  const r = apply(structuredClone(s), { type: 'cast', actor: 'cleric', spell: 'healing-word', slot: 1, targets: ['fighter'] }, DM);
  assert.match(r.error ?? '', /needs a creature the caster can see\.$/);
  assert.match(sightHelp(r.error, { e: c, S: s, spells: SPELLS, dm: true }), new RegExp(`Give ${c.name} a torch \\(DM tools\\)\\.$`));
  const v = view(s, 'pat', 'player');
  assert.match(sightHelp(r.error, { e: v.entities.cleric, S: v, spells: SPELLS }), /If it is dark where they are, bring a light\.$/);
  const fog = { ...s, effects: [{ terrain: { obscured: 'heavy' } }] };
  assert.doesNotMatch(sightHelp(r.error, { e: c, S: fog, spells: SPELLS }), /light|torch/, 'a fog is not helped by a torch');
});

test('by rooms in the light, the DM is told of no torch', () => {
  const s = cellar('bright'), c = s.entities.cleric, f = s.entities.fighter;
  assert.doesNotMatch(sightHelp(`${c.name} can't see ${f.name}: Healing Word needs a creature the caster can see.`, { e: c, S: s, spells: SPELLS, dm: true }), /torch/);
});
