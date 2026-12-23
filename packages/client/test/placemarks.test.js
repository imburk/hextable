// #2022 (docs/specs/adventure-places.md, Decision 5, P4): the DM's marks of a module's places, the pure part (`marksFor` in adventurepanel.js): one mark for a place, its symbols and counts, faint
// and lit, none for a level lifted out of view or a map not in play, none with the switch off; the words a thing adds where a cell place is its cell. The page is the adventure smoke pass's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'placemarks-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const P = await import(pathToFileURL(join(tmp, 'adventurepanel.js')));
const Z = await import(pathToFileURL(join(tmp, 'modulezip.js')));
const { MARK_SYMBOLS, SYMBOLS } = await import(pathToFileURL(join(tmp, 'symbols.js')));
const { canonical, startAdventure, rewriteAssets, byPlace } = await import(pathToFileURL(join(tmp, 'shared/adventure.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { run: assemble } = await import(pathToFileURL(join(here, '../../../scripts/adventure.mjs')));

const out = join(mkdtempSync(join(tmpdir(), 'placemarks-zip-')), 'mill.zip');
assert.equal((await assemble(['build', join(here, '../../../examples/adventures/flooded-mill'), '-o', out])).code, 0);
const read = await Z.readModuleZip(new Uint8Array(readFileSync(out)));
const sha = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
const hash = await sha(new TextEncoder().encode(canonical(read)));
const mod = { manifest: read.manifest, data: rewriteAssets(read.data, {}).data };
const game = () => startAdventure(read, 3, { hash });
const DM = { role: 'dm', userId: 'dm' };
const send = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r.state ?? s; };
const marks = (s, m = mod, o = {}) => { const rec = s.campaign.modules['flooded-mill']; return P.marksFor(byPlace(m, rec, P.placeOpts(s, 'flooded-mill', rec)), s, { alias: 'flooded-mill', mod: m, rec, ...o }); };
const cells = (s, id) => { const rg = s.map.regions.find((r) => r.id === id), z = s.map.levels.find((l) => l.id === rg.level).z; return rg.hexes.map((k) => { const [q, r] = k.split(',').map(Number); return { q, r, z }; }); };
const walk = (s, id) => { const c = cells(s, id); Object.values(s.entities).filter((e) => e.kind === 'pc' && e.side === 'party').forEach((e, i) => { e.pos = { ...c[i % c.length] }; }); };

test('one mark for each place of the map in play, at its anchor, with a symbol for each kind and a count where a kind has more than one', () => {
  const s = game(), m = marks(s);
  assert.deepEqual(m.map((x) => x.key), ['mill/yard', 'mill/cellar', 'mill/loft']);
  const cellar = m[1], room = s.map.regions.find((r) => r.id === 'cellar');
  assert.ok(room.hexes.includes(`${cellar.q},${cellar.r}`) && cellar.level === room.level, 'the mark stands on a cell of its room');
  assert.deepEqual(cellar.symbols, [{ kind: 'note', n: 1 }, { kind: 'fight', n: 1 }, { kind: 'handout', n: 1 }]);
  assert.match(cellar.words, /^Level below \(Cellar\)\. Cellar: .+ \(note\), Rats in the cellar \(staged\), .+ \(not shown\)$/);
  assert.equal(m[0].symbols[0].kind, 'scene');
  for (const k of ['note', 'fight', 'scene', 'handout']) assert.ok(SYMBOLS[MARK_SYMBOLS[k]], `${k} has a symbol`);
  // two of a kind: a count
  const two = structuredClone(mod); two.data.notes.push({ ...two.data.notes[0], id: 'n-cellar-2', title: 'Second' });
  assert.deepEqual(marks(s, two)[1].symbols[0], { kind: 'note', n: 2 });
});

test('lit where the party is; faint where it is behind and all used; nothing for a level over the ceiling, a map not in play, or with the switch off', () => {
  let s = game();
  assert.deepEqual(marks(s).map((x) => [x.lit, x.faint]), [[true, false], [false, false], [false, false]], 'the party is in the yard: lit, and not faint while it is there');
  walk(s, 'cellar');
  assert.deepEqual(marks(s).map((x) => [x.lit, x.faint]), [[false, true], [true, false], [false, false]], 'the yard is behind and all used: faint');
  const cellarZ = s.map.levels.find((l) => l.id === 'cellar').z;
  assert.deepEqual(marks(s, mod, { ceiling: cellarZ + 9 }).map((x) => x.key), ['mill/cellar'], 'the ground floor lifted away: its marks are not drawn');
  assert.deepEqual(marks(s, mod, { on: false }), [], 'the switch off: none');
  const away = structuredClone(s); away.map.from = 'drowned-chapel/mill';
  assert.deepEqual(marks(away), [], 'a map not in play: none');
  s = send(s, P.handoutSteps('flooded-mill', P.itemsOf(mod, s.campaign.modules['flooded-mill'], 'handouts')[0], s.handouts, null).make);
  s = send(s, { type: 'showHandout', handout: s.handouts[0].id, to: 'all' });
  assert.match(marks(s)[1].words, /\(shown\)$/);
});

test('a cell place that is a thing\'s cell: the mark says it is a cell, and what is found there', () => {
  const s = game(), cellar = s.map.levels.find((l) => l.id === 'cellar'), [q, r] = s.map.regions.find((x) => x.id === 'cellar').hexes[0].split(',').map(Number);
  const m1 = structuredClone(mod); m1.data.handouts[0].at = { map: 'mill', level: cellar.id, q, r };
  const all = marks(s, m1), c = all.find((x) => x.key === 'mill/cellar');
  assert.ok(c && !c.cell, 'a cell inside a room is the room\'s place');
  const taken = new Set(s.map.regions.filter((x) => x.level === cellar.id).flatMap((x) => x.hexes)), free = Object.keys(cellar.tiles).find((k) => !taken.has(k));
  if (free) {
    const [fq, fr] = free.split(',').map(Number); m1.data.handouts[0].at = { map: 'mill', level: cellar.id, q: fq, r: fr };
    const spot = marks(s, m1).find((x) => x.cell);
    assert.deepEqual([spot.q, spot.r, spot.level], [fq, fr, cellar.id]);
    assert.match(spot.found, / is found here$/);
  }
  assert.equal(marks(s).find((x) => x.key === 'mill/cellar').found.endsWith('is found here'), true);
});

test('#2073: marks of the level the heroes are on are plain, one level up or down say which (and are drawn with an arrow), further off are not given to the map', () => {
  const s = game(), m = marks(s);       // the party is in the yard, on the ground
  assert.deepEqual(m.map((x) => [x.key, x.words.startsWith('Level below (Cellar). '), x.far]), [['mill/yard', false, false], ['mill/cellar', true, false], ['mill/loft', false, false]]);
  walk(s, 'cellar');
  assert.deepEqual(marks(s).map((x) => x.words.split('. ')[0].startsWith('Level above (')), [true, false, true]);
  const css = readFileSync(join(here, '../adventurepanel.css'), 'utf8');
  for (const way of ['above', 'below']) assert.ok(css.includes(`.place-mark[aria-label^="Level ${way} ("] .pm-in::before`), way);
  // two levels down from the party
  const deep = game(), lvl = deep.map.levels.find((l) => l.id === 'cellar');
  deep.map.levels.push({ id: 'under', name: 'Under', z: lvl.z + 5, tiles: {} });
  assert.deepEqual(marks(deep).map((x) => [x.key, x.far]), [['mill/yard', false], ['mill/cellar', true], ['mill/loft', false]]);
  // no hero on the map: the level nearest the ground is the one in view
  for (const e of Object.values(deep.entities)) if (e.kind === 'pc') delete e.pos;
  assert.deepEqual(marks(deep).map((x) => x.far), [false, true, false]);
  // a room with no cell to stand a mark on has none
  const rec = s.campaign.modules['flooded-mill'], places = byPlace(mod, rec, P.placeOpts(s, 'flooded-mill', rec)).map((p) => (p.region === 'loft' ? { ...p, anchor: { level: p.level } } : p));
  assert.deepEqual(P.marksFor(places, s, { alias: 'flooded-mill', mod, rec }).map((x) => x.key), ['mill/yard', 'mill/cellar']);
});
