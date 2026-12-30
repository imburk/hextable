// The import dialog's logic (adventureimport.js; docs/specs/adventure-module.md, Decision 6, build row A5): the summary and the report, pass 5 as the client foresees it, the
// level warning, the module's settings as actions, a lean copy's pictures matched by SHA-256, the plan for pictures a device has no room for, the zip written again with
// pictures added (it must still be the same module, byte for byte in its data), and the table server's answers. The page itself is the smoke pass's (scripts/smoke/adventure.mjs).
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as mycharacters.test.js does (the vendored zip.js comes too).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'advimport-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/]test$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const I = await import(pathToFileURL(join(tmp, 'adventureimport.js')));
const Z = await import(pathToFileURL(join(tmp, 'modulezip.js')));
const { lintAdventure, canonical } = await import(pathToFileURL(join(tmp, 'shared/adventure.js')));
const { run: assemble } = await import(pathToFileURL(join(here, '../../../scripts/adventure.mjs')));
const { mkdtempSync: mk, readFileSync: rf } = await import('node:fs');

// The worked example, built into a zip by the assemble script and read back.
const EXAMPLE = join(here, '../../../examples/adventures/flooded-mill');
const out = join(mk(join(tmpdir(), 'advimport-zip-')), 'mill.zip');
const built = await assemble(['build', EXAMPLE, '-o', out]);
assert.equal(built.code, 0, built.stderr?.join(' '));
const bytes = new Uint8Array(rf(out));
const read = await Z.readModuleZip(bytes);
assert.ok(read.ok, read.problems?.join(' '));
const sha = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');

test('the summary reads what the manifest and data hold', () => {
  const s = I.summaryOf(read.manifest, read.data);
  assert.equal(s.title, 'The Flooded Mill');
  assert.equal(s.edition, 1);
  assert.deepEqual(s.facts, ['One-shot', 'level 1', '3 to 5 characters']);
  assert.match(s.counts, /1 map \(hexes\)/);
  assert.match(s.counts, /2 encounters/);
  assert.match(s.counts, /1 picture$/);
  assert.match(s.licence, /^CC-BY-4\.0 · uses SRD 5\.2\.1 content$/);
  assert.equal(I.summaryOf({}, {}).counts, 'Nothing but a start');
});

test('the level warning warns and never blocks: only a character outside what the module expects makes it', () => {
  const lv = { start: 1, min: 1, max: 2 };
  assert.equal(I.levelWarning([1, 2], lv), null);
  assert.equal(I.levelWarning([], lv), null);
  assert.equal(I.levelWarning([4, 4, 4], lv), 'The party is level 4; this module expects 1 to 2.');
  assert.equal(I.levelWarning([1, 5], lv), 'The party is levels 1 to 5; this module expects 1 to 2.');
  assert.equal(I.levelWarning([3], { start: 1, min: 1, max: 1 }), 'The party is level 3; this module expects level 1.');
  assert.equal(I.levelWarning([3], undefined), null);
});

test('the party\'s levels: a starter by its own level, a sheet by its classes, and one nobody can tell is left out', () => {
  assert.deepEqual(I.partyLevels([{ pregen: 'a' }, { pregen: 'b' }, { pregen: 'zzz' }, null, {}], { a: { level: 1 }, b: { level: 3 } }), [1, 3]);
  assert.deepEqual(I.partyLevels(undefined), []);
  assert.deepEqual(I.partyLevels([{ sheet: { classes: [{ id: 'fighter', level: 4 }] } }]), [4]);
});

test('the report: the example is fine, a bad module is refused with its sentences, and what the game does not apply by itself is named', () => {
  const lint = lintAdventure({ manifest: read.manifest, data: read.data, found: read.found }, { found: read.found });
  const items = I.reportOf({ manifest: read.manifest, data: read.data, lint, how: 'add', campaign: { modules: {} }, levels: [4, 4], clash: null });
  assert.equal(items[0].tone, 'ok');
  assert.ok(items.some((x) => x.tone === 'warn' && /level 4/.test(x.text)));
  assert.ok(items.some((x) => /cannot be undone/.test(x.text)));
  const start = I.reportOf({ manifest: read.manifest, data: read.data, lint, how: 'start', levels: [1] });
  assert.ok(!start.some((x) => /party is/.test(x.text)), 'a level-1 party is fine');
  assert.ok(start.some((x) => x.tone === 'warn' && /^Commoner: some of its actions are applied by the DM \(assist\)/.test(x.text)), 'the example\'s miller is an assist creature, and the report says so');
  const bad = I.reportOf({ manifest: read.manifest, data: read.data, lint: { ok: false, problems: ['start: the map is missing.'], more: 3 }, how: 'add' });
  assert.deepEqual(bad.map((x) => x.tone), ['bad', 'bad']);
  assert.equal(bad[1].text, 'and 3 more.');
  const tiers = I.tierFindings({ encounters: [{ creatures: [{ monster: 'a' }, { monster: 'b' }, { monster: 'c' }, { monster: 'nope' }] }], npcs: [{ monster: 'a' }] },
    { a: { name: 'Goblin Boss', tier: 'assist' }, b: { name: 'Plain', tier: 'auto' }, c: { name: 'Odd', tier: 'manual' } });
  assert.deepEqual(tiers, ['Goblin Boss: some of its actions are applied by the DM (assist).', 'Odd: its actions are done by the DM (manual).']);
});

