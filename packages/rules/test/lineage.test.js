// The history of a travelling character (docs/specs/portable-characters.md, stage P1): the canonical text, what an action writes down, and what a chain shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { blockHash, canonicalText, entryProblem, isDay, keyIdOf, leftEntry, LINEAGE_LIMITS, lineageStep, makeBlock, sheetHash, signBlock, verifyChain } from "../src/lineage.js";
import { PREGEN_SHEETS } from "../src/content/index.js";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, CID = "abcdefghijklmnop_-1234", TID = "table-id-1";
const fighter = (level = 1, over = {}) => ({ ...structuredClone(PREGEN_SHEETS.fighter), level, ...(level >= 3 ? { subclass: "champion" } : {}), ...over });
async function signer() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const pub = Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("base64");
  return { privateKey, pub, id: await keyIdOf(pub) };
}
const HERE = await signer(), OTHER = await signer(), PROJECT = await signer();
const up = (from, xp, basis = "xp") => ({ kind: "levelUp", from, to: from + 1, class: "fighter", xp, basis });
const joined = (level, more = {}) => ({ kind: "joined", level, xp: 0, from: "unsigned", adjusted: 0, ...more });
// A chain from [[key, entries, level]], sealing the file's own sheet at the last block.
async function fileOf(steps, { sheet, born = { level: 1, how: "built", by: "self" }, cid = CID, rules } = {}) {
  const last = steps.at(-1)?.[2] ?? 1, file = { cid, sheet: sheet ?? fighter(last), born, blocks: [], keys: {} };
  let prev = null;
  for (const [k, entries, level] of steps) {
    prev = await signBlock(makeBlock({ cid, prev, tid: TID, dm: "ember.dm", at: "2026-11-20", keyId: k.id, entries, head: { level, xp: 300, sheetHash: sheetHash(level === last ? file.sheet : fighter(level)) }, rules }), k.privateKey);
    file.blocks.push(prev); file.keys[k.id] = k.pub;
  }
  return file;
}
const grown = (k = HERE) => fileOf([[k, [joined(1)], 1], [k, [{ kind: "xp", n: 300, foes: 300 }, up(1, 300)], 2]]);
const kinds = (r) => r.meter.filter((s) => s.kind !== "empty").map((s) => s.kind);

test("the canonical text sorts keys, takes whole numbers only and gives the same bytes twice", async () => {
  assert.equal(canonicalText({ b: 1, a: [{ d: null, c: "x" }] }), '{"a":[{"c":"x","d":null}],"b":1}');
  assert.equal(sheetHash({ a: 1, b: 2 }), sheetHash({ b: 2, a: 1 }));
  for (const bad of [{ a: 1.5 }, { a: NaN }, { a: 2 ** 60 }, { a: () => 1 }, JSON.parse('{"__proto__":1}'), new Date()]) assert.throws(() => canonicalText(bad), TypeError);
  let deep = 1; for (let i = 0; i < 50000; i++) deep = [deep];
  assert.throws(() => canonicalText(deep), /nests too deep/);
  assert.equal(JSON.stringify(await grown()), JSON.stringify(await grown()));                 // Ed25519 signatures are the same each time
});

test("a chain made here verifies, and says who signed it", async () => {
  const f = await grown(), r = await verifyChain(f, { own: HERE.id });
  assert.deepEqual([r.verdict, r.consistent, r.problems, r.editedSinceLastBlock, r.level, r.born], ["signed-here", true, [], false, 2, { level: 1, by: "self" }]);
  assert.deepEqual(kinds(r), ["arrived", "here"]);
  assert.equal(r.meter.length, 20);
  assert.equal((await verifyChain(f, { trusted: new Set([HERE.id]) })).verdict, "signed-trusted");
  assert.equal((await verifyChain(f, { trusted: [HERE.id] })).verdict, "signed-trusted");
  const o = await verifyChain(await grown(PROJECT), { own: HERE.id, official: PROJECT.pub });
  assert.deepEqual([o.verdict, kinds(o)], ["official", ["arrived", "official"]]);
});

