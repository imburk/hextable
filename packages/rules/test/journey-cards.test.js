// The DM's to-do cards of a journey (#2360): a card goes when its matter is over, and no route is named by its id.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { indexOf, nodeMapOf } from "../src/worldpack.js";
import { riverPack } from "./fixtures/world-pack.js";

const FOES = [{ monster: "wolf", count: 2 }];
function road(edit = () => {}) {
  const pack = riverPack();
  pack.tables[0].rows = [{ range: [1, 20], text: "Wolves on the road.", foes: FOES }];
  edit(pack);
  const s = newGame(5);
  s.world = indexOf(pack); s.place = null; s.parked = {}; s.journey = null;
  const dm = { role: "dm", userId: "dm", nodeMap: (id) => nodeMapOf(s, id, pack) };
  const ok = (action) => { const r = apply(s, action, dm); assert.ok(r.ok, `${JSON.stringify(action)}: ${r.error}`); return r.events; };
  ok({ type: "loadMap", node: "keep", map: pack.maps["keep-map"] });
  ok({ type: "journey", route: "road" });
  const cards = () => (s.todo?.cards ?? []).map((c) => c.name).filter((n) => n === "Encounter" || n === "Encounters");
  const toCheck = () => { while (s.journey && s.journey.stopped !== "fight") ok(s.journey.today >= s.journey.limit ? { type: "rest" } : { type: "journeyStep" }); };
  return { s, ok, cards, toCheck, pack };
}

test("a found encounter's card goes when the DM travels on, and only the new one stands", () => {
  const { ok, cards, toCheck } = road();
  toCheck();
  assert.deepEqual(cards(), ["Encounters", "Encounter"]);
  ok({ type: "journeyStep" });
  assert.ok(cards().filter((n) => n === "Encounter").length <= 1, JSON.stringify(cards()));
});

test("it goes when the fight is called, and every journey card goes when the journey ends", () => {
  const { s, ok, cards, toCheck, pack } = road();
  toCheck();
  ok({ type: "journeyFight", map: pack.maps["keep-map"] });
  assert.deepEqual(cards(), ["Encounters"]);
  if (s.encounter) ok({ type: "endEncounter" });
  ok({ type: "journeyResume" });
  assert.deepEqual(cards(), ["Encounters"]);
  ok({ type: "journeyEnd", arrive: "now" });
  assert.deepEqual(cards(), []);
});

test("a route with no name is named by its two ends, never by its id", () => {
  const { s } = road((p) => { delete p.routes.find((r) => r.id === "road").name; });
  const card = s.todo.cards.find((c) => c.name === "Encounters");
  assert.doesNotMatch(card.text, /"road"/);
  assert.match(card.text, /^The way from .+ to .+ has an encounter table/);
});

test("the DM's own stop after a found encounter keeps its card: the fight can still be called", () => {
  const { s, ok, cards, toCheck, pack } = road();
  toCheck();
  ok({ type: "journeyEnd", arrive: false });
  assert.deepEqual(cards(), ["Encounters", "Encounter"]);
  ok({ type: "journeyFight", map: pack.maps["keep-map"] });
  assert.ok(Object.values(s.entities).some((e) => e.tpl === "wolf"));
  assert.deepEqual(cards(), ["Encounters"]);
});