test('pass 5 as the client foresees it: an edition, another alias, a copy already here', () => {
  const hash = 'sha256:' + 'a'.repeat(64), other = 'sha256:' + 'b'.repeat(64);
  const campaign = { modules: { 'flooded-mill': { id: 'flooded-mill', title: 'The Flooded Mill', version: 2, hash, alias: 'flooded-mill' } } };
  assert.deepEqual(I.passFive({ modules: {} }, { id: 'flooded-mill', version: 1 }, hash), { op: 'added', alias: 'flooded-mill' });
  assert.equal(I.passFive(campaign, { id: 'flooded-mill', version: 2 }, hash).refuse, 'The Flooded Mill, edition 2, is already in this campaign.');
  const up = I.passFive(campaign, { id: 'flooded-mill', version: 3 }, other);
  assert.equal(up.op, 'updated'); assert.equal(up.here.version, 2);
  const same = I.passFive(campaign, { id: 'flooded-mill', version: 2 }, other);
  assert.match(same.refuse, /not the edition this campaign holds/); assert.equal(same.alias, 'flooded-mill-2');
  assert.match(I.passFive(campaign, { id: 'flooded-mill', version: 1 }, other).refuse, /an older edition cannot replace it/);
  assert.deepEqual(I.passFive(campaign, { id: 'flooded-mill', version: 2 }, other, 'flooded-mill-2'), { op: 'added', alias: 'flooded-mill-2' });
  assert.match(I.passFive(campaign, { id: 'drowned-chapel', version: 1 }, other, 'flooded-mill').refuse, /is The Flooded Mill's/);
  assert.match(I.passFive({ modules: { x: { id: 'flooded-mill', title: 'T', version: 1, hash } } }, { id: 'flooded-mill', version: 1 }, hash, 'y').refuse, /already in this campaign \(as "x"\)/);
  const c = I.clashOf(campaign, { id: 'flooded-mill', version: 3 }, other);
  assert.equal(c.newer, true); assert.equal(c.free, 'flooded-mill-2'); assert.equal(c.same, false);
  assert.equal(I.clashOf(campaign, { id: 'other', version: 1 }, other), null);
  assert.equal(I.clashOf(campaign, { id: 'flooded-mill', version: 2 }, hash).same, true);
});

test('sizes are said in the unit that shows them', () => {
  assert.equal(I.mb(142), '142 bytes'); assert.equal(I.mb(2048), '2 KB'); assert.equal(I.mb(88.7 * 1048576), '88.7 MB');
});

test('an alias is kebab, short, and nobody else\'s', () => {
  const mods = { a: { title: 'A' } };
  assert.equal(I.aliasProblem('flooded-mill-2', mods), '');
  assert.match(I.aliasProblem('', mods), /needed/);
  assert.match(I.aliasProblem('Flooded Mill', mods), /lower-case/);
  assert.match(I.aliasProblem('x'.repeat(41), mods), /at most 40/);
  assert.match(I.aliasProblem('a', mods), /A's in this campaign/);
  assert.equal(I.freeAlias({ m: 1, 'm-2': 1 }, 'm'), 'm-3');
});

test('the module\'s settings are ordinary setting actions, as startAdventure applies them, and what is not a setting is named', () => {
  const r = I.settingsOf({ settings: { cover: 'on', conclusion: 'dm', level: 2, takeaway: 'everything', characters: 'own', nonsense: 1 } }, { cover: 'on', conclusion: 'auto' });
  assert.deepEqual(r.actions.map((a) => [a.type, a.key, a.value]), [['setting', 'cover', 'on'], ['setting', 'conclusion', 'dm'], ['setting', 'level', 2], ['setting', 'takeaway', 'everything'], ['setting', 'characters', 'own']]);
  assert.deepEqual(r.left, ['nonsense']);       // `takeaway` is a setting since P9
  assert.equal(r.lines[0], 'Cover from walls and objects: on (as it is now)');
  assert.equal(r.lines[1], 'Rewards after a won fight: you settle them first (now published at once)');
  assert.deepEqual(I.settingsOf({}, {}), { actions: [], lines: [], left: [] });
});

test('a lean copy\'s pictures are matched by their SHA-256 and by nothing else', async () => {
  const [id, line] = Object.entries(read.manifest.pictures)[0], pic = read.pictures[id];
  assert.equal(await sha(pic), line.sha256);
  const files = [{ name: 'whatever-i-called-it.png', bytes: pic }, { name: 'other.png', bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 9]) }, { name: 'notes.txt', bytes: new TextEncoder().encode('this is not a picture at all, no') }];
  const r = await I.matchPictures(read.manifest, [id], files);
  assert.deepEqual(Object.keys(r.matched), [id]);
  assert.deepEqual(r.extra, ['other.png']);
  assert.deepEqual(r.bad, ['notes.txt']);
  assert.deepEqual((await I.matchPictures(read.manifest, [], files)).matched, {});
  const lean = { ...read, pictures: {}, found: [], missing: [id] };
  const full = I.withPictures(lean, r.matched);
  assert.deepEqual(full.found, [id]); assert.deepEqual(full.missing, []); assert.deepEqual(lean.found, [], 'the read is not changed');
});

