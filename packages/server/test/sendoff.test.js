// The send-off (docs/specs/portable-characters.md, stage P9): a character taken home, with what the table's rule and the DM's ticks let leave.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import tavern from "../../rules/src/content/maps/tavern.js";
import { pregens } from "../../rules/src/content/srd52/pregens.js";
import { blockText, makeBlock, sheetHash, withSignature } from "../../rules/src/lineage.js";
import { characterFile, entryHash, parseCharacterFile } from "../../rules/src/characterfile.js";
import { createCharRecords, createHeads } from "../src/chars.js";
import { loadIdentity } from "../src/identity.js";
import { readSaved } from "../src/table-import.js";
import { createTables, TAKE_WAIT_MS } from "../src/tables.js";
import { twin } from "./twin.js";

const fighter = () => ({ ...structuredClone(pregens[0].sheet), name: "Kerrin" });
const arriving = (extra = {}) => characterFile({ cid: "c".repeat(22), sheet: fighter(), born: { level: 1, how: "built", by: "self" }, coins: { gp: 20 }, ...extra }).file;
const records = () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-sendoff-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return createCharRecords({ identity: loadIdentity({ dir }), heads: createHeads({ dir }) });
};

function world(options = {}) {
  const clock = { time: 1_000_000 }, saved = new Map();
  const make = () => createTables({ seed: () => 5, now: () => clock.time, save: (t) => saved.set(t.code, JSON.stringify(t)), ...options });
  let tables = make();
  const sit = (first) => {
    const got = [];
    const session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
    const c = { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), drop: () => session.disconnect() };
    c.say(first);
    return c;
  };
  const w = { clock, records: options.records, sit };
  w.dm = sit({ t: "host", name: "Dana" });
  const code = w.code = w.dm.last("welcome").code;
  w.join = (name) => { const c = sit({ t: "join", code, name }); c.id = c.last("welcome").userId; c.token = c.last("welcome").token; w.dm.say({ t: "approve", userId: c.id, ok: true }); return c; };
  w.act = (action) => { const n = w.dm.got.length; w.dm.say({ t: "act", action }); assert.equal(w.dm.got.slice(n).find((m) => m.t === "error"), undefined); };
  // The server stops and starts again from what it saved; everybody sits down again.
  w.restart = (who) => {
    const text = saved.get(code);
    options.load = () => [JSON.parse(text)];
    tables = make();
    w.dm = sit({ t: "resume", code, token: w.dmToken });
    return sit({ t: "resume", code, token: who.token });
  };
  w.dmToken = w.dm.last("welcome").token;
  Object.defineProperty(w, "t", { get: () => tables.get(code) });
  w.hero = (name = "Kerrin") => Object.values(w.t.state.entities).find((e) => e.name === name);
  return w;
}
// Pat arrives with a level 1 Fighter and 20 gp, then gains a level, a magic item, a plain weapon and 100 gp here.
function played(options = {}, extra) {
  const w = world({ records: records(), ...options }), pat = w.join("Pat");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  pat.say({ t: "offer", character: arriving(extra) });
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(arriving(extra)))), ok: true, ack: true });
  const id = w.hero().id;
  w.act({ type: "levelUp", actor: id, sheet: { ...w.hero().sheet, level: 2 } });
  w.act({ type: "give", actor: id, item: "bag-of-holding" });
  w.act({ type: "give", actor: id, item: "Silver Mirror" });
  w.act({ type: "give", actor: id, coins: { gp: 100 } });
  return { w, pat, id };
}
const rule = (w, value) => w.act({ type: "setting", key: "takeaway", value });
const take = (w, pat, ticks) => {
  pat.say({ t: "take" });
  if (ticks) w.dm.say({ t: "takeResult", userId: pat.id, seen: w.dm.last("lobby").takes[0].seen, ...ticks });
  else w.clock.time += TAKE_WAIT_MS;
  pat.say({ t: "take" });
  pat.say({ t: "take", ok: true, seen: pat.last("takeResult").seen });
  const r = pat.last("takeResult");
  assert.equal(r.status, "taken", pat.last("error")?.error);
  const parsed = parseCharacterFile(r.file);
  assert.equal(parsed.ok, true, parsed.problems.join(" "));
  return parsed.file;
};
const leftOf = (file) => file.blocks.flatMap((b) => b.entries).findLast((e) => e.kind === "left");
const items = (file) => (file.sheet.items ?? []).map((x) => x.item);

for (const [value, level, held, gp] of [["everything", 2, true, 120], ["level-only", 2, false, 20], ["nothing", 1, false, 20]]) {
  test(`takeaway ${value}: what leaves, and the file verifies back as signed here`, async () => {
    const { w, pat, id } = played();
    rule(w, value);
    const file = take(w, pat);
    assert.equal(file.sheet.level, level);
    assert.deepEqual(items(file), held ? ["bag-of-holding"] : []);
    assert.equal((file.sheet.gear ?? []).includes("Silver Mirror"), held);
    assert.deepEqual(file.sheet.weapons, fighter().weapons, "what arrived stays with them");
    assert.equal(file.coins.gp, gp);
    const left = leftOf(file);
    assert.deepEqual([left.level, left.coins], [level, gp * 100], "coins is the worth of what left");
    assert.equal(left.stayed.includes("bag-of-holding"), !held);
    const verdict = await w.records.judge(file);
    assert.deepEqual([verdict.verdict, verdict.consistent, verdict.editedSinceLastBlock, verdict.problems], ["signed-here", true, false, []]);
    // The hero left with the file, and going writes no second `left`.
    assert.equal(w.hero(), undefined);
    const before = w.t.chars[id].blocks.length;
    pat.say({ t: "leave", kept: true });
    assert.equal(w.t.chars[id].blocks.length, before);
  });
}

test("the character file a player takes home holds none of the DM's notes (#2333)", () => {
  const { w, pat } = played();
  w.act({ type: "notebook", op: "add", title: "CANARY", text: "CANARY words" });
  assert.equal(w.t.state.notebook.length, 1);
  rule(w, "everything");
  const file = take(w, pat);
  assert.ok(!JSON.stringify(file).includes("CANARY"));
  assert.ok(!JSON.stringify(pat.got).includes("CANARY"), "nothing the player was ever sent");
});

