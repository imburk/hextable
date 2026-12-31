// A loot package made of a fight's loot, and of a pile (docs/specs/shops.md, P8 part 2; issue #2382). Every thing and coin is counted
// before and after each action.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply as applyRaw } from "../src/engine.js";
import { playerShop } from "../src/shopids.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { view, viewShops } from "../src/view.js";
import { foeCarry } from "../src/rewards.js";
import { newGame } from "../src/scenario.js";
import { CONTENT } from "../src/content/index.js";
import { migrate } from "../src/migrate.js";
import keep from "../src/content/maps/keep.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
// apply() changes the state it is given. A player names a shop by the number they were given.
const apply = (s, a, ctx) => applyRaw(s, ctx?.role === "player" && a.shop ? { ...a, shop: playerShop(s, a.shop) ?? a.shop } : a, ctx);
const no = (s, a, ctx, error) => { const was = structuredClone(s), r = apply(s, a, ctx); assert.equal(r.ok, false, "refused"); if (error) assert.equal(r.error, error); assert.deepEqual(s, was, "nothing changed"); return r; };
const act = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
// An action recorded as the table records it, so that it can be undone.
const recorded = (h, s, a, ctx = DM) => { const before = mark(s), r = act(s, a, ctx); h.record(before, s, describeStep(a, r.events, before, s)); return r; };

// Every thing and coin there is in the hands of the party, the form, the packages and the piles, as one tally. A thing is counted by
// what it is (the item and its data, or its name); "Torch x3" in a gear list is three Torches.
function tally(s) {
  const out = {};
  const add = (k, n = 1) => { out[k] = (out[k] ?? 0) + n; if (!out[k]) delete out[k]; };
  const coins = (p) => { for (const [k, n] of Object.entries(p ?? {})) add(`coin:${k}`, n); };
  const named = (name, n = 1) => { const m = /^(.*) x(\d+)$/.exec(name); add(`name:${m ? m[1] : name}`, n * (m ? Number(m[2]) : 1)); };
  const item = (x, n = 1) => add(`item:${x.item}|${x.base ?? ""}|${x.type ?? ""}|${x.spell ?? ""}|${x.charges ?? ""}`, n);
  for (const e of Object.values(s.entities)) {
    if (e.side !== "party") continue;
    coins(e.coins);
    for (const g of e.gear ?? []) named(g);
    for (const x of e.sheet?.items ?? []) item(x);
  }
  for (const l of s.conclusion && !s.conclusion.published ? s.conclusion.loot : []) {
    const c = /^(\d+) (cp|sp|ep|gp|pp)$/i.exec(l.name);
    if (c) add(`coin:${c[2].toLowerCase()}`, Number(c[1]) * l.qty); else if (l.item) item(l, l.qty); else named(l.name, l.qty);
  }
  for (const shop of s.shops ?? []) {
    coins(shop.coins);
    for (const l of shop.lines) { const n = shop.overrides?.[l.id]?.qty ?? l.qty; if (l.item) item(l, n); else named(l.name, n); }
  }
  for (const o of s.map.objects) for (const x of o.contents ?? []) if (x.item) item(x); else named(x.name);
  return out;
}

const party = () => ["fighter", "rogue", "cleric"];
// A valley with a fight just won: the rewards wait.
function won() {
  const s = newGame({ seed: 3 });
  act(s, { type: "startEncounter", center: { q: s.entities.fighter.pos.q, r: s.entities.fighter.pos.r } });
  act(s, { type: "endEncounter" });
  assert.ok(s.conclusion && !s.conclusion.published);
  return s;
}
const loot = (s, add) => (act(s, { type: "conclusion", edit: { loot: { add } } }), s);