test("a key nobody trusts weighs the same as the player's word", async () => {
  const r = await verifyChain(await grown(OTHER), { own: HERE.id, official: PROJECT.pub }), self = await verifyChain({ cid: CID, sheet: fighter(2), born: { level: 1, how: "built", by: "self" }, blocks: [], keys: {} });
  assert.deepEqual([r.verdict, self.verdict], ["signed-unknown", "self-reported"]);
  assert.deepEqual(r.meter.map((s) => s.weight), self.meter.map((s) => s.weight));
  assert.deepEqual([kinds(r), kinds(self)], [["arrived", "unknown"], ["arrived", "self"]]);
});

test("one unknown block is not covered by the good name of the next", async () => {
  const r = await verifyChain(await fileOf([[OTHER, [joined(1), up(1, 300)], 2], [HERE, [joined(2), up(2, 900)], 3]]), { own: HERE.id });
  assert.deepEqual([r.verdict, kinds(r)], ["signed-unknown", ["arrived", "unknown", "here"]]);
});

test("any changed byte of a block is broken; a changed sheet alone is an edit", async () => {
  const f = await grown();
  // Every leaf of every block, changed one at a time.
  const leaves = (x, path = []) => (x !== null && typeof x === "object" ? Object.keys(x).flatMap((k) => leaves(x[k], [...path, k])) : [path]);
  for (const path of leaves(f.blocks)) {
    const g = structuredClone(f), at = path.slice(0, -1).reduce((o, k) => o[k], g.blocks), k = path.at(-1), v = at[k];
    at[k] = typeof v === "number" ? v + 1 : v === null ? "0".repeat(64) : (v[0] === "a" ? "b" : "a") + v.slice(1);
    assert.equal((await verifyChain(g, { own: HERE.id })).verdict, "broken", path.join("."));
  }
  // Every letter of the last signature, its last one too (base64 has spare bits there).
  const sig = f.blocks[1].sig;
  for (let i = 0; i < sig.length - 2; i++) for (const c of ["A", "B", "x"]) if (c !== sig[i]) {
    const g = structuredClone(f); g.blocks[1].sig = sig.slice(0, i) + c + sig.slice(i + 1);
    assert.equal((await verifyChain(g)).verdict, "broken", `sig ${i} ${c}`);
  }
  const g = structuredClone(f); g.sheet.name = "Another";
  const r = await verifyChain(g, { own: HERE.id });
  assert.deepEqual([r.verdict, r.editedSinceLastBlock, r.consistent], ["signed-here", true, true]);
  const taller = structuredClone(f); taller.sheet = fighter(5);
  assert.deepEqual(kinds(await verifyChain({ ...taller, sheet: { ...taller.sheet, choices: { "fighting-style": "archery" }, feats: [] } }, { own: HERE.id })), ["arrived", "here", "self", "self", "self"]);
});

test("a block taken out of the middle, moved, or from another character is broken", async () => {
  const f = await fileOf([[HERE, [joined(1)], 1], [HERE, [up(1, 300)], 2], [HERE, [up(2, 900)], 3]]);
  const without = (blocks) => verifyChain({ ...f, blocks }, { own: HERE.id }).then((r) => r.verdict);
  const [a, b, c] = f.blocks;
  assert.deepEqual([await without([a, c]), await without([b, a, c]), await without([b, c]), await without([a, b, c])], ["broken", "broken", "broken", "signed-here"]);
  const other = await fileOf([[HERE, [joined(1)], 1]], { cid: "zyxwvutsrqponmlk" });
  assert.equal(await without([other.blocks[0]]), "broken");
});