test("the DM's ticks change what the rule would take, and only what was gained here has a tick", () => {
  const { w, pat } = played();
  rule(w, "nothing");
  pat.say({ t: "take" });
  const [row] = w.dm.last("lobby").takes;
  assert.deepEqual([row.name, row.level.from, row.level.to, row.ticks], ["Kerrin", 1, 2, { level: false, coins: false, items: [] }]);
  assert.deepEqual(row.items.map((x) => x.name).sort(), ["Bag of Holding", "Silver Mirror"], "nothing they arrived with is listed");
  const say = (m) => { w.dm.say({ t: "takeResult", userId: pat.id, seen: w.dm.last("lobby").takes[0].seen, level: true, coins: true, items: [], ...m }); return w.dm.last("error")?.error ?? ""; };
  assert.match(say({ items: ["thing:longsword#1"] }), /not something gained/);
  assert.match(say({ items: "all" }), /Say what leaves/);
  const bag = row.items.find((x) => x.name === "Bag of Holding").key;
  const file = take(w, pat, { level: false, coins: true, items: [bag] });
  assert.deepEqual([file.sheet.level, items(file), file.coins.gp, (file.sheet.gear ?? []).includes("Silver Mirror")], [1, ["bag-of-holding"], 120, false]);
  assert.deepEqual(file.sheet.weapons, fighter().weapons);
});

test("the DM need not answer: the rule stands after the wait, or at once with no DM at the table", () => {
  const { w, pat } = played();
  pat.say({ t: "take" });
  const first = pat.last("takeResult");
  assert.deepEqual([first.status, first.wait, first.take.takes.length], ["waiting", 60, 2]);
  pat.say({ t: "take", ok: true, seen: first.seen });
  assert.match(pat.last("error").error, /60 seconds/);
  w.dm.drop();
  pat.say({ t: "take", ok: true, seen: first.seen });
  assert.equal(pat.last("takeResult").status, "taken");
});

test("refusals, a closed send-off and a stale confirmation change nothing", () => {
  const { w, pat, id } = played();
  const sam = w.join("Sam");
  const why = (c, m) => { c.say(m); return c.last("error")?.error ?? ""; };
  assert.match(why(w.dm, { t: "take" }), /the player who plays it/);
  assert.match(why(sam, { t: "take" }), /no character/);
  assert.match(why(pat, { t: "take", ok: true }), /Ask to take/);
  assert.match(why(pat, { t: "takeResult", userId: pat.id, level: true, coins: true, items: [] }), /Only the DM/);
  assert.match(why(w.dm, { t: "takeResult", userId: pat.id, level: true, coins: true, items: [] }), /not taking/);
  const before = JSON.stringify([w.t.state, w.t.chars]);
  pat.say({ t: "take" });
  pat.say({ t: "take", ok: false });
  assert.equal(pat.last("takeResult").status, "dropped");
  assert.equal(w.dm.last("lobby").takes, undefined);
  assert.equal(JSON.stringify([w.t.state, w.t.chars]), before);
  // Something changes after the player looked: they are shown it again, and nothing is made.
  pat.say({ t: "take" });
  const seen = pat.last("takeResult").seen;
  w.act({ type: "give", actor: id, coins: { gp: 5 } });
  w.clock.time += TAKE_WAIT_MS;
  const blocks = w.t.chars[id].blocks.length;
  pat.say({ t: "take", ok: true, seen });
  assert.deepEqual([pat.last("takeResult").changed, pat.last("takeResult").status], [true, "ready"]);
  assert.equal(w.t.chars[id].blocks.length, blocks);
});

test("an undo in the middle of a send-off is followed; undoing the character away ends it", () => {
  const { w, pat } = played();
  pat.say({ t: "take" });
  assert.equal(pat.last("takeResult").take.coins.gp, 120);
  w.dm.say({ t: "undo" });      // the coins
  w.dm.say({ t: "undo" });      // the mirror
  assert.equal(pat.last("takeResult").take.coins.gp, 20);
  assert.deepEqual(w.dm.last("lobby").takes[0].items.map((x) => x.name), ["Bag of Holding"]);
  for (let i = 0; i < 6 && w.hero(); i++) w.dm.say({ t: "undo" });
  assert.equal(pat.last("takeResult").status, "dropped");
  assert.equal(w.t.members.some((m) => m.take), false);
});

test("a restart in the middle: the ticks and then the file are still there, and closing the browser loses nothing", async () => {
  const chars = records(), { w, pat } = played({ records: chars });
  pat.say({ t: "take" });
  w.dm.say({ t: "takeResult", userId: pat.id, seen: w.dm.last("lobby").takes[0].seen, level: true, coins: false, items: [] });
  const again = w.restart(pat);
  assert.deepEqual([again.last("takeResult").status, again.last("takeResult").take.coins.gp], ["ready", 20]);
  again.say({ t: "take", ok: true, seen: again.last("takeResult").seen });
  const file = again.last("takeResult").file;
  again.drop();
  const back = w.restart(pat);
  assert.equal(back.last("takeResult").file, file);
  assert.equal((await chars.judge(JSON.parse(file))).verdict, "signed-here");
});

test("a character's own homebrew goes home with it, and what was stood in for is marked", () => {
  const own = { id: "hb-kit-duelist", name: "Duelist", class: "fighter", features: [], text: "Our own words." };
  const extra = { sheet: { ...fighter(), level: 3, subclass: own.id }, born: { level: 3, how: "built", by: "self" }, bundle: { subclasses: [own] }, needs: { packs: [], homebrew: [{ id: own.id, pack: "kit", hash: "a".repeat(64) }] }, standIns: undefined };
  const w = world({ records: records() }), pat = w.join("Pat");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  const offer = arriving(extra);
  pat.say({ t: "offer", character: offer });
  const sub = w.dm.last("lobby").offers[0].report.find((d) => d.kind === "missing");
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(offer))), ok: true, ack: true, choices: { [sub.key]: "stand-in" } });
  assert.ok(w.hero(), w.dm.last("error")?.error);
  const file = take(w, pat);
  assert.deepEqual(file.homebrew.bundle, offer.homebrew.bundle);
  assert.deepEqual(file.standIns, [{ what: "subclass", name: "Duelist", id: "champion", class: "fighter" }]);
  assert.equal(leftOf(file).standIn, true);
  assert.ok(file.parked.some((p) => p.id === own.id));
});

// The hidden thing is Pat's send-off: asked, ticked and confirmed. Sam is sent the same bytes with it and without.
test("twin: another player is told nothing of what leaves", () => {
  twin({
    players: ["Sam"],
    setup(w) {
      const got = [];
      const session = w.tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
      session.receive({ t: "join", code: w.code, name: "Pat" });
      w.pat = { got, say: (m) => session.receive(m), id: got.find((m) => m.t === "welcome").userId };
      w.act("dm", { type: "setting", key: "level", value: { min: 1, max: 5 } });
      w.say("dm", { t: "approve", userId: w.pat.id, ok: true });
      const hero = Object.values(w.state.entities).find((e) => e.kind === "pc" && e.sheet);
      w.pat.say({ t: "act", action: { type: "claim", entity: hero.id } });
      w.act("dm", { type: "give", actor: hero.id, item: "bag-of-holding" });
      w.hero = hero.id;
    },
    steps: [],
    mask: (w) => [w.pat.id],
  }, {
    // The hero leaves the map in both worlds, which everyone at the table sees; what leaves in the file is the hidden thing.
    plain: (w) => w.act("dm", { type: "remove", actor: w.hero }),
    hide: (w) => {
      w.pat.say({ t: "take" });
      w.say("dm", { t: "takeResult", userId: w.pat.id, seen: w.raw.dm.findLast((m) => m.t === "lobby" && m.takes).takes[0].seen, level: true, coins: true, items: [] });
      w.pat.say({ t: "take", ok: true, seen: w.pat.got.findLast((m) => m.t === "takeResult").seen });
      assert.equal(w.pat.got.findLast((m) => m.t === "takeResult").status, "taken", "the hidden case happened");
    },
  });
});