test("the loot nobody was given becomes a package in one step: items, names and coins, shown to everyone; XP and a holder's line stay", () => {
  const s = won(), h = createHistory();
  const hero = s.conclusion.party[0];
  loot(s, [{ name: "35 gp" }, { name: "Potion of Healing x2" }, { name: "A silver locket" }, { name: "7 sp", to: null }, { name: "Rope", to: hero }, { name: "2 gp", to: hero }]);
  const before = tally(s), xp = structuredClone(s.conclusion.xp), was = structuredClone(s);
  const r = recorded(h, s, { type: "conclusion", package: {} });
  const shop = s.shops[0];
  assert.deepEqual(tally(s), before, "nothing was made or lost");
  assert.equal(shop.kind, "loot");
  assert.equal(shop.name, "Spoils");
  assert.equal(shop.shown, "all");
  assert.equal(shop.at, undefined);
  assert.deepEqual(shop.coins, { gp: 35, sp: 7 });
  assert.deepEqual(shop.lines, [{ id: "p1", item: "potion-of-healing", qty: 2 }, { id: "p2", name: "A silver locket", qty: 1 }]);
  assert.deepEqual(s.conclusion.loot.map((l) => [l.name, l.to]), [["Rope", hero], ["2 gp", hero]]);
  assert.deepEqual(s.conclusion.xp, xp);
  assert.deepEqual(r.events.map((e) => e.type), ["shopOpened", "shopShown", "conclusionEdited"]);
  assert.equal(viewShops(s, PAT).length, 1);
  // Replay: the same action on the same state gives the same state.
  const again = structuredClone(was);
  act(again, { type: "conclusion", package: {} });
  assert.deepEqual(again, s);
  assert.deepEqual(migrate(structuredClone(s)).shops, s.shops);
  // Undo is one step.
  h.undo(s);
  assert.deepEqual(s.shops ?? [], []);
  assert.equal(s.conclusion.loot.length, 6);
  assert.deepEqual(tally(s), before);
});

test("a package from the form: every refusal changes nothing", () => {
  const s = won();
  const hero = s.conclusion.party[0], nothing = "There is nothing on the form to make a package of: every line is given to someone, or there is none.";
  no(s, { type: "conclusion", package: {} }, DM, nothing);
  loot(s, [{ name: "Rope", to: hero }]);
  no(s, { type: "conclusion", package: {} }, DM, nothing);
  loot(s, [{ name: "A gem" }]);
  no(s, { type: "conclusion", package: {} }, PAT, "Only the DM can settle the rewards.");
  no(s, { type: "conclusion", package: { name: "" } }, DM, "A name is 1 to 60 letters.");
  no(s, { type: "conclusion", package: { object: "nothing" } }, DM, "No such object.");
  no(s, { type: "conclusion", package: { to: "x" } }, DM);
  no(s, { type: "conclusion", package: {}, publish: true }, DM);
  const full = structuredClone(s);
  full.shops = Array.from({ length: 100 }, (_, i) => ({ id: `s${i + 1}`, kind: "loot", name: "x", lines: [], overrides: {}, shown: "none", quotes: [], joint: [], coins: {} }));
  no(full, { type: "conclusion", package: {} }, DM, "A table holds 100 shops at most.");
  loot(s, [{ name: "9000000 gp" }, { name: "9000000 gp" }]);
  no(s, { type: "conclusion", package: {} }, DM, "That is more coins than a package holds (10,000,000 of a kind).");
  const t = loot(won(), [{ name: "A gem" }]);
  act(t, { type: "conclusion", package: { name: "The captain's chest" } });
  assert.equal(t.shops[0].name, "The captain's chest");
});

test("taking from a package of the form: things land, coins are taken and split, undo", () => {
  const s = loot(won(), [{ name: "30 gp" }, { name: "Potion of Healing" }]), h = createHistory();
  act(s, { type: "conclusion", package: {} });
  const all = tally(s), id = s.shops[0].id, gp = (who) => s.entities[who].coins?.gp ?? 0, was = party().map(gp);
  recorded(h, s, { type: "take", actor: "rogue", shop: id, line: "p1" });
  assert.deepEqual(tally(s), all);
  assert.ok(s.entities.rogue.sheet.items.some((x) => x.item === "potion-of-healing"));
  recorded(h, s, { type: "take", shop: id, split: party() });
  assert.deepEqual(tally(s), all);
  assert.deepEqual(party().map((w, i) => gp(w) - was[i]), [10, 10, 10]);
  h.undo(s);
  h.undo(s);
  assert.deepEqual(tally(s), all);
  assert.equal(s.shops[0].lines.length, 1);
});

// ---- a package made of a pile -----------------------------------------------------------------------------------------------------