test('a module the device has no room for is planned smaller, the biggest first, and refused when it cannot fit', () => {
  const KB = 1024, MB = 1024 * KB;
  const items = [{ id: 'a', bytes: 4 * MB }, { id: 'b', bytes: 3 * MB }, { id: 'c', bytes: 100 * KB }, { id: 'd', bytes: 4 * MB, held: true }];
  assert.deepEqual(I.planShrink(items, 20 * MB), { fits: true, shrink: [], need: 4 * MB + 3 * MB + 100 * KB });
  const p = I.planShrink(items, 4 * MB);
  assert.ok(p.fits && p.need <= 4 * MB); assert.equal(p.shrink[0].id, 'a'); assert.ok(p.shrink.every((x) => x.to < x.from && x.to >= 50 * KB));
  assert.ok(!p.shrink.some((x) => x.id === 'd'), 'a picture the device holds costs nothing and is not touched');
  assert.match(I.planShrink(items, 10 * KB).refuse, /even when made smaller/);
  assert.match(I.planShrink(items, 20 * MB, 1).refuse, /room for 1 more file/);
});

test('the zip written again with pictures added is the same module: the data file is the same bytes and the hash is unchanged', async () => {
  const [id] = Object.keys(read.manifest.pictures);
  const lean = { ...read, pictures: {}, found: [], missing: [id] };
  const leanZip = await Z.writeModuleZip({ manifest: read.manifest, data: read.data, pictures: {} });
  const leanRead = await Z.readModuleZip(leanZip);
  assert.ok(leanRead.ok); assert.deepEqual(leanRead.missing, [id]);
  const again = await Z.readModuleZip(await I.rebuildZip({ ...leanRead }, { [id]: read.pictures[id] }));
  assert.ok(again.ok, again.problems?.join(' '));
  assert.deepEqual(again.found, [id]); assert.deepEqual(again.missing, []);
  assert.equal(await sha(again.dataBytes), read.manifest.data.sha256, 'adventure.json is the bytes the manifest names');
  assert.deepEqual([...again.pictures[id]], [...read.pictures[id]]);
  assert.equal(canonical({ manifest: again.manifest, data: again.data }), canonical({ manifest: read.manifest, data: read.data }));
  assert.equal(await I.hashOf({ manifest: again.manifest, data: again.data }), await I.hashOf({ manifest: read.manifest, data: read.data }));
  void lean;
});