// ---------- the history goes on (Decisions 3 and 4; review point 9) ----------
const offerIt = (w, who, file) => {
  w.clock.time += 60_000;
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  who.say({ t: "offer", character: file });
};
const answer = async (w, who, file) => {
  for (let i = 0; i < 200 && !w.dm.last("lobby").offers?.some((o) => o.userId === who.id && o.file === entryHash(file)); i++) await new Promise((r) => setTimeout(r, 5));
  const n = w.dm.got.length;
  w.dm.say({ t: "offerResult", userId: who.id, file: entryHash(file), ok: true, ack: true });
  return w.dm.got.slice(n).find((m) => m.t === "error")?.error ?? "";
};
const admit = async (w, who, file) => { offerIt(w, who, file); assert.equal(await answer(w, who, file), ""); return Object.values(w.t.state.entities).find((e) => e.owner === who.id); };
const tableOf = (chars = records()) => { const w = world({ records: chars }); return { w, chars, pat: w.join("Pat") }; };
const up = (w, id) => w.act({ type: "levelUp", actor: id, sheet: { ...w.t.state.entities[id].sheet, level: w.t.state.entities[id].sheet.level + 1, ...(w.t.state.entities[id].sheet.level === 2 && { subclass: "champion" }) } });
const extends_ = (longer, shorter) => assert.deepEqual(longer.blocks.slice(0, shorter.blocks.length), shorter.blocks);
const clean = async (chars, file, more) => {
  const r = await chars.judge(file, more);
  assert.deepEqual([r.consistent, r.problems, r.editedSinceLastBlock], [true, [], false]);
  return r;
};
const firstHome = () => { const a = played(); rule(a.w, "everything"); return { ...a, file: take(a.w, a.pat) }; };

test("the history continues: the same id, the earlier blocks and keys, then this table's, and one meter over both", async () => {
  const { w: a, pat: first, file, id: old } = firstHome();
  assert.equal(file.cid, "c".repeat(22), "the id it arrived with");
  const b = tableOf(), hero = await admit(b.w, b.pat, file);
  up(b.w, hero.id);
  const home = take(b.w, b.pat);
  assert.equal(home.cid, file.cid);
  extends_(home, file);
  assert.deepEqual(home.blocks.map((x) => x.n), home.blocks.map((x, i) => i + 1));
  assert.equal(Object.keys(home.keys).length, 2);
  assert.deepEqual(home.born, file.born);
  const joined = home.blocks[file.blocks.length].entries[0];
  assert.deepEqual([joined.kind, joined.from, joined.level], ["joined", "signed-unknown", 2], "what this table made of it");
  const unknown = await clean(b.chars, home);
  assert.equal(unknown.verdict, "signed-unknown", "another server's signature is carried, not vouched for");
  const trusted = await clean(b.chars, home, { trusted: [file.blocks[0].key] });
  assert.equal(trusted.verdict, "signed-trusted");
  assert.deepEqual(trusted.meter.slice(0, 3).map((s) => [s.kind, s.signer]), [["arrived", null], ["granted", "trusted"], ["granted", "here"]]);
  // Back to the first table, where the hero they left still stands: the same character, and the one left behind no longer speaks for it.
  first.say({ t: "leave", kept: true });
  const back = a.join("Pat");
  const again = await admit(a, back, home);
  assert.notEqual(again.id, old);
  assert.equal(a.records.fileFields(a.t, old), null);
  const third = take(a, back);
  assert.equal(third.cid, file.cid);
  extends_(third, home);
  await clean(a.records, third, { trusted: [home.blocks.at(-1).key] });
});

test("an undo on a continued history takes back only this table's blocks", async () => {
  const { file } = firstHome();
  const b = tableOf(), hero = await admit(b.w, b.pat, file);
  up(b.w, hero.id);
  b.w.dm.say({ t: "undo" });
  const home = take(b.w, b.pat);
  extends_(home, file);
  const took = home.blocks.flatMap((x) => x.entries).filter((e) => e.kind === "revoked").map((e) => e.n);
  assert.ok(took.length && took.every((n) => n > file.blocks.length), String(took));
  await clean(b.chars, home);
});

test("untrusted chains: forged, spliced and another's blocks are refused; over the limits is no file; a cut chain is carried as it is", async () => {
  const { file } = firstHome(), other = firstHome().file;
  const b = tableOf();
  const copy = () => structuredClone(file);
  const forged = copy(); forged.blocks[0].head.xp += 1;
  const resigned = copy(); resigned.blocks.at(-1).sig = other.blocks.at(-1).sig;
  const spliced = copy(); spliced.blocks[1] = { ...other.blocks[1], cid: file.cid };
  const theirs = { ...copy(), cid: "d".repeat(22) };
  for (const bad of [forged, resigned, spliced, theirs]) {
    offerIt(b.w, b.pat, bad);
    assert.match(await answer(b.w, b.pat, bad), /./);
    assert.equal(b.w.hero(), undefined);
    assert.equal(b.w.t.chars, undefined, "nothing is signed");
  }
  offerIt(b.w, b.pat, { ...copy(), blocks: Array.from({ length: 101 }, () => file.blocks[0]) });
  assert.match(b.pat.last("error").error, /more than 100 blocks/);
  const cut = { ...copy(), blocks: file.blocks.slice(0, 1) };
  const hero = await admit(b.w, b.pat, cut);
  const home = take(b.w, b.pat);
  assert.equal(b.w.t.chars[hero.id].blocks[1].prev, home.blocks[1].prev);
  extends_(home, cut);
  await clean(b.chars, home);
});

test("a chain with no room left is carried unchanged, and nothing more is signed into it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-sendoff-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const id = loadIdentity({ dir }), cid = "e".repeat(22), head = { level: 1, xp: 0, sheetHash: sheetHash(fighter()) };
  const blocks = [];
  for (let n = 0; n < 92; n++) {
    const block = makeBlock({ cid, prev: blocks.at(-1) ?? null, tid: "t".repeat(12), at: "2026-12-01", keyId: id.keyId, entries: [n ? { kind: "xp", n: 1, foes: 1 } : { kind: "joined", level: 1, xp: 0, from: "none", adjusted: 0 }], head });
    blocks.push(withSignature(block, id.sign(blockText(block))));
  }
  const full = arriving({ cid, blocks, keys: { [id.keyId]: id.publicKey } });
  const b = tableOf(), hero = await admit(b.w, b.pat, full);
  up(b.w, hero.id);
  const home = take(b.w, b.pat);
  assert.deepEqual([home.cid, home.blocks.length, home.sheet.level], [cid, 92, 2]);
  extends_(home, full);
  assert.equal((await b.chars.judge(home)).editedSinceLastBlock, true);
});

