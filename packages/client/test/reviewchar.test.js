// Join with a character and the DM's review (#2262, portable characters P8): what the screen says and sends, from the server's own report.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pregens } from '../../rules/src/content/srd52/pregens.js';
import { characterFile } from '../../rules/src/characterfile.js';
import { compat, playingCopy } from '../../rules/src/compat.js';
import { apply } from '../../rules/src/engine.js';
import { newGame } from '../../rules/src/scenario.js';
import { OFFER_FRAME_BYTES } from '../../server/src/tables.js';

// The client imports the rules as ./shared, so the two are laid side by side in a temporary folder (as mycharacters.test.js does).
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reviewchar-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { acceptMessage, detailWords, freeHeroName, renameNew, setAllow, allowAll, blockedBy, pieceWords, blocked, blockedWhy, carried, choiceWords, fgWords, offerLine, signerWords, answeredName, offerMeter, offerPayload, outcomeWords, parkedWords, reviewRows, sameWords, usable } = await import(pathToFileURL(join(tmp, 'reviewchar.js')));

const file = (over = {}, extra = {}) => {
  const r = characterFile({ cid: 'c'.repeat(22), sheet: { ...structuredClone(pregens[0].sheet), name: 'Kerrin', ...over }, born: { level: 1, how: 'built', by: 'self' }, ...extra });
  return r.file ?? assert.fail(r.problems.join(' '));
};
const table = { settings: { level: { min: 1, max: 5 } }, packs: [], homebrew: {}, history: { verdict: 'none', consistent: true } };

test('the pending line says who, the history, the differences and customs only when highlighted', () => {
  const o = { name: 'Kerrin', level: 12, classes: ['wizard'], verdict: 'signed-unknown', differences: 3, customs: ['Coins', 'Magic items'] };
  assert.equal(offerLine(o), 'Kerrin, level 12 Wizard, signed by a server nobody here knows, 3 differences, customs: coins and magic items');
  assert.equal(offerLine({ ...o, verdict: 'none', differences: 1, customs: [] }), 'Kerrin, level 12 Wizard, no history, 1 difference');
  assert.equal(offerLine({ ...o, classes: [null], verdict: 'none', differences: 0, customs: [] }), 'Kerrin, level 12, no history, 0 differences');
});

test('a copy continued elsewhere is said neutrally, and a signer is named by its key and whose list trusts it', () => {
  const o = { name: 'Kerrin', level: 3, classes: [], verdict: 'signed-here', differences: 0, customs: [], continued: true };
  assert.equal(offerLine(o), 'Kerrin, level 3, signed by this server, 0 differences, continued here by another copy');
  assert.equal(signerWords({ key: '0123456789abcdef', table: false }), 'Trust this server for this table: 0123456789abcdef');
  assert.equal(signerWords({ key: '0123456789abcdef', operator: true, name: 'Friday' }), "Server 0123456789abcdef (Friday) is trusted at every table by this server's operator list.");
});

test('7,000 GP: customs first, and holding back above the limit admits with the limit and parks the rest', () => {
  const f = file({}, { coins: { gp: 7000 } });
  const report = compat(f, table), rows = reviewRows(report);
  assert.equal(rows.customs[0].key, 'customs:coins');
  assert.equal(blockedWhy(report, {}), 'Tick that you have looked at its history first.');
  const msg = acceptMessage('u1', report, { ack: true, choices: { 'customs:coins': 'hold' } }, ' hello ');
  assert.deepEqual(msg, { userId: 'u1', ok: true, choices: { 'customs:coins': 'hold' }, coins: 50000, ack: true, note: 'hello', allow: [] });
  const copy = playingCopy(f, table, { choices: { ...msg.choices, history: 'accept' }, coins: msg.coins });
  assert.deepEqual([copy.ok, copy.coins, copy.parked], [true, { gp: 500 }, [{ kind: 'coins', coins: { gp: 6500 } }]]);
  assert.equal(acceptMessage('u1', report, { ack: true }).coins, undefined, 'accepting as it is sends no limit');
});

