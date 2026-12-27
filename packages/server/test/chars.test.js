// Character histories at the table (#2234; docs/specs/portable-characters.md, Decisions 2, 3 and 4). Every key here is made by the test, when it runs.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { PREGEN_SHEETS } from "../../rules/src/content/index.js";
import { LINEAGE_LIMITS, verifyChain } from "../../rules/src/lineage.js";
import { createHistory } from "../../rules/src/history.js";
import { createCharRecords, createHeads, HEADS_FILE, MAX_RECORDS } from "../src/chars.js";
import { KEY_FILE, loadIdentity } from "../src/identity.js";
import { createTables } from "../src/tables.js";
import { startServer, stopAll, within } from "./helpers.js";
import { twin } from "./twin.js";

const made = [];
const folder = () => { const d = mkdtempSync(join(tmpdir(), "hextable-ch-")); made.push(d); return d; };
after(async () => { await stopAll(); for (const d of made) rmSync(d, { recursive: true, force: true }); });

const DAY = Date.parse("2026-12-27T15:30:00Z");
// A table server's tables with histories, and a DM and a player ("Pat") let in.
function world({ identity, records, save } = {}) {
  const dir = folder();
  identity ??= loadIdentity({ dir });
  const heads = createHeads({ dir }), logged = [], saved = [];
  records ??= createCharRecords({ identity, heads, now: () => DAY, log: (l) => logged.push(l) });
  const tables = createTables({ seed: () => 5, records, save: (t) => { saved.push(t); save?.(t); } });
  const client = () => {
    const raw = [], session = tables.connect({ send: (m) => raw.push(JSON.parse(JSON.stringify(m))) });
    return { raw, say: (m) => session.receive(m), last: (t) => raw.findLast((m) => m.t === t) };
  };
  const dm = client();
  dm.say({ t: "host", name: "Dana Realname" });
  const code = dm.last("welcome").code, player = client();
  player.say({ t: "join", code, name: "Pat" });
  const pat = player.last("welcome").userId;
  dm.say({ t: "approve", userId: pat, ok: true });
  const t = tables.get(code);
  const act = (by, action) => { const n = by.raw.length; by.say({ t: "act", action }); assert.equal(by.raw.slice(n).find((m) => m.t === "error")?.error, undefined, action.type); };
  const send = (by, msg) => { const n = by.raw.length; by.say(msg); assert.equal(by.raw.slice(n).find((m) => m.t === "error")?.error, undefined, msg.t); };
  return { dir, identity, heads, records, logged, saved, tables, dm, player, pat, code, t, client, act, must: (a) => act(dm, a), undo: () => send(dm, { t: "undo" }), redo: () => send(dm, { t: "redo" }), send };
}
const up = (w, id) => {
  const sheet = structuredClone(w.t.state.entities[id].sheet);
  sheet.level++;
  if (sheet.class === "fighter" && sheet.level === 3) sheet.subclass = "champion";
  w.must({ type: "levelUp", actor: id, sheet });
};
const rec = (w, id) => w.t.chars[id];
const kinds = (b) => b.entries.map((e) => e.kind);
// The file this table would give out for a character, as `verifyChain` reads it.
const fileOf = (w, id, sheet = w.t.state.entities[id].sheet) => ({ ...w.records.fileFields(w.t, id), sheet: structuredClone(sheet), born: { level: rec(w, id).start.level, how: "typed", by: "self" }, edits: [] });
const read = async (w, id, sheet) => {
  const r = await w.records.judge(fileOf(w, id, sheet));
  assert.deepEqual([r.verdict, r.consistent, r.problems], ["signed-here", true, []]);
  return { ...r, level: r.meter.filter((s) => s.kind !== "empty").length };
};

