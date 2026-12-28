// The character file (docs/specs/portable-characters.md, Decision 1; stage P2): what is read, what is refused, and how fast.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { characterFile, characterFileText, entryHash, FILE_LIMITS, HOMEBREW_CARRY, parseCharacterFile, STAND_IN_LIMITS } from "../src/characterfile.js";
import { PREGEN_SHEETS } from "../src/content/index.js";

const SAMPLE = JSON.parse(readFileSync(new URL("./fixtures/sample-pack.json", import.meta.url), "utf8"));
const CID = "abcdefghijklmnop_-1234", sheet = () => structuredClone(PREGEN_SHEETS.wizard), born = { level: 1, how: "built", by: "self" };
const good = (more = {}) => { const r = characterFile({ cid: CID, sheet: sheet(), born, needs: { packs: [{ id: "srd52", version: 1 }], homebrew: [] }, ...more }); assert.ok(r.ok, r.problems.join(" ")); return r.file; };
const parse = (o) => parseCharacterFile(typeof o === "string" ? o : JSON.stringify(o));
const refusedFor = (change, why) => { const f = good(); change(f); const r = parse(f); assert.equal(r.ok, false); assert.equal(r.file, null); assert.match(r.problems.join(" "), why); };
const piece = (i) => ({ ...structuredClone(SAMPLE.spells[0]), id: `hb-sample-dart-${i}`, name: `Dart ${i}` });

test("a file made, written and read again is the same", () => {
  const f = good({ edits: [{ at: "2026-11-20", fields: ["spells"] }], parked: [{ kind: "spell", id: "hb-x-y", name: "Why" }, { kind: "coins", coins: { gp: 3 } }], coins: { gp: 120, sp: 4 }, bundle: { spells: [SAMPLE.spells[0]] } });
  const r = parse(characterFileText(f));
  assert.deepEqual([r.ok, r.file], [true, f]);
});

test("a stranger's key, a long sheet, a day that is not one and free text are refused, with the file", () => {
  refusedFor((f) => { f.notes = "hello"; }, /field it should not: "notes"/);
  refusedFor((f) => { f.sheet.notes = "hello"; }, /"notes" is not something a sheet has/);
  refusedFor((f) => { f.sheet.gear = ["x".repeat(FILE_LIMITS.sheet)]; }, /sheet is over 20,000/);
  refusedFor((f) => { f.edits = [{ at: "last week", fields: [] }]; }, /edits/);
  refusedFor((f) => { f.edits = [{ at: "2026-02-30", fields: [] }]; }, /edits/);
  refusedFor((f) => { f.edits = [{ at: "2026-11-20", fields: ["spells"], note: "hi" }]; }, /edits/);
  refusedFor((f) => { f.edits = [{ at: "2026-11-20", fields: ["some words here"] }]; }, /edits/);
  refusedFor((f) => { f.born.story = "born in a storm"; }, /born/);
  refusedFor((f) => { f.born.level = 21; }, /born/);
  refusedFor((f) => { f.parked = [{ kind: "coins", coins: { gp: 1 }, name: "a gift" }]; }, /parked/);
  refusedFor((f) => { f.parked = [{ kind: "spell", id: "x", name: "a\u202eb" }]; }, /parked/);
  refusedFor((f) => { f.needs.homebrew = [{ id: "fire-bolt", pack: "x", hash: "0".repeat(64) }]; }, /needs/);
  refusedFor((f) => { f.cid = "me"; }, /cid/);
  refusedFor((f) => { f.blocks = [{ note: "x" }]; }, /block/i);
  refusedFor((f) => { f.v = 2; }, /version 1/);
  for (const k of ["blocks", "keys", "edits", "needs", "parked", "born", "sheet"]) refusedFor((f) => { delete f[k]; }, /./);
});

test("coins are whole numbers of the five kinds, up to ten million of each", () => {
  assert.ok(good({ coins: { pp: FILE_LIMITS.coin, cp: 0 } }));
  for (const coins of [{ gp: 1e9 }, { gp: -1 }, { gp: 1.5 }, { gp: "5" }, { gold: 5 }, [], "5", { gp: null }]) assert.equal(parse({ ...good(), coins }).ok, false, JSON.stringify(coins));
});

