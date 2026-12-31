// Bought and taken goods keep their worth (#2386, DEBT T543; docs/specs/shops.md and rules-expansion.md, build notes): what a shop or a loot package
// lands in `gear` under a name a spell's priced component asks for, selling it again, and the bare names of the pack's own gear.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { PREGENS } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";
import { viewShops } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r.events; };

const sheet = { name: "Ilya", class: "cleric", level: 1, abilities: { str: 10, dex: 14, con: 12, int: 16, wis: 16, cha: 16 } };
// A valley with a cleric who knows the spells, has slots and coins, and carries `gear`; spell materials tracked.
function game(gear = []) {
  const s = newGame(11);
  for (const id of Object.keys(s.entities)) if (!["fighter", "rogue"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  const made = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  made.sheet = sheet;
  Object.assign(made, { spells: ["revivify", "bless", "protection-from-evil-and-good"], gear: [...gear], slots: { 1: 9, 3: 9 }, coins: { gp: 5000 }, name: "Ilya" });
  s.entities.hero = made;
  must(s, { type: "place", actor: "fighter", to: { q: 1, r: 0 } });
  must(s, { type: "setting", key: "spell-materials", value: "track" });
  return s;
}
const hero = (s) => s.entities.hero;
// A shop with these lines of its own, shown to everyone.
function shop(s, lines, more = {}, kind = "store") {
  const id = must(s, { type: "openShop", kind, name: "Stall" })[0].shop;
  if (lines.length) must(s, { type: "shopEdit", shop: id, add: lines, ...more });
  must(s, { type: "showShop", shop: id, to: "all" });
  return id;
}
const DIAMOND = { id: "diamond", name: "Diamond", price: "300 GP", kind: "valuable" };
const buy = (s, id, line, qty = 1) => must(s, { type: "buy", actor: "hero", shop: id, line, qty });
const sell = (s, id, item, qty = 1) => apply(s, { type: "sell", actor: "hero", shop: id, item, qty }, DM);
const sold = (s, id, item, qty = 1) => { const r = sell(s, id, item, qty); assert.ok(r.ok, r.error); return r.events.find((e) => e.type === "sold"); };
const revive = (s) => { Object.assign(s.entities.fighter, { dead: true, hp: 0, diedAt: s.clock ?? 0 }); return apply(s, { type: "cast", actor: "hero", spell: "revivify", target: "fighter" }, DM); };
const cast = (s, spell) => apply(s, { type: "cast", actor: "hero", spell, targets: ["fighter"], target: "fighter" }, DM);
const cp = (e) => Object.entries(e.coins ?? {}).reduce((n, [k, v]) => n + v * { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 }[k], 0);

test("a bought diamond is written with its price, pays for Revivify and is gone", () => {
  const s = game(), id = shop(s, [DIAMOND]);
  const ev = buy(s, id, "diamond");
  assert.deepEqual(hero(s).gear, ["Diamond (300 GP)"]);
  assert.equal(ev.find((e) => e.type === "gear").item, "Diamond (300 GP)");
  const r = revive(s);
  assert.ok(r.ok, r.error);
  assert.deepEqual(hero(s).gear, []);
});

test("two bought are one stack, and one is used", () => {
  const s = game(), id = shop(s, [DIAMOND]);
  buy(s, id, "diamond", 2);
  assert.deepEqual(hero(s).gear, ["Diamond (300 GP) x2"]);
  assert.ok(revive(s).ok);
  assert.deepEqual(hero(s).gear, ["Diamond (300 GP)"]);
});

test("a loot package: a line with a price the DM set is written with it, one with none keeps its bare name", () => {
  const s = game(), lines = [{ id: "d", name: "Diamond", qty: 1 }, { id: "p", name: "Pearl", qty: 1 }, { id: "w", item: "holy-water", qty: 1 }];
  const id = shop(s, lines, { override: { d: { price: "300 GP" } } }, "loot");
  for (const line of ["d", "p", "w"]) must(s, { type: "take", actor: "hero", shop: id, line });
  assert.deepEqual(hero(s).gear, ["Diamond (300 GP)", "Pearl", "Holy Water"]);
  assert.ok(revive(s).ok);
  assert.deepEqual(hero(s).gear, ["Pearl", "Holy Water"]);
});

test("everything else is written as before, and a pack thing at the pack's cost keeps its bare name", () => {
  const s = game(), id = shop(s, [{ id: "rope", name: "Rope", price: "1 GP" }, { id: "torch", item: "torch" }, { id: "mace", item: "mace" }, { id: "water", item: "holy-water" },
    { id: "symbol", name: "Holy Symbol", price: "5 GP" }, { id: "reliquary", item: "reliquary" }]);
  for (const [line, qty] of [["rope", 2], ["torch", 1], ["mace", 1], ["water", 3], ["symbol", 1], ["reliquary", 1]]) buy(s, id, line, qty);
  assert.deepEqual(hero(s).gear, ["Rope x2", "Torch", "Mace", "Holy Water x3", "Holy Symbol", "Reliquary"]);
  const r = cast(s, "protection-from-evil-and-good");                             // uses one Holy Water; the rest stay bare
  assert.ok(r.ok, r.error);
  assert.deepEqual(hero(s).gear, ["Rope x2", "Torch", "Mace", "Holy Water x2", "Holy Symbol", "Reliquary"]);
});

test("a shop's own price above the pack's cost is kept for a pack thing a dearer component asks for", () => {
  const s = game(), id = shop(s, [{ id: "reliquary", item: "reliquary", price: "1,000 GP" }]);
  buy(s, id, "reliquary");
  assert.deepEqual(hero(s).gear, ["Reliquary (1,000 GP)"]);
});

test("a ready-made cleric's bare Holy Symbol pays for Bless, and a bare Diamond still pays for nothing", () => {
  const pregen = Object.values(PREGENS).find((p) => (p.gear ?? p.sheet?.gear ?? []).includes("Holy Symbol"));
  assert.ok(pregen, "a ready-made hero carries one");
  for (const gear of [pregen.gear ?? pregen.sheet.gear, ["Holy Symbol"], ["Holy Symbol (emblem)"]]) {
    const s = game(gear);
    const r = cast(s, "bless");
    assert.ok(r.ok, r.error);
    assert.deepEqual(hero(s).gear, gear);
  }
  const s = game(["Diamond"]);
  assert.equal(revive(s).error, "Ilya needs a Diamond worth 300 GP or more to cast Revivify (the Diamond carried: its price is not written).");
});

test("buying and selling back never makes money, one of a stack at a time, at any markup", () => {
  for (const markup of [10, 50, 100, 200]) {
    const s = game(), id = shop(s, [DIAMOND]);
    must(s, { type: "shopEdit", shop: id, set: { markup } });
    const had = cp(hero(s));
    buy(s, id, "diamond", 2);
    assert.equal(sold(s, id, "Diamond (300 GP) x2").price, 30000);
    assert.deepEqual(hero(s).gear, ["Diamond (300 GP)"]);
    sold(s, id, "Diamond (300 GP)");
    assert.equal(cp(hero(s)), had);
    assert.deepEqual(hero(s).gear, []);
  }
});

test("another store pays the written price as for trade goods, never its own dearer line", () => {
  const s = game(), cheap = shop(s, [{ ...DIAMOND, price: "100 GP" }]), dear = shop(s, [DIAMOND]), bare = shop(s, []);
  buy(s, cheap, "diamond", 2);
  assert.deepEqual(hero(s).gear, ["Diamond (100 GP) x2"]);
  assert.equal(sold(s, dear, "Diamond (100 GP) x2").price, 10000);
  assert.equal(sold(s, bare, "Diamond (100 GP)").price, 10000);
  // The same goods at the same price: the line's kind says what is paid, as before.
  const t = game(), gear = shop(t, [{ id: "diamond", name: "Diamond", price: "300 GP" }]);
  buy(t, gear, "diamond");
  assert.equal(sold(t, gear, "Diamond (300 GP)").price, 15000);
  // A price past what a purse holds is no price.
  const u = game(["Diamond (99,999,999,999 GP)"]);
  assert.equal(sell(u, shop(u, []), "Diamond (99,999,999,999 GP)").ok, false);
});

test("a haggle does not take such goods below what they sell at; a price set by hand does", () => {
  const s = game(), id = shop(s, [DIAMOND, { id: "rope", name: "Rope", price: "10 GP" }]);
  const quoted = (more) => must(s, { type: "quote", shop: id, for: "hero", ...more }).find((e) => e.type === "quoted").price;
  assert.equal(quoted({ line: "diamond", roleplay: true }), 30000);
  assert.equal(quoted({ line: "diamond", check: { skill: "persuasion", dc: 1 } }), 30000);
  assert.equal(quoted({ line: "rope", roleplay: true }), 950);                    // anything else haggles as before
  const had = cp(hero(s));
  buy(s, id, "diamond");
  sold(s, id, "Diamond (300 GP)");
  assert.equal(cp(hero(s)), had);
  assert.equal(quoted({ line: "diamond", price: "200 GP" }), 20000);
  buy(s, id, "diamond");
  assert.deepEqual(hero(s).gear, ["Diamond (300 GP)"]);                           // its worth, whatever was paid
  assert.equal(quoted({ item: "Diamond (300 GP)", sell: true, roleplay: true }), 30000);      // a haggled sale is never above the worth
});

test("a player is told what the store pays for their own priced thing; a hidden line does not move it", () => {
  const s = game(["Diamond (100 GP)"]);
  shop(s, [{ ...DIAMOND, price: "100 GP", kind: "gear", hidden: true }]);
  assert.deepEqual(viewShops(s, PAT)[0].offers.hero, { "Diamond (100 GP)": 10000 });
});

test("a haggled buying price is never under what the same store pays for the goods, and never over the list price (#2389)", () => {
  const s = game(), quoted = (id, line) => must(s, { type: "quote", shop: id, for: "hero", line, roleplay: true }).find((e) => e.type === "quoted").price;
  // Trade goods the pack or the shop names, with no price a spell reads: they sell at `buys.trade`, all of it by default.
  const id = shop(s, [{ id: "ivory", name: "Ivory tusk", price: "50 GP", kind: "trade" }, { id: "mace", item: "mace" }, { id: "idol", name: "Jade idol", price: "20 GP", kind: "valuable" }]);
  assert.equal(quoted(id, "ivory"), 5000);
  assert.equal(quoted(id, "idol"), 2000);
  const had = cp(hero(s));
  buy(s, id, "ivory");
  sold(s, id, "Ivory tusk");
  assert.equal(cp(hero(s)), had);
  // A store that buys equipment dearly: the floor is its offer. A 5 GP mace bought at 90 per cent is not haggled under 4.50.
  assert.equal(quoted(id, "mace"), 475, "the default store pays half: the haggle stands");
  const dear = shop(s, [{ id: "mace", item: "mace" }]);
  must(s, { type: "shopEdit", shop: dear, set: { buys: { equipment: 99 } } });
  assert.equal(quoted(dear, "mace"), 495);
  // A store that pays more than it asks: a haggle takes nothing off, and adds nothing.
  const odd = shop(s, [{ id: "mace", item: "mace" }]);
  must(s, { type: "shopEdit", shop: odd, set: { markup: 50, buys: { equipment: 80 } } });
  assert.equal(quoted(odd, "mace"), 250);
  // A hidden line of the same goods moves nothing a player is quoted.
  const two = (more) => quoted(shop(s, [...more, { id: "mace", item: "mace" }]), "mace");
  assert.equal(two([{ id: "hid", name: "Mace", price: "100 GP", hidden: true }]), two([]));
});