test("a key that is not what its name says is broken, and nothing but the project's key is official", async () => {
  const f = await grown(OTHER);
  assert.equal((await verifyChain({ ...f, keys: { [OTHER.id]: PROJECT.pub } }, { official: PROJECT.pub })).verdict, "broken");
  assert.equal((await verifyChain({ ...f, keys: {} })).verdict, "broken");
  // Signed by another key in the name of this server's, and of the project's.
  for (const name of [HERE, PROJECT]) {
    const fake = await signBlock(makeBlock({ cid: CID, tid: TID, at: "2026-11-20", keyId: name.id, entries: [joined(1)], head: { level: 1, xp: 0, sheetHash: sheetHash(fighter()) } }), OTHER.privateKey);
    for (const pub of [OTHER.pub, name.pub]) assert.equal((await verifyChain({ ...f, sheet: fighter(), blocks: [fake], keys: { [name.id]: pub } }, { own: HERE.id, official: PROJECT.pub })).verdict, "broken");
  }
});

test("a chain whose signatures hold and whose entries do not is inconsistent, not broken", async () => {
  const bad = async (steps, opts) => { const r = await verifyChain(await fileOf(steps, opts), { own: HERE.id }); assert.equal(r.verdict, "signed-here"); assert.equal(r.consistent, false); return r.problems.join(" "); };
  assert.match(await bad([[HERE, [joined(1), up(1, 299)], 2]]), /takes 300/);
  assert.match(await bad([[HERE, [joined(1), { ...up(1, 900), to: 3 }], 3]]), /in one step/);
  assert.match(await bad([[HERE, [joined(1), up(2, 900)], 3]]), /was level 1/);
  assert.match(await bad([[HERE, [joined(1)], 2]]), /entries come to level 1/);
  assert.match(await bad([[HERE, [joined(1)], 1]], { sheet: fighter(1, { skills: [] }) }), /cannot be played/);
  assert.match(await bad([[HERE, [joined(5)], 5]], { sheet: fighter(2), born: { level: 9, how: "built", by: "self" } }), /below the level 9/);
});

test("levels a DM gave, levels made mostly of bonus XP, and a character born at a table", async () => {
  const r = await verifyChain(await fileOf([[HERE, [{ kind: "born", level: 1, how: "table", by: "table" }, { kind: "xp", n: 300, foes: 100 }, up(1, 300), up(2, 300, "dm")], 3]], { born: { level: 1, how: "table", by: "table" } }), { own: HERE.id });
  assert.deepEqual([r.consistent, r.born, kinds(r), r.meter[1].bonus, r.meter[0].weight], [true, { level: 1, by: "table" }, ["arrived", "here", "granted"], true, 1]);
  // The unsigned claim that a table made it counts for nothing.
  const claim = await verifyChain({ cid: CID, sheet: fighter(1), born: { level: 1, how: "table", by: "table" }, blocks: [], keys: {} });
  assert.deepEqual([claim.born.by, claim.meter[0].weight, claim.consistent], ["self", 0, false]);
});

test("a taken-back block is taken off the meter, and only the server that signed it may take it back", async () => {
  const steps = (k) => [[HERE, [joined(1)], 1], [HERE, [up(1, 300)], 2], [k, [{ kind: "revoked", n: 2 }], 1]];
  const r = await verifyChain(await fileOf(steps(HERE)), { own: HERE.id });
  assert.deepEqual([r.verdict, r.consistent, kinds(r), r.blocks.map((b) => !!b.revoked)], ["signed-here", true, ["arrived"], [false, true, false]]);
  assert.match((await verifyChain(await fileOf(steps(OTHER)))).problems.join(), /another server signed/);
});

test("a hostile history is refused in bounded time and never throws", async () => {
  const f = await grown(), many = Array.from({ length: 5000 }, () => up(1, 300));
  let deep = {}; for (let i = 0; i < 100000; i++) deep = { deep };
  const cyclic = {}; cyclic.me = cyclic;
  const t0 = performance.now();
  const block = f.blocks[0];
  for (const blocks of [[{ ...block, entries: many }], Array(5000).fill(block), [{ ...block, entries: [deep] }], [{ ...block, head: deep }], [deep], [null], [cyclic], "x", { length: 3 }, [{ ...block, entries: { length: 1e9 } }]])
    assert.equal((await verifyChain({ ...f, blocks })).verdict, "broken");
  for (const sheet of [deep, cyclic, null, 3]) assert.ok((await verifyChain({ ...f, sheet })).problems.length);
  for (const x of [null, undefined, 3, "x", [], {}]) assert.equal((await verifyChain(x)).verdict, "none");
  assert.equal((await verifyChain({ ...f, keys: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i).repeat(16), HERE.pub])) })).verdict, "broken");
  assert.ok(performance.now() - t0 < 3000);
});