test('a homebrew piece is never offered an Allow; a level above the range blocks Accept', () => {
  assert.deepEqual(usable({ can: ['refuse', 'without', 'stand-in', 'allow'] }), ['without', 'stand-in']);
  const report = [{ key: 'spell:hb-x-bolt', kind: 'missing', what: 'Spell: Bolt', detail: '', can: ['refuse', 'without', 'stand-in', 'allow'], thing: { id: 'hb-x-bolt' } }, { key: 'piece:hb-x-dog', kind: 'piece', what: 'Companion: Dog', detail: '', can: ['deny', 'allow'] }];
  assert.equal(reviewRows(report).pieces.length, 2);
  assert.deepEqual(acceptMessage('u1', report), { userId: 'u1', ok: true, choices: {}, allow: [] }, 'the server takes a denied piece off itself');
  const above = [{ key: 'level', kind: 'level', what: 'Level', detail: 'Level 9; too high.', can: ['refuse', 'fork'] }];
  assert.equal(blockedWhy(above), 'Level: Level 9; too high.');
});

test('the outcome, and the wiring the lobby and the transport need', () => {
  assert.equal(outcomeWords('refused', 'Kerrin', 'Too shiny'), 'The DM declined Kerrin. Why: Too shiny');
  assert.equal(outcomeWords('changed', ''), 'The DM accepted your character, with changes.');
  assert.deepEqual(parkedWords([{ kind: 'coins', coins: { gp: 1000 } }, { kind: 'item', name: 'Ring' }]), ['1000 GP', 'Ring (item)']);
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../transport.js'), /msg\.t === 'offerResult'\) t\.on\.offerResult/);
  assert.match(read('../index.html'), /id="lobby-join-mine"[^]*|id="lobby-offer"/);
  assert.match(read('../app.js'), /if \(offerToSend\) \{ const file = offerToSend; offerToSend = null; RC\.send\(file\); \}/);
});

test('levels set during a review keep the choices and the tick; another file starts again', () => {
  const f = file({}, { coins: { gp: 7000 } }), offer = (settings, hash = 'a') => ({ file: hash, report: compat(f, { ...table, settings }) });
  const s = carried(undefined, offer({}));
  Object.assign(s.choices, { 'customs:coins': 'hold', level: 'accept' }); s.ack = true; s.note = 'hi';
  const after = carried(s, offer(table.settings));
  assert.deepEqual([after.choices, after.ack], [{ 'customs:coins': 'hold' }, true], 'the level row is gone, and only its choice with it');
  assert.equal(acceptMessage('u1', offer(table.settings).report, after).coins, 50000, 'held at the level 1 threshold, not let in whole');
  const other = carried(after, offer(table.settings, 'b'));
  assert.deepEqual([other.choices, other.ack, other.note], [{}, undefined, 'hi']);
});

test('the level meter is drawn from what the server sends the DM: the file\'s word with no record, the server\'s verdict with one', async () => {
  const sheet = file().sheet, born = { level: 1, how: 'built', by: 'self' };
  assert.equal(offerMeter({ sheet }), null);
  const self = await offerMeter({ sheet, meter: { born } });
  assert.deepEqual([self.verdict, self.segments.length, self.notes], ['self-reported', 20, []]);
  const homebrew = await offerMeter({ sheet: { ...sheet, spells: ['hb-xx-nothing'] }, meter: { born } });
  assert.deepEqual(homebrew.notes, [], 'what the sheet has wrong is not said as the history not adding up');
  const result = { verdict: 'signed-here', born: { level: 1, by: 'table' }, level: 2, consistent: true, forked: false, unchecked: false, editedSinceLastBlock: false,
    meter: [{ level: 1, kind: 'arrived' }, { level: 2, kind: 'here' }], blocks: [{ n: 1, tid: 't', signer: 'here', key: 'abcd', at: '2026-12-01', level: 2 }] };
  const signed = await offerMeter({ sheet, meter: { result, blocks: [{ entries: [{ kind: 'levelUp', basis: 'xp', to: 2 }] }] } });
  assert.deepEqual([signed.verdict, signed.details[0].signer, signed.details[0].basis], ['signed-here', 'this server', 'earned with XP']);
});