test("one id twice at a table: the second is a fork with a chain of its own; on two tables of a server each goes on", async () => {
  const chars = records(), { file } = firstHome();
  const one = tableOf(chars);
  await admit(one.w, one.pat, file);
  const sam = one.w.join("Sam");
  const second = await admit(one.w, sam, file);
  const fork = take(one.w, sam);
  assert.notEqual(fork.cid, file.cid);
  assert.equal(fork.blocks[0].entries[0].fork, file.cid);
  assert.equal(fork.blocks[0].n, 1);
  assert.equal((await clean(chars, fork)).forked, true);
  assert.equal(second.owner, sam.id);
  const first = take(one.w, one.pat);
  assert.equal(first.cid, file.cid, "the one already seated keeps it");
  const two = tableOf(chars);
  await admit(two.w, two.pat, file);
  const elsewhere = take(two.w, two.pat);
  assert.equal(elsewhere.cid, file.cid);
  extends_(elsewhere, file);
  await clean(chars, elsewhere, { trusted: [file.blocks[0].key] });
  assert.equal((await chars.judge(first)).continued, true, "the older branch is noticed, neutrally");
});

test("a file made is the one there is: asked again it is the same, and leaving writes nothing more", () => {
  const { w, pat, id } = played();
  const first = take(w, pat), blocks = w.t.chars[id].blocks.length;
  assert.deepEqual(take(w, pat), first);
  assert.match(act(w.dm, { type: "give", actor: id, coins: { gp: 5 } }), /./);
  pat.say({ t: "leave", kept: true });
  assert.equal(w.t.chars[id].blocks.length, blocks);
});

// ---------- a moved table ----------
const LIMITS = { assetBytes: 1e6, tableAssetBytes: 1e7, tableAssets: 10 };
const moved = (w, change = (x) => x) => {
  w.dm.say({ t: "export" });
  const table = change(structuredClone(w.dm.last("export").table));
  const read = readSaved(Buffer.from(JSON.stringify(table)));
  assert.equal(read.ok, true, read.error);
  const chars = records(), saved = [];
  const tables = createTables({ seed: () => 5, records: chars, save: (t) => saved.push(t) });
  const res = tables.openSaved(read.file, { name: "Dana", limits: LIMITS });
  assert.equal(res.status, 201, res.body.error);
  return { table, chars, t: tables.get(res.body.code), code: res.body.code, tables };
};

// Decision 7 (the lead's ruling, 28 December): an export holds what a hero arrived with, never the player's file, its history, what was left aside or their name.
test("a moved table still knows what was gained; the export carries no file, and the hero goes home with a chain that begins there", async () => {
  const own = { id: "hb-kit-duelist", name: "Duelist", class: "fighter", features: [], text: "Our own words." };
  const { file } = firstHome();
  const brought = arriving({ sheet: { ...file.sheet, level: 3, subclass: own.id }, born: file.born, blocks: file.blocks, keys: file.keys, coins: file.coins, bundle: { subclasses: [own] }, needs: { packs: [], homebrew: [{ id: own.id, pack: "kit", hash: "a".repeat(64) }] } });
  const b = tableOf();
  offerIt(b.w, b.pat, brought);
  for (let i = 0; i < 200 && !b.w.dm.last("lobby").offers?.length; i++) await new Promise((r) => setTimeout(r, 5));
  const sub = b.w.dm.last("lobby").offers[0].report.find((d) => d.kind === "missing");
  b.w.dm.say({ t: "offerResult", userId: b.pat.id, file: entryHash(brought), ok: true, ack: true, choices: { [sub.key]: "stand-in" } });
  const hero = b.w.hero();
  assert.ok(hero, b.w.dm.last("error")?.error);
  b.w.act({ type: "give", actor: hero.id, item: "Silver Mirror" });
  b.w.act({ type: "give", actor: hero.id, coins: { gp: 7 } });
  assert.ok(b.w.t.came[hero.id].file, "the table itself keeps the arriving file");
  const m = moved(b.w);
  assert.deepEqual(Object.keys(m.table.came), [hero.id]);
  assert.deepEqual(Object.keys(m.table.came[hero.id]).sort(), ["coins", "gear", "sheet", "standIns", "xp"]);
  assert.deepEqual(m.t.came[hero.id].standIns, b.w.t.came[hero.id].standIns);
  const got = [], session = m.tables.connect({ send: (x) => got.push(JSON.parse(JSON.stringify(x))) });
  session.receive({ t: "join", code: m.code, name: "Pat" });
  const id = got.find((x) => x.t === "welcome").userId;
  m.tables.get(m.code).state.entities[hero.id].owner = id;
  m.t.members.find((x) => x.id === id).approved = true;
  session.receive({ t: "take" });
  const say = () => got.findLast((x) => x.t === "takeResult");
  assert.deepEqual(say().take.takes, ["Silver Mirror"], "what was gained before the move is still known as gained");
  session.receive({ t: "take", ok: true, seen: say().seen });
  const home = parseCharacterFile(say().file).file;
  assert.notEqual(home.cid, file.cid);
  assert.deepEqual([home.blocks[0].n, Object.keys(home.keys).length, home.homebrew], [1, 1, undefined]);
  assert.deepEqual(home.standIns.map((x) => x.name), ["Duelist"]);
  await clean(m.chars, home);
});

test("came in a saved file is untrusted: what is misshapen is dropped, and a file, a history, a name or what was left aside is not read", async () => {
  const { file } = firstHome();
  const b = tableOf(), hero = await admit(b.w, b.pat, file);
  b.w.act({ type: "give", actor: hero.id, item: "Silver Mirror" });
  for (const junk of [7, [1], { sheet: null }, { sheet: { items: [null] }, gear: [], coins: {}, xp: 0 }, { gear: "x" }]) {
    const m = moved(b.w, (t) => ({ ...t, came: { [hero.id]: junk, nobody: junk } }));
    assert.equal(m.t.came, undefined, JSON.stringify(junk));
  }
  assert.equal(moved(b.w, (t) => ({ ...t, came: "x" })).t.came, undefined);
  const m = moved(b.w, (t) => { Object.assign(t.came[hero.id], { file, player: "Pat", parked: [{ kind: "item", id: "bag-of-holding", name: "Bag of Holding" }], history: file.blocks, user: "u1" }); return t; });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([Object.keys(m.t.came[hero.id]).sort(), m.t.chars], [["coins", "gear", "sheet", "xp"], undefined]);
});