test('the table server\'s answers become the dialog\'s next step', () => {
  const ok = I.answerOf(201, { module: { alias: 'm', title: 'M', op: 'added' }, missing: ['a-x'], unsupported: [{ section: 'shops', sentence: 'Stores are not in this game yet.' }], dropped: [], gone: [], settings: { cover: 'on' } });
  assert.equal(ok.done, true); assert.equal(ok.op, 'added'); assert.deepEqual(ok.settings, { cover: 'on' });
  assert.deepEqual(ok.notes, ['Left without their picture: a-x.', 'Stores are not in this game yet.']);
  const upd = I.answerOf(201, { module: { alias: 'm', title: 'M', op: 'updated' }, dropped: [{}, {}], gone: ['The map "x" is gone.'] });
  assert.deepEqual(upd.notes, ['2 changes of yours to the old edition were dropped.', 'The map "x" is gone.']);
  assert.deepEqual(I.answerOf(409, { error: 'Edition 2 changes what this table changed.', conflicts: [{ path: 'p', sentence: 's' }], gone: [] }).conflicts, [{ path: 'p', sentence: 's' }]);
  assert.deepEqual(I.answerOf(409, { error: 'The alias is taken.', alias: 'm-2' }), { alias: 'm-2', text: 'The alias is taken.' });
  assert.deepEqual(I.answerOf(422, { error: 'refused', problems: ['zip: not a zip.'] }), { refused: ['zip: not a zip.'] });
  assert.deepEqual(I.answerOf(409, { error: 'M, edition 1, is already in this campaign.' }), { refused: ['M, edition 1, is already in this campaign.'] });
  assert.deepEqual(I.answerOf(0, { error: 'The table could not be reached.' }), { refused: ['The table could not be reached.'] });
  assert.deepEqual(I.answerOf(500, null), { refused: ['The table answered 500.'] });
});
void readFileSync;

// ---------- the module's heroes and packs in the dialog (#1728) ----------
const SPELL = { id: 'hb-gatehouse-cinder-lash', name: 'Cinder Lash', source: 'homebrew:gatehouse', level: 1, school: 'evocation', classes: ['wizard'], time: 'action', range: 60,
  components: ['v', 's'], duration: 'instant', concentration: false, ritual: false, target: { creature: { count: 1 } },
  effects: [{ save: 'dex', half: true, onFail: [{ damage: '3d6', type: 'fire' }] }], tier: 'auto', checked: false, text: 'A lash of embers.' };
const PACK = { format: 'hextable-pack', v: 1, pack: { id: 'gatehouse', name: 'The gatehouse pack', version: 1, license: 'CC0, by the author', attribution: 'Written for a test.' }, spells: [SPELL] };
const { PREGEN_SHEETS } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
const rich = () => {
  const m = structuredClone(read.manifest), d = structuredClone(read.data);
  m.module.content = 'private'; m.module.licence = { name: 'CC0-1.0', attribution: 'Written for a test.' };
  d.homebrew = [structuredClone(PACK)];
  d.pregens = [{ id: 'brannoch', sheet: { ...structuredClone(PREGEN_SHEETS.fighter), name: 'Brannoch' } }, { id: 'isolt', sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: 'Isolt' } }];
  return { manifest: m, data: d };
};

test('the summary counts the module\'s people, its ready-made heroes and its packs apart (the NPCs are not "characters")', () => {
  const { manifest, data } = rich();
  const s = I.summaryOf(manifest, data);
  assert.match(s.counts, /1 NPC\b/);
  assert.match(s.counts, /2 ready-made heroes/);
  assert.match(s.counts, /1 homebrew pack/);
  assert.doesNotMatch(s.counts, /characters/);
  assert.doesNotMatch(I.summaryOf(read.manifest, read.data).counts, /hero|homebrew/);
});