test('a stand-in with the table\'s own piece is a decision, already made for the piece; one without is only told (#2267)', () => {
  const offered = { key: 'standin:subclass:paladin', kind: 'standin', what: 'Stand-in: Paladin subclass', detail: '', can: ['use', 'accept'], offer: { id: 'hb-tin-oath', name: 'Oath of Tin' } };
  const plain = { key: 'standin:species', kind: 'standin', what: 'Stand-in: species', detail: '', can: ['accept'] };
  const rows = reviewRows([offered, plain]);
  assert.deepEqual([rows.decide, rows.info], [[offered], [plain]]);
  assert.deepEqual(acceptMessage('u1', [offered, plain]).choices, { [offered.key]: 'use' });
  assert.deepEqual(acceptMessage('u1', [offered], { choices: { [offered.key]: 'accept' } }).choices, { [offered.key]: 'accept' });
  assert.deepEqual(offered.can.map((c) => choiceWords(offered, c)), ['This table has Oath of Tin: use it', 'Keep the stand-in']);
  assert.equal(blockedWhy([offered, plain]), '');
});

test('a hero of the same name is warned of, with who plays it (#2267)', () => {
  assert.deepEqual(sameWords({ same: [{ name: 'Odo', player: 'Sam' }, { name: 'odo', player: null }] }), ['This table already has a hero named Odo: Sam plays it.', 'This table already has a hero named odo: nobody plays it yet.']);
  assert.deepEqual(sameWords({}), []);
});

test('what keeps Accept off names the row it is decided in (#2267)', () => {
  assert.equal(blocked([{ key: 'history', kind: 'history', what: 'History', detail: '', can: ['accept', 'refuse'], tick: true }]).key, 'history');
  assert.equal(blocked([{ key: 'level', kind: 'level', what: 'Level', detail: 'Set a level range.', can: ['refuse'] }]).key, 'level');
  assert.equal(blocked([], {}), null);
});

test('a Fantasy Grounds file is said to be one, with the way to import it, whatever its size (#2267)', () => {
  assert.match(fgWords('Odo.xml'), /^Odo\.xml is a Fantasy Grounds file \(\.xml\).*My characters.*Import a Fantasy Grounds file/);
  assert.match(fgWords('odo', '\uFEFF<?xml version="1.0"?>'), /Fantasy Grounds file/);
  assert.equal(fgWords('odo.hextable-character.json', '{"format":'), '');
});

test('the file is sent as an object, so escaping never makes the message larger than the server takes; too large is said in words', () => {
  // Full of quotes: as a string inside JSON it doubles, past the frame; as an object it does not.
  const text = JSON.stringify({ ...file(), pad: '"'.repeat(80 * 1024) });
  assert.ok(Buffer.byteLength(JSON.stringify({ t: 'offer', character: text })) > OFFER_FRAME_BYTES, 'the case');
  const sent = offerPayload(text);
  assert.ok(Buffer.byteLength(JSON.stringify({ t: 'offer', character: sent.character })) <= OFFER_FRAME_BYTES);
  assert.match(offerPayload(JSON.stringify({ pad: 'x'.repeat(200 * 1024) })).problem, /over 192 KB/);
  assert.match(offerPayload('"'.repeat(150 * 1024)).problem, /over 192 KB/);
  assert.equal(offerPayload('not json').character, 'not json');
});

test('an outcome names the offer it answers, not one still being checked; a let-go offer says why', () => {
  assert.equal(answeredName({ name: 'Old' }, { name: 'Newer' }, { name: 'Older' }), 'Old');
  assert.equal(outcomeWords('dropped', 'Kerrin'), 'Your offer of Kerrin was let go: you have a character now.');
});