// ---------- what the independent review reproduced ----------
const tick = (w, pat, ticks) => w.dm.say({ t: "takeResult", userId: pat.id, seen: w.dm.last("lobby").takes[0].seen, level: true, coins: true, items: [], ...ticks });
const act = (c, action) => { const n = c.got.length; c.say({ t: "act", action }); return c.got.slice(n).find((m) => m.t === "error")?.error; };
const seated = (w, i, name) => {
  const pat = w.join("Pat");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  const file = arriving({ sheet: { ...structuredClone(pregens[i].sheet), name } });
  pat.say({ t: "offer", character: file });
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(file))), ok: true, ack: true });
  return { pat, id: w.hero(name).id };
};

test("the DM's ticks hold only for what the DM saw: a key taken over, coins from an unticked sale, an unticked gain", () => {
  const w = world({ records: records() }), { pat, id } = seated(w, 0, "Kerrin");
  w.act({ type: "give", actor: id, item: "potion-of-healing" });
  w.act({ type: "give", actor: id, item: "bag-of-holding" });
  pat.say({ t: "take" });
  const old = w.dm.last("lobby").takes[0].seen;
  tick(w, pat, { items: ["item:i1"] });
  assert.equal(pat.last("takeResult").take.byDm, true);
  assert.equal(act(pat, { type: "drop", actor: id, item: "i1" }), undefined);
  assert.equal(act(pat, { type: "drop", actor: id, item: "i2" }), undefined);
  const pile = w.t.state.map.objects.find((o) => o.contents?.length);
  assert.equal(act(pat, { type: "pickUp", actor: id, object: pile.id, item: pile.contents.find((x) => x.item === "bag-of-holding").id }), undefined);
  assert.deepEqual(w.hero().sheet.items.map((x) => [x.id, x.item]), [["i1", "bag-of-holding"]]);
  const now = pat.last("takeResult");
  assert.deepEqual([now.status, now.wait, now.take.byDm], ["waiting", 60, false], "asked again, and the wait starts over");
  assert.equal(w.dm.last("lobby").takes[0].answered, false);
  // An answer to what is no longer there is refused.
  w.dm.say({ t: "takeResult", userId: pat.id, seen: old, level: true, coins: true, items: ["item:i1"] });
  assert.match(w.dm.last("error").error, /changed/);
  assert.equal(w.t.members.find((m) => m.id === pat.id).take.ticks, undefined);
  // Coins ticked, then more of them: asked again.
  tick(w, pat, {});
  w.act({ type: "give", actor: id, coins: { gp: 9 } });
  assert.equal(w.dm.last("lobby").takes[0].answered, false);
  // Only an unticked gain changes: the DM's row follows.
  tick(w, pat, {});
  w.act({ type: "give", actor: id, item: "Silver Mirror" });
  const [row] = w.dm.last("lobby").takes;
  assert.deepEqual([row.answered, row.items.some((x) => x.name === "Silver Mirror")], [false, true]);
  // With no answer the table's rule stands.
  w.clock.time += TAKE_WAIT_MS;
  pat.say({ t: "take" });
  assert.equal(pat.last("takeResult").status, "ready");
});

for (const value of ["level-only", "nothing"]) {
  test(`takeaway ${value}: what is left of a stack that was brought goes home, and only what was added stays`, () => {
    const rogue = pregens.findIndex((p) => p.sheet.gear?.includes("20 Arrows"));
    for (const [held, home] of [["19 Arrows", "19 Arrows"], ["25 Arrows", "20 Arrows"]]) {
      const w = world({ records: records() }), { pat, id } = seated(w, rogue, "Vex");
      rule(w, value);
      w.act({ type: "give", actor: id, item: "20 Arrows", take: true });
      w.act({ type: "give", actor: id, item: held });
      assert.deepEqual(take(w, pat).sheet.gear.filter((g) => /Arrow/.test(g)), [home]);
    }
  });
}

test("a weapon the sheet and the gear list both name is one weapon: put away, a second one gained stays", () => {
  const w = world({ records: records() }), { pat, id } = seated(w, 0, "Kerrin");
  rule(w, "nothing");
  assert.equal(act(pat, { type: "equip", actor: id, item: "longsword", on: false }), undefined);
  w.act({ type: "give", actor: id, item: "Longsword" });
  const file = take(w, pat);
  assert.deepEqual([...file.sheet.weapons, ...file.sheet.gear].filter((x) => /longsword/i.test(x)), ["Longsword"]);
  assert.equal(file.sheet.gear.includes("Chain Mail"), true);
});

test("the file is the end of it: the hero leaves with it, and nothing brings them back", () => {
  const { w, pat, id } = played();
  const sam = w.join("Sam");
  const file = take(w, pat);
  assert.deepEqual([w.hero(), w.t.came?.[id]], [undefined, undefined]);
  assert.ok(act(pat, { type: "drop", actor: id, item: "i1" }), "nothing can be handed on");
  w.dm.say({ t: "undo" });
  assert.equal(w.hero(), undefined);
  w.dm.say({ t: "rewind", to: "rest" });
  assert.equal(w.hero(), undefined);
  pat.say({ t: "take", ok: false });
  assert.equal(pat.last("takeResult").status, "taken");
  assert.deepEqual(JSON.parse(pat.last("takeResult").file), JSON.parse(JSON.stringify(file)));
  // A leave that does not say the file is kept keeps the seat, and the file waits, through a restart.
  pat.say({ t: "leave" });
  assert.ok(w.t.members.some((m) => m.id === pat.id));
  const back = w.restart(pat);
  assert.equal(back.last("takeResult").status, "taken");
  w.dm.say({ t: "undo" });
  assert.equal(w.hero(), undefined);
  back.say({ t: "leave", kept: true });
  assert.equal(w.t.members.some((m) => m.id === pat.id), false);
  assert.ok(sam);
});

test("no file is made while the hero cannot leave: in a fight nothing is signed and the hero stays", () => {
  const { w, pat, id } = played();
  w.act({ type: "startEncounter", center: w.hero().pos, radius: 6 });
  pat.say({ t: "take" });
  w.clock.time += TAKE_WAIT_MS;
  pat.say({ t: "take" });
  const blocks = w.t.chars[id].blocks.length;
  pat.say({ t: "take", ok: true, seen: pat.last("takeResult").seen });
  assert.match(pat.last("error").error, /can't leave just now/);
  assert.deepEqual([w.hero()?.id, w.t.chars[id].blocks.length], [id, blocks]);
});

test("what came in one player's file stays theirs when the hero is given to another", () => {
  const own = { id: "hb-kit-duelist", name: "Duelist", class: "fighter", features: [], text: "Our own words." };
  const w = world({ records: records() }), pat = w.join("Pat");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  const offer = arriving({ bundle: { subclasses: [own] }, parked: [{ kind: "item", id: "bag-of-holding", name: "Bag of Holding" }], coins: { gp: 9000 } });
  pat.say({ t: "offer", character: offer });
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(offer))), ok: true, ack: true });
  const id = w.hero().id;
  assert.ok(w.t.came[id].file);
  pat.say({ t: "leave" });
  const bo = w.join("Bo");
  w.act({ type: "claim", entity: id, user: bo.id, userName: "Bo" });
  const file = take(w, bo);
  assert.deepEqual([file.parked, file.homebrew, file.standIns], [[], undefined, undefined]);
  assert.notEqual(file.cid, offer.cid);
  assert.equal(JSON.stringify(file.blocks).includes("duelist"), false);
});

