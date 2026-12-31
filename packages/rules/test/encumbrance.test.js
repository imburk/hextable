// Declared table rules and Encumbrance (#2378; docs/specs/rules-expansion.md, Decision 8 and R12).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, SETTINGS, SETTING_TEXT } from "../src/engine.js";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack, RULE_POINTS } from "../src/content/schema.js";
import { SETTING_FIELDS } from "../src/view-fields.js";
import { tableRule } from "../src/tablerules.js";
import { newGame } from "../src/scenario.js";
import { speedOf } from "../src/modifiers.js";
import { loadOf } from "../src/carrying.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, r.error); return r.events; };

// ---------- declaration ----------
test("the linter holds a declared table rule to its shape", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const good = PACKS[0].tableRules[0];
  const lint = (...list) => lintPack({ ...PACKS[0], tableRules: list }).filter((p) => p.startsWith("tableRules")).join(" | ");
  assert.equal(lint(good), "");
  assert.match(lint({ ...good, extra: 1 }), /"extra" is not something a table rule has/);
  assert.match(lint(good, { ...good, point: "spell.materials" }), /duplicate id/);
  assert.match(lint(good, { ...good, id: "other" }), /another rule is at the point "carry"/);
  assert.match(lint({ ...good, point: "flight" }), /point is one of carry, spell\.materials/);
  assert.match(lint({ ...good, choices: good.choices.slice(0, 1) }), /at least two choices/);
  assert.match(lint({ ...good, default: "none" }), /default is one of its choices/);
  assert.match(lint({ ...good, choices: [good.choices[0], { id: "x", name: "X" }] }), /a choice is \{ id, name, text \}/);
  assert.deepEqual(RULE_POINTS, ["carry", "spell.materials"]);
});

test("a declared rule is a setting: no built-in id, sent to players, set by the setting action, absent means the default", () => {
  for (const r of Object.values(CONTENT.tableRules)) {
    assert.deepEqual([...SETTINGS[r.id]].sort(), r.choices.map((c) => c.id).sort(), `${r.id}: no built-in setting has this id`);
    assert.equal(SETTINGS[r.id][0], r.default);
    for (const c of r.choices) assert.equal(SETTING_TEXT[r.id][c.id], c.text);
    assert.equal(SETTING_FIELDS[r.id], "sent", `view-fields.js lists ${r.id}`);
  }
  const s = newGame(5);
  assert.equal(s.settings.encumbrance, undefined);
  assert.equal(tableRule(s, "encumbrance"), "off");
  must(s, { type: "setting", key: "encumbrance", value: "strict" });
  assert.equal(tableRule(s, "encumbrance"), "strict");
  assert.equal(apply(s, { type: "setting", key: "encumbrance", value: "heavy" }, DM).ok, false);
});

// ---------- the load ----------
const load = (e, larger) => loadOf(e, CONTENT, larger);
const carrier = (gear, more = {}) => ({ id: "x", kind: "pc", size: "medium", abil: { str: 10 }, gear, ...more });
const on = (value = "capacity", seed = 5) => { const s = newGame(seed); s.entities.fighter.owner = "pat"; s.entities.rogue.owner = "sam"; must(s, { type: "setting", key: "encumbrance", value }); return s; };
const burdens = (ev) => ev.filter((x) => x.type === "burden").map((x) => [x.id, x.band]);

test("the ready-made heroes' loads, by hand, each weapon and suit counted once", () => {
  const E = newGame(5).entities;
  // Chain Mail 55, Shield 6, Longsword 3, four Javelins 8, Explorer's Pack 55.
  assert.deepEqual([load(E.fighter).pounds, load(E.fighter).carry, load(E.fighter).drag], [55 + 6 + 3 + 8 + 55, E.fighter.abil.str * 15, E.fighter.abil.str * 30]);
  assert.equal(load(E.fighter).items.find((i) => i.name === "Javelin").count, 4);
  // Leather 10, Shortsword 2, Shortbow 2, 20 Arrows 1, Thieves' Tools 1.
  assert.equal(load(E.rogue).pounds, 16);
  // Chain Mail 55, Shield 6, Mace 4, Priest's Pack 29; a Holy Symbol of no form.
  assert.deepEqual([load(E.cleric).pounds, load(E.cleric).unknown], [94, ["Holy Symbol"]]);
  // Dagger 1, Spellbook 3, Scholar's Pack 22; an Arcane Focus of no form.
  assert.deepEqual([load(E.wizard).pounds, load(E.wizard).unknown], [26, ["Arcane Focus"]]);
});

