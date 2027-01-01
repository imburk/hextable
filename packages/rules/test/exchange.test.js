// Changing coins (#2417, docs/specs/shops.md): the pure arithmetic in market.js, and the `exchange` action of engine/trade.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { createHistory, mark, describeStep } from "../src/history.js";
import { COINS, COIN_CP, PURSE_MOST, exchange, fewest, purseCp } from "../src/market.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";
import * as H from "../src/hex.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (s, a, ctx, error) => {
  const before = JSON.stringify(s), r = apply(s, a, ctx);
  assert.equal(r.ok, false, JSON.stringify(a));
  assert.equal(r.error, error);
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
};

test("every pair of kinds: the value is the same, only whole coins are made, and the rest stays", () => {
  const purse = Object.fromEntries(COINS.map((k) => [k, 1234]));
  for (const from of COINS) for (const to of COINS) {
    const r = exchange(purse, from, 1234, to);
    if (to === "ep") { assert.equal(r.error, "Coins are not changed into EP: a shop need not hold it."); continue; }
    if (from === to) { assert.equal(r.error, "Choose two different coins."); continue; }
    assert.ok(r.ok, `${from} into ${to}: ${r.error}`);
    assert.equal(purseCp(r.purse), purseCp(purse), `${from} into ${to}`);
    assert.equal(r.taken[from] * COIN_CP[from], r.given[to] * COIN_CP[to]);
    assert.ok(1234 - r.taken[from] < Math.max(1, COIN_CP[to] / COIN_CP[from]) + (from === "ep" ? 20 : 0), `${from} into ${to} takes all it can`);
    assert.equal(r.purse[from] ?? 0, 1234 - r.taken[from]);
  }
  assert.equal(purse.gp, 1234, "the purse given is not changed");
});

test("the leftovers, the fewest coins that make one, and electrum on the way out", () => {
  assert.deepEqual(exchange({ gp: 57 }, "gp", 57, "pp"), { ok: true, taken: { gp: 50 }, given: { pp: 5 }, purse: { gp: 7, pp: 5 } });
  assert.deepEqual(exchange({ pp: 1 }, "pp", 1, "gp").purse, { gp: 10 });
  assert.deepEqual(exchange({ ep: 3 }, "ep", 3, "gp").purse, { ep: 1, gp: 1 });
  assert.deepEqual(exchange({ ep: 3 }, "ep", 3, "sp").purse, { sp: 15 });
  assert.equal(exchange({ gp: 9 }, "gp", 9, "pp").error, "It takes 10 GP to make 1 PP.");
  assert.equal(exchange({ ep: 19 }, "ep", 19, "pp").error, "It takes 20 EP to make 1 PP.");
  assert.equal(exchange({ cp: 999 }, "cp", 999, "pp").error, "It takes 1,000 CP to make 1 PP.");
  assert.equal(exchange({ sp: 1 }, "sp", 1, "gp").error, "It takes 10 SP to make 1 GP.");
  assert.equal(exchange({ gp: 5 }, "gp", 6, "sp").error, "There are only 5 GP to change.");
  assert.equal(exchange({ gp: 1 }, "gp", 2, "sp").error, "There is only 1 GP to change.");
  assert.equal(exchange({}, "gp", 1, "sp").error, "There is no GP to change.");
  for (const n of [0, -1, 1.5, "5", undefined, NaN, PURSE_MOST + 1]) assert.equal(exchange({ gp: 5 }, "gp", n, "sp").error, "How many: a whole number from 1.", String(n));
  assert.equal(exchange({ gp: 5 }, "__proto__", 1, "sp").error, "Name the coins: cp, sp, ep, gp or pp.");
});

test("no kind passes the most a purse holds", () => {
  const full = "A purse holds at most 10,000,000 coins of a kind.";
  assert.equal(exchange({ pp: 2_000_000, gp: 1 }, "pp", 1_000_000, "gp").error, full);
  assert.ok(exchange({ pp: 1_000_000 }, "pp", 1_000_000, "gp").ok);
  assert.equal(fewest({ pp: PURSE_MOST, gp: 10 }).error, full);
});

test("the fewest coins: platinum, gold, silver, copper; refused when it already is", () => {
  assert.deepEqual(fewest({ gp: 57, sp: 12 }), { ok: true, taken: { sp: 10, gp: 49 }, given: { pp: 5 }, purse: { sp: 2, gp: 8, pp: 5 } });
  assert.deepEqual(fewest({ ep: 4 }), { ok: true, taken: { ep: 4 }, given: { gp: 2 }, purse: { gp: 2 } });
  assert.equal(fewest({ ep: 1 }).error, "These are already the fewest coins.", "one electrum is fewer coins than five silver");
  assert.equal(fewest({ pp: 5, gp: 7 }).error, "These are already the fewest coins.");
  assert.equal(fewest({}).error, "There are no coins to change.");
});

