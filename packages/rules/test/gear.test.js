// Ordinary gear (#2375; docs/specs/shops.md, P8): the pack's table against the SRD's text, its linter, the one lookup for a name in
// `gear`, and a store's buying and selling of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CONTENT, PACKS, PREGENS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import * as G from "../src/content/srd52/gear.js";
import { apply, marketEnv } from "../src/engine.js";
import { gearNamed } from "../src/gearnames.js";
import { gearThing, lintMarket, listPrice, parsePrice, sellOffer } from "../src/market.js";
import { newGame } from "../src/scenario.js";
import { weapons, armour } from "../src/content/srd52/equipment.js";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../../reference/srd52/${p}`, import.meta.url)), "utf8");
const [srd] = PACKS;
const pounds = (w) => (w === "—" ? 0 : w === "1/2" ? 0.5 : Number(w.replace("½", "")) + (w.includes("½") ? 0.5 : 0));
const byName = new Map(G.gear.map((e) => [e.name.toLowerCase(), e]));
const same = (name, weight, cost) => {
  const e = byName.get(name.toLowerCase());
  assert.ok(e, `no entry "${name}"`);
  if (weight !== null) assert.equal(e.weight, weight, `${name}: weight`);
  assert.equal(parsePrice(e.cost), parsePrice(cost), `${name}: cost`);
  return e;
};

test("every row of every table is there, and the pack lints", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(G).filter(([k]) => k !== "gear").map(([k, v]) => [k, v.length])),
    { adventuringGear: 78, ammunition: 5, arcaneFocuses: 5, druidicFocuses: 3, holySymbols: 3, artisanTools: 17, otherTools: 6, gamingSets: 4, musicalInstruments: 10 });
  assert.equal(G.gear.length, 131);
  assert.equal(Object.keys(CONTENT.gear).length, 131);                        // ids are unique
  assert.ok(G.gear.every((e) => e.checked === true && e.source === "SRD 5.2.1"));
  assert.deepEqual(lintPack(srd), []);
});

// The two-column page of srd52.txt: each line holds up to two rows of the table. "Lantern, Bullseye" is the Bullseye Lantern.
test("the Adventuring Gear table's weights and costs are the SRD's", () => {
  const txt = read("srd52.txt"), at = txt.indexOf("Adventuring Gear                                  Item");
  const page = txt.slice(at, txt.indexOf("System Reference Document", at));
  const rows = [...page.matchAll(/([A-Z](?:[A-Za-z’,()0-9]| (?! ))*?)\s+(Varies|—|1\/2 lb\.|\d+½? lb\.(?: \(full\))?)\s+(Varies|[\d,]+ (?:CP|SP|GP))/g)];
  assert.equal(rows.length, 82);
  let varies = 0;
  for (const [, label, w, cost] of rows) {
    if (cost === "Varies") { varies++; continue; }                            // the family's own forms are the entries
    const name = label.trim().replaceAll("’", "'").replace(/^(\w+), (.+)$/, "$2 $1");
    same(name, pounds(w.replace(/ lb\..*/, "")), cost);
  }
  assert.equal(varies, 4);                                                    // Ammunition, Arcane Focus, Druidic Focus, Holy Symbol
});

test("the Ammunition and focus tables are the SRD's", () => {
  const txt = read("srd52.txt");
  const ammo = [...txt.matchAll(/(Arrows|Bolts|Bullets, Firearm|Bullets, Sling|Needles)\s+(\d+)\s+(?:Quiver|Case|Pouch)\s+(\d+½?) lb\.\s+(\d+ (?:CP|GP))/g)];
  assert.equal(ammo.length, 5);
  for (const [, label, n, w, cost] of ammo) assert.equal(same(label.replace(/^(\w+), (.+)$/, "$2 $1"), pounds(w), cost).bundle, Number(n));
  const foci = [...txt.matchAll(/ (Crystal|Orb|Rod|Staff|Wand|Sprig of mistletoe|Wooden staff|Yew wand|Amulet|Emblem|Reliquary)(?: \([^)]*\))?\s+(—|\d+ lb\.)\s+(\d+ GP)/g)];
  assert.equal(foci.length, 11);
  for (const [, name, w, cost] of foci) same(name, pounds(w.replace(" lb.", "")), cost);
});

test("the tools' costs and weights are the SRD's", () => {
  const txt = read("srd52-flow.txt"), from = txt.indexOf("\nArtisan’s Tools\n");
  const page = txt.slice(from, txt.indexOf("The Adventuring Gear table in this section", from));
  const heads = [...page.matchAll(/^([A-Z][A-Za-z’ ]+) \((\d+ (?:GP|SP)|Varies)\)$/gm)];
  assert.equal(heads.length, 17 + 6 + 2);
  for (const [i, head] of heads.entries()) {
    const [, label, cost] = head, name = label.replaceAll("’", "'");
    if (cost === "Varies") continue;
    // Where the two columns cross, Weaver's and Thieves' Tools are headed one after the other: their weights are checked below.
    const w = ["Weaver's Tools", "Thieves' Tools"].includes(name) ? null : Number(/Weight: (\d+) lb\./.exec(page.slice(head.index, heads[i + 1]?.index))[1]);
    same(name, w, cost);
  }
  assert.deepEqual([CONTENT.gear["weavers-tools"].weight, CONTENT.gear["thieves-tools"].weight], [5, 1]);     // srd52.txt, page 93 to 94
  const variants = page.replace(/-\n\s*(?:\d+\s*\n+)?/g, "").replace(/\s+/g, " ");
  for (const e of G.musicalInstruments) assert.ok(new RegExp(`${e.name.toLowerCase()} \\(${e.cost}, ${e.weight} lb\\.\\)`, "i").test(variants), e.name);
  for (const e of G.gamingSets) { assert.ok(new RegExp(`${e.name} \\(${e.cost}\\)`, "i").test(variants), e.name); assert.equal(e.weight, 0); }
});

test("worked weights, prices, bundles, packs and focuses", () => {
  const g = CONTENT.gear;
  assert.deepEqual([g.rope.weight, g.rope.cost, g.torch.cost, g.spyglass.cost, g["entertainers-pack"].weight], [5, "1 GP", "1 CP", "1,000 GP", 58.5]);
  assert.deepEqual([g.arrows.bundle, g["iron-spikes"].bundle, g.needles.bundle], [20, 10, 50]);
  assert.deepEqual([g["component-pouch"].pouch, g.crystal.focus, g["yew-wand"].focus, g.emblem.focus], [true, "arcane", "druidic", "holy"]);
  assert.deepEqual(g["explorers-pack"].contents, [["backpack", 1], ["bedroll", 1], ["oil", 2], ["rations", 10], ["rope", 1], ["tinderbox", 1], ["torch", 10], ["waterskin", 1]].map(([item, count]) => ({ item, count })));
});

test("the linter refuses what gear is not", () => {
  const lint = (over, more = []) => lintPack({ pack: srd.pack, weapons, armour, gear: [{ ...CONTENT.gear.rope, ...over }, ...more] }).join(" | ");
  assert.equal(lint({}), "");
  assert.match(lint({ size: 2 }), /"size" is not something gear has/);
  assert.match(lint({}, [CONTENT.gear.rope]), /duplicate id/);
  assert.match(lint({ weight: "5 lb" }), /weight is a number/);
  assert.match(lint({ cost: "cheap" }), /cost is like/);
  assert.match(lint({ bundle: 1 }), /bundle is/);
  assert.match(lint({ focus: "fire" }), /focus is/);
  assert.match(lint({ pouch: false }), /pouch is/);
  assert.match(lint({ id: "club" }), /a weapon or armour has this id/);
  assert.match(lint({ contents: [{ item: "bag-of-holding", count: 1 }] }), /is not gear, a weapon or armour/);
  assert.match(lint({ contents: [{ item: "explorers-pack", count: 1 }] }, [CONTENT.gear["explorers-pack"], ...["backpack", "bedroll", "oil", "rations", "tinderbox", "torch", "waterskin"].map((id) => CONTENT.gear[id])]), /a pack holds no pack/);
  assert.equal(lint({ contents: [{ item: "dagger", count: 2 }, { item: "shield", count: 1 }] }), "");
});

test("what a name in gear is", () => {
  const is = (name, kind, id, count = 1) => assert.deepEqual(gearNamed(name, CONTENT), { kind, id, count }, name);
  is("20 Arrows", "gear", "arrows", 20); is("Arrows", "gear", "arrows", 20); is("arrow", "gear", "arrows"); is("Arrows x2", "gear", "arrows", 2);
  is("Iron Spikes (10)", "gear", "iron-spikes", 10); is("10 Iron Spikes", "gear", "iron-spikes", 10); is("Iron Spikes", "gear", "iron-spikes", 10); is("Iron Spike", "gear", "iron-spikes");
  is("Rope x2", "gear", "rope", 2); is("ROPE", "gear", "rope"); is("Torches", "gear", "torch"); is("Pouches", "gear", "pouch"); is("Rations", "gear", "rations");
  is("Thieves’ Tools", "gear", "thieves-tools"); is("thieves' tools", "gear", "thieves-tools"); is("Explorer’s Pack", "gear", "explorers-pack");
  is("4 Javelins", "weapon", "javelin", 4); is("chain mail", "armour", "chain-mail"); is("Shield", "armour", "shield");
  is("Arcane Focus (crystal)", "gear", "crystal"); is("Arcane Focus (Quarterstaff)", "gear", "staff"); is("Druidic Focus (Quarterstaff)", "gear", "wooden-staff");
  is("Druidic Focus (sprig of mistletoe)", "gear", "sprig-of-mistletoe"); is("Spell Scroll (Level 1)", "gear", "spell-scroll-level-1");
  for (const n of ["", "x3", "Canary Orb", "Arcane Focus", "Holy Symbol", "Arcane Focus (amulet)", "Spellbook", "Book (occult lore)", "Gaming Set", null, 4]) assert.equal(gearNamed(n, CONTENT), null, String(n));
});

test("the pregens' gear resolves, but for the three names the table has no one entry for", () => {
  const names = [...new Set(Object.values(PREGENS).flatMap((p) => p.gear))];
  assert.deepEqual(names.filter((n) => !gearNamed(n, CONTENT)).sort(), ["Arcane Focus", "Holy Symbol", "Spellbook"]);
});

// ---- the store ----------------------------------------------------------------------------------------------------------------

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function store(special = []) {
  const s = newGame(5);
  ok(apply(s, { type: "market", add: { format: "hextable-market", v: 1, id: "m", name: "M", version: 1, loot: [], lists: [],
    stores: [{ id: "shop", name: "Shop", lists: [], special }] } }, DM));
  ok(apply(s, { type: "openShop", kind: "store", market: "m", template: "shop" }, DM));
  return [s, s.shops[0].id];
}

test("a store sells ordinary gear at the table's price and buys it at half", () => {
  const [s, shop] = store([{ id: "rope", item: "rope" }, { id: "arrows", item: "arrows" }]);
  s.entities.fighter.coins = { gp: 10 };
  s.entities.fighter.gear = [];
  const bought = ok(apply(s, { type: "buy", actor: "fighter", shop, line: "arrows", qty: 2 }, DM)).events.find((e) => e.type === "bought");
  assert.equal(bought.price, 200);
  assert.deepEqual(s.entities.fighter.gear, ["40 Arrows"]);                     // two bundles, written by their count
  ok(apply(s, { type: "buy", actor: "fighter", shop, line: "rope" }, DM));
  assert.equal(ok(apply(s, { type: "sell", actor: "fighter", shop, item: "40 Arrows" }, DM)).events.find((e) => e.type === "sold").price, 50);
  assert.deepEqual(s.entities.fighter.gear, ["20 Arrows", "Rope"]);
  assert.equal(ok(apply(s, { type: "sell", actor: "fighter", shop, item: "Rope" }, DM)).events.find((e) => e.type === "sold").price, 50);
  s.entities.fighter.gear = ["10 Torches", "Thieves’ Tools"];
  assert.equal(ok(apply(s, { type: "sell", actor: "fighter", shop, item: "Thieves’ Tools" }, DM)).events.find((e) => e.type === "sold").price, 1250);
  const t = gearThing("10 Torches", null, null, marketEnv());
  assert.deepEqual([t.thing.item, t.count, t.rest(3), t.rest(1)], ["torch", 10, "3 Torches", "Torch"]);
});

test("a price the DM's market names wins over the table's", () => {
  const env = marketEnv();
  const shop = { lines: [{ id: "a", item: "rope", price: "3 GP" }, { id: "b", name: "Thieves' Tools", price: "100 GP" }, { id: "c", name: "Arrows", price: "2 GP" }], overrides: {} };
  assert.equal(listPrice("a", shop, null, env), 300);
  assert.equal(sellOffer({ item: "rope" }, shop, null, env).cp, 150);
  assert.equal(sellOffer(gearThing("Thieves’ Tools", shop, null, env).thing, shop, null, env).cp, 5000);
  assert.equal(sellOffer(gearThing("Arrows", shop, null, env).thing, shop, null, env).cp, 100);
  assert.equal(sellOffer(gearThing("20 Arrows", shop, null, env).thing, shop, null, env), null);        // the DM's own "Arrows": as before, a count of them is not read
  assert.equal(sellOffer(gearThing("20 Arrows", { lines: [] }, null, env).thing, { lines: [] }, null, env).cp, 50);
  assert.deepEqual(lintMarket({ format: "hextable-market", v: 1, id: "m", name: "M", version: 1, loot: [], stores: [], lists: [{ id: "l", name: "L", lines: [{ id: "x", item: "tent" }] }] }, env), []);
});
