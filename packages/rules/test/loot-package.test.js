// A loot package made of a fight's loot, and of a pile (docs/specs/shops.md, P8 part 2; issue #2382). Every thing and coin is counted
// before and after each action.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply as applyRaw } from "../src/engine.js";
import { playerShop } from "../src/shopids.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { view, viewShops } from "../src/view.js";
import { newGame } from "../src/scenario.js";
import { migrate } from "../src/migrate.js";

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