test('Allow and Deny of carried pieces (B8): Deny until ticked, linked pieces tied, Allow all only sets the screen, Accept names them', () => {
  const report = [
    { key: 'spell:hb-x-call', kind: 'missing', what: 'Spell: Call', detail: '', can: ['refuse', 'without', 'stand-in', 'allow'], thing: { id: 'hb-x-call' }, needs: ['hb-x-dog'] },
    { key: 'piece:hb-x-dog', kind: 'piece', what: 'Companion: Dog', detail: '', can: ['deny', 'allow'] },
    { key: 'spell:hb-x-bad', kind: 'missing', what: 'Spell: Bad', detail: '', can: ['refuse', 'without', 'stand-in'], thing: { id: 'hb-x-bad' } },
    { key: 'piece:hb-x-rod', kind: 'piece', what: 'Item: Rod', detail: '', can: ['deny', 'allow'], needs: ['hb-x-bad'] },
  ];
  assert.deepEqual(acceptMessage('u1', report, carried(null, { file: 'f', report })).allow, [], 'nothing is ticked at first, and the message says so');
  const s = carried(null, { file: 'f', report });
  setAllow(report, s, 'spell:hb-x-call', true);
  assert.deepEqual(acceptMessage('u1', report, s).allow, ['spell:hb-x-call', 'piece:hb-x-dog'], 'it brings what it needs');
  setAllow(report, s, 'piece:hb-x-dog', false);
  assert.deepEqual([acceptMessage('u1', report, s).allow, s.because['spell:hb-x-call']], [[], 'Companion: Dog'], 'and goes with it');
  allowAll(report, s);
  assert.deepEqual(acceptMessage('u1', report, s).allow, ['spell:hb-x-call', 'piece:hb-x-dog']);
  assert.equal(blockedBy(report, report[3]).key, 'spell:hb-x-bad', 'what needs a refused piece cannot be allowed');
  assert.match(pieceWords('accepted', 'allow'), /Let in/);
  assert.match(pieceWords('accepted', 'deny'), /without it/);
  assert.equal(pieceWords('waiting', 'deny'), 'It waits for the DM to decide.', 'nothing is refused before the DM decides (#2293)');
  assert.match(pieceWords('refused', 'deny'), /Not let in/);
});

test('one is for the DM and one needs help, two are and need (#2409)', () => {
  const say = (m, a) => detailWords({ key: 'tiers', detail: `Of this character's ${m + a + 10} features and magic items, ${m} are for the DM to apply by hand and ${a} need some help.` }).split(', ')[1];
  assert.equal(say(1, 1), '1 is for the DM to apply by hand and 1 needs some help.');
  assert.equal(say(2, 11), '2 are for the DM to apply by hand and 11 need some help.');
  assert.equal(say(21, 0), '21 are for the DM to apply by hand and 0 need some help.');
  // The report's own sentence, for the SRD fighter.
  assert.match(detailWords(compat(file(), table).find((x) => x.key === 'tiers')), /, 1 is for the DM to apply by hand and 1 needs some help\.$/);
});

test('a hero of a name already here is offered another, given by the sheet once they are in (#2409)', () => {
  assert.equal(freeHeroName('Brenna', ['brenna']), 'Brenna 2');
  assert.equal(freeHeroName('Brenna', ['Brenna', 'brenna 2']), 'Brenna 3');
  assert.equal(freeHeroName('B'.repeat(40), ['B'.repeat(40)]).length, 40);
  const s = newGame(5), had = new Set(Object.keys(s.entities)), heroes = () => Object.values(s.entities).filter((e) => e.kind === 'pc');
  const want = { userId: 'pat', name: 'Brenna 2', had };
  assert.equal(renameNew(want, heroes()), null, 'not in yet');
  const dm = { role: 'dm', userId: 'dm' }, sheet = structuredClone(pregens[0].sheet);
  const id = apply(s, { type: 'setSheet', sheet: { ...sheet, name: 'Brenna' } }, dm).events.find((e) => e.type === 'spawned').id;
  s.entities[id].owner = 'pat';
  const r = apply(s, renameNew(want, heroes()), dm);
  assert.ok(r.ok, r.error);
  assert.deepEqual([s.entities[id].name, s.entities[id].sheet.name, s.entities[id].owner], ['Brenna 2', 'Brenna 2', 'pat']);
  assert.equal(s.entities.fighter.name, 'Brenna', 'the one who was here keeps theirs');
});