test("coins, the names a Fantasy Grounds file writes, magic items and what lies dropped", () => {
  assert.equal(load(carrier([], { coins: { cp: 20, gp: 30 } })).pounds, 1);
  const l = load(carrier(["Clothes, Fine", "Rations (1 Day)", "Ink (1-ounce Bottle)", "Crossbow Bolt", "Rope, Hempen (50 Feet)", "Clothes, Common"]));
  assert.deepEqual(l.items.map((i) => [i.name, i.pounds]), [["Fine Clothes", 6], ["Rations", 2], ["Ink", 0], ["Bolts", 0.075]]);
  assert.deepEqual(l.unknown, ["Rope, Hempen (50 Feet)", "Clothes, Common"]);
  assert.equal(load(carrier(["Crossbow Bolts", "20 Arrows", "Rations (1 Day) (3)"])).pounds, 1.5 + 1 + 6);
  const sheet = { weapons: ["handaxe", "handaxe"], armour: "leather-armor", gear: ["2 Handaxes"], items: [{ id: "i1", item: "weapon-plus-1", base: "greataxe" }, { id: "i2", item: "cloak-of-protection" }] };
  assert.equal(load(carrier(["2 Handaxes"], { sheet })).pounds, 4 + 10 + 7);
  assert.equal(load(carrier(["2 Handaxes"], { sheet, loose: [{ key: "handaxe" }, { key: "item-i1" }] })).pounds, 2 + 10);
  assert.deepEqual([load(carrier(["Longsword +1", "Cloak of Protection"])).pounds, load(carrier(["Cloak of Protection"])).unknown], [3, []]);
  assert.equal(load(carrier(["Anvil"], { form: {} })).pounds, 0);
});

test("each band at its edge, for Small, Medium, Large and a size more", () => {
  // Strength 10: 150 lb carried at Small and Medium, 300 dragged; twice that at Large.
  for (const [size, larger, carry] of [["small", 0, 150], ["medium", 0, 150], ["large", 0, 300], ["medium", 1, 300], ["small", 1, 150]]) {
    for (const [lb, band] of [[carry / 2, "clear"], [carry / 2 + 0.02, "half"], [carry, "half"], [carry + 0.02, "over"], [carry * 2, "over"], [carry * 2 + 0.02, "drag"]]) {
      assert.equal(load(carrier([], { size, coins: { cp: Math.round(lb * 50) } }), larger).band, band, `${size}+${larger} ${lb}`);
    }
  }
});

test("Speed: capacity, strict, every way of moving; Powerful Build counts a size more", () => {
  const s = on("capacity"), e = s.entities.fighter;
  Object.assign(e, { gear: [], coins: undefined, abil: { ...e.abil, str: 10 }, speeds: { fly: 40 } });
  delete e.sheet;
  const at = (lb) => { e.coins = { cp: lb * 50 }; return [speedOf(s, e), speedOf(s, e, "fly")]; };
  assert.deepEqual(at(150), [30, 40]);
  assert.deepEqual(at(151), [5, 5]);
  assert.deepEqual(at(301), [0, 0]);
  s.settings.encumbrance = "strict";
  assert.deepEqual(at(75), [30, 40]);
  assert.deepEqual(at(76), [20, 30]);
  assert.deepEqual(at(151), [5, 5]);
  e.feats = [{ id: "species-powerful-build", name: "Powerful Build", ...CONTENT.species.goliath.features.find((f) => f.id === "powerful-build").grants }];
  assert.deepEqual(at(151), [20, 30], "as Large: 300 lb, over half of it");
  e.kind = "monster"; e.coins = { cp: 100000 };
  assert.equal(speedOf(s, e), 30, "only a hero is counted");
});

