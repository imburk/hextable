// A carried weapon readied, and a readied one put back among the carried things (#2200; `equip`, docs/specs/shops.md "Build notes: #2200").
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { current } from "../src/engine/shared.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (s, a, ctx, error) => { const was = JSON.stringify(s), r = apply(s, a, ctx); assert.equal(r.ok, false); assert.equal(r.error, error); assert.equal(JSON.stringify(s), was, "a refusal changes nothing"); };
const equip = (actor, item, on = true) => ({ type: "equip", actor, item, on });
const table = () => { const s = newGame(5); s.entities.fighter.owner = "pat"; s.settings.autoEngage = false; return s; };
const brenna = (s) => s.entities.fighter;
const give = (s, item, who = "fighter") => ok(apply(s, { type: "give", actor: who, item }, DM));
const attacks = (s) => brenna(s).attacks.map((a) => a.id);
const fight = (s) => {
  ok(apply(s, { type: "startEncounter", center: brenna(s).pos, radius: 20 }, DM));
  for (let i = 0; i < 20 && current(s) !== "fighter"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "fighter");
};

test("a weapon carried by name is readied: it has attacks, can be drawn and used, and goes back", () => {
  const s = table();
  give(s, "Dagger x2");
  const hands = [...brenna(s).hands];
  const r = ok(apply(s, equip("fighter", "Dagger x2"), PAT));
  assert.deepEqual(r.events.find((e) => e.type === "equip"), { type: "equip", id: "fighter", key: "dagger", item: "Dagger", on: true });
  assert.deepEqual(brenna(s).sheet.weapons, ["longsword", "javelin", "dagger"]);
  assert.ok(brenna(s).gear.includes("Dagger") && !brenna(s).gear.includes("Dagger x2"), "one of the stack left the gear");
  assert.ok(attacks(s).includes("dagger") && attacks(s).includes("dagger-thrown"));
  assert.deepEqual(brenna(s).hands, hands, "readying draws nothing");
  no(s, equip("fighter", "Dagger"), PAT, "Brenna has a Dagger ready already. A sheet holds one of each weapon ready.");
  ok(apply(s, { type: "wield", actor: "fighter", stow: "longsword" }, PAT));
  ok(apply(s, { type: "wield", actor: "fighter", draw: "dagger" }, PAT));
  ok(apply(s, equip("fighter", "dagger", false), PAT));
  assert.deepEqual(brenna(s).sheet.weapons, ["longsword", "javelin"]);
  assert.ok(brenna(s).gear.includes("Dagger x2"), "it joins its stack again");
  assert.deepEqual(brenna(s).hands, [], "a weapon put away is in no hand");
  assert.ok(!attacks(s).includes("dagger"));
});

test("in a fight it costs nothing by itself; a weapon in hand is stowed first; the attack costs what it did", () => {
  const s = table();
  give(s, "Handaxe");
  const foe = s.entities.m1;
  foe.pos = { ...brenna(s).pos, q: brenna(s).pos.q + 1 };
  fight(s);
  const before = structuredClone(s.encounter.budget), flags = structuredClone(s.encounter.flags);
  ok(apply(s, equip("fighter", "Handaxe"), PAT));
  assert.deepEqual(s.encounter.budget, before);
  assert.deepEqual(s.encounter.flags, flags);
  no(s, equip("fighter", "longsword", false), PAT, "Longsword is in Brenna's hand. Stow it first.");
  ok(apply(s, { type: "wield", actor: "fighter", stow: "longsword" }, PAT));
  ok(apply(s, { type: "attack", actor: "fighter", target: "m1", attack: "handaxe" }, PAT));
  assert.equal(s.encounter.budget.action, 0);
});

test("a ready-made hero's kit lists its readied weapons too: nothing is made from nothing", () => {
  const s = table(), kit = () => brenna(s).gear.filter((g) => /sword|javelin/i.test(g));
  no(s, equip("fighter", "Longsword"), PAT, "Brenna has a Longsword ready already. A sheet holds one of each weapon ready.");
  ok(apply(s, equip("fighter", "longsword", false), PAT));
  assert.deepEqual(kit(), ["Longsword", "4 Javelins"], "one longsword, carried");
  ok(apply(s, equip("fighter", "Longsword"), PAT));
  assert.deepEqual(kit(), ["4 Javelins"]);
  ok(apply(s, equip("fighter", "longsword", false), PAT));
  assert.deepEqual(kit(), ["4 Javelins", "Longsword"]);
  ok(apply(s, equip("fighter", "javelin", false), PAT));
  assert.deepEqual(kit(), ["4 Javelins", "Longsword"], "still four javelins");
  ok(apply(s, equip("fighter", "4 Javelins"), PAT));
  assert.deepEqual(kit(), ["3 Javelins", "Longsword"]);
  ok(apply(s, equip("fighter", "javelin", false), PAT));
  assert.deepEqual(kit(), ["4 Javelins", "Longsword"]);
});

test("refusals are plain and change nothing", () => {
  const s = table();
  no(s, equip("fighter", "Explorer's Pack"), PAT, "Explorer's Pack is not one of the weapons in the rules, so it can't be readied.");
  no(s, equip("fighter", "Halberd"), PAT, "Brenna has no such item.");
  no(s, equip("fighter", "halberd", false), PAT, "Brenna has no such item.");
  give(s, "Dagger");
  no(s, equip("fighter", "Dagger"), KIM, "Brenna isn't yours to control.");
  // A full sheet: twelve attacks at most (a thrown weapon is two).
  for (const w of ["Handaxe", "Light Hammer", "Spear", "Trident", "Mace"]) give(s, w);
  for (const w of ["Handaxe", "Light Hammer", "Spear", "Trident"]) ok(apply(s, equip("fighter", w), PAT));
  no(s, equip("fighter", "Dagger"), PAT, "Dagger can't be readied: a sheet holds 12 attacks at most (a throw or a two-handed use counts as one). Put a weapon away first.");
  // A weapon lying where it was dropped is not carried.
  ok(apply(s, { type: "wield", actor: "fighter", drop: "longsword" }, DM));
  no(s, equip("fighter", "longsword", false), PAT, "Longsword lies on the ground where it was dropped. Pick it up first.");
  // In a form.
  s.entities.fighter.form = { id: "wolf", name: "Wolf", kept: { attacks: brenna(s).attacks }, absent: [] };
  no(s, equip("fighter", "Dagger"), PAT, "Brenna is in another form: its weapons can't be changed until it turns back.");
});