test("the largest history a file may hold is read in bounded time", async () => {
  const per = LINEAGE_LIMITS.entries / LINEAGE_LIMITS.blocks, item = { kind: "item", item: "item", why: "loot" };
  const f = await fileOf(Array.from({ length: LINEAGE_LIMITS.blocks }, () => [HERE, Array(per).fill(item), 1]));
  const t0 = performance.now(), r = await verifyChain(f, { own: HERE.id });
  assert.deepEqual([r.verdict, r.consistent], ["signed-here", true]);
  assert.ok(performance.now() - t0 < 3000, `${performance.now() - t0} ms`);
});

test("no entry holds text a person typed, a day is a real one, and a DM is a moniker", () => {
  assert.equal(entryProblem({ kind: "item", item: "ring-of-protection", why: "loot" }), null);
  for (const e of [{ kind: "item", item: "The Sword of Bob", why: "loot" }, { kind: "item", item: "item", why: "because" }, { ...up(1, 300), note: "hi" }, { kind: "note", text: "hi" }, { kind: "constructor" }, null]) assert.ok(entryProblem(e), JSON.stringify(e));
  assert.deepEqual(["2026-11-20", "2026-02-30", "2026-11-20T10:00", "yesterday"].map(isDay), [true, false, false, false]);
  const make = (more) => makeBlock({ cid: CID, tid: TID, at: "2026-11-20", keyId: HERE.id, entries: [], head: { level: 1, xp: 0, sheetHash: "0".repeat(64) }, ...more });
  assert.equal(make({ dm: "Ember_9" }).dm, "Ember_9");
  for (const more of [{ dm: "Bob from accounts" }, { at: "2026-13-01" }, { rules: { secret: "x" } }, { cid: "short" }]) assert.throws(() => make(more), TypeError);
  assert.notEqual(blockHash(make({})), blockHash(make({ dm: "x" })));
});

// ---------- what the engine's own actions write ----------
const started = () => { const s = newGame(7, { party: [{ sheet: fighter(1) }] }); return { s, id: Object.values(s.entities).find((e) => e.kind === "pc").id }; };
const act = (was, action) => { const s = structuredClone(was), r = apply(s, action, DM); assert.ok(r.ok, r.error); return { s, events: r.events }; };       // `apply` changes the game it is given
const step = (was, action, id) => { const { s, events } = act(was, action); return { s, entries: lineageStep({ before: was.entities[id] ?? null, after: s.entities[id] ?? null, events }) }; };

test("levelUp says whether the XP was there; setSheet that changes the level or class is a reset", () => {
  const { s, id } = started();
  const poor = step(s, { type: "levelUp", actor: id, sheet: fighter(2) }, id);
  assert.deepEqual(poor.entries, [{ kind: "levelUp", from: 1, to: 2, class: "fighter", xp: 0, basis: "dm" }]);
  const rich = structuredClone(s); rich.entities[id].xp = 300;
  assert.deepEqual(step(rich, { type: "levelUp", actor: id, sheet: fighter(2) }, id).entries, [{ kind: "levelUp", from: 1, to: 2, class: "fighter", xp: 300, basis: "xp" }]);
  rich.entities[id].xp = 299;
  assert.equal(step(rich, { type: "levelUp", actor: id, sheet: fighter(2) }, id).entries[0].basis, "dm");
  assert.deepEqual(step(s, { type: "setSheet", actor: id, sheet: fighter(3) }, id).entries, [{ kind: "reset", from: 1, to: 3, basis: "dm" }]);
  assert.deepEqual(step(s, { type: "setSheet", actor: id, sheet: { ...structuredClone(PREGEN_SHEETS.rogue) } }, id).entries, [{ kind: "reset", from: 1, to: 1, basis: "dm" }]);
  assert.deepEqual(step(s, { type: "setSheet", actor: id, sheet: fighter(1, { name: "Bren" }) }, id).entries, []);
});