test('the report names the heroes the module brings and the packs it carries, and says what a pack it wants lacks', () => {
  const { manifest, data } = rich();
  const lint = lintAdventure({ manifest, data, found: read.found }, { found: read.found });
  assert.equal(lint.ok, true, lint.problems?.join(' '));
  const items = I.reportOf({ manifest, data, lint, how: 'table', campaign: { modules: {} }, levels: [1] });
  const hero = items.find((x) => /ready-made heroes/.test(x.text)), pack = items.find((x) => /homebrew pack/.test(x.text));
  assert.match(hero.text, /^Brings 2 ready-made heroes: Brannoch, Isolt\. Begin can play with them/);
  assert.match(pack.text, /^Carries 1 homebrew pack: The gatehouse pack \(gatehouse, version 1\)\. Adding the module makes it this table's own rules\.$/);
  // At the start of a game the same lines speak of the game and of choosing under Who plays.
  const start = I.reportOf({ manifest, data, lint, how: 'start', levels: [1] });
  assert.match(start.find((x) => /ready-made heroes/.test(x.text)).text, /Choose them under Who plays/);
  assert.match(start.find((x) => /homebrew pack/.test(x.text)).text, /this game's own rules/);
  // No heroes, no packs: no such lines.
  assert.deepEqual(I.heroFindings(read.data, 'table'), []);
  const brought = { pregens: [{ id: 'brannoch' }] };
  assert.match(I.heroFindings(brought, 'add')[0], /You can add one at any time/);
  assert.match(I.heroFindings(brought, 'table')[0], /You can offer or give one at any time/);
  assert.deepEqual(I.packFindings(read.data, { packs: { carried: [], wanted: [] } }, 'table', []), []);
  // A pack wanted and not carried: the table must have it; one it has is fine, one it lacks is a warning that names its id.
  const wants = { packs: { carried: [], wanted: [{ id: 'saltmarsh' }, { id: 'gatehouse' }] } };
  assert.deepEqual(I.packFindings({}, wants, 'table', [{ id: 'gatehouse' }]).map((x) => [x.tone, /saltmarsh/.test(x.text)]), [['warn', true]]);
  assert.deepEqual(I.packFindings({}, wants, 'table', [{ id: 'gatehouse' }, { id: 'saltmarsh' }]).map((x) => x.tone), ['ok']);
  assert.match(I.packFindings({}, wants, 'start', undefined)[0].text, /not in this game's rules: saltmarsh, gatehouse/);
});

test('sharing (Decision 9): the example could be shared; a private module says so in one line with its reasons beside it', () => {
  assert.deepEqual(I.sharingOf(read.manifest, read.data), { line: 'This module could be shared.', reasons: [] });
  const m = structuredClone(read.manifest);
  m.module.content = 'private';
  m.module.licence = { name: 'all-rights-reserved', attribution: 'Me' };
  const s = I.sharingOf(m, read.data);
  assert.equal(s.line, 'Could not be shared as it is');
  assert.equal(s.reasons.length, 3);
});

test('the tick\'s warning says who the module\'s level and characters settings count for; takeaway is applied with them (A13, P9)', () => {
  const data = { settings: { level: 1, characters: 'own', takeaway: 'nothing' } };
  assert.equal(I.admissionNote(data), 'Characters who come later are admitted for level 1: one above is not let in as it is. For those who come later, players may bring their own. Nobody already in the party is changed, rebuilt or removed.');
  assert.match(I.admissionNote({ settings: { level: { min: 1, max: 2 } } }), /for levels 1 to 2:/);
  // beside an unticked box it does not read as already true
  assert.match(I.admissionNote(data, true), /^With this ticked, characters who come later are admitted for level 1:/);
  assert.match(I.admissionNote({ settings: { characters: 'own' } }, true), /^With this ticked, for those who come later, players may bring their own\./);
  assert.equal(I.admissionNote({ settings: { cover: 'on' } }), null);
  assert.equal(I.admissionNote({}), null);
  const sent = I.settingsOf(data, {});
  assert.deepEqual(sent.actions.map((a) => a.key), ['level', 'characters', 'takeaway']);
  assert.deepEqual(sent.left, []);
  assert.equal(I.levelWarning([4], { start: 1, min: 1, max: 1 }), 'The party is level 4; this module expects level 1.');
});

test('a module the table lacks the file of is offered back, and another file of it is not added as a second module by itself (#2281)', () => {
  const hash = `sha256:${'a'.repeat(64)}`, other = `sha256:${'b'.repeat(64)}`;
  const campaign = { modules: { 'mill-two': { id: 'flooded-mill', title: 'The Flooded Mill', version: 2, hash, missing: true } } };
  const same = I.clashOf(campaign, { id: 'flooded-mill', version: 2 }, hash);
  assert.deepEqual([same.alias, same.same, same.missing], ['mill-two', true, true]);
  assert.equal(I.restoreNote(same, 2).tone, 'ok');
  assert.equal(I.restoreNote(I.clashOf(campaign, { id: 'flooded-mill', version: 2 }, other), 2).tone, 'bad');
  assert.match(I.restoreNote(I.clashOf(campaign, { id: 'flooded-mill', version: 3 }, other), 3).text, /edition 2 \(file aaaaaaaa\); this is edition 3/);
  assert.equal(I.answerOf(409, { error: 'e', conflicts: [], gone: [], without: 2 }).without, 2);
});

test('#2342: the report says the rule on more heroes in plain words', () => {
  assert.deepEqual(I.settingsOf({ settings: { moreHeroes: 'on' } }, { moreHeroes: 'off' }).lines, ['More than one hero to a player: allowed (now not allowed)']);
});