const WAND = { id: "c1", item: "wand-of-magic-missiles", charges: 3 };
// A pile at the rogue's feet: a part-used wand, a ring of a kind, and two things known by name.
function heap(s, over = {}) {
  const e = s.entities.rogue;
  const o = { id: "heap", def: "pile", level: "ground", at: { q: e.pos.q, r: e.pos.r }, state: CONTENT.objects.pile.initial,
    contents: [{ ...WAND }, { id: "c2", item: "ring-of-resistance", type: "fire" }, { id: "c3", name: "Torch x3" }, { id: "c4", name: "A silver locket" }], ...over };
  s.map.objects.push(o);
  return o;
}
const pileOf = (s, id = "heap") => s.map.objects.find((x) => x.id === id);
const things = (o) => o.contents.map(({ id: _id, ...x }) => x);
const make = (s, ctx = DM) => act(s, { type: "openShop", kind: "loot", pile: "heap" }, ctx);

test("a pile the party sees becomes a package tied to it, shown; what it holds is in one place; closing puts it back as it was", () => {
  const s = newGame({ seed: 3 }), h = createHistory();
  heap(s);
  const before = tally(s), held = things(pileOf(s)), was = structuredClone(s);
  recorded(h, s, { type: "openShop", kind: "loot", pile: "heap" });
  const shop = s.shops[0];
  assert.deepEqual(tally(s), before);
  assert.deepEqual(pileOf(s).contents, []);
  assert.equal(shop.shown, "all");
  assert.deepEqual(shop.at, { object: "heap" });
  assert.deepEqual(shop.lines[0], { id: "p1", item: "wand-of-magic-missiles", charges: 3, qty: 1 });
  assert.equal(shop.lines.length, 4);
  assert.deepEqual(view(s, PAT).map.objects.find((o) => o.id === "heap").contents, []);
  assert.equal(viewShops(s, PAT)[0].lines.length, 4);
  recorded(h, s, { type: "closeShop", shop: shop.id });
  assert.deepEqual(things(pileOf(s)), held, "charges and all");
  assert.deepEqual(s.shops, []);
  assert.deepEqual(tally(s), before);
  h.undo(s);
  assert.deepEqual(tally(s), before);
  h.undo(s);
  assert.deepEqual(s.map.objects, was.map.objects);
  assert.deepEqual(s.shops ?? [], []);
});

test("every thing goes through pile, package, hero and pile again as it was; the last one taken leaves no pile", () => {
  const s = newGame({ seed: 3 });
  heap(s);
  const before = tally(s);
  make(s);
  const id = s.shops[0].id;
  act(s, { type: "take", actor: "rogue", shop: id, line: "p1" }, DM);
  assert.equal(s.entities.rogue.sheet.items.find((x) => x.item === "wand-of-magic-missiles").charges, 3);
  assert.deepEqual(tally(s), before);
  assert.ok(pileOf(s), "the heap stays while there is something in the package");
  for (const line of ["p2", "p3", "p4"]) act(s, { type: "take", actor: "rogue", shop: id, line });
  assert.deepEqual(tally(s), before);
  assert.equal(pileOf(s), undefined, "an emptied package leaves no pile");
  assert.deepEqual(s.shops[0].lines, []);
  assert.equal(s.shops[0].at, undefined);
  // Down again, and back through a second package.
  act(s, { type: "drop", actor: "rogue", item: s.entities.rogue.sheet.items.find((x) => x.item === "wand-of-magic-missiles").id });
  assert.deepEqual(tally(s), before);
  const o = s.map.objects.find((x) => x.def === "pile");
  assert.equal(o.contents[0].charges, 3);
  act(s, { type: "openShop", kind: "loot", pile: o.id });
  assert.deepEqual(tally(s), before);
  act(s, { type: "closeShop", shop: s.shops.at(-1).id });
  assert.deepEqual(tally(s), before);
});

test("while a package is open on a pile, drop and pickUp work: dropped things make or join the pile, the package holds its own", () => {
  const s = newGame({ seed: 3 });
  heap(s);
  s.entities.rogue.gear = ["Rope"];
  const before = tally(s);
  make(s);
  act(s, { type: "drop", actor: "rogue", item: "Rope" });
  assert.deepEqual(things(pileOf(s)), [{ name: "Rope" }]);
  assert.equal(s.shops[0].lines.length, 4);
  assert.deepEqual(tally(s), before);
  act(s, { type: "pickUp", actor: "rogue", object: "heap" });
  assert.ok(pileOf(s), "emptied by hand, it stays for the package");
  assert.deepEqual(tally(s), before);
  no(s, { type: "pickUp", actor: "rogue", object: "heap" }, DM, "There is nothing there to pick up.");
  act(s, { type: "drop", actor: "rogue", item: "Rope" });
  act(s, { type: "closeShop", shop: s.shops[0].id });
  assert.equal(pileOf(s).contents.length, 5);
  assert.deepEqual(tally(s), before);
});