test("a level-up appends an entry and a signed block with the server's key id and the day", async () => {
  const w = world();
  assert.equal(w.t.chars, undefined, "nothing has happened to anyone");
  up(w, "fighter");
  const r = rec(w, "fighter");
  assert.equal(r.blocks.length, 1);
  const [b] = r.blocks;
  assert.deepEqual([b.key, b.at, b.dm, b.n, b.prev, b.head.level], [w.identity.keyId, "2026-12-27", null, 1, null, 2]);
  assert.deepEqual(kinds(b), ["joined", "levelUp"]);
  assert.deepEqual(b.entries[1], { kind: "levelUp", from: 1, to: 2, class: "fighter", xp: 0, basis: "dm" });
  assert.notEqual(b.tid, w.code);
  assert.ok(!JSON.stringify(w.t.chars).includes("Realname") && !JSON.stringify(w.t.chars).includes(w.code), "no table name and no join code");
  assert.equal(w.saved.at(-1).chars, w.t.chars, "it is in the table's save");
  await read(w, "fighter");
});

test("undoing a level-up appends a revoked block and deletes nothing; redo records it again", async () => {
  const w = world();
  up(w, "fighter");
  const first = JSON.stringify(rec(w, "fighter").blocks);
  w.undo();
  const blocks = () => rec(w, "fighter").blocks;
  assert.equal(JSON.stringify(blocks().slice(0, 1)), first);
  assert.deepEqual([blocks().length, blocks()[1].entries, blocks()[1].head.level], [2, [{ kind: "revoked", n: 1 }], 1]);
  assert.equal((await read(w, "fighter")).level, 1);
  w.redo();
  assert.equal(JSON.stringify(blocks().slice(0, 1)), first);
  assert.deepEqual([blocks().length, kinds(blocks()[2])], [3, ["joined", "levelUp"]]);
  assert.equal((await read(w, "fighter")).level, 2);
  up(w, "fighter");
  assert.equal((await read(w, "fighter")).level, 3);
});

test("undoing the second of two level-ups takes back that block alone", async () => {
  const w = world();
  up(w, "fighter");
  up(w, "fighter");
  w.undo();
  assert.deepEqual(rec(w, "fighter").blocks.map(kinds), [["joined", "levelUp"], ["levelUp"], ["revoked"]]);
  assert.equal(rec(w, "fighter").blocks[2].entries[0].n, 2);
  assert.equal((await read(w, "fighter")).level, 2);
  w.undo();
  assert.equal((await read(w, "fighter")).level, 1);
  w.must({ type: "note", to: w.pat, text: "after" });
  up(w, "fighter");
  assert.equal((await read(w, "fighter")).level, 2);
});

test("an undo of something that did not change the character writes nothing", () => {
  const w = world();
  up(w, "fighter");
  w.must({ type: "advanceTime", minutes: 5 });
  w.undo();
  w.redo();
  assert.equal(rec(w, "fighter").blocks.length, 1);
});