test("a sheet that names what this game lacks is still a good file", () => {
  const s = sheet(); s.spells.push("hb-far-away-spell");
  assert.ok(good({ sheet: s }));
});

test("carried homebrew: only a character's kinds, 48 pieces, 96 KB, each once", () => {
  const many = (n, more = {}) => Array.from({ length: n }, (_, i) => ({ ...piece(i), ...more }));
  assert.ok(good({ bundle: { spells: many(48) } }));
  const no = (bundle, why) => { const r = parse({ ...good(), homebrew: { bundle } }); assert.equal(r.ok, false); assert.match(r.problems.join(" "), why); };
  no({ spells: many(49) }, /more than 48/);
  no({ spells: many(24), feats: many(25).map((e) => ({ ...e, id: `${e.id}-f` })) }, /more than 48/);
  no({ spells: many(48, { text: "x".repeat(2100) }) }, /over 96 KB/);
  for (const k of ["monsters", "objects", "rules", "packs", "constructor"]) no({ [k]: [piece(1)] }, /belongs in a table pack, ask the DM to add it/);
  no({ spells: [piece(1), piece(1)] }, /twice/);
  no({ spells: [{ ...piece(1), id: "fire-bolt" }] }, /no homebrew id/);
  no({ spells: "x" }, /not a list/);
  assert.equal(parse({ ...good(), homebrew: { bundle: {}, note: "x" } }).ok, false);
});

test("a hostile text is refused in bounded time and never throws", () => {
  const t0 = performance.now(), f = characterFileText(good());
  const nest = (n) => "[".repeat(n) + "]".repeat(n);
  for (const x of [null, 3, "", "{", "[]", "null", '"x"', nest(90000), f.replace('"parked":[]', `"parked":${nest(80000)}`), f.replace('"sheet":{', `"sheet":{"look":${nest(50000)},`), f.replace('"parked":[]', `"parked":[],"homebrew":{"bundle":{"spells":[{"id":"hb-a-b","effects":${nest(40000)}}]}}`),
    f.replace('"keys":{}', '"keys":{"__proto__":{"x":1}}'), " ".repeat(HOMEBREW_CARRY.fileBytes + 1), "\u00e9".repeat(HOMEBREW_CARRY.fileBytes - 5)]) {
    const r = parseCharacterFile(x);
    assert.equal(r.ok, false); assert.ok(r.problems.length >= 1 && r.problems.length <= HOMEBREW_CARRY.problems);
  }
  assert.ok(performance.now() - t0 < 2000, `${performance.now() - t0} ms`);
  assert.equal({}.x, undefined);
  assert.equal(entryHash({ b: 1, a: 0.25 }), entryHash({ a: 0.25, b: 1 }));
});

test("what a Fantasy Grounds import stood in for travels with the file, checked and capped (#2267)", () => {
  const standIns = [{ what: "subclass", name: "Court of Tin", id: "champion", class: "fighter" }, { what: "species", name: "Tinfolk" }, { what: "lineage", name: "", id: "infernal" }];
  const f = good({ standIns }), r = parse(characterFileText(f));
  assert.deepEqual([r.ok, r.file.standIns], [true, standIns]);
  assert.equal("standIns" in good(), false);
  const one = { what: "species", name: "Tinfolk" };
  for (const bad of ["x", [null], Array(STAND_IN_LIMITS.count + 1).fill(one), [{ ...one, note: "hi" }], [{ ...one, what: "feat" }], [{ what: "species" }],
    [{ ...one, name: "x".repeat(STAND_IN_LIMITS.name + 1) }], [{ ...one, name: "a\u202Eb" }], [{ ...one, name: "a\nb" }], [{ ...one, name: 3 }], [{ ...one, id: "<b>" }],
    [{ ...one, class: "fighter" }], [{ what: "subclass", name: "T", class: "fighter" }], [{ what: "subclass", name: "T", id: "champion" }], [{ what: "lineage", name: "" }]]) refusedFor((x) => { x.standIns = bad; }, /stands in for/);
});