test("a character made at a table is born there; things given and taken are named only when the pack names them", () => {
  const { s, id } = started(), r = act(s, { type: "setSheet", sheet: { ...structuredClone(PREGEN_SHEETS.wizard) } }), made = r.events.find((e) => e.type === "spawned").id;
  assert.deepEqual(lineageStep({ before: null, after: r.s.entities[made], events: r.events }), [{ kind: "born", level: 1, how: "table", by: "table" }]);
  assert.deepEqual(lineageStep({ before: s.entities[id], after: r.s.entities[id], events: r.events }), []);         // nothing of another creature
  const ring = step(s, { type: "give", actor: id, item: "ring-of-protection" }, id);
  assert.deepEqual(ring.entries, [{ kind: "item", item: "ring-of-protection", why: "dm" }]);
  assert.deepEqual(step(ring.s, { type: "give", actor: id, item: "i1", take: true }, id).entries, [{ kind: "item", item: "ring-of-protection", why: "taken" }]);
  assert.deepEqual(step(s, { type: "give", actor: id, item: "Bob's love letter" }, id).entries, [{ kind: "item", item: "item", why: "dm" }]);
});

test("a conclusion's XP says how much came from foes", () => {
  const who = { id: "pc1", sheet: fighter(1), xp: 0 }, conclusion = { type: "conclusion", party: ["pc1", "pc2"], xp: { base: 200, bonus: [{ amount: 100, reason: "a secret plan" }], per: { pc1: 150 }, fixed: [] } };
  const run = (amount, c = conclusion) => lineageStep({ before: who, after: { ...who, xp: amount }, events: [{ type: "xp", id: "pc1", amount }, { type: "xp", id: "pc2", amount: 9 }, c] });
  assert.deepEqual(run(150), [{ kind: "xp", n: 150, foes: 100 }]);
  assert.deepEqual(run(900, { ...conclusion, xp: { ...conclusion.xp, fixed: ["pc1"] } }), [{ kind: "xp", n: 900, foes: 100 }]);
  assert.ok(!JSON.stringify(run(150)).includes("secret"));
});

// characters.js: setSheet, levelUp and hpReroll and the rest of the sheet's own actions (only the first two change a level or a class); features.js, rests.js, sheets.js, trade.js: things, spells and Hit Points. `setSwitch` (sheets.js) turns an item on or off and never touches a level or a class.
const KNOWN_SHEET_WRITES = { "characters.js": 16, "features.js": 2, "rests.js": 2, "sheets.js": 5, "trade.js": 2 };
// If a new handler puts a new sheet on a creature, it must be looked at here: can it change the level or the class, and does `lineageStep` see it?
// The thirteenth in characters.js is `equip` readying or putting away a weapon (#2200): the weapons and gear change, never a level or a class.
// The fourteenth is `respell` with `copy` (#2284): a spell copied into the spellbook, and a Spell Scroll gone; never a level or a class.
// The fifteenth and sixteenth are a suit or Shield leaving with its name in gear, and arriving with it (#2398): what is worn and carried, never a level or a class.
test("every place that puts a sheet on a creature is known", () => {
  const dir = fileURLToPath(new URL("../src/engine/", import.meta.url)), found = {};
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".js")).sort()) {
    const n = readFileSync(dir + f, "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l) && !/^export function/.test(l)).join("\n").match(/\b(?:remake|resheet)\(s, |\.sheet = /g)?.length ?? 0;
    if (n) found[f] = n;
  }
  assert.deepEqual(found, KNOWN_SHEET_WRITES, "A place that changes a sheet was added or removed. If it can change a level or a class, add a case to the tests above; then update the count.");
});

test("a left entry counts the coins the creature holds, in copper", () => {
  const sheet = structuredClone(PREGEN_SHEETS.fighter);
  assert.equal(leftEntry({ sheet, coins: { gp: 35, sp: 2, cp: 1 } }).coins, 3521);
  assert.equal(leftEntry({ sheet }).coins, 0);
});
