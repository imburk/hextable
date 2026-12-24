// #2105 (a leftover of #2095): a table player is sent `left` on the `gear` events of their own party (it is on the sheet they are sent anyway), so a counted name spent by a use is not told as "no longer
// has"; and a sale says how many are left.
import { test } from "node:test";
import assert from "node:assert/strict";
import { typed } from "./fixtures/typed.js";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { playerShop } from "../src/shopids.js";
import { view, viewEvents } from "../src/view.js";
import { goneWords, stillHeld } from "../../client/hints.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const gear = (events) => events.find((e) => e.type === "gear" && e.taken);
const words = (s, ev) => goneWords("Brenna", ev, "", stillHeld(view(s, PAT), ev, () => null));

test("a use that spends one of a counted name: the player is sent how many are left, and reads it", () => {
  const s = newGame(8);
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  ok(apply(s, { type: "loadMap", map: newMap({ id: "p", name: "Pits", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }],
    objects: [{ id: "pit", def: "hidden-pit", level: "ground", at: { q: 1, r: 0 }, state: "found" }] }) }, DM));
  typed(s, "fighter");
  ok(apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 0, r: 0 } }, DM));
  s.entities.fighter.gear = ["Iron Spikes (10)"];
  const r = ok(apply(s, { type: "use", actor: "fighter", object: "pit", verb: "wedge" }, PAT));
  for (const who of [PAT, KIM]) assert.equal(gear(viewEvents(r.events, s, who)).left, 9);       // the party's sheets are every player's
  assert.equal(words(s, gear(viewEvents(r.events, s, PAT))), "Brenna has 9 Iron Spike left.");
});

test("a sale says how many are left, to the DM and to the players; none for the last one", () => {
  const s = newGame(5);
  typed(s, "fighter");
  s.entities.fighter.owner = "pat";
  const market = { format: "hextable-market", v: 1, id: "port", name: "Port", version: 1, lists: [{ id: "standard", name: "Standard", lines: [{ id: "potion-of-healing", item: "potion-of-healing" }, { id: "rope", name: "Rope", price: "1 GP", kind: "gear" }] }],
    stores: [{ id: "outfitter", name: "Outfitter", blurb: "Rope.", lists: ["standard"], markup: 100, buys: { equipment: 50, trade: 100, magic: 70 }, haggle: { step: 10, dc: 15, bonus: 5 }, special: [] }], loot: [], notes: "" };
  ok(apply(s, { type: "market", add: market }, DM));
  const shop = ok(apply(s, { type: "openShop", kind: "store", market: "port", template: "outfitter" }, DM)).events[0].shop;
  ok(apply(s, { type: "showShop", shop, to: "all" }, DM));
  for (let i = 0; i < 2; i++) ok(apply(s, { type: "give", actor: "fighter", item: "Potion of Healing" }, DM));
  const sell = () => ok(apply(s, { type: "sell", actor: "fighter", shop, item: "Potion of Healing" }, DM));
  const first = sell();
  assert.equal(gear(first.events).left, 1);
  assert.equal(gear(viewEvents(first.events, s, PAT)).left, 1);
  assert.equal(words(s, gear(viewEvents(first.events, s, PAT))), "Brenna has 1 Potion of Healing left.");
  const last = sell();
  assert.equal("left" in gear(last.events), false);
  assert.equal(words(s, gear(viewEvents(last.events, s, PAT))), "Brenna no longer has Potion of Healing.");
  assert.ok(playerShop(s, shop));
});

test("a sale of one of two sheet items says one is left", () => {
  const s = newGame(5);
  const e = s.entities.fighter;
  e.owner = "pat";
  const market = { format: "hextable-market", v: 1, id: "port", name: "Port", version: 1, lists: [{ id: "standard", name: "Standard", lines: [{ id: "potion-of-healing", item: "potion-of-healing" }] }],
    stores: [{ id: "outfitter", name: "Outfitter", blurb: "Potions.", lists: ["standard"], markup: 100, buys: { equipment: 50, trade: 100, magic: 70 }, haggle: { step: 10, dc: 15, bonus: 5 }, special: [] }], loot: [], notes: "" };
  ok(apply(s, { type: "market", add: market }, DM));
  const shop = ok(apply(s, { type: "openShop", kind: "store", market: "port", template: "outfitter" }, DM)).events[0].shop;
  ok(apply(s, { type: "showShop", shop, to: "all" }, DM));
  for (let i = 0; i < 2; i++) ok(apply(s, { type: "give", actor: "fighter", item: "potion-of-healing" }, DM));
  const keys = s.entities.fighter.sheet.items.filter((x) => x.item === "potion-of-healing").map((x) => x.id);
  assert.equal(keys.length >= 2, true);
  const r = ok(apply(s, { type: "sell", actor: "fighter", shop, item: keys[0] }, DM));
  assert.equal(gear(r.events).left, keys.length - 1);
  assert.equal(gear(viewEvents(r.events, s, PAT)).left, keys.length - 1);
});