test("a homebrew item of the table's own that leaves is named in needs, and a request on the sheet is not taken", () => {
  const item = { id: "hb-kit-lantern-ring", name: "Lantern Ring", source: "homebrew:kit", category: "ring", rarity: "uncommon", wear: "ring", attune: true, tier: "manual", checked: false, text: "A ring of our own." };
  const doc = { format: "hextable-pack", v: 1, pack: { id: "kit", name: "Kit", version: 1, license: "CC0, by the author", attribution: "Test." }, items: [item] };
  const w = world({ records: records() }), { pat, id } = seated(w, 0, "Kerrin");
  w.dm.say({ t: "pack", op: "add", pack: doc });
  w.act({ type: "give", actor: id, item: item.id });
  const file = take(w, pat);
  assert.deepEqual(file.needs.homebrew, [{ id: item.id, pack: "kit", hash: entryHash(item) }]);
  assert.equal(file.homebrew, undefined);
});

// ---------- the second review ----------
const toTake = (w, pat) => { pat.say({ t: "take" }); w.clock.time += TAKE_WAIT_MS; pat.say({ t: "take" }); return pat.last("takeResult").seen; };
const eventsOf = (c) => c.got.filter((m) => m.t === "update").flatMap((m) => m.events);

test("the file is handed out only once the table is written; a write that fails changes nothing and is said", () => {
  const dir = mkdtempSync(join(tmpdir(), "hextable-sendoff-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const noted = [], writes = [];
  const chars = createCharRecords({ identity: loadIdentity({ dir }), heads: { note: (...x) => noted.push(x), check: () => "unknown" } });
  let ok = false, pat0 = null;
  const writeNow = (t) => { writes.push({ record: JSON.parse(JSON.stringify(t)), told: pat0.got.some((m) => m.status === "taken") }); return ok; };
  const { w, pat, id } = played({ records: chars, writeNow });
  pat0 = pat;
  const seen = toTake(w, pat);
  const all = () => JSON.stringify([w.t.state, w.t.chars, w.t.came, w.t.members.find((m) => m.id === pat.id).take, w.t.seq]);
  const before = all(), notes = noted.length, undo = w.dm.last("undoable").undo;
  pat.say({ t: "take", ok: true, seen });
  assert.match(pat.last("error").error, /could not be saved.*nothing has changed/);
  assert.equal(pat.last("takeResult").status, "ready");
  assert.equal(writes.length, 1);
  assert.equal(all(), before);
  assert.equal(noted.length, notes, "no head is noted for a block that was taken back");
  assert.deepEqual(w.dm.last("undoable").undo, undo);
  assert.equal(eventsOf(w.dm).some((e) => e.sentHome !== undefined || e.type === "removed"), false);
  ok = true;
  const seq = w.t.seq;
  pat.say({ t: "take", ok: true, seen });
  const made = pat.last("takeResult"), { record, told } = writes.at(-1);
  assert.equal(made.status, "taken");
  assert.equal(told, false, "written before the player has it");
  assert.equal(record.state.entities[id], undefined);
  assert.equal(record.members.find((m) => m.id === pat.id).take.done.file, made.file);
  assert.ok(record.seq > seq, "the undo history written before no longer matches the table");
  assert.ok(noted.length > notes);
});

test("the DM is told who left and with whom, in the log, and no player is", () => {
  const { w, pat, id } = played();
  const sam = w.join("Sam");
  take(w, pat);
  const told = eventsOf(w.dm).filter((e) => e.sentHome !== undefined);
  assert.deepEqual(told.map((e) => [e.type, e.partial, e.sentHome, e.text]), [["manual", true, id, "Pat took Kerrin home. Undo starts again from here."]]);
  assert.ok(w.t.state.timeline.some((e) => e.sentHome === id), "kept in the record");
  for (const c of [sam, pat]) assert.equal(c.got.some((m) => JSON.stringify(m).includes("took Kerrin home")), false);
});

test("a familiar in its pocket is what blocks leaving, and the player is told so", () => {
  const { w, pat } = played();
  const seen = toTake(w, pat);
  w.hero().pocket = { f1: { id: "f1", name: "Whisker", kind: "monster" } };
  pat.say({ t: "take", ok: true, seen });
  assert.match(pat.last("error").error, /Whisker is in a pocket dimension\. Recall/);
});

test("coins that are unticked are listed under what stays, and change in smaller coins is not lost", () => {
  const w = world({ records: records() }), { pat, id } = seated(w, 0, "Kerrin");
  rule(w, "level-only");
  w.act({ type: "give", actor: id, coins: { gp: 30 } });
  pat.say({ t: "take" });
  assert.deepEqual([pat.last("takeResult").take.coins, pat.last("takeResult").take.stayCoins], [{ gp: 20 }, { pp: 3 }]);
});

test("the DM can remove a seat that still holds a file; nobody else can, and no other seat", () => {
  const { w, pat } = played();
  const sam = w.join("Sam");
  w.dm.say({ t: "takeResult", userId: pat.id, remove: true });
  assert.match(w.dm.last("error").error, /holds no file/);
  take(w, pat);
  assert.deepEqual(w.dm.last("lobby").unkept, [{ userId: pat.id, player: "Pat", name: "Kerrin" }]);
  assert.equal(sam.last("lobby").unkept, undefined);
  sam.say({ t: "takeResult", userId: pat.id, remove: true });
  assert.match(sam.last("error").error, /Only the DM/);
  w.dm.say({ t: "takeResult", userId: pat.id, remove: true });
  assert.equal(w.t.members.some((m) => m.id === pat.id), false);
  assert.match(pat.last("error").error, /DM removed your seat/);
  assert.equal(w.dm.last("lobby").unkept, undefined);
});

test("the player who has the file can close it and stay: it is not sent again, and a new hero can go home too", () => {
  const { w, pat } = played();
  pat.say({ t: "take", close: true });      // nothing taken yet: nothing happens
  take(w, pat);
  pat.say({ t: "take", close: true });
  assert.equal(w.t.members.find((m) => m.id === pat.id).take, undefined);
  assert.equal(w.dm.last("lobby").unkept, undefined);
  const back = w.restart(pat);
  assert.equal(back.last("takeResult"), undefined);
  back.say({ t: "act", action: { type: "claim", entity: Object.values(w.t.state.entities).find((e) => e.kind === "pc" && e.sheet).id } });
  back.say({ t: "take" });
  assert.equal(back.last("takeResult").status, "waiting");
});

// ---------- #2299: the DM's rows count the wait down, and the preview names the spells learned here ----------
test("the DM's row has the seconds left, and 0 once answered", () => {
  const { w, pat } = played();
  pat.say({ t: "take" });
  assert.equal(w.dm.last("lobby").takes[0].wait, 60);
  w.clock.time += 18_500;
  pat.say({ t: "take" });
  w.act({ type: "give", actor: w.hero().id, coins: { gp: 1 } });      // the rows are sent again, with what is left of the wait
  assert.equal(w.dm.last("lobby").takes[0].wait, 42);
  const seen = w.dm.last("lobby").takes[0].seen;
  w.dm.say({ t: "takeResult", userId: pat.id, seen, level: true, coins: true, items: [] });
  assert.equal(w.dm.last("lobby").takes[0].wait, 0);
});

test("spells learned here are named in the preview and in the DM's row, homebrew too; without the level none are", () => {
  const spell = { id: "hb-kit-glimmer", name: "Glimmer Lance", source: "homebrew:kit", level: 1, school: "evocation", classes: ["wizard"], time: "action", concentration: false, ritual: false, range: 30, duration: "instant", components: ["v"],
    target: { creature: {} }, tier: "manual", checked: false, text: "A spell of our own.", effects: [{ manual: "The DM says what it does." }] };
  const doc = { format: "hextable-pack", v: 1, pack: { id: "kit", name: "Kit", version: 1, license: "CC0, by the author", attribution: "Test." }, spells: [spell] };
  const w = world({ records: records() }), pat = w.join("Pat");
  w.act({ type: "setting", key: "level", value: { min: 1, max: 5 } });
  w.dm.say({ t: "pack", op: "add", pack: doc });
  assert.equal(w.dm.last("error"), undefined);
  const wizard = { ...structuredClone(pregens.find((p) => p.id === "wizard").sheet), name: "Kerrin" };
  const offer = arriving({ sheet: wizard, coins: { gp: 500 } });
  pat.say({ t: "offer", character: offer });
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(offer))), ok: true, ack: true });
  const id = w.hero().id;
  for (const spellId of ["grease", "hb-kit-glimmer"]) w.act({ type: "respell", actor: id, copy: spellId, allow: true, unasked: true, noTime: true });
  pat.say({ t: "take" });
  const names = ["Glimmer Lance", "Grease"].filter((n) => n !== "Grease" || !wizard.spells.includes("grease"));
  assert.deepEqual(pat.last("takeResult").take.spells, names);
  const [row] = w.dm.last("lobby").takes;
  assert.deepEqual(row.spells, names);
  w.dm.say({ t: "takeResult", userId: pat.id, seen: row.seen, level: false, coins: true, items: [] });
  assert.deepEqual([pat.last("takeResult").take.spells, w.dm.last("lobby").takes[0].spells], [[], names]);
});

