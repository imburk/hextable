// The guest store: homebrew the DM allowed from characters (docs/specs/homebrew.md, Decision 4; B8). The review's readings and `guestPacks` are compat.test.js's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compat, gateBundle, guestPacks } from "../src/compat.js";
import { characterFile, entryHash } from "../src/characterfile.js";
import { addGuests, cleanPacks, entryIds, GUEST_LIMITS, hashOf, shadowGuests, vetPacks } from "../src/content/packs.js";
import { loadPack, overlayOf } from "../src/content/registry.js";
import { madeByStranger, madeOf } from "../src/homebrew.js";
import { PREGEN_SHEETS } from "../src/content/index.js";

const SAMPLE = JSON.parse(readFileSync(new URL("./fixtures/sample-pack.json", import.meta.url), "utf8"));
const DART = SAMPLE.spells[0], FROST = SAMPLE.spells[1];
const doc = (spells, id = "sample", version = 1) => ({ format: "hextable-pack", v: 1, pack: { id, name: id, version, license: "CC0, by the author", attribution: "Written for a test." }, spells: structuredClone(spells) });
const record = (pack) => ({ id: pack.pack.id, version: pack.pack.version, hash: hashOf(pack), data: pack });

test("a carried piece that fails the gate has no reading and no Allow: a depth bomb, a function, an unknown key, an SRD id", () => {
  let deep = { damage: "1d4", type: "fire" };
  for (let i = 0; i < 60; i++) deep = { attack: "ranged", kind: "spell", onHit: [deep] };
  const sheet = { ...structuredClone(PREGEN_SHEETS.wizard), spells: [...PREGEN_SHEETS.wizard.spells, DART.id] };
  const { file } = characterFile({ cid: "c".repeat(22), sheet, born: { level: 1, how: "built", by: "self" }, needs: { packs: [], homebrew: [{ id: DART.id, pack: "sample", hash: entryHash(DART) }] }, bundle: { spells: [DART] } });
  for (const [what, bad] of [["a depth bomb", { ...DART, effects: [deep] }], ["a function", { ...DART, effects: [() => 1] }], ["an unknown key", { ...DART, secretly: true }], ["an SRD id", { ...DART, id: "fire-bolt" }]]) {
    const hostile = { ...file, homebrew: { bundle: { spells: [bad] } } };          // past the file's own checks: the gate alone
    const [p] = gateBundle(hostile);
    assert.deepEqual([p.ok, p.reading, p.entry], [false, null, null], what);
    assert.deepEqual(guestPacks(hostile, {}, [DART.id, "fire-bolt"]).packs, [], what);
    assert.equal(compat(hostile, { settings: {} }).some((d) => d.can.includes("allow")), false, what);
  }
});

test("a guest pack may share its id with the table's own, and does not count among its four", () => {
  const own = loadPack(doc([FROST])).pack, guest = loadPack(doc([DART]), { guest: true }).pack;
  assert.doesNotThrow(() => overlayOf([own, guest]));
  assert.throws(() => overlayOf([own, loadPack(doc([DART])).pack]), /on the table twice/);
  assert.throws(() => overlayOf([own, loadPack(doc([FROST], "sample", 2), { guest: true }).pack]), /is an entry of both/);
  const four = ["a", "b", "c", "d"].map((id) => loadPack(doc([{ ...structuredClone(DART), id: `hb-${id}-dart`, name: `Dart ${id}`, source: `homebrew:${id}` }], id)).pack);
  assert.doesNotThrow(() => overlayOf([...four, guest]));
});

test("the store merges one pack id, keeps a switched-off pack shut, and stops at its own ceiling", () => {
  const first = addGuests([record(doc([FROST]))], { packs: [doc([DART])] }, "Kerrin");
  assert.deepEqual([first.ok, first.packs.length, first.added, first.packs[1].guest], [true, 2, ["sample"], { from: ["Kerrin"], companions: {} }]);
  const third = { ...structuredClone(DART), id: "hb-sample-other-dart", name: "Other Dart" };
  const second = addGuests(first.packs, { packs: [doc([third])] }, "Zed");
  assert.deepEqual([second.packs.length, entryIds(second.packs[1].data), second.packs[1].version, second.packs[1].guest.from], [2, [DART.id, third.id], 2, ["Kerrin", "Zed"]]);
  assert.equal(first.packs[1].version, 1, "nothing is changed in place");
  assert.match(addGuests([{ ...first.packs[1], enabled: false }], { packs: [doc([third])] }, "Zed").problem, /switched off/);
  const many = Array.from({ length: GUEST_LIMITS.entries + 1 }, (_, i) => ({ id: `hb-sample-s${i}` }));
  const full = { id: "full", version: 1, hash: "0".repeat(64), data: { pack: { id: "full" }, spells: many }, guest: { from: [], companions: {} } };
  assert.match(addGuests([full], { packs: [doc([DART])] }, "Zed").problem, /is full/);
  assert.match(vetPacks([full]).problems.join(" "), /is full|full/);
});

test("the store is kept and read back; the table's own entry takes a guest's place", () => {
  const r = addGuests([], { packs: [doc([DART, FROST])] }, "Kerrin").packs;
  assert.deepEqual(cleanPacks(JSON.parse(JSON.stringify(r))), { packs: r, dropped: [] });
  assert.equal(cleanPacks([{ ...r[0], guest: { seats: 1 } }]).packs.length, 0);
  assert.deepEqual(entryIds(shadowGuests(r, new Set([DART.id]))[0].data), [FROST.id]);
  assert.deepEqual(shadowGuests(r, new Set([DART.id, FROST.id])), []);
  assert.equal(shadowGuests(r, new Set(["hb-x-y"]))[0], r[0]);
});

test("a companion is made by its master: as a form of its own, or bonded to it; nobody else", () => {
  const ID = "hb-x-hound", masters = { [ID]: ["h1"] }, state = (e, parked) => ({ entities: e, ...(parked && { parked }) });
  const none = madeOf(state({}), masters);
  for (const ok of [{ h1: { id: "h1", tpl: "pc", form: { block: ID } } }, { m1: { id: "m1", tpl: ID, bond: { to: "h1" } } }]) assert.equal(madeByStranger(state(ok), masters, none), false);
  for (const bad of [{ m1: { id: "m1", tpl: ID } }, { m1: { id: "m1", tpl: ID, bond: { to: "h2" } } }, { h2: { id: "h2", form: { block: ID } } }]) {
    assert.equal(madeByStranger(state(bad), masters, none), true);
    assert.equal(madeByStranger(state(bad), masters, madeOf(state({}, { p: { entities: bad } }), masters)), false, "one already there, moved from a parked place, is not made");
  }
});

test("a guest record that cannot sit beside the table's packs is dropped alone: the table's own are kept", () => {
  const own = record(doc([DART])), guest = { ...record(doc([DART])), guest: { from: ["Kerrin"], companions: {} } };
  const got = cleanPacks([own, guest]);
  assert.deepEqual([got.packs, got.dropped.map((d) => d.id)], [[own], ["sample"]]);
});

test("the store is judged with every pack on: an entry of a switched-off table pack is not let in", () => {
  const r = addGuests([{ ...record(doc([DART])), enabled: false }], { packs: [doc([DART])] }, "Kerrin");
  assert.equal(r.ok, false);
});
