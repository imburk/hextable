// #1542 (DEBT T301): the Search action of a creature the party does not know of. Played through the real table server in two worlds that differ only in that creature (alive, dead, gone), and every player must be sent
// the same bytes in both (views, patches, events, the dice of every later roll). The same ruling as its Study (twin-study.test.js; engine/features.js `searchingUnknown`): it rolls nothing, finds nothing and
// unhides nothing, and the DM alone is told what lay within its reach.
//   (1) A hidden object (a plate found by a Search) in an open place the party sees, beside the creature: it is not found, no `object` event comes to light for Pat, and Pat's next roll is the same die as in the world with no
//       such creature. Each body asserts its hidden case (the DM was told, of a living creature only; the object is still hidden). Pat's own Search afterwards finds it, once, as in the plain world.
//   (2) The same with nothing there to find: the creature's Search still sends players nothing, and rolls nothing.
// It fails with the guard out (the `unknown` test in `search`): the roll is made and the plate found, so Pat is sent an object coming to light and a different die on his next roll.
// What this does not cover: a Search by a creature the party knows of is the same to everyone by the rules (they see it).
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const AWAY = { q: -9, r: 0 };
const WHO = ["alive", "dead", "nobody"];
const events = (world, who) => world.raw[who].flatMap((m) => m.events ?? []);
const told = (world, re) => JSON.stringify(world.raw.dm).match(re)?.length ?? 0;
const check = { by: "Pat", act: { type: "check", actor: "wizard", skill: "athletics" } };
const searchBy = (name) => ({ by: "dm", allowError: true, act: (w) => ({ type: "search", actor: byName(w, name)?.id ?? "nobody" }) });
const patSearches = { by: "Pat", act: { type: "search", actor: "fighter" } };

// An open field: the party is Pat's, the fighter at 0,0, the wizard far off; a hidden plate at 1,0 that any roll finds (DC 1), when there is one.
function field(w, withPlate) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.regions = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["fighter", { q: 0, r: 0 }], ["wizard", { q: -4, r: 3 }], ["rogue", { q: 0, r: 4 }], ["cleric", { q: -3, r: 3 }]].forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
  if (withPlate) s.map.objects.push({ id: "plate", def: "poisoned-darts", level: lv.id, at: { q: 1, r: 0 }, state: "hidden", dc: { find: 1 } });
}

const lurker = (who) => (w) => {
  const s = w.state;
  w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true });
  const o = byName(w, "Lurker");
  o.pos = { q: 2, r: 0, z: 0 };
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "nobody") delete s.entities[o.id];
  else assert.ok(unknown(s, o), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "goblin-warrior", at: AWAY, name: "Lurker", hidden: true }); delete w.state.entities[byName(w, "Lurker").id]; };

for (const withPlate of [true, false]) for (const who of WHO) test(`a creature the party does not know of (${who}) that takes the Search action ${withPlate ? "beside a hidden plate" : "with nothing to find"} sends players the same as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w, withPlate); },
    steps: [check, searchBy("Lurker"), check, patSearches, check],
  }, { hide: lurker(who), plain: burn, at: 1 });
  const s = res.hidden.w.state, o = s.map.objects.find((x) => x.id === "plate");
  if (withPlate) assert.equal(o.state, "found", "Pat's own Search found it afterwards, as in the plain world");
  assert.equal(told(res.hidden, /takes the Search action/g) > 0, who === "alive", "the hidden case happened: the DM was told of a living creature's Search, and only of that");
  assert.equal(told(res.plain, /takes the Search action/g), 0);
  if (withPlate && who === "alive") assert.ok(told(res.hidden, /Poisoned Darts \(DC 1\)/g) > 0, "and told what lay within its reach");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  const seen = events(res.hidden, "Pat").filter((e) => e.type === "object" && e.object === "plate");
  assert.equal(seen.length, withPlate ? 1 : 0, "Pat is sent the plate coming to light once, by his own Search, and not by the creature's");
});