// The valley with Brenna (Pat's) in the shop's area and Pip (Kim's) outside it, the Outfitter shown to all, a hidden stall and a strongbox.
function table(area = true) {
  const s = newGame(5), f = s.entities.fighter;
  f.owner = "pat"; s.entities.rogue.owner = "kim";
  s.map.areas = [{ id: "quay", name: "The quay", level: "ground", hexes: [H.key(f.pos)] }];
  s.entities.rogue.pos = { q: -4, r: 0, z: 0 };
  const open = (name, kind = "store") => ok(apply(s, { type: "openShop", kind, name, ...(area && kind === "store" ? { at: { area: "quay" } } : {}) }, DM)).events[0].shop;
  const shop = open("Outfitter"), hidden = open("Stall"), box = open("Box", "loot");
  for (const id of [shop, box]) ok(apply(s, { type: "showShop", shop: id, to: "all" }, DM));
  for (const id of ["fighter", "rogue"]) ok(apply(s, { type: "give", actor: id, coins: { gp: 57 } }, DM));
  return { s, shop, hidden, box };
}
const change = (extra = {}) => ({ type: "exchange", actor: "fighter", from: "gp", n: 57, to: "pp", shop: "sh1", ...extra });

test("a player changes their hero's coins at a shop shown to them; the purse event says what was taken and given", () => {
  const { s } = table();
  const r = ok(apply(s, change(), PAT));
  assert.deepEqual(s.entities.fighter.coins, { gp: 7, pp: 5 });
  const ev = { type: "coins", id: "fighter", coins: { gp: 7, pp: 5 }, why: "exchange", taken: { gp: 50 }, given: { pp: 5 } };
  assert.deepEqual(r.events.filter((e) => e.type === "coins"), [ev]);
  for (const who of [PAT, KIM]) assert.deepEqual(viewEvents(r.events, s, who).filter((e) => e.type === "coins"), [ev], "told as the other coin events are, to the party");
  assert.equal(apply(s, { type: "exchange", actor: "fighter", fewest: true, shop: "sh1" }, PAT).error, "These are already the fewest coins.");
});

test("refusals: no shop, a hidden shop, its own id, a package of loot, another's hero, the place, a fight, down", () => {
  const { s, shop, box } = table();
  for (const id of [undefined, shop, "sh3", "sh9", "__proto__"]) no(s, change({ shop: id }), PAT, "No such shop.");
  no(s, change({ shop: "sh2" }), PAT, "The Box is not a store.");
  no(s, change({ shop: box }), PAT, "No such shop.");
  no(s, change({ actor: "rogue" }), PAT, `${s.entities.rogue.name} isn't yours to control.`);
  no(s, change({ actor: "rogue" }), KIM, `${s.entities.rogue.name} is not at the Outfitter.`);
  no(s, change({ n: 5 }), PAT, "It takes 10 GP to make 1 PP.");
  no(s, change({ to: "ep" }), PAT, "Coins are not changed into EP: a shop need not hold it.");
  no(s, { type: "exchange", actor: "fighter", fewest: true, from: "gp", shop: "sh1" }, PAT, "Ask for the fewest coins, or name what to change, not both.");
  const down = table().s;
  down.entities.fighter.hp = 0;
  no(down, change(), PAT, `${down.entities.fighter.name} is down.`);
  const fight = table().s;
  ok(apply(fight, { type: "startEncounter", center: { q: 0, r: 0 } }, DM));
  no(fight, change(), PAT, "Not in the middle of a fight.");
});

test("the DM changes any hero's coins, with no shop, anywhere, down and in a fight", () => {
  const { s, box } = table();
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 } }, DM));
  s.entities.rogue.hp = 0;
  ok(apply(s, { type: "exchange", actor: "rogue", fewest: true }, DM));
  assert.deepEqual(s.entities.rogue.coins, { gp: 7, pp: 5 });
  no(s, { type: "exchange", actor: "rogue", fewest: true }, DM, "These are already the fewest coins.");
  no(s, change({ shop: box }), DM, "The Box is not a store.");
  no(s, change({ shop: "nothing" }), DM, "No such shop.");
});

test("undo takes it back, and the step has a label", () => {
  const { s } = table(), h = createHistory(), before = mark(s), a = change();
  const r = ok(apply(s, a, PAT));
  h.record(before, s, describeStep(a, r.events, before, s));
  h.undo(s);
  assert.deepEqual(s.entities.fighter.coins, { gp: 57 });
  assert.equal(describeStep(a, r.events, before, s).label, `${s.entities.fighter.name} changed coins`);
});