// ---------- the event and the fight ----------
test("switching the rule on says each hero already over, once; off says nothing", () => {
  const s = newGame(5);
  s.entities.wizard.coins = { gp: 6000 };                                  // 26 + 120 lb, over its 120
  assert.deepEqual(burdens(must(s, { type: "setting", key: "encumbrance", value: "capacity" })), [["wizard", "over"]]);
  assert.deepEqual(burdens(must(s, { type: "setting", key: "encumbrance", value: "capacity" })), []);
  assert.deepEqual(burdens(must(s, { type: "setting", key: "encumbrance", value: "off" })), []);
  assert.deepEqual(burdens(must(s, { type: "give", actor: "wizard", coins: { gp: 6000 } })), []);
  assert.equal(speedOf(s, s.entities.wizard), 30);
});

test("in a fight: taking up and putting down moves the feet left, and never gives any", () => {
  const s = on("capacity");
  must(s, { type: "startEncounter", center: { q: -7, r: 2 }, radius: 10 });
  const id = s.encounter.order[s.encounter.turn].id, hero = () => s.entities[id];
  if (hero().kind !== "pc") assert.fail("seed 5 starts with a hero's turn");
  const budget = () => [s.encounter.budget.move, s.encounter.budget.owed];
  const heavy = () => must(s, { type: "give", actor: id, coins: { cp: 1_000_000 } });
  const light = () => must(s, { type: "give", actor: id, coins: { cp: 1_000_000 }, take: true });
  s.encounter.budget.move = 10;                                            // 20 of 30 feet walked
  assert.deepEqual(burdens(heavy()), [[id, "drag"]]);
  assert.deepEqual(budget(), [0, 20]);
  assert.deepEqual(burdens(light()), [[id, "clear"]]);
  assert.deepEqual(budget(), [10, undefined]);
  heavy();
  must(s, { type: "dash", actor: id });
  light();
  assert.deepEqual(budget(), [40, undefined], "as a Dash with no load: 60 feet, 20 walked");
});

test("dropping and picking up a pack in a fight, and undo", () => {
  const s = on("capacity");
  s.entities.fighter.abil.str = 8;                                         // carries 120 lb, has 127
  must(s, { type: "startEncounter", center: { q: -7, r: 2 }, radius: 10 });
  s.encounter.turn = s.encounter.order.findIndex((o) => o.id === "fighter");
  Object.assign(s.encounter.budget, { move: 5, action: 1 });
  const h = createHistory(), before = mark(s), pre = JSON.stringify([s.entities, s.encounter]);
  const drop = { type: "drop", actor: "fighter", item: "Explorer's Pack" }, dropped = must(s, drop);
  h.record(before, s, describeStep(drop, dropped, before, s));
  const post = JSON.stringify([s.entities, s.encounter]);
  h.undo(s);
  assert.equal(JSON.stringify([s.entities, s.encounter]), pre, "undo gives back the load and the feet");
  h.redo(s);
  assert.equal(JSON.stringify([s.entities, s.encounter]), post);
  assert.deepEqual(burdens(dropped), [["fighter", "clear"]]);
  assert.equal(s.encounter.budget.move, 30);
  const pile = s.map.objects.find((o) => o.contents);
  assert.deepEqual(burdens(must(s, { type: "pickUp", actor: "fighter", object: pile.id })), [["fighter", "over"]]);
  assert.equal(s.encounter.budget.move, 5);
});

test("a pass moves the load from one hero to the other", () => {
  const s = on("capacity");
  s.entities.rogue.coins = { cp: 3500 };                                   // 16 + 70 of 120 lb
  must(s, { type: "place", actor: "rogue", to: { q: -5, r: 2 } });
  assert.deepEqual(burdens(must(s, { type: "pass", actor: "fighter", item: "Explorer's Pack", to: "rogue" })), [["rogue", "over"]]);
});

