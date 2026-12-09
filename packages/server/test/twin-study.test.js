// #1540 (DEBT T272 (1)): the Study action, `{ type: "search", mode: "study" }`, against what is hidden. Played through the real table server in two worlds that differ only in the hidden thing, and every player must be sent
// the same bytes in both (views, patches, events, the dice of every later roll).
//   (1) A hidden pit in a place the party has not been shown, beside the creature that studies. By the rules the pit is within 5 feet; it is not found, and the roll and the event say the same as with no pit there
//       (`found: 0`): the pit is hidden from the party in the hidden world and nothing at all in the plain one. It fails with the guard out (engine/world.js `findable`: the `shown` test), which would find the pit and
//       send its `object` event.
//   (2) A creature the party does not know of that takes the Study action beside a pit the party has not found, alive, dead and gone (put in once the fight is on... here with no fight, put in after setup; the plain
//       world burns its id, DEBT T11). The engine rolls nothing for it and finds nothing and tells the DM alone (engine/features.js `studying`): the pit stays hidden and the dice of every later roll are the same. Each
//       body asserts its hidden case (the DM was told, alive only; the pit is still hidden). It fails with the guard out (the `unknown` test: the roll is made and the pit found, so Pat is sent a pit coming to light and
//       a different die on his next roll).
// What this does not cover: a Study by a creature the party knows of is the same to everyone by the rules (they see it); the Search action of a creature the party does not know of (it finds what it finds, unchanged: DEBT T301).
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
const studyBy = (name) => ({ by: "dm", allowError: true, act: (w) => ({ type: "search", mode: "study", actor: byName(w, name)?.id ?? "nobody" }) });
const patStudies = { by: "Pat", act: { type: "search", mode: "study", actor: "fighter" } };

// An open field: the party is Pat's, the fighter at 0,0, the wizard far off; a hidden pit at 1,0 that any roll finds (DC 1).
function field(w) {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.regions = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [["fighter", { q: 0, r: 0 }], ["wizard", { q: -4, r: 3 }], ["rogue", { q: 0, r: 4 }], ["cleric", { q: -3, r: 3 }]].forEach(([id, to]) => { w.must({ type: "place", actor: id, to }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
}
const pit = (w) => ({ id: "pit", def: "hidden-pit", level: w.state.map.levels[0].id, at: { q: 1, r: 0 }, state: "hidden", dc: { find: 1 } });

test("a Study beside a pit in a place the party has not been shown finds nothing and sends players the same as with no pit there", () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); const s = w.state; s.map.regions.push({ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: ["1,0", "2,0", "1,1"], revealed: false }); },      // the room is there in both worlds: only the pit is not
    steps: [check, patStudies, check],
  }, {
    hide(w) { w.state.map.objects.push(pit(w)); },
    plain: () => {},
  });
  const o = res.hidden.w.state.map.objects.find((x) => x.id === "pit");
  assert.equal(o.state, "hidden", "the hidden case happened: the pit lay within 5 feet and is not found");
  const c = events(res.hidden, "Pat").find((e) => e.type === "check" && e.study);
  assert.ok(c && c.found === 0 && c.skill === "investigation", "Pat's creature rolled a Study and found nothing");
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("pit"), "Pat is told nothing of the pit");
});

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

for (const who of WHO) test(`a creature the party does not know of (${who}) that takes the Study action beside a hidden pit sends players the same as with none there`, () => {
  const res = twin({
    players: ["Pat"],
    setup(w) { field(w); w.state.map.objects.push(pit(w)); },
    steps: [check, studyBy("Lurker"), check, patStudies, check],
  }, { hide: lurker(who), plain: burn, at: 1 });
  const s = res.hidden.w.state, o = s.map.objects.find((x) => x.id === "pit");
  assert.equal(o.state, "found", "Pat's own Study found it afterwards, as in the plain world");
  assert.equal(told(res.hidden, /takes the Study action/g) > 0, who === "alive", "the hidden case happened: the DM was told of a living creature's Study, and only of that");
  assert.equal(told(res.plain, /takes the Study action/g), 0);
  assert.ok(!JSON.stringify(res.hidden.raw.Pat).includes("Lurker"), "Pat is told nothing of the creature");
  const pitSeen = events(res.hidden, "Pat").filter((e) => e.type === "object" && e.object === "pit");
  assert.equal(pitSeen.length, 1, "Pat is sent the pit coming to light once: by his own Study");
});