test("a pile package: each refusal changes nothing, the place rule, and a pile that is gone or on another map", () => {
  const s = newGame({ seed: 3 });
  heap(s);
  no(s, { type: "openShop", kind: "loot", pile: "heap" }, PAT, "Only the DM can open a shop.");
  no(s, { type: "openShop", kind: "store", pile: "heap" }, DM, "Only a loot package is made of a pile.");
  no(s, { type: "openShop", kind: "loot", pile: "nothing" }, DM, "There is no pile there.");
  no(s, { type: "openShop", kind: "loot", pile: "heap", at: { object: "heap" } }, DM, "A package of a pile is what lies there, and lies there.");
  make(s);
  const id = s.shops[0].id;
  no(s, { type: "openShop", kind: "loot", pile: "heap" }, DM, "There is nothing there to make a package of.");
  no(s, { type: "shopEdit", shop: id, coins: { gp: 5 } }, DM, "A pile holds things, not coins.");
  no(s, { type: "shopEdit", shop: id, set: { at: null } }, DM, "This package is what that pile holds: close it to put the things back.");
  const far = s.entities.cleric;
  far.pos = { q: far.pos.q + 5, r: far.pos.r, z: 0 };
  far.owner = "pat";
  no(s, { type: "take", actor: "cleric", shop: id, line: "p4" }, PAT, `${far.name} is not near the Spoils.`);
  const before = tally(s);
  // The DM took the heap off the map: closing makes it again.
  const gone = structuredClone(s);
  gone.map.objects = gone.map.objects.filter((o) => o.id !== "heap");
  act(gone, { type: "closeShop", shop: id });
  assert.deepEqual(tally(gone), before);
  // Another map in play: closing waits, and nothing changes.
  const away = structuredClone(s);
  away.map.id = "elsewhere";
  away.map.objects = [];
  no(away, { type: "closeShop", shop: id }, DM, "The Spoils was made of a pile that is not on this map: close it there, or take its things out first.");
  for (const l of ["p1", "p2", "p3", "p4"]) act(away, { type: "take", actor: "rogue", shop: id, line: l });
  act(away, { type: "closeShop", shop: id });
});

test("a pile dropped unseen: its package is shown to nobody, and follows the pile when the party learns of who dropped it", () => {
  const s = newGame({ seed: 3 });
  act(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 0 }, name: "Wisp" });
  const foe = Object.values(s.entities).find((e) => e.name === "Wisp");
  foe.hidden = true;
  heap(s, { by: foe.id });
  const before = tally(s), sent = JSON.stringify(view(s, PAT).map.objects);
  make(s);
  assert.equal(s.shops[0].shown, "none");
  assert.deepEqual(viewShops(s, PAT), []);
  assert.equal(JSON.stringify(view(s, PAT).map.objects), sent);
  delete s.entities[foe.id];                                   // gone from the map: the pile is everyone's
  act(s, { type: "advanceTime", minutes: 1 });
  const o = pileOf(s, s.shops[0].at.object);
  assert.ok(o && o.by === undefined && o.id !== "heap", "the package is tied to the pile under its new id");
  act(s, { type: "closeShop", shop: s.shops[0].id });
  assert.deepEqual(tally(s), before);
});

test("a loot line of a market may say its charges; no other line may", () => {
  const doc = { format: "hextable-market", v: 1, id: "m", name: "M", version: 1, loot: [{ id: "l", name: "L", lines: [{ id: "w", item: "wand-of-magic-missiles", qty: 1, charges: 3 }] }] };
  const s = newGame({ seed: 3 });
  act(s, { type: "market", add: doc });
  no(s, { type: "market", add: { ...doc, id: "n", loot: [{ ...doc.loot[0], lines: [{ id: "w", item: "wand-of-magic-missiles", qty: 1, charges: 99 }] }] } }, DM);
  no(s, { type: "market", add: { ...doc, id: "n", loot: [], lists: [{ id: "a", name: "A", lines: [{ id: "w", item: "wand-of-magic-missiles", charges: 1 }] }] } }, DM);
});

