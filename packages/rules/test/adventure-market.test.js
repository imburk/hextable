// Markets and stores in an adventure module (docs/specs/adventure-module.md, A10): linted by `lintMarket`, added under the module's alias, each
// store of `shops` opened shown to nobody, and kept across Undo and a rewind. The example's mill with a stall of our own, from the SRD's items.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { lintAdventure, moduleRecord, readAdventureJson, startAdventure } from "../src/adventure.js";
import { apply } from "../src/engine.js";
import { createHistory, mark } from "../src/history.js";
import { view } from "../src/view.js";

const FIXTURE = readFileSync(new URL("./fixtures/adventure-flooded-mill.json", import.meta.url), "utf8");
const DM = { role: "dm", userId: "dm" }, TABLE = { ...DM, server: true };
const HASH = "a".repeat(64);
const market = () => ({ format: "hextable-market", v: 1, id: "mill-goods", name: "Mill goods", version: 1,
  lists: [{ id: "basic", name: "Basic goods", lines: [{ id: "longsword", item: "longsword" }, { id: "potion-of-healing", item: "potion-of-healing" }] }],
  stores: [{ id: "stall", name: "Stall", lists: ["basic"], markup: 100 }], loot: [] });
function mill(f = () => {}) {
  const { manifest, data } = readAdventureJson(FIXTURE).unpacked;
  data.maps.mill.areas = [{ id: "stall", name: "The stall", level: "ground", hexes: ["0,0"] }];
  data.markets = [market()];
  data.shops = [{ id: "miller-stall", market: "mill-goods", template: "stall", name: "The miller's stall", at: { map: "mill", area: "stall" } }];
  const u = { manifest, data, found: ["a-gate", "a-oswin"] };
  f(u.data, u.manifest);
  return u;
}
const ok = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const add = (s, alias, u = mill(), hash = HASH) => ok(s, { type: "campaign", add: moduleRecord(alias, u, hash) }, TABLE);
const empty = () => startAdventure(mill((d) => { delete d.markets; delete d.shops; }), 3, { hash: "c".repeat(64) });

test("the example with a store lints and starts with the stall unshown to players", () => {
  const r = lintAdventure(mill(), { found: ["a-gate", "a-oswin"] });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.unsupported, []);
  const s = startAdventure(mill(), 3, { hash: HASH });
  assert.deepEqual(s.markets.map((m) => m.id), ["flooded-mill/mill-goods"]);
  assert.deepEqual(s.shops.map((x) => [x.name, x.shown, x.at, x.from]), [["The miller's stall", "none", { area: "stall" }, { market: "flooded-mill/mill-goods", template: "stall", module: "flooded-mill/miller-stall" }]]);
  assert.deepEqual(s.campaign.modules["flooded-mill"].stores, ["miller-stall"]);
  const seen = JSON.stringify(view(s, { role: "player", userId: "pat" }));
  for (const word of ["miller's stall", "mill-goods", "Mill goods", "miller-stall"]) assert.ok(!seen.includes(word), word);
});