test("a replay gives the same state, and with the rule off the load is read nowhere", () => {
  const script = [{ type: "give", actor: "wizard", coins: { gp: 9000 } }, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, (s) => ({ type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }), (s) => ({ type: "endTurn", actor: s.encounter.order[s.encounter.turn].id })];
  const run = (rule) => { const s = newGame(9); if (rule) must(s, { type: "setting", key: "encumbrance", value: rule }); const events = script.flatMap((a) => must(s, typeof a === "function" ? a(s) : a)); return { s, events }; };
  const a = run("strict"), b = run("strict");
  assert.deepEqual(a.s, b.s);
  const never = run(null), off = run("off");
  assert.ok(![...never.events, ...off.events].some((x) => x.type === "burden"));
  delete off.s.settings.encumbrance;
  off.s.timeline = off.s.timeline.filter((x) => x.type !== "burden");
  assert.deepEqual(off.events, never.events);
  assert.deepEqual(off.s.entities, never.s.entities);
  assert.equal(never.s.encounter.budget.owed, undefined);
});

test("a move refused for want of movement says that what is carried slows the creature, when it does (#2388)", () => {
  const PAT = { role: "player", userId: "pat" };
  const refused = (rule, gp, action) => {
    const s = on(rule);
    s.entities.fighter.abil.str = 20;
    if (gp) s.entities.fighter.coins = { gp };
    must(s, { type: "startEncounter", center: { q: -7, r: 2 }, radius: 10 });
    s.encounter.turn = s.encounter.order.findIndex((o) => o.id === "fighter");
    s.encounter.budget.move = 5;
    const e = s.entities.fighter, to = action.to(e.pos);
    return [PAT, DM].map((who) => apply(structuredClone(s), { type: action.type, actor: "fighter", to }, who).error);
  };
  // Over what Strength 20 carries: Speed 5, and a standing leap of 10 ft is more than is left. Leaping and walking both say why.
  const leap = { type: "leap", to: (p) => ({ q: p.q + 2, r: p.r }) }, walk = { type: "move", to: (p) => ({ q: p.q + 8, r: p.r }) };
  for (const action of [leap, walk]) {
    for (const why of refused("capacity", 20000, action)) assert.match(why, /^Too far\. Brenna has 5 ft of movement left\..* What they carry slows them\.$/);
  }
  for (const why of [...refused("capacity", 0, walk), ...refused("off", 20000, walk)]) {
    assert.match(why, /^Too far\./);
    assert.doesNotMatch(why, /carry/);
  }
});

// ---------- what a player is sent ----------
test("a player is told of a party hero's burden, whose gear and purse they are sent already; never of a foe's", () => {
  const s = on("capacity"), PAT = { role: "player", userId: "pat" };
  const ev = must(s, { type: "give", actor: "rogue", coins: { gp: 9000 } });
  assert.deepEqual(viewEvents(ev, s, PAT).filter((x) => x.type === "burden"), [{ type: "burden", id: "rogue", band: "over", pounds: 196, carry: s.entities.rogue.abil.str * 15 }]);
  assert.deepEqual(view(s, PAT).entities.rogue.coins, { gp: 9000 });
  s.entities.rogue.side = "foe";
  assert.deepEqual(viewEvents(ev, s, PAT).filter((x) => x.type === "burden" && x.id === "rogue"), []);
});

test("buying changes the load by the goods and the coins", () => {
  const s = on("capacity");
  must(s, { type: "market", add: { format: "hextable-market", v: 1, id: "m", name: "M", version: 1, loot: [], lists: [], stores: [{ id: "shop", name: "Shop", lists: [], special: [{ id: "tent", item: "tent" }] }] } });
  must(s, { type: "openShop", kind: "store", market: "m", template: "shop" });
  Object.assign(s.entities.rogue, { coins: { gp: 2000 }, gear: s.entities.rogue.gear });      // 16 + 40 of 120 lb
  const shop = s.shops[0].id;
  assert.deepEqual(burdens(must(s, { type: "buy", actor: "rogue", shop, line: "tent", qty: 4 })), [["rogue", "over"]]);
  assert.equal(speedOf(s, s.entities.rogue), 5);
});