// The party at the keep's gate, a place of a small world with one navigation map above it.
function atKeep() {
  const s = newGame({ seed: 5 });
  s.world = { id: "w", version: 1, hash: null, root: "land", routes: [], tables: [], nodes: {
    land: { id: "land", kind: "nav", scale: "world", name: "The land", pins: [{ id: "p-keep", at: [1, 1], name: "The keep", to: "keep", entry: "gate" }] },
    keep: { id: "keep", kind: "map", scale: "tactical", parent: "land", name: "The keep", entries: [{ id: "gate", name: "The gatehouse", kind: "gate" }] } } };
  s.place = null; s.parked = {}; s.journey = null;
  const map = structuredClone(keep);
  map.entries = [{ id: "gate", name: "The gatehouse", kind: "gate" }];
  map.starts = [...map.starts, ...[{ q: -13, r: 1 }, { q: -12, r: 1 }].map((h) => ({ level: "ground", ...h, entry: "gate" }))];
  act(s, { type: "loadMap", node: "keep", map, entry: "gate" });
  return s;
}

test("two packages of one pile on a map the party has left: emptying one keeps the pile for the other", () => {
  const s = atKeep();
  const drop = (item) => { s.entities.fighter.gear.push(item); act(s, { type: "drop", actor: "fighter", item }); return s.map.objects.find((o) => o.def === "pile").id; };
  const pile = drop("Gem");
  act(s, { type: "openShop", kind: "loot", pile });
  assert.equal(drop("Crown"), pile);
  act(s, { type: "openShop", kind: "loot", pile });
  const [gem, crown] = s.shops.map((x) => x.id);
  act(s, { type: "leave" });
  act(s, { type: "take", actor: "rogue", shop: gem, line: "p1" });
  assert.ok(s.parked.keep.map.objects.some((o) => o.id === pile), "the pile waits for the Crown");
  act(s, { type: "enter", pin: "p-keep" });
  act(s, { type: "take", actor: "fighter", shop: crown, line: "p1" });
  assert.ok(s.entities.fighter.gear.includes("Crown") && s.entities.rogue.gear.includes("Gem"));
  assert.equal(s.map.objects.some((o) => o.id === pile), false, "both emptied: no pile");
});

test("a package of the form tied to a pile leaves no empty pile when its lines are removed or set to none", () => {
  for (const edit of [{ remove: ["p1"] }, { override: { p1: { qty: 0 } } }]) {
    const s = loot(won(), [{ name: "A gem" }]);
    heap(s, { contents: [] });
    act(s, { type: "conclusion", package: { object: "heap" } });
    act(s, { type: "shopEdit", shop: s.shops[0].id, ...edit });
    assert.equal(pileOf(s), undefined, JSON.stringify(edit));
    assert.equal(s.shops[0].at, undefined);
  }
});

test("a hidden creature's pile joins the open pile there while a package is tied to it: the package follows and nothing is lost", () => {
  const s = newGame({ seed: 3 }), e = s.entities.rogue, at = { q: e.pos.q, r: e.pos.r };
  e.gear = ["Rope"];
  act(s, { type: "drop", actor: "rogue", item: "Rope" });
  const open = s.map.objects.find((o) => o.def === "pile").id;
  act(s, { type: "place", actor: "rogue", to: { q: at.q, r: at.r - 4 } });
  act(s, { type: "spawn", monster: "goblin-warrior", at, name: "Wisp", hidden: true });
  const wisp = Object.values(s.entities).find((x) => x.name === "Wisp");
  wisp.gear = ["Stolen ring"];
  act(s, { type: "drop", actor: wisp.id, item: "Stolen ring" });
  const unseen = s.map.objects.find((o) => o.def === "pile" && o.by === wisp.id).id;
  assert.notEqual(unseen, open);
  act(s, { type: "openShop", kind: "loot", pile: unseen });
  wisp.gear = ["A coin purse"];
  act(s, { type: "drop", actor: wisp.id, item: "A coin purse" });
  const before = tally(s);
  act(s, { type: "remove", actor: wisp.id });                     // gone: what it dropped is everyone's
  assert.deepEqual(s.map.objects.filter((o) => o.def === "pile").map((o) => o.id), [open]);
  assert.deepEqual(things(pileOf(s, open)), [{ name: "Rope" }, { name: "A coin purse" }]);
  assert.deepEqual(s.shops[0].at, { object: open });
  assert.deepEqual(tally(s), before);
  act(s, { type: "closeShop", shop: s.shops[0].id });
  assert.deepEqual(things(pileOf(s, open)), [{ name: "Rope" }, { name: "A coin purse" }, { name: "Stolen ring" }]);
  assert.deepEqual(tally(s), before);
});