test("a market that fails lintMarket refuses the module with the market's sentence", () => {
  const says = (f, re) => { const r = lintAdventure(mill(f), { found: ["a-gate", "a-oswin"] }); assert.equal(r.ok, false); assert.ok(r.problems.some((p) => re.test(p)), r.problems.join(" | ")); };
  says((d) => { d.markets[0].lists[0].lines[0].item = "no-such-blade"; }, /^markets\/mill-goods: lists\/basic\/lines\/longsword: no such item "no-such-blade"$/);
  says((d) => { d.markets[0].assets = {}; }, /^markets\/mill-goods: a module's market carries no pictures/);
  says((d) => { d.markets.push(market()); }, /^markets\/mill-goods: its id is used twice\./);
  says((d) => { d.shops[0].market = "other"; }, /^shops\/miller-stall\/market: the market "other" is not in this module\./);
  says((d) => { d.shops[0].template = "smithy"; }, /^shops\/miller-stall\/template: "smithy" is not a store of the market/);
  says((d) => { d.shops[0].at.area = "nowhere"; }, /^shops\/miller-stall\/at: "nowhere" is not a shop area of this map\./);
  says((d) => { d.maps.two = { ...structuredClone(d.maps.mill), id: "two" }; }, /the shop area "stall" is on more than one map of this module \(mill, two\)/);
});

test("two modules' markets with the same id do not collide, nor with the DM's own", () => {
  const s = empty();
  ok(s, { type: "market", add: market() });
  add(s, "one");
  add(s, "two", mill((d, m) => { m.module.id = "other-mill"; }), "b".repeat(64));
  assert.deepEqual(s.markets.map((m) => m.id), ["mill-goods", "one/mill-goods", "two/mill-goods"]);
  assert.deepEqual(s.shops.map((x) => x.from.market), ["one/mill-goods", "two/mill-goods"]);
});

test("a market the engine refuses adds nothing of the module", () => {
  const s = empty(), before = JSON.stringify(s);
  const rec = moduleRecord("one", mill(), HASH);
  rec.markets[0].lists[0].lines[0].item = "no-such-blade";
  assert.equal(apply(s, { type: "campaign", add: rec }, TABLE).ok, false);
  assert.equal(JSON.stringify(s), before);
});

test("prep of a store is kept, and a newer edition opens only the stores it has not opened, with the edit", () => {
  const s = empty();
  add(s, "one");
  ok(s, { type: "prep", module: "one", item: "shops/smithy", set: { name: "Mira's forge" } });
  const next = mill((d, m) => { m.module.version = 2; d.markets[0].name = "Mill goods, again"; d.shops.push({ id: "smithy", market: "mill-goods", template: "stall" }); });
  ok(s, { type: "campaign", update: moduleRecord("one", next, "b".repeat(64)) }, TABLE);
  assert.deepEqual(s.shops.map((x) => x.name), ["The miller's stall", "Mira's forge"]);
  assert.deepEqual(s.markets.map((m) => [m.id, m.name]), [["one/mill-goods", "Mill goods, again"]]);
});

test("a module nobody has used is removed with its goods; a shown store is use", () => {
  const s = empty();
  add(s, "one");
  ok(s, { type: "campaign", remove: "one" }, TABLE);
  assert.deepEqual([s.markets, s.shops], [[], []]);
  add(s, "one");
  ok(s, { type: "showShop", shop: s.shops[0].id, to: "all" });
  assert.match(apply(s, { type: "campaign", remove: "one" }, TABLE).error, /has been used at this table/);
});

const recorder = (s) => {
  const h = createHistory();
  return { h, step: (a) => { const before = mark(s), r = ok(s, a); h.record(before, s, a.type); h.track(a, r.events, before, s); } };
};

test("a shop opened and undone before the module was added comes back beside its stall, by redo and by a rewind", () => {
  const s = empty(), { h, step } = recorder(s);
  step({ type: "market", add: market() });
  step({ type: "openShop", kind: "store", market: "mill-goods", template: "stall", name: "Mine" });
  step({ type: "rest", kind: "long" });
  h.undo(s); h.undo(s);
  add(s, "one");
  const names = () => s.shops.map((x) => x.name);
  h.redo(s);
  assert.deepEqual(names(), ["Mine", "The miller's stall"]);
  assert.equal(new Set(s.shops.map((x) => x.id)).size, 2);
  h.redo(s);
  h.undo(s); h.undo(s);
  assert.deepEqual(names(), ["The miller's stall"]);
  assert.ok(h.rewind(s, "rest"));
  assert.deepEqual(names(), ["Mine", "The miller's stall"]);
});

test("a module's market stays at its newer edition across an undo of an older step", () => {
  const s = empty(), { h, step } = recorder(s);
  add(s, "one");
  step({ type: "market", add: market() });
  const next = mill((d, m) => { m.module.version = 2; d.markets[0].name = "Mill goods, again"; });
  ok(s, { type: "campaign", update: moduleRecord("one", next, "b".repeat(64)) }, TABLE);
  h.undo(s);
  assert.deepEqual(s.markets.map((m) => [m.id, m.name]), [["one/mill-goods", "Mill goods, again"]]);
  h.redo(s);
  assert.deepEqual(s.markets.map((m) => m.name), ["Mill goods, again", "Mill goods"]);
});

test("a store's empty name is refused by the linter, not by the add", () => {
  for (const name of ["", "  "]) {
    const r = lintAdventure(mill((d) => { d.shops[0].name = name; }), { found: ["a-gate", "a-oswin"] });
    assert.ok(r.problems.some((p) => /^shops\/miller-stall\/name: needs a name\./.test(p)), r.problems.join(" | "));
  }
});

test("undo, redo and a rewind of steps from before the module was added keep its market and stall", () => {
  const s = empty(), h = createHistory();
  const step = (a) => { const before = mark(s), r = ok(s, a); h.record(before, s, a.type); h.track(a, r.events, before, s); };
  step({ type: "market", add: market() });
  step({ type: "openShop", kind: "store", market: "mill-goods", template: "stall", name: "Mine" });
  step({ type: "rest", kind: "long" });
  add(s, "one");
  const goods = () => [s.markets.map((m) => m.id), s.shops.map((x) => x.name)];
  const theirs = [["mill-goods", "one/mill-goods"], ["Mine", "The miller's stall"]];
  assert.deepEqual(goods(), theirs);
  assert.ok(h.rewind(s, "rest"));
  assert.deepEqual(goods(), theirs);
  assert.deepEqual(s.campaign.order, ["flooded-mill", "one"], "the module's record stays too");
  h.undo(s); h.undo(s); h.undo(s); h.undo(s);
  assert.deepEqual(goods(), [["one/mill-goods"], ["The miller's stall"]]);
  h.redo(s); h.redo(s);
  assert.deepEqual(goods(), theirs);
  const kept = createHistory();
  assert.equal(kept.restore(JSON.parse(JSON.stringify(h.dump()))), true, "a dumped history reads back");
});
