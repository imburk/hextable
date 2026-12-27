// The level meter (issue #2235; docs/specs/portable-characters.md, Decision 6): the wording for every verdict, no "verified" without a signer, segment kinds told apart
// without colour, and a character made at level 12 reading unlike one grown from 1. The histories are real signed chains read by `verifyChain`; the client imports the
// rules as ./shared, so the test lays the two side by side in a temporary folder, as mycharacters.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'levelmeter-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const load = (f) => import(pathToFileURL(join(tmp, f)));
const L = await load('levelmeter.js'), M = await load('mycharacters.js');
const { makeBlock, signBlock, sheetHash, blockHash, keyIdOf, VERDICTS, SEGMENT_KINDS } = await load('shared/lineage.js');
const { xpFor } = await load('shared/rewards.js');

const CID = 'AAAAAAAAAAAAAAAAAAAAAA';
const sheetAt = (level) => ({ name: 'Tessa', class: 'fighter', level, ...(level >= 3 ? { subclass: 'champion' } : {}), abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' } });
async function signer() {
  const k = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const pub = Buffer.from(await crypto.subtle.exportKey('raw', k.publicKey)).toString('base64');
  return { pub, id: await keyIdOf(pub), key: k.privateKey };
}
const HERE = await signer(), TRUSTED = await signer(), OTHER = await signer(), OFFICIAL = await signer();
const ALL = { own: HERE.id, trusted: [TRUSTED.id], official: OFFICIAL.pub };
const up = (from, basis = 'xp') => ({ kind: 'levelUp', from, to: from + 1, class: 'fighter', xp: xpFor(from + 1), basis });
const joined = (level) => ({ kind: 'joined', level, xp: 0, from: 'unsigned', adjusted: 0 });
// steps: [signer, entries, level at the end, tid]
async function fileOf(steps, { level, born = { level: 1, how: 'built', by: 'self' } } = {}) {
  const blocks = [], keys = {};
  for (const [k, entries, at, tid = 'table-000001'] of steps) {
    keys[k.id] = k.pub;
    blocks.push(await signBlock(makeBlock({ cid: CID, prev: blocks.at(-1) ?? null, tid, at: '2026-11-20', keyId: k.id, entries, head: { level: at, xp: 0, sheetHash: sheetHash(sheetAt(at)) } }), k.key));
  }
  const top = level ?? steps.at(-1)?.[2] ?? born.level;
  return { ...M.makeFile(sheetAt(top), { cid: CID, level: born.level }), born, blocks, keys };
}
const grown = (k = HERE) => fileOf([[k, [joined(1)], 1], [k, [up(1)], 2]]);
const model = (f, opts = ALL) => L.readMeter(f, opts);
const strings = (x) => (typeof x === 'string' ? [x] : typeof x === 'function' ? [x(1), x(12)].flatMap(strings) : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []);

test('every verdict has its own words, and the screen says them', async () => {
  assert.deepEqual(Object.keys(L.WORDS.verdicts).sort(), [...VERDICTS].sort());
  assert.equal(new Set(Object.values(L.WORDS.verdicts)).size, VERDICTS.length);
  const bent = await grown(); bent.blocks[1].head.xp = 7;
  const cases = [
    ['none', { sheet: sheetAt(3) }], ['broken', bent], ['self-reported', M.makeFile(sheetAt(3))],
    ['signed-unknown', await grown(OTHER)], ['signed-trusted', await grown(TRUSTED)], ['signed-here', await grown()], ['official', await grown(OFFICIAL)],
  ];
  for (const [verdict, file] of cases) {
    const m = await model(file);
    assert.equal(m.verdict, verdict);
    const said = [m.summary, m.grade].join(' ');
    assert.ok(said.includes(L.WORDS.verdicts[verdict]), `${verdict}: ${said}`);
  }
});

test('no string says "verified"', async () => {
  const all = [...strings(L.WORDS)];
  for (const f of [await grown(OFFICIAL), await grown(OTHER), M.makeFile(sheetAt(3))]) all.push(...strings(await model(f)));
  for (const s of all) assert.doesNotMatch(s, /verif/i);
  assert.doesNotMatch(readFileSync(join(here, '../levelmeter.js'), 'utf8').replace(/verifyChain/g, '').replace(/^\s*\/\/.*$/gm, ''), /verified/i);
});

test('each segment kind is told apart without colour: its class, its pattern and its words', async () => {
  assert.deepEqual(Object.keys(L.WORDS.kinds).sort(), [...SEGMENT_KINDS].sort());
  const words = SEGMENT_KINDS.map((k) => (typeof L.WORDS.kinds[k] === 'function' ? L.WORDS.kinds[k](5) : L.WORDS.kinds[k]));
  assert.equal(new Set(words).size, SEGMENT_KINDS.length);
  // The shape a kind draws: its rules (and its mark's) with every colour taken out. No two may come out the same.
  const css = readFileSync(join(here, '../levelmeter.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((r) => [r[1].split(',').map((s) => s.trim()), r[2]]);
  const shape = (kind) => rules.flatMap(([sel, body]) => sel.filter((s) => s === `.lm-${kind}` || s === `.lm-${kind}::before`)
    .map((s) => `${s.slice(`.lm-${kind}`.length)}{${body.replace(/var\(--[a-z-]+\)/g, 'C').replace(/opacity:[^;]+;/g, '').replace(/\s+/g, ' ').trim()}}`)).join('');
  const shapes = SEGMENT_KINDS.map(shape);
  assert.ok(shapes.every(Boolean), 'every kind has a rule');
  assert.equal(new Set(shapes).size, SEGMENT_KINDS.length, shapes.join('\n'));

  const f = await fileOf([[HERE, [joined(2)], 2], [OFFICIAL, [up(2)], 3], [HERE, [up(3)], 4], [TRUSTED, [up(4)], 5], [OTHER, [up(5)], 6], [HERE, [up(6, 'dm')], 7], [HERE, [joined(8)], 8]], { born: { level: 2, how: 'built', by: 'self' } });
  const m = await model(f);
  assert.deepEqual(m.segments.slice(0, 9).map((s) => s.className), ['arrived', 'arrived', 'official', 'here', 'trusted', 'unknown', 'granted', 'self', 'empty'].map((k) => `lm-seg lm-${k}`));
  assert.equal(m.segments.length, 20);
  assert.deepEqual(m.segments.filter((s) => s.current).map((s) => s.level), [8]);
  assert.deepEqual(m.legend.map((l) => [l.kind, l.levels]), [['arrived', 'levels 1 to 2'], ['official', 'level 3'], ['here', 'level 4'], ['trusted', 'level 5'], ['unknown', 'level 6'], ['granted', 'level 7'], ['self', 'level 8']]);
  assert.equal(m.summary, 'The player says it was created at level 2. Grown through 1 table. 1 level signed by the official server, 1 by this server, 1 by a server you trust, 1 by a server nobody here knows, 1 given by the DM, 1 on the player\'s word only.');
  const bent = await grown(); bent.blocks[1].head.xp = 7;
  assert.deepEqual((await model(bent)).segments.slice(0, 3).map((s) => s.kind), ['broken', 'broken', 'empty']);
});

test('created at 12 and grown from 1 differ in first line and notch', async () => {
  const made = await model(M.makeFile(sheetAt(12)));
  const steps = [[HERE, [joined(1)], 1]];
  for (let n = 1; n < 12; n++) steps.push([HERE, [up(n)], n + 1, `table-00000${1 + (n % 3)}`]);
  const climbed = await model(await fileOf(steps));
  assert.equal(made.summary, 'The player says it was created at level 12.');
  assert.match(climbed.summary, /^The player says it was created at level 1\. Grown through 3 tables\. 11 levels signed by this server\.$/);
  assert.deepEqual([made, climbed].map((m) => m.segments.filter((s) => s.notch).map((s) => s.level)), [[12], [1]]);
  assert.deepEqual([made.legend[0].words, climbed.legend[0].words], ['Created at level 12', 'Started at level 1']);
  const table = await model(await fileOf([[HERE, [{ kind: 'born', level: 12, how: 'table', by: 'table' }], 12]], { born: { level: 12, how: 'table', by: 'table' } }));
  assert.match(table.summary, /^Created at level 12\./);
});

test('edits since the last record, bonus XP and each block in Details', async () => {
  const f = await fileOf([[HERE, [joined(1)], 1], [OTHER, [{ kind: 'xp', n: 300, foes: 0 }, up(1)], 2]]);
  f.sheet = { ...f.sheet, name: 'Tess' };
  const m = await model(f);
  assert.match(m.summary, /1 level mostly awarded by the DM\. Edited since the last record\.$/);
  assert.equal(m.details.length, 2);
  assert.equal(L.WORDS.block(m.details[0]), '2026-11-20, signed by this server, level 1');
  assert.equal(L.WORDS.block(m.details[1]), `2026-11-20, signed by an unknown server, key ${OTHER.id.slice(0, 4)}..., level 2, earned with XP, XP mostly awarded by the DM`);
  // With no table, nobody is here and nobody is trusted.
  assert.equal((await L.readMeter(await grown())).verdict, 'signed-unknown');
});

test('My characters keeps a file\'s history, and a character without one reads as the player\'s word, never an error', async () => {
  const f = await grown(), r = M.parseFile(M.fileText(f));
  assert.ok(r.ok, r.problems.join()); assert.deepEqual([r.file.blocks, r.file.keys, r.notes], [f.blocks, f.keys, []]);
  assert.equal((await model(r.file)).verdict, 'signed-here');
  const table = M.parseFile(M.fileText(await fileOf([[HERE, [{ kind: 'born', level: 3, how: 'table', by: 'table' }], 3]], { born: { level: 3, how: 'table', by: 'table' } })));
  assert.equal(table.file.born.by, 'table'); assert.deepEqual((await model(table.file)).notes, []);
  const copy = M.duplicateFile([r.file], CID).list[1];
  assert.equal((await model(copy)).verdict, 'self-reported');
  const plain = await model(M.makeFile(sheetAt(3)));
  assert.deepEqual([plain.verdict, plain.details, plain.notes], ['self-reported', [], []]);
  for (const odd of [null, {}, { born: 4 }, { born: { level: 3 }, sheet: 'x' }]) assert.ok((await model(odd)).summary);
});

test('the drawn meter: 20 segments, the legend in words, text only', async () => {
  const el = (tag, props = {}, ...kids) => ({ tag, ...props, kids: kids.filter((x) => x != null), replaceChildren(...k) { this.kids = k; } });
  const all = (n, out = []) => { out.push(n); for (const k of n.kids ?? []) if (typeof k === 'object') all(k, out); return out; };
  const nodes = all(el('div', {}, ...L.drawModel(el, await model(await grown()))));
  assert.equal(nodes.find((n) => n.class?.startsWith('lm-bar')).kids.length, 20);
  assert.ok(nodes.some((n) => n.text === 'Gained at this table: level 2'));
  assert.ok(nodes.some((n) => n.tag === 'details'));
  assert.ok(nodes.every((n) => !('innerHTML' in n)));
  const box = L.levelMeter(el, M.makeFile(sheetAt(3)));
  for (let i = 0; i < 100 && !box.kids.length; i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.ok(box.kids.length);
});