// ---------- #2342: a player with two heroes ----------
const second = () => characterFile({ cid: "d".repeat(22), sheet: { ...fighter(), name: "Vex" }, born: { level: 1, how: "built", by: "self" }, coins: { gp: 7 } }).file;
const bring = (w, pat, file) => {
  w.clock.time += 60_000;
  pat.say({ t: "offer", character: file });
  w.dm.say({ t: "offerResult", userId: pat.id, file: entryHash(JSON.parse(JSON.stringify(file))), ok: true, ack: true });
};
function two() {
  const made = played();
  made.w.act({ type: "setting", key: "moreHeroes", value: "on" });
  bring(made.w, made.pat, second());
  return { ...made, other: made.w.hero("Vex").id };
}
const sendHome = (w, pat, actor, kept) => {
  pat.say({ t: "take", actor, ...(kept && { kept }) });
  w.clock.time += TAKE_WAIT_MS;
  pat.say({ t: "take", actor });
  pat.say({ t: "take", ok: true, seen: pat.last("takeResult").seen });
  assert.equal(pat.last("takeResult").status, "taken", pat.last("error")?.error);
  return parseCharacterFile(pat.last("takeResult").file).file;
};

test("moreHeroes: off, a player with a hero brings no other, in the same words; on, they do, and each hero keeps what it arrived with", () => {
  const { w, pat, id } = played();
  bring(w, pat, second());
  assert.equal(pat.last("error").error, "You already have a character.");
  assert.equal(w.hero("Vex"), undefined);
  w.act({ type: "setting", key: "moreHeroes", value: "on" });
  bring(w, pat, second());
  assert.equal(w.hero("Vex").owner, pat.id);
  assert.equal(w.hero().owner, pat.id);
  assert.equal(w.t.came[id].file.cid, "c".repeat(22), "the first hero's record is not written over");
  assert.equal(w.t.came[w.hero("Vex").id].file.cid, "d".repeat(22));
  // An offer still waiting when the rule goes off is let go.
  w.clock.time += 60_000;
  pat.say({ t: "offer", character: arriving({ cid: "e".repeat(22) }) });
  assert.equal(pat.last("offerResult").status, "waiting");
  w.act({ type: "setting", key: "moreHeroes", value: "off" });
  assert.equal(pat.last("offerResult").status, "dropped");
});

test("two heroes, both taken home: two files, each its own, and no hero is left", () => {
  const { w, pat, id, other } = two();
  const a = sendHome(w, pat, id);
  assert.equal(w.hero("Vex").owner, pat.id, "the other is untouched");
  const b = sendHome(w, pat, other, true);
  assert.deepEqual([a.sheet.name, a.cid, b.sheet.name, b.cid], ["Kerrin", "c".repeat(22), "Vex", "d".repeat(22)]);
  pat.say({ t: "leave", kept: true });
  assert.deepEqual([w.hero(), w.hero("Vex"), w.t.members.some((m) => m.id === pat.id)], [undefined, undefined, false]);
});

test("two heroes, a file for one: the other stays theirs through a lost line, and is freed only by leaving with the file kept", () => {
  const { w, pat, other } = two();
  sendHome(w, pat, w.hero().id);
  pat.drop();
  assert.equal(w.hero("Vex").owner, pat.id);
  const back = w.sit({ t: "resume", code: w.code, token: pat.token });
  assert.equal(back.last("takeResult").status, "taken", "the file is sent again");
  back.say({ t: "leave" });
  assert.equal(w.hero("Vex").owner, pat.id, "leaving with the file not kept frees nobody");
  const again = w.sit({ t: "resume", code: w.code, token: pat.token });
  again.say({ t: "leave", kept: true });
  assert.deepEqual([w.hero("Vex").id, w.hero("Vex").owner ?? null], [other, null]);
});