test("what went into a package still counts as added from the foe: not offered again, not sent to players, taken back by undo (#2388)", () => {
  const s = won(), h = createHistory();
  const foe = Object.values(s.entities).find((e) => e.side === "foe").id;
  Object.assign(s.entities[foe], { hp: 0, gear: ["Silver Idol", "Potion of Healing"], coins: { gp: 3 } });
  s.conclusion.foes.push({ id: foe, name: s.entities[foe].name, counts: true, xp: 0 });
  const added = () => foeCarry(s, s.conclusion).find((f) => f.id === foe).lines.map((l) => [l.name, l.added]);
  loot(s, [{ name: "Silver Idol" }, { name: "Potion of Healing", item: "potion-of-healing" }, { name: "3 gp" }]);
  const all = [["Silver Idol", 1], ["Potion of Healing", 1], ["3 gp", 1]];
  assert.deepEqual(added(), all);
  recorded(h, s, { type: "conclusion", package: {} });
  assert.deepEqual(s.conclusion.loot, []);
  assert.deepEqual(added(), all);
  assert.equal(JSON.stringify(view(s, PAT).conclusion).includes("packed"), false);
  assert.deepEqual(migrate(structuredClone(s)).conclusion.packed, s.conclusion.packed);
  h.undo(s);
  assert.equal(s.conclusion.packed, undefined);
  assert.deepEqual(added(), all);
  act(s, { type: "conclusion", edit: { loot: { remove: s.conclusion.loot.map((l) => l.id) } } });
  assert.deepEqual(added(), all.map(([n]) => [n, 0]), "a line taken off the form, never packaged, is offered again");
  // A saved game from before this has no such field.
  delete s.conclusion.packed;
  assert.ok(migrate(structuredClone(s)).conclusion);
});

test("a second package of one name is numbered when players see it, and a package they were not shown is not counted (#2388)", () => {
  const s = won();
  const names = () => s.shops.map((x) => x.name);
  act(s, { type: "openShop", kind: "loot", name: "Spoils" });       // shown to nobody
  loot(s, [{ name: "A silver locket" }]);
  act(s, { type: "conclusion", package: {} });
  assert.deepEqual(names(), ["Spoils", "Spoils"], "a hidden one does not number the one players see");
  loot(s, [{ name: "A ring" }]);
  const ev = act(s, { type: "conclusion", package: {} }).events;
  assert.deepEqual(names(), ["Spoils", "Spoils", "Spoils 2"]);
  assert.deepEqual(ev.filter((x) => x.name).map((x) => x.name), ["Spoils 2", "Spoils 2"]);
  const first = act(s, { type: "showShop", shop: s.shops[0].id, to: ["pat"] }).events;
  assert.equal(first[0].name, "Spoils 3", "numbered as it is first shown");
  assert.deepEqual(viewShops(s, PAT).map((x) => x.name).sort(), ["Spoils", "Spoils 2", "Spoils 3"]);
  act(s, { type: "showShop", shop: s.shops[0].id, to: "all" });
  assert.equal(s.shops[0].name, "Spoils 3", "a name players have read stays");
});

test("who comes second to a thing in a package is told it is gone; a line never on view reads as one that never was (#2388)", () => {
  const s = won();
  loot(s, [{ name: "Silver Idol" }, { name: "A silver locket" }]);
  act(s, { type: "conclusion", package: {} });
  const id = s.shops[0].id, take = (line, actor = "rogue") => ({ type: "take", actor, shop: id, line });
  act(s, { type: "shopEdit", shop: id, override: { p2: { gone: true } } });
  act(s, take("p1"), DM);
  const gone = "That is gone: someone took it first.";
  no(s, take("p1", "fighter"), DM, gone);
  for (const line of ["p2", "p9"]) no(s, take(line, "fighter"), DM, "No such item.");
  assert.equal(JSON.stringify(viewShops(s, PAT)).includes("taken"), false);
  assert.deepEqual(migrate(structuredClone(s)).shops[0].taken, ["p1"]);
  // A hidden package keeps no such record.
  act(s, { type: "showShop", shop: id, to: "none" });
  act(s, { type: "shopEdit", shop: id, override: { p2: null } });
  act(s, take("p2"), DM);
  assert.deepEqual(s.shops[0].taken, ["p1"]);
});
