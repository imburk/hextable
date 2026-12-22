// Host asks what you are running (#2019): a module file, a saved table or the starter valley. The words and the order of what is sent to the new table (startflow.js), the dialog's
// report for a table that does not exist yet (adventureimport.js, how: 'host'), and that the page has the controls and the wiring. The page itself is checked in a browser by
// scripts/smoke/newgame.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'hostmodule-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const F = await import(pathToFileURL(join(tmp, 'startflow.js')));
const I = await import(pathToFileURL(join(tmp, 'adventureimport.js')));
const P = await import(pathToFileURL(join(tmp, 'adventurepanel.js')));
const S = await import(pathToFileURL(join(tmp, 'startscreen.js')));
const { run: assemble } = await import(pathToFileURL(join(here, '../../../scripts/adventure.mjs')));
const Z = await import(pathToFileURL(join(tmp, 'modulezip.js')));
const { lintAdventure } = await import(pathToFileURL(join(tmp, 'shared/adventure.js')));

const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test('Begin is what the module panel sends, with the heroes only when asked', () => {
  assert.deepEqual(F.hostBegin('cliff-keep', false), P.beginStep('cliff-keep', false));
  assert.deepEqual(F.hostBegin('cliff-keep', true), P.beginStep('cliff-keep', true));
  assert.deepEqual(F.hostBegin('cliff-keep', true), { type: 'stage', begin: 'cliff-keep', party: 'pregens' });
});

test('the module leads the choices, with a module hosted before or none (#2039); storage that fails is no module', () => {
  const st = store();
  assert.equal(F.loadHostLast(st), null);
  assert.equal(F.hostPrefers(F.loadHostLast(st)), 'module', 'on a first visit too: it was the quiet button at the foot of the screen');
  assert.equal(F.hostLastLine(null), '');
  assert.equal(F.keepHostLast('Cliff Keep', st), true);
  assert.deepEqual(F.loadHostLast(st), { title: 'Cliff Keep' });
  assert.equal(F.hostPrefers(F.loadHostLast(st)), 'module');
  assert.equal(F.hostLastLine(F.loadHostLast(st)), 'You last hosted Cliff Keep here.');
  st.setItem(F.HOST_LAST_KEY, '{not json'); assert.equal(F.loadHostLast(st), null);
  st.setItem(F.HOST_LAST_KEY, JSON.stringify({ title: '  ' })); assert.equal(F.loadHostLast(st), null);
  const broken = { getItem: () => { throw new Error('no storage'); }, setItem: () => { throw new Error('full'); } };
  assert.equal(F.loadHostLast(broken), null); assert.equal(F.keepHostLast('x', broken), false);
});

const answer = (status, body) => I.answerOf(status, body);
const pick = (extra = {}) => ({ body: 'zip', title: 'Cliff Keep', heroes: false, settings: (served) => (served ? [{ type: 'setting', key: 'sight', value: 'on' }] : []), ...extra });

test('the module goes up first, then its settings, then Begin; the cover lifts only once the party is there', async () => {
  const log = [];
  const io = {
    addModule: async (b) => { log.push(['add', b]); return { status: 201, body: { module: { op: 'added', alias: 'cliff-keep', title: 'Cliff Keep' }, settings: { sight: 'on' } } }; },
    answer, send: (a) => log.push(['send', a]),
    begun: (alias) => { log.push(['wait', alias]); return Promise.resolve({ ok: true }); },
  };
  const r = await F.deliverHostModule(pick({ heroes: true }), io);
  assert.deepEqual(r, { ok: true, alias: 'cliff-keep', title: 'Cliff Keep', notes: [] });
  assert.deepEqual(log, [['add', 'zip'], ['send', { type: 'setting', key: 'sight', value: 'on' }], ['wait', 'cliff-keep'], ['send', { type: 'stage', begin: 'cliff-keep', party: 'pregens' }]], 'the wait is set before Begin is sent, so the answer cannot be missed');
});

test('a module the server refuses leaves the table on the valley and says why; nothing is begun', async () => {
  const sent = [];
  const io = { addModule: async () => ({ status: 422, body: { problems: ['maps/keep: a wall runs off the map.'] } }), answer, send: (a) => sent.push(a), begun: () => assert.fail('nothing to wait for') };
  const r = await F.deliverHostModule(pick(), io);
  assert.equal(r.ok, false); assert.equal(r.added, false);
  assert.match(r.text, /Cliff Keep was not added: maps\/keep: a wall runs off the map\./);
  assert.match(r.text, /starter valley/);
  assert.deepEqual(sent, []);
  const down = await F.deliverHostModule(pick(), { addModule: async () => { throw new Error('offline'); }, answer, send: () => {}, begun: () => assert.fail('no') });
  assert.equal(down.ok, false); assert.match(down.text, /offline/);
});