test("an admitted character is sealed as joined; undoing the admission takes it back, and the id's next holder has a record of its own", async () => {
  const w = world();
  w.must({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  const sheet = { ...structuredClone(PREGEN_SHEETS.rogue), name: "Kerrin" };
  w.act(w.player, { type: "offer", sheet });
  w.must({ type: "admit", user: w.pat, ack: true });
  const id = Object.values(w.t.state.entities).find((e) => e.owner === w.pat).id;
  assert.deepEqual(rec(w, id).blocks.map((b) => b.entries), [[{ kind: "joined", level: 1, xp: 0, from: "none", adjusted: 0 }]]);
  await read(w, id);
  const cid = rec(w, id).cid;
  w.undo();
  assert.deepEqual(rec(w, id).blocks.map(kinds), [["joined"], ["revoked"]]);
  w.redo();
  assert.deepEqual(rec(w, id).blocks.map(kinds), [["joined"], ["revoked"], ["joined"]]);
  w.undo();
  w.must({ type: "admit", user: w.pat, ack: true });                 // the engine gives the same id again
  assert.notEqual(rec(w, id).cid, cid);
  assert.equal(w.t.chars[`${id}~${cid}`].blocks.length, 4, "the old record is kept");
  await read(w, id);
});

const fight = (w) => {
  w.must({ type: "startEncounter", center: { ...w.t.state.entities.fighter.pos } });
  w.must({ type: "endEncounter" });
  w.must({ type: "conclusion", edit: { bonus: [{ amount: 400, reason: "a secret plan" }] } });
};

test("a published conclusion is sealed, with the XP and no words; a rewind takes it back and its undo brings it again", async () => {
  const w = world();
  fight(w);
  assert.equal(w.t.chars, undefined, "nothing is given until it is published");
  w.must({ type: "conclusion", publish: true });
  const b = rec(w, "fighter").blocks[0];
  assert.deepEqual(kinds(b), ["joined", "xp"]);
  assert.ok(b.entries[1].n > 0 && b.head.xp === w.t.state.entities.fighter.xp);
  assert.ok(!JSON.stringify(w.t.chars).includes("secret"));
  await read(w, "fighter");
  w.send(w.dm, { t: "rewind", to: "fight" });
  assert.deepEqual(rec(w, "fighter").blocks.map(kinds), [["joined", "xp"], ["revoked"]]);
  await read(w, "fighter");
  w.undo();
  assert.deepEqual(rec(w, "fighter").blocks.map(kinds), [["joined", "xp"], ["revoked"], ["joined", "xp"]]);
  await read(w, "fighter");
});

test("things given wait for a seal, and a level-up seals them with it; taken back before that, they are never signed", async () => {
  const w = world();
  w.must({ type: "give", actor: "fighter", item: "ring-of-protection" });
  assert.equal(rec(w, "fighter").blocks.length, 0);
  w.undo();
  up(w, "fighter");
  assert.deepEqual(kinds(rec(w, "fighter").blocks[0]), ["joined", "levelUp"]);
  w.must({ type: "give", actor: "fighter", item: "ring-of-protection" });
  up(w, "fighter");
  assert.deepEqual(kinds(rec(w, "fighter").blocks[1]), ["item", "levelUp"]);
  await read(w, "fighter");
});

test("a character removed, or whose player leaves, is sealed as left", async () => {
  const w = world();
  w.must({ type: "remove", actor: "cleric" });
  assert.equal(w.t.chars, undefined, "no record is begun for one that leaves with nothing to tell");
  up(w, "fighter");
  up(w, "rogue");
  const sheet = structuredClone(w.t.state.entities.fighter.sheet);
  w.must({ type: "remove", actor: "fighter" });
  assert.deepEqual(kinds(rec(w, "fighter").blocks[1]), ["left"]);
  await read(w, "fighter", sheet);
  w.undo();
  assert.deepEqual(rec(w, "fighter").blocks.map(kinds), [["joined", "levelUp"], ["left"], ["revoked"]]);
  await read(w, "fighter");
  w.act(w.player, { type: "claim", entity: "rogue" });
  w.player.say({ t: "leave" });
  assert.equal(w.t.state.entities.rogue.owner, null);
  assert.deepEqual(kinds(rec(w, "rogue").blocks.at(-1)), ["left"]);
  await read(w, "rogue");
});

test("no player is sent anything of the records, and the DM's export holds none", () => {
  const w = world();
  for (const id of ["fighter", "rogue", "wizard"]) up(w, id);
  w.undo();
  w.player.say({ t: "sync" });
  w.player.say({ t: "history", limit: 200 });
  const sent = JSON.stringify(w.player.raw);
  const secrets = [w.identity.keyId, w.identity.publicKey, w.t.tid];
  for (const r of Object.values(w.t.chars)) { secrets.push(r.cid); for (const b of r.blocks) secrets.push(b.sig, b.head.sheetHash); }
  assert.ok(secrets.length > 10);
  for (const s of secrets) assert.ok(!sent.includes(s), s);
  for (const word of ['"chars"', '"cid"', '"sheetHash"', '"entries":[{"kind"']) assert.ok(!sent.includes(word), word);
  w.dm.say({ t: "export" });
  const out = JSON.stringify(w.dm.last("export"));
  for (const s of secrets) assert.ok(!out.includes(s), s);
});

test("a seal that fails never stops or changes play, and is made up at the next chance", async () => {
  const dir = folder(), real = loadIdentity({ dir });
  let broken = true;
  const identity = { keyId: real.keyId, publicKey: real.publicKey, sign: (text) => { if (broken) throw new Error("disk on fire"); return real.sign(text); } };
  const w = world({ identity }), plain = world();
  for (const x of [w, plain]) up(x, "fighter");
  const seen = (x) => x.player.raw.filter((m) => m.t === "update").map((m) => JSON.stringify([m.events, m.patch]));
  assert.deepEqual(seen(w), seen(plain));
  assert.equal(w.t.state.entities.fighter.level, 2);
  assert.equal(rec(w, "fighter").blocks.length, 0);
  assert.equal(w.records.fileFields(w.t, "fighter"), null);
  assert.equal(w.logged.length, 1);
  broken = false;
  w.must({ type: "advanceTime", minutes: 1 });
  await read(w, "fighter");
  // A block owed a `revoked` it cannot yet have is not given out.
  broken = true;
  w.undo();
  w.undo();
  assert.equal(w.records.fileFields(w.t, "fighter"), null);
  broken = false;
  w.must({ type: "advanceTime", minutes: 1 });
  await read(w, "fighter");
});

test("damaged records never stop play", () => {
  const w = world();
  w.t.chars = "no";
  up(w, "fighter");
  assert.equal(w.t.chars, "no", "left as it is");
  w.t.chars = { fighter: { cid: "x" } };
  up(w, "fighter");
  w.undo();
  assert.equal(w.t.state.entities.fighter.level, 2);
});

test("a server with no saved key records, and signs nothing", () => {
  const said = [], identity = loadIdentity({ dir: join(folder(), "no", "such"), log: (l) => said.push(l) });
  const w = world({ identity });
  up(w, "fighter");
  w.undo();
  w.redo();
  assert.equal(w.t.state.entities.fighter.level, 2);
  assert.equal(rec(w, "fighter").blocks.length, 0);
  assert.equal(w.records.fileFields(w.t, "fighter"), null);
  assert.equal(w.logged.length, 0);
});

test("the record stays within a file's limits however often the DM goes back and forth", async () => {
  const w = world();
  up(w, "fighter");
  for (let i = 0; i < 120; i++) { w.undo(); w.redo(); }
  const r = rec(w, "fighter");
  assert.ok(r.blocks.length <= LINEAGE_LIMITS.blocks, `${r.blocks.length} blocks`);
  assert.ok(r.blocks.reduce((n, b) => n + b.entries.length, 0) <= LINEAGE_LIMITS.entries);
  assert.ok(Object.keys(r.points).length <= 8, `${Object.keys(r.points).length} points`);
  assert.ok(r.full && !r.unfit);
  assert.ok(JSON.stringify(w.t.chars).length < 100_000);
  // What it gives out still tells the truth: the level it has no room to sign again reads as the player's own word, and the chain holds.
  assert.equal(w.t.state.entities.fighter.level, 2);
  const at = await w.records.judge(fileOf(w, "fighter"));
  assert.deepEqual([at.verdict, at.consistent, at.problems, at.editedSinceLastBlock], ["signed-here", true, [], true]);
  w.undo();
  assert.equal((await read(w, "fighter")).level, 1);
  const n = r.blocks.length;
  for (let i = 0; i < 20; i++) { w.redo(); w.undo(); }
  assert.equal(r.blocks.length, n, "nothing more is written");
});

test("a table keeps a bounded number of records, and never drops a signed one", () => {
  const w = world();
  up(w, "fighter");
  for (let i = 0; i < MAX_RECORDS + 10; i++) {
    w.must({ type: "setSheet", sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: `W${i}` } });
    const id = Object.values(w.t.state.entities).find((e) => e.name === `W${i}`).id;
    w.must({ type: "remove", actor: id });
    assert.ok(Object.keys(w.t.chars).length <= MAX_RECORDS);
  }
  assert.equal(rec(w, "fighter").blocks.length, 1);
});

test("the fork check: the newest block is remembered over a restart, and an older copy is told apart", async () => {
  const w = world();
  up(w, "fighter");
  const old = fileOf(w, "fighter");
  up(w, "fighter");
  const now = fileOf(w, "fighter");
  assert.equal((await w.records.judge(now)).continued, false);
  assert.equal((await w.records.judge(old)).continued, true);
  const again = createHeads({ dir: w.dir });
  assert.deepEqual([again.check(now), again.check(old), again.check({ ...old, cid: "abcdefghijklmnopqrstuv" }), again.check({ cid: old.cid, blocks: [] }), again.check(null)], ["head", "elsewhere", "unknown", "unknown", "unknown"]);
  // Another server's word on the same character says nothing here, and its key never reads official.
  const other = world();
  up(other, "fighter");
  const r = await w.records.judge(fileOf(other, "fighter"));
  assert.deepEqual([r.verdict, r.continued], ["signed-unknown", false]);
  // A damaged list is set aside, not trusted and not a reason to stop.
  writeFileSync(join(w.dir, HEADS_FILE), "{");
  const said = [];
  assert.equal(createHeads({ dir: w.dir, log: (l) => said.push(l) }).check(old), "unknown");
  assert.ok(readdirSync(w.dir).includes(`${HEADS_FILE}.bad`) && said.length === 1);
});

test("the list of newest blocks is bounded", () => {
  const dir = folder(), heads = createHeads({ dir, max: 3 });
  for (let i = 0; i < 10; i++) heads.note(`character-number-${i}`, 1, "0".repeat(64), "0".repeat(16));
  assert.equal(Object.keys(JSON.parse(readFileSync(join(dir, HEADS_FILE), "utf8"))).length, 3);
});

// ---------- the record follows where the game is in its history, not what its facts look like ----------
const live = (w, id) => { const s = w.records.standing(w.t, id); return [...s.signed, ...s.waiting].map((e) => e.kind).filter((k) => k !== "revoked"); };

test("a rewind, a new step, and two undos bring back what was signed and then rewound", async () => {
  const w = world();
  fight(w);
  w.must({ type: "conclusion", publish: true });
  up(w, "fighter");
  w.send(w.dm, { t: "rewind", to: "fight" });
  w.must({ type: "advanceTime", minutes: 1 });
  w.undo();
  w.undo();                                                            // the rewind itself
  assert.equal(w.t.state.entities.fighter.level, 2);
  assert.deepEqual(live(w, "fighter"), ["joined", "xp", "levelUp"]);
  assert.equal((await read(w, "fighter")).level, 2);
});

test("undoing what came before a player left takes that back, and left stands", async () => {
  const w = world();
  w.act(w.player, { type: "claim", entity: "fighter" });
  fight(w);
  w.must({ type: "conclusion", publish: true });
  w.player.say({ t: "leave" });
  assert.deepEqual(live(w, "fighter"), ["joined", "xp", "left"]);
  w.undo();
  assert.deepEqual(live(w, "fighter"), ["joined", "left"]);
  assert.equal(rec(w, "fighter").blocks.at(-1).entries.at(-1).xp, w.t.state.entities.fighter.xp ?? 0);
  await read(w, "fighter");
  w.redo();
  assert.deepEqual(live(w, "fighter"), ["joined", "xp", "left"]);
  await read(w, "fighter");
});

test("an undo of something that came before a player left, and changed nothing of theirs, writes nothing", () => {
  const w = world();
  w.act(w.player, { type: "claim", entity: "fighter" });
  up(w, "fighter");
  w.must({ type: "advanceTime", minutes: 1 });
  w.player.say({ t: "leave" });
  const n = rec(w, "fighter").blocks.length;
  w.undo();
  assert.equal(rec(w, "fighter").blocks.length, n);
});

test("what was given and taken back is not signed after a rewind to before it, though the facts look the same", async () => {
  const w = world();
  up(w, "rogue");
  w.must({ type: "startEncounter", center: { ...w.t.state.entities.fighter.pos } });
  w.must({ type: "give", actor: "fighter", item: "ring-of-protection" });
  w.must({ type: "give", actor: "fighter", item: w.t.state.entities.fighter.sheet.items.at(-1).id, take: true });
  w.must({ type: "endEncounter" });
  w.send(w.dm, { t: "rewind", to: "fight" });
  up(w, "fighter");
  assert.deepEqual(rec(w, "fighter").blocks.at(-1).entries.map((e) => e.kind), ["joined", "levelUp"]);
  await read(w, "fighter");
});

test("the undo history keeps where the records stood over a table's eviction", async () => {
  const dir = folder(), identity = loadIdentity({ dir }), w = world({ identity });
  up(w, "fighter");
  up(w, "fighter");
  const table = JSON.parse(JSON.stringify(w.t)), kept = JSON.parse(JSON.stringify(w.tables.exportHistory(w.code)));
  const h = createHistory();
  assert.ok(h.restore(kept));
  assert.deepEqual(h.refs(), [{ [table.chars.fighter.cid]: 1 }]);
  const step = h.undo(table.state);
  createCharRecords({ identity, now: () => DAY }).moved(table, step.ref, h.refs());
  assert.equal(table.chars.fighter.head, 1);
  assert.equal(table.chars.fighter.blocks.at(-1).entries[0].kind, "revoked");
});

test("things bought, sold and used stop being written before levels do", async () => {
  const w = world();
  up(w, "fighter");
  for (let i = 0; i < 320; i++) {
    w.must({ type: "give", actor: "fighter", item: "rope" });
    w.must({ type: "give", actor: "fighter", item: "rope", take: true });
  }
  up(w, "fighter");
  const r = rec(w, "fighter");
  assert.ok(r.blocks.reduce((n, b) => n + b.entries.length, 0) <= 260 + 1);
  assert.equal(r.blocks.at(-1).entries.at(-1).kind, "levelUp");
  assert.equal((await read(w, "fighter")).level, 3);
});

test("a left entry never holds figures nobody had: past the admission nothing is said, and the redo brings it back", async () => {
  const w = world();
  w.must({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  w.act(w.player, { type: "offer", sheet: { ...structuredClone(PREGEN_SHEETS.rogue), name: "Kerrin" } });
  w.must({ type: "admit", user: w.pat, ack: true });
  const id = Object.values(w.t.state.entities).find((e) => e.owner === w.pat).id, sheet = structuredClone(w.t.state.entities[id].sheet);
  w.must({ type: "give", actor: id, coins: { gp: 35 } });
  w.player.say({ t: "leave" });
  const left = () => { const x = w.records.standing(w.t, id); return [...x.signed, ...x.waiting].filter((e) => e.kind === "left"); };
  const [first] = left();
  assert.deepEqual([first.level, first.coins], [1, 3500], "the coins it really had");
  w.undo();                                                            // the coins
  assert.deepEqual(left().map((e) => e.coins), [0], "said again with what it has now");
  w.undo();                                                            // the admission
  assert.equal(w.t.state.entities[id], undefined);
  assert.deepEqual(live(w, id), []);
  assert.ok(rec(w, id).blocks.at(-1).entries.every((e) => e.kind === "revoked"));
  await read(w, id, sheet);
  w.redo();
  w.redo();
  assert.deepEqual(left(), [first]);
  await read(w, id);
});

test("where the game matches nothing in the record, nothing is signed and no file is given", () => {
  const w = world();
  up(w, "fighter");
  up(w, "fighter");
  const n = rec(w, "fighter").blocks.length;
  w.t.state.entities.fighter.gear.push("a thing no action gave");       // behind the server's back, as a damaged save would be
  w.undo();
  assert.equal(rec(w, "fighter").blocks.length, n, "no revoked on a guess");
  assert.equal(w.records.fileFields(w.t, "fighter"), null);
  assert.match(rec(w, "fighter").unfit, /does not match/);
  assert.equal(w.logged.length, 1);
  up(w, "fighter");
  assert.equal(rec(w, "fighter").blocks.length, n);
});

// ---------- a player who leaves with a character in a place that is parked ----------
test("a player who leaves while their character is elsewhere is still recorded", () => {
  const w = world();
  up(w, "rogue");
  w.act(w.player, { type: "claim", entity: "rogue" });
  w.t.state.parked = { "somewhere": { entities: { rogue: w.t.state.entities.rogue }, map: w.t.state.map, effects: [] } };
  delete w.t.state.entities.rogue;
  w.records.left(w.t, w.pat);
  assert.deepEqual(kinds(rec(w, "rogue").blocks.at(-1)), ["left"]);
});

// The record is new state no player may learn from: one world has a long history for a character already, signed and taken back, the other none.
test("twin: what a character's record holds changes nothing any player is sent", () => {
  const dir = folder(), identity = loadIdentity({ dir });
  const history = () => { const w = world({ identity }); up(w, "fighter"); w.undo(); up(w, "fighter"); w.undo(); return structuredClone(w.t.chars); };
  const level = (n) => ({ by: "dm", act: (w) => ({ type: "levelUp", actor: "fighter", sheet: { ...structuredClone(w.state.entities.fighter.sheet), level: n, ...(n === 3 && { subclass: "champion" }) } }) });
  const { plain, hidden } = twin({
    tables: () => ({ records: createCharRecords({ identity, now: () => DAY }) }),
    steps: [level(2), { by: "dm", send: { t: "undo" } }, { by: "dm", send: { t: "redo" } }, level(3), { by: "dm", send: { t: "undo" } }, { by: "Pat", send: { t: "history", limit: 50 } }],
  }, { hide: (w) => { w.t.chars = history(); } });
  assert.equal(plain.w.t.chars.fighter.blocks.length, 5);
  assert.ok(hidden.w.t.chars.fighter.blocks.length > 5, "the hidden world has the longer record");
});

// ---------- the real server ----------
function talk(port, first) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`), got = [], waiting = [];
    ws.onmessage = (ev) => { got.push(JSON.parse(ev.data)); for (const w of waiting.splice(0)) w(); };
    const until = (test) => within(new Promise((done) => { const look = () => (got.some(test) ? done(got.find(test)) : waiting.push(look)); look(); }), 15_000, "a reply");
    ws.onopen = () => { ws.send(JSON.stringify(first)); resolve({ got, until, close: () => ws.close(), say: (m) => { got.length = 0; ws.send(JSON.stringify(m)); } }); };
  });
}

test("the server: the key and the record are kept over a restart, a save from before loads as it is, and the private key is in nothing else", async () => {
  const dir = folder();
  let s = await startServer({ data: dir, stderr: "pipe" });
  const info = async () => (await fetch(`http://localhost:${s.port}/api/server`)).json();
  const first = await info();
  assert.deepEqual(Object.keys(first).sort(), ["keyId", "publicKey", "v"]);
  for (const path of [KEY_FILE, `data/${KEY_FILE}`, `api/${KEY_FILE}`, `api/server/${KEY_FILE}`, `shared/${KEY_FILE}`, `%2e%2e/${KEY_FILE}`, `..%2f${KEY_FILE}`, `..%2fdata%2f${KEY_FILE}`, `shared/..%2f..%2f${KEY_FILE}`, `%2e%2e%2f%2e%2e%2f${KEY_FILE}`]) {
    const res = await fetch(`http://localhost:${s.port}/${path}`);
    assert.equal(res.status, 404, path);
    assert.ok(!(await res.text()).includes("privateKey"), path);
  }
  assert.match(s.stdout(), new RegExp(`server key ${first.keyId}`));
  let dm = await talk(s.port, { t: "host", name: "Dana" });
  const { code, token } = await dm.until((m) => m.t === "welcome");
  await s.stop();

  // Nothing has happened: the save is as one from before this job, with no record and no id of its own.
  const save = () => JSON.parse(readFileSync(join(dir, `${code}.json`), "utf8"));
  assert.ok(!Object.hasOwn(save(), "chars") && !Object.hasOwn(save(), "tid"));

  s = await startServer({ data: dir, stderr: "pipe" });
  dm = await talk(s.port, { t: "resume", code, token });
  const { state } = await dm.until((m) => m.t === "update");
  const sheet = (n) => ({ ...state.entities.fighter.sheet, level: n });
  dm.say({ t: "act", action: { type: "levelUp", actor: "fighter", sheet: sheet(2) } });
  await dm.until((m) => m.t === "update");
  await s.stop();
  const before = save().chars.fighter.blocks;
  assert.equal(before.length, 1);
  assert.equal(before[0].key, first.keyId);

  s = await startServer({ data: dir, stderr: "pipe" });
  assert.deepEqual(await info(), first);
  assert.match(s.stdout(), new RegExp(`server key ${first.keyId}`));
  dm = await talk(s.port, { t: "resume", code, token });
  await dm.until((m) => m.t === "update");
  dm.say({ t: "undo" });
  await dm.until((m) => m.t === "update");
  dm.say({ t: "export" });
  const exported = await dm.until((m) => m.t === "export");
  await s.stop();
  const chain = save().chars.fighter;
  assert.deepEqual(chain.blocks.slice(0, 1), before);
  assert.deepEqual(chain.blocks[1].entries, [{ kind: "revoked", n: 1 }]);
  const r = await verifyChain({ cid: chain.cid, blocks: chain.blocks, keys: chain.keys, sheet: save().state.entities.fighter.sheet, born: { level: 1, how: "typed", by: "self" } }, { own: first.keyId });
  assert.deepEqual([r.verdict, r.consistent], ["signed-here", true]);

  // The private key: in its file and nowhere else.
  const held = JSON.parse(readFileSync(join(dir, KEY_FILE), "utf8")), seed = Buffer.from(held.privateKey, "base64").subarray(-32);
  const secrets = [held.privateKey, seed.toString("base64").replace(/=+$/, ""), seed.toString("base64url"), seed.toString("hex")];
  const texts = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== KEY_FILE).map((e) => [e.name, readFileSync(join(e.parentPath, e.name), "latin1")]);
  assert.ok(texts.some(([n]) => n === `${code}.json`) && texts.some(([n]) => n === `${code}.undo.json`) && texts.some(([n]) => n.includes(".journal.")));
  texts.push(["export", JSON.stringify(exported)], ["messages", JSON.stringify(dm.got)], ["log", s.stdout() + s.stderr()]);
  for (const [name, text] of texts) for (const secret of secrets) assert.ok(!text.includes(secret), `the private key is in ${name}`);
});

test("the server: with no key it can save, it says so, signs nothing and plays on", async () => {
  const dir = folder();
  mkdirSync(join(dir, KEY_FILE));
  const s = await startServer({ data: dir, stderr: "pipe" });
  assert.deepEqual(await (await fetch(`http://localhost:${s.port}/api/server`)).json(), { keyId: null, publicKey: null, v: 1 });
  assert.match(s.stdout(), /no server key/);
  assert.match(s.stderr(), /are not signed/);
  const dm = await talk(s.port, { t: "host", name: "Dana" });
  const { code } = await dm.until((m) => m.t === "welcome");
  const { state } = await dm.until((m) => m.t === "update");
  dm.say({ t: "act", action: { type: "levelUp", actor: "fighter", sheet: { ...state.entities.fighter.sheet, level: 2 } } });
  await dm.until((m) => m.t === "update");
  await s.stop();
  assert.deepEqual(JSON.parse(readFileSync(join(dir, `${code}.json`), "utf8")).chars.fighter.blocks, []);
});