test("two heroes, neither taken: asking changes nothing, and leaving frees both", () => {
  const { w, pat, id, other } = two();
  pat.say({ t: "take", actor: id });
  pat.say({ t: "take", ok: false });
  assert.deepEqual([w.hero().owner, w.hero("Vex").owner], [pat.id, pat.id]);
  pat.say({ t: "leave" });
  assert.deepEqual([w.hero().owner ?? null, w.hero("Vex").owner ?? null, w.hero("Vex").id, other], [null, null, other, other]);
});

test("another player's hero is refused in the words for one that does not exist, and a file held stays held", () => {
  const { w, pat, id } = two();
  const sam = w.join("Sam");
  bring(w, sam, characterFile({ cid: "e".repeat(22), sheet: { ...fighter(), name: "Odo" }, born: { level: 1, how: "built", by: "self" }, coins: {} }).file);
  const odo = w.hero("Odo").id;
  sendHome(w, pat, id);
  const said = (actor) => { pat.say({ t: "take", actor, kept: true }); return pat.last("error").error; };
  assert.equal(said(odo), said("nobody"));
  assert.equal(said(odo), "You have no character here to take home.");
  assert.equal(w.t.members.find((m) => m.id === pat.id).take.done.name, "Kerrin");
  assert.equal(w.hero("Odo").owner, sam.id);
});

test("two heroes with the DM gone: each is taken with no wait, the one in a place not in play too (#2353)", () => {
  const { w, pat, id, other } = two();
  goOn(w, [other]);
  w.dm.drop();
  pat.say({ t: "take", actor: id });
  assert.equal(pat.last("takeResult").status, "ready");
  pat.say({ t: "take", ok: true, seen: pat.last("takeResult").seen });
  pat.say({ t: "take", actor: other, kept: true });
  assert.equal(pat.last("takeResult").name, "Vex");
  pat.say({ t: "take", ok: true, seen: pat.last("takeResult").seen });
  assert.equal(pat.last("takeResult").status, "taken", pat.last("error")?.error);
  assert.deepEqual([w.hero("Kerrin"), w.t.state.parked.valley.entities[other]], [undefined, undefined]);
});

// ---------- #2353: a hero in a place of the world that is not in play ----------
// The party goes on to the mill; `stay` remain behind, in the valley.
function goOn(w, stay, act = w.act) {
  act({ type: "nodeAdd", node: { name: "Valley", kind: "map" }, here: true });
  act({ type: "nodeAdd", node: { name: "Mill", kind: "map" }, map: structuredClone(tavern) });
  const who = Object.values((w.t?.state ?? w.state).entities).filter((e) => e.side === "party" && !stay.includes(e.id)).map((e) => e.id);
  act({ type: "loadMap", node: "mill", who });
}

test("a hero kept in another place is offered, goes home from there, and takes the same file as from the place in play (#2353)", async () => {
  const here = played(), there = played();
  goOn(there.w, [there.id]);
  assert.ok(there.w.t.state.parked.valley.entities[there.id], "kept in the valley");
  const [a, b] = [here, there].map(({ w, pat }) => { rule(w, "level-only"); return take(w, pat); });
  const said = (f) => [f.sheet, f.coins, f.born, f.parked, f.needs, leftOf(f).level, leftOf(f).coins, leftOf(f).stayed];
  assert.deepEqual(said(b), said(a));
  assert.equal((await there.w.records.judge(b)).verdict, "signed-here");
  assert.equal(there.w.t.state.parked.valley.entities[there.id], undefined);
  assert.equal(there.w.t.state.place, "mill");
  assert.equal(there.pat.last("error"), undefined);
});

// The hidden thing is a creature of the DM's left behind with Pat's hero, which holds it by a grapple. Pat takes the hero home from there: Pat and Sam are sent the same bytes with it and without.
test("twin: a hero taken home from another place says nothing of what is there (#2353)", () => {
  twin({
    players: ["Pat", "Sam"],
    setup(w) {
      w.act("dm", { type: "setting", key: "level", value: { min: 1, max: 5 } });
      w.hero = Object.values(w.state.entities).find((e) => e.kind === "pc" && e.sheet).id;
      w.act("Pat", { type: "claim", entity: w.hero });
      w.putIn();
      goOn(w, [w.hero], (action) => w.act("dm", action));
    },
    steps: [
      (w) => {
        const rec = w.state.parked.valley, lurker = w.lurker && rec.entities[w.lurker];
        if (lurker) lurker.cond.grappled = { source: w.hero, holds: [{ by: w.hero, with: "x", range: 5, escape: 12 }] };
      },
      { by: "Pat", send: { t: "take" } },
      (w) => w.say("dm", { t: "takeResult", userId: w.raw.dm.findLast((m) => m.t === "lobby" && m.takes).takes[0].userId, seen: w.raw.dm.findLast((m) => m.t === "lobby" && m.takes).takes[0].seen, level: true, coins: true, items: [] }),
      (w) => {
        w.say("Pat", { t: "take", ok: true, seen: w.raw.Pat.findLast((m) => m.t === "takeResult").seen });
        const r = w.raw.Pat.findLast((m) => m.t === "takeResult");
        assert.equal(r.status, "taken", "the hero left");
        w.cid = JSON.parse(r.file).cid;
        if (w.lurker) assert.ok(w.raw.dm.some((m) => m.events?.some((e) => e.type === "condEnd" && e.id === w.lurker)), "the hidden case happened");
      },
    ],
    mask: (w) => [w.cid],
  }, (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 3 }, hidden: true });
    w.lurker = Object.values(w.state.entities).at(-1).id;
  });
});

test("a dead hero bars no other with moreHeroes off (#2367): the server takes the offer, and the player claims a free one", () => {
  const { w, pat, id } = played();
  w.act({ type: "harm", actor: id, amount: 500 });
  assert.equal(w.hero().dead, true);
  bring(w, pat, second());
  assert.equal(w.hero("Vex").owner, pat.id);
  assert.equal(w.hero().owner, pat.id);
  // With a living hero again, no third.
  w.clock.time += 60_000;
  pat.say({ t: "offer", character: arriving({ cid: "e".repeat(22) }) });
  assert.equal(pat.last("error").error, "You already have a character.");
});

test("a living hero kept in another place bars another; a dead one left there does not (#2367)", () => {
  const living = played();
  goOn(living.w, [living.id]);
  bring(living.w, living.pat, second());
  assert.equal(living.pat.last("error").error, "You already have a character.");
  assert.equal(living.w.hero("Vex"), undefined);
  const fallen = played();
  fallen.w.act({ type: "harm", actor: fallen.id, amount: 500 });
  goOn(fallen.w, [fallen.id]);
  bring(fallen.w, fallen.pat, second());
  assert.equal(fallen.w.hero("Vex").owner, fallen.pat.id);
});