test('a Begin the table refuses is said, with the module added and Begin left to the DM', async () => {
  const io = { addModule: async () => ({ status: 200, body: { module: { alias: 'cliff-keep', title: 'Cliff Keep' } } }), answer, send: () => {}, begun: () => Promise.resolve({ ok: false, why: 'The heroes are not the untouched starters' }) };
  const r = await F.deliverHostModule(pick(), io);
  assert.equal(r.ok, false); assert.equal(r.added, true);
  assert.match(r.text, /was added but the party was not taken to it: The heroes are not the untouched starters\. Begin it from Scenes and handouts\./);
});

// The worked example (examples/adventures/flooded-mill), built into a zip by the assemble script. (Read inside the test: the file's `after` must not run before it.)
const EXAMPLE = join(here, '../../../examples/adventures/flooded-mill');
test('the report for a table to be hosted is the one Add a module gives, with its own last line', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'hostmodule-zip-')), 'mill.zip');
  const built = await assemble(['build', EXAMPLE, '-o', out]);
  assert.equal(built.code, 0, built.stderr?.join(' '));
  const read = await Z.readModuleZip(new Uint8Array(readFileSync(out)));
  assert.ok(read.ok, read.problems?.join(' '));
  const lint = lintAdventure({ manifest: read.manifest, data: read.data, found: read.found }, { found: read.found });
  assert.ok(lint.ok);
  const host = I.reportOf({ manifest: read.manifest, data: read.data, lint, how: 'host', campaign: undefined, levels: [1, 1, 1, 1], clash: null });
  const table = I.reportOf({ manifest: read.manifest, data: read.data, lint, how: 'table', campaign: { modules: {} }, levels: [1, 1, 1, 1], clash: null });
  const sameChecks = (x) => x.filter((f) => !/Added beside|Characters, the party|A new table/.test(f.text));
  assert.deepEqual(sameChecks(host), sameChecks(table), 'every check but the last two lines is the same');
  const last = host.at(-1).text;
  assert.match(last, /A new table: it opens on the module's map and party, never on the starter valley/);
  assert.ok(!host.some((f) => /Adding a module cannot be undone/.test(f.text)), 'no word of an existing campaign');
  assert.match(I.heroFindings({ pregens: [{ id: 'a', sheet: { name: 'Brannoch' } }] }, 'host').join(' '), /instead of the usual four/);
});

test('the page has the three choices, each reachable, and the dialog is wired to the host', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8'), mc = readFileSync(join(here, '../mycharacters.js'), 'utf8');
  assert.match(html, /id="host-what-h">What are you running\?</);
  for (const id of ['host-module', 'lobby-open', 'lobby-host', 'lobby-map', 'host-module-last', 'host-what']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.ok(!/id="start-host-module"/.test(html), 'the old "host, then Add a module" note is gone');
  for (const id of ['host-module', 'host-module-last', 'lobby-host', 'lobby-open']) assert.equal(S.homeOf(`#${id}`), 'host', id);
  assert.match(mc, /\$\('host-module'\)\?\.addEventListener\('click', \(\) => openDialog\(\{ how: 'host'/);
  assert.match(app, /initMyCharacters\(\{ twoTap, toast, hostModule:/);
  assert.match(app, /if \(!\(pendingModule && !T\.solo && isDM\(\)\)\) splashDone\(\);/, 'the splash is not lifted before the module is in');
  assert.match(app, /if \(first && pendingModule && !T\.solo && isDM\(\)\) runHostModule\(\);/);
});

test('#2039: the module is first on Host and a filled button, then a saved table, then the starter valley', () => {
  const css = readFileSync(join(here, '../style.css'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  const order = (id) => Number(css.match(new RegExp(`#host-opt-${id} \\{ order: (\\d)`))?.[1]);
  assert.deepEqual([order('module'), order('saved'), order('valley')], [0, 1, 2]);
  assert.match(css, /#host-module:not\(\.quiet\) \{[^}]*background: var\(--accent\)/);
  assert.match(app, /\$\('host-module'\)\.classList\.toggle\('quiet', !module\)/);
  assert.match(app, /\$\('lobby-host'\)\.classList\.toggle\('quiet', module && !!last\)/, 'the valley goes quiet only once a module was hosted from here');
});
