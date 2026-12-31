// The logic of the atlas editor's battle map and encounter table forms (atlasedit.js; #2357).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// The client reads the rules as `./shared/...`, where the build puts them.
registerHooks({ resolve: (spec, ctx, next) => (spec.startsWith('./shared/') ? next(new URL(`../../rules/src/${spec.slice(9)}`, import.meta.url).href, ctx) : next(spec, ctx)) });
const { battleChoices, chanceText, checksSay, keptAt, newRow, tableAction, tableForm, tablesFor } = await import('../atlasedit.js');
const { madeKey } = await import('../../rules/src/worldpack.js');

const S = {
  place: null, journey: null, map: { name: 'The glade' }, parked: { cellar: {} },
  world: { nodes: {
    port: { id: 'port', kind: 'nav', name: 'Port', pins: [{ id: 'p', battle: ['tavern-map'] }] },
    tavern: { id: 'tavern', kind: 'map', name: 'Tavern', map: 'tavern-map' },
    cellar: { id: 'cellar', kind: 'map', name: 'Cellar', added: true },
    site: { id: 'site', kind: 'map', name: 'Wayside', added: true, site: true },
  }, tables: [{ id: 't', name: 'Road', die: '1d20', rows: [{ range: [15, 18], text: 'Wolves.', foes: [{ monster: 'wolf', count: '1d4+1' }] }, { range: [1, 14] }] }] },
};
const pin = (battle) => ({ id: 'p', ...(battle ? { battle } : {}) });

test('a pin\'s battle map: none, a battle map of the world, the map in play, or several left as they are', () => {
  assert.deepEqual(battleChoices(S).options, [['', 'None'], ['tavern', 'Tavern'], ['cellar', 'Cellar'], ['@play', 'A copy of the map in play: The glade']]);
  assert.equal(battleChoices(S).value, '');
  assert.equal(battleChoices(S, pin(['tavern-map'])).value, 'tavern');
  assert.equal(battleChoices(S, pin([madeKey('cellar')])).value, 'cellar');
  const two = battleChoices(S, pin(['tavern-map', madeKey('cellar')]));
  assert.deepEqual([two.value, two.options.at(-1)], ['@keep', ['@keep', 'Tavern, Cellar']]);
  assert.equal(keptAt(S, [null, 'cellar']), 'cellar'); assert.equal(keptAt(S, ['tavern', '@keep']), null);
});

test('a table in the form has weights, and one left as it was is not written anew', () => {
  const route = { id: 'r', name: 'Road', encounters: { table: 't', every: 240, roll: 'engine' } };
  const f = tableForm(S.world, route);
  assert.deepEqual(f.rows.map((r) => [r.w, r.text]), [['14', ''], ['4', 'Wolves.'], ['2', '']], 'what no row took stays a chance of nothing');
  assert.equal(chanceText(f, 1), '4 in 20');
  assert.deepEqual(tableAction(f, S.world, 'r'), { op: 'table', do: 'set', route: 'r', table: 't', every: 240, roll: 'engine' });
  f.rows[1].w = '8';
  const a = tableAction(f, S.world, 'r');
  assert.deepEqual([a.die, a.name, a.rows.map((r) => r.range)], ['1d24', 'Road', [[1, 14], [15, 22], [23, 24]]]);
  assert.match(tableAction({ ...f, every: '' }, S.world, 'r').wrong, /minutes/);
  assert.match(tableAction({ ...f, rows: [{ ...newRow(), w: '0' }] }, S.world, 'r').wrong, /weight/);
});

test('a new table starts as three in four nothing', () => {
  const f = tableForm(S.world, { id: 'r', name: 'Goat path' });
  f.rows[1].foes = [{ monster: 'wolf', count: 2 }];
  assert.deepEqual(tableAction(f, S.world, 'r'), { op: 'table', do: 'set', route: 'r', every: 240, roll: 'engine', name: 'On Goat path', die: '1d4', rows: [{ range: [1, 3] }, { range: [4, 4], foes: [{ monster: 'wolf', count: 2 }] }] });
});

test('a module\'s own table is listed for that module\'s routes alone', () => {
  const world = { tables: [{ id: 't' }, { id: 'mod/t' }] };
  assert.deepEqual([tablesFor(world, { id: 'road' }).map((t) => t.id), tablesFor(world, { id: 'mod/way' }).map((t) => t.id)], [['t'], ['t', 'mod/t']]);
});

test('the atlas is saved while the page keeps the table\'s homebrew installed', async () => {
  const { savedLends, writeWorld } = await import('../atlas.js');
  const { install, uninstall } = await import('../../rules/src/content/registry.js');
  const data = JSON.parse(readFileSync(new URL('../../rules/test/fixtures/sample-pack.json', import.meta.url), 'utf8'));
  const t = { packs: [{ data }], state: { world: null }, world: null }, over = savedLends(t.packs);
  install(over);
  try { assert.deepEqual(writeWorld(t, {}), { ok: false, problems: ['This table has no world.'] }); } finally { uninstall(over); }
});

// #2361: the form says what the interval gives on this way, and a new table starts with one that gives a check.
test('how many checks the way gives, and a new table\'s interval', () => {
  assert.deepEqual(checksSay(240, 60), { text: 'At the usual pace the way takes 4 hours: 3 checks.', none: false });
  assert.deepEqual(checksSay(240, 120), { text: 'At the usual pace the way takes 4 hours: 1 check.', none: false });
  assert.deepEqual(checksSay(240, 240), { text: 'At the usual pace the way takes 4 hours: no check falls on it. Check more often than that.', none: true });
  assert.equal(checksSay(null, 60), null);
  assert.equal(checksSay(240, ''), null);
  const short = tableForm(S.world, { name: 'Lane' }, '', 240);
  assert.equal(short.every, '120');
  assert.equal(tableForm(S.world, { name: 'Road' }, '', 960).every, '240');
  assert.equal(tableForm(S.world, { name: 'Lane' }, '', null).every, '240');
  assert.equal(tableForm(S.world, { name: 'Lane', encounters: { table: 't', every: 600 } }, 't', 240).every, '600', 'what the route has is kept');
});

test('a pin\'s fight map offers the ready maps too', () => {
  const stock = [{ id: 'forest-road', map: { name: 'The Old Road' } }];
  assert.deepEqual(battleChoices(S, null, stock).options.at(-2), ['@stock:forest-road', 'Ready map: The Old Road']);
  assert.equal(battleChoices(S, null, stock).options.at(-1)[0], '@play');
});
